// R523: TURRET ARENA — third-person over-the-shoulder.
//
// Clippy sits at the bottom-center facing AWAY from the camera, hands
// on a big mounted MG turret behind sandbags. CRT-monitor monsters spawn
// at the far end of the server hall and walk TOWARD the camera, bigger
// as they get closer. Each wears one of four screens: blue screen,
// warning, green terminal, virus.
//
// Camera: locked. Vanishing point is upper-center. Everything is painted
// at the size it is shown at (tools/process-r729-brawler.py).
//
// Player: LEFT/RIGHT aim the crosshair (and the turret barrel) horizontally
//         across the back of the room. UP/DOWN raises/lowers the aim.
//         X (held) = fire. Overheat after sustained fire.
//         V = grenade — arcs toward where the crosshair is.
//
// Waves: 4 waves of CRT monsters, then CRTRON, who is built out of them.

import { GAME } from './constants.js';
import { achievements } from './achievements.js';
import { input, input2 } from './input.js';
import { audio } from './audio.js';
import { options, DIFFICULTY_MULTS, difficultyMults } from './options.js';
import { sprites } from './sprites.js';
import { drawText, drawTextOutlined, textWidth } from './pixelfont.js';
import { actionPrompt, duoPrompt } from './control_prompts.js';
import { drawBossBar, drawHearts, drawHudIcon, drawStamp } from './hud.js';
import { hitLight } from './enemies.js';
import { relicDamage, relicHurt, relicSpeed, relicWait } from './relics.js';

// Layout — matches fps_arena's third-person framing
const VANISH_X    = GAME.W / 2;
const VANISH_Y    = 64;
const RAIL_Y      = GAME.H - 28;     // ground rail at bottom
// R729: the hall, the sandbags, the gun with Clippy at its handles and the walking
// monitors are all cut from the stage's own card, CRTRON from his. The bags stand
// 32 px lower than on the card, so near monsters still look over them.
const NEST_Y      = 158;             // top of the sandbag picture
const GUN_PIVOT_Y = 204;             // the painted gun turns about this point
const GUN_LEN     = 62;              // from there to the end of the barrel
const GUN_STEP    = Math.PI / 45;    // one picture every 4 degrees, 20 to each side
const TURRET_PIVOT_X = GAME.W / 2;
const TURRET_BASE_Y  = 156;          // the barrel: where things thrown at the gun come down
const BACK_WALL_Y = 56;

// Crosshair / aim
const CROSSHAIR_MIN_X = 24;
const CROSSHAIR_MAX_X = GAME.W - 24;
const CROSSHAIR_MIN_Y = 40;
const CROSSHAIR_MAX_Y = RAIL_Y - 36;

// R567: was 0.18/frame which made bullets cross full depth in 92ms — visually
// instant, player saw only casings. Now 0.05/frame = 18-frame travel, plenty
// of time for the tracer to read as "shot fired" with visible motion.
const BULLET_SPEED = 0.05;
const FIRE_RATE = 4;
const OVERHEAT_RATE = 1.4;
const OVERHEAT_COOLDOWN = 0.8;
const OVERHEAT_MAX = 100;
// 18 ticks before a locked gun is free: the handle is pulled then, and slams home with it
const READY_HEAT = OVERHEAT_COOLDOWN * 1.5 * 18;
const WAVE_BREAK_FRAMES = 60;
const BOSS_APPROACH_FRAMES = 90;

const MONSTER_HP_BASE = 3;
const MONSTER_BASE_SPEED = 0.0035;    // depth advance per frame (t goes 0→1)
// R567: bumped monster size so they're readable at all distances.
// Hitbox + draw size at t=1 (closest). depthScale() min was 0.18,
// raised to 0.32 so far-spawn enemies don't shrink to specks.
const MONSTER_W = 22;
const MONSTER_H = 32;
// Rows of the monster sheet: their heights in px, smallest first. Each row has 9
// cells of 48 px: four screens times two steps, then the wreck.
const CRT_SIZES = [16, 18, 20, 22, 24, 26, 28, 31, 34, 37, 40, 44, 48];

const WAVES = [
    { count: 4, hpMul: 1.0, speedMul: 1.0, gap: 60 },
    { count: 5, hpMul: 1.0, speedMul: 1.1, gap: 50 },
    { count: 6, hpMul: 1.2, speedMul: 1.2, gap: 45 },
    { count: 8, hpMul: 1.3, speedMul: 1.3, gap: 38 },
    // R526: Voltron-CRT boss wave — special handling, not a generic monster
    { count: 1, hpMul: 1,   speedMul: 0,   gap: 0,  isVoltron: true },
];

// R526: Voltron boss config
// R728: was 60, four seconds of holding fire, so neither his second phase nor
// the gun's heat ever mattered. Raised once his throws could be shot down.
const VOLTRON_HP = 140;
const GRENADE_BOSS_DAMAGE = 10;
const BSOD_IMPACT = 30;     // ticks left on the wave when it hits
// Ticks before that in which it can be stopped. At 30 nobody could: seeing it
// takes about 15 and the five hits take 17 more, and a grenade flies for 36.
const BSOD_CHARGE = 60;
// Shoulders to feet of the painted figure at scale 1 (he is shown at 0.9), and
// where he stands: behind the sandbags, clear of the gun.
const VOLTRON_W = 100;
const VOLTRON_H = 120;
const VOLTRON_Y = 160;
// Middle of the feet in his pictures, and from there to what he holds up.
const VOLTRON_FEET = { idle: 63, step_1: 63, step_2: 63, throw: 57, open: 57, charge: 57, hurt: 54, down: 67 };
const HAND = { mouse: [31, -110], floppy: [47, -92] };

// Bark lines — flavor barks the boss shouts during the fight
const VOLTRON_BARKS = [
    'REINSTALL WINDOWS',
    'HAVE YOU TRIED REBOOTING',
    'SAVE YOUR WORK',
    'PRESS ANY KEY',
    'INSERT DISK 2 OF 47',
    'YOUR PAPERCLIP IS OBSOLETE',
];

// Depth helpers — t in 0..1 (0 = vanishing point, 1 = at camera)
function depthScale(t) {
    // Quadratic ease so far-away enemies are tiny and close enemies are full-size.
    // R567: min raised 0.18 → 0.32 so far-spawn enemies don't shrink to
    // unreadable specks. Combined with MONSTER_W/H 16,24 → 22,32 bump,
    // a t=0 spawn now reads as a recognizable monster instead of a pixel.
    return 0.32 + 0.68 * t * t;
}
function depthX(originX, t) {
    // originX is the lane (0..1) the monster spawned in.
    // At t=0 they're near vanishing X; at t=1 they're at the lane's screen-X.
    const farX = VANISH_X;
    const nearX = CROSSHAIR_MIN_X + originX * (CROSSHAIR_MAX_X - CROSSHAIR_MIN_X);
    return farX + (nearX - farX) * t;
}
function depthY(t) {
    // Vanishing point at top, rail at bottom — monsters walk down the floor
    return VANISH_Y + (RAIL_Y - VANISH_Y) * t;
}

// Entry point of a moving tracer into a painted target rectangle. Depth is
// already projected into this rectangle; testing a second, unrelated depth
// coordinate made accurate crosshair shots pass through visible monsters.
function tracerEntry(x0, y0, x1, y1, x, y, w, h) {
    let enter = 0, leave = 1;
    for (const [origin, delta, lo, hi] of [
        [x0, x1 - x0, x, x + w], [y0, y1 - y0, y, y + h],
    ]) {
        if (Math.abs(delta) < 1e-8) {
            if (origin < lo || origin > hi) return null;
            continue;
        }
        const a = (lo - origin) / delta, b = (hi - origin) / delta;
        enter = Math.max(enter, Math.min(a, b));
        leave = Math.min(leave, Math.max(a, b));
        if (enter > leave) return null;
    }
    return enter;
}

export class TurretArena {
    // Looked up per frame, not stored, so a late download can still appear.
    get bgImg() { return sprites.images.get(this.data.bgKey) || null; }

    constructor(stageData, ctx, game) {
        this.game = game;
        this.ctx = ctx || game?.ctx;
        this.data = stageData || {};
        this.t = 0;
        // Match the other native engines: integer hearts encode incoming
        // damage difficulty, while bosses use half-strength HP scaling.
        // Daily runs stay on the fixed Normal profile for comparable scores.
        const diff = game?.dailyMode ? DIFFICULTY_MULTS.normal : difficultyMults();
        this._playerMaxHp = Math.max(2, Math.round(6 / diff.taken));
        this._diffEnemyHp = diff.enemyHp;
        this._diffBossHp = 1 + (diff.enemyHp - 1) * 0.5;

        // R708: true duo — two gunners manning the SAME emplacement.
        // Each gunner owns their aim/fire/heat/grenades (and kill/score
        // attribution), but the RIG's HP is shared: players[0].hp is the
        // emplacement's health (this.player stays an ALIAS of players[0]
        // so every existing hp/iframes reference keeps working). A rig
        // death in duo spends a shared life (game.sharedLives) as a full
        // repair; pool empty = game over.
        this.duo = !!(game && game.coopMode && game.duoMode);
        this._duoEnemyMul = this.duo ? 1.5 : 1;
        this._duoBossMul = this.duo ? 1.25 : 1;
        this._rigRepairT = 0;            // HUD banner after a shared-life repair

        this.players = [this._makeGunner(0)];
        if (this.duo) this.players.push(this._makeGunner(1));
        this.player = this.players[0];

        this.bullets = [];               // {x, y, t, ax, ay, fromAimX, fromAimY}
        this.monsters = [];
        this.grenadeProjectiles = [];
        this.explosions = [];
        this.screenShake = 0;
        // R525: tactical FX — ejected shell casings + persistent muzzle
        // smoke + bullet tracer trails (rendered with the bullets).
        this.casings = [];               // {x, y, vx, vy, rot, rotSpeed, life}
        this.smokePuffs = [];            // {x, y, vy, age, maxAge, r}
        // R526: Voltron boss state (null when not spawned)
        this.voltron = null;
        this.bossProjectiles = [];       // {x, y, vx, vy, kind, rot, rotSpeed, life}
        this.bossBark = null;            // {text, age, maxAge}
        this._heldT = 0;
        this._bossNameplateT = 0;        // R567h: BOSS APPROACHING / CRTRON name plate countdown
        // R528: floating damage numbers — {x, y, vy, age, maxAge, value, color}
        this.damageNumbers = [];

        this.waveIdx = 0;
        this.waveSpawned = 0;
        this.waveSpawnT = 0;
        // R717: count recovery separately from the intra-wave spawn gap.
        // The first target arrives one second after controls become active,
        // following the existing 90-frame native title overlay.
        this.waveBreakT = WAVE_BREAK_FRAMES;
        this.waveBreakTotal = WAVE_BREAK_FRAMES;
        this._waveBreakCleared = false;
        this.phase = 'fight';
        this.clearT = 0;

        this._introT = 90;
    }

    // R708: gunner factory — one shape for solo P1 and duo P1/P2. hp/
    // maxHp/iframes are only meaningful on players[0] (the shared rig);
    // P2's copies exist for shape parity but are never read.
    _makeGunner(pIdx) {
        return {
            pIdx,
            // Looks and voice go by who it is, keys and points by pIdx.
            character: pIdx === 1 ? 'bonzi' : this.game?.hero || 'clippy',
            hp: this._playerMaxHp,
            maxHp: this._playerMaxHp,
            lives: 3,
            iframes: 0,
            score: 0,
            kills: 0,
            // Crosshair screen position — duo staggers the two reticles
            aimX: GAME.W / 2 + (this.duo ? (pIdx ? 40 : -40) : 0),
            aimY: GAME.H / 2 - 8,
            fireT: 0,
            heat: 0,
            overheated: false,
            grenades: 3,
            grenadeCD: 0,
            muzzleFlashT: 0,   // per-gunner since R708 (two barrels)
        };
    }

    // R708: input source for a gunner — P2 reads the duo split (input2).
    _inputFor(p) {
        return (this.duo && p.pIdx === 1) ? input2 : input;
    }

    // R708: in duo the two guns stand side by side behind the same sandbags.
    _pivotXFor(p) {
        return TURRET_PIVOT_X + (this.duo ? (p.pIdx === 1 ? 34 : -34) : 0);
    }

    // How a gunner's gun stands: the painted turn nearest to the aim, how far the
    // barrel is drawn in (a target close by is seen along it) and its muzzle.
    _gunPose(p) {
        const px = this._pivotXFor(p), dx = p.aimX - px, dy = p.aimY - GUN_PIVOT_Y;
        const turn = Math.max(-20, Math.min(20, Math.round(Math.atan2(dx, -dy) / GUN_STEP)));
        const ang = turn * GUN_STEP;
        const back = Math.max(0, Math.min(22, GUN_LEN - Math.hypot(dx, dy) * 0.8));
        return { px, turn, ang, back, x: px + Math.sin(ang) * (GUN_LEN - back),
                 y: GUN_PIVOT_Y - Math.cos(ang) * (GUN_LEN - back) };
    }

    // A sound from the place x on the screen
    _heard(name, x, gain = 1) { audio.sfxAt?.(name, gain, Math.max(-1, Math.min(1, x / GAME.W * 2 - 1)) * 0.8); }

    update() {
        this.t++;
        audio.look?.(0);
        // The racks and the tubes over his head never stop: loops, so they are asked for again
        // and again (recorded.js, hold). The tubes less often: until the recording is there each
        // call computes 1.2 s of hum, and those would pile up.
        if (this.t % 15 === 1) audio.sfx?.('serverHum');
        if (this.t % 50 === 1) audio.sfx?.('fluorescent');
        if (this._introT > 0) {
            this._introT--;
            if (!this._introT) audio.sfx?.('mgReady');      // INCOMING
            return;
        }
        if (this.player.hp <= 0) {
            // R708 duo: shared pool empty — the rig is dead for good.
            // Re-fire _fadeTo every frame (see beatem_up R707: _fadeTo
            // silently no-ops while a transition is mid-flight, so a
            // one-shot call could swallow the game over).
            if (this.duo) this.game?._fadeTo?.('gameOver');
            return;
        }
        if (this.phase === 'fight') {
            for (const p of this.players) this._tickPlayer(p, this._inputFor(p));
            this._tickBullets();
            this._tickGrenades();
            this._tickMonsters();
            this._tickVoltron();
            this._tickBossProjectiles();
            this._tickBossBark();
            this._tickWave();
            this._tickExplosions();
            this._tickCasings();
            this._tickSmoke();
            this._tickDamageNumbers();
            this._checkWaveClear();
            // The last heart is heard, as in every other stage
            this._hbTick = this.player.hp === 1 ? (this._hbTick || 0) + 1 : 0;
            if (this._hbTick >= 50) { this._hbTick = 0; audio.sfx?.('heartbeat'); }
        } else if (this.phase === 'clear') {
            this.clearT++;
            // R708: in duo either gunner can advance past the clear screen.
            const pressAny = (n) => input.isPressed(n) ||
                (this.duo && input2.isPressed(n));
            if (this.clearT > 90 && (pressAny('shoot') || pressAny('jump'))) {
                this._onStageComplete();
            }
        }
        for (const p of this.players) {
            if (p.muzzleFlashT > 0) p.muzzleFlashT--;
        }
        if (this.screenShake > 0) this.screenShake--;
        if (this.player.iframes > 0) this.player.iframes--;
        // The gun is whole again: heard once the crash has died away
        if (this._rigRepairT > 0 && --this._rigRepairT === 75) { audio.sfx?.('mgReady'); audio.sfx?.('respawn'); }
    }

    // R708: parameterized on (gunner, input source) so duo ticks P1 on
    // input and P2 on input2 through the exact same body.
    _tickPlayer(p, src = input) {
        const ax = src.axis();
        // Right stick moves the reticle, while arrows / left stick remain
        // available. Read live deflection, not the latched platformer aim.
        // In duo, the pad belongs exclusively to the second gunner even
        // while P1's keyboard or mouse is the most recently used device.
        const stick = src.getAimStick?.() || { x: 0, y: 0 };
        const padOwnsAim = this.duo ? p.pIdx === 1 : input.activeDevice === 'gamepad';
        const aim = padOwnsAim && (stick.x || stick.y) ? stick : ax;
        const aimSpeed = 2.4 * relicSpeed(p);
        p.aimX += aim.x * aimSpeed;
        p.aimY += aim.y * aimSpeed;
        p.aimX = Math.max(CROSSHAIR_MIN_X, Math.min(CROSSHAIR_MAX_X, p.aimX));
        p.aimY = Math.max(CROSSHAIR_MIN_Y, Math.min(CROSSHAIR_MAX_Y, p.aimY));

        // Pointer coordinates already use internal canvas pixels. Consume
        // only fresh movement/clicks so stale mouse aim cannot fight arrows,
        // touch controls, or a controller after a device change.
        if (p.pIdx !== 1) {
            const pointer = src.getPointerAim?.();
            if (pointer && pointer.revision !== (p._pointerAimRevision || 0)) {
                p._pointerAimRevision = pointer.revision;
                if (input.activeDevice !== 'gamepad' && Number.isFinite(pointer.x) && Number.isFinite(pointer.y)) {
                    p.aimX = Math.max(CROSSHAIR_MIN_X, Math.min(CROSSHAIR_MAX_X, pointer.x));
                    p.aimY = Math.max(CROSSHAIR_MIN_Y, Math.min(CROSSHAIR_MAX_Y, pointer.y));
                }
            }
        }

        // Fire
        if (p.fireT > 0) p.fireT--;
        if (p.overheated) {
            const hot = p.heat > READY_HEAT;
            p.heat -= OVERHEAT_COOLDOWN * 1.5;
            if (hot && p.heat <= READY_HEAT) this._heard('mgReady', this._pivotXFor(p));
            else if (src.isPressed('shoot')) this._heard('grenadeFail', this._pivotXFor(p));     // a dead trigger clicks
            if (p.heat <= 0) {
                p.heat = 0;
                p.overheated = false;
            }
        } else {
            if (src.isHeld('shoot') && p.fireT <= 0) {
                this._fire(p);
                p.fireT = relicWait(p, FIRE_RATE);
                // Like his machine gun: firing faster does not overheat it sooner
                p.heat += OVERHEAT_RATE * Math.min(1, p.relicFireMult ?? 1);
                if (p.heat >= OVERHEAT_MAX) {
                    p.heat = OVERHEAT_MAX;
                    p.overheated = true;
                    this._heard('mgOverheat', this._pivotXFor(p));
                }
            } else if (!src.isHeld('shoot')) {
                p.heat = Math.max(0, p.heat - OVERHEAT_COOLDOWN);
            }
        }

        // Grenade
        if (p.grenadeCD > 0) p.grenadeCD--;
        if (src.isPressed('grenade') && p.grenades > 0 && p.grenadeCD <= 0) {
            this._throwGrenade(p);
            p.grenades--;
            p.grenadeCD = 24;
        } else if (src.isPressed('grenade') && p.grenades <= 0) audio.sfx?.('grenadeFail');
    }

    _fire(p = this.player) {
        // Shots leave the painted muzzle.
        const g = this._gunPose(p);
        const startX = g.x, startY = g.y;
        const jitter = (p.heat / OVERHEAT_MAX) * 8;
        // Bullet aim point (slightly jittered when overheating)
        const aimX = p.aimX + (Math.random() - 0.5) * jitter;
        const aimY = p.aimY + (Math.random() - 0.5) * jitter;
        this.bullets.push({
            x: startX + (Math.random() - 0.5) * 2,
            y: startY + (Math.random() - 0.5) * 2,
            t: 1.0,                       // starts at "camera" depth
            // Direction is encoded in screen-coords: dx/dy per frame
            ax: aimX, ay: aimY,
            startX, startY,
            ...this._judgedFrom(p, g),
            life: 60,
            _pIdx: p.pIdx || 0,   // R708: kill/score attribution
        });
        p.muzzleFlashT = 4;
        this.screenShake = Math.max(this.screenShake, 1);
        audio.sfx?.('mgMounted');
        // R525+R567g: eject a brass shell casing perpendicular to the
        // barrel, from the right side of the breech.
        const ejectFX = Math.cos(g.ang);
        const ejectFY = Math.sin(g.ang);
        const turretCX = g.px + Math.sin(g.ang) * 24 + ejectFX * 13;
        const turretCY = GUN_PIVOT_Y - Math.cos(g.ang) * 24 + ejectFY * 13;
        const ejectSpeed = 1.6 + Math.random() * 0.8;
        // Add a slight upward bias so the casing always arcs up before falling
        this.casings.push({
            x: turretCX,
            y: turretCY,
            vx: ejectFX * ejectSpeed,
            vy: ejectFY * ejectSpeed - 1.2,
            rot: Math.random() * Math.PI,
            rotSpeed: 0.3 + Math.random() * 0.2,
            life: 45,
            gravity: 0.18,
        });
        // R525: muzzle smoke puff — drifts up from the barrel tip.
        if (Math.random() < 0.55) {
            this.smokePuffs.push({
                x: startX + (Math.random() - 0.5) * 2,
                y: startY + (Math.random() - 0.5) * 2,
                vx: (Math.random() - 0.5) * 0.3,
                vy: -0.2 - Math.random() * 0.3,
                age: 0,
                maxAge: 24 + Math.random() * 12,
                r: 1.5 + Math.random() * 0.8,
            });
        }
    }

    // Where the line begins on which a shot is judged: at the muzzle. Two guns side by
    // side cover the hall better than the pair that used to stand in the middle, and a
    // co-op wave was over a third sooner, so with two the old place still counts.
    _judgedFrom(p, g) {
        if (!this.duo) return { fromX: g.x, fromY: g.y };
        const x = TURRET_PIVOT_X + (p.pIdx === 1 ? 7 : -7);
        const ang = Math.atan2(p.aimY - TURRET_BASE_Y, p.aimX - x);
        return { fromX: x + Math.cos(ang) * 22, fromY: TURRET_BASE_Y + Math.sin(ang) * 22 };
    }

    _throwGrenade(p = this.player) {
        // By hand, from beside the gun
        const startX = this._pivotXFor(p) + 22;
        const startY = GUN_PIVOT_Y + 6;
        // Lob it so it comes down on the crosshair after a fixed flight. Going
        // off at the crosshair's height set it off on the first tick, because
        // it is thrown from below that height.
        const flight = 36, gravity = 0.12;
        this.grenadeProjectiles.push({
            x: startX,
            y: startY,
            vx: (p.aimX - startX) / flight,
            vy: (p.aimY - startY) / flight - gravity * (flight + 1) / 2,
            life: flight,
            gravity,
            // Detonate at depth that maps to aim Y
            detonateY: p.aimY,
            tumble: 0,
            _pIdx: p.pIdx || 0,   // R708: kill/score attribution
        });
        this._heard('grenadeThrow', startX);
    }

    _tickBullets() {
        for (let i = this.bullets.length - 1; i >= 0; i--) {
            const b = this.bullets[i];
            const oldX = b.fromX + (b.ax - b.fromX) * (1 - b.t), oldY = b.fromY + (b.ay - b.fromY) * (1 - b.t);
            b.t = Math.max(0, b.t - BULLET_SPEED);
            b.life--;
            if (b.life <= 0) {
                this.bullets.splice(i, 1);
                continue;
            }
            b.x = b.startX + (b.ax - b.startX) * (1 - b.t);
            b.y = b.startY + (b.ay - b.startY) * (1 - b.t);
            const nowX = b.fromX + (b.ax - b.fromX) * (1 - b.t), nowY = b.fromY + (b.ay - b.fromY) * (1 - b.t);
            // It has already counted against CRTRON: only the picture still flies.
            if (b.lands != null) {
                b.t = Math.max(0, b.t - BULLET_SPEED);
                if (1 - b.t < b.lands) continue;
                const [x, y] = b.spark || [b.startX + (b.ax - b.startX) * b.lands, b.startY + (b.ay - b.startY) * b.lands];
                this.bullets.splice(i, 1);
                this.explosions.push({ x, y, age: 0, maxAge: 10, small: true });
                // Heard where and when the spark shows. He takes 140 of them: every second one will do.
                if (this.voltron?.hp > 0 && !(this.t - this._rangT < 6)) { this._rangT = this.t; this._heard('crtronHit', x); }
                // Side by side, or a held trigger piles them into one black column
                if (b.dealt) this.damageNumbers.push({ x: x + (this.t * 7) % 41 - 20, y, vy: -1, age: 0, maxAge: 36, value: String(b.dealt),
                    color: b.phase2 ? '#ff8060' : '#ffe070', big: true });
                continue;
            }
            // Match the visible tracer to the visible target. Test the final
            // endpoint before retiring the shot and choose the first contact
            // along this frame's path, regardless of enemy insertion order.
            let hit = null;
            const consider = (target, isBoss, x, y, w, h) => {
                const entry = tracerEntry(oldX, oldY, nowX, nowY, x, y, w, h);
                if (entry != null && (!hit || entry < hit.entry)) hit = { target, isBoss, entry };
            };
            for (const m of this.monsters) {
                if (!m.alive) continue;
                const scale = depthScale(m.t);
                const width = m.w * scale, height = m.h * 1.5 * scale;
                consider(m, false, depthX(m.lane, m.t) - width / 2,
                    depthY(m.t) - height, width, height);
            }
            // The rig cannot move, so shooting down what he throws is the defence.
            // He stands right behind the gun and would soak up every shot, so one
            // lined up on a thrown object flies past him.
            let past = false;
            for (const o of this.bossProjectiles) {
                consider(o, false, o.x - 12, o.y - 12, 24, 24);
                if (tracerEntry(nowX, nowY, b.ax, b.ay, o.x - 12, o.y - 12, 24, 24) != null) past = true;
            }
            const v = this.voltron;
            if (v && v.hp > 0 && !past) {
                // R729: he used to stand right on the gun, where no shot could miss. So that
                // low fire to the sides does not take twice as long now, a shot past his legs
                // counts too, and its spark shows on him.
                const width = VOLTRON_W * v.scale, height = VOLTRON_H * v.scale, wide = width * 1.3;
                consider(v, true, v.x - wide / 2, v.y - height, wide, height + 20);
                if (hit?.isBoss) {
                    // Where the line of fire leaves him, or the aim if that is on him
                    const out = tracerEntry(b.ax, b.ay, b.startX, b.startY,
                        v.x - width / 2, v.y - height, width, height);
                    hit.lands = 1 - (out ?? 0);
                    if (out == null) hit.spark = [Math.max(v.x - 28, Math.min(v.x + 28, b.ax)),
                                                  Math.max(v.y - 90, Math.min(v.y - 14, b.ay))];
                }
            }
            if (hit && this.bossProjectiles.includes(hit.target)) {
                this.bossProjectiles.splice(this.bossProjectiles.indexOf(hit.target), 1);
                this.bullets.splice(i, 1);
                this.explosions.push({ x: hit.target.x, y: hit.target.y,
                    age: 0, maxAge: 12, size: 30, front: true });
                this._heard('crtSmash', hit.target.x);
            } else if (hit) {
                const target = hit.target;
                const x = oldX + (nowX - oldX) * hit.entry;
                const y = oldY + (nowY - oldY) * hit.entry;
                const dealt = relicDamage(this.players[b._pIdx || 0] || this.player, 1);
                target.hp -= dealt;
                target.hitFlash = hit.isBoss ? 6 : 5;
                if (hit.isBoss) {
                    b.lands = Math.max(1 - b.t, hit.lands);
                    b.spark = hit.spark;
                    b.dealt = dealt;
                    b.phase2 = target.phase === 2;
                } else {
                    this.bullets.splice(i, 1);
                    this.explosions.push({ x, y, t: target.t, age: 0, maxAge: 8, small: true });
                    if (dealt) this.damageNumbers.push({ x, y, vy: -0.8, age: 0, maxAge: 30, value: String(dealt), color: '#ffe070' });
                }
                if (hit.isBoss) {
                    this._breakBsodCharge();
                    if (target.hp <= 0) this._triggerVoltronDeath(b._pIdx || 0);
                } else if (target.hp <= 0) {
                    this._killMonster(target, b._pIdx || 0);
                } else this._heard('crtHit', x, 0.85 + 0.15 * target.t);
            } else if (b.t <= 0) {
                this.bullets.splice(i, 1);
            }
        }
    }

    _tickGrenades() {
        for (let i = this.grenadeProjectiles.length - 1; i >= 0; i--) {
            const g = this.grenadeProjectiles[i];
            g.vy += g.gravity;
            g.x += g.vx;
            g.y += g.vy;
            g.life--;
            g.tumble += 0.4;
            if (g.life <= 0) {
                this._detonateGrenade(g);
                this.grenadeProjectiles.splice(i, 1);
            }
        }
    }

    _detonateGrenade(g) {
        // Map screen-Y to depth t — invert depthY
        const t = (g.detonateY - VANISH_Y) / (RAIL_Y - VANISH_Y);
        const radius = 48, thrower = this.players[g._pIdx || 0] || this.player;
        for (const m of this.monsters) {
            if (!m.alive) continue;
            const ms = depthScale(m.t);
            const mx = depthX(m.lane, m.t);
            const my = depthY(m.t) - (m.h * ms) / 2;
            const dx = mx - g.x;
            const dy = my - g.detonateY;
            const dt = m.t - t;
            // Only damage monsters in similar depth + screen-radius
            if (Math.hypot(dx, dy) < radius && Math.abs(dt) < 0.15) {
                m.hp -= relicDamage(thrower, 4);
                m.hitFlash = 8;
                if (m.hp <= 0) this._killMonster(m, g._pIdx || 0);
            }
        }
        // CRTRON and whatever he has thrown are hit too
        this.bossProjectiles = this.bossProjectiles.filter(b =>
            Math.hypot(b.x - g.x, b.y - g.detonateY) >= radius);
        const v = this.voltron;
        let depth = t;
        if (v && v.hp > 0) {
            const dx = Math.max(0, Math.abs(v.x - g.x) - VOLTRON_W * v.scale / 2);
            const dy = Math.max(0, v.y - VOLTRON_H * v.scale - g.detonateY);
            if (Math.hypot(dx, dy) < radius) {
                const dealt = relicDamage(thrower, GRENADE_BOSS_DAMAGE);
                v.hp = Math.max(0, v.hp - dealt);
                v.hitFlash = 12;
                v.hurtT = 18;
                depth = undefined;          // the blast is on him, not behind him
                this._bsodHitsLeft = 0;     // one of these is enough to stop it
                this._breakBsodCharge();
                this.damageNumbers.push({ x: g.x, y: g.detonateY, vy: -1, age: 0, maxAge: 36,
                    value: String(dealt), color: '#ffa030', big: true });
                if (v.hp <= 0) this._triggerVoltronDeath(g._pIdx || 0);
            }
        }
        this.explosions.push({ x: g.x, y: g.detonateY, t: depth, age: 0, maxAge: 24, size: 48 });
        for (const [dx, dy, late] of [[-17, 5, 3], [16, 7, 5], [2, -15, 7]]) {
            this.explosions.push({ x: g.x + dx, y: g.detonateY + dy, t: depth, age: -late, maxAge: 20, size: 40 });
        }
        this.screenShake = Math.max(this.screenShake, 8);
        this._heard('explode', g.x, 0.7 + 0.3 * Math.max(0, depth ?? 1));
    }

    _tickExplosions() {
        for (let i = this.explosions.length - 1; i >= 0; i--) {
            const e = this.explosions[i];
            e.age++;
            if (e.age >= e.maxAge) this.explosions.splice(i, 1);
        }
    }

    _tickCasings() {
        for (let i = this.casings.length - 1; i >= 0; i--) {
            const c = this.casings[i];
            c.vy += c.gravity;
            c.x += c.vx;
            c.y += c.vy;
            c.rot += c.rotSpeed;
            c.life--;
            // Bounce off floor
            const floor = c.floor ?? GAME.H - 5;
            if (c.y >= floor && c.vy > 0) {
                // Brass on the floor, where it first comes down and not fifteen times a second
                if (!c.shard && !c.rang && !(this.t - this._brassT < 8)) { this._brassT = this.t; this._heard('shellDrop', c.x); }
                c.rang = true;
                c.y = floor;
                c.vy *= -0.35;
                c.vx *= 0.7;
                c.rotSpeed *= 0.6;
                if (Math.abs(c.vy) < 0.5) c.vy = 0;
            }
            if (c.life <= 0 || c.x > GAME.W + 8) {
                this.casings.splice(i, 1);
            }
        }
    }

    _tickSmoke() {
        for (let i = this.smokePuffs.length - 1; i >= 0; i--) {
            const s = this.smokePuffs[i];
            s.vy *= 0.96;
            s.x += s.vx;
            s.y += s.vy;
            s.age++;
            s.r += 0.08;
            if (s.age >= s.maxAge) this.smokePuffs.splice(i, 1);
        }
    }

    _tickDamageNumbers() {
        for (let i = this.damageNumbers.length - 1; i >= 0; i--) {
            const d = this.damageNumbers[i];
            d.y += d.vy;
            d.vy *= 0.94;     // gentle ease-out
            d.age++;
            if (d.age >= d.maxAge) this.damageNumbers.splice(i, 1);
        }
    }

    _triggerVoltronDeath(pIdx = 0) {
        const v = this.voltron;
        if (!v || v._deathTriggered) return;
        v._deathTriggered = true;
        // The fight is won here. Anything still in the air used to kill a player
        // on their last heart while the boss was already exploding.
        this.bossProjectiles.length = 0;
        this._bsodWaveT = 0;
        this._bsodThunderPending = 0;
        v._bsodCharge = 0;
        this._hushCharge();
        audio.setMusicIntensity?.('normal');
        // R708: credit the killing shot's owner + stamp the boss-kill
        // character for RIDE OR DIE (matches beatem_up R707).
        const owner = this.players[pIdx] || this.player;
        owner.kills++;
        owner.score += 5000;
        if (this.duo && this.game?.coopStageStats) {
            this.game.coopStageStats.bossKillCharacter =
                pIdx === 1 ? 'bonzi' : 'clippy';
        }
        this.screenShake = Math.max(this.screenShake, 12);
        const vw = VOLTRON_W * v.scale;
        const vh = VOLTRON_H * v.scale;
        const vy = v.y - vh;
        // Stage 1: chained body explosions
        for (let s = 0; s < 14; s++) {
            this.explosions.push({
                x: v.x + (Math.random() - 0.5) * vw,
                y: vy + Math.random() * vh,
                age: -s * 4,
                maxAge: 30,
                size: s & 1 ? 48 : 36,
            });
        }
        // R566l: dedicated CRTRON apocalyptic death — 1.6s sequence with
        // 12 chained CRT-implosion glass-shatters + electrical-discharge
        // wail + low rumble tail. Was using the generic _bossExplode
        // which was a brief 6-burst noise stack. CRTRON deserves more.
        audio.sfx?.('crtron_death');
        this.bossBark = { text: 'CRITICAL ERROR', age: 0, maxAge: 180 };
        this._voltronDeathT = 180;
    }

    _tickVoltron() {
        const v = this.voltron;
        if (!v) return;
        // Intro: he comes up the hall, growing to full scale
        if (v.introT > 0) {
            v.introT--;
            v.scale = v.introT ? v.scale + (v.targetScale - v.scale) * 0.05 : v.targetScale;
            v.y = VOLTRON_Y - (1 - v.scale / v.targetScale) * 117;
            this._voltronWalk(0.2, 1 - v.introT / 90);
            return;
        }
        // Hit flash. The first of a row of hits is remembered: only that one is bright (hitLight)
        if (v.hitFlash >= 6) {
            if (!(this.t - v._hitAt < 24)) v._flashAt = this.t;
            v._hitAt = this.t;
        }
        if (v.hitFlash > 0) v.hitFlash--;
        if (v.hurtT > 0) v.hurtT--;
        // R527: tick down throwing-arm telegraph
        if (v._throwingArmT > 0) v._throwingArmT--;
        // R529: tick down BSOD charge pulse
        if (v._bsodCharge > 0) v._bsodCharge--;
        // No attacks during his death sequence. The timers above still have to
        // run out, or the flash of the last hit covers all of it.
        if (v.hp <= 0) return;
        this._voltronWalk(0.06);
        // Phase transition at 50% HP
        if (v.hp <= v.maxHp / 2 && v.phase === 1) {
            v.phase = 2;
            v.hurtT = 45;
            this.bossBark = { text: 'YOU CAN\'T DELETE ME', age: 0, maxAge: 180 };
            this.screenShake = Math.max(this.screenShake, 8);
            audio.sfx?.('crtronRoar');
        }
        // Bark cadence
        v.barkCD--;
        if (v.barkCD <= 0) {
            v.barkCD = v.phase === 2 ? 120 : 180;
            v.barkIdx = (v.barkIdx + 1) % VOLTRON_BARKS.length;
            const line = VOLTRON_BARKS[v.barkIdx];
            this.bossBark = { text: this.game?.hero === 'bonzi' ? line.replace('YOUR PAPERCLIP IS', 'GORILLAS ARE') : line, age: 0, maxAge: 120 };
            audio.sfx?.('crtHum');          // his voice is what comes out of a tube
        }
        // Attack cadence
        v.attackCD--;
        if (v.attackCD <= 0) {
            v.attackCD = v.phase === 2 ? 45 : 75;
            const attackKind = v.attackIdx % 3;
            v.attackIdx++;
            if (attackKind === 0) {
                this._voltronThrowMouse();
            } else if (attackKind === 1) {
                this._voltronThrowFloppy();
            } else {
                // BSOD WAVE — phase 2 only; phase 1 throws another floppy
                if (v.phase === 2) {
                    this._voltronBsodWave();
                } else {
                    this._voltronThrowFloppy();
                }
            }
        }
    }

    // His stride. Every foot that comes down is heard, louder the nearer he is (t).
    _voltronWalk(by, t = 1) {
        const v = this.voltron, foot = Math.floor(v.stride / Math.PI);
        v.stride += by;
        if (Math.floor(v.stride / Math.PI) !== foot) this._heard('crtronStep', v.x, 0.25 + 0.75 * t);
    }

    // Where a throw comes down: around the gun, drawn half way to where its barrel points.
    // Whoever sweeps the hall is hit no more often than when he threw from beside the gun.
    _throwAt() {
        const lean = this.players.reduce((sum, p) => sum + Math.sin(this._gunPose(p).ang), 0) / this.players.length;
        return GAME.W / 2 + lean * GUN_LEN / 2 + (Math.random() - 0.5) * 40;
    }

    _voltronThrowMouse() {
        const v = this.voltron;
        // R728: over a second in the air, or nobody could shoot it down in time.
        const side = (v.attackIdx % 2 === 0) ? -1 : 1, size = v.scale / v.targetScale;
        const armX = v.x + side * HAND.mouse[0] * size;
        const armY = v.y + HAND.mouse[1] * size;
        const targetX = this._throwAt();
        const targetY = TURRET_BASE_Y;
        const flight = 76, gravity = 0.05;
        this.bossProjectiles.push({
            x: armX,
            y: armY,
            vx: (targetX - armX) / flight,
            vy: (targetY - armY) / flight - gravity * flight / 2,
            kind: 'mouse',
            rot: 0,
            rotSpeed: 0.18,
            life: 180,                      // longer (was 120)
            gravity,
            damage: 1,
        });
        // R527: the arm that threw stays up for a moment
        v._throwingArm = side;
        v._throwingArmT = 14;
        this._heard('crtronThrow', armX);
    }

    _voltronThrowFloppy() {
        const v = this.voltron;
        const side = (v.attackIdx % 2 === 0) ? 1 : -1, size = v.scale / v.targetScale;
        const armX = v.x + side * HAND.floppy[0] * size;
        const armY = v.y + HAND.floppy[1] * size;
        const targetX = this._throwAt();
        const targetY = TURRET_BASE_Y - 4;
        const flight = 60, gravity = 0.05;  // quicker than the mouse
        this.bossProjectiles.push({
            x: armX,
            y: armY,
            vx: (targetX - armX) / flight,
            vy: (targetY - armY) / flight - gravity * flight / 2,
            kind: 'floppy',
            rot: 0,
            rotSpeed: 0.4,
            life: 180,
            gravity,
            damage: 1,
        });
        v._throwingArm = side;
        v._throwingArmT = 14;
        this._heard('crtronThrow', armX);
    }

    // A blast across the whole room cannot be dodged from a fixed gun, so it can
    // be stopped: keep hitting him while his screen charges and it never comes.
    _breakBsodCharge() {
        if (!(this._bsodWaveT > BSOD_IMPACT) || --this._bsodHitsLeft > 0) return;
        this._bsodWaveT = 0;
        this._bsodThunderPending = 0;
        this.voltron._bsodCharge = 0;
        this.voltron.hurtT = 30;
        this.bossBark = { text: 'ABORT, RETRY, FAIL?', age: 0, maxAge: 90 };
        this._hushCharge();
        audio.sfx?.('bsodAbort');
    }

    // Broken off, the whine must not go on rising as if the wave were still to come.
    _hushCharge() { audio.hush?.('bsodCharge'); }

    _voltronBsodWave() {
        // R529: BSOD wave telegraph — he charges up in plain sight, then it fires.
        this._bsodWaveT = BSOD_IMPACT + BSOD_CHARGE;
        this._bsodHitsLeft = 5;
        const v = this.voltron;
        if (v) {
            v._bsodCharge = BSOD_CHARGE;     // fists up, screen glowing, until it comes
        }
        this.bossBark = { text: 'INITIALIZING BLUE SCREEN', age: 0, maxAge: 90 };
        audio.sfx?.('bsodCharge');           // rises for exactly as long as he charges
        // The blast is heard on the actual wave-impact frame (handled in tick)
        this._bsodThunderPending = BSOD_CHARGE;
    }

    _tickBossProjectiles() {
        for (let i = this.bossProjectiles.length - 1; i >= 0; i--) {
            const b = this.bossProjectiles[i];
            // R527: record trail point every other frame (up to 6 points)
            if ((b.life & 1) === 0) {
                if (!b._trail) b._trail = [];
                b._trail.push({ x: b.x, y: b.y });
                if (b._trail.length > 6) b._trail.shift();
            }
            if (b.gravity) b.vy += b.gravity;
            b.x += b.vx;
            b.y += b.vy;
            b.rot += b.rotSpeed;
            b.life--;
            // One that misses the gun breaks on the sandbags
            if (b.y > NEST_Y + 18) {
                this.explosions.push({ x: b.x, y: b.y, age: 0, maxAge: 12, size: 24, front: true });
                this._heard('crtSmash', b.x, 0.6);
                this.bossProjectiles.splice(i, 1);
                continue;
            }
            // Despawn on floor or off-screen
            if (b.life <= 0 || b.y > RAIL_Y + 8 || b.x < -20 || b.x > GAME.W + 20) {
                this.bossProjectiles.splice(i, 1);
                continue;
            }
            // Check turret hit zone (around the turret head)
            const tx = GAME.W / 2;
            const ty = TURRET_BASE_Y - 8;
            // Only on the way down: they leave his hands right next to the rig
            if (b.vy > 0 && Math.abs(b.x - tx) < 18 && Math.abs(b.y - ty) < 16) {
                this._bossProjectileHit(b);
                this.bossProjectiles.splice(i, 1);
            }
        }
        // BSOD wave tick
        if (this._bsodWaveT > 0) {
            this._bsodWaveT--;
            if (this._bsodWaveT === BSOD_IMPACT && this.player.iframes <= 0) {
                const dmg = relicHurt(this.player, 1);
                this.player.hp -= dmg;
                // R706: report damage so the noDamage medal isn't free
                if (this.game) this.game.stageStats.damageTaken += dmg;
                this.player.iframes = 60;
                this.screenShake = Math.max(this.screenShake, 10);
                audio.sfx?.(this.player.character === 'bonzi' ? 'gorillaHurt' : 'playerHit');
                if (this.player.hp <= 0) this._onRigDown();
            }
        }
        // R529: deferred blast sfx fires on the wave-impact frame
        if (this._bsodThunderPending > 0) {
            this._bsodThunderPending--;
            if (this._bsodThunderPending === 0) audio.sfx?.('bsodBlast');
        }
    }

    _bossProjectileHit(b) {
        const p = this.player;
        if (p.iframes > 0) { this._heard('crtSmash', b.x, 0.6); return; }
        const dmg = relicHurt(p, b.damage || 1);
        p.hp -= dmg;
        if (p.hp > 0) this._heard('rigHit', b.x);          // the last one is rigDown
        // R706: report damage so the noDamage medal isn't free
        if (this.game) this.game.stageStats.damageTaken += dmg;
        p.iframes = 60;
        this.screenShake = Math.max(this.screenShake, 5);
        audio.sfx?.(this.player.character === 'bonzi' ? 'gorillaHurt' : 'playerHit');
        if (p.hp <= 0) this._onRigDown();
    }

    // R708: shared rig-death path (was duplicated across the three damage
    // sites — the BSOD-wave copy still played the generic 'die' sting that
    // R566m replaced elsewhere; unified on 'playerDeath'). A life is a full
    // emplacement repair, from the shared pool in duo (game.sharedLives); the
    // game is over once there are none left (update() re-fires the fade in duo —
    // see the R707 fade-swallow note). R730: alone too. This was the one stage
    // where the first death ended the run, however many lives he had.
    _onRigDown() {
        audio.sfx?.('playerDeath');
        audio.sfx?.('rigDown');
        achievements.countLifeDeath();   // R695: lifetime STATS counter
        const g = this.game;
        if (g) g.totalDeaths++;
        if (this.duo && g) {
            // CARRY ON parity: a rig down is the whole team down once
            if (g.coopStageStats) g.coopStageStats.partnerDeathsThisStage++;
            if (g.sharedLives > 0) {
                g.sharedLives--;
                this._repairRig();
            }
            // pool empty: hp stays 0 — update() takes it from here
            return;
        }
        if (this.player.lives > 0) {
            this.player.lives--;
            this._repairRig();
        } else if (g) g._fadeTo?.('gameOver');
    }

    _repairRig() {
        // A spare life alone patches the gun up; the shared ones are fewer for two.
        this.player.hp = this.duo ? this.player.maxHp : Math.ceil(this.player.maxHp / 2);
        this.player.iframes = 120;
        this._rigRepairT = 120;          // heard a little later, see update
        this.screenShake = Math.max(this.screenShake, 10);
    }

    _tickBossBark() {
        if (this.bossBark) {
            this.bossBark.age++;
            if (this.bossBark.age >= this.bossBark.maxAge) this.bossBark = null;
        }
    }

    _killMonster(m, pIdx = 0) {
        m.alive = false;
        m.deathT = 0;
        // R708: credit the shot's owner (duo P2 fires too)
        const owner = this.players[pIdx] || this.player;
        owner.kills++;
        owner.score += m.isBoss ? 1000 : 100;
        const ms = depthScale(m.t);
        const cx = depthX(m.lane, m.t);
        this._heard('dieMonitor', cx, 0.75 + 0.25 * m.t);
        const cy = depthY(m.t) - m.h * 1.5 * ms / 2;
        // R567f: bigger death payoff — the painted fireball, 3 late sparks and
        // a few pieces of him (reuse casing physics — they tumble + gravity).
        this.explosions.push({ x: cx, y: cy, t: m.t, age: 0, maxAge: 22, size: 52 });
        // Secondary chained sparks
        for (const [dx, dy, late] of [[-9, 2, 3], [8, -6, 6], [2, 7, 9]]) {
            this.explosions.push({
                x: cx + dx * ms, y: cy + dy * ms, t: m.t,
                age: -late, maxAge: 14, small: true,
            });
        }
        // 5 pieces fly outward, tumble + gravity.
        const shardCount = m.isBoss ? 8 : 5;
        for (let i = 0; i < shardCount; i++) {
            const ang = (i / shardCount) * Math.PI * 2 + Math.random() * 0.4;
            const speed = 1.5 + Math.random() * 1.5;
            this.casings.push({
                x: cx + (Math.random() - 0.5) * 3,
                y: cy + (Math.random() - 0.5) * 3,
                vx: Math.cos(ang) * speed,
                vy: Math.sin(ang) * speed - 1.2,
                rot: Math.random() * Math.PI,
                rotSpeed: 0.2 + Math.random() * 0.4,
                life: 55,
                gravity: 0.20,
                floor: depthY(m.t) - 1,
                shard: true,           // a piece of the monitor, not brass
            });
        }
        this.screenShake = Math.max(this.screenShake, m.isBoss ? 8 : 5);
    }

    _tickMonsters() {
        for (const m of this.monsters) {
            if (!m.alive) {
                if (m.deathT != null) m.deathT++;
                continue;
            }
            if (m.hitFlash > 0) m.hitFlash--;
            // Advance toward camera in depth space
            m.t += m.speed;
            // Reached the camera — attack the turret
            if (m.t >= 1.0) {
                this._monsterReachedTurret(m);
                m.alive = false;
                m.deathT = 0;
                continue;
            }
            // Walk-cycle stride drives leg bob, and what is heard of them: feet and the hum of
            // the tube, louder the nearer they are, from the side they come up on.
            const foot = Math.floor((m._stride || 0) / Math.PI);
            m._stride = (m._stride || 0) + 0.08 + m.t * 0.05;
            const x = depthX(m.lane, m.t);
            if (Math.floor(m._stride / Math.PI) !== foot) this._heard('stepMetal', x, 0.2 + 0.8 * m.t);
            m._humT = (m._humT ?? 40 + Math.random() * 160) - 1;
            if (m._humT <= 0) { m._humT = 170 + Math.random() * 170; this._heard('crtHum', x, 0.5 + 0.5 * m.t); }
        }
        this.monsters = this.monsters.filter(m => m.alive || (m.deathT != null && m.deathT < 40));
    }

    _monsterReachedTurret(m) {
        const p = this.player;
        if (p.iframes > 0) { this._heard('dieMonitor', depthX(m.lane, 1), 0.8); return; }
        const dmg = relicHurt(p, 1);
        p.hp -= dmg;
        // R706: report damage so the noDamage medal isn't free
        if (this.game) this.game.stageStats.damageTaken += dmg;
        p.iframes = 60;
        this.screenShake = Math.max(this.screenShake, 6);
        this.explosions.push({ x: depthX(m.lane, 1), y: RAIL_Y - 24, age: 0, maxAge: 20, size: 44, front: true });
        this._heard('explode', depthX(m.lane, 1));
        audio.sfx?.(this.player.character === 'bonzi' ? 'gorillaHurt' : 'playerHit');
        if (p.hp <= 0) this._onRigDown();
    }

    _tickWave() {
        // R567h: nameplate countdown ticks every frame regardless of wave
        // state — once activated it ticks down whether Voltron has spawned
        // or not. The slide-in + hold + fade-out animation must complete
        // without being stuck if a Voltron spawn cuts the spawn-loop short.
        if (this._bossNameplateT > 0) this._bossNameplateT--;
        if (this.waveIdx >= WAVES.length) return;
        // Nobody can shoot what he cannot see: on a very slow line the waves wait for their
        // picture, though never longer than ten seconds.
        if (this._heldT < 600 && !sprites.settled(['r729_crt_walk', 'r729_turret_gun'])) { this._heldT++; return; }
        const wave = WAVES[this.waveIdx];
        const endingBreak = this.waveBreakT > 0;
        if (endingBreak && --this.waveBreakT > 0) return;
        if (wave.isVoltron) {
            if (!this.voltron && !this._voltronSpawned) {
                this._spawnVoltron();
                this._voltronSpawned = true;
            }
            return;
        }
        if (this.waveSpawned >= wave.count) return;
        // No second hidden gap after the countdown. Later enemies retain
        // their authored cadence, count, speed and health.
        if (endingBreak) this.waveSpawnT = wave.gap;
        else this.waveSpawnT++;
        if (this.waveSpawnT >= wave.gap) {
            this.waveSpawnT = 0;
            this._spawnMonster(wave);
            this.waveSpawned++;
        }
    }

    _startWaveBreak() {
        const bossNext = !!WAVES[this.waveIdx]?.isVoltron;
        this.waveSpawnT = 0;
        this.waveBreakT = bossNext ? BOSS_APPROACH_FRAMES : WAVE_BREAK_FRAMES;
        this.waveBreakTotal = this.waveBreakT;
        this._waveBreakCleared = true;
        // The old 128–140-frame empty intervals allowed a full cooldown.
        // Make that recovery an explicit clear reward when shortening them.
        // Both gunners keep their aim, ammo, score, health and repair pool.
        for (const p of this.players) {
            if (p.overheated && p.heat > READY_HEAT) this._heard('mgReady', this._pivotXFor(p));
            p.heat = 0;
            p.overheated = false;
        }
        // With two, each cleared wave also repairs a heart, and two before CRTRON.
        // Alone he has spare lives for that: with both, holding the trigger down
        // without ever aiming won the stage.
        // Not a gun the last monster just destroyed: at one heart it was alive
        // again, and a duo with no lives left never got its game over.
        const before = this.player.hp;
        if (before > 0 && this.duo) this.player.hp = Math.min(this.player.maxHp, before + (bossNext ? 2 : 1));
        this._repaired = this.player.hp - before;
        if (bossNext) {
            this._bossNameplateT = BOSS_APPROACH_FRAMES;
            audio.sfx?.('bossSpotted');
            audio.setMusicIntensity?.('high');     // the music steps back, as for every boss
        } else {
            audio.sfx?.('pickup');
        }
    }

    _spawnVoltron() {
        // The Voltron boss lives in 2D screen-coords (not depth-receding).
        // Anchored at the back-center of the room; "approaches" by growing
        // its scale as it advances over time.
        this.voltron = {
            x: GAME.W / 2,                // center anchor x (screen coords)
            y: VOLTRON_Y,                 // base y (feet on the floor)
            scale: 0.35,                  // grows over intro
            targetScale: 0.9,
            // R708: duo scales the boss 1.25x (half strength vs regulars,
            // same convention as R699/R707)
            hp: Math.ceil(VOLTRON_HP * this._diffBossHp * this._duoBossMul),
            maxHp: Math.ceil(VOLTRON_HP * this._diffBossHp * this._duoBossMul),
            hitFlash: 0,
            hurtT: 0,                     // ticks left in the reeling pose
            phase: 1,
            // Attack pattern state
            // Grow-in remains 90f, then a full second before the first
            // attack. Subsequent phase-one/two cadences stay 75f/45f.
            attackCD: 60,
            attackIdx: 0,
            barkCD: 180,
            barkIdx: 0,
            // Footstep bob
            stride: 0,
            // Stomp shake on each foot down
            stompPhase: 0,
            // Intro sequence
            introT: 90,
            // Boss bark on spawn
        };
        this.bossBark = { text: VOLTRON_BARKS[0], age: 0, maxAge: 120 };
        audio.sfx?.('bossEntrance');
        // R546: swap to dedicated CRTRON boss track. playTrack handles a
        // 350ms crossfade so steelTongues ramps out as gears ramps in.
        audio.playTrack?.('gears');
    }

    _spawnMonster(wave) {
        const isBoss = !!wave.isBoss;
        const lane = isBoss ? 0.5 : Math.random();
        const m = {
            t: 0.02,
            lane,
            w: isBoss ? 48 : MONSTER_W,
            h: isBoss ? 56 : MONSTER_H,
            speed: MONSTER_BASE_SPEED * wave.speedMul,
            // R708: duo scales monster HP 1.5x (same convention as the
            // platformer's R699 duoHpMult and beatem_up's R707).
            hp: Math.ceil(MONSTER_HP_BASE * wave.hpMul * this._diffEnemyHp * this._duoEnemyMul),
            maxHp: Math.ceil(MONSTER_HP_BASE * wave.hpMul * this._diffEnemyHp * this._duoEnemyMul),
            hitFlash: 0,
            alive: true,
            isBoss,
            _stride: Math.random() * Math.PI * 2,
            // R567: each one gets one of four screens, so a wave is not ten copies
            // of one: blue screen, warning, green terminal, virus.
            _screen: Math.floor(Math.random() * 4),
        };
        this.monsters.push(m);
    }

    _checkWaveClear() {
        if (this.waveIdx >= WAVES.length) return;
        const wave = WAVES[this.waveIdx];
        if (wave.isVoltron) {
            // Voltron must be dead AND the post-death animation must finish
            if (this.voltron && this.voltron.hp <= 0) {
                if (this._voltronDeathT > 0) {
                    this._voltronDeathT--;
                    // R528: countdown death flash + stamp timers
                    if (this._voltronDeathFlash > 0) this._voltronDeathFlash--;
                    if (this._voltronDeathT === 105) {
                        // Fire the white flash
                        this._voltronDeathFlash = 18;
                        this.screenShake = Math.max(this.screenShake, 16);
                        audio.sfx?.('explosion');
                    }
                    if (this._voltronDeathT === 90) {
                        this._voltronStampT = 120;
                    }
                    if (this._voltronStampT > 0) this._voltronStampT--;
                    if (this._voltronStampT === 113) audio.sfx?.('rankStamp');      // comes down in 7 ticks, see drawStamp
                } else {
                    this.voltron = null;
                    this._heap = true;            // he stays where he fell
                    this.waveIdx++;
                    this.phase = 'clear';
                    this.clearT = 0;
                    // R706: credit the clear (see beatem_up — engines never
                    // route through _onStageClear, so stage 25 never entered
                    // runStats.stagesCleared and CRTRON was unearnable).
                    if (this.game) this.game._creditStageClear?.();
                    audio.sfx?.('bossDefeated');
                }
            }
            return;
        }
        if (this.waveSpawned >= wave.count && this.monsters.every(m => !m.alive)) {
            this.waveIdx++;
            this.waveSpawned = 0;
            this._startWaveBreak();
        }
    }

    _onStageComplete() {
        if (!this.game) return;
        // Award the kill counts to the global player stats so achievements
        // tick + post-stage report inherits them. R708: sum every gunner
        // (duo P2's kills would silently vanish otherwise).
        if (this.game.player) {
            for (const pl of this.players) {
                this.game.player.kills = (this.game.player.kills || 0) + pl.kills;
                this.game.player.score = (this.game.player.score || 0) + pl.score;
            }
        }
        // Route to stage-clear (just falls back to title for this standalone
        // post-game stage; nextStage logic in the stage data overrides if set).
        if (this.data.nextStage) {
            this.game._pendingStage = this.data.nextStage;
        }
        this.game.storyTimer = 0;
        this.game.scene = 'stageCard';
    }

    // =========== draw ===========
    draw() {
        const ctx = this.ctx;
        ctx.save();
        if (this.screenShake > 0) {
            const k = this.screenShake * (this.game?.camera?.shakeScale ?? 1);
            ctx.translate(Math.round((Math.random() - 0.5) * k), Math.round((Math.random() - 0.5) * k));
        }
        ctx.imageSmoothingEnabled = false;
        this._drawBg();
        this._drawRoom();
        // Render in depth order: far → near (so closer occludes farther)
        const drawable = [
            ...this.monsters.map(m => ({ kind: 'monster', m, t: m.t })),
            ...this.explosions.filter(e => e.t != null).map(e => ({ kind: 'explosion', e, t: e.t })),
        ].sort((a, b) => a.t - b.t);
        for (const d of drawable) {
            if (d.kind === 'monster') this._drawMonster(d.m);
            else this._drawExplosion(d.e);
        }
        this._drawCasings(true);
        this._drawVoltron();
        for (const e of this.explosions) if (e.t == null && !e.front) this._drawExplosion(e);
        // In front of all of it the sandbags, and over them whatever is on our side
        const nest = sprites.images.get('r729_turret_nest');
        if (nest) ctx.drawImage(nest, (GAME.W - nest.width) / 2, NEST_Y);
        for (const b of this.bullets) this._drawBullet(b);
        for (const p of this.players) this._drawGun(p);
        this._drawGrenades();
        this._drawBossProjectiles();
        for (const e of this.explosions) if (e.front) this._drawExplosion(e);
        this._drawSmoke();
        this._drawCasings(false);
        this._drawVoltronHud();
        this._drawDamageNumbers();
        this._drawCrosshair();
        this._drawHud();
        ctx.restore();
        if (this._introT > 0) this._drawIntro();
        if (this.phase === 'clear') this._drawClear();
    }

    _drawBg() {
        const ctx = this.ctx;
        if (this.bgImg) {
            // Shown at its own size; what sticks out on every side is for screen shake
            const img = this.bgImg;
            ctx.drawImage(img, (GAME.W - img.width) / 2, (GAME.H - img.height) / 2);
        } else {
            // Dim warehouse
            ctx.fillStyle = '#0a0a14';
            ctx.fillRect(0, 0, GAME.W, GAME.H);
        }
    }

    _drawRoom() {
        const ctx = this.ctx;
        // Floor lines for depth, only while the painted hall has not arrived.
        if (!this.bgImg) {
            ctx.save();
            ctx.strokeStyle = '#3a3a48';
            ctx.lineWidth = 1;
            const railCount = 6;
            for (let i = 1; i <= railCount; i++) {
                const tRail = i / (railCount + 1);
                const y = depthY(tRail);
                ctx.globalAlpha = 0.3 + 0.5 * tRail;
                const halfW = 20 + tRail * (GAME.W / 2 - 10);
                ctx.beginPath();
                ctx.moveTo(VANISH_X - halfW, y);
                ctx.lineTo(VANISH_X + halfW, y);
                ctx.stroke();
            }
            ctx.globalAlpha = 0.45;
            ctx.beginPath();
            ctx.moveTo(0, RAIL_Y); ctx.lineTo(VANISH_X, VANISH_Y);
            ctx.moveTo(GAME.W, RAIL_Y); ctx.lineTo(VANISH_X, VANISH_Y);
            ctx.moveTo(0, BACK_WALL_Y - 30); ctx.lineTo(VANISH_X, VANISH_Y);
            ctx.moveTo(GAME.W, BACK_WALL_Y - 30); ctx.lineTo(VANISH_X, VANISH_Y);
            ctx.stroke();
            ctx.restore();
        }
    }

    // One picture from the sheet of small things, its middle at (x, y).
    _bit(col, row, x, y, alpha = 1) {
        const img = sprites.images.get('r729_turret_bits');
        if (!img) return;
        const ctx = this.ctx, was = ctx.globalAlpha;
        ctx.globalAlpha = was * alpha;
        ctx.drawImage(img, col * 24, row * 24, 24, 24, Math.round(x) - 12, Math.round(y) - 12, 24, 24);
        ctx.globalAlpha = was;
    }

    // R729: a gunner's gun, turned to the aim. The barrel is a piece of its own
    // under the breech, so it can jump back with every shot.
    _drawGun(p) {
        const ctx = this.ctx, g = this._gunPose(p), n = Math.abs(g.turn);
        const img = sprites.images.get(p.character === 'bonzi' ? 'r729_turret_gun_bonzi' : 'r729_turret_gun');
        if (img) {
            const at = 49 - g.back - (p.muzzleFlashT || 0), a = n * GUN_STEP;
            ctx.save();
            ctx.translate(g.px, GUN_PIVOT_Y);
            if (g.turn < 0) ctx.scale(-1, 1);
            ctx.drawImage(img, n % 7 * 38, 252 + (n / 7 | 0) * 38, 38, 38,
                Math.round(Math.sin(a) * at) - 19, Math.round(-Math.cos(a) * at) - 19, 38, 38);
            ctx.drawImage(img, n % 7 * 84, (n / 7 | 0) * 84, 84, 84, -42, -42, 84, 84);
            ctx.restore();
        }

        // Muzzle flash: the painted star and flame, and its light on the bags
        if (p.muzzleFlashT > 0) {
            const fT = p.muzzleFlashT / 4;
            const fx = Math.sin(g.ang), fy = -Math.cos(g.ang);
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            ctx.globalAlpha = fT * 0.4;
            const grad = ctx.createRadialGradient(g.x, g.y, 2, g.x, g.y, 34);
            grad.addColorStop(0, '#ffb050');
            grad.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = grad;
            ctx.fillRect(g.x - 34, g.y - 34, 68, 68);
            ctx.restore();
            const flame = sprites.images.get(p.muzzleFlashT > 2 ? 'fx_muzzle_2' : 'fx_muzzle_1');
            if (flame) {
                ctx.save();
                ctx.translate(Math.round(g.x), Math.round(g.y));
                ctx.rotate(g.ang - Math.PI / 2);
                ctx.drawImage(flame, 1, -flame.height / 2);
                ctx.restore();
            }
            if (p.muzzleFlashT > 1) this._bit(p.muzzleFlashT > 2 ? 0 : 1, 3, g.x + fx * 2, g.y + fy * 2);
        }

        // Heat gauge beside the gun — duo P1's on the left, everyone else's on the right.
        // Cold, there is nothing to show: empty it looked like a hole in the sandbags.
        if (p.heat > 0 || p.overheated) {
            const hx = g.px + (this.duo && p.pIdx !== 1 ? -40 : 37);
            const hy = GUN_PIVOT_Y - 20;
            ctx.fillStyle = '#0a0a14';
            ctx.fillRect(hx - 1, hy - 1, 5, 16);
            const fillH = Math.round((p.heat / OVERHEAT_MAX) * 14);
            ctx.fillStyle = p.overheated ? '#ff4040' :
                            p.heat > OVERHEAT_MAX * 0.7 ? '#ffa030' : '#ffe070';
            ctx.fillRect(hx, hy + 14 - fillH, 3, fillH);
        }
        // Steam from the breech when overheated
        if (p.overheated) {
            for (let i = 0; i < 3; i++) {
                const rise = (this.t + i * 8) % 24;
                this._bit(rise < 10 ? 5 : 4, 3, g.px + Math.sin(g.ang) * 28 + ((i * 7) % 5 - 2) * 2,
                    GUN_PIVOT_Y - Math.cos(g.ang) * 28 - rise, 0.7 * (1 - rise / 24));
            }
        }
    }

    _drawMonster(m) {
        const img = sprites.images.get('r729_crt_walk');
        if (!img) return;
        const ctx = this.ctx;
        const scale = depthScale(m.t);
        const cx = depthX(m.lane, m.t);
        const baseY = Math.round(depthY(m.t));
        // The size painted for this distance, drawn pixel for pixel
        const want = m.h * 1.5 * scale;
        let row = 0, sy = 0;
        while (row < CRT_SIZES.length - 1 && CRT_SIZES[row + 1] <= want + 1) sy += CRT_SIZES[row++];
        const h = CRT_SIZES[row];
        // Painted turned a little to the left; on that side of the hall they are
        // mirrored, so everyone looks at the gun. His screen is over the hit area.
        const flip = m.lane < 0.5;
        const x = Math.round(cx + (flip ? -3 : 3) * scale);
        let alpha = 1, col = 8, flash = 0, y = baseY;
        if (m.alive) {
            // Two steps, and a pixel up in the middle of each
            const stride = ((m._stride || 0) / (Math.PI * 2)) * 4;
            col = (m._screen || 0) * 2 + (Math.floor(stride) & 1);
            y -= Math.floor(stride * 2) & 1;
            if (m.hitFlash > 0 && m.hitFlash % 2 === 0) flash = 0.7;
        } else if (m.deathT < 3) {
            col = (m._screen || 0) * 2;
            flash = 0.9;
        } else {
            alpha = Math.min(1, (40 - m.deathT) / 10);      // what is left of him, then gone
        }
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(x, y - h);
        if (flip) ctx.scale(-1, 1);
        ctx.drawImage(img, col * 48, sy, 48, h, -24, 0, 48, h);
        if (flash) {
            // A hit lights up the picture itself
            ctx.globalAlpha = flash;
            ctx.drawImage(sprites.silhouette('r729_crt_walk', '#ffffff'), col * 48, sy, 48, h, -24, 0, 48, h);
        }
        ctx.restore();

        // HP bar above (skip if dying)
        if (m.alive && m.hp < m.maxHp) {
            const bw = Math.round(m.w * scale), bx = Math.round(cx - bw / 2);
            ctx.fillStyle = '#2a0a14';
            ctx.fillRect(bx, y - h - 3, bw, 2);
            ctx.fillStyle = '#ff5040';
            ctx.fillRect(bx, y - h - 3, Math.round((m.hp / m.maxHp) * bw), 2);
        }
    }

    _drawBullet(b) {
        const img = sprites.images.get('proj_bullet_2');
        if (!img) return;
        const ctx = this.ctx, k = Math.max(0.5, depthScale(b.t));
        ctx.save();
        ctx.translate(Math.round(b.x), Math.round(b.y));
        ctx.rotate(Math.atan2(b.ay - b.startY, b.ax - b.startX));
        // One behind the other: the shot and what is left of its light
        ctx.globalAlpha = 0.45;
        ctx.drawImage(img, -14 * k, -2 * k, 7 * k, 4 * k);
        ctx.globalAlpha = 1;
        ctx.drawImage(img, -7 * k, -2 * k, 7 * k, 4 * k);
        ctx.restore();
    }

    _drawGrenades() {
        for (const g of this.grenadeProjectiles) {
            this._bit(Math.floor((g.tumble || 0) / (Math.PI / 4)) & 7, 1, g.x, g.y);
        }
    }

    // R729: CRTRON himself, one painted picture per pose, standing on v.y.
    _drawVoltron() {
        const v = this.voltron, ctx = this.ctx;
        if (!v) {
            const heap = this._heap && sprites.images.get('r729_crtron_down');
            if (heap) ctx.drawImage(heap, GAME.W / 2 - VOLTRON_FEET.down, VOLTRON_Y - heap.height);
            return;
        }
        const calm = options.get('reducedMotion');
        let pose, side = 1, held = null;
        const kind = v.attackIdx % 3, blue = kind === 2 && v.phase === 2;
        if (v.hp <= 0) pose = this._voltronDeathT > 105 ? 'hurt' : 'down';
        else if (v._bsodCharge > 0) pose = 'charge';
        else if (v.hurtT > 0) pose = 'hurt';
        else if (v._throwingArmT > 0) { pose = 'open'; side = v._throwingArm; }
        else if (v.introT <= 0 && v.attackCD <= 18 && !blue) {
            // What he is about to throw is in his hand first: monitor or floppy
            const left = v.attackIdx % 2 === 1;
            pose = kind === 0 ? 'throw' : 'open';
            side = (kind === 0) === left ? -1 : 1;
            held = kind === 0 ? null : 'floppy';
        } else pose = ['idle', 'step_1', 'idle', 'step_2'][Math.floor(v.stride / (Math.PI / 2)) & 3];

        // A pose that has not arrived must not make him invisible.
        if (!sprites.has(`r729_crtron_${pose}`)) pose = 'idle';
        const name = `r729_crtron_${pose}`, size = v.scale / v.targetScale;
        let img = sprites.images.get(name);
        if (!img) return;
        let w = img.width, h = img.height;
        if (size < 1) {     // on his way up the hall, in a few steps of size
            const k = Math.round(size * 16) / 16;
            w = Math.round(w * k); h = Math.round(h * k);
            img = sprites.fitted(name, w, h) || img;
        }
        const feet = VOLTRON_FEET[pose] * w / sprites.width(name);
        let x = v.x, y = Math.round(v.y);
        if (pose === 'hurt' && !calm) x += (this.t >> 1 & 1) ? 1 : -1;
        if (pose === 'charge') {
            // The light of his screen in the hall
            const cT = (BSOD_CHARGE - v._bsodCharge) / BSOD_CHARGE, cR = 40 + cT * 26, cy = y - 78;
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            ctx.globalAlpha = 0.45 + cT * 0.3;
            const grad = ctx.createRadialGradient(x, cy, 0, x, cy, cR);
            grad.addColorStop(0, '#4080ff');
            grad.addColorStop(0.5, '#0040a0');
            grad.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.arc(x, cy, cR, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
        }
        ctx.save();
        ctx.translate(x, y);
        if (side < 0) ctx.scale(-1, 1);
        ctx.drawImage(img, -Math.round(feet), -h);
        if (held) {
            const f = sprites.images.get('floppy_1');
            if (f) ctx.drawImage(f, HAND.floppy[0] - f.width / 2, HAND.floppy[1] - f.height / 2 - 6);
        }
        // A hit lights up the picture itself: one flash, then an even light under held fire
        const lit = size === 1 ? hitLight(this.t, v._hitAt, v._flashAt) : 0;
        if (lit > 0) {
            ctx.globalAlpha = lit * 0.35;
            ctx.drawImage(sprites.silhouette(name, '#ffffff'), -Math.round(feet), -h);
        }
        ctx.restore();
    }

    // What he says and the overlays of the fight, over everything else.
    _drawVoltronHud() {
        const v = this.voltron;
        if (!v) return;
        const ctx = this.ctx;
        // R542: CRTRON's HP bar is part of the HUD (see _drawHud), in front of
        // the gun that used to hide the middle of it.
        // Boss bark speech bubble; the verdict takes its place
        if (this.bossBark && !(this._voltronStampT > 0)) {
            const b = this.bossBark;
            const fade = b.age > b.maxAge - 30 ? (b.maxAge - b.age) / 30 :
                         b.age < 10 ? b.age / 10 : 1;
            ctx.save();
            ctx.globalAlpha = Math.max(0, Math.min(1, fade));
            const txt = '"' + b.text + '"';
            const bx = GAME.W / 2;
            const by = 31;
            // Background
            const bw = txt.length * 6 + 12;
            ctx.fillStyle = '#fff';
            ctx.fillRect(bx - bw / 2, by - 3, bw, 11);
            ctx.fillStyle = '#1a0a14';
            ctx.fillRect(bx - bw / 2, by - 3, bw, 1);
            ctx.fillRect(bx - bw / 2, by + 7, bw, 1);
            ctx.fillRect(bx - bw / 2, by - 3, 1, 11);
            ctx.fillRect(bx + bw / 2 - 1, by - 3, 1, 11);
            // Tail pointing down at his head
            ctx.fillStyle = '#fff';
            ctx.fillRect(bx - 2, by + 8, 4, 2);
            ctx.fillRect(bx - 1, by + 10, 2, 2);
            drawText(ctx, txt, bx, by, '#1a0a14', 1, 'center');
            ctx.restore();
        }
        // R528: dramatic boss-death overlays
        if (this._voltronDeathFlash > 0 && !options.get('reducedMotion')) {
            const fT = this._voltronDeathFlash / 18;
            ctx.save();
            ctx.globalAlpha = fT * 0.4;
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, GAME.W, GAME.H);
            ctx.restore();
        }
        if (this._voltronStampT > 0) {
            drawStamp(ctx, 'SYSTEM HALTED', 120 - this._voltronStampT, this._voltronStampT, 34);
        }
        // BSOD wave flash
        if (this._bsodWaveT > 0) {
            const t = this._bsodWaveT, charging = t > BSOD_IMPACT;
            // Pulse twice, slowly, while he charges and once more as it lands
            const phase = Math.floor((60 - (charging ? BSOD_IMPACT + (t - BSOD_IMPACT) * 30 / BSOD_CHARGE : t)) / 8);
            const pulse = phase < 6 && (phase & 1) === 0;
            if (pulse) {
                ctx.save();
                ctx.globalAlpha = 0.5;
                ctx.fillStyle = '#0040a0';
                ctx.fillRect(0, 0, GAME.W, GAME.H);
                ctx.restore();
            }
            // What to do stays up for as long as it can be done.
            if (charging || pulse) {
                drawTextOutlined(ctx, charging ? 'SHOOT HIM TO STOP IT' : 'BLUE SCREEN',
                                 GAME.W / 2, GAME.H / 2 + 14, '#ffffff', '#0040a0', 1, 'center');
            }
        }
    }

    _drawBossProjectiles() {
        for (const b of this.bossProjectiles) {
            const turn = Math.floor(b.rot / (Math.PI / 4));
            if (b.kind === 'mouse') { this._bit(turn & 7, 0, b.x, b.y); continue; }
            const img = sprites.images.get(`floppy_${(turn & 3) + 1}`);
            if (img) this.ctx.drawImage(img, Math.round(b.x - img.width / 2), Math.round(b.y - img.height / 2));
        }
    }

    _drawDamageNumbers() {
        const ctx = this.ctx;
        for (const d of this.damageNumbers) {
            const fade = 1 - (d.age / d.maxAge);
            ctx.save();
            ctx.globalAlpha = Math.max(0, fade);
            const scale = d.big ? 2 : 1;
            drawTextOutlined(ctx, d.value, d.x, d.y, d.color, '#1a0a14', scale, 'center');
            ctx.restore();
        }
    }

    // Spent brass, or the pieces of a broken monitor
    _drawCasings(shards) {
        for (const c of this.casings) {
            if (!!c.shard === shards) this._bit((shards ? 4 : 0) + (Math.floor(c.rot / (Math.PI / 4)) & 3), 2, c.x, c.y);
        }
    }

    _drawSmoke() {
        for (const s of this.smokePuffs) {
            const tAge = s.age / s.maxAge;
            this._bit(tAge < 0.3 ? 5 : tAge < 0.65 ? 4 : 3, 3, s.x, s.y, (1 - tAge) * 0.5);
        }
    }

    // A spark for a hit, the painted fireball for everything bigger, both smaller
    // down the hall. `size` is its width in px close up.
    _drawExplosion(e) {
        // R528: explosions can have negative age (staggered spawn for death
        // sequence): not there yet.
        if (e.age < 0) return;
        const tAge = e.age / e.maxAge;
        const depthMul = depthScale(e.t ?? 1);
        if (e.small) {
            this._bit(depthMul < 0.5 || tAge > 0.5 ? 2 : 1, 3, e.x, e.y);
            return;
        }
        const w = Math.max(16, Math.round((e.size || 48) * depthMul / 4) * 4);
        const img = sprites.fitted(`ambient_explosion_${Math.min(4, Math.floor(tAge * 4) + 1)}`, w, w);
        if (img) this.ctx.drawImage(img, Math.round(e.x - w / 2), Math.round(e.y - w / 2));
    }

    _drawCrosshair() {
        // R708: one reticle per gunner
        for (const p of this.players) this._drawCrosshairFor(p);
    }

    _drawCrosshairFor(p) {
        const ctx = this.ctx;
        const x = Math.round(p.aimX);
        const y = Math.round(p.aimY);
        const pulse = 0.9 + Math.sin(this.t * 0.3) * 0.1;
        // R566b: painted crosshair sprite. Fall back to the procedural
        // bracket reticle if the asset hasn't loaded yet (hot-load safety).
        // R708: P2's is Bonzi purple, so the two crosshairs never read as one
        // gunner's.
        const img = p.pIdx === 1 ? sprites.silhouette('turret_crosshair', '#c060ff') : sprites.images.get('turret_crosshair');
        if (img) {
            ctx.save();
            ctx.globalAlpha = pulse;
            ctx.drawImage(img, x - 12, y - 12);
            ctx.restore();
            return;
        }
        const col = p.pIdx === 1 ? '#c060ff' : '#ff4040';
        ctx.save();
        ctx.globalAlpha = pulse;
        ctx.strokeStyle = col;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x - 8, y); ctx.lineTo(x - 3, y);
        ctx.moveTo(x + 3, y); ctx.lineTo(x + 8, y);
        ctx.moveTo(x, y - 8); ctx.lineTo(x, y - 3);
        ctx.moveTo(x, y + 3); ctx.lineTo(x, y + 8);
        ctx.stroke();
        ctx.fillStyle = col;
        ctx.fillRect(x, y, 1, 1);
        ctx.restore();
    }

    _drawHud() {
        const ctx = this.ctx;
        const p = this.player;
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        // Easy has 12 hearts. Size the backing and adjacent repair counter
        // from the actual count so extra hearts cannot overwrite the pool.
        const hpWidth = 8 + p.maxHp * 8;
        ctx.fillRect(4, 4, hpWidth, 10);
        drawHearts(ctx, 8, 6, p.hp, p.maxHp);
        if (this.voltron?.hp > 0) drawBossBar(ctx, this.voltron, { name: 'CRTRON' });
        // R708: the repairs left (duo: the shared pool) next to the rig hearts.
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        const repairX = 4 + hpWidth + 2;
        ctx.fillRect(repairX, 4, 20, 10);
        drawText(ctx, 'x' + Math.max(0, this.duo ? this.game?.sharedLives ?? 0 : p.lives),
                 repairX + 2, 6, '#ffcc80', 1, 'left');
        const total = WAVES.length;
        const txt = 'WAVE ' + Math.min(this.waveIdx + 1, total) + ' / ' + total;
        ctx.fillStyle = 'rgba(0,0,0,0.75)';     // a lamp of the hall hangs right behind it
        ctx.fillRect(GAME.W - 10 - textWidth(txt), 4, textWidth(txt) + 8, 10);
        drawText(ctx, txt, GAME.W - 6, 6, '#ffcc80', 1, 'right');
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        ctx.fillRect(GAME.W - 56, 16, 54, 10);
        // R708: score bezel shows the team total in duo (per-gunner split
        // still tracked internally for attribution/achievements).
        const hudScore = this.duo
            ? this.players.reduce((s, pl) => s + pl.score, 0)
            : p.score;
        drawText(ctx, String(hudScore).padStart(6, '0'), GAME.W - 6, 18, '#ffe070', 1, 'right');
        // The button that throws, by whatever name it has right now
        const key = actionPrompt('grenade', { compact: true }), keyW = textWidth(key);
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        ctx.fillRect(4, 15, 30 + keyW, 13);
        drawHudIcon(ctx, 'hud_grenade', 7, 16, !p.grenades);
        drawText(ctx, key, 17, 18, '#c0a8c8', 1, 'left');
        drawText(ctx, 'x' + p.grenades, 19 + keyW, 18, '#ffcc80', 1, 'left');
        // R708: P2's grenade count extends the same row in duo.
        if (this.duo && this.players[1]) {
            const x2 = 36 + keyW;
            ctx.fillStyle = 'rgba(0,0,0,0.55)';
            ctx.fillRect(x2, 15, 34, 13);
            drawText(ctx, 'P2', x2 + 2, 18, '#c060ff', 1, 'left');
            drawText(ctx, 'x' + this.players[1].grenades, x2 + 16, 18, '#ffcc80', 1, 'left');
        }
        // R708: per-gunner overheat banners in duo; solo keeps the classic
        // single center line.
        const blink = (this.t >> 3) & 1;
        if (blink) {
            if (this.duo) {
                if (this.players[0].overheated) {
                    drawTextOutlined(ctx, 'P1 OVERHEATED', GAME.W / 2, GAME.H - 44, '#ff4040', '#1a0a14', 1, 'center');
                }
                if (this.players[1]?.overheated) {
                    drawTextOutlined(ctx, 'P2 OVERHEATED', GAME.W / 2, GAME.H - 36, '#c060ff', '#1a0a14', 1, 'center');
                }
            } else if (p.overheated) {
                drawTextOutlined(ctx, 'OVERHEATED', GAME.W / 2, GAME.H - 36, '#ff4040', '#1a0a14', 1, 'center');
            }
        }
        // R708: what a repair cost
        if (this._rigRepairT > 0) {
            const a = Math.min(1, this._rigRepairT / 30);
            ctx.save();
            ctx.globalAlpha = a;
            drawTextOutlined(ctx, 'RIG REPAIRED  -1 LIFE', GAME.W / 2, GAME.H - 52, '#7cf49a', '#0a140a', 1, 'center');
            ctx.restore();
        }
        // Persistent control reminder through wave 1 — the 1.5s intro hint is
        // easy to blink past, and the crosshair-aim scheme reads as "broken"
        // to anyone expecting run-and-gun. Pin it low-center while the player
        // is still learning, then retire it once wave 2 begins. Independent of
        // the OVERHEATED blink above (different row) — a new player who melts
        // the gun in wave 1 needs the reminder most.
        if (this.waveIdx === 0 && this._introT <= 0) {
            this._drawControlHint(GAME.H - 24);
        }
        // R717: a short, readable recovery beat replaces an unexplained
        // empty arena. The shrinking rail shows exactly when action resumes.
        if (this.waveBreakT > 0 && this._introT <= 0 && !WAVES[this.waveIdx]?.isVoltron) {
            const seconds = Math.ceil(this.waveBreakT / 60);
            const header = !this._waveBreakCleared ? 'INCOMING'
                : `WAVE ${this.waveIdx} CLEAR${this._repaired ? `  +${this._repaired} HP` : ''}`;
            const detail = this._waveBreakCleared ? `COOLED - NEXT IN ${seconds}` : `WAVE 1 IN ${seconds}`;
            ctx.fillStyle = '#0a1216';
            ctx.fillRect(68, 38, 120, 26);
            drawText(ctx, header, GAME.W / 2, 42, '#ffe070', 1, 'center');
            drawText(ctx, detail, GAME.W / 2, 52, '#7cf49a', 1, 'center');
            ctx.fillStyle = '#284840';
            ctx.fillRect(72, 62, 112, 2);
            ctx.fillStyle = '#7cf49a';
            ctx.fillRect(72, 62, Math.ceil(112 * this.waveBreakT / this.waveBreakTotal), 2);
        }
        // R567h: boss-name plate during the pre-Voltron build-up. Slide-in
        // from top with red-glow + name reveal. Anchored at top-center,
        // independent of the boss-bark bubble which renders later.
        if (this._bossNameplateT > 0) {
            const npT = this._bossNameplateT;
            // Phases: first 15f slide-in + fade-in, next 60f hold, last 15f fade-out
            let npAlpha = 1;
            let npSlideY = 0;
            if (npT > 75) {              // first 15 frames (slide in)
                const t = (90 - npT) / 15;
                npAlpha = t;
                npSlideY = -12 * (1 - t);
            } else if (npT < 15) {       // last 15 frames (fade out)
                npAlpha = npT / 15;
            }
            ctx.save();
            ctx.globalAlpha = npAlpha;
            const bx = GAME.W / 2 - 60, by = 38 + npSlideY, bw = 120, bh = 24;
            // Backdrop
            ctx.fillStyle = '#0a0612';
            ctx.fillRect(bx, by, bw, bh);
            // Red top + bottom borders
            ctx.fillStyle = '#a02020';
            ctx.fillRect(bx, by, bw, 2);
            ctx.fillRect(bx, by + bh - 2, bw, 2);
            // "BOSS APPROACHING" header
            drawText(ctx, 'BOSS APPROACHING', GAME.W / 2, by + 4, '#a02020', 1, 'center');
            // Name with pulse
            const pulse = 0.7 + Math.sin(this.t * 0.18) * 0.3;
            ctx.globalAlpha = npAlpha * pulse;
            drawTextOutlined(ctx, 'CRTRON', GAME.W / 2, by + 13, '#ffe070', '#1a0000', 1, 'center');
            ctx.restore();
            if (this.waveBreakT > 0) {
                drawTextOutlined(ctx, 'WEAPONS COOLED' + (this._repaired ? `  +${this._repaired} HP` : ''),
                                 GAME.W / 2, 68, '#7cf49a', '#0a1216', 1, 'center');
            }
        }
    }

    _controlHintLines() {
        // Two of them, each with his own keys: an engine stage has no READY card.
        if (this.duo) return [1, 2].map(n => `P${n} ${duoPrompt(n, 'move')} AIM  ${duoPrompt(n, 'shoot')} FIRE  ${duoPrompt(n, 'grenade')} BOMB`);
        const prompt = action => actionPrompt(action, { compact: true });
        const actions = input.activeDevice === 'touch'
            ? `HOLD ${prompt('shoot')}  TAP ${prompt('grenade')}`
            : `HOLD ${prompt('shoot')} FIRE  ${prompt('grenade')} BOMB`;
        return [`${prompt('aim')} AIM`, actions];
    }

    _drawControlHint(y) {
        // One line at the very bottom if it fits, it covers less of the gun
        const both = this._controlHintLines(), whole = both.join('  ');
        const lines = textWidth(whole) <= GAME.W - 16 ? [whole] : both;
        if (lines.length === 1) y += 9;
        const wide = Math.min(GAME.W, Math.max(...lines.map(l => textWidth(l))) + 12);
        this.ctx.fillStyle = 'rgba(8,8,16,0.8)';
        this.ctx.fillRect(Math.round((GAME.W - wide) / 2), y - 4, wide, lines.length * 10 + 5);
        lines.forEach((line, row) => {
            // Named/rebound keyboard keys can be longer than face buttons.
            // Keep both rows inside the 256px canvas even for unusual keys.
            const scale = Math.min(1, (GAME.W - 16) / textWidth(line));
            drawText(this.ctx, line, GAME.W / 2, y + row * 10, '#c0a0d0', scale, 'center');
        });
    }

    _drawIntro() {
        const ctx = this.ctx;
        const dim = Math.min(1, this._introT / 30) * 0.7;
        ctx.fillStyle = `rgba(0,0,0,${dim})`;
        ctx.fillRect(0, 0, GAME.W, GAME.H);
        const titleY = GAME.H / 2 - 14;
        const subY = GAME.H / 2 + 4;
        const alpha = this._introT > 60 ? (90 - this._introT) / 30 :
                      this._introT < 20 ? this._introT / 20 : 1;
        ctx.save();
        ctx.globalAlpha = alpha;
        drawTextOutlined(ctx, 'HOLD THE LINE', GAME.W / 2, titleY, '#ffe070', '#1a0a14', 2, 'center');
        this._drawControlHint(subY);
        ctx.restore();
    }

    _drawClear() {
        const ctx = this.ctx;
        ctx.fillStyle = `rgba(0,0,0,${Math.min(0.7, this.clearT * 0.015)})`;
        ctx.fillRect(0, 0, GAME.W, GAME.H);
        if (this.clearT > 30) {
            const fade = (this.clearT - 30) / 30;
            ctx.save();
            ctx.globalAlpha = Math.min(1, fade);
            drawTextOutlined(ctx, 'LINE HELD', GAME.W / 2, GAME.H / 2 - 8, '#ffe070', '#a82020', 2, 'center');
            // R708: duo reports the team total + per-gunner breakdown
            const killsTotal = this.players.reduce((s, pl) => s + pl.kills, 0);
            drawText(ctx, 'TARGETS NEUTRALIZED: ' + killsTotal, GAME.W / 2, GAME.H / 2 + 8, '#a890b0', 1, 'center');
            if (this.duo && this.players[1]) {
                drawText(ctx, 'CLIPPY ' + this.players[0].kills + '   BONZI ' + this.players[1].kills,
                         GAME.W / 2, GAME.H / 2 + 20, '#80c0ff', 1, 'center');
            }
            if (this.clearT > 90) {
                const blink = (this.clearT >> 3) & 1;
                if (blink) drawText(ctx, `${actionPrompt('shoot', { compact: true })} TO CONTINUE`,
                                    GAME.W / 2, GAME.H - 16, '#fff', 1, 'center');
            }
            ctx.restore();
        }
    }
}
