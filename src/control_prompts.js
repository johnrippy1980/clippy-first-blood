// One source of truth for cabinet and canvas prompts. Labels describe the
// effective maps, including stolen bindings, rather than controller defaults.
import { input, input2, isDuoActive, keysForAction, padButtonsForAction } from './input.js';

const KEYS = { ' ': 'Space', ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Escape: 'Esc' };
const COMPACT_KEYS = { Backspace:'BKSP', CapsLock:'CAPS', Control:'CTRL', Meta:'META', PageUp:'PGUP', PageDown:'PGDN', Delete:'DEL', Insert:'INS' };
const ARROWS = { left: '←', right: '→', up: '↑', down: '↓' };
const PAD = {
    xbox: ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'View', 'Menu', 'LS', 'RS', '↑', '↓', '←', '→', 'Home'],
    playstation: ['Cross', 'Circle', 'Square', 'Triangle', 'L1', 'R1', 'L2', 'R2', 'Share', 'Options', 'L3', 'R3', '↑', '↓', '←', '→', 'PS'],
};
const SHORT_PS = ['CROSS', 'CIRCLE', 'SQUARE', 'TRI'];
const TOUCH = { ...ARROWS, pause: '≡', start: 'Select', confirm: 'Select', back: 'Back',
    aimlock: '—', tag: 'Tag', aim: 'Arrows', mute: 'Sound' };

// What there is to do in each kind of stage, as its engine reads the buttons, and what it is
// called there: [on the touch button, in the side guide, in the short reminders]. What is not
// listed does nothing there. The reminders name the first few, so those come in that order.
const SCENE_CONTROLS = {
    play: { move: ['Arrows', 'Move / aim', 'move'], jump: ['Jump', 'Jump', 'jump'], shoot: ['Fire', 'Hold to fire', 'fire'],
        shield: ['Shield', 'Hold shield', 'shield'], grenade: ['Bomb', 'Grenade', 'grenade'],
        special: ['Dash', 'Special / dash', 'dash'], cycle: ['Swap', 'Swap weapon', 'swap'] },
    // Bonzi has one weapon, and his specials are on the grenade button.
    apePlay: { move: ['Arrows', 'Move / aim', 'move'], jump: ['Jump', 'Jump', 'jump'], shoot: ['Fire', 'Hold to fire', 'fire'],
        shield: ['Shield', 'Hold shield', 'shield'], grenade: ['Scream', 'Scream / hold: popups', 'scream'],
        special: ['Dash', 'Ram / dash', 'dash'] },
    doomPlay: { move: ['Arrows', 'Walk / turn', 'walk'], jump: ['Use', 'Open doors', 'open doors'], shoot: ['Fire', 'Hold to fire', 'fire'],
        shield: ['Map', 'Show the map', 'map'], cycle: ['Swap', 'Swap weapon', 'swap'] },
    turretPlay: { aim: ['Arrows', 'Aim', 'aim'], shoot: ['Fire', 'Hold to fire', 'fire'], grenade: ['Bomb', 'Throw a bomb', 'bomb'] },
    // Fists and furniture
    beatPlay: { move: ['Arrows', 'Walk', 'move'], jump: ['Jump', 'Jump', 'jump'], shoot: ['Punch', 'Punch', 'punch'],
        grenade: ['Throw', 'Throw something', 'throw'] },
    // The street where he still has his gun
    beatGun: { move: ['Arrows', 'Walk', 'move'], jump: ['Jump', 'Jump', 'jump'], shoot: ['Fire', 'Hold to fire', 'fire'] },
    // Up and down do nothing on the rail.
    fpsPlay: { sideways: true, move: ['Arrows', 'Move', 'move'], jump: ['Jump', 'Jump', 'jump'], shoot: ['Fire', 'Hold to fire', 'fire'] },
};
export const sceneControls = scene => SCENE_CONTROLS[scene];

// Which of them counts now. It stays the stage's own while the game is paused.
export function controlScene(game) {
    const platform = (game.player?.character || game.hero) === 'bonzi' ? 'apePlay' : 'play';
    if (game.bossPractice?.active || !['doomPlay', 'turretPlay', 'beatPlay', 'fpsPlay', 'pause', 'bossIntro'].includes(game.scene)) return platform;
    return game._doomMode ? 'doomPlay' : game._turretMode ? 'turretPlay' : game._fpsMode ? 'fpsPlay'
        : game._beatMode ? (game._beatEmUp?.meleeMode ? 'beatPlay' : 'beatGun') : platform;
}

export function padButtonPrompt(index, { compact = false } = {}) {
    if (compact && input.gamepadStyle === 'playstation' && index < 4) return SHORT_PS[index];
    return (PAD[input.gamepadStyle] || PAD.xbox)[index] || `B${index}`;
}

function actionLabel(action, { device = input.activeDevice, compact = false, player = 0, scene = 'play' } = {}) {
    if (device === 'touch') return (SCENE_CONTROLS[scene][action] || SCENE_CONTROLS.play[action])?.[0] || TOUCH[action] || '—';
    if (device === 'gamepad') {
        if (ARROWS[action]) return ARROWS[action];
        if (action === 'move') return compact ? 'L STICK' : 'Left stick / D-pad';
        if (action === 'aim') return compact ? 'R STICK' : 'Right stick';
        if (['pause', 'start', 'back'].includes(action)) return padButtonPrompt(9, { compact });
        if (action === 'mute') return 'Sound';
        // Fire confirms every menu. Jump also confirms many menus but is
        // Back in some, so it cannot serve as a universal confirm prompt.
        const buttons = padButtonsForAction(action === 'confirm' ? 'shoot' : action);
        if (buttons.length) return padButtonPrompt(buttons[0], { compact });
        // Start also emits pause, while Jump is Back in stage select.
        // When fire is unbound, only the fixed keyboard Enter shortcut is
        // a truthful confirm prompt across every menu.
        if (action === 'confirm') return 'Enter';
        return '—';
    }
    if (action === 'confirm' || action === 'start') return 'Enter';
    if (action === 'back' || action === 'pause') return 'Esc';
    if (action === 'move') return [actionPrompt('left', { device, compact }), actionPrompt('right', { device, compact })].join(' ');
    if (action === 'aim') return `Mouse / ${moveKeys(player) || 'move keys'}`;
    const keys = keysForAction(action, { player });
    const chosen = ARROWS[action] ? keys[0]
        : keys.find(key => key.length === 1 && key !== ' ') || keys[0];
    return chosen ? (KEYS[chosen] || chosen) : '—';
}

// Four keys as one word, if there is one.
function moveKeys(player) {
    const keys = ['up', 'left', 'down', 'right'].map(a => actionPrompt(a, { device: 'keyboard', player, compact: true }));
    return keys.join() === 'UP,LEFT,DOWN,RIGHT' ? 'arrows' : keys.every(k => k.length === 1 && k !== '-') ? keys.join('') : '';
}

// The game canvas uses an ASCII-only bitmap font. DOM help keeps readable
// symbols, while canvas callers request compact labels safe for that font.
export function actionPrompt(action, settings = {}) {
    const label = actionLabel(action, settings);
    if (!settings.compact) return label;
    return (COMPACT_KEYS[label] || label).replace(/←/g, 'LEFT').replace(/→/g, 'RIGHT').replace(/↑/g, 'UP').replace(/↓/g, 'DOWN')
        .replace(/≡/g, 'PAUSE').replace(/—/g, '-').replace(/[^\x20-\x7e]/g, '?').toUpperCase();
}

// How to open doors and find the way in the first-person stages, for the canvas.
export function firstPersonHelp() {
    const name = action => actionPrompt(action, { compact: true, scene: 'doomPlay' });
    return [`${name('jump')} OPENS DOORS`,
        input.activeDevice === 'touch' ? 'MAP SHOWS THE WAY' : `${name('shield')} FOR THE MAP`];
}

// The pause screen's two lines. The touch buttons carry their names already.
export function pauseHelp(scene) {
    if (scene === 'doomPlay') return firstPersonHelp();
    const controls = SCENE_CONTROLS[scene], touch = input.activeDevice === 'touch';
    const line = action => `${actionPrompt(action, { compact: true, scene })} ${controls[action][2].toUpperCase()}`;
    const buttons = touch ? [] : ['jump', 'shoot', 'grenade', 'shield'].filter(a => controls[a]).map(line);
    // Bonzi has one more, on two lines of three if they fit the panel. If not, he goes without.
    const hold = scene === 'apePlay' && `HOLD ${actionPrompt('grenade', { compact: true, scene })} POPUPS`;
    const three = hold && [buttons.slice(0, 3), [...buttons.slice(3), hold]].every(l => l.join(' / ').length <= 29);
    if (three) buttons.push(hold);
    const n = three ? 3 : 2;
    return [controls.aim && line('aim'), buttons.slice(0, n).join(' / '), buttons.slice(n).join(' / ')].filter(Boolean);
}

// WASD and Space do what the arrows and Z do, and suit a hand that is not on the mouse.
// Only while they are bound to that, and not in DUO, where they are player 2's.
export function mouseHandHelp(scene, duo) {
    const { move, jump, sideways } = SCENE_CONTROLS[scene];
    if (duo || !move || input.activeDevice !== 'keyboard') return '';
    const bound = (action, key) => keysForAction(action).includes(key);
    const says = [];
    if (sideways) { if (bound('left', 'A') && bound('right', 'D')) says.push('A and D move'); }
    else if (['up', 'left', 'down', 'right'].every((a, i) => bound(a, 'WASD'[i]))) says.push(`WASD ${move[2]}s`);
    if (bound('jump', ' ')) says.push(`Space ${jump[2].replace(/^\w+/, '$&s')}`);
    return says.length ? `Playing with the mouse? ${says.join(', ')}.` : '';
}

// What each of two players presses in DUO (see P2_KEYMAP). A controller belongs to
// player 2; player 1 has the keyboard and mouse, or the touch buttons.
export const duoPad = () => input.gamepadIndex != null;
export const duoTouch = () => input._lastNonPadDevice === 'touch';
export function duoPrompt(player, action, { pad = duoPad(), compact = true } = {}) {
    const device = player === 2 ? (pad ? 'gamepad' : 'keyboard') : duoTouch() ? 'touch' : 'keyboard';
    if (action !== 'move' || device !== 'keyboard') return actionPrompt(action, { device, player, compact });
    const word = moveKeys(player);
    if (word) return compact ? word.toUpperCase() : word;
    return compact ? 'CUSTOM' : ['up', 'left', 'down', 'right'].map(a => actionPrompt(a, { device, player, compact: true })).join('/');
}
// For a sign over one of them: what he presses, whoever he is.
export const promptFor = (source, action) => source === input2 ? duoPrompt(2, action)
    : isDuoActive() ? duoPrompt(1, action) : actionPrompt(action, { compact: true });

export function menuPrompt({ compact = false, scene = null } = {}) {
    const touch = input.activeDevice === 'touch';
    // Scenes where "choose and confirm" would be wrong say what does work.
    if (!compact && scene === 'title') return touch ? 'Tap to start' : `${actionPrompt('confirm')} to start`;
    if (!compact && (scene === 'story' || scene === 'bonziDefeat')) {
        return touch ? 'Tap to continue · Back skips the story' : `${actionPrompt('confirm')} continues · ${actionPrompt('back')} skips the story`;
    }
    if (scene === 'options' && !touch) {
        const change = input.activeDevice === 'gamepad' ? 'D-PAD' : `${actionPrompt('left', { compact })}/${actionPrompt('right', { compact })}`;
        return compact ? `${change} CHANGE  ${actionPrompt('back', { compact })} BACK` : `${change} change a setting · ${actionPrompt('back')} back`;
    }
    if (touch) return compact ? 'TAP TO SELECT' : 'Tap a menu item · Select confirms · Back returns';
    if (compact) {
        const choose = input.activeDevice === 'gamepad' ? 'D-PAD'
            : `${actionPrompt('up', {compact:true}).slice(0,4)}/${actionPrompt('down', {compact:true}).slice(0,4)}`;
        return `${choose} ${actionPrompt('confirm', {compact:true})} OK ${actionPrompt('back', {compact:true})} BACK`;
    }
    const choose = input.activeDevice === 'gamepad' ? 'D-pad' : `${actionPrompt('up')} ${actionPrompt('down')}`;
    return `${choose} Choose · ${actionPrompt('confirm', { compact })} confirm · ${actionPrompt('back', { compact })} back`;
}

export function deviceName() {
    if (input.activeDevice === 'gamepad') return input.gamepadStyle === 'playstation' ? 'PlayStation controller active' : 'Controller active';
    if (input.activeDevice === 'touch') return 'Touch controls active';
    return 'Keyboard + mouse active';
}
