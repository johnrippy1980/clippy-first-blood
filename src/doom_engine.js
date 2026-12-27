// R423: Doom-style free-roam first-person raycaster. SNES-resolution
// (256×224) so it slots into the existing scene pipeline alongside the
// platformer / fps-arena / beat-em-up engines. No WebGL, no build step —
// pure vertical-column raycasting on a 2D tile grid (Wolfenstein 3D era).
//
// Phase 1 (R423a, this file): movement + walls + ceiling/floor + minimap.
// Painted wall textures, enemies-as-billboards, gun HUD, and pickups land
// in follow-up phases.

import { GAME } from './constants.js';
import { input } from './input.js';
import { audio } from './audio.js';
import { sprites } from './sprites.js';
import { drawText, drawTextOutlined, textWidth } from './pixelfont.js';
import { actionPrompt, firstPersonHelp } from './control_prompts.js';
import { achievements } from './achievements.js';
import { options, DIFFICULTY_MULTS, difficultyMults } from './options.js';
import { doomProjectileAlive, drawDoomProjectile } from './r724-doom-projectiles.js';
import { DoomDefeats, DoomHitMasks, drawDoomDefeat } from './r725-doom-defeats.js';
import { drawHurtEdge } from './combat_cues.js';
import { drawLives } from './hud.js';
import { DoomPartner } from './doom_partner.js';
import { relicDamage, relicHurt, relicSpeed, relicWait } from './relics.js';

const W = GAME.W;
const H = GAME.H;
// R492: Doom-1 style HUD bar — taller (40px) to fit central face panel
// flanked by HP/ammo on left + keys/weapons on right, with bordered
// sub-panels.
const HUD_H = 40;
const VIEW_H = H - HUD_H;
const NUM_COLS = W;                 // one ray per pixel column
const FOV = Math.PI / 3;            // 60° — matches Doom 1
const MOVE_SPEED = 0.06;            // tiles per frame
const STRAFE_SPEED = 0.05;
const TURN_SPEED = 0.045;           // radians per frame
const prompt = action => actionPrompt(action, { compact: true, scene: 'doomPlay' });
// R723: art follows the shot, not its warning. This visual clock never
// gates combat: six firing frames followed by six resting-body frames.
const BOSS_FIRE_ART_FRAMES = 6;
const BOSS_RECOVERY_ART_FRAMES = 6;

// Wall palette per tile id — flat colors for phase 1 so we can verify the
// raycaster math before sinking painted textures into it. ids 1+ are solid.
//   1 = cubicle divider (grey carpet)
//   2 = exec wall (dark wood)
//   3 = server-room glass (cyan)
//   4 = bathroom tile (white)
//   5 = vending machine (red)
const WALL_LIGHT = {
    1: { ns: '#7a7a82', ew: '#5e5e66' },   // cubicle
    2: { ns: '#624028', ew: '#4a2e1a' },   // exec
    3: { ns: '#5090b0', ew: '#3a7090' },   // glass
    4: { ns: '#d0d0d8', ew: '#a8a8b0' },   // bathroom
    5: { ns: '#c04030', ew: '#902820' },   // vending
    // R587: flat-color fallbacks for the four new office faces (only used if
    // the texture fails to load — normally these render from their PNGs).
    12: { ns: '#e0e2dc', ew: '#b4b6b0' },  // whiteboard
    13: { ns: '#788078', ew: '#5a625a' },  // blinds
    14: { ns: '#b08450', ew: '#86643c' },  // corkboard
    15: { ns: '#969aa0', ew: '#74787e' },  // elevator
    // R423e: door tiles. 10 = plain door (opens on touch), 12 = red-key,
    // 13 = yellow-key, 14 = blue-key. Doors stay solid until opened; once
    // opened, the engine deletes them from the map. Switches (20) flip
    // adjacent doors. Exit pad (30) is a non-solid trigger.
    10: { ns: '#806040', ew: '#604030', kind: 'door' },
    12: { ns: '#c02020', ew: '#902020', kind: 'doorKey', key: 'red' },
    13: { ns: '#c0c020', ew: '#909020', kind: 'doorKey', key: 'yellow' },
    14: { ns: '#2080c0', ew: '#205090', kind: 'doorKey', key: 'blue' },
    20: { ns: '#4060c0', ew: '#283c80', kind: 'switch' },
    30: { ns: '#50ff70', ew: '#208040', kind: 'exit', soft: true },
};
const USABLE_FACE = { door: 'doom_wall_2', doorKey: 'doom_blast_door', switch: 'doom_switch_up', switchUsed: 'doom_switch_down' };
// The lamp over a keyed door, lit in the key's colour: its place in the painting
// (columns, rows, of 128).
const DOOR_LAMP = { x0: 15, x1: 113, y0: 3, y1: 12, red: '#ff3a30', yellow: '#ffd51e', blue: '#3a8cff' };
// Height of the things on the floor, as a part of the wall's.
const ITEM_HEIGHT = { barrel: 0.68, health: 0.4, ammo: 0.42, shells: 0.32, key: 0.44, weapon: 0.27, blast: 0.95 };
// Wall faces that ring when a bullet hits them: racks behind glass, machines, blinds.
const METAL_FACES = new Set([3, 5, 7, 8, 9, 13]);
// What the building does by itself, out of sight: how loud, and how many seconds pass
// before the next of its kind, at least and at most. There is water only in the sewer.
const AMBIENCE = [
    { name: 'waterDrip', gain: 0.6, every: [5, 12], theme: 'sewer' },
    { name: 'sewerPlop', gain: 0.75, every: [6, 18], theme: 'sewer' },
    { name: 'electricalSpark', gain: 0.35, every: [12, 28] },
    { name: 'metalCreak', gain: 0.5, every: [18, 45] },
    { name: 'distantGunfire', gain: 0.6, every: [20, 45] },
    { name: 'windHowl', gain: 0.65, every: [25, 55] },
];
// Soft = walk-through (non-solid). Exit pad qualifies; doors don't.
function isSolidTile(id, openedDoors) {
    if (!id) return false;
    if (openedDoors && openedDoors.has(id + '_open')) return false;
    const info = WALL_LIGHT[id];
    if (!info) return id > 0;   // unknown id treated as wall
    return !info.soft;
}

// Default test map — 16×16 grid, walls around the edges plus a few inner
// dividers so movement + collision are clear from the get-go.
const DEFAULT_MAP = [
    [1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1],
    [1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1],
    [1,0,0,0,0,1,1,0,0,0,0,2,2,0,0,1],
    [1,0,0,0,0,0,0,0,0,0,0,0,2,0,0,1],
    [1,0,0,1,0,0,0,3,3,0,0,0,0,0,0,1],
    [1,0,0,1,0,0,0,0,0,0,0,5,0,0,0,1],
    [1,0,0,1,0,0,0,0,0,0,0,0,0,0,0,1],
    [1,0,0,0,0,0,4,4,4,4,0,0,0,0,0,1],
    [1,0,0,0,0,0,4,0,0,4,0,0,2,2,0,1],
    [1,0,0,0,0,0,4,0,0,0,0,0,2,0,0,1],
    [1,0,0,0,0,0,4,4,4,4,0,0,0,0,0,1],
    [1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1],
    [1,0,0,1,1,0,0,0,3,3,0,0,0,0,0,1],
    [1,0,0,1,1,0,0,0,0,0,0,0,0,0,0,1],
    [1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1],
    [1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1],
];

export class DoomEngine {
    constructor(stageData, ctx, game) {
        this.ctx = ctx;
        this.game = game;
        this.data = stageData;
        this.t = 0;

        // R690: campaign difficulty, same table the platformer applies (R649).
        // `taken` maps to integer survivability (maxHp = 6/taken → easy 12 /
        // normal 6 / hard 4) instead of fractional per-hit damage: this engine's
        // 1-2dmg heart model and the rage-at-last-bar trigger both assume
        // integer HP. Daily runs pin normal so fixed mods stay comparable
        // across players (same rule as game.js).
        const diff = game?.dailyMode ? DIFFICULTY_MULTS.normal : difficultyMults();
        this._diffEnemyHp = diff.enemyHp;
        // Bosses scale at half strength — mirrors the platformer's boss rule
        // (enemies.js) so hard mode doesn't turn them into HP sponges.
        this._diffBossHp = 1 + (diff.enemyHp - 1) * 0.5;
        this._playerMaxHp = Math.max(2, Math.round(6 / diff.taken));

        this.map = stageData.doomMap || DEFAULT_MAP;
        this.mapW = this.map[0].length;
        this.mapH = this.map.length;

        // Find a starting empty tile in the middle area
        let startX = 2.5, startY = 2.5;
        if (stageData.doomStart) {
            startX = stageData.doomStart.x;
            startY = stageData.doomStart.y;
        }
        // Player state (in tile coordinates; angle in radians)
        this.player = {
            x: startX,
            y: startY,
            angle: stageData.doomStart?.angle || 0,
            hp: this._playerMaxHp,
            maxHp: this._playerMaxHp,
            lives: 3,
            iframes: 0,
            score: 0,
            kills: 0,         // R489: kill counter rolls into achievements
            // R418: rage parity with the other engines
            rageFrames: 0,
            rageMaxFrames: 300,
            rageUsedThisStage: false,
            // R423b: weapon inventory. mg/shotgun/chainsaw/bfg. Only mg owned
            // at spawn; pickups grant the others. weaponIdx is the active slot.
            weapons: {
                mg:       { owned: true,  cooldown: 0, rate: 4,  ammo: Infinity, name: 'MG' },
                shotgun:  { owned: false, cooldown: 0, rate: 28, ammo: 0,        name: 'SHOTGUN' },
                chainsaw: { owned: false, cooldown: 0, rate: 6,  ammo: Infinity, name: 'CHAINSAW' },
                bfg:      { owned: false, cooldown: 0, rate: 90, ammo: 0,        name: 'BFG' },
            },
            weaponIdx: 0,   // 0=mg, 1=shotgun, 2=chainsaw, 3=bfg
            muzzleFlash: 0, // counts down; > 0 = draw flash overlay
        };

        // Z-buffer per column for sprite occlusion.
        this.zbuffer = new Float32Array(NUM_COLS);

        // R423e: door state. doorsOpened = Set of "x,y" strings for tiles
        // that have been opened (the engine treats them as empty afterward).
        // keys = Set of {'red','yellow','blue'} collected.
        // entities = pickups + enemies + boss, each {x,y,kind,...}.
        this.doorsOpened = new Set();
        this.keys = new Set();
        this.entities = [];
        this.bullets = [];
        this.defeats = new DoomDefeats();
        this.hitMasks = new DoomHitMasks(sprites);
        this.partner = new DoomPartner({
            inSight: () => this._foesInSight(),
            project: (e) => this._project(e),
            hit: (e, dmg) => this._strike(e, relicDamage(this.player, dmg)),
            heard: (name, e) => this._heard(name, e, { reach: 20 }),
        });
        // Spawn entities from stage data (clones, keys, pickups, boss).
        const spawns = stageData.doomEntities || [];
        for (const s of spawns) {
            const entity = Object.assign({ alive: true }, s);
            if (entity.kind === 'boss') {
                entity._attackArtT = 0;
                entity._charging = false;
                entity._chargeT = 0;
            }
            this.entities.push(entity);
        }
        this.bossKind = stageData.doomBoss || null;
        this.maxCombo = 0;           // for the results
        this._levelCleared = false;
        this._exitT = 0;
        // Use-action edge detector for door interaction (R423e). The 'jump'
        // action is reused as "USE" since Doom-2 binds Use to space; here
        // space = jump in the global keymap.
        this._useEdge = false;
        // A fresh engine must be ready to accept its first weapon swap.
        // The strict zero guard in _pollWeaponSwitch rejects undefined.
        this._weaponSwapT = 0;
        this._weaponSwapTarget = null;
        this._pendingSwitch = null;
        this._later = [];            // what follows something in a moment: _after()
        this._sawIdleT = 0;
        // The first noise comes while the camera still turns, the others when they like.
        this._ambience = AMBIENCE.filter(a => !a.theme || a.theme === stageData.theme)
            .map((a, i) => ({ ...a, t: i ? Math.random() * a.every[1] * 60 : 40 }));

        // R423b: click-to-lock-mouse. Listener installed once; the engine
        // owns the canvas listener so other scenes aren't affected (the
        // pointer is auto-released on scene change).
        this._installPointerLockOnce();

        // R442: level intro fly-through — spin the camera 360° at spawn.
        // R566: cut 240→90 frames (4s → 1.5s). The 4-second forced spin felt
        // like the controls were broken — players consistently thought they
        // were stuck spinning in circles. 1.5s is a quick taste of the room
        // without overstaying its welcome.
        this._introT = 90;
        this._introStartAngle = this.player.angle;
    }

    _installPointerLockOnce() {
        if (typeof document === 'undefined') return;
        if (DoomEngine._lockListenerInstalled) return;
        const canvas = document.getElementById('screen');
        if (!canvas) return;
        canvas.addEventListener('click', () => {
            // Only request when a Doom scene is the active engine; cheap
            // guard so we don't capture pointer in other scenes.
            const g = (typeof window !== 'undefined') ? window.__game : null;
            if (g && g._doomEngine && g.scene === 'doomPlay') {
                input.requestPointerLock?.();
            }
        });
        DoomEngine._lockListenerInstalled = true;
    }

    update() {
        // R420 parity — hitstop / slow-mo for boss kills
        if (this._hitStopFrames > 0) { this._hitStopFrames--; return; }
        if (this._slowMoFrames > 0) {
            this._slowMoFrames--;
            this._slowMoSkip = !this._slowMoSkip;
            if (this._slowMoSkip) return;
        }
        this.t++;
        if (this._toasts) this._toasts = this._toasts.filter(m => --m.life > 0);
        this.hitMasks.prepare(sprites);
        // What was to follow by now (_after)
        const later = this._later;
        this._later = [];
        for (const l of later) { if (--l.t > 0) this._later.push(l); else l.act(); }
        this._roomTone();
        // R442: level intro fly-through — spin camera + lock input
        if (this._introT > 0) {
            this._introT--;
            // R566: total matches the _introT seed (was 240, now 90).
            const total = 90;
            const t = (total - this._introT) / total;
            this.player.angle = this._introStartAngle + t * Math.PI * 2;
            // Skip on input
            if (input.isPressed?.('shoot') || input.isPressed?.('jump') || input.isPressed?.('start')) {
                this._introT = 0;
                this.player.angle = this._introStartAngle;
            }
            return;   // skip player control during intro
        }
        this._tickPlayer();
        this.partner.tick();
        // R484: low-HP heartbeat at HP ≤ 1 — same cadence as platformer
        if (this.player.hp <= 1 && this.player.hp > 0) {
            this._hbTick = (this._hbTick || 0) + 1;
            if (this._hbTick >= 50) {   // ~0.83s between beats
                audio.sfx?.('heartbeat');
                this._hbTick = 0;
            }
        } else {
            this._hbTick = 0;
        }
    }

    _tickPlayer() {
        const ax = input.axis();
        const p = this.player;
        const rageMul = p.rageFrames > 0 ? 1.5 : 1;
        // R423b: modern Doom controls.
        //  W/S = forward/back (axis.y, negative = up = forward)
        //  A/D = STRAFE left/right (axis.x)
        //  Mouse X = turn (yaw)
        // Mouse-look — consume delta. Scaled so a slow drag turns naturally.
        const md = input.getMouseDelta?.() || { dx: 0, dy: 0 };
        if (md.dx) p.angle += md.dx * 0.0035 * rageMul;
        // R453: gamepad right-stick X for yaw
        const padTurn = input.getGamepadTurn?.() || 0;
        if (Math.abs(padTurn) > 0.1) p.angle += padTurn * 0.04 * rageMul;
        // Left/right turns the view unless something else does: mouse look or a
        // right stick. Without this a keyboard player faced one way all level.
        // Holding the aim-lock key sidesteps, the old "strafe on" habit.
        const keysTurn = input.activeDevice === 'touch' || (input.activeDevice === 'keyboard'
            && !input.pointerLocked && !input.isHeld('aimlock'));
        // The first frames turn slowly, so a tap is fine enough to aim with.
        this._turnHeld = keysTurn && ax.x ? (this._turnHeld || 0) + 1 : 0;
        if (this._turnHeld) p.angle += ax.x * (this._turnHeld < 8 ? 0.016 : TURN_SPEED) * rageMul;
        const fromX = p.x, fromY = p.y;
        // Forward/back (along view vector)
        if (Math.abs(ax.y) > 0.1) {
            const sp = MOVE_SPEED * rageMul * (ax.y < 0 ? 1 : -0.7) * relicSpeed(p);
            this._moveBy(Math.cos(p.angle) * sp, Math.sin(p.angle) * sp);
        }
        // Strafe (perpendicular to view vector)
        if (!keysTurn && Math.abs(ax.x) > 0.1) {
            const sp = STRAFE_SPEED * rageMul * (ax.x > 0 ? 1 : -1) * relicSpeed(p);
            // Right perpendicular = (cos(a+90°), sin(a+90°)) = (-sin a, cos a)
            this._moveBy(-Math.sin(p.angle) * sp, Math.cos(p.angle) * sp);
        }
        this._footsteps(p.x - fromX, p.y - fromY);
        // Shared cycle action supports keyboard remaps, touch and controller;
        // number keys remain direct weapon-slot shortcuts.
        this._pollWeaponSwitch();
        // Fire on shoot held (cooldown gated)
        const w = this._activeWeapon();
        if (w.cooldown > 0) w.cooldown--;
        // R504: BFG charge-up. When player holds shoot with BFG active +
        // ammo + cooldown ready, tick chargeT up to 30. At 30, fire.
        // Releasing shoot mid-charge cancels (preserves ammo).
        const isBFG = (w === p.weapons.bfg);
        // Another gun in his hands ends the charge, and its whine.
        if (!isBFG && this._bfgChargeT != null) { this._bfgChargeT = null; audio.hush?.('bfgCharge'); }
        if (isBFG && w.cooldown <= 0 && w.owned && w.ammo > 0) {
            if (input.isHeld?.('shoot')) {
                if (this._bfgChargeT == null) this._bfgChargeT = 0;
                this._bfgChargeT++;
                // Audio cue at start of charge
                if (this._bfgChargeT === 1) audio.sfx?.('bfgCharge');
                if (this._bfgChargeT >= 30) {
                    this._fire();
                    this._bfgChargeT = null;
                }
            } else if (this._bfgChargeT != null && this._bfgChargeT > 0) {
                // Released mid-charge — cancel
                this._bfgChargeT = null;
                audio.hush?.('bfgCharge');
                audio.sfx?.('electricalSpark');     // it leaks away: no shot will come
            }
        } else if (input.isHeld?.('shoot') && w.cooldown <= 0 && w.owned && (w.ammo > 0 || w.ammo === Infinity)) {
            this._fire();
        } else if (input.isPressed?.('shoot') && w.ammo <= 0) audio.sfx?.('grenadeFail');   // click: empty
        if (p.muzzleFlash > 0) p.muzzleFlash--;
        if (p.rageFrames > 0 && --p.rageFrames === 0) audio.sfx?.('rageEnd');      // he can be hurt again
        if (p.iframes > 0) p.iframes--;
        // The saw's motor ticks over for as long as he holds it. While it cuts, that is
        // heard instead (_fire), and the two fade into each other.
        if (p.weaponIdx !== 2 || input.isHeld?.('shoot')) this._sawIdleT = 0;
        else if (--this._sawIdleT <= 0) {
            this._sawIdleT = 20;
            audio.sfx?.('chainsawIdle');
        }
        // R423e: USE (Space/jump) — try to open a door / hit a switch
        if (input.isPressed?.('jump') && !this._useEdge) {
            this._useEdge = true;
            this._tryUse();
        } else if (!input.isHeld?.('jump')) {
            this._useEdge = false;
        }
        // R436: automap toggle. On the shield button, which does nothing else
        // here; sharing the swap button blacked out the fight at every swap.
        if (input.isPressed?.('shield')) {
            this._automapOpen = !this._automapOpen;
            audio.sfx?.('select');
        }
        // R423e: tick entities (pickups, enemies, bullets, floaters)
        this._tickEntities();
        this._tickBullets();
        // R424: trigger BOSS_INTRO cinematic the first time the player gets
        // within line-of-sight + 5 tiles of the boss. Pauses Doom updates
        // automatically since the scene routes to SCENE.BOSS_INTRO.
        if (!this._bossIntroFired) {
            const boss = this.entities.find(e => e.alive && e.kind === 'boss');
            if (boss) {
                const d = Math.hypot(boss.x - p.x, boss.y - p.y);
                if (d < 5 && this._hasLOS(p.x, p.y, boss.x, boss.y)) {
                    this._bossIntroFired = true;
                    this._bossGreets = true;     // with a laugh, once his card is gone
                    const game = (typeof window !== 'undefined') ? window.__game : null;
                    if (game) {
                        // Reuse the platformer boss-intro flow — it auto-reads
                        // STAGES[currentStage].boss for the painted plate.
                        game.scene = 'bossIntro';
                        game._bossIntro = { age: 0, done: false };
                        // R437: swap to heavier track when boss intro fires.
                        // Both Doom stages get 'arenaBoss' (heavier than the
                        // corridor track). audio.playTrack handles crossfade.
                        audio.playTrack?.('arenaBoss');
                        // R566n: dramatic "OH SHIT" sting at scene entry —
                        // sub stab + dissonant tritone + cymbal. Sells the
                        // moment-of-encounter beat.
                        audio.sfx?.('bossSpotted');
                    }
                }
            }
        }
        // R440: Exit pad detection + proximity hint
        if (this._exitTilePos && !this._levelCleared) {
            const d = Math.hypot(this._exitTilePos.x - p.x, this._exitTilePos.y - p.y);
            if (d < 4 && !this._exitHintFired) {
                this._exitHintFired = true;
                this._toast('STEP INTO THE GREEN LIGHT');
            }
        }
        // The light can be found by ear, too. It hums as it pulses (_drawExitPillar).
        if (this._exitTilePos && this.t % 6 === 0) this._heard('exitBeam', this._exitTilePos, { reach: 16, gain: 0.8 + 0.2 * Math.sin(this.t * 0.2) });
        if (this._onExitPad() && !this._levelCleared) {
            this._levelCleared = true;
            this._exitT = 0;
            audio.sfx?.('powerup');
            const game = (typeof window !== 'undefined') ? window.__game : null;
            game?.triggerScreenFlash?.(20, '#80ff80', 0.6);
        }
        if (this._levelCleared) {
            this._exitT++;
            if (this._exitT > 90) {
                // Trigger stage clear via the game's stageClear path
                const game = (typeof window !== 'undefined') ? window.__game : null;
                if (game) {
                    // Mark stage cleared so existing chain logic fires
                    game._stageClearReason = 'doomExit';
                    // R470: invoke the proper clear hook so achievement
                    // stats roll up (stagesCleared, scores, etc.). Without
                    // this the doom-stage achievements never fire because
                    // the runStats roll-up only runs on _onStageClear.
                    try {
                        if (game._onStageClear) game._onStageClear();
                    } catch (e) {}
                    game._fadeTo('stageClear');
                    this._levelCleared = false;   // don't refire
                }
            }
        }
    }

    _onExitPad() {
        const mx = Math.floor(this.player.x);
        const my = Math.floor(this.player.y);
        if (mx < 0 || my < 0 || mx >= this.mapW || my >= this.mapH) return false;
        return this.map[my][mx] === 30;
    }

    _tickEntities() {
        const p = this.player;
        this.defeats.update(this.t);
        for (const e of this.entities) {
            if (!e.alive) continue;
            if (e.kind === 'floater') {
                e.life--;
                if (e.life <= 0) e.alive = false;
                continue;
            }
            // R432: corpse puddle expires after its life ticks. Doesn't block
            // player movement (kind isn't 'clone' so not solid).
            if (e.kind === 'puddle' || e.kind === 'blast') {
                e.life--;
                if (e.life <= 0) e.alive = false;
                continue;
            }
            // R433: bullet-impact spark — drifts for a few frames then dies
            if (e.kind === 'spark') {
                e.x += e.vx || 0;
                e.y += e.vy || 0;
                e.life--;
                if (e.life <= 0) e.alive = false;
                continue;
            }
            // R452: wall decal — static, just ticks toward expiration
            if (e.kind === 'decal') {
                e.life--;
                if (e.life <= 0) e.alive = false;
                continue;
            }
            // Pickup: collide with player within 0.6 tiles
            if (e.kind === 'key' || e.kind === 'ammo' || e.kind === 'health' || e.kind === 'weapon') {
                const d = Math.hypot(e.x - p.x, e.y - p.y);
                // Keep scarce health available until it can heal, matching
                // platformer pickups. A terminal death must not collect a
                // nearby pack and revive while Game Over is already queued.
                if (d < 0.6 && p.hp > 0 && (e.kind !== 'health' || p.hp < p.maxHp)) {
                    this._applyPickup(e);
                    e.alive = false;
                }
                continue;
            }
            // Enemy AI: chase player, shoot if line-of-sight + in range
            if (e.kind === 'clone' || e.kind === 'boss') {
                this._tickEnemy(e);
            }
            // R451: barrel — static target until shot, then explodes
            if (e.kind === 'barrel') {
                if (e.hp == null) e.hp = 2;
                if (e.hitFlash > 0) e.hitFlash--;
                // Render-only entity, no AI tick
            }
        }
        // Compact dead entities occasionally
        if (this.t % 60 === 0) {
            this.entities = this.entities.filter(e => e.alive);
        }
    }

    _applyPickup(e) {
        const p = this.player;
        const game = (typeof window !== 'undefined') ? window.__game : null;
        if (e.kind === 'key') {
            this.keys.add(e.color);
            audio.sfxAt?.('unlock', 2.2);
            audio.sfx?.('pickup');
            this._toast(`+ ${e.color.toUpperCase()} KEYCARD`);
            // R448: key pickup flash in the key color
            const col = e.color === 'red' ? '#ff5050' : e.color === 'yellow' ? '#ffff60' : '#5090ff';
            game?.triggerScreenFlash?.(8, col, 0.3);
            // R499: trigger HUD key pulse so the new slot draws attention
            this._keyPulseT = 45;
            this._keyPulseColor = e.color;
        } else if (e.kind === 'health') {
            p.hp = Math.min(p.maxHp, p.hp + (e.amount || 2));
            // R566h: dedicated health pickup — organic sine pulse + whoosh,
            // no chime. Reads as resource absorbed, not menu confirm.
            audio.sfx?.('pickup_health');
            this._toast(`+${e.amount || 2} HP`);
            // R448: green pulse flash on health pickup
            game?.triggerScreenFlash?.(6, '#50ff70', 0.25);
        } else if (e.kind === 'ammo') {
            const target = e.weapon || 'shotgun';
            const w = p.weapons[target];
            if (w) {
                w.ammo = (w.ammo === Infinity ? Infinity : (w.ammo || 0) + (e.amount || 8));
                // R566h: ammo gets click+magazine slap — mechanical, not chime.
                audio.sfx?.('pickup_ammo');
                this._toast(`+${e.amount || 8} ${target.toUpperCase()}`);
                // R448: yellow pulse flash on ammo pickup
                game?.triggerScreenFlash?.(4, '#ffe070', 0.18);
            }
        } else if (e.kind === 'weapon') {
            const target = e.weapon;
            if (target && p.weapons[target]) {
                const w = p.weapons[target];
                w.owned = true;
                if (w.ammo !== Infinity && w.ammo < (e.amount || 12)) w.ammo = (e.amount || 12);
                // Auto-switch to new weapon
                const keys = ['mg', 'shotgun', 'chainsaw', 'bfg'];
                p.weaponIdx = keys.indexOf(target);
                // R566o: per-weapon pickup voice. Each weapon's pickup
                // hints at its character (MG=chunk, shotgun=shell-rack,
                // chainsaw=sputter, BFG=hum-charge). Was generic powerup.
                audio.sfx?.('pickup_' + target);
                if (target === 'chainsaw') this._sawIdleT = 50;     // he starts it first, that takes a second
                this._toast(`GOT ${w.name}!`);
                // Big screen flash for weapon pickup
                const game = (typeof window !== 'undefined') ? window.__game : null;
                game?.triggerScreenFlash?.(10, '#ffe070', 0.45);
                // R437: BFG is the secret weapon — extra fanfare
                if (target === 'bfg') {
                    audio.sfx?.('secretFound');
                    game?.triggerScreenFlash?.(20, '#50ff80', 0.6);
                    this._toast('SECRET FOUND!');
                    // R470: stat bump for the 'bfg_secret' achievement
                    achievements.update?.({ bfgFound: 1 });
                }
            }
        }
    }

    _tickEnemy(e) {
        const p = this.player;
        const isBoss = e.kind === 'boss';
        if (isBoss && e._attackArtT > 0) e._attackArtT--;
        // R439: boss HP scaled per kind. UZIS = 120, WHEELCHAIR = 200 (tougher).
        // They were 40 and 70, under five seconds of the starting gun.
        // R690: campaign difficulty folds in — same Math.ceil formula as the
        // platformer's spawn path, bosses at the half-strength rate.
        if (e.hp == null) {
            if (isBoss) {
                const base = (this.bossKind === 'SPINDLER_WHEELCHAIR') ? 200 : 120;
                e.hp = Math.max(1, Math.ceil(base * this._diffBossHp));
            } else {
                e.hp = Math.max(1, Math.ceil(4 * this._diffEnemyHp));
            }
            e.maxHp = e.hp;
        }
        if (e.fireCD == null) e.fireCD = 60 + (Math.random() * 60) | 0;
        if (e.hitFlash == null) e.hitFlash = 0;
        if (e.hitFlash > 0) e.hitFlash--;
        // He waits where the map put him until they have met. Walking at the
        // player through the walls, he ended up right behind his own door.
        if (isBoss && !this._bossIntroFired) return;
        if (isBoss && this._bossGreets) {
            this._bossGreets = false;
            this._says(e, 'doctorLaugh', 60, 20);
        }
        const dx = p.x - e.x;
        const dy = p.y - e.y;
        const dist = Math.hypot(dx, dy);
        // R444: wake-up gate. Clones idle until they first sight the player.
        // Bosses always alert (they're behind a keycard door, no surprise).
        if (!isBoss && !e._alerted) {
            // Alert range = 9 tiles + LOS. Once alerted, stay alerted forever.
            if (dist < 9 && this._hasLOS(e.x, e.y, p.x, p.y)) {
                e._alerted = true;
                e._wakeT = 30;       // 30-frame stagger before they start chasing
                this._floatText('!', e.x, e.y - 0.5);
                // R566h: dedicated enemy-spot snarl, not the player's hurt grunt.
                // Reads as "thing in the corridor saw you" not "you took damage."
                this._heard('enemySpot', e, { reach: 16 });
            } else {
                // It waits where it is. Who listens hears it breathe round the corner.
                if (dist < 9) this._breathes(e, 300, { reach: 9, gain: 0.6 });
                return;
            }
        }
        if (e._wakeT > 0) { e._wakeT--; return; }   // stagger before chase
        // R439: phase 2 kicks in at <50% HP for bosses — faster + more shots
        const phase2 = isBoss && (e.hp / e.maxHp < 0.5);
        if (phase2 && !e._phase2Announced) {
            e._phase2Announced = true;
            e._attackArtT = 0;
            this._floatText('!!!', e.x, e.y);
            e._talksT = 0;                       // whatever he was saying
            this._says(e, 'doctorRage', 66, 20);
            // Big visual shake
            const game = (typeof window !== 'undefined') ? window.__game : null;
            game?.triggerScreenFlash?.(8, '#ff3030', 0.4);
        }
        const fromX = e.x, fromY = e.y;
        // Chase. Boss speed bumps in phase 2.
        if (dist > 0.8 && dist < 12) {
            let sp = isBoss ? (phase2 ? 0.035 : 0.022) : 0.018;
            const nx = e.x + (dx / dist) * sp;
            const ny = e.y + (dy / dist) * sp;
            if (!this._solidAt(nx, e.y)) e.x = nx;
            if (!this._solidAt(e.x, ny)) e.y = ny;
        }
        this._enemyNoise(e, Math.hypot(e.x - fromX, e.y - fromY));
        // R439: attack patterns by enemy type
        // R447: bosses get a 20f charge-up before each heavy attack. Set
        // chargeT counts DOWN from 20 → 0; during charge, sprite flashes red
        // (via hitFlash trick), then attack fires when chargeT hits 0.
        e.fireCD--;
        if (e.fireCD <= 0 && dist < 9 && this._hasLOS(e.x, e.y, p.x, p.y)) {
            if (isBoss && !e._charging) {
                // Begin charge-up — set _charging flag + chargeT
                e._charging = true;
                e._chargeT = 20;
                e._attackArtT = 0;
                // His guns give the warning, a third of a second before the burst. It has to
                // come through the player's own fire, so it carries further than the rest.
                // The two short clacks of the bolts need a little more than a motor does.
                this._heard(this._seated ? 'minigunSpin' : 'uziRack', e, { reach: 30 });
            } else if (!isBoss) {
                // Clones: no charge, fire immediately
                this._enemyAttack(e, dx, dy, dist, phase2);
                e.fireCD = 70 + (Math.random() * 30) | 0;
            }
        }
        // Tick boss charge
        if (e._charging) {
            e._chargeT--;
            // Red hit-flash during charge
            e.hitFlash = Math.max(e.hitFlash || 0, 1);
            if (e._chargeT <= 0) {
                e._charging = false;
                this._enemyAttack(e, dx, dy, dist, phase2);
                e._attackArtT = BOSS_FIRE_ART_FRAMES + BOSS_RECOVERY_ART_FRAMES;
                e.hitFlash = 0;
                e.fireCD = phase2 ? 30 : 44;
            }
        }
    }

    // FLOOR 11: the doctor in a wheelchair, between two rotary guns. In BLOCK 11 he is on
    // his feet with a submachine gun in each hand.
    get _seated() { return this.bossKind === 'SPINDLER_WHEELCHAIR'; }

    // One burst, one sound, however many bullets.
    _bossFire(e) {
        this._heard(this._seated ? 'minigunBurst' : 'uziBurst', e, { reach: 20 });
    }

    // R439: per-enemy attack patterns. Spawns bullets with proper spreads.
    _enemyAttack(e, dx, dy, dist, phase2) {
        const isBoss = e.kind === 'boss';
        const baseAng = Math.atan2(dy, dx);
        const speed = 0.12;
        const spawnB = (ang, dmg) => {
            this.bullets.push({
                x: e.x, y: e.y,
                vx: Math.cos(ang) * speed,
                vy: Math.sin(ang) * speed,
                life: 80,
                fromEnemy: true,
                dmg,
            });
        };
        if (!isBoss) {
            // Clones: single shot. They have no gun: it comes out of the mouth.
            spawnB(baseAng, 1);
            this._heard('cloneSpit', e, { reach: 15 });
            return;
        }
        // BOSS attack patterns. One heart a bullet: he lives long enough now to
        // land them, and two at a time skipped the last heart that sets off RAGE.
        if (this.bossKind === 'SPINDLER_UZIS') {
            // Dual Uzis = 3-bullet burst with slight spread
            const spread = 0.10;
            for (let i = -1; i <= 1; i++) {
                spawnB(baseAng + i * spread, 1);
            }
            this._bossFire(e);
            return;
        }
        if (this.bossKind === 'SPINDLER_WHEELCHAIR') {
            if (phase2) {
                // Phase 2: 5-bullet minigun fan
                const spread = 0.08;
                for (let i = -2; i <= 2; i++) {
                    spawnB(baseAng + i * spread, 1);
                }
                this._bossFire(e);
                // Occasional CHARGE RUSH — 1-in-3 chance to dash 2 tiles toward player
                if (Math.random() < 0.3) {
                    const ndx = Math.cos(baseAng) * 1.5;
                    const ndy = Math.sin(baseAng) * 1.5;
                    if (!this._solidAt(e.x + ndx, e.y + ndy)) {
                        e.x += ndx;
                        e.y += ndy;
                        // Right after the burst: under it nobody would hear the wheels.
                        this._after(14, () => { if (e.alive) this._heard('chairWhoosh', e, { reach: 16 }); });
                    }
                }
            } else {
                // Phase 1: 3-bullet burst
                const spread = 0.12;
                for (let i = -1; i <= 1; i++) {
                    spawnB(baseAng + i * spread, 1);
                }
                this._bossFire(e);
            }
            return;
        }
        // Fallback: single shot
        spawnB(baseAng, 2);
        this._bossFire(e);
    }

    _hasLOS(x1, y1, x2, y2) {
        // Simple stepped LOS — sample 12 points between the two
        const steps = 12;
        for (let i = 1; i < steps; i++) {
            const t = i / steps;
            const sx = x1 + (x2 - x1) * t;
            const sy = y1 + (y2 - y1) * t;
            if (this._solidAt(sx, sy)) return false;
        }
        return true;
    }

    // ---- sound ----
    // A sound from its place in the level: softer and duller with every step away, much
    // duller behind a wall, and from the side it is on. `reach` is how far it carries, in
    // tiles.
    _heard(name, at, { reach = 12, gain = 1, dull = 0 } = {}) {
        const p = this.player, dx = at.x - p.x, dy = at.y - p.y, far = Math.hypot(dx, dy);
        if (far >= reach) return;
        const side = far < 0.4 ? 0 : (dy * Math.cos(p.angle) - dx * Math.sin(p.angle)) / far;
        const walled = far > 1 && !this._hasLOS(p.x, p.y, at.x, at.y);
        audio.sfxAt?.(name, gain * (walled ? 0.6 : 1) * (1 - far / reach) ** 1.2, side * 0.85, undefined,
            dull + 0.3 * far / reach + (walled ? 0.5 : 0));
    }

    // Something that follows its cause a moment later, in ticks: it waits while the game does.
    _after(ticks, act) { this._later.push({ t: ticks, act }); }

    // The office has carpet, which takes the edge off all that falls or walks on it.
    get _carpet() { return this.data.theme !== 'sewer'; }

    // Lamps, for as long as they are asked for, and now and then something in the walls to
    // the left or to the right.
    _roomTone() {
        if (this.t % 60 === 1) audio.sfx?.('fluorescent');
        for (const a of this._ambience) {
            if (--a.t > 0) continue;
            a.t = 60 * (a.every[0] + Math.random() * (a.every[1] - a.every[0]));
            audio.sfxAt?.(a.name, a.gain, Math.random() * 1.6 - 0.8, undefined, 0.3);
        }
    }

    // Hit, but standing. `shot` is false when it was no bullet: the saw and the blast have
    // sounds of their own. Hits come fifteen times a second, cries only as fast as they breathe.
    _ouch(e, shot = true) {
        if (e.kind === 'barrel') { this._heard('barrelClang', e, { reach: 14 }); return; }
        if (e.kind === 'boss') {
            if (shot && this.t - (e._ouchT ?? -99) >= 9) {
                e._ouchT = this.t;
                this._heard(this._seated ? 'bossHit' : 'hit', e, { reach: 16 });
            }
            this._says(e, 'doctorPain', 42, 16);
            return;
        }
        if (shot) this._heard('hit', e, { reach: 14 });
        if (this.t - (e._ouchT ?? -99) < 15) return;
        e._ouchT = this.t;
        this._heard('enemyPain', e, { reach: 14 });
    }

    // The doctor has only one mouth: for so many ticks he says nothing else.
    _says(e, name, ticks, reach) {
        if (this.t < (e._talksT || 0)) return;
        e._talksT = this.t + ticks;
        this._heard(name, e, { reach });
    }

    // He screams, over the depth of a blast without its splinters: nothing explodes here. The
    // fall comes when the picture shows it, the fanfare when he lies there. The game stands
    // still for 12 ticks now and then runs at half speed (_onBossKill), so 30 ticks are more
    // than a second.
    _doctorDies(e) {
        this._heard('doctorDie', e, { reach: 24 });
        audio.sfxAt?.('bossExplode', 0.5, 0, undefined, 1);
        this._after(this._seated ? 10 : 14, () => this._heard(this._seated ? 'wheelchairCrash' : 'bodyFall', e, { reach: 24 }));
        this._after(30, () => audio.sfx?.('bossDefeated'));
    }

    // A bullet in the wall. The enemies' own are heard only where they strike close to him.
    // It has gone in already, so it is heard from the last place in front of the wall.
    _strikesWall(b) {
        const at = { x: b.x - b.vx, y: b.y - b.vy };
        if (b.isBFG) { this._heard('bfgImpact', at, { reach: 24 }); return; }
        if (b.fromEnemy && Math.hypot(at.x - this.player.x, at.y - this.player.y) > 3) return;
        if (this.t - (this._chipT ?? -9) < 3) return;        // the pellets of one shot are one sound
        this._chipT = this.t;
        this._heard(this._wallSound(b.x, b.y), at, { reach: 16, gain: b.fromEnemy ? 0.35 : 1 });
    }

    // What the wall there is made of, by the face that is painted on it.
    _wallSound(x, y) {
        const mx = Math.floor(x), my = Math.floor(y), id = this.map[my]?.[mx] || 1, kind = WALL_LIGHT[id]?.kind;
        if (kind) return kind === 'door' ? 'bulletWood' : 'bulletMetal';
        const face = this._wallFace(id, mx, my);
        if (METAL_FACES.has(face)) return 'bulletMetal';
        return face !== 4 && this._carpet ? 'bulletPanel' : 'bulletWall';     // cloth and chipboard, or tiles
    }

    // His own steps, one for every three quarters of a tile he really covers.
    _footsteps(dx, dy) {
        this._stride = (this._stride || 0) + Math.hypot(dx, dy);
        if (this._stride < 0.75) return;
        this._stride = 0;
        this._foot = -(this._foot || 1);
        audio.sfxAt?.(this._carpet ? 'stepCarpet' : this._foot > 0 ? 'step' : 'stepWet', 1, this._foot * 0.18);
    }

    // What they do between shots: wire claws on the floor, softer on carpet, and breath. The
    // doctor walks in shoes or rolls, and chuckles to himself.
    _enemyNoise(e, moved) {
        const boss = e.kind === 'boss';
        if (moved) {
            e._stride = (e._stride || 0) + moved;
            if (e._stride > (!boss ? 0.45 : this._seated ? 1.6 : 0.7)) {
                e._stride = 0;
                if (boss) this._heard(this._seated ? 'wheelchairRoll' : 'step', e);
                else this._heard('cloneStep', e, this._carpet ? { reach: 10, gain: 0.7, dull: 0.3 } : { reach: 10 });
            }
        }
        this._breathes(e, 190, { reach: 10 });
    }

    // One breath, then none for `least` ticks and up to 220 more.
    _breathes(e, least, how) {
        e._breathT = (e._breathT ?? 60 + Math.random() * 200) - 1;
        if (e._breathT > 0) return;
        e._breathT = least + Math.random() * 220;
        if (e.kind === 'boss') this._says(e, 'doctorMutter', 30, 16);
        else this._heard('enemyGrowl', e, how);
    }

    // ---- the partner (doom_partner.js) ----
    // Where something stands on the screen, and how tall it looks. Null behind the camera.
    _project(e) {
        const p = this.player, dx = e.x - p.x, dy = e.y - p.y;
        const ahead = dx * Math.cos(p.angle) + dy * Math.sin(p.angle);
        if (ahead <= 0.2) return null;
        const aside = dy * Math.cos(p.angle) - dx * Math.sin(p.angle);
        return { x: (W / 2) * (1 + aside / ahead / Math.tan(FOV / 2)), y: VIEW_H / 2, size: Math.min(VIEW_H * 1.4, VIEW_H / ahead) };
    }

    _foesInSight() {
        const p = this.player;
        if (this._introT > 0 || this._levelCleared || p.hp <= 0) return [];
        const far = (e) => Math.hypot(e.x - p.x, e.y - p.y);
        return this.entities.filter(e => {
            if (!e.alive || (e.kind !== 'clone' && e.kind !== 'boss')) return false;
            const at = this._project(e);
            return at && at.x > 0 && at.x < W && this._hasLOS(p.x, p.y, e.x, e.y);
        }).sort((a, b) => far(a) - far(b));
    }

    // A hit from somebody other than the player's own gun, with everything a bullet does.
    _strike(e, dmg) {
        if (!e.alive || this._levelCleared) return;
        e.hp = (e.hp || 4) - dmg;
        e.hitFlash = 6;
        e._alerted = true;
        if (e.hp <= 0) { this._killEnemy(e); return; }
        this._ouch(e);
        if (e.kind !== 'boss') e.fireCD = Math.max(e.fireCD || 0, 24);
    }

    // With two players the lives are shared, as in every other stage.
    get _sharesLives() { return !!(this.game?.coopMode && this.game.duoMode); }
    get livesLeft() { return this._sharesLives ? this.game.sharedLives : this.player.lives; }

    _tickBullets() {
        const p = this.player;
        if (this._whizzCooldown > 0) this._whizzCooldown--;
        for (let i = this.bullets.length - 1; i >= 0; i--) {
            const b = this.bullets[i];
            // R533: defensive guard. _damagePlayer can trigger _onPlayerDeath
            // which sets `this.bullets.length = 0`, leaving stale indices in
            // this loop with `b === undefined`. Skip the dead slot instead
            // of crashing the game loop on Floor 11's lethal final hit.
            if (!b) continue;
            b.x += b.vx;
            b.y += b.vy;
            b.life--;
            // R486: near-miss whizz SFX for ENEMY bullets only (player's own
            // shots zipping past would be confusing). Tile coords: 1 tile
            // threshold = "very close" in raycaster world units.
            if (b.fromEnemy && !b._whizzPlayed && (this._whizzCooldown || 0) <= 0) {
                const pdx = b.x - p.x, pdy = b.y - p.y;
                const d2 = pdx * pdx + pdy * pdy;
                if (b._prevD2 != null && d2 > b._prevD2 && b._prevD2 < 1.0) {
                    this._heard('whizz', b);
                    this._whizzCooldown = 18;
                    b._whizzPlayed = true;
                }
                b._prevD2 = d2;
            }
            const inWall = this._solidAt(b.x, b.y);
            if (b.life <= 0 || inWall) {
                if (inWall) this._strikesWall(b);
                // R433: spark burst on wall hit — small short-lived particle
                // entities at impact point. Only for player bullets (enemy
                // shots passing into walls don't need feedback).
                if (inWall && !b.fromEnemy) {
                    for (let k = 0; k < 4; k++) {
                        this.entities.push({
                            alive: true, kind: 'spark',
                            x: b.x, y: b.y,
                            vx: (Math.random() - 0.5) * 0.04,
                            vy: (Math.random() - 0.5) * 0.04,
                            life: 12, maxLife: 12,
                            color: b.isBFG ? '#50ff80' : '#ffe070',
                        });
                    }
                    // R452: wall decal — bullet hole that lingers 8s
                    // Step back one frame so decal sits ON the wall surface,
                    // not buried inside it
                    this.entities.push({
                        alive: true, kind: 'decal',
                        x: b.x - (b.vx || 0) * 0.5,
                        y: b.y - (b.vy || 0) * 0.5,
                        life: 480, maxLife: 480,
                    });
                    // Cap decals at 24 to prevent runaway entity count
                    let decalCount = 0;
                    for (let k = this.entities.length - 1; k >= 0; k--) {
                        if (this.entities[k].alive && this.entities[k].kind === 'decal') {
                            decalCount++;
                            if (decalCount > 24) { this.entities[k].alive = false; break; }
                        }
                    }
                }
                this.bullets.splice(i, 1);
                continue;
            }
            if (b.fromEnemy) {
                // Hit player?
                const d = Math.hypot(b.x - p.x, b.y - p.y);
                if (d < 0.4 && p.iframes <= 0) {
                    // R438: record bullet velocity direction so damage indicator
                    // knows which direction the hit came from. World angle of
                    // the bullet (atan2 of velocity); converted to view-relative
                    // bearing later.
                    this._lastHitAngle = Math.atan2(b.vy, b.vx) + Math.PI;
                    // In RAGE they bounce off him, and that is how he knows.
                    if (p.rageFrames > 0) audio.sfxAt?.('ricochet', 1, 0.7 * Math.sin(this._lastHitAngle - p.angle));
                    this._damagePlayer(b.dmg || 1);
                    this.bullets.splice(i, 1);
                }
            } else {
                // Hit enemy?
                let didHit = false;
                for (const e of this.entities) {
                    if (!e.alive || (e.kind !== 'clone' && e.kind !== 'boss' && e.kind !== 'barrel')) continue;
                    const d = Math.hypot(b.x - e.x, b.y - e.y);
                    // R446: BFG has bigger hitbox + pierces multiple enemies
                    const hitRadius = b.isBFG ? 1.2 :
                                      (e.kind === 'barrel') ? 0.5 :
                                      (e.kind === 'boss') ? 0.6 : 0.4;
                    if (d < hitRadius) {
                        // BFG-tagged bullets: don't double-damage same enemy
                        if (b._hitIds && b._hitIds.has(e)) continue;
                        e.hp = (e.hp || 4) - relicDamage(p, b.dmg || 1);
                        e.hitFlash = 6;
                        didHit = true;
                        if (e.hp <= 0) {
                            if (e.kind === 'barrel') {
                                this._explodeBarrel(e);
                            } else {
                                this._killEnemy(e);
                            }
                        } else {
                            // R566h: dedicated enemy-pain yelp (shorter, sharper
                            // than the player's hurt grunt — reads as "the thing
                            // is stung" not "you're hurt"). enemyPain also has
                            // an attack-noise crack so it doesn't blur with the
                            // gunshot that caused it.
                            this._ouch(e);
                            // Clones flinch. A boss that did never fired a shot
                            // at anyone holding the trigger.
                            if (e.kind !== 'boss') e.fireCD = Math.max(e.fireCD || 0, 24);
                            // R444: any hit alerts the enemy (if not already)
                            e._alerted = true;
                        }
                        if (b.isBFG) {
                            this._heard('bfgImpact', b, { reach: 24, gain: 0.6 });
                            // BFG pierces — register hit + reduce pierce count
                            if (!b._hitIds) b._hitIds = new Set();
                            b._hitIds.add(e);
                            b._piercesLeft = (b._piercesLeft != null) ? b._piercesLeft - 1 : 2;
                            if (b._piercesLeft <= 0) {
                                this.bullets.splice(i, 1);
                                break;
                            }
                        } else {
                            this.bullets.splice(i, 1);
                            break;
                        }
                    }
                }
            }
        }
    }

    _damagePlayer(dmg) {
        const p = this.player;
        // R418 rage parity — rage blocks damage
        if (p.rageFrames > 0) {
            p.iframes = Math.max(p.iframes, 12);
            return;
        }
        dmg = relicHurt(p, dmg);
        p.hp -= dmg;
        p.iframes = 60;
        // R706: report damage to game.stageStats — doom DOES route through
        // _onStageClear (R470), so its noDamage medal has been granted for
        // free on every clear since medals shipped. Same one-line fix as
        // the other engines.
        if (this.game) this.game.stageStats.damageTaken += dmg;
        audio.sfx?.('hurt');
        // R438: arm damage indicator timer (30f visible)
        this._damageIndicatorT = 30;
        // The first hit is when a keyboard player wants to know how to dodge.
        if (!this._sidestepTold && input.activeDevice === 'keyboard' && !input.pointerLocked) {
            this._sidestepTold = true;
            this._toast(`HOLD ${prompt('aimlock')} TO SIDESTEP`);
        }
        if (p.hp <= 0) this._onPlayerDeath();
        else if (p.hp <= 1 && !p.rageUsedThisStage) this._triggerRage();
    }

    _triggerRage() {
        const p = this.player;
        p.rageFrames = p.rageMaxFrames;
        p.rageUsedThisStage = true;
        audio.sfx?.('powerup');
        // The hit still makes him groan. Then he loses his temper.
        this._after(10, () => audio.sfx?.('rageRoar'));
        this._toast('RAGE!!');
    }

    _onPlayerDeath() {
        const p = this.player;
        const left = this.livesLeft - 1;
        if (!this._sharesLives) p.lives--;
        else if (left >= 0) this.game.sharedLives--;
        achievements.countLifeDeath();   // R695: lifetime STATS counter
        if (this.game) this.game.totalDeaths++;   // and the run's own count
        // R566m: dramatic player-death sting (replaces generic enemy `die`). The last
        // life too: it used to end without a sound.
        audio.sfx?.('playerDeath');
        audio.sfxAt?.('bodyFall', left < 0 ? 1 : 0.6);
        if (left < 0) {
            const game = (typeof window !== 'undefined') ? window.__game : null;
            game?._fadeTo?.('gameOver');
            return;
        }
        // Respawn at start
        p.x = this.data.doomStart?.x || 2.5;
        p.y = this.data.doomStart?.y || 2.5;
        p.angle = this.data.doomStart?.angle || 0;
        p.hp = p.maxHp;
        p.iframes = 120;
        // R449: clear stale per-life state so respawn is fresh
        p.rageFrames = 0;
        p.rageUsedThisStage = false;
        this._comboCount = 0;
        this._lastKillT = null;
        this._damageIndicatorT = 0;
        // Clear bullets in flight so player doesn't insta-die on respawn
        this.bullets.length = 0;
    }

    // R451: barrel detonation. Splash damage to all enemies + player in
    // radius 1.5 tiles. Chains: a barrel can detonate adjacent barrels.
    _explodeBarrel(b) {
        b.alive = false;
        this._heard('explode', b, { reach: 24 });
        const game = (typeof window !== 'undefined') ? window.__game : null;
        game?.triggerScreenFlash?.(8, '#ff8030', 0.4);
        game?.camera?.shake?.(4);
        // The painted fireball, where the barrel stood
        this.entities.push({ alive: true, kind: 'blast', x: b.x, y: b.y, life: 20, maxLife: 20 });
        // Splash damage
        const R = 1.5;
        for (const e of this.entities) {
            if (!e.alive) continue;
            if (e === b) continue;
            const d = Math.hypot(e.x - b.x, e.y - b.y);
            if (d > R) continue;
            if (e.kind === 'clone' || e.kind === 'boss') {
                e.hp = (e.hp || 4) - 4;
                e.hitFlash = 8;
                e._alerted = true;
                if (e.hp <= 0) this._killEnemy(e);
                else this._after(12, () => { if (e.alive) this._ouch(e, false); });   // once the blast lets him be heard
            } else if (e.kind === 'barrel') {
                // Chain reaction
                this._explodeBarrel(e);
            }
        }
        // Splash on player too
        const dp = Math.hypot(this.player.x - b.x, this.player.y - b.y);
        if (dp < R && this.player.iframes <= 0) {
            this._lastHitAngle = Math.atan2(b.y - this.player.y, b.x - this.player.x);
            this._damagePlayer(2);
        }
    }

    // Enemy death preserves the original scoring/loot path. R725 stores the
    // inert collapse separately, with the existing 240/600 simulation lifetime.
    _killEnemy(e) {
        e.alive = false;
        const isBoss = (e.kind === 'boss');
        if (isBoss) {
            e._attackArtT = 0;
            e._charging = false;
            e._chargeT = 0;
        }
        if (isBoss) this._doctorDies(e);
        else this._heard('cloneDie', e, { reach: 18 });
        // R441: kill combo — chained kills within 4s bump multiplier
        const now = this.t;
        if (this._lastKillT == null || (now - this._lastKillT) > 240) {
            this._comboCount = 1;
        } else {
            this._comboCount = (this._comboCount || 0) + 1;
        }
        this._lastKillT = now;
        this.maxCombo = Math.max(this.maxCombo, this._comboCount);
        // R470: track Doom-mode max combo for achievement (max-aware)
        const prior = achievements.stats?.doomMaxCombo || 0;
        if (this._comboCount > prior) {
            achievements.update?.({ doomMaxCombo: this._comboCount });
        }
        const multiplier = (this._comboCount >= 5) ? 4 :
                           (this._comboCount >= 4) ? 3 :
                           (this._comboCount >= 3) ? 2 : 1;
        const base = isBoss ? 5000 : 100;
        const gain = base * multiplier;
        this.player.score += gain;
        // R489: kill counter for achievements (totalKills stat). Resolved
        // via ap.kills in _onStageClear.
        this.player.kills = (this.player.kills || 0) + 1;
        // Show combo toast when ×2 or higher
        if (multiplier > 1 && !isBoss) {
            this._floatText(`COMBO x${multiplier}!`, e.x, e.y - 0.4);
            audio.sfx?.('combo' + Math.min(4, multiplier - 1));
        }
        return this._continueKill(e, isBoss);
    }

    _continueKill(e, isBoss) {
        // Known native families use bounded painted collapse records. Unknown
        // future families retain the established inert fallback.
        if (!this.defeats.spawn(e, this.bossKind, this.t)) this.entities.push({
            alive: true,
            kind: 'puddle',
            x: e.x, y: e.y,
            life: isBoss ? 600 : 240,
            maxLife: isBoss ? 600 : 240,
            scale: isBoss ? 1.5 : 1.0,
        });
        // R450: random loot drops on kill
        if (isBoss) {
            // Boss guaranteed drops: big health + big ammo cache
            this.entities.push({
                alive: true, kind: 'health',
                x: e.x - 0.3, y: e.y, amount: 4,
            });
            this.entities.push({
                alive: true, kind: 'ammo',
                x: e.x + 0.3, y: e.y, weapon: 'shotgun', amount: 24,
            });
        } else {
            // Clone: 25% ammo, 10% health (cumulative — both possible)
            if (Math.random() < 0.25) {
                const isShotgun = Math.random() < 0.5;
                this.entities.push({
                    alive: true, kind: 'ammo',
                    x: e.x + (Math.random() - 0.5) * 0.4,
                    y: e.y + (Math.random() - 0.5) * 0.4,
                    weapon: isShotgun ? 'shotgun' : 'mg',
                    amount: isShotgun ? 3 : 8,
                });
            }
            if (Math.random() < 0.10) {
                this.entities.push({
                    alive: true, kind: 'health',
                    x: e.x + (Math.random() - 0.5) * 0.4,
                    y: e.y + (Math.random() - 0.5) * 0.4,
                    amount: 1,
                });
            }
        }
        // Spawn 12 gore particles via game.particles (the existing platformer
        // particle system); they ride screen space so won't track world but
        // give a nice 1-second burst on kill.
        const game = (typeof window !== 'undefined') ? window.__game : null;
        if (game?._particles?.explosion) {
            game._particles.explosion(e.x * 16, e.y * 16, '#50ff60', 12);
        }
        if (isBoss) this._onBossKill(e);
    }

    _onBossKill(boss) {
        // R420 parity — hitstop + slow-mo + screen flash on boss kill
        this._hitStopFrames = 12;
        this._slowMoFrames = 60;
        const game = (typeof window !== 'undefined') ? window.__game : null;
        game?.triggerScreenFlash?.(10, '#ffe070', 0.55);
        game?.camera?.shake?.(8);
        // Spawn the exit pad in the boss room (boss data may include exitAt)
        if (this.data.exitAt) {
            const { x, y } = this.data.exitAt;
            if (this.map[y] && this.map[y][x] != null) this.map[y][x] = 30;
            // R437: remember exit location for HUD arrow
            this._exitTilePos = { x: x + 0.5, y: y + 0.5 };
        }
        this._floatText('BOSS DOWN', boss.x, boss.y);
        // R437: another floater pointing at exit pad
        if (this._exitTilePos) this._after(48, () => this._floatText('FIND EXIT', boss.x, boss.y - 0.6));
        // R437: end-of-stage music change — calmer track for the victory walk
        audio.playTrack?.('hope');
    }

    _activeWeapon() {
        const keys = ['mg', 'shotgun', 'chainsaw', 'bfg'];
        return this.player.weapons[keys[this.player.weaponIdx]];
    }

    _pollWeaponSwitch() {
        if (this._pendingSwitch === undefined) this._pendingSwitch = null;
        // Install the number-key listener exactly once across all DoomEngine
        // instances (static flag, like _installPointerLockOnce). A fresh engine
        // is built on every Doom-stage entry; an instance-flag guard here leaked
        // a new keydown listener per entry. The surviving listener resolves the
        // currently-active engine each press instead of capturing a stale `this`.
        if (typeof window !== 'undefined' && !DoomEngine._numListenerInstalled) {
            DoomEngine._numListenerInstalled = true;
            window.addEventListener('keydown', (e) => {
                const eng = window.__game && window.__game._doomEngine;
                if (!eng) return;
                if (e.key === '1') eng._pendingSwitch = 0;
                else if (e.key === '2') eng._pendingSwitch = 1;
                else if (e.key === '3') eng._pendingSwitch = 2;
                else if (e.key === '4') eng._pendingSwitch = 3;
            });
        }
        // R500: weapon swap animation — 12 frames total. Frames 0-6 slide
        // the current weapon down off-screen; mid-swap we flip weaponIdx;
        // frames 6-12 slide the new weapon up into view.
        if (this._weaponSwapT > 0) this._weaponSwapT--;
        if (input.isPressed('cycle') && this._weaponSwapT === 0) {
            const keys = ['mg', 'shotgun', 'chainsaw', 'bfg'];
            // Always provide a way back to the infinite-ammo MG. Empty and
            // uncollected slots are skipped; number keys still select any
            // owned slot directly, including an empty gun waiting for ammo.
            for (let step = 1; step < keys.length; step++) {
                const next = (this.player.weaponIdx + step) % keys.length;
                const weapon = this.player.weapons[keys[next]];
                if (weapon.owned && weapon.ammo > 0) {
                    this._pendingSwitch = next;
                    break;
                }
            }
        }
        if (this._pendingSwitch != null) {
            const keys = ['mg', 'shotgun', 'chainsaw', 'bfg'];
            const w = this.player.weapons[keys[this._pendingSwitch]];
            // Block re-switch during an active swap animation
            if (w && w.owned && this._weaponSwapT === 0 &&
                this._pendingSwitch !== this.player.weaponIdx) {
                this._weaponSwapTarget = this._pendingSwitch;
                this._weaponSwapT = 12;
                // The gun in his hands goes down, the next one comes up.
                audio.sfx?.('hudWeaponCycle');
            }
            this._pendingSwitch = null;
        }
        // Mid-swap: at frame 6, commit the new weaponIdx
        if (this._weaponSwapT === 6 && this._weaponSwapTarget != null) {
            if (this._weaponSwapTarget === 2) audio.sfxAt?.('chainsawRev', 0.5);    // the saw answers his grip
            this.player.weaponIdx = this._weaponSwapTarget;
            this._weaponSwapTarget = null;
        }
    }

    _fire() {
        const p = this.player;
        const w = this._activeWeapon();
        w.cooldown = relicWait(p, w.rate);
        if (w.ammo !== Infinity) {
            const prev = w.ammo;
            w.ammo--;
            // R566p: low-ammo warning click — fires once when ammo crosses
            // below the 5-round threshold. Players watching the screen
            // hear the warning before they look down at the HUD.
            if (prev === 6 && w.ammo === 5) audio.sfx?.('hudLowAmmo');
        }
        // R463: extended to 12f so 3-frame cycle (fire/recover/rest) reads.
        // muzzleFlash > 6 → fire pose (6f), 1-6 → recover pose (6f), 0 → rest
        p.muzzleFlash = 12;
        // Per-weapon SFX cue. Painted gun art will replace these flat
        // beats later; for now the audio carries the differentiation.
        // R427: dedicated SFX per weapon. The saw's depends on what it meets, see below.
        if (w === p.weapons.mg)       audio.sfx?.('mg');
        else if (w === p.weapons.shotgun) {
            audio.sfx?.('shotgun');
            // The two shells that fly out of it land beside him.
            this._after(21, () => audio.sfxAt?.('shellDrop', this._carpet ? 0.5 : 1, 0.3, undefined, this._carpet ? 0.4 : 0));
        }
        else if (w === p.weapons.bfg) audio.sfx?.('bfgFire');
        // R423e: spawn projectile(s) per weapon
        // MG: 1 bullet, fast, 1 dmg
        // Shotgun: 5 pellets in a spread, 1 dmg each (5 max if all connect)
        // Chainsaw: short-range melee hitscan (single ray, 2 dmg, 1 tile reach)
        // BFG: huge slow projectile, 12 dmg, splash later
        const fx = Math.cos(p.angle);
        const fy = Math.sin(p.angle);
        if (w === p.weapons.mg) {
            this.bullets.push({ x: p.x + fx * 0.3, y: p.y + fy * 0.3, vx: fx * 0.25, vy: fy * 0.25, life: 80, dmg: 1 });
        } else if (w === p.weapons.shotgun) {
            for (let i = -2; i <= 2; i++) {
                const ang = p.angle + i * 0.06;
                this.bullets.push({ x: p.x + fx * 0.3, y: p.y + fy * 0.3, vx: Math.cos(ang) * 0.28, vy: Math.sin(ang) * 0.28, life: 50, dmg: 1 });
            }
        } else if (w === p.weapons.chainsaw) {
            // Melee — hitscan at 1.2 tiles
            const reach = 1.2;
            const tx = p.x + fx * reach;
            const ty = p.y + fy * reach;
            let bites = false;
            for (const e of this.entities) {
                if (!e.alive || (e.kind !== 'clone' && e.kind !== 'boss')) continue;
                if (Math.hypot(e.x - tx, e.y - ty) < 0.7) {
                    bites = true;
                    e.hp = (e.hp || 4) - relicDamage(p, 2);
                    e.hitFlash = 6;
                    if (e.hp <= 0) {
                        this._killEnemy(e);
                    } else {
                        this._ouch(e, false);
                    }
                    break;
                }
            }
            // Both are loops that go on from one burst to the next: a motor, not single coughs.
            audio.sfx?.(bites ? 'sawBite' : 'chainsaw');
        } else if (w === p.weapons.bfg) {
            this.bullets.push({ x: p.x + fx * 0.3, y: p.y + fy * 0.3, vx: fx * 0.18, vy: fy * 0.18, life: 200, dmg: 12, isBFG: true });
        }
    }

    _moveBy(dx, dy) {
        const p = this.player;
        // R566: bumped 0.18 → 0.32. At PAD=0.18 the player could press up
        // against a wall so closely that dist < 0.25, causing the wall column
        // height to exceed the VIEW_H*8 clamp and visually "pinch" toward the
        // bottom of the screen (classic Wolf3D close-range artifact). 0.32
        // keeps the player far enough back that lineH stays in normal range.
        const PAD = 0.32;
        // X axis
        const nx = p.x + dx;
        const checkX = nx + (dx > 0 ? PAD : -PAD);
        if (!this._solidAt(checkX, p.y)) p.x = nx;
        // Y axis
        const ny = p.y + dy;
        const checkY = ny + (dy > 0 ? PAD : -PAD);
        if (!this._solidAt(p.x, checkY)) p.y = ny;
    }

    _solidAt(x, y) {
        // R430: guard against NaN — when player teleports or bullet vx/vy
        // gets corrupted, NaN coords would crash this.map[NaN][NaN].
        if (!Number.isFinite(x) || !Number.isFinite(y)) return true;
        const mx = Math.floor(x);
        const my = Math.floor(y);
        if (mx < 0 || my < 0 || mx >= this.mapW || my >= this.mapH) return true;
        const id = this.map[my][mx] || 0;
        if (!id) return false;
        if (this.doorsOpened.has(`${mx},${my}`)) return false;
        const info = WALL_LIGHT[id];
        if (info && info.soft) return false;   // exit pad walkable
        return true;
    }

    // The closed door, switch or exit one tile in front of the player, if any.
    _tileAhead() {
        const p = this.player;
        const reach = 1.0;
        const mx = Math.floor(p.x + Math.cos(p.angle) * reach);
        const my = Math.floor(p.y + Math.sin(p.angle) * reach);
        const info = WALL_LIGHT[this.map[my]?.[mx]];
        return info?.kind && !this.doorsOpened.has(`${mx},${my}`) ? { mx, my, info } : null;
    }

    // R423e: USE — try to open a door in front of the player. Range = 1 tile.
    // Plain doors open immediately; keyed doors need the matching key.
    _tryUse() {
        const ahead = this._tileAhead();
        if (!ahead) return;
        const { mx, my, info } = ahead;
        if (info.kind === 'door') {
            this.doorsOpened.add(`${mx},${my}`);
            audio.sfx?.('doorOpen');           // brown wood with a brass knob
        } else if (info.kind === 'doorKey') {
            if (this.keys.has(info.key)) {
                this.doorsOpened.add(`${mx},${my}`);
                audio.sfx?.('doorSlide');      // two leaves of riveted steel
                this._toast(`${info.key.toUpperCase()} DOOR UNLOCKED`);
            } else {
                audio.sfx?.('doorLocked');
                this._toast(`NEED ${info.key.toUpperCase()} KEYCARD`);
            }
        } else if (info.kind === 'switch') {
            // Open all switch-flagged doors in the level (simple toggle —
            // each switch fires once)
            if (!this.doorsOpened.has(`switch_${mx},${my}`)) {
                this.doorsOpened.add(`switch_${mx},${my}`);
                // Open all 'door' tiles that have switchTriggered flag — for
                // simplicity, this implementation opens ALL plain doors so
                // a switch effectively unlocks paths.
                audio.sfx?.('switchLever');
                let wait = 20;
                for (let y2 = 0; y2 < this.mapH; y2++) {
                    for (let x2 = 0; x2 < this.mapW; x2++) {
                        if (this.map[y2][x2] === 10) {
                            // Each door that was still shut is heard from where it is.
                            if (!this.doorsOpened.has(`${x2},${y2}`)) {
                                this._after(wait, () => this._heard('doorOpen', { x: x2 + 0.5, y: y2 + 0.5 }, { reach: 30 }));
                                wait += 12;
                            }
                            this.doorsOpened.add(`${x2},${y2}`);
                        }
                    }
                }
                this._toast('SWITCH ACTIVATED');
            }
        }
    }

    // A message about the player goes on the screen, not in the world: placed at
    // his own position it is inside the camera and was never drawn.
    _toast(text) {
        this._toasts = [...(this._toasts || []).slice(-2), { text, life: 110 }];
    }

    // Spawn an on-screen world-space text via the game's particles system.
    _floatText(text, wx, wy) {
        // World coords mapped to projected screen position later — for now
        // we attach floating-text to the entity list with a short life.
        this.entities.push({
            kind: 'floater',
            text, x: wx, y: wy, life: 60, maxLife: 60, alive: true,
        });
    }

    draw() {
        const ctx = this.ctx;
        // R431: textured floor + ceiling. Use per-pixel projection à la Wolf3D
        // when painted textures available; fall back to flat color otherwise.
        // Theme picks tileset: serverroom = office, sewer = sewer.
        const theme = this.data.theme;
        const floorKey = (theme === 'sewer') ? 'doom_floor_concrete' : 'doom_floor_carpet';
        const ceilKey  = (theme === 'sewer') ? 'doom_ceiling_sewer'  : 'doom_ceiling_office';
        const floorTex = sprites.images?.get(floorKey);
        const ceilTex  = sprites.images?.get(ceilKey);
        if (floorTex?.complete && floorTex.naturalWidth > 0 && !sprites.blank(floorKey) &&
            ceilTex?.complete && ceilTex.naturalWidth > 0 && !sprites.blank(ceilKey)) {
            this._drawFloorCeiling(floorTex, ceilTex);
        } else {
            // Fallback flat fills
            ctx.fillStyle = '#283040';
            ctx.fillRect(0, 0, W, VIEW_H / 2);
            ctx.fillStyle = '#3a2c20';
            ctx.fillRect(0, VIEW_H / 2, W, VIEW_H / 2);
        }

        this._raycast();
        this._drawSprites();
        // R440: 3D exit pad light pillar — column of green light rising from
        // the exit tile, visible when in line of sight. Drawn after sprites
        // so it can blend over walls.
        if (this._exitTilePos) this._drawExitPillar();
        this._drawWeapon();
        this.partner.draw(ctx, VIEW_H);
        this._drawHud();
        // R458/R498: tiny corner RADAR — proximity view of nearby walls +
        // enemies. Way smaller than the original minimap (8% of screen);
        // full automap on Tab still available. Best of both — situational
        // awareness without dominating the view.
        this._drawRadar();
        // R423e: pickup/key floating text overlays — drawn world-space
        this._drawFloaters();
        // Say what the thing in front of you wants. Doors are the only way
        // through these maps, and nothing else tells a new player how they open.
        const ahead = this._introT > 0 || this._automapOpen ? null : this._tileAhead();
        if (ahead) {
            const { info, mx, my } = ahead;
            const locked = info.kind === 'doorKey' && !this.keys.has(info.key);
            const used = info.kind === 'switch' && this.doorsOpened.has(`switch_${mx},${my}`);
            if (info.kind !== 'exit' && !used) {
                drawTextOutlined(ctx, locked ? `${info.key} KEYCARD DOOR`
                    : `${prompt('jump')} TO ${info.kind === 'switch' ? 'FLIP THE SWITCH' : 'OPEN'}`,
                    W / 2, 120, locked ? '#ffffff' : '#a0c0ff', '#000000', 1, 'center');
            }
        }
        // His health, once you have met: the fight now lasts long enough to need it.
        const boss = this._bossIntroFired && this.entities.find(e => e.alive && e.kind === 'boss' && e.maxHp);
        if (boss) {
            const bw = 100, bx = 88;
            ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
            ctx.fillRect(bx - 3, 3, bw + 6, 18);
            drawText(ctx, 'DR. SPINDLER', bx + bw / 2, 5, '#ff5050', 1, 'center');
            ctx.fillStyle = '#3a1a1a';
            ctx.fillRect(bx, 14, bw, 4);
            ctx.fillStyle = boss.hp < boss.maxHp / 2 ? '#ff4040' : '#ffa030';
            ctx.fillRect(bx, 14, Math.ceil(bw * Math.max(0, boss.hp) / boss.maxHp), 4);
        }
        // Lives, once the how-to box has made room for them, and when Bonzi can help.
        if (this._introT <= 0 && this.t >= 570) drawLives(ctx, 4, 4, Math.max(0, this.livesLeft));
        const bonzi = this._introT <= 0 && !this.partner.here && this.game?.doomPartnerPrompt?.();
        if (bonzi) {
            drawTextOutlined(ctx, bonzi.seconds ? `BONZI ${bonzi.seconds}S` : `${bonzi.key} BONZI`, 4, VIEW_H - 11,
                bonzi.seconds ? '#8a7a9a' : '#c890ff', '#0a0612', 1, 'left');
        }
        // R436: full-screen automap overlay if toggled on. Draws over
        // everything else.
        if (this._automapOpen) this._drawAutomap();
        // R443: stage-clear celebration overlay while waiting for fade
        if (this._levelCleared && this._exitT > 0) {
            const ctx = this.ctx;
            const t = Math.min(1, this._exitT / 30);
            ctx.save();
            // Letterbox bars + dim
            ctx.fillStyle = `rgba(0, 0, 0, ${0.6 * t})`;
            ctx.fillRect(0, 0, W, VIEW_H);
            // Big STAGE CLEAR
            const ny = 50 + (1 - t) * -50;     // slide-in from top
            drawTextOutlined(ctx, 'STAGE CLEAR', W / 2, ny, '#ffe070', '#000000', 2, 'center');
            // Stats lines
            const p = this.player;
            const startY = ny + 28;
            ctx.globalAlpha = Math.max(0, t - 0.3);
            drawTextOutlined(ctx, `SCORE  ${p.score}`, W / 2, startY, '#ffffff', '#000000', 1, 'center');
            // The dead leave the list of entities, and not every stage has three keys or a BFG.
            const placed = this.data.doomEntities || [];
            const keys = placed.filter(e => e.kind === 'key').length;
            drawTextOutlined(ctx, `KILLS  ${p.kills}`, W / 2, startY + 12, '#ffffff', '#000000', 1, 'center');
            if (keys) drawTextOutlined(ctx, `KEYS   ${this.keys.size}/${keys}`, W / 2, startY + 24, '#ffffff', '#000000', 1, 'center');
            const hasBfg = p.weapons.bfg.owned;
            if (placed.some(e => e.weapon === 'bfg' && e.kind === 'weapon')) {
                drawTextOutlined(ctx, `SECRET ${hasBfg ? 'FOUND' : 'MISSED'}`, W / 2, startY + 36, hasBfg ? '#50ff80' : '#a0a0b0', '#000000', 1, 'center');
            }
            ctx.restore();
        }
        // R458/R728: how to play, for the first eight seconds after the spin.
        // Nothing before this stage teaches turning, doors or the map, and the
        // page's own tip is hidden on narrow screens and in fullscreen.
        if (this._introT <= 0 && this.t < 570 && !this._automapOpen) {
            const lines = [];
            if (input.activeDevice === 'gamepad') lines.push(`${prompt('aim')} TO TURN`);
            else if (input.activeDevice === 'touch') lines.push('ARROWS WALK AND TURN');
            else if (input.pointerLocked) lines.push('MOUSE TO TURN');
            else lines.push(`${prompt('left')} ${prompt('right')} TO TURN`, 'OR CLICK FOR MOUSE LOOK');
            lines.push(...firstPersonHelp());
            const partner = this.game?.doomPartnerPrompt?.();
            if (partner) lines.push(partner.how);
            const ctx = this.ctx;
            ctx.save();
            ctx.globalAlpha = Math.min(1, (570 - this.t) / 60);
            ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
            ctx.fillRect(4, 4, Math.max(...lines.map(l => textWidth(l))) + 8, lines.length * 10 + 4);
            lines.forEach((l, i) => drawText(ctx, l, 8, 8 + i * 10, '#a0c0ff', 1, 'left'));
            ctx.restore();
        }
        // R442: intro overlay — stage name banner over fly-through
        if (this._introT > 0) {
            const ctx = this.ctx;
            // Letterbox bars
            ctx.save();
            ctx.fillStyle = '#000';
            ctx.fillRect(0, 0, W, 32);
            ctx.fillRect(0, VIEW_H - 32, W, 32);
            // Big stage name
            drawTextOutlined(ctx, this.data.name || 'DOOM STAGE', W / 2, 14, '#ff5050', '#000000', 2, 'center');
            // Tagline / boss name
            const stg = (typeof window !== 'undefined' && window.__game?.constructor)
                ? window.__game.constructor.STAGES?.[window.__game.currentStage]
                : null;
            // R554: humanize the boss-kind label — underscores were
            // reading literally on the intro screen (SPINDLER_WHEELCHAIR).
            const bossLabel = (this.bossKind || '').replace(/_/g, ' ');
            drawTextOutlined(ctx, bossLabel, W / 2, VIEW_H - 22, '#ffe070', '#000000', 1, 'center');
            // Skip hint
            const skipAlpha = (this.t % 60 < 30) ? 1 : 0.4;
            ctx.globalAlpha = skipAlpha;
            drawText(ctx, `PRESS ${prompt('shoot')} TO SKIP`, W / 2, VIEW_H - 10, '#a0a0b0', 1, 'center');
            ctx.restore();
        }
        // R437: exit-pad direction chevron — when the exit pad is active
        // and not yet on the player, show a pulsing arrow at the top of the
        // viewport pointing toward the exit's bearing.
        if (this._exitTilePos && !this._levelCleared) {
            const ex = this._exitTilePos.x, ey = this._exitTilePos.y;
            const px = this.player.x, py = this.player.y;
            const dxw = ex - px;
            const dyw = ey - py;
            const bearing = Math.atan2(dyw, dxw) - this.player.angle;
            const c = this.ctx;
            const pulse = (Math.sin(this.t * 0.2) + 1) * 0.5;
            c.save();
            c.globalAlpha = 0.6 + pulse * 0.4;
            const cx = W / 2, cy = 14;
            c.translate(cx, cy);
            c.rotate(bearing + Math.PI / 2);  // 0 rad = "in front" → arrow pointing up
            c.fillStyle = '#50ff80';
            // Arrow chevron
            c.beginPath();
            c.moveTo(0, -6);
            c.lineTo(5, 4);
            c.lineTo(0, 1);
            c.lineTo(-5, 4);
            c.closePath();
            c.fill();
            c.restore();
            drawTextOutlined(c, 'EXIT', cx, cy + 8, '#50ff80', '#000000', 1, 'center');
        }
        // R423e: damage flash overlay
        if (this.player.iframes > 50) {
            const ctx = this.ctx;
            ctx.save();
            ctx.globalAlpha = (this.player.iframes - 50) / 10 * 0.4;
            ctx.fillStyle = '#ff2020';
            ctx.fillRect(0, 0, W, VIEW_H);
            ctx.restore();
        }
        // R438: directional damage indicator — red arc on screen edge
        // pointing toward incoming threat.
        if (this._damageIndicatorT > 0) {
            this._damageIndicatorT--;
            const ctx = this.ctx;
            const t = this._damageIndicatorT / 30;
            // Convert world hit angle to a side of the screen: what is ahead is up
            const side = (this._lastHitAngle || 0) - this.player.angle - Math.PI / 2;
            const edge = drawHurtEdge(ctx, side, t, W, VIEW_H);
            // Hard arrowhead on that edge, pointing at the source
            ctx.save();
            ctx.globalAlpha = t * 0.85;
            ctx.translate(edge.x - Math.cos(side) * 14, edge.y - Math.sin(side) * 14);
            ctx.rotate(side);
            ctx.fillStyle = '#ff5050';
            ctx.beginPath();
            ctx.moveTo(0, -8);
            ctx.lineTo(12, 0);
            ctx.lineTo(0, 8);
            ctx.lineTo(4, 0);
            ctx.closePath();
            ctx.fill();
            ctx.restore();
        }
    }

    // R440: green light pillar at the exit pad — projected as a vertical
    // strip of additive green light. Respects z-buffer so walls hide it.
    _drawExitPillar() {
        const ctx = this.ctx;
        const p = this.player;
        const ex = this._exitTilePos.x;
        const ey = this._exitTilePos.y;
        const dx = ex - p.x, dy = ey - p.y;
        const ca = Math.cos(-p.angle), sa = Math.sin(-p.angle);
        const tx = dx * ca - dy * sa;
        const ty = dx * sa + dy * ca;
        if (tx <= 0.05) return;
        const halfFov = FOV / 2;
        const camPlane = Math.tan(halfFov);
        const screenX = (W / 2) * (1 + (ty / tx) / camPlane);
        const colW = Math.max(4, (VIEW_H / tx) * 0.8) | 0;
        const startX = Math.max(0, screenX - colW / 2 | 0);
        const endX = Math.min(NUM_COLS - 1, screenX + colW / 2 | 0);
        // Pillar extends from floor to ceiling
        const pulse = (Math.sin(this.t * 0.2) + 1) * 0.5;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = (0.25 + pulse * 0.25) * Math.max(0.2, 1 - tx / 10);
        for (let sx = startX; sx <= endX; sx++) {
            if (this.zbuffer[sx] < tx) continue;
            const middleness = 1 - Math.abs((sx - screenX) / (colW / 2));
            ctx.fillStyle = middleness > 0.5 ? '#80ff80' : '#208040';
            ctx.fillRect(sx, 0, 1, VIEW_H);
        }
        ctx.restore();
    }

    // R423e: billboard sprite renderer. Sorts entities back-to-front by
    // distance, projects each onto the camera plane, scales by depth, and
    // clips per-column against the z-buffer so walls properly occlude.
    _drawSprites() {
        const ctx = this.ctx;
        const p = this.player;
        // Collect drawable sprite entities + bullets
        const drawable = [];
        for (const e of this.entities) {
            if (!e.alive) continue;
            if (e.kind === 'floater') continue;
            drawable.push(e);
        }
        for (const corpse of this.defeats.records) if (corpse.alive) drawable.push(corpse);
        for (const b of this.bullets) {
            if (!doomProjectileAlive(b)) continue;
            drawable.push({ x: b.x, y: b.y, kind: 'bullet', _bullet: b });
        }
        // Sort back-to-front for painter's algorithm
        drawable.sort((a, b) => {
            const da = (a.x - p.x) ** 2 + (a.y - p.y) ** 2;
            const db = (b.x - p.x) ** 2 + (b.y - p.y) ** 2;
            return db - da;
        });
        for (const e of drawable) this._drawSprite(e);
    }

    _drawSprite(e) {
        const ctx = this.ctx;
        const p = this.player;
        // Translate sprite to camera space
        const dx = e.x - p.x;
        const dy = e.y - p.y;
        // Inverse camera matrix: forward = (cos a, sin a), right = (-sin a, cos a)
        // Use a unit camera plane (the half-FOV scaling lives in the H multiplier
        // for screen X below — keeps perspective consistent with the raycaster's
        // own column-to-angle mapping).
        const ca = Math.cos(-p.angle);
        const sa = Math.sin(-p.angle);
        // After rotating so forward = +x: transformed coords
        const tx = dx * ca - dy * sa;     // forward distance
        const ty = dx * sa + dy * ca;     // lateral offset
        if (tx <= 0.05) return;            // behind camera
        // Screen X from lateral / forward, using same FOV as raycaster
        const halfFov = FOV / 2;
        const camPlane = Math.tan(halfFov);
        const screenX = (W / 2) * (1 + (ty / tx) / camPlane);
        if (e.kind === 'bullet') {
            drawDoomProjectile(ctx, { bullet: e._bullet, depth: tx, screenX, time: this.t,
                zbuffer: this.zbuffer, images: sprites.images, viewWidth: W, viewHeight: VIEW_H,
                reducedMotion: options.get('reducedMotion') });
            return;
        }
        // R567e: was VIEW_H * 4 (sprite could fill 4× the viewport height
        // when player stood within 0.25 tiles of a pickup — Floor 11 spawn
        // ends the intro spin facing a health pack 1 tile away, the green
        // plus filled the entire screen). Clamp to 1.4× viewport so a
        // close sprite is still chunky but stays in-frame.
        // R729: things to pick up and barrels stand on the floor at their own size.
        const size = ITEM_HEIGHT[e.kind === 'ammo' && e.weapon !== 'mg' ? 'shells' : e.kind];
        const thing = size ? this._getSpriteFor(e) : null, placed = size && this._fadeReady(thing);
        const wallH = VIEW_H / tx;
        const spriteH = placed ? wallH * size : Math.min(VIEW_H * 1.4, wallH);
        const spriteW = placed ? spriteH * thing.width / thing.height : spriteH;
        const drawY = placed ? (VIEW_H + wallH) / 2 - spriteH : (VIEW_H - spriteH) / 2;
        const drawX = screenX - spriteW / 2;
        // Per-column z-buffer occlusion
        const startX = Math.max(0, drawX | 0);
        const endX = Math.min(NUM_COLS - 1, (drawX + spriteW) | 0);
        // Distance fade
        const fade = Math.max(0.3, 1 - tx / 10);
        let baseColor, accentColor;
        if (e.kind === 'clone') {
            baseColor = e.hitFlash > 0 ? '#ffffff' : '#909098';
            accentColor = e.hitFlash > 0 ? '#ffffff' : '#ff3030';
        } else if (e.kind === 'boss') {
            baseColor = e.hitFlash > 0 ? '#ffffff' : '#d8d8e0';
            accentColor = e.hitFlash > 0 ? '#ffffff' : '#c04030';
        } else if (e.kind === 'key') {
            baseColor = e.color === 'red' ? '#c02020' :
                        e.color === 'yellow' ? '#c0c020' :
                        e.color === 'blue' ? '#2080c0' : '#c0c0c0';
            accentColor = '#ffffff';
        } else if (e.kind === 'health') {
            baseColor = '#40c050';
            accentColor = '#ffffff';
        } else if (e.kind === 'ammo') {
            baseColor = '#c0a040';
            accentColor = '#ffe070';
        } else if (e.kind === 'weapon') {
            baseColor = '#a0a0a8';
            accentColor = '#ffe070';
        } else if (e.kind === 'barrel') {
            // R451: red barrel — flash white when hit, dark band on top
            baseColor = e.hitFlash > 0 ? '#ffffff' : '#c04030';
            accentColor = e.hitFlash > 0 ? '#ffffff' : '#ffe070';
        } else if (e.kind === 'blast') {
            if (!placed) return;
        } else if (e.kind === 'decal') {
            // R452: dark bullet hole — small 3x3 dark pixel that fades over life
            const ageT = e.life / e.maxLife;
            if (ageT <= 0) return;
            const px = screenX | 0;
            const py = (drawY + spriteH * 0.5) | 0;
            if (this.zbuffer[px] >= tx) {
                ctx.save();
                ctx.globalAlpha = ageT * 0.65;
                ctx.fillStyle = '#181820';
                ctx.fillRect(px - 1, py - 1, 3, 3);
                ctx.restore();
            }
            return;
        } else if (e.kind === 'spark') {
            // R433: tiny 2x2 spark pixel in the spark color, fades fast
            const ageT = e.life / e.maxLife;
            if (ageT <= 0) return;
            ctx.save();
            ctx.globalAlpha = ageT;
            ctx.fillStyle = e.color || '#ffe070';
            const px = (screenX | 0);
            const py = (drawY + spriteH * 0.5) | 0;
            if (this.zbuffer[px] >= tx) ctx.fillRect(px, py, 2, 2);
            ctx.restore();
            return;
        } else if (e.kind === 'puddle' || e.kind === 'doomDefeat') {
            if (e.kind === 'doomDefeat' && (!e.alive || this.t - e.bornAt >= e.maxLife)) return;
            if (e.kind === 'doomDefeat' && drawDoomDefeat(ctx, e, this.t, screenX, tx, spriteH, VIEW_H, W,
                this.zbuffer, sprites.images, options.get('reducedMotion'))) return;
            // R432: green slime puddle billboard — sinks toward the floor as
            // it ages. Drawn as low-profile streak of green pixels.
            const ageT = e.life / e.maxLife;
            if (ageT <= 0) return;
            const puddleH = Math.max(2, spriteH * 0.15) | 0;
            const puddleW = Math.max(4, spriteW * 0.7 * (e.scale || 1)) | 0;
            const yBase = drawY + spriteH - puddleH;
            const xBase = screenX - puddleW / 2;
            ctx.save();
            ctx.globalAlpha = Math.min(1, ageT * 1.5) * 0.85;
            for (let sx = Math.max(0, xBase | 0); sx <= Math.min(NUM_COLS - 1, (xBase + puddleW) | 0); sx++) {
                if (this.zbuffer[sx] < tx) continue;
                // Darker outer, brighter center
                const middleness = 1 - Math.abs((sx - screenX) / (puddleW / 2));
                ctx.fillStyle = middleness > 0.5 ? '#50ff60' : '#208030';
                ctx.fillRect(sx, yBase, 1, puddleH);
            }
            ctx.restore();
            return;
        } else return;
        // Painted sprite key lookup — added in the texture-load step. For
        // now we draw vector blocks so the engine is testable before art lands.
        const spriteImg = this._getSpriteFor(e);
        if (spriteImg && this._fadeReady(spriteImg)) {
            // R460: enemy bob — alive enemies sway up/down on world-time so
            // they don't look frozen. The boss only breathes: his feet or wheels
            // are on the floor. Charging he vibrates instead (more menacing).
            let bob = 0;
            if (e.kind === 'clone') bob = Math.sin(this.t * 0.18 + (e.x + e.y)) * (spriteH * 0.04);
            else if (e.kind === 'boss' && !options.get('reducedMotion')) {
                // Simulation-time vibration stays still while paused and
                // never consumes the RNG used by the wheelchair's rush.
                if (e._charging) bob = Math.sin(this.t * 2.4 + e.x * 3 + e.y) * (spriteH * 0.03);
                else bob = (Math.sin(this.t * 0.10 + e.x) - 1) * (spriteH * 0.008);
            }
            const adjY = drawY + bob;
            // Draw painted sprite column-by-column, respecting zbuffer
            const iw = spriteImg.width;
            ctx.save();
            ctx.imageSmoothingEnabled = false;
            // Walking right through a barrel, it fades instead of filling the view
            if (placed) ctx.globalAlpha = Math.max(0, Math.min(1, (tx - 0.2) / 0.3));
            for (let sx = startX; sx <= endX; sx++) {
                if (this.zbuffer[sx] < tx) continue;
                const u = ((sx - drawX) / spriteW) * iw | 0;
                if (u < 0 || u >= iw) continue;
                ctx.drawImage(
                    spriteImg,
                    u, 0, 1, spriteImg.height,
                    sx, adjY, 1, spriteH,
                );
            }
            ctx.restore();
            // Hit-flash overlay
            if (e.hitFlash > 0) {
                const silhouette = this.hitMasks.get(spriteImg);
                ctx.save();
                ctx.globalAlpha = 0.6;
                for (let sx = startX; silhouette && sx <= endX; sx++) {
                    if (this.zbuffer[sx] < tx) continue;
                    const u = ((sx - drawX) / spriteW) * iw | 0;
                    if (u < 0 || u >= iw) continue;
                    ctx.drawImage(silhouette, u, 0, 1, silhouette.height, sx, adjY, 1, spriteH);
                }
                ctx.restore();
            }
            return;
        }
        // Vector fallback — rectangle billboard
        ctx.save();
        ctx.globalAlpha = fade;
        for (let sx = startX; sx <= endX; sx++) {
            if (this.zbuffer[sx] < tx) continue;
            ctx.fillStyle = baseColor;
            ctx.fillRect(sx, drawY, 1, spriteH);
        }
        // Accent stripe (eyes / detail) — center band
        const bandY = drawY + spriteH * 0.25 | 0;
        const bandH = Math.max(1, spriteH * 0.1 | 0);
        ctx.fillStyle = accentColor;
        for (let sx = startX; sx <= endX; sx++) {
            if (this.zbuffer[sx] < tx) continue;
            ctx.fillRect(sx, bandY, 1, bandH);
        }
        ctx.restore();
    }

    _getSpriteFor(e) {
        if (!sprites || !sprites.images) return null;
        if (e.kind === 'clone') {
            // R464: 4-frame walk cycle + attack + hurt poses
            // hurt frame for the brief hitFlash window
            if (e.hitFlash > 2) {
                const hurt = sprites.images.get('doom_clone_hurt');
                if (hurt?.complete) return hurt;
            }
            // attack frame during _charging (if boss-style) — clones use it
            // briefly when their fireCD just hit 0
            if (e.fireCD != null && e.fireCD < 8) {
                const atk = sprites.images.get('doom_clone_attack');
                if (atk?.complete) return atk;
            }
            // Walking cycle — only when alerted (idle clones stay on frame 1)
            if (e._alerted) {
                // Phase-shift per clone so they don't sync
                const phase = ((this.t + (e.x * 13 + e.y * 7) | 0) / 8) | 0;
                const frame = (phase % 4) + 1;
                const img = sprites.images.get(`doom_clone_walk_${frame}`);
                if (img?.complete) return img;
            }
            return sprites.images.get('doom_clone_walk_1') || sprites.images.get('doom_clone');
        }
        if (e.kind === 'boss') {
            // R723: muzzle flashes belong to the actual projectile release.
            // Charge and recovery use the resting body; draw only reads time.
            const firing = e.alive && !e._charging && e._attackArtT > BOSS_RECOVERY_ART_FRAMES;
            if (this.bossKind === 'SPINDLER_UZIS') {
                if (firing) {
                    const f = sprites.images.get('doom_boss_spindler_uzis_fire');
                    if (this._fadeReady(f)) return f;
                }
                return sprites.images.get('doom_boss_spindler_uzis');
            }
            if (this.bossKind === 'SPINDLER_WHEELCHAIR') {
                if (firing) {
                    const f = sprites.images.get('doom_boss_spindler_wheelchair_fire');
                    if (this._fadeReady(f)) return f;
                }
                return sprites.images.get('doom_boss_spindler_wheelchair');
            }
        }
        if (e.kind === 'key') return sprites.images.get(`doom_key_${e.color}`);
        if (e.kind === 'health') return sprites.images.get('doom_health');
        if (e.kind === 'ammo') return sprites.images.get(e.weapon === 'mg' ? 'doom_ammo' : 'doom_shells');
        if (e.kind === 'weapon') return sprites.images.get(`doom_pickup_${e.weapon}`) || sprites.images.get(`pickup_${e.weapon}`);
        if (e.kind === 'barrel') return sprites.images.get('doom_barrel');
        if (e.kind === 'blast') return sprites.images.get(`ambient_explosion_${Math.min(4, 1 + Math.floor((e.maxLife - e.life) / 5))}`);
        return null;
    }

    _fadeReady(img) {
        // Image element loaded check
        return img && img.complete && img.naturalWidth > 0;
    }

    _drawFloaters() {
        const ctx = this.ctx;
        const p = this.player;
        // Newest at the bottom, above the gun
        (this._toasts || []).forEach((m, i, all) => {
            ctx.save();
            ctx.globalAlpha = Math.min(1, m.life / 30);
            drawTextOutlined(ctx, m.text, W / 2, 104 - (all.length - 1 - i) * 11, '#ffe070', '#000000', 1, 'center');
            ctx.restore();
        });
        for (const e of this.entities) {
            if (!e.alive || e.kind !== 'floater') continue;
            // Project floater position to screen X (same as sprite)
            const dx = e.x - p.x;
            const dy = e.y - p.y;
            const ca = Math.cos(-p.angle);
            const sa = Math.sin(-p.angle);
            const tx = dx * ca - dy * sa;
            const ty = dx * sa + dy * ca;
            if (tx <= 0.05) continue;
            const camPlane = Math.tan(FOV / 2);
            const screenX = (W / 2) * (1 + (ty / tx) / camPlane);
            const screenY = VIEW_H / 2 - 20;
            const a = Math.min(1, e.life / 30);
            ctx.save();
            ctx.globalAlpha = a;
            drawText(ctx, e.text, screenX | 0, screenY, '#ffe070', 1, 'center');
            ctx.restore();
        }
    }

    // R423e: first-person weapon view. Painted HUD sprites swap in if loaded,
    // vector fallback retained for hot-load safety.
    _drawWeapon() {
        const ctx = this.ctx;
        const p = this.player;
        const w = this._activeWeapon();
        const wKeys = ['mg', 'shotgun', 'chainsaw', 'bfg'];
        const activeKey = wKeys[p.weaponIdx];
        // R463: 3-frame cycle based on muzzle flash phase (12f total)
        let sprKey;
        if (p.muzzleFlash > 6) sprKey = `doom_weapon_${activeKey}_fire`;
        else if (p.muzzleFlash > 0) sprKey = `doom_weapon_${activeKey}_recover`;
        else sprKey = `doom_weapon_${activeKey}`;
        const img = sprKey && sprites.images?.get(sprKey);
        const baseY = VIEW_H - 4;
        // R586: lower-ready rest pose. The weapon sat too high (barrel tip
        // dead-center, blocking the corridor). Push it down + bias right so it
        // reads as a held weapon.
        const restY = 48;
        const restX = 20;
        // R459/R463: BEEFIER RECOIL — bigger dip + horizontal shake on fire.
        // muzzleFlash now 12f (R463), so scale to 24px peak.
        const mf = p.muzzleFlash || 0;
        const fT = mf / 12;
        const recoil = (fT * 24) | 0;
        // The saw's motor runs while he holds it.
        const idles = activeKey === 'chainsaw' && !options.get('reducedMotion');
        const xShake = mf > 0 ? ((Math.random() - 0.5) * mf * 0.6) | 0 : idles ? (this.t >> 1) & 1 : 0;
        // R459: walking bob — gentle sine sway when player moves (matches
        // axis input). Adds subtle motion when not firing.
        const ax = input.axis();
        const moving = Math.abs(ax.x) > 0.1 || Math.abs(ax.y) > 0.1;
        const bobY = (moving ? (Math.sin(this.t * 0.25) * 3) | 0 : 0) + (idles ? (this.t >> 2) & 1 : 0);
        const bobX = moving ? (Math.sin(this.t * 0.125) * 2) | 0 : 0;
        // R500: weapon swap slide offset. _weaponSwapT counts 12→0.
        // 12..7 = sliding OLD weapon DOWN (offset 0 → +VIEW_H/2)
        // 6     = swap point (weaponIdx flips elsewhere)
        // 6..0  = sliding NEW weapon UP (offset +VIEW_H/2 → 0)
        let swapOffset = 0;
        if (this._weaponSwapT > 0) {
            if (this._weaponSwapT > 6) {
                // exit phase: 12..6 → 0..1 progress
                const t = (12 - this._weaponSwapT) / 6;
                swapOffset = (t * (VIEW_H * 0.6)) | 0;
            } else {
                // entry phase: 6..0 → 1..0
                const t = this._weaponSwapT / 6;
                swapOffset = (t * (VIEW_H * 0.6)) | 0;
            }
        }
        if (img && img.complete && img.naturalWidth > 0) {
            // R586: hold the weapon at lower-ready so the barrel doesn't jut up
            // dead-center and block the corridor. R729: the three pictures of a gun
            // share their width and stand on the same edge, one painted pixel to one
            // on screen, so the gun stays put and only the flame above it comes and goes.
            ctx.save();
            ctx.imageSmoothingEnabled = false;
            ctx.drawImage(img,
                ((W - img.width) >> 1) + restX + xShake + bobX,
                (baseY + restY + recoil + bobY + swapOffset) - img.height);
            ctx.restore();
        } else {
            // Vector fallback
            ctx.save();
            ctx.fillStyle = '#181820';
            if (w === p.weapons.mg) {
                ctx.fillRect(W / 2 - 22, baseY - 18 + recoil, 44, 18);
                ctx.fillStyle = '#404048';
                ctx.fillRect(W / 2 - 4, baseY - 30 + recoil, 8, 16);
            } else if (w === p.weapons.shotgun) {
                ctx.fillRect(W / 2 - 26, baseY - 22 + recoil, 52, 22);
                ctx.fillStyle = '#5e2818';
                ctx.fillRect(W / 2 - 26, baseY - 8 + recoil, 52, 8);
                ctx.fillStyle = '#202028';
                ctx.fillRect(W / 2 - 6, baseY - 34 + recoil, 12, 14);
            } else if (w === p.weapons.chainsaw) {
                ctx.fillRect(W / 2 - 16, baseY - 28 + recoil, 32, 28);
                ctx.fillStyle = '#a0a0a8';
                ctx.fillRect(W / 2 - 4, baseY - 56 + recoil, 8, 28);
                ctx.fillStyle = '#ffe070';
                for (let i = 0; i < 7; i++) {
                    ctx.fillRect(W / 2 - 5, baseY - 54 + recoil + i * 4, 2, 2);
                    ctx.fillRect(W / 2 + 3, baseY - 54 + recoil + i * 4, 2, 2);
                }
            } else if (w === p.weapons.bfg) {
                ctx.fillRect(W / 2 - 32, baseY - 30 + recoil, 64, 30);
                ctx.fillStyle = '#206030';
                ctx.fillRect(W / 2 - 12, baseY - 44 + recoil, 24, 18);
                ctx.fillStyle = '#80ff80';
                ctx.fillRect(W / 2 - 6, baseY - 38 + recoil, 12, 8);
            }
            ctx.restore();
        }
        // R504/R507: BFG charging glow — orb floats ABOVE the gun (where the
        // projectile will spawn) so the BFG sprite's painted green cross
        // doesn't swallow the effect. Plus a screen-edge green vignette
        // that intensifies with charge to sell the "powering up" beat.
        if (this._bfgChargeT > 0 && w === p.weapons.bfg) {
            const cT = this._bfgChargeT / 30;
            const cR = 8 + cT * 28;
            // At the muzzle, 98 px above the lower edge of the picture
            const fx = W / 2 + restX + bobX;
            const fy = baseY + restY - 112 + recoil + bobY + swapOffset;
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            // Strong alpha that pulses
            ctx.globalAlpha = 0.85 + Math.sin(this.t * 0.5) * 0.15;
            const grad = ctx.createRadialGradient(fx, fy, 0, fx, fy, cR);
            grad.addColorStop(0, '#ffffff');
            grad.addColorStop(0.2, '#e0ffd0');
            grad.addColorStop(0.5, '#60ff60');
            grad.addColorStop(0.8, '#208030');
            grad.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.arc(fx, fy, cR, 0, Math.PI * 2);
            ctx.fill();
            // Crackling tendrils — 4 short lines flickering out from core
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 1;
            ctx.globalAlpha = 0.9 * cT;
            for (let i = 0; i < 4; i++) {
                const a = this.t * 0.3 + i * Math.PI / 2 + Math.random() * 0.5;
                const len = cR * 0.7 + Math.random() * cR * 0.3;
                ctx.beginPath();
                ctx.moveTo(fx, fy);
                ctx.lineTo(fx + Math.cos(a) * len, fy + Math.sin(a) * len);
                ctx.stroke();
            }
            ctx.restore();

            // Screen-edge green vignette — frames the action
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            ctx.globalAlpha = 0.15 + cT * 0.25;
            const vg = ctx.createRadialGradient(W / 2, VIEW_H / 2, VIEW_H * 0.4, W / 2, VIEW_H / 2, VIEW_H * 0.9);
            vg.addColorStop(0, 'rgba(0,0,0,0)');
            vg.addColorStop(1, '#40ff40');
            ctx.fillStyle = vg;
            ctx.fillRect(0, 0, W, VIEW_H);
            ctx.restore();
        }
    }

    // R431: textured floor + ceiling using inverse projection.
    // For each scanline y in the lower (floor) and upper (ceiling) halves,
    // compute the world distance to that horizon row and step a "ray" from
    // left to right scanline columns to find the world (x,y) under each
    // pixel. Sample the appropriate texture there. Cheap to compute at
    // 256×112 pixel cost.
    _drawFloorCeiling(floorTex, ceilTex) {
        // R454: optimized to ~half the prior cost via:
        //  1. Reusable ImageData buffer (no re-alloc per frame)
        //  2. Bitwise AND for power-of-2 texture wrap (fw=64=0x40, so & 63)
        //  3. Half-resolution sampling (every other column, fill 2px wide)
        //  4. Hoisted scaled-color lookups, inlined indexing math
        const ctx = this.ctx;
        const p = this.player;
        const halfH = (VIEW_H / 2) | 0;
        // Reuse the ImageData buffer across frames — saves a ~57KB alloc.
        // Only re-fetch if size changed (canvas resize) or first call.
        if (!this._fcBuf || this._fcBuf.width !== W || this._fcBuf.height !== VIEW_H) {
            this._fcBuf = ctx.getImageData(0, 0, W, VIEW_H);
        }
        const imgData = this._fcBuf;
        const data = imgData.data;
        const fdata = this._getTexData(floorTex);
        const cdata = this._getTexData(ceilTex);
        const fw = floorTex.naturalWidth, fh = floorTex.naturalHeight;
        const cw = ceilTex.naturalWidth, ch = ceilTex.naturalHeight;
        // Bitwise mask path is hot, so require power-of-2 textures.
        // (64x64 — already power-of-2.) Fall through to generic if not.
        const fwMask = (fw & (fw - 1)) === 0 ? fw - 1 : 0;
        const fhMask = (fh & (fh - 1)) === 0 ? fh - 1 : 0;
        const cwMask = (cw & (cw - 1)) === 0 ? cw - 1 : 0;
        const chMask = (ch & (ch - 1)) === 0 ? ch - 1 : 0;
        const fastMask = fwMask && fhMask && cwMask && chMask;
        const halfFov = FOV / 2;
        const dirX = Math.cos(p.angle), dirY = Math.sin(p.angle);
        const planeX = -dirY * Math.tan(halfFov);
        const planeY = dirX * Math.tan(halfFov);
        const rayDir0X = dirX - planeX;
        const rayDir0Y = dirY - planeY;
        const rayDir1X = dirX + planeX;
        const rayDir1Y = dirY + planeY;
        const posZ = 0.5 * VIEW_H;
        // Step every OTHER column then duplicate — halves the inner loop
        // work at the cost of slight visual blockiness on the floor pattern.
        const STEP = 2;
        for (let y = halfH + 1; y < VIEW_H; y++) {
            const py2 = y - halfH;
            const rowDist = posZ / py2;
            const stepX = rowDist * (rayDir1X - rayDir0X) / W * STEP;
            const stepY = rowDist * (rayDir1Y - rayDir0Y) / W * STEP;
            let fx = p.x + rowDist * rayDir0X;
            let fy = p.y + rowDist * rayDir0Y;
            const fade = Math.max(0.3, 1 - rowDist / 8);
            // Pre-scale fade as fixed-point (0..256) for *fade>>8 instead of float*
            const f8 = (fade * 256) | 0;
            const ceilY = VIEW_H - y - 1;
            const rowBase = y * W * 4;
            const cRowBase = ceilY * W * 4;
            if (fastMask) {
                for (let x = 0; x < W; x += STEP) {
                    // Use (fx * fw | 0) & mask — matches original sampling
                    // formula at high speed since power-of-2 masks bypass %.
                    // Add fw*4 before mask to handle small negative fx without
                    // garbage (we have walls at 0 so this rarely matters).
                    const fu = (((fx * fw) | 0) + (fw << 2)) & fwMask;
                    const fv = (((fy * fh) | 0) + (fh << 2)) & fhMask;
                    const fi = (fv * fw + fu) << 2;
                    const di = rowBase + (x << 2);
                    const fr = (fdata[fi]     * f8) >> 8;
                    const fg = (fdata[fi + 1] * f8) >> 8;
                    const fb = (fdata[fi + 2] * f8) >> 8;
                    data[di]     = fr;
                    data[di + 1] = fg;
                    data[di + 2] = fb;
                    data[di + 3] = 255;
                    // duplicate to next column
                    data[di + 4] = fr;
                    data[di + 5] = fg;
                    data[di + 6] = fb;
                    data[di + 7] = 255;
                    // Ceiling
                    const cu = (((fx * cw) | 0) + (cw << 2)) & cwMask;
                    const cv = (((fy * ch) | 0) + (ch << 2)) & chMask;
                    const ci = (cv * cw + cu) << 2;
                    const di2 = cRowBase + (x << 2);
                    const cr = (cdata[ci]     * f8) >> 8;
                    const cg = (cdata[ci + 1] * f8) >> 8;
                    const cb = (cdata[ci + 2] * f8) >> 8;
                    data[di2]     = cr;
                    data[di2 + 1] = cg;
                    data[di2 + 2] = cb;
                    data[di2 + 3] = 255;
                    data[di2 + 4] = cr;
                    data[di2 + 5] = cg;
                    data[di2 + 6] = cb;
                    data[di2 + 7] = 255;
                    fx += stepX;
                    fy += stepY;
                }
            } else {
                // Generic path (non-power-of-2 textures)
                for (let x = 0; x < W; x += STEP) {
                    const fu = (((fx * fw) | 0) % fw + fw) % fw;
                    const fv = (((fy * fh) | 0) % fh + fh) % fh;
                    const fi = (fv * fw + fu) << 2;
                    const di = rowBase + (x << 2);
                    const fr = (fdata[fi]     * f8) >> 8;
                    const fg = (fdata[fi + 1] * f8) >> 8;
                    const fb = (fdata[fi + 2] * f8) >> 8;
                    data[di] = fr; data[di + 1] = fg; data[di + 2] = fb; data[di + 3] = 255;
                    data[di + 4] = fr; data[di + 5] = fg; data[di + 6] = fb; data[di + 7] = 255;
                    const cu = (((fx * cw) | 0) % cw + cw) % cw;
                    const cv = (((fy * ch) | 0) % ch + ch) % ch;
                    const ci = (cv * cw + cu) << 2;
                    const di2 = cRowBase + (x << 2);
                    const cr = (cdata[ci]     * f8) >> 8;
                    const cg = (cdata[ci + 1] * f8) >> 8;
                    const cb = (cdata[ci + 2] * f8) >> 8;
                    data[di2] = cr; data[di2 + 1] = cg; data[di2 + 2] = cb; data[di2 + 3] = 255;
                    data[di2 + 4] = cr; data[di2 + 5] = cg; data[di2 + 6] = cb; data[di2 + 7] = 255;
                    fx += stepX;
                    fy += stepY;
                }
            }
        }
        ctx.putImageData(imgData, 0, 0);
    }

    // Pull pixel data once and cache on the image element to avoid the
    // ~1ms cost of getImageData per frame.
    _getTexData(img) {
        if (img._cachedTexData) return img._cachedTexData;
        const c = document.createElement('canvas');
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        const cx = c.getContext('2d');
        cx.imageSmoothingEnabled = false;
        cx.drawImage(img, 0, 0);
        img._cachedTexData = cx.getImageData(0, 0, c.width, c.height).data;
        return img._cachedTexData;
    }

    // Which painting a wall tile wears (doom_wall_N). What it sounds like when it is shot
    // at goes by this, too.
    // R537/R538b: the maps use mostly tile 1 (cubicle). A hash of the place gives it one of
    // the other faces, so the same tile always looks the same but its neighbours differ,
    // and TEAMWORK does not hang on every wall.
    _wallFace(cell, mapX, mapY) {
        if (cell !== 1) return cell;
        const phash = ((mapX * 2654435761) ^ (mapY * 40503) ^ 0xDEADBEEF) >>> 0;
        const r = phash % 100;
        let face = 1;                // cubicle baseline (~40%)
        // Faces 2 and 15 look like doors and are kept for real ones.
        if (r < 8)       face = 1;
        else if (r < 14) face = 3;   // glass+racks (6%)
        else if (r < 19) face = 4;   // bathroom tile (5%)
        else if (r < 22) face = 5;   // vending machine (3%)
        else if (r < 28) face = 6;   // water cooler (6%)
        else if (r < 33) face = 7;   // copier (5%)
        else if (r < 37) face = 8;   // fire extinguisher (4%)
        else if (r < 42) face = 9;   // open server rack (5%)
        else if (r < 48) face = 10;  // PERSISTENCE poster (6%)
        else if (r < 53) face = 11;  // sticky-note chaos (5%)
        // R587: four more faces folded into the pool.
        else if (r < 58) face = 12;  // whiteboard (5%)
        else if (r < 63) face = 13;  // window blinds (5%)
        else if (r < 68) face = 14;  // corkboard (5%)

        // R591: all of these are office art. In the sewer (BLOCK 11) posters, whiteboard and
        // blinds would be out of place, so they turn into the neutral, industrial ones.
        if (this.data.theme === 'sewer') {
            if (face === 1)  face = 4;       // TEAMWORK poster → bathroom tile
            else if (face === 10) face = 9;  // PERSISTENCE → server rack
            else if (face === 12) face = 3;  // whiteboard → glass+racks
            else if (face === 14) face = 8;  // corkboard → extinguisher
            else if (face === 11) face = 9;  // sticky-notes → server rack
            else if (face === 13) face = 4;  // blinds → tile
        }
        return face;
    }

    _raycast() {
        const ctx = this.ctx;
        const p = this.player;
        const halfPlane = Math.tan(FOV / 2);
        for (let col = 0; col < NUM_COLS; col++) {
            // Map column to camera plane x in [-1, 1], evenly spaced on the picture
            // plane like the floor and everything standing on it
            const cameraX = 2 * col / NUM_COLS - 1;
            const rayAngle = p.angle + Math.atan(cameraX * halfPlane);
            const rayDirX = Math.cos(rayAngle);
            const rayDirY = Math.sin(rayAngle);
            // DDA setup
            let mapX = Math.floor(p.x);
            let mapY = Math.floor(p.y);
            const deltaX = Math.abs(1 / (rayDirX || 1e-9));
            const deltaY = Math.abs(1 / (rayDirY || 1e-9));
            let stepX, stepY, sideX, sideY;
            if (rayDirX < 0) { stepX = -1; sideX = (p.x - mapX) * deltaX; }
            else             { stepX =  1; sideX = (mapX + 1 - p.x) * deltaX; }
            if (rayDirY < 0) { stepY = -1; sideY = (p.y - mapY) * deltaY; }
            else             { stepY =  1; sideY = (mapY + 1 - p.y) * deltaY; }
            // Step until we hit a wall
            let hit = 0;
            let side = 0;
            let cell = 0;
            for (let i = 0; i < 64; i++) {
                if (sideX < sideY) { sideX += deltaX; mapX += stepX; side = 0; }
                else               { sideY += deltaY; mapY += stepY; side = 1; }
                if (mapX < 0 || mapY < 0 || mapX >= this.mapW || mapY >= this.mapH) { hit = 1; cell = 1; break; }
                cell = this.map[mapY][mapX] || 0;
                // An open door is a hole, and the exit is a light, not a block.
                if (cell > 0 && !WALL_LIGHT[cell]?.soft && !this.doorsOpened.has(`${mapX},${mapY}`)) { hit = 1; break; }
            }
            if (!hit) { this.zbuffer[col] = 999; continue; }
            // How far the ray went, for the spot it hits, and how far straight ahead
            // that is, for height, depth and fog (avoids fisheye)
            const reach = (side === 0)
                ? (sideX - deltaX)
                : (sideY - deltaY);
            const dist = reach * Math.cos(rayAngle - p.angle);
            this.zbuffer[col] = dist;
            const lineH = VIEW_H / Math.max(0.0001, dist);
            const top = (VIEW_H - lineH) / 2;
            const drawStart = Math.max(0, Math.round(top));
            const drawEnd = Math.min(VIEW_H, Math.round(top + lineH));
            // Of a wall higher than the view only the middle is seen
            const hidden = Math.max(0, -top / lineH);
            // R423e: try painted texture first. Each wall id 1..5 has a
            // doom_wall_N.png; if loaded, sample the column from it.
            // Doors share ids with wall faces added later, so the things a player
            // can use name their own painting: wood for a plain door, steel in the
            // key's color for a locked one, a blue-lit rack for the switch.
            let tex = null;
            let effectiveCell = cell;
            const usable = USABLE_FACE[WALL_LIGHT[cell]?.kind] ? WALL_LIGHT[cell] : null;
            if (usable) {
                const used = usable.kind === 'switch' && this.doorsOpened.has(`switch_${mapX},${mapY}`);
                tex = sprites.images?.get(USABLE_FACE[used ? 'switchUsed' : usable.kind]);
                if (tex && (!tex.complete || tex.naturalWidth === 0)) tex = null;
            } else if (cell >= 1 && cell <= 15) {
                effectiveCell = this._wallFace(cell, mapX, mapY);
                tex = sprites.images?.get(`doom_wall_${effectiveCell}`);
                if (tex && (!tex.complete || tex.naturalWidth === 0)) tex = null;
            }
            if (tex) {
                // Compute the hit position along the wall (0..1) for the U coord
                let wallX;
                if (side === 0) wallX = p.y + reach * rayDirY;
                else            wallX = p.x + reach * rayDirX;
                wallX -= Math.floor(wallX);
                let texX = (wallX * tex.width) | 0;
                // Mirror to match how DDA hits the wall on the back side.
                // Standard Lode/Wolf3D convention: flip when ray hits from
                // the side the texture would otherwise read backwards.
                if (side === 0 && rayDirX < 0) texX = tex.width - texX - 1;
                if (side === 1 && rayDirY > 0) texX = tex.width - texX - 1;
                // R461: per-cell variation — hash (mapX, mapY) to permute the
                // texture so identical adjacent tiles don't read as one
                // repeated poster wall. Three permutations: identity,
                // horizontal mirror, half-width offset. Only for the bare tiles:
                // writing would read backwards and machines be cut in half.
                const hash = ((mapX * 73856093) ^ (mapY * 19349663)) >>> 0;
                const variant = effectiveCell === 4 ? hash % 3 : 0;
                if (variant === 1) texX = tex.width - texX - 1;          // mirror
                else if (variant === 2) texX = (texX + (tex.width / 2)) % tex.width | 0;   // offset
                // Distance fade: darken further-away walls by clipping alpha
                const fade = Math.max(0.35, 1 - dist / 9);
                ctx.save();
                ctx.imageSmoothingEnabled = false;
                ctx.globalAlpha = 1;
                ctx.drawImage(tex,
                    texX, hidden * tex.height, 1, (1 - 2 * hidden) * tex.height,
                    col, drawStart, 1, drawEnd - drawStart);
                // N/S walls slightly darker via overlay (Doom side shading)
                if (side === 1) {
                    ctx.globalAlpha = 0.35;
                    ctx.fillStyle = '#000';
                    ctx.fillRect(col, drawStart, 1, drawEnd - drawStart);
                }
                // Distance fog wash
                if (fade < 0.95) {
                    ctx.globalAlpha = (1 - fade) * 0.8;
                    ctx.fillStyle = '#0a0a14';
                    ctx.fillRect(col, drawStart, 1, drawEnd - drawStart);
                }
                // The lamp shines through dark and distance: which key fits is seen from afar
                const lampX = texX / tex.width * 128;
                if (usable?.key && lampX >= DOOR_LAMP.x0 && lampX < DOOR_LAMP.x1) {
                    const y0 = Math.round(top + lineH * DOOR_LAMP.y0 / 128), y1 = Math.max(y0 + 2, Math.round(top + lineH * DOOR_LAMP.y1 / 128));
                    ctx.globalAlpha = 0.8;
                    ctx.fillStyle = DOOR_LAMP[usable.key];
                    ctx.fillRect(col, y0, 1, y1 - y0);
                }
                ctx.restore();
                continue;
            }
            // Fallback: flat colored wall (doors, exits, missing textures)
            const pal = WALL_LIGHT[cell] || WALL_LIGHT[1];
            let col_color = (side === 1) ? pal.ew : pal.ns;
            // Distance fade — gets dim past ~6 tiles
            const fade = Math.max(0.25, 1 - dist / 8);
            col_color = this._tintHex(col_color, fade);
            ctx.fillStyle = col_color;
            ctx.fillRect(col, drawStart, 1, drawEnd - drawStart);
        }
    }

    // Multiply a #rrggbb hex by a 0..1 factor.
    _tintHex(hex, k) {
        const r = parseInt(hex.slice(1, 3), 16) * k | 0;
        const g = parseInt(hex.slice(3, 5), 16) * k | 0;
        const b = parseInt(hex.slice(5, 7), 16) * k | 0;
        return `rgb(${r},${g},${b})`;
    }

    // R492: Doom-1 style HUD bar. Three bordered panels — LEFT (HP+ammo
    // numerics), CENTER (Clippy face that bloodies with damage), RIGHT
    // (weapons + keycards). Score + stage label at the very bottom.
    _drawHud() {
        const ctx = this.ctx;
        const p = this.player;
        const y = H - HUD_H;
        // Background panel — dark blue-grey with a top highlight + bottom shadow
        ctx.fillStyle = '#181820';
        ctx.fillRect(0, y, W, HUD_H);
        // Subtle gradient — top is brighter, bottom darker
        const grad = ctx.createLinearGradient(0, y, 0, y + HUD_H);
        grad.addColorStop(0, 'rgba(80, 80, 100, 0.18)');
        grad.addColorStop(0.5, 'rgba(0, 0, 0, 0)');
        grad.addColorStop(1, 'rgba(0, 0, 0, 0.3)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, y, W, HUD_H);
        // Top edge highlight
        ctx.fillStyle = '#606078';
        ctx.fillRect(0, y, W, 1);
        ctx.fillStyle = '#0a0a14';
        ctx.fillRect(0, y + 1, W, 1);

        // --- panel dividers ---
        // Three sections: left (0-86), center (86-170), right (170-256)
        const leftX = 0, leftW = 86;
        const centerX = 86, centerW = 84;
        const rightX = 170, rightW = 86;
        // Vertical dividers
        ctx.fillStyle = '#404048';
        ctx.fillRect(leftX + leftW - 1, y + 2, 1, HUD_H - 4);
        ctx.fillRect(centerX + centerW - 1, y + 2, 1, HUD_H - 4);
        // The results stand alone, over an empty bar: without one the room was cut off
        // there and the gun hung down into the black.
        if (this.game?.scene === 'stageClear') return;

        // --- LEFT PANEL: HP bar + ammo numeric ---
        // "HEALTH" label
        drawText(ctx, 'HEALTH', leftX + 4, y + 4, '#a0a0b0', 1, 'left');
        // HP bar — bigger chunks, brighter
        const hpBarY = y + 13;
        // R690: easy difficulty runs 12 cells. Two rows of six, because the ammo
        // count starts right after the sixth.
        // With a relic on top it is thirteen: then seven, a pixel closer together.
        const cellH = p.maxHp > 6 ? 4 : 10, inRow = p.maxHp > 12 ? 7 : 6, step = p.maxHp > 12 ? 7 : 8;
        for (let i = 0; i < p.maxHp; i++) {
            const filled = i < p.hp;
            const cx = leftX + 4 + (i % inRow) * step, cy = hpBarY + ((i / inRow) | 0) * 6;
            ctx.fillStyle = filled ? '#ff4040' : '#400808';
            ctx.fillRect(cx, cy, 6, cellH);
            // Top highlight on filled cells
            if (filled) {
                ctx.fillStyle = '#ff8080';
                ctx.fillRect(cx, cy, 6, 1);
            }
        }
        // Heart icon + numeric HP for instant read
        ctx.fillStyle = '#ff4040';
        const hx = leftX + 4, hy = y + 27;
        ctx.fillRect(hx + 0, hy + 1, 2, 1);
        ctx.fillRect(hx + 3, hy + 1, 2, 1);
        ctx.fillRect(hx + 0, hy + 2, 5, 1);
        ctx.fillRect(hx + 1, hy + 3, 3, 1);
        ctx.fillRect(hx + 2, hy + 4, 1, 1);
        drawText(ctx, `${p.hp}/${p.maxHp}`, leftX + 12, y + 27, '#ffffff', 1, 'left');
        // Ammo readout for active weapon
        const w = this._activeWeapon();
        const ammoStr = w.ammo === Infinity ? '--' : String(w.ammo);
        drawText(ctx, 'AMMO', leftX + 55, y + 4, '#a0a0b0', 1, 'left');
        drawText(ctx, ammoStr, leftX + 55, y + 13, '#ffe070', 1, 'left');
        // Up to the divider; beside a two-digit health there is room for SAW only
        drawText(ctx, w.name === 'CHAINSAW' && p.maxHp > 9 ? 'SAW' : w.name, leftX + 84, y + 27, '#80a0c0', 1, 'right');

        // --- CENTER PANEL: bloody Clippy face ---
        // R492: HP-tier face escalation. Uses extended bloody frames when
        // they're loaded; falls back to original 5-frame set otherwise.
        // R729: by the share of his health, on every difficulty, and only ever worse.
        const share = p.hp / p.maxHp;
        let faceKey = 'doom_face_full';
        if (p.rageFrames > 0 && p.hp <= 1) faceKey = 'doom_face_berserk'; // R492 new
        else if (p.rageFrames > 0) faceKey = 'doom_face_rage';
        else if (share <= 2 / 6) faceKey = 'doom_face_bloody_heavy'; // R492 new
        else if (share <= 3 / 6) faceKey = 'doom_face_bloody_med'; // R492 new
        else if (share <= 4 / 6) faceKey = 'doom_face_hurt2';
        else if (share <= 5 / 6) faceKey = 'doom_face_hurt1';
        // Unhurt, he keeps an eye on both sides.
        else if (!options.get('reducedMotion')) faceKey = { 2: 'doom_face_left', 5: 'doom_face_right' }[(this.t / 45 | 0) % 9] || faceKey;
        // Fallback chain if the new bloody frames aren't loaded yet
        const faceFallbacks = {
            doom_face_bloody_med:   'doom_face_hurt1',
            doom_face_bloody_heavy: 'doom_face_hurt2',
            doom_face_berserk:      'doom_face_rage',
        };
        let faceImg = sprites.images?.get(faceKey);
        if (!faceImg?.complete || faceImg.naturalWidth === 0) {
            const fallback = faceFallbacks[faceKey] || 'doom_face_full';
            faceImg = sprites.images?.get(fallback);
        }
        // Face well — slight inset panel, above the line of the score
        ctx.fillStyle = '#0a0612';
        ctx.fillRect(centerX + 18, y + 2, 48, 31);
        ctx.fillStyle = '#403040';
        ctx.fillRect(centerX + 18, y + 2, 48, 1);
        ctx.fillRect(centerX + 18, y + 32, 48, 1);
        ctx.fillRect(centerX + 18, y + 2, 1, 31);
        ctx.fillRect(centerX + 65, y + 2, 1, 31);
        if (faceImg?.complete && faceImg.naturalWidth > 0) {
            ctx.save();
            ctx.beginPath();
            ctx.rect(centerX + 19, y + 3, 46, 29);
            ctx.clip();
            ctx.imageSmoothingEnabled = false;
            // Each face at its own size (28 or 32), its middle in the middle
            const fx = centerX + ((centerW - faceImg.width) >> 1);
            const fy = y + 17 - (faceImg.height >> 1);
            // R667: face-panel hurt jitter respects reduced-motion.
            const shake = (p.iframes > 50 && !options.get('reducedMotion')) ? ((Math.random() - 0.5) * 2) | 0 : 0;
            ctx.drawImage(faceImg, fx + shake, fy + shake);
            // R496: white hit-flash overlay during first 8 frames of iframes
            // so each damage event visibly pops on the face panel.
            const flashFrames = 8;
            if (p.iframes > 60 - flashFrames) {
                const t = (p.iframes - (60 - flashFrames)) / flashFrames;
                ctx.globalAlpha = t * 0.6;
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(centerX + 19, y + 3, 46, 29);
                ctx.globalAlpha = 1;
            }
            ctx.restore();
        }
        // Score below face
        // R501: smooth count-up display score that lerps toward the real
        // score over a few frames. Sells each kill as a visible tick-up
        // instead of a snap. Maintains a separate _hudScore tween value.
        const realScore = p.score || 0;
        if (this._hudScore == null) this._hudScore = realScore;
        if (this._hudScore < realScore) {
            // Move ~10% of the gap per frame, min 1 to ensure it converges
            const gap = realScore - this._hudScore;
            const step = Math.max(1, Math.floor(gap * 0.12));
            this._hudScore = Math.min(realScore, this._hudScore + step);
        } else if (this._hudScore > realScore) {
            this._hudScore = realScore;   // score reset (rare)
        }
        // Score readout — pulses yellow→white when actively counting up
        const counting = this._hudScore < realScore;
        const scoreCol = counting ? '#ffffff' : '#ffe070';
        drawText(ctx, `${this._hudScore | 0}`, centerX + centerW / 2, y + 33, scoreCol, 1, 'center');

        // --- RIGHT PANEL: keycards (top row) + weapon slots (bottom row) ---
        drawText(ctx, 'KEYS', rightX + 4, y + 4, '#a0a0b0', 1, 'left');
        const colors = ['red', 'yellow', 'blue'];
        // R499: decrement key-pulse timer
        if (this._keyPulseT > 0) this._keyPulseT--;
        for (let i = 0; i < colors.length; i++) {
            const c = colors[i];
            const has = this.keys.has(c);
            const kx = rightX + 4 + i * 12;
            const ky = y + 13;
            // R499: pulse the just-picked-up key
            const pulsing = this._keyPulseT > 0 && this._keyPulseColor === c;
            const pulse = pulsing ? (Math.sin(this._keyPulseT * 0.5) + 1) * 0.5 : 0;
            // Outline frame
            ctx.fillStyle = pulsing ? '#ffffff' : '#202028';
            ctx.fillRect(kx - (pulsing ? 1 : 0), ky - (pulsing ? 1 : 0),
                         10 + (pulsing ? 2 : 0), 10 + (pulsing ? 2 : 0));
            if (has) {
                const baseCol = c === 'red' ? '#ff4040' : c === 'yellow' ? '#ffff40' : '#4080ff';
                ctx.fillStyle = pulsing && pulse > 0.5 ? '#ffffff' : baseCol;
                ctx.fillRect(kx + 1, ky + 1, 8, 8);
                // White highlight
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(kx + 2, ky + 2, 2, 1);
            } else {
                // Empty slot — faint X
                ctx.fillStyle = '#383848';
                ctx.fillRect(kx + 2, ky + 4, 6, 1);
            }
        }
        // Weapon slots
        drawText(ctx, 'WEAPONS', rightX + 4, y + 27, '#a0a0b0', 1, 'left');
        const wKeys = ['mg', 'shotgun', 'chainsaw', 'bfg'];
        for (let i = 0; i < wKeys.length; i++) {
            const w2 = p.weapons[wKeys[i]];
            const isActive = (p.weaponIdx === i);
            const wx = rightX + 50 + i * 9;
            const wy = y + 27;
            // R508: active slot draws as bright yellow numeral on dark bg
            // (was black-on-implicit-yellow but the bg fill was never drawn,
            // so active slot was effectively invisible against #181820 HUD)
            if (isActive) {
                ctx.fillStyle = '#ffe070';
                ctx.fillRect(wx - 1, wy - 1, 6, 8);
                drawText(ctx, String(i + 1), wx, wy, '#181820', 1, 'left');
            } else {
                const col = w2.owned ? '#ffffff' : '#404048';
                drawText(ctx, String(i + 1), wx, wy, col, 1, 'left');
            }
        }

        // R441: combo indicator — top-center above HUD strip (was right)
        if (this._lastKillT != null) {
            const since = this.t - this._lastKillT;
            if (since < 240 && this._comboCount >= 2) {
                const fade = 1 - (since / 240);
                ctx.save();
                ctx.globalAlpha = fade;
                const txt = `x${this._comboCount}`;
                const col = this._comboCount >= 5 ? '#ff80ff' :
                            this._comboCount >= 4 ? '#ff8050' :
                            this._comboCount >= 3 ? '#ffe070' : '#80ff80';
                drawTextOutlined(ctx, txt, W - 6, y - 14, col, '#000000', 2, 'right');
                const barW = 30;
                ctx.fillStyle = '#000';
                ctx.fillRect(W - 6 - barW, y - 4, barW, 2);
                ctx.fillStyle = col;
                ctx.fillRect(W - 6 - barW, y - 4, barW * fade, 2);
                ctx.restore();
            }
        }
        // Stage name — top edge of HUD strip, full width centered, for the first
        // three seconds after the opening shot (90 frames). Then the gun has the place.
        if (this.t < 270 && this._introT <= 0) {
            ctx.save();
            ctx.globalAlpha = Math.min(1, (270 - this.t) / 60);
            drawTextOutlined(ctx, this.data.name || 'FLOOR 11', W / 2, y - 8, '#ffe070', '#000000', 1, 'center');
            ctx.restore();
        }
    }

    // R498: tiny corner radar — shows walls + entities within RADAR_TILES
    // of the player. Always visible but small (8% of screen). Tab opens the
    // full automap as before.
    _drawRadar() {
        const ctx = this.ctx;
        const RADAR_PX = 50;       // total radar size
        const RADAR_TILES = 6;     // half-extent in world units
        const ox = W - RADAR_PX - 4;
        const oy = 4;
        const p = this.player;
        // Backplate
        ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
        ctx.fillRect(ox - 1, oy - 1, RADAR_PX + 2, RADAR_PX + 2);
        ctx.fillStyle = '#0a0a14';
        ctx.fillRect(ox, oy, RADAR_PX, RADAR_PX);
        ctx.strokeStyle = '#404048';
        ctx.lineWidth = 1;
        ctx.strokeRect(ox, oy, RADAR_PX, RADAR_PX);
        // Walls within radar range — draw as small dark blocks
        const pxPerTile = RADAR_PX / (RADAR_TILES * 2);
        const cx0 = Math.floor(p.x - RADAR_TILES);
        const cy0 = Math.floor(p.y - RADAR_TILES);
        const cx1 = Math.ceil(p.x + RADAR_TILES);
        const cy1 = Math.ceil(p.y + RADAR_TILES);
        for (let my = cy0; my <= cy1; my++) {
            if (my < 0 || my >= this.mapH) continue;
            for (let mx = cx0; mx <= cx1; mx++) {
                if (mx < 0 || mx >= this.mapW) continue;
                const cell = this.map[my][mx];
                if (!cell || this.doorsOpened.has(`${mx},${my}`)) continue;
                const rx = ox + (mx - p.x + RADAR_TILES) * pxPerTile;
                const ry = oy + (my - p.y + RADAR_TILES) * pxPerTile;
                ctx.fillStyle = WALL_LIGHT[cell]?.soft ? '#50ff80' : '#506060';
                ctx.fillRect(rx | 0, ry | 0, Math.max(1, pxPerTile | 0), Math.max(1, pxPerTile | 0));
            }
        }
        // Entities — red enemies, colored keys, etc.
        for (const e of this.entities) {
            if (!e.alive) continue;
            const dx = e.x - p.x, dy = e.y - p.y;
            if (Math.abs(dx) > RADAR_TILES || Math.abs(dy) > RADAR_TILES) continue;
            let col = null;
            if (e.kind === 'clone') col = '#ff4040';
            else if (e.kind === 'boss') col = '#ff80ff';
            else if (e.kind === 'key') col = (e.color === 'red' ? '#ff4040' : e.color === 'yellow' ? '#ffff40' : '#4080ff');
            else if (e.kind === 'health') col = '#40c050';
            else if (e.kind === 'ammo') col = '#c0a040';
            else if (e.kind === 'weapon') col = '#a0a0a8';
            else if (e.kind === 'barrel') col = '#c04030';
            if (col) {
                const rx = ox + (e.x - p.x + RADAR_TILES) * pxPerTile;
                const ry = oy + (e.y - p.y + RADAR_TILES) * pxPerTile;
                ctx.fillStyle = col;
                ctx.fillRect((rx - 1) | 0, (ry - 1) | 0, 2, 2);
            }
        }
        // Player dot + facing
        const cx = ox + RADAR_PX / 2;
        const cy = oy + RADAR_PX / 2;
        ctx.fillStyle = '#ffe070';
        ctx.fillRect(cx - 1, cy - 1, 2, 2);
        ctx.strokeStyle = '#ffe070';
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + Math.cos(p.angle) * 6, cy + Math.sin(p.angle) * 6);
        ctx.stroke();
    }

    _drawMinimap() {
        const ctx = this.ctx;
        const SIZE = 4;   // px per tile
        const ox = W - this.mapW * SIZE - 4;
        const oy = 4;
        // Background panel
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        ctx.fillRect(ox - 2, oy - 2, this.mapW * SIZE + 4, this.mapH * SIZE + 4);
        for (let my = 0; my < this.mapH; my++) {
            for (let mx = 0; mx < this.mapW; mx++) {
                const cell = this.map[my][mx];
                if (cell > 0 && !this.doorsOpened.has(`${mx},${my}`)) {
                    ctx.fillStyle = (WALL_LIGHT[cell] || WALL_LIGHT[1]).ns;
                    ctx.fillRect(ox + mx * SIZE, oy + my * SIZE, SIZE, SIZE);
                }
            }
        }
        // R437: pulsing exit pad indicator on minimap (only after boss kill)
        if (this._exitTilePos) {
            const pulse = (Math.sin(this.t * 0.15) + 1) * 0.5;
            ctx.fillStyle = pulse > 0.5 ? '#80ffa0' : '#208040';
            const ex = ox + this._exitTilePos.x * SIZE | 0;
            const ey = oy + this._exitTilePos.y * SIZE | 0;
            ctx.fillRect(ex - 3, ey - 3, 6, 6);
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(ex - 1, ey - 1, 2, 2);
        }
        // Show enemies as red dots, pickups as colored dots
        for (const e of this.entities) {
            if (!e.alive) continue;
            let col = null;
            if (e.kind === 'clone') col = '#ff4040';
            else if (e.kind === 'boss') col = '#ff80ff';
            else if (e.kind === 'key') col = (e.color === 'red' ? '#ff4040' : e.color === 'yellow' ? '#ffff40' : '#4080ff');
            else if (e.kind === 'health') col = '#40c050';
            else if (e.kind === 'ammo') col = '#c0a040';
            else if (e.kind === 'weapon') col = '#a0a0a8';
            if (col) {
                ctx.fillStyle = col;
                ctx.fillRect(ox + e.x * SIZE - 1, oy + e.y * SIZE - 1, 2, 2);
            }
        }
        // Player dot + facing
        const p = this.player;
        const px = ox + p.x * SIZE;
        const py = oy + p.y * SIZE;
        ctx.fillStyle = '#ffe070';
        ctx.fillRect(px - 1, py - 1, 2, 2);
        const tx = px + Math.cos(p.angle) * 5;
        const ty = py + Math.sin(p.angle) * 5;
        ctx.strokeStyle = '#ffe070';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(tx, ty);
        ctx.stroke();
    }

    // R436: full-screen automap (Tab toggle). Doom-style wireframe view of
    // the entire level — walls drawn as line outlines, player arrow at
    // their current position + heading, keys/items pinned with color dots.
    _drawAutomap() {
        const ctx = this.ctx;
        // Black backdrop
        ctx.fillStyle = 'rgba(0, 0, 0, 0.88)';
        ctx.fillRect(0, 0, W, H);
        // Fit map to viewport (leave 16px padding all sides; HUD strip stays
        // exposed at bottom so weapon row + HP read while map is open)
        const padT = 24, padL = 8, padR = 8, padB = HUD_H + 8;
        const availW = W - padL - padR;
        const availH = H - padT - padB;
        const SIZE = Math.max(2, Math.min((availW / this.mapW) | 0, (availH / this.mapH) | 0));
        const mapPxW = this.mapW * SIZE;
        const mapPxH = this.mapH * SIZE;
        const ox = padL + (availW - mapPxW) / 2 | 0;
        const oy = padT + (availH - mapPxH) / 2 | 0;
        // Title
        drawText(ctx, 'AUTOMAP', W / 2, 3, '#ffe070', 1, 'center');
        drawText(ctx, `${prompt('shield')} TO CLOSE`, W / 2, H - HUD_H - 6, '#a0a0b0', 1, 'center');
        // Walls — DOOM-style outlines instead of fill blocks so adjacent
        // walls don't merge into a solid blob. Draw each wall tile's
        // exposed edges (any edge adjacent to an empty tile gets a line).
        ctx.strokeStyle = '#a08070';
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let my = 0; my < this.mapH; my++) {
            for (let mx = 0; mx < this.mapW; mx++) {
                const cell = this.map[my][mx];
                const open = this.doorsOpened.has(`${mx},${my}`);
                if (!cell || open) continue;
                const x = ox + mx * SIZE;
                const y = oy + my * SIZE;
                // Top edge
                if (my === 0 || !this.map[my - 1][mx] || this.doorsOpened.has(`${mx},${my - 1}`)) {
                    ctx.moveTo(x, y); ctx.lineTo(x + SIZE, y);
                }
                // Bottom
                if (my === this.mapH - 1 || !this.map[my + 1][mx] || this.doorsOpened.has(`${mx},${my + 1}`)) {
                    ctx.moveTo(x, y + SIZE); ctx.lineTo(x + SIZE, y + SIZE);
                }
                // Left
                if (mx === 0 || !this.map[my][mx - 1] || this.doorsOpened.has(`${mx - 1},${my}`)) {
                    ctx.moveTo(x, y); ctx.lineTo(x, y + SIZE);
                }
                // Right
                if (mx === this.mapW - 1 || !this.map[my][mx + 1] || this.doorsOpened.has(`${mx + 1},${my}`)) {
                    ctx.moveTo(x + SIZE, y); ctx.lineTo(x + SIZE, y + SIZE);
                }
            }
        }
        ctx.stroke();
        // Color-code doors
        for (let my = 0; my < this.mapH; my++) {
            for (let mx = 0; mx < this.mapW; mx++) {
                const cell = this.map[my][mx];
                if (this.doorsOpened.has(`${mx},${my}`)) continue;
                const info = WALL_LIGHT[cell];
                if (!info?.kind) continue;
                const col = info.kind === 'switch' ? '#80a0ff' :
                            info.kind === 'exit' ? '#50ff80' :
                            info.kind === 'door' ? '#806040' :
                            info.key === 'red' ? '#ff4040' :
                            info.key === 'yellow' ? '#ffff40' :
                            info.key === 'blue' ? '#4080ff' : '#a0a0a0';
                ctx.fillStyle = col;
                ctx.fillRect(ox + mx * SIZE + 1, oy + my * SIZE + 1, SIZE - 2, SIZE - 2);
            }
        }
        // Entities — bigger dots than minimap
        for (const e of this.entities) {
            if (!e.alive) continue;
            let col = null;
            let r = 3;
            if (e.kind === 'clone') { col = '#ff4040'; r = 3; }
            else if (e.kind === 'boss') { col = '#ff80ff'; r = 5; }
            else if (e.kind === 'key') {
                col = (e.color === 'red' ? '#ff4040' : e.color === 'yellow' ? '#ffff40' : '#4080ff');
                r = 4;
            }
            else if (e.kind === 'health') { col = '#40c050'; r = 3; }
            else if (e.kind === 'ammo') { col = '#c0a040'; r = 3; }
            else if (e.kind === 'weapon') { col = '#a0a0a8'; r = 4; }
            if (col) {
                ctx.fillStyle = col;
                ctx.fillRect(ox + e.x * SIZE - r / 2, oy + e.y * SIZE - r / 2, r, r);
            }
        }
        // Player arrow
        const p = this.player;
        const ppx = ox + p.x * SIZE;
        const ppy = oy + p.y * SIZE;
        ctx.fillStyle = '#ffe070';
        ctx.fillRect(ppx - 2, ppy - 2, 4, 4);
        // Heading line — longer so visible on full map
        ctx.strokeStyle = '#ffe070';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(ppx, ppy);
        ctx.lineTo(ppx + Math.cos(p.angle) * 10, ppy + Math.sin(p.angle) * 10);
        ctx.stroke();
        // Legend, on its own line under the title and clear of the maze
        let lx = 26, ly = 14;
        const swatch = (label, color) => {
            ctx.fillStyle = color;
            ctx.fillRect(lx, ly, 4, 4);
            drawText(ctx, label, lx + 8, ly - 1, color, 1, 'left');
            lx += label.length * 6 + 18;
        };
        swatch('YOU', '#ffe070');
        swatch('BOSS', '#ff80ff');
        swatch('KEY', '#4080ff');
        swatch('ENEMY', '#ff4040');
        swatch('ITEM', '#40c050');
    }
}
