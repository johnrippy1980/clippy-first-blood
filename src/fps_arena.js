// R261: locked-camera FPS arena, Contra base-infiltration style.
//
// Visual: pseudo-3D third-person corridor. Clippy is anchored lower-center,
// drawn at 1.5x scale facing AWAY from the camera (into the screen). The
// corridor recedes to a centered vanishing point with converging floor +
// ceiling ribs that sell depth without any actual 3D math.
//
// Progression: 4 sequential SEGMENTS gated by wave-clear.
//   Segment 1 — TURRET WAVE: 2 wall-mounted turrets fire downward arcs.
//   Segment 2 — GRUNT CHARGE: scampering grunts spawn at the vanishing
//                point and scale up as they run toward the camera.
//   Segment 3 — BARRIER: 2 more turrets + pulsing electric barriers the
//                player must time-strafe between.
//   Segment 4 — CORE: boss — exposed core ringed by 3 shield nodes; kill
//                shields first, then the core opens up.
// Between segments, the screen "advances" — corridor walls scale outward
// for 50f to simulate forward dolly. Player cannot back up.
//
// Player: strafes left/right along a ground rail at the bottom. Aims
// straight up (or diag with horizontal input). X = shoot. Jumps the laser.

import { GAME } from './constants.js';
import { input, input2 } from './input.js';
import { audio } from './audio.js';
import { achievements } from './achievements.js';
import { sprites } from './sprites.js';
import { drawBossBar, drawDangerFace, drawHearts, drawHudIcon, drawLives, weaponIcon } from './hud.js';
import { particles } from './particles.js';
import { BODY_SOUND, rageBark } from './player.js';
import { drawText, drawTextOutlined, textWidth } from './pixelfont.js';
import { options, DIFFICULTY_MULTS, difficultyMults } from './options.js';
import { actionPrompt } from './control_prompts.js';
import { drawHurtEdge } from './combat_cues.js';
import { relicDamage, relicHurt, relicSpeed, relicWait } from './relics.js';

// ============== Layout ==============
const RAIL_Y       = GAME.H - 28;            // ground rail y
const PLAYER_W     = 24;                      // 1.5x from 16
const PLAYER_H     = 36;                      // 1.5x from 24
const PLAYER_SPEED = 1.5;
const PLAYER_X_MIN = 12;
const PLAYER_X_MAX = GAME.W - PLAYER_W - 12;

const VANISH_X     = GAME.W / 2;              // vanishing point x (center)
const BACK_WALL_Y  = 56;                      // top of corridor floor

const BULLET_SPEED         = 4.5;
const BULLET_FIRE_COOLDOWN = 6;

// ============== Enemies ==============
const TURRET_W = 28, TURRET_H = 22;
const TURRET_HP = 6;
const TURRET_FIRE_PERIOD = 80;
const TURRET_BULLET_SPEED = 1.7;

const GRUNT_HP = 3;
const GRUNT_FIRE_PERIOD = 120;
const GRUNT_RUN_FRAMES = 240;     // time to traverse from far → near

const BARRIER_PERIOD = 110;       // electric barrier cycle (on/off)
// A jump keeps the feet up for about 30 frames, so a pulse has to be shorter
// than that to be jumped at all. It was 50.
const BARRIER_ON_FRAMES = 20;
const BARRIER_HALF_H = 10;        // half the height of the painted band

// What the painted floors of the four rooms sound like under boots
const FLOORS = {
    boardroom: ['stepCarpet', 'stepCarpet', 'stepCarpet', 'stepCarpet'],
    keynote: ['stepCarpet', 'stepCarpet', 'step', 'step'],
    sewer: ['stepWet', 'stepMetal', 'stepMetal', 'stepMetal'],
};

const SHIELD_HP   = 4;
const CORE_HP     = 30;
const CORE_FIRE_PERIOD = 60;

// Visual depth helpers — t in [0..1] where 0 = at vanishing point, 1 = at player rail.
function depthY(t)     { return BACK_WALL_Y + (RAIL_Y - BACK_WALL_Y) * t; }
function depthScale(t) { return 0.25 + 0.75 * t; }      // 0.25× far, 1.0× near
function depthX(originX, t) {
    // Linear interp from vanishing point to the entity's anchor x at depth 1.
    return VANISH_X + (originX - VANISH_X) * t;
}
// And how loud: a little softer from the far end. Much softer, and his own held fire would
// cover what he hits there and who shoots at him.
const near = (t) => 0.7 + 0.3 * t;
// The runners and everything that hits them are reckoned on a flat floor that begins
// at BACK_WALL_Y, but shown on the painted one of the room (_onFloor), where they are
// bigger at the far end.
const runnerScale = (t) => 0.4 + 0.6 * t;
// Their picture is a strip of ready sizes, 14 to 34 rows tall (process-r729-corridor.py).
const RUNNER_CELL = 26, RUNNER_MIN = 14, RUNNER_MAX = 34;

// Tip of the rifle in each picture from behind: right of his middle, above his feet.
const RIFLE_TIP = {
    clippy: { idle: [11, 38], run_1: [9, 38], run_2: [9, 33], run_3: [9, 38], run_4: [10, 32], jump: [10, 33] },
    bonzi:  { idle: [11, 38], run_1: [10, 39], run_2: [10, 34], run_3: [10, 36], run_4: [8, 36], jump: [11, 33] },
};
const HURT_FRAMES = 18;           // how long the hit picture stays before he blinks

export class FpsArena {
    constructor(stageData, ctx, game) {
        this.ctx = ctx;
        this.game = game;
        this.data = stageData;
        this.t = 0;

        // R690: campaign difficulty. Sub-engines keep their integer heart
        // model (rage-at-last-bar triggers on hp<=1), so instead of fractional
        // damage-taken scaling we scale player maxHp by 1/taken — easy 12,
        // normal 6, hard 4 — which is exact parity with the main engine's
        // damage multipliers. Enemy HP scales at spawn; bosses at half
        // strength like the main engine. Daily runs pin normal for fairness.
        const diff = game?.dailyMode ? DIFFICULTY_MULTS.normal : difficultyMults();
        this._diffEnemyHp = diff.enemyHp;
        this._diffBossHp = 1 + (diff.enemyHp - 1) * 0.5;
        this._playerMaxHp = Math.max(2, Math.round(6 / diff.taken));

        // Progression — R280: startSegment lets stages skip ahead (e.g.
        // BALLMER ARENA boots straight into segment 3 with no corridor waves).
        this.segment = stageData.startSegment || 0;
        this.phase = 'fight';
        this.advanceT = 0;
        // R280: ending style — 'core' (default — segment 3 is a boss fight)
        // or 'door' (segment 3 is empty corridor that clears the stage).
        this.endingStyle = stageData.endingStyle || 'core';

        // R709: true duo — mirrors beat R707 / turret R708. Shared lives
        // pool (game.sharedLives), down/revive on death (FPS players can
        // move, so the beat down-soul model applies — not the turret's
        // shared-rig repair), enemy HP scaled 1.5x / bosses 1.25x.
        this.duo = !!(game && game.coopMode && game.duoMode);
        this._duoEnemyMul = this.duo ? 1.5 : 1;
        this._duoBossMul = this.duo ? 1.25 : 1;

        // Players on the ground rail — this.player stays an ALIAS of
        // players[0]: game-side consumers and all solo code paths read it.
        this.players = [this._makePlayer(0)];
        if (this.duo) this.players.push(this._makePlayer(1));
        this.player = this.players[0];

        // Entity pools — populated per segment
        this.turrets = [];
        this.grunts = [];
        this.barriers = [];
        this.shields = [];
        this.core = null;

        // R567j: BOSS APPROACHING nameplate countdown + label
        this._bossNameplateT = 0;
        this._bossNameplateLabel = '';

        this.bullets = [];
        this.enemyBullets = [];

        // R265: per-segment backdrops so the corridor visibly transitions
        // as the player advances. Defaults to sewer→lab progression; the
        // Ballmer office stage overrides to all-office backdrops.
        this.bgKeys = stageData.bgKeys || [
            'bg_sewer',
            'bg_sewer',
            'bg_sewer_lab',
            'bg_sewer_lab',
        ];
        // R268: per-stage sprite-key overrides so different FPS stages can
        // theme their turrets/grunts/shields/core differently while sharing
        // the segment scaffolding. Defaults to Dr. Spindler's lab roster.
        this.spriteKeys = Object.assign({
            turret: 'lab_turret',
            grunt:  'lab_grunt',
            shield: 'lab_shield',
            core:   'lab_core',
        }, stageData.spriteKeys || {});
        // R273: per-stage SFX overrides. The defaults are the lab's (stage 19): a gun
        // turret, a pistol, the doctor's syringes, and creatures that are no men.
        this.sfxKeys = Object.assign({
            turretFire: 'enemyTurret',
            gruntStart: 'enemySpot',
            gruntFire:  'enemyGrunt',
            gruntDie:   'cloneDie',
            coreFire:   'enemyCore',
        }, stageData.sfxKeys || {});
        // R273: what never stops in this stage (lamps, a crowd), see _ambience
        this.ambientKey = stageData.ambientKey || null;
        // R307→R308: atmospheric particle pool — drifting embers/sparks/haze
        // across the corridor. Per-stage spec; INDOOR corridors get either
        // null (no embers) or a soft indoor variant (dust motes / stage haze).
        // Fire embers are reserved for outdoor or burning environments.
        const themeEmber = {
            // Sewer tunnels — bioluminescent green specks, slow drift, no rise
            'bg_sewer_lab':       { color: '#80c060', count: 6,  rise: 0.05, alpha: 0.45 },
            'bg_sewer':           { color: '#80c060', count: 5,  rise: 0.05, alpha: 0.45 },
            // Indoor office — Ballmer arena. No fire embers; just faint dust
            // motes drifting on HVAC. Cool grey/blue, very slow.
            'bg_office':          { color: '#a0b0c0', count: 5,  rise: 0.05, alpha: 0.22 },
            // Indoor keynote corridor — stage fog/haze (fog machine).
            // Purple, low count, drifts almost flat.
            'bg_keynote_corridor':{ color: '#a070ff', count: 4,  rise: 0.05, alpha: 0.28 },
            // OUTDOOR apocalypse — burning city, angry orange embers.
            'bg_apocalypse':      { color: '#ff5020', count: 14, rise: 0.50, alpha: 0.55 },
        };
        // No spec = no particles. Don't fall through to a generic ember default
        // because most corridors are indoor; we'd be drawing fire inside an office.
        this._emberSpec = themeEmber[stageData.bgKey] || null;
        this._ambientEmbers = [];
        if (this._emberSpec) {
            for (let i = 0; i < this._emberSpec.count; i++) {
                this._ambientEmbers.push({
                    x: Math.random() * GAME.W,
                    y: GAME.H * 0.4 + Math.random() * GAME.H * 0.5,
                    vx: (Math.random() - 0.5) * 0.3,
                    vy: -this._emberSpec.rise * (0.5 + Math.random()),
                    phase: Math.random() * Math.PI * 2,
                });
            }
        }
        // R307: lightning trigger for apocalypse-themed FPS stages.
        this._lightningT = 0;
        this._lightningCooldown = 180 + (Math.random() * 360) | 0;

        // R280: boot the configured starting segment (default 0). The
        // Ballmer arena overrides to 3 so the player drops straight into
        // the boss fight without corridor waves.
        this._loadSegment(this.segment);
    }

    // ============== Segment loaders ==============
    _loadSegment(n) {
        this.turrets = [];
        this.grunts = [];
        this.barriers = [];
        this.shields = [];
        this.core = null;

        if (n === 0) {
            // SEGMENT 1 — two wall-mounted turrets, no other hazards.
            this.turrets.push({
                originX: 36, t: 0.45,
                w: TURRET_W, h: TURRET_H,
                hp: this._scaledHp(TURRET_HP), alive: true, fireT: 0, hitFlash: 0,
            });
            this.turrets.push({
                originX: GAME.W - 36, t: 0.45,
                w: TURRET_W, h: TURRET_H,
                hp: this._scaledHp(TURRET_HP), alive: true, fireT: 30, hitFlash: 0,
            });
        } else if (n === 1) {
            // SEGMENT 2 — grunt charge. 3 grunts spawn from vanishing point.
            for (let i = 0; i < 3; i++) {
                this.grunts.push({
                    originX: 80 + i * 48,    // staggered lanes
                    spawnDelay: i * 40,
                    runT: 0,
                    hp: this._scaledHp(GRUNT_HP),
                    alive: true,
                    fireT: 60 + i * 20,
                    hitFlash: 0,
                    muzzleT: 0,
                });
            }
        } else if (n === 2) {
            // SEGMENT 3 — barrier + two turrets. Player must time strafe.
            // It starts at the beginning of its OFF time, so the player sees it
            // power up once before it bites.
            this.barriers.push({ phase: BARRIER_ON_FRAMES, alive: true });
            this.turrets.push({
                originX: 56, t: 0.5,
                w: TURRET_W, h: TURRET_H,
                hp: this._scaledHp(TURRET_HP), alive: true, fireT: 20, hitFlash: 0,
            });
            this.turrets.push({
                originX: GAME.W - 56, t: 0.5,
                w: TURRET_W, h: TURRET_H,
                hp: this._scaledHp(TURRET_HP), alive: true, fireT: 50, hitFlash: 0,
            });
        } else if (n === 3) {
            // R280: segment 3 behavior depends on endingStyle.
            if (this.endingStyle === 'door') {
                // Office approach — final segment is an empty corridor with
                // the boss-room door visible at the vanishing point. After
                // a brief beat the stage clears (player walks through).
                this.phase = 'doorApproach';
                this.doorT = 0;
            } else {
                // Default — boss fight with core + 3 orbiting shields.
                const coreHp = this._scaledBossHp(CORE_HP);
                const body = this.data.core;     // a boss shown at full height says where he is
                this.core = {
                    x: GAME.W / 2,
                    y: body?.y ?? BACK_WALL_Y + 18,
                    w: 32, h: body?.h ?? 24,
                    hp: coreHp, maxHp: coreHp, alive: true,
                    fireT: 0, hitFlash: 0,
                };
                // R567j: boss-approach telegraph — same pattern as turret
                // CRTRON intro (R567i).
                audio.sfx?.('bossSpotted');
                audio.setMusicIntensity?.('high');     // the music steps back, as for every boss
                this._bossNameplateT = 90;
                this._bossNameplateLabel = (this.data.bossDisplayName || 'CORE').toUpperCase();
                const radius = 28;
                for (let i = 0; i < 3; i++) {
                    this.shields.push({
                        angle: (i / 3) * Math.PI * 2,
                        radius,
                        rise: body?.orbit ?? radius,     // a tall boss: the ring stretches upwards only
                        hp: this._scaledHp(SHIELD_HP), alive: true, hitFlash: 0,
                    });
                }
                this.phase = 'bossEntry';
                this.bossEntryT = 0;
            }
        }
    }

    // R690: difficulty HP scaling — same rounding as the main engine
    // (enemies.js spawn formula). Bosses scale at half strength.
    // R709: duo multipliers fold in here so every spawn site (turrets,
    // grunts, shields, core, mecha phase-2) scales without local edits.
    _scaledHp(base)     { return Math.max(1, Math.ceil(base * this._diffEnemyHp * this._duoEnemyMul)); }
    _scaledBossHp(base) { return Math.max(1, Math.ceil(base * this._diffBossHp * this._duoBossMul)); }

    // R709: player factory — P1 (Clippy) and duo P2 (Bonzi) share the
    // same shape; duo staggers spawn x so they don't overlap.
    _makePlayer(pIdx) {
        return {
            pIdx,
            // Looks and voice go by who it is, keys and points by pIdx.
            character: pIdx === 1 ? 'bonzi' : this.game?.hero || 'clippy',
            x: GAME.W / 2 - PLAYER_W / 2 + (this.duo ? (pIdx ? 20 : -20) : 0),
            y: RAIL_Y - PLAYER_H,
            w: PLAYER_W, h: PLAYER_H,
            hp: this._playerMaxHp,
            maxHp: this._playerMaxHp,
            lives: 3,                  // R262: was effectively 1 — give 3 retries
            iframes: 0,
            shootCD: 0,
            facing: 0,
            runFrame: 0,
            score: 0,
            kills: 0,    // R489: kill counter for achievements
            // R418: rage mode parity with platformer + beatem
            rageFrames: 0,
            rageMaxFrames: 300,
            rageUsedThisStage: false,
            // R709: duo down/revive state
            _duoDownT: null,
            _duoReviveBoost: false,
            _moving: false,
        };
    }

    // R709: input source for a player — P2 reads the duo split (input2).
    _inputFor(p) {
        return (this.duo && p.pIdx === 1) ? input2 : input;
    }

    // R709: nearest living (not downed, hp>0) player to a world point —
    // enemy aim target. Falls back to P1 so callers always get an object.
    _nearestPlayer(x, y) {
        let best = null, bd = Infinity;
        for (const p of this.players) {
            if (p._duoDownT != null || p.hp <= 0) continue;
            const d = Math.hypot((p.x + p.w / 2) - x, (p.y + p.h / 2) - y);
            if (d < bd) { bd = d; best = p; }
        }
        return best || this.players[0];
    }

    // Looked up per frame, not stored: a room that finishes downloading after the
    // stage was built has to be able to appear.
    get bgImg() {
        const key = this.bgKeys[Math.min(this.segment, this.bgKeys.length - 1)];
        return sprites.images.get(key) || sprites.images.get(this.data.bgKey) || null;
    }

    // Row of the screen where the painted floor of a room begins.
    _floorY(segment = this.segment) { return this.data.bgViews?.[segment]?.[4] ?? 100; }

    // Feet of a runner at t (0 the far end, 1 the rail).
    _runnerY(t) { const far = this._floorY(); return far + (RAIL_Y - far) * t; }

    // A room ready to be drawn 1:1: its part of the painting reduced once, darker
    // towards the edges so the eye goes to the far end of the floor.
    _room(segment = this.segment) {
        if (this._rooms?.[segment]) return this._rooms[segment];
        const key = this.bgKeys[Math.min(segment, this.bgKeys.length - 1)], view = this.data.bgViews?.[segment];
        const img = sprites.images.get(key);
        if (!img) return null;
        const wide = Math.min(img.width, img.height * GAME.W / GAME.H), high = wide * GAME.H / GAME.W;
        const small = sprites.fitted(key, GAME.W, GAME.H, view ? { x: view[0], y: view[1], w: view[2], h: view[3] }
            : { x: (img.width - wide) / 2, y: (img.height - high) / 2, w: wide, h: high });
        const room = document.createElement('canvas'), c = room.getContext('2d'), y = this._floorY(segment) - 8;
        room.width = GAME.W; room.height = GAME.H;
        c.drawImage(small, 0, 0);
        const edge = c.createRadialGradient(VANISH_X, y, 40, VANISH_X, y, 190);
        edge.addColorStop(0, 'rgba(0, 0, 0, 0)');
        edge.addColorStop(1, 'rgba(0, 0, 0, 0.5)');
        c.fillStyle = edge;
        c.fillRect(0, 0, GAME.W, GAME.H);
        if (!sprites.blank(key)) (this._rooms ||= [])[segment] = room;
        return room;
    }

    // R307: drift ambient embers — they rise toward the vanishing point with
    // wind gusts. Cheap, decorative; no collision.
    _tickAmbientEmbers() {
        if (!this._emberSpec || !this._ambientEmbers) return;
        for (const e of this._ambientEmbers) {
            const gust = 1 + Math.sin((this.t + e.phase * 40) * 0.02) * 0.6;
            e.x += e.vx * gust;
            e.y += e.vy;
            if (e.y < 60) {
                e.y = GAME.H + 4;
                e.x = Math.random() * GAME.W;
                e.vx = (Math.random() - 0.5) * 0.3;
                e.vy = -this._emberSpec.rise * (0.5 + Math.random());
            }
            if (e.x < -4) e.x = GAME.W + 4;
            if (e.x > GAME.W + 4) e.x = -4;
        }
    }

    _drawAmbientEmbers(ctx) {
        if (!this._emberSpec || !this._ambientEmbers) return;
        // Indoor specs (dust motes, stage haze) use normal blend so they
        // don't glow like fire. Outdoor / fire specs use additive.
        const isFire = this._emberSpec.rise >= 0.3;
        ctx.save();
        if (isFire) ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = this._emberSpec.color;
        const baseA = this._emberSpec.alpha ?? 0.55;
        for (const e of this._ambientEmbers) {
            const flicker = isFire
                ? 0.6 + 0.4 * Math.sin((this.t + e.phase * 50) * 0.18)
                : 0.85 + 0.15 * Math.sin((this.t + e.phase * 50) * 0.05);
            ctx.globalAlpha = baseA * flicker;
            ctx.fillRect(e.x | 0, e.y | 0, 1, 1);
        }
        ctx.restore();
    }

    _tickLightning() {
        // Only enabled for apocalypse-themed stages
        const isApocalypse = this.data.bgKey === 'bg_apocalypse';
        if (!isApocalypse) return;
        this._lightningCooldown--;
        if (this._lightningCooldown <= 0) {
            this._lightningT = 16;
            this._lightningCooldown = 240 + (Math.random() * 360) | 0;
        }
        if (this._lightningT > 0) this._lightningT--;
    }

    _drawLightning(ctx) {
        if (this._lightningT <= 0) return;
        let a;
        if (this._lightningT > 12) a = (16 - this._lightningT) / 4;
        else a = this._lightningT / 12;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = 'rgba(255, 180, 120, 0.45)';
        ctx.globalAlpha = Math.max(0, Math.min(1, a));
        ctx.fillRect(0, 0, GAME.W, GAME.H);
        ctx.restore();
    }

    _segmentClear() {
        if (this.segment >= 3) return false;
        // Segment 0: all turrets dead
        if (this.segment === 0) return this.turrets.every(t => !t.alive);
        // Segment 1: all grunts dead
        if (this.segment === 1) return this.grunts.every(g => !g.alive);
        // Segment 2: turrets dead (barrier persists as ambient hazard)
        if (this.segment === 2) return this.turrets.every(t => !t.alive);
        return false;
    }

    // ============== tick ==============
    update() {
        // R420: hitstop on big impacts (boss kill etc) — freeze frame
        if (this._hitStopFrames > 0) {
            this._hitStopFrames--;
            return;
        }
        // R420: slow-mo — skip every other tick
        if (this._slowMoFrames > 0) {
            this._slowMoFrames--;
            this._slowMoSkip = !this._slowMoSkip;
            if (this._slowMoSkip) return;
        }
        this.t++;
        // R567j: BOSS APPROACHING nameplate countdown. Twice as fast when a portrait
        // follows, which it would cover.
        if (this._bossNameplateT > 0) this._bossNameplateT -= this.phase === 'bossEntry' && this.data.bossPortraitKey ? 2 : 1;
        // R307: ambient embers + lightning. Always tick — visual depth on
        // every frame regardless of phase.
        this._tickAmbientEmbers();
        this._tickLightning();
        // R386: data-driven ambient props — same as beatem; the top-level
        // play loop doesn't run while FPS_PLAY is active.
        if (this.game._ambientProps) {
            this.game._ambientProps.update();
            for (const p of this.game._ambientProps.props) {
                if (p._struck) { p._struck = false; this.game.camera.shake?.(3); }
                // 7: the very tick in which a drop splashes
                if (p.kind === 'drip' && p.splashT === 7) this._heard('waterDrip', p.x, 0.5);
            }
        }
        this._ambience();
        if (this.phase === 'clear') {
            this.clearT = (this.clearT || 0) + 1;
            this._windDown();
            // R280/R283: auto-advance to the next FPS stage if one is configured.
            // Stage 6 (office approach) → stage 7 (Ballmer arena). Route
            // through STAGE_CARD so the painted arena reveal cinematic fires.
            const autoNext = this.data.nextStage;
            const transitionToNext = () => {
                audio.stopTrack();
                this.game._pendingStage = autoNext;
                this.game._extraCards = null;
                this.game.storyTimer = 0;
                this.game.scene = 'stageCard';
            };
            if (autoNext && this.clearT >= 120) {
                transitionToNext();
                return;
            }
            // R709: either player can dismiss the clear screen in duo.
            const pressAny = (src) =>
                src.isPressed('shoot') || src.isPressed('jump') ||
                src.isPressed('start') || src.isPressed('pause');
            if (this.clearT > 60 &&
                (pressAny(input) || (this.duo && pressAny(input2)))) {
                if (autoNext) {
                    transitionToNext();
                    return;
                }
                // R277: cut music immediately on title exit.
                audio.stopTrack();
                this.game._fadeTo('title');
            }
            return;
        }
        if (this.phase === 'advance') {
            this.advanceT++;
            if (this.advanceT === 12) audio.sfx?.('roomOpen');     // after the bang that cleared the room
            this._tickPlayers();         // players still strafe during dolly
            this._tickBullets();
            this._tickEnemyBullets();    // residual shots
            this._tickShake();
            if (this.advanceT >= 60) {
                this.segment++;
                this._loadSegment(this.segment);
                this.advanceT = 0;
                // R280: _loadSegment already sets phase appropriately:
                // segments 0-2 leave it as 'fight', segment 3 sets either
                // 'bossEntry' (core ending) or 'doorApproach' (door ending).
                // Don't overwrite it here.
                if (this.segment !== 3) this.phase = 'fight';
            }
            return;
        }
        this._tickPlayers();
        this._tickBullets();
        this._tickEnemyBullets();
        if (this.phase === 'fight') {
            if (this.segment === 0) this._tickTurrets();
            else if (this.segment === 1) this._tickGrunts();
            else if (this.segment === 2) { this._tickTurrets(); this._tickBarriers(); }
            if (this._segmentClear()) {
                this.phase = 'advance';
                this.advanceT = 0;
            }
        } else if (this.phase === 'bossEntry') {
            this._tickBossEntry();
        } else if (this.phase === 'boss') {
            this._tickShields();
            this._tickCore();
        } else if (this.phase === 'doorApproach') {
            // R280: office stage's segment 4 — empty corridor + boss-door at
            // the vanishing point. After ~180 frames the stage clears.
            this.doorT++;
            if (this.doorT >= 180) {
                this.phase = 'clear';
                this.clearT = 0;
                // R706: credit the clear (see beatem_up — engines never
                // route through _onStageClear, so stage 6 never entered
                // runStats.stagesCleared).
                if (this.game) this.game._creditStageClear?.();
                audio.stopTrack();
            }
        } else if (this.phase === 'mechaEject') {
            // R308: Mecha-Gates phase-1 → phase-2 cinematic. Player can
            // still strafe + shoot (handled above), but no boss ticks
            // happen during the eject sequence.
            this._tickMechaEject();
        }
        this._tickShake();
    }

    // The stage is won: shots fly on, a jump comes down, and the boss goes up in
    // several blasts instead of freezing in the first.
    _windDown() {
        if (this.clearT === 1 && this.sfxKeys.arrive) audio.sfx?.(this.sfxKeys.arrive);
        this._tickBullets();
        this._tickShake();
        for (const p of this.players) {
            p._moving = false;
            if (p._hurtT > 0) p._hurtT--;
            if (p.y >= RAIL_Y - PLAYER_H) {
                // Through a door he runs on while the picture goes dark
                if (!this.core && p._duoDownT == null) this._step(p, 14);
                continue;
            }
            p.vy = (p.vy || 0) + 0.32;
            p.y = Math.min(RAIL_Y - PLAYER_H, p.y + p.vy);
        }
        const c = this.core;
        if (c && this.clearT <= 36 && this.clearT % 9 === 0) {
            particles.explosion(c.x + (Math.random() - 0.5) * c.w, c.y + (Math.random() - 0.5) * c.h, '#ffa040', 22);
            audio.sfxAt?.('explode', 0.6);         // softer than his scream
        }
        if (c && this.clearT === 46) audio.sfx?.('bossDefeated');       // once the blasts are over
    }

    // R709: tick every living player against their own input device;
    // downed duo players tick their revive countdown instead. Shared by
    // the main flow and the 'advance' dolly (both ticked players before).
    _tickPlayers() {
        for (const p of this.players) {
            if (p._duoDownT != null) continue;
            this._tickPlayer(p, this._inputFor(p));
        }
        if (this.duo) {
            this._tickDuoDowns();
            // R568f SYNCED HEARTBEAT — judged on the ENGINE's pair (the
            // game-side call only runs in the platformer _tickPlay).
            this.game?._tickCoopSyncedHeartbeat?.(this.players[0], this.players[1]);
        }
        // R484: low-HP heartbeat — engine-level so two 1-HP duo players
        // don't double-rate the ticker (moved out of _tickPlayer in R709).
        const anyLow = this.players.some(pl =>
            pl._duoDownT == null && pl.hp === 1);
        if (anyLow) {
            this._hbTick = (this._hbTick || 0) + 1;
            if (this._hbTick >= 50) {
                audio.sfx?.('heartbeat');
                this._hbTick = 0;
            }
        } else {
            this._hbTick = 0;
        }
    }

    // From where on the screen a sound comes, -1 to 1.
    _side(x) { return Math.max(-1, Math.min(1, x / GAME.W * 2 - 1)) * 0.8; }

    // A sound from the place x on the screen
    _heard(name, x, gain = 1) { audio.sfxAt?.(name, gain, this._side(x)); }

    // What never stops: loops, so they are asked for again and again (recorded.js, hold).
    _ambience() {
        audio.look?.(0);
        if (this.ambientKey !== 'crowdMurmur') {
            // Lamps. Often enough for the half speed after a boss kill, and no oftener: until the
            // recording is there each call computes 1.2 s of hum, and those would pile up.
            if (this.ambientKey && this.t % 50 === 1) audio.sfx?.(this.ambientKey);
            return;
        }
        // The crowd waits behind the last curtain: a whisper through the walls, nearer with
        // every room, and it swells when he steps out in front of it. It was cut as a whisper,
        // so out there it is louder than 1.
        const out = (this.doorT || 0) / 180 + (this.phase === 'clear' ? this.clearT / 120 : 0);
        if (this.t % 15 === 1) audio.sfxAt?.('crowdMurmur', 0.25 + this.segment * 0.12 + out * 1.2);
    }

    _floor() { return FLOORS[this.data.theme]?.[this.segment] || 'step'; }

    _step(p, every = 11) {
        p._stepT = (p._stepT || 0) + 1;
        if (p._stepT < every) return;
        p._stepT = 0;
        p._foot = -(p._foot || 1);
        audio.sfxAt?.(this._floor(), 1, this._side(p.x + p.w / 2) + p._foot * 0.12);
    }

    _tickPlayer(p = this.player, src = input) {
        const ax = src.axis();
        // R418: rage tick + 1.5× movement
        if (p.rageFrames > 0 && --p.rageFrames === 0 && p.character !== 'bonzi') audio.sfx?.('rageEnd');      // he can be hurt again
        const rageMul = p.rageFrames > 0 ? 1.5 : 1;
        p.x += ax.x * PLAYER_SPEED * rageMul * relicSpeed(p);
        if (p.x < PLAYER_X_MIN) p.x = PLAYER_X_MIN;
        if (p.x > PLAYER_X_MAX) p.x = PLAYER_X_MAX;
        // R709: draw-side animation flag — _drawPlayerOne can't poll a
        // single global input device now that each player has their own.
        p._moving = Math.abs(ax.x) > 0.1;
        if (Math.abs(ax.x) > 0.1) p.runFrame = (p.runFrame + 0.25) % 4;
        if (ax.x < -0.1)      p.facing = -1;
        else if (ax.x > 0.1)  p.facing = 1;
        else                  p.facing = 0;
        // R350: jump support — FPS player can now jump + double-jump
        // to dodge the laser-barrier band. Jump-1 has full strength;
        // jump-2 (double) has 70%. Gravity returns player to RAIL_Y.
        if (p.vy == null) p.vy = 0;
        if (p.jumpsLeft == null) p.jumpsLeft = 2;
        const onGround = p.y >= RAIL_Y - PLAYER_H - 0.5;
        if (onGround) {
            p.y = RAIL_Y - PLAYER_H;
            p.vy = 0;
            p.jumpsLeft = 2;
            // Between rooms and towards the door he runs by himself
            const goes = this.phase === 'advance' || this.phase === 'doorApproach';
            if (p._moving || goes) this._step(p, goes ? 14 : 11);
        }
        if (src.isPressed && src.isPressed('jump') && p.jumpsLeft > 0) {
            // First jump: full hop. Second: shorter (double-jump).
            p.vy = (p.jumpsLeft === 2) ? -5.5 : -4.0;
            p.jumpsLeft--;
            this._heard(BODY_SOUND[p.character].jump, p.x + p.w / 2);
        }
        p.vy += 0.32;   // gravity
        p.y += p.vy;
        if (p.y > RAIL_Y - PLAYER_H) {
            if (p.vy > 1.5) this._heard(BODY_SOUND[p.character].land, p.x + p.w / 2);
            p.y = RAIL_Y - PLAYER_H;
            p.vy = 0;
            p.jumpsLeft = 2;
        }
        if (p.iframes > 0) p.iframes--;
        if (p._hurtT > 0) p._hurtT--;
        if (p.shootCD > 0) p.shootCD--;
        if (src.isHeld('shoot') && p.shootCD <= 0) {
            this._fire(p);
            // R418: rage halves fire cooldown
            p.shootCD = relicWait(p, p.rageFrames > 0 ? Math.max(2, Math.floor(BULLET_FIRE_COOLDOWN / 2)) : BULLET_FIRE_COOLDOWN);
        }
    }

    _fire(p = this.player) {
        // Bullet starts at the player's "muzzle" — head height, slightly
        // offset by facing so diag shots feel like they come from the side.
        const vx = p.facing * 1.4;
        const vy = -BULLET_SPEED;
        this.bullets.push({
            x: p.x + p.w / 2 - 1 + p.facing * 3,
            y: p.y + 4,
            vx, vy,
            life: 90,
            // Seen leaving the rifle on his right shoulder; it flies up the middle, where he aims.
            tip: 10 - p.facing * 3,
            _pIdx: p.pIdx || 0,   // R709: kill attribution
        });
        audio.sfx('mg');
    }

    _tickBullets() {
        for (let i = this.bullets.length - 1; i >= 0; i--) {
            const b = this.bullets[i];
            b.x += b.vx;
            b.y += b.vy;
            b.life--;
            if (b.life <= 0 || b.y < -10 || b.x < -10 || b.x > GAME.W + 10) {
                this.bullets.splice(i, 1);
                continue;
            }
            const shooter = this.players[b._pIdx || 0] || this.player;
            // Hit turrets
            let consumed = false;
            for (const t of this.turrets) {
                if (!t.alive) continue;
                const tx = depthX(t.originX, t.t) - t.w / 2;
                const ty = depthY(t.t) - t.h;
                if (b.x >= tx && b.x <= tx + t.w && b.y >= ty && b.y <= ty + t.h) {
                    t.hp -= relicDamage(shooter, 1);
                    t.hitFlash = 4;
                    this.bullets.splice(i, 1);
                    consumed = true;
                    if (t.hp <= 0) {
                        t.alive = false;
                        this._scoreKill(1000, tx + t.w / 2, ty, b._pIdx || 0);
                        this._heard('bossHit', tx + t.w / 2, near(t.t));
                        this._explosion(tx + t.w / 2, ty + t.h / 2, '#ff6020');
                    } else {
                        this._heard('bulletMetal', tx + t.w / 2, 0.9);
                    }
                    break;
                }
            }
            if (consumed) continue;
            // Hit grunts
            for (const g of this.grunts) {
                if (!g.alive || g.runT < g.spawnDelay) continue;
                const tt = Math.min(1, (g.runT - g.spawnDelay) / GRUNT_RUN_FRAMES);
                const gx = depthX(g.originX, tt) - 8 * depthScale(tt);
                const gy = depthY(tt) - 24 * depthScale(tt);
                const gw = 16 * depthScale(tt);
                const gh = 24 * depthScale(tt);
                if (b.x >= gx && b.x <= gx + gw && b.y >= gy && b.y <= gy + gh) {
                    g.hp -= relicDamage(shooter, 1);
                    g.hitFlash = 4;
                    this.bullets.splice(i, 1);
                    consumed = true;
                    if (g.hp <= 0) {
                        g.alive = false;
                        // Where he is seen: on the painted floor, see _onFloor
                        const at = this._runnerY(tt) - 12 * runnerScale(tt);
                        this._scoreKill(750, gx + gw / 2, at - gh / 2, b._pIdx || 0);
                        this._heard(this.sfxKeys.gruntDie, gx + gw / 2, near(tt));
                        this._explosion(gx + gw / 2, at, '#a8c060', tt < 0.5 ? 0.5 : 1);
                    } else {
                        this._heard('hit', gx + gw / 2, 0.85 + 0.15 * tt);
                    }
                    break;
                }
            }
            if (consumed) continue;
            // Hit shields (must be killed before core)
            if (this.shields.length && this.core && this.core.alive) {
                const allShieldsDead = this.shields.every(s => !s.alive);
                for (const s of this.shields) {
                    if (!s.alive) continue;
                    const sx = this.core.x + Math.cos(s.angle) * s.radius - 5;
                    const sy = this.core.y + Math.sin(s.angle) * s.rise - 5;
                    if (b.x >= sx && b.x <= sx + 10 && b.y >= sy && b.y <= sy + 10) {
                        s.hp -= relicDamage(shooter, 1);
                        s.hitFlash = 4;
                        this.bullets.splice(i, 1);
                        consumed = true;
                        if (s.hp <= 0) {
                            s.alive = false;
                            this._scoreKill(1500, sx, sy, b._pIdx || 0);
                            this._heard('orbBreak', sx + 5);
                            this._explosion(sx + 5, sy + 5, '#a060ff');
                        } else {
                            this._heard('bulletMetal', sx + 5, 0.9);
                        }
                        break;
                    }
                }
                if (consumed) continue;
                // Core only takes damage when all shields are dead
                if (allShieldsDead) {
                    const c = this.core;
                    if (b.x >= c.x - c.w / 2 && b.x <= c.x + c.w / 2 &&
                        b.y >= c.y - c.h / 2 && b.y <= c.y + c.h / 2) {
                        c.hp -= relicDamage(shooter, 1);
                        c.hitFlash = 4;
                        c._hurtT = 10;
                        this.bullets.splice(i, 1);
                        if (c.hp <= 0) {
                            // R308: Mecha-Gates has a phase 2 — pilot ejects
                            // from the destroyed mech and the fight continues
                            // against Gates-on-foot with reduced HP + faster
                            // attacks. All other bosses end the fight here.
                            const isMechaP1 = (this.data.bossKind === 'MECHA_GATES' && !c.isPhase2);
                            if (isMechaP1) {
                                this._mechaEject();
                                audio.sfx('bossHit');
                            } else {
                                c.alive = false;
                                // R709: credit the killing bullet's owner
                                // (kept off _scoreKill — the 9500 bounty has
                                // never counted as a kill or fed the combo).
                                const owner = this.players[b._pIdx || 0] || this.player;
                                owner.score += 9500;
                                // R709: duo boss-kill attribution for RIDE OR DIE
                                if (this.duo && this.game?.coopStageStats) {
                                    this.game.coopStageStats.bossKillCharacter =
                                        (b._pIdx === 1) ? 'bonzi' : 'clippy';
                                }
                                audio.sfx('bossDie');
                                audio.setMusicIntensity?.('normal');
                                // The first of several blasts, see _windDown. His last shots go with him.
                                particles.explosion(c.x, c.y, '#ff60a0', 24);
                                audio.sfxAt?.('explode', 0.6);
                                for (const s of this.enemyBullets) particles.hitSpark(s.x, s.y, '#ffb060');
                                this.enemyBullets.length = 0;
                                this._shake(7, 26);
                                // R420: hitstop + slow-mo on FPS boss kill
                                this._hitStopFrames = Math.max(this._hitStopFrames || 0, 14);
                                this._slowMoFrames = Math.max(this._slowMoFrames || 0, 60);
                                this.phase = 'clear';
                                this.clearT = 0;
                                // R706: credit the clear — stages 9/19
                                // (boss-kill path) never entered
                                // runStats.stagesCleared (CORE BREACH was
                                // unearnable).
                                if (this.game) this.game._creditStageClear?.();
                            }
                        } else {
                            // An old man, no machine. He cries out, but not ten times a second.
                            this._heard('hit', c.x);
                            if (!(this.t - c._criedT < 60)) { c._criedT = this.t; this._heard('doctorPain', c.x); }
                        }
                    }
                } else if (!b.rang && Math.abs(b.x - this.core.x) <= this.core.w / 2 && Math.abs(b.y - this.core.y) <= this.core.h / 2) {
                    // As long as an orb lives shots pass right through him, and nothing said why.
                    b.rang = true;
                    if (!(this.t - this._rangT < 15)) { this._rangT = this.t; this._heard('ricochet', this.core.x); }
                }
            }
        }
    }

    _tickEnemyBullets() {
        if (this._whizzCooldown > 0) this._whizzCooldown--;
        for (let i = this.enemyBullets.length - 1; i >= 0; i--) {
            const b = this.enemyBullets[i];
            // Defensive guard (mirrors doom_engine R533): a hit later in this
            // loop calls _damagePlayer -> _onPlayerDeath, which resets
            // this.enemyBullets = []. The backwards index then points past the
            // now-empty array, so b is undefined. Skip the dead slot instead of
            // crashing the loop on the fatal hit.
            if (!b) continue;
            // R271: physics-projectiles (chairs) — apply gravity each tick
            if (b.gravity) b.vy += b.gravity;
            if (b.isChair || b.isFloppy) b.spinT = (b.spinT || 0) + 1;
            b.x += b.vx;
            b.y += b.vy;
            b.life--;
            if (b.life <= 0 || b.y > GAME.H + 10) {
                this.enemyBullets.splice(i, 1);
                continue;
            }
            // R486: near-miss whizz SFX — R709: judged against the nearest
            // living player (falls back to P1 in solo).
            if (!b._whizzPlayed && (this._whizzCooldown || 0) <= 0) {
                const wp = this._nearestPlayer(b.x, b.y);
                const pdx = b.x - (wp.x + wp.w / 2);
                const pdy = b.y - (wp.y + wp.h / 2);
                const d2 = pdx * pdx + pdy * pdy;
                if (b._prevD2 != null && d2 > b._prevD2 && b._prevD2 < 16 * 16) {
                    audio.sfxAt?.('whizz', 1, pdx / 20);       // past this ear or the other
                    this._whizzCooldown = 18;
                    b._whizzPlayed = true;
                }
                b._prevD2 = d2;
            }
            // Chair hitbox is larger than a bullet — uses ~16×16 instead of 3×3
            const hitW = b.isChair ? 18 : 3;
            const hitH = b.isChair ? 18 : 3;
            // R709: every living player is a valid target
            for (const p of this.players) {
                if (p._duoDownT != null || p.hp <= 0) continue;
                if (p.iframes <= 0 &&
                    b.x >= p.x - hitW/2 && b.x <= p.x + p.w + hitW/2 &&
                    b.y >= p.y - hitH/2 && b.y <= p.y + p.h + hitH/2) {
                    // R465: bullet velocity angle for damage indicator
                    this._lastHitAngle = Math.atan2(b.vy || 0, b.vx || 0) + Math.PI;
                    if (p.rageFrames > 0) this._heard('ricochet', b.x, 0.7);       // glances off him
                    this._damagePlayer(b.isChair ? 2 : 1, p);
                    this.enemyBullets.splice(i, 1);
                    break;
                }
            }
        }
    }

    // R418: shared damage path for FPS — gated by rage mode, auto-triggers
    // rage on the frame HP drops to 1.
    _damagePlayer(dmg, p = this.player) {
        if (p.rageFrames > 0) {
            p.iframes = Math.max(p.iframes, 12);
            return;
        }
        dmg = relicHurt(p, dmg);
        p.hp -= dmg;
        p.iframes = 60;
        p._hurtT = HURT_FRAMES;
        // R706: report damage so the noDamage medal isn't free (see beatem_up)
        if (this.game) this.game.stageStats.damageTaken += dmg;
        // Bonzi is an ape and has a voice of his own
        this._heard(p.character !== 'bonzi' ? 'playerHit' : p.hp > 0 ? 'gorillaHurt' : 'gorillaDie', p.x + p.w / 2);
        // R465: arm directional damage indicator
        this._damageIndicatorT = 30;
        // R709: duo deaths route to the shared-lives down/revive path
        if (p.hp <= 0) {
            if (this.duo) this._onDuoPlayerDown(p);
            else this._onPlayerDeath();
        }
        else if (p.hp <= 1 && !p.rageUsedThisStage) this._triggerRage(p);
    }

    _triggerRage(p = this.player) {
        p.rageFrames = p.rageMaxFrames;
        p.rageUsedThisStage = true;
        audio.sfx?.('powerup');
        this._heard(p.character === 'bonzi' ? 'bonziTagIn' : 'rageRoar', p.x + p.w / 2);      // the ape beats his chest
        particles.floatingText?.(p.x + p.w / 2, p.y - 14, 'RAGE!!', '#ff3030', 70, -0.35, 1.4);
        // R418b: bark so the player reads WHY they're invuln
        const bark = rageBark(p.character);
        particles.floatingText?.(p.x + p.w / 2, p.y - 30, bark, '#ffe070', 150, -0.35, 1);
        for (let i = 0; i < 16; i++) {
            const a = (i / 16) * Math.PI * 2;
            particles.spawn?.(p.x + p.w / 2, p.y + p.h / 2,
                Math.cos(a) * 2.4, Math.sin(a) * 2.4, 24, '#ff5050', 2, 0.05);
        }
    }

    // R465: combo-aware score gain. Chained kills within 4s bump multiplier.
    // Returns the effective gain (post-multiplier) for any callers that need it.
    // R709: pIdx credits the owning player. The combo chain stays ENGINE
    // level on purpose — it's a TEAM combo (same call as turret R708).
    _scoreKill(base, x, y, pIdx = 0) {
        const t = this.t || 0;
        if (this._lastKillT == null || (t - this._lastKillT) > 240) {
            this._comboCount = 1;
        } else {
            this._comboCount = (this._comboCount || 0) + 1;
        }
        this._lastKillT = t;
        const mult = (this._comboCount >= 5) ? 4 :
                     (this._comboCount >= 4) ? 3 :
                     (this._comboCount >= 3) ? 2 : 1;
        const gain = base * mult;
        const owner = this.players[pIdx] || this.player;
        owner.score += gain;
        // R489: kill counter for achievements
        owner.kills = (owner.kills || 0) + 1;
        if (mult > 1 && x != null && y != null) {
            particles.floatingText?.(x, y - 6, `COMBO x${mult}!`,
                mult >= 4 ? '#ff80ff' : mult >= 3 ? '#ff8050' : '#ffe070',
                50, -0.6, 1);
            audio.sfx?.('combo' + Math.min(4, mult - 1));
        }
        return gain;
    }

    // R262: respawn in-place when HP hits 0, only fall to gameOver after all
    // lives are spent. Clears enemy bullets so the player doesn't immediately
    // re-die into the same shot pattern that killed them.
    _onPlayerDeath() {
        this.player.lives--;
        achievements.countLifeDeath();   // R695: lifetime STATS counter
        if (this.game) this.game.totalDeaths++;   // and the run's own count
        this.enemyBullets = [];
        audio.sfx?.('playerDeath');               // the last life is heard going, too
        if (this.player.character !== 'bonzi') this._heard('bodyFall', this.player.x + this.player.w / 2);     // his last cry ends on that
        if (this.player.lives < 0) {
            this.game._fadeTo('gameOver');
            return;
        }
        // What he was stays lying where he fell while the next life blinks in.
        this._fallen = { x: this.player.x + this.player.w / 2, at: this.t };
        this.player._hurtT = 0;
        this.player.hp = this.player.maxHp;
        this.player.iframes = 120;     // 2s of grace
        // Briefly recenter the player so they don't respawn standing in a
        // boss bullet stream.
        this.player.x = GAME.W / 2 - this.player.w / 2;
    }

    // R709: duo death — mirrors beat R707 / platformer R698 rules. A death
    // spends a SHARED life (game.sharedLives) and starts a 2.5s down
    // counter; the partner standing on the soul burns it 4x faster (R700
    // touch-revive). Pool empty = down for good; both down for good = game
    // over. Unlike solo _onPlayerDeath, duo downs do NOT clear
    // enemyBullets — the living partner is still dodging that pattern.
    _onDuoPlayerDown(p) {
        const g = this.game;
        achievements.countLifeDeath();   // R695: lifetime STATS counter
        if (g) {
            g.totalDeaths++;
            // CARRY ON counts every partner death, matching _tickDuoDeaths
            if (g.coopStageStats) g.coopStageStats.partnerDeathsThisStage++;
        }
        audio.sfxAt?.('playerDeath', 0.5);       // half of the team, half as loud
        if (p.character !== 'bonzi') this._heard('bodyFall', p.x + p.w / 2);
        p.rageFrames = 0;
        if (g && g.sharedLives > 0) {
            g.sharedLives--;
            p._duoDownT = 150;   // 2.5s until the partner-side respawn
        } else {
            p._duoDownT = -1;    // pool empty — down for good
        }
    }

    _tickDuoDowns() {
        const [a, b] = this.players;
        for (const pl of this.players) {
            if (!(pl._duoDownT > 0)) continue;
            const other = pl === a ? b : a;
            // R700 touch-revive: live partner standing over the soul burns
            // the countdown 4x faster (same rect-overlap test, +6px slack).
            const touching = other && other._duoDownT == null && other.hp > 0 &&
                other.x < pl.x + pl.w + 6 && other.x + other.w > pl.x - 6 &&
                other.y < pl.y + pl.h + 6 && other.y + other.h > pl.y - 6;
            pl._duoReviveBoost = touching;
            pl._duoDownT = Math.max(0, pl._duoDownT - (touching ? 4 : 1));
            if (pl._duoDownT === 0) {
                // R705: only credit the touch-revive achievements when the
                // partner was on the body at the finishing frame.
                if (touching) {
                    achievements.stats.duoTouchRevives++;
                    achievements.update({});
                    achievements._save();
                }
                this._duoRespawn(pl);
            }
        }
        // _fadeTo silently no-ops while a transition is mid-flight
        // (transition !== 0), so a one-shot latch here could swallow the
        // game over entirely. Re-fire every frame instead — the guard in
        // _fadeTo makes repeats free, and the scene swap stops our update.
        if (a._duoDownT === -1 && b._duoDownT === -1) {
            this.game._fadeTo('gameOver');
        }
    }

    // R709: respawn a downed duo player at their living partner's side on
    // the ground rail (fall back to screen center when both went down).
    _duoRespawn(pl) {
        const other = pl === this.players[0] ? this.players[1] : this.players[0];
        const otherLive = other && other._duoDownT == null && other.hp > 0;
        pl.x = otherLive ? other.x : GAME.W / 2 - pl.w / 2;
        pl.x = Math.min(Math.max(pl.x, PLAYER_X_MIN), PLAYER_X_MAX);
        pl.y = RAIL_Y - pl.h;
        pl.vy = 0;
        pl.jumpsLeft = 2;
        pl.hp = pl.maxHp;
        pl.iframes = 90;   // generous re-entry — the fight kept going here
        pl._hurtT = 0;
        pl.rageFrames = 0;
        pl._duoDownT = null;
        pl._duoReviveBoost = false;
        audio.sfx?.('respawn');
    }

    _tickTurrets() {
        for (const t of this.turrets) {
            if (!t.alive) continue;
            if (t.hitFlash > 0) t.hitFlash--;
            t.fireT++;
            if (t.fireT >= TURRET_FIRE_PERIOD) {
                t.fireT = 0;
                this._turretVolley(t);
            }
        }
    }

    _turretVolley(t) {
        const cx = depthX(t.originX, t.t);
        const cy = depthY(t.t) - t.h / 2;
        // Aim partly toward the nearest living player so the 3-way isn't
        // always neutral (R709: was hardwired to P1).
        const target = this._nearestPlayer(cx, cy);
        const px = target.x + target.w / 2;
        const dx = (px - cx) * 0.25;
        for (const sp of [-0.5, 0, 0.5]) {
            this.enemyBullets.push({
                x: cx, y: cy,
                vx: sp * TURRET_BULLET_SPEED + dx * 0.05,
                vy: TURRET_BULLET_SPEED,
                life: 240,
            });
        }
        this._heard(this.sfxKeys.turretFire, cx, near(t.t));
    }

    _tickGrunts() {
        for (const [i, g] of this.grunts.entries()) {
            if (!g.alive) continue;
            if (g.hitFlash > 0) g.hitFlash--;
            if (g.muzzleT > 0) g.muzzleT--;
            g.runT++;
            if (g.runT < g.spawnDelay) continue;
            // At first all are in the middle, so his cry comes from the side he will come up on
            if (g.runT === Math.max(1, g.spawnDelay)) this._heard(this.sfxKeys.gruntStart, g.originX, 0.8);
            const tt = (g.runT - g.spawnDelay) / GRUNT_RUN_FRAMES;
            // Grunt reaches the player's rail and explodes (rushes player)
            if (tt >= 1) {
                g.alive = false;
                const cx = depthX(g.originX, 1);
                particles.explosion(cx, RAIL_Y - 12, '#a8c060', 22);
                this._heard('explode', cx);
                // Splash damage — R709: test EVERY living player, the
                // blast doesn't care who it lands next to.
                for (const p of this.players) {
                    if (p._duoDownT != null || p.hp <= 0) continue;
                    const dx = cx - (p.x + p.w / 2);
                    if (Math.abs(dx) < 24 && p.iframes <= 0) {
                        this._lastHitAngle = dx > 0 ? 0 : Math.PI;      // from that side
                        this._damagePlayer(1, p);
                    }
                }
                continue;
            }
            // Heard coming before he is there. They do not run in step, or three would sound like one.
            if ((g.runT + 4 * i) % 13 === 0) this._heard(this._floor(), depthX(g.originX, tt), 0.2 + 0.8 * tt);
            // Fire forward periodically
            g.fireT++;
            if (g.fireT >= GRUNT_FIRE_PERIOD) {
                g.fireT = 0;
                g.muzzleT = 6;
                const cx = depthX(g.originX, tt);
                const cy = depthY(tt) - 14 * depthScale(tt);
                // R270: grunt bullets get the floppy-disk projectile sprite
                // in the office stage. The bullet is flagged so the draw
                // loop picks the right animation frame.
                this.enemyBullets.push({
                    x: cx, y: cy,
                    vx: 0, vy: 1.4,
                    life: 200,
                    ofRunner: true,       // drawn along the painted floor, see _onFloor
                    isFloppy: !!this.data.gruntBulletAnimKey,
                    spinT: 0,
                });
                this._heard(this.sfxKeys.gruntFire, cx, near(tt));
            }
        }
    }

    _tickBarriers() {
        for (const b of this.barriers) {
            b.phase = (b.phase + 1) % BARRIER_PERIOD;
            // The picture powers up for its last 27 ticks: the moment to get ready to jump. Warnings
            // are louder than they were cut, or they would drown in his own held fire.
            if (b.phase === BARRIER_PERIOD - 27) audio.sfx?.('barrierCharge');
            if (b.phase === 0) { b.pulses = (b.pulses || 0) + 1; audio.sfxAt?.('electricalSpark', 2); }
            const on = b.phase < BARRIER_ON_FRAMES;
            if (!on) continue;
            // R350: electric laser ACTUALLY damages the player when their
            // feet are on the ground rail during an active pulse. Player
            // must JUMP (or double-jump) to clear the laser sweep.
            // The laser fires at ground-rail level — the player's standing
            // foot position. Their chest at jump-apex clears the danger.
            // R709: the sweep spans the whole rail — test EVERY living
            // player, each must time their own jump.
            // Danger zone: the painted band, so clearing the picture is enough.
            // When grounded, feet are at RAIL_Y which is inside the zone.
            const dangerTop = RAIL_Y - BARRIER_HALF_H;
            const dangerBot = RAIL_Y + BARRIER_HALF_H;
            for (const p of this.players) {
                if (p._duoDownT != null || p.hp <= 0) continue;
                const playerFeetY = p.y + p.h;     // bottom of player AABB
                if (p.iframes <= 0 && playerFeetY > dangerTop && playerFeetY < dangerBot) {
                    // R418: route through shared path so rage gates lightning too
                    const before = p.hp;
                    this._lastHitAngle = Math.PI / 2;                   // from below
                    this._damagePlayer(1, p);
                    if (p.hp !== before) {
                        this._heard('electrocute', p.x + p.w / 2);
                        particles.hitBurst(p.x + p.w / 2, p.y + p.h - 4, '#a0e0ff');
                        if (this._shake) this._shake(4, 12);
                    }
                }
            }
        }
    }

    _tickBossEntry() {
        this.bossEntryT = (this.bossEntryT || 0) + 1;
        if (this.bossEntryT === 30 && this.data.bossKind === 'SPINDLER') audio.sfx?.('doctorLaugh');       // his portrait slides in
        if (this.bossEntryT >= 90) {
            this.phase = 'boss';
        }
    }

    _tickShields() {
        for (const s of this.shields) {
            if (!s.alive) continue;
            if (s.hitFlash > 0) s.hitFlash--;
            s.angle += 0.03;
        }
    }

    _tickCore() {
        const c = this.core;
        if (!c || !c.alive) return;
        if (c.hitFlash > 0) c.hitFlash--;
        if (c._hurtT > 0) c._hurtT--;
        c.fireT++;
        // R308: phase-2 Mecha-Gates fires faster via fireCdMul shrinkage
        const firePeriod = CORE_FIRE_PERIOD * (c.fireCdMul || 1);
        // R465: charge-tell — 20f windup before attack, red flash on boss
        if (c.fireT >= firePeriod - 20 && c.fireT < firePeriod) {
            if (c.fireT === firePeriod - 20) audio.sfx?.('bossChargeTell');
            c.hitFlash = Math.max(c.hitFlash || 0, 1);   // red glow during charge
        }
        if (c.fireT >= firePeriod) {
            c.fireT = 0;
            c.hitFlash = 0;
            // R271: per-stage attack pattern. Default = 5-way spread fan
            // (Spindler's bio-core). Ballmer = chair-throw arcs.
            const style = this.data.coreAttackStyle || 'spread5';
            if (style === 'chair') {
                this._fireChairs(c);
            } else {
                for (let i = -2; i <= 2; i++) {
                    this.enemyBullets.push({
                        x: c.x, y: this.data.core ? BACK_WALL_Y + 30 : c.y + c.h / 2,
                        vx: i * 0.6,
                        vy: 1.8,
                        life: 220,
                        isSyringe: this.data.bossKind === 'SPINDLER',
                    });
                }
            }
            audio.sfx(this.sfxKeys.coreFire);
        }
    }

    // R271: Ballmer's chair-throw attack. Lobs 1-2 chairs in arcs toward the
    // player's current x, with rotation animation. Chairs use the painted
    // chair sprite (4-frame spin) and are physics-projectiles — gravity-
    // affected. The chair frame index advances based on flight time.
    _fireChairs(c) {
        // R709: lob at the nearest living player, not always P1
        const target = this._nearestPlayer(c.x, c.y);
        const playerCx = target.x + target.w / 2;
        // 1 chair when boss > 50% HP, 2 chairs when wounded — gets harder.
        const numChairs = (c.hp < c.maxHp * 0.5) ? 2 : 1;
        for (let i = 0; i < numChairs; i++) {
            // Aim with some spread so 2-chair volleys cover left + right.
            const lateralOffset = (numChairs === 2) ? (i === 0 ? -32 : 32) : 0;
            const targetX = playerCx + lateralOffset;
            const dx = targetX - c.x;
            // Lob shot: vy negative (upward) initially, gravity pulls it down.
            // Tune for ~1.2s flight time to player rail.
            const flightFrames = 72;
            const gravity = 0.06;
            // Solve for initial vx, vy to land at (targetX, RAIL_Y) from
            // (c.x, c.y). x: dx = vx * flightFrames. y: dy = vy*t + 0.5*g*t².
            const vx = dx / flightFrames;
            const dy = (RAIL_Y - 12) - c.y;
            const vy = (dy - 0.5 * gravity * flightFrames * flightFrames) / flightFrames;
            this.enemyBullets.push({
                x: c.x, y: c.y + c.h / 2,
                vx, vy,
                gravity,
                life: flightFrames + 30,
                isChair: true,
                spinT: 0,    // for sprite animation
            });
        }
    }

    // R314: optional camera shake. Caller passes ampFrames; positive amp,
    // decays linearly to zero. Reads in draw() to offset the whole canvas.
    _shake(amp = 4, frames = 14) {
        // R667: honor SHAKE INTENSITY + reduced-motion. game.js pushes the
        // preference into camera.shakeScale every frame (reducedMotion → 0);
        // this engine's private shake was the one path that bypassed it.
        const s = this.game?.camera?.shakeScale ?? 1;
        if (s <= 0) return;
        this._shakeAmp = Math.max(this._shakeAmp || 0, amp * s);
        this._shakeT = Math.max(this._shakeT || 0, frames);
    }

    // Painted fireball, small for what is far down the corridor, with sparks in
    // the colour of what broke. The shared effects run on after the stage is won.
    _explosion(x, y, color, scale = 1) {
        particles.spriteBurst(x, y, scale, 5, 'fx_explosion');
        audio.sfxAt?.('explode', 0.8 * scale, this._side(x));
        for (let i = 0; i < 14; i++) {
            const a = Math.random() * Math.PI * 2, s = (0.8 + Math.random() * 2) * scale;
            particles.spawn(x, y, Math.cos(a) * s, Math.sin(a) * s, 16 + Math.random() * 14, i % 3 ? color : '#ffe070', scale < 1 ? 1 : 2, 0.08);
        }
    }

    // R308: Mecha-Gates phase-2 transition. The mech's "core" hits 0 hp,
    // it staggers + explodes, the pilot ejects skyward, and a smaller +
    // faster on-foot boss appears. Phase-2 inherits the same core slot
    // (so existing hit-detection still works) but with new stats.
    _mechaEject() {
        const c = this.core;
        // Phase 1 freeze — drop into the eject cinematic. Mechanics resume
        // when phase === 'play' is restored at the end of the cinematic.
        this.phase = 'mechaEject';
        this.mechaEjectT = 0;
        this.mechaEjectX = c.x;
        this.mechaEjectY = c.y;
        // Big multi-burst explosion sequence over ~90 frames driven from
        // _tickMechaEject below.
        audio.sfx('bossDie');
        this._explosion(c.x, c.y, '#ff60a0');
        this._explosion(c.x - 10, c.y + 4, '#ffa040');
        this._explosion(c.x + 10, c.y - 4, '#ffa040');
        // Mark the existing core slot as dead during the cinematic so
        // bullets pass through. The phase-2 boss will replace it.
        c.alive = false;
    }

    _spawnMechaPhase2() {
        // Smaller, faster Gates-on-foot. Reuse the core slot so the
        // existing hit-detection block above continues to work; flag it
        // with isPhase2 so a second 0-hp event ends the fight.
        // R567j: phase-2 reveal also gets a nameplate.
        audio.sfx?.('bossSpotted');
        this._bossNameplateT = 90;
        this._bossNameplateLabel = 'GATES';
        const p2Hp = this._scaledBossHp(Math.max(8, Math.floor(CORE_HP * 0.45)));
        this.core = {
            x: GAME.W / 2,
            y: BACK_WALL_Y + 22,
            w: 18, h: 22,
            hp: p2Hp,
            maxHp: p2Hp,
            alive: true,
            fireT: 0, hitFlash: 0,
            isPhase2: true,
            // Phase-2 attack cadence — roughly half the cooldown, double
            // the danger.
            fireCdMul: 0.5,
        };
        // No new shields in phase 2 — the eject cinematic stripped them.
        this.shields = [];
        this.phase = 'boss';
    }

    _tickMechaEject() {
        const t = ++this.mechaEjectT;
        // Stuttered detonations across the first 60 frames
        if (t === 18 || t === 36 || t === 52) {
            this._explosion(
                this.mechaEjectX + (Math.random() - 0.5) * 18,
                this.mechaEjectY + (Math.random() - 0.5) * 10,
                t === 52 ? '#ffe070' : '#ff8040'
            );
            audio.sfx('bossHit');
        }
        // Final big burst + spawn phase 2
        if (t === 90) {
            this._explosion(this.mechaEjectX, this.mechaEjectY - 6, '#ffe070');
            this._explosion(this.mechaEjectX, this.mechaEjectY - 6, '#ff60a0');
            audio.sfx('bossDie');
        }
        if (t >= 120) {
            this._spawnMechaPhase2();
        }
    }

    _tickShake() {
        // R314: shake decay
        if (this._shakeT > 0) {
            this._shakeT--;
            this._shakeAmp *= 0.90;
            if (this._shakeT <= 0) { this._shakeAmp = 0; }
        }
    }

    // ============== draw ==============
    draw() {
        const ctx = this.ctx;
        // R314: apply screen shake before drawing scene. HUD is drawn AFTER
        // restoring so it remains stable while the world rattles.
        const hasShake = (this._shakeAmp || 0) > 0.1;
        if (hasShake) {
            this._drawRoom(ctx);      // under the shaken one, or its edges would show the last frame
            ctx.save();
            const sx = (Math.random() - 0.5) * 2 * this._shakeAmp;
            const sy = (Math.random() - 0.5) * 2 * this._shakeAmp;
            ctx.translate(sx | 0, sy | 0);
        }
        this._drawRoom(ctx);
        // R307: drifting ambient embers/sparks behind the action.
        this._drawAmbientEmbers(ctx);
        // Segment indicator (top-center)
        this._drawSegmentTag();
        // Sensors/turrets/grunts/barriers (in depth-sorted order — far first)
        this._drawBarriers();
        this._drawTurrets();
        this._drawGrunts();
        this._drawBoss();
        // R308: Mecha-Gates eject cinematic — drawn over the dead phase-1
        // boss position. Shows the ejecting pilot rising into the sky on a
        // chute. Only renders during this.phase === 'mechaEject'.
        if (this.phase === 'mechaEject') this._drawMechaEject(ctx);
        // R308: phase-2 banner — first ~120 frames after the eject, show
        // "PHASE 2" in red over the new boss.
        if (this.core && this.core.isPhase2 && this.core.hp === this.core.maxHp && (this.t % 30) < 18) {
            drawText(ctx, 'PHASE 2', GAME.W / 2, BACK_WALL_Y + 50, '#ff60a0', 1, 'center');
        }
        // Player bullets: the platform stages' round, turned into its flight.
        const round = sprites.images.get('proj_bullet_2');
        for (const b of this.bullets) {
            const x = Math.round(b.x + 1 + (b.tip || 0) * Math.max(0, 1 - (90 - b.life) / 9));
            const y = Math.round((this.grunts.length ? this._onFloor(b.y, 12) : b.y) + 3);
            if (round) this._drawTurned(ctx, round, x, y, Math.atan2(b.vy, b.vx));
            else {
                ctx.fillStyle = '#ffe070';
                ctx.fillRect(x - 1, y - 3, 2, 6);
            }
        }
        // Enemy bullets — chairs (R271), floppy disks (R270) and syringes are what
        // was thrown; everything else is the red round of the first-person stages.
        for (const b of this.enemyBullets) {
            const x = Math.round(b.x), y = Math.round(b.ofRunner ? this._onFloor(b.y, 14) : b.y);
            if (b.isChair) {
                const frameIdx = (Math.floor(b.spinT / 4) % 4) + 1;
                const chairImg = sprites.images.get('chair_' + frameIdx);
                if (chairImg) {
                    ctx.imageSmoothingEnabled = false;
                    const drawW = 24, drawH = 24;
                    ctx.drawImage(chairImg, 0, 0, chairImg.width, chairImg.height,
                                  Math.round(b.x - drawW / 2),
                                  Math.round(b.y - drawH / 2),
                                  drawW, drawH);
                } else {
                    ctx.fillStyle = '#a0a0a0';
                    ctx.fillRect(b.x - 8, b.y - 8, 16, 16);
                }
                continue;
            }
            // A runner's shot grows on its way here, like the runner.
            const name = b.isFloppy ? 'floppy_' + ((Math.floor(b.spinT / 3) % 4) + 1)
                : b.isSyringe ? 'r724_syringe_flight_' + ((this.t >> 2) % 4 + 1)
                : 'r724_doom_hostile_' + ((this.t >> 2) % 2 + 1);
            let img = sprites.images.get(name);
            if (img && b.ofRunner) {
                const h = Math.round((b.isFloppy ? 12 : 16) * runnerScale(Math.max(0, Math.min(1, (b.y - 52.5) / 129.5))));
                img = sprites.fitted(name, h * img.width / img.height, h);
            }
            if (img) this._drawTurned(ctx, img, x, y, b.isSyringe ? Math.atan2(b.vy, b.vx) : 0);
            else {
                ctx.fillStyle = '#ff8040';
                ctx.fillRect(x - 1, y - 1, 3, 3);
            }
        }
        // Player (last — always on top)
        this._drawPlayer();
        // R709: downed duo soul markers over the player layer
        if (this.duo) this._drawDuoSouls(ctx);
        // R280: door-approach phase. The painting has its own goal at the far end:
        // light breathes around it, and it comes closer while he runs.
        // R333: the label is configurable via stage data.
        if (this.phase === 'doorApproach') {
            const z = this._zoom(), at = this._floorY() - 8;
            const y = at + ((this.data.bgViews?.[this.segment]?.[5] ?? at - 12) - at) * z;
            const glow = ctx.createRadialGradient(VANISH_X, y, 0, VANISH_X, y, 44 * z);
            glow.addColorStop(0, 'rgba(255, 214, 130, 0.55)');
            glow.addColorStop(1, 'rgba(255, 190, 90, 0)');
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            ctx.globalAlpha = 0.45 + 0.35 * Math.sin((this.doorT || 0) * 0.12);
            ctx.fillStyle = glow;
            ctx.fillRect(VANISH_X - 44 * z, y - 44 * z, 88 * z, 88 * z);
            ctx.restore();
            if (this.data.doorLabel) drawTextOutlined(ctx, this.data.doorLabel, VANISH_X, Math.round(y - 32 * z), '#ffe070', '#000000', 1, 'center');
            const doorName = this.data.bossDisplayName || this.data.bossKind || 'BOSS';
            drawTextOutlined(ctx, doorName, GAME.W / 2, GAME.H - 18, '#ff80a0', '#000000', 1, 'center');
        }
        // R290: boss entry telegraph. Lower-half panel slides up showing the
        // painted boss portrait + name (matches the platformer BOSS_INTRO
        // visual language). 90-frame phase before the arena unlocks.
        if (this.phase === 'bossEntry') {
            const t = this.bossEntryT;
            const cx = GAME.W / 2;
            // Background dim wash that fades in
            const dimA = Math.min(0.55, t * 0.015);
            ctx.fillStyle = `rgba(20, 8, 28, ${dimA})`;
            ctx.fillRect(0, 0, GAME.W, GAME.H);
            // Pulsing telegraph ring at back wall
            const ringA = 0.4 + 0.4 * Math.sin(t * 0.3);
            ctx.strokeStyle = `rgba(255, 96, 160, ${ringA})`;
            ctx.lineWidth = 1;
            const r = 30 + Math.sin(t * 0.15) * 6;
            ctx.beginPath();
            ctx.arc(cx, BACK_WALL_Y + 30, r, 0, Math.PI * 2);
            ctx.stroke();
            // Painted boss portrait — slides up from below across t=20..50
            const portraitKey = this.data.bossPortraitKey;
            const img = portraitKey && t > 20 ? sprites.images.get(portraitKey) : null;
            if (img) {
                const slideK = Math.max(0, Math.min(1, (t - 20) / 30));
                const eased = 1 - Math.pow(1 - slideK, 3);
                const pH = Math.round(GAME.W * img.height / img.width);
                ctx.drawImage(sprites.fitted(portraitKey, GAME.W, pH), 0, Math.round(GAME.H - pH * eased));
            }
            // Boss name banner — slides in from right at t > 35
            if (t > 35) {
                const slideK = Math.min(1, (t - 35) / 22);
                const eased = 1 - Math.pow(1 - slideK, 3);
                const startX = GAME.W + 80;
                const endX = GAME.W / 2;
                const nameX = startX - (startX - endX) * eased;
                const name = this.data.bossDisplayName || 'BOSS';
                drawTextOutlined(ctx, name, nameX, 20, '#ff5050', '#1a0010', 2, 'center');
            }
            // "VS" / "BOSS" tag pulses near top
            if (t > 12) {
                const a = 0.6 + 0.4 * Math.sin(t * 0.25);
                ctx.globalAlpha = a;
                drawText(ctx, '!! BOSS !!', cx, 8, '#ffe070', 1, 'center');
                ctx.globalAlpha = 1;
            }
        }
        // R307: lightning flash before HUD so HUD stays legible.
        this._drawLightning(ctx);
        // R386: data-driven ambient props (FPS arena uses fixed camera
        // so viewX/viewY both 0).
        if (this.game._ambientProps) {
            const fakeCam = { viewX: 0, viewY: 0 };
            this.game._ambientProps.draw(ctx, fakeCam);
        }
        // RAGE, COMBO and rage sparks go to the shared particle system, which
        // this engine never drew: five seconds of invincibility with no word why.
        particles.draw(ctx, { viewX: 0, viewY: 0 });
        particles.drawFloats(ctx, { viewX: 0, viewY: 0 }, drawText, drawTextOutlined);
        // R314: restore shake-transformed canvas before HUD so the HUD stays
        // pinned to the screen and doesn't rattle.
        if (hasShake) ctx.restore();
        // HUD
        this._drawHUD();
        // R465: directional damage indicator
        if (this._damageIndicatorT > 0) {
            this._damageIndicatorT--;
            drawHurtEdge(ctx, this._lastHitAngle || 0, this._damageIndicatorT / 30);
        }
        // R469: HUD Clippy face — only during DANGER / RAGE, below the combo
        {
            const p = this.player;
            // R667: face-panel hurt jitter respects reduced-motion.
            const shake = (p.iframes > 30 && !options.get('reducedMotion')) ? ((Math.random() - 0.5) * 3) | 0 : 0;
            drawDangerFace(ctx, p, GAME.W - 32, 48, { shake });
        }
        // R465: combo HUD — top-right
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
                drawTextOutlined(ctx, txt, GAME.W - 6, 30, col, '#000000', 2, 'right');
                ctx.restore();
            }
        }
        // R567j: BOSS APPROACHING nameplate (mirrors turret CRTRON intro
        // from R567i and brawler boss intro from earlier in this commit).
        if (this._bossNameplateT > 0) {
            const npT = this._bossNameplateT;
            let npAlpha = 1;
            let npSlideY = 0;
            if (npT > 75) {
                const tt = (90 - npT) / 15;
                npAlpha = tt;
                npSlideY = -12 * (1 - tt);
            } else if (npT < 15) {
                npAlpha = npT / 15;
            }
            ctx.save();
            ctx.globalAlpha = npAlpha;
            const bx = GAME.W / 2 - 60, by = 38 + npSlideY, bw = 120, bh = 24;
            ctx.fillStyle = '#0a0612';
            ctx.fillRect(bx, by, bw, bh);
            ctx.fillStyle = '#a02020';
            ctx.fillRect(bx, by, bw, 2);
            ctx.fillRect(bx, by + bh - 2, bw, 2);
            drawText(ctx, 'BOSS APPROACHING', GAME.W / 2, by + 4, '#a02020', 1, 'center');
            const pulse = 0.7 + Math.sin(this.t * 0.18) * 0.3;
            ctx.globalAlpha = npAlpha * pulse;
            drawTextOutlined(ctx, this._bossNameplateLabel || 'BOSS', GAME.W / 2, by + 13, '#ffe070', '#1a0000', 1, 'center');
            ctx.restore();
        }
        // Stage-clear overlay
        if (this.phase === 'clear') {
            const t = this.clearT || 0;
            // After a boss it stays light long enough to see him go down.
            ctx.fillStyle = `rgba(0,0,0,${Math.max(0, Math.min(0.7, (this.core ? t - 40 : t) * 0.02))})`;
            ctx.fillRect(0, 0, GAME.W, GAME.H);
            if (t > 60) {
                // R297: clear text driven by stage data so "CORE BREACHED"
                // doesn't show on every FPS arena boss. Defaults:
                //   - endingStyle 'door' → "ENTERING..."
                //   - boss kill on Ballmer/Gates → "BOSS DOWN"
                //   - Spindler → "CORE BREACHED" (kept for thematic fit)
                let clearText;
                if (this.endingStyle === 'door') {
                    clearText = 'ENTERING...';
                } else if (this.data.clearText) {
                    clearText = this.data.clearText;
                } else {
                    const name = this.data.bossDisplayName || 'BOSS';
                    clearText = name + ' DOWN';
                }
                drawText(ctx, clearText, GAME.W / 2, GAME.H / 2 - 8, '#ffe070', 2, 'center');
                // R297: when an autoNext is configured, the arena auto-
                // advances after 120 frames — surface that to the player
                // instead of "PRESS X" so they don't think they're stuck.
                const autoNext = this.data.nextStage;
                const hint = autoNext ? '...' : `PRESS ${actionPrompt('shoot', { compact: true })}`;
                const a = 0.6 + 0.4 * Math.sin(t * 0.15);
                ctx.globalAlpha = a;
                drawText(ctx, hint, GAME.W / 2, GAME.H / 2 + 12, '#a890b0', 1, 'center');
                ctx.globalAlpha = 1;
            }
        }
    }

    // ============== Visual subroutines ==============
    // Going on to the next room, the painting comes closer to the far end of its floor.
    _zoom() {
        if (options.get('reducedMotion')) return 1;
        if (this.phase === 'advance') return 1 + 0.24 * (this.advanceT / 60) ** 2;
        if (this.doorT > 0) return 1 + 0.35 * Math.min(1, this.doorT / 180);
        return 1;
    }

    _drawRoom(ctx) {
        const room = this._room(), z = this._zoom(), y = this._floorY() - 8;
        if (!room) {
            ctx.fillStyle = '#080a14';
            ctx.fillRect(0, 0, GAME.W, GAME.H);
            return;
        }
        ctx.imageSmoothingEnabled = z > 1;
        ctx.drawImage(room, VANISH_X * (1 - z), y * (1 - z), GAME.W * z, GAME.H * z);
        ctx.imageSmoothingEnabled = false;
        // The next room fades in at the end of the walk.
        const next = this.phase === 'advance' && this.advanceT > 44 ? this._room(this.segment + 1) : null;
        if (next) {
            ctx.globalAlpha = Math.min(1, (this.advanceT - 44) / 15);
            ctx.drawImage(next, 0, 0);
            ctx.globalAlpha = 1;
        }
    }

    // From the flat reckoning to the painted floor: the row on which to show a shot at
    // row y that flies `up` px above the floor. A shot meets a runner in the picture in
    // the very tick it meets him in the reckoning, and the game plays as it always did.
    _onFloor(y, up) {
        const t = (y - depthY(0) + up * depthScale(0)) / (depthY(1) - depthY(0) - up * (depthScale(1) - depthScale(0)));
        return t < 1 ? this._runnerY(t) - up * runnerScale(t) : y;
    }

    _drawTurned(ctx, img, x, y, angle) {
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        ctx.translate(x, y);
        if (angle) ctx.rotate(angle);
        ctx.drawImage(img, -(img.width >> 1), -(img.height >> 1));
        ctx.restore();
    }

    _drawSegmentTag() {
        const ctx = this.ctx;
        // R268: per-stage segment labels — stage data can override.
        const labels = this.data.segmentLabels || [
            'SEGMENT 1 / TURRETS',
            'SEGMENT 2 / GRUNTS',
            'SEGMENT 3 / BARRIER',
            'CORE',
        ];
        // Between the hearts and the room counter. Easy has twelve hearts, which
        // leaves space only for the room's own name.
        const left = 12 + this.player.maxHp * 8, right = GAME.W - 32;
        let label = labels[this.segment] || '';
        if (textWidth(label) > right - left - 4) label = label.split(' / ').pop();
        // The boss's entrance and the walk to the next room have their own titles.
        if (this.phase !== 'bossEntry' && this.phase !== 'advance') drawText(ctx, label, (left + right) / 2, 6, '#80a0c0', 1, 'center');
        // R474: big segment-intro overlay during the 60f 'advance' phase.
        // Letterbox bars slide in + the upcoming segment label scales up so
        // the transition feels intentional instead of a quiet backdrop swap.
        if (this.phase === 'advance') {
            const t = this.advanceT / 60;          // 0 → 1
            // Letterbox bars: slide-in over first 12f, hold, slide-out last 12f
            const barH = 22;
            let barT;
            if (this.advanceT < 12) barT = this.advanceT / 12;
            else if (this.advanceT > 48) barT = (60 - this.advanceT) / 12;
            else barT = 1;
            barT = Math.max(0, Math.min(1, barT));
            ctx.save();
            ctx.fillStyle = 'rgba(0, 0, 0, 0.9)';
            ctx.fillRect(0, 0, GAME.W, barH * barT);
            ctx.fillRect(0, GAME.H - barH * barT, GAME.W, barH * barT);
            // Done here, and what comes next (we're advancing INTO this.segment+1).
            // The room's own name alone: the whole label is wider than the screen.
            const nextLabel = (labels[this.segment + 1] || labels[this.segment] || '').split(' / ').pop();
            const fadeIn = Math.min(1, this.advanceT / 12);
            const fadeOut = Math.min(1, (60 - this.advanceT) / 12);
            ctx.globalAlpha = Math.min(fadeIn, fadeOut);
            drawTextOutlined(ctx, `SEGMENT ${this.segment + 1} CLEAR`, GAME.W / 2, 72, '#7cf49a', '#000000', 1, 'center');
            drawTextOutlined(ctx, nextLabel, GAME.W / 2, 86, '#ffe070', '#000000', 2, 'center');
            drawTextOutlined(ctx, 'ADVANCING', GAME.W / 2, 108, '#a0d8ff', '#000000', 1, 'center');
            ctx.restore();
        }
    }

    _drawBarriers() {
        if (!this.barriers.length) return;
        const ctx = this.ctx;
        for (const b of this.barriers) {
            // R269: pick a barrier frame based on the phase. The 4-frame
            // animation maps to the on/off cycle:
            //   phase [0..ON_FRAMES)  → frame 1 (fully on) then 2 (crackling)
            //   phase [ON..PERIOD)    → frame 3 (off) then 4 (powering up)
            // The crackling/powering frames sit at the boundaries so the
            // transition reads as fade-out + fade-in instead of binary.
            const on = b.phase < BARRIER_ON_FRAMES;
            let frameIdx;
            if (on) {
                // 0-40% of on window = full bright, 40-100% = crackling
                frameIdx = (b.phase < BARRIER_ON_FRAMES * 0.7) ? 1 : 2;
            } else {
                // 0-60% of off window = idle, 60-100% = powering up
                const offPhase = b.phase - BARRIER_ON_FRAMES;
                const offLen = BARRIER_PERIOD - BARRIER_ON_FRAMES;
                frameIdx = (offPhase < offLen * 0.7) ? 3 : 4;
            }
            const img = sprites.images.get('barrier_' + frameIdx);
            // R350: barrier now renders at floor-rail level (player's
            // feet) instead of mid-corridor — matches the new hit-zone
            // so player can VISUALLY see where the laser sweeps.
            const y = RAIL_Y;
            if (img) {
                ctx.imageSmoothingEnabled = false;
                // Tile the sprite across the corridor width so the barrier
                // reads as one continuous hazard band. Each tile is 32px
                // wide on screen — 8 tiles fill the 256px canvas.
                const tileW = 32;
                const tileH = BARRIER_HALF_H * 2;
                const dy = Math.round(y - tileH / 2);
                for (let x = 0; x < GAME.W; x += tileW) {
                    ctx.drawImage(img, 0, 0, img.width, img.height,
                                  x, dy, tileW, tileH);
                }
                // Subtle screen flicker overlay when on — sells voltage.
                if (on && Math.random() < 0.2) {
                    ctx.fillStyle = 'rgba(200, 240, 255, 0.08)';
                    ctx.fillRect(0, dy - 2, GAME.W, tileH + 4);
                }
            } else {
                // Procedural fallback (legacy)
                ctx.fillStyle = on ? 'rgba(120, 200, 255, 0.6)' : 'rgba(120, 200, 255, 0.15)';
                ctx.fillRect(16, y - 1, GAME.W - 32, 2);
            }
            // Until the second pulse, say what to do about it. This is the only
            // place in the corridor where jumping matters.
            if (!(b.pulses > 1) && this.phase === 'fight') {
                const key = actionPrompt('jump', { compact: true });
                // The touch button is itself called JUMP
                drawTextOutlined(ctx, `${key === 'JUMP' ? key : `${key} TO JUMP`} THE LASER`,
                    GAME.W / 2, 132, '#a0e0ff', '#000000', 1, 'center');
            }
        }
    }

    _drawTurrets() {
        const ctx = this.ctx;
        const img = sprites.images.get(this.spriteKeys.turret);
        for (const t of this.turrets) {
            if (!t.alive) continue;
            // One picture, made for this distance and drawn as it is.
            const tw = img ? img.width : t.w, th = img ? img.height : t.h;
            // R520: pre-fire glow + recoil bob for stationary turrets.
            // Frames-to-fire counts down from TURRET_FIRE_PERIOD. In the
            // last 15 frames a red charge-glow pulses below the turret;
            // immediately AFTER firing (first 4 frames after fireT wraps),
            // a small recoil bob sells the discharge.
            const framesToFire = TURRET_FIRE_PERIOD - t.fireT;
            const charging = framesToFire > 0 && framesToFire <= 15;
            const recoiling = t.fireT >= 0 && t.fireT < 4;
            const recoilY = recoiling ? (4 - t.fireT) * 1.5 : 0;
            const tx = depthX(t.originX, t.t) - tw / 2;
            const ty = depthY(t.t) - th + recoilY;
            // Charge glow underneath
            if (charging) {
                const cT = (15 - framesToFire) / 15;
                ctx.save();
                ctx.globalCompositeOperation = 'lighter';
                ctx.globalAlpha = 0.4 + cT * 0.4;
                const cR = 6 + cT * 8;
                const cx = depthX(t.originX, t.t);
                const cy = depthY(t.t) - 4;
                const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, cR);
                grad.addColorStop(0, '#ffe070');
                grad.addColorStop(0.5, '#ff4040');
                grad.addColorStop(1, 'rgba(0,0,0,0)');
                ctx.fillStyle = grad;
                ctx.beginPath();
                ctx.arc(cx, cy, cR, 0, Math.PI * 2);
                ctx.fill();
                ctx.restore();
            }
            if (img) {
                ctx.save();
                ctx.imageSmoothingEnabled = false;
                ctx.translate(Math.round(tx), Math.round(ty));
                // The one on the right looks into the corridor too.
                if (t.originX > VANISH_X) { ctx.translate(tw, 0); ctx.scale(-1, 1); }
                ctx.drawImage(img, 0, 0, tw, th);
                if (t.hitFlash > 0 && t.hitFlash % 2 === 0) {
                    // Hit-flash overlay — lighten composite for a 1-frame pop
                    ctx.globalCompositeOperation = 'lighter';
                    ctx.globalAlpha = 0.65;
                    ctx.drawImage(img, 0, 0, tw, th);
                }
                ctx.restore();
            } else {
                // Procedural fallback if sprite missing
                ctx.fillStyle = t.hitFlash > 0 ? '#ffffff' : '#3a2818';
                ctx.fillRect(tx, ty, tw, th);
            }
        }
    }

    _drawGrunts() {
        const ctx = this.ctx;
        const strip = sprites.images.get(this.spriteKeys.grunt);
        for (const g of this.grunts) {
            if (!g.alive || g.runT < g.spawnDelay) continue;
            const tt = Math.min(1, (g.runT - g.spawnDelay) / GRUNT_RUN_FRAMES);
            const scale = runnerScale(tt);
            const rows = Math.max(RUNNER_MIN, Math.min(RUNNER_MAX, Math.round(32 * scale) + 2));
            const x = Math.round(depthX(g.originX, tt)), feet = Math.round(this._runnerY(tt)) + 1;
            // He is painted with one leg up, so turning the picture over is a step,
            // and between two steps he is off the ground.
            const stride = g.runT / 8, up = Math.round(Math.abs(Math.sin(stride * Math.PI)) * 2.4 * scale);
            // Drops his shoulders in the 12 frames before he throws
            const framesToFire = GRUNT_FIRE_PERIOD - g.fireT;
            const dip = framesToFire > 0 && framesToFire < 12 ? 1 : 0;
            ctx.fillStyle = 'rgba(0, 0, 0, 0.4)';
            ctx.fillRect(x - Math.round(6 * scale), feet - 2, Math.round(12 * scale), 2);
            if (!strip) {
                ctx.fillStyle = g.hitFlash > 0 ? '#ffffff' : '#a8c060';
                ctx.fillRect(x - 8 * scale, feet - rows, 16 * scale, rows);
                continue;
            }
            const cell = (rows - RUNNER_MIN) * RUNNER_CELL, half = RUNNER_CELL / 2;
            ctx.save();
            ctx.imageSmoothingEnabled = false;
            ctx.translate(x, feet - up + dip - RUNNER_MAX);
            if (Math.floor(stride) & 1) ctx.scale(-1, 1);
            ctx.drawImage(strip, cell, 0, RUNNER_CELL, RUNNER_MAX, -half, 0, RUNNER_CELL, RUNNER_MAX);
            if (g.hitFlash > 0 && g.hitFlash % 2 === 0) {
                ctx.globalCompositeOperation = 'lighter';
                ctx.globalAlpha = 0.65;
                ctx.drawImage(strip, cell, 0, RUNNER_CELL, RUNNER_MAX, -half, 0, RUNNER_CELL, RUNNER_MAX);
            }
            ctx.restore();
            // Whoever does not throw something shows a flash
            const flash = g.muzzleT > 0 && !this.data.gruntBulletAnimKey ? sprites.images.get('fx_muzzle_1') : null;
            if (flash) this._drawTurned(ctx, flash, x, feet - Math.round(14 * scale), Math.PI / 2);
        }
    }

    // R308: Mecha-Gates ejection cinematic.
    _drawMechaEject(ctx) {
        const t = this.mechaEjectT;
        const ex = this.mechaEjectX;
        const ey = this.mechaEjectY;
        // 0-40: smoke billowing out of the dead mech position
        if (t < 60) {
            const smokeA = Math.min(0.6, t / 40 * 0.6);
            ctx.save();
            ctx.globalAlpha = smokeA;
            ctx.fillStyle = '#404048';
            for (let i = 0; i < 5; i++) {
                const sx = ex + Math.sin(t * 0.1 + i) * 8;
                const sy = ey - (t * 0.3 + i * 4);
                ctx.fillRect(sx | 0, sy | 0, 6, 5);
            }
            ctx.restore();
        }
        // 30-120: ejecting pilot rises. Tiny silhouette + parachute appears
        // around frame 50.
        if (t >= 30) {
            const riseT = Math.min(1, (t - 30) / 90);
            const px = ex;
            const py = ey - riseT * 80;
            // Pilot dot
            ctx.save();
            ctx.fillStyle = '#202028';
            ctx.fillRect((px - 1) | 0, (py - 1) | 0, 3, 4);
            // Chute deploys around riseT=0.25
            if (riseT > 0.2) {
                const chuteR = Math.min(7, (riseT - 0.2) * 24);
                ctx.fillStyle = '#c04040';
                ctx.fillRect((px - chuteR) | 0, (py - 4) | 0, chuteR * 2, 2);
                ctx.fillStyle = '#802020';
                ctx.fillRect((px - chuteR + 1) | 0, (py - 5) | 0, chuteR * 2 - 2, 1);
                // Strings
                ctx.fillStyle = '#202028';
                ctx.fillRect((px - chuteR + 1) | 0, (py - 2) | 0, 1, 2);
                ctx.fillRect((px + chuteR - 2) | 0, (py - 2) | 0, 1, 2);
            }
            ctx.restore();
        }
        // 60-120: "EJECT!" text flashes
        if (t > 60 && (t % 12) < 8) {
            drawText(ctx, 'EJECT!', GAME.W / 2, BACK_WALL_Y + 20, '#ff8040', 1, 'center');
        }
    }

    _drawBoss() {
        if (!this.core) return;
        const ctx = this.ctx;
        const c = this.core;
        if (this.data.core) this._drawBossBody(c);
        else if (c.alive) this._drawCoreBody(c);
        if (!c.alive) return;
        // Shields — orbiting nodes (painted sprite)
        const shieldImg = sprites.images.get(this.spriteKeys.shield);
        for (const s of this.shields) {
            if (!s.alive) continue;
            const sx = c.x + Math.cos(s.angle) * s.radius;
            const sy = c.y + Math.sin(s.angle) * s.rise;
            if (shieldImg) {
                ctx.imageSmoothingEnabled = false;
                const sw = shieldImg.width, sh = shieldImg.height;
                const dx = Math.round(sx - sw / 2);
                const dy = Math.round(sy - sh / 2);
                ctx.drawImage(shieldImg, 0, 0, shieldImg.width, shieldImg.height,
                              dx, dy, sw, sh);
                if (s.hitFlash > 0 && s.hitFlash % 2 === 0) {
                    ctx.save();
                    ctx.globalCompositeOperation = 'lighter';
                    ctx.globalAlpha = 0.7;
                    ctx.drawImage(shieldImg, 0, 0, shieldImg.width, shieldImg.height,
                                  dx, dy, sw, sh);
                    ctx.restore();
                }
            } else {
                ctx.fillStyle = s.hitFlash > 0 ? '#ffffff' : '#a060ff';
                ctx.fillRect(sx - 5, sy - 5, 10, 10);
            }
        }
        // HP bar
        this._drawBossHp();
    }

    // A boss at full height, his feet on the painted floor: resting, arm raised in the
    // 20 frames before he fires, struck, and going down once the fight is won.
    _drawBossBody(c) {
        const ctx = this.ctx, base = this.spriteKeys.core;
        const pose = !c.alive ? '_death' : c.fireT >= CORE_FIRE_PERIOD - 20 ? '_fire' : c._hurtT > 0 ? '_hurt' : '';
        const key = sprites.images.get(base + pose) ? base + pose : base;
        const img = sprites.images.get(key);
        if (!img) return;
        const tremble = pose === '_fire' ? (this.t >> 1) & 1 : 0;
        const x = Math.round(c.x - img.width / 2) + tremble, y = this.data.core.feet - img.height;
        ctx.imageSmoothingEnabled = false;
        if (c.alive && this.shields.every(s => !s.alive)) {
            // Open to hits: a pulsing edge around him
            const rim = sprites.silhouette(key, '#ff60a0');
            ctx.globalAlpha = 0.45 + 0.4 * Math.sin(this.t * 0.18);
            for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1]]) ctx.drawImage(rim, x + dx, y + dy);
            ctx.globalAlpha = 1;
        }
        ctx.drawImage(img, x, y);
        if (c.alive && c.hitFlash > 0 && c.hitFlash % 2 === 0) {
            ctx.globalAlpha = 0.55;
            ctx.drawImage(sprites.silhouette(key, '#ffffff'), x, y);
            ctx.globalAlpha = 1;
        }
    }

    // Core body — painted sprite with subtle pulse-glow when shields are
    // down (core exposed = takes damage = aura visible).
    _drawCoreBody(c) {
        const ctx = this.ctx;
        const coreImg = sprites.images.get(this.spriteKeys.core);
        const allShieldsDead = this.shields.every(s => !s.alive);
        // R516: subtle hover-bob + pre-fire lean so the static painted boss
        // reads as a living menace, not a propped-up cardboard cutout.
        const bobY = Math.sin(this.t * 0.04) * 2.5;
        const framesToFire = c.fireT != null ? c.fireT : 9999;
        const fireT = framesToFire < 20 ? (20 - framesToFire) / 20 : 0;
        const leanX = fireT * Math.sin(this.t * 0.5) * 2; // tremble before fire
        if (coreImg) {
            ctx.imageSmoothingEnabled = false;
            // R471: aspect-correct width from sprite source. Was c.w+4, which
            // forced 22-wide on a 26×40 (or 18-wide phase-2 on 26×40) source
            // — visibly squished the boss. Lock height, derive width.
            const drawH = c.h + 4;
            const aspect = coreImg.naturalWidth / coreImg.naturalHeight;
            const drawW = drawH * aspect;
            const dx = Math.round(c.x - drawW / 2 + leanX);
            const dy = Math.round(c.y - drawH / 2 + bobY);
            // Pulse-glow under the core when exposed
            if (allShieldsDead) {
                const pulse = 0.4 + 0.4 * Math.sin(this.t * 0.18);
                ctx.save();
                ctx.globalCompositeOperation = 'lighter';
                ctx.globalAlpha = pulse;
                ctx.drawImage(coreImg, 0, 0, coreImg.width, coreImg.height,
                              dx, dy, drawW, drawH);
                ctx.restore();
            }
            ctx.drawImage(coreImg, 0, 0, coreImg.width, coreImg.height,
                          dx, dy, drawW, drawH);
            if (c.hitFlash > 0 && c.hitFlash % 2 === 0) {
                ctx.save();
                ctx.globalCompositeOperation = 'lighter';
                ctx.globalAlpha = 0.7;
                ctx.drawImage(coreImg, 0, 0, coreImg.width, coreImg.height,
                              dx, dy, drawW, drawH);
                ctx.restore();
            }
        } else {
            // Procedural fallback
            ctx.fillStyle = c.hitFlash > 0 ? '#ffffff' : '#400820';
            ctx.fillRect(c.x - c.w / 2, c.y - c.h / 2, c.w, c.h);
        }
    }

    _drawPlayer() {
        // R709: draw every living player; downed duo players lie where they fell
        // with a soul marker over them (see _drawDuoSouls, drawn from draw()).
        const f = this._fallen;
        if (f && this.t - f.at < 60) this._drawDown(this.player.character, f.x, Math.min(1, (60 - (this.t - f.at)) / 20));
        for (const p of this.players) {
            if (p._duoDownT != null) this._drawDown(p.character, p.x + p.w / 2, 1);
            else this._drawPlayerOne(p);
        }
    }

    _drawDown(who, x, alpha) {
        const img = sprites.images.get(`r729_back_${who}_down`);
        if (!img) return;
        this.ctx.globalAlpha = alpha;
        this.ctx.drawImage(img, Math.round(x - img.width / 2), RAIL_Y + 1 - img.height);
        this.ctx.globalAlpha = 1;
    }

    _drawPlayerOne(p) {
        const ctx = this.ctx;
        // The hit itself is shown first, then he blinks.
        const flicker = p.iframes > 0 && !(p._hurtT > 0) && (p.iframes % 4 < 2);
        if (flicker) return;
        // R709: reads the per-player _moving flag (set in _tickPlayer) —
        // polling the global input device here would animate P1's sprite
        // off P2's stick. Between rooms and towards the door he runs by himself.
        const walks = this.phase === 'advance' || this.phase === 'doorApproach' || (this.phase === 'clear' && !this.core);
        const airborne = p.y < RAIL_Y - PLAYER_H - 1;
        const step = Math.floor(p._moving ? p.runFrame : this.t * 0.2);
        let pose = p._moving || walks ? `run_${step % 4 + 1}` : 'idle';
        if (airborne) pose = 'jump';
        if (p._hurtT > 0) pose = 'hurt';
        const key = `r729_back_${p.character}_${pose}`;
        // Fallback chain: back-facing sprite → side-facing sprite → solid rect
        const img = sprites.images.get(key) || sprites.images.get('idle');
        // Clippy's two running pictures with both knees bent are the push-off: two pixels up.
        const mid = Math.round(p.x + p.w / 2), feet = Math.round(p.y + p.h) + (/^run_[24]$/.test(pose) && p.character === 'clippy' ? -1 : 1);
        if (!img) {
            ctx.fillStyle = '#80889a';
            ctx.fillRect(p.x, p.y, p.w, p.h);
            return;
        }
        // His own size, feet on the rail; the box that takes the hits stays 24x36.
        const dx = mid - (img.width >> 1), dy = feet - img.height;
        ctx.fillStyle = `rgba(0, 0, 0, ${airborne ? 0.25 : 0.4})`;
        ctx.fillRect(mid - 9, RAIL_Y - 1, 18, 2);
        // R418: rage — his own shape glows and changes colour
        const raging = p.rageFrames > 0, tail = Math.min(1, p.rageFrames / 45);
        if (raging) {
            const y = feet - 20, glow = ctx.createRadialGradient(mid, y, 4, mid, y, 32);
            glow.addColorStop(0, 'rgba(255, 64, 32, 0.8)');
            glow.addColorStop(1, 'rgba(255, 64, 32, 0)');
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            ctx.globalAlpha = (0.55 + 0.2 * Math.sin(this.t * 0.2)) * tail;
            ctx.fillStyle = glow;
            ctx.fillRect(mid - 32, y - 32, 64, 64);
            ctx.restore();
        }
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(img, dx, dy);
        if (raging) {
            const white = !options.get('reducedMotion') && (this.t >> 3) & 1;
            ctx.globalAlpha = 0.45 * tail;
            ctx.drawImage(sprites.silhouette(sprites.images.get(key) ? key : 'idle', white ? '#ffffff' : '#ff2020'), dx, dy);
            ctx.globalAlpha = 1;
        }
        // Three frames of fire at the tip of the rifle with every shot
        const tip = RIFLE_TIP[p.character][pose];
        const rate = raging ? Math.floor(BULLET_FIRE_COOLDOWN / 2) : BULLET_FIRE_COOLDOWN;
        const flash = tip && p.shootCD > rate - 3 ? sprites.images.get(`fx_muzzle_${(this.t & 1) + 1}`) : null;
        if (flash) {
            ctx.save();
            ctx.translate(mid + tip[0], feet - tip[1]);
            ctx.rotate(-Math.PI / 2);
            ctx.drawImage(flash, 0, -(flash.height >> 1));
            ctx.restore();
        }
        // Aim indicator — small chevron above the head matching facing.
        // R709: P2's chevron goes purple (matches the turret P2 reticle)
        // so the pair can tell their aim markers apart.
        const cx = p.x + p.w / 2 + p.facing * 4;
        const cy = p.y - 12;
        ctx.fillStyle = p.pIdx === 1 ? '#c060ff' : '#ffe070';
        ctx.fillRect(cx - 1, cy, 2, 4);
        if (p.facing !== 0) {
            ctx.fillRect(cx + p.facing * 2, cy + 1, 1, 2);
        }
    }

    // R709: downed duo players leave a pulsing soul marker (mirrors the
    // beat R707 / platformer R700 marker) so the partner knows where to
    // stand for the touch-revive. Green while the boost is active. FPS
    // has no camera scroll — player coords ARE screen coords.
    _drawDuoSouls(ctx) {
        for (const pl of this.players) {
            if (!(pl._duoDownT > 0)) continue;
            const mx = Math.round(pl.x + pl.w / 2);
            const my = Math.round(pl.y + pl.h / 2);
            const pulse = (Math.sin(performance.now() * 0.008) + 1) * 0.5;
            const col = pl._duoReviveBoost ? '#7cf49a' : '#a8d4ff';
            ctx.globalAlpha = 0.35 + pulse * 0.45;
            ctx.fillStyle = col;
            ctx.fillRect(mx - 1, my - 4, 2, 2);
            ctx.fillRect(mx - 1, my + 2, 2, 2);
            ctx.fillRect(mx - 4, my - 1, 2, 2);
            ctx.fillRect(mx + 2, my - 1, 2, 2);
            ctx.globalAlpha = 1;
            ctx.fillRect(mx - 1, my - 1, 2, 2);
            drawText(ctx, `${Math.ceil(pl._duoDownT / 60)}`, mx, my - 14, col, 1, 'center');
        }
    }

    _drawBossHp() {
        const allShieldsDead = this.shields.every(s => !s.alive);
        // R268: per-stage boss labels — stage data can override the
        // shielded / exposed text (e.g. Ballmer stage shows "BALLMER /
        // RAGING" → "BALLMER / EXPOSED" instead of generic "CORE").
        const labels = this.data.bossLabels || { shielded: 'CORE / SHIELDED', exposed: 'EXPOSED CORE' };
        const tag = allShieldsDead ? labels.exposed : labels.shielded;
        drawBossBar(this.ctx, this.core, { name: tag, shielded: !allShieldsDead });   // dim while shielded
    }

    _drawHUD() {
        const ctx = this.ctx;
        // R313: hearts with bezel + low-HP pulse so the HUD reads as a
        // designed element, not raw debug rects.
        // R690: heart count follows maxHp (difficulty scales it 4/6/12)
        const cells = this.player.maxHp;
        // Bezel — dark backplate slightly larger than the hearts
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillRect(4, 4, 8 + cells * 8, 10);
        // Top + bottom highlight + shadow
        ctx.fillStyle = 'rgba(255, 200, 100, 0.55)';
        ctx.fillRect(4, 4, 8 + cells * 8, 1);
        ctx.fillStyle = 'rgba(0,0,0,0.85)';
        ctx.fillRect(4, 13, 8 + cells * 8, 1);
        drawHearts(ctx, 8, 6, this.player.hp, cells);
        if (this.duo && this.players[1]) {
            // R709: duo HUD — P2's HP cells stack under P1's (purple, the
            // shared Bonzi accent), and the per-player lives bezel becomes
            // the SHARED lives pool (game.sharedLives).
            const p2 = this.players[1];
            ctx.fillStyle = 'rgba(0,0,0,0.6)';
            ctx.fillRect(4, 15, 8 + cells * 8, 10);
            ctx.fillStyle = 'rgba(192, 96, 255, 0.55)';
            ctx.fillRect(4, 15, 8 + cells * 8, 1);
            ctx.fillStyle = 'rgba(0,0,0,0.85)';
            ctx.fillRect(4, 24, 8 + cells * 8, 1);
            drawHearts(ctx, 8, 17, p2._duoDownT == null ? p2.hp : 0, cells, { full: '#c060ff', empty: '#241030' });
            // Shared lives pool bezel
            const pool = Math.max(0, this.game?.sharedLives ?? 0);
            ctx.fillStyle = 'rgba(0,0,0,0.6)';
            ctx.fillRect(4, 27, 45, 12);
            drawLives(ctx, 6, 28, pool, '#ffcc80');
            drawHudIcon(ctx, weaponIcon('MG'), 32, 29);
            // Down-status lines — P2 under the segment bezel (right), P1
            // under the left bezels. Mirrors the beat R707 corner HUD.
            if (p2._duoDownT != null) {
                const txt = p2._duoDownT > 0 ? `P2 IN ${Math.ceil(p2._duoDownT / 60)}s` : 'P2 DOWN';
                drawTextOutlined(ctx, txt, GAME.W - 6, 18,
                         p2._duoReviveBoost ? '#7cf49a' : '#ff6080', '#0a0612', 1, 'right');
            }
            const p1 = this.players[0];
            if (p1._duoDownT != null) {
                const txt = p1._duoDownT > 0 ? `P1 IN ${Math.ceil(p1._duoDownT / 60)}s` : 'P1 DOWN';
                drawTextOutlined(ctx, txt, 6, 42,
                         p1._duoReviveBoost ? '#7cf49a' : '#ff6080', '#0a0612', 1, 'left');
            }
        } else {
            // Lives counter and the gun he carries, with bezel
            ctx.fillStyle = 'rgba(0,0,0,0.6)';
            ctx.fillRect(4, 16, 45, 12);
            drawLives(ctx, 6, 17, Math.max(0, this.player.lives), '#ffcc80');
            drawHudIcon(ctx, weaponIcon('MG'), 32, 18);
        }
        // Right side — bezeled segment count
        const segTxt = (this.segment + 1) + ' / 4';
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        ctx.fillRect(GAME.W - 32, 4, 28, 10);
        ctx.fillStyle = 'rgba(255, 200, 100, 0.45)';
        ctx.fillRect(GAME.W - 32, 4, 28, 1);
        drawText(ctx, segTxt, GAME.W - 6, 6, '#ffcc80', 1, 'right');
        // Boss-name marquee that pulses on phase-2 entry
        if (this.core && this.core.isPhase2 && this.t < 240) {
            const name = this.data.bossDisplayName || 'BOSS';
            const a = 0.5 + 0.5 * Math.sin(this.t * 0.2);
            ctx.globalAlpha = a;
            drawTextOutlined(ctx, name, GAME.W / 2, 6, '#ff60a0', '#1a0010', 1, 'center');
            ctx.globalAlpha = 1;
        }
    }
}
