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
import { sprites, loopOf } from './sprites.js';
import { drawText, drawTextOutlined, textWidth } from './pixelfont.js';
import { particles } from './particles.js';
import { rageBark } from './player.js';
import { callHim } from './heroes.js';
import { drawBossBar, drawDangerFace, drawHearts, drawHudIcon, drawLives, weaponIcon } from './hud.js';
import { drawHurtEdge } from './combat_cues.js';
import { hitLight } from './enemies.js';
import { options, DIFFICULTY_MULTS, difficultyMults } from './options.js';
import { relicDamage, relicHurt, relicSpeed, relicWait } from './relics.js';
import { actionPrompt } from './control_prompts.js';
import { compose, playerFrameData } from './r720-player-art.js';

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
// R729: which picture shows which move, for both heroes. Side views facing right,
// feet on the bottom row. The new ground set (r729_<who>_idle, r729_<who>_run_1
// to 6) is used as soon as it exists; until then the poses given with each hero
// stand in for it. "Gun" is for the stage where his gun is not jammed.
const moves = (who, ground) => ({
    // R729 painted these two anew for Clippy only.
    newIdle:    who === 'clippy' && ['r729_clippy_idle'],
    newRun:     who === 'clippy' && [1, 2, 3, 4, 5, 6].map(n => `r729_clippy_run_${n}`),
    rise:       [`r720_${who}_jump_rise`],
    fall:       [`r720_${who}_jump_fall`],
    jab:        [`r722_${who}_backdash_1`],
    cross:      [`r722_${who}_backdash_4`],
    hook:       [2, 3, 3, 4].map(n => `r722_${who}_dash_attack_${n}`),
    roundhouse: [2, 3, 3, 2].map(n => `r722_${who}_backdash_${n}`),
    jumpkick:   [`r722_${who}_backdash_3`],
    hurt:       [`r725_${who}_hurt_recoil`, `r725_${who}_hurt_brace`],
    down:       [`r725_${who}_death_buckle`, `r725_${who}_death_collapse`, `r725_${who}_death_settled`],
    ...ground,
});
const POSES = {
    clippy: moves('clippy', {
        idle: ['r725_clippy_hurt_recover'], run: ['r725_clippy_pounce_vault', 'r725_clippy_hurt_recover'],
        idleGun: ['r722_clippy_backdash_4'], runGun: ['r722_clippy_backdash_1', 'r722_clippy_backdash_4'],
    }),
    bonzi: moves('bonzi', {
        // without a gun his fists are up
        idle: ['r725_bonzi_hurt_recover'], run: [1, 2, 3, 2].map(n => `r720_bonzi_walk_${n}`),
        idleGun: ['r720_bonzi_idle'], runGun: [1, 2, 3, 2].map(n => `r720_bonzi_walk_${n}`),
    }),
};
const HERO_TALL = 40;       // both stand this high; the r725 pictures are painted a little larger
const HURT_T = 20;          // ticks the picture of being hit shows
const DOWN_T = 110;         // how long the beaten lie on the street, the last 24 blinking

// How far inside the screen edge an enemy walks before it stops to attack: the
// player's own centre can only get within 22px of the edge.
const EDGE_ROOM = 34;
// Ticks an attacker rears back before the first blow or shot: half a second, so
// a new player can see it coming and step away.
const WINDUP = 34;

// A reduced copy has soft edges; make every pixel solid or clear again, once.
const hard = new WeakSet();
function hardEdged(name) {
    const c = sprites.images.get(name);
    if (c?.getContext && !hard.has(c)) {
        const g = c.getContext('2d'), d = g.getImageData(0, 0, c.width, c.height);
        for (let i = 3; i < d.data.length; i += 4) d.data[i] = d.data[i] < 128 ? 0 : 255;
        g.putImageData(d, 0, 0);
        hard.add(c);
    }
    return name;
}

// Depth-scale: how much of a body counts for a shot up the street. (R729: the
// pictures themselves are all drawn at the size they are painted.)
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
    get bgImg() { return sprites.images.get(loopOf(this.data.bgKey)) || null; }
    get bgImgDark() { return sprites.images.get(loopOf(this.data.bgKey + '_dark')) || null; }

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

        // Open sky: its fires flicker over the upper half of the street
        this._outdoors = /apocalypse/.test(stageData.bgKey || '');
        this._lightningT = 0;
        this._lightningCooldown = 240 + (Math.random() * 360) | 0;

        // Boot first wave
        this._spawnWave(0);
    }

    // R707: player factory — one shape for solo P1 and duo P1/P2.
    _makePlayer(pIdx) {
        return {
            pIdx,
            // Looks and voice go by who it is, keys and points by pIdx.
            character: pIdx === 1 ? 'bonzi' : this.game?.hero || 'clippy',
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

    // ==== sound ====
    // From where on the street it comes: the side of the picture he is on, softer towards
    // the edge and beyond it.
    _heard(name, who, gain = 1) { audio.sfxFrom(name, who.x + who.w / 2, gain); }

    // In duo the second fighter is the gorilla: other feet, another voice.
    _isBonzi(p) { return p.character === 'bonzi'; }

    // R307 / R361 — ambient layer helpers
    _tickAmbience() {
        if (!this._outdoors) return;        // no storm in a closed room
        if (this.t % 7 === 0) audio.sfx('fireLoop');
        this._lightningCooldown--;
        if (this._lightningCooldown <= 0) {
            this._lightningT = 18;
            this._lightningCooldown = 280 + (Math.random() * 400) | 0;
            this._thunderT ||= 350;
        }
        if (this._lightningT > 0) this._lightningT--;
        // Most of a second after the flash, and then not again for five.
        if (this._thunderT > 0 && --this._thunderT === 300) audio.sfx('thunderRoll');
    }

    _drawLightning(ctx) {
        if (this._lightningT <= 0 || options.get('reducedMotion')) return;
        let a;
        if (this._lightningT > 14) a = (18 - this._lightningT) / 4;
        else a = this._lightningT / 14;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = Math.max(0, Math.min(1, a));
        // It lights the sky and fades out above the street.
        if (!this._skyLight) {
            this._skyLight = ctx.createLinearGradient(0, 0, 0, STREET_TOP);
            this._skyLight.addColorStop(0, 'rgba(255,224,176,0.22)');
            this._skyLight.addColorStop(1, 'rgba(255,224,176,0)');
        }
        ctx.fillStyle = this._skyLight;
        ctx.fillRect(0, 0, GAME.W, STREET_TOP);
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
        // One of the men shouts from the side they come from; a boss has a signal of his own.
        // Not here: the first wave is placed before its stage is on the screen.
        const man = !wave.spawns.some(s => s.isBoss) && wave.spawns.find(s => s.type === 'scavenger' || s.type === 'brawler');
        this._shout = man ? { t: 12, side: man.side } : null;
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
            // How he sounds: a machine, or the man in the suit with his burning chair
            steel: type === 'drone' || type === 'helicopter' || isMechaPhase1,
            suit: type === 'brawler' && this.spriteKeys.brawler === 'r729_ballmer',
        };
        this.enemies.push(e);
        if (isBoss) {
            this._boss = e;
            // R567j: boss approach telegraph — fire the bossSpotted sting +
            // start the nameplate countdown. Same pattern as the turret-stage
            // CRTRON intro (R567i). Reads as a real "BOSS APPROACHING" beat
            // instead of a silent enemy spawn.
            audio.sfx?.('bossSpotted');
            audio.setMusicIntensity?.('high');      // the music steps back, as in every other boss fight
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
        audio.look(this.scroll);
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
                if (p._struck) { p._struck = false; this.game.camera.shake?.(3); }      // its thunder: ambient_props.js
            }
        }
        // A beaten hero: his body reaches the street, and alone he is back a moment later.
        for (const p of this.players) {
            if (!(p._fallT > 0)) continue;
            p._fallT--;
            if (p._fallT === 44 && !this._isBonzi(p)) audio.sfxFrom('bodyFall', p._fallX);      // his last cry ends on that
            if (p._fallT === 0 && !this.duo && p.lives >= 0) audio.sfx('respawn');
        }
        if (this.phase === 'clear') {
            this.clearT++;
            this._tickAftermath();
            // With the title, as on the platform stages
            if (this.clearT === 60) audio.sfx(this._boss ? 'bossDefeated' : 'stageClear');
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
        if (this._shout && --this._shout.t <= 0) {
            audio.sfxFrom('waveShout', this.scroll + (this._shout.side === 'left' ? 0 : GAME.W));
            this._shout = null;
        }
        this._tickPickups();
        this._tickBullets();
        this._tickEnemies();
        this._tickEnemyBullets();
        this._tickCamera();
        // Wave-clear check — advance when all enemies dead.
        if (this.waveSpawned && this._waveCleared()) {
            this.waveSpawned = false;
            this.waveIdx++;
            if (this.waveIdx >= (this.data.waves?.length || 0)) {
                this.phase = 'clear';
                this.clearT = 0;
                audio.setMusicIntensity?.('normal');
                // R706: roll this clear into runStats/achievements. The
                // engine routes straight to STAGE_CARD (never through
                // _onStageClear), so stages 7/20/22 were never credited —
                // MECHA TRILOGY / THE LAST CLIPPY could not unlock.
                if (this.game) this.game._creditStageClear?.();
                // What was in the air goes with the last of them
                this.enemyBullets.length = 0;
                // R516: melee stage — a new gun drops in front of whoever is left
                if (this.meleeMode) {
                    const p = this._nearestPlayer(this.scroll + GAME.W / 2,
                                                  (STREET_TOP + STREET_BOTTOM) / 2);
                    const side = p.x + p.w / 2 - this.scroll > GAME.W - 60 ? -1 : p.x - this.scroll < 40 ? 1 : p.facing;
                    this._meleeGunPickup = { x: p.x + p.w / 2 + side * 30, y: p.y + p.h, pIdx: p.pIdx };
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

    // The fight is won, the picture runs on: the last of them finishes falling, a
    // jump lands, and he picks up the new gun that dropped at his feet.
    _tickAftermath() {
        this._tickBullets();
        for (const e of this.enemies) if (!e.alive) this._tickBeaten(e);
        for (const p of this.players) {
            p.vx = p.vy = 0;
            if (p._hurtT > 0) p._hurtT--;
            if (p.iframes > 0) p.iframes--;
            if (p.airY > 0) {
                p.airVy += 0.32;
                p.airY = Math.max(0, p.airY - p.airVy);
                if (!p.airY) { p.airVy = 0; this._landed(p); }
            }
        }
        const g = this._meleeGunPickup;
        if (g && this.clearT === 14) audio.sfxFrom('gunDrop', g.x);     // that is when it hits the ground
        if (g && this.clearT === 48) {
            this._meleeGunPickup = null;
            const p = this.players[g.pIdx];
            p._armed = true;
            particles.floatingText(Math.max(60, Math.min(GAME.W - 60, p.x + p.w / 2 - this.scroll)), p.y - 6,
                'BACK IN BUSINESS.', '#ffe070', 90, -0.15, 1);
            this._heard('pickup_mg', p);
        }
    }

    _landed(p) {
        if (this._isBonzi(p)) this._heard('gorillaLand', p, 0.6);
        else this._heard('land', p);
    }

    // R707: parameterized on (player, input source) so duo ticks P1 on
    // input and P2 on input2 through the exact same body.
    _tickPlayer(p, src = input) {
        const ax = src.axis();
        const late = p._latePress;       // pressed while the street was frozen
        p._latePress = null;
        const pressed = a => src.isPressed(a) || !!late?.has(a);
        // R418: rage tick + 1.5× movement boost
        if (p.rageFrames > 0 && --p.rageFrames === 0 && !this._isBonzi(p)) audio.sfx('rageEnd');       // he can be hurt again
        const rageMul = (p.rageFrames > 0 ? 1.5 : 1) * relicSpeed(p);
        p.vx = ax.x * PLAYER_SPEED_X * rageMul;
        // R409: depth-axis (y) movement only when grounded — once you
        // jump you commit to your current depth row until landing.
        p.vy = (p.airY <= 0) ? ax.y * PLAYER_SPEED_Y * rageMul : 0;
        const x0 = p.x, y0 = p.y;
        p.x += p.vx;
        p.y += p.vy;
        // R409: jump physics. Z = jump (matches global keymap).
        // Initial impulse -4.4 gives ~26px peak rise at gravity 0.32.
        if (p.airY <= 0 && pressed('jump')) {
            p.airVy = -4.4;
            p.airY = 0.01;   // unstick from ground so airborne checks pass
            this._heard(this._isBonzi(p) ? 'stepWood' : 'jump', p);     // the jump has Clippy's wire in it
        }
        if (p.airY > 0) {
            p.airVy += 0.32;
            p.airY -= p.airVy;   // higher airY = higher above ground
            if (p.airY <= 0) {
                p.airY = 0;
                p.airVy = 0;
                this._landed(p);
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
        // His steps, one for every 14 ticks in which he really gets on
        const walks = p.airY <= 0 && Math.abs(p.x - x0) + Math.abs(p.y - y0) > 0.3;
        p._stepT = walks ? (p._stepT || 0) + 1 : 0;
        if (p._stepT % 14 === 4) this._heard(this._isBonzi(p) ? 'stepWood' : this._outdoors ? 'step' : 'stepCarpet', p);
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
        if (Math.abs(ax.x) > 0.1 || Math.abs(ax.y) > 0.1) p.runFrame = (p.runFrame + 0.25) % 4;
        if (Math.abs(ax.x) > 0.1) p.facing = ax.x > 0 ? 1 : -1;
        if (p.iframes > 0) p.iframes--;
        if (p._hurtT > 0) p._hurtT--;
        if (p._aimT > 0) p._aimT--;
        if (p.shootCD > 0) p.shootCD--;
        // R516: in melee mode the SHOOT button punches/kicks instead of firing.
        // Press (not hold) to commit a discrete attack; rapid-fire builds combo.
        if (this.meleeMode) {
            if (p._punchComboT > 0) p._punchComboT--;
            else p._punchCombo = 0;
            if (pressed('shoot') && p.shootCD <= 0) {
                this._melee(p, src);
                p.shootCD = relicWait(p, 12);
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
                p.shootCD = relicWait(p, p.rageFrames > 0 ? Math.max(2, Math.floor(BULLET_FIRE_COOLDOWN / 2)) : BULLET_FIRE_COOLDOWN);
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
            _floor: p.y + p.h,    // where it would come down (only heard)
        });
        this._heard(isChair ? 'whiff' : 'grenadeThrow', p);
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
        let hitAny = false, onFlesh = false, onSteel = false;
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
            e.hp -= relicDamage(p, dmg);
            this._lightUp(e);
            e._sore = 14;
            // A punched grunt has to wind up again; brawlers and bosses do not
            // flinch, so they always get their swing in.
            if (e.type !== 'brawler') e.attackCD = Math.max(e.attackCD, WINDUP);
            e.vx = Math.sign(dx || p.facing) * knockback;
            e.vy = (kind === 'jumpkick') ? 1.2 : -0.6;
            this._meleeImpacts = this._meleeImpacts || [];
            this._meleeImpacts.push({ x: (px + ex) / 2 + p.facing * 6 - this.scroll, y: (py + ey) / 2, age: 0, color: hitColor });
            hitAny = true;
            if (e.steel) onSteel = true; else onFlesh = true;
            if (e.hp <= 0) {
                this._fell(e, Math.sign(dx) || p.facing);
                this._creditKill(e, p.pIdx);
            } else this._groan(e);
        }
        // Audio + hitstop
        const isHeavy = kind === 'hook' || kind === 'roundhouse', fist = px + p.facing * 14;
        if (hitAny) {
            // R566i: dedicated melee impact synths. Jab/cross use the meaty
            // `punch` thud; hook/roundhouse use the heavier `kick` (deeper
            // sub + bone-crack snap). Was reusing `hit`/`bossHit` which
            // were generic — heavy strikes now feel actually heavy.
            const ape = this._isBonzi(p);
            if (onFlesh) audio.sfxFrom(ape ? (isHeavy ? 'gorillaKick' : 'gorillaPunch') : isHeavy ? 'kick' : 'punch', fist);
            if (onSteel) audio.sfxFrom(isHeavy ? 'kickMetal' : 'punchMetal', fist);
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
            audio.sfxFrom('whiff', fist, isHeavy ? 1 : 0.8);
        }
    }

    // A man who is hit and stays up. The big ones take dozens of blows, so he has to draw
    // breath in between.
    _groan(e) {
        if (e.steel || this.t - (e._groanT ?? -99) < 45) return;
        e._groanT = this.t;
        this._heard(e.type === 'brawler' ? 'painBig' : 'painHuman', e);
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
        const b = {
            x: p.x + p.w / 2 + p.facing * 8,
            y: visY + p.h / 2 - 2,
            vx, vy,
            life: 60,
            _pIdx: p.pIdx || 0,   // R707: kill/score attribution
        };
        this.bullets.push(b);
        audio.sfx('mg');
        // The picture: which way the gun points, and the flash and the shot at its muzzle
        p._aim = vx === 0 ? 'up' : vy ? 'high' : 'forward';
        p._aimT = 10;
        const pic = this._heroPicture(this._heroPose(p), true, p._aim);
        if (pic?.muzzle) {
            const mx = (pic.muzzle[0] - pic.ax) * p.facing, my = visY + p.h - pic.foot + pic.muzzle[1];
            particles.muzzleFlashSprite(p.x + p.w / 2 + mx, my, vx, vy);
            b._x0 = p.x + p.w / 2;
            b._clear = vx ? Math.abs(mx) + 3 : 0;
            b._dy = vy ? 0 : my - b.y;
        }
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
            // Thrown and nobody hit: it lands on the floor
            if (b._debris && !b._landed && b.y > b._floor) {
                b._landed = true;
                audio.sfxFrom(b._isChair ? 'chairCrash' : 'rubbleHit', b.x, 0.6);
            }
            // Bullet vs enemy — use a band-test on y so the bullet only
            // hits enemies in the same "depth row" the player aimed at
            // (matches genre expectation: you can't shoot diagonally
            // through depth bands).
            for (const e of this.enemies) {
                if (!e.alive) continue;
                if (b.x >= e.x && b.x <= e.x + e.w &&
                    b.y >= e.y && b.y <= e.y + e.h) {
                    e.hp -= relicDamage(this.players[b._pIdx || 0] || this.player, b._damage || 1);
                    this._lightUp(e);
                    e._sore = 14;
                    this.bullets.splice(i, 1);
                    if (b._debris) this._heard(b._isChair ? 'chairCrash' : 'rubbleHit', e);
                    if (e.hp <= 0) {
                        this._fell(e, Math.sign(b.vx) || 1);
                        this._creditKill(e, b._pIdx);
                        // R420: boss kill → frame-skip hitstop + slow-mo
                        if (e.isBoss) {
                            this._hitStopFrames = Math.max(this._hitStopFrames || 0, 12);
                            this._slowMoFrames = Math.max(this._slowMoFrames || 0, 60);
                            this.game?.camera?.shake?.(8);
                        }
                    } else {
                        if (!b._debris) this._heard(e.steel ? 'bulletMetal' : 'hit', e);
                        // Whom the next two shots will kill only cries out when he dies
                        if (b._debris || e.hp > 2) this._groan(e);
                    }
                    break;
                }
            }
        }
    }

    // Points, combo and trophies for one beaten enemy, by shot, throw or fist.
    _creditKill(e, pIdx) {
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
        // R707: credit whoever did it (duo P2 fights too)
        const owner = this.players[pIdx || 0] || this.player;
        owner.score += base * multiplier;
        // R489: kill counter for achievements
        owner.kills = (owner.kills || 0) + 1;
        if (e.isBoss && this.duo && this.game?.coopStageStats) {
            this.game.coopStageStats.bossKillCharacter =
                (pIdx === 1) ? 'bonzi' : 'clippy';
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
            // Under fists, not bullets, and machines have no bones.
            if (multiplier >= 4 && this.meleeMode && !e.steel) this._heard('bone_crack', e);
        }
    }

    // Hit: one flash, then an even light for as long as more hits land (hitLight).
    _lightUp(e) {
        if (!(this.t - e._hitAt < 24)) e._flashAt = this.t;
        e._hitAt = this.t;
    }

    // Beaten: people fall away from the blow, machines blow up first.
    _fell(e, dir) {
        e.alive = false;
        e.deathT = 0;
        e.fallDir = dir;
        const x = e.x + e.w / 2, y = e.y + e.h / 2;
        if (e.type === 'drone') {
            this._explosion(x, y);
            this._heard('breakMachine', e);
        } else if (e.type === 'helicopter') {
            for (const d of [-34, 0, 30]) this._explosion(x + d, y + Math.abs(d) / 4 - 14);
            this._heard('chopperCrash', e);
        } else if (e.isMechaPhase1) {
            for (const [dx, dy] of [[0, -20], [-22, 6], [20, 14]]) this._explosion(x + dx, y + dy);
            this._heard('mechCollapse', e);
        } else this._heard(e.suit ? 'painHuman' : 'enemyDie', e);       // the suit is only beaten
    }

    // R522: the beaten only count how long they have been lying there; past DOWN_T
    // they leave the draw list (but stay in the array, the wave-cleared check uses
    // .alive). The helicopter and the mech go on blowing up while they come down.
    _tickBeaten(e) {
        if (e.deathT == null) return;
        const t = ++e.deathT;
        if ((e.type === 'helicopter' || e.isMechaPhase1) && t < 26 && t % 7 === 3) {
            this._explosion(e.x + e.w / 2 + (t * 13 % 50) - 25, this._footY(e) - 20 - (t * 7 % 45));
        }
        // As _drawBeaten shows it: the suit stumbles off, the others come down after their flight.
        if (e.suit && t === 14) this._heard('bossRun', e);
        if (!e.suit && !e.steel && t === 16) this._heard('land', e);
    }

    _tickEnemies() {
        for (const e of this.enemies) {
            if (!e.alive) { this._tickBeaten(e); continue; }
            if (e.hitFlash > 0) e.hitFlash--;
            if (e._sore > 0) e._sore--;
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
            // The mech's foot comes down when his walk goes back to its first picture (_enemyFrame)
            const stride = Math.floor((e._animT || 0) / 24);
            if (e.isMechaPhase1 && stride !== (e._stride ??= stride)) {
                e._stride = stride;
                if (Math.abs(e.x - e._wasX) + Math.abs(e.y - e._wasY) > 0.05) this._heard('mechStep', e);
            }
            // Attack
            if (e.attackCD > 0) e.attackCD--;
            // Coming into range starts a wind-up, so the rear-back pose is seen
            // before the first blow and stepping out in time avoids it.
            const inRange = onScreen && dist < e.fireRange;
            if (inRange && !e._inRange) e.attackCD = Math.max(e.attackCD, WINDUP);
            e._inRange = inRange;
            // R466: charge-tell — a brawler about to swing, or MECHA-GATES about
            // to fire, glows first. Two, not one: at one the glow has just gone
            // out. The volley clock runs by itself, or standing next to him
            // would stall it mid-tell.
            const mecha = e.isMechaPhase1 || e.isMechaPhase2;
            if (mecha && onScreen) {
                e._patternCD = (e._patternCD ?? 70) - 1;
                if (e._patternCD === WINDUP) this._heard(e.steel ? 'bossChargeTell' : 'humanWindup', e);
            }
            if ((mecha && e._patternCD <= WINDUP) ||
                (e.type === 'brawler' && inRange && e.attackCD <= WINDUP)) {
                e.hitFlash = Math.max(e.hitFlash, 2);
            }
            // A blow is heard before it lands: the burning chair as it goes up, an arm eight
            // ticks ahead, which its grunt and rush of air need to reach their loudest.
            if (inRange && e.suit && e.attackCD === WINDUP && !(this.t - e._swungT < 40)) {
                e._swungT = this.t;
                this._heard('chairSwing', e);
            } else if (inRange && !e.suit && e.fireRange <= 30 && e.attackCD === 8 && !(mecha && e._patternCD <= 8)) {
                this._heard(e.steel ? 'grenadeThrow' : e.type === 'brawler' ? 'bruteAttack' : 'enemyAttack', e);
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
                            _lift: 26,
                        });
                    }
                    this._heard('mechVolley', e);
                    // R414: villain bark — random phase-1 taunt
                    this._barkBoss(e, PHASE1_BARKS);
                }
                // R413: MECHA-GATES phase 2 (exposed pilot) — throws
                // his discs in an arc every 130 frames. Slower volley but
                // each disc is a heavier projectile.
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
                            big: true,                         // one of his discs
                            _lift: 12,
                        });
                    }
                    this._heard('boss_gates_fire', e);      // the same man, the same discs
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
                        this._heard('enemyShoot', e);
                    }
                }
            }
        }
        // Whatever hovers is heard for as long as it does. A loop has one voice, so of
        // several drones it is the one nearest to the middle of the picture.
        if (this.t % 7 === 0) for (const [type, loop] of [['helicopter', 'chopper'], ['drone', 'droneHum']]) {
            const off = (e) => Math.abs(e.x + e.w / 2 - this.scroll - GAME.W / 2);
            const near = this.enemies.filter(e => e.alive && e.type === type).sort((a, b) => off(a) - off(b))[0];
            if (near) this._heard(loop, near);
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
                    audio.sfxFrom('whizz', b.x);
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
                // The red light on the edge points at him (drawHurtEdge)
                this._lastHitAngle = Math.atan2(attacker.y + attacker.h / 2 - p.y - p.h / 2, attacker.x + attacker.w / 2 - p.x - p.w / 2);
                this._heard(attacker.suit ? 'chairCrash' : attacker.steel ? 'punchMetal' : 'punch', p, 0.7);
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
            this._heard('ricochet', p, 0.5);
            return;
        }
        dmg = relicHurt(p, dmg);
        p.hp -= dmg;
        p.iframes = 60;
        p._hurtT = HURT_T;
        // R706: report damage to the game's per-stage stats — the noDamage
        // medal + co-op TWO GHOSTS read stageStats.damageTaken, which no
        // engine wrote before (engine clears would have granted the medal
        // for free once R706 started crediting them).
        if (this.game) this.game.stageStats.damageTaken += dmg;
        this._heard(this._isBonzi(p) ? 'gorillaHurt' : 'playerHit', p);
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
        audio.sfxAt('powerup', 0.5);
        this._heard(this._isBonzi(p) ? 'bonziTagIn' : 'rageRoar', p);      // he drums on his chest
        // Floats are drawn with no camera here, so they need a screen position.
        const sx = p.x + p.w / 2 - this.scroll;
        particles.floatingText?.(sx, p.y - 12, 'RAGE!!', '#ff3030', 70, -0.35, 1.4);
        // R418b: bark so the player reads WHY they're invuln. Both rise together, so
        // neither is printed over the other.
        const bark = rageBark(p.character), half = textWidth(bark) / 2 + 4;
        particles.floatingText?.(Math.max(half, Math.min(GAME.W - half, sx)), p.y - 28, bark, '#ffe070', 150, -0.35, 1);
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
        const text = callHim(pool[(Math.random() * pool.length) | 0], this.game?.hero);
        const drawX = e.x - this.scroll + e.w / 2;
        const drawY = e.y - 6;
        particles.floatingText?.(drawX, drawY, text, '#ff8060', 60, -0.5, 1);
    }

    _onPlayerDeath() {
        this._leaveBody(this.player);
        audio.sfx('playerDeath');
        if (this._isBonzi(this.player)) this._heard('gorillaDie', this.player);
        this.player._fallT = 72;            // _drawBody lays him down after 28 to 30 ticks, see update()
        this.player._fallX = this._body.x;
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
        this.player._hurtT = 0;
        this.player.x = 24;
        this.player.y = (STREET_TOP + STREET_BOTTOM) / 2;
    }

    // Only a picture: he collapses where he was hit while the new life starts.
    _leaveBody(p) {
        this._body = { x: p.x + p.w / 2, y: p.y + p.h, facing: p.facing, t: 0,
                       poses: POSES[p.character].down };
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
        audio.sfx('playerDeath');
        if (this._isBonzi(p)) this._heard('gorillaDie', p);     // the fall of his body is in it
        else { p._fallT = 56; p._fallX = p.x + p.w / 2; }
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
            if (touching && (pl._duoDownT & 63) < 4) audio.sfxAt('heartbeat', 0.5);     // he is coming round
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

    // The painted fireball the platform stages use, with its sparks. x is a street
    // position, like everything particles.draw() gets.
    _explosion(x, y, color = '#ff8040') {
        particles.explosion(x, y, color, 24);
    }

    // ==== draw ====
    draw() {
        const ctx = this.ctx;
        // R331: parallax-scrolling bg. Bg moves at 0.5x scroll so it
        // reads as distant cityscape. Tile horizontally so we always
        // cover the screen even when scroll is large.
        ctx.imageSmoothingEnabled = false;
        // Each painting is reduced once to the height of the screen and laid down
        // pixel for pixel; shrinking it every frame turned it into sand. One that has
        // that height already was made to loop and is used as it is.
        const bg = this.bgImg, loops = bg?.height === GAME.H;
        const tall = GAME.H, wide = bg ? Math.round(bg.width * Math.max(GAME.W / bg.width, tall / bg.height)) : 0;
        const bgX = Math.round(this.scroll * 0.5);
        const lay = (img, y = 0) => {
            for (let x = -(bgX % wide); x < GAME.W; x += wide) ctx.drawImage(img, x, y);
        };
        let dark = 0;
        if (bg) {
            lay(loops ? bg : sprites.fitted(this.data.bgKey, wide, tall));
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
                dark = Math.min(0.65, 0.20 + slow * 0.20 + noise * 0.25);
                ctx.globalAlpha = dark;
                lay(loops ? this.bgImgDark : sprites.fitted(this.data.bgKey + '_dark', wide, tall));
                ctx.globalAlpha = 1;
            }
        } else {
            ctx.fillStyle = '#0a0612';
            ctx.fillRect(0, 0, GAME.W, GAME.H);
        }
        this.game._ambientProps?.drawFar?.(ctx, { viewX: this.scroll, viewY: 0 });
        // Under the open sky the fires flicker over the upper half, fading out
        // towards the street.
        if (this._outdoors) {
            if ((this.t % 4) === 0) this._flickerSeed = Math.random();
            const flick = 0.05 + (this._flickerSeed || 0.5) * 0.05;
            const glow = ctx.createLinearGradient(0, 60, 0, 130);
            glow.addColorStop(0, `rgba(255, 90, 30, ${flick})`);
            glow.addColorStop(1, 'rgba(255, 90, 30, 0)');
            ctx.fillStyle = glow;
            ctx.fillRect(0, 0, GAME.W, 130);
        }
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
            const w = img.width < 14 ? 18 : img.width;
            ctx.drawImage(img, kx - (w >> 1), top + 18 - w, w, w);
        }
        // Depth-sort by where they stand, so far ones draw first; the beaten lie
        // under everyone's feet.
        const drawList = this.enemies.filter(e => e.alive || e.deathT < DOWN_T).map(e => ({ e, y: this._footY(e) - (e.alive ? 0 : 6) }));
        // At the same depth a hero is in front: everyone who fights him stands there.
        // R707: a downed duo player lies on the street under his soul marker.
        for (const p of this.players) drawList.push({ p, y: p.y + p.h + (p._duoDownT == null ? 12 : -6) });
        if (this._body) drawList.push({ body: this._body, y: this._body.y - 6 });
        drawList.sort((a, b) => a.y - b.y);
        for (const d of drawList) {
            if (d.p) this._drawPlayer(d.p);
            else if (d.e) this._drawEnemy(d.e);
            else this._drawBody(d.body);
        }
        if (this.duo) this._drawDuoSouls(ctx);
        // The wreck at the front of the burning street is nearer than anyone can walk
        const front = wide && this.data.bgKey === 'bg_apocalypse_street' && sprites.images.get('r729_street_front');
        if (front) {
            lay(front, GAME.H - front.height);
            const frontDark = dark && sprites.images.get('r729_street_front_dark');
            if (frontDark) { ctx.globalAlpha = dark; lay(frontDark, GAME.H - front.height); ctx.globalAlpha = 1; }
            // but whoever plays can still make out his hero behind it.
            ctx.globalAlpha = 0.4;
            for (const p of this.players) if (p._shown) this._stamp(...p._shown);
            ctx.globalAlpha = 1;
        }
        // Shots and thrown things
        const round = sprites.images.get('proj_bullet_2');
        for (const b of this.bullets) {
            const dx = b.x - this.scroll;
            // R519: debris (thrown chair/rock) — bigger tumbling sprite
            if (b._debris) {
                const turn = Math.floor((b._rotation || 0) / (Math.PI / 4)) & 7;
                if (!b._isChair) { this._bit(turn, 1, dx, b.y); continue; }
                const img = sprites.images.get(`chair_${(turn & 3) + 1}`);
                if (img) ctx.drawImage(img, Math.round(dx - img.width / 2), Math.round(b.y - img.height / 2));
                continue;
            }
            // Not before it has left the barrel in his hands
            if (!round || (b.x - b._x0) * Math.sign(b.vx || 1) < (b._clear || 0)) continue;
            ctx.save();
            ctx.translate(Math.round(dx), Math.round(b.y + (b._dy || 0)));
            ctx.rotate(Math.atan2(b.vy, b.vx));
            ctx.drawImage(round, -4, -2);
            ctx.restore();
        }
        // Enemy shots: a red-rimmed ball, or the disc the pilot threw
        for (const b of this.enemyBullets) {
            // drawn from his hands, joining its true path within half a second
            const y = b.y - (b._lift || 0) * Math.max(0, 1 - (b._t = (b._t || 0) + 1) / 30);
            if (b.big) this._bit(4 + (b.life >> 2 & 3), 0, b.x - this.scroll, y);
            else this._bit(3, 0, b.x - this.scroll, y);
        }
        // R516: melee impact bursts + intro bark + pickup pulse
        this._drawMeleeFx();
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
            drawHurtEdge(ctx, this._lastHitAngle || 0, this._damageIndicatorT / 30);
        }
        // R469: HUD Clippy face — only during DANGER / RAGE, below the combo
        {
            const p = this.player;
            // R667: face-panel hurt jitter respects reduced-motion.
            const shake = (p.iframes > 30 && !options.get('reducedMotion')) ? ((Math.random() - 0.5) * 3) | 0 : 0;
            drawDangerFace(ctx, p, GAME.W - 32, 48, { shake });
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
            const bw = Math.max(120, textWidth(this._bossNameplateLabel || 'BOSS') + 14), bh = 24;
            const bx = Math.round((GAME.W - bw) / 2), by = 38 + npSlideY;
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
            // Not before the last of them has been seen to go down
            if (t > 45) {
                ctx.fillStyle = `rgba(0,0,0,${Math.min(0.7, (t - 45) * 0.035)})`;
                ctx.fillRect(0, 0, GAME.W, GAME.H);
            }
            if (t > 60) {
                const text = (this.game?.hero === 'bonzi' && this.data.bonziClearText) || this.data.clearText || 'STAGE CLEAR';
                // Too long for one line: broken in the middle
                const words = text.split(' '), half = Math.ceil(words.length / 2);
                const lines = textWidth(text) * 2 > GAME.W - 8 ? [words.slice(0, half).join(' '), words.slice(half).join(' ')] : [text];
                lines.forEach((l, i) => drawText(ctx, l, GAME.W / 2, GAME.H / 2 - 8 - (lines.length - 1 - i) * 18, '#ffe070', 2, 'center'));
                const hint = this.data.nextStage ? '...'
                    : `PRESS ${actionPrompt('shoot', { compact: true, scene: this.meleeMode ? 'beatPlay' : 'beatGun' })}`;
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
        // Impact bursts — the painted star, shrinking over 12f; heavy hits start bigger
        if (this._meleeImpacts && this._meleeImpacts.length) {
            for (let i = this._meleeImpacts.length - 1; i >= 0; i--) {
                const m = this._meleeImpacts[i];
                m.age++;
                if (m.age > 12) { this._meleeImpacts.splice(i, 1); continue; }
                const heavy = m.color === '#ff6060' || m.color === '#ff8060';
                this._bit(Math.min(2, Math.floor(m.age / 4) + (heavy ? 0 : 1)), 0, m.x, m.y);
                // Comic-style POW! text on heavy hits
                if (heavy && m.age < 8) {
                    drawTextOutlined(ctx, 'POW!', m.x, m.y - 12 - m.age, '#ffe070', '#a02020', 1, 'center');
                }
            }
        }
        // The new gun: it drops in, lies there with the halo of the medkits, and is his
        if (this._meleeGunPickup) {
            const g = this._meleeGunPickup, img = sprites.images.get('r729_brawl_bits');
            const gx = Math.round(g.x - this.scroll);
            const fall = Math.max(0, 14 - this.clearT) ** 2 * 0.6;
            const gy = Math.round(g.y - 9 - fall);
            const halo = ctx.createRadialGradient(gx, gy, 1, gx, gy, 20);
            halo.addColorStop(0, 'rgba(255,224,112,0.6)');
            halo.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = halo;
            ctx.fillRect(gx - 20, gy - 20, 40, 40);
            if (img) ctx.drawImage(img, 0, 48, 48, 24, gx - 24, gy - 12, 48, 24);
            drawTextOutlined(ctx, 'NEW MG', gx, gy - 21, '#ffe070', '#1a0a14', 1, 'center');
        }
        // Intro bark — delay 60f after stage start, show for 180f
        if (this._meleeIntroBark > 0) {
            this._meleeIntroBark--;
            return;
        }
        if (!this._meleeIntroShown) {
            this._meleeIntroShown = true;
            this._meleeBarkT = 180;
            audio.sfx?.('gunJam');
        }
        if (this._meleeBarkT > 0) {
            this._meleeBarkT--;
            const p = this.player;
            const drawX = p.x - this.scroll;
            const drawY = p.y - (p.airY || 0);
            const fade = this._meleeBarkT > 30 ? 1 : this._meleeBarkT / 30;
            ctx.save();
            ctx.globalAlpha = fade;
            // Speech bubble background: the intro "gun's jammed" line.
            const lines = ["GUN'S JAMMED.", "CLOBBERIN' TIME!"];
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
    }

    // One picture from the brawl's sheet of small things, its middle at (x, y).
    _bit(col, row, x, y) {
        const img = sprites.images.get('r729_brawl_bits');
        if (img) this.ctx.drawImage(img, col * 24, row * 24, 24, 24, Math.round(x) - 12, Math.round(y) - 12, 24, 24);
    }

    // The name of the picture for what a hero is doing right now.
    _heroPose(p) {
        const set = POSES[p.character];
        const at = (list, t) => list[Math.min(list.length - 1, Math.floor(t * list.length))];
        if (p._duoDownT != null) return set.down[2];
        if (p._hurtT > 0) return at(set.hurt, 1 - p._hurtT / HURT_T);
        if (p._meleeState) return at(set[p._meleeState.kind], p._meleeState.t / p._meleeState.dur);
        if ((p.airY || 0) > 0) return (p.airVy < 0 ? set.rise : set.fall)[0];
        const gun = !this.meleeMode || p._armed;
        const moving = (Math.abs(p.vx) + Math.abs(p.vy)) > 0.1;
        const fresh = moving ? set.newRun : set.newIdle;
        const list = fresh && fresh.every(n => sprites.has(n)) && (!gun || playerFrameData.get(fresh[0])?.grip) ? fresh
            : moving ? (gun ? set.runGun : set.run) : (gun ? set.idleGun : set.idle);
        return list[Math.floor(p.runFrame * list.length / 4) % list.length];
    }

    // That picture ready to draw: both heroes at one height, the machine gun in
    // hand where there is one. ax is the middle of the body, foot the row he stands on.
    _heroPicture(name, gun = false, band = 'forward') {
        const data = playerFrameData.get(name);
        if (gun && data?.grip) {
            const key = compose(sprites, name, 'MG', band), d = key && playerFrameData.get(key);
            if (d) return { key, img: sprites.images.get(key), ax: d.anchorX, foot: sprites.height(key) - (d.footOffset || 0), muzzle: d.muzzle };
        }
        let key = name, k = 1;
        if (name.startsWith('r725_')) {
            const tall = sprites.boundsOf(name.replace(/^(r725_[a-z]+_).*/, '$1hurt_recover'))?.h;
            if (tall > HERO_TALL + 3) { k = HERO_TALL / tall; key = hardEdged(sprites.shrunk(name, k)); }
        }
        const img = sprites.images.get(key);
        return img ? { key, img, ax: data ? data.anchorX * k : img.width / 2 + sprites.anchorOf(name), foot: img.height } : null;
    }

    // Draw it standing at (x, y), mirrored when he faces left; `color` stamps its shape.
    _stamp(pic, x, y, facing, color = null) {
        const ctx = this.ctx, img = color ? sprites.silhouette(pic.key, color) : pic.img;
        if (!img) return;
        ctx.save();
        ctx.translate(Math.round(x), Math.round(y));
        if (facing < 0) ctx.scale(-1, 1);
        ctx.drawImage(img, -Math.round(pic.ax), -pic.foot);
        ctx.restore();
    }

    _drawPlayer(p = this.player) {
        p._shown = null;
        // R516: the attack runs on the picture's clock
        const ms = p._meleeState;
        if (ms && ++ms.t >= ms.dur) p._meleeState = null;
        // Blinking starts once the picture of the hit has been seen
        if (p.iframes > 0 && !(p._hurtT > 0) && (p.iframes % 4 < 2)) return;
        const pic = this._heroPicture(this._heroPose(p), !this.meleeMode || p._armed, p._aimT > 0 ? p._aim : 'forward');
        if (!pic) return;
        const ctx = this.ctx;
        // R331: player position is WORLD coords now; subtract scroll
        // when drawing.
        const x = p.x + p.w / 2 - this.scroll;
        // R409: lift visual Y by airY when jumping. Ground p.y unchanged
        // (depth-plane logic still works) — only the render moves.
        const airY = p.airY || 0;
        const y = p.y + p.h - airY;
        // R409: ground shadow ellipse while airborne so the depth
        // reads — the higher you jump, the more dim/spread the shadow.
        if (airY > 0) {
            ctx.save();
            ctx.globalAlpha = Math.max(0.15, 0.45 - airY / 60);
            ctx.fillStyle = '#000';
            ctx.beginPath();
            ctx.ellipse(Math.round(x), Math.round(p.y + p.h - 2), Math.max(4, 14 - airY / 8), 2 + airY / 30, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
        }
        // A roundhouse goes all the way round
        const facing = ms?.kind === 'roundhouse' && ms.t > ms.dur * 0.4 && ms.t < ms.dur * 0.75 ? -p.facing : p.facing;
        const rage = Math.min(1, (p.rageFrames || 0) / 45);
        if (rage) {
            // R418: rage — a red glow behind him, and his own shape flashing
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            ctx.globalAlpha = (0.55 + 0.15 * Math.sin(this.t * 0.3)) * rage;
            const glow = ctx.createRadialGradient(x, y - 20, 4, x, y - 20, 38);
            glow.addColorStop(0, '#ff4020');
            glow.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = glow;
            ctx.fillRect(x - 38, y - 58, 76, 76);
            ctx.restore();
        }
        this._stamp(pic, x, y, facing);
        p._shown = [pic, x, y, facing];
        if (rage) {
            const calm = options.get('reducedMotion');
            ctx.save();
            ctx.globalAlpha = (calm ? 0.3 : 0.45) * rage;
            this._stamp(pic, x, y, facing, calm || (this.t >> 2) & 1 ? '#ff2020' : '#ffffff');
            ctx.restore();
        }
    }

    // Where he lost a life: he buckles, collapses, lies there and is gone.
    _drawBody(b) {
        b.t++;
        const pic = this._heroPicture(b.poses[b.t < 12 ? 0 : b.t < 30 ? 1 : 2]);
        if (b.t > 84) this._body = null;
        else if (pic && (b.t < 60 || b.t & 4)) this._stamp(pic, b.x - this.scroll, b.y, b.facing);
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

    // The row a fighter stands on. Bodies meet centre to centre in this engine, so a
    // tall one stands where Clippy's feet are when he faces him, not below them.
    _footY(e) { return e.y + (e.h + PLAYER_H) / 2; }

    // The picture for what an enemy is doing. `key` is his set, `n` how many
    // numbered pictures it has.
    _enemyFrame(e, key, moving) {
        const t = e._animT;
        if (e.type === 'helicopter') return `${key}_${(t >> 1 & 1) + 1}`;
        if (e.type === 'drone') return `${key}_${(t >> 1 & 1) + 1}`;
        if (key.startsWith('r729_')) {          // Ballmer and the pilot
            if (e._sore > 0) return `${key}_hurt`;
            const about = e.isMechaPhase2 ? e._patternCD <= WINDUP || e._patternCD > 118 : false;
            if (about || e._inRange && (e.attackCD < WINDUP || e.attackCD > e.attackEvery - 14)) return `${key}_fire`;
            return moving && t >> 3 & 1 ? `${key}_step` : key;
        }
        // About to strike: the raised arms
        const windup = e.isMechaPhase1 && e._patternCD <= WINDUP || e.attackCD > 0 && e.attackCD < 14;
        if (e.type === 'brawler') return `${key}_${windup ? 3 : moving ? (Math.floor(t / 12) & 1) + 1 : 2}`;
        return `${key}_${moving ? [1, 2, 3, 2][Math.floor(t / 7) & 3] : 2}`;
    }

    _drawEnemy(e) {
        const ctx = this.ctx;
        // R386: phase-specific pictures for the MECHA-GATES boss: the mech, then
        // the man who climbs out of it.
        const key = e.isMechaPhase1 ? 'boss_mecha_gates' : e.isMechaPhase2 ? 'r729_pilot'
            : e.type === 'helicopter' ? 'r729_chopper' : this.spriteKeys[e.type] || e.type;
        const x = e.x + e.w / 2 - this.scroll;
        const y = this._footY(e);
        const tp = this._nearestPlayer(e.x + e.w / 2, e.y + e.h / 2);
        if (!e.alive) { this._drawBeaten(e, key, x, y); return; }
        // R382: one tick per frame drawn.
        e._animT = (e._animT || 0) + 1;
        const moving = Math.abs(e.x - (e._wasX ?? e.x)) + Math.abs(e.y - (e._wasY ?? e.y)) > 0.05;
        e._wasX = e.x; e._wasY = e.y;
        const facing = e._face = (tp.x + tp.w / 2) > (e.x + e.w / 2) ? 1 : -1;
        let name = this._enemyFrame(e, key, moving);
        // One that has not arrived: any other of his set, tinted under its own name
        if (!sprites.has(name)) name = [key, `${key}_1`, `${key}_2`].find((n) => sprites.has(n)) || name;
        const img = sprites.images.get(name);
        let dw = e.w, dh = e.h, top = e.y;
        if (img) {
            dw = img.width; dh = img.height;
            // Whole-pixel life: a step's bob, the hover of machines, leaning back
            // before a blow and into it.
            let dx = 0, dy = 0;
            if (e.type === 'drone') { dy = -Math.round(6 + Math.sin(e._animT * 0.12) * 3); dx = Math.round(Math.sin(e._animT * 0.07) * 2); }
            else if (e.type === 'helicopter') dy = Math.round(Math.sin(e._animT * 0.10) * 3);
            else {
                if (moving) dy = -(Math.floor(e._animT / 6) & 1);
                if (e._inRange && e.fireRange <= 30) {
                    if (e.attackCD > 0 && e.attackCD < 14) dx = -facing * 2;
                    else if (e.attackCD > e.attackEvery - 9) dx = facing * 5;
                }
            }
            const pic = { key: name, img, ax: Math.round(dw / 2), foot: dh };
            // R382: the helicopter hangs above its row, skids out of reach
            const row = e.type === 'helicopter' ? e.y + e.h + 8 : y;
            top = row + dy - dh;
            // R366: anchored by the feet. Hitbox dims (e.w / e.h) drive collision only.
            this._stamp(pic, x + dx, row + dy, facing);
            // R361: boss aggro pulse — his own shape turns red every ~30 frames
            // while alive. Sells the menace.
            if (e.isBoss && (e._animT & 31) < 6) {
                ctx.globalAlpha = 0.2;
                this._stamp(pic, x + dx, row + dy, facing, '#ff3040');
                ctx.globalAlpha = 1;
            }
            // A hit, or the glow before a boss strikes: the picture itself lights up
            const lit = e.hitFlash > 1 ? 1 : hitLight(this.t, e._hitAt, e._flashAt);
            if (lit > 0) {
                ctx.save();
                ctx.globalCompositeOperation = 'lighter';
                ctx.globalAlpha = 0.65 * lit;
                this._stamp(pic, x + dx, row + dy, facing);
                ctx.restore();
            }
        }
        // Mini HP bar above enemy if damaged
        if (e.hp < e.maxHp) {
            const bw = Math.min(48, Math.round(dw));
            const fillW = Math.round((e.hp / e.maxHp) * bw);
            const hbX = Math.round(x - bw / 2), hbY = Math.round(top) - 4;
            ctx.fillStyle = '#2a0a14';
            ctx.fillRect(hbX, hbY, bw, 2);
            ctx.fillStyle = '#ff5040';
            ctx.fillRect(hbX, hbY, fillW, 2);
        }
    }

    // R729: how each of them ends, `deathT` ticks after the last blow. People are
    // thrown back and lie there, drones crash, the helicopter and the mech leave
    // burning scrap, and Ballmer, who is needed again, stumbles off.
    _drawBeaten(e, key, x, y) {
        const t = e.deathT, dir = e.fallDir || 1;
        if (t > DOWN_T - 24 && t & 4 && key !== 'r729_ballmer') return;
        const put = (name, dx, dy, facing) => {
            const img = sprites.images.get(name);
            if (img) this._stamp({ key: name, img, ax: Math.round(img.width / 2), foot: img.height }, x + dx, y + dy, facing);
        };
        if (key === 'r729_ballmer') {
            const go = Math.max(0, t - 14);
            put('r729_ballmer_hurt', dir * (Math.min(t, 8) + go * 1.4), -(go >> 3 & 1) * 2, dir);
        } else if (e.type === 'drone') {
            if (t < 12) put(`${key}_1`, 0, -8 + t, dir);
            else put('r729_drone_down', 0, 4, dir);
        } else if (e.type === 'helicopter' || e.isMechaPhase1) {
            if (t < 22) put(e.type === 'helicopter' ? 'r729_chopper_1' : `${key}_1`, t & 2 ? 1 : -1, e.type === 'helicopter' ? t * 1.5 - 30 : 0, e._face || 1);
            else for (const dx of e.isMechaPhase1 ? [-20, 22, 0] : [0]) put('r729_scrap', dx, (dx ? 2 : 6) + Math.max(0, 166 - y), 1);
        } else {
            // Heads point the way they are thrown: the pictures lie with it to the left
            const who = e.isMechaPhase2 ? 'r729_pilot' : `r729_${key}`;
            const fly = Math.min(1, t / 16), dx = dir * (4 + fly * 20);
            if (t < 16) put(e.isMechaPhase2 ? `${who}_hurt` : `${who}_fall`, dx, -Math.sin(fly * Math.PI) * 12, -dir);
            else put(e.isMechaPhase2 ? `${who}_death` : `${who}_down`, dx, t < 19 ? -2 : 2, -dir);
        }
    }

    _drawHUD() {
        const ctx = this.ctx;
        // R313: bezeled hearts with low-HP pulse, matching the FPS arena.
        // R690: heart count follows maxHp (difficulty scales it 4/6/12)
        const cells = this.player.maxHp;
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillRect(4, 4, 8 + cells * 8, 10);
        ctx.fillStyle = 'rgba(255, 200, 100, 0.55)';
        ctx.fillRect(4, 4, 8 + cells * 8, 1);
        ctx.fillStyle = 'rgba(0,0,0,0.85)';
        ctx.fillRect(4, 13, 8 + cells * 8, 1);
        drawHearts(ctx, 8, 6, this.player.hp, cells);
        // Lives bezel — duo draws the shared pool (game.sharedLives),
        // solo keeps the engine-local per-player count.
        const livesN = this.duo
            ? Math.max(0, this.game?.sharedLives ?? 0)
            : Math.max(0, this.player.lives);
        // The gun he carries, unless he has to do without.
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillRect(4, 16, this.meleeMode ? 26 : 45, 12);
        drawLives(ctx, 6, 17, livesN, '#ffcc80');
        if (!this.meleeMode) drawHudIcon(ctx, weaponIcon('MG'), 32, 18);
        // R519: melee-mode debris counter — small icon + count, right of
        // the lives bezel. Tells the player a throw is available and
        // how many they have left. Hidden when meleeMode is off.
        if (this.meleeMode) {
            const dx = 32, dy = 16;
            // The name of the button that throws, however it is bound or played
            const key = actionPrompt('grenade', { compact: true, scene: 'beatPlay' }), keyW = textWidth(key);
            ctx.fillStyle = 'rgba(0,0,0,0.6)';
            ctx.fillRect(dx, dy, 30 + keyW, 12);
            // What he throws here
            const isChair = !!(this.data.bgKey?.includes('boardroom') || this.data.bgKey?.includes('hq'));
            drawHudIcon(ctx, isChair ? 'hud_chair' : 'hud_rubble', dx + (isChair ? 3 : 2), dy + 1, !this.player.debrisAmmo);
            drawText(ctx, key, dx + 15, dy + 3, '#c0a8c8', 1, 'left');
            drawText(ctx, 'x' + this.player.debrisAmmo, dx + 17 + keyW, dy + 3, '#ffcc80', 1, 'left');
            // R707: P2's debris count extends the same row in duo.
            if (this.duo && this.players[1]) {
                const x2 = dx + 32 + keyW;
                ctx.fillStyle = 'rgba(0,0,0,0.6)';
                ctx.fillRect(x2, dy, 30, 12);
                drawText(ctx, 'P2', x2 + 2, dy + 3, '#80c0ff', 1, 'left');
                drawText(ctx, 'x' + this.players[1].debrisAmmo, x2 + 16, dy + 3, '#ffcc80', 1, 'left');
            }
        }
        // R707: duo status lines — P2 under the wave bezel (right), P1's
        // down countdown under the left bezels. Mirrors the platformer's
        // R698 corner HUD colors.
        if (this.duo && this.players[1]) {
            const p1 = this.players[0], p2 = this.players[1];
            if (p2._duoDownT == null) {
                drawTextOutlined(ctx, `P2 HP ${p2.hp}`, GAME.W - 6, 18, '#80c0ff', '#0a0612', 1, 'right');
            } else {
                const txt = p2._duoDownT > 0 ? `P2 IN ${Math.ceil(p2._duoDownT / 60)}s` : 'P2 DOWN';
                drawTextOutlined(ctx, txt, GAME.W - 6, 18,
                         p2._duoReviveBoost ? '#7cf49a' : '#ff6080', '#0a0612', 1, 'right');
            }
            if (p1._duoDownT != null) {
                const txt = p1._duoDownT > 0 ? `P1 IN ${Math.ceil(p1._duoDownT / 60)}s` : 'P1 DOWN';
                drawTextOutlined(ctx, txt, 6, 31,
                         p1._duoReviveBoost ? '#7cf49a' : '#ff6080', '#0a0612', 1, 'left');
            }
        }
        // Wave counter bezel
        const total = this.data.waves?.length || 1;
        const waveTxt = 'WAVE ' + Math.min(this.waveIdx + 1, total) + ' / ' + total;
        const waveBezelW = textWidth(waveTxt) + 8;
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        ctx.fillRect(GAME.W - waveBezelW - 2, 4, waveBezelW, 10);
        ctx.fillStyle = 'rgba(255, 200, 100, 0.45)';
        ctx.fillRect(GAME.W - waveBezelW - 2, 4, waveBezelW, 1);
        drawText(ctx, waveTxt, GAME.W - 6, 6, '#ffcc80', 1, 'right');

        // R337: boss name + HP bar at the bottom of the screen, as everywhere.
        if (this._boss?.alive) drawBossBar(ctx, this._boss);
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
