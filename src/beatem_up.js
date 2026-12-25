// R306: beat-em-up street-brawler scene — TMNT arcade / Streets of Rage
// movement style. Player walks left/right AND up/down on a 2D "street"
// plane (no gravity, no platforming). Aim direction follows movement;
// shoot still works. Enemies emerge from off-screen, engage on the
// player's depth row, and die in the same gun-and-grenade combat as
// the platformer / FPS arenas.
//
// Architecturally mirrors FpsArena: own scene type, owns its update +
// draw loops, reuses Player.bullets array for projectile collision.
// Coordinates are screen-pixel space (256×224 canvas internal).
//
// Stage data (returned by makeBeatEmUpStage in level.js):
//   {
//     beatMode: true,
//     bgKey, music, bossKind,
//     spriteKeys: {scavenger, drone, helicopter, brawler},
//     waves: [{spawns: [{type, side, depth}, ...], minClearBeforeNext}, ...],
//     endStyle: 'door' | 'boss',
//     nextStage: N,
//   }

import { GAME } from './constants.js';
import { input, input2 } from './input.js';
import { audio } from './audio.js';
import { achievements } from './achievements.js';
import { sprites } from './sprites.js';
import { drawText, drawTextOutlined, textWidth } from './pixelfont.js';
import { particles } from './particles.js';
import { RAGE_BARKS } from './player.js';
import { options, DIFFICULTY_MULTS, difficultyMults } from './options.js';
import { actionPrompt } from './control_prompts.js';

// Playable street region — Clippy moves WITHIN this band, no jumping.
//   STREET_TOP    = far edge of the street (smaller y = "further away")
//   STREET_BOTTOM = near edge (the camera)
const STREET_TOP = 100;
const STREET_BOTTOM = GAME.H - 22;
// R361: beat-em-up sizes used to be 8-bit-ish (16x24 player, 16-26
// wide enemies) which made the scene feel like an NES game next to the
// SNES-painted platformer stages. Bumped everything ~75% so the
// silhouettes fill the screen properly.
const PLAYER_W = 28, PLAYER_H = 40;
// STREET_TOP is where the painted wall is; a sprite's top may go that high but
// its feet may not. At 124 the drawn feet stand on the far edge of the floor.
const PLAYER_FAR_Y = 124;
const PLAYER_SPEED_X = 1.6;
const PLAYER_SPEED_Y = 1.1;        // y-axis movement is "moving in depth"
const BULLET_FIRE_COOLDOWN = 6;
// How far inside the screen edge an enemy walks before it stops to attack: the
// player's own centre can only get within 22px of the edge.
const EDGE_ROOM = 34;
// Ticks an attacker rears back before the first blow or shot: half a second, so
// a new player can see it coming and step away.
const WINDUP = 34;

// Depth-scale: enemies higher on screen (smaller y) draw smaller +
// dimmer, mimicking distance.
function depthScale(y) {
    const t = (y - STREET_TOP) / (STREET_BOTTOM - STREET_TOP);
    return Math.max(0.6, Math.min(1.05, 0.7 + t * 0.4));
}

// R414: MECHA-GATES villain barks. Phase 1 = the mech speaks,
// phase 2 = Bill Gates exposed and panicking.
const PHASE1_BARKS = [
    'DELETE THIS', 'BUG REPORT', 'PROCESSING...', 'CRITICAL ERROR',
    'WINDOWS XP', 'EMBRACE EXTEND', 'YOU HAVE A LICENSE?',
    'CLIPPY DETECTED', 'COMPILING DOOM',
];
const PHASE2_BARKS = [
    'DEVELOPERS!', 'WHO MOVED MY CHEESE?', 'NOT THE CHAIR',
    'I OWN MICROSOFT', 'YOU CANT FIRE ME', 'I AM THE MARKET',
    'HACKERS', 'IM RICH', 'CALL THE LAWYERS',
];

export class BeatEmUp {
    // Looked up per frame, not stored: a street that finishes downloading after
    // the stage was built has to be able to appear.
    get bgImg() { return sprites.images.get(this.data.bgKey) || null; }
    get bgImgDark() { return sprites.images.get(this.data.bgKey + '_dark') || null; }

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

        // R707: true duo — both fighters on the street simultaneously.
        // Mirrors the platformer's R698 semantics: shared lives pool
        // (game.sharedLives), down/revive on death, enemy HP scaled like
        // the platformer's R699 duoHpMult (1.5x, bosses at half strength).
        this.duo = !!(game && game.coopMode && game.duoMode);
        this._duoEnemyMul = this.duo ? 1.5 : 1;
        this._duoBossMul = this.duo ? 1.25 : 1;

        // Players on the street plane — P1 starts left-center; duo P2
        // (Bonzi) staggers in beside him. this.player stays an ALIAS of
        // players[0]: game-side consumers (_creditStageClear's altPlayer /
        // _scorePlayer chains, _sampleLifeStats) and the solo code paths
        // all read it.
        this.players = [this._makePlayer(0)];
        if (this.duo) this.players.push(this._makePlayer(1));
        this.player = this.players[0];

        this.bullets = [];        // player shots
        this.enemyBullets = [];
        this.enemies = [];
        this.particles = [];
        // Hearts and spare throws lying on the street. The stage data always had
        // them; nothing read it, so the finale offered no relief.
        this.pickups = (stageData.pickupSpawns || []).map(k => ({ ...k }));

        // Wave management
        this.waveIdx = 0;
        this.waveSpawned = false;
        this.phase = 'fight';     // 'fight' | 'clear' | 'doorApproach'
        this.clearT = 0;
        this.doorT = 0;

        // R516: melee mode — stages 7 (Ballmer Arena) and 22 (Mecha-Gates)
        // start with "GUN'S JAMMED" bark and force unarmed combat. Player
        // punches/kicks instead of shooting until the final wave drops a
        // new MG pickup that re-enables ranged.
        this.meleeMode = !!stageData.meleeMode;
        this._meleeIntroBark = this.meleeMode ? 60 : 0; // delay before bark
        this._meleeIntroShown = false;
        this._meleeGunPickup = null;  // {x, y} once dropped

        // Camera scroll — street advances as the player kills waves
        this.scroll = 0;
        this.targetScroll = 0;

        // R567j: BOSS APPROACHING nameplate countdown + label
        this._bossNameplateT = 0;
        this._bossNameplateLabel = '';

        // R362: cross-fade companion. If a `<bgKey>_dark` variant exists
        // we layer it on top with per-frame alpha to make the windows
        // flicker + fires pulse on the actual painted pixel positions
        // (vs the discarded R361 random-vector approach).
        this.spriteKeys = stageData.spriteKeys || {};

        // R361: atmospheric ambient layer — REBUILT.
        //   * Window lights are now WORLD-anchored (scroll past as the
        //     player walks) and rendered as visible 2x3-pixel rectangles
        //     with HARD on/off flicker (not soft sine fade) so the user
        //     actually sees the lights flickering.
        //   * Fire clusters are placed at world positions in the rubble
        //     foreground — each cluster emits 3-5 dancing flame pixels +
        //     rising ember particles every tick. As the player walks
        //     past, fires move from on-screen to off-screen naturally.
        //   * Original screen-anchored embers kept for "wind across the
        //     foreground" effect — drifting ash above the action.
        const stageW = stageData.stageWidth || GAME.W * 4;
        this._ambientEmbers = [];
        for (let i = 0; i < 22; i++) {
            this._ambientEmbers.push({
                x: Math.random() * GAME.W,
                y: STREET_TOP + Math.random() * (STREET_BOTTOM - STREET_TOP) * 0.8,
                vx: (Math.random() - 0.5) * 0.4,
                vy: -0.4 - Math.random() * 0.6,
                phase: Math.random() * Math.PI * 2,
                hue: Math.random() < 0.6 ? '#ff7030' : '#ffb050',
            });
        }
        // Window lights — dense, world-anchored, bright enough to read
        this._windowLights = [];
        const windowDensity = Math.floor(stageW / 24);   // ~one per 24 px
        for (let i = 0; i < windowDensity; i++) {
            this._windowLights.push({
                x: Math.random() * stageW,
                y: 24 + Math.random() * (STREET_TOP - 40),
                w: 2 + ((Math.random() < 0.3) ? 1 : 0),
                h: 3 + ((Math.random() < 0.3) ? 1 : 0),
                // Hard flicker: per-window cooldown, randomly toggles
                state: Math.random() < 0.7 ? 'on' : 'off',
                stateT: 30 + (Math.random() * 90) | 0,
                color: Math.random() < 0.15 ? '#ff6030' : '#ffd060',
            });
        }
        // Fire clusters — world-anchored, animated dancing pixels
        this._fireClusters = [];
        const fireDensity = Math.floor(stageW / 64);  // one per ~64 px
        for (let i = 0; i < fireDensity; i++) {
            this._fireClusters.push({
                x: 80 + Math.random() * (stageW - 160),
                y: STREET_BOTTOM - 6 + Math.random() * 4,
                size: 4 + Math.random() * 4,
                phase: Math.random() * Math.PI * 2,
                emitT: 0,
            });
        }
        // Rising-ember particle list (separate from drifting screen embers)
        this._fireEmbers = [];   // {x, y, vx, vy, life, hue}
        this._lightningT = 0;
        this._lightningCooldown = 240 + (Math.random() * 360) | 0;
        // R365: foreground parallax props — burning cars, crumbling
        // powerline poles, mailbox husks. Sit IN FRONT of the action
        // and scroll FASTER than the player (parallax depth feel).
        // World-anchored, sparse so they pass dramatically.
        this._foregroundProps = [];
        // R367: dropped 'burningCar' from the foreground kinds list —
        // the painted bg_apocalypse_street.png already has burning cars,
        // and the procedural one read as a duplicate banner in the
        // foreground. Stick to silhouettes the bg doesn't have.
        const fgKinds = ['powerlinePole', 'mailbox', 'powerlinePole'];
        const fgDensity = Math.floor(stageW / 280);  // ~one per 280 world px
        for (let i = 0; i < fgDensity; i++) {
            this._foregroundProps.push({
                x: 100 + i * 280 + (Math.random() * 80 - 40),
                kind: fgKinds[i % fgKinds.length],
                phase: Math.random() * Math.PI * 2,
            });
        }

        // R376: foreground debris — paper sheets, plastic shreds, leaves
        // blowing horizontally across the entire foreground. Screen-space
        // x with horizontal gust drift so they pass continuously
        // regardless of player scroll position. ~14 active at once.
        this._fgDebris = [];
        for (let i = 0; i < 14; i++) {
            this._fgDebris.push({
                x: Math.random() * GAME.W,
                y: STREET_TOP - 6 + Math.random() * (STREET_BOTTOM - STREET_TOP + 16),
                vx: -1.2 - Math.random() * 1.2,   // always blowing left
                vy: (Math.random() - 0.5) * 0.15, // tiny vertical drift
                spin: 0,
                spinRate: (Math.random() - 0.5) * 0.18,
                w: 2 + ((Math.random() < 0.4) ? 1 : 0),
                h: 1 + ((Math.random() < 0.3) ? 1 : 0),
                tint: Math.random() < 0.55 ? '#d8d0b8'    // paper
                    : Math.random() < 0.5  ? '#605068'    // plastic shred
                    : '#3a5824',                          // dead leaf
            });
        }
        // R376: slow distant cloud strip — drifts horizontally across the
        // upper sky band at ~0.25x scroll. Adds living-sky feel without
        // competing with the boss action.
        this._cloudStrip = [];
        for (let i = 0; i < 6; i++) {
            this._cloudStrip.push({
                x: Math.random() * stageW,
                y: 10 + Math.random() * 30,
                w: 28 + (Math.random() * 24) | 0,
                h: 4 + (Math.random() * 4) | 0,
                vx: -0.04 - Math.random() * 0.03,  // very slow drift left
                alpha: 0.18 + Math.random() * 0.12,
            });
        }
        // R376: neon-sign flicker accents — small bright color dots anchored
        // to specific world-x positions, mapped to the painted storefront
        // signage in bg_apocalypse_street.png. Flicker hard on/off with
        // per-sign random timer. World-anchored so they line up with the
        // painted signs as the player walks past.
        this._neonSigns = [];
        const neonColors = ['#ff5060', '#7af0ff', '#ff60c0', '#50ff70'];
        for (let i = 0; i < Math.floor(stageW / 180); i++) {
            this._neonSigns.push({
                x: 80 + i * 180 + (Math.random() * 60 - 30),
                y: 60 + (Math.random() * 40) | 0,
                w: 2,
                h: 2,
                color: neonColors[i % neonColors.length],
                state: Math.random() < 0.6 ? 'on' : 'off',
                stateT: 30 + (Math.random() * 90) | 0,
                dimT: 0,   // single-frame "dim flicker dip" while lit
            });
        }

        // Boot first wave
        this._spawnWave(0);
    }

    // R707: player factory — one shape for solo P1 and duo P1/P2.
    _makePlayer(pIdx) {
        return {
            pIdx,
            x: 24 + pIdx * 20,
            y: (STREET_TOP + STREET_BOTTOM) / 2 + (pIdx ? 14 : 0),
            w: PLAYER_W, h: PLAYER_H,
            vx: 0, vy: 0,
            hp: this._playerMaxHp,
            maxHp: this._playerMaxHp,
            lives: 3,             // solo pool; duo uses game.sharedLives
            iframes: 0,
            shootCD: 0,
            facing: 1,            // +1 right, -1 left
            runFrame: 0,
            score: 0,
            kills: 0,    // R489: kill counter for achievements
            // R409: jump-to-aim — airY is HEIGHT above the street plane
            // (0 = grounded, positive = airborne). airVy is vertical
            // velocity. Lets the player shoot at flying enemies
            // (helicopters) without leaving the depth plane.
            airY: 0,
            airVy: 0,
            // R418: rage mode — see player.js for the parallel implementation
            rageFrames: 0,
            rageMaxFrames: 300,
            rageUsedThisStage: false,
            // R519: thrown debris/chair for melee mode. Single tool that
            // reaches flying enemies (helicopter, drone) since punches +
            // jumpkick can't extend that far vertically. 3 per stage,
            // refilled at start. Cooldown 30f between throws so the
            // player can't spam-clear a wave.
            debrisAmmo: 3,
            debrisMaxAmmo: 3,
            debrisCD: 0,
            // R516 combo counters — per-player so duo chains don't clobber
            _punchCombo: 0,
            _punchComboT: 0,
            // R707 duo down/revive: null = alive, >0 = down counting to a
            // respawn (a shared life was spent), -1 = down for good.
            _duoDownT: null,
            _duoReviveBoost: false,
        };
    }

    // R707: input source for a player — P2 reads the duo split (input2).
    _inputFor(p) {
        return (this.duo && p.pIdx === 1) ? input2 : input;
    }

    // R707: nearest living (not downed, hp>0) player to a world point —
    // enemy steering/facing target. Falls back to P1 so callers always
    // get an object even while everyone is down.
    _nearestPlayer(x, y) {
        let best = null, bd = Infinity;
        for (const p of this.players) {
            if (p._duoDownT != null || p.hp <= 0) continue;
            const d = Math.hypot((p.x + p.w / 2) - x, (p.y + p.h / 2) - y);
            if (d < bd) { bd = d; best = p; }
        }
        return best || this.players[0];
    }

    // R307 / R361 — ambient layer helpers
    _tickAmbience() {
        for (const e of this._ambientEmbers) {
            const gust = 1 + Math.sin((this.t + e.phase * 40) * 0.025) * 0.7;
            e.x += e.vx * gust;
            e.y += e.vy;
            if (e.y < 16) {
                e.y = STREET_BOTTOM + 4;
                e.x = Math.random() * GAME.W;
                e.vx = (Math.random() - 0.5) * 0.4;
                e.vy = -0.4 - Math.random() * 0.6;
            }
            if (e.x < -4) e.x = GAME.W + 4;
            if (e.x > GAME.W + 4) e.x = -4;
        }
        // R361: hard flicker — each window randomly toggles on/off
        // based on its own countdown. Reads as a real flickering bulb,
        // not the old smooth sine duty cycle.
        for (const w of this._windowLights) {
            w.stateT--;
            if (w.stateT <= 0) {
                w.state = w.state === 'on' ? 'off' : 'on';
                // Lit windows stay on longer than dark ones (~70/30 duty)
                w.stateT = w.state === 'on'
                    ? 60 + (Math.random() * 180) | 0
                    : 8 + (Math.random() * 28) | 0;
            }
        }
        // R361: fire clusters — dance + emit a rising ember every 4-8 frames
        for (const f of this._fireClusters) {
            f.phase += 0.18 + Math.random() * 0.06;
            f.emitT--;
            if (f.emitT <= 0) {
                f.emitT = 4 + (Math.random() * 4) | 0;
                this._fireEmbers.push({
                    x: f.x + (Math.random() - 0.5) * f.size,
                    y: f.y - 2,
                    vx: (Math.random() - 0.5) * 0.4,
                    vy: -0.6 - Math.random() * 0.8,
                    life: 28 + (Math.random() * 16) | 0,
                    hue: Math.random() < 0.5 ? '#ff5020' : '#ffb050',
                });
            }
        }
        // Tick + retire fire embers
        for (let i = this._fireEmbers.length - 1; i >= 0; i--) {
            const e = this._fireEmbers[i];
            e.x += e.vx;
            e.y += e.vy;
            e.vy += 0.02;   // slight upward easing
            e.life--;
            if (e.life <= 0) this._fireEmbers.splice(i, 1);
        }
        // R376: foreground debris drift. Screen-anchored, wrap-around.
        if (this._fgDebris) {
            for (const d of this._fgDebris) {
                d.x += d.vx;
                d.y += d.vy;
                d.spin += d.spinRate;
                // Wrap when off the left edge
                if (d.x < -6) {
                    d.x = GAME.W + 4 + Math.random() * 60;
                    d.y = STREET_TOP - 6 + Math.random() * (STREET_BOTTOM - STREET_TOP + 16);
                }
                // Clamp vertical so they don't drift off the band
                if (d.y < STREET_TOP - 10) d.y = STREET_TOP - 10;
                if (d.y > STREET_BOTTOM + 8) d.y = STREET_BOTTOM + 8;
            }
        }
        // R376: distant cloud strip drift. World-anchored, wraps.
        if (this._cloudStrip) {
            const stageW = this.data.stageWidth || GAME.W * 4;
            for (const c of this._cloudStrip) {
                c.x += c.vx;
                if (c.x < -c.w) c.x = stageW + c.w;
            }
        }
        // R376: neon-sign flicker. Each sign has its own on/off timer with
        // brief dim-dips while lit. World-anchored.
        if (this._neonSigns) {
            for (const s of this._neonSigns) {
                s.stateT--;
                if (s.stateT <= 0) {
                    s.state = s.state === 'on' ? 'off' : 'on';
                    s.stateT = s.state === 'on'
                        ? 90 + (Math.random() * 180) | 0
                        : 10 + (Math.random() * 30) | 0;
                }
                if (s.dimT > 0) s.dimT--;
                else if (s.state === 'on' && Math.random() < 0.05) s.dimT = 2;
            }
        }
        this._lightningCooldown--;
        if (this._lightningCooldown <= 0) {
            this._lightningT = 18;
            this._lightningCooldown = 280 + (Math.random() * 400) | 0;
        }
        if (this._lightningT > 0) this._lightningT--;
    }

    _drawWindowLights(ctx) {
        ctx.save();
        // R361: world-anchored — subtract scroll so windows pass by
        // as the player walks. Hard on/off + small glow halo + occasional
        // single-frame flicker dip while lit.
        const sc = this.scroll;
        for (const w of this._windowLights) {
            if (w.state !== 'on') continue;
            const sx = (w.x - sc) | 0;
            if (sx < -8 || sx > GAME.W + 4) continue;
            // Brief flicker dip — random 1-frame dim while lit
            const dip = (Math.random() < 0.04) ? 0.35 : 1;
            // Halo glow first (lighter blend) — bigger, dimmer rectangle
            ctx.globalCompositeOperation = 'lighter';
            ctx.globalAlpha = 0.35 * dip;
            ctx.fillStyle = w.color;
            ctx.fillRect(sx - 1, (w.y | 0) - 1, w.w + 2, w.h + 2);
            // Solid window core
            ctx.globalAlpha = 0.92 * dip;
            ctx.fillRect(sx, w.y | 0, w.w, w.h);
        }
        ctx.restore();
    }

    // R376: distant cloud strip drifting across the upper sky band.
    // World-anchored, ~0.25x scroll for slow back-parallax depth.
    _drawCloudStrip(ctx) {
        if (!this._cloudStrip) return;
        const sc = this.scroll * 0.25;
        ctx.save();
        for (const c of this._cloudStrip) {
            const sx = (c.x - sc) | 0;
            if (sx < -c.w - 8 || sx > GAME.W + 8) continue;
            ctx.globalAlpha = c.alpha;
            ctx.fillStyle = '#1a0a14';
            ctx.fillRect(sx, c.y | 0, c.w, c.h);
            // Soft fade band at the bottom
            ctx.globalAlpha = c.alpha * 0.4;
            ctx.fillRect(sx, (c.y | 0) + c.h, c.w, 1);
        }
        ctx.restore();
    }

    // R376: foreground debris drifting left across the entire viewport.
    // Screen-anchored so they pass continuously regardless of scroll.
    _drawDebris(ctx) {
        if (!this._fgDebris) return;
        ctx.save();
        for (const d of this._fgDebris) {
            const sx = d.x | 0;
            const sy = d.y | 0;
            // Spin rotation — keep small + cheap (alternating dim/bright)
            const flat = Math.cos(d.spin) > 0;
            ctx.globalAlpha = 0.55 + (flat ? 0.25 : 0);
            ctx.fillStyle = d.tint;
            ctx.fillRect(sx, sy, d.w, d.h);
        }
        ctx.restore();
    }

    // R376: neon-sign flicker accents — small bright color points anchored
    // to specific world-x positions matching painted storefront signage.
    _drawNeonSigns(ctx) {
        if (!this._neonSigns) return;
        const sc = this.scroll;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (const s of this._neonSigns) {
            if (s.state !== 'on') continue;
            const sx = (s.x - sc) | 0;
            if (sx < -6 || sx > GAME.W + 6) continue;
            const dim = s.dimT > 0 ? 0.35 : 1;
            // Halo first
            ctx.globalAlpha = 0.35 * dim;
            ctx.fillStyle = s.color;
            ctx.fillRect(sx - 1, s.y - 1, s.w + 2, s.h + 2);
            // Sign core
            ctx.globalAlpha = 0.95 * dim;
            ctx.fillRect(sx, s.y, s.w, s.h);
        }
        ctx.restore();
    }

    // R361: world-anchored animated fire clusters in the rubble. Each
    // cluster paints a 3-tone dancing flame body; the rising embers it
    // emits each frame come through via _drawFireEmbers below.
    _drawFireClusters(ctx) {
        // R411: replaced vector flame with painted ambient_fire sprites.
        // Each cluster picks a frame from its own phase so the field of
        // fires animates out of sync (more organic). Glow underlay
        // remains rgba for the additive light cast on the painted bg.
        const sc = this.scroll;
        const fireFrames = ['ambient_fire_1', 'ambient_fire_2', 'ambient_fire_3', 'ambient_fire_4'];
        for (const f of this._fireClusters) {
            const sx = (f.x - sc) | 0;
            if (sx < -16 || sx > GAME.W + 16) continue;
            const flick = 0.75 + 0.25 * Math.sin(f.phase);
            const baseY = f.y | 0;
            // Additive glow halo on the painted bg
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            ctx.globalAlpha = 0.30 * flick;
            ctx.fillStyle = '#ff5020';
            const haloR = 14 + (f.size || 6);
            ctx.beginPath();
            ctx.ellipse(sx, baseY - 10, haloR, haloR * 0.6, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
            // Painted flame, scaled per cluster size. f.size~6 → 1×;
            // bigger clusters get scaled up slightly.
            const phaseOff = (f.phase * 12) | 0;
            const frameIdx = Math.floor((this.t + phaseOff) / 8) % 4;
            const img = sprites.images.get(fireFrames[frameIdx]);
            if (img) {
                const scale = Math.max(0.8, (f.size || 6) / 6);
                const dw = img.width * scale;
                const dh = img.height * scale;
                ctx.imageSmoothingEnabled = false;
                ctx.drawImage(img,
                    Math.round(sx - dw / 2),
                    Math.round(baseY - dh),
                    dw, dh);
            }
        }
    }

    _drawFireEmbers(ctx) {
        const sc = this.scroll;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (const e of this._fireEmbers) {
            const sx = (e.x - sc) | 0;
            if (sx < -2 || sx > GAME.W + 2) continue;
            const a = Math.max(0, e.life / 32);
            ctx.globalAlpha = 0.75 * a;
            ctx.fillStyle = e.hue;
            ctx.fillRect(sx, e.y | 0, 1, 1);
        }
        ctx.restore();
    }

    _drawAmbientEmbers(ctx) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (const e of this._ambientEmbers) {
            const flicker = 0.6 + 0.4 * Math.sin((this.t + e.phase * 50) * 0.18);
            ctx.globalAlpha = 0.6 * flicker;
            ctx.fillStyle = e.hue;
            ctx.fillRect(e.x | 0, e.y | 0, 1, 1);
        }
        ctx.restore();
    }

    // R365: foreground parallax props — large silhouettes that sit in
    // FRONT of the action and scroll FASTER than the world (1.5x player
    // scroll). User: "create a parallax effect. like a big burning car,
    // a crumbling powerline pole or such in the front." Procedural draws
    // so we don't need to gen sprite assets — the silhouettes are bold
    // simple shapes that read as foreground at any scale.
    _drawForegroundProps(ctx) {
        if (!this._foregroundProps) return;
        const sc = this.scroll;
        const PARALLAX = 1.5;   // foreground scrolls 1.5x faster than world
        for (const p of this._foregroundProps) {
            // World-x mapped to faster-scrolling screen-x for parallax.
            // The "anchor" position is the actual world spot, but its
            // apparent screen position drifts ahead at PARALLAX rate.
            const sx = (p.x - sc * PARALLAX) | 0;
            if (sx < -80 || sx > GAME.W + 80) continue;
            if (p.kind === 'burningCar') this._drawFGBurningCar(ctx, sx, p);
            else if (p.kind === 'powerlinePole') this._drawFGPole(ctx, sx, p);
            else if (p.kind === 'mailbox') this._drawFGMailbox(ctx, sx, p);
        }
    }

    _drawFGBurningCar(ctx, sx, p) {
        // 64-wide wrecked car silhouette at floor level. R366b: brighter
        // body palette + light-edge highlight so the silhouette reads
        // against the painted apocalypse bg (was invisible-on-bg before;
        // only the flame jets showed, giving the appearance of a red
        // banner floating in midair).
        const baseY = STREET_BOTTOM + 4;
        // Car body — twisted metal, mid-grey so it reads against bg
        ctx.fillStyle = '#3a3038';
        ctx.fillRect(sx - 32, baseY - 14, 64, 14);
        // Top highlight catch-light
        ctx.fillStyle = '#5a4a52';
        ctx.fillRect(sx - 32, baseY - 14, 64, 1);
        // Bottom shadow
        ctx.fillStyle = '#1a0e14';
        ctx.fillRect(sx - 32, baseY - 2, 64, 2);
        // Cabin
        ctx.fillStyle = '#2a2028';
        ctx.fillRect(sx - 18, baseY - 24, 30, 10);
        ctx.fillStyle = '#4a3848';
        ctx.fillRect(sx - 18, baseY - 24, 30, 1);
        // Cracked windshield (red glow from flames inside)
        ctx.fillStyle = '#a02018';
        ctx.fillRect(sx - 14, baseY - 22, 8, 6);
        ctx.fillRect(sx + 2, baseY - 22, 8, 6);
        // Cracked-glass jag highlights
        ctx.fillStyle = '#ffe070';
        ctx.fillRect(sx - 11, baseY - 20, 1, 3);
        ctx.fillRect(sx + 5,  baseY - 20, 1, 3);
        // Wheels — burnt-tire silhouettes
        ctx.fillStyle = '#080406';
        ctx.fillRect(sx - 28, baseY - 4, 10, 5);
        ctx.fillRect(sx + 18, baseY - 4, 10, 5);
        ctx.fillStyle = '#5a484a';
        ctx.fillRect(sx - 27, baseY - 3, 1, 1);
        ctx.fillRect(sx + 26, baseY - 3, 1, 1);
        // R411: replaced rgba flame-jets with the R410 painted flame
        // sprites. 3 flames sit across the hood, each cycling through
        // the 4-frame animation at slightly different phases so they
        // don't strobe in lockstep. Soft additive glow underlay so
        // the fire casts light on the car body + painted bg behind.
        const fireFrames = ['ambient_fire_1', 'ambient_fire_2', 'ambient_fire_3', 'ambient_fire_4'];
        const flick = 0.7 + 0.3 * Math.sin((this.t + p.phase * 30) * 0.4);
        // Additive glow halo over the car hood
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = 0.30 * flick;
        ctx.fillStyle = '#ff5020';
        ctx.beginPath();
        ctx.ellipse(sx, baseY - 30, 28, 16, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        // Three painted flames across the hood
        const offsets = [-12, 0, 12];
        for (let i = 0; i < offsets.length; i++) {
            const dx = sx + offsets[i];
            const phaseOff = i * 3 + (p.phase * 4) | 0;
            const frameIdx = Math.floor((this.t + phaseOff) / 8) % 4;
            const img = sprites.images.get(fireFrames[frameIdx]);
            if (img) {
                ctx.imageSmoothingEnabled = false;
                ctx.drawImage(img, dx - Math.round(img.width / 2), baseY - 14 - img.height);
            }
        }
    }

    _drawFGPole(ctx, sx, p) {
        // Crumbling powerline pole leaning ~15deg
        const baseY = STREET_BOTTOM + 4;
        const lean = Math.sin(p.phase) > 0 ? 6 : -6;   // some lean left, some right
        ctx.save();
        // Pole shaft
        ctx.fillStyle = '#1a0e08';
        for (let i = 0; i < 60; i++) {
            const ox = (lean * i / 60) | 0;
            ctx.fillRect(sx + ox, baseY - i, 3, 1);
        }
        ctx.fillStyle = '#3a2818';
        for (let i = 0; i < 60; i++) {
            const ox = (lean * i / 60) | 0;
            ctx.fillRect(sx + ox, baseY - i, 1, 1);
        }
        // Crossbeam at top, broken
        const topX = sx + lean;
        const topY = baseY - 60;
        ctx.fillStyle = '#1a0e08';
        ctx.fillRect(topX - 14, topY, 28, 2);
        // Snapped cables hanging down
        ctx.strokeStyle = '#0a0610';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(topX - 12, topY + 2);
        ctx.lineTo(topX - 18, topY + 14);
        ctx.lineTo(topX - 14, topY + 22);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(topX + 12, topY + 2);
        ctx.lineTo(topX + 18, topY + 12);
        ctx.lineTo(topX + 14, topY + 24);
        ctx.stroke();
        // Sparking end on one cable — animated
        if (((this.t + p.phase * 20) % 30) < 6) {
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            ctx.fillStyle = '#7af0ff';
            ctx.fillRect((topX + 14) | 0, (topY + 24) | 0, 2, 2);
            ctx.fillStyle = '#ffffff';
            ctx.fillRect((topX + 14) | 0, (topY + 24) | 0, 1, 1);
            ctx.restore();
        }
        ctx.restore();
    }

    _drawFGMailbox(ctx, sx, p) {
        // Beat-up USPS-style mailbox, tipped over
        const baseY = STREET_BOTTOM + 2;
        ctx.fillStyle = '#1a1a28';
        ctx.fillRect(sx - 8, baseY - 14, 16, 14);
        ctx.fillStyle = '#0a0a18';
        ctx.fillRect(sx - 8, baseY - 14, 16, 2);
        // Door — askew
        ctx.fillStyle = '#3a3a48';
        ctx.fillRect(sx - 6, baseY - 11, 12, 8);
        // Slot
        ctx.fillStyle = '#000';
        ctx.fillRect(sx - 4, baseY - 9, 8, 1);
        // Legs
        ctx.fillStyle = '#1a1a28';
        ctx.fillRect(sx - 7, baseY, 2, 4);
        ctx.fillRect(sx + 5, baseY, 2, 4);
        // Spilled letters at base
        ctx.fillStyle = '#d8d0b8';
        ctx.fillRect(sx - 14, baseY + 3, 4, 2);
        ctx.fillRect(sx + 10, baseY + 3, 5, 2);
        ctx.fillRect(sx - 8, baseY + 5, 6, 1);
    }

    _drawLightning(ctx) {
        if (this._lightningT <= 0) return;
        let a;
        if (this._lightningT > 14) a = (18 - this._lightningT) / 4;
        else a = this._lightningT / 14;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = Math.max(0, Math.min(1, a)) * 0.5;
        ctx.fillStyle = '#ffe0b0';
        ctx.fillRect(0, 0, GAME.W, GAME.H);
        ctx.restore();
    }

    // ==== wave spawning ====
    _spawnWave(idx) {
        const wave = this.data.waves?.[idx];
        if (!wave) return;
        for (const spawn of wave.spawns) {
            this._spawnEnemy(spawn);
        }
        this.waveSpawned = true;
    }

    _spawnEnemy({ type, side = 'right', depth = null, x = null, isBoss = false, name = null, hpMul = 1, wMul = 1, hMul = 1, isMechaPhase1 = false, isMechaPhase2 = false }) {
        // Position: side = 'left'/'right' spawns off-screen at that edge.
        // depth = 0..1 maps to STREET_TOP..STREET_BOTTOM.
        // R331: positions are WORLD coords now. Off-screen-left =
        // (current scroll - 20); off-screen-right = (scroll + GAME.W + 20).
        const spawnX = x != null ? x
                     : side === 'left' ? this.scroll - 20
                     : this.scroll + GAME.W + 20;
        const dy = depth != null ? depth : 0.3 + Math.random() * 0.6;
        const stats = ENEMY_STATS[type] || ENEMY_STATS.scavenger;
        const h = Math.round(stats.h * hMul);
        // Feet on the street: a drone placed lower than Clippy can stand flew
        // under every shot he fired.
        const spawnY = Math.min(STREET_TOP + (STREET_BOTTOM - STREET_TOP) * dy, STREET_BOTTOM - h);
        // R337: spawn-spec can flag this enemy as the stage boss. Boss
        // enemies get an HP multiplier, an HP bar at the bottom of the
        // screen (rendered separately), and a name banner. Defaults
        // preserve all existing spawn calls (isBoss=false, hpMul=1).
        // R690: difficulty scaling on top of the spawn-spec multiplier —
        // bosses at half strength, same rounding as the main engine.
        // R707: duo multiplier stacks the same way the platformer's R699
        // duoHpMult does (1.5x regulars, 1.25x bosses).
        const diffMul = (isBoss ? this._diffBossHp : this._diffEnemyHp) *
                        (isBoss ? this._duoBossMul : this._duoEnemyMul);
        const hp = Math.max(1, Math.ceil(stats.hp * hpMul * diffMul));
        const e = {
            type,
            x: spawnX, y: spawnY,
            w: Math.round(stats.w * wMul), h,
            vx: 0, vy: 0,
            hp,
            maxHp: hp,
            alive: true,
            speed: stats.speed,
            damage: stats.damage,
            attackCD: 0,
            attackRange: stats.attackRange,
            fireRange: stats.fireRange,
            attackEvery: stats.attackEvery,
            hitFlash: 0,
            // Helicopters hover and dive — y oscillates above the street.
            isFlying: type === 'helicopter',
            hoverPhase: Math.random() * Math.PI * 2,
            baseY: spawnY,
            // R337: boss flags
            isBoss,
            name,
            // R386: phase flags so the draw path can swap to phase-
            // appropriate art (mech body for phase 1, exposed Bill Gates
            // sprite for phase 2). Plumbed from level wave specs.
            isMechaPhase1,
            isMechaPhase2,
        };
        this.enemies.push(e);
        if (isBoss) {
            this._boss = e;
            // R567j: boss approach telegraph — fire the bossSpotted sting +
            // start the nameplate countdown. Same pattern as the turret-stage
            // CRTRON intro (R567i). Reads as a real "BOSS APPROACHING" beat
            // instead of a silent enemy spawn.
            audio.sfx?.('bossSpotted');
            this._bossNameplateT = 90;
            this._bossNameplateLabel = (name || (type || '').toUpperCase()).toUpperCase();
        }
    }

    _waveCleared() {
        // R331: a wave is only "cleared" if it actually spawned AND
        // every spawned enemy is dead. Initial state (no enemies) does
        // NOT count as cleared — otherwise scroll runs free before wave
        // 0 even engages.
        if (!this.enemies.length) return false;
        return this.enemies.every(e => !e.alive);
    }

    // ==== update ====
    update() {
        // R420: hitstop — freeze ALL ticks for a few frames after big impacts
        if (this._hitStopFrames > 0) {
            this._hitStopFrames--;
            // Every punch that lands freezes the street now. Keep what is pressed
            // meanwhile for the next live tick, or one jump in ten did nothing.
            for (const p of this.players) for (const a of ['jump', 'shoot', 'grenade']) {
                if (p._duoDownT == null && this._inputFor(p).isPressed(a)) (p._latePress ||= new Set()).add(a);
            }
            return;
        }
        // R420: slow-mo — skip every other tick to halve game speed
        if (this._slowMoFrames > 0) {
            this._slowMoFrames--;
            this._slowMoSkip = !this._slowMoSkip;
            if (this._slowMoSkip) return;
        }
        this.t++;
        // R567j: BOSS APPROACHING nameplate countdown
        if (this._bossNameplateT > 0) this._bossNameplateT--;
        // R307: ambient particles/lights tick every frame regardless of phase
        this._tickAmbience();
        // R386: data-driven ambient props (drips, embers, lightning, fog).
        // BeatEmUp owns its own scroll camera so it needs to tick the
        // game's AmbientPropManager itself — the top-level _tickPlay
        // path doesn't run while we're in BEAT_PLAY scene.
        if (this.game._ambientProps) {
            this.game._ambientProps.update();
            for (const p of this.game._ambientProps.props) {
                if (p._struck) { p._struck = false; this.game.camera.shake?.(3); }
            }
        }
        if (this.phase === 'clear') {
            this.clearT++;
            const autoNext = this.data.nextStage;
            // R365: stage 22 (Mecha-Gates final beat-em-up) used to sit
            // forever on the clear screen — no nextStage and the engine
            // only routed to title on input. Now if it's the true final
            // stage we auto-route to GAME_COMPLETE after a 4s celebration
            // hold, matching the R357 platformer flow.
            const isFinal = (this.game.currentStage === 22);
            if (autoNext && this.clearT >= 120) {
                audio.stopTrack();
                this.game._pendingStage = autoNext;
                // R380: was blindly clearing _extraCards which killed the
                // chopper-horizon cinematic between stages 20→21. The
                // platformer flow sets these based on currentStage; mirror
                // the same logic here for the beat-em-up exit path.
                this.game._extraCards = null;
                if (this.game.currentStage === 20) {
                    // Stage 20 (Mecha Approach beat-em-up) → 21 chopper
                    this.game._extraCards = ['card_chopper_horizon'];
                }
                this.game.storyTimer = 0;
                this.game.scene = 'stageCard';
                return;
            }
            if (isFinal && this.clearT >= 240) {
                // R374: insert the painted victory cinematic before the
                // canonical GAME_COMPLETE results screen. _pendingFinale
                // tells _tickStageCard to route to gameComplete after the
                // card is dismissed (instead of starting the next stage).
                audio.stopTrack();
                this.game._extraCards = ['card_mecha_victory'];
                this.game._pendingStage = null;
                this.game._pendingFinale = 'gameComplete';
                this.game.storyTimer = 0;
                this.game.scene = 'stageCard';
                return;
            }
            // R707: in duo either player can advance past the clear screen.
            const pressAny = (n) => input.isPressed(n) ||
                (this.duo && input2.isPressed(n));
            if (this.clearT > 60 &&
                (pressAny('shoot') || pressAny('jump') ||
                 pressAny('start') || pressAny('pause'))) {
                if (autoNext) {
                    audio.stopTrack();
                    this.game._pendingStage = autoNext;
                    this.game._extraCards = null;
                    this.game.storyTimer = 0;
                    this.game.scene = 'stageCard';
                    return;
                }
                if (isFinal) {
                    // Same painted-victory route on early input
                    audio.stopTrack();
                    this.game._extraCards = ['card_mecha_victory'];
                    this.game._pendingStage = null;
                    this.game._pendingFinale = 'gameComplete';
                    this.game.storyTimer = 0;
                    this.game.scene = 'stageCard';
                    return;
                }
                audio.stopTrack();
                this.game._fadeTo('title');
            }
            return;
        }
        // R707: tick every living player against their own input device;
        // downed duo players tick their revive countdown instead.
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
        // don't double-rate the ticker (moved out of _tickPlayer in R707).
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
        this._tickPickups();
        this._tickBullets();
        this._tickEnemies();
        this._tickEnemyBullets();
        this._tickParticles();
        this._tickCamera();
        // Wave-clear check — advance when all enemies dead.
        if (this.waveSpawned && this._waveCleared()) {
            this.waveSpawned = false;
            this.waveIdx++;
            if (this.waveIdx >= (this.data.waves?.length || 0)) {
                this.phase = 'clear';
                this.clearT = 0;
                // R706: roll this clear into runStats/achievements. The
                // engine routes straight to STAGE_CARD (never through
                // _onStageClear), so stages 7/20/22 were never credited —
                // MECHA TRILOGY / THE LAST CLIPPY could not unlock.
                if (this.game) this.game._creditStageClear?.();
                // R516: melee stage — spawn the gun pickup at clear so the
                // player can re-arm before the stage transitions. Skipping
                // the pickup is fine; visual reward for getting through
                // unarmed.
                if (this.meleeMode && !this._meleeGunPickup) {
                    const p = this._nearestPlayer(this.scroll + GAME.W / 2,
                                                  (STREET_TOP + STREET_BOTTOM) / 2);
                    this._meleeGunPickup = { x: p.x + 80, y: p.y + p.h - 4 };
                    audio.sfx?.('attract');
                }
            } else {
                // R379: auto-spawn next wave if EITHER (a) there are no
                // chokepoints at all (stage 7 Ballmer arena) OR (b) the
                // next wave isn't listed in the chokepoints (stage 22
                // waves 7+8 chain auto after the boss wave). Without
                // this, stage 22 hung at wave 7 forever — uncompletable.
                const chokes = this.data.waveChokepoints;
                const nextHasChoke = chokes && chokes.some(cp => cp.wave === this.waveIdx);
                if (!chokes || !nextHasChoke) {
                    this._nextWaveAt = 48;   // ~0.8s at 60fps
                }
            }
        }
        // R337: tick the inter-wave breath counter + spawn when ready.
        if (this._nextWaveAt && this._nextWaveAt > 0 && this.phase === 'fight') {
            this._nextWaveAt--;
            if (this._nextWaveAt === 0 && !this.waveSpawned) {
                this._spawnWave(this.waveIdx);
            }
        }
    }

    // R707: parameterized on (player, input source) so duo ticks P1 on
    // input and P2 on input2 through the exact same body.
    _tickPlayer(p, src = input) {
        const ax = src.axis();
        const late = p._latePress;       // pressed while the street was frozen
        p._latePress = null;
        const pressed = a => src.isPressed(a) || !!late?.has(a);
        // R516: melee gun pickup collision — once spawned, walking onto it
        // re-enables ranged fire and clears the pickup.
        if (this._meleeGunPickup) {
            const g = this._meleeGunPickup;
            if (Math.abs((p.x + p.w / 2) - g.x) < 12 && Math.abs(p.y - g.y) < 24) {
                this.meleeMode = false;
                this._meleeGunPickup = null;
                this._meleeBarkT = 90;
                this._meleeIntroShown = false; // reuse bark slot for new line
                this._meleeBarkLines = ["GOT ONE.", "BACK IN BUSINESS."];
                audio.sfx?.('pickup');
                audio.sfx?.('mgCharged');
            }
        }
        // R418: rage tick + 1.5× movement boost
        if (p.rageFrames > 0) p.rageFrames--;
        const rageMul = p.rageFrames > 0 ? 1.5 : 1;
        p.vx = ax.x * PLAYER_SPEED_X * rageMul;
        // R409: depth-axis (y) movement only when grounded — once you
        // jump you commit to your current depth row until landing.
        p.vy = (p.airY <= 0) ? ax.y * PLAYER_SPEED_Y * rageMul : 0;
        p.x += p.vx;
        p.y += p.vy;
        // R409: jump physics. Z = jump (matches global keymap).
        // Initial impulse -4.4 gives ~26px peak rise at gravity 0.32.
        if (p.airY <= 0 && pressed('jump')) {
            p.airVy = -4.4;
            p.airY = 0.01;   // unstick from ground so airborne checks pass
        }
        if (p.airY > 0) {
            p.airVy += 0.32;
            p.airY -= p.airVy;   // higher airY = higher above ground
            if (p.airY <= 0) {
                p.airY = 0;
                p.airVy = 0;
            }
        }
        // R331: clamp p.x in WORLD coords. p.x is now world-x, not
        // screen-x. Left bound = current scroll (can't walk off-screen
        // backwards). Right bound = scroll-locked: if a wave isn't
        // cleared, scroll holds and player can't push past the right
        // edge of the visible screen.
        const worldLeft = this.scroll + 8;
        const worldRight = this.scroll + GAME.W - p.w - 8;
        if (p.x < worldLeft) p.x = worldLeft;
        if (p.x > worldRight) p.x = worldRight;
        if (p.y < PLAYER_FAR_Y) p.y = PLAYER_FAR_Y;
        if (p.y > STREET_BOTTOM - p.h) p.y = STREET_BOTTOM - p.h;
        // R331: scroll the camera forward when the player crosses 60% of
        // the screen, BUT only if the current wave is cleared (no
        // surviving enemies). The lock turns the scene into a series of
        // bounded arenas — classic beat-em-up flow.
        const screenX = p.x - this.scroll;
        const SCROLL_THRESH = GAME.W * 0.55;
        const canScroll = this._waveCleared() && !this.data.scrollLocked;
        if (canScroll && screenX > SCROLL_THRESH) {
            const delta = screenX - SCROLL_THRESH;
            const maxScroll = (this.data.stageWidth || GAME.W * 4) - GAME.W;
            this.scroll = Math.min(maxScroll, this.scroll + delta);
            // If scroll hit max, trigger the next wave/boss
            if (this.scroll >= maxScroll && !this._reachedEnd) {
                this._reachedEnd = true;
            }
        }
        // R331: spawn the next wave whenever scroll passes a chokepoint
        // declared in stage data. Each chokepoint is consumed once.
        if (this.data.waveChokepoints) {
            for (const cp of this.data.waveChokepoints) {
                if (!cp._fired && this.scroll >= cp.x) {
                    cp._fired = true;
                    this.waveIdx = cp.wave;
                    this._spawnWave(cp.wave);
                }
            }
        }
        if (Math.abs(ax.x) > 0.1) {
            p.runFrame = (p.runFrame + 0.25) % 4;
            p.facing = ax.x > 0 ? 1 : -1;
        }
        if (p.iframes > 0) p.iframes--;
        if (p.shootCD > 0) p.shootCD--;
        // R516: in melee mode the SHOOT button punches/kicks instead of firing.
        // Press (not hold) to commit a discrete attack; rapid-fire builds combo.
        if (this.meleeMode) {
            if (p._punchComboT > 0) p._punchComboT--;
            else p._punchCombo = 0;
            if (pressed('shoot') && p.shootCD <= 0) {
                this._melee(p, src);
                p.shootCD = 12;
            }
            // R519: throw debris/chair via the grenade button — reaches
            // flying enemies that punches/jumpkick can't hit. Stage starts
            // with debrisAmmo=3. Cooldown 30f so it's a tactical option.
            if (p.debrisCD > 0) p.debrisCD--;
            if (pressed('grenade') && p.debrisAmmo > 0 && p.debrisCD <= 0) {
                this._throwDebris(p);
                p.debrisAmmo--;
                p.debrisCD = 30;
            }
        } else {
            if (src.isHeld('shoot') && p.shootCD <= 0) {
                this._fire(p, src);
                // R418: rage halves fire cooldown
                p.shootCD = p.rageFrames > 0 ? Math.max(2, Math.floor(BULLET_FIRE_COOLDOWN / 2)) : BULLET_FIRE_COOLDOWN;
            }
        }
    }

    // Each one waits on the ground for a player it can help.
    _tickPickups() {
        this.pickups = this.pickups.filter(k => {
            const p = this.players.find(pl => pl._duoDownT == null && pl.hp > 0 &&
                Math.abs(pl.x + pl.w / 2 - k.x) < 16 &&
                Math.abs(pl.y + pl.h * depthScale(pl.y) - k.y) < 14 &&
                (k.type === 'LIFE' ? pl.hp < pl.maxHp : pl.debrisAmmo < pl.debrisMaxAmmo));
            if (!p) return true;
            if (k.type === 'LIFE') p.hp = Math.min(p.maxHp, p.hp + 2);
            else p.debrisAmmo = p.debrisMaxAmmo;
            audio.sfx?.(k.type === 'LIFE' ? 'pickup_health' : 'pickup_ammo');
            particles.floatingText?.(p.x + p.w / 2 - this.scroll, p.y - 6,
                k.type === 'LIFE' ? '+2 HP' : 'THROWS FULL', k.type === 'LIFE' ? '#50ff70' : '#ffcc80', 55, -0.6, 1);
            return false;
        });
    }

    // R519: throw a chair/debris projectile — reaches flying enemies that
    // the punch/jumpkick can't hit. Theme-aware: Ballmer's boardroom (stage
    // 7) throws a chair; apocalypse crater (stage 22) throws rubble.
    _throwDebris(p) {
        const visY = p.y - (p.airY || 0);
        const isChair = this.data.theme === undefined ? false :
            (this.data.bgKey?.includes('boardroom') || this.data.bgKey?.includes('hq'));
        // Bullet-style projectile but with gravity, larger size, more damage.
        // Reuses the bullet pipeline so hit/despawn logic already works.
        this.bullets.push({
            x: p.x + p.w / 2 + p.facing * 8,
            y: visY + p.h / 2 - 6,
            vx: p.facing * 3.5,
            vy: -3.2,
            life: 90,
            _pIdx: p.pIdx || 0,   // R707: kill/score attribution
            _debris: true,
            _isChair: isChair,
            _rotation: 0,
            _rotSpeed: p.facing * 0.25,
            _gravity: 0.18,
            _damage: 2,
        });
        audio.sfx?.(isChair ? 'crateBreak' : 'grenadeThrow');
    }

    // R516: melee attack — context-sensitive based on movement state.
    // Ground + neutral = jab. Ground + holding direction = combo chain
    // (3-hit, last hit has knockback). Airborne = jump-kick. Down+SHOOT
    // = roundhouse sweep (360° hit, hits all enemies within range).
    _melee(p, src = input) {
        const ax = src.axis();
        const airborne = (p.airY || 0) > 8;
        let kind, reach, dmg, knockback, hitColor;
        if (airborne) {
            kind = 'jumpkick'; reach = 18; dmg = 2; knockback = 3.2; hitColor = '#ffe070';
        } else if (ax.y > 0.4) {
            // DOWN+shoot — roundhouse sweep, hits in both directions
            kind = 'roundhouse'; reach = 22; dmg = 2; knockback = 2.8; hitColor = '#ff8060';
        } else {
            // Combo chain: jab → cross → hook (per-player since R707)
            p._punchCombo = Math.min(3, p._punchCombo + 1);
            p._punchComboT = 30;
            if (p._punchCombo === 1)      { kind = 'jab';   reach = 14; dmg = 1; knockback = 1.0; hitColor = '#ffffff'; }
            else if (p._punchCombo === 2) { kind = 'cross'; reach = 15; dmg = 1; knockback = 1.4; hitColor = '#ffe070'; }
            else                           { kind = 'hook';  reach = 16; dmg = 2; knockback = 3.5; hitColor = '#ff6060'; p._punchCombo = 0; }
        }
        // Visual state — set so _drawPlayer can render the attack pose.
        // Punches read better at 14f than the original 10 (hits the
        // 200ms readability threshold); roundhouse + jumpkick longer.
        p._meleeState = { kind, t: 0, dur: kind === 'roundhouse' ? 22 : kind === 'jumpkick' ? 18 : 14 };

        // Hit detection — check all enemies in the attack arc
        const px = p.x + p.w / 2;
        const py = (p.y - (p.airY || 0)) + p.h / 2;
        let hitAny = false;
        for (const e of this.enemies) {
            if (!e.alive || e._isPlayer) continue;
            const ex = e.x + e.w / 2;
            const ey = e.y + e.h / 2;
            const dx = ex - px;
            const dy = ey - py;
            const dist = Math.hypot(dx, dy);
            // Reach is measured to the body, not its centre: the fist is drawn
            // well past 14px, and enemies stop to swing from 22px away.
            if (dist > reach + e.w / 3) continue;
            // Front cone for jab/cross/hook/jumpkick; full circle for roundhouse
            if (kind !== 'roundhouse') {
                if (Math.sign(dx) !== p.facing && Math.abs(dx) > 4) continue;
            }
            // Depth tolerance — must be on similar y-plane (this is 2.5D).
            // Centre to centre: comparing the tops let a tall boss stand right
            // in front of Clippy and not be hit.
            if (Math.abs(dy) > 32) continue;
            // Land the hit
            e.hp -= dmg;
            e.hitFlash = 12;
            // A punched grunt has to wind up again; brawlers and bosses do not
            // flinch, so they always get their swing in.
            if (e.type !== 'brawler') e.attackCD = Math.max(e.attackCD, WINDUP);
            e.vx = Math.sign(dx || p.facing) * knockback;
            e.vy = (kind === 'jumpkick') ? 1.2 : -0.6;
            this._meleeImpacts = this._meleeImpacts || [];
            this._meleeImpacts.push({ x: ex - this.scroll, y: ey - (e.airY || 0), age: 0, color: hitColor });
            hitAny = true;
            if (e.hp <= 0) {
                e.alive = false;
                e.deathT = 0;
                p.kills = (p.kills || 0) + 1;
                // R707: duo boss-kill attribution for RIDE OR DIE
                if (e.isBoss && this.duo && this.game?.coopStageStats) {
                    this.game.coopStageStats.bossKillCharacter =
                        p.pIdx === 1 ? 'bonzi' : 'clippy';
                }
                this._lastKillT = this.t;
                this._comboCount = (this._comboCount || 0) + 1;
                audio.sfx('enemyDie');
            }
        }
        // Audio + hitstop
        if (hitAny) {
            // R566i: dedicated melee impact synths. Jab/cross use the meaty
            // `punch` thud; hook/roundhouse use the heavier `kick` (deeper
            // sub + bone-crack snap). Was reusing `hit`/`bossHit` which
            // were generic — heavy strikes now feel actually heavy.
            const isHeavy = kind === 'hook' || kind === 'roundhouse';
            audio.sfx(isHeavy ? 'kick' : 'punch');
            this._hitStopFrames = Math.max(this._hitStopFrames || 0, isHeavy ? 4 : 2);
            // R563: combo readout above the player — players couldn't see
            // they were chaining a 3-hit jab→cross→hook combo. Now: floating
            // text shows the punch kind on each connect, color-matched to
            // the impact burst.
            this._meleeFloater = {
                text: kind.toUpperCase(),
                age: 0,
                maxAge: kind === 'hook' ? 60 : 36,
                color: hitColor,
                big: kind === 'hook' || kind === 'roundhouse',
                pIdx: p.pIdx || 0,   // R707: draw above the puncher
            };
        } else {
            audio.sfx('jump'); // whiff — quick whoosh
        }
    }

    _fire(p, src = input) {
        // R409: aim upward when jumping + UP held, downward when DOWN held.
        // Otherwise horizontal in facing direction.
        const ax = src.axis();
        let vx = p.facing * 4.5, vy = 0;
        const airborne = (p.airY || 0) > 0;
        if (airborne && ax.y < -0.4) {
            // Hold up while airborne — diagonal-up shot
            vx = p.facing * 3.2;
            vy = -3.2;
        } else if (airborne && Math.abs(ax.x) < 0.2) {
            // Airborne with no horizontal input — straight up
            vx = 0;
            vy = -4.5;
        }
        // Origin uses the visual y (subtracts airY so bullets exit the
        // jumping sprite's chest, not the ground silhouette).
        const visY = (p.y - (p.airY || 0));
        this.bullets.push({
            x: p.x + p.w / 2 + p.facing * 8,
            y: visY + p.h / 2 - 2,
            vx, vy,
            life: 60,
            _pIdx: p.pIdx || 0,   // R707: kill/score attribution
        });
        audio.sfx('mg');
    }

    _tickBullets() {
        for (let i = this.bullets.length - 1; i >= 0; i--) {
            const b = this.bullets[i];
            // R519: debris bullets have gravity + rotation
            if (b._gravity) b.vy += b._gravity;
            if (b._rotSpeed) b._rotation = (b._rotation || 0) + b._rotSpeed;
            b.x += b.vx;
            b.y += b.vy;
            b.life--;
            // R360: despawn check was in screen-space (b.x > GAME.W) but
            // b.x is WORLD coords now (R331). After the camera scrolled
            // past the first chokepoint, every fresh bullet had world-x
            // > 256 and despawned the same frame it was created — so
            // Clippy "stopped being able to shoot" after first progress.
            // Now compare against the visible screen window.
            const screenX = b.x - this.scroll;
            if (b.life <= 0 || screenX < -10 || screenX > GAME.W + 10) {
                this.bullets.splice(i, 1);
                continue;
            }
            // Bullet vs enemy — use a band-test on y so the bullet only
            // hits enemies in the same "depth row" the player aimed at
            // (matches genre expectation: you can't shoot diagonally
            // through depth bands).
            for (const e of this.enemies) {
                if (!e.alive) continue;
                if (b.x >= e.x && b.x <= e.x + e.w &&
                    b.y >= e.y && b.y <= e.y + e.h) {
                    e.hp -= (b._damage || 1);
                    e.hitFlash = 4;
                    this.bullets.splice(i, 1);
                    if (e.hp <= 0) {
                        e.alive = false;
                        // R456: kill combo + score multiplier (mirrors Doom).
                        // Chained kills within 4s bump combo counter.
                        const now = this.t;
                        if (this._lastKillT == null || (now - this._lastKillT) > 240) {
                            this._comboCount = 1;
                        } else {
                            this._comboCount = (this._comboCount || 0) + 1;
                        }
                        this._lastKillT = now;
                        const multiplier = (this._comboCount >= 5) ? 4 :
                                           (this._comboCount >= 4) ? 3 :
                                           (this._comboCount >= 3) ? 2 : 1;
                        const base = ENEMY_STATS[e.type]?.score || 100;
                        // R707: credit the bullet's owner (duo P2 fires too)
                        const owner = this.players[b._pIdx || 0] || this.player;
                        owner.score += base * multiplier;
                        // R489: kill counter for achievements
                        owner.kills = (owner.kills || 0) + 1;
                        if (e.isBoss && this.duo && this.game?.coopStageStats) {
                            this.game.coopStageStats.bossKillCharacter =
                                (b._pIdx === 1) ? 'bonzi' : 'clippy';
                        }
                        // Show combo toast when ≥×2
                        if (multiplier > 1) {
                            particles.floatingText?.(
                                e.x + e.w / 2 - this.scroll,
                                e.y - 6,
                                `COMBO x${multiplier}!`,
                                multiplier >= 4 ? '#ff80ff' : multiplier >= 3 ? '#ff8050' : '#ffe070',
                                60, -0.6, 1);
                            audio.sfx?.('combo' + Math.min(4, multiplier - 1));
                            // R566i: bone-crack finisher SFX on 4x combos —
                            // wet body crunch + sharp bone snap. Sells the
                            // brutality of a 5+ hit chain ending an enemy.
                            if (multiplier >= 4) audio.sfx?.('bone_crack');
                        }
                        audio.sfx('enemyDie');
                        this._explosion(e.x + e.w / 2, e.y + e.h / 2,
                                         e.type === 'helicopter' ? '#ff8040' : '#a08060');
                        // R420: boss kill → frame-skip hitstop + slow-mo
                        if (e.isBoss) {
                            this._hitStopFrames = Math.max(this._hitStopFrames || 0, 12);
                            this._slowMoFrames = Math.max(this._slowMoFrames || 0, 60);
                            this.game?.camera?.shake?.(8);
                            // Big payoff burst
                            for (let k = 0; k < 3; k++) {
                                this._explosion(
                                    e.x + e.w / 2 + (Math.random() - 0.5) * 24,
                                    e.y + e.h / 2 + (Math.random() - 0.5) * 16,
                                    '#ff8040');
                            }
                        }
                    } else {
                        audio.sfx('hit');
                    }
                    break;
                }
            }
        }
    }

    _tickEnemies() {
        for (const e of this.enemies) {
            // R522: dead enemies tick their death animation timer up to 40.
            // Past that they're removed from the draw list (still kept in
            // the array so wave-cleared check uses .alive).
            if (!e.alive) {
                if (e.deathT != null) e.deathT++;
                continue;
            }
            if (e.hitFlash > 0) e.hitFlash--;
            // Knockback from a punch, bleeding off over about ten frames
            if (e.vx) {
                e.x += e.vx;
                e.vx = Math.abs(e.vx) < 0.1 ? 0 : e.vx * 0.8;
            }
            // Helicopter hovers above its baseY + bobs
            if (e.isFlying) {
                e.hoverPhase += 0.05;
                e.y = e.baseY + Math.sin(e.hoverPhase) * 6;
            }
            // Steer toward the nearest living player (R707: duo-aware)
            const p = this._nearestPlayer(e.x + e.w / 2, e.y + e.h / 2);
            const dx = (p.x + p.w / 2) - (e.x + e.w / 2);
            const dy = (p.y + p.h / 2) - (e.y + e.h / 2);
            const dist = Math.hypot(dx, dy) || 1;
            // Attack range — melee enemies stop close, ranged enemies hold further
            const stopDist = e.attackRange;
            // Come on screen before stopping to shoot. Gunners used to park just
            // past the edge, where fists cannot reach, and the wave never ended.
            const screenX = e.x + e.w / 2 - this.scroll;
            const onScreen = screenX > 0 && screenX < GAME.W;
            if (screenX > GAME.W - EDGE_ROOM) e.x -= e.speed;
            else if (screenX < EDGE_ROOM) e.x += e.speed;
            else if (dist > stopDist) {
                e.x += (dx / dist) * e.speed;
                if (!e.isFlying) e.y += (dy / dist) * e.speed;
            }
            // Attack
            if (e.attackCD > 0) e.attackCD--;
            // Coming into range starts a wind-up, so the rear-back pose is seen
            // before the first blow and stepping out in time avoids it.
            const inRange = onScreen && dist < e.fireRange;
            if (inRange && !e._inRange) e.attackCD = Math.max(e.attackCD, WINDUP);
            e._inRange = inRange;
            // R466: charge-tell — a brawler about to swing, or MECHA-GATES about
            // to fire, glows first. Two, not one: the glow is only drawn on even
            // counts, so it was never seen. The volley clock runs by itself, or
            // standing next to him would stall it mid-tell.
            const mecha = e.isMechaPhase1 || e.isMechaPhase2;
            if (mecha && onScreen) {
                e._patternCD = (e._patternCD ?? 70) - 1;
                if (e._patternCD === WINDUP) audio.sfx?.('bossChargeTell');
            }
            if ((mecha && e._patternCD <= WINDUP) ||
                (e.type === 'brawler' && inRange && e.attackCD <= WINDUP)) {
                e.hitFlash = Math.max(e.hitFlash, 2);
            }
            if (e.attackCD <= 0 && onScreen) {
                // R413: MECHA-GATES phase 1 boss — gatling spray attack
                // every 150 frames regardless of distance. Fires a 5-shot
                // fan at the player's last position. Final-boss-tier.
                if (e.isBoss && e.isMechaPhase1 && e._patternCD <= 0) {
                    e._patternCD = 150;
                    e.attackCD = 30;
                    // 5-shot fan aimed at player with 0.5 rad spread
                    const aimAng = Math.atan2(dy, dx);
                    const speed = 1.6;
                    for (let i = 0; i < 5; i++) {
                        const a = aimAng + ((i - 2) / 4) * 0.5;
                        this.enemyBullets.push({
                            x: e.x + e.w / 2,
                            y: e.y + e.h / 2,
                            vx: Math.cos(a) * speed,
                            vy: Math.sin(a) * speed,
                            life: 180,
                            damage: e.damage,
                        });
                    }
                    audio.sfx('enemyShoot');
                    // R414: villain bark — random phase-1 taunt
                    this._barkBoss(e, PHASE1_BARKS);
                }
                // R413: MECHA-GATES phase 2 (exposed pilot) — throws
                // chairs in an arc every 130 frames. Slower volley but
                // each chair is a heavier projectile.
                else if (e.isBoss && e.isMechaPhase2 && e._patternCD <= 0) {
                    e._patternCD = 130;
                    e.attackCD = 24;
                    const speed = 1.8;
                    const baseAng = Math.atan2(dy, dx);
                    for (let i = 0; i < 3; i++) {
                        const a = baseAng + (i - 1) * 0.35;
                        this.enemyBullets.push({
                            x: e.x + e.w / 2,
                            y: e.y + e.h / 2 - 4,
                            vx: Math.cos(a) * speed,
                            vy: Math.sin(a) * speed - 0.6,    // slight upward arc
                            gravity: 0.06,                     // arcs down
                            life: 200,
                            damage: e.damage,
                            color: '#604030',                  // chair brown
                            big: true,
                        });
                    }
                    audio.sfx('enemyShoot');
                    // R414: villain bark — random phase-2 taunt
                    this._barkBoss(e, PHASE2_BARKS);
                }
                else if (inRange) {
                    e.attackCD = e.attackEvery;
                    // 30 is the brawlers' reach. Testing for less made them punch
                    // by firing a bullet.
                    if (e.fireRange <= 30) {
                        // Melee — direct contact damage
                        this._tryHitPlayer(e.damage, e);
                    } else {
                        // Ranged — spawn enemy bullet toward player
                        const speed = 1.4;
                        this.enemyBullets.push({
                            x: e.x + e.w / 2,
                            y: e.y + e.h / 2,
                            vx: (dx / dist) * speed,
                            vy: (dy / dist) * speed,
                            life: 180,
                            damage: e.damage,
                        });
                        audio.sfx('enemyShoot');
                    }
                }
            }
        }
        // Drop dead enemies from collision pool after a brief delay so the
        // particle burst can play; we keep them in array until next wave check.
    }

    _tickEnemyBullets() {
        // R486: whizz cooldown across all bullets in the frame
        if (this._whizzCooldown > 0) this._whizzCooldown--;
        for (let i = this.enemyBullets.length - 1; i >= 0; i--) {
            const b = this.enemyBullets[i];
            // Defensive guard (mirrors doom_engine R533 / fps_arena): a hit
            // later in this loop calls _hitPlayer -> _onPlayerDeath, which
            // resets this.enemyBullets = []. The backwards index then points
            // past the now-empty array, so b is undefined. Skip the dead slot
            // instead of crashing the loop on the fatal hit.
            if (!b) continue;
            // R413: optional per-bullet gravity (chairs arc)
            if (b.gravity) b.vy += b.gravity;
            b.x += b.vx;
            b.y += b.vy;
            b.life--;
            // b.x is a street position, so compare where it is on screen. Testing
            // the raw number deleted every shot once the street had scrolled.
            const screenX = b.x - this.scroll;
            if (b.life <= 0 || screenX < -10 || screenX > GAME.W + 10 ||
                b.y < STREET_TOP - 20 || b.y > GAME.H + 10) {
                this.enemyBullets.splice(i, 1);
                continue;
            }
            // R486: near-miss whizz SFX — same logic as platformer.
            // R707: measured against whichever living player is closest.
            const pw = this._nearestPlayer(b.x, b.y);
            if (!b._whizzPlayed && (this._whizzCooldown || 0) <= 0) {
                const pdx = b.x - (pw.x + pw.w / 2);
                const pdy = b.y - (pw.y + pw.h / 2);
                const d2 = pdx * pdx + pdy * pdy;
                if (b._prevD2 != null && d2 > b._prevD2 && b._prevD2 < 16 * 16) {
                    audio.sfx?.('whizz');
                    this._whizzCooldown = 18;
                    b._whizzPlayed = true;
                }
                b._prevD2 = d2;
            }
            // R707: hit-test every living player, not just P1
            let hitP = null;
            for (const p of this.players) {
                if (p._duoDownT != null || p.hp <= 0 || p.iframes > 0) continue;
                // Hit the body where it is drawn: smaller up the street, without
                // the gun held out in front, and up in the air during a jump, so
                // both a sidestep and a jump clear a shot.
                const scale = depthScale(p.y), top = p.y - (p.airY || 0);
                if (Math.abs(b.x - (p.x + p.w * scale / 2)) < 9 &&
                    b.y >= top && b.y <= top + p.h * scale) {
                    hitP = p;
                    break;
                }
            }
            if (hitP) {
                // R456: record bullet velocity for damage indicator
                this._lastHitAngle = Math.atan2(b.vy || 0, b.vx || 0) + Math.PI;
                this.enemyBullets.splice(i, 1);
                this._hitPlayer(b.damage || 1, hitP);
            }
        }
    }

    // R707: reworked to take the ATTACKER — only lands if that enemy is
    // genuinely overlapping a living player (pre-R707 it scanned every
    // enemy for overlap with the single player, so an enemy in range
    // could land its hit off a different enemy's body contact).
    _tryHitPlayer(dmg, attacker) {
        for (const p of this.players) {
            if (p._duoDownT != null || p.hp <= 0 || p.iframes > 0) continue;
            if (p.x + p.w >= attacker.x && p.x <= attacker.x + attacker.w &&
                p.y + p.h >= attacker.y && p.y <= attacker.y + attacker.h) {
                this._hitPlayer(dmg, p);
                return;
            }
        }
    }

    _hitPlayer(dmg, p = this.player) {
        // R418: rage mode blocks the damage entirely
        if (p.rageFrames > 0) {
            p.iframes = Math.max(p.iframes, 12);
            particles.spawn?.(p.x, p.y, (Math.random() - 0.5) * 3, (Math.random() - 0.5) * 3, 12, '#ff8060', 2, 0);
            return;
        }
        p.hp -= dmg;
        p.iframes = 60;
        // R706: report damage to the game's per-stage stats — the noDamage
        // medal + co-op TWO GHOSTS read stageStats.damageTaken, which no
        // engine wrote before (engine clears would have granted the medal
        // for free once R706 started crediting them).
        if (this.game) this.game.stageStats.damageTaken += dmg;
        audio.sfx('playerHit');
        // R456: arm directional damage indicator
        this._damageIndicatorT = 30;
        // R707: duo deaths route to the down/revive path (shared lives);
        // solo keeps the instant-respawn path.
        if (p.hp <= 0) {
            if (this.duo) this._onDuoPlayerDown(p);
            else this._onPlayerDeath();
        }
        // R418: auto-trigger rage on the frame HP drops to last bar
        else if (p.hp <= 1 && !p.rageUsedThisStage) this._triggerRage(p);
    }

    // R418: rage trigger — shared between platformer/beatem/fps for feel parity
    _triggerRage(p = this.player) {
        p.rageFrames = p.rageMaxFrames;
        p.rageUsedThisStage = true;
        audio.sfx?.('powerup');
        audio.sfx?.('explosion');
        // Floats are drawn with no camera here, so they need a screen position.
        const sx = p.x + p.w / 2 - this.scroll;
        particles.floatingText?.(sx, p.y - 10, 'RAGE!!', '#ff3030', 70, -0.9, 1.4);
        // R418b: bark so the player reads WHY they're invuln
        const bark = RAGE_BARKS[(Math.random() * RAGE_BARKS.length) | 0];
        particles.floatingText?.(sx, p.y - 26, bark, '#ffe070', 150, -0.35, 1);
        for (let i = 0; i < 16; i++) {
            const a = (i / 16) * Math.PI * 2;
            particles.spawn?.(p.x, p.y + p.h / 2,
                Math.cos(a) * 2.4, Math.sin(a) * 2.4, 24, '#ff5050', 2, 0.05);
        }
    }

    // R414: villain bark for boss attacks. 33% chance per attack so it
    // doesn't spam every single volley. Uses floatingText so it drifts
    // up and fades, like the platformer boss barks.
    _barkBoss(e, pool) {
        if (Math.random() > 0.33) return;
        const text = pool[(Math.random() * pool.length) | 0];
        const drawX = e.x - this.scroll + e.w / 2;
        const drawY = e.y - 6;
        particles.floatingText?.(drawX, drawY, text, '#ff8060', 60, -0.5, 1);
    }

    _onPlayerDeath() {
        this.player.lives--;
        achievements.countLifeDeath();   // R695: lifetime STATS counter
        if (this.game) this.game.totalDeaths++;   // and the run's own count
        this.enemyBullets = [];
        if (this.player.lives < 0) {
            this.game._fadeTo('gameOver');
            return;
        }
        this.player.hp = this.player.maxHp;
        this.player.iframes = 120;
        this.player.x = 24;
        this.player.y = (STREET_TOP + STREET_BOTTOM) / 2;
    }

    // R707: duo death — mirrors the platformer's R698 down/revive rules.
    // A death spends a SHARED life (game.sharedLives) and starts a 2.5s
    // down counter; the partner standing on the soul burns it 4x faster
    // (R700 touch-revive). Pool empty = down for good; both down for
    // good = game over, same as the platformer path.
    _onDuoPlayerDown(p) {
        const g = this.game;
        achievements.countLifeDeath();   // R695: lifetime STATS counter
        if (g) {
            g.totalDeaths++;
            // CARRY ON counts every partner death, matching _tickDuoDeaths
            if (g.coopStageStats) g.coopStageStats.partnerDeathsThisStage++;
        }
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

    // R707: respawn a downed duo player at their living partner's side
    // (fall back to the left screen edge when the partner is gone too).
    _duoRespawn(pl) {
        const other = pl === this.players[0] ? this.players[1] : this.players[0];
        const otherLive = other && other._duoDownT == null && other.hp > 0;
        pl.x = otherLive ? other.x : this.scroll + 24;
        pl.y = otherLive ? other.y : (STREET_TOP + STREET_BOTTOM) / 2;
        // Clamp into the current arena window + street band
        pl.x = Math.min(Math.max(pl.x, this.scroll + 8),
                        this.scroll + GAME.W - pl.w - 8);
        pl.y = Math.min(Math.max(pl.y, PLAYER_FAR_Y), STREET_BOTTOM - pl.h);
        pl.hp = pl.maxHp;
        pl.iframes = 90;   // generous re-entry — the fight kept going here
        pl.vx = 0; pl.vy = 0;
        pl.airY = 0; pl.airVy = 0;
        pl.rageFrames = 0;
        pl._duoDownT = null;
        pl._duoReviveBoost = false;
        audio.sfx?.('respawn');
    }

    _tickCamera() {
        // No actual scrolling for now — single-screen waves. Hook left for
        // future "scroll-and-fight" multi-screen levels.
    }

    // R314: richer explosion FX — shockwave ring + smoke puff + debris.
    _explosion(x, y, color) {
        this.particles.push({
            x, y, vx: 0, vy: 0,
            life: 18, maxLife: 18,
            color: '#ffffff',
            _ring: true, ringR: 2, ringRMax: 22,
        });
        for (let i = 0; i < 5; i++) {
            this.particles.push({
                x: x + (Math.random() - 0.5) * 6,
                y: y + (Math.random() - 0.5) * 4,
                vx: (Math.random() - 0.5) * 0.4,
                vy: -0.25 - Math.random() * 0.35,
                life: 40 + (Math.random() * 20) | 0,
                color: '#303030',
                _smoke: true,
            });
        }
        for (let i = 0; i < 22; i++) {
            const a = Math.random() * Math.PI * 2;
            const s = 1.2 + Math.random() * 3;
            this.particles.push({
                x, y,
                vx: Math.cos(a) * s,
                vy: Math.sin(a) * s,
                life: 28 + (Math.random() * 10) | 0,
                color,
            });
        }
        for (let i = 0; i < 6; i++) {
            const a = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI;
            const s = 1 + Math.random() * 2;
            this.particles.push({
                x, y,
                vx: Math.cos(a) * s,
                vy: Math.sin(a) * s,
                life: 50,
                color: '#1a1208',
                _debris: true,
            });
        }
    }

    _tickParticles() {
        for (let i = this.particles.length - 1; i >= 0; i--) {
            const p = this.particles[i];
            if (p._ring) {
                p.ringR += (p.ringRMax - p.ringR) * 0.25;
                p.life--;
                if (p.life <= 0) this.particles.splice(i, 1);
                continue;
            }
            if (p._smoke) {
                p.x += p.vx;
                p.y += p.vy;
                p.vy *= 0.98;
                p.life--;
                if (p.life <= 0) this.particles.splice(i, 1);
                continue;
            }
            p.x += p.vx;
            p.y += p.vy;
            p.vy += p._debris ? 0.15 : 0.05;
            if (p._debris) p.vx *= 0.985;
            p.life--;
            if (p.life <= 0) this.particles.splice(i, 1);
        }
    }

    // ==== draw ====
    draw() {
        const ctx = this.ctx;
        // R331: parallax-scrolling bg. Bg moves at 0.5x scroll so it
        // reads as distant cityscape. Tile horizontally so we always
        // cover the screen even when scroll is large.
        if (this.bgImg) {
            ctx.imageSmoothingEnabled = false;
            const scale = Math.max(GAME.W / this.bgImg.width, GAME.H / this.bgImg.height);
            const dw = this.bgImg.width * scale;
            const dh = this.bgImg.height * scale;
            // Parallax offset — bg moves 0.5x player scroll
            const bgOffset = -((this.scroll * 0.5) % dw);
            const bgY = (GAME.H - dh) / 2;
            // Render two copies side-by-side to handle wrap
            ctx.drawImage(this.bgImg, bgOffset,           bgY, dw, dh);
            ctx.drawImage(this.bgImg, bgOffset + dw,      bgY, dw, dh);
            if (bgOffset > -dw / 2) {
                ctx.drawImage(this.bgImg, bgOffset - dw,  bgY, dw, dh);
            }
            // R362: cross-fade DARK variant over the bright BG with a
            // flicker-driven alpha. Two oscillators: a slow sine breathe
            // (fires) at 0.04 rad/f + a fast noisy term (windows flicker)
            // updated every ~4 frames. Combine and clamp to [0, 0.7] so
            // the windows visibly toggle but the painting never goes
            // pitch-black.
            if (this.bgImgDark) {
                if ((this.t & 3) === 0) {
                    // Step in 4-frame chunks so the flicker doesn't strobe
                    this._bgFlickerNoise = Math.random();
                }
                const slow = (Math.sin(this.t * 0.04) + 1) * 0.5; // 0..1
                const noise = this._bgFlickerNoise || 0.5;
                // 60% slow breathe + 40% fast flicker → reads as warm
                // pulse with occasional dips. Scale so max ~ 0.65.
                const alpha = Math.min(0.65, 0.20 + slow * 0.20 + noise * 0.25);
                ctx.save();
                ctx.globalAlpha = alpha;
                ctx.drawImage(this.bgImgDark, bgOffset,           bgY, dw, dh);
                ctx.drawImage(this.bgImgDark, bgOffset + dw,      bgY, dw, dh);
                if (bgOffset > -dw / 2) {
                    ctx.drawImage(this.bgImgDark, bgOffset - dw,  bgY, dw, dh);
                }
                ctx.restore();
            }
        } else {
            ctx.fillStyle = '#0a0612';
            ctx.fillRect(0, 0, GAME.W, GAME.H);
        }
        // R376: slow distant cloud strip — drifts across the upper sky
        // band at 0.25x scroll for back-parallax depth. Sits just above
        // the bright-fire ambient tint so the warm sky glow shows
        // through the clouds.
        this._drawCloudStrip(ctx);
        // Flickering window-light ambience — randomly dim/bright tint over
        // the upper third to suggest fires + flickering building windows.
        if ((this.t % 4) === 0) this._flickerSeed = Math.random();
        const flick = 0.05 + (this._flickerSeed || 0.5) * 0.05;
        ctx.fillStyle = `rgba(255, 90, 30, ${flick})`;
        ctx.fillRect(0, 0, GAME.W, STREET_TOP);
        // R362: DISABLED R361's _drawWindowLights / _drawFireClusters /
        // _drawAmbientEmbers / _drawFireEmbers — those placed random
        // bright yellow rectangles at scene-init coords that DIDN'T
        // match the actual windows + fires baked into the painted bg.
        // Result: floating yellow vector boxes scattered across the
        // foreground rubble. User: "sprites not vectors for the windows
        // and fire. it has to match actual windows and placements of
        // the images in the background." Correct fix is a 2-frame
        // painted bg cross-fade keyed to the real window/fire positions
        // — coming in a follow-up commit. Until then, no vector overlay.
        // Floor line — subtle separator between street and far area
        ctx.fillStyle = 'rgba(20, 8, 12, 0.55)';
        ctx.fillRect(0, STREET_TOP - 1, GAME.W, 2);
        // Pickups lie flat on the street, so everyone walks in front of them.
        for (const k of this.pickups) {
            const img = sprites.images.get(k.type === 'LIFE' ? 'pickup_life' : 'pickup_grenade');
            const kx = Math.round(k.x - this.scroll);
            if (!img || kx < -16 || kx > GAME.W + 16) continue;
            // Same soft halo the platform stages use; the street is very dark.
            const top = Math.round(k.y - 18 + Math.sin(this.t * 0.08) * 1.5);
            const halo = ctx.createRadialGradient(kx, top + 9, 1, kx, top + 9, 16);
            halo.addColorStop(0, k.type === 'LIFE' ? 'rgba(80,255,112,0.55)' : 'rgba(255,204,128,0.75)');
            halo.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = halo;
            ctx.fillRect(kx - 16, top - 7, 32, 32);
            ctx.imageSmoothingEnabled = false;
            ctx.drawImage(img, kx - 9, top, 18, 18);
        }
        // Depth-sort entities so far ones draw first
        // R522: include dying enemies (alive=false but within 40-frame death
        // animation window) so the fall-fade-tilt renders.
        const drawList = [...this.enemies.filter(e => e.alive || (e.deathT != null && e.deathT < 40))].sort((a, b) => a.y - b.y);
        // R707: one marker per living player (downed duo players render as
        // a soul marker instead — see _drawDuoSouls below).
        for (const p of this.players) {
            if (p._duoDownT != null) continue;
            drawList.push({ _isPlayer: true, _p: p });
        }
        // Insertion-sort player so closer-y comes later
        drawList.sort((a, b) => {
            const ay = a._isPlayer ? a._p.y : a.y;
            const by = b._isPlayer ? b._p.y : b.y;
            return ay - by;
        });
        for (const e of drawList) {
            if (e._isPlayer) this._drawPlayer(e._p);
            else this._drawEnemy(e);
        }
        if (this.duo) this._drawDuoSouls(ctx);
        // R390: bullets used to be 4x2 yellow rects on the busy
        // painted bgs and got lost. Add a glow underlay + bright core
        // so they read at a glance.
        for (const b of this.bullets) {
            const dx = b.x - this.scroll;
            // R519: debris (thrown chair/rock) — bigger tumbling sprite
            if (b._debris) {
                ctx.save();
                ctx.translate(Math.round(dx), Math.round(b.y));
                ctx.rotate(b._rotation || 0);
                if (b._isChair) {
                    // Chair: brown rectangle + tall backrest + 4 legs
                    ctx.fillStyle = '#5a3a20';
                    ctx.fillRect(-5, -3, 10, 5);  // seat
                    ctx.fillStyle = '#3a2010';
                    ctx.fillRect(-5, -9, 2, 6);   // backrest
                    ctx.fillStyle = '#a07050';
                    ctx.fillRect(-4, -2, 8, 1);   // seat highlight
                    ctx.fillStyle = '#3a2010';
                    ctx.fillRect(-4, 2, 1, 3);    // legs
                    ctx.fillRect(3, 2, 1, 3);
                } else {
                    // Rubble: angular grey chunk with crack lines
                    ctx.fillStyle = '#605040';
                    ctx.fillRect(-5, -4, 10, 8);
                    ctx.fillStyle = '#8a7a60';
                    ctx.fillRect(-4, -3, 8, 1);
                    ctx.fillStyle = '#3a2818';
                    ctx.fillRect(-3, -2, 1, 4);
                    ctx.fillRect(2, -1, 1, 3);
                }
                ctx.restore();
                continue;
            }
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            ctx.globalAlpha = 0.5;
            ctx.fillStyle = '#ffa030';
            ctx.fillRect(dx - 2, b.y - 1, 8, 4);
            ctx.restore();
            ctx.fillStyle = '#ffe070';
            ctx.fillRect(dx, b.y, 5, 2);
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(dx + 1, b.y, 3, 1);
        }
        // Enemy bullets — red core + halo for menace
        for (const b of this.enemyBullets) {
            const dx = b.x - this.scroll;
            // R413: BIG bullets (chairs) draw as 8x8 tumbling block with
            // wood-grain texture instead of the default 4x3 red bolt.
            if (b.big) {
                ctx.save();
                ctx.globalAlpha = 0.4;
                ctx.fillStyle = '#000';
                ctx.fillRect(dx - 5, b.y - 4, 12, 9);
                ctx.restore();
                ctx.fillStyle = b.color || '#604030';
                ctx.fillRect(dx - 4, b.y - 4, 8, 8);
                // Wood-plank stripes — tumble look via b.life parity
                ctx.fillStyle = '#3a1f10';
                if ((b.life & 8) < 4) {
                    ctx.fillRect(dx - 4, b.y - 2, 8, 1);
                    ctx.fillRect(dx - 4, b.y + 1, 8, 1);
                } else {
                    ctx.fillRect(dx - 2, b.y - 4, 1, 8);
                    ctx.fillRect(dx + 1, b.y - 4, 1, 8);
                }
                ctx.fillStyle = '#806040';
                ctx.fillRect(dx - 4, b.y - 4, 8, 1);   // highlight
                continue;
            }
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            ctx.globalAlpha = 0.55;
            ctx.fillStyle = '#ff4020';
            ctx.fillRect(dx - 3, b.y - 2, 8, 5);
            ctx.restore();
            ctx.fillStyle = '#ff8040';
            ctx.fillRect(dx - 1, b.y - 1, 4, 3);
            ctx.fillStyle = '#ffe0a0';
            ctx.fillRect(dx, b.y, 2, 1);
        }
        // R516: melee impact bursts + intro bark + pickup pulse
        this._drawMeleeFx();
        // R314+R331: typed particles. p.x is world-coords; subtract
        // scroll for the draw call.
        const sc = this.scroll;
        for (const p of this.particles) {
            if (p._ring) {
                const a = p.life / (p.maxLife || 18);
                ctx.save();
                ctx.globalAlpha = a;
                ctx.strokeStyle = p.color;
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.arc(p.x - sc, p.y, p.ringR, 0, Math.PI * 2);
                ctx.stroke();
                ctx.restore();
            } else if (p._smoke) {
                const a = Math.min(0.6, p.life / 50);
                ctx.globalAlpha = a;
                ctx.fillStyle = p.color;
                const px = (p.x | 0) - sc;
                ctx.fillRect(px - 1, (p.y | 0) - 1, 3, 3);
                ctx.fillRect(px + 1, (p.y | 0), 2, 2);
                ctx.fillRect(px - 2, (p.y | 0) + 1, 2, 2);
            } else if (p._debris) {
                const a = Math.min(1, p.life / 50);
                ctx.globalAlpha = a;
                ctx.fillStyle = p.color;
                ctx.fillRect((p.x | 0) - sc, p.y | 0, 2, 2);
            } else {
                const a = Math.min(1, p.life / 32);
                ctx.globalAlpha = a;
                ctx.fillStyle = p.color;
                ctx.fillRect(p.x - sc, p.y, 2, 2);
            }
        }
        ctx.globalAlpha = 1;
        // R376: neon-sign flicker accents over the painted storefronts,
        // BEHIND foreground props + debris but ABOVE entities so the
        // flicker reads cleanly. World-anchored to match the bg signage.
        this._drawNeonSigns(ctx);
        // R362: removed _drawFireEmbers — see _drawScene comment above.
        // R365: foreground parallax props — burning cars, powerline poles
        // in the FRONT layer, scrolling 1.5x player speed for depth.
        this._drawForegroundProps(ctx);
        // R376: foreground debris drifting left across the entire viewport.
        // In FRONT of everything so it sells "wind across the camera".
        this._drawDebris(ctx);
        // R307: lightning flash overlay (above scene, below HUD)
        this._drawLightning(ctx);
        // R386: data-driven ambient props (embers, drips, lightning, fog).
        // Beat-em-up has its own scroll-based "camera"; wrap it in the
        // shape AmbientPropManager.draw expects (viewX/viewY) so world-
        // anchored ambient sprites scroll with the level.
        if (this.game._ambientProps) {
            const fakeCam = { viewX: this.scroll, viewY: 0 };
            this.game._ambientProps.draw(ctx, fakeCam);
        }
        // R414: villain barks. Use a zero-cam since _barkBoss already
        // subtracts this.scroll when computing drawX. particles.update
        // already runs in the top-level game tick so float lifetimes
        // decay regardless of scene.
        // Embers and sparks are spawned at street positions and were never drawn.
        particles.draw(ctx, { viewX: this.scroll, viewY: 0 });
        if (particles.drawFloats) {
            const zeroCam = { viewX: 0, viewY: 0 };
            particles.drawFloats(ctx, zeroCam, drawText, drawTextOutlined);
        }
        // HUD
        this._drawHUD();
        // R456: directional damage indicator
        if (this._damageIndicatorT > 0) {
            this._damageIndicatorT--;
            const t = this._damageIndicatorT / 30;
            const ang = this._lastHitAngle || 0;
            const cx = GAME.W / 2, cy = GAME.H / 2;
            const radius = Math.min(GAME.W, GAME.H) * 0.42;
            const ax = cx + Math.cos(ang) * radius;
            const ay = cy + Math.sin(ang) * radius;
            ctx.save();
            ctx.globalAlpha = t * 0.85;
            const grad = ctx.createRadialGradient(ax, ay, 0, ax, ay, 50);
            grad.addColorStop(0, '#ff3030');
            grad.addColorStop(0.5, '#c01010');
            grad.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.arc(ax, ay, 50, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
        }
        // R469: HUD Clippy face — only during DANGER / RAGE (mirrors Doom)
        {
            const p = this.player;
            let faceKey = null;
            if ((p.rageFrames || 0) > 0) faceKey = 'doom_face_rage';
            else if (p.hp <= 1) faceKey = 'doom_face_hurt3';
            else if (p.hp <= 2) faceKey = 'doom_face_hurt2';
            if (faceKey) {
                const faceImg = sprites.images?.get(faceKey);
                if (faceImg?.complete && faceImg.naturalWidth > 0) {
                    ctx.save();
                    ctx.imageSmoothingEnabled = false;
                    const fx = GAME.W - 28 - 4, fy = 38;
                    // R667: face-panel hurt jitter respects reduced-motion.
                    const shake = (p.iframes > 30 && !options.get('reducedMotion')) ? ((Math.random() - 0.5) * 2) | 0 : 0;
                    ctx.drawImage(faceImg, fx + shake, fy + shake, 24, 24);
                    ctx.restore();
                }
            }
        }
        // R456: combo HUD (mirrors Doom — top-right of view)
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
        // R567j: BOSS APPROACHING nameplate (same animation as the turret
        // stage CRTRON intro from R567i). Slide-in 15f + hold 60f + fade 15f.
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
            const t = this.clearT;
            ctx.fillStyle = `rgba(0,0,0,${Math.min(0.7, t * 0.02)})`;
            ctx.fillRect(0, 0, GAME.W, GAME.H);
            if (t > 60) {
                const text = this.data.clearText || 'STAGE CLEAR';
                drawText(ctx, text, GAME.W / 2, GAME.H / 2 - 8, '#ffe070', 2, 'center');
                const hint = this.data.nextStage ? '...'
                    : `PRESS ${actionPrompt('shoot', { compact: true })}`;
                const a = 0.6 + 0.4 * Math.sin(t * 0.15);
                ctx.globalAlpha = a;
                drawText(ctx, hint, GAME.W / 2, GAME.H / 2 + 12, '#a890b0', 1, 'center');
                ctx.globalAlpha = 1;
            }
        }
    }

    // R516: melee mode visual — render impact sparks (bursts on hit) and
    // the intro bark balloon "GUN'S JAMMED. CLOBBERIN' TIME."
    _drawMeleeFx() {
        // Render impacts + pickup glow even after meleeMode flips off, so
        // the final bark + lingering impacts complete before disappearing.
        if (!this.meleeMode && !this._meleeBarkT && (!this._meleeImpacts || !this._meleeImpacts.length)) return;
        const ctx = this.ctx;
        // R563: combo readout floater above player
        if (this._meleeFloater) {
            const f = this._meleeFloater;
            f.age++;
            if (f.age >= f.maxAge) {
                this._meleeFloater = null;
            } else {
                const t = f.age / f.maxAge;
                const fp = this.players[f.pIdx || 0] || this.player;
                const drawX = fp.x - this.scroll + fp.w / 2;
                const drawY = fp.y - (fp.airY || 0) - 8 - t * 14;
                const alpha = 1 - t * 0.7;
                ctx.save();
                ctx.globalAlpha = alpha;
                const scale = f.big ? 2 : 1;
                drawTextOutlined(ctx, f.text, drawX, drawY, f.color, '#1a0a14', scale, 'center');
                ctx.restore();
            }
        }
        // Impact bursts — radial yellow-white starbursts that fade in 12f
        if (this._meleeImpacts && this._meleeImpacts.length) {
            for (let i = this._meleeImpacts.length - 1; i >= 0; i--) {
                const m = this._meleeImpacts[i];
                m.age++;
                if (m.age > 12) { this._meleeImpacts.splice(i, 1); continue; }
                const t = m.age / 12;
                const r = 4 + t * 14;
                ctx.save();
                ctx.globalAlpha = 1 - t;
                // 8-point starburst
                ctx.strokeStyle = m.color;
                ctx.lineWidth = 1;
                for (let k = 0; k < 8; k++) {
                    const a = (k / 8) * Math.PI * 2;
                    ctx.beginPath();
                    ctx.moveTo(m.x + Math.cos(a) * 2, m.y + Math.sin(a) * 2);
                    ctx.lineTo(m.x + Math.cos(a) * r, m.y + Math.sin(a) * r);
                    ctx.stroke();
                }
                // Comic-style POW! text on heavy hits
                if (m.color === '#ff6060' || m.color === '#ff8060') {
                    if (m.age < 8) {
                        drawTextOutlined(ctx, 'POW!', m.x, m.y - 12 - m.age, '#ffe070', '#a02020', 1, 'center');
                    }
                }
                ctx.restore();
            }
        }
        // Intro bark — delay 60f after stage start, show for 180f
        if (this._meleeIntroBark > 0) {
            this._meleeIntroBark--;
            return;
        }
        if (!this._meleeIntroShown) {
            this._meleeIntroShown = true;
            this._meleeBarkT = 180;
            audio.sfx?.('comboBreak');
        }
        if (this._meleeBarkT > 0) {
            this._meleeBarkT--;
            const p = this.player;
            const drawX = p.x - this.scroll;
            const drawY = p.y - (p.airY || 0);
            const fade = this._meleeBarkT > 30 ? 1 : this._meleeBarkT / 30;
            ctx.save();
            ctx.globalAlpha = fade;
            // Speech bubble background — use override lines (gun-pickup
            // bark) if set, otherwise the intro "gun's jammed" line.
            const lines = this._meleeBarkLines || ["GUN'S JAMMED.", "CLOBBERIN' TIME!"];
            const lineW = Math.max(...lines.map(l => textWidth(l))) + 8;
            // Kept on screen: most players walk right while it is up.
            const bx = Math.min(Math.round(drawX + p.w + 4), GAME.W - lineW - 4);
            const by = Math.round(drawY - 24);
            ctx.fillStyle = '#fff';
            ctx.fillRect(bx, by, lineW, 22);
            ctx.fillStyle = '#1a0a14';
            ctx.fillRect(bx, by, lineW, 1);
            ctx.fillRect(bx, by + 21, lineW, 1);
            ctx.fillRect(bx, by, 1, 22);
            ctx.fillRect(bx + lineW - 1, by, 1, 22);
            // Tail pointing to player
            ctx.fillStyle = '#fff';
            ctx.fillRect(bx - 3, by + 14, 3, 2);
            ctx.fillRect(bx - 6, by + 16, 3, 2);
            drawText(ctx, lines[0], bx + lineW / 2, by + 4,  '#1a0a14', 1, 'center');
            drawText(ctx, lines[1], bx + lineW / 2, by + 12, '#1a0a14', 1, 'center');
            ctx.restore();
        }
        // End-of-stage gun pickup glow
        if (this._meleeGunPickup) {
            const g = this._meleeGunPickup;
            const gx = Math.round(g.x - this.scroll);
            const gy = Math.round(g.y);
            const pulse = 0.6 + 0.4 * Math.sin(this.t * 0.2);
            ctx.save();
            ctx.globalAlpha = pulse;
            ctx.fillStyle = '#ffe070';
            ctx.fillRect(gx - 6, gy - 3, 12, 6);
            ctx.fillStyle = '#604020';
            ctx.fillRect(gx + 2, gy - 1, 6, 2);
            drawTextOutlined(ctx, 'NEW MG', gx, gy - 12, '#ffe070', '#1a0a14', 1, 'center');
            ctx.restore();
        }
    }

    _drawPlayer(p = this.player) {
        const ctx = this.ctx;
        if (p.iframes > 0 && (p.iframes % 4 < 2)) return;
        // R331: player position is WORLD coords now; subtract scroll
        // when drawing.
        const drawX = p.x - this.scroll;
        // R409: lift visual Y by airY when jumping. Ground p.y unchanged
        // (depth-plane logic still works) — only the render moves.
        const airY = p.airY || 0;
        const drawY = p.y - airY;
        const isMoving = (Math.abs(p.vx) + Math.abs(p.vy)) > 0.1;
        const runFrames = ['run_1', 'run_2', 'run_3', 'run_4'];
        // R409: jump frame override — use jump_neutral while airborne so
        // Clippy reads as JUMPING, not running in place.
        let key;
        if (airY > 0) {
            key = sprites.has('jump_neutral') ? 'jump_neutral' : 'jump';
        } else {
            key = isMoving
                ? runFrames[Math.floor(p.runFrame) % runFrames.length]
                : 'idle';
        }
        if (this.duo && p.pIdx === 1) {
            const bMap = {
                idle: 'bonzi_idle',
                run_1: 'bonzi_run_1', run_2: 'bonzi_run_2',
                run_3: 'bonzi_run_3', run_4: 'bonzi_run_4',
                jump: 'bonzi_jump', jump_neutral: 'bonzi_jump',
            };
            const bk = bMap[key];
            if (bk && sprites.images.get(bk)) key = bk;
        }
        const img = sprites.images.get(key) || sprites.images.get('run_1');
        if (img) {
            const scale = depthScale(p.y);
            const dw = p.w * scale;
            const dh = p.h * scale;
            ctx.imageSmoothingEnabled = false;
            if (p.facing < 0) {
                ctx.save();
                ctx.translate(Math.round(drawX + dw), Math.round(drawY));
                ctx.scale(-1, 1);
                ctx.drawImage(img, 0, 0, img.width, img.height, 0, 0, dw, dh);
                ctx.restore();
            } else {
                ctx.drawImage(img, 0, 0, img.width, img.height,
                              Math.round(drawX), Math.round(drawY), dw, dh);
            }
            // R516: procedural melee extension — draw fist/foot extending
            // forward during the attack frames since we don't have hand-
            // drawn punch sprites. Color/shape varies by attack kind so
            // each combo step reads distinctly.
            if (p._meleeState) {
                const ms = p._meleeState;
                ms.t++;
                if (ms.t >= ms.dur) {
                    p._meleeState = null;
                } else {
                    const ext = ms.t / ms.dur;
                    const peak = Math.sin(ext * Math.PI); // 0→1→0 over duration
                    const cx = drawX + dw / 2;
                    const cy = drawY + dh / 2;
                    const dir = p.facing;
                    ctx.save();
                    ctx.imageSmoothingEnabled = false;
                    if (ms.kind === 'jab' || ms.kind === 'cross') {
                        // Straight punch — fist 14px out at peak
                        const fx = cx + dir * (4 + peak * 14);
                        const fy = cy - 2;
                        // Arm streak
                        ctx.strokeStyle = ms.kind === 'cross' ? '#ffe070' : '#f0f0f0';
                        ctx.lineWidth = 2;
                        ctx.beginPath();
                        ctx.moveTo(cx, cy);
                        ctx.lineTo(fx, fy);
                        ctx.stroke();
                        // Fist
                        ctx.fillStyle = '#e0c0a0';
                        ctx.fillRect(fx - 2, fy - 2, 4, 4);
                        ctx.fillStyle = '#403020';
                        ctx.fillRect(fx - 2, fy - 2, 4, 1);
                    } else if (ms.kind === 'hook') {
                        // Hook — arcing punch, comes from above-shoulder
                        const ang = -0.4 + peak * 0.8;
                        const reach = 14;
                        const fx = cx + dir * Math.cos(ang) * reach;
                        const fy = cy - Math.abs(Math.sin(ang)) * 8;
                        ctx.strokeStyle = '#ff8080';
                        ctx.lineWidth = 3;
                        ctx.beginPath();
                        ctx.moveTo(cx, cy - 2);
                        ctx.lineTo(fx, fy);
                        ctx.stroke();
                        ctx.fillStyle = '#e0c0a0';
                        ctx.fillRect(fx - 3, fy - 3, 6, 6);
                        // Speed lines behind
                        ctx.strokeStyle = '#ffe070';
                        ctx.lineWidth = 1;
                        for (let k = 0; k < 3; k++) {
                            ctx.beginPath();
                            ctx.moveTo(cx - dir * 2, cy - 4 + k);
                            ctx.lineTo(cx - dir * 8, cy - 4 + k);
                            ctx.stroke();
                        }
                    } else if (ms.kind === 'jumpkick') {
                        // Foot extends forward + down from airborne body
                        const fx = cx + dir * (6 + peak * 10);
                        const fy = cy + 4 + peak * 8;
                        ctx.strokeStyle = '#ffe070';
                        ctx.lineWidth = 2;
                        ctx.beginPath();
                        ctx.moveTo(cx, cy);
                        ctx.lineTo(fx, fy);
                        ctx.stroke();
                        // Boot
                        ctx.fillStyle = '#604030';
                        ctx.fillRect(fx - 3, fy - 2, 6, 4);
                        ctx.fillStyle = '#a08060';
                        ctx.fillRect(fx + dir * 2, fy - 1, 2, 2);
                    } else if (ms.kind === 'roundhouse') {
                        // Spinning sweep — draw an arc of motion blur
                        ctx.strokeStyle = '#ff8060';
                        ctx.lineWidth = 2;
                        ctx.globalAlpha = 0.8;
                        const sweepAng = peak * Math.PI * 2;
                        for (let k = 0; k < 5; k++) {
                            const a = sweepAng - k * 0.2;
                            ctx.beginPath();
                            ctx.arc(cx, cy, 16, a - 0.05, a + 0.05);
                            ctx.stroke();
                        }
                        // Foot at current arc position
                        const fx = cx + Math.cos(sweepAng) * 16;
                        const fy = cy + Math.sin(sweepAng) * 16;
                        ctx.globalAlpha = 1;
                        ctx.fillStyle = '#604030';
                        ctx.fillRect(fx - 3, fy - 2, 6, 4);
                    }
                    ctx.restore();
                }
            }
            // R409: ground shadow ellipse while airborne so the depth
            // reads — the higher you jump, the more dim/spread the shadow.
            if (airY > 0) {
                const shadowAlpha = Math.max(0.15, 0.45 - airY / 60);
                ctx.save();
                ctx.globalAlpha = shadowAlpha;
                ctx.fillStyle = '#000';
                ctx.beginPath();
                ctx.ellipse(
                    Math.round(drawX + dw / 2),
                    Math.round(p.y + dh - 2),
                    Math.max(4, dw / 2 - airY / 8),
                    2 + airY / 30,
                    0, 0, Math.PI * 2,
                );
                ctx.fill();
                ctx.restore();
            }
            // R418: rage overlay — flashing red halo + additive glow
            if (p.rageFrames > 0) {
                const tail = Math.min(1, p.rageFrames / 45);
                const phase = (performance.now() * 0.025) | 0;
                const flashCol = (phase % 2 === 0) ? '#ff2020' : '#ffffff';
                ctx.save();
                ctx.globalAlpha = 0.45 * tail;
                ctx.fillStyle = flashCol;
                ctx.fillRect(drawX, drawY, dw, dh);
                ctx.restore();
                ctx.save();
                ctx.globalCompositeOperation = 'lighter';
                ctx.globalAlpha = (0.3 + 0.2 * Math.sin(performance.now() * 0.02)) * tail;
                ctx.fillStyle = '#ff4020';
                ctx.beginPath();
                ctx.arc(drawX + dw / 2, drawY + dh / 2, dh * 0.95, 0, Math.PI * 2);
                ctx.fill();
                ctx.restore();
            }
        } else {
            ctx.fillStyle = '#80889a';
            ctx.fillRect(drawX, drawY, p.w, p.h);
        }
    }

    // R707: downed duo players leave a pulsing soul marker (mirrors the
    // platformer's R700 marker) so the partner knows where to stand for
    // the touch-revive. Green while the boost is active.
    _drawDuoSouls(ctx) {
        for (const pl of this.players) {
            if (!(pl._duoDownT > 0)) continue;
            const mx = Math.round(pl.x + pl.w / 2 - this.scroll);
            const my = Math.round(pl.y + pl.h / 2 - (pl.airY || 0));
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

    _drawEnemy(e) {
        const ctx = this.ctx;
        // R522: dying-enemy death animation — runs for 40 frames after
        // the kill. Tilts the sprite over to its facing direction, drops
        // it ~16px on a quadratic fall, fades alpha to 0.
        // Wraps the whole _drawEnemy body via ctx.save/restore.
        const dying = (!e.alive && e.deathT != null);
        if (dying) {
            const dT = Math.min(40, e.deathT) / 40;
            const tp = this._nearestPlayer(e.x + e.w / 2, e.y + e.h / 2);
            const facing = (tp.x + tp.w / 2) > (e.x + e.w / 2) ? 1 : -1;
            const fallY = dT * dT * 16;       // quadratic ease-in fall
            const tilt = facing * dT * 1.2;   // ~70° tilt over animation
            const alpha = 1 - dT * 0.85;       // 1.0 → 0.15
            ctx.save();
            ctx.globalAlpha = alpha;
            // Rotate around hitbox bottom-center so they pivot like falling
            const pivotX = e.x - this.scroll + (e.w * 0.5);
            const pivotY = e.y + (e.h * 0.95);
            ctx.translate(pivotX, pivotY + fallY);
            ctx.rotate(tilt);
            ctx.translate(-pivotX, -pivotY);
        }
        let baseKey = {
            scavenger:   this.spriteKeys.scavenger   || 'scavenger',
            drone:       this.spriteKeys.drone       || 'drone',
            helicopter:  this.spriteKeys.helicopter  || 'helicopter',
            brawler:     this.spriteKeys.brawler     || 'brawler',
        }[e.type];
        // R386: phase-specific sprite override for the MECHA-GATES boss.
        // Phase 1 = boss_mecha_gates (sci-fi mech), phase 2 = boss_GATES
        // (Bill Gates with chair) so the "mech ejects and the pilot
        // fights on foot" beat actually READS visually — was just a
        // smaller scaled brawler before, which didn't sell the story.
        if (e.isMechaPhase1 && sprites.has('boss_mecha_gates')) {
            baseKey = 'boss_mecha_gates';
        } else if (e.isMechaPhase2 && sprites.has('boss_GATES')) {
            baseKey = 'boss_GATES';
        }
        // R366: walk-cycle frame selection. Each painted sprite has
        // multi-frame variants <key>_1, <key>_2, (<key>_3). We cycle
        // based on _animT for walk and override to the attack-pose
        // frame when the enemy is winding up to swing.
        // Scavenger: 3 walk frames at 8f each → 24f loop
        // Drone: 2 hover frames at 10f each → 20f loop
        // Brawler: walk = frames 1+2 (12f each), attack = frame 3
        // Boss mech (uses boss_mecha_gates_*): same as brawler scheme.
        // R382: was incrementing _animT twice per frame (here + line below)
        // which double-paced everything. Single increment now.
        e._animT = (e._animT || 0) + 1;
        let frameKey = baseKey;
        // R390: attack-tell frame now applies to ALL enemies that have
        // a _3 sprite, not just bosses. User has flagged repeatedly
        // that enemies "just bounce" — they DO swap frames mid-attack
        // but only if isBoss=true. Regular brawlers/scavengers/drones
        // never showed their attack pose. Now they do during the
        // attack-windup window (last 14f before the swing/shot fires).
        const attackTell = e.attackCD > 0 && e.attackCD < 14;
        if (e.type === 'scavenger') {
            if (attackTell && sprites.has(`${baseKey}_3`)) {
                frameKey = `${baseKey}_3`;
            } else {
                const f = Math.floor(e._animT / 8) % 3 + 1;
                if (sprites.has(`${baseKey}_${f}`)) frameKey = `${baseKey}_${f}`;
            }
        } else if (e.type === 'drone') {
            const f = Math.floor(e._animT / 10) % 2 + 1;
            if (sprites.has(`${baseKey}_${f}`)) frameKey = `${baseKey}_${f}`;
        } else if (e.type === 'brawler') {
            if (attackTell && sprites.has(`${baseKey}_3`)) {
                frameKey = `${baseKey}_3`;
            } else {
                const f = Math.floor(e._animT / 12) % 2 + 1;
                if (sprites.has(`${baseKey}_${f}`)) frameKey = `${baseKey}_${f}`;
            }
        }
        const img = sprites.images.get(frameKey);
        const scale = depthScale(e.y);
        // Per-type animation:
        //   scavenger / brawler — walk-bob (squash y on stride beats)
        //   drone — fast hover wobble
        //   helicopter — hover-bob (already has rotor blur from boss path)
        let bobY = 0;
        let squashX = 1;
        let squashY = 1;
        if (e.type === 'scavenger' || e.type === 'brawler') {
            // R365: stronger walk-cycle. User said enemies "lack
            // animation, jump like one sprite". Bigger bob + clearer
            // stride beats + actual side-to-side body sway.
            const stride = (e._animT * 0.22);
            bobY = Math.sin(stride * 2) * (3 * scale);
            // Body sway — sine offset on x for hip motion
            e._strideOffX = Math.sin(stride) * (1.5 * scale);
            // Hard plant: deeper squash on each foot-fall
            const plantPhase = Math.sin(stride * 2);
            const plant = plantPhase > 0.7 ? (plantPhase - 0.7) / 0.3 * 0.12 : 0;
            squashX = 1 + plant;
            squashY = 1 - plant;
            // Tilt forward slightly while moving — sells momentum
            e._tilt = e.vx ? Math.sign(e.vx) * 0.08 : 0;
        } else if (e.type === 'drone') {
            bobY = Math.sin(e._animT * 0.32) * (3.5 * scale);
            e._strideOffX = Math.sin(e._animT * 0.18) * (1.5 * scale);
        } else if (e.type === 'helicopter') {
            bobY = Math.sin(e._animT * 0.10) * (3 * scale);
        }
        // R390: attack-windup tell — squash + shift before they swing.
        // Was boss-only; non-boss enemies now also rear back so the
        // player can read the incoming attack and react.
        if (e.attackCD <= 8 && e.attackCD > 0) {
            const tele = (8 - e.attackCD) / 8;
            const intensity = e.isBoss ? 0.10 : 0.06;
            squashY = 1 - tele * intensity;
            squashX = 1 + tele * intensity;
            bobY -= tele * (e.isBoss ? 2 : 1);
        }
        // R366: paint sprite at its NATIVE aspect ratio scaled to the
        // hitbox height. Drone is painted ~91x36 (wide), brawler ~30x56
        // (tall) — if we stretched both into their hitbox rects the art
        // would distort. Anchor at hitbox bottom-center so the painted
        // feet/skids land on the ground line. Hitbox dims (e.w / e.h)
        // continue to drive collision; only the *visual* uses native AR.
        const tp = this._nearestPlayer(e.x + e.w / 2, e.y + e.h / 2);
        const facing = (tp.x + tp.w / 2) > (e.x + e.w / 2) ? 1 : -1;
        const hitboxH = e.h * scale;
        // dw/dh default to hitbox dims (used by HP bar + procedural
        // fallback). Painted-image branch overrides them to native AR.
        let dw = e.w * scale * squashX;
        let dh = hitboxH * squashY;
        let dx, dy;
        if (img) {
            ctx.imageSmoothingEnabled = false;
            // R382: helicopter is painted as a 240×128 Contra-3-style
            // Hind. If we scaled it by the tiny 30px hitbox we'd shrink
            // it back to NES-scale. Override: helicopters draw at ~3.5×
            // the hitbox height (≈105px tall on the 224-internal canvas)
            // so they read as proper menacing attack choppers.
            const heightMult = (e.type === 'helicopter') ? 3.5 : 1.0;
            const drawScale = (hitboxH / img.height) * squashY * heightMult;
            dh = img.height * drawScale;
            dw = img.width * drawScale * (squashX / squashY);
            // Anchor: bottom-center of hitbox = bottom-center of sprite.
            // R382: apply the computed _strideOffX so the hip actually
            // sways with the walk cycle (previously written-and-ignored).
            const strideOffX = e._strideOffX || 0;
            const cx = e.x - this.scroll + (e.w * scale) / 2 + strideOffX;
            dx = Math.round(cx - dw / 2);
            dy = Math.round(e.y + hitboxH - dh + bobY);
            // R382: apply _tilt as a rotation around the sprite's feet so
            // walking brawlers lean into their stride direction.
            const tilt = e._tilt || 0;
            const needsTransform = facing < 0 || tilt !== 0;
            if (needsTransform) {
                ctx.save();
                if (tilt !== 0) {
                    const pivotX = dx + dw / 2;
                    const pivotY = dy + dh;
                    ctx.translate(pivotX, pivotY);
                    ctx.rotate(tilt);
                    ctx.translate(-pivotX, -pivotY);
                }
                if (facing < 0) {
                    ctx.translate(dx + dw, dy);
                    ctx.scale(-1, 1);
                    ctx.drawImage(img, 0, 0, img.width, img.height, 0, 0, dw, dh);
                } else {
                    ctx.drawImage(img, 0, 0, img.width, img.height, dx, dy, dw, dh);
                }
                ctx.restore();
            } else {
                ctx.drawImage(img, 0, 0, img.width, img.height, dx, dy, dw, dh);
            }
            // R516: procedural rotor blur for the beat-em-up helicopter.
            // The Contra-3 Hind painting has a static rotor; without this
            // the chopper reads as floating decoration, not a live threat.
            // Two crossing blade smears + a faint disc.
            if (e.type === 'helicopter') {
                const rotorY = dy + 6;
                const rotorCX = dx + dw / 2;
                const bladeW = dw * 0.78;
                ctx.save();
                ctx.globalAlpha = 0.30;
                ctx.fillStyle = '#0a0a0a';
                ctx.beginPath();
                ctx.ellipse(rotorCX, rotorY, bladeW / 2, 3.5, 0, 0, Math.PI * 2);
                ctx.fill();
                ctx.globalAlpha = 0.65;
                ctx.fillStyle = '#1a1a1a';
                const t1 = Math.sin(this.t * 0.6);
                const t2 = Math.sin(this.t * 0.6 + Math.PI);
                ctx.fillRect(rotorCX + t1 * bladeW * 0.35 - bladeW / 2, rotorY - 1, bladeW, 2);
                ctx.fillRect(rotorCX + t2 * bladeW * 0.35 - bladeW / 2, rotorY - 1, bladeW, 2);
                ctx.restore();
            }
            // R361: boss aggro pulse — boss flickers a red multiply tint
            // every ~30 frames while alive. Sells the menace.
            if (e.isBoss && (e._animT & 31) < 6) {
                ctx.save();
                ctx.globalCompositeOperation = 'multiply';
                ctx.globalAlpha = 0.25;
                ctx.fillStyle = '#ff3040';
                ctx.fillRect(dx, dy, dw, dh);
                ctx.restore();
            }
            if (e.hitFlash > 0 && e.hitFlash % 2 === 0) {
                ctx.save();
                ctx.globalCompositeOperation = 'lighter';
                ctx.globalAlpha = 0.65;
                if (facing < 0) {
                    ctx.translate(dx + dw, dy);
                    ctx.scale(-1, 1);
                    ctx.drawImage(img, 0, 0, img.width, img.height, 0, 0, dw, dh);
                } else {
                    ctx.drawImage(img, 0, 0, img.width, img.height, dx, dy, dw, dh);
                }
                ctx.restore();
            }
        } else {
            ctx.fillStyle = e.type === 'helicopter' ? '#5a6a4a' : '#604030';
            ctx.fillRect(e.x - this.scroll, e.y, dw, dh);
        }
        // Mini HP bar above enemy if damaged (skip for dying enemies)
        if (!dying && e.hp < e.maxHp) {
            const bw = Math.round(dw);
            const fillW = Math.round((e.hp / e.maxHp) * bw);
            const hbX = e.x - this.scroll;
            ctx.fillStyle = '#2a0a14';
            ctx.fillRect(hbX, e.y - 4, bw, 2);
            ctx.fillStyle = '#ff5040';
            ctx.fillRect(hbX, e.y - 4, fillW, 2);
        }
        // R522: close the death-animation transform context
        if (dying) ctx.restore();
    }

    _drawHUD() {
        const ctx = this.ctx;
        // R313: bezeled HP cells with low-HP pulse, matching the FPS arena.
        const lowHp = this.player.hp <= 2;
        const pulse = lowHp && ((this.t >> 3) & 1) === 0;
        // R690: cell count follows maxHp (difficulty scales it 4/6/12)
        const cells = this.player.maxHp;
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        ctx.fillRect(4, 4, 8 + cells * 8, 10);
        ctx.fillStyle = 'rgba(255, 200, 100, 0.55)';
        ctx.fillRect(4, 4, 8 + cells * 8, 1);
        ctx.fillStyle = 'rgba(0,0,0,0.85)';
        ctx.fillRect(4, 13, 8 + cells * 8, 1);
        for (let i = 0; i < cells; i++) {
            const hot = i < this.player.hp;
            if (hot) {
                ctx.fillStyle = lowHp ? (pulse ? '#ffe070' : '#ff4040') : '#ff4040';
            } else {
                ctx.fillStyle = '#3a1018';
            }
            ctx.fillRect(6 + i * 8, 6, 6, 6);
            if (hot) {
                ctx.fillStyle = 'rgba(255,255,255,0.45)';
                ctx.fillRect(6 + i * 8, 6, 6, 1);
            }
        }
        // Lives bezel — duo draws the shared pool (game.sharedLives),
        // solo keeps the engine-local per-player count.
        const livesN = this.duo
            ? Math.max(0, this.game?.sharedLives ?? 0)
            : Math.max(0, this.player.lives);
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        ctx.fillRect(4, 18, 18, 8);
        drawText(ctx, 'x' + livesN, 6, 20, '#ffcc80', 1, 'left');
        // R519: melee-mode debris counter — small icon + count, right of
        // the lives bezel. Tells the player a throw is available and
        // how many they have left. Hidden when meleeMode is off.
        if (this.meleeMode) {
            const dx = 26, dy = 18;
            // The name of the button that throws, however it is bound or played
            const key = actionPrompt('grenade', { compact: true }), keyW = textWidth(key);
            ctx.fillStyle = 'rgba(0,0,0,0.55)';
            ctx.fillRect(dx, dy, 21 + keyW, 8);
            // Tiny chair/rubble icon
            const isChair = !!(this.data.bgKey?.includes('boardroom') || this.data.bgKey?.includes('hq'));
            ctx.fillStyle = isChair ? '#5a3a20' : '#605040';
            ctx.fillRect(dx + 2, dy + 3, 5, 3);
            if (isChair) {
                ctx.fillRect(dx + 2, dy + 1, 1, 3); // backrest
            }
            drawText(ctx, key, dx + 10, dy + 2, '#a890b0', 1, 'left');
            drawText(ctx, 'x' + this.player.debrisAmmo, dx + 11 + keyW, dy + 2, '#ffcc80', 1, 'left');
            // R707: P2's debris count extends the same row in duo.
            if (this.duo && this.players[1]) {
                const x2 = dx + 23 + keyW;
                ctx.fillStyle = 'rgba(0,0,0,0.55)';
                ctx.fillRect(x2, dy, 30, 8);
                drawText(ctx, 'P2', x2 + 2, dy + 2, '#80c0ff', 1, 'left');
                drawText(ctx, 'x' + this.players[1].debrisAmmo, x2 + 16, dy + 2, '#ffcc80', 1, 'left');
            }
        }
        // R707: duo status lines — P2 under the wave bezel (right), P1's
        // down countdown under the left bezels. Mirrors the platformer's
        // R698 corner HUD colors.
        if (this.duo && this.players[1]) {
            const p1 = this.players[0], p2 = this.players[1];
            if (p2._duoDownT == null) {
                drawText(ctx, `P2 HP ${p2.hp}`, GAME.W - 6, 18, '#80c0ff', 1, 'right');
            } else {
                const txt = p2._duoDownT > 0 ? `P2 IN ${Math.ceil(p2._duoDownT / 60)}s` : 'P2 DOWN';
                drawText(ctx, txt, GAME.W - 6, 18,
                         p2._duoReviveBoost ? '#7cf49a' : '#ff6080', 1, 'right');
            }
            if (p1._duoDownT != null) {
                const txt = p1._duoDownT > 0 ? `P1 IN ${Math.ceil(p1._duoDownT / 60)}s` : 'P1 DOWN';
                drawText(ctx, txt, 6, 28,
                         p1._duoReviveBoost ? '#7cf49a' : '#ff6080', 1, 'left');
            }
        }
        // Wave counter bezel
        const total = this.data.waves?.length || 1;
        const waveTxt = 'WAVE ' + Math.min(this.waveIdx + 1, total) + ' / ' + total;
        const waveBezelW = 52;
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        ctx.fillRect(GAME.W - waveBezelW - 2, 4, waveBezelW, 10);
        ctx.fillStyle = 'rgba(255, 200, 100, 0.45)';
        ctx.fillRect(GAME.W - waveBezelW - 2, 4, waveBezelW, 1);
        drawText(ctx, waveTxt, GAME.W - 6, 6, '#ffcc80', 1, 'right');

        // R337: boss HP bar at the bottom of the screen + name banner.
        // Mirrors the platformer boss HUD pattern (src/hud.js ~line 482).
        const boss = this._boss && this._boss.alive ? this._boss : null;
        if (boss) {
            const bx = 30, by = GAME.H - 18, bw = GAME.W - 60, bh = 6;
            ctx.fillStyle = 'rgba(0,0,0,0.8)';
            ctx.fillRect(bx - 2, by - 8, bw + 4, bh + 12);
            drawText(ctx, boss.name || 'BOSS', GAME.W / 2, by - 7, '#ff5050', 1, 'center');
            const bp = boss.hp / boss.maxHp;
            ctx.fillStyle = '#1a0810';
            ctx.fillRect(bx, by, bw, bh);
            let barColor;
            if (bp > 0.75) barColor = '#7a1018';
            else if (bp > 0.25) barColor = '#c01a28';
            else barColor = (Math.sin(this.t * 0.2) > 0) ? '#ff5050' : '#ff9030';
            ctx.fillStyle = barColor;
            ctx.fillRect(bx, by, Math.max(0, Math.floor(bw * bp)), bh);
            ctx.fillStyle = '#fff';
            ctx.fillRect(bx, by, bw, 1);
        }
    }
}

// Per-enemy stats — easy to tune in one place.
// R728: tuned with every attack landing for the first time. attackEvery is the
// ticks between attacks. All blows cost one heart: two at a time took six hearts
// to zero without ever stopping on the last one, which is what sets off RAGE.
const ENEMY_STATS = {
    // R361: ~75% bigger to match the new player size + read as SNES-scale
    // characters instead of NES-scale icons.
    scavenger: {
        w: 28, h: 40, hp: 3, speed: 0.7,
        attackRange: 22, fireRange: 28, attackEvery: 60, damage: 1, score: 150,
    },
    drone: {
        w: 32, h: 26, hp: 4, speed: 0.6,
        attackRange: 70, fireRange: 110, attackEvery: 140, damage: 1, score: 250,
    },
    helicopter: {
        w: 46, h: 30, hp: 6, speed: 0.9,
        attackRange: 110, fireRange: 150, attackEvery: 140, damage: 1, score: 400,
    },
    brawler: {
        w: 36, h: 46, hp: 10, speed: 0.5,
        attackRange: 24, fireRange: 30, attackEvery: 100, damage: 1, score: 800,
    },
};
