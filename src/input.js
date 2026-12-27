// Input layer. Keyboard + gamepad + touch.
// Tracks pressed (current frame), held (continuous), and buffered (press in last N ms)
// so sub-tick taps still register. This is critical for tight Contra-style controls.

import { options } from './options.js';

const PRESS_BUFFER_MS = 100;

// The cabinet shell contains real controls. Typing or navigating them must
// not also move/shoot in the game behind the focused control.
function isShellControl(target) {
    return !!target?.closest?.('button,input,select,textarea,dialog,[contenteditable="true"]');
}

function keyIdentity(event) {
    return event.code || event.key.toLowerCase();
}

// Cmd+A and the like are for the browser, and a Mac never reports that the letter is let go:
// it walked him to the left until somebody pressed A again.
function isShortcut(event) {
    return event.metaKey && event.key !== 'Meta' && !keymap.Meta;
}

function capturesGameTab(event) {
    // Shift+Tab is always an escape back to the cabinet toolbar. Menu Tab
    // follows browser focus; weapon cycling only owns Tab during gameplay.
    return !event.shiftKey && event.target?.id === 'screen'
        && document.body?.dataset.playing !== 'false';
}

const DEFAULT_KEYMAP = {
    'ArrowLeft': 'left',   'a': 'left',  'A': 'left',
    'ArrowRight': 'right', 'd': 'right', 'D': 'right',
    'ArrowUp': 'up',       'w': 'up',    'W': 'up',
    'ArrowDown': 'down',   's': 'down',  'S': 'down',
    ' ': 'jump',           'z': 'jump',  'Z': 'jump',
    'x': 'shoot',          'X': 'shoot',
    'c': 'special',        'C': 'special',
    'v': 'grenade',        'V': 'grenade',
    'b': 'shield',         'B': 'shield',
    'Shift': 'aimlock',
    'Enter': 'start',
    'Escape': 'pause',     'p': 'pause', 'P': 'pause',
    'm': 'mute',           'M': 'mute',
    'Tab': 'cycle',        'q': 'cycle', 'Q': 'cycle',
    // R568 (co-op slice 1): tag-team swap. T key for keyboard, gamepad-2
    // START button handled separately in the input.tag() poll. Reserved
    // here so input.isPressed('tag') works.
    't': 'tag',            'T': 'tag',
};

// ============== R697: duo co-op input split ==============
// Simultaneous 2-player needs two action namespaces. While duo is active,
// P2 owns the WASD cluster + F/G/H/R/E (split keyboard) AND the connected
// gamepad; P1 keeps arrows + Z/X/C/V/B + mouse. With duo off (default),
// everything below is inert and P1 owns every key + the pad — exactly the
// pre-R697 behavior. P2 gets no cycle/aimlock/tag: Bonzi carries a single
// weapon, and duo replaces tag-swapping outright.
const P2_KEYMAP = {
    'a': 'left',    'A': 'left',
    'd': 'right',   'D': 'right',
    'w': 'up',      'W': 'up',
    's': 'down',    'S': 'down',
    'f': 'jump',    'F': 'jump',
    'g': 'shoot',   'G': 'shoot',
    'h': 'special', 'H': 'special',
    'r': 'grenade', 'R': 'grenade',
    'e': 'shield',  'E': 'shield',
};

let _duoActive = false;
const PAD_REST = 12;      // ticks without a press that no hammering leaves

// ============== R691: key rebinding ==============
// The CONTROLS menu writes { action: key } overrides into options
// ('keyBinds'); the effective keymap is rebuilt from defaults + overrides.
// An override replaces the action's ENTIRE default key set, and steals the
// chosen key from whatever action currently holds it.

// Menu/system actions stay fixed so a bad bind can't lock the player out.
export const REBINDABLE_ACTIONS = [
    'left', 'right', 'up', 'down', 'jump', 'shoot',
    'special', 'grenade', 'shield', 'aimlock', 'cycle', 'tag',
];

// Keys of the non-rebindable actions — can never be stolen or assigned.
export const RESERVED_KEYS = new Set(['Enter', 'Escape', 'p', 'P', 'm', 'M']);

// Letter keys register as both cases (shift held / caps lock).
function keyVariants(key) {
    if (key.length === 1 && key.toLowerCase() !== key.toUpperCase()) {
        return [key.toLowerCase(), key.toUpperCase()];
    }
    return [key];
}

let keymap = { ...DEFAULT_KEYMAP };     // now
let keymapInDuo = keymap;               // player 1's while both play

function rebuildKeymap() {
    keymapInDuo = keysOfPlayer1(true);
    keymap = _duoActive ? keymapInDuo : keysOfPlayer1(false);
}

// R697: in DUO player 2 owns his key cluster. An action that player 1 has put on one of those
// keys keeps its default keys there: he used to be left without any, to jump or to fire.
function keysOfPlayer1(duo) {
    const his = (key) => duo && P2_KEYMAP[key];
    const overrides = Object.entries(options.get('keyBinds') || {}).filter(([, key]) => !his(key));
    const m = {};
    for (const [k, a] of Object.entries(DEFAULT_KEYMAP)) {
        // A remapped action drops all of its default keys.
        if (!his(k) && !overrides.some(([moved]) => moved === a)) m[k] = a;
    }
    // Steal pass — free the chosen keys from default owners first so
    // assignment order can't matter.
    for (const [, key] of overrides) for (const v of keyVariants(key)) delete m[v];
    for (const [a, key] of overrides) for (const v of keyVariants(key)) m[v] = a;
    return m;
}

// Effective keys for an action, case-deduped ('a'/'A' -> 'A'), in a stable
// order. Used by the CONTROLS menu + READY-screen keymap card. With `player`,
// the keys that one of two players has in DUO: 2 has his own, 1 has the rest.
export function keysForAction(action, { player = 0 } = {}) {
    const out = [];
    for (const [k, a] of Object.entries(player === 2 ? P2_KEYMAP : player === 1 ? keymapInDuo : keymap)) {
        if (a !== action) continue;
        const canon = k.length === 1 ? k.toUpperCase() : k;
        if (!out.includes(canon)) out.push(canon);
    }
    return out;
}

// Bind `key` as the sole keyboard key for `action`. Returns false (no-op)
// for reserved keys / non-rebindable actions.
export function rebindKey(action, key) {
    if (!REBINDABLE_ACTIONS.includes(action)) return false;
    if (RESERVED_KEYS.has(key)) return false;
    const next = { ...(options.get('keyBinds') || {}) };
    // Steal from any other override that holds this key — that action
    // falls back to its defaults.
    for (const [a, k] of Object.entries(next)) {
        if (a !== action && keyVariants(k).some(v => keyVariants(key).includes(v))) {
            delete next[a];
        }
    }
    next[action] = key;
    options.set('keyBinds', next);
    rebuildKeymap();
    input.releaseAll();
    return true;
}

export function resetKeyBindings() {
    options.set('keyBinds', {});
    rebuildKeymap();
    input.releaseAll();
}

// ============== R693: gamepad button rebinding ==============
// Same override model as keyBinds: the CONTROLS menu writes
// { action: buttonIndex } into options ('padBinds'); the effective pad
// map is rebuilt from defaults + overrides. An override replaces the
// action's ENTIRE default button set and steals the chosen button from
// whatever action currently holds it.

const DEFAULT_PADMAP = {
    jump:    [0],       // A
    special: [1],       // B
    shoot:   [2],       // X
    grenade: [3],       // Y
    shield:  [4],       // LB
    aimlock: [5],       // RB
    // Pad players had NO tag button before R693 — the R568 comment above
    // promised a gamepad-2 START poll that was never built. LT was unused.
    tag:     [6],
    cycle:   [8, 10],   // Back/Select + left-stick click (some pads omit Back)
};

// Directions ride the d-pad/left stick and START drives pause/start —
// fixed so a bad bind can't strand menu navigation.
export const PAD_REBINDABLE_ACTIONS = Object.keys(DEFAULT_PADMAP);
export const RESERVED_PAD_BUTTONS = new Set([9, 12, 13, 14, 15]);

let padmap = {};    // buttonIndex -> action

function rebuildPadmap() {
    const overrides = options.get('padBinds') || {};
    const m = {};
    for (const [a, btns] of Object.entries(DEFAULT_PADMAP)) {
        // A remapped action drops all of its default buttons.
        if (overrides[a] !== undefined) continue;
        for (const b of btns) m[b] = a;
    }
    // Steal pass — free the chosen buttons from default owners first so
    // assignment order can't matter.
    for (const b of Object.values(overrides)) delete m[b];
    for (const [a, b] of Object.entries(overrides)) m[b] = a;
    padmap = m;
}

// Effective buttons for an action, ascending. Used by the CONTROLS menu.
export function padButtonsForAction(action) {
    const out = [];
    for (const [b, a] of Object.entries(padmap)) {
        if (a === action) out.push(Number(b));
    }
    return out.sort((x, y) => x - y);
}

// Bind `btn` as the sole pad button for `action`. Returns false (no-op)
// for reserved buttons / non-pad-rebindable actions.
export function rebindPadButton(action, btn) {
    if (!PAD_REBINDABLE_ACTIONS.includes(action)) return false;
    if (RESERVED_PAD_BUTTONS.has(btn)) return false;
    const next = { ...(options.get('padBinds') || {}) };
    for (const [a, b] of Object.entries(next)) {
        if (a !== action && b === btn) delete next[a];
    }
    next[action] = btn;
    options.set('padBinds', next);
    rebuildPadmap();
    input.releaseAll();
    return true;
}

export function resetPadBindings() {
    options.set('padBinds', {});
    rebuildPadmap();
    input.releaseAll();
}

// Apply persisted overrides at load.
rebuildKeymap();
rebuildPadmap();

// The letter a key stands for. On a Cyrillic, Greek, Hebrew or Korean layout, or
// with a Japanese input method on, e.key is not a Latin letter, so fall back to
// where the key sits. Latin layouts keep using what is printed on the key.
function latinKey(e) {
    const foreign = e.key === 'Process' || e.key === 'Unidentified' || (e.key.length === 1 && e.key.charCodeAt(0) > 127);
    const spot = foreign && /^(?:Key([A-Z])|Digit(\d))$/.exec(e.code || '');
    return spot ? (spot[1] || spot[2]).toLowerCase() : e.key;
}

class Input {
    constructor() {
        this.held = new Set();        // currently down
        this.pressed = new Set();     // pressed this tick
        this.released = new Set();    // released this tick
        this.pressTimes = new Map();  // action -> ms timestamp of last press
        this.gamepadIndex = null;
        // Prompts follow the device actually used. Merely connecting a pad,
        // or leaving a stick held, must not overwrite a later keyboard tap.
        this.activeDevice = 'keyboard';
        this._lastNonPadDevice = 'keyboard';
        this.gamepadStyle = 'xbox';
        this._promptPadSnapshot = null;
        this.touchPad = null;
        // 360-degree aim. Mouse position relative to player, OR right-stick.
        // Stored as unit vector (ax, ay) and computed angle (radians).
        this.aimVec = { x: 1, y: 0 };
        // A cursor needs live stick deflection, unlike a platformer's aim
        // direction, which intentionally stays latched when the stick rests.
        this.aimStick = { x: 0, y: 0 };
        this.aimAngle = 0;
        this.aimActive = false;       // true when mouse moved or stick non-zero
        this.mouseX = 0; this.mouseY = 0;
        this._pointerAimRevision = 0;
        // R698: mouse-backed source flag. player.js gates the screen-space
        // crosshair on this — the duo P2 source has no cursor to draw at.
        this.hasMouse = true;
        // R423b: relative mouse motion for Doom-mode look. Accumulated each
        // mousemove, consumed (zeroed) by getMouseDelta() once per frame.
        this.mouseDx = 0; this.mouseDy = 0;
        this.pointerLocked = false;
        // R659: per-source held tracking. The gamepad poll used to call
        // _up() for every unpressed button EVERY tick, so a connected but
        // idle controller released keyboard-held actions continuously —
        // keyboard play was broken the moment a pad was plugged in. Keyboard
        // and gamepad each track their own held set; an action only truly
        // releases when neither source still holds it.
        this._kbHeld = new Set();
        this._keysDown = new Map(); // physical key -> action (aliases can overlap)
        this._padHeld = new Set();
        // R686: pointer (mouse + touch overlay) is the third input source.
        // Without its own held set, a keyboard/pad release for the same
        // action dropped an active mouse/touch hold (e.g. keyup on the fire
        // key silently released a held left-button autofire).
        this._ptrHeld = new Set();
        this._ptrSources = new Map(); // pointer/button identity -> action
        this._touchPointers = new Map();

        // R691: one-shot key capture for the CONTROLS rebind menu. When
        // armed, the next keydown goes to the callback INSTEAD of the
        // action dispatch (so pressing the current shoot key to rebind it
        // doesn't also fire a shot).
        this._captureCb = null;
        this.onType = null;       // (letter, digit or 'Backspace') => void
        this.onPadLost = null;    // the controller in use went away
        // R693: pad-button counterpart, serviced by _pollGamepad.
        this._padCaptureCb = null;
        this._padRest = 0;        // ticks it has still to be let go, see _pollGamepad
        this._padCapturePrev = null;

        window.addEventListener('keydown', e => {
            if (!e.repeat) this._useDevice('keyboard');
            if (isShellControl(e.target)) return;
            if (e.key === 'Tab' && e.shiftKey) return;
            if (this._captureCb) {
                e.preventDefault();
                // The fire key that picked the row is still down. Its repeat is not the answer:
                // it bound fire to that row, and nothing was left to shoot with.
                if (e.repeat) return;
                const cb = this._captureCb;
                this._captureCb = null;
                cb(e.key);
                return;
            }
            // While a name is being entered, letters are letters: M must not mute
            // and P must not leave. Arrows, Enter and Esc keep their jobs.
            if (this.onType && !e.ctrlKey && !e.metaKey && !e.altKey) {
                const key = latinKey(e);
                if (key === 'Backspace' || /^[a-z0-9]$/i.test(key)) {
                    e.preventDefault();
                    if (!e.repeat) this.onType(key === 'Backspace' ? key : key.toUpperCase());
                    return;
                }
            }
            if (e.key === 'Tab' && !capturesGameTab(e)) return;
            // A key the player bound wins over the letter it would be on a Latin
            // keyboard. In duo, player 2's keys are theirs whatever is printed on them.
            const letter = latinKey(e);
            const a = _duoActive && P2_KEYMAP[letter] ? undefined : keymap[e.key] ?? keymap[letter];
            if (!a || isShortcut(e)) return;
            this._keysDown.set(keyIdentity(e), a);
            if (a === 'shoot' && !e.repeat) this._reclaimAim();
            this._kbHeld.add(a);
            // The computer repeats a key that is held. When everything was let go in between, as
            // in DUO at every pause, that is still no new press: whoever keeps firing would end
            // the pause the other one has just begun.
            if (e.repeat && !this.held.has(a)) this.held.add(a);
            else this._down(a);
        });
        window.addEventListener('keyup', e => {
            const id = keyIdentity(e);
            const a = this._keysDown.get(id);
            if (!a) return;
            this._keysDown.delete(id);
            if ([...this._keysDown.values()].includes(a)) return;
            this._kbHeld.delete(a);
            if (!this._padHeld.has(a) && !this._ptrHeld.has(a)) this._up(a);
        });
        window.addEventListener('gamepadconnected', e => {
            if (this.gamepadIndex == null) this.gamepadIndex = e.gamepad.index;
        });
        window.addEventListener('gamepaddisconnected', e => {
            if (e.gamepad.index !== this.gamepadIndex) return;
            this._disconnectGamepad();
        });

        // Native cabinet buttons are inputs too; observing them does not
        // dispatch game actions or change their normal browser behavior.
        document.addEventListener('pointerdown', e => {
            if (e.pointerType === 'touch' || e.pointerType === 'pen') this._useDevice('touch');
            else if (e.pointerType === 'mouse') this._useDevice('keyboard');
        }, { passive: true });

        // R198: browsers don't fire keyup for held keys when the window
        // loses focus, so a key held during a tab-switch / minimize stays
        // stuck in `held` forever. Coming back, the player walks left
        // forever or can't move because a directional input is pinned.
        // Clear all input state whenever focus leaves the window or the
        // tab is hidden — much safer than trying to track which keys
        // might or might not still be physically down.
        window.addEventListener('blur', () => this.releaseAll());
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) this.releaseAll();
        });

        // Prevent scrolling with arrow keys / space + Tab focus-switch.
        window.addEventListener('keydown', e => {
            if (isShellControl(e.target)) return;
            if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight',' '].includes(e.key)
                || (e.key === 'Tab' && capturesGameTab(e))) {
                e.preventDefault();
            }
        });

        this._setupTouch();
        this._setupMouse();
    }

    _setupMouse() {
        const canvas = (typeof document !== 'undefined') ? document.getElementById('screen') : null;
        if (!canvas || typeof canvas.addEventListener !== 'function') return;
        const position = e => {
            const rect = canvas.getBoundingClientRect();
            return {
                x: (e.clientX - rect.left) / rect.width * canvas.width,
                y: (e.clientY - rect.top) / rect.height * canvas.height,
            };
        };
        canvas.addEventListener('mousemove', e => {
            if (e.sourceCapabilities?.firesTouchEvents) return;
            if (Math.hypot(e.movementX || 0, e.movementY || 0) >= 2) this._useDevice('keyboard');
            // R468: while pointer is locked (Doom mode), clientX/Y is
            // pinned to lock-time coords or canvas center depending on
            // browser. Don't update absolute mouseX/Y or aimActive — those
            // belong to non-locked aim flows (platformer/beat-em-up). Only
            // accumulate the relative movementX/Y delta for Doom yaw.
            if (this.pointerLocked) {
                this.mouseDx += e.movementX || 0;
                this.mouseDy += e.movementY || 0;
                return;
            }
            // The page moving under a still cursor also reports a "move".
            if (e.movementX === 0 && e.movementY === 0) return;
            const { x, y } = position(e);
            if (this.menuPointerHandler?.({ x, y, activate: false })) return;
            const now = performance.now();
            if (!this.aimActive) {
                // Taking the aim back from the keys needs a real movement, not a desk that shakes.
                if (now - (this._nudgeAt || 0) > 250) this._nudge = 0;
                this._nudgeAt = now;
                this._nudge += Math.hypot(e.movementX, e.movementY);
                if (this.hasMouse && this._nudge < 8) return;
            }
            this._pointerAimAt = now;
            this.mouseX = x;
            this.mouseY = y;
            this._pointerAimRevision++;
            this.hasMouse = true;
            this.aimActive = true;
        });
        // R423b: pointer-lock tracking. Doom engine calls requestLock() on
        // first canvas click; this state lets gameplay code differentiate
        // "mouse aim available raw" vs "mouse aim from position only."
        document.addEventListener('pointerlockchange', () => {
            const wasLocked = this.pointerLocked;
            this.pointerLocked = (document.pointerLockElement === canvas);
            // R468: when pointer is RELEASED (e.g. exiting Doom mode), drop
            // aimActive so platformer falls back to keyboard aim until the
            // user actually moves the mouse. Without this, mouseX/Y could
            // be stale at whatever position they had pre-Doom — making the
            // platformer aim point at a fixed off-screen spot.
            if (wasLocked && !this.pointerLocked) {
                this.aimActive = false;
                this.mouseDx = 0;
                this.mouseDy = 0;
            }
        });
        const mouseActions = { 0: 'shoot', 1: 'aimlock', 2: 'special' };
        canvas.addEventListener('mousedown', e => {
            if (e.sourceCapabilities?.firesTouchEvents) return;
            this._useDevice('keyboard');
            canvas.focus({ preventScroll: true });
            const { x, y } = position(e);
            e.preventDefault();
            if (this.menuPointerHandler?.({ x, y, activate: e.button === 0 })) return;
            if (!this.pointerLocked) {
                this.mouseX = x;
                this.mouseY = y;
                this._pointerAimRevision++;
                this._pointerAimAt = performance.now();
                this.hasMouse = true;
                this.aimActive = true;
            }
            this._ptrDown(mouseActions[e.button], `mouse:${e.button}`);
        });
        // A mouseup outside the canvas must still end autofire/aim lock.
        window.addEventListener('mouseup', e => {
            this._ptrUp(mouseActions[e.button], `mouse:${e.button}`);
        });
        const canvasTouches = new Set();
        canvas.addEventListener('pointerdown', e => {
            if (e.pointerType === 'mouse') return;
            this._useDevice('touch');
            e.preventDefault(); // suppress the duplicate compatibility mousedown
            canvas.focus({ preventScroll: true });
            const { x, y } = position(e);
            if (this.menuPointerHandler?.({ x, y, activate: true })) return;
            this.mouseX = x;
            this.mouseY = y;
            this._pointerAimRevision++;
            this.hasMouse = true;
            this.aimActive = true;
            canvasTouches.add(e.pointerId);
            this._ptrDown('shoot', `canvas:${e.pointerId}`);
        });
        const endCanvasPointer = e => {
            this._ptrUp('shoot', `canvas:${e.pointerId}`);
            // A finger aims only while it is down. Left on, one stray tap pinned
            // the gun to that spot and the arrows could no longer turn Clippy.
            // endFrame() does the clearing, so even a tap shorter than one frame is
            // seen by the game once.
            if (canvasTouches.delete(e.pointerId) && !canvasTouches.size) this._dropTouchAim = true;
        };
        window.addEventListener('pointerup', endCanvasPointer);
        window.addEventListener('pointercancel', endCanvasPointer);
        // Suppress right-click menu so back-dash works
        canvas.addEventListener('contextmenu', e => {
            e.preventDefault();
        });
        // Hide cursor over canvas — we draw our own reticule
        canvas.style.cursor = 'none';
    }

    // Steering and firing from the keys, or using the touch buttons, takes the
    // aim back from a cursor that has been left alone. One brush of the mouse
    // used to pin the gun to that spot until the window lost focus. Standing
    // still with the mouse on a target and tapping fire keeps the aim.
    _reclaimAim(now = false) {
        const idle = performance.now() - (this._pointerAimAt || 0) > 1500;
        const steering = ['left', 'right', 'up', 'down'].some((a) => this._kbHeld.has(a));
        if (this.hasMouse && !this._ptrHeld.has('shoot') && (now || (idle && steering))) this.aimActive = false;
    }

    // The mouse or the right stick decides where he looks only while it is in use. Left
    // alone for half a second, it gives him back to whoever walks him. Otherwise a cursor
    // parked on the right, the one click on the picture that starts the game, or one touch
    // of the stick made him run to the left backwards. Moving it takes the aim at once.
    walkTakesAim() {
        if (!this.aimActive || this._ptrHeld.has('shoot')) return;
        if (performance.now() - Math.max(this._pointerAimAt || 0, this._stickAimAt || 0) > 500) this.aimActive = false;
    }

    // R423b: consume and clear accumulated mouse delta since last frame.
    // Used by Doom engine for view-angle turning. Returns { dx, dy }.
    getMouseDelta() {
        const dx = this.mouseDx;
        const dy = this.mouseDy;
        this.mouseDx = 0;
        this.mouseDy = 0;
        return { dx, dy };
    }

    // R453: gamepad right-stick X for Doom-mode yaw. Returns -1..1 (deadzone'd).
    getGamepadTurn() {
        return this.gamepadTurnX || 0;
    }

    getAimStick() { return this.aimStick; }

    // Coordinates are already in the canvas's internal pixel space. The
    // revision lets a movable reticle consume fresh pointer input once,
    // without snapping keyboard/touch movement back to an old mouse point.
    getPointerAim() {
        return this.aimActive ? { x: this.mouseX, y: this.mouseY, revision: this._pointerAimRevision } : null;
    }

    // R666: fire-and-forget dual-rumble pulse. Silently no-ops without a
    // connected pad or actuator support (Chrome: vibrationActuator,
    // Firefox: hapticActuators[0]). strong = low-frequency motor (body
    // thump), weak = high-frequency motor (texture buzz).
    rumble(strong = 1.0, weak = 0.5, ms = 120) {
        // R697: in duo the pad is P2's controller — P1 (keyboard/mouse)
        // events shouldn't buzz the partner's hands. input2.rumble owns it.
        if (_duoActive) return;
        if (this.gamepadIndex == null) return;
        const gp = navigator.getGamepads?.()[this.gamepadIndex];
        const act = gp?.vibrationActuator || gp?.hapticActuators?.[0];
        if (!act?.playEffect) return;
        act.playEffect('dual-rumble', {
            duration: ms,
            strongMagnitude: Math.min(1, Math.max(0, strong)),
            weakMagnitude: Math.min(1, Math.max(0, weak)),
        }).catch(() => {});
    }

    // R423b: request pointer-lock on the canvas. Browsers require this be
    // called from a user gesture; the Doom engine calls it from a click
    // handler. Safe to call when already locked — browser no-ops.
    requestPointerLock() {
        const canvas = (typeof document !== 'undefined') ? document.getElementById('screen') : null;
        if (canvas && canvas.requestPointerLock) canvas.requestPointerLock();
    }

    // Compute aim relative to a player position. Returns { x, y, angle }.
    aimFor(playerScreenX, playerScreenY) {
        if (this.aimActive) {
            if (!this.hasMouse) {
                return { x: this.aimVec.x, y: this.aimVec.y, angle: this.aimAngle };
            }
            const dx = this.mouseX - playerScreenX;
            const dy = this.mouseY - playerScreenY;
            const d = Math.hypot(dx, dy) || 1;
            return { x: dx / d, y: dy / d, angle: Math.atan2(dy, dx) };
        }
        // Fall back to keyboard direction axes
        const x = (this.isHeld('right') ? 1 : 0) - (this.isHeld('left') ? 1 : 0);
        const y = (this.isHeld('down')  ? 1 : 0) - (this.isHeld('up')   ? 1 : 0);
        if (x === 0 && y === 0) return { x: 1, y: 0, angle: 0 };
        const d = Math.hypot(x, y);
        return { x: x / d, y: y / d, angle: Math.atan2(y, x) };
    }

    // R686: pointer-source wrappers. Mouse buttons and touch-overlay buttons
    // register in _ptrHeld so the keyboard/pad release paths know the action
    // is still physically held by a pointer.
    _ptrDown(action, source = action) {
        if (!action) return;
        this._ptrSources.set(source, action);
        this._ptrHeld.add(action);
        this._down(action);
    }

    _ptrUp(action, source = action) {
        if (!action) return;
        if (this._ptrSources.get(source) !== action) return;
        this._ptrSources.delete(source);
        if ([...this._ptrSources.values()].includes(action)) return;
        this._ptrHeld.delete(action);
        if (!this._kbHeld.has(action) && !this._padHeld.has(action)) this._up(action);
    }

    _down(action) {
        if (!action) return;
        if (!this.held.has(action)) {
            this.pressed.add(action);
            this.pressTimes.set(action, performance.now());
        }
        this.held.add(action);
    }

    _up(action) {
        if (!action) return;
        if (this.held.has(action)) {
            this.released.add(action);
        }
        this.held.delete(action);
    }

    // Was the action pressed this tick?
    isPressed(a) { return this.pressed.has(a); }
    // Is it currently held down?
    isHeld(a) { return this.held.has(a); }
    isReleased(a) { return this.released.has(a); }

    // R198: full state wipe. Called on focus loss + when exiting a scene
    // that didn't tick the player (boss intro cinematic). Keeps held keys
    // from the pre-cinematic frame from being inherited into PLAY.
    releaseAll() {
        this.held.clear();
        this.pressed.clear();
        this.released.clear();
        this.pressTimes.clear();
        this._kbHeld.clear();
        this._keysDown.clear();
        this._padHeld.clear();
        this._ptrHeld.clear();
        this._ptrSources.clear();
        this._touchPointers.clear();
        document.querySelectorAll('#touch-overlay .held').forEach(el => el.classList.remove('held'));
        this.mouseDx = 0;
        this.mouseDy = 0;
        this.gamepadTurnX = 0;
        this.aimStick.x = this.aimStick.y = 0;
        this.aimActive = false;
        // The controller can be asked what is down on it. The next reading took that for new
        // presses, and the pause after a change of window ended at once, or quit the run.
        this._pollGamepad();
        clearEdges(this);
    }

    // R691: arm/disarm the one-shot rebind capture (see keydown handler).
    beginKeyCapture(cb) { this._captureCb = cb; }
    cancelKeyCapture()  { this._captureCb = null; }

    // R693: arm/disarm the one-shot pad-button capture (see _pollGamepad).
    beginPadCapture(cb) { this._padCaptureCb = cb; this._padCapturePrev = null; }
    cancelPadCapture()  { this._padCaptureCb = null; }

    // Was it pressed in the last PRESS_BUFFER_MS? Useful for forgiving jump input.
    isBuffered(a) {
        const t = this.pressTimes.get(a);
        if (t == null) return false;
        return performance.now() - t < PRESS_BUFFER_MS;
    }
    // Consume the buffered press so the next isBuffered() returns false.
    consume(a) { this.pressTimes.delete(a); }

    // Returns -1/0/+1 for horizontal, vertical.
    axis() {
        const x = (this.isHeld('right') ? 1 : 0) - (this.isHeld('left') ? 1 : 0);
        const y = (this.isHeld('down')  ? 1 : 0) - (this.isHeld('up')   ? 1 : 0);
        return { x, y };
    }

    update() {
        this._pollGamepad();
        // R697: the duo source rides the same per-tick clock. Inert when
        // duo is off, so main.js doesn't need to know input2 exists.
        input2.update();
    }

    // Called at the END of each frame to clear per-frame state.
    endFrame() {
        if (this._dropTouchAim) { this._dropTouchAim = false; this.aimActive = false; }
        this.pressed.clear();
        this.released.clear();
        input2.endFrame();
    }

    _releasePad() {
        for (const action of this._padHeld) {
            if (!this._kbHeld.has(action) && !this._ptrHeld.has(action)) this._up(action);
        }
        this._padHeld.clear();
        this.gamepadTurnX = 0;
        this.aimStick.x = this.aimStick.y = 0;
        if (!this.hasMouse) this.aimActive = false;
    }

    _useDevice(device) {
        this.activeDevice = device;
        if (device !== 'gamepad') this._lastNonPadDevice = device;
    }

    _observeGamepad(gp) {
        this.gamepadStyle = /dualshock|dualsense|playstation|054c/i.test(gp.id || '') ? 'playstation' : 'xbox';
        const previous = this._promptPadSnapshot;
        const buttons = gp.buttons.map(button => !!button?.pressed);
        const samePad = previous?.index === gp.index;
        const axes = Array.from({ length: 4 }, (_, i) => {
            const value = gp.axes[i] || 0;
            // A wider prompt dead zone rejects resting-stick drift without
            // altering the game's movement or aiming dead zones.
            const threshold = samePad && previous.axes[i] ? 0.35 : 0.55;
            return Math.abs(value) >= threshold ? value : 0;
        });
        const newButton = buttons.some((down, i) => down && (!samePad || !previous.buttons[i]));
        const movedStick = axes.some((value, i) => value !== 0 &&
            (!samePad || !previous.axes[i] || Math.abs(value - previous.axes[i]) >= 0.35));
        // In DUO it is player 2's. The prompts talk to player 1, and arrows go on turning
        // his view in the first-person stages.
        if ((newButton || movedStick) && !_duoActive) this._useDevice('gamepad');
        this._promptPadSnapshot = { index: gp.index, buttons, axes };
    }

    _disconnectGamepad() {
        const inUse = this.activeDevice === 'gamepad' || _duoActive;
        this._releasePad();
        input2._releasePad();
        this.gamepadIndex = null;
        this._padCapturePrev = null;
        this._promptPadSnapshot = null;
        if (this.activeDevice === 'gamepad') this._useDevice(this._lastNonPadDevice);
        if (inUse) this.onPadLost?.();
    }

    _getGamepad() {
        const pads = navigator.getGamepads?.() || [];
        let gp = this.gamepadIndex == null ? null : pads[this.gamepadIndex];
        if (!gp || gp.connected === false) {
            if (this.gamepadIndex != null) this._disconnectGamepad();
            // Also discover pads connected before the page loaded; browsers
            // need not replay gamepadconnected for an already active pad.
            gp = Array.from(pads).find(pad => pad && pad.connected !== false);
            this.gamepadIndex = gp?.index ?? null;
        }
        if (gp) this._observeGamepad(gp);
        return gp;
    }

    _pollGamepad() {
        // R697: while duo is live the pad belongs to P2 (input2 polls it);
        // P1 is keyboard/mouse only. Pad rebind capture is parked too — the
        // CONTROLS menu is reachable with duo off.
        if (_duoActive) return;
        const gp = this._getGamepad();
        if (!gp) { this._padRest = 0; return; }
        // DUO: player 2 was fighting with it a moment ago, see setDuoActive(). Until he has let
        // go of it for a fifth of a second only START counts, or his shots would choose in the
        // menu that player 1 has just opened.
        if (this._padRest > 0) {
            const busy = gp.buttons.some((b, i) => i !== 9 && b?.pressed) || [0, 1].some(i => Math.abs(gp.axes[i] || 0) > 0.35);
            this._padRest = busy ? PAD_REST : this._padRest - 1;
            for (const a of ['start', 'pause']) this._set(a, gp.buttons[9]?.pressed);
            return;
        }

        // R693: one-shot button capture for the CONTROLS rebind menu.
        // Mirrors the keyboard capture: while armed, a fresh button press
        // goes to the callback INSTEAD of action dispatch, and normal pad
        // input is frozen so pressing the current shoot button to rebind
        // it doesn't also fire a shot.
        if (this._padCaptureCb) {
            const down = new Set();
            for (let i = 0; i < gp.buttons.length; i++) {
                if (gp.buttons[i]?.pressed) down.add(i);
            }
            // Snapshot on the first armed poll so a button already held
            // when capture started can't instantly bind itself.
            if (this._padCapturePrev === null) { this._padCapturePrev = down; return; }
            for (const i of down) {
                if (!this._padCapturePrev.has(i)) {
                    const cb = this._padCaptureCb;
                    this._padCaptureCb = null;
                    cb(i);
                    return;
                }
            }
            this._padCapturePrev = down;
            return;
        }

        const dz = 0.35;
        const ax = gp.axes[0] || 0;
        const ay = gp.axes[1] || 0;
        this._set('left',  ax < -dz || gp.buttons[14]?.pressed);
        this._set('right', ax >  dz || gp.buttons[15]?.pressed);
        this._set('up',    ay < -dz || gp.buttons[12]?.pressed);
        this._set('down',  ay >  dz || gp.buttons[13]?.pressed);
        this._set('start', gp.buttons[9]?.pressed);
        this._set('pause', gp.buttons[9]?.pressed);
        // R693: rebindable actions dispatch through the effective padmap
        // (was hardcoded A/B/X/Y/LB/RB + R215's Back/LS for cycle — those
        // live on as DEFAULT_PADMAP). An action with several buttons is
        // held while ANY of them is down.
        const actDown = {};
        for (const [b, a] of Object.entries(padmap)) {
            if (gp.buttons[b]?.pressed) actDown[a] = true;
        }
        for (const a of PAD_REBINDABLE_ACTIONS) this._set(a, !!actDown[a]);
        // Right stick for 360 aim
        const rx = gp.axes[2] || 0;
        const ry = gp.axes[3] || 0;
        // R453: cache right-stick X for Doom-mode yaw input (separate from
        // the aimVec which targets a world point). gamepadTurnX is consumed
        // by the Doom engine via getGamepadTurn() per frame.
        this.gamepadTurnX = Math.abs(rx) > dz ? rx : 0;
        const stickActive = Math.hypot(rx, ry) > dz;
        this.aimStick.x = stickActive ? rx : 0;
        this.aimStick.y = stickActive ? ry : 0;
        if (stickActive) {
            const d = Math.hypot(rx, ry);
            this.aimVec.x = rx / d;
            this.aimVec.y = ry / d;
            this.aimAngle = Math.atan2(ry, rx);
            this.hasMouse = false;
            this.aimActive = true;
            this._stickAimAt = performance.now();
        }
    }

    _set(action, pressed) {
        // R659: edge-triggered per source. Only touch the shared held set on
        // actual pad transitions, and never release an action the keyboard
        // still holds.
        if (pressed) {
            if (!this._padHeld.has(action)) {
                this._padHeld.add(action);
                this._down(action);
            }
        } else if (this._padHeld.has(action)) {
            this._padHeld.delete(action);
            if (!this._kbHeld.has(action) && !this._ptrHeld.has(action)) this._up(action);
        }
    }

    _setupTouch() {
        if (typeof document === 'undefined') return;
        const overlay = document.getElementById('touch-overlay');
        if (!overlay) return;
        const hasTouch = ('ontouchstart' in window) || navigator.maxTouchPoints > 0;
        // The buttons follow the device in use, not the hardware: on a laptop with
        // a touchscreen they used to sit over the game and swallow the mouse.
        this.hasTouch = hasTouch;
        if (hasTouch && window.matchMedia?.('(pointer: coarse)').matches) this._useDevice('touch');
        overlay.setAttribute('data-active', String(hasTouch && this.activeDevice === 'touch'));

        // One Pointer Events stream handles touch, pen, and mouse. Every
        // finger owns its own source, so lifting one finger cannot release
        // another finger (or a mouse button) holding the same action.
        const directions = new Set(['left', 'right', 'up', 'down']);
        const actions = new Set([...directions, 'jump', 'shoot', 'special',
            'grenade', 'shield', 'cycle', 'pause', 'start', 'tag']);
        const refresh = () => {
            for (const el of overlay.querySelectorAll('[data-act]')) {
                el.classList.toggle('held', this._ptrHeld.has(el.dataset.act));
            }
        };
        const buttonAt = target => {
            const el = target?.closest?.('[data-act]');
            return el && overlay.contains(el) && actions.has(el.dataset.act)
                && !el.hidden && el.getAttribute('aria-disabled') !== 'true' ? el : null;
        };
        // The d-pad is one control, so a single thumb can roll between eight
        // directions. Straight ones get 60 degrees and diagonals 30, which keeps
        // running from slipping into a crawl.
        const pad = overlay.querySelector('.dpad');
        const padDirections = e => {
            const r = pad.getBoundingClientRect();
            const x = (e.clientX - r.left) / r.width * 2 - 1, y = (e.clientY - r.top) / r.height * 2 - 1;
            const d = Math.hypot(x, y);
            if (d < 0.2) return [];
            const out = [];
            if (Math.abs(x) / d > 0.5) out.push(x < 0 ? 'left' : 'right');
            if (Math.abs(y) / d > 0.5) out.push(y < 0 ? 'up' : 'down');
            return out;
        };
        const steer = (e, pointer) => {
            const next = padDirections(e);
            for (const a of pointer.dirs) if (!next.includes(a)) this._ptrUp(a, `touch:${e.pointerId}:${a}`);
            for (const a of next) if (!pointer.dirs.includes(a)) this._ptrDown(a, `touch:${e.pointerId}:${a}`);
            pointer.dirs = next;
            refresh();
        };
        overlay.addEventListener('pointerdown', e => {
            if (pad?.contains(e.target) && !(e.pointerType === 'mouse' && e.button !== 0)) {
                this._useDevice(e.pointerType === 'mouse' ? 'keyboard' : 'touch');
                e.preventDefault();
                const pointer = { dirs: [] };
                this._touchPointers.set(e.pointerId, pointer);
                // Keep steering if the thumb drifts off the pad.
                try { pad.setPointerCapture(e.pointerId); } catch (_) {}
                steer(e, pointer);
                return;
            }
            const el = buttonAt(e.target);
            if (!el || (e.pointerType === 'mouse' && e.button !== 0)) return;
            this._useDevice(e.pointerType === 'mouse' ? 'keyboard' : 'touch');
            e.preventDefault();
            const action = el.dataset.act;
            if (action === 'shoot') this._reclaimAim(true);
            this._touchPointers.set(e.pointerId, { action });
            this._ptrDown(action, `touch:${e.pointerId}`);
            // Keep receiving the release if a thumb drifts outside its button.
            try { el.setPointerCapture(e.pointerId); } catch (_) {}
            refresh();
        });
        overlay.addEventListener('pointermove', e => {
            // Action buttons remain held while a thumb drifts; only the pad steers.
            const pointer = this._touchPointers.get(e.pointerId);
            if (!pointer?.dirs) return;
            e.preventDefault();
            steer(e, pointer);
        });
        const end = e => {
            const pointer = this._touchPointers.get(e.pointerId);
            if (!pointer) return;
            if (pointer.dirs) for (const a of pointer.dirs) this._ptrUp(a, `touch:${e.pointerId}:${a}`);
            else this._ptrUp(pointer.action, `touch:${e.pointerId}`);
            this._touchPointers.delete(e.pointerId);
            refresh();
        };
        window.addEventListener('pointerup', end);
        window.addEventListener('pointercancel', end);
        overlay.addEventListener('lostpointercapture', end);
    }
}

export const input = new Input();

// R697: second local input source for duo co-op. Mirrors the read surface
// player.js consumes (isPressed/isHeld/isReleased/isBuffered/consume/axis/
// aimFor/rumble/held/aimActive/mouseX/mouseY) but is fed only by its own
// sources: the P2 split-keyboard cluster and the connected gamepad (which
// the main Input stops polling while duo is active). Pad button/action
// layout intentionally reuses padmap so P2 inherits the player's rebinds.
class SecondInput {
    constructor() {
        this.held = new Set();
        this.pressed = new Set();
        this.released = new Set();
        this.pressTimes = new Map();
        this._kbHeld = new Set();
        this._keysDown = new Map();
        this._padHeld = new Set();
        this._padStartWas = false;
        this.aimVec = { x: 1, y: 0 };
        this.aimStick = { x: 0, y: 0 };
        this.aimAngle = 0;
        this.aimActive = false;
        // player.js reads these for the mouse reticule; P2 has no mouse.
        this.mouseX = 0;
        this.mouseY = 0;
        this.hasMouse = false;

        // Which of his keys are down is noted at any time (see setDuoActive), but they are
        // his only while both play.
        window.addEventListener('keydown', e => {
            const a = isShellControl(e.target) || isShortcut(e) ? null : P2_KEYMAP[latinKey(e)];
            if (!a) return;
            this._keysDown.set(keyIdentity(e), a);
            if (!_duoActive) return;
            this._kbHeld.add(a);
            if (e.repeat && !this.held.has(a)) this.held.add(a);      // no new press, as in Input
            else this._down(a);
        });
        window.addEventListener('keyup', e => {
            const id = keyIdentity(e);
            const a = this._keysDown.get(id);
            if (!a) return;
            this._keysDown.delete(id);
            if ([...this._keysDown.values()].includes(a)) return;
            this._kbHeld.delete(a);
            if (_duoActive && !this._padHeld.has(a)) this._up(a);
        });
        // Same stuck-key protection as the main source (R198).
        window.addEventListener('blur', () => this.releaseAll());
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) this.releaseAll();
        });
    }

    _down(a) {
        if (!this.held.has(a)) {
            this.pressed.add(a);
            this.pressTimes.set(a, performance.now());
        }
        this.held.add(a);
    }

    _up(a) {
        if (this.held.has(a)) this.released.add(a);
        this.held.delete(a);
    }

    isPressed(a) { return this.pressed.has(a); }
    isHeld(a) { return this.held.has(a); }
    isReleased(a) { return this.released.has(a); }

    getAimStick() { return this.aimStick; }

    isBuffered(a) {
        const t = this.pressTimes.get(a);
        if (t == null) return false;
        return performance.now() - t < PRESS_BUFFER_MS;
    }

    consume(a) { this.pressTimes.delete(a); }

    axis() {
        const x = (this.isHeld('right') ? 1 : 0) - (this.isHeld('left') ? 1 : 0);
        const y = (this.isHeld('down') ? 1 : 0) - (this.isHeld('up') ? 1 : 0);
        return { x, y };
    }

    // Same contract as Input.aimFor but with no mouse source — right stick
    // when live, else key direction. Positional args accepted + ignored.
    aimFor() {
        if (this.aimActive) {
            return { x: this.aimVec.x, y: this.aimVec.y, angle: this.aimAngle };
        }
        const x = (this.isHeld('right') ? 1 : 0) - (this.isHeld('left') ? 1 : 0);
        const y = (this.isHeld('down') ? 1 : 0) - (this.isHeld('up') ? 1 : 0);
        if (x === 0 && y === 0) return { x: 1, y: 0, angle: 0 };
        const d = Math.hypot(x, y);
        return { x: x / d, y: y / d, angle: Math.atan2(y, x) };
    }

    rumble(strong = 1.0, weak = 0.5, ms = 120) {
        if (!_duoActive || input.gamepadIndex == null) return;
        const gp = navigator.getGamepads?.()[input.gamepadIndex];
        const act = gp?.vibrationActuator || gp?.hapticActuators?.[0];
        if (!act?.playEffect) return;
        act.playEffect('dual-rumble', {
            duration: ms,
            strongMagnitude: Math.min(1, Math.max(0, strong)),
            weakMagnitude: Math.min(1, Math.max(0, weak)),
        }).catch(() => {});
    }

    releaseAll() {
        this.held.clear();
        this.pressed.clear();
        this.released.clear();
        this.pressTimes.clear();
        this._kbHeld.clear();
        this._keysDown.clear();
        this._padHeld.clear();
        this._padStartWas = false;
        this.aimStick.x = this.aimStick.y = 0;
        this.aimActive = false;
        this._pollGamepad();                    // as in Input
        clearEdges(this);
        for (const a of ['start', 'pause']) input.pressed.delete(a);
    }

    update() {
        this._pollGamepad();
    }

    endFrame() {
        this.pressed.clear();
        this.released.clear();
    }

    _releasePad() {
        for (const action of this._padHeld) {
            if (!this._kbHeld.has(action)) this._up(action);
        }
        this._padHeld.clear();
        input._set('start', false);
        input._set('pause', false);
        this._padStartWas = false;
        this.aimStick.x = this.aimStick.y = 0;
        this.aimActive = false;
    }

    _pollGamepad() {
        if (!_duoActive) return;
        const gp = input._getGamepad();
        if (!gp) return;
        const dz = 0.35;
        const ax = gp.axes[0] || 0;
        const ay = gp.axes[1] || 0;
        this._set('left',  ax < -dz || gp.buttons[14]?.pressed);
        this._set('right', ax >  dz || gp.buttons[15]?.pressed);
        this._set('up',    ay < -dz || gp.buttons[12]?.pressed);
        this._set('down',  ay >  dz || gp.buttons[13]?.pressed);
        // START on P2's pad still pauses the shared game — forward the edge
        // into the MAIN input so pause/menu logic (which reads P1) sees it.
        const startDown = !!gp.buttons[9]?.pressed;
        input._set('start', startDown);
        input._set('pause', startDown);
        this._padStartWas = startDown;
        const actDown = {};
        for (const [b, a] of Object.entries(padmap)) {
            if (gp.buttons[b]?.pressed) actDown[a] = true;
        }
        for (const a of PAD_REBINDABLE_ACTIONS) this._set(a, !!actDown[a]);
        // Right stick for 360 aim.
        const rx = gp.axes[2] || 0;
        const ry = gp.axes[3] || 0;
        const stickActive = Math.hypot(rx, ry) > dz;
        this.aimStick.x = stickActive ? rx : 0;
        this.aimStick.y = stickActive ? ry : 0;
        if (stickActive) {
            const d = Math.hypot(rx, ry);
            this.aimVec.x = rx / d;
            this.aimVec.y = ry / d;
            this.aimAngle = Math.atan2(ry, rx);
            this.aimActive = true;
            this._stickAimAt = performance.now();
        }
    }

    // As for player 1: a stick at rest gives him back to whoever walks him.
    walkTakesAim() {
        if (this.aimActive && performance.now() - (this._stickAimAt || 0) > 500) this.aimActive = false;
    }

    _set(action, pressed) {
        if (pressed) {
            if (!this._padHeld.has(action)) {
                this._padHeld.add(action);
                this._down(action);
            }
        } else if (this._padHeld.has(action)) {
            this._padHeld.delete(action);
            if (!this._kbHeld.has(action)) this._up(action);
        }
    }
}

export const input2 = new SecondInput();

export function isDuoActive() { return _duoActive; }

// Flip the duo split on/off, which happens at every pause, card and menu. Rebuilds P1's keymap
// (dropping/restoring the P2 cluster) and hands the controller to whoever reads it now.
// What is held down stays down for whoever it belongs to, and is no new press. All of it used
// to be forgotten here: START, still down, ended the pause it had just begun, player 2's held
// fire chose in the menu, and player 1 stood still afterwards with his key pressed.
export function setDuoActive(on) {
    _duoActive = !!on;
    if (_duoActive && input.activeDevice === 'gamepad') input._useDevice(input._lastNonPadDevice);
    rebuildKeymap();
    input2._releasePad();
    input._releasePad();
    for (const id of input2._keysDown.keys()) input._keysDown.delete(id);
    for (const [source, keys, pointers] of [[input, input._keysDown, input._ptrHeld], [input2, _duoActive ? input2._keysDown : new Map(), []]]) {
        source._kbHeld = new Set(keys.values());
        source.held.clear();
        for (const a of [...source._kbHeld, ...pointers]) source.held.add(a);
    }
    input.mouseDx = input.mouseDy = 0;
    input._padRest = _duoActive ? 0 : PAD_REST;
    (_duoActive ? input2 : input)._pollGamepad();
    clearEdges(input);
    clearEdges(input2);
}

// Nothing has just been pressed or let go.
function clearEdges(source) {
    for (const edges of [source.pressed, source.released, source.pressTimes]) edges.clear();
}
