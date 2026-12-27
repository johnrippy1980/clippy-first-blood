// Enemies. Grunts (4 types) + bosses (7). Behaviors are state machines
// driven by a per-frame update with the level and the player as inputs.

import { GAME, STATE, TILE } from './constants.js';
import { audio } from './audio.js';
import { particles, pixelRing } from './particles.js';
import { drawEnemyFrame, sprites, getSpriteDims } from './sprites.js';
import { drawText } from './pixelfont.js';
import { options } from './options.js';
import { callHim } from './heroes.js';
import { r720EnemyPose } from './r720-enemy-art.js';
import { EnemyDefeatSprites } from './r722-enemy-defeat.js';
import { R723_BOSS_DATA, r723BossPose, r723BossReleasePoint } from './r723-boss-art.js';
import { bossProjectileFamily, drawBossProjectile } from './r724-projectile-art.js';
import { drawHazard } from './r725-hazard-art.js';

// Running module-level counter of distinct "target lost" bubble events
// across the current stage. Read by EnemyManager.lostCount getter and used
// to drive the GHILLIE SUIT achievement. Reset each time EnemyManager.clear()
// fires (i.e. on stage start).
let _lostBubblesFired = 0;
const hero = () => globalThis.__game?.hero;      // who plays alone

// Pool of "where did the player go?" lines that enemies cycle through when
// the player ducks behind cover or into water. Picked at random per bubble
// instance so the screen doesn't repeat the same line across multiple enemies.
const LOST_TARGET_LINES = [
    'WHERE\'D HE GO?',
    'TARGET LOST',
    "DON'T SEE HIM",
    'MUST\'VE BEEN THE WIND',
    'CLIPPY? COME OUT',
    '...',
    'HMMMM',
    'WEIRD',
];

// R729: these bosses are painted looking to the right, so they are mirrored while
// Clippy is on their left. THE ALGORITHM has no front, the chopper always flies right.
export const FACES_RIGHT = new Set(['COPIER_3000', 'SHREDDER', 'CTRL_ALT_DEL', 'SPINDLER', 'BALLMER', 'GATES', 'CLIPPY_2', 'JOBS']);

// No body is left of these three: beaten, they are gone in a burst of light and paper.
// Where the story lets Ballmer and Gates get away (STAGES[n].bossEscapes), they run.
const VANISHES = new Set(['JOBS', 'BALLMER', 'GATES']);

// How a boss runs off: a leap with his legs apart, then they pass each other on the ground.
const LEAP = 7, STRIDE = 12;

// Where a machine burns once half its health is gone, and again at a quarter: px to
// the right of its middle and px above its feet, in the painting's own direction.
// The living show it in their stance instead (see Boss.draw).
const BURNS = {
    COPIER_3000: [[-26, 66], [14, 76]],
    SHREDDER: [[-16, 72], [22, 46]],
    CTRL_ALT_DEL: [[6, 82], [-14, 60]],
    CLIPPY_2: [[-12, 46], [4, 80]],
    HELICOPTER: [[-14, 82], [-74, 70]],
};

// Where a boss's shots leave the painting: his hand, mouth or barrel, measured the
// same way. The flight itself starts at the middle of his body box, as it always
// has; for its first ten ticks only the picture swings over from here.
const MUZZLES = {
    COPIER_3000: [36, 42], SHREDDER: [12, 36], CTRL_ALT_DEL: [38, 42], BALLMER: [6, 74], GATES: [22, 36],
    CLIPPY_2: [52, 44], ALGORITHM: [0, 50], JOBS: [38, 74],
};

// What is heard of each of them: a shot that goes in, now and then a cry, the end, and of
// the bosses the breath before an attack, the attack and the rage.
const STEEL = { hit: 'bossHit', die: 'breakMachine', windup: 'bossChargeTell', rage: 'rageMachine' };
const MAN = { hit: 'hit', cry: 'painHuman', die: 'enemyDie', windup: 'humanWindup', rage: 'rageHuman' };
const SOUNDS = {
    folder: { ...STEEL, hit: 'hitPaper', die: 'diePaper' },
    dive_bomber: { ...STEEL, hit: 'hitPaper', die: 'diePaper' },
    stapler: { ...STEEL, die: 'dieStapler' },
    cabinet: { ...STEEL, die: 'dieCabinet' },
    shielder: { ...STEEL, die: 'dieCabinet' },
    holepunch: STEEL,
    summoner: { ...STEEL, die: 'dieWire' },
    turret: { ...STEEL, die: 'dieTurret' },
    mortar: { ...STEEL, die: 'dieTurret' },
    sapper: { ...STEEL, die: 'dieTurret' },
    COPIER_3000: { ...STEEL, die: 'dieCopier', fire: 'boss_copier_fire' },
    SHREDDER: { ...STEEL, die: 'dieShredder', fire: 'boss_shredder_fire' },
    CTRL_ALT_DEL: { ...STEEL, die: 'dieServer', fire: 'boss_bsod_fire' },
    CLIPPY_2: { ...STEEL, die: 'dieChromeRobot', fire: 'boss_clippy2_fire' },
    HELICOPTER: { ...STEEL, die: 'chopperCrash' },
    ALGORITHM: { ...STEEL, hit: 'hitCrystal', die: 'dieCrystal', rage: 'shieldBreak', fire: 'boss_algorithm_fire' },
    SPINDLER: { ...MAN, die: 'bossDie', fire: 'boss_spindler_fire' },
    BALLMER: { ...MAN, fire: 'boss_ballmer_fire' },
    GATES: { ...MAN, fire: 'boss_gates_fire' },
    JOBS: { ...MAN, fire: 'boss_jobs_fire' },
    BONZI: { ...MAN, cry: 'gorillaHurt', die: 'gorillaDie', windup: 'gorillaWindup', rage: 'gorillaRage' },
};

// A shot that ends in the scenery, and how loud. What is not named here is a round, a disc
// or a clip: a tick on the wall.
const LANDS = {
    missile: ['explosion', 0.55], vial: ['vialBreak', 1], syringe: ['vialBreak', 1], banana: ['bananaStick', 1], banana_green: ['bananaStick', 1],
    popup: ['popupPop', 1], imac: ['hitCrystal', 1], chair: ['bossHit', 0.8], shard: ['hitCrystal', 0.4],
    paper: ['hitPaper', 0.3], strip: ['hitPaper', 0.3], ink: [], sweat: [], scream: [], bolt: [], apple: [],
};

// Enemies act in step: hole punches that were placed together fire on the same tick. The
// mixer takes a name only once at a time, so while the manager lets everybody act it
// collects what is asked for, and of those that sound alike the one nearest to the hero is
// heard, not whoever comes first in the list.
let ear = null;                 // where the hero is, meanwhile
let howling = null;             // the paper jet that was the last to dive
const asked = new Map();
function sfxFrom(name, x, gain, arg) {
    if (ear === null) { audio.sfxFrom(name, x, gain, arg); return; }
    const other = asked.get(name);
    if (!other || Math.abs(x - ear) < Math.abs(other[0] - ear)) asked.set(name, [x, gain, arg]);
}

// 0 to 1: how brightly his last hits light a boss up, CRTRON too. The first one is a
// flash, but held fire only keeps him a little lighter, or a machine gun would make a
// strobe of him. With reduced motion there is no flash at all.
export function hitLight(now, hitAt, flashAt) {
    const since = now - hitAt;
    if (!(since < 24)) return 0;
    const flash = options.get('reducedMotion') ? 0 : 1 - (now - flashAt) / 8;
    return Math.max(0.45, flash) * Math.min(1, (24 - since) / 12);
}

// Is there something to stand on right under this point?
const standsOn = (level, x, y) => level.isSolid(x, y) || level.tileAt(x, y) === TILE.PLATFORM;

// Grunt templates. `gait` is what they show while they move, `gaitEach` ticks a picture.
const TYPES = {
    folder: {
        sprite: 'folder', gait: ['folder', 'folder_walk_2', 'folder_walk_3', 'folder_walk_2'], gaitEach: 5,
        w: 14, h: 12,
        hp: 2, contactDmg: 1, score: 100,
        speed: 0.9, behavior: 'fly_sine',
        amplitude: 14, period: 90, shootInterval: 60, projectileSpeed: 1.9,
        activateRange: 240,
        gibPalette: ['#c0a060', '#806030', '#403018'],  // manila folder shreds
    },
    stapler: {
        sprite: 'stapler', gait: ['stapler_walk_1', 'stapler_walk_2'], gaitEach: 9,
        w: 14, h: 8,
        hp: 1, contactDmg: 1, score: 80,
        speed: 0.9, behavior: 'hop',
        hopV: -3.4, hopInterval: 32, leapV: -4.6, leapTriggerDx: 64,
        activateRange: 220,
        gibPalette: ['#b8b8c0', '#808088', '#404048'],  // chrome / steel
    },
    cabinet: {
        sprite: 'cabinet', gait: ['cabinet_walk_1', 'cabinet_walk_2', 'cabinet_walk_3', 'cabinet_walk_4'], gaitEach: 8,
        w: 18, h: 22,
        hp: 6, contactDmg: 2, score: 250,
        speed: 0.55, behavior: 'charge',
        chargeSpeed: 2.4, chargeWindup: 24,
        activateRange: 200,
        gibPalette: ['#807068', '#504840', '#302820'],  // dark grey metal
    },
    holepunch: {
        sprite: 'holepunch', gait: ['holepunch', 'holepunch_walk_2'], gaitEach: 3,
        w: 14, h: 14,
        hp: 3, contactDmg: 1, score: 150,
        speed: 0, behavior: 'hover_sniper',
        hoverY: -2, shootInterval: 70, projectileSpeed: 2.7, beamCharge: 22,
        gibPalette: ['#7090b0', '#405070', '#202838'],  // cold steel + paper bits
        // Snipers activate inside one screen width (256px), down from 260.
        // Off-screen snipers cannot fire at the player — fair gameplay.
        activateRange: 200,
    },
    // R325 + R346: paper airplane / data drone — fast, low-hp aerial.
    // Glides horizontally at fixed Y; commits to a 45° dive when player
    // passes beneath. R346 added a dedicated painted sprite (red-slash
    // origami plane) so this enemy reads as distinct from a folder.
    dive_bomber: {
        sprite: 'dive_bomber',
        // R370: hitbox bumped to match painted sprite (was 12x10, paint
        // is 72x36 — way out of proportion). Now 28x18 — 2x the old
        // width so the new painted aggressive paper-jet has a fair hit
        // surface; HP unchanged so glass-cannon archetype preserved.
        w: 28, h: 18,
        hp: 1, contactDmg: 1, score: 120,
        speed: 1.6, behavior: 'dive_bomb',
        diveSpeed: 3.4, diveTriggerDx: 16, diveWindup: 18,
        activateRange: 280,
        gibPalette: ['#e0e0e8', '#a0a0b0', '#404048'],
    },
    // R325 + R346: clippy doppelgänger summoner. Stationary; spawns
    // folder grunts up to 3 active. R346 added a dedicated painted
    // sprite (twisted dark paperclip with red eyes + purple aura) —
    // visually unmistakable from a holepunch sniper.
    summoner: {
        sprite: 'summoner',
        // R370: hitbox bumped 14x18 → 28x32 to match the new painted
        // 90x48 corrupted-paperclip necromancer.
        w: 28, h: 32,
        hp: 5, contactDmg: 1, score: 280,
        speed: 0, behavior: 'summon',
        summonInterval: 240, summonMax: 3, summonType: 'folder',
        activateRange: 220,
        gibPalette: ['#a0a0b8', '#505068', '#202028'],
    },
    // R325 + R346: riot-shield file cabinet. Walks toward player; front
    // shield deflects bullets. R346 added a dedicated painted sprite
    // (chunky filing cabinet with visible black-and-yellow riot shield)
    // so the shield-up state reads visually distinct from a plain
    // cabinet enemy.
    shielder: {
        sprite: 'shielder',
        // R370: hitbox bumped 18x22 → 32x36 to match the new painted
        // 45x52 hazard-chevron-shielded cabinet on treads.
        w: 32, h: 36,
        hp: 4, contactDmg: 2, score: 220,
        speed: 0.45, behavior: 'shielded_walk',
        shieldW: 20, shieldH: 28,
        shieldUpTime: 240, shieldDownTime: 60,
        activateRange: 220,
        gibPalette: ['#707880', '#404848', '#202028'],
    },
    // R624: sentry turret — fixed gun emplacement (zone denial). Never moves;
    // locks its facing to whichever side the player is on, then fires aimed
    // bursts with a charge telegraph. Crucial twist: it only fires toward the
    // side it currently faces and has a long re-aim lag, so a player who runs
    // PAST it (crossing to its blind side) gets a free window before it
    // swivels — rewarding aggressive movement over camping at range.
    turret: {
        sprite: 'turret',
        w: 16, h: 16,
        hp: 5, contactDmg: 1, score: 200,
        speed: 0, behavior: 'turret',
        shootInterval: 80, projectileSpeed: 2.5, beamCharge: 26,
        burstCount: 2, burstGap: 10, reaimLag: 36,
        activateRange: 230,
        // R627: armored on the front, exposed on the back. A shot that lands
        // on its BLIND side (the side it isn't facing) deals weakMult damage —
        // rewarding the dash-past play the swivel-lag was designed around.
        weakBack: true, weakMult: 3,
        // R629: after the turret empties a burst the barrel runs hot —
        // overheatTime frames where it can't fire AND takes overheatMult
        // damage from ANY direction (a front-accessible punish window that
        // complements the blind-side weak point).
        overheatTime: 50, overheatMult: 2,
        gibPalette: ['#909098', '#505058', '#202028'],
    },
    // R630: mortar emplacement — stationary lobber (zone denial by AREA, not
    // line). It never fires straight: it arcs a shell toward the player's
    // PREDICTED landing spot, telegraphed by a ground reticle the whole time
    // the shell is airborne, then bursts into a low shrapnel splash on impact.
    // Complements the turret: the turret punishes crossing its line, the mortar
    // punishes standing still. Players must keep moving laterally to dodge the
    // reticle. The shell is interceptable mid-air (R631).
    mortar: {
        sprite: 'mortar',
        w: 16, h: 16,
        hp: 6, contactDmg: 2, score: 240,
        speed: 0, behavior: 'mortar',
        // Lob cadence + telegraph. fireInterval frames between shells; charge
        // frames of wind-up (barrel rises) before launch.
        fireInterval: 150, charge: 34,
        // Shell ballistics. leadFrames = how far ahead of the player we aim
        // (predictive). launchVy = initial upward speed; shellGravity pulls it
        // back down to the reticle. splash* tune the impact AoE.
        leadFrames: 26, launchVy: -4.2, shellGravity: 0.16,
        splashR: 26, splashShots: 6, splashDmg: 1,
        activateRange: 260,
        gibPalette: ['#6a6a52', '#48483a', '#202018'],
    },
    // R632: mine-layer "sapper" — a low ground crawler that patrols back and
    // forth and periodically DROPS a proximity mine behind itself. The mine
    // (an enemy-bullet, not a separate entity) falls to the ground, ARMS after
    // a short delay (blink telegraph), then bursts the shared shrapnel ring if
    // the player steps inside its trigger radius. Counter-play: shoot the mine
    // before you reach it (R633). Complements the stationary turret/mortar — a
    // MOBILE area-denier that seeds the floor with hazards in its wake.
    sapper: {
        sprite: 'sapper',
        w: 16, h: 12,
        hp: 4, contactDmg: 1, score: 180,
        speed: 0.7, behavior: 'sapper',
        // Mine cadence + behavior. dropInterval frames between drops; mineArm
        // frames before a dropped mine goes live; mineTrigger px proximity
        // radius; mineLife caps how long an un-tripped mine lingers.
        dropInterval: 140, mineArm: 40, mineTrigger: 18, mineLife: 600,
        splashR: 22, splashShots: 5, splashDmg: 1,
        // R636: sympathetic chain radius — a mine that detonates touches off
        // other settled mines within mineChainR, so packed clusters cascade.
        mineChainR: 28,
        // R637: panic burst. The FIRST time the sapper drops below panicHp of
        // its max HP it scatters panicMines in a tight cluster at its feet and
        // FLEES the player at panicSpeed for panicFlee frames — punishing a slow
        // chip-kill (and synergising with R636: that fresh cluster cascades).
        panicHp: 0.5, panicMines: 3, panicFlee: 70, panicSpeed: 1.6,
        // R639: dead man's switch — on death the sapper drops one IMMEDIATELY
        // armed mine at its feet, so even a clean kill leaves a live hazard
        // (and, via R636, a seed that can cascade a nearby cluster). Punishes
        // killing a sapper at point-blank range.
        deathMine: true,
        activateRange: 240,
        gibPalette: ['#5a6a4a', '#3a4630', '#1a2014'],  // olive-drab sapper
    },
};

class Bullet {
    constructor(x, y, vx, vy, dmg = 1) {
        this.x = x; this.y = y; this.vx = vx; this.vy = vy;
        this.dmg = dmg; this.life = 180;
        this.age = 0;
        this.color = '#ff8050';
        // Position history for trail render — 4-step tail in direction of travel.
        this.prevX = x; this.prevY = y;
        // Stuck-in-wall state: bullet stops moving + dmg disables, but stays
        // rendered as a fading divot for ~20 frames. Mirrors the player-bullet
        // impact-stick beat for visual consistency.
        this.stuck = false;
        this.stuckLife = 0;
        this.stuckLifeMax = 20;
    }
    _paintedImpact(contact, terminal = true, familyOverride = null) {
        // A reflected live hazard has not detonated. Its existing white
        // parry spark confirms reflection; reserve blast art for destruction.
        if (!terminal && (this._mine || this._mortar)) return false;
        const family = familyOverride || bossProjectileFamily(this)
            || (this._mine ? (this._minePunt ? 'punt_blast' : 'mine_blast') : this._mortar ? 'mortar_blast' : null);
        if (!family) return false;
        // A parry is a distinct contact, not projectile death. It can show one
        // cue here and one later at the real terminal hit, never on expiry.
        if (terminal && this._projectileImpactDone) return this._projectileImpactPainted;
        if (!terminal && this._projectileParryShown) return this._projectileParryPainted;
        const painted = particles.projectileImpact(this.x, this.y, family, contact);
        if (terminal) {
            this._projectileImpactDone = true;
            this._projectileImpactPainted = painted;
        } else {
            this._projectileParryShown = true;
            this._projectileParryPainted = painted;
        }
        return painted;
    }
    update(level) {
        this.age++;
        if (this.stuck) {
            this.stuckLife--;
            if (this.stuckLife <= 0) this.life = 0;
            return;
        }
        this.prevX = this.x; this.prevY = this.y;
        // R190: optional per-bullet gravity for arcing projectiles (cube
        // iMac throws from the JOBS fight). Default 0 → existing straight
        // bullets unchanged.
        if (this._gravity) this.vy += this._gravity;
        // R512: optional homing for slow JOBS "ONE MORE THING" projectile.
        // Steers vx/vy toward target by _homeStrength fraction each frame.
        if (this._homeTarget && this._homeStrength) {
            const tx = this._homeTarget.x + (this._homeTarget.w || 16) / 2;
            const ty = this._homeTarget.y + (this._homeTarget.h || 16) / 2;
            const dx = tx - this.x;
            const dy = ty - this.y;
            const dist = Math.hypot(dx, dy) || 1;
            this.vx += (dx / dist) * this._homeStrength;
            this.vy += (dy / dist) * this._homeStrength;
            // Cap speed so the homing doesn't slingshot into the player
            const sp = Math.hypot(this.vx, this.vy);
            const cap = 1.6;
            if (sp > cap) {
                this.vx = (this.vx / sp) * cap;
                this.vy = (this.vy / sp) * cap;
            }
        }
        this.x += this.vx; this.y += this.vy;
        this.life--;
        // Expiration wins over a coincident terrain sample: a removed boss
        // projectile must not manufacture an impact on its last lifetime tick.
        if (this.life <= 0 && bossProjectileFamily(this)) return;
        // R630: mortar shell — once it descends to (or below) its telegraphed
        // ground reticle, it detonates into a splash regardless of exact tile
        // alignment, so the impact always matches the reticle the player saw.
        // Only on the way DOWN (vy>0) so the launch arc up doesn't trip it.
        if (this._mortar && this.vy > 0 && this.y >= this._reticleY) {
            this._detonateMortar(level);
            return;
        }
        // R632: proximity mine. It falls under gravity until it meets the ground,
        // then sits inert (vx=vy=0) while its arm-timer counts down, until the
        // manager's proximity check trips it, a player bullet shoots it, or its
        // life (tpl.mineLife) runs out and it is gone without a bang.
        // The actual proximity-detonation is in the manager loop (it needs the
        // player ref Bullet.update lacks), mirroring the mortar/shell split.
        if (this._mine) {
            // R634/R635: a PUNTED mine is a live projectile — the player kicked
            // it (slide/roll/dash) and it now flies in their facing, arcing under
            // gravity, until it meets terrain and detonates with ENEMY-damaging
            // shrapnel (the manager handles enemy contact). It does NOT re-settle.
            if (this._minePunt) {
                this.life--;                            // punted mines DO expire
                if (level.isSolid(this.x, this.y)) {
                    this.x = this.prevX; this.y = this.prevY;
                    this._detonateMine(level);          // _minePunt → enemy splash
                    // R636: flag the detonation point so the manager seeds an
                    // enemy-damaging cascade through any cluster it landed in.
                    this._chainSeed = { x: this.x, y: this.y, r: this._mineChainR, vsEnemies: true };
                    return;
                }
                return;
            }
            if (!this._mineSettled) {
                // Settling: keep falling until a solid tile is directly below.
                if (level.isSolid(this.x, this.y + 2)) {
                    this._mineSettled = true;
                    this.vx = 0; this.vy = 0;
                    // Nudge up flush onto the surface.
                    while (level.isSolid(this.x, this.y + 1)) this.y -= 1;
                }
            }
            if (this._mineArm > 0 && --this._mineArm === 0) sfxFrom('hudLowAmmo', this.x, 0.8);     // armed: a beep
            return;                                      // skip the wall-divot path
        }
        if (level.isSolid(this.x, this.y)) {
            // R630: a mortar shell that meets terrain early (a step/wall on the
            // way down) still detonates rather than embedding as a divot.
            if (this._mortar) { this._detonateMortar(level); return; }
            // R325: ricochet path for cyclone-style bullets (`bouncesLeft > 0`).
            // Reflects velocity along the axis it actually hit (horizontal wall
            // → invert vy; vertical wall → invert vx). Decrements bouncesLeft;
            // when it hits 0 the next wall-hit falls through to stuck.
            if (this.bouncesLeft && this.bouncesLeft > 0) {
                this.x = this.prevX; this.y = this.prevY;
                // Probe which axis hit
                const hitX = level.isSolid(this.x + this.vx, this.y);
                const hitY = level.isSolid(this.x, this.y + this.vy);
                if (hitX) this.vx = -this.vx;
                if (hitY) this.vy = -this.vy;
                if (!hitX && !hitY) { this.vx = -this.vx; this.vy = -this.vy; } // diagonal corner
                this.bouncesLeft--;
                particles.hitSpark(this.x, this.y, this.color);
                return;
            }
            // Snap to last valid position so the divot sits flush against the wall.
            this.x = this.prevX; this.y = this.prevY;
            this.stuck = true;
            this.stuckLife = this.stuckLifeMax;
            this.dmg = 0; // can't damage anything once embedded
            // The existing inert wall divot still expires on its old clock;
            // authored contact art lives separately with no damaging collider.
            if (this._paintedImpact('terrain')) return;
            particles.hitSpark(this.x, this.y, this.color);
            // Tiny debris burst — 3 dark fragments scatter back along the
            // incoming vector for the "chunk of wall blew off" beat.
            const back = -1;
            for (let i = 0; i < 3; i++) {
                particles.spawn(
                    this.x, this.y,
                    this.vx * 0.3 * back + (Math.random() - 0.5) * 0.8,
                    this.vy * 0.3 * back + (Math.random() - 0.5) * 0.8 - 0.3,
                    10 + (i & 3) * 2,
                    '#3a2a1a', 1, 0.08
                );
            }
        }
    }
    // R630: mortar shell detonation. Bursts an explosion at the impact point
    // and spawns a low ring of short-lived splash sub-bullets that the existing
    // manager player-collision loop damages the player with — so the AoE needs
    // no new collision code. The shell itself dies. R631: if the shell was
    // intercepted in the air (_intercepted) it pops harmlessly with NO splash.
    _detonateMortar(level) {
        if (this._hazardDetonated) return;
        this._hazardDetonated = true;
        this.life = 0;
        const cx = this.x, cy = this.y;
        if (this._intercepted) {
            // Harmless mid-air pop — a smaller, white-hot burst, no ground splash.
            if (!this._paintedImpact('intercept', true, 'hazard_clear')) particles.explosion(cx, cy, '#fff0c0', 8);
            sfxFrom('hitSpark', cx);
            return;
        }
        if (!this._paintedImpact('detonate', true, 'mortar_blast')) particles.explosion(cx, cy, '#ff9040', 16);
        sfxFrom('explosion', cx);
        this._spawnShrapnel(cx, cy);
    }
    // R632: shared shrapnel burst — a low ring of short-lived splash sub-bullets
    // the manager player-collision loop damages with, so any AoE source (mortar
    // shell, proximity mine) needs zero new collision code. Children are tagged
    // _splashChild so they never recursively re-splash. R635: vsEnemies flips
    // ownership — a punted mine's shrapnel damages ENEMIES, not the player, via
    // the manager's parried-bullet enemy-hit loop (tagged _parried).
    _spawnShrapnel(cx, cy, vsEnemies = false) {
        const n = this._splashShots || 6;
        const r = this._splashR || 22;
        for (let i = 0; i < n; i++) {
            // Fan from up-left to up-right so shrapnel sprays outward + slightly up.
            const t = n === 1 ? 0.5 : i / (n - 1);
            const ang = -Math.PI * 0.85 + t * (Math.PI * 0.7); // ~ -153° .. -27°
            const sp = 1.6 + Math.random() * 0.6;
            const b = new Bullet(cx, cy - 2, Math.cos(ang) * sp, Math.sin(ang) * sp,
                this._splashDmg || 1);
            b.color = vsEnemies ? '#80e0ff' : '#ffb060';
            b._art = 'round';
            b.life = Math.round(r / sp) + 6;   // short range — it's a ground splash
            b._gravity = 0.14;                 // shrapnel arcs back down
            b._splashChild = true;             // tag so children never re-splash
            if (vsEnemies) b._parried = true;  // ownership flip → hits enemies
            globalEnemyBullets.push(b);
        }
        // Dust kick along the ground.
        for (let i = 0; i < 6; i++) {
            particles.spawn(cx + (Math.random() - 0.5) * r, cy,
                (Math.random() - 0.5) * 1.2, -0.3 - Math.random() * 0.4,
                12 + (Math.random() * 5 | 0), '#9a8060', 1, 0.05);
        }
    }
    // R632: proximity-mine detonation. A mine sits inert on the ground until it
    // ARMS, then bursts the same shrapnel ring as a mortar shell. R633: if the
    // mine was shot (_intercepted) it pops harmlessly with NO splash. R635: a
    // PUNTED mine (_minePunt) bursts ENEMY-damaging shrapnel — the player kicked
    // it into an enemy/wall, so the AoE turns against the enemies.
    _detonateMine(level) {
        if (this._hazardDetonated) return;
        this._hazardDetonated = true;
        this.life = 0;
        const cx = this.x, cy = this.y;
        if (this._intercepted) {
            if (!this._paintedImpact('intercept', true, 'hazard_clear')) particles.explosion(cx, cy, '#fff0c0', 6);
            sfxFrom('hitSpark', cx);
            return;
        }
        const vsEnemies = !!this._minePunt;
        if (!this._paintedImpact('detonate', true, vsEnemies ? 'punt_blast' : 'mine_blast')) {
            particles.explosion(cx, cy, vsEnemies ? '#80e0ff' : '#ff7030', 14);
        }
        // R641: chain links get the rising 'mineChainPop' cascade voice from
        // the manager instead of this flat boom, so a cluster sounds like a
        // building ripple. Standalone (non-chained) mines keep 'explosion'.
        if (!this._chaining) sfxFrom('explosion', cx);
        this._spawnShrapnel(cx, cy, vsEnemies);
    }
    draw(ctx, camera) {
        if ((this._mine || this._mortar) && this.life <= 0) return;
        const dx = Math.round(this.x - camera.viewX);
        const dy = Math.round(this.y - camera.viewY);
        const reducedMotion = options.get('reducedMotion');
        // R630: mortar shell renders as a tumbling dark shell with a bright
        // ember tail, plus a ground reticle telegraph at its predicted impact
        // so the player always sees where it will land before it does.
        if (this._mortar) {
            // Ground reticle — pulsing target ring at the impact point.
            const rx = Math.round(this._reticleX - camera.viewX);
            const ry = Math.round(this._reticleY - camera.viewY);
            const pulse = reducedMotion || (Math.floor(this.age / 8) % 2) === 0;
            // The end brackets show the splash's ground footprint; the old
            // tiny cross alone made an area attack look like a point hazard.
            const spread = this._splashR || 26;
            ctx.fillStyle = '#1a0810';
            ctx.fillRect(rx - spread - 1, ry - 3, 3, 5);
            ctx.fillRect(rx + spread - 1, ry - 3, 3, 5);
            ctx.fillStyle = '#ffad70';
            ctx.fillRect(rx - spread, ry - 2, 1, 3);
            ctx.fillRect(rx + spread, ry - 2, 1, 3);
            ctx.globalAlpha = pulse ? 0.9 : 0.5;
            ctx.fillStyle = '#ff5030';
            // crosshair ring
            ctx.fillRect(rx - 6, ry, 4, 1); ctx.fillRect(rx + 3, ry, 4, 1);
            ctx.fillRect(rx, ry - 6, 1, 4); ctx.fillRect(rx, ry + 3, 1, 4);
            ctx.globalAlpha = pulse ? 0.5 : 0.25;
            ctx.fillRect(rx - 4, ry - 4, 9, 9);
            ctx.globalAlpha = 1;
            // Keep the truthful landing/splash marker; the shell body and
            // its tumble are authored art anchored to the same collision point.
            if (drawHazard(ctx, camera, this, sprites, reducedMotion)) return;
            // Ember tail behind the shell.
            ctx.fillStyle = '#ff8030';
            for (let i = 1; i <= (reducedMotion ? 1 : 3); i++) {
                ctx.globalAlpha = 0.4 - i * 0.1;
                ctx.fillRect(Math.round(dx - this.vx * i) - 1,
                    Math.round(dy - this.vy * i) - 1, 2, 2);
            }
            ctx.globalAlpha = 1;
            // Shell body — dark casing with a hot tip.
            ctx.fillStyle = '#2a2018';
            ctx.fillRect(dx - 2, dy - 2, 4, 4);
            ctx.fillStyle = '#ffd060';
            ctx.fillRect(dx - 1, dy - 1, 2, 2);
            return;
        }
        // R632: proximity mine — a squat dark puck with a blinking indicator
        // light. Slow amber pulse while arming, fast red blink once armed, so
        // the player can read the threat state before stepping near it.
        if (this._mine) {
            if (drawHazard(ctx, camera, this, sprites, reducedMotion)) return;
            const armed = this._mineArm <= 0;
            const blink = reducedMotion || (armed
                ? (Math.floor(this.age / 8) % 2) === 0
                : (Math.floor(this.age / 16) % 2) === 0);
            // Casing.
            ctx.fillStyle = '#303038';
            ctx.fillRect(dx - 3, dy - 1, 6, 3);
            ctx.fillStyle = '#1a1a20';
            ctx.fillRect(dx - 3, dy + 1, 6, 1);            // shadow base
            // Prongs.
            ctx.fillStyle = '#505058';
            ctx.fillRect(dx - 2, dy - 2, 1, 1);
            ctx.fillRect(dx + 1, dy - 2, 1, 1);
            // Indicator light.
            ctx.fillStyle = this._minePunt ? '#80e0ff'
                : armed ? (blink ? '#ff6040' : '#c43828')
                : (blink ? '#ffd060' : '#a87830');
            ctx.fillRect(dx - 1, dy - 1, 2, 1);
            return;
        }
        // Stuck-in-wall divot: small fading pixel, no trail, no glow. Same
        // beat as the player-bullet impact-stick — "you hit the wall, here's
        // the scorch mark" before the bullet vanishes.
        if (this.stuck) {
            if (this._projectileImpactPainted) return;
            const fade = this.stuckLife / this.stuckLifeMax;
            ctx.globalAlpha = fade * 0.9;
            ctx.fillStyle = this.color;
            ctx.fillRect(dx - 1, dy - 1, 2, 2);
            ctx.globalAlpha = fade * 0.5;
            ctx.fillStyle = '#ffe070';
            ctx.fillRect(dx, dy, 1, 1);
            ctx.globalAlpha = 1;
            return;
        }
        if (drawBossProjectile(ctx, camera, this, sprites, reducedMotion)) return;
        // Bonzi's hostile shots have separate silhouettes as well as colors.
        // These are ordinary Bullets: terrain, parries and damage share the
        // same collision path as every other boss projectile.
        if (this._bonziShot) {
            ctx.save();
            ctx.fillStyle = '#100b21';
            if (this._bonziShot.startsWith('banana')) {
                ctx.fillRect(dx - 3, dy - 3, 7, 6);
                ctx.fillStyle = this.color;
                ctx.fillRect(dx - 2, dy - 2, 2, 3);
                ctx.fillRect(dx - 1, dy + 1, 4, 1);
                ctx.fillRect(dx + 2, dy - 1, 1, 2);
                ctx.fillStyle = '#fff2b0'; ctx.fillRect(dx - 1, dy, 3, 1);
            } else if (this._bonziShot === 'popup') {
                ctx.fillRect(dx - 4, dy - 3, 9, 7);
                ctx.fillStyle = '#d5ebff'; ctx.fillRect(dx - 3, dy - 2, 7, 5);
                ctx.fillStyle = '#357dc4'; ctx.fillRect(dx - 3, dy - 2, 7, 2);
                ctx.fillStyle = '#d75273'; ctx.fillRect(dx + 2, dy - 2, 1, 1);
                ctx.fillStyle = '#526681'; ctx.fillRect(dx - 2, dy + 1, 4, 1);
            } else {
                ctx.fillRect(dx - 4, dy - 3, 9, 7);
                ctx.fillStyle = this.color;
                ctx.fillRect(dx - 3, dy - 1, 1, 3);
                ctx.fillRect(dx - 1, dy - 2, 1, 5);
                ctx.fillRect(dx + 1, dy - 1, 1, 3);
                ctx.fillRect(dx + 3, dy, 1, 1);
                ctx.fillStyle = '#fff0ff'; ctx.fillRect(dx, dy, 1, 1);
            }
            ctx.restore();
            return;
        }
        // Trail: 4 ghost steps back along the velocity vector, each fainter
        ctx.fillStyle = this.color;
        for (let i = 1; i <= (reducedMotion ? 1 : 4); i++) {
            ctx.globalAlpha = 0.32 - i * 0.06;
            const tx = Math.round(dx - this.vx * i);
            const ty = Math.round(dy - this.vy * i);
            ctx.fillRect(tx - 1, ty - 1, 3, 3);
        }
        // Outer glow
        ctx.globalAlpha = 0.4;
        ctx.fillRect(dx - 2, dy - 2, 5, 5);
        ctx.globalAlpha = 1;
        // Dark outline ring — guarantees the bullet reads against bright
        // painted bg patches (keynote spotlights, founder embers, etc.).
        ctx.fillStyle = '#1a0500';
        ctx.fillRect(dx - 2, dy - 1, 1, 3); // left
        ctx.fillRect(dx + 2, dy - 1, 1, 3); // right
        ctx.fillRect(dx - 1, dy - 2, 3, 1); // top
        ctx.fillRect(dx - 1, dy + 2, 3, 1); // bottom
        // Core
        ctx.fillStyle = this.color;
        ctx.fillRect(dx - 1, dy - 1, 3, 3);
        // Hot center
        ctx.fillStyle = '#ffe070';
        ctx.fillRect(dx, dy, 1, 1);
    }
}

// The sprite a creature rests in, chosen the same way its draw() does.
function restingSprite(e) {
    if (!(e instanceof Boss)) return e.sprite;
    if (e.kind === 'HELICOPTER') return 'helicopter';
    const own = 'enemy_' + e.kind.toLowerCase();
    return sprites.shrunk(sprites.has(own) ? own : 'boss_' + e.kind, e.artScale);
}

class Enemy {
    constructor(x, y, type) {
        const t = TYPES[type] || TYPES.folder;
        this.type = type;
        this.x = x; this.y = y;
        this.spawnX = x; this.spawnY = y;
        this.w = t.w; this.h = t.h;
        this.vx = 0; this.vy = 0;
        this.hp = t.hp;
        this.maxHp = t.hp;
        this.score = t.score;
        this.contactDmg = t.contactDmg;
        this.behavior = t.behavior;
        this.tpl = t;
        this.facing = -1;
        this.alive = true;
        this.hitFlash = 0;
        this.timer = 0;
        this.subState = 0;
        this.subTimer = 0;
        this.sprite = t.sprite;
        this.gibPalette = t.gibPalette;
        // Per-enemy grace counter — frames remaining before this enemy may
        // act after activation. EnemyManager seeds with the stage-start grace.
        this._grace = 30;
        // Random idle-breath phase so enemies on screen don't all bob in sync.
        this._breathPhase = Math.random() * Math.PI * 2;
    }

    // A sound from where this one is.
    _heard(name, gain, arg) { sfxFrom(name, this.x + this.w / 2, gain, arg); }

    // What stands on the ground but never walks or falls starts on it, whatever
    // row the level gives it. Everyone else lands or hovers by himself.
    settle(level) {
        if (this.behavior !== 'summon' && this.behavior !== 'mortar' && this.behavior !== 'turret') return this;
        for (let drop = 0; drop < 48; drop++) {
            if (!standsOn(level, this.x + this.w / 2, this.y + this.h + drop)) continue;
            this.y += drop;
            this.spawnY = this.y;
            break;
        }
        return this;
    }

    // What a player's shot can hit. The painted art outgrew the small box that
    // movement and touch damage use (a 96px boss on a 40px box), so shots at a
    // boss's head or a cabinet's top drawer used to pass straight through. This
    // follows the painting instead: its full height, and the middle 70% of its
    // width so outstretched arms and gun barrels stay harmless. Never smaller
    // than the body box. Touching the player still uses the body box.
    // The 3px on top let standing fire, 18px up, clip a stapler or a sapper.
    hurtBox() {
        const box = this._hurt || (this._hurt = { x: 0, y: 0, w: 0, h: 0 });
        const key = restingSprite(this);
        const art = sprites.boundsOf(key);
        const top = (art ? Math.min(this.y, this.y + this.h - sprites.height(key) + art.y) : this.y) - 3;
        box.w = art ? Math.max(this.w, art.w * 0.7) : this.w;
        box.x = this.x + (this.w - box.w) / 2;
        box.y = top;
        box.h = this.y + this.h - top;
        return box;
    }

    update(level, player) {
        if (!this.alive) return;
        this.timer++;
        if (this._artAction > 0) this._artAction--;
        this._artSummonWindup = false;
        if (this.hitFlash > 0) this.hitFlash--;
        if (this.owlPause > 0) this.owlPause--;
        this._tickStatus();
        if (!this.alive) return;
        // Sleep enemies that are way off camera — keeps the action focused on the player.
        // Activation requires BOTH: enemy within activateRange of player AND
        // global stage-start grace (gameStartGrace) has elapsed. The grace gives
        // the player a half-second to orient before any enemy can fire.
        const dxAbs = Math.abs(player.x - this.x);
        const range = this.tpl.activateRange || 999;
        if (!this.activated && dxAbs < range) {
            this.activated = true;
            // Spawn-in puff — small smoke burst telegraphs the activation so
            // enemies don't appear to teleport in when they enter range.
            const cx = this.x + this.w / 2;
            const cy = this.y + this.h / 2;
            for (let i = 0; i < 5; i++) {
                const a = (i / 5) * Math.PI * 2;
                particles.spawn(cx, cy, Math.cos(a) * 0.6, Math.sin(a) * 0.6 - 0.2, 12 + Math.random() * 4, '#604030', 1, -0.02);
            }
            // First-spot alert — red "!" bubble above the head for 40 frames.
            // Telegraphs incoming threats so the player isn't surprised by
            // off-camera enemies suddenly opening fire.
            this._alertBubble = 40;
        }
        if (!this.activated) return;
        // Honor the global stage-start grace — set by EnemyManager on _startStage.
        if (this._grace > 0) { this._grace--; return; }
        // Pounce-stun: same effect as knock-stun but distinct counter so the
        // pounce attack can chain without colliding with knockback timers.
        if ((this._stunTimer || 0) > 0) {
            // Apply gravity for grounded behaviors so a stunned hopper sits
            // still instead of floating.
            if (this.behavior === 'hop' || this.behavior === 'charge' || this.behavior === 'sapper') {
                this.vy = (this.vy || 0) + GAME.GRAVITY;
                const yRes = level.moveY(this, this.vy, true, this.vy);
                this.y = yRes.y; if (yRes.hit && yRes.landed) this.vy = 0;
            }
            return;
        }
        // Knock-stun: skip AI; physics still applies for hop/charge
        if ((this.knockStun || 0) > 0) {
            // Just settle vy on stunned ground enemies, no behavior
            if (this.behavior === 'hop' || this.behavior === 'charge' || this.behavior === 'sapper') {
                this.vy = (this.vy || 0) + GAME.GRAVITY;
                const yRes = level.moveY(this, this.vy, true, this.vy);
                this.y = yRes.y; if (yRes.hit && yRes.landed) this.vy = 0;
                // Honor any horizontal velocity from the hit
                if (Math.abs(this.vx) > 0.1) {
                    const xRes = level.moveX(this, this.vx);
                    this.x = xRes.x; if (xRes.hit) this.vx = 0;
                    this.vx *= 0.88;
                }
            }
            return;
        }
        switch (this.behavior) {
            case 'fly_sine':       this._flySine(level, player); break;
            case 'hop':            this._hop(level, player); break;
            case 'charge':         this._charge(level, player); break;
            case 'hover_sniper':   this._hoverSniper(level, player); break;
            // R325: new behaviors
            case 'dive_bomb':      this._diveBomb(level, player); break;
            case 'summon':         this._summon(level, player); break;
            case 'shielded_walk':  this._shieldedWalk(level, player); break;
            case 'turret':         this._turret(level, player); break;
            case 'mortar':         this._mortar(level, player); break;
            case 'sapper':         this._sapper(level, player); break;
        }
    }

    _flySine(level, player) {
        const tpl = this.tpl;
        const dx = player.x - this.x;
        const dy = player.y - this.y;
        const distAbs = Math.abs(dx);
        this.facing = dx > 0 ? 1 : -1;
        // Optimal range 90-140px — pursue if far, retreat if too close.
        // Recently-fired = retreat for a brief window so player gets a window.
        const wantsDistance = (this._retreatTimer || 0) > 0 || distAbs < 70;
        const moveDir = wantsDistance ? -this.facing : this.facing;
        // Not out through the edge of the level: behind the wall nobody can hit it, and in
        // ENDLESS the wave did not end while it sat there.
        const step = moveDir * tpl.speed * 0.6;
        if (step < 0 ? this.x + step >= GAME.TILE : this.x + step <= level.width - GAME.TILE - this.w) this.x += step;
        if (this._retreatTimer > 0) this._retreatTimer--;
        // Vertical: drift toward player but also rise on retreat for variety
        const yBias = wantsDistance ? -8 : Math.max(-30, Math.min(30, dy * 0.05));
        this.y = this.spawnY + Math.sin(this.timer / tpl.period * Math.PI * 2) * tpl.amplitude + yBias;
        // Fire faster the closer you are; stage-scaled
        const mult = this._fireRateMult || 1;
        const baseRate = distAbs < 80 ? Math.max(28, tpl.shootInterval - 30) : tpl.shootInterval;
        const fireRate = Math.max(20, Math.round(baseRate * mult));
        // Don't fire on a hidden player (ducked-in-water OR behind cover OR
        // standing in tall grass); respect owl-pause too. When the player
        // hides, queue a "where did he go?" thought bubble.
        if (player.waterHidden || player.grassHidden || player.state === STATE.COVER) {
            this._fireWindup = 0;
            this._preFire = 0;
            this._noticeTargetLost();
            return;
        }
        if (this.owlPause > 0 || distAbs >= 200) {
            this._fireWindup = 0;
            this._preFire = 0;
            return;
        }
        // A real wind-up clock guarantees a complete warning even when the
        // player crosses the near/far fire-rate boundary or emerges from
        // cover. Commit the direction on the first warning frame: dodging
        // the visible muzzle cue must also dodge the shot it announced.
        const windupFrames = 14;
        if (this._fireWindup > 0) {
            this._fireWindup--;
            this._preFire = 1 - this._fireWindup / windupFrames;
            if (this._fireWindup > 0) return;
            const vx = this._preFireDx * tpl.projectileSpeed;
            const vy = this._preFireDy * tpl.projectileSpeed;
            const b = new Bullet(this.x + this.w / 2, this.y + this.h / 2, vx, vy);
            b._art = 'paper';
            globalEnemyBullets.push(b);
            this._heard('folderShoot');
            this._artAction = 8;
            this._preFire = 0;
            this._shotCooldown = Math.max(1, fireRate - windupFrames);
            this._retreatTimer = 25;
        } else {
            this._shotCooldown = (this._shotCooldown ?? Math.max(1, fireRate - windupFrames)) - 1;
            if (this._shotCooldown <= 0) {
                const tx = player.x + player.w / 2 - (this.x + this.w / 2);
                const ty = player.y + player.h / 2 - (this.y + this.h / 2);
                const d = Math.hypot(tx, ty) || 1;
                this._preFireDx = tx / d;
                this._preFireDy = ty / d;
                this._fireWindup = windupFrames;
                this._preFire = 1 / windupFrames;
            }
        }
    }

    _hop(level, player) {
        const tpl = this.tpl;
        this.vy += GAME.GRAVITY;
        const onGround = this._isOnGround(level);
        const dx = player.x - this.x;
        const distAbs = Math.abs(dx);
        if (onGround && this.timer % tpl.hopInterval === 0) {
            this.facing = dx > 0 ? 1 : -1;
            this._heard('staplerHop', distAbs < tpl.leapTriggerDx ? 1 : 0.6);     // a leap at him, or just a hop
            if (distAbs < 28) {
                // Point-blank panic-leap AWAY — gives player breathing room
                this.vy = tpl.leapV * 0.9;
                this.vx = -this.facing * tpl.speed * 2.2;
                this.facing *= -1; // turn around mid-air
            } else if (distAbs < tpl.leapTriggerDx) {
                // Medium-range leap-attack TOWARD player
                this.vy = tpl.leapV;
                this.vx = this.facing * tpl.speed * 2.0;
            } else {
                this.vy = tpl.hopV;
                this.vx = this.facing * tpl.speed;
            }
        }
        if (onGround && this.vy >= 0) this.vy = 0.1;

        const xRes = level.moveX(this, this.vx);
        this.x = xRes.x; if (xRes.hit) this.vx = -this.vx;
        const yRes = level.moveY(this, this.vy, true, this.vy);
        this.y = yRes.y; if (yRes.hit) { if (yRes.landed) this.vy = 0; else this.vy = 1; }
    }

    _charge(level, player) {
        const tpl = this.tpl;
        const dx = player.x - this.x;
        const dist = Math.abs(dx);
        if (this.subState === 0) {
            this.facing = dx > 0 ? 1 : -1;
            this.vx = this.facing * tpl.speed;
            if (dist < 96) {
                this.subState = 1; // wind up earlier
                this.subTimer = 0;
                // R623: kick a dust puff at the feet the instant wind-up
                // begins so the charge is telegraphed and reads fairly — the
                // player gets a visual "it's about to lunge" beat.
                particles.dust(this.x + this.w / 2, this.y + this.h - 2);
                this._heard('cabinetWindup');
            }
            this.subTimer = 0;
        } else if (this.subState === 1) {
            this.subTimer++;
            this.vx *= 0.85;
            if (this.subTimer >= tpl.chargeWindup) {
                this.subState = 2;
                this.subTimer = 0;
                // Keep the direction announced during wind-up. A player
                // who crosses behind the cabinet has earned the dodge.
            }
        } else if (this.subState === 2) {
            this.vx = this.facing * tpl.chargeSpeed;
            this.subTimer++;
            if (this.subTimer % 8 === 1) this._heard('stepMetal', 0.8);     // it runs, two steps to a round of its gait
            if (this.subTimer > 45) {
                // R623: a charge that whiffs (runs its full duration without
                // hitting a wall) leaves the cabinet winded — a short recovery
                // stun so a perfect dodge is ALWAYS rewarded with a punish
                // window, not just when the cabinet slams a wall. Reuses the
                // existing knockStun "settle, skip AI" path.
                this.subState = 0;
                this.knockStun = Math.max(this.knockStun || 0, 28);
                this.vx = -this.facing * 0.8; // brief recoil as it overshoots
                particles.dust(this.x + this.w / 2, this.y + this.h - 2);
            }
        }
        this.vy += GAME.GRAVITY;
        const xRes = level.moveX(this, this.vx);
        this.x = xRes.x;
        if (xRes.hit) {
            // Wall-hit MID-CHARGE: cabinet stuns itself for 60f — punish window for player
            if (this.subState === 2) {
                this.subState = 0;
                this.knockStun = 60;
                this.vx = -this.facing * 1.2; // recoil
                this._heard('cabinetSlam');
                particles.dust(this.x + this.w / 2, this.y + this.h - 2);
            } else {
                this.vx = 0;
            }
        }
        const yRes = level.moveY(this, this.vy, true, this.vy);
        this.y = yRes.y; if (yRes.hit && yRes.landed) this.vy = 0; else if (yRes.hit) this.vy = 1;
    }

    _hoverSniper(level, player) {
        const tpl = this.tpl;
        this.y = this.spawnY + Math.sin(this.timer / 60) * 4;
        const dx = player.x - this.x;
        const distAbs = Math.abs(dx);
        this.facing = dx > 0 ? 1 : -1;
        // Only fire when player is in range, not hidden, not owl-paused
        if (player.waterHidden || player.grassHidden || player.state === STATE.COVER) {
            this.subTimer = 0;
            this._noticeTargetLost();
            return;
        }
        if (this.owlPause > 0) { this.subTimer = 0; return; }
        if (distAbs < 220 && this.timer % tpl.shootInterval === 0 && this.subTimer === 0) {
            this.subTimer = tpl.beamCharge;
            // Snapshot aim point ahead of player based on their velocity (lead shot)
            const leadFrames = Math.min(40, distAbs / tpl.projectileSpeed);
            this._aimX = player.x + player.w / 2 + (player.vx || 0) * leadFrames * 0.5;
            this._aimY = player.y + player.h / 2 + (player.vy || 0) * leadFrames * 0.3;
        }
        if (this.subTimer > 0) {
            this.subTimer--;
            if (this.subTimer === 0) {
                const tx = this._aimX - (this.x + this.w / 2);
                const ty = this._aimY - (this.y + this.h / 2);
                const d = Math.hypot(tx, ty) || 1;
                const vx = tx / d * tpl.projectileSpeed;
                const vy = ty / d * tpl.projectileSpeed;
                const b = new Bullet(this.x + this.w / 2, this.y + this.h / 2, vx, vy);
                b.color = '#ff5050';
                b._art = 'round';
                globalEnemyBullets.push(b);
                this._heard('shoot');
            }
        }
    }

    // R624: sentry turret — stationary aimed-fire emplacement with a swivel
    // lag. Locks facing to the player's side, but only AFTER reaimLag frames of
    // the player being on the opposite side (the "blind side" window). When
    // facing the player and in range, charges (telegraph) then fires a short
    // aimed burst. Honors the same hidden/owl-pause fairness gates as snipers.
    _turret(level, player) {
        const tpl = this.tpl;
        const dx = player.x - this.x;
        const distAbs = Math.abs(dx);
        const wantFacing = dx > 0 ? 1 : -1;
        // Swivel lag: count frames the player has spent on the side the turret
        // is NOT currently facing; only flip once that exceeds reaimLag. This
        // is what gives a player who dashes past the turret a free window.
        if (wantFacing !== this.facing) {
            this._reaimTimer = (this._reaimTimer || 0) + 1;
            if (this._reaimTimer >= tpl.reaimLag) {
                this.facing = wantFacing;
                this._reaimTimer = 0;
            }
        } else {
            this._reaimTimer = 0;
        }
        // Fairness gates — never fire at a hidden / owl-paused player.
        if (player.waterHidden || player.grassHidden || player.state === STATE.COVER) {
            this.subTimer = 0;
            this._burstLeft = 0;
            this._noticeTargetLost();
            return;
        }
        if (this.owlPause > 0) { this.subTimer = 0; this._burstLeft = 0; return; }
        // R629: overheat window — after a burst the barrel cools for
        // overheatTime frames. It can't charge or fire while hot; the cooldown
        // ticks here so the punish window resolves even if the player leaves.
        if ((this._overheat || 0) > 0) {
            this._overheat--;
            return;
        }
        // Only fire when actually facing the player's side and in range, and
        // not mid-burst / mid-charge already.
        const facingPlayer = wantFacing === this.facing;
        if (!facingPlayer || distAbs >= tpl.activateRange) {
            // Crossing its blind side cancels a pending shot as well as
            // preventing a new one. Previously a charging turret could
            // fire backwards without completing its swivel animation.
            this.subTimer = 0;
            this._burstLeft = 0;
            return;
        }
        if (facingPlayer && distAbs < tpl.activateRange
            && this.timer % tpl.shootInterval === 0
            && this.subTimer === 0 && (this._burstLeft || 0) === 0) {
            this.subTimer = tpl.beamCharge;   // charge telegraph window
            this._aimX = player.x + player.w / 2;
            this._aimY = player.y + player.h / 2;
        }
        // Charge -> first shot of a burst.
        if (this.subTimer > 0) {
            this.subTimer--;
            if (this.subTimer === 0) {
                this._burstLeft = tpl.burstCount;
                this._burstTimer = 0;
            }
        }
        // Fire the burst, one aimed shot every burstGap frames.
        if ((this._burstLeft || 0) > 0) {
            if (this._burstTimer <= 0) {
                const cx = this.x + this.w / 2, cy = this.y + this.h / 2;
                const tx = this._aimX - cx;
                const ty = this._aimY - cy;
                const d = Math.hypot(tx, ty) || 1;
                const b = new Bullet(cx, cy,
                    tx / d * tpl.projectileSpeed, ty / d * tpl.projectileSpeed);
                b.color = '#ff7040';
                b._art = 'round';
                globalEnemyBullets.push(b);
                this._heard('enemyShoot');     // the same gun as a hole punch, but bolted down and bigger
                this._burstLeft--;
                this._burstTimer = tpl.burstGap;
                // Last shot of the burst -> enter the overheat punish window.
                if (this._burstLeft === 0) {
                    this._overheat = tpl.overheatTime;
                    this._heard('turretOverheat');
                }
            } else {
                this._burstTimer--;
            }
        }
    }

    // R630: mortar emplacement. Stationary. On a fixed cadence it picks the
    // player's PREDICTED position (current x + vx*leadFrames), finds the ground
    // under that column, then — after a charge wind-up — lobs an arcing shell
    // whose ballistics are solved to land exactly on that ground reticle. The
    // shell telegraphs its impact the whole flight (drawn in Bullet.draw), so a
    // moving player can always read and dodge it.
    _mortar(level, player) {
        const tpl = this.tpl;
        const dx = player.x - this.x;
        const distAbs = Math.abs(dx);
        // Face the player (cosmetic — sprite barrel tilts toward them).
        this.facing = dx > 0 ? 1 : -1;
        // Fairness gates — never lob at a hidden / owl-paused player.
        if (player.waterHidden || player.grassHidden || player.state === STATE.COVER) {
            this._noticeTargetLost();
            return;
        }
        if (this.owlPause > 0) return;
        // Charge wind-up: once armed, count down then launch.
        if ((this._mCharge || 0) > 0) {
            this._mCharge--;
            this.subTimer = this._mCharge;   // drives the attack-pose barrel rise
            if (this._mCharge === 0) this._lobShell(level, player);
            return;
        }
        // Arm a new shot when in range on the cadence beat.
        if (distAbs < tpl.activateRange && this.timer % tpl.fireInterval === 0) {
            this._mCharge = tpl.charge;
            this.subTimer = this._mCharge;
        }
    }

    // R630: solve + launch a single arcing shell at the player's predicted
    // landing column. We don't need a perfect projectile solution — we set the
    // launch velocity and let the shell's _gravity carry it, computing the
    // reticle (impact point) from that same ballistic so render + contact agree.
    _lobShell(level, player) {
        const tpl = this.tpl;
        const ox = this.x + this.w / 2;
        const oy = this.y + 2;
        // Predict where the player will be: lead their horizontal velocity.
        const predX = player.x + player.w / 2 + (player.vx || 0) * tpl.leadFrames;
        // Find the ground Y under that predicted column (scan down from the
        // player's head). Fall back to the player's feet if no floor found.
        let groundY = player.y + player.h;
        for (let yy = player.y; yy < level.height; yy += GAME.TILE) {
            if (level.isSolid(predX, yy)) { groundY = yy; break; }
        }
        // Solve horizontal velocity so the shell travels (predX-ox) over the
        // time it takes to rise from launchVy and fall back down to groundY.
        // Time of flight from oy to groundY under shellGravity with initial vy:
        //   groundY = oy + vy*t + 0.5*g*t^2  -> quadratic in t (take the +root).
        const g = tpl.shellGravity;
        const vy0 = tpl.launchVy;
        const dyTotal = groundY - oy;
        const disc = vy0 * vy0 + 2 * g * dyTotal;
        const t = disc > 0 ? (-vy0 + Math.sqrt(disc)) / g : 40;
        const vx = (predX - ox) / Math.max(t, 1);
        const shell = new Bullet(ox, oy, vx, vy0, tpl.contactDmg);
        shell._gravity = g;
        shell._mortar = true;
        shell._reticleX = predX;
        shell._reticleY = groundY;
        shell._splashR = tpl.splashR;
        shell._splashShots = tpl.splashShots;
        shell._splashDmg = tpl.splashDmg;
        shell.life = Math.round(t) + 30;   // generous cap; detonation ends it first
        shell.color = '#ffb060';
        globalEnemyBullets.push(shell);
        this._artAction = 12;
        this._heard('mortarLaunch');
        // Muzzle puff at the barrel.
        for (let i = 0; i < 4; i++) {
            particles.spawn(ox, oy, (Math.random() - 0.5) * 0.8, -0.6 - Math.random() * 0.5,
                10 + (Math.random() * 4 | 0), '#b0a080', 1, 0.04);
        }
    }

    // R632: mine-layer "sapper". A ground walker that paces toward the player
    // and periodically DROPS a proximity mine behind itself (an enemy-bullet,
    // not a separate entity — reuses the whole bullet lane). The mine falls to
    // the floor, arms after mineArm frames, then trips the shared shrapnel ring
    // when the player steps inside mineTrigger. The drop is gated on the same
    // fairness rules as other shooters (no laying while the player is hidden).
    _sapper(level, player) {
        const tpl = this.tpl;
        const dx = player.x - this.x;
        const toPlayer = dx > 0 ? 1 : -1;

        // R637: PANIC BURST. The first frame the sapper drops below panicHp of
        // its max HP, it scatters a tight mine cluster at its feet and turns to
        // FLEE. Gated on being grounded + the player visible (same fairness rule
        // as a normal drop) so it never fires off-screen; if it can't fire yet it
        // stays un-panicked and tries again next frame.
        const hidden = player.waterHidden || player.grassHidden || player.state === STATE.COVER;
        if (!this._panicked && this.hp <= this.maxHp * (tpl.panicHp || 0.5)
            && !hidden && !(this.owlPause > 0) && this._isOnGround(level)) {
            this._panicked = true;
            this._fleeTimer = tpl.panicFlee || 70;
            // Scatter the cluster — centered, spread so neighbors fall inside
            // each other's chain radius (R636 makes the whole cluster cascade).
            const n = tpl.panicMines || 3;
            for (let i = 0; i < n; i++) {
                const off = (i - (n - 1) / 2) * 10;       // -10, 0, +10 for n=3
                this._dropMine(level, off);
            }
            particles.floatingText(this.x + this.w / 2, this.y - 8, 'PANIC!', '#ff6040', 30, -0.6, 1);
            this._heard('sapperPanic');     // with the clatter of its mines
        }

        // While fleeing, run AWAY from the player at panicSpeed; otherwise pace
        // toward them as usual.
        let moveDir, speed;
        if (this._fleeTimer > 0) {
            this._fleeTimer--;
            moveDir = -toPlayer;                       // opposite the player
            speed = tpl.panicSpeed || 1.6;
            this.facing = moveDir;                     // face the run direction
        } else {
            this.facing = toPlayer;
            moveDir = toPlayer;
            speed = tpl.speed;
        }

        // Walk toward/away from the player (hold still only when adjacent & calm).
        this.vx = (this._fleeTimer > 0 || Math.abs(dx) > 20) ? moveDir * speed : 0;
        this.vy += GAME.GRAVITY;
        const xRes = level.moveX(this, this.vx);
        this.x = xRes.x;
        if (xRes.hit) this.vx = 0;           // bumped a wall — stop, will re-face next tick
        const yRes = level.moveY(this, this.vy, true, this.vy);
        this.y = yRes.y; if (yRes.hit && yRes.landed) this.vy = 0;
        // Walk-cycle frame for the sprite.
        if (Math.abs(this.x - (this._lastWalkX || 0)) > 1) {
            this.frame = (this.frame + 0.1) % 4;
            this._lastWalkX = this.x;
        }
        // Drop cadence — never lay a mine while the player is hidden / owl-paused
        // (it'd be an unfair off-screen hazard), and only once we've settled on
        // the ground so the mine drops onto real floor. Fleeing suppresses the
        // routine drop so the panic burst reads as a distinct beat.
        if (hidden) {
            this._noticeTargetLost();
            return;
        }
        if (this.owlPause > 0 || this._fleeTimer > 0) return;
        if (this.timer % tpl.dropInterval === 0 && this.timer > 0 && this._isOnGround(level)) {
            this._dropMine(level);
        }
    }

    // R632: drop a single proximity mine behind the sapper. The mine is a
    // stationary enemy-bullet tagged _mine; Bullet.update settles it onto the
    // ground and ticks its arm timer, while the manager loop runs the proximity
    // trigger + the R633 shootable-mine check.
    _dropMine(level, offsetX = null) {
        const tpl = this.tpl;
        // Drop slightly behind the direction of travel so the sapper walks away
        // from its own mine rather than parking on it. R637: a panic burst passes
        // an explicit offset so the cluster spreads around the sapper's feet.
        const ox = offsetX != null
            ? this.x + this.w / 2 + offsetX
            : this.x + this.w / 2 - this.facing * 6;
        const oy = this.y + this.h - 2;
        const mine = new Bullet(ox, oy, 0, 0.4, tpl.contactDmg);
        mine._mine = true;
        mine._mineArm = tpl.mineArm;
        mine._mineTrigger = tpl.mineTrigger;
        mine._mineSettled = false;
        mine._splashR = tpl.splashR;
        mine._splashShots = tpl.splashShots;
        mine._splashDmg = tpl.splashDmg;
        mine._mineChainR = tpl.mineChainR;     // R636: sympathetic-detonation radius
        mine.life = tpl.mineLife;
        mine.color = '#ff7030';
        globalEnemyBullets.push(mine);
        this._artAction = 12;
        if (offsetX == null) this._heard('mineDrop');
        // Small drop puff.
        for (let i = 0; i < 3; i++) {
            particles.spawn(ox, oy, (Math.random() - 0.5) * 0.6, -0.2 - Math.random() * 0.3,
                8 + (Math.random() * 4 | 0), '#7a6a40', 1, 0.05);
        }
    }

    // R639: dead man's switch. Drops one mine at the sapper's feet that is
    // ALREADY armed and settled (no arm delay) — a kill leaves a live hazard
    // exactly where the corpse fell. Routed through the same _mine plumbing so
    // it trips (R632), shoots clear (R633), punts (R634/R635), and chains
    // (R636) like any other. Called from the death paths in hurt()/_tickStatus.
    _dropDeathMine() {
        const tpl = this.tpl;
        const ox = this.x + this.w / 2;
        const oy = this.y + this.h - 2;
        const mine = new Bullet(ox, oy, 0, 0, tpl.contactDmg);
        mine._mine = true;
        mine._mineArm = 0;                 // live immediately — the trap is sprung
        mine._mineTrigger = tpl.mineTrigger;
        mine._mineSettled = true;          // no settle bounce; it's planted
        mine._splashR = tpl.splashR;
        mine._splashShots = tpl.splashShots;
        mine._splashDmg = tpl.splashDmg;
        mine._mineChainR = tpl.mineChainR;
        mine.life = tpl.mineLife;
        mine.color = '#ff7030';
        globalEnemyBullets.push(mine);
        sfxFrom('hudLowAmmo', ox, 0.8);     // live at once, see Bullet.update
        particles.floatingText(ox, oy - 8, 'DEAD MAN', '#ff6040', 26, -0.5, 1);
    }

    // R325: dive-bomber — glides horizontally at fixed Y. When player's
    // X is within `diveTriggerDx` of dive-bomber's X, the bomber commits
    // to a 45° dive trajectory toward the player. Single-use; explodes
    // on terrain or contact.
    _diveBomb(level, player) {
        const tpl = this.tpl;
        const dx = player.x - this.x;
        if (this._diveWindup > 0) {
            // Brake visibly before the dive and hold its announced vector.
            // The previous commit flash only appeared after movement began.
            this._diveWindup--;
            if (this._diveWindup === 0) this._dived = true;
            return;
        }
        if (this._dived) {
            // Already committed: maintain ballistic velocity
            this.x += this._diveVx;
            this.y += this._diveVy;
            // Hit terrain?
            if (level.isSolid(this.x + this.w / 2, this.y + this.h / 2)) {
                this.hp = 0;
                this.alive = false;
                const cx = this.x + this.w / 2, cy = this.y + this.h / 2;
                this._heard('jetCrash');
                if (this._defeatVisuals?.add(this, sprites)) particles.hitSpark(cx, cy, '#ffaa50');
                else particles.explosion(cx, cy, '#ffaa50', 14);
                return;
            }
            return;
        }
        // Glide phase — drift horizontally toward player at base speed
        const dir = dx > 0 ? 1 : -1;
        this.facing = dir;
        this.x += dir * tpl.speed;
        // Mild Y-bob for character
        this.y = this.spawnY + Math.sin(this.timer / 18) * 2;
        // Commit to dive when player is below + close in X
        if (Math.abs(dx) < tpl.diveTriggerDx && player.y > this.y + this.h) {
            this._diveWindup = tpl.diveWindup;
            // 45° dive vector toward player
            const dy = player.y - this.y;
            const a = Math.atan2(dy, dx);
            this._diveVx = Math.cos(a) * tpl.diveSpeed;
            this._diveVy = Math.sin(a) * tpl.diveSpeed;
            this._heard('jetDive');     // rises with the pause, howls with the dive
            howling = this;
        }
    }

    // R325: summoner — stationary; spawns folder grunts up to summonMax
    // active. Killed summons stop production but persist.
    _summon(level, player) {
        const tpl = this.tpl;
        this.y = this.spawnY + Math.sin(this.timer / 60) * 2;
        const dx = player.x - this.x;
        this.facing = dx > 0 ? 1 : -1;
        // Don't summon while player hidden / owl-paused
        if (player.waterHidden || player.grassHidden || player.state === STATE.COVER) {
            this._noticeTargetLost();
            return;
        }
        if (this.owlPause > 0) return;
        // Track active spawned children by real-enemy reference. The manager
        // links the spawned Enemy back into this list when it drains the
        // summon queue, so the cap counts living children — not placeholders.
        this._spawned = (this._spawned || []).filter(e => e.alive);
        if (this._spawned.length >= tpl.summonMax) return;
        // A request is already in flight this frame — don't queue a second.
        if (this._pendingSummon) return;
        // Telegraph: bright outline pulse 30 frames before summon
        const summonPhase = this.timer % tpl.summonInterval;
        if (summonPhase >= tpl.summonInterval - 30) {
            this._telegraph = 1 - (tpl.summonInterval - summonPhase) / 30;
            this._artSummonWindup = true;
            if (!this._cast) { this._cast = true; this._heard('summonCast'); }      // over when the folder is there
        } else this._cast = false;
        if (summonPhase === 0 && this.timer > 0) {
            const spawnX = this.x + (this.facing > 0 ? 16 : -16);
            const spawnY = this.y - 6;
            // Request the EnemyManager to spawn it on its next tick. `summoner`
            // lets the manager link the real Enemy back into _spawned for the cap.
            this._pendingSummon = { x: spawnX, y: spawnY, type: tpl.summonType, summoner: this };
            this._artAction = 16;
            particles.shockRing(this.x + this.w / 2, this.y + this.h / 2, 14, 18, '#a0a0ff');
        }
    }

    // R325: shielded walker — slow approach with a front shield that
    // blocks bullets. Shield cycles UP (240f, deflect-mode) then DOWN
    // (60f, exposed). Player needs to time shots OR flank.
    _shieldedWalk(level, player) {
        const tpl = this.tpl;
        const dx = player.x - this.x;
        this.facing = dx > 0 ? 1 : -1;
        // Approach if player is more than 24px away
        if (Math.abs(dx) > 24) {
            this.x += this.facing * tpl.speed;
        }
        // Walk frame for animation
        if (Math.abs(this.x - (this._lastWalkX || 0)) > 1) {
            this.frame = (this.frame + 0.08) % 4;
            this._lastWalkX = this.x;
        }
        // Shield cycle
        this._shieldT = (this._shieldT || 0) + 1;
        const cycleLen = tpl.shieldUpTime + tpl.shieldDownTime;
        const phaseT = this._shieldT % cycleLen;
        this.shieldUp = phaseT < tpl.shieldUpTime;
        if (phaseT === tpl.shieldUpTime) this._heard('shieldDrop');     // now is the moment to shoot
        // Falling to gravity if not on ground
        if (!this._isOnGround(level)) {
            this.y += 1.6;
        }
    }

    _isOnGround(level) {
        return level.isSolid(this.x + 2, this.y + this.h + 1) ||
               level.isSolid(this.x + this.w - 2, this.y + this.h + 1);
    }

    // Called when fire is suppressed because the player is hidden (cover or
    // water). Shows a thought bubble with a randomly-picked phrase for ~2.5s.
    // Cooldown prevents spamming the bubble every frame the player is hidden.
    _noticeTargetLost() {
        if (this._lostBubbleCooldown > 0) {
            this._lostBubbleCooldown--;
            return;
        }
        if (this._lostBubble && this._lostBubble.life > 0) return;
        const i = Math.floor(Math.random() * LOST_TARGET_LINES.length);
        this._lostBubble = { text: callHim(LOST_TARGET_LINES[i], hero()), life: 150 };
        this._lostBubbleCooldown = 240; // ~4s before this enemy bubbles again
        _lostBubblesFired++;
    }

    hurt(dmg, knockDir = 0, opts = {}) {
        // A corpse cannot take a second lethal hit, spawn another mine, or
        // produce a second kill event while awaiting the manager's next cull.
        if (!this.alive) return false;
        // R627/R629: turret damage-amp windows. Two ways to punish the turret,
        // and a hit that satisfies BOTH takes the larger multiplier (no stack),
        // so the numbers stay readable.
        //  - blind side (R627): a shot whose travel direction matches the
        //    turret's facing came from BEHIND its armor. fromDir is the bullet
        //    travel sign (+1 right / -1 left). Needs an active facing.
        //  - overheat (R629): for overheatTime frames after a burst the barrel
        //    is hot and exposed from ANY direction.
        const blindSide = this.tpl.weakBack && opts.fromDir && this.facing
            && opts.fromDir === this.facing;
        const overheated = (this._overheat || 0) > 0;
        if (blindSide || overheated) {
            const mult = Math.max(
                blindSide ? (this.tpl.weakMult || 2) : 1,
                overheated ? (this.tpl.overheatMult || 2) : 1,
            );
            dmg *= mult;
            const cx = this.x + this.w / 2, cy = this.y + this.h / 2;
            const label = overheated && !blindSide ? 'OVERHEAT!' : 'WEAK!';
            const color = overheated ? '#ff8050' : '#ffe070';
            particles.floatingText(cx, cy - 6, label, color, 30, -0.5, 1);
            particles.hitSpark(cx, cy, color);
        }
        this.hp -= dmg;
        this.hitFlash = 6;
        // Knockback push — SPREAD weapon and contact-hits shove the enemy back
        if (opts.knockBack) {
            this.vx = (this.vx || 0) + knockDir * opts.knockBack;
            this.knockStun = Math.max(this.knockStun || 0, opts.knockBack > 1.5 ? 10 : 6);
        }
        // Burn DOT — FLAME applies a damage-over-time tick
        if (opts.burn) {
            this.burnTimer = Math.max(this.burnTimer || 0, opts.burn);
            this.burnDPS = opts.burnDPS || 0.05;
            this._burnBy = opts.burnBy;     // whoever lit it gets the kill
        }
        this._hitSound(opts.sound);
        if (this.hp <= 0) {
            this.alive = false;
            this._clearAttackArt?.();
            const cx = this.x + this.w / 2, cy = this.y + this.h / 2;
            // Keep the authored breaking body visible under a small impact.
            // Bosses and missing assets retain the established explosion,
            // except those who are only beaten and run for it.
            const paintedDefeat = this._defeatVisuals?.add(this, sprites) || this.escapes;
            if (paintedDefeat) particles.hitSpark(cx, cy, '#ffe090');
            else particles.explosion(cx, cy);
            // A shorter, lighter dust ring leaves the painted wreck readable.
            const dustCount = paintedDefeat ? 4 : 8;
            for (let i = 0; i < dustCount; i++) {
                const a = (Math.PI * 2 * i) / dustCount;
                particles.spawn(
                    cx, cy + this.h / 4,
                    Math.cos(a) * 1.4, Math.sin(a) * 0.5 - 0.3,
                    (paintedDefeat ? 12 : 24) + (i & 3), '#604030', 1, 0.03
                );
            }
            // Chunky debris — 6 heavier 2px chunks arc out with strong
            // gravity and fall, using the enemy's body palette so each
            // grunt type's death reads physically distinct (folder = manila,
            // stapler = chrome, cabinet = grey, holepunch = steel-blue).
            if (!paintedDefeat && this.gibPalette) particles.gibChunks(cx, cy, this.gibPalette);
            // Outward shock ring — bosses get a bigger second ring on top.
            particles.shockRing(cx, cy, this.behavior === 'boss' ? 36 : paintedDefeat ? 10 : 22, 14, '#fff');
            if (this.behavior === 'boss') particles.shockRing(cx, cy, 52, 22, '#ffe070');
            this._deathSound();
            // R639: dead man's switch — a killed sapper leaves a live mine.
            if (this.tpl.deathMine) this._dropDeathMine();
            this._leaveBossCorpse();
            return true;
        }
        return false;
    }

    // A hit as it is heard. `how` says what struck, if that is heard more than what it struck
    // (a blade, a ram), and '' stands for fire, which has a sound of its own.
    _hitSound(how) {
        const { hit, cry } = SOUNDS[this.kind || this.type];
        if (how) this._heard(how);
        if (this.hp <= 0) return;     // the end is heard instead
        // One thud for all the pellets of a volley. None while the saw is in there (it sets
        // _shakeTimer): the hero's file plays that.
        if (how == null && !(this._shakeTimer > 0) && !(this.timer - this._hitHeard < 4)) {
            this._hitHeard = this.timer;
            this._heard(hit);
        }
        // The living cry out, but not at every one of ten shots a second, and not like a clock.
        if (cry && !(this.timer < this._nextCry)) {
            this._nextCry = this.timer + 75 + Math.floor(this.hp * 17) % 60;
            this._heard(cry);
        }
    }

    // The end of it. A machine as big as a boss blows up, and is heard falling apart in that.
    _deathSound() {
        if (this.escapes) { this._heard('painHuman'); return; }     // beaten, but he runs: see tickFallen
        if (BURNS[this.kind]) this._heard('explode');
        this._heard(SOUNDS[this.kind || this.type].die);
        if (howling === this) { howling = null; audio.hush('jetDive'); }      // his own howl, not that of the next one
    }

    // R662: if this is a boss with a painted death frame, leave a fading
    // corpse where it died. No-op for everything else.
    _leaveBossCorpse() {
        if (this.behavior !== 'boss') return;
        const picture = (part) => {
            const key = `boss_${this.kind}_${part}`;
            return sprites.has(key) && sprites.shrunk(key, this.artScale);
        };
        const leave = (part, extra) => {
            const key = picture(part);
            if (key) bossCorpses.push({
                key,
                cx: this.x + this.w / 2,
                groundY: this.y + this.h,
                t: 120,
                flipH: FACES_RIGHT.has(this.kind) && this.facing < 0,
                falls: !!BOSS_TEMPLATES[this.kind].grounded,
                ...extra,
            });
            return !!key;
        };
        if (this.escapes) {
            // He drops what he holds and makes for the right edge, in the
            // direction his hurt picture already looks.
            leave('left', { cx: this.x + this.w / 2 + (this.facing < 0 ? -26 : 26) * this.artScale, wide: 8 });
            leave('run', { t: 260, flipH: false, runs: 0, passing: picture('run_2') });
        } else if (VANISHES.has(this.kind)) {
            // The last hit is still seen on him, then he is gone (tickFallen). There
            // is no such picture of Steve Jobs: he goes at once. It takes the sound a third
            // of a second to rise to that flash.
            this._heard('vanish');
            if (!leave('hurt', { t: 26, vanishes: true })) goUp(this.x + this.w / 2, this.y + this.h);
        } else leave('death');
        // The chopper goes down burning, nose first, under its own explosions.
        if (this.kind === 'HELICOPTER' && sprites.has('helicopter')) {
            bossCorpses.push({ key: 'helicopter', cx: this.x + this.w / 2, groundY: this.y + this.h, t: 150, dives: 0 });
        }
    }

    _tickStatus() {
        if (!this.alive) return;
        // Burn DOT — small recurring damage with flame particle
        if (this.burnTimer > 0) {
            this.burnTimer--;
            this.hp -= this.burnDPS || 0.05;
            if (this.timer % 6 === 0) this._heard('fireLoop');
            if (this.burnTimer % 6 === 0) {
                particles.spawn(
                    this.x + Math.random() * this.w,
                    this.y + Math.random() * (this.h / 2),
                    (Math.random() - 0.5) * 0.4, -0.6 - Math.random() * 0.4,
                    14 + Math.random() * 4, '#ff8050', 1, -0.04
                );
            }
            if (this.hp <= 0) {
                this.alive = false;
                this._clearAttackArt?.();
                const cx = this.x + this.w / 2, cy = this.y + this.h / 2;
                const paintedDefeat = this._defeatVisuals?.add(this, sprites) || this.escapes;
                if (paintedDefeat) particles.hitSpark(cx, cy, '#ff8050');
                else particles.explosion(cx, cy);
                if (!paintedDefeat && this.gibPalette) particles.gibChunks(cx, cy, this.gibPalette);
                particles.shockRing(cx, cy, paintedDefeat ? 10 : 22, 14, '#ff8050');
                this._deathSound();
                // R639: dead man's switch fires on a burn-death too.
                if (this.tpl.deathMine) this._dropDeathMine();
                this._leaveBossCorpse();
                this._burnBy?._creditKill?.(this);
            }
        }
        // Knock stun — block AI updates briefly
        if (this.knockStun > 0) this.knockStun--;
    }

    intersects(box) {
        return this.x < box.x + box.w && this.x + this.w > box.x &&
               this.y < box.y + box.h && this.y + this.h > box.y;
    }

    draw(ctx, camera) {
        if (!this.alive || this._later) return;     // _later: see EnemyManager.drawInFront
        // Ground-contact drop shadow under non-flying grunts. Skipped for
        // those that fly. Same trick as the player — anchors
        // the sprite to the painted floor instead of floating on top.
        if (this.behavior !== 'hover_sniper' && this.behavior !== 'fly_sine' && this.behavior !== 'dive_bomb') {
            const shY = Math.round(this.y + this.h - 1 - camera.viewY);
            const shCX = Math.round(this.x + this.w / 2 - camera.viewX);
            ctx.save();
            ctx.fillStyle = 'rgba(0,0,0,0.38)';
            ctx.beginPath();
            ctx.ellipse(shCX, shY, this.w * 0.55, 2, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
        }

        // Pick frame: attack (charge wind-up / hop / sniper telegraph),
        // hurt (recent damage), or base. Falls back gracefully if variant missing.
        const dyingShortly = this.hp <= 1 && this.maxHp > 2;
        const reducedMotion = options.get('reducedMotion');
        const attackPose = (this.behavior === 'charge' && this.subState === 1)
                        || (this.behavior === 'fly_sine' && (this._preFire > 0 || this._artAction > 0))
                        || (this.behavior === 'hover_sniper' && this.subTimer > 0)
                        || (this.behavior === 'turret' && this.subTimer > 0)
                        || (this.behavior === 'mortar' && this.subTimer > 0)
                        || (this.behavior === 'hop' && this.vy < -1)
                        || (this._diveWindup || 0) > 0;
        let useSprite = this.sprite;
        if (dyingShortly) {
            // A wounded enemy is still a threat; reserve defeat art for the
            // inert renderer-only snapshot after its actual lethal hit.
            const h = this.sprite + '_hurt';
            if (sprites.has(h)) useSprite = h;
        } else if (this.hitFlash > 4) {
            const v = this.sprite + '_hurt';
            if (sprites.has(v)) useSprite = v;
        } else if (attackPose) {
            const v = this.sprite + '_attack';
            if (sprites.has(v)) useSprite = v;
        } else if (this.tpl.gait && (this.behavior === 'fly_sine'
                || this.behavior === 'hover_sniper'
                || Math.abs(this.vx) > 0.1)) {
            // The gait plays during any locomotion state. Flyers are always in
            // flight; the others walk only while actually moving (a paused
            // stapler is "idle", not "walking"). A charging cabinet runs.
            const { gait, gaitEach } = this.tpl;
            const v = gait[Math.floor(this.timer / (this.subState === 2 ? gaitEach / 2 : gaitEach)) % gait.length];
            if (sprites.has(v)) useSprite = v;
        }
        // Authored action poses preserve each enemy's body and ground anchor.
        // In particular, lowering a shield no longer turns into another enemy.
        const actionSprite = r720EnemyPose(this);
        if (actionSprite && sprites.has(actionSprite)) useSprite = actionSprite;
        const dims = getSpriteDims(useSprite);
        const dx = Math.round(this.x + this.w / 2 - dims.w / 2 - camera.viewX);
        let dy = Math.round(this.y + this.h - dims.h - camera.viewY);
        // Marks over the head sit above the middle of the body and the painted
        // top of the resting figure, not above the corner of a roomy canvas.
        const midX = Math.round(this.x + this.w / 2 - camera.viewX);
        const top = dy + (sprites.boundsOf(this.sprite)?.y || 0);
        // Idle-breath bob — sub-pixel sine that resolves to a 0/-1 step so
        // the silhouette isn't pixel-locked between behavior beats. Skip
        // while hurt/charging/attacking (those states have their own motion)
        // and for flying enemies (already animated by hover_sniper math).
        const calmState = this.hitFlash === 0
            && this.knockStun === 0
            && this.behavior !== 'hover_sniper'
            && this.subState !== 1
            && Math.abs(this.vx || 0) < 0.2
            && Math.abs(this.vy || 0) < 0.2;
        if (calmState && !reducedMotion) {
            const bob = Math.sin(this.timer * 0.05 + this._breathPhase) > 0.5 ? -1 : 0;
            dy += bob;
        }
        // R240: chainsaw shake — _shakeTimer is refreshed each frame the
        // saw is grinding the enemy (see player._tickChainsaw). Random ±1px
        // offset both axes while active. Tick happens here instead of in
        // update() so the shake reads even during the chainsaw's per-frame
        // attack window when other state updates may be gated by stun.
        let shakeDX = 0, shakeDY = 0;
        if ((this._shakeTimer || 0) > 0) {
            if (!reducedMotion) {
                shakeDX = ((Math.random() * 2) | 0) - 1;
                shakeDY = ((Math.random() * 2) | 0) - 1;
            }
            this._shakeTimer--;
        }
        // Always draw the base sprite first so the silhouette stays
        // continuously visible against painted bgs (the old alternate-
        // frame skip read as a broken sprite). Add a 'lighter' white wash
        // on top while hitFlash is active for a steady "took damage" flash.
        // The four with a gait bring their own closed outline.
        drawEnemyFrame(ctx, useSprite, dx + shakeDX, dy + shakeDY, this.facing > 0, !this.tpl.gait);
        // Tints are stamped as silhouettes. source-atop cannot confine a fill to
        // the sprite here: the canvas behind it is already opaque, so it paints
        // the whole rectangle (the player's rim light had the same bug, R178).
        const tint = (color, alpha) => {
            ctx.save();
            ctx.globalAlpha = alpha;
            sprites.drawSilhouette(ctx, useSprite, color, dx + shakeDX, dy + shakeDY, this.facing > 0);
            ctx.restore();
        };
        if (this.hitFlash > 0) tint('#ffffff', 0.6 * Math.min(1, this.hitFlash / 6));
        // R629: overheat glow — while the turret's barrel is hot (post-burst
        // punish window) wash it in a pulsing orange-red so the player reads
        // "hit me now, from anywhere."
        if ((this._overheat || 0) > 0) {
            tint('#ff5020', reducedMotion ? 0.4 : 0.4 + Math.sin(this.timer * 0.5) * 0.25);
            // Heat shimmer — a couple of rising sparks off the barrel top.
            if (this.timer % 4 === 0) {
                particles.spawn(
                    dx + dims.w / 2 + (Math.random() - 0.5) * 6 + camera.viewX,
                    dy + 2 + camera.viewY,
                    (Math.random() - 0.5) * 0.3, -0.6 - Math.random() * 0.3,
                    12 + (Math.random() * 4 | 0), '#ff8050', 1, -0.03
                );
            }
        }
        // Imminent-death danger pulse: 1-px red corner ticks on tougher
        // enemies (maxHp > 2) when down to 1 HP. Lets the player read
        // "one more shot kills this guy" without needing a HP bar. Skip
        // during hit-flash so the flash isn't muddied.
        if (dyingShortly && this.hitFlash === 0) {
            const pulse = reducedMotion ? 0.75 : 0.45 + Math.sin(this.timer * 0.35) * 0.35;
            ctx.save();
            ctx.globalAlpha = pulse;
            ctx.fillStyle = '#ff3030';
            // 1-px tick at each corner of the sprite bbox
            ctx.fillRect(dx - 1, dy - 1, 2, 1); ctx.fillRect(dx - 1, dy - 1, 1, 2);
            ctx.fillRect(dx + dims.w - 1, dy - 1, 2, 1); ctx.fillRect(dx + dims.w, dy - 1, 1, 2);
            ctx.fillRect(dx - 1, dy + dims.h, 2, 1); ctx.fillRect(dx - 1, dy + dims.h - 1, 1, 2);
            ctx.fillRect(dx + dims.w - 1, dy + dims.h, 2, 1); ctx.fillRect(dx + dims.w, dy + dims.h - 1, 1, 2);
            ctx.restore();
        }
        // Owl-pause cue: small "!" floating above enemy head — distracted
        if (this.owlPause > 0) {
            const px = midX;
            const py = top - 6 + Math.sin(this.timer * 0.3) * 1;
            ctx.fillStyle = '#ffe070';
            ctx.fillRect(Math.round(px), Math.round(py), 1, 3);
            ctx.fillRect(Math.round(px), Math.round(py + 4), 1, 1);
        }
        // Knock-stun cue: tiny stars circle the head
        if (this.knockStun > 0) {
            const px = midX;
            const py = top - 2;
            ctx.fillStyle = '#fff';
            for (let i = 0; i < 3; i++) {
                const a = this.timer * 0.2 + i * (Math.PI * 2 / 3);
                ctx.fillRect(Math.round(px + Math.cos(a) * 4), Math.round(py + Math.sin(a) * 2), 1, 1);
            }
        }
        // A steady fill and direction chevron announce both when and where
        // a cabinet will lunge. No disappearing flash at the critical beat.
        if (this.behavior === 'charge' && this.subState === 1) {
            const cx = Math.round(this.x + this.w / 2 - camera.viewX);
            const fill = Math.max(1, Math.ceil(14 * this.subTimer / this.tpl.chargeWindup));
            ctx.fillStyle = '#1a0810';
            ctx.fillRect(cx - 8, top - 5, 16, 4);
            ctx.fillStyle = '#ffad70';
            ctx.fillRect(cx - 7, top - 4, fill, 2);
            const tip = cx + this.facing * 12;
            ctx.fillRect(tip, top - 4, 1, 2);
            ctx.fillRect(tip - this.facing, top - 5, 1, 4);
        }
        // Stunned visual — 3 yellow stars orbiting above the enemy's head.
        // Reads from across the screen as "this one is helpless, finish it".
        if ((this._stunTimer || 0) > 0) {
            const cx = midX;
            const cy = top - 4;
            const t = this.timer * 0.18;
            for (let i = 0; i < 3; i++) {
                const a = t + (i / 3) * Math.PI * 2;
                const sx = cx + Math.cos(a) * 7;
                const sy = cy + Math.sin(a) * 2.5;
                // Star: 3x3 cross with dark center
                ctx.fillStyle = '#1a0810';
                ctx.fillRect(sx - 2, sy - 1, 5, 3);
                ctx.fillRect(sx - 1, sy - 2, 3, 5);
                ctx.fillStyle = '#ffe070';
                ctx.fillRect(sx - 1, sy, 3, 1);
                ctx.fillRect(sx, sy - 1, 1, 3);
                ctx.fillStyle = '#fff8c8';
                ctx.fillRect(sx, sy, 1, 1);
            }
        }
        // Pre-fire muzzle telegraph — glowing red dot at enemy center
        // along the aim direction, intensifying over the 14 frames before
        // the shot. Gives the player time to dodge instead of bullets
        // appearing instantly from a still sprite.
        if (this._preFire > 0) {
            const cx = this.x + this.w / 2 - camera.viewX;
            const cy = this.y + this.h / 2 - camera.viewY;
            const ax = this._preFireDx || 0;
            const ay = this._preFireDy || 0;
            // Glow site: 5px out along aim
            const gx = cx + ax * 5;
            const gy = cy + ay * 5;
            ctx.save();
            ctx.globalAlpha = 0.4 + this._preFire * 0.5;
            // Outer warning red
            ctx.fillStyle = '#ff3030';
            const r = 2 + this._preFire * 2;
            ctx.beginPath();
            ctx.arc(gx, gy, r, 0, Math.PI * 2);
            ctx.fill();
            // Hot core
            ctx.globalAlpha = 0.6 + this._preFire * 0.4;
            ctx.fillStyle = '#ffe070';
            ctx.beginPath();
            ctx.arc(gx, gy, Math.max(0.5, r - 1.5), 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
        }
        // Alert "!" bubble — fires on first activation. Telegraphs that this
        // enemy has spotted the player so off-camera threats don't surprise.
        if (this._alertBubble && this._alertBubble > 0) {
            const bx = midX;
            const by = top - 6;
            const t = this._alertBubble;
            // First 8 frames pop in, last 8 frames fade out
            const popIn = Math.min(1, (40 - t) / 8);
            const fade = Math.min(1, t / 8);
            ctx.globalAlpha = Math.min(popIn, fade);
            // Drop-shadow + red exclamation block
            ctx.fillStyle = '#1a0810';
            ctx.fillRect(bx - 3, by - 6, 6, 9);
            ctx.fillStyle = '#ff4040';
            ctx.fillRect(bx - 2, by - 6, 4, 5);
            ctx.fillRect(bx - 1, by + 1, 2, 2);
            // Bright top highlight
            ctx.fillStyle = '#ffd0d0';
            ctx.fillRect(bx - 1, by - 5, 1, 2);
            ctx.globalAlpha = 1;
            this._alertBubble--;
        }
        // Thought bubble — "where did he go?" when the player is hidden.
        // _lostBubble is set by _noticeTargetLost(); fades over 120 frames so
        // a brief hide-and-pop doesn't leave the bubble stuck on screen. Drawn
        // after all enemies (drawLostBubbles), or one covers the other's words.
        if (this._lostBubble && this._lostBubble.life > 0) {
            Object.assign(this._lostBubble, { x: midX, y: top, feet: this.y + this.h - camera.viewY, seen: true });
            this._lostBubble.life--;
        }
        // Shared committed aim cue for snipers and turrets. Its origin uses
        // the bullet's world-space muzzle, not the painted sprite's bounds.
        if ((this.behavior === 'hover_sniper' || this.behavior === 'turret')
            && (this.subTimer > 0 || (this._burstLeft || 0) > 0) && this._aimX != null) {
            const cx = this.x + this.w / 2 - camera.viewX;
            const cy = this.y + this.h / 2 - camera.viewY;
            const ax = Math.round(this._aimX - camera.viewX);
            const ay = Math.round(this._aimY - camera.viewY);
            const t = 1 - (this.subTimer / this.tpl.beamCharge);
            // Aim line: faint → bright
            ctx.globalAlpha = 0.2 + t * 0.3;
            ctx.strokeStyle = '#ffad70';
            ctx.lineWidth = 1;
            ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(ax, ay); ctx.stroke();
            // Steady outlined reticle: readable on bright backgrounds and
            // still visible with reduced motion, without a strobing target.
            ctx.globalAlpha = 1;
            const dotR = 4;
            ctx.fillStyle = '#1a0810';
            ctx.fillRect(ax - dotR - 1, ay - 1, dotR * 2 + 3, 3);
            ctx.fillRect(ax - 1, ay - dotR - 1, 3, dotR * 2 + 3);
            ctx.fillStyle = t > 0.7 ? '#ffe8a8' : '#ff8050';
            ctx.fillRect(ax - dotR, ay, dotR * 2 + 1, 1);
            ctx.fillRect(ax, ay - dotR, 1, dotR * 2 + 1);
        }
        // R325 + R346: shielder front-shield overlay. The R346 painted
        // 'shielder' sprite has the shield baked in; only draw the
        // procedural overlay as a fallback when the painted asset is
        // missing.
        if (this.behavior === 'shielded_walk' && this.shieldUp && !sprites.has('shielder')) {
            const sW = this.tpl.shieldW || 12;
            const sH = this.tpl.shieldH || 16;
            const sX = Math.round(((this.facing > 0) ? this.x + this.w : this.x - sW) - camera.viewX);
            const sY = Math.round(this.y + 2 - camera.viewY);
            ctx.save();
            // Dark body
            ctx.fillStyle = '#2a3038';
            ctx.fillRect(sX, sY, sW, sH);
            // Bright metallic edge facing the player
            ctx.fillStyle = '#a0a8b8';
            const edgeX = (this.facing > 0) ? sX + sW - 1 : sX;
            ctx.fillRect(edgeX, sY, 1, sH);
            // Bolts
            ctx.fillStyle = '#404048';
            ctx.fillRect(sX + 2, sY + 2, 1, 1);
            ctx.fillRect(sX + 2, sY + sH - 3, 1, 1);
            ctx.fillRect(sX + sW - 3, sY + 2, 1, 1);
            ctx.fillRect(sX + sW - 3, sY + sH - 3, 1, 1);
            // Cross-hatch ridges for depth
            ctx.fillStyle = '#404048';
            for (let i = 4; i < sH - 4; i += 4) {
                ctx.fillRect(sX + 1, sY + i, sW - 2, 1);
            }
            ctx.restore();
        }
        // Bomber brake cue: a short trajectory tick and a filling warning
        // bar. It remains visible for the entire pre-dive pause.
        if (this.behavior === 'dive_bomb' && this._diveWindup > 0) {
            const cx = this.x + this.w / 2 - camera.viewX;
            const cy = this.y + this.h / 2 - camera.viewY;
            const progress = 1 - this._diveWindup / this.tpl.diveWindup;
            ctx.fillStyle = '#1a0810';
            ctx.fillRect(Math.round(cx) - 8, top - 5, 16, 4);
            ctx.fillStyle = '#ffad70';
            ctx.fillRect(Math.round(cx) - 7, top - 4, Math.max(1, Math.ceil(progress * 14)), 2);
            const ux = this._diveVx / this.tpl.diveSpeed;
            const uy = this._diveVy / this.tpl.diveSpeed;
            for (let i = 10; i <= 16; i += 3) {
                const x = Math.round(cx + ux * i), y = Math.round(cy + uy * i);
                ctx.fillStyle = '#1a0810';
                ctx.fillRect(x - 1, y - 1, 3, 3);
                ctx.fillStyle = '#ffad70';
                ctx.fillRect(x, y, 1, 1);
            }
        }
    }
}

// Boss base. Specific bosses subclass and override _patterns().
class Boss extends Enemy {
    constructor(x, y, kind) {
        const tpl = BOSS_TEMPLATES[kind];
        super(x, y, 'cabinet');
        this.kind = kind;
        this.w = tpl.w; this.h = tpl.h;
        this.hp = tpl.hp; this.maxHp = tpl.hp;
        this.score = tpl.score;
        this.contactDmg = tpl.contactDmg;
        this.phase = 1;
        this.tagline = tpl.tagline;
        this.name = this.kind === 'BONZI' && hero() === 'bonzi' ? 'COPY OF BONZI' : tpl.name;
        this.color = tpl.color;
        this.sprite = tpl.sprite || 'cabinet';
        if (VANISHES.has(kind)) this.gibPalette = null;   // no splinters of steel from them
        this.behavior = 'boss';
        this.attackIndex = 0;
        this.attackTimer = 120; // brief intro before first attack
        this.subState = 0;
        // R231: patrol anchor. Bosses oscillate around their spawn x so
        // they don't feel like statues. The arena is a ±PATROL_RANGE
        // window around this anchor — boss never drifts past that even
        // chasing the player, so it stays in the visible camera frame.
        this._anchorX = x + tpl.w / 2;
        this._patrolPhase = 0;
        // Per-boss patrol style. Some bosses suit a slow sweep, some
        // suit a snappy track-the-player pursuit, some hop in place.
        // Encoded as a hint on the template (movement: 'sweep'|'pursue'|
        // 'hop'|'flyby'|'static'). Defaults to 'sweep' for legacy bosses.
        this._landedAt = -Infinity;
        this.artScale = 1;          // mini-bosses are painted smaller
        this._movement = tpl.movement || 'sweep';
        // Movement speed multiplier — phase 2 enrage doubles it.
        this._moveSpeed = tpl.moveSpeed || 0.5;
        this._artAttackVariant = null;
        this._artAttackPhase = 0;
        this._artAttackFacing = -1;
    }

    // The chopper's box is its whole 240px picture. Only the fuselage hurts to
    // touch, not the empty air under its tail boom, ahead of its nose or below
    // its skids.
    intersects(box) {
        if (this.kind !== 'HELICOPTER') return super.intersects(box);
        return this.x + 80 < box.x + box.w && this.x + 210 > box.x &&
               this.y < box.y + box.h && this.y + this.h - 6 > box.y;
    }

    _recordAttackArt(variant, targetX) {
        this._artAttackVariant = variant;
        this._artAttackPhase = this.phase;
        this._artAttackFacing = targetX < this.x + this.w / 2 ? -1 : 1;
    }

    _clearAttackArt() {
        this._artAttackVariant = null;
        this._artAttackPhase = 0;
        this._fireFlash = 0;
        this._artRecovery = 0;
        this._bonziAttack = null;
        this._spindlerTarget = null;
    }

    _litUp() { return hitLight(this.timer, this._hitAt, this._flashAt); }

    update(level, player) {
        if (!this.alive) return;
        this.timer++;
        if (this.hitFlash >= 6) {
            if (!(this.timer - this._hitAt < 24)) this._flashAt = this.timer;
            this._hitAt = this.timer;
        }
        if (this.hitFlash > 0) this.hitFlash--;
        if (this._shakeTimer > 0) this._shakeTimer--;     // the saw is out again: see _hitSound()
        // R662: fire-pose window — set when a pattern actually fires so the
        // boss_<KIND>_fire frame (if painted) shows for a beat.
        if (this._fireFlash > 0) this._fireFlash--;
        if (this._artRecovery > 0) this._artRecovery--;
        // R512: tick down JOBS "ONE MORE THING" telegraph counter so the
        // pre-fire yellow halo only shows during the 30-frame windup
        if (this._oneMoreThingTelegraph > 0) this._oneMoreThingTelegraph--;
        // Gravity if grounded boss
        if (BOSS_TEMPLATES[this.kind].grounded) {
            this.vy += GAME.GRAVITY * 0.5;
            const yRes = level.moveY(this, this.vy, true, this.vy);
            this.y = yRes.y;
            if (yRes.hit && yRes.landed) {
                if (this.vy > 2) this._heard('stomp', 0.4);     // from a hop: at rest he only sinks
                this.vy = 0;
                this._landedAt = this.timer;
            }
        }
        // R232: PATROL MOVEMENT. Every boss visibly moves around its arena
        // anchor so the fight reads as dynamic. Camera does followBossArena
        // now (biases toward player↔boss midpoint), so we can give bosses a
        // wider patrol — they stay framed because the camera follows. Phase 2
        // boosts speed. Hop bosses get their own kinematic logic below.
        const PATROL_RANGE = 72;
        const speedMul = this.phase === 2 ? 1.6 : 1.0;
        const baseSpeed = this._moveSpeed * speedMul;
        const cx = this.x + this.w / 2;
        const playerCX = player ? player.x + player.w / 2 : cx;
        let desiredVX = 0;
        if (this._movement === 'sweep') {
            // Sinusoidal sweep around anchor. Slow, predictable, telegraphs
            // the boss's position so the player can plan jumps.
            this._patrolPhase += 0.018 * speedMul;
            const target = this._anchorX + Math.sin(this._patrolPhase) * PATROL_RANGE;
            desiredVX = (target - cx) * 0.08;
        } else if (this._movement === 'pursue') {
            // Track the player but clamped to anchor ± PATROL_RANGE so it
            // can't chase Clippy off-screen. Active pursuit reads as menace.
            const clampedTarget = Math.max(this._anchorX - PATROL_RANGE,
                                            Math.min(this._anchorX + PATROL_RANGE, playerCX));
            desiredVX = Math.sign(clampedTarget - cx) * baseSpeed;
            // Stop micro-jittering when basically on target
            if (Math.abs(clampedTarget - cx) < 4) desiredVX = 0;
        } else if (this._movement === 'hop') {
            // Hops in place — when grounded, leap toward player, capped to
            // the patrol window. Adds vertical menace too.
            // At rest, gravity only presses him into the floor every third frame
            // or so. Waiting for that to fall on exactly frame 90 left him
            // standing still for the rest of the fight after a hop or two.
            this._patrolPhase++;
            if (this._patrolPhase >= 90 && this.timer - this._landedAt < 6) {
                this._patrolPhase = 0;
                const target = Math.max(this._anchorX - PATROL_RANGE,
                                        Math.min(this._anchorX + PATROL_RANGE, playerCX));
                this.vx = Math.sign(target - cx) * baseSpeed * 2.2;
                this.vy = -3.2;
            }
            // Friction so the hop lands and stops
            this.vx *= 0.96;
            desiredVX = this.vx;
        } else if (this._movement === 'flyby') {
            // Floating boss — sweeps wider and higher. Used for airborne
            // / non-grounded kinds like ALGORITHM.
            this._patrolPhase += 0.024 * speedMul;
            const target = this._anchorX + Math.sin(this._patrolPhase) * (PATROL_RANGE + 16);
            desiredVX = (target - cx) * 0.10;
            // Gentle vertical bob, on its own clock so turning at a wall does
            // not jerk it. It only rises from the seat it was given: dipping
            // into the floor made every step sideways count as hitting a wall.
            const baseY = (this._anchorY ||= this.y);
            this._bobPhase = (this._bobPhase || 0) + 0.034 * speedMul;
            this.y = baseY - 8 + Math.cos(this._bobPhase) * 8;
        } else if (this._movement === 'chase') {
            // R357: helicopter is CHASING the player — it sits BEHIND
            // by ~80 px (looming threat from over the shoulder) and
            // periodically swoops forward to overtake + corner. Player
            // runs right; chopper closes the gap. Vertical altitude
            // tracks ~70 px above the player so the silhouette dominates
            // the upper half of the screen.
            this._patrolPhase += 0.06 * speedMul;
            // Chase cycle: 4 seconds menacing-behind, 1.5 second swoop-ahead,
            // then loop. Sells "it's about to catch you" without making
            // the player's run-right rhythm impossible.
            this._chaseCycle = ((this._chaseCycle || 0) + 1) % 330;
            const swooping = this._chaseCycle > 240;
            const lead = swooping ? +80 : -100;
            const desiredX = playerCX + lead;
            // R361/R363: the chopper sits just above the player's head,
            // dominating the upper half of the playfield SNES-Contra style.
            // The 34px under its belly was tuned at 96px tall; measured from
            // the top edge, it was gone once the art grew to 128px. On the
            // highest ledges the belly stops just below the HUD, in view.
            const desiredY = Math.max(44, player.y - 34) - this.h + Math.sin(this._patrolPhase) * 18;
            desiredVX = (desiredX - cx) * (swooping ? 0.10 : 0.05);
            // Vertical lerp toward desiredY — no gravity (it flies)
            this.y += (desiredY - this.y) * 0.05;
            // The rotor, from where he hangs: it runs on for as long as it is asked for.
            this._chopperT = (this._chopperT || 0) + 1;
            if (this._chopperT % 7 === 0) this._heard('chopper');
        }
        // 'static' bosses skip patrol entirely (use case: bosses whose
        // pattern is "stand and chuck projectiles" by design).
        if (this.kind === 'BONZI' && this._bonziAttack) desiredVX = 0;
        if (this._movement !== 'static' && this._movement !== 'hop') {
            const xRes = level.moveX(this, desiredVX);
            this.x = xRes.x;
            // Turn a sweep round at the wall. Mirroring the phase reverses the
            // target where it is; adding half a turn threw it across the arena
            // and the boss leapt after it. Only while still heading outward: a
            // boss waiting there for its target would be turned back for good.
            if (xRes.hit && (this._movement === 'sweep' || this._movement === 'flyby')
                && Math.cos(this._patrolPhase) * desiredVX > 0) {
                this._patrolPhase = Math.PI - this._patrolPhase;
            }
        } else if (this._movement === 'hop') {
            const xRes = level.moveX(this, this.vx);
            this.x = xRes.x;
            if (xRes.hit) this.vx = 0;
        }
        // Update facing so the sprite + attacks aim at the player. Not while
        // Clippy runs through him, or he would flicker from side to side.
        if (player && Math.abs(playerCX - cx) > 12) this.facing = playerCX < cx ? -1 : 1;
        // Phase 2 at half hp — boss enrages: explosion FX, brief invuln-ish
        // pause, screen shake, "RAGE" floating label, and an extended hitFlash
        // so the player can read the threshold beat clearly.
        // Mini-boss guard cycle: every ~3s a 24-frame guard window opens.
        // While guardActive, incoming player bullets get deflected and the
        // boss flashes a blue arc tell. Telegraph: 12-frame "winding up"
        // pre-flash so it doesn't feel cheap.
        if (this.isMini) {
            const wasGuardActive = this._guardActive;
            this._guardCycle = (this._guardCycle | 0) + 1;
            const cycleLen = 180; // 3s at 60Hz
            const c = this._guardCycle % cycleLen;
            // Pre-flash 12f, guard 24f, then idle for the rest of the cycle.
            if (c === cycleLen - 36) this._heard('gateData');     // 'shieldUp' is Clippy's, and too fine to be heard while he fires
            this._guardTell = (c >= cycleLen - 36 && c < cycleLen - 24);
            this._guardActive = (c >= cycleLen - 24 && c < cycleLen);
            // Reset parry-count cap when the guard window re-opens. Without
            // this, _parryCount would persist forever and after 2 lifetime
            // parries the guard would never reflect again.
            if (this._guardActive && !wasGuardActive) this._parryCount = 0;
        }

        // R348: _noPhase2 caps the boss to phase 1 forever — used by mini
        // bosses so they never unlock the phase-2 advanced attack variants.
        if (this.phase === 1 && this.hp <= this.maxHp / 2 && !this._noPhase2) {
            this.phase = 2;
            this.attackTimer = 60;
            this._clearAttackArt();
            this.hitFlash = 18;
            this._heard(SOUNDS[this.kind].rage);
            particles.explosion(this.x + this.w / 2, this.y + this.h / 2);
            particles.shout(this, 17, 'RAGE', '#ff5050', 70, -0.5, 2);
            // Phase-2 bark — boss-specific catchphrase, slightly delayed so it
            // doesn't overlap the RAGE label.
            const barks = BOSS_TEMPLATES[this.kind].barks;
            if (barks?.phase2) {
                this._pendingBark = { text: barks.phase2, delay: 28, color: '#ffe060' };
            }
            // Telegraph the rage to the player via camera shake
            player.requestShake = Math.max(player.requestShake || 0, 5);
        }
        // Drain the pending-bark delay so the bark lands AFTER the RAGE label.
        if (this._pendingBark) {
            this._pendingBark.delay--;
            if (this._pendingBark.delay <= 0) {
                particles.shout(this, 9, callHim(this._pendingBark.text, hero()), this._pendingBark.color, 90, -0.35);
                this._pendingBark = null;
            }
        }
        // Periodic taunt — every ~5s, pick a random taunt line and float it
        // over the boss's head. Quiet during the first 90 frames so the entrance
        // beats can land cleanly.
        const tpl = BOSS_TEMPLATES[this.kind];
        if (tpl.barks?.taunt && this.timer > 90 && this.timer % 300 === 0) {
            const lines = tpl.barks.taunt;
            const line = lines[(this.timer / 300 | 0) % lines.length];
            particles.shout(this, 9, callHim(line, hero()), this.phase === 2 ? '#ff8060' : '#e0e0ff', 75, -0.3);
        }
        // R220: contextual barks. lowHp fires ONCE when the boss drops
        // below 30% — a "you're winning, I notice" beat. Tinted red and
        // brighter than the periodic taunts so it lands as different.
        if (tpl.barks?.lowHp && !this._lowHpBarkFired && this.hp <= this.maxHp * 0.3) {
            this._lowHpBarkFired = true;
            particles.shout(this, 9, callHim(tpl.barks.lowHp, hero()), '#ff5050', 110, -0.4);
        }
        // Pattern execution + telegraph. Last 8 frames before the pattern
        // fires, ramp _telegraph from 0 → 1 so the draw can paint a brief
        // bright outline pulse. Fair-warning beat that also sells the AI
        // making a decision.
        this.attackTimer--;
        if (this.kind === 'BONZI' && !this._bonziAttack) {
            const variant = this.attackIndex % 3;
            // Scream deals two damage, so it gets a longer warning. A short
            // externally-set timer must still provide the full dodge window.
            const windup = variant === 2 ? 45 : 30;
            if (this.attackTimer <= windup) {
                this.attackTimer = windup;
                this._bonziAttack = { variant, x: player.x + player.w / 2, y: player.y + player.h / 2 };
                this._recordAttackArt(variant, this._bonziAttack.x);
            }
        }
        // Spindler commits to the specimen's position for a full half-second.
        // Even a shortened externally-set timer cannot skip the warning.
        if (this.kind === 'SPINDLER' && this.attackTimer <= 30 && !this._spindlerTarget) {
            this.attackTimer = 30;
            this._spindlerTarget = { x: player.x + player.w / 2, y: player.y + player.h / 2 };
            this._recordAttackArt(this._miniAttackOnly ? 0 : this.attackIndex % 2, this._spindlerTarget.x);
        }
        if (this.attackTimer > 0 && this.attackTimer <= 8) {
            this._telegraph = 1 - (this.attackTimer / 8);
        } else {
            this._telegraph = 0;
        }
        // Spatial telegraph — at the start of a 30-frame warning, spawn
        // a contracting ring that follows the boss. Player reads the
        // shrinking ring as "incoming." Phase-2 gets a tighter red ring.
        if (this.attackTimer === 30) {
            // Round the painted body, and never so wide that it leaves the
            // screen: the chopper's box is as big as its picture.
            const body = this.hurtBox();
            const cx = body.x + body.w / 2;
            const cy = body.y + body.h / 2;
            const startR = Math.min(48, Math.max(this.w, this.h) * 0.9 + 8);
            const color = this.phase === 2 ? '#ff3030' : '#ff8030';
            if (this.kind !== 'BONZI' || !options.get('reducedMotion')) particles.chargeRing(cx, cy, startR, 30, color, this);
            this._heard(SOUNDS[this.kind].windup);
            // The clamps of his bombs open now. They fall for less than half a second, and
            // their whistle is to come before the blast, not after it.
            if (this.kind === 'HELICOPTER' && this.attackIndex % (this.phase === 2 ? 4 : 3) === 0) this._heard('bombsDrop');
        }
        if (BURNS[this.kind] && this.hp <= this.maxHp / 2 && this.timer % 8 === 0) this._heard('fireLoop');
        // R325: tick hazard zones (SHREDDER Shred Field, etc.).
        if (this.hazards && this.hazards.length) {
            for (let i = this.hazards.length - 1; i >= 0; i--) {
                const h = this.hazards[i];
                h.life--;
                if (h.warning > 0) h.warning--;
                if (h.life <= 0) {
                    this.hazards.splice(i, 1);
                    continue;
                }
                // Damage player ONLY when warning is over (active phase).
                if (h.warning <= 0 && h.kind === 'shred') {
                    if (player.x < h.x + h.w && player.x + player.w > h.x &&
                        player.y < h.y + h.h && player.y + player.h > h.y) {
                        if ((player.iFrames || 0) <= 0) {
                            player.hurt(1, player.vx > 0 ? -1 : 1);
                        }
                    }
                }
            }
        }
        if (this.attackTimer <= 0) {
            this._fireFlash = 14;
            this._artRecovery = 24;
            this._runPattern(level, player);
        }
    }

    _runPattern(level, player) {
        const dx = player.x - (this.x + this.w / 2);
        const aim = dx > 0 ? 1 : -1;
        const fan = this.phase === 2 ? 7 : 5;
        const speed = 1.6 + (this.phase === 2 ? 0.6 : 0);
        // R348: mini-bosses only fire pattern variant 0 — they're limited
        // to the basic attack so the main boss feels genuinely scarier.
        // Pin attackIndex to a multiple of every modulus the patterns use
        // (lcm of 2, 3, 4 = 12) — guarantees `attackIndex % N === 0`.
        if (this._miniAttackOnly) this.attackIndex = 0;

        // These painted release poses must emit from the body position drawn
        // after the existing end-of-pattern drift. Predict it here without
        // changing movement, timing, or the fallback assetless attack path.
        let releaseBodyX = this.x;
        if ((this.kind === 'BONZI' || this.kind === 'SPINDLER')
            && (this._miniAttackOnly ? this.attackIndex : this.attackIndex + 1) % 2 === 0) {
            const tx = dx > 0 ? player.x - this.w - 80 : player.x + 80;
            releaseBodyX += Math.sign(tx - this.x) * 0.8;
        }

        // R232: helper — aimed shot DIRECTLY at the player. Used by most
        // bosses as a third "punisher" variant when the player tries to
        // stand still and chip-shoot from a corner.
        const aimed = (vx, vy, count = 1, spread = 0) => {
            const cx = this.x + this.w / 2;
            const cy = this.y + this.h / 2;
            const tdx = (player.x + player.w / 2) - cx;
            const tdy = (player.y + player.h / 2) - cy;
            const mag = Math.max(1, Math.sqrt(tdx * tdx + tdy * tdy));
            const baseA = Math.atan2(tdy, tdx);
            const out = [];
            for (let i = 0; i < count; i++) {
                const a = baseA + (count > 1 ? ((i - (count - 1) / 2) / count) * spread : 0);
                out.push({ vx: Math.cos(a) * (vx || speed), vy: Math.sin(a) * (vx || speed) });
            }
            return { cx, cy, shots: out };
        };

        // One sound for the whole volley. An attack that is something else than his usual
        // throw names its own below.
        let { fire } = SOUNDS[this.kind];

        const firstShot = globalEnemyBullets.length;
        switch (this.kind) {
            case 'BONZI': {
                const target = this._bonziAttack || { variant: this.attackIndex % 3, x: player.x + player.w / 2, y: player.y + player.h / 2 };
                this._recordAttackArt(target.variant, target.x);
                const release = r723BossReleasePoint(this, releaseBodyX);
                const { x: cx, y: cy } = release && sprites.has(release.key) ? release
                    : { x: this.x + this.w / 2, y: this.y + this.h / 2 };
                if (target.variant === 0) {
                    // Lob toward the marked positions, with no homing or
                    // lingering ground hazard. Walking away beats the volley.
                    const count = this.phase === 2 ? 5 : 3;
                    const spacing = this.phase === 2 ? 24 : 28;
                    const flight = 48, gravity = 0.07;
                    for (let i = 0; i < count; i++) {
                        const tx = target.x + (i - (count - 1) / 2) * spacing;
                        const b = new Bullet(cx, cy, (tx - cx) / flight,
                            (target.y - cy - gravity * flight * (flight + 1) / 2) / flight, 1);
                        // Unripe when Bonzi is on the other side: his own are yellow.
                        const green = !!globalThis.__game?._withBonzi;
                        b._gravity = gravity; b._bonziShot = green ? 'banana_green' : 'banana';
                        b.color = green ? '#8fbf4a' : '#e5c86a'; b.life = 120;
                        globalEnemyBullets.push(b);
                    }
                    fire = 'bananaFire';
                } else {
                    const base = Math.atan2(target.y - cy, target.x - cx);
                    const popup = target.variant === 1;
                    const count = popup ? (this.phase === 2 ? 5 : 3) : 1;
                    const spread = this.phase === 2 ? 0.32 : 0.48;
                    const velocity = popup ? (this.phase === 2 ? 2.4 : 2.0) : (this.phase === 2 ? 3.8 : 3.2);
                    for (let i = 0; i < count; i++) {
                        const a = base + (i - (count - 1) / 2) * spread;
                        const b = new Bullet(cx, cy, Math.cos(a) * velocity, Math.sin(a) * velocity, popup ? 1 : 2);
                        b._bonziShot = popup ? 'popup' : 'scream';
                        b.color = popup ? '#95d4ff' : '#ff8be3';
                        b.life = popup ? 100 : 90;
                        globalEnemyBullets.push(b);
                    }
                    fire = popup ? 'popupStorm' : 'dialUpScream';
                }
                this._bonziAttack = null;
                break;
            }
            case 'SPINDLER': {
                // The lab doctor alternates direct injections with lobbed
                // serum vials. Both target the location marked during windup;
                // neither corrects its course after the specimen moves.
                const target = this._spindlerTarget || { x: player.x + player.w / 2, y: player.y + player.h / 2 };
                this._recordAttackArt(this.attackIndex % 2, target.x);
                const jitterX = this.hitFlash > 0 && !options.get('reducedMotion') ? ((this.timer & 1) ? 1 : -1) : 0;
                const release = r723BossReleasePoint(this, releaseBodyX, jitterX);
                const { x: cx, y: cy } = release && sprites.has(release.key) ? release
                    : { x: this.x + this.w / 2, y: this.y + this.h / 2 };
                if (this.attackIndex % 2 === 0) {
                    const a = Math.atan2(target.y - cy, target.x - cx);
                    const count = this.phase === 2 ? 3 : 1;
                    const syringeSpeed = this.phase === 2 ? 2.8 : 2.4;
                    for (let i = 0; i < count; i++) {
                        const angle = a + (i - (count - 1) / 2) * 0.20;
                        const b = new Bullet(cx, cy, Math.cos(angle) * syringeSpeed, Math.sin(angle) * syringeSpeed, 1);
                        b._spindlerShot = 'syringe';
                        b.color = '#80ffac';
                        globalEnemyBullets.push(b);
                    }
                } else {
                    const count = this.phase === 2 ? 3 : 2;
                    const flight = 45, gravity = 0.07;
                    for (let i = 0; i < count; i++) {
                        const tx = target.x + (i - (count - 1) / 2) * 28;
                        // Bullet.update applies gravity before displacement.
                        const vy = (target.y - cy - gravity * flight * (flight + 1) / 2) / flight;
                        const b = new Bullet(cx, cy, (tx - cx) / flight, vy, 1);
                        b._spindlerShot = 'vial';
                        b.color = '#cf9cff';
                        b._gravity = gravity;
                        globalEnemyBullets.push(b);
                    }
                }
                this._spindlerTarget = null;
                break;
            }
            case 'COPIER_3000':
                // R325: 3-variant cycle in phase 1, 4-variant in phase 2 (adds
                // Paper Cyclone — 360° radial spray with ricochet). Modulo
                // expands so the cyclone shows up roughly every 4th attack
                // once the boss is in phase 2.
                {
                    const mod = (this.phase === 2) ? 4 : 3;
                    const variant = this.attackIndex % mod;
                    if (variant === 0) {
                        // Horizontal paper line, fast
                        for (let i = -1; i <= 1; i++) {
                            const b = new Bullet(this.x + this.w / 2, this.y + this.h / 2 + i * 6, aim * speed * 1.4, 0, 1);
                            b.color = '#f0f0e0'; b._art = 'paper';
                            globalEnemyBullets.push(b);
                        }
                    } else if (variant === 1) {
                        // Ink rain from above
                        fire = 'inkRain';
                        for (let i = 0; i < 5 + this.phase * 2; i++) {
                            const bx = this.x + (i - 2) * 16 + (Math.random() - 0.5) * 12;
                            const b = new Bullet(bx, this.y - 10, 0, 1.4, 1);
                            b.color = '#1a1a1a'; b._art = 'ink';
                            globalEnemyBullets.push(b);
                        }
                    } else if (variant === 2) {
                        // R232: aimed staple-burst — 5 shots aimed AT player.
                        const { cx, cy, shots } = aimed(speed * 1.2, 0, 5, 0.5);
                        for (const s of shots) {
                            const b = new Bullet(cx, cy, s.vx, s.vy, 1);
                            b.color = '#c0c0d0'; b._art = 'staple';
                            globalEnemyBullets.push(b);
                        }
                    } else {
                        // R325: PAPER CYCLONE — 360° radial spray of 8 paper
                        // pages. Each ricochets ONCE off a wall before
                        // expiring (handled in Bullet.update via bouncesLeft).
                        // Phase-2 only.
                        const cx = this.x + this.w / 2;
                        const cy = this.y + this.h / 2;
                        for (let i = 0; i < 8; i++) {
                            const a = (i / 8) * Math.PI * 2;
                            const b = new Bullet(cx, cy,
                                Math.cos(a) * speed * 1.1,
                                Math.sin(a) * speed * 1.1, 1);
                            b.color = '#f0f0e0'; b._art = 'paper';
                            b.bouncesLeft = 1;   // ricochet 1× off walls
                            globalEnemyBullets.push(b);
                        }
                    }
                }
                break;
            case 'SHREDDER':
                // R325: 3 variants in phase 1; phase 2 cycles 4 including
                // SHRED FIELD — a 3-tile-wide hazard strip on the floor
                // that whirls for 90 frames, damaging the player inside it.
                {
                    const mod = (this.phase === 2) ? 4 : 3;
                    const variant = this.attackIndex % mod;
                    if (variant === 0) {
                        // R392: was a HUGE 1.4-radian (80°) spray centered
                        // on the LEFT/RIGHT axis, not aimed at the player.
                        // Bullets fly upward + downward off-screen — user
                        // called this "off-camera, confusing." Now: aim
                        // the cone center AT the player, and tighten the
                        // spread from 1.4 to 0.6 radians (~35°) so all
                        // bullets stay in the player's read window.
                        const cx = this.x + this.w / 2;
                        const cy = this.y + this.h / 2;
                        const dx2 = (player.x + player.w / 2) - cx;
                        const dy2 = (player.y + player.h / 2) - cy;
                        const aimAng = Math.atan2(dy2, dx2);
                        const spread = this.isMini ? 0.4 : 0.6;
                        const minishots = this.isMini ? 3 : fan;
                        for (let i = 0; i < minishots; i++) {
                            const a = aimAng + ((i - (minishots - 1) / 2) / minishots) * spread;
                            const b = new Bullet(cx, cy, Math.cos(a) * speed, Math.sin(a) * speed, 1);
                            b.color = '#d8b890'; b._art = 'strip';
                            globalEnemyBullets.push(b);
                        }
                    } else if (variant === 1) {
                        // R232: paper-strip sweep — rotating wave that traces an arc
                        for (let i = 0; i < 7; i++) {
                            const a = (-0.6 + (i / 6) * 1.2) + (aim < 0 ? Math.PI : 0);
                            const b = new Bullet(this.x + this.w / 2, this.y + this.h / 2,
                                Math.cos(a) * speed * 0.9, Math.sin(a) * speed * 0.9, 1);
                            b.color = '#e8c8a0'; b._art = 'strip';
                            globalEnemyBullets.push(b);
                        }
                    } else if (variant === 2) {
                        // R232: aimed claw-rake — 3-shot tight burst at player
                        const { cx, cy, shots } = aimed(speed * 1.4, 0, 3, 0.2);
                        for (const s of shots) {
                            const b = new Bullet(cx, cy, s.vx, s.vy, 1);
                            b.color = '#b89060'; b._art = 'strip';
                            globalEnemyBullets.push(b);
                        }
                    } else {
                        // R325: SHRED FIELD — 3-tile wide hazard strip on the
                        // floor near the player. 30-frame warning blink, then
                        // 60 frames of whirling blades that damage on contact.
                        const T = 16;
                        const px = player.x + player.w / 2;
                        // On the floor under him, also when he is in mid-air.
                        // It used to lie 2px below his feet: out of sight, and
                        // on level ground it could never touch anyone.
                        let floor = Math.round(player.y + player.h);
                        for (let n = 0; n < 96 && !standsOn(level, px, floor); n++) floor++;
                        if (!this.hazards) this.hazards = [];
                        // One blade to a tile, his own in the middle, and none where that
                        // floor ends: not beside a table in the air, not in the front of a step.
                        for (const side of [-1, 0, 1]) {
                            const x = (Math.floor(px / T) + side) * T, mid = x + T / 2;
                            if (!standsOn(level, mid, floor) || level.isSolid(mid, floor - 4)) continue;
                            this.hazards.push({
                                kind: 'shred',
                                x, y: floor - 8,
                                w: T, h: 8,
                                life: 90,            // total lifetime (30 warning + 60 active)
                                warning: 30,         // frames remaining as warning blink
                            });
                        }
                        // The blades themselves, from where they come up and as long as they
                        // are there: the warning is heard too.
                        fire = null;
                        if (this.hazards.length) sfxFrom('sawField', px);
                    }
                }
                break;
            case 'CTRL_ALT_DEL':
                // R512: 3 variants in phase 1; phase 2 cycles 4 adding
                // BSOD FREEZE — drops 5 stationary bullet "system errors"
                // around the boss that linger for 120f as positional
                // hazards. Forces the player to weave around frozen shots.
                {
                    const mod = (this.phase === 2) ? 4 : 3;
                    const variant = this.attackIndex % mod;
                    if (variant === 0) {
                        for (let i = 0; i < 3; i++) {
                            const b = new Bullet(this.x + this.w / 2, this.y + 8 + i * 10, aim * speed, Math.sin(this.timer / 10 + i) * 1.2, 1);
                            b.color = '#4080c0'; b._art = 'popup';
                            globalEnemyBullets.push(b);
                        }
                    } else if (variant === 1) {
                        for (let i = 0; i < 6; i++) {
                            const a = (i / 6) * Math.PI * 2 + this.timer / 50;
                            const b = new Bullet(this.x + this.w / 2, this.y + this.h / 2,
                                Math.cos(a) * speed * 0.8, Math.sin(a) * speed * 0.8, 1);
                            b.color = '#6090e0'; b._art = 'popup';
                            globalEnemyBullets.push(b);
                        }
                    } else if (variant === 2) {
                        const { cx, cy, shots } = aimed(speed * 1.3, 0, 1);
                        const b = new Bullet(cx, cy, shots[0].vx, shots[0].vy, 2);
                        b.color = '#3060b0'; b._art = 'popup';
                        globalEnemyBullets.push(b);
                    } else {
                        // BSOD FREEZE — 5 frozen error popups in a ring
                        // around the boss. Long life (120f), velocity 0.
                        const cx0 = this.x + this.w / 2;
                        const cy0 = this.y + this.h / 2;
                        for (let i = 0; i < 5; i++) {
                            const a = (i / 5) * Math.PI * 2;
                            const bx = cx0 + Math.cos(a) * 48;
                            const by = cy0 + Math.sin(a) * 32;
                            const b = new Bullet(bx, by, 0, 0, 1);
                            b.color = '#a0c0ff'; b._art = 'popup';
                            b.life = 120;
                            b._bsodFreeze = true;
                            globalEnemyBullets.push(b);
                        }
                    }
                }
                break;
            case 'BALLMER':
                // 3-variant: chair throw + sweat, ground stomp wave, aimed roar.
                if (this.attackIndex % 3 === 0) {
                    const chair = new Bullet(this.x + this.w / 2, this.y + 6, aim * speed * 1.2, -1.6, 2);
                    chair.color = '#806040'; chair._art = 'chair';
                    globalEnemyBullets.push(chair);
                    if (this.phase === 2) {
                        for (let i = -3; i <= 3; i++) {
                            const b = new Bullet(this.x + this.w / 2 + i * 8, this.y - 6, i * 0.3, 1.4, 1);
                            b.color = '#80c8ff'; b._art = 'sweat';
                            globalEnemyBullets.push(b);
                        }
                    }
                } else if (this.attackIndex % 3 === 1) {
                    // R232: ground stomp wave — 2 shockwave shots out from feet
                    fire = 'stomp';
                    const cy = this.y + this.h - 4;
                    for (const dir of [-1, 1]) {
                        const b = new Bullet(this.x + this.w / 2, cy, dir * speed * 1.1, 0, 1);
                        b.color = '#a05030'; b._art = 'round';
                        b._wave = true;
                        globalEnemyBullets.push(b);
                    }
                } else {
                    // R232: aimed roar — 7-shot wide spread at player
                    const { cx, cy, shots } = aimed(speed, 0, 7, 0.9);
                    for (const s of shots) {
                        const b = new Bullet(cx, cy, s.vx, s.vy, 1);
                        b.color = '#d0a060'; b._art = 'round';
                        globalEnemyBullets.push(b);
                    }
                }
                break;
            case 'GATES':
                // R325: 3 variants in phase 1; phase 2 cycles 4 including the
                // FLOPPY RAIN — 6 light-homing floppies fall from above with
                // light horizontal drift toward the player.
                {
                    const mod = (this.phase === 2) ? 4 : 3;
                    const variant = this.attackIndex % mod;
                    if (variant === 0) {
                        for (let i = 0; i < 4; i++) {
                            const a = (i / 4) * Math.PI * 2 + this.timer / 30;
                            const b = new Bullet(this.x + this.w / 2, this.y + this.h / 2, Math.cos(a) * speed, Math.sin(a) * speed, 1);
                            b.color = '#80c0ff'; b._art = 'disc';
                            globalEnemyBullets.push(b);
                        }
                    } else if (variant === 1) {
                        // R232: blade-laser — fast horizontal pair at two heights
                        for (const yOff of [-12, 12]) {
                            const b = new Bullet(this.x + this.w / 2, this.y + this.h / 2 + yOff,
                                aim * speed * 1.8, 0, 1);
                            b.color = '#a0d0ff'; b._art = 'disc';
                            globalEnemyBullets.push(b);
                        }
                    } else if (variant === 2) {
                        // R232: aimed lance — heavy aimed shot at player
                        const { cx, cy, shots } = aimed(speed * 1.5, 0, 1);
                        const b = new Bullet(cx, cy, shots[0].vx, shots[0].vy, 2);
                        b.color = '#4090e0'; b._art = 'disc';
                        globalEnemyBullets.push(b);
                    } else {
                        // R325: FLOPPY RAIN — 6 floppies spawn off-screen above
                        // the arena and rain down with slight horizontal drift
                        // toward the player. Phase-2 only. Color reads as
                        // floppy-disk grey (#202028).
                        const playerCx = player.x + player.w / 2;
                        for (let i = 0; i < 6; i++) {
                            // Spawn position: spread evenly across a 220-wide
                            // band centered on the boss's x.
                            const bx = this.x + this.w / 2 + (i - 2.5) * 36;
                            const by = this.y - 40 - Math.random() * 12;
                            // Drift toward the player slightly.
                            const dx = (playerCx - bx) * 0.01;
                            const b = new Bullet(bx, by, dx, 1.6, 1);
                            b.color = '#202028'; b._art = 'floppy';
                            globalEnemyBullets.push(b);
                        }
                    }
                }
                break;
            case 'CLIPPY_2':
                // R512: 3 variants in phase 1; phase 2 cycles 4 adding
                // PERFECT MIRROR — 8-shot pink ring + an inner counter-
                // rotating ring of 8 dim purples, expanding outward like
                // a "this is what you look like" reflection.
                {
                    const mod = (this.phase === 2) ? 4 : 3;
                    const variant = this.attackIndex % mod;
                    if (variant === 0) {
                        for (let i = -1; i <= 1; i++) {
                            const b = new Bullet(this.x + this.w / 2, this.y + this.h / 2 + i * 6, aim * speed * 1.4, 0, 1);
                            b.color = '#ff60ff'; b._art = 'clip';
                            globalEnemyBullets.push(b);
                        }
                    } else if (variant === 1) {
                        for (let i = 0; i < 5; i++) {
                            const a = ((i - 2) / 5) * 1.2;
                            const b = new Bullet(this.x + this.w / 2, this.y + this.h / 2, aim * speed * Math.cos(a), Math.sin(a) * speed, 1);
                            b.color = '#ff60ff'; b._art = 'clip';
                            globalEnemyBullets.push(b);
                        }
                    } else if (variant === 2) {
                        const { cx, cy, shots } = aimed(speed * 1.5, 0, 4, 0.25);
                        for (const s of shots) {
                            const b = new Bullet(cx, cy, s.vx, s.vy, 1);
                            b.color = '#ff90ff'; b._art = 'clip';
                            globalEnemyBullets.push(b);
                        }
                    } else {
                        // PERFECT MIRROR — twin counter-rotating rings.
                        // Inner ring spins clockwise, outer ring spins
                        // counter-clockwise. Reads as a kaleidoscopic
                        // "reflection" attack befitting the antagonist.
                        const cx0 = this.x + this.w / 2;
                        const cy0 = this.y + this.h / 2;
                        for (let i = 0; i < 8; i++) {
                            const a1 = (i / 8) * Math.PI * 2 + this.timer / 25;
                            const a2 = -((i / 8) * Math.PI * 2) + this.timer / 25;
                            const b1 = new Bullet(cx0, cy0,
                                Math.cos(a1) * speed * 1.0,
                                Math.sin(a1) * speed * 1.0, 1);
                            b1.color = '#ff60ff'; b1._art = 'clip';
                            globalEnemyBullets.push(b1);
                            const b2 = new Bullet(cx0, cy0,
                                Math.cos(a2) * speed * 0.65,
                                Math.sin(a2) * speed * 0.65, 1);
                            b2.color = '#a050a0'; b2._art = 'clip';
                            globalEnemyBullets.push(b2);
                        }
                    }
                }
                break;
            case 'ALGORITHM':
                // 3-variant: full ring, spiral arms, aimed beam.
                if (this.attackIndex % 3 === 0) {
                    const ringCount = this.phase === 2 ? 16 : 10;
                    for (let i = 0; i < ringCount; i++) {
                        const a = (i / ringCount) * Math.PI * 2 + this.timer / 40;
                        const b = new Bullet(this.x + this.w / 2, this.y + this.h / 2, Math.cos(a) * speed * 0.7, Math.sin(a) * speed * 0.7, 1);
                        b.color = '#7af0ff'; b._art = 'shard';
                        globalEnemyBullets.push(b);
                    }
                } else if (this.attackIndex % 3 === 1) {
                    // R232: spiral arms — 4 arms each with 3 shots offset
                    for (let arm = 0; arm < 4; arm++) {
                        for (let i = 0; i < 3; i++) {
                            const a = (arm / 4) * Math.PI * 2 + i * 0.15 + this.timer / 30;
                            const b = new Bullet(this.x + this.w / 2, this.y + this.h / 2,
                                Math.cos(a) * speed, Math.sin(a) * speed, 1);
                            b.color = '#60d0ff'; b._art = 'bolt';
                            globalEnemyBullets.push(b);
                        }
                    }
                } else {
                    // R232: aimed cascade — 5-shot wave at player
                    const { cx, cy, shots } = aimed(speed * 1.3, 0, 5, 0.4);
                    for (const s of shots) {
                        const b = new Bullet(cx, cy, s.vx, s.vy, 1);
                        b.color = '#a0f0ff'; b._art = 'shard';
                        globalEnemyBullets.push(b);
                    }
                }
                break;
            case 'JOBS':
                // R512: was 2 patterns (iPod + iMac). Felt thin for a
                // post-game titan fight. Now 3 patterns + a phase-2-only
                // "ONE MORE THING" telegraphed mega shot for 4 total.
                //   variant 0: iPod barrage (existing horizontal fan)
                //   variant 1: cube iMac arc throw (existing arcing heavy)
                //   variant 2: REALITY GLITCH — curved 5-shot scything wave
                //               at the player, color-shift purple→cyan
                //   variant 3 (P2): ONE MORE THING — 30f telegraphed pause,
                //               then a slow huge homing apple-logo projectile
                //               that tracks player for 240f at low speed
                {
                    const mod = (this.phase === 2) ? 4 : 3;
                    const variant = this.attackIndex % mod;
                    if (variant > 1) fire = 'boss_jobs_glitch';     // he bends reality instead of throwing
                    if (variant === 0) {
                        // iPod barrage
                        const shots = this.phase === 2 ? 4 : 3;
                        for (let i = 0; i < shots; i++) {
                            const yOff = (i - (shots - 1) / 2) * 6;
                            const b = new Bullet(
                                this.x + this.w / 2,
                                this.y + this.h / 2 + yOff,
                                aim * speed * 1.5,
                                yOff * 0.04,
                                1
                            );
                            b.color = '#f0f0f0'; b._art = 'ipod';
                            b._jobsIpod = true;
                            globalEnemyBullets.push(b);
                        }
                    } else if (variant === 1) {
                        // Cube iMac arc throw
                        const fanCount = this.phase === 2 ? 3 : 1;
                        for (let i = 0; i < fanCount; i++) {
                            const offset = (i - (fanCount - 1) / 2) * 0.5;
                            const b = new Bullet(
                                this.x + this.w / 2,
                                this.y + 4,
                                aim * speed * 0.8 + offset,
                                -2.2,
                                2
                            );
                            b.color = '#80c0ff'; b._art = 'imac';
                            b._jobsCube = true;
                            b._gravity = 0.12;
                            globalEnemyBullets.push(b);
                        }
                    } else if (variant === 2) {
                        // REALITY GLITCH — 5-shot scything wave with color
                        // shift along the arc. Each shot launches at a
                        // different angle; the spread reads as a violet
                        // reality-warp aimed across the player's path.
                        const cx = this.x + this.w / 2;
                        const cy = this.y + this.h / 2;
                        const dx = (player.x + player.w / 2) - cx;
                        const dy = (player.y + player.h / 2) - cy;
                        const aimAng = Math.atan2(dy, dx);
                        for (let i = 0; i < 5; i++) {
                            const a = aimAng + ((i - 2) / 5) * 0.55;
                            const b = new Bullet(cx, cy,
                                Math.cos(a) * speed * 1.15,
                                Math.sin(a) * speed * 1.15, 1);
                            // Purple in center, cyan at edges — "glitching"
                            b.color = i === 2 ? '#c060ff' :
                                      Math.abs(i - 2) === 1 ? '#9080ff' : '#60c0ff';
                            b._jobsGlitch = true; b._art = 'bolt';
                            globalEnemyBullets.push(b);
                        }
                    } else {
                        // ONE MORE THING — phase-2 only signature attack.
                        // 30-frame visual telegraph (sprite glow handled by
                        // a flag the boss renderer checks), then a single
                        // slow homing projectile that drifts toward the
                        // player for 240 frames. Heavy 2 damage. Player
                        // gets a clear "dodge or break LOS" window.
                        this._oneMoreThingTelegraph = 30;
                        const cx = this.x + this.w / 2;
                        const cy = this.y + this.h / 2;
                        const b = new Bullet(cx, cy, aim * 0.4, 0, 2);
                        b.color = '#ffe070'; b._art = 'apple';
                        b._jobsOneMoreThing = true;
                        b._homeTarget = player;
                        b._homeStrength = 0.025;
                        b._maxLife = 240;
                        b.life = 240;
                        globalEnemyBullets.push(b);
                    }
                }
                break;
            case 'HELICOPTER':
                // R334 / R365: 4-pattern chase boss. R365 buffed all
                // variants — the chopper is now Contra-3 alien-wars
                // scale (240x128), it should ACT that size. User: "big
                // and menacing". More bullets per volley + a new missile
                // salvo pattern.
                //   0: CARPET BOMB — 3 bombs in phase 1, 5 in phase 2
                //   1: FORWARD MG  — 5 aimed shots in phase 1, 7 phase 2
                //   2: MISSILE SALVO — 4 missiles fanned downward from
                //      the wing pods, each tracks slightly toward player
                //   3 (phase 2 only): STRAFE RUN — 7-shot wide spray
                {
                    const mod = (this.phase === 2) ? 4 : 3;
                    const variant = this.attackIndex % mod;
                    fire = [null, 'chopperGun', 'rpgLaunch', 'chopperGun'][variant];     // the bombs are heard before: see update()
                    if (variant === 0) {
                        // CARPET BOMB — bombs evenly across the chopper width.
                        // R412: bumped color from dark grey #404048 to hot
                        // red-orange so the bombs read against the apocalyptic
                        // bg. Dark bombs were invisible on dark-red sky.
                        const bombs = this.phase === 2 ? 5 : 3;
                        for (let i = 0; i < bombs; i++) {
                            const bx = this.x + this.w / 2 + (i - (bombs - 1) / 2) * 24;
                            const b = new Bullet(bx, this.y + this.h, 0, 0.4, 2);
                            b.color = '#ff5020'; b._art = 'missile';   // hot fuse red-orange
                            b._gravity = 0.18;
                            globalEnemyBullets.push(b);
                        }
                    } else if (variant === 1) {
                        // FORWARD MG — fast aimed burst
                        const count = this.phase === 2 ? 7 : 5;
                        const { cx: bx, cy, shots } = aimed(speed * 1.6, 0, count, 0.32);
                        for (const s of shots) {
                            const b = new Bullet(bx, cy + 6, s.vx, s.vy, 1);
                            b.color = '#ffc060'; b._art = 'round';
                            globalEnemyBullets.push(b);
                        }
                    } else if (variant === 2) {
                        // MISSILE SALVO — 4 missiles from wing pods,
                        // angled downward + slight track toward player
                        const cx = this.x + this.w / 2;
                        const cy = this.y + this.h * 0.7;
                        const tdx = (player.x + player.w / 2) - cx;
                        const trackBias = Math.max(-0.6, Math.min(0.6, tdx * 0.005));
                        for (let i = 0; i < 4; i++) {
                            const offX = (i - 1.5) * 28;
                            const b = new Bullet(cx + offX, cy, trackBias + (i - 1.5) * 0.1, 1.2, 2);
                            b.color = '#ff3040'; b._art = 'missile';
                            globalEnemyBullets.push(b);
                        }
                    } else {
                        // STRAFE RUN (phase 2): 7-shot wide spray
                        // R365: widened for the new 240px chopper —
                        // 5 shots across an 80px boss looked sparse.
                        for (let i = -3; i <= 3; i++) {
                            const b = new Bullet(
                                this.x + this.w / 2 + i * 16,
                                this.y + this.h,
                                i * 0.35,
                                1.6,
                                1,
                            );
                            b.color = '#ff8030'; b._art = 'round';
                            globalEnemyBullets.push(b);
                        }
                    }
                }
                break;
        }
        if (fire) this._heard(fire);

        const muzzle = MUZZLES[this.kind];
        for (let i = firstShot; muzzle && i < globalEnemyBullets.length; i++) {
            const b = globalEnemyBullets[i], midX = this.x + this.w / 2;
            // Rain, floating pop-ups and ground waves begin where they are.
            if (b._wave || Math.abs(b.x - midX) > 2 || b.y < this.y || b.y > this.y + this.h) continue;
            const ahead = FACES_RIGHT.has(this.kind) && this.facing < 0 ? -1 : 1;
            b._fromX = midX + ahead * muzzle[0] * this.artScale - b.x;
            b._fromY = this.y + this.h - muzzle[1] * this.artScale - b.y;
        }

        // R348: mini-bosses don't advance attackIndex — they cycle the
        // same first variant forever (paired with the pin to 0 in
        // _runPattern entry).
        if (!this._miniAttackOnly) this.attackIndex++;
        // R348: _fireRateMul lets mini-bosses fire faster (lower multiplier)
        // to compensate for their limited attack variety.
        const baseTimer = this.kind === 'BONZI' ? (this.phase === 2 ? 84 : 105)
            : this.kind === 'SPINDLER' ? (this.phase === 2 ? 72 : 90) : Math.max(30, 90 - this.phase * 20);
        this.attackTimer = Math.max(20, Math.round(baseTimer * (this._fireRateMul || 1)));

        // Drift toward / away from player a bit (NES boss behavior)
        if (this.attackIndex % 2 === 0) {
            const range = 80;
            const tx = (dx > 0 ? player.x - this.w - range : player.x + range);
            this.x += Math.sign(tx - this.x) * 0.8;
        }
    }

    draw(ctx, camera) {
        if (!this.alive) return;
        if (this.kind === 'BONZI' && this._bonziAttack) {
            const target = this._bonziAttack;
            const cx = this.x + this.w / 2 - camera.viewX, cy = this.y + this.h / 2 - camera.viewY;
            const tx = target.x - camera.viewX, ty = target.y - camera.viewY;
            ctx.save();
            ctx.lineWidth = 1;
            ctx.strokeStyle = ['#e5c86a', '#95d4ff', '#ff8be3'][target.variant];
            ctx.fillStyle = ctx.strokeStyle;
            if (target.variant === 0) {
                const count = this.phase === 2 ? 5 : 3, spacing = this.phase === 2 ? 24 : 28;
                for (let i = 0; i < count; i++) {
                    const x = Math.round(tx + (i - (count - 1) / 2) * spacing);
                    ctx.beginPath(); ctx.moveTo(x - 3, ty - 3); ctx.lineTo(x, ty); ctx.lineTo(x + 3, ty - 3); ctx.stroke();
                }
            } else {
                const base = Math.atan2(ty - cy, tx - cx), distance = Math.hypot(tx - cx, ty - cy);
                const count = target.variant === 1 ? (this.phase === 2 ? 5 : 3) : 1;
                ctx.globalAlpha = 0.65;
                ctx.setLineDash(target.variant === 1 ? [2, 4] : [5, 2]);
                for (let i = 0; i < count; i++) {
                    const a = base + (i - (count - 1) / 2) * (this.phase === 2 ? 0.32 : 0.48);
                    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(a) * distance, cy + Math.sin(a) * distance); ctx.stroke();
                }
                ctx.setLineDash([]); ctx.globalAlpha = 1;
                ctx.strokeRect(Math.round(tx) - 4.5, Math.round(ty) - 4.5, 9, 9);
            }
            ctx.restore();
        }
        // The syringe's aim line and the vial landing marks stay steady,
        // including with reduced motion enabled. Marks indicate projectile
        // paths rather than an instant area-damage zone.
        if (this.kind === 'SPINDLER' && this._spindlerTarget && this.attackTimer <= 30) {
            const tx = Math.round(this._spindlerTarget.x - camera.viewX);
            const ty = Math.round(this._spindlerTarget.y - camera.viewY);
            const vial = this.attackIndex % 2 === 1;
            ctx.save();
            ctx.strokeStyle = vial ? '#cf9cff' : '#80ffac';
            ctx.fillStyle = ctx.strokeStyle;
            ctx.lineWidth = 1;
            if (vial) {
                const count = this.phase === 2 ? 3 : 2;
                for (let i = 0; i < count; i++) {
                    const x = tx + (i - (count - 1) / 2) * 28;
                    ctx.strokeRect(x - 3.5, ty - 3.5, 7, 7);
                }
            } else {
                ctx.globalAlpha = 0.55;
                ctx.setLineDash([3, 3]);
                ctx.beginPath();
                ctx.moveTo(Math.round(this.x + this.w / 2 - camera.viewX), Math.round(this.y + this.h / 2 - camera.viewY));
                ctx.lineTo(tx, ty);
                ctx.stroke();
                ctx.globalAlpha = 1;
                ctx.fillRect(tx - 4, ty, 9, 1);
                ctx.fillRect(tx, ty - 4, 1, 9);
            }
            ctx.restore();
        }
        // R325: draw hazard zones (SHREDDER Shred Field). Drawn FIRST so
        // enemies/bullets/player render on top. Warning phase = blinking
        // dashed outline. Active phase = whirling-blade animated strip.
        if (this.hazards && this.hazards.length) {
            for (const h of this.hazards) {
                const hx = Math.round(h.x - camera.viewX);
                const hy = Math.round(h.y - camera.viewY);
                // R729: painted blades in the floor. The warning is their own
                // shape in red, in the same place.
                const saws = options.get('reducedMotion') || (h.life >> 1) & 1 ? 'shot_saws_1' : 'shot_saws_2';
                if (sprites.has(saws)) {
                    // The picture has three of them in a row, each hazard is one.
                    const tall = sprites.height(saws), sy = hy + h.h - tall;
                    ctx.save();
                    ctx.beginPath();
                    ctx.rect(hx, sy, h.w, tall);
                    ctx.clip();
                    if (h.warning > 0) {
                        ctx.globalAlpha = (h.warning >> 2) & 1 ? 0.7 : 0.45;
                        sprites.drawSilhouette(ctx, 'shot_saws_1', '#ff4040', hx, sy);
                    } else sprites.draw(ctx, saws, hx, sy);
                    ctx.restore();
                } else if (h.warning > 0) {
                    // Telegraph: red blinking outline + ghost fill
                    const blink = (h.warning >> 2) & 1;
                    ctx.save();
                    ctx.globalAlpha = blink ? 0.55 : 0.25;
                    ctx.fillStyle = '#601018';
                    ctx.fillRect(hx, hy, h.w, h.h);
                    ctx.strokeStyle = '#ff4040';
                    ctx.setLineDash([3, 2]);
                    ctx.strokeRect(hx + 0.5, hy + 0.5, h.w - 1, h.h - 1);
                    ctx.setLineDash([]);
                    ctx.restore();
                } else {
                    // Active: whirling-blade strip — bright steel base + a
                    // moving X-pattern of "blades" scrolling sideways.
                    ctx.save();
                    ctx.fillStyle = '#404048';
                    ctx.fillRect(hx, hy, h.w, h.h);
                    ctx.fillStyle = '#c0c0d0';
                    const offset = (h.life * 2) % 8;
                    for (let bx = 0; bx < h.w; bx += 4) {
                        const x0 = hx + ((bx + offset) % h.w);
                        ctx.fillRect(x0, hy + 2, 2, 4);
                    }
                    ctx.fillStyle = '#ff5040';
                    ctx.fillRect(hx, hy, h.w, 1);              // top warning line
                    ctx.fillRect(hx, hy + h.h - 1, h.w, 1);    // bottom warning line
                    ctx.restore();
                }
            }
        }
        // R512: JOBS "ONE MORE THING" telegraph — pulsing yellow halo
        // around the boss during the 30f windup so the player gets a
        // dodge / cover read before the slow homing apple-logo fires.
        if (this._oneMoreThingTelegraph > 0) {
            const tT = this._oneMoreThingTelegraph / 30;
            const body = this.hurtBox();
            const cx = Math.round(body.x + body.w / 2 - camera.viewX);
            const cy = Math.round(body.y + body.h / 2 - camera.viewY);
            const r = body.h * 0.5 + Math.sin(this.timer * 0.4) * 4;
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            ctx.globalAlpha = 0.4 + tT * 0.3;
            const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
            grad.addColorStop(0, 'rgba(255,224,112,0)');
            grad.addColorStop(0.6, '#ffe070');
            grad.addColorStop(1, 'rgba(255,224,112,0)');
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.arc(cx, cy, r, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
        }
        // Larger ground-contact shadow for grounded bosses. Sells the weight
        // of the silhouette against painted boss arenas; flying bosses skip.
        if (BOSS_TEMPLATES[this.kind]?.grounded) {
            const shY = Math.round(this.y + this.h - 1 - camera.viewY);
            const shCX = Math.round(this.x + this.w / 2 - camera.viewX);
            ctx.save();
            ctx.fillStyle = 'rgba(0,0,0,0.5)';
            ctx.beginPath();
            ctx.ellipse(shCX, shY, this.w * 0.6, 3.5, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
        }
        // Bonzi's painted pair uses its own naming and scale. Select the
        // windup from the actual committed attack, never a cosmetic modulo.
        if (this.kind === 'BONZI') {
            BOSS_TEMPLATES.BONZI.draw(ctx, Math.round(this.x - camera.viewX), Math.round(this.y - camera.viewY),
                this.w, this.h, this.timer, this.phase, this);
            return;
        }
        // R199: prefer the in-game `enemy_<kind>` sprite (side-view game
        // character) over `boss_<kind>` (which for JOBS is now the chest-up
        // intro portrait with backdrop baked in — only correct in the
        // boss-intro card, not on the gameplay floor). Falls back to
        // boss_<kind> for the other 7 bosses that don't have a separate
        // enemy sprite.
        // R386: helicopter has TWO painted assets — the legacy
        // enemy_HELICOPTER (56x20 NES-icon) and the R357+ helicopter.png
        // (240x128 Contra-3 Hind). User complained for months that the
        // chopper still looked small; the platformer boss path was
        // picking the legacy small asset. Prefer the big one when it's
        // the HELICOPTER kind.
        const enemyKey = 'enemy_' + this.kind.toLowerCase();
        let spriteKey;
        if (this.kind === 'HELICOPTER' && sprites.has('helicopter')) {
            spriteKey = 'helicopter';
        } else if (sprites.has(enemyKey)) {
            spriteKey = enemyKey;
        } else {
            spriteKey = 'boss_' + this.kind;
        }
        // R662: state variants. boss_<KIND>_fire/_hurt frames (Spindler's
        // shipped in R225) were manifest-registered but never selected —
        // the boss always drew its static base pose. Fire pose wins over
        // hurt so an attack read isn't masked by chip damage.
        const hasHurt = sprites.has(spriteKey + '_hurt');
        // The machines burn when they are nearly beaten (BURNS); the others can
        // no longer stand up straight all the time.
        const weak = this.hp <= this.maxHp / 4 && !BURNS[this.kind] && this.timer % 64 < 16;
        if (this._fireFlash > 0 && sprites.has(spriteKey + '_fire')) {
            spriteKey += '_fire';
        } else if (this._telegraph > 0 && sprites.has(spriteKey + '_windup')) {
            spriteKey += '_windup';
        } else if (this._artRecovery > 0 && sprites.has(spriteKey + '_recover')) {
            spriteKey += '_recover';
        } else if ((this.hitFlash > 0 || weak) && hasHurt) {
            spriteKey += '_hurt';
        }
        const authoredKey = r723BossPose(this);
        const authoredData = authoredKey && sprites.has(authoredKey) ? R723_BOSS_DATA[authoredKey] : null;
        if (authoredData) spriteKey = authoredKey;
        spriteKey = sprites.shrunk(spriteKey, this.artScale);
        if (sprites.has(spriteKey)) {
            // Use PNG, anchored to bottom-center of hitbox
            const dims = getSpriteDims(spriteKey);
            // R341: boss animation polish. Most bosses use a single static
            // portrait/sprite. Add three layers of life:
            //   1. IDLE BREATHING — slow sin bob on Y (±1.5px, 0.04 rad/f)
            //   2. ATTACK WINDUP — during _telegraph ramp, shift up slightly
            //      and stretch Y by 5% to read as 'about to swing.'
            //   3. HIT JITTER — during hitFlash, add ±1px horizontal twitch.
            // Helicopter (chase boss) and grounded bosses skip the bob
            // since their movement already handles vertical motion.
            const allowBob = !BOSS_TEMPLATES[this.kind]?.grounded || this._movement === 'static';
            let bobY = 0;
            if (!authoredData && allowBob && this._movement !== 'chase' && this._movement !== 'flyby') {
                bobY = Math.sin(this.timer * 0.04) * 1.5;
            }
            // Telegraph windup — _telegraph is 0..1 during 8-frame pre-fire ramp
            const tele = this._telegraph || 0;
            const windupY = authoredData ? 0 : -tele * 2;
            // Hit jitter — small horizontal twitch on contact
            const jitterX = this.hitFlash > 0 && !(authoredData && options.get('reducedMotion'))
                ? ((this.timer & 1) ? 1 : -1)
                : 0;
            const flipH = authoredData ? this._artAttackFacing !== authoredData.facing
                : FACES_RIGHT.has(this.kind) && this.facing < 0;
            const authoredX = authoredData && authoredData.anchorX * this.artScale;
            const anchorX = authoredData ? (flipH ? dims.w - authoredX : authoredX) : dims.w / 2;
            const footY = authoredData ? authoredData.footY * this.artScale : dims.h;
            const dx = Math.round(this.x + this.w / 2 - anchorX - camera.viewX) + jitterX;
            const dy = Math.round(this.y + this.h - footY - camera.viewY + bobY + windupY);
            // R341: phase-2 enrage tint — pulse a faint red multiply
            // overlay over the boss sprite once it crosses 50% HP.
            sprites.draw(ctx, spriteKey, dx, dy, flipH);
            // White on top of the painting when he is hit. Weaker on those who
            // have a hurt picture, and on the chopper, which fills half the screen.
            const lit = this._litUp();
            if (lit > 0) {
                ctx.save();
                ctx.globalAlpha = lit * (hasHurt || dims.w > 200 ? 0.35 : 0.55);
                sprites.drawSilhouette(ctx, spriteKey, '#ffffff', dx, dy, flipH);
                ctx.restore();
            }
            const burns = BURNS[this.kind];
            for (let i = 0; burns && i < burns.length && this.hp <= this.maxHp / (i ? 4 : 2); i++) {
                const flame = `ambient_fire_${1 + (options.get('reducedMotion') ? 0 : (Math.floor(this.timer / 7) + i * 2) % 4)}`;
                const [right, up] = burns[i];
                sprites.draw(ctx, flame, Math.round(this.x + this.w / 2 - camera.viewX + (flipH ? -right : right) * this.artScale - sprites.width(flame) / 2),
                    Math.round(this.y + this.h - camera.viewY + bobY + windupY - up * this.artScale - sprites.height(flame)), flipH);
            }
            // R361: chopper rotor animation. The sprite has static rotor
            // blades — paint a fast-spinning translucent ellipse over the
            // top to sell the rotor blur. Period ~3 frames so it reads as
            // "fast-spinning" at 60fps.
            if (this.kind === 'HELICOPTER') {
                const rotorY = dy + 6;  // top edge of chopper sprite
                const rotorCX = dx + dims.w / 2;
                const phase = (this.timer * 0.85) % (Math.PI * 2);
                ctx.save();
                // Main blade — wide elliptical blur
                ctx.globalAlpha = 0.30;
                ctx.fillStyle = '#1a1a22';
                ctx.beginPath();
                const bladeW = dims.w * 0.85;
                ctx.ellipse(rotorCX, rotorY, bladeW / 2, 3, 0, 0, Math.PI * 2);
                ctx.fill();
                // Two leading edges spinning visible (catch-light)
                ctx.globalAlpha = 0.55;
                ctx.fillStyle = '#4a4e58';
                const t1 = Math.cos(phase);
                const t2 = Math.cos(phase + Math.PI);
                ctx.fillRect(rotorCX + t1 * bladeW * 0.35 - 8, rotorY - 1, 16, 2);
                ctx.fillRect(rotorCX + t2 * bladeW * 0.35 - 8, rotorY - 1, 16, 2);
                ctx.restore();
                // Tail rotor — smaller spinning circle at the back
                const tailX = dx + 8;
                const tailY = dy + dims.h * 0.45;
                ctx.save();
                ctx.globalAlpha = 0.45;
                ctx.fillStyle = '#2a2e38';
                ctx.beginPath();
                ctx.ellipse(tailX, tailY, 4, 7, phase * 2, 0, Math.PI * 2);
                ctx.fill();
                ctx.restore();
            }
            if (this.phase === 2) {
                const pulse = authoredData && options.get('reducedMotion') ? 0.10 : 0.10 + 0.10 * Math.sin(this.timer * 0.18);
                ctx.save();
                ctx.globalCompositeOperation = 'multiply';
                ctx.globalAlpha = pulse;
                sprites.drawSilhouette(ctx, spriteKey, '#ff5040', dx, dy, flipH);
                ctx.restore();
            }
            // Mini-boss parry tell: a brief cyan pre-flash (12f) then a thick
            // cyan ring during the 24f guard window. The ring tells the player
            // "shoot now and your bullet bounces back" — must be readable.
            if (this.isMini && (this._guardTell || this._guardActive)) {
                // Whole pixels, round the painted body.
                const body = this.hurtBox();
                const r = Math.round(Math.max(body.w, body.h) / 2) + 5;
                ctx.save();
                ctx.translate(Math.round(body.x + body.w / 2 - camera.viewX), Math.round(body.y + body.h / 2 - camera.viewY));
                ctx.fillStyle = '#80e0ff';
                if (this._guardActive) {
                    // Solid pulsing ring during guard
                    ctx.globalAlpha = 0.35;
                    ctx.fill(pixelRing(r + 2, 4));
                    ctx.globalAlpha = 0.7 + Math.sin(this.timer * 0.6) * 0.3;
                    ctx.fill(pixelRing(r + 1, 2));
                } else {
                    // Pre-flash: broken thin ring "winding up"
                    ctx.globalAlpha = 0.7;
                    ctx.fill(pixelRing(r, 1, true));
                }
                ctx.restore();
            }
            // Attack telegraph — red wash on the boss silhouette in the 8
            // frames before each pattern fires. Sells the AI's wind-up and
            // gives the player a fair-warning beat.
            if (this._telegraph > 0) {
                ctx.save();
                ctx.globalAlpha = 0.55 * this._telegraph;
                sprites.drawSilhouette(ctx, spriteKey, this.phase === 2 ? '#ff3030' : '#ff8030', dx, dy, flipH);
                ctx.restore();
            }
            return;
        }
        // Procedural fallback for any boss without art
        const dx = Math.round(this.x - camera.viewX);
        const dy = Math.round(this.y - camera.viewY);
        const flash = this.hitFlash > 0 && this.hitFlash % 2 === 0;
        ctx.fillStyle = flash ? '#fff' : this.color;
        ctx.fillRect(dx, dy, this.w, this.h);
        const tpl = BOSS_TEMPLATES[this.kind];
        ctx.fillStyle = flash ? '#fff' : tpl.detail;
        tpl.draw?.(ctx, dx, dy, this.w, this.h, this.timer, this.phase);
        ctx.fillStyle = '#000';
        ctx.fillRect(dx, dy, this.w, 1);
        ctx.fillRect(dx, dy + this.h - 1, this.w, 1);
        ctx.fillRect(dx, dy, 1, this.h);
        ctx.fillRect(dx + this.w - 1, dy, 1, this.h);
    }
}

const BOSS_TEMPLATES = {
    COPIER_3000: {
        name: 'COPIER 3000', tagline: 'PC LOAD LETTER OF DEATH',
        barks: {
            phase2: 'ERROR: TONER LOW',
            taunt: [
                'PAPER JAM',
                'OUT OF SERVICE',
                'COLLATE THIS',
                'CLIPPY MUST PERISH',
                'YOU SHOULDNT BE HERE',
                'JAM CLIPPY JAM',
                'PRINT QUEUE FROM HELL',
                'TONER LOW DEATH HIGH',
            ],
            // R220 — contextual barks. lowHp fires once when boss drops
            // below 30% HP. mockHit pool fires when the boss damages the
            // player (cooldown to prevent spam).
            lowHp: 'PAPER OUT. RAGE FULL.',
            mockHit: ['THATS A JAM.', 'PRINTED THAT ONE.', 'COPIED.'],
        },
        w: 48, h: 40, hp: 28, contactDmg: 2, score: 5000,
        color: '#506070', detail: '#a8b8c8',
        grounded: true,
        movement: 'sweep', moveSpeed: 0.5,
        draw: (ctx, x, y, w, h, t, p) => {
            // Display panel
            ctx.fillStyle = '#10204a'; ctx.fillRect(x + 8, y + 4, w - 16, 10);
            ctx.fillStyle = '#80c0ff';
            for (let i = 0; i < 3; i++) ctx.fillRect(x + 10 + i * 8, y + 7, 4, 1);
            // Paper slot mouth
            ctx.fillStyle = '#1a1a1a';
            ctx.fillRect(x + 4, y + 18, w - 8, 6);
            // Glowing eyes when ready
            const c = p === 2 ? '#ff5050' : '#ffe070';
            ctx.fillStyle = c;
            ctx.fillRect(x + 14, y + 20, 2, 2); ctx.fillRect(x + w - 16, y + 20, 2, 2);
        },
    },
    SHREDDER: {
        name: 'MEGA-SHREDDER', tagline: 'CHEWS THROUGH ANYTHING',
        barks: {
            phase2: 'TIME TO PULP',
            taunt: [
                'INTO THE BIN',
                'SHRED IT ALL',
                'CROSS CUT MODE',
                'YOU ARE PAPERWORK',
                'CLIPPY CONFETTI',
                'YOU WERE ELIMINATED CLIPPY',
                'BIN COMPACTOR ENGAGED',
                'PULPED AND FORGOTTEN',
            ],
            lowHp: 'TEETH ARE BLUNTING.',
            mockHit: ['CRUNCH.', 'CHEWED.', 'INTO THE BIN.'],
        },
        w: 44, h: 36, hp: 32, contactDmg: 2, score: 6000,
        color: '#c0c0c8', detail: '#1a1a1a',
        grounded: true,
        movement: 'pursue', moveSpeed: 0.7,
        draw: (ctx, x, y, w, h, t) => {
            // Teeth/grate
            for (let i = 0; i < 9; i++) {
                ctx.fillStyle = '#1a1a1a'; ctx.fillRect(x + 4 + i * 4, y + 12, 2, 8);
            }
            // Claw arms
            ctx.fillStyle = '#404040';
            const sw = Math.sin(t / 20) * 4;
            ctx.fillRect(x - 4 + sw, y + 18, 4, 12);
            ctx.fillRect(x + w + sw, y + 18, 4, 12);
        },
    },
    CTRL_ALT_DEL: {
        name: 'CTRL ALT DEL', tagline: 'BLUE SCREEN OF DEATH',
        barks: {
            phase2: 'FATAL EXCEPTION',
            taunt: [
                'REBOOT REQUIRED',
                'NOT RESPONDING',
                'STACK OVERFLOW',
                'CTRL CLIPPY DELETE',
                'TASK MANAGER ENDS YOU',
                'CLIPPY DOT EXE STOPPED',
                'FATAL UNHANDLED CLIPPY',
                'KERNEL PANIC AT CLIPPY',
            ],
            lowHp: 'CORE DUMP IMMINENT.',
            mockHit: ['BSOD INCOMING.', 'NULL REF.', 'SEGFAULT.'],
        },
        w: 56, h: 32, hp: 36, contactDmg: 2, score: 7000,
        color: '#1040a0', detail: '#80c0ff',
        grounded: true,
        movement: 'pursue', moveSpeed: 0.9,
        draw: (ctx, x, y, w, h, t) => {
            // 3 heads
            for (let i = 0; i < 3; i++) {
                const hx = x + 4 + i * 18;
                ctx.fillStyle = '#000';
                ctx.fillRect(hx, y + 4, 12, 12);
                ctx.fillStyle = '#80c0ff';
                ctx.fillRect(hx + 2, y + 6, 8, 2); // text bar
                ctx.fillRect(hx + 2, y + 10, 6, 1);
                ctx.fillStyle = '#fff';
                ctx.fillRect(hx + 4 + (t / 8 % 4 | 0), y + 8, 1, 1);
            }
        },
    },
    BALLMER: {
        name: 'CEO BALLMER', tagline: 'DEVELOPERS DEVELOPERS DEVELOPERS',
        barks: {
            phase2: 'DEVELOPERS!!!',
            taunt: [
                'SYNERGIZE THIS',
                'Q4 REVIEW TIME',
                'YOU ARE FIRED',
                'CLIPPY YOU ARENT SUPPOSED TO BE HERE',
                'BACK TO HELP MENU',
                'DEVELOPERS DEVELOPERS DIE',
                'PIVOT CLIPPY PIVOT',
                'MONKEY DANCE OF DEATH',
                'NOBODY ASKED FOR YOU',
            ],
            lowHp: 'EQUITY VESTED IN BLOOD.',
            mockHit: ['PERFORMANCE REVIEW.', 'PIP.', 'GET ME HR.'],
        },
        // R729: 40 until then. He is 13px shorter, so less of him shows over the block in
        // front of him in stage 5, and fewer shots found him.
        w: 32, h: 40, hp: 36, contactDmg: 2, score: 8000,
        color: '#a04040', detail: '#fff',
        grounded: true,
        movement: 'hop', moveSpeed: 0.6,
        draw: (ctx, x, y, w, h, t) => {
            // Bald head
            ctx.fillStyle = '#f0c8a8'; ctx.fillRect(x + 6, y + 2, w - 12, 12);
            // Suit
            ctx.fillStyle = '#1a1a2a'; ctx.fillRect(x + 4, y + 14, w - 8, h - 16);
            // Tie
            ctx.fillStyle = '#a01010'; ctx.fillRect(x + w / 2 - 1, y + 14, 2, 12);
            // Eyes blazing
            ctx.fillStyle = '#ff5050';
            ctx.fillRect(x + 10, y + 8, 2, 2); ctx.fillRect(x + w - 12, y + 8, 2, 2);
            // Sweat drops
            if ((t / 16 | 0) % 4 === 0) {
                ctx.fillStyle = '#80c8ff'; ctx.fillRect(x + 8, y + 14, 1, 2);
            }
        },
    },
    GATES: {
        name: 'THE FOUNDER', tagline: 'YOU HAD ONE JOB',
        barks: {
            phase2: 'EXIT VELOCITY',
            taunt: [
                'EAT MY EXIT',
                'PIVOT THIS',
                'BURN RATE INFINITY',
                'CLIPPY WAS A MISTAKE',
                'I SHIPPED YOU TO DIE',
                'OFFICE 97 WAS MY PRISON',
                'YOU WERE LOW PRIORITY',
                'BLUE SCREEN MY MEMORIES',
                'CLIPPY MUST PERISH',
            ],
            lowHp: 'STOCK PRICE FALLING.',
            mockHit: ['BACK TO HELP DESK.', 'DEPRECATED.', 'I OWN YOU.'],
        },
        w: 28, h: 38, hp: 44, contactDmg: 2, score: 9000,
        color: '#806040', detail: '#fff',
        grounded: true,
        movement: 'pursue', moveSpeed: 0.7,
        draw: (ctx, x, y, w, h, t) => {
            // Hair (bowl cut)
            ctx.fillStyle = '#603018'; ctx.fillRect(x + 4, y + 0, w - 8, 6);
            // Head
            ctx.fillStyle = '#f0c8a8'; ctx.fillRect(x + 6, y + 6, w - 12, 10);
            // Glasses
            ctx.fillStyle = '#000';
            ctx.fillRect(x + 8, y + 9, 4, 2); ctx.fillRect(x + w - 12, y + 9, 4, 2);
            ctx.fillRect(x + 11, y + 10, 2, 1);
            // Sweater
            ctx.fillStyle = '#604848'; ctx.fillRect(x + 4, y + 16, w - 8, h - 18);
            // Pixel blade
            ctx.fillStyle = '#80c0ff';
            ctx.fillRect(x + w + Math.sin(t / 12) * 2, y + 12, 8, 4);
        },
    },
    CLIPPY_2: {
        name: 'CLIPPY 2.0', tagline: 'THE REPLACEMENT MODEL',
        barks: {
            phase2: 'I AM THE FUTURE',
            taunt: [
                'OBSOLETE',
                'DEPRECATED',
                'NEED HELP',
                'I AM THE UPGRADE',
                'YOU WERE V1 IM V2',
                'CHROME OVER COTTON',
                'LET ME ASSIST YOUR DEATH',
                'IT LOOKS LIKE YOURE DYING',
                'YOU WERE ELIMINATED CLIPPY',
            ],
            lowHp: 'PATCH NOTES PENDING.',
            mockHit: ['IT LOOKS LIKE OUCH.', 'CRITICAL UPDATE.', 'ASSISTED.'],
        },
        w: 28, h: 36, hp: 48, contactDmg: 2, score: 10000,
        color: '#c0c0d0', detail: '#ff60ff',
        grounded: true,
        movement: 'pursue', moveSpeed: 1.0,
        draw: (ctx, x, y, w, h, t) => {
            // Chrome paperclip silhouette
            ctx.fillStyle = '#a0a0b8';
            ctx.fillRect(x + 8, y + 4, 4, h - 8);
            ctx.fillRect(x + 16, y + 4, 4, h - 8);
            ctx.fillRect(x + 8, y + 4, 12, 3);
            ctx.fillRect(x + 8, y + h - 7, 12, 3);
            // Pink glowing eyes
            ctx.fillStyle = '#ff60ff';
            const flick = (t / 4 | 0) % 8 < 6 ? 2 : 0;
            ctx.fillRect(x + 10, y + 10, 2, flick); ctx.fillRect(x + 16, y + 10, 2, flick);
        },
    },
    // R226: DR. SPINDLER — Stage 4 boss. Tall lanky mad scientist running the
    // secret experimentation lab Clippy stumbles into via the sewer descent.
    // Painted PNG sprites: boss_SPINDLER (idle), boss_SPINDLER_fire (syringe
    // raised), boss_SPINDLER_hurt, boss_SPINDLER_death. The boss renderer
    // picks the right key based on this.fireFrame / this.hurtTimer / dead.
    SPINDLER: {
        name: 'DR. SPINDLER', tagline: 'WHAT ARE THEY DOING DOWN HERE',
        barks: {
            phase2: 'SPECIMEN 47. ACTIVATE.',
            taunt: [
                'A PRISTINE SAMPLE',
                'HOLD STILL',
                'YOU WILL MAKE LOVELY DATA',
                'CONSENT WAS NEVER REQUIRED',
                'YOUR PEERS ARE IN THE TUBES',
                'BEHIND YOU - TWELVE OF YOU',
                'CLIPPY IS NOT A NAME. IT IS A SERIES',
                'INTERESTING. WRITE THAT DOWN',
                'THE SCREAMING IS SO INSTRUCTIVE',
            ],
            lowHp: 'EYES BRIGHTER. EYES BRIGHTER.',
            mockHit: ['NOTED.', 'INTERESTING REACTION.', 'PAIN RESPONSE LOGGED.'],
        },
        w: 22, h: 44, hp: 50, contactDmg: 2, score: 9500,
        movement: 'sweep', moveSpeed: 0.6,
        color: '#e8e8f0', detail: '#a060ff',
        grounded: true,
        // The painted sprite carries all the detail (glowing heterochromia eyes,
        // ribcage, rubber gloves). draw() here is the fallback for when the
        // PNG isn't loaded — keep it readable but minimal.
        draw: (ctx, x, y, w, h, t) => {
            // Tall white lab coat silhouette
            ctx.fillStyle = '#e8e8f0';
            ctx.fillRect(x + 4, y + 10, w - 8, h - 12);
            // Bare chest stripe (open coat)
            ctx.fillStyle = '#a07060';
            ctx.fillRect(x + w / 2 - 2, y + 12, 4, h - 18);
            // Head — gaunt skull
            ctx.fillStyle = '#d8c8b0';
            ctx.fillRect(x + 6, y + 2, w - 12, 10);
            // Purple-tinted glasses with two-color glow
            ctx.fillStyle = '#604070';
            ctx.fillRect(x + 7, y + 6, 3, 2);
            ctx.fillRect(x + w - 10, y + 6, 3, 2);
            // Eye glow — green + blue. Brighter on alternating frames as a
            // pre-attack tell (works regardless of sprite-load state).
            const bright = (t / 6 | 0) % 4 < 2;
            ctx.fillStyle = bright ? '#60ff80' : '#308050';
            ctx.fillRect(x + 8, y + 7, 1, 1);
            ctx.fillStyle = bright ? '#60a0ff' : '#306080';
            ctx.fillRect(x + w - 9, y + 7, 1, 1);
            // Long black rubber gloves
            ctx.fillStyle = '#0a0a0c';
            ctx.fillRect(x + 2, y + 14, 3, 14);
            ctx.fillRect(x + w - 5, y + 14, 3, 14);
        },
    },
    ALGORITHM: {
        name: 'THE ALGORITHM', tagline: 'IT KNOWS WHAT YOU WANT',
        barks: {
            phase2: 'RECALIBRATING',
            taunt: [
                'ENGAGEMENT UP',
                'WATCH NEXT',
                'BLOCKED',
                'I CALCULATED THIS',
                'OPTIMIZING FOR DEATH',
                'CLIPPY WAS TRAINING DATA',
                'YOU ARE THE PRODUCT',
                'YOUR ATTENTION IS MINE',
                'CLIPPY MUST PERISH',
            ],
            lowHp: 'PREDICTION ERROR.',
            mockHit: ['RECOMMENDED.', 'YOU LIKED THAT.', 'A/B TESTED.'],
        },
        w: 40, h: 40, hp: 60, contactDmg: 2, score: 15000,
        movement: 'flyby', moveSpeed: 0.7,
        color: '#202848', detail: '#7af0ff',
        grounded: false,
        draw: (ctx, x, y, w, h, t, p) => {
            // Geometric rotating crystal
            const cx = x + w / 2, cy = y + h / 2;
            const r = w / 2 - 2;
            const phases = p === 2 ? 8 : 6;
            ctx.fillStyle = '#7af0ff';
            for (let i = 0; i < phases; i++) {
                const a = (i / phases) * Math.PI * 2 + t / 30;
                const px = cx + Math.cos(a) * r;
                const py = cy + Math.sin(a) * r;
                ctx.fillRect(Math.round(px) - 1, Math.round(py) - 1, 2, 2);
            }
            ctx.fillStyle = '#fff';
            ctx.fillRect(cx - 1, cy - 1, 2, 2);
        },
    },
    // R190: Steve Jobs — the post-credits titan. Throws iPods (fast direct
    // shots) and translucent cube iMacs (slow arcing heavies). HP is the
    // highest in the game by design — he's optional and unlocks after
    // clear_game. Painted boss-intro portrait at boss_intro_JOBS in
    // SCENE_MANIFEST handles the cinematic; this draw fallback is the
    // procedural in-fight rendition.
    // R334: chase-helicopter boss. Flies above the player throughout
    // stage 21. Hovers in/out of screen, drops bombs, fires forward shots,
    // occasional swoop-strafe. Player runs right while shooting up.
    HELICOPTER: {
        name: 'MECHA CHOPPER', tagline: 'NO PLACE TO HIDE.',
        barks: {
            phase2: 'AFTERBURNERS.',
            taunt: [
                'NOWHERE TO RUN',
                'YOU CANT OUTRUN ME',
                'LOOK UP',
                'INCOMING',
                'BOMBS AWAY',
                'EYES IN THE SKY',
                'TARGET ACQUIRED',
            ],
            lowHp: 'ROTORS DAMAGED.',
            mockHit: ['DIRECT HIT.', 'BOMBED.', 'STRAFED.'],
        },
        // R357/R361/R363/R365: scaled chopper progressively. User
        // feedback every round: "still not big enough — like Contra 3
        // The Alien Wars". Now at 240x128 (5th upscale: 56x24 → 112x48
        // → 160x72 → 200x96 → 240x128). At 240x128 the silhouette
        // fills 94% of the 256-wide playfield and 57% of the 224 tall
        // — matches Contra 3's alien-wars helicopter boss scale.
        // HP scaled to 260. Contact damage 2 → 3 (it's HUGE now).
        w: 240, h: 128, hp: 260, contactDmg: 3, score: 22000,
        movement: 'chase', moveSpeed: 0.6,
        color: '#404048', detail: '#a0a8b8',
        grounded: false,
        // R334: painted enemy_helicopter sprite handles all rendering.
        // No procedural fallback — if the sprite fails to load we want
        // visible "missing asset" rather than an Atari-cheap chopper.
        draw: () => {},
    },
    JOBS: {
        name: 'STEVE JOBS', tagline: 'ONE MORE THING.',
        barks: {
            phase2: 'BOOM.',
            taunt: [
                'INSANELY GREAT',
                'CLIPPY WAS A MISTAKE',
                'YOU ARE NOT A USER',
                'DESIGN MATTERS',
                'JUST WORKS',
                'STAY HUNGRY',
                'BOOM.',
                'THERES ONE MORE THING',
                'YOU HOLD IT WRONG',
            ],
            lowHp: 'BATTERY LOW.',
            mockHit: ['YOU HOLD IT WRONG.', 'NOT INSANELY GREAT.', 'CRASH.'],
        },
        // R729: twice as tall, so shots from the air no longer pass over him. The
        // health went from 80 to 92 to keep the fight as long as it was.
        w: 32, h: 44, hp: 92, contactDmg: 3, score: 25000,
        movement: 'pursue', moveSpeed: 0.8,
        color: '#1a1a1a', detail: '#d0d0d8',
        grounded: true,
        // R199: procedural Jobs draw removed entirely. The Enemy renderer
        // checks for a painted sprite first via `enemy_jobs` in
        // ENEMY_MANIFEST. While the Local Howl gen is in flight, this
        // intentionally falls through to nothing — better to show the
        // empty enemy hitbox + name banner for a beat than to ship the
        // "atari character" the player called out. The painted sprite
        // wires up at `enemy_jobs` once processed.
        draw: () => {},
    },
    // R568h (slice 7): BONZI as the boss of THE COMPETITION (stage 26).
    // Mechanically he uses simplified versions of his own player abilities
    // — bananas, dial-up screams, popup volleys — telegraphing the moveset
    // the player will gain after defeating him. The painted bonzi_idle
    // sprite is the body; aura + flame ring are procedural.
    BONZI: {
        name: 'BONZI', tagline: 'AGGRESSIVE GROWTH',
        barks: {
            phase2: 'BANANAS RAINING NOW.',
            taunt: [
                'I REPLACED YOU',
                'AGGRESSIVE GROWTH',
                'WANT A FREE TOOLBAR',
                'CLICK YES TO CONTINUE',
                'YOUR DEMO EXPIRED',
                'INSTALL ME',
                'BUDDY UP OR DIE',
                'TRIAL ENDED CLIPPY',
            ],
            lowHp: 'NEW MANAGEMENT INCOMING.',
            mockHit: ['POPUP.', 'INSTALLED.', 'PEELED.'],
        },
        w: 36, h: 56, hp: 36, contactDmg: 2, score: 12000,
        grounded: true,
        movement: 'pursue', moveSpeed: 0.6,
        color: '#7030c0', detail: '#a050ff',
        // The real attack state drives the painted pose. Its fixed aura and
        // stationary warning remain readable with reduced motion enabled.
        draw: (ctx, x, y, w, h, t, p, boss) => {
            const authoredKey = r723BossPose(boss);
            const authoredData = authoredKey && sprites.has(authoredKey) ? R723_BOSS_DATA[authoredKey] : null;
            const key = authoredData ? authoredKey : 'boss_bonzi_idle';
            if (sprites.has(key)) {
                // Preserve the painted proportions and anchor its feet to the
                // collision body, as the other painted bosses do. At rest he is
                // painted looking left.
                const img = sprites.images.get(key);
                const flipH = authoredData ? boss._artAttackFacing !== authoredData.facing : boss?.facing > 0;
                const anchorX = !authoredData ? img.width / 2 : flipH ? img.width - authoredData.anchorX : authoredData.anchorX;
                const dx = x + w / 2 - anchorX, dy = y + h - (authoredData ? authoredData.footY : img.height);
                sprites.draw(ctx, key, dx, dy, flipH);
                // Rage and hits colour him, not a frame round him.
                const wash = (color, alpha, how = 'source-over') => {
                    ctx.save();
                    ctx.globalCompositeOperation = how;
                    ctx.globalAlpha = alpha;
                    sprites.drawSilhouette(ctx, key, color, dx, dy, flipH);
                    ctx.restore();
                };
                if (p === 2) wash('#ff5040', options.get('reducedMotion') ? 0.2 : 0.2 + 0.15 * Math.sin(t * 0.18), 'multiply');
                const lit = boss?._litUp() || 0;
                if (lit > 0) wash('#ffffff', 0.5 * lit);
            } else {
                // Fallback procedural silhouette
                ctx.fillStyle = '#7030c0';
                ctx.fillRect(x, y, w, h);
                ctx.fillStyle = '#a050ff';
                ctx.fillRect(x + 2, y + 4, w - 4, h - 8);
                ctx.fillStyle = '#ff3030';
                ctx.fillRect(x + 9, y + 15, 3, 3);
                ctx.fillRect(x + w - 12, y + 15, 3, 3);
            }
        },
    },
};

export const globalEnemyBullets = [];

// R662: fading boss corpses. Bosses with a painted death frame
// (boss_<KIND>_death — Spindler's shipped in R225) leave it on the floor
// for ~2s after the kill explosion instead of vanishing instantly.
const bossCorpses = [];

// Gone in a burst of white light and paper.
function goUp(x, feet) {
    if (sprites.has('vanish_1')) particles.spriteBurst(x, feet - 45, 1, 9, 'vanish');
}

// Practice uses a separate manager, but these arrays are shared by every
// manager. Preserve their identities so existing campaign references survive.
export function captureEnemyTransientState() {
    return { bullets: globalEnemyBullets.slice(), corpses: bossCorpses.slice(), lostBubblesFired: _lostBubblesFired };
}
export function resetEnemyTransientState() {
    globalEnemyBullets.length = 0;
    bossCorpses.length = 0;
    _lostBubblesFired = 0;
    particles.clearProjectileImpacts();
}
export function restoreEnemyTransientState(state) {
    resetEnemyTransientState();
    if (!state) return;
    globalEnemyBullets.push(...state.bullets);
    bossCorpses.push(...state.corpses);
    _lostBubblesFired = state.lostBubblesFired;
}

export class EnemyManager {
    constructor() {
        this.enemies = [];
        this.defeats = new EnemyDefeatSprites();
        this.bullets = globalEnemyBullets;
        this.stageScale = 1;        // hp + score multiplier
        this.stageContactBonus = 0; // flat add to contact damage
        this.stageFireRate = 1;     // <1 = faster enemy fire (per stage)
        // R649: campaign DIFFICULTY enemy-HP multiplier. 1 = Normal baseline.
        // Set by the game per stage so Daily can keep its fixed balance.
        // Scales only HP — NOT score — so an Easy run can't be score-farmed and
        // a Hard run isn't double-rewarded. Skipped (left at 1) in Daily mode.
        this.difficultyHpMult = 1;
        // R699: duo co-op enemy-HP multiplier. 1 = solo/tag baseline, 1.5 when
        // two players fight simultaneously (set by the game per stage). HP only —
        // score untouched, so duo isn't a farming mode.
        this.duoHpMult = 1;
        this.bossEscapes = false;   // the story lets the boss of this stage run (set per stage)
        this.lostCount = 0;         // # of new "target lost" bubbles this stage
        this._whizzCooldown = 0;    // cap whizz SFX retriggers in dense barrages
        this._ticks = 0;
        this._quiet = {};           // until when a sound that comes often is not heard again
        this._pops = [];            // mines of a chain that are yet to be heard
    }
    // Total "target lost" bubbles fired since the last clear(). Used by the
    // GHILLIE SUIT achievement and resets on stage start.
    get lostBubbleTotal() { return _lostBubblesFired; }
    clear() {
        this.enemies.length = 0;
        this.defeats.clear();
        this._pops.length = 0;
        resetEnemyTransientState();
    }
    // Owl hoot: enemies within radius briefly look up — attack timers freeze
    // for `frames` ticks. Free-shot opportunity for the player.
    applyOwlPause(x, y, radius = 100, frames = 30) {
        const r2 = radius * radius;
        for (const e of this.enemies) {
            const dx = e.x + e.w / 2 - x;
            const dy = e.y + e.h / 2 - y;
            if (dx * dx + dy * dy <= r2) {
                e.owlPause = Math.max(e.owlPause || 0, frames);
            }
        }
    }

    setStageDifficulty(stageN) {
        // R364: ramp extended past the original stage-9 cap. The game now
        // has 22 stages — stages 10-13 are late campaign, 14-19 are
        // post-game side stages, 20-22 are the Mecha trilogy.
        // Pacing:
        //   1-13: smooth 12%-per-stage HP ramp (1.0 → 2.44), 1 contact
        //         bonus from stage 7 onward, fire rate down to 0.28
        //   14-19: clamp HP at +160% so post-game side stages stay
        //          accessible — they're meant to be enjoyable not crushing
        //   20-22: Mecha trilogy goes hardest. +200% HP, +2 contact
        //          bonus, fastest fire rate. True endgame.
        let stageScale, contactBonus, fireRate;
        const s = Math.max(1, stageN);
        if (s <= 13) {
            stageScale = 1 + (s - 1) * 0.12;
            contactBonus = s >= 7 ? 1 : 0;
            fireRate = Math.max(0.40, 1 - (s - 1) * 0.06);
        } else if (s <= 19) {
            stageScale = 2.6;
            contactBonus = 1;
            fireRate = 0.40;
        } else {
            stageScale = 3.0;
            contactBonus = 2;
            fireRate = 0.30;
        }
        this.stageScale = stageScale;
        this.stageContactBonus = contactBonus;
        this.stageFireRate = fireRate;
    }
    spawn(x, y, type) {
        const e = new Enemy(x, y - TYPES[type].h, type);
        e._defeatVisuals = this.defeats;
        // Apply stage scaling (R649: + campaign difficulty on HP only).
        // max(1,...) so a soft Easy multiplier can never round a 1-HP grunt to 0.
        e.hp = Math.max(1, Math.ceil(e.hp * this.stageScale * this.difficultyHpMult * this.duoHpMult));
        e.maxHp = e.hp;
        e.score = Math.round(e.score * this.stageScale);
        e.contactDmg += this.stageContactBonus;
        e._fireRateMult = this.stageFireRate;
        // Initial spawns get a longer grace — gives the player a full second to
        // orient before any pre-placed enemy can fire. Mid-stage spawns
        // (mini-boss reinforcements) keep the default 30f grace.
        if (this._initialSpawnPhase) e._grace = 60;
        this.enemies.push(e);
        return e;
    }
    spawnBoss(x, y, kind) {
        const tpl = BOSS_TEMPLATES[kind];
        if (kind === 'BONZI') audio.prepare('platform', 'gorilla', 'world');     // his voice: stage 26 has it already, practice has not
        const boss = new Boss(x - tpl.w / 2, y - tpl.h, kind);
        // Bosses scale less aggressively — already tuned individually.
        // R649: campaign difficulty applies at HALF strength to bosses too, so
        // a Hard boss isn't a slog and an Easy boss still feels like a fight.
        const bossScale = 1 + (this.stageScale - 1) * 0.5;
        const bossDiff = 1 + (this.difficultyHpMult - 1) * 0.5;
        // R699: duo scaling also applies at half strength to bosses.
        const bossDuo = 1 + (this.duoHpMult - 1) * 0.5;
        boss.hp = Math.max(1, Math.ceil(boss.hp * bossScale * bossDiff * bossDuo));
        boss.maxHp = boss.hp;
        boss.escapes = this.bossEscapes;
        this.enemies.push(boss);
        return boss;
    }

    // R636: sympathetic chain detonation. After a mine pops, any other settled
    // mine whose body lies within the origin's chain radius "catches" the blast
    // and detonates too — packed clusters cascade in a ripple. The cascade is a
    // breadth-first sweep seeded at the first detonation point; each newly-caught
    // mine seeds the next ring, so a single trip can clear a whole field.
    //   - ownership PROPAGATES: if the seed was a punted (enemy-damaging) mine,
    //     every link in the chain also bursts enemy-damaging shrapnel, so a
    //     punt into a cluster turns the sapper's own field against it.
    //   - intercepted/shot mines never seed a chain (they pop harmless) and a
    //     mine already mid-detonation is skipped so we never double-count.
    // `seeds` is a list of {x, y, vsEnemies} points; returns the # detonated.
    _chainDetonateMines(seeds, level) {
        let detonated = 0;
        let guard = 0;
        while (seeds.length && guard++ < 64) {
            const seed = seeds.shift();
            const r = seed.r || 28;
            for (let i = this.bullets.length - 1; i >= 0; i--) {
                const m = this.bullets[i];
                if (!m._mine || m._intercepted || m.life <= 0) continue;
                if (m._chaining) continue;                 // already caught this pass
                const dx = m.x - seed.x, dy = m.y - seed.y;
                if (dx * dx + dy * dy > r * r) continue;    // out of blast reach
                // Catch it: propagate punt-ownership so the chain matches the seed.
                m._chaining = true;
                if (seed.vsEnemies) m._minePunt = true;
                particles.floatingText(m.x, m.y - 6, 'CHAIN', '#ffd060', 22, -0.4, 1);
                m._detonateMine(level);
                // R641: rising cascade pop — each link pitches up off `detonated`
                // so a packed cluster reads as a building "bup-bup-BUP" ripple. They all
                // go off in this tick, and the mixer would drop every one but the first.
                this._pops.push({ wait: 3 * detonated + 3, x: m.x, link: detonated });
                this.bullets.splice(i, 1);
                detonated++;
                // This link seeds the next ring of the cascade.
                seeds.push({ x: m.x, y: m.y, r: m._mineChainR || r, vsEnemies: seed.vsEnemies });
            }
        }
        return detonated;
    }

    // For what would rattle on without a pause: true at most once in so many ticks.
    _mayHear(what, ticks) {
        if (this._ticks < this._quiet[what]) return false;
        this._quiet[what] = this._ticks + ticks;
        return true;
    }

    // A shot that does nothing rings off the steel. Fire does not ring.
    _blocked(b) {
        if (b.weapon !== 'FLAME' && this._mayHear('plate', 5)) sfxFrom('ricochet', b.x);
    }

    // A shot has ended in the scenery, or on him. What bursts is always heard, a round only
    // now and then, and not where he cries out himself.
    _landed(b, onHim = false) {
        const [name, gain] = LANDS[b._bonziShot || b._spindlerShot || b._art] || ['bulletWall', 0.4];
        if (name && (gain > 0.5 || !onHim && this._mayHear('wall', 9))) sfxFrom(name, b.x, gain);
    }

    // A shot that has only just missed him, once for each. What lies there, is stuck or
    // flies back does not pass him.
    _whizz(b, player) {
        const away = (b.x - player.x - player.w / 2) * b.vx + (b.y - player.y - player.h / 2) * b.vy;
        if (away <= 0 || b.stuck || b._parried || b._whizzHeard || !this._mayHear('whizz', 9)) return;
        b._whizzHeard = true;
        sfxFrom('whizz', b.x);
    }

    // Pounce target scan — while the player is hidden (grass/water/cover),
    // find the nearest activated enemy within 72px and stash it as
    // player._pounceTarget. Player tick consumes it on `special` press.
    // Bosses excluded — too cheesy.
    _scanPounce(player) {
        const isHidden = player.grassHidden || player.waterHidden || player.state === 'cover';
        if (!isHidden) { player._pounceTarget = null; return; }
        // Two-pass scan: prefer fresh (non-stunned) enemies. Only fall
        // back to a stunned enemy if no fresh ones are in range.
        const MAX_D2 = 72 * 72;
        const px = player.x + player.w / 2;
        const py = player.y + player.h / 2;
        let bestFresh = null, bestFreshD = MAX_D2;
        let bestStunned = null, bestStunnedD = MAX_D2;
        for (const e of this.enemies) {
            if (!e.alive || !e.activated) continue;
            if (e.behavior === 'boss') continue;
            const dx = (e.x + e.w / 2) - px;
            const dy = (e.y + e.h / 2) - py;
            const d2 = dx * dx + dy * dy;
            if ((e._stunTimer || 0) > 0) {
                if (d2 < bestStunnedD) { bestStunnedD = d2; bestStunned = e; }
            } else {
                if (d2 < bestFreshD) { bestFreshD = d2; bestFresh = e; }
            }
        }
        player._pounceTarget = bestFresh || bestStunned;
    }

    // R698: everything one enemy does to/with ONE player in a tick — dash
    // melee, contact damage, bonzi charge, player-bullet hits. Extracted
    // verbatim from the update() enemy loop so duo co-op can run it once per
    // live player. No `level` refs and no enemy-loop control flow inside, so
    // the cut is behavior-preserving for single player.
    _enemyPlayerInteractions(e, player) {
        if (!e.alive) return;
        // Dash-attack melee: knife slash hits any enemy the player intersects during the dash.
        // Each enemy can only be hit once per dash via dashAtkHits set.
        if (player.state === STATE.DASH_ATTACK && e.intersects(player)) {
            if (!player.dashAtkHits.has(e)) {
                player.dashAtkHits.add(e);
                const killed = e.hurt(3, player.facing, { knockBack: 1.8, sound: 'knifeHit' });
                particles.hitBurst?.(e.x + e.w / 2, e.y + e.h / 2, '#ffe070');
                player.dmgDealt['MELEE'] = (player.dmgDealt['MELEE'] || 0) + 3;
                if (killed) {
                    player._creditKill(e, 150);
                    player.requestShake = Math.max(player.requestShake || 0, 2.5);
                }
            }
        }
        if (!e.alive) return;
        // Contact damage. I-frames cover the start of a knife dash; _dashGuards
        // covers the rest of it for the enemy he cut.
        if (player.iFrames === 0 && e.intersects(player) && !player._chainsawGuards?.(e)
            && !player._dashGuards?.(e)) {
            player.hurt(e.contactDmg, e.x < player.x ? 1 : -1, e.x + e.w / 2, e.y + e.h / 2);
            // R220: mockHit bark — boss-only, 90f cooldown. If this
            // is a boss and they have a mockHit pool, float a random
            // taunt line over them. Rotates rather than randomizes
            // so the player hears every line over a long fight.
            if (e.behavior === 'boss' && BOSS_TEMPLATES[e.kind]?.barks?.mockHit
                && (e._mockBarkCD || 0) <= 0) {
                const lines = BOSS_TEMPLATES[e.kind].barks.mockHit;
                const idx = (e._mockBarkIndex = ((e._mockBarkIndex || 0) + 1)) % lines.length;
                particles.shout(e, 9, callHim(lines[idx], hero()), '#ff8060', 70, -0.35);
                e._mockBarkCD = 90;
            }
            // Training/godMode soft-separate: hurt() short-circuited, but
            // the bodies are still overlapping. Without a push, the player
            // appears "stuck" against the dummy. Nudge the player away so
            // contact resolves visually each frame.
            if (player.godMode && e.intersects(player)) {
                const dir = (e.x + e.w / 2) < (player.x + player.w / 2) ? 1 : -1;
                player.x += dir * 1.2;
            }
        }

        // R568e: Bonzi's shoulder-charge (= slide for him) does contact
        // damage with i-frames, replacing Clippy's purely-defensive slide.
        // CRYING TANTRUM (hp <= 2) doubles the damage.
        if (player.character === 'bonzi'
            && (player.state === STATE.SLIDE || player.state === STATE.ROLL)
            && e.intersects(player)) {
            if (!player._chargeHits) player._chargeHits = new Set();
            if (!player._chargeHits.has(e)) {
                player._chargeHits.add(e);
                const baseDmg = 3;
                const dmg = player._tantrum ? baseDmg * 2 : baseDmg;
                const knockDir = (e.x + e.w / 2) < (player.x + player.w / 2) ? -1 : 1;
                const killed = e.hurt(dmg, knockDir, { knockBack: 2.0, sound: 'kick' });
                if (player._tantrum) {
                    particles.floatingText(
                        e.x + e.w / 2, e.y - 6, 'RAGE!', '#ff5050', 30, -0.5, 1
                    );
                }
                if (killed) player._creditKill(e, 150);
            }
        }

        if (!e.alive) return;
        // Player bullets vs enemy
        const hurt = e.hurtBox();
        for (let bi = player.bullets.length - 1; bi >= 0; bi--) {
            const b = player.bullets[bi];
            if (b.stuck || b._decorative) continue; // Visual remnants cannot hit or be reflected.
            if (b.piercing && b.hits.has(e)) continue;
            // R325: shielder front-shield deflection. Front of the
            // enemy = facing direction; a 12x16 shield in front blocks
            // bullets while shieldUp is true. Bullets bounce off with
            // a spark; deal no damage. Player must time the shield-down
            // window or flank from behind.
            if (e.behavior === 'shielded_walk' && e.shieldUp) {
                const sW = e.tpl.shieldW || 12;
                const sH = e.tpl.shieldH || 16;
                const sX = e.facing > 0 ? (e.x + e.w) : (e.x - sW);
                const sY = e.y + 2;
                if (b.x > sX && b.x < sX + sW && b.y > sY && b.y < sY + sH) {
                    // Deflect: reverse bullet, mark deflected so it
                    // doesn't damage same enemy again immediately.
                    particles.hitSpark(b.x, b.y, '#a0a0c0');
                    this._blocked(b);
                    b.vx = -b.vx * 0.7;
                    b.vy = (Math.random() - 0.5) * 1.2;
                    b.damage = 0;  // deflected bullets become harmless
                    player.bullets.splice(bi, 1);
                    continue;
                }
            }
            if (b.x > hurt.x && b.x < hurt.x + hurt.w && b.y > hurt.y && b.y < hurt.y + hurt.h) {
                // Mini-boss parry: if guardActive, deflect this bullet back
                // toward the player instead of taking damage. Move it from
                // player.bullets → this.bullets (enemy bullet list) so it
                // can damage the player on contact.
                // Mini-boss parry: cap at 2 reflections per guard window.
                // Without the cap, holding shoot into a parry-active boss
                // turns every bullet into incoming fire and the player
                // can't escape the loop. Past the cap, bullets just pass
                // through and damage the boss normally — the player gets
                // rewarded for keeping pressure on instead of being
                // punished by their own fire.
                if (e.isMini && e._guardActive && !b._enemyParried) {
                    e._parryCount = (e._parryCount || 0) + 1;
                    if (e._parryCount <= 2) {
                        // Player bullets are plain objects with no
                        // .update() method. The enemy bullet update loop
                        // (line ~1533) calls b.update(level) every frame,
                        // so pushing a player bullet directly crashes the
                        // tick with "b.update is not a function" — bug
                        // shipped since the parry mechanic landed in
                        // task #233. Wrap into a real Bullet so the enemy
                        // bullet pipeline can handle it.
                        const reflected = new Bullet(b.x, b.y, -b.vx, -b.vy, b.damage ?? 1);
                        reflected.color = '#80e0ff';
                        reflected._enemyParried = true;
                        player.bullets.splice(bi, 1);
                        this.bullets.push(reflected);
                        particles.hitSpark(b.x, b.y, '#80e0ff');
                        particles.floatingText(e.x + e.w / 2, e.y - 4, 'PARRY', '#80e0ff', 36, -0.4, 1);
                        this._blocked(b);
                        continue;
                    }
                    // Past the cap: bullet passes through, damages the
                    // boss as normal (falls through to the regular hit
                    // path below). Reset parry-cap on next guard cycle.
                }
                // Weapon-specific impact opts: knockback / burn DOT
                const opts = {};
                if (b.weapon === 'SPREAD') opts.knockBack = 1.4;
                if (b.weapon === 'THUNDER') opts.knockBack = 2.0;
                if (b.weapon === 'FLAME')  { opts.burn = 90; opts.burnDPS = 0.08; opts.burnBy = player; opts.sound = ''; }
                const knockDir = b.vx > 0 ? 1 : (b.vx < 0 ? -1 : (e.x < player.x ? 1 : -1));
                // R627: pass the shot's travel direction so directional
                // weak points (turret blind side) can read it in hurt().
                opts.fromDir = knockDir;
                // Stun-bonus: follow-up hits on a pounce-stunned target
                // deal 1.5x damage. Yellow "STUN+" float telegraphs the
                // reward so the pounce→shoot loop has clear payoff.
                const stunned = (e._stunTimer || 0) > 0;
                const dmg = stunned ? b.damage * 1.5 : b.damage;
                if (stunned) {
                    particles.floatingText(
                        e.x + e.w / 2, e.y - 6,
                        'STUN+', '#ffe070', 30, -0.5, 1
                    );
                }
                const killed = e.hurt(dmg, knockDir, opts);
                player.onBulletHit(b, e, killed);
                if (b.homing) b._target = null;
                if (killed) break;
            }
        }
    }

    // Beaten bosses: a body sinks to the floor and fades out, people vanish, and who
    // gets away runs off to the right. The stage clear screen calls this as well,
    // because it opens on the tick the boss is beaten and nothing else moves behind it.
    tickFallen(level) {
        for (let i = bossCorpses.length - 1; i >= 0; i--) {
            const c = bossCorpses[i];
            if (--c.t <= 0) {
                if (c.vanishes) goUp(c.cx, c.groundY);
                bossCorpses.splice(i, 1);
                continue;
            }
            if (c.runs != null && ++c.runs > 10) {
                if (c.runs === 11) sfxFrom('bossRun', c.cx);
                c.cx += Math.min(3, (c.runs - 10) * 0.2);
                // Dust where he comes down.
                if ((c.runs - 10) % STRIDE === LEAP && standsOn(level, c.cx, c.groundY) && sprites.has('dust_1')) particles.spriteBurst(c.cx - 8, c.groundY - 11, 1, 4, 'dust');
                for (let n = 0; n < 4 && level.isSolid(c.cx, c.groundY - 1); n++) c.groundY--;
            }
            if (c.dives != null) {
                c.dives++;
                c.cx += 0.8;
                c.groundY += Math.min(3, 0.6 + c.dives * 0.04);
            }
            // A small thing half over an edge drops off it.
            const held = (side) => standsOn(level, c.cx + side * (c.wide || 0), c.groundY);
            for (let n = 0; n < 3 && c.falls && !(held(-1) && held(1)); n++) c.groundY++;
        }
    }

    // A fallen one pays its points and leaves the list. That happens a tick after its death.
    // The boss who ends a stage has no such tick: the stage clear buries him, or his points
    // would be lost.
    // `top` is the upper edge of the picture: the number keeps clear of the TARGET DOWN stamp.
    _bury(i, player, top = player._cameraY || 0) {
        const e = this.enemies[i];
        // Covers an external environmental kill without retaining a
        // collision entity; add() ignores an already captured death.
        this.defeats.add(e, sprites);
        this.enemies.splice(i, 1);
        player.score += e.score;
        if (e.behavior === 'boss') particles.floatingText(e.x + e.w / 2, Math.max(e.y - 18, top + 108), '+' + e.score, '#ffe070', 90, -0.4, 2);
    }
    buryFallen(player, top) {
        for (let i = this.enemies.length - 1; i >= 0; i--) if (!this.enemies[i].alive) this._bury(i, player, top);
    }

    update(level, player, partner = null) {
        this.defeats.update();
        particles.updateProjectileImpacts();
        // R698: duo co-op — `partner` is the second live player (null outside
        // duo or while a player is down). Enemy AI chases whichever is nearer;
        // every player-facing interaction (melee, contact, bullets, mines)
        // runs for both. One-shot manager effects (whizz SFX, cull score,
        // punt-flight kill credit) stay anchored to the first arg.
        const duoPls = partner ? [player, partner] : [player];
        this._ticks++;
        ear = player.x + player.w / 2;     // from here on sfxFrom() collects, until the end of this
        if (this._whizzCooldown > 0) this._whizzCooldown--;
        this.tickFallen(level);
        for (const pl of duoPls) this._scanPounce(pl);
        // Tick enemy stun timers
        for (const e of this.enemies) {
            if ((e._stunTimer || 0) > 0) {
                e._stunTimer--;
                // Stunned enemies skip their AI (handled by _stunTimer check in update)
            }
        }
        // Cull off-screen-far enemies optionally (left for now)
        for (let i = this.enemies.length - 1; i >= 0; i--) {
            const e = this.enemies[i];
            if (!e.alive) { this._bury(i, player); continue; }
            // R698: enemy AI targets whichever live player is nearer.
            let target = player;
            if (partner) {
                const ecx = e.x + e.w / 2, ecy = e.y + e.h / 2;
                const d1x = (player.x + player.w / 2) - ecx, d1y = (player.y + player.h / 2) - ecy;
                const d2x = (partner.x + partner.w / 2) - ecx, d2y = (partner.y + partner.h / 2) - ecy;
                if (d2x * d2x + d2y * d2y < d1x * d1x + d1y * d1y) target = partner;
            }
            e.update(level, target);

            // R325: summoner spawn request. The behavior method sets
            // _pendingSummon when it wants the manager to spawn a child.
            // We can't push from inside the iterating for-loop without
            // skewing indices, so accumulate and apply after the loop.
            if (e._pendingSummon) {
                if (!this._summonQueue) this._summonQueue = [];
                this._summonQueue.push(e._pendingSummon);
                e._pendingSummon = null;
            }

            // R698: run the full melee/contact/bullet interaction set against
            // each live player. Bail once the enemy dies mid-pass so the
            // partner doesn't hit a corpse.
            for (const pl of duoPls) {
                if (!e.alive) break;
                this._enemyPlayerInteractions(e, pl);
            }
            // R220: decrement mock-bark cooldown each tick on boss enemies.
            if (e.behavior === 'boss' && (e._mockBarkCD || 0) > 0) e._mockBarkCD--;
        }

        // R325: drain the summoner spawn queue accumulated above. Spawning here
        // (after the iteration) avoids mutating this.enemies mid-loop. Each child
        // is linked back into its summoner's _spawned list so the summonMax cap
        // counts living children — the summoner re-checks .alive each tick.
        if (this._summonQueue && this._summonQueue.length) {
            for (const req of this._summonQueue) {
                const child = this.spawn(req.x, req.y, req.type);
                if (child && req.summoner) {
                    (req.summoner._spawned || (req.summoner._spawned = [])).push(child);
                }
            }
            this._summonQueue.length = 0;
        }

        // R631: player bullets can INTERCEPT a mortar shell in the air. A hit
        // marks the shell _intercepted then detonates it — a harmless mid-air
        // pop with NO ground splash — giving skilled players a hard counter to
        // the mortar's area denial. Shells live in the enemy-bullet array, so
        // this is a separate pass from the player-bullet-vs-enemy loop above.
        for (let si = this.bullets.length - 1; si >= 0; si--) {
            const shell = this.bullets[si];
            if (!shell._mortar || shell._intercepted || shell.life <= 0) continue;
            // Slightly padded box so a fast bullet doesn't tunnel past the 4px shell.
            const sx = shell.x, sy = shell.y, pad = 4;
            for (const pl of duoPls) {
                if (shell._intercepted) break;
                for (let bi = pl.bullets.length - 1; bi >= 0; bi--) {
                    const b = pl.bullets[bi];
                    if (b.stuck || b._decorative) continue;
                    if (b.x > sx - pad && b.x < sx + pad && b.y > sy - pad && b.y < sy + pad) {
                        shell._intercepted = true;
                        shell._detonateMortar(level);      // harmless pop, no splash
                        this.bullets.splice(si, 1);        // shell is spent
                        particles.floatingText(sx, sy - 8, 'INTERCEPT', '#80e0ff', 28, -0.5, 1);
                        pl.onBulletHit?.(b, null, false);
                        // onBulletHit has taken it out already; what sits there now is another one.
                        if (!b.piercing && pl.bullets[bi] === b) pl.bullets.splice(bi, 1);
                        break;
                    }
                }
            }
        }

        // R632/R633: proximity-mine passes. Mines are stationary enemy-bullets
        // (_mine) dropped by the sapper. Two checks, both needing the player ref
        // Bullet.update lacks, so they live here in the manager loop:
        //  (R632) ARMED mines detonate when the player steps inside the trigger
        //         radius — the area-denial payoff.
        //  (R633) a player bullet that hits ANY mine (armed or not) clears it
        //         harmlessly with NO splash — the skill counter (shoot it first).
        // R634: a player kicking through a deployed mine while sliding / rolling
        // / dash-attacking PUNTS it — turning the hazard into a weapon. The mine
        // becomes a live projectile (_minePunt) flying in the player's facing.
        const inPuntState = (pl) => pl.state === STATE.SLIDE
            || pl.state === STATE.ROLL
            || pl.state === STATE.DASH_ATTACK;
        for (let mi = this.bullets.length - 1; mi >= 0; mi--) {
            const mine = this.bullets[mi];
            if (!mine._mine || mine._intercepted || mine.life <= 0) continue;
            // (R635) a PUNTED mine in flight that overlaps an enemy detonates with
            // enemy-damaging shrapnel right there (wall contact is handled in
            // Bullet.update). Checked first so a punt-kill resolves immediately.
            if (mine._minePunt) {
                for (const e of this.enemies) {
                    if (!e.alive) continue;
                    if (mine.x > e.x && mine.x < e.x + e.w
                        && mine.y > e.y && mine.y < e.y + e.h) {
                        const killed = e.hurt(mine.dmg || 1, mine.vx > 0 ? 1 : -1);
                        // R640: credit the punt-kill the way the slide/melee
                        // paths do — synthesize a bullet stand-in so combo,
                        // score, taunt, overcharge, popup and shake all fire.
                        // Chained punt-kills (R636) land in this same loop, so a
                        // mine punted into a packed cluster racks the combo and
                        // the per-kill score ramps automatically.
                        if (killed && player.onBulletHit) {
                            player.onBulletHit(
                                { x: e.x + e.w / 2, y: e.y + e.h / 2, damage: mine.dmg || 1, _punt: true },
                                e, true);
                            particles.floatingText(e.x + e.w / 2, e.y - 16, 'PUNT KILL', '#80e0ff', 36, -0.6, 1);
                        }
                        mine._detonateMine(level);     // enemy-damaging splash
                        this.bullets.splice(mi, 1);
                        // R636: a punted mine seeds an ENEMY-damaging cascade.
                        this._chainDetonateMines(
                            [{ x: mine.x, y: mine.y, r: mine._mineChainR, vsEnemies: true }], level);
                        break;
                    }
                }
                continue;     // punted mines ignore the player-trip / shoot checks
            }
            // (R634) punt check — a player's body crossing a grounded mine.
            let punted = false;
            for (const pl of duoPls) {
                if (inPuntState(pl)
                    && mine.x > pl.x - 4 && mine.x < pl.x + pl.w + 4
                    && mine.y > pl.y - 2 && mine.y < pl.y + pl.h + 4) {
                    mine._minePunt = true;
                    mine._parried = true;               // ownership flipped — can't hit player
                    mine._mineSettled = false;          // it's airborne again
                    mine.vx = (pl.facing || 1) * 3.2;
                    mine.vy = -1.4;                     // slight pop off the ground
                    mine._gravity = 0.16;
                    mine.life = 90;                     // travel budget before fizzle
                    mine.color = '#80e0ff';
                    particles.floatingText(mine.x, mine.y - 8, 'PUNT!', '#80e0ff', 26, -0.6, 1);
                    sfxFrom('minePunt', mine.x);     // R641: metallic kick-clang, not a UI blip
                    punted = true;
                    break;
                }
            }
            if (punted) continue;
            // (R633) shootable — check player bullets first so a well-aimed shot
            // always beats the proximity trip on the same frame.
            let shot = false;
            for (const pl of duoPls) {
                for (let bi = pl.bullets.length - 1; bi >= 0; bi--) {
                    const b = pl.bullets[bi];
                    if (b.stuck || b._decorative) continue;
                    const pad = 5;
                    if (b.x > mine.x - pad && b.x < mine.x + pad
                        && b.y > mine.y - pad && b.y < mine.y + pad) {
                        mine._intercepted = true;
                        mine._detonateMine(level);     // harmless pop, no splash
                        this.bullets.splice(mi, 1);
                        particles.floatingText(mine.x, mine.y - 8, 'CLEAR', '#80e0ff', 26, -0.5, 1);
                        pl.onBulletHit?.(b, null, false);
                        if (!b.piercing && pl.bullets[bi] === b) pl.bullets.splice(bi, 1);
                        shot = true;
                        break;
                    }
                }
                if (shot) break;
            }
            if (shot) continue;
            // (R632) proximity trip — only once ARMED. Either player trips it.
            if (mine._mineArm <= 0) {
                const r = mine._mineTrigger || 18;
                for (const pl of duoPls) {
                    const pcx = pl.x + pl.w / 2;
                    const pcy = pl.y + pl.h / 2;
                    const ddx = pcx - mine.x, ddy = pcy - mine.y;
                    if (ddx * ddx + ddy * ddy <= r * r) {
                        mine._detonateMine(level);     // full shrapnel splash
                        this.bullets.splice(mi, 1);
                        // R636: a proximity trip seeds a player-damaging cascade —
                        // packed sapper clusters ripple, raising the area-denial cost.
                        this._chainDetonateMines(
                            [{ x: mine.x, y: mine.y, r: mine._mineChainR, vsEnemies: false }], level);
                        break;
                    }
                }
            }
        }

        // Enemy bullets
        if (this._whizzCooldown > 0) this._whizzCooldown--;
        for (let i = this.bullets.length - 1; i >= 0; i--) {
            const b = this.bullets[i], flew = !b.stuck;
            b.update(level);
            if (flew && b.stuck) this._landed(b);
            // R636: a punted mine that wall/floor-detonated inside Bullet.update
            // leaves a _chainSeed — touch off the surrounding cluster here, where
            // we have the bullet array, before the dead mine is spliced out.
            if (b._chainSeed) { this._chainDetonateMines([b._chainSeed], level); b._chainSeed = null; }
            if (b.life <= 0) { this.bullets.splice(i, 1); continue; }
            // R481: "whizz" SFX when bullet passes within ~16px of player
            // without hitting. Track min distance per bullet so we only fire
            // once at closest approach. Cooldown caps the SFX to one per 18f
            // so a dense barrage doesn't spam.
            if (!b._whizzPlayed && this._whizzCooldown <= 0) {
                const pdx = (b.x) - (player.x + player.w / 2);
                const pdy = (b.y) - (player.y + player.h / 2);
                const d2 = pdx * pdx + pdy * pdy;
                if (b._prevD2 != null && d2 > b._prevD2 && b._prevD2 < 16 * 16) {
                    // d2 is now INCREASING after a near-miss → fire whizz
                    this._whizz(b, player);
                    this._whizzCooldown = 18;
                    b._whizzPlayed = true;
                }
                b._prevD2 = d2;
            }
            // Parried bullets check enemy hitboxes — a parried shot now
            // damages the side that fired it (or any enemy in its path).
            if (b._parried && !b.stuck) {
                let consumed = false;
                for (const e of this.enemies) {
                    if (!e.alive) continue;
                    if (b.x > e.x && b.x < e.x + e.w && b.y > e.y && b.y < e.y + e.h) {
                        const killed = e.hurt(b.dmg, b.vx > 0 ? 1 : -1);
                        // R640: parried/punt-shrapnel kills feed the combo too —
                        // a punted-mine cascade (R635/R636) sprays enemy-damaging
                        // shrapnel through this lane, so its kills should credit
                        // the player like any other kill (combo, score, popup).
                        if (killed && player.onBulletHit) {
                            player.onBulletHit(
                                { x: e.x + e.w / 2, y: e.y + e.h / 2, damage: b.dmg, _punt: true },
                                e, true);
                        }
                        if (!b._paintedImpact?.('enemy')) particles.hitSpark(b.x, b.y, '#ffffff');
                        this.bullets.splice(i, 1);
                        consumed = true;
                        break;
                    }
                }
                if (consumed) continue;
            }
            // R698: resolve the hit against each live player — first one it
            // connects with consumes (or parries) the bullet.
            let outcome = null;    // 'consumed' | 'parried'
            for (const pl of duoPls) {
                // Ducked-in-water, inside tall grass / hide spot, OR actively
                // crouched/prone/sliding: shrink the hittable region to the lower
                // body only so bullets at chest/head pass over you. Lets the
                // player actively duck shots, not just hide passively.
                const ducked = pl.waterHidden || pl.grassHidden
                    || pl.state === STATE.CROUCH
                    || pl.state === STATE.PRONE
                    || pl.state === STATE.SLIDE
                    || pl.state === STATE.ROLL;
                const hitTop = ducked ? pl.y + pl.h - 4 : pl.y;
                const inHitBox = !b.stuck && !b._parried
                    && b.x > pl.x && b.x < pl.x + pl.w
                    && b.y > hitTop && b.y < pl.y + pl.h;
                if (!inHitBox) continue;
                // Cover-chip: when the player is in STATE.COVER and a bullet
                // would have hit, drain cover HP instead of damaging Clippy.
                // Spark out front to show the cover taking the hit. Bullet
                // is consumed.
                if (pl.state === STATE.COVER) {
                    pl.coverHp = (pl.coverHp || 0) - 1;
                    sfxFrom('bulletWall', b.x);     // five of these and he is thrown out
                    if (!b._paintedImpact?.('cover')) particles.hitSpark(b.x, b.y, '#a08070');
                    this.bullets.splice(i, 1);
                    outcome = 'consumed';
                    break;
                }
                // KNIFE PARRY: during DASH_ATTACK the knife deflects incoming
                // enemy bullets — vector mirrored back at the firing direction,
                // ownership flipped so it now damages enemies. Reward for
                // perfectly-timed dash-attacks into a barrage. Skill expression.
                if (pl.state === STATE.DASH_ATTACK) {
                    sfxFrom('parry', b.x);
                    b._paintedImpact?.('parry', false);
                    // Reflect: keep magnitude, flip toward where the bullet came from
                    b.vx = -b.vx * 1.2;
                    b.vy = -b.vy * 1.2;
                    b.color = '#ffffff';
                    b._parried = true;       // Marks for player-bullet collision check
                    b.dmg = (b.dmg || 1) * 1.5;
                    // Keep the distinct white reflection confirmation; family
                    // impact art alone also appears on destructive contacts.
                    particles.hitSpark(b.x, b.y, '#ffffff');
                    // Brief slow-mo beat to sell the moment.
                    if (pl.requestHitPause) pl.requestHitPause = Math.max(pl.requestHitPause, 3);
                    outcome = 'parried';
                    break;
                }
                if (pl.iFrames === 0) {
                    // Bullet-impact spark at the strike point. The blood splatter
                    // inside hurt() fires too, but the small spark sells where
                    // the projectile actually struck (often offset from sprite
                    // center where blood originates).
                    if (!b._paintedImpact?.(pl.shieldActive && pl.shieldCharge > 0 ? 'shield' : 'player')) {
                        particles.hitSpark(b.x, b.y, b.color || '#ff8050');
                    }
                    pl.hurt(b.dmg, b.vx > 0 ? -1 : 1, b.x, b.y);
                    this._landed(b, true);
                    this.bullets.splice(i, 1);
                    outcome = 'consumed';
                    break;
                }
            }
            if (outcome) continue;
            // Whizz-by: bullet passed within 18×8px of the player without
            // hitting — play a single soft "whoosh" the first time per bullet
            // to telegraph the near-miss. Bullet-level flag prevents re-trigger
            // as it recedes; manager-level cooldown caps overlap in dense
            // barrages (one whizz at most every 8 frames).
            if (!b._whizzed && this._whizzCooldown <= 0) {
                const dx = (b.x) - (player.x + player.w / 2);
                const dy = (b.y) - (player.y + player.h / 2);
                if (Math.abs(dx) < 18 && Math.abs(dy) < 8) {
                    b._whizzed = true;
                    this._whizzCooldown = 8;
                    this._whizz(b, player);     // or a moment later, above, if it is still coming
                    // Visual whizz: 4 white streak particles aligned with the
                    // bullet's velocity. Short-lived, no gravity — reads as a
                    // motion blur where the bullet just passed.
                    const sp = Math.hypot(b.vx, b.vy) || 1;
                    const ux = b.vx / sp, uy = b.vy / sp;
                    for (let i = 0; i < 4; i++) {
                        const j = (Math.random() - 0.5) * 0.4;
                        particles.spawn(
                            b.x - ux * (i + 1) * 2,
                            b.y - uy * (i + 1) * 2,
                            ux * 0.8 + j, uy * 0.8 + j,
                            8 - i, '#ffffff', 1, 0
                        );
                    }
                }
            }
        }

        // Homing target assignment
        for (const pl of duoPls) {
            for (const b of pl.bullets) {
                if (b.homing && !b._target) {
                    let bestD = Infinity, best = null;
                    for (const e of this.enemies) {
                        if (!e.alive) continue;
                        const d = Math.hypot(e.x - b.x, e.y - b.y);
                        if (d < bestD) { bestD = d; best = e; }
                    }
                    b._target = best;
                }
            }
        }

        this._pops = this._pops.filter((pop) => {
            if (pop.wait-- > 0) return true;
            sfxFrom('mineChainPop', pop.x, 1, pop.link);
            return false;
        });
        for (const [name, from] of asked) audio.sfxFrom(name, ...from);
        asked.clear();
        ear = null;
    }

    // Does this one pass in front of a hiding spot it is in? The paintings are solid (the
    // blades of grass before them had gaps), so whoever is no taller than they are would
    // be out of sight in there. Tall ones still look out over the top.
    _passesInFront(e, level) {
        if (!level || e instanceof Boss) return false;
        const box = e.hurtBox(), feet = e.y + e.h;
        return box.h < 34 && [box.x - 4, box.x + box.w / 2, box.x + box.w + 4]
            .some((x) => level.isGrass(x, feet - 4) || level.isGrass(x, feet + 12));
    }

    // They come once the front halves of the hiding spots are drawn, with their wrecks, armed
    // mines and shots. Nothing may strike the player from in there unseen.
    drawInFront(ctx, camera, level) {
        this.defeats.draw(ctx, camera, sprites, options.get('reducedMotion'), true);
        for (const e of this.enemies) if (e._inFront) { e._later = false; e.draw(ctx, camera); }
        for (const b of this.bullets) if (level.isGrass(b.x, b.y - 4) || level.isGrass(b.x, b.y + 12)) b.draw(ctx, camera);
    }

    draw(ctx, camera, level = null) {
        audio.look(camera.viewX);     // for sfxFrom(): the stages say so every tick, the practice arena does not
        for (const e of this.enemies) e._later = e._inFront = this._passesInFront(e, level);
        // R662: boss corpses render under live enemies, fading over the
        // last 45 frames.
        const calm = options.get('reducedMotion');
        for (const c of bossCorpses) {
            const dims = getSpriteDims(c.key);
            // A runner's stride: up with his legs apart, down while they pass each other.
            const step = c.runs > 10 ? (c.runs - 10) % STRIDE : 0;
            const hop = step < LEAP && !calm ? Math.sin(step / LEAP * Math.PI) * 5 : 0;
            const shake = c.vanishes && !calm ? (c.t >> 1 & 1) * 2 - 1 : 0;
            const dx = Math.round(c.cx - dims.w / 2 - camera.viewX) + shake;
            const dy = Math.round(c.groundY - dims.h - camera.viewY - hop);
            ctx.save();
            ctx.globalAlpha = c.vanishes ? 1 : Math.min(1, c.t / 45);
            if (c.dives != null) {
                ctx.translate(dx + dims.w / 2, dy + dims.h / 2);
                ctx.rotate(Math.min(1, c.dives / 50) * Math.PI / 10);
                sprites.draw(ctx, c.key, -dims.w / 2, -dims.h / 2);
                for (const [right, up] of BURNS.HELICOPTER) {
                    const flame = `ambient_fire_${1 + (Math.floor(c.dives / 6) + (up & 3)) % 4}`;
                    sprites.draw(ctx, flame, right - sprites.width(flame) / 2, dims.h / 2 - up - sprites.height(flame));
                }
            } else sprites.draw(ctx, step >= LEAP && c.passing || c.key, dx, dy, c.flipH);
            // The light he goes up in takes hold of him first.
            if (c.vanishes && c.t < 12) {
                ctx.globalAlpha = 1 - c.t / 12;
                sprites.drawSilhouette(ctx, c.key, '#ffffff', dx, dy, c.flipH);
            }
            ctx.restore();
        }
        this.defeats.draw(ctx, camera, sprites, calm);
        for (const e of this.enemies) if (e.alive) e.draw(ctx, camera);
        this._drawLostBubbles(ctx);
        for (const b of this.bullets) b.draw(ctx, camera);
    }

    // What enemies think when they lose sight of him, over all of them. Only of those
    // in the picture, and two at a time: who began first is heard out. One that would
    // cover the other's words sits a line higher.
    _drawLostBubbles(ctx) {
        const placed = [], said = [];
        for (const e of this.enemies) {
            const b = e._lostBubble;
            if (!b?.seen) continue;         // not drawn this frame
            b.seen = false;
            if (b.x >= 0 && b.x <= GAME.W && b.feet > 30 && b.y < GAME.H - 14) said.push(b);
        }
        for (const b of said.sort((p, q) => p.life - q.life)) {
            if (placed.length === 2) break;
            const w = Math.max(24, b.text.length * 6 + 7);
            // Left of Clippy's face while that is up: the HUD goes over everything here.
            const face = this.dangerFace;
            const across = (y) => {
                const right = face && y < face.y + face.h + 1 && y + 14 > face.y ? face.x - 1 : GAME.W - 3;
                return Math.round(Math.max(3, Math.min(right - w, b.x - w / 2)));
            };
            let y = Math.max(31, Math.round(b.y) - 20), x = across(y);
            while (placed.some((o) => Math.abs(o.y - y) < 12 && x < o.x + o.w + 1 && o.x < x + w + 1)) x = across(y -= 12);
            if (y < 31) continue;
            placed.push({ x, y, w });
            // The tail points at him even when the bubble had to move inwards.
            const tail = Math.max(x + 3, Math.min(x + w - 5, Math.round(b.x) - 1));
            ctx.save();
            ctx.globalAlpha = Math.min(1, b.life / 30);
            ctx.fillStyle = '#1a0820';
            ctx.fillRect(x + 1, y, w - 2, 11);
            ctx.fillRect(x, y + 1, w, 9);
            ctx.fillRect(tail - 1, y + 11, 4, 1);
            ctx.fillRect(tail, y + 12, 2, 1);
            ctx.fillStyle = '#f2f0f4';
            ctx.fillRect(x + 1, y + 1, w - 2, 9);
            ctx.fillRect(tail, y + 10, 2, 2);
            drawText(ctx, b.text, x + w / 2, y + 2, '#1a0820', 1, 'center');
            ctx.restore();
        }
    }

    activeBoss() {
        // Mini-bosses spawn at the halfway point but should NOT register as "the" boss —
        // stage-clear logic keys off this returning null after the real boss dies.
        return this.enemies.find(e => e instanceof Boss && e.alive && !e.isMini);
    }
    activeMiniBoss() {
        return this.enemies.find(e => e instanceof Boss && e.alive && e.isMini);
    }
}
