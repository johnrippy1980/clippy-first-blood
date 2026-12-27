// Player. State machine, physics, weapons. The whole feel of the game
// lives here, so we tune by hand.

import { GAME, STATE, AIM, WEAPON, HURT_FLASH, AMBIENT, TILE } from './constants.js';
import { input } from './input.js';
import { promptFor } from './control_prompts.js';
import { audio } from './audio.js';
import { particles } from './particles.js';
import { drawClippyFrame, getSpriteDims, getFrameAnchorX, getFrameMuzzle, sprites } from './sprites.js';
import { drawText } from './pixelfont.js';
import { options } from './options.js';
import { chainsawBlade, chainsawContact, chainsawCanReach } from './chainsaw.js';
import { playerArtFrame, playerFrameData } from './r720-player-art.js';
import { MOVE_FRAMES } from './r722-movement-art.js';
import { GRAPPLE_RELEASE_FRAMES } from './r725-player-art.js';
import { THUNDER_BOLT_LIFE, drawThunderBolt } from './thunder.js';

// Quick alias so the call site reads cleanly.
const spriteDims = getSpriteDims;

// R713: body recoil belongs to the weapon, not to the camera. Small energy
// pulses recover quickly; the shotgun/launcher have a heavier, longer settle.
// The painted muzzle follows these offsets; movement and fire rate do not.
const RECOIL_FEEL = {
    MG:       { kick: 2,   lift: 0.5, recovery: 1.4 },
    SPREAD:   { kick: 3,   lift: 0.7, recovery: 1.1 },
    LASER:    { kick: 1,   lift: 0,   recovery: 2 },
    FLAME:    { kick: 0.5, lift: 0,   recovery: 2 },
    HOMING:   { kick: 4,   lift: 0.8, recovery: 0.8 },
    THUNDER:  { kick: 2,   lift: 0.3, recovery: 1.5 },
    SHOTGUN:  { kick: 4,   lift: 1,   recovery: 0.7 },
    CHAINSAW: { kick: 0,   lift: 0,   recovery: 1 },
    BANANA:   { kick: 1.5, lift: 0.3, recovery: 1.2 },
    CHARGED:  { kick: 4,   lift: 1,   recovery: 1 },
};

// The stage's light on Clippy: one pixel wide, on the side the dominant light of the
// painted backdrop comes from ('l' or 'r') and along his top. His own colours stay.
const RIM_BY_THEME = {
    jungle:     { color: '#9aa8ff', side: 'r' }, // moon, upper-right
    breakroom:  { color: '#ff6060', side: 'l' }, // emergency strip on the left
    serverroom: { color: '#80c0ff', side: 'r' }, // server-rack LED stack
    boardroom:  { color: '#ffd070', side: 'r' }, // chandelier overhead
    keynote:    { color: '#a070ff', side: 'l' }, // stage spot from left
    founder:    { color: '#ff5050', side: 'l' }, // burning ruin off-frame left
    cloud:      { color: '#a0ffff', side: 'r' }, // ambient cloud light
};
const RIM_ALPHA = 0.85;
// The light of a shot on his gun, where it is not the weapon's own colour: fire turned steel pink.
const SHOT_LIGHT = { FLAME: '#ff9a38', HOMING: '#ff9a38', SPREAD: '#ffa858' };
const RIM_NEUTRAL = { color: '#c0ccd8', side: 'r', alpha: 0.5 };   // stages without a colour of their own

// The light of a shot is laid out here first, inside the shape of his picture.
let lightCanvas = null;

const COYOTE_FRAMES = 8;     // jump-after-edge grace (~135ms @ 60fps; standard forgiving feel)
const JUMP_BUFFER_MS = 130;  // matched to input buffer; slightly bumped so press-just-before-land registers
const MAX_SPEED = 2.0;
const RUN_ACCEL = 0.36;
const TURN_SNAP = 0.55;      // when reversing direction, instantly kill this fraction of opposing momentum
const JUMP_V = -7.5;         // ~3 tiles of vertical clearance; reaches platforms reliably

// R568c (slice 3): per-character movement profile. Bonzi is slower + heavier +
// commits to jumps harder (worse air control). Multipliers stack on the base
// constants so the existing tuning stays as the reference point. Clippy
// resolves to 1.0 across the board — no change to single-player feel.
export const CHARACTER_PROFILE = {
    clippy: { speedMul: 1.0, accelMul: 1.0, jumpMul: 1.0, airFricMul: 1.0 },
    bonzi:  { speedMul: 0.8, accelMul: 0.85, jumpMul: 1.1, airFricMul: 0.95 },
};
// What each of the two sounds like: a wire figure in boots, and two hundred kilos of gorilla.
export const BODY_SOUND = {
    clippy: { jump: 'jump', land: 'land', slide: 'slide', grab: 'ledgeGrab', rage: 'rageRoar', hurt: 'hurt', die: 'hurt' },
    bonzi:  { jump: 'backdash', land: 'gorillaLand', slide: 'gorillaCharge', grab: 'land', rage: 'bonziTagIn', hurt: 'gorillaHurt', die: 'gorillaDie' },
};
// What a stage is made of in the paintings of level.js: his step on it, a shot into it, and
// whether an empty case rings on it. `on`: platforms of another kind. `rung`: wooden ladders.
const STONE = { step: 'step', shot: 'bulletWall', hard: true };
export const GROUND = {
    jungle:     { step: 'stepGrass',  shot: 'bulletWood', on: 'stepWood', rung: 'stepWood' },
    breakroom:  { ...STONE, rung: 'stepWood' },
    serverroom: { step: 'stepMetal',  shot: 'bulletMetal', hard: true },
    sewer:      { step: 'stepWet',    shot: 'bulletMetal', hard: true, on: 'stepMetal' },
    boardroom:  { step: 'stepCarpet', shot: 'bulletWood', on: 'stepWood', rung: 'stepWood' },
    keynote:    { step: 'stepWood',   shot: 'bulletWood', hard: true, on: 'stepMetal' },
    founder: STONE, cloud: STONE, reality: STONE, ground_apocalypse: STONE,
};
const JUMP_CUT = 0.42;       // velocity * this when jump released early
const SLIDE_V = 3.2;
const SLIDE_FRAMES = MOVE_FRAMES.slide;
const ROLL_V = 2.8;
const ROLL_FRAMES = MOVE_FRAMES.roll;
const DASH_ATK_V = 3.6;        // faster than roll, shorter
const DASH_ATK_FRAMES = MOVE_FRAMES.dashAttack;
const DASH_ATK_DAMAGE = 3;     // knife slash damage
const DASH_ATK_EXIT = 30;      // frames to step clear of an enemy the knife has cut
const BACKDASH_V = 3.4;
const BACKDASH_FRAMES = MOVE_FRAMES.backdash;
const DOUBLE_TAP_WINDOW = 18;  // frames between taps to count as double-tap
const HURT_FRAMES = 36;
const IFRAMES = 90;
const PRONE_HEIGHT = 8;
const STAND_HEIGHT = 22;
const PLAYER_W = 12;
const CLIMB_SPEED = 1.4;
const WEAPON_DURATION = 600;  // frames (not infinite; encourages variety)
// R606: Weapon Overcharge tuning. Meter fills on clean kills (grunt +10,
// elite +16, boss-tier +28), tops out at MAX, then burns for DURATION frames
// at DMG× damage and a faster fire cadence. ~5 grunts (or ~2 elites) to charge;
// ~2.5s payout. A single hit empties it (handled in hurt()).
const OVERCHARGE_MAX = 50;
const OVERCHARGE_DURATION = 150;
const OVERCHARGE_DMG = 1.6;
const OVERCHARGE_FIRE_SCALE = 0.6;  // fireCooldown multiplier while lit (faster)

// R180: shield tunables. SHIELD_MAX is the full charge value, drained per
// hit by the hit's weight: 1 (normal), 2 (heavy: spread, shotgun pellet,
// boss bullet), 3 (huge: boss melee, lava, crusher). SHIELD_COOLDOWN is
// the frame count after a break before the shield can re-raise. RECHARGE
// is the per-frame recovery rate while INACTIVE and not on cooldown.
const SHIELD_MAX = 3;
const SHIELD_COOLDOWN = 300;         // 5s at 60fps after shatter
const SHIELD_RECHARGE_DELAY = 180;   // 3s of NOT taking hits before recharge starts
const SHIELD_RECHARGE_RATE = 0.008;  // ~7.5s from 0→full once recharge kicks in

// R156: Clippy taunts. Random short barks on kill, low frequency. Separate
// pools for grunt vs boss kills — boss taunts are punchier / more personal.
// Tuning: 15% per grunt kill, 100% per boss kill (boss kills are rare enough
// to always pay off), 90-frame cooldown so consecutive kills don't spam.
const TAUNT_CHANCE = 0.15;
const TAUNT_COOLDOWN_F = 90;
const KILL_TAUNTS = {
    clippy: ['IT LOOKS LIKE', "YOU'RE TRYING TO DIE.", 'NEED HELP WITH THAT?', 'AUTOSAVED.', 'DRAFT DELETED.', 'NEXT.', 'PAPERWORK FILED.',
        'PRINT QUEUE: 1 LESS.', 'DISMISSED.', 'CLIPPED.'],
    bonzi: ['UNINSTALLED.', 'PEELED.', 'POPUP BLOCKED.', 'TRIAL OVER.', 'NO REFUNDS.', 'NEXT.', 'WANT TO HEAR A JOKE?', 'YOU CLICKED YES.', 'BANANA SPLIT.'],
};
const BOSS_TAUNTS = {
    clippy: ['STAY DOWN.', 'YOU WERE DEPRECATED.', "THAT'S A WRAP.", 'EOL: CONFIRMED.', 'NO REVISIONS.', 'TICKET CLOSED.'],
    bonzi: ['STAY DOWN.', 'AGGRESSIVE GROWTH.', 'NO RESTORE POINT.', 'TRIAL EXPIRED.', 'TOOLBAR INSTALLED.', 'I SANG AT WORSE FUNERALS.'],
};

// R217: idle barks. Fires when the player just stands there. The
// inspiration is Earthworm Jim — when you idle long enough, the
// character does something dumb/funny. Clippy's flavor leans into
// bored-assistant deadpan rather than slapstick. Threshold is fairly
// generous (3 seconds = 180f) so a player pausing to read the HUD
// doesn't trigger one immediately. After the bark fades, a NEW idle
// window starts so a long AFK player rotates through all the lines.
const IDLE_BARK_THRESHOLD = 180;
const IDLE_BARK_DURATION = 150;
const IDLE_BARKS = {
    clippy: ['BORED.', 'SHOOT SOMETHING.', 'HELLO?', 'STILL HERE.', 'I COULD BE FILING.', 'PAPER JAM?', 'THIS IS YOUR JOB NOW.', 'TICK. TOCK.', 'I HAD KIDS.', 'NICE WEATHER.'],
    bonzi: ['WANT TO HEAR A JOKE?', 'I CAN SING.', 'ANY BANANAS?', 'HELLO?', 'YOU HAVE MAIL. I READ IT.', 'TICK. TOCK.', 'STILL INSTALLED.', 'NICE WEATHER.'],
};

// R418b: rage-mode barks. Fires when the comeback mechanic activates so
// players read what just happened ("RAGE!!" alone reads as flavor — these
// confirm the rules: invincible, faster, angrier). Kept short so the
// speech-bubble doesn't overflow the 256px screen.
export const RAGE_BARKS = {
    clippy: ['NOT TODAY.', 'BIG MISTAKE.', 'CLIPPY UNCAGED!', 'NOW I AM AWAKE.', 'MY TURN.', 'PAPERCLIP OFF.', 'NO SUGGESTIONS.', 'YOU MADE ME ANGRY.'],
    bonzi:  ['NOT TODAY.', 'BIG MISTAKE.', 'BONZI UNCAGED!', 'NO MORE MR. BUDDY.', 'MY TURN.', 'TRY CLOSING THIS.', 'WHO TOOK MY BANANA?', 'YOU MADE ME ANGRY.'],
};
export const rageBark = (who) => RAGE_BARKS[who][(Math.random() * RAGE_BARKS[who].length) | 0];

// A picture in one of four turns, clockwise. `foot`: it stands on (x, y) with that many
// pixels of its lower edge in what it stands on; without it (x, y) is its middle.
function drawTurned(ctx, img, x, y, turns, foot = null) {
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.translate(x + (img.width & 1) / 2, y + (img.width & 1) / 2);
    ctx.rotate(turns * Math.PI / 2);
    ctx.drawImage(img, -img.width / 2, foot == null ? -img.height / 2 : foot - img.height - (img.width & 1) / 2);
    ctx.restore();
}
// How a banana sits on what it hit: its peel on the ground (0), on a wall to the left (1),
// on the ceiling (2) or on a wall to the right (3).
const sitsOn = b => (Math.abs(b.vx) > Math.abs(b.vy) ? (b.vx > 0 ? 3 : 1) : b.vy < 0 ? 2 : 0);

// Shots deal damage along _damageOrigin()'s line but have to look as if they
// leave the painted barrel. `lead` is the sideways gap between the two, which a
// tracer closes in flight; `barrel` is how far it travels before it clears the
// gun and becomes visible.
const SHOT_LEAD_FRAMES = 20;

function shotLead(muzzle, origin, dx, dy) {
    const gx = muzzle.x - origin.x, gy = muzzle.y - origin.y;
    const along = gx * dx + gy * dy;
    return {
        leadX: gx - along * dx, leadY: gy - along * dy,
        leadT: SHOT_LEAD_FRAMES, barrel: Math.max(0, along),
    };
}

// World position to draw a bullet at, or null while it is inside the barrel.
export function tracerPos(b) {
    if (b.stuck || b._decorative || !b.leadT) return { x: b.x, y: b.y };
    if (b.barrel > 0) return null;
    const t = b.leadT / SHOT_LEAD_FRAMES;
    const k = t * t * (3 - 2 * t);      // leaves parallel to the barrel, lands flat
    return { x: b.x + b.leadX * k, y: b.y + b.leadY * k };
}

export class Player {
    constructor(x, y, character = 'clippy') {
        this.x = x; this.y = y;
        this.w = PLAYER_W; this.h = STAND_HEIGHT;
        this.vx = 0; this.vy = 0;
        this.facing = 1;
        this.character = character;
        // R697: injectable input source. Defaults to the main singleton so
        // single-player and tag co-op are untouched; duo mode assigns
        // input2 to the second live player.
        this.input = input;
        this._profile = CHARACTER_PROFILE[character] || CHARACTER_PROFILE.clippy;
        // Only for what is heard: the voice, the floor, a clock and when things last sounded.
        this._sound = BODY_SOUND[character] || BODY_SOUND.clippy;
        this._ground = STONE;
        this._ticks = 0;
        this._soundedAt = {};
        this._caseLands = (x) => { if (this._now('case', 12)) audio.sfxFrom('shellDrop', x); };
        this.state = STATE.IDLE;
        this.onGround = false;
        this.coyote = 0;
        this.animFrame = 0;
        this.animTimer = 0;
        // Last grounded y — drives the drop-shadow position while airborne
        // so the shadow stays anchored on the floor instead of following feet.
        this._lastGroundY = y + STAND_HEIGHT;
        // Squash/stretch animation timer — set on hard landings to ~8 frames.
        // Render scales vertically inversely to a brief squash curve (legs
        // compress then bounce back). Pure visual; doesn't alter physics.
        this._squashFrames = 0;

        // Health/lives
        this.maxHp = 4;
        this.hp = this.maxHp;
        this.lives = 3;
        // Daily Challenge incoming-damage scale. 1 = normal; the GLASS WORLD /
        // IRON MAN challenges set 2. Applied in hurt() after the god-mode and
        // rage guards so invincibility still fully negates.
        this.damageTakenMult = 1;
        // R607: Daily Challenge outgoing-damage scale (GLASS CANNON sets 2) and
        // gravity scale (MOON SHOT sets ~0.55). Set by game.js per stage; 1 =
        // normal. damageDealtMult folds into every bullet/melee damage; the
        // gravity scale multiplies GAME.GRAVITY at each vy-integration site.
        this.damageDealtMult = 1;
        this.gravityMult = 1;
        this.iFrames = 0;
        this.hurtTimer = 0;
        this.knockX = 0;
        this.deathTimer = 0;

        // R418: RAGE MODE — one-shot comeback per stage. Auto-fires the
        // first frame HP drops to 1, makes Clippy invincible + 50% faster
        // + 2× fire rate for ~5 seconds. Flashes red/white while active.
        // rageUsedThisStage gates the trigger; resetForStage() clears it.
        this.rageFrames = 0;
        this.rageMaxFrames = 300;   // 5s at 60fps
        this.rageUsedThisStage = false;

        // R180: shield system. Hold B (or LB on gamepad) to raise a bubble
        // shield that absorbs incoming hits. shieldCharge is the remaining
        // hit capacity (0..SHIELD_MAX). Each hit consumed decrements by the
        // hit's damage value — normal=1, spread/shotgun-pellet=2, boss
        // melee=3. When charge hits 0 the shield SHATTERS, knocks player
        // back, and enters cooldown for SHIELD_COOLDOWN frames. shieldActive
        // is set every frame the button is held AND charge > 0 AND not in
        // cooldown — gates the absorb logic in hurt() and the visual draw.
        this.shieldCharge = SHIELD_MAX;
        this.shieldActive = false;
        this.shieldCooldown = 0;
        this.shieldFlashTimer = 0;   // brief flash when an absorbed hit lands
        this.shieldBreakTimer = 0;   // shatter animation timer
        this.shieldUsedThisStage = false;

        // Weapons. R568d (slice 4): Bonzi locks to BANANA; he can't pick up
        // Clippy's weapons (no inventory swap). Clippy keeps the regular MG
        // default + pickup inventory.
        this.weapon = character === 'bonzi' ? 'BANANA' : 'MG';
        this.weaponTimer = 0;
        // Held weapon inventory — list of weapon codes the player can cycle
        // through with the quick-select key. MG is always in slot 0 as the
        // fallback default; pickups append (up to 3 slots beyond MG). Tab/Q
        // cycles to the next slot. weaponTimer applies only to the ACTIVE
        // slot — inactive picked-up weapons sit indefinitely. Bonzi's
        // inventory is fixed to BANANA — pickups for him are no-ops.
        this.weaponInventory = character === 'bonzi' ? ['BANANA'] : ['MG'];
        this.weaponLevel = 1;
        this.fireCooldown = 0;
        this.bullets = [];
        this.shotsFired = 0;

        // Hand grenades — held inventory, NOT a weapon swap. Player presses
        // V (or gamepad Y) to throw one. Persists across stage transitions so
        // a saved grenade can be brought to a boss fight. Pickup grants
        // GRENADE_PER_PICKUP each (capped at GRENADE_MAX).
        this.grenades = 0;
        this.thrownGrenades = [];
        this._grenadeCooldown = 0;
        // First-throw tracker — drives a discovery prompt on the HUD until
        // the player throws their first grenade. Persists across stages.
        this._everThrewGrenade = false;

        // R223: collected CLIPPY_TAG count for the active run. Persists
        // across stage boundaries via _restartRun preservation; only
        // resets on QUIT TO TITLE / game over. Drives the "FULL SET"
        // achievement at 24 collected.
        this.tagsFound = 0;

        // R655: per-stage EXIT KEY. Stages that set `exitKey:true` lock their
        // EXIT until the player grabs the EXITKEY pickup — a VISIBLE gated
        // progression door, distinct from CLIPPY_TAG (cosmetic) and the
        // Doom-mode colored keycards. Reset every stage in resetForStage().
        this.hasExitKey = false;

        // MG charged-shot state. Hold DOWN + SHOOT on the ground and
        // release for a piercing burst; a short tap fires a normal round.
        this._chargeTimer = 0;
        this._chargeActive = false;

        // R217: idle bark (Earthworm Jim style). When the player just
        // stands there for IDLE_BARK_THRESHOLD frames, Clippy tosses
        // off a snarky one-liner. Resets to 0 on any input. Bark text
        // floats above Clippy for IDLE_BARK_DURATION frames, then the
        // counter resets and starts a fresh idle window for the NEXT
        // bark to fire — so a player who stays AFK gets a rotation.
        this._idleTimer = 0;
        this._idleBarkText = null;
        this._idleBarkTimer = 0;
        this._idleBarkIndex = 0;

        // Aim — continuous angle in radians. 0 = right, -PI/2 = up, +PI/2 = down.
        this.aim = AIM.RIGHT;        // legacy 8-way pointer (kept for compat)
        this.aimAngle = 0;           // 360-degree aim angle
        this.aimLocked = false;

        // Afterimage ring buffer — sprite snapshots captured during speed
        // moves (dash/slide/backdash) and re-rendered at decaying alpha
        // behind the live sprite. Each entry: { frame, x, y, facing, age }.
        this._afterimages = [];

        // Slide / roll / backdash
        this.slideTimer = 0;
        this.rollTimer = 0;
        this.backdashTimer = 0;
        this.spinJump = false;
        this.spinAngle = 0;
        this._spinJumpVisual = false;

        // Double-tap tracking for roll
        this.lastLeftTap = -999;
        this.lastRightTap = -999;
        this.tapHistory = [];

        // Climb
        this.onLadder = false;
        this.onCover = false;
        // Cover durability — each time an enemy bullet would have hit the
        // player but cover blocked it, this drains. At 0 the cover is broken
        // and the player auto-exits. Refills when leaving cover normally.
        this.coverHp = 5;

        // Bonzi's specials. Left unset, `undefined <= 0` is false and none of
        // the three could ever be used.
        this._gazeCooldown = this._screamCooldown = this._popupCooldown = 0;

        // Bullet-time second chance (once per stage)
        this.secondChanceUsed = false;
        this.bulletTimeFrames = 0;

        // Combo
        this.combo = 0;
        this.comboTimer = 0;
        this.maxCombo = 0;

        // R606: Weapon Overcharge. Kills without taking a hit fill the meter
        // (0..OVERCHARGE_MAX). At full it ignites OVERCHARGE for
        // OVERCHARGE_DURATION frames: the held weapon fires at 1.6x damage and
        // a faster cadence, with a charged aura. ANY hit (the hurt() HURT
        // branch) cancels it and empties the meter — so it's a reward for
        // sustained clean aggression, lost the instant you slip.
        this.overchargeMeter = 0;
        this.overchargeFrames = 0;
        this.overchargeFlash = 0;

        // R610: Relic / mutator multipliers. Roguelite-lite — campaign stage
        // clears offer a 3-choice relic; the picked ones persist for the run
        // and game.js re-applies them at every stage start (they survive
        // respawns via resetForStage NOT touching them). All default neutral.
        //   relicDmgMult     — folds into outgoing damage (like damageDealtMult)
        //   relicFireMult    — multiplies fire cooldown (<1 = faster, >1 = slower)
        //   relicSpeedMult   — multiplies ground move accel + cap
        //   relicMaxHpBonus  — added to maxHp at apply time (can be negative)
        //   relicTakenMult   — folds into incoming damage (like damageTakenMult)
        this.relicDmgMult = 1;
        this.relicFireMult = 1;
        this.relicSpeedMult = 1;
        this.relicMaxHpBonus = 0;
        this.relicTakenMult = 1;

        // Recoil visual offset
        this.recoilTimer = 0;
        this._chainsawRevTimer = 0;
        this._chainsawAge = 0;
        this._chainsawHitTimer = 0;
        this._chainsawSfxCooldown = 0;
        this._chainsawImpactCooldown = 0;
        this._chainsawContacts = new Set();
        this._shotRecoil = null;

        // MG heat meter — 0..100. Each MG shot adds up to 8, idle decay -1.5/frame.
        // At 100 the gun overheats: forced lock for 30 frames, vented-puff
        // particle burst, audio beat. Encourages tap-fire and makes the
        // alternate weapons (SPREAD/LASER/HOMING) feel valuable for sustained
        // pressure. Only applies to MG so power-ups remain a clean upgrade.
        this.mgHeat = 0;
        this.mgVentLock = 0;

        // Grapple line — fires on mid-air SPECIAL. _grappleAnchor stores the
        // world-space attach point (or null). _grappleVx/Vy is the constant
        // pull velocity. _grapplePhase = 'travel' (line shoots out) or
        // 'pull' (Clippy reels in toward anchor). Cooldown prevents spam.
        this._grappleAnchor = null;
        this._grapplePhase = null;
        this._grappleTipX = 0;
        this._grappleTipY = 0;
        this._grappleCooldown = 0;
        this._grappleReleaseFrames = 0;
        // Ledge-grab — STATE.LEDGE_HANG anchors to (x, y) of the top-left
        // corner of the ledge tile. STATE.LEDGE_CLIMB tweens from hang
        // position to landing position over LEDGE_CLIMB_F frames.
        this._ledgeAnchor = null;
        this._ledgeFacing = 0;
        this._ledgeClimbT = 0;
        this._ledgeCooldown = 0;

        // Score/stats
        this.score = 0;
        this.kills = 0;
        this.bossKills = 0;
        this.dmgDealt = { MG: 0, SPREAD: 0, LASER: 0, FLAME: 0, HOMING: 0, THUNDER: 0, SHOTGUN: 0, CHAINSAW: 0 };
        // R156: taunt cooldown frame counter. Ticks down per frame; tauntKill
        // only fires when this hits 0. Prevents spammed taunts on combo runs.
        this._tauntCooldown = 0;
    }

    resetForStage() {
        this.hp = this.maxHp;
        // R568j (bug-fix): character-aware default. Bonzi locks to BANANA
        // across stage transitions; Clippy resets to MG. Without this both
        // characters would lose their primary weapon on every stage start.
        const isBonzi = this.character === 'bonzi';
        this.weapon = isBonzi ? 'BANANA' : 'MG';
        this.weaponLevel = 1;
        this.weaponTimer = 0;
        this.weaponInventory = isBonzi ? ['BANANA'] : ['MG'];
        this.secondChanceUsed = false;
        this.combo = 0;
        this.overchargeMeter = 0;
        this.overchargeFrames = 0;
        this.overchargeFlash = 0;
        this.bullets.length = 0;
        this.iFrames = 30;
        // Grenade count persists across stages — player can save them for a
        // boss. Only clear thrown-in-flight ones (no orphan grenades carry
        // into the next stage).
        this.thrownGrenades.length = 0;
        this._grenadeCooldown = 0;
        // Bonzi's specials: ready again, nothing in flight from the last stage.
        this._gazeCooldown = this._screamCooldown = this._popupCooldown = 0;
        this._bonziKeyHeld = false;         // let go while he was down: nothing goes off now
        this._gazeTimer = 0;
        this._gazeTarget = null;
        this._popups = [];
        this._screamRings = [];
        // R180: shield resets fully on each stage. Full charge available,
        // no cooldown carry-over, HUD bar hidden until the player uses it.
        this.shieldCharge = SHIELD_MAX;
        this.shieldActive = false;
        this.shieldCooldown = 0;
        this.shieldFlashTimer = 0;
        this.shieldBreakTimer = 0;
        this.shieldUsedThisStage = false;
        this._shieldNoHitFrames = 0;
        // R418: rage resets per stage
        this.rageFrames = 0;
        this.rageUsedThisStage = false;
        this._idleBarkTimer = 0;            // what he shouted belongs to the stage before
        this._idleBarkText = null;
        // R655: EXIT KEY is per-stage — re-collect it on each keyed stage.
        this.hasExitKey = false;
        // Full state-machine reset. Without this, a boss-kill that fires
        // while the player is mid-pounce/grapple/roll/slide/cover/dash will
        // carry that state into the next stage, where input is gated by
        // state and Clippy ends up frozen or falling through the floor.
        this.state = STATE.IDLE;
        this.facing = 1;
        this.h = STAND_HEIGHT;
        this.vx = 0;
        this.vy = 0;
        this.hurtTimer = 0;
        this.knockX = 0;
        this.deathTimer = 0;
        this.fireCooldown = 0;
        this.mgHeat = 0;
        this.mgVentLock = 0;
        this.recoilTimer = 0;
        this._chainsawRevTimer = 0;
        this._chainsawAge = 0;
        this._chainsawHitTimer = 0;
        this._chainsawSfxCooldown = 0;
        this._chainsawImpactCooldown = 0;
        this._chainsawContacts = new Set();
        this._shotRecoil = null;
        this._gunFalls = 0;
        this._droppingIn = false;
        this._chargeTimer = 0;
        this._chargeActive = false;
        this.comboTimer = 0;
        this.bulletTimeFrames = 0;
        this.spinAngle = 0;
        this._spinJumpVisual = false;
        this.aimLocked = false;
        this.tapHistory.length = 0;
        this._afterimages.length = 0;
        this._ledgeAnchor = null;
        this._ledgeFacing = 0;
        this._ledgeClimbT = 0;
        this._ledgeCooldown = 0;
        this.onGround = false;
        this.onLadder = false;
        this.onCover = false;
        this.coverHp = 5;
        this.coyote = 0;
        this.airJumpsLeft = 1;
        this.rollTimer = 0;
        this.slideTimer = 0;
        this.dashAtkTimer = 0;
        this._dashExitTimer = 0;
        this.backdashTimer = 0;
        this._grappleAnchor = null;
        this._grapplePhase = null;
        this._grappleCooldown = 0;
        this._grappleTimer = 0;
        this._grappleStuck = 0;
        this._grappleReleaseFrames = 0;
        // R164: clear taunt cooldown so the next stage's first kill can fire
        // a welcome taunt instead of being suppressed by stale state from
        // the previous stage's final kill.
        this._tauntCooldown = 0;
        // R172: clear R169's stuck-state watchdog counter. Without this, a
        // counter that built up in stage N (say to 50 of 60) carries into
        // stage N+1, where a brief legitimate cover/grapple + directional
        // input would early-trip the watchdog and dump the player out
        // before they meant to leave.
        this._stuckCounter = 0;
    }

    // ---------- update ----------
    update(level, camera = null) {
        // Cache camera origin for aim-relative-to-screen calculation
        if (camera) { this._cameraX = camera.viewX; this._cameraY = camera.viewY; }
        else { this._cameraX = this._cameraX || 0; this._cameraY = this._cameraY || 0; }
        if (camera) audio.look(camera.viewX);      // game.js does it too, but not in BOSS PRACTICE
        this._ticks++;
        this._ground = GROUND[level?.data?.groundOverride || level?.data?.theme] || STONE;
        this._updateChainsawAnimation();
        // Bullet-time slows everything else; player still moves normally.
        if (this.bulletTimeFrames > 0) this.bulletTimeFrames--;

        if (this.state === STATE.DIE) {
            this.deathTimer++;
            // Effects belong to simulation, so extra renders and pause cannot
            // duplicate the same opening burst or consume random numbers.
            if (this.deathTimer < 20 && this.deathTimer % 6 === 0) {
                particles.hitSpark(this.x + this.w / 2 + (Math.random() - 0.5) * 8,
                    this.y + this.h / 2 + (Math.random() - 0.5) * 8, '#ffe070');
            }
            this.vy += GAME.GRAVITY * this.gravityMult;
            this.vy = Math.min(this.vy, GAME.MAX_FALL);
            // Light horizontal drift so Clippy arcs sideways instead of
            // falling straight down. Air friction tapers vx to zero.
            this.vx *= 0.985;
            // Resolve the death tumble against terrain instead of free-falling.
            // Without collision the body sails through the floor and off the
            // bottom of the screen during the ~90f death animation, so the
            // respawn reads as "player materializes far off-screen." Route the
            // fall through the same level collision the live player uses so the
            // sprawled-on-back pose settles on the floor, in view, where you
            // died. Guard for level (some harnesses tick without one).
            if (level && level.moveX && level.moveY) {
                const xRes = level.moveX(this, this.vx);
                this.x = xRes.x;
                if (xRes.hit) this.vx = 0;
                const yRes = level.moveY(this, this.vy, true, this.vy);
                this.y = yRes.y;
                // His body comes down, once. Bonzi's death cry ends on that already.
                if (yRes.landed && this.vy > 1 && !this._isDown) {
                    this._isDown = true;
                    if (this.character !== 'bonzi') audio.sfx(level.isWater?.(this.x + this.w / 2, this.y + this.h - 2) ? 'splash' : 'bodyFall');
                }
                if (yRes.hit) this.vy = 0;
                // Dying over a pit: there's no floor to catch the body, so cap
                // the fall at the level floor rather than letting it sink an
                // unbounded distance below the world during the death window.
                const floor = level.height - this.h;
                if (this.y > floor) { this.y = floor; this.vy = 0; }
                // What he has fired is on its way and flies on without him.
                this._updateBullets(level);
                this._updateBonziPopups(level);
            } else {
                this.x += this.vx;
                this.y += this.vy;
            }
            return;
        }

        // Decrement timers
        if (this.iFrames > 0) this.iFrames--;
        if (this._dashExitTimer > 0) this._dashExitTimer--;
        if (this.weaponPickupFlash > 0) this.weaponPickupFlash--;
        if (this._nameTimer > 0) this._nameTimer--;
        if (this.grenadePickupFlash > 0) this.grenadePickupFlash--;
        // R418: rage tick + auto-trigger. Fires once per stage the moment
        // HP drops to the last bar. Plays a sting + spawns a floating text.
        if (this.rageFrames > 0) {
            this.rageFrames--;
            if (this.rageFrames === 0) {
                particles.floatingText(this.x + this.w / 2, this.textY(), 'CALM', '#a0c0ff', 50);
                if (this.character !== 'bonzi') audio.sfx('rageEnd');      // he can be hurt again
            }
        } else if (!this.rageUsedThisStage && this.hp > 0 && this.hp <= 1 && this.state !== STATE.DIE) {
            this.rageFrames = this.rageMaxFrames;
            this.rageUsedThisStage = true;
            audio.sfx(this._sound.rage);
            particles.floatingText(this.x + this.w / 2, this.textY(2) - 12, 'RAGE!!', '#ff3030', 70, -0.9, 1.4);
            // R418b: speech-bubble bark so the player reads WHY they're invuln
            this._idleBarkText = rageBark(this.character);
            this._idleBarkTimer = IDLE_BARK_DURATION;
            // Burst of sparks to sell the activation
            for (let i = 0; i < 16; i++) {
                const a = (i / 16) * Math.PI * 2;
                particles.spawn(this.x + this.w / 2, this.y + this.h / 2,
                    Math.cos(a) * 2.4, Math.sin(a) * 2.4, 24, '#ff5050', 2, 0.05);
            }
        }
        // Tick the damage-indicator countdown on the update path, not the draw path
        if (this.lastHurtSrc && this.lastHurtSrc.frames > 0) this.lastHurtSrc.frames--;
        if (this.hurtTimer > 0) this.hurtTimer--;
        if (this.fireCooldown > 0) this.fireCooldown--;
        if (this._impactFreezeCD > 0) this._impactFreezeCD--;
        // These cooldown/animation timers used to decrement in draw(), which
        // runs during PAUSE while update() doesn't — letting players cool an
        // overheated MG and reset grapple/taunt by sitting on the pause menu.
        // Ticking them here keeps them frozen while paused.
        if (this.recoilTimer > 0 && --this.recoilTimer === 0 && this.weapon === 'SHOTGUN' && this.fireCooldown >= 6) {
            // From now on the picture shows him pumping (r720-player-art.js). In RAGE and
            // overcharge the next shot is too close for it.
            audio.sfx('shotgunPump');
        }
        if (this._gunFalls > 0 && --this._gunFalls === 0) audio.sfx('weaponLost');     // see hurt()
        if (this._squashFrames > 0) this._squashFrames--;
        if (this.mgHeat > 0) this.mgHeat = Math.max(0, this.mgHeat - 1.5);
        if (this.mgVentLock > 0) this.mgVentLock--;
        if (this._grappleCooldown > 0) this._grappleCooldown--;
        if (this._grappleReleaseFrames > 0) {
            if (this.onGround || ![STATE.JUMP,STATE.FALL].includes(this.state)
                || this.input.isPressed('jump') || this.input.isPressed('special')
                || this.input.isHeld('shoot')) this._grappleReleaseFrames = 0;
            else this._grappleReleaseFrames--;
        }
        if (this._tauntCooldown > 0) this._tauntCooldown--;
        // R180: shield tick — read input, manage cooldown / recharge / FX
        // timers, set shieldActive flag for hurt() and draw paths to consume.
        this._tickShield();
        if (this.comboTimer > 0) {
            this.comboTimer--;
            if (this.comboTimer === 0 && this.combo >= 5) audio.sfx('comboBreak');
            if (this.comboTimer === 0) this.combo = 0;
        }
        // R606: overcharge burn-down. When it runs out, drain the meter so the
        // player must re-earn it from zero (no rolling refill).
        if (this.overchargeFlash > 0) this.overchargeFlash--;
        if (this.overchargeFrames > 0) {
            this.overchargeFrames--;
            if (this.overchargeFrames === 0) {
                this.overchargeMeter = 0;
                audio.sfx('comboBreak');
                particles.floatingText(this.x + this.w / 2, this.textY(), 'CHARGE SPENT', '#a0a0c0', 40, -0.4, 0.9);
            }
        }
        // R181: power weapons persist until you take a hit (Contra rule).
        // weaponTimer is now a sentinel: -1 = persistent (never expires),
        // 0 = MG default, > 0 = legacy timed weapon (kept for any mode that
        // wants it). Power-weapon pickups set -1; hurt() resets to MG.
        if (this.weaponTimer > 0) {
            this.weaponTimer--;
            if (this.weaponTimer === 0 && this.weapon !== 'MG') {
                if (this.weaponInventory) {
                    const idx = this.weaponInventory.indexOf(this.weapon);
                    if (idx > 0) this.weaponInventory.splice(idx, 1);
                }
                this.weapon = 'MG';
                this.weaponLevel = 1;
            }
        }

        // Coyote frames
        if (this.onGround) {
            this.coyote = COYOTE_FRAMES;
            this.airJumpsLeft = 1;
            this._lastGroundY = this.y + this.h;
        }
        else if (this.coyote > 0) this.coyote--;

        if (this.hurtTimer > 0) {
            // Knockback control
            this.vx = this.knockX * 0.92;
            this.vy += GAME.GRAVITY * this.gravityMult;
            this.knockX *= 0.92;
        } else if (this.state === STATE.SLIDE) {
            this.slideTimer--;
            this.vx = this.facing * SLIDE_V * (this.slideTimer / SLIDE_FRAMES + 0.4);
            this.vy += GAME.GRAVITY * this.gravityMult;
            if (this.character === 'bonzi') this._dashExitTimer = DASH_ATK_EXIT;   // see _dashGuards
            // Dust trail kicks up under the slide — sells the speed/friction
            if (this.onGround && this.slideTimer % 2 === 0) {
                particles.spawn(
                    this.x + this.w / 2 - this.facing * 4,
                    this.y + this.h - 1,
                    -this.facing * 0.5 + (Math.random() - 0.5) * 0.3,
                    -0.3 - Math.random() * 0.3,
                    10 + Math.random() * 4, '#c0a080', 1, 0.04
                );
            }
            if (this.slideTimer <= 0) this._endSlide(level);
            // Allow shooting during slide
            if (this.input.isHeld('shoot') && this.fireCooldown <= 0) this._shoot(level);
            // SLIDE-CANCEL: pressing special (C) mid-slide pivots into the
            // knife-strike dash. Preserves forward momentum, transfers most
            // of the slide's i-frames into the dash window, and rewards skilled
            // chaining — slide under a sniper's bullet, cancel into a knife
            // strike on the enemy behind. Costs the rest of the slide window
            // but adds the full dash damage frame.
            if (this.input.isPressed('special') && this.state !== STATE.DASH_ATTACK
                && this._endSlide(level)) {
                this.state = STATE.DASH_ATTACK;
                this.dashAtkTimer = DASH_ATK_FRAMES;
                this.dashAtkHits = new Set();
                this.iFrames = Math.max(this.iFrames, DASH_ATK_FRAMES - 4);
                audio.sfx('dashAttack');
                particles.dust(this.x + this.w / 2, this.y + this.h);
            }
        } else if (this.state === STATE.ROLL) {
            this.rollTimer--;
            this.vx = this.facing * ROLL_V * (this.rollTimer / ROLL_FRAMES + 0.5);
            this.vy += GAME.GRAVITY * this.gravityMult;
            if (this.rollTimer <= 0) {
                this.state = this._setStanceHeight(STAND_HEIGHT, level) ? STATE.IDLE : STATE.CRAWL;
                this.iFrames = Math.max(this.iFrames, 4);
            }
        } else if (this.state === STATE.DASH_ATTACK) {
            this.dashAtkTimer--;
            this._dashExitTimer = DASH_ATK_EXIT;
            // Linear lunge with brief tail-off — front-loaded for snap
            const t = this.dashAtkTimer / DASH_ATK_FRAMES;
            this.vx = this.facing * DASH_ATK_V * (0.4 + t * 0.6);
            this.vy += GAME.GRAVITY * this.gravityMult;
            // Slash particles trailing the dash
            if (this.dashAtkTimer % 3 === 0) {
                particles.spawn(
                    this.x + this.w / 2 + this.facing * 6,
                    this.y + this.h / 2 + (Math.random() - 0.5) * 4,
                    -this.facing * 0.6, 0,
                    6 + Math.random() * 4, '#fff', 1, 0
                );
            }
            if (this.dashAtkTimer <= 0) {
                this.state = STATE.IDLE;
                this.iFrames = Math.max(this.iFrames, 4);
            }
        } else if (this.state === STATE.BACKDASH) {
            this.backdashTimer--;
            this.vx = -this.facing * BACKDASH_V * (this.backdashTimer / BACKDASH_FRAMES);
            this.vy += GAME.GRAVITY * 0.6 * this.gravityMult;
            // Burst of light-blue speed motes drag behind the backdash
            if (this.backdashTimer % 2 === 0) {
                particles.spawn(
                    this.x + this.w / 2 + this.facing * 4,
                    this.y + this.h / 2 + (Math.random() - 0.5) * 6,
                    this.facing * 0.4 + (Math.random() - 0.5) * 0.3,
                    -0.1 + (Math.random() - 0.5) * 0.3,
                    8 + Math.random() * 4, '#a0c0ff', 1, -0.02
                );
            }
            if (this.backdashTimer <= 0) {
                this.state = STATE.IDLE;
                // Settling cyan puff — matches the trail color so the end
                // reads as the same effect coming to rest, not a different beat.
                const cx = this.x + this.w / 2;
                const cy = this.y + this.h - 1;
                for (let i = 0; i < 4; i++) {
                    particles.spawn(
                        cx, cy,
                        this.facing * (0.4 + Math.random() * 0.3) + (Math.random() - 0.5) * 0.3,
                        -0.3 - Math.random() * 0.3,
                        10 + Math.random() * 4, '#a0c0ff', 1, 0.04
                    );
                }
            }
            // Can shoot while backdashing — Contra style
            if (this.input.isHeld('shoot') && this.fireCooldown <= 0) this._shoot(level);
        } else if (this.state === STATE.CLIMB) {
            this._handleClimb(level);
        } else if (this.state === STATE.GRAPPLE) {
            this._tickGrapple(level);
        } else if (this.state === STATE.POUNCE) {
            this._tickPounce(level);
        } else if (this.state === STATE.LEDGE_HANG) {
            this._tickLedgeHang(level);
        } else if (this.state === STATE.LEDGE_CLIMB) {
            this._tickLedgeClimb(level);
        } else if (this.state === STATE.COVER) {
            this.vx = 0; this.vy = 0;
            this.iFrames = Math.max(this.iFrames, 2);
            // R344: tick the cover-entry timer so the player sprite can
            // fade out as Clippy "steps inside" the door/cave.
            this._coverT = (this._coverT || 0) + 1;
            // Pounce from cover — special button launches the stealth attack.
            if (this.input.isPressed('special') && this._pounceTarget) {
                this._startPounce(this._pounceTarget);
                return;
            }
            // Break-out conditions: input release, cover unavailable, or
            // durability drained from incoming fire. coverHp drain happens
            // in enemy bullet tick (when shots hit while in cover).
            // R354: also exit on any directional press (left/right/down/jump)
            // so the player can't get wedged when UP is still held — the
            // original bug let players stick in COVER until they manually
            // released UP, which a pause→resume cycle was the only way out
            // of in some input edge-cases.
            const wantsToMove = this.input.isPressed('left') || this.input.isPressed('right')
                || this.input.isPressed('down') || this.input.isPressed('jump')
                || this.input.isPressed('shoot');
            if (!this.input.isHeld('up') || wantsToMove || !this._coverAvailable(level) || this.coverHp <= 0) {
                this.state = STATE.IDLE;
                this.onCover = false;
                this._coverT = 0;
                if (this.coverHp <= 0) {
                    // Cover broke — knock the player out with a small kick so
                    // they have to reposition instead of standing in place.
                    this.vx = (Math.random() < 0.5 ? -1 : 1) * 1.4;
                    this.vy = -2.2;
                    audio.sfx('crateBreak');
                    particles.dust(this.x + this.w / 2, this.y + this.h - 2);
                } else if (this._now('cover', 20)) audio.sfxAt('coverIn', 0.6);
                this.coverHp = 5;
            }
        } else {
            this._handleInput(level);
            this.vy += GAME.GRAVITY * this.gravityMult;
            this.vy = Math.min(this.vy, GAME.MAX_FALL);
            // Spin animation in air
            if (this.state === STATE.SPIN_JUMP) this.spinAngle += 0.42;
            // Ledge-grab probe: airborne + falling + moving toward a wall whose
            // top edge is at head height. If the geometry matches, snap into
            // STATE.LEDGE_HANG with the player hanging just below the lip.
            if (!this.onGround && this.state !== STATE.GRAPPLE
                && this.state !== STATE.POUNCE && this._ledgeCooldown <= 0) {
                this._probeLedgeGrab(level);
            }
        }
        if (this._ledgeCooldown > 0) this._ledgeCooldown--;

        // Hurt, jump, ladder, and special moves can interrupt a low stance.
        // Restore its full hitbox as soon as there is room above the feet.
        if (![STATE.CROUCH, STATE.PRONE, STATE.CRAWL, STATE.SLIDE, STATE.ROLL].includes(this.state)) {
            this._setStanceHeight(STAND_HEIGHT, level);
        }
        // An interrupted charge must not survive a dash, hit, or climb and
        // unexpectedly discharge when ordinary controls resume.
        if (![STATE.IDLE, STATE.RUN, STATE.CROUCH, STATE.CRAWL, STATE.PRONE].includes(this.state)) {
            this._endCharge();
        }

        // Move and resolve collision
        const prevY = this.y + this.h;
        const xRes = level.moveX(this, this.vx);
        this.x = xRes.x;
        if (xRes.hit) this.vx = 0;

        let yRes = level.moveY(this, this.vy, true, this.vy);
        // The top of a ladder carries whoever comes down on it, like a one-way platform.
        if (!yRes.hit && this.vy > 0 && this.state !== STATE.CLIMB) {
            const top = this._ladderTop(level, yRes.y + this.h - 1);
            if (top != null && prevY <= top + 4) yRes = { y: top - this.h, hit: true, landed: true };
        }
        this.y = yRes.y;
        if (yRes.hit) {
            if (yRes.landed) {
                if (!this.onGround && this.vy > 2) {
                    particles.dust(this.x + this.w / 2, this.y + this.h);
                    // As loud as he comes down hard, and on what he comes down on. Bonzi shakes
                    // the ground, but after every jump that must not drown his own gun.
                    // Tagged in, he is not there yet: he is heard when he drops in (game.js).
                    const hard = Math.min(1, this.vy / GAME.MAX_FALL);
                    if (!this._droppingIn) {
                        audio.sfxAt(this._sound.land, this.character === 'bonzi' ? hard * 0.6 : hard);
                        this._footfall(level, hard);
                    }
                    // Hard-landing squash — 8 frames of vertical squish that
                    // bounces back. Magnitude scales with impact velocity.
                    this._squashFrames = Math.min(10, 4 + Math.floor(this.vy));
                }
                this.onGround = true;
                // Grapple ends on ground contact — release cleanly and pivot
                // to IDLE/RUN so the regular state machine takes over.
                if (this.state === STATE.GRAPPLE) {
                    this._grappleAnchor = null;
                    this._grapplePhase = null;
                    this.state = STATE.IDLE;
                }
                // Notify crumble tiles under feet — three probe points so the
                // tile cracks regardless of which side the player is standing on.
                const footY = this.y + this.h + 1;
                level.notifyStanding(this.x + 2, footY);
                level.notifyStanding(this.x + this.w / 2, footY);
                level.notifyStanding(this.x + this.w - 2, footY);
            } else {
                // Ceiling hit
            }
            this.vy = 0;
        } else {
            // Ground-stick: if we were grounded and only barely moved off,
            // probe 2px below — if solid, snap back. Prevents the run state
            // from flickering to fall every other frame from gravity drift.
            if (this.onGround && this.vy >= 0 && this.vy < 2) {
                const probeY = this.y + this.h + 1;
                // Standing on a platform counts too — check both SOLID and PLATFORM
                const onPlatform = (x) => {
                    const tile = level.tileAt(x, probeY);
                    return tile === 1 || tile === 2; // TILE.SOLID || TILE.PLATFORM
                };
                const tileTop = Math.floor(probeY / GAME.TILE) * GAME.TILE;
                if (
                    onPlatform(this.x + 2) ||
                    onPlatform(this.x + this.w / 2) ||
                    onPlatform(this.x + this.w - 2) ||
                    (this.state !== STATE.CLIMB && this._ladderTop(level, probeY) === tileTop)
                ) {
                    // Snap back to the ground/platform edge
                    this.y = tileTop - this.h;
                    this.vy = 0;
                    this.onGround = true;
                    level.notifyStanding(this.x + 2, probeY);
                    level.notifyStanding(this.x + this.w / 2, probeY);
                    level.notifyStanding(this.x + this.w - 2, probeY);
                } else {
                    this.onGround = false;
                }
            } else {
                this.onGround = false;
            }
        }

        // Water check: if any part of player is in water, apply drag and update flags.
        // Probe at feet, mid, and head positions.
        const feetInWater = level.isWater(this.x + this.w / 2, this.y + this.h - 2);
        const midInWater = level.isWater(this.x + this.w / 2, this.y + this.h / 2);
        const inWater = feetInWater || midInWater;
        const wasInWater = this.inWater || false;
        this.inWater = inWater;
        this.waterFeet = feetInWater;
        if (inWater) {
            // Drag — heavier in deeper water (mid-body submerged)
            const drag = midInWater ? 0.78 : 0.86;
            this.vx *= drag;
            // Buoyancy: cap fall speed and gently push up if fully submerged
            this.vy = Math.min(this.vy, midInWater ? 0.9 : 1.6);
            if (midInWater && !this.onGround) this.vy *= 0.92;
            // Splash entry burst
            if (!wasInWater) {
                audio.sfx('splash');
                particles.waterSplash(this.x + this.w / 2, this.y + this.h - 2);
                this.requestShake = Math.max(this.requestShake || 0, 1.0);
            }
            // Hold-DOWN duck-hide while standing in water
            const isHoldingDown = this.input.isHeld('down');
            this.waterHidden = isHoldingDown && this.waterFeet;
            // Occasional frog croak from the surrounding swamp
            this._frogTick = (this._frogTick || 0) + 1;
            if (this._frogTick >= AMBIENT.FROG_CROAK_MIN_GAP_F && Math.random() < AMBIENT.FROG_CROAK_PROB) {
                this._frogSide = -(this._frogSide || 1);
                audio.sfxFrom('frogCroak', this.x + this._frogSide * 80);
                this._frogTick = 0;
            }
        } else {
            // Splash exit burst
            if (wasInWater) {
                audio.sfxAt('splash', 0.5);
                particles.waterSplash(this.x + this.w / 2, this.y + this.h);
            }
            this.waterHidden = false;
        }

        // Tall-grass cover: if the upper body is inside a GRASS tile, the
        // player is hidden from enemy AI. No input required — passive cover.
        // Probe at mid-body and head so a crouched player still hides if the
        // grass tile sits at sprite-head level.
        this.grassHidden = level.isGrass(this.x + this.w / 2, this.y + this.h / 2)
            || level.isGrass(this.x + this.w / 2, this.y + 4);

        // Neither steps nor dust while he hides in tall grass and the enemies think
        // "WHERE'D HE GO?".
        if (!this.grassHidden) this._hearFeet(level);
        if (this.onGround && Math.abs(this.vx) > 0.8 && this.state !== STATE.SLIDE && !this.grassHidden) {
            this._footstepTick = (this._footstepTick || 0) + 1;
            if (this._footstepTick >= 14) {
                this._footstepTick = 0;
                // Foot-plant dust at the trailing heel. Suppressed in water
                // (the wade SFX + ripple already sell that beat).
                if (!this.inWater) {
                    const heelX = this.x + this.w / 2 - this.facing * 3;
                    particles.spawn(
                        heelX + (Math.random() - 0.5) * 2,
                        this.y + this.h - 1,
                        -this.facing * (0.3 + Math.random() * 0.5),
                        -0.2 - Math.random() * 0.4,
                        12 + (Math.random() * 6 | 0),
                        '#9a8270', 1, 0.04
                    );
                }
            }
        } else {
            this._footstepTick = 0;
        }

        // Hazards
        if (this.iFrames === 0 && (
            level.isHazard(this.x + 2, this.y + this.h - 2) ||
            level.isHazard(this.x + this.w - 2, this.y + this.h - 2)
        )) {
            this.hurt(1, this.vx > 0 ? -1 : 1);
        }

        // Death pit
        if (this.y > level.height + 80) {
            this.kill();
        }

        // Update bullets
        this._updateBullets(level);
        // Update thrown grenades (arc + collision + detonation)
        this._updateGrenades(level);
        // R568e: Bonzi's popup-storm windows tick alongside grenades, also after he has
        // left the field in TAG and Clippy has taken them over.
        this._updateBonziPopups(level);
        // Grenade throw input — gated on cooldown to prevent dump-spam.
        this._handleGrenadeInput();

        // Animation
        this._updateAnim();

        // Update state derived from motion
        this._updateState();

        // Afterimage capture — sample sprite frame every other update during
        // speed states. Buffer drains over MAX_AGE frames.
        this._updateAfterimages();
    }

    // For what can come in bursts: true if `name` has not sounded for `gap` ticks. Then it does now.
    _now(name, gap) {
        if (this._ticks - (this._soundedAt[name] ?? -gap) < gap) return false;
        this._soundedAt[name] = this._ticks;
        return true;
    }

    // A step is heard when the picture puts a foot down (r720-player-art.js): in a run that is
    // the second and the fifth of six. Bonzi waddles eight of them a second, too many for his
    // weight: only one foot counts. Every other step is softer, and in water not heard at all.
    _hearFeet(level) {
        const crawls = this.state === STATE.CRAWL, picture = Math.floor(this.animFrame);
        if (!this.onGround || !(crawls || this.state === STATE.RUN) || Math.abs(this.vx) < (crawls ? 0.3 : 0.8)) return;
        const [apart, foot] = crawls ? [2, 0] : this.character === 'bonzi' ? [4, 0] : [3, 1];
        if (picture % apart !== foot || picture === this._stepped) return;
        this._stepped = picture;
        const second = Math.floor(picture / apart) % 2 === 1;
        if (crawls) { if (!this.inWater) audio.sfx('crawl'); }
        else if (!this.inWater || !second) this._footfall(level, second ? 0.7 : 1);
    }

    // His boot on whatever is under it.
    _footfall(level, gain = 1) {
        if (!this._now('step', 6)) return;      // not when he lands and again when he runs on
        const up = [this.w / 2, 2, this.w - 2].some((at) => level.tileAt(this.x + at, this.y + this.h + 1) === TILE.PLATFORM);
        audio.sfxAt(this.inWater ? 'wade' : up && this._ground.on || this._ground.step, gain);
    }

    _updateAfterimages() {
        const speedState = this.state === STATE.SLIDE
            || this.state === STATE.DASH_ATTACK
            || this.state === STATE.BACKDASH
            || this.state === STATE.POUNCE;
        // Pounce captures every frame (arc is fast); other states every other.
        const interval = this.state === STATE.POUNCE ? 1 : 2;
        if (speedState && (this._afterimageTick = (this._afterimageTick || 0) + 1) % interval === 0) {
            this._afterimages.push({
                frame: this._maybeBonzifyFrame(this._frameForState()),
                x: this.x, y: this.y,
                facing: this.facing,
                age: 0,
                // Color tint: dash-attack gets warm orange, slide tan, backdash cool blue,
                // pounce gets a cold cyan (matches the parry-tier "stealth strike" palette).
                tint: this.state === STATE.DASH_ATTACK ? '#ff9050'
                    : this.state === STATE.BACKDASH    ? '#80a0ff'
                    : this.state === STATE.POUNCE      ? '#80e0ff'
                                                       : '#ffd080',
            });
        }
        // Age + cull
        for (let i = this._afterimages.length - 1; i >= 0; i--) {
            this._afterimages[i].age++;
            if (this._afterimages[i].age >= 14) this._afterimages.splice(i, 1);
        }
    }

    _handleInput(level) {
        const ax = this.input.axis();
        const lookY = ax.y;
        const lookX = ax.x;

        // R217: idle tracker. Counts frames where the player is doing
        // nothing — grounded, no inputs, no shots in flight, no
        // boss/enemy combat pressing in. Any input touches reset to 0.
        // When threshold hits, _idleBarkTimer arms the floating-text
        // bark above Clippy's head.
        const anyInput = this.input.isHeld('left') || this.input.isHeld('right')
            || this.input.isHeld('up') || this.input.isHeld('down')
            || this.input.isHeld('jump') || this.input.isHeld('shoot')
            || this.input.isHeld('special') || this.input.isHeld('grenade')
            || this.input.isHeld('shield') || this.input.isHeld('cycle')
            || this.input.isHeld('pause');
        const canBark = this.onGround && !anyInput && this.bullets.length === 0
            && this.state !== STATE.HURT && this.state !== STATE.DIE;
        if (canBark) {
            this._idleTimer++;
            if (this._idleTimer >= IDLE_BARK_THRESHOLD && this._idleBarkTimer <= 0) {
                this._idleBarkText = IDLE_BARKS[this.character][this._idleBarkIndex % IDLE_BARKS[this.character].length];
                this._idleBarkIndex++;
                this._idleBarkTimer = IDLE_BARK_DURATION;
                this._idleTimer = 0;  // re-arm window for the next bark
            }
        } else {
            this._idleTimer = 0;
        }
        if (this._idleBarkTimer > 0) this._idleBarkTimer--;

        // Climb attach: at a ladder, holding up/down enters climb
        if (level && this._atLadder(level) && (lookY !== 0 || this.state === STATE.CLIMB)) {
            this.state = STATE.CLIMB;
            this.vy = 0;
            return;
        }
        // Standing on top of one, DOWN takes him back onto it. He starts a little way
        // down, or a platform beside or across the top would hold him up.
        if (level && lookY > 0 && this.onGround && !this.aimLocked
            && this._ladderTop(level, this.y + this.h) === this.y + this.h) {
            this.state = STATE.CLIMB;
            this.vx = 0;
            this.vy = 0;
            this.y += 5;
            this.onGround = false;
            return;
        }

        // Cover: at a cover spot, hold up to crouch behind
        if (level && lookY < 0 && this.onGround && this._coverAvailable(level)) {
            this.state = STATE.COVER;
            this.onCover = true;
            // R344: track frames-in-cover for the enter/exit fade.
            this._coverT = 0;
            if (this._now('cover', 20)) audio.sfx('coverIn');      // UP still held, he is back at once after a shot
            return;
        }

        // Double-tap forward — dash attack with knife slash. Closes range,
        // brief i-frames, melee damage to enemies in path. Symmetric to backdash (C).
        this._trackTaps();
        const doubleTap = this._consumeDoubleTap();
        if (doubleTap !== 0 && this.onGround && this.state !== STATE.DASH_ATTACK) {
            this.facing = doubleTap;
            this.state = STATE.DASH_ATTACK;
            this.dashAtkTimer = DASH_ATK_FRAMES;
            this.dashAtkHits = new Set(); // each enemy hit only once per dash
            this.iFrames = Math.max(this.iFrames, DASH_ATK_FRAMES - 4);
            audio.sfx('dashAttack');
            particles.dust(this.x + this.w / 2, this.y + this.h);
            return;
        }

        // Quick-select weapon cycle (Tab / Q): rotates through held inventory.
        // MG stays in slot 0; pickups append to slots 1-3. Skipping back to
        // MG is intentional — gives the player an "emergency tap-fire" exit
        // from the overheat-able power weapons.
        if (this.input.isPressed('cycle') && this.weaponInventory && this.weaponInventory.length > 1) {
            const idx = this.weaponInventory.indexOf(this.weapon);
            const next = this.weaponInventory[(idx + 1) % this.weaponInventory.length];
            if (next !== this.weapon) {
                this.weapon = next;
                this.weaponLevel = 1;
                this.weaponTimer = -1;   // R181: persist until hit
                this.weaponPickupFlash = 18;
                audio.sfx('hudWeaponCycle');
            }
        }

        // Stealth pounce: SPECIAL while hidden (grass/water/cover) launches a
        // spin-jump arc onto the nearest enemy's head for a heavy knife strike.
        // If the strike doesn't kill, the enemy is stunned and Clippy vaults to
        // the opposite side. Refreshes one air-jump so the vault can recover
        // from pit landings.
        const hidden = this.grassHidden || this.waterHidden || this.state === STATE.COVER;
        if (this.input.isPressed('special') && hidden && this._pounceTarget && this.state !== STATE.POUNCE) {
            this._startPounce(this._pounceTarget);
            return;
        }

        // Grapple hook: SPECIAL (C) while airborne fires a line in the aim
        // direction. If it finds a solid tile within 80px, Clippy reels in
        // with i-frames during the pull. Boss-fight reposition tool.
        if (this.input.isPressed('special') && !this.onGround && this._grappleCooldown <= 0
            && this.state !== STATE.GRAPPLE && this.state !== STATE.HURT) {
            if (this._fireGrapple(level)) return;
        }

        // C button on ground — context-sensitive:
        //   1. Holding DOWN  → BACKDASH (defensive, retreat with i-frames).
        //   2. Otherwise     → KNIFE DASH attack (forward, brief i-frames,
        //      melee damage to enemies in path). The dash-attack was
        //      previously only accessible via double-tap-forward, which most
        //      players never discovered; backdash was eating every C press.
        //      Down+C keeps the defensive option for skilled play.
        if (this.input.isPressed('special') && this.onGround
            && this.state !== STATE.BACKDASH && this.state !== STATE.DASH_ATTACK) {
            if (this.input.isHeld('down')) {
                this.state = STATE.BACKDASH;
                this.backdashTimer = BACKDASH_FRAMES;
                this.iFrames = Math.max(this.iFrames, BACKDASH_FRAMES);
                audio.sfx('backdash');
                particles.dust(this.x + this.w / 2, this.y + this.h);
            } else {
                this.state = STATE.DASH_ATTACK;
                this.dashAtkTimer = DASH_ATK_FRAMES;
                this.dashAtkHits = new Set();
                this.iFrames = Math.max(this.iFrames, DASH_ATK_FRAMES - 4);
                audio.sfx('dashAttack');
                particles.dust(this.x + this.w / 2, this.y + this.h);
            }
            return;
        }

        // 360-degree aim from mouse / right-stick / keyboard axes.
        // Camera-space position of the player so mouse aim works correctly.
        const playerScreenX = this.x + this.w / 2 - this._cameraX;
        const playerScreenY = this.y + this.h / 2 - this._cameraY;
        if (lookX !== 0 && !this.input.isHeld('aimlock')) this.input.walkTakesAim?.();
        const aimInfo = this.input.aimFor(playerScreenX, playerScreenY);
        // Without a mouse or stick, the gun follows the body. Letting go of LEFT
        // must not spin Clippy round to the right, and DOWN on the ground means
        // crouch, crawl, slide or charge, not "shoot the floor". Aim lock and
        // jumping still aim down.
        const levelAim = !this.input.aimActive && !this.input.isHeld('aimlock')
            && ((lookX === 0 && lookY === 0) || (lookY > 0 && this.onGround));
        const ahead = lookX || this.facing;
        this.aim = levelAim ? { x: ahead, y: 0 } : { x: aimInfo.x, y: aimInfo.y };
        this.aimAngle = levelAim ? (ahead > 0 ? 0 : Math.PI) : aimInfo.angle;
        // Facing auto-follows horizontal aim component (so you turn toward your target)
        if (!this.input.isHeld('aimlock') && Math.abs(this.aim.x) > 0.2) {
            this.facing = this.aim.x > 0 ? 1 : -1;
        }
        if (this.input.isHeld('aimlock')) {
            this.aimLocked = true;
            this.vx *= GAME.FRICTION;
        } else {
            this.aimLocked = false;
        }

        // Horizontal movement
        const canMove = !this.aimLocked && this.state !== STATE.PRONE;
        if (canMove && lookX !== 0) {
            // Pointer/stick aim owns the gun direction while strafing.
            if (!this.input.aimActive) this.facing = lookX;
            // R418: rage boosts ground speed +50% — Clippy SPRINTS through enemies
            const rageMul = this.rageFrames > 0 ? 1.5 : 1;
            const charAccelMul = this._profile.accelMul;
            const charSpeedMul = this._profile.speedMul;
            const accel = ((this.state === STATE.CRAWL || this.state === STATE.CROUCH) ? RUN_ACCEL * 0.4 : RUN_ACCEL) * rageMul * charAccelMul * this.relicSpeedMult;
            const cap = ((this.state === STATE.CRAWL || this.state === STATE.CROUCH) ? MAX_SPEED * 0.45 : MAX_SPEED) * rageMul * charSpeedMul * this.relicSpeedMult;
            // Turn-snap: when input reverses against current momentum, kill a
            // chunk of the opposing velocity so the player doesn't ice-skate
            // through their own turnaround. Only applies on ground — keeps
            // air-control deliberate. Skip when slowing through zero so we
            // don't double-impulse.
            if (this.onGround && Math.sign(lookX) !== Math.sign(this.vx) && Math.abs(this.vx) > 0.4) {
                this.vx *= (1 - TURN_SNAP);
            }
            this.vx += lookX * accel;
            this.vx = Math.max(-cap, Math.min(cap, this.vx));
        } else {
            const airFric = GAME.AIR_FRICTION * this._profile.airFricMul;
            this.vx *= this.onGround ? GAME.FRICTION : airFric;
            if (Math.abs(this.vx) < 0.05) this.vx = 0;
        }

        // Crouch / Prone / Crawl
        if (lookY > 0 && this.onGround && !this.aimLocked) {
            if (this.input.isPressed('jump') && Math.abs(this.vx) > 0.8) {
                this._startSlide();
            } else if (Math.abs(this.vx) > 0.1) {
                // Crawl: prone + moving
                if (this.state !== STATE.CRAWL) this._enterCrawl();
            } else {
                this._enterCrouch(level);
            }
        } else if (this.state === STATE.CROUCH || this.state === STATE.PRONE || this.state === STATE.CRAWL) {
            this._exitCrouch(level);
        }

        // Normal jumps show rise/apex/fall art; air and wall jumps retain a flip.
        // This is a visual distinction only; movement and jump timing are unchanged.
        if ((this.input.isPressed('jump') || this.input.isBuffered('jump')) && this.coyote > 0
            && this.state !== STATE.SLIDE && this._setStanceHeight(STAND_HEIGHT, level)) {
            this.input.consume('jump');
            this.vy = JUMP_V * this._profile.jumpMul;
            this.onGround = false;
            this.coyote = 0;
            this.state = STATE.SPIN_JUMP;
            this.spinAngle = 0;
            this._spinJumpVisual = false;
            audio.sfx(this._sound.jump);
        }
        // Mid-air jump press — try wall-jump first, fall through to
        // double-jump if no wall. Previously these were two separate
        // `else if` branches, so the wall-jump branch matched the
        // condition but bailed without firing OR falling through —
        // double-jump never ran. Now they share one branch.
        else if (this.input.isPressed('jump') && !this.onGround
                 && this.state !== STATE.SLIDE && this.state !== STATE.BACKDASH
                 && this.state !== STATE.GRAPPLE) {
            let wallJumped = false;
            if (level) {
                const chestY = this.y + this.h / 2;
                const leftWall = level.isSolid(this.x - 2, chestY);
                const rightWall = level.isSolid(this.x + this.w + 2, chestY);
                if (leftWall || rightWall) {
                    this.input.consume('jump');
                    const kickDir = leftWall ? 1 : -1;  // away from wall
                    this.vx = kickDir * 2.6;
                    this.vy = JUMP_V * 0.88;
                    this.facing = kickDir;
                    this.airJumpsLeft = 1; // refresh — chain wall-jumps along a tall surface
                    this.state = STATE.SPIN_JUMP;
                    this.spinAngle = 0;
                    this._spinJumpVisual = true;
                    audio.sfx(this._sound.jump);
                    const dustX = this.x + (leftWall ? 0 : this.w);
                    particles.dust(dustX, this.y + this.h - 4);
                    wallJumped = true;
                }
            }
            // Double-jump — fires only if wall-jump didn't claim the press.
            if (!wallJumped && (this.airJumpsLeft || 0) > 0) {
                this.input.consume('jump');
                this.airJumpsLeft--;
                this.vy = JUMP_V * 0.85;
                this.state = STATE.SPIN_JUMP;
                this.spinAngle = 0;
                this._spinJumpVisual = true;
                audio.sfx(this._sound.jump);
                // Visual: ring puff at feet to telegraph the double-jump
                particles.dust(this.x + this.w / 2, this.y + this.h);
                for (let i = 0; i < 6; i++) {
                    const a = (i / 6) * Math.PI * 2;
                    particles.spawn(
                        this.x + this.w / 2 + Math.cos(a) * 6,
                        this.y + this.h - 2 + Math.sin(a) * 2,
                        Math.cos(a) * 0.8, Math.abs(Math.sin(a)) * 0.4,
                        8 + Math.random() * 4, '#a0c0e0', 1, 0
                    );
                }
            }
        }

        // Jump cut on release
        if (this.input.isReleased('jump') && this.vy < 0) {
            this.vy *= JUMP_CUT;
        }

        // Shoot — with R216 MG charge mechanic.
        // Charge gate is HOLD-DOWN + SHOOT. Original "stand still + shoot"
        // gate broke the most common firing posture (standing still and
        // tapping fire), so charge now requires a deliberate modifier:
        // the player crouches (DOWN held) while holding fire. Releasing
        // shoot after full charge fires the fat bullet.
        const CHARGE_FULL = 45;
        const eligible = this.weapon === 'MG'
            && this.onGround
            && ax.y > 0.5
            && this.mgVentLock <= 0;
        if (eligible && this.input.isHeld('shoot')) {
            // Charging — don't spam-fire while building up.
            this._chargeTimer++;
            // Not on the first tick: a tap from a crouch is an ordinary shot.
            if (this._chargeTimer === 10) audio.sfx('mgCharge');
            if (this._chargeTimer >= CHARGE_FULL && !this._chargeActive) {
                this._chargeActive = true;
                audio.sfx('gunCock');      // full: let go
            }
            // While charging, suppress normal MG fire by not calling _shoot.
            return;
        }
        // Releasing DOWN and SHOOT together still discharges the shot that
        // was charged while crouching; jumping or swapping weapons cancels it.
        if (this.weapon === 'MG' && this.onGround && this.mgVentLock <= 0
            && this._chargeTimer > 0 && this.input.isReleased('shoot')) {
            if (this._chargeActive) {
                this._fireChargedMG(level);
                this.fireCooldown = 20;
            } else if (this.fireCooldown <= 0) {
                this._shoot(level);
            }
            this._endCharge();
            return;
        }
        // Releasing before full charge, jumping, or changing weapons clears
        // the meter. Separate taps cannot bank fragments of a charged shot.
        if (!eligible || !this.input.isHeld('shoot')) {
            this._endCharge();
        }
        if (this.input.isHeld('shoot') && this.fireCooldown <= 0) {
            this._shoot(level);
        }
    }

    _trackTaps() {
        const ax = this.input.axis();
        if (this.input.isPressed('right')) this.tapHistory.push({ dir: 1, t: 0 });
        if (this.input.isPressed('left'))  this.tapHistory.push({ dir: -1, t: 0 });
        // R321 perf: in-place tick + shift instead of `.filter()` which
        // allocates a new array every frame. tapHistory is tiny (~2-3
        // entries) but this fires 60 times/sec; cheap allocation × 60 ×
        // every player session is real GC pressure over time.
        const th = this.tapHistory;
        let writeIdx = 0;
        for (let i = 0; i < th.length; i++) {
            th[i].t++;
            if (th[i].t < DOUBLE_TAP_WINDOW) {
                if (writeIdx !== i) th[writeIdx] = th[i];
                writeIdx++;
            }
        }
        th.length = writeIdx;
    }
    _consumeDoubleTap() {
        if (this.tapHistory.length < 2) return 0;
        const a = this.tapHistory[this.tapHistory.length - 2];
        const b = this.tapHistory[this.tapHistory.length - 1];
        if (a.dir === b.dir && a.t < DOUBLE_TAP_WINDOW && b.t > 2) {
            this.tapHistory.length = 0;
            return a.dir;
        }
        return 0;
    }

    _enterCrawl() {
        this.state = STATE.CRAWL;
        this._setStanceHeight(PRONE_HEIGHT);
    }

    _handleClimb(level) {
        const ax = this.input.axis();
        this.vy = ax.y * CLIMB_SPEED;
        this.vx = ax.x * CLIMB_SPEED * 0.4;
        // Going straight up or down he moves to the middle, or his shoulder catches on
        // whatever is built beside the ladder.
        if (ax.x === 0 && ax.y !== 0) {
            const mid = this.x + this.w / 2;
            const off = (Math.floor(mid / GAME.TILE) + 0.5) * GAME.TILE - mid;
            this.vx = Math.max(-1, Math.min(1, off));
        }
        // The last step up puts him on top.
        const top = this._ladderTop(level, this.y + this.h - 1);
        if (top != null && ax.y < 0 && this.y + this.h + this.vy <= top) {
            this.y = top - this.h;
            this.vy = 0;
            this.onGround = true;
        }
        // Animation cycles only while moving
        if (Math.abs(this.vy) > 0.1) {
            this.animFrame += 0.4;
            // Rung tick — fires every ~14 ticks while ascending or descending.
            // Idle on a ladder stays silent; ax.y === 0 is held without movement.
            this._climbTick = (this._climbTick || 0) + 1;
            if (this._climbTick >= 14) {
                this._climbTick = 0;
                audio.sfx(this._ground.rung || 'climbRung');
            }
        } else {
            this._climbTick = 0;
        }
        // Jump while climbing detaches
        if (this.input.isPressed('jump')) {
            this.input.consume('jump');
            this.state = STATE.JUMP;
            this.vy = JUMP_V * 0.7;
            this.onLadder = false;
            audio.sfx(this._sound.jump);
        }
        // Off at the top, the bottom or the side. While his feet are on a rung he holds on.
        if (!this._atLadder(level) && this._ladderTop(level, this.y + this.h - 1) == null) {
            this.state = STATE.IDLE;
            this.onLadder = false;
        }
        // Shoot while climbing (Contra)
        if (this.input.isHeld('shoot') && this.fireCooldown <= 0) {
            this._shoot(level);
        }
    }

    _atLadder(level) {
        const px = this.x + this.w / 2;
        const py = this.y + this.h / 2;
        return level.tileAt(px, py) === 3 /* TILE.LADDER */;
    }

    // The upper end of the ladder that is at height y under his middle, or null. A platform
    // laid across the top (KEYNOTE HALL, by the mixing consoles) is its last rung.
    _ladderTop(level, y) {
        const T = GAME.TILE;
        const at = (row) => level.tileAt(this.x + this.w / 2, row * T);
        let row = Math.floor(y / T);
        if (at(row) === 2 && at(row + 1) === 3) return row * T;
        if (at(row) !== 3) return null;
        while (at(row - 1) === 3) row--;
        return (at(row - 1) === 2 ? row - 1 : row) * T;
    }

    _coverAvailable(level) {
        // Probe at the player's bottom-pixel. Cover tiles sit at the row that
        // the player's feet occupy (the row just above the solid floor).
        // Check a 3-tile-wide band so the player doesn't have to stand on
        // the exact pixel — anywhere within an 8px lateral tolerance counts.
        const py = this.y + this.h - 1;
        const cxs = [this.x + this.w / 2, this.x + 2, this.x + this.w - 2];
        for (const px of cxs) {
            if (level.tileAt(px, py) === 7 /* TILE.COVER */) return true;
        }
        return false;
    }

    // For HUD hint: true if there's a cover tile within ~1 tile of the player,
    // so we can show "↑ HIDE" before they're standing on top of it.
    _coverNearby(level) {
        const py = this.y + this.h - 1;
        for (let dx = -16; dx <= 16; dx += 4) {
            if (level.tileAt(this.x + this.w / 2 + dx, py) === 7) return true;
        }
        return false;
    }

    _axisToAim(x, y) {
        if (x > 0 && y < 0) return AIM.UP_RIGHT;
        if (x < 0 && y < 0) return AIM.UP_LEFT;
        if (x > 0 && y > 0) return AIM.DOWN_RIGHT;
        if (x < 0 && y > 0) return AIM.DOWN_LEFT;
        if (x === 0 && y < 0) return AIM.UP;
        if (x === 0 && y > 0) return AIM.DOWN;
        if (x > 0) return AIM.RIGHT;
        if (x < 0) return AIM.LEFT;
        return this.facing > 0 ? AIM.RIGHT : AIM.LEFT;
    }

    // Keep the soles in place when changing posture. Growing downward made
    // crouches briefly float, then pop into floors when the player stood up.
    // Solid overhead terrain keeps the player low until they crawl clear;
    // one-way platforms correctly do not block standing up through them.
    _setStanceHeight(height, level = null) {
        if (height === this.h) return true;
        const nextY = this.y + this.h - height;
        if (height > this.h && level) {
            for (let py = nextY; py < this.y; py++) {
                if (level.isSolid(this.x + 1, py) || level.isSolid(this.x + this.w - 2, py)) return false;
            }
        }
        this.y = nextY;
        this.h = height;
        return true;
    }

    // TAG: he comes in where the other one was, and as low. Where there is room he stands up
    // by himself. At full height his feet were below a thin platform, through which he fell,
    // or his head was in the block above him.
    takePlaceOf(other) {
        this.x = other.x;
        this.y = other.y;
        this.h = other.h;
        this.facing = other.facing;
        if (this.h < STAND_HEIGHT) this.state = this.h > PRONE_HEIGHT ? STATE.CROUCH : STATE.CRAWL;
    }

    _enterCrouch(level = null) {
        if (this.state !== STATE.CROUCH && this.state !== STATE.PRONE) {
            if (this._setStanceHeight(STAND_HEIGHT - 4, level)) this.state = STATE.CROUCH;
        }
    }
    _exitCrouch(level = null) {
        if (this.state === STATE.CROUCH || this.state === STATE.PRONE || this.state === STATE.CRAWL) {
            if (this._setStanceHeight(STAND_HEIGHT, level)) this.state = STATE.IDLE;
        }
    }
    _startSlide() {
        this.state = STATE.SLIDE;
        this._setStanceHeight(PRONE_HEIGHT);
        this.input.consume('jump');
        this.slideTimer = SLIDE_FRAMES;
        this.iFrames = Math.max(this.iFrames, SLIDE_FRAMES); // brief invincibility
        audio.sfx(this._sound.slide);
        particles.dust(this.x + this.w / 2, this.y + this.h);
        // R568e: Bonzi's shoulder-charge tracks hit enemies per charge so a
        // single charge can chain through a crowd but not double-hit one enemy.
        if (this.character === 'bonzi') this._chargeHits = new Set();
    }
    _endSlide(level = null) {
        const standing = this._setStanceHeight(STAND_HEIGHT, level);
        this.state = standing ? STATE.IDLE : STATE.CRAWL;
        // Settling dust puff at the stop point — sells the "skidded to a halt"
        // beat. Small burst centered at feet, biased opposite the slide
        // direction so the dust kicks back behind the player.
        const cx = this.x + this.w / 2;
        const cy = this.y + this.h - 1;
        for (let i = 0; i < 5; i++) {
            const dx = -this.facing * (0.6 + Math.random() * 0.4) + (Math.random() - 0.5) * 0.3;
            const dy = -0.4 - Math.random() * 0.3;
            particles.spawn(cx, cy, dx, dy, 10 + Math.random() * 4, '#c0a080', 1, 0.05);
        }
        return standing;
    }

    _updateState() {
        // HURT has a timer — when it drains, fall through to normal state
        // routing instead of leaving the player frozen-in-pain forever.
        // _hurt() sets hurtTimer = HURT_FRAMES (36); when it ticks to 0
        // physics resumes normally but the visual stuck in 'hurt' pose
        // and any state-gated input (e.g. grapple) stays blocked.
        if (this.state === STATE.HURT && this.hurtTimer <= 0) {
            this.state = STATE.IDLE;
            // fall through to the standard physics-driven router below
        }
        // Defensive grapple-anchor cleanup: any path that leaves GRAPPLE
        // state without going through the explicit release (e.g. hurt during
        // pull, state machine fallthrough) would leave a stale anchor that
        // the draw routine keeps rendering as a line. Drop it here.
        if (this.state !== STATE.GRAPPLE && this._grappleAnchor) {
            this._grappleAnchor = null;
            this._grapplePhase = null;
            this._grappleTimer = 0;
            this._grappleStuck = 0;
        }
        // Same defense for the ledge anchor: hurt during a ledge hang would
        // set state=HURT but leave the anchor live, causing the next airborne
        // frame to potentially re-grab the same ledge mid-knockback. Clear
        // whenever state isn't a ledge state.
        if (this.state !== STATE.LEDGE_HANG && this.state !== STATE.LEDGE_CLIMB
            && this._ledgeAnchor) {
            this._ledgeAnchor = null;
            this._ledgeFacing = 0;
            this._ledgeClimbT = 0;
        }
        // Self-heal: if state is GRAPPLE but the anchor is missing, OR
        // LEDGE_HANG/CLIMB without an anchor, the player is "owned" by an
        // impossible state and cannot move. Force back to a sane state so
        // input resumes. The "stuck — can only jump" symptom maps to exactly
        // this trap.
        if ((this.state === STATE.GRAPPLE && !this._grappleAnchor)
         || ((this.state === STATE.LEDGE_HANG || this.state === STATE.LEDGE_CLIMB)
             && !this._ledgeAnchor)) {
            this.state = this.onGround ? STATE.IDLE : STATE.FALL;
        }
        // States that own themselves
        const owned = [STATE.SLIDE, STATE.CROUCH, STATE.PRONE, STATE.CRAWL,
                       STATE.HURT, STATE.DIE, STATE.ROLL, STATE.DASH_ATTACK,
                       STATE.BACKDASH, STATE.CLIMB, STATE.COVER, STATE.SPIN_JUMP,
                       STATE.GRAPPLE, STATE.POUNCE,
                       STATE.LEDGE_HANG, STATE.LEDGE_CLIMB];
        if (owned.includes(this.state)) {
            // Reset spin-jump if we land
            if (this.state === STATE.SPIN_JUMP && this.onGround) {
                this.state = STATE.IDLE;
                this.spinAngle = 0;
            }
            return;
        }
        if (!this.onGround) {
            this.state = this.vy < 0 ? STATE.JUMP : STATE.FALL;
        } else if (Math.abs(this.vx) > 0.2) {
            this.state = STATE.RUN;
        } else {
            this.state = STATE.IDLE;
        }
    }

    _updateAnim() {
        // Ladder animation advances with actual climbing in _handleClimb.
        // Keeping this generic idle clock out prevents hands cycling at rest.
        if (this.state === STATE.CLIMB) return;
        this.animTimer++;
        // Run cycle speed scales with horizontal velocity so a sprint frame-
        // cycles faster than a creep. Falls to 12-frame idle when not running.
        let speed = 12;
        if (this.state === STATE.RUN) {
            const v = Math.abs(this.vx);
            // 6 frames at low speed → 3 frames at max speed. Sells acceleration.
            speed = Math.max(3, Math.round(6 - v * 1.5));
        }
        if (this.animTimer >= speed) {
            this.animTimer = 0;
            this.animFrame = (this.animFrame + 1) % 1024;
        }
    }

    // R216: MG charged shot. Fired only via _handleInput's charge
    // branch after CHARGE_FULL frames of standing-still hold. Bullet
    // is 3× damage, piercing, fat (visible larger), white-hot color,
    // single shot. Plays a heavier muzzle FX + screen-shake to sell
    // the recoil so the moment of release feels earned.
    _fireChargedMG(level = null) {
        const w = WEAPON.MG;
        this._beginShotRecoil(this.aim.x, this.aim.y, true);
        const mz = this._shotOrigin(level);
        const baseX = mz.x, baseY = mz.y;
        const origin = this._damageOrigin(level);
        const { x: ndx, y: ndy } = this._shotDirection(origin);
        const sp = w.bulletSpeed * 1.3;
        const tier = this.combo >= 50 ? 3 : this.combo >= 25 ? 2 : this.combo >= 10 ? 1 : 0;
        const COMBO_MULT = [1, 1.25, 1.5, 2.0];
        const comboMult = COMBO_MULT[tier] * this._overchargeMult() * this.damageDealtMult * this.relicDmgMult;
        this.bullets.push({
            x: origin.x, y: origin.y,
            ...shotLead(mz, origin, ndx, ndy),
            vx: ndx * sp, vy: ndy * sp,
            damage: w.damage * 3 * (1 + (this.weaponLevel - 1) * 0.5) * comboMult,
            color: '#ffffff',
            weapon: 'MG',
            comboTier: tier,
            life: 80,
            piercing: true,   // punches through anything in its line
            hits: new Set(),
            volley: this.shotsFired,
            _charged: true,    // flag so onBulletHit can render bigger hit FX
        });
        particles.muzzleFlash(baseX, baseY, ndx, ndy, '#ffffff');
        particles.muzzleFlashSprite(baseX, baseY, ndx, ndy, 'fx_muzzle', this);
        // Extra burst — bright ring scatter at muzzle.
        for (let i = 0; i < 12; i++) {
            const a = Math.random() * Math.PI * 2;
            particles.spawn(
                baseX, baseY,
                Math.cos(a) * (1.5 + Math.random() * 1.5),
                Math.sin(a) * (1.5 + Math.random() * 1.5),
                12 + Math.random() * 8,
                '#ffe070', 1.4, 0
            );
        }
        // R257: dedicated charged-MG SFX. Was 'thunder' but after R251 made
        // the thunder weapon's SFX a real thunderclap, the charged MG shot
        // sounded like the THUNDER weapon. mgCharged is a capacitor-whine
        // pre-roll + heavy MG bark — reads as "stored energy released".
        audio.sfx('mgCharged');
        this.shotsFired++;
        this.requestShake = Math.max(this.requestShake || 0, 2.5);
        // Push Clippy back a touch for kickback feel.
        this.vx -= ndx * 1.2;
    }

    // ---------- shooting ----------
    _shoot(level = null) {
        // MG-only overheat gate: while venting, the gun is locked.
        if (this.weapon === 'MG' && this.mgVentLock > 0) {
            this.fireCooldown = 2; // small cooldown so we don't poll constantly
            return;
        }
        // R568d (slice 4): BANANA pre-check. If Bonzi has any stuck goo and
        // presses fire again, that 2nd shot mass-detonates EVERYTHING instead
        // of firing a new projectile. This is the signature banana mechanic
        // — players choose between "stack more goo for a bigger boom" and
        // "trigger now". Returns early; cooldown gates the next fire.
        if (this.weapon === 'BANANA') {
            const stuckBananas = this.bullets.filter(b => b.banana && b.stuck);
            if (stuckBananas.length > 0) {
                for (const b of stuckBananas) this._detonateBanana(b);
                // Remove every stuck banana that we just detonated.
                this.bullets = this.bullets.filter(b => !(b.banana && b.stuck));
                this.fireCooldown = Math.max(2, Math.round(WEAPON.BANANA.fireRate * this.relicFireMult));
                if (stuckBananas.length > 1) audio.sfx('bananaDetonateChain');
                return;
            }
        }
        const w = WEAPON[this.weapon];
        let rate = Math.max(2, Math.round(w.fireRate - this.weaponLevel * 1.5));
        // R418: rage halves fire rate (minimum 2)
        if (this.rageFrames > 0) rate = Math.max(2, Math.floor(rate / 2));
        // R606: overcharge speeds up the cadence too (minimum 2)
        if (this.overchargeFrames > 0) rate = Math.max(2, Math.floor(rate * OVERCHARGE_FIRE_SCALE));
        // R610: relic fire-rate trade (HAIR TRIGGER faster <1 / VAMPIRE etc. slower >1)
        if (this.relicFireMult !== 1) rate = Math.max(2, Math.round(rate * this.relicFireMult));
        this.fireCooldown = rate;
        if (this.weapon === 'MG') {
            // 8 per round at the normal five-frame cadence, less when a boost fires
            // faster. Charged by the round, RAGE and overcharge overheated the gun
            // within a second or two and spent their few seconds venting.
            this.mgHeat = Math.min(100, this.mgHeat + 8 * Math.min(1, rate / 5));
            if (this.mgHeat >= 100) {
                this.mgVentLock = 30;
                this.mgHeat = 100;
                // R258: dedicated overheat SFX (was reusing 'comboBreak'
                // which is for combo-streak loss — different event).
                audio.sfx('mgOverheat');
                // Steam vent puff from the barrel — short white burst.
                const mz = this._muzzleWorldPos();
                for (let i = 0; i < 8; i++) {
                    particles.spawn(
                        mz.x, mz.y,
                        (Math.random() - 0.5) * 1.2,
                        -0.4 - Math.random() * 0.6,
                        16 + Math.random() * 8,
                        '#f0f0ff', 1, -0.06
                    );
                }
                return; // don't fire the shot that triggered the lock
            }
        }

        // Combo damage multiplier — bullets get stronger as the player
        // sustains a kill streak. Tiers: <10 = 1x (white-tier), 10-24 = 1.25x
        // (gold), 25-49 = 1.5x (orange), 50+ = 2x (white-hot). Bullet color
        // shifts to telegraph the tier so the player sees the bonus active.
        const tier = this.combo >= 50 ? 3 : this.combo >= 25 ? 2 : this.combo >= 10 ? 1 : 0;
        const COMBO_MULT = [1, 1.25, 1.5, 2.0];
        const COMBO_COLOR = [w.color, '#ffe070', '#ff9030', '#ffffff'];
        const comboMult = COMBO_MULT[tier] * this._overchargeMult() * this.damageDealtMult * this.relicDmgMult;
        // R606: overcharge tints bullets molten-gold so the boost reads on-screen.
        const bulletColor = this.overchargeFrames > 0 ? '#ffd040' : COMBO_COLOR[tier];

        const fire = (vx, vy) => {
            const b = {
                x: origin.x, y: origin.y,
                ...lead,
                vx, vy,
                damage: w.damage * (1 + (this.weaponLevel - 1) * 0.5) * comboMult,
                color: bulletColor,
                weapon: this.weapon,
                comboTier: tier,
                life: 60,
                piercing: w.piercing || false,
                homing: w.homing || false,
                chain: w.chain || false,
                dot: w.dot || false,
                hits: new Set(),
                volley: this.shotsFired,    // see _shotLands
            };
            this.bullets.push(b);
        };

        const sp = w.bulletSpeed;
        // Establish the firing pose and kick BEFORE sampling its painted lip.
        this._beginShotRecoil(this.aim.x, this.aim.y);
        const mz = this._shotOrigin(level);
        const baseX = mz.x, baseY = mz.y;   // painted barrel: flash, smoke, bolt start
        const origin = this._damageOrigin(level);
        const { x: ndx, y: ndy } = this._shotDirection(origin);
        const lead = shotLead(mz, origin, ndx, ndy);

        if (this.weapon === 'SPREAD') {
            const shotsN = w.shots + this.weaponLevel - 1;
            for (let i = 0; i < shotsN; i++) {
                // Keep upgraded volleys centered on the reticle too. Using
                // the base count made each extra pellet bias the fan down.
                const ang = (i - (shotsN - 1) / 2) * w.spread;
                const cos = Math.cos(ang), sin = Math.sin(ang);
                fire(ndx * sp * cos - ndy * sp * sin, ndx * sp * sin + ndy * sp * cos);
            }
        } else if (this.weapon === 'BANANA') {
            // Straight to where he aims. It used to climb all the way, over crates and
            // whatever stands on the ground, and past the crosshair. The blob marks itself
            // as banana on creation; sticky behavior is handled by onBulletHit + _updateBullets.
            fire(ndx * sp, ndy * sp);
            const b = this.bullets[this.bullets.length - 1];
            b.banana = true;
            b.life = 90;   // travel time before forced auto-detonate in air
        } else if (this.weapon === 'SHOTGUN') {
            // Tight cone — fire `shots` pellets within ±spread radians,
            // each with short life so range falls off naturally. Per-pellet
            // damage is heavy; total burst damage is brutal at point-blank.
            const shotsN = w.shots + Math.floor((this.weaponLevel - 1) / 2);
            for (let i = 0; i < shotsN; i++) {
                const ang = (Math.random() - 0.5) * w.spread * 2;
                const cos = Math.cos(ang), sin = Math.sin(ang);
                fire(ndx * sp * cos - ndy * sp * sin, ndx * sp * sin + ndy * sp * cos);
                this.bullets[this.bullets.length - 1].life = w.life;
            }
        } else if (this.weapon === 'CHAINSAW') {
            this._tickChainsaw(level);
        } else if (this.weapon === 'THUNDER') {
            // Hit-scan along the aim ray. Walks MAX_RANGE px out from the
            // muzzle, sampling each STEP px. Every enemy AABB the ray pierces
            // takes damage immediately (chain lightning). Ray stops at the
            // first solid tile. A decorative bullet at the bolt terminus
            // carries the visual zigzag for `life` frames — it deals NO
            // damage itself; damage was applied at fire-time below.
            //
            // Was previously a single piercing bullet sitting at the target
            // that ticked once for 4 damage then idle-decayed (b.hits.has(e)
            // blocked subsequent ticks). That made THUNDER feel inert in
            // testing despite the dramatic visual. Now: scan the ray, apply
            // chain damage to every enemy on it, then spawn the bolt as
            // pure visual.
            // R275: longer hit range + wider damage band. Was 220/6 — too
            // short for the screen-width visual bolt. Now 320px range and
            // 12px half-width so the swath matches what the player SEES
            // (the bolt visibly stretches across most of the screen).
            const MAX_RANGE = 320;
            const STEP = 4;
            const HALF_WIDTH = 12;
            const game = (typeof window !== 'undefined') ? window.__game : null;
            const lvl = level || game?.level || null;
            const enemies = game?.enemies?.enemies || [];
            let hitX = origin.x + ndx * MAX_RANGE;
            let hitY = origin.y + ndy * MAX_RANGE;
            const struck = new Set();
            const thunderDmg = w.damage * (1 + (this.weaponLevel - 1) * 0.5) * comboMult;
            // Perpendicular axis to the aim ray, used for the band test.
            const perpX = -ndy, perpY = ndx;
            // The bolt's band touches a box when the box's centre is this close
            // to the ray. Measured across the ray, not by the box's short side:
            // that let a level bolt run straight through the tall, thin bosses.
            const reach = (box) => HALF_WIDTH + (Math.abs(perpX) * box.w + Math.abs(perpY) * box.h) / 2;
            // R298: THUNDER decorative-bullet has damage=0, so crates + walls
            // never took damage when struck by lightning. Iterate the pickup
            // manager's crates + walls in the same ray-walk loop so the visual
            // "lightning hits crate" reads as "lightning destroys crate."
            const crates = game?.pickups?.crates || [];
            const walls  = game?.pickups?.walls || [];
            for (let s = STEP; s <= MAX_RANGE; s += STEP) {
                const sx = origin.x + ndx * s;
                const sy = origin.y + ndy * s;
                if (lvl && lvl.isSolid && lvl.isSolid(sx, sy)) {
                    // R298: only stop the ray at a TRUE tile wall, not a
                    // breakable wall — let the bolt continue past the wall
                    // and still keep the wall in the damage list below.
                    const onBreakable = lvl._wallSolidCheck && lvl._wallSolidCheck(sx, sy);
                    if (!onBreakable) { hitX = sx; hitY = sy; break; }
                }
                // R298: crate hits at this depth
                for (const c of crates) {
                    if (!c.alive || struck.has(c)) continue;
                    const ccx = c.x + c.w / 2, ccy = c.y + c.h / 2;
                    const axial = (ccx - origin.x) * ndx + (ccy - origin.y) * ndy;
                    if (axial < 0 || axial > s + STEP) continue;
                    const perp = Math.abs((ccx - origin.x) * perpX + (ccy - origin.y) * perpY);
                    if (perp <= reach(c)) {
                        struck.add(c);
                        c.hp -= thunderDmg;
                        c.hitFlash = 4;
                        if (c.hp <= 0) {
                            c.alive = false;
                            particles.explosion(ccx, ccy, '#604030', 12);
                            audio.sfxFrom('crateBreak', ccx);
                            // Spawn the crate's drop
                            if (c.drop && game?.pickups?.spawn) {
                                game.pickups.spawn(ccx - 4, ccy - 4, c.drop);
                            }
                        } else {
                            audio.sfxFrom('crateHit', ccx);
                        }
                    }
                }
                // R298: breakable-wall hits at this depth
                for (const wall of walls) {
                    if (!wall.alive || struck.has(wall)) continue;
                    const wcx = wall.x + wall.w / 2, wcy = wall.y + wall.h / 2;
                    const axial = (wcx - origin.x) * ndx + (wcy - origin.y) * ndy;
                    if (axial < 0 || axial > s + STEP) continue;
                    const perp = Math.abs((wcx - origin.x) * perpX + (wcy - origin.y) * perpY);
                    if (perp <= reach(wall)) {
                        struck.add(wall);
                        wall.hp -= thunderDmg;
                        wall.hitFlash = 5;
                        wall.cracks = Math.min(3, Math.floor((6 - wall.hp) / 2));
                        if (wall.hp <= 0) {
                            wall.alive = false;
                            particles.explosion(wcx, wcy, '#604030', 16);
                            audio.sfxFrom('wallBreak', wcx);
                            if (wall.drop && game?.pickups?.spawn) {
                                game.pickups.spawn(wcx - 4, wcy - 4, wall.drop);
                            }
                        } else {
                            audio.sfxFrom(this._ground.shot, wcx);
                        }
                    }
                }
                for (const e of enemies) {
                    if (!e.alive || struck.has(e)) continue;
                    // R239: AABB-vs-band test, see reach(). Axial distance is enforced
                    // by the existing step loop (s within [STEP, MAX_RANGE]).
                    const body = e.hurtBox?.() || e;
                    const ecx = body.x + body.w / 2;
                    const ecy = body.y + body.h / 2;
                    const axial = (ecx - origin.x) * ndx + (ecy - origin.y) * ndy;
                    // Skip enemies behind the muzzle or beyond the current step
                    // window — keeps the bolt feeling like a forward-fired ray.
                    if (axial < 0 || axial > s + STEP) continue;
                    const perp = Math.abs((ecx - origin.x) * perpX + (ecy - origin.y) * perpY);
                    if (perp <= reach(body)) {
                        struck.add(e);
                        // Defensive: smoke probes inject plain-object enemies
                        // without .hurt to verify ray geometry. Treat those as
                        // "ray hits" but skip damage application so the probe
                        // (and any future non-Enemy collidable) doesn't crash.
                        if (typeof e.hurt !== 'function') {
                            if (struck.size === 1) { hitX = e.x + e.w / 2; hitY = e.y + e.h / 2; }
                            if (struck.size >= 3) { s = MAX_RANGE + 1; break; }
                            continue;
                        }
                        const knockDir = ndx > 0 ? 1 : (ndx < 0 ? -1 : (e.x < this.x ? 1 : -1));
                        const stunned = (e._stunTimer || 0) > 0;
                        const dmg = stunned ? thunderDmg * 1.5 : thunderDmg;
                        const killed = e.hurt(dmg, knockDir, { knockBack: 2.0 });
                        // Synthesize a bullet stand-in so onBulletHit's
                        // bookkeeping (dmgDealt totals, hit-burst particle,
                        // damage-number popup, kill-credit + combo) all
                        // runs identically to a normal weapon hit.
                        const fakeBullet = {
                            weapon: 'THUNDER',
                            x: e.x + e.w / 2, y: e.y + e.h / 2,
                            color: w.color,
                            damage: dmg,
                            comboTier: tier,
                            piercing: true,
                            hits: struck,  // shared so capping still applies
                        };
                        this.onBulletHit(fakeBullet, e, killed);
                        // Terminate the visual bolt at the FIRST enemy hit so
                        // the zigzag reads as "bolt anchored in target".
                        if (struck.size === 1) { hitX = e.x + e.w / 2; hitY = e.y + e.h / 2; }
                        if (struck.size >= 3) { s = MAX_RANGE + 1; break; }
                    }
                }
                if (s > MAX_RANGE) break;
            }
            // Spawn the decorative bolt bullet. damage=0, vx=vy=0, piercing
            // and hits pre-filled so EnemyManager skips it during its
            // bullet-vs-enemy pass (damage was already applied above).
            fire(0, 0);
            const tb = this.bullets[this.bullets.length - 1];
            tb.x = hitX;
            tb.y = hitY;
            tb.chainStartX = baseX;
            tb.chainStartY = baseY;
            tb.boltX = hitX;
            tb.boltY = hitY;
            tb.piercing = true;
            tb.damage = 0;
            tb.life = THUNDER_BOLT_LIFE;
            // The after-image never participates in projectile collisions.
            tb.hits = struck;
            tb._decorative = true;
            this._hitArcSwitch(lvl, hitX, hitY, tb.color);
        } else {
            const j = (Math.random() - 0.5) * (w.spread || 0) * sp;
            fire(ndx * sp + (Math.abs(ndy) < 0.1 ? 0 : j), ndy * sp + (Math.abs(ndx) < 0.1 ? 0 : j));
        }

        // Muzzle effects + recoil + shell ejection. CHAINSAW skips —
        // melee weapon, no muzzle, no shell. SFX still plays so the rev
        // loop ticks while the player holds shoot.
        if (this.weapon !== 'CHAINSAW') {
            particles.muzzleFlash(baseX, baseY, ndx, ndy, w.color, this.weapon);
            // R646: painted muzzle flash. The shotgun and the launcher have the fatter
            // one, laser and thunder a cold star. The flame is its own.
            const flash = { MG: 'fx_muzzle', SPREAD: 'fx_muzzle', SHOTGUN: 'fx_muzzle_shotgun', HOMING: 'fx_muzzle_shotgun' }[this.weapon];
            if (flash) particles.muzzleFlashSprite(baseX, baseY, ndx, ndy, flash, this);
            else if (this.weapon === 'LASER' || this.weapon === 'THUNDER') particles.muzzleStar(baseX, baseY, 'fx_spark_cold', this);
            // Pass floorY when grounded so the shell bounces + settles on the
            // ground tile beneath Clippy instead of falling forever.
            if (this.weapon === 'MG' || this.weapon === 'SPREAD' || this.weapon === 'SHOTGUN') {
                const shellFloor = this.onGround ? this.y + this.h : null;
                particles.shellEject(this.x + this.w / 2 - this.facing * 2, this.y + 8,
                    this.facing, shellFloor, this.weapon === 'SHOTGUN', this._ground.hard ? this._caseLands : null);
            }
        }
        // The saw roars on for as long as it is asked for now and then (recorded.js: hold).
        if (this.weapon !== 'CHAINSAW' || this._chainsawSfxCooldown <= 0) {
            audio.sfx(w.sound);
            if (this.weapon === 'CHAINSAW') this._chainsawSfxCooldown = 6;
        }
        this.shotsFired++;
        // Camera kick on each shot. Only THUNDER actually shakes — the smaller
        // kicks at 0.5-0.9 stacked into a constant tremor during sustained MG fire,
        // which read as twitch rather than weight. Recoil now lives in muzzle FX +
        // shell ejection, not in the camera. SHOTGUN gets a small kick so the
        // blast reads as heavier than MG without becoming a tremor.
        const kickMap = { THUNDER: 2.0, SHOTGUN: 1.2 };
        const kick = kickMap[this.weapon] || 0;
        if (kick) this.requestShake = Math.max(this.requestShake || 0, kick);
    }

    _beginShotRecoil(dx, dy, charged = false) {
        this.recoilTimer = charged ? 12 : 6;
        this._shotRecoil = {
            weapon: charged ? 'CHARGED' : this.weapon,
            color: charged ? '#ffffff' : SHOT_LIGHT[this.weapon] || WEAPON[this.weapon].color,
            dx, dy, duration: this.recoilTimer,
        };
    }

    _shotRecoilOffset() {
        if (this.recoilTimer <= 0 || !this._shotRecoil || options.get('reducedMotion')) {
            return { x: 0, y: 0 };
        }
        const shot = this._shotRecoil;
        const feel = RECOIL_FEEL[shot.weapon] || RECOIL_FEEL.MG;
        const settle = Math.pow(Math.min(1, this.recoilTimer / shot.duration), feel.recovery);
        // Freeze the shot's direction: turning immediately after firing must
        // not flip the already-playing kick to the other side of the body.
        return {
            x: -shot.dx * feel.kick * settle,
            y: (-shot.dy * feel.kick - Math.abs(shot.dx) * feel.lift) * settle,
        };
    }

    // R180: shield tick. Reads `shield` input each frame and manages charge,
    // cooldown, and visual timers. Shield states cascade through:
    //   1. shieldCooldown > 0  → cannot raise; tick down
    //   2. shieldCharge == 0 + button held → still cannot raise (break must
    //      complete the cooldown first)
    //   3. button held + charge > 0 + no cooldown → shieldActive=true
    //   4. inactive + no recent hit → recharge slowly back to full
    // Hits are applied via hurt()'s shieldActive short-circuit; this tick
    // does NOT consume charge directly.
    _tickShield() {
        // Tick down break/flash animation timers regardless of state.
        if (this.shieldBreakTimer > 0) this.shieldBreakTimer--;
        if (this.shieldFlashTimer > 0) this.shieldFlashTimer--;
        // Cooldown is the post-break lockout.
        if (this.shieldCooldown > 0) {
            this.shieldCooldown--;
            this.shieldActive = false;
            if (this.shieldCooldown === 0) {
                // Cooldown ended — start refilling immediately so the player
                // doesn't sit with 0 charge waiting indefinitely. Audio cue.
                this.shieldCharge = 0.0001;  // non-zero so recharge takes over
                audio.sfxAt('shieldUp', 0.5);
            }
            return;
        }
        // Recharge: once enough hit-free time has passed AND shield is NOT
        // currently raised, refill charge up to SHIELD_MAX.
        if (!this.shieldActive && this.hurtTimer <= 0 && this.shieldCharge < SHIELD_MAX) {
            // Gate on recent-hit timer (re-using hurtTimer < threshold as a
            // proxy — hurtTimer drains over 36f after a hit, so if it's been
            // longer than SHIELD_RECHARGE_DELAY since the last hit we're safe.
            this._shieldNoHitFrames = (this._shieldNoHitFrames || 0) + 1;
            if (this._shieldNoHitFrames >= SHIELD_RECHARGE_DELAY) {
                this.shieldCharge = Math.min(SHIELD_MAX, this.shieldCharge + SHIELD_RECHARGE_RATE);
            }
        }
        // Read shield input. Held button + charge > 0 + not in a blocked
        // state = active. Gate out states where the bubble would look weird
        // (death, hurt knockback, pre-jump squash) — but allow during cover
        // / grapple / climb so the player can defensively reposition.
        const blocked = this.state === STATE.DIE
                     || this.state === STATE.HURT
                     || this.state === STATE.POUNCE
                     || this.state === STATE.DASH_ATTACK
                     || this.shieldCharge <= 0;
        const held = this.input.held.has('shield');
        if (held && !blocked && !this.shieldActive) audio.sfx('shieldUp');
        this.shieldActive = held && !blocked;
    }

    _updateChainsawAnimation() {
        if (this.weapon !== 'CHAINSAW' || this.state === STATE.HURT || this.state === STATE.DIE) {
            this._chainsawRevTimer = this._chainsawAge = this._chainsawHitTimer = 0;
            this._chainsawContacts.clear();
        } else if (this._chainsawRevTimer > 0) {
            this._chainsawRevTimer--;
            if (this.input.isHeld('shoot')) this._chainsawAge++;
            else this._chainsawContacts.clear();
        } else {
            this._chainsawAge = 0;
            this._chainsawContacts.clear();
        }
        // The motor runs as long as he holds it: the saw trembles (r720-player-art.js) and
        // sputters between two cuts.
        if (this.weapon === 'CHAINSAW' && this.state !== STATE.DIE) {
            this._sawT = (this._sawT || 0) + 1;
            if (this._chainsawRevTimer > 0) this._sawIdleT = 0;
            else if ((this._sawIdleT = (this._sawIdleT || 0) - 1) <= 0) {
                this._sawIdleT = 23;        // each sputter runs into the next
                audio.sfx('chainsawIdle');
            }
        }
        if (this._chainsawHitTimer > 0) this._chainsawHitTimer--;
        if (this._chainsawSfxCooldown > 0) this._chainsawSfxCooldown--;
        if (this._chainsawImpactCooldown > 0) this._chainsawImpactCooldown--;
    }

    _chainsawFrame() {
        if (this._chainsawRevTimer <= 0) return null;
        if (!this.input.isHeld('shoot')) return 'chainsaw_attack_4';
        if (this._chainsawAge < 3) return 'chainsaw_attack_1';
        // Contact sparks belong to a successful bite, never to empty air.
        return this._chainsawHitTimer > 0 && Math.floor(this._chainsawAge / 3) % 2
            ? 'chainsaw_attack_3' : 'chainsaw_attack_2';
    }

    _chainsawBladeTip() {
        const meta = playerFrameData.get(this._frameForState());
        return meta?.baseKey?.startsWith('r722_') && meta.grip
            && (this.state === STATE.SLIDE || this.state === STATE.BACKDASH)
            ? this._muzzleWorldPos() : null;
    }

    _chainsawGuards(enemy) {
        // Only the enemy currently caught in the blade loses body-contact
        // damage. Bullets, hazards and enemies behind Clippy remain dangerous.
        return this.weapon === 'CHAINSAW' && this._chainsawRevTimer > 0
            && this.input.isHeld('shoot') && this._chainsawContacts.has(enemy)
            && !!chainsawContact(chainsawBlade(this), enemy);
    }

    // An enemy the knife has cut, or Bonzi's shoulder has rammed, cannot hurt by
    // touch until there has been time to step out of its body. The i-frames end
    // before the lunge does, so cutting into a cabinet used to cost more health
    // than it took. Bosses keep their touch damage, and so does anything the
    // attack did not reach.
    _dashGuards(enemy) {
        return this._dashExitTimer > 0 && enemy.behavior !== 'boss'
            && !!(this.dashAtkHits?.has(enemy) || this._chargeHits?.has(enemy));
    }

    _tickChainsaw(level = null) {
        if (this.state === STATE.DIE || this.state === STATE.HURT) return;
        if (this._chainsawRevTimer <= 0) this._chainsawAge = 0;
        // Animate even with no enemies. The old timer was written but never
        // consumed by draw(), leaving a motionless saw with no attack read.
        this._chainsawRevTimer = Math.max(8, this.fireCooldown + 2);
        if (this._chainsawAge < 3) return; // three-frame raised-blade wind-up
        const game = (typeof window !== 'undefined') ? window.__game : null;
        const collisionLevel = level || game?.level;
        const blade = chainsawBlade(this);
        const w = WEAPON.CHAINSAW;
        const dmg = w.damage * (1 + (this.weaponLevel - 1) * 0.5)
            * this._overchargeMult() * this.damageDealtMult * this.relicDmgMult;
        this._chainsawContacts.clear();
        let impact = null, grinds = false;      // paper and crates it goes through at once
        for (const enemy of game?.enemies?.enemies || []) {
            if (!enemy.alive) continue;
            const contact = chainsawContact(blade, enemy);
            if (!contact || !chainsawCanReach(blade, contact, collisionLevel)) continue;
            const hpBefore = enemy.hp;
            // `grind`: thirty bites a second are one long sound (sawBite below), not thirty hits.
            const killed = enemy.hurt(dmg, this.facing, { knockBack: 0.3, fromDir: this.facing, grind: true });
            const dealt = Math.max(0, Math.min(hpBefore, hpBefore - enemy.hp));
            if (dealt <= 0) continue;
            grinds ||= !killed;
            this._chainsawContacts.add(enemy);
            // Grinding pins ordinary enemies without interrupting boss phases.
            if (enemy.behavior !== 'boss' && !enemy.isMini) enemy._stunTimer = Math.max(enemy._stunTimer || 0, 10);
            enemy._shakeTimer = Math.max(enemy._shakeTimer || 0, 8);
            this._chainsawHitTimer = 8;
            impact = contact;
            // Use the normal scoring/damage-number/kill path exactly once.
            this.onBulletHit({ weapon: 'CHAINSAW', ...contact, vx: this.facing, vy: 0,
                color: w.color, damage: dealt, comboTier: 0 }, enemy, killed);
        }
        // The saw is a real tool: chew through supply crates and secret walls.
        // Use PickupManager's drop rules, including daily/practice suppression.
        for (const target of [...(game?.pickups?.walls || []), ...(game?.pickups?.crates || [])]) {
            if (!target.alive) continue;
            const contact = chainsawContact(blade, target);
            if (!contact || !chainsawCanReach(blade, contact, collisionLevel, target)) continue;
            target.hp -= dmg;
            target.hitFlash = 5;
            const wall = 'cracks' in target;
            if (wall) target.cracks = Math.min(3, Math.floor((6 - target.hp) / 2));
            this._chainsawHitTimer = 8;
            impact = contact;
            grinds ||= wall && target.hp > 0;
            if (target.hp <= 0) {
                target.alive = false;
                particles.explosion(target.x + target.w / 2, target.y + target.h / 2, '#806040', 12);
                audio.sfxFrom(wall ? 'wallBreak' : 'crateBreak', target.x + target.w / 2);
                if (target.drop) game.pickups.spawn(target.x + target.w / 2 - 6, target.y + target.h / 2 - 6, target.drop);
            }
        }
        if (impact && this._chainsawImpactCooldown <= 0) {
            particles.hitSpark(impact.x, impact.y, '#ffb040');
            particles.hitStar(impact.x, impact.y);
            if (grinds) audio.sfx('sawBite');
            this.input.rumble?.(0.12, 0.3, 45);
            this._chainsawImpactCooldown = 6;
        }
    }

    _hitArcSwitch(level, x, y, color) {
        if (!level?.isArcSwitch?.(x, y) || !level.disableArcs) return false;
        if (level.disableArcs()) {
            audio.sfxFrom('explosion', x);
            audio.sfx('powerup');
            particles.explosion(x, y, '#80e0ff', 12);
            particles.floatingText(x, y - 10, 'ARCS OFFLINE', '#80e0ff', 50, -0.5, 1.1);
            for (let s = 0; s < 8; s++) {
                const a = (s / 8) * Math.PI * 2;
                particles.spawn(x, y, Math.cos(a) * 1.4, Math.sin(a) * 1.4,
                    14 + (Math.random() * 6 | 0), '#d8f4ff', 1, -0.04);
            }
        }
        particles.hitSpark(x, y, color);
        return true;
    }

    _updateBullets(level) {
        for (let i = this.bullets.length - 1; i >= 0; i--) {
            const b = this.bullets[i];
            b.life--;
            if (b._decorative) {
                if (b.life <= 0) this.bullets.splice(i, 1);
                continue;
            }

            // R568d: banana goo stuck to enemy follows that enemy each frame
            // so it doesn't drift off as the enemy moves. Auto-detonates when
            // stuckLife reaches 0.
            if (b.stuck && b.banana) {
                // Somebody else has killed what it stuck to: it drops.
                if (b._stickTarget && !b._stickTarget.alive) { Object.assign(b, { _stickTarget: null, stuck: false, vx: 0, vy: 3, life: 90 }); continue; }
                if (b._stickTarget) {
                    b.x = b._stickTarget.x + b._stickTarget.w / 2 + (b._stickOffX || 0);
                    b.y = b._stickTarget.y + b._stickTarget.h / 2 + (b._stickOffY || 0);
                }
                b.stuckLife--;
                if (b.stuckLife <= 0) {
                    this._detonateBanana(b);
                    this.bullets.splice(i, 1);
                }
                continue;
            }

            // Stuck-in-wall bullets just decay in place, fading out.
            if (b.stuck) {
                b.stuckLife--;
                if (b.stuckLife <= 0) this.bullets.splice(i, 1);
                continue;
            }

            // Let go of a dead target. EnemyManager then aims the rocket at the
            // nearest live enemy instead of leaving it to circle the empty spot.
            if (b._target && !b._target.alive) b._target = null;
            if (b.homing && b._target) {
                const tx = b._target.x + b._target.w / 2;
                const ty = b._target.y + b._target.h / 2;
                const dx = tx - b.x, dy = ty - b.y;
                const d = Math.hypot(dx, dy) || 1;
                const speed = WEAPON[b.weapon].bulletSpeed;
                b.vx = b.vx * 0.85 + (dx / d) * speed * 0.15;
                b.vy = b.vy * 0.85 + (dy / d) * speed * 0.15;
            }

            b.prevX = b.x; b.prevY = b.y;
            b.x += b.vx;
            b.y += b.vy;
            if (b.barrel > 0) b.barrel -= Math.hypot(b.vx, b.vy);
            else if (b.leadT > 0) b.leadT--;

            // Wall collision
            // R287: breakable walls have isSolid=true (block player movement)
            // but bullets need to pass the player-tick wall-stick branch so
            // BreakableWall.update can detect the hit on the same frame.
            // Without this, bullets get consumed by the wall-stick code
            // before the wall's own update loop sees them — destructibles
            // never take damage. Check level.isSolid AND not a breakable wall.
            const onBreakableWall = level._wallSolidCheck && level._wallSolidCheck(b.x, b.y);
            // R628: a bullet that lands on an arc emitter switch trips it,
            // permanently defusing the stage's arc circuit. The switch is solid,
            // so this resolves inside the wall-hit branch before the usual
            // stick/splice logic. Only the first hit does the work + fanfare.
            if (this._hitArcSwitch(level, b.x, b.y, b.color)) {
                this._shotLands(b);
                this.bullets.splice(i, 1);
                continue;
            }
            if (level.isSolid(b.x, b.y) && !onBreakableWall) {
                particles.hitSpark(b.x, b.y, b.color);
                if (!b.banana) this._shotLands(b);
                // Impact-stick: MG/SPREAD/LASER bury into the wall and fade.
                // Thunder after-images bypass this physical collision path.
                if (b.weapon === 'MG' || b.weapon === 'SPREAD' || b.weapon === 'LASER') {
                    // Step back to last clear position so the bullet sits flush
                    // against the wall surface, not embedded inside the tile.
                    b.x = b.prevX; b.y = b.prevY;
                    b.vx = 0; b.vy = 0;
                    b.stuck = true;
                    b.stuckLife = b.weapon === 'LASER' ? 8 : 14;
                    b.stuckLifeMax = b.stuckLife;
                } else if (b.banana) {
                    // R568d: banana sticks to walls. Plant flush against the
                    // surface and start the 2s countdown.
                    // Down is blocked on the ground, up at a ceiling, sideways at a wall.
                    b._sits = level.isSolid(b.prevX, b.y) ? (b.vy < 0 ? 2 : 0) : level.isSolid(b.x, b.prevY) ? (b.vx > 0 ? 3 : 1) : sitsOn(b);
                    b.x = b.prevX; b.y = b.prevY;
                    b.vx = 0; b.vy = 0;
                    b.stuck = true;
                    b.stuckLife = WEAPON.BANANA.stickLife;
                    b.stuckLifeMax = b.stuckLife;
                    audio.sfxFrom('bananaStick', b.x);
                } else {
                    this.bullets.splice(i, 1);
                }
                continue;
            }
            if (b.life <= 0) {
                if (b.homing) this._rocketBursts(b.x, b.y);
                this.bullets.splice(i, 1);
                continue;
            }
        }
    }

    // A shot meets a wall or the floor. One is heard for a whole volley, and in a burst every
    // other one. A flame makes no sound there.
    _shotLands(b) {
        if (b.homing) { this._rocketBursts(b.prevX, b.prevY); return; }
        if (b.weapon === 'FLAME' || (b.volley != null && b.volley === this._volleyHeard) || !this._now('shot', 6)) return;
        this._volleyHeard = b.volley;
        audio.sfxFrom(b.weapon === 'BANANA' ? 'bananaStick' : this._ground.shot, b.x);
    }

    // The hum of a charge that is let go, or knocked out of his hands, stops with it.
    _endCharge() {
        if (this._chargeTimer >= 10) audio.hush('mgCharge');
        this._chargeTimer = 0;
        this._chargeActive = false;
    }

    // A rocket goes off against a wall and at the end of its flight, too. Only for the eye
    // and the ear: what does harm is a hit (onBulletHit). In RAGE every other one is heard.
    _rocketBursts(x, y) {
        if (this._now('burst', 10)) audio.sfxFrom('rpgImpact', x);
        particles.spriteBurst(x, y, 1, 5, 'fx_explosion');
        particles.shockRing(x, y, 14, 16, '#ff5030');
    }

    // Throw a grenade. Decrements inventory and spawns an arcing projectile
    // that bounces off solids and detonates on the first enemy it touches, or
    // after a short fuse if it misses. No-op when count <= 0; the player still gets a
    // soft fail chirp so the input isn't silently ignored.
    _throwGrenade() {
        if (this.grenades <= 0) {
            // Cooldown on the FAIL too so V-spam doesn't flood the screen with
            // "NO GRENADES" text + audio. 30f gap between fail messages.
            this._grenadeCooldown = 30;
            // R259: dedicated empty-belt SFX (was reusing 'comboBreak'
            // which is for combo-streak loss — different event).
            audio.sfx('grenadeFail');
            particles.floatingText(
                this.x + this.w / 2, this.textY(), 'NO GRENADES',
                '#ff8050', 36, -0.5, 1);
            return;
        }
        this.grenades--;
        this._everThrewGrenade = true;
        this._grenadeCooldown = 18;  // 0.3s — no chain-throw spam
        // Track grenade usage in run stats — feeds future GRENADIER-style
        // achievement gates without changing existing weapon damage tallies.
        const game = (typeof window !== 'undefined') ? window.__game : null;
        if (game?.runStats) game.runStats.grenadeUses = (game.runStats.grenadeUses || 0) + 1;
        const cx = this.x + this.w / 2;
        const cy = this.y + this.h / 2 - 2;
        const facing = this.facing >= 0 ? 1 : -1;
        // Slight upward arc — throw responds to aim if held high/low
        const aimUp = this.input.isHeld('up') ? -1 : (this.input.isHeld('down') ? 0.4 : 0);
        const vx = AMBIENT.GRENADE_THROW_VX * facing;
        const vy = AMBIENT.GRENADE_THROW_VY + aimUp * 1.4;
        this.thrownGrenades.push({
            x: cx, y: cy, vx, vy,
            fuse: AMBIENT.GRENADE_FUSE_F,
            spin: 0,
            spinSpeed: facing * 0.32,
            alive: true,
        });
        audio.sfx('grenadeThrow');
        particles.dust(cx, cy + 4);
    }

    _handleGrenadeInput() {
        if (this._grenadeCooldown > 0) this._grenadeCooldown--;
        // R568e (slice 5): Bonzi routes the grenade input through his
        // special-ability dispatcher instead of throwing grenades. Tap-aimed
        // = GAZE, tap-unaimed = DIAL-UP SCREAM, hold + release = POPUP STORM.
        if (this.character === 'bonzi') {
            this._handleBonziSpecials();
            return;
        }
        if (this.input.isPressed('grenade') && this._grenadeCooldown <= 0) {
            // Block during death / cinematic states
            if (this.state === STATE.DIE || this.state === STATE.POUNCE
                || this.state === STATE.GRAPPLE) return;
            this._throwGrenade();
        }
    }

    // R568e: Bonzi's special dispatcher. State-machine over the grenade key:
    //   - press starts a hold timer
    //   - release before _BONZI_HOLD_THRESHOLD frames -> tap action
    //   - release after threshold -> POPUP STORM
    //   - CRYING TANTRUM is passive; it doesn't consume the key.
    // Cooldowns are tracked separately per ability so spamming one doesn't
    // disarm the others. CRYING TANTRUM toggles automatically below 2 HP and
    // gives shoulder-charge a 2× damage modifier (read elsewhere).
    _handleBonziSpecials() {
        if (this.state === STATE.DIE || this.state === STATE.POUNCE) return;
        // Not asked for a while: a pause, a card, he was down or off the field. A key let go
        // meanwhile does not set anything off now.
        const now = globalThis.__game?.bootTimer || 0, away = now - (this._specialsAt ?? now) > 20;
        this._specialsAt = now;
        if (away && !this.input.isHeld('grenade')) this._bonziKeyHeld = false;
        // Tick all the per-ability cooldowns down
        if (this._gazeCooldown > 0) this._gazeCooldown--;
        if (this._screamCooldown > 0) this._screamCooldown--;
        if (this._popupCooldown > 0) this._popupCooldown--;
        if (this._gazeTimer > 0) this._gazeTimer--;
        // Passive: CRYING TANTRUM lights up at HP <= 2. Stage exit clears it.
        this._tantrum = this.hp <= 2 && this.hp > 0;

        const HOLD_THRESHOLD = 22;   // ~370ms feels deliberate but not laggy
        // Detect press / hold / release
        if (this.input.isPressed('grenade')) {
            this._bonziHoldStart = this._bonziHoldFrames || 0;
            this._bonziHoldFrames = 0;
            this._bonziKeyHeld = true;
        }
        if (this._bonziKeyHeld) this._bonziHoldFrames++;
        // Release detected: key was held last frame, not pressed/held now
        const released = this._bonziKeyHeld && !this.input.isHeld('grenade');
        if (released) {
            this._bonziKeyHeld = false;
            const held = this._bonziHoldFrames || 0;
            this._bonziHoldFrames = 0;
            if (held >= HOLD_THRESHOLD) {
                if (this._popupCooldown <= 0) this._popupStorm();
            } else {
                // Tap. While firing = GAZE; otherwise = DIAL-UP SCREAM. A mouse
                // is always aiming at something, so that cannot decide it.
                const aiming = this.input.isHeld('shoot');
                if (aiming) {
                    if (this._gazeCooldown <= 0) this._gaze();
                } else {
                    if (this._screamCooldown <= 0) this._dialUpScream();
                }
            }
        }
    }

    // GAZE — purple targeting line locks onto nearest enemy through walls.
    // Active for 2s. While active, bullets autoaim slightly toward the locked
    // target (read elsewhere in _shoot). Cooldown 8s.
    _gaze() {
        const game = (typeof window !== 'undefined') ? window.__game : null;
        const enemyMgr = game?.enemies;
        if (!enemyMgr || !enemyMgr.enemies?.length) return;
        // Find nearest alive enemy ignoring walls (signature ability)
        const cx = this.x + this.w / 2, cy = this.y + this.h / 2;
        let best = null, bestD = Infinity;
        for (const e of enemyMgr.enemies) {
            if (!e.alive) continue;
            const d = Math.hypot((e.x + e.w / 2) - cx, (e.y + e.h / 2) - cy);
            if (d < bestD) { bestD = d; best = e; }
        }
        if (!best) return;
        this._gazeTarget = best;
        this._gazeTimer = 120;   // 2s
        this._gazeCooldown = 480; // 8s
        audio.sfx('gazeLock');
    }

    // POPUP STORM — swarm of fake IE-window sprites fly outward in a fan.
    // Each window does light damage on contact + brief stun. Replaces grenade.
    _popupStorm() {
        const N = 8;
        const cx = this.x + this.w / 2, cy = this.y + 4;
        for (let i = 0; i < N; i++) {
            const angle = -Math.PI / 2 + (i - (N - 1) / 2) * 0.35;
            const sp = 2.4 + Math.random() * 0.8;
            this._popups = this._popups || [];
            this._popups.push({
                x: cx, y: cy,
                vx: Math.cos(angle) * sp,
                vy: Math.sin(angle) * sp - 0.4,
                life: 70,
                w: 16, h: 12,
                hits: new Set(),
            });
        }
        this._popupCooldown = 360;   // 6s
        audio.sfx('popupStorm');
    }

    // DIAL-UP SCREAM — 3-tile radius (48px) enemy stun for 2s. Cooldown 12s.
    _dialUpScream() {
        const game = (typeof window !== 'undefined') ? window.__game : null;
        const enemyMgr = game?.enemies;
        const cx = this.x + this.w / 2, cy = this.y + this.h / 2;
        const R = 48;
        if (enemyMgr && enemyMgr.enemies) {
            for (const e of enemyMgr.enemies) {
                if (!e.alive) continue;
                const d = Math.hypot((e.x + e.w / 2) - cx, (e.y + e.h / 2) - cy);
                if (d > R) continue;
                e._stunTimer = Math.max(e._stunTimer || 0, 120);   // 2s stun
            }
        }
        // R568k: painted shock-ring animation. Each call starts a new
        // 32-frame animation tracked in _screamRings; ring sprite cycles
        // 1 → 2 → 3 → 4 over the lifetime so the ring visibly expands.
        this._screamRings = this._screamRings || [];
        this._screamRings.push({ x: cx, y: this.y + this.h - 28, age: 0 });     // out of his mouth
        // Procedural shockRing kept as a faint accent under the painted ring
        // for extra heft — particles ride over the painted edge softly.
        particles.shockRing(cx, cy, R - 12, 18, '#ffa0ff');
        this.requestShake = Math.max(this.requestShake || 0, 1.6);
        this._screamCooldown = 720;  // 12s
        audio.sfx('dialUpScream');
    }

    // Tick Bonzi's popup-storm projectiles (called from main update).
    _updateBonziPopups(level) {
        if (!this._popups || !this._popups.length) return;
        const game = (typeof window !== 'undefined') ? window.__game : null;
        const enemies = game?.enemies?.enemies || [];
        for (let i = this._popups.length - 1; i >= 0; i--) {
            const p = this._popups[i];
            p.x += p.vx;
            p.y += p.vy;
            p.vy += 0.08;       // gravity — they arc gently
            p.life--;
            if (p.life <= 0) { this._popups.splice(i, 1); continue; }
            // Hit enemies in range (AABB overlap)
            for (const e of enemies) {
                if (!e.alive || p.hits.has(e)) continue;
                const box = e.hurtBox?.() || e;
                if (p.x + p.w >= box.x && p.x <= box.x + box.w &&
                    p.y + p.h >= box.y && p.y <= box.y + box.h) {
                    p.hits.add(e);
                    if (e.hurt(1.5, p.vx > 0 ? 1 : -1, { knockBack: 0.6 })) this._creditKill(e);
                    e._stunTimer = Math.max(e._stunTimer || 0, 30);
                    // Window pops out of existence after one hit
                    audio.sfxFrom('popupPop', p.x + p.w / 2);
                    this._popups.splice(i, 1);
                    break;
                }
            }
        }
    }

    // Draw Bonzi's specials FX overlay. Called from his main draw().
    _drawBonziSpecials(ctx, camera) {
        // R568k: GAZE — painted purple targeting line + reticule overlay.
        if (this._gazeTimer > 0 && this._gazeTarget?.alive) {
            const sx = Math.round((this.x + this.w / 2) - camera.viewX);
            const sy = Math.round((this.y + 4) - camera.viewY);
            const tx = Math.round((this._gazeTarget.x + this._gazeTarget.w / 2) - camera.viewX);
            const ty = Math.round((this._gazeTarget.y + this._gazeTarget.h / 2) - camera.viewY);
            const a = Math.min(1, this._gazeTimer / 30);
            ctx.save();
            ctx.globalAlpha = a * 0.85;
            // Connecting line stays canvas-drawn since it stretches dynamically
            ctx.strokeStyle = '#c060ff';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(sx, sy);
            ctx.lineTo(tx, ty);
            ctx.stroke();
            // Painted reticule sprite on the locked target, with a subtle
            // breathing scale so it reads as "actively tracking".
            if (sprites.has('gaze_reticule')) {
                const img = sprites.images.get('gaze_reticule');
                const breathe = 1.0 + Math.sin(performance.now() * 0.008) * 0.08;
                const dw = (img.width * breathe) | 0;
                const dh = (img.height * breathe) | 0;
                ctx.globalAlpha = a;
                ctx.drawImage(img, tx - (dw >> 1), ty - (dh >> 1), dw, dh);
            }
            ctx.restore();
        }
        // R568k: POPUP STORM — painted IE-window sprites with variant cycling
        // by hash of window object so each popup keeps its identity across
        // frames. Variants: warning / visitor / virus / singles.
        if (this._popups && this._popups.length) {
            const variants = ['popup_warning', 'popup_visitor', 'popup_virus', 'popup_singles'];
            for (const p of this._popups) {
                const px = Math.round(p.x - camera.viewX);
                const py = Math.round(p.y - camera.viewY);
                if (!p._variantKey) {
                    p._variantKey = variants[Math.floor(Math.random() * variants.length)];
                }
                if (sprites.has(p._variantKey)) {
                    const img = sprites.images.get(p._variantKey);
                    ctx.drawImage(img, px, py);
                } else {
                    // Fallback procedural window
                    ctx.fillStyle = '#5050a0';
                    ctx.fillRect(px, py, p.w, 4);
                    ctx.fillStyle = '#e0e0f0';
                    ctx.fillRect(px, py + 4, p.w, p.h - 4);
                }
            }
        }
        // R568k: CRYING TANTRUM — painted tear sprites streaming from face.
        // Maintain a tear queue so each tear has its own life/position.
        if (this._tantrum) {
            this._tears = this._tears || [];
            // Spawn at metered rate while tantrum active
            if ((this._tearSpawnT = (this._tearSpawnT || 0) + 1) >= 8) {
                this._tearSpawnT = 0;
                this._tears.push({
                    x: this.x + this.w / 2 + this.facing * 7 + (Math.random() * 4 - 2),
                    // From his painted eyes: 30 px up when he stands, lower with him.
                    y: this.h > STAND_HEIGHT - 4 ? this.y + this.h - 30 : this._spritePose(camera).drawY + camera.viewY + 10,
                    vy: 0.6 + Math.random() * 0.3,
                    age: 0,
                });
            }
        }
        // Always tick + draw existing tears, even after tantrum ends (let
        // them fall out of view naturally).
        if (this._tears && this._tears.length) {
            for (let i = this._tears.length - 1; i >= 0; i--) {
                const t = this._tears[i];
                t.y += t.vy;
                t.vy += 0.03;       // gravity
                t.age++;
                if (t.age > 24) { this._tears.splice(i, 1); continue; }
                // Frame select: 1 (forming) → 2 (falling) → 3 (near impact) → 4 (splash)
                const fIdx = Math.min(3, Math.floor(t.age / 6));
                const key = 'tear_' + (fIdx + 1);
                if (sprites.has(key)) {
                    const img = sprites.images.get(key);
                    const tx = Math.round(t.x - camera.viewX);
                    const ty = Math.round(t.y - camera.viewY);
                    ctx.drawImage(img, tx - (img.width >> 1), ty - (img.height >> 1));
                }
            }
        }
        // R568k: DIAL-UP SCREAM expanding-ring animation. Each ring entry
        // ticks its age and renders one of 4 progressively larger sprites.
        if (this._screamRings && this._screamRings.length) {
            for (let i = this._screamRings.length - 1; i >= 0; i--) {
                const r = this._screamRings[i];
                r.age++;
                if (r.age > 32) { this._screamRings.splice(i, 1); continue; }
                // 4 painted frames across 32f: 0-7 → ring_1, 8-15 → ring_2,
                // 16-23 → ring_3, 24-31 → ring_4 (with progressive fade).
                const fIdx = Math.min(3, (r.age / 8) | 0);
                const key = 'scream_ring_' + (fIdx + 1);
                if (sprites.has(key)) {
                    const img = sprites.images.get(key);
                    const fade = 1 - (r.age / 32);
                    ctx.save();
                    ctx.globalAlpha = Math.max(0, fade);
                    const tx = Math.round(r.x - camera.viewX);
                    const ty = Math.round(r.y - camera.viewY);
                    ctx.drawImage(img, tx - (img.width >> 1), ty - (img.height >> 1));
                    ctx.restore();
                }
            }
        }
    }

    _updateGrenades(level) {
        const game = (typeof window !== 'undefined') ? window.__game : null;
        const enemies = game?.enemies?.enemies || [];
        for (let i = this.thrownGrenades.length - 1; i >= 0; i--) {
            const g = this.thrownGrenades[i];
            g.fuse--;
            g.spin += g.spinSpeed;
            // Physics — gravity + air drag
            g.vy += 0.22;
            g.vx *= 0.99;
            g.x += g.vx;
            g.y += g.vy;
            // Touching an enemy (3px is half a grenade) sets it off, and it bursts on
            // that enemy's body. The blast is measured to body centres, and the painted
            // top of a cabinet is further from its own centre than the blast can reach.
            const struck = enemies.find(e => {
                if (!e.alive) return false;
                const box = e.hurtBox?.() || e;
                return g.x > box.x - 3 && g.x < box.x + box.w + 3
                    && g.y > box.y - 3 && g.y < box.y + box.h + 3;
            });
            if (struck) {
                const touched = { x: g.x, y: g.y };
                g.x = struck.x + struck.w / 2;
                g.y = struck.y + struck.h / 2;
                this._detonateGrenade(g, touched);
                this.thrownGrenades.splice(i, 1);
                continue;
            }
            // Ground / wall bounce — soft bounce on solid floor
            if (level.isSolid(g.x, g.y + 2)) {
                // As loud as it comes down hard; on moss and carpet only half of it is left.
                if (g.vy > 1) audio.sfxFrom('grenadeBounce', g.x, Math.min(1, g.vy / 4) * (this._ground.hard ? 1 : 0.5));
                g.y -= 1;
                g.vy = -g.vy * 0.4;
                g.vx *= 0.78;
                // Once nearly stopped, detonate to avoid sitting forever.
                if (Math.abs(g.vy) < 0.4 && Math.abs(g.vx) < 0.2) {
                    this._detonateGrenade(g);
                    this.thrownGrenades.splice(i, 1);
                    continue;
                }
            }
            // Wall bounce
            if (level.isSolid(g.x + (g.vx > 0 ? 2 : -2), g.y)) {
                if (Math.abs(g.vx) > 0.8) audio.sfxFrom('grenadeBounce', g.x, Math.min(1, Math.abs(g.vx) / 2.5));
                g.vx = -g.vx * 0.5;
            }
            // Fuse expired — detonate in place
            if (g.fuse <= 0) {
                this._detonateGrenade(g);
                this.thrownGrenades.splice(i, 1);
                continue;
            }
            // Death-pit drop — quietly remove when far below the level so
            // the player doesn't hear a distant explode SFX from a grenade
            // that fell into the void.
            if (g.y > level.height + 80) {
                this.thrownGrenades.splice(i, 1);
                continue;
            }
        }
    }

    // AoE explosion at grenade position. Damages all enemies within
    // GRENADE_RADIUS with damage that falls off linearly to ~50% at the
    // edge. Bosses + miniboss take the same hit. Big visual: explosion,
    // double shock ring, chunky shake, drawn at `seen` (a grenade that struck
    // something the size of the chopper goes off well away from its middle).
    _detonateGrenade(g, seen = g) {
        const cx = g.x, cy = g.y;
        const R = AMBIENT.GRENADE_RADIUS;
        const dmgMax = AMBIENT.GRENADE_DAMAGE;
        // Reach into the global enemy manager via window.__game — avoids a
        // circular import. The grenade is the only path that needs AoE.
        const game = (typeof window !== 'undefined') ? window.__game : null;
        const enemyMgr = game?.enemies;
        let killCount = 0;
        if (enemyMgr && enemyMgr.enemies) {
            for (const e of enemyMgr.enemies) {
                if (!e.alive) continue;
                const ex = e.x + e.w / 2, ey = e.y + e.h / 2;
                const d = Math.hypot(ex - cx, ey - cy);
                if (d > R) continue;
                const falloff = 0.5 + 0.5 * (1 - d / R);  // 1.0 → 0.5
                // A direct hit has no side, so it shoves the way it was thrown.
                const knockDir = ex < cx || (ex === cx && g.vx < 0) ? -1 : 1;
                const killed = e.hurt(dmgMax * falloff, knockDir, { knockBack: 1.8 });
                if (killed) {
                    killCount++;
                    this._creditKill(e);
                }
            }
        }
        if (killCount > 0 && game?.runStats) {
            game.runStats.grenadeKills = (game.runStats.grenadeKills || 0) + killCount;
        }
        // Crates in radius — break + drop contents. Bypass per-hit thunks
        // since the explode SFX already punctuates the moment.
        const pickupMgr = game?.pickups;
        if (pickupMgr && pickupMgr.crates) {
            for (let i = pickupMgr.crates.length - 1; i >= 0; i--) {
                const c = pickupMgr.crates[i];
                if (!c.alive) continue;
                const ccx = c.x + c.w / 2, ccy = c.y + c.h / 2;
                const d = Math.hypot(ccx - cx, ccy - cy);
                if (d > R) continue;
                c.alive = false;
                particles.explosion(ccx, ccy, '#604030', 10);
                if (c.drop) pickupMgr.spawn(ccx - 6, ccy, c.drop);
                pickupMgr.crates.splice(i, 1);
            }
        }
        // Visual fireworks
        const { x: bx, y: by } = seen;
        particles.explosion(bx, by, '#ffe070', 22);
        particles.explosion(bx, by, '#ff5050', 14);
        particles.shockRing(bx, by, R, 18, '#ffe070');
        particles.shockRing(bx, by, R + 8, 24, '#ff8030');
        // R422: massive expanding outer ring + white screen flash so the
        // grenade reads as ORDNANCE, not a firecracker.
        particles.shockRing(bx, by, R + 20, 30, '#fff');
        audio.sfxFrom('explode', bx);
        this.requestShake = Math.max(this.requestShake || 0, 7);
        game?.triggerScreenFlash?.(6, '#ffffff', 0.55);
    }

    // R568d (slice 4): detonate one banana goo blob. AOE damages enemies in
    // a small radius, sprays purple goo particles, and triggers a wet-pop
    // SFX. Called from both manual mass-detonate (2nd fire) and the auto
    // timer in _updateBullets. The bullet is removed by the caller — this
    // helper only handles the damage + FX.
    // For the results and the lifetime statistics: which weapon did how much.
    _book(weapon, damage) { this.dmgDealt[weapon] = (this.dmgDealt[weapon] || 0) + damage; }
    get _apeAlone() { return this.character === 'bonzi' && globalThis.__game?.hero === 'bonzi'; }

    _detonateBanana(b) {
        const bx = b.x, by = b.y;
        const w = WEAPON.BANANA;
        const game = (typeof window !== 'undefined') ? window.__game : null;
        // AOE damage
        const enemyMgr = game?.enemies;
        if (enemyMgr && enemyMgr.enemies) {
            const R = w.splashR;
            for (const e of enemyMgr.enemies) {
                if (!e.alive) continue;
                const ecx = e.x + e.w / 2, ecy = e.y + e.h / 2;
                let d = Math.hypot(ecx - bx, ecy - by);
                // It sticks to the painted edge, which on a boss is further from
                // the middle than the blast reaches.
                if (e === b._stickTarget) d = Math.min(d, R * 0.9);
                if (d > R) continue;
                const falloff = 0.4 + 0.6 * (1 - d / R);
                const dealt = w.damage * 2.2 * falloff * this.damageDealtMult * this.relicDmgMult;
                this._book('BANANA', dealt);
                if (e.hurt(dealt, ecx < bx ? -1 : 1, { knockBack: 0.9 })) this._creditKill(e);
            }
        }
        // Crates + breakable walls
        const crates = game?.pickups?.crates || [];
        const walls  = game?.pickups?.walls  || [];
        for (const c of crates) {
            if (!c.alive) continue;
            const ccx = c.x + c.w / 2, ccy = c.y + c.h / 2;
            if (Math.hypot(ccx - bx, ccy - by) > w.splashR) continue;
            c.hp -= w.damage * 1.5;
            c.hitFlash = 4;
            if (c.hp <= 0) {
                c.alive = false;
                particles.explosion(ccx, ccy, '#604030', 12);
                audio.sfxFrom('crateBreak', ccx);
                if (c.drop) game.pickups.spawn(ccx - 4, ccy - 4, c.drop);
            }
        }
        for (const wl of walls) {
            if (!wl.alive) continue;
            const wcx = wl.x + wl.w / 2, wcy = wl.y + wl.h / 2;
            if (Math.hypot(wcx - bx, wcy - by) > w.splashR) continue;
            wl.hp -= w.damage * 1.5;
            wl.hitFlash = 5;
            wl.cracks = Math.min(3, Math.floor((6 - wl.hp) / 2));
            if (wl.hp <= 0) {
                wl.alive = false;
                particles.explosion(wcx, wcy, '#604030', 16);
                audio.sfxFrom('wallBreak', wcx);
                if (wl.drop) game.pickups.spawn(wcx - 4, wcy - 4, wl.drop);
            }
        }
        // FX: pulp and peel, and a shock ring
        particles.explosionFx(bx, by, 'banana_burst', w.color, 10, { frames: 3, scale: 1 });
        particles.shockRing(bx, by, 10, 12, '#fff0a0');
        audio.sfxFrom('bananaDetonate', bx);
        this.requestShake = Math.max(this.requestShake || 0, 1.4);
    }

    // Called by EnemyManager when a bullet hits an enemy.
    onBulletHit(bullet, enemy, killed) {
        if (bullet._decorative) return;
        // R568d: banana goo sticks to the enemy it hit instead of despawning.
        // It will detonate on either Bonzi's next fire press or the auto-timer.
        // If the hit killed the enemy outright, fall through to the splice
        // path so the goo doesn't trail a dead body — the impact damage was
        // enough; no detonation needed.
        if (bullet.banana && !bullet.stuck && !killed && enemy) {
            bullet.stuck = true;
            bullet.stuckLife = WEAPON.BANANA.stickLife;
            bullet._sits = sitsOn(bullet);
            bullet.stuckLifeMax = bullet.stuckLife;
            bullet._stickTarget = enemy;
            bullet._stickOffX = bullet.x - (enemy.x + enemy.w / 2);
            bullet._stickOffY = bullet.y - (enemy.y + enemy.h / 2);
            audio.sfxFrom('bananaStick', bullet.x);
            this._book('BANANA', bullet.damage);
            return;
        }
        if (!bullet.piercing) {
            const idx = this.bullets.indexOf(bullet);
            if (idx >= 0) this.bullets.splice(idx, 1);
        } else {
            bullet.hits.add(enemy);
            // Cap pierce at 3 enemies — LASER doesn't wallhack the whole level
            if (bullet.hits.size >= 3) {
                const idx = this.bullets.indexOf(bullet);
                if (idx >= 0) this.bullets.splice(idx, 1);
            }
        }
        // R248: HOMING is an RPG — every impact triggers a real explosion.
        // Boom SFX + AoE splash damage, full-bright orange ring, screen shake.
        // The rocket detonates regardless of kill/no-kill (warhead doesn't care).
        if (bullet.weapon === 'HOMING') {
            const bx = bullet.x, by = bullet.y;
            if (this._now('burst', 10)) audio.sfxFrom('rpgImpact', bx);
            // R646: prefer the painted RPG-impact FX pack; explosionFx falls
            // back to the stock fireball when fx_explosion_* isn't loaded.
            particles.explosionFx(bx, by, 'fx_explosion', '#ff8030', 24);
            particles.shockRing(bx, by, 14, 16, '#ff5030');
            this.requestShake = Math.max(this.requestShake || 0, 2.2);
            // Splash damage — 24px radius, half the bullet's damage at edge,
            // full at center. Skips the enemy that was directly hit (already
            // damaged by the bullet) and bullets that already pierced multiple.
            const game = (typeof window !== 'undefined') ? window.__game : null;
            const enemyMgr = game?.enemies;
            if (enemyMgr && enemyMgr.enemies) {
                const SPLASH_R = 24;
                const splashMax = bullet.damage * 0.7;
                for (const e of enemyMgr.enemies) {
                    if (!e.alive || e === enemy) continue;
                    const ecx = e.x + e.w / 2, ecy = e.y + e.h / 2;
                    const d = Math.hypot(ecx - bx, ecy - by);
                    if (d > SPLASH_R) continue;
                    const falloff = 0.5 + 0.5 * (1 - d / SPLASH_R);
                    if (e.hurt(splashMax * falloff, ecx < bx ? -1 : 1, { knockBack: 1.0 })) this._creditKill(e);
                }
            }
            // R298: HOMING splash should also break crates + breakable walls.
            // Pre-fix, rockets did NO damage to destructibles in their splash
            // radius — only the direct-hit enemy. Now crates + walls in the
            // 24px blast radius take splash damage with the same falloff.
            const crates2 = game?.pickups?.crates || [];
            const walls2  = game?.pickups?.walls  || [];
            const SPLASH_R2 = 24;
            const splashMax2 = bullet.damage * 0.7;
            for (const c of crates2) {
                if (!c.alive) continue;
                const ccx = c.x + c.w / 2, ccy = c.y + c.h / 2;
                const d = Math.hypot(ccx - bx, ccy - by);
                if (d > SPLASH_R2) continue;
                const fall = 0.5 + 0.5 * (1 - d / SPLASH_R2);
                c.hp -= splashMax2 * fall;
                c.hitFlash = 4;
                if (c.hp <= 0) {
                    c.alive = false;
                    particles.explosion(ccx, ccy, '#604030', 12);
                    audio.sfxFrom('crateBreak', ccx);
                    if (c.drop && game?.pickups?.spawn) {
                        game.pickups.spawn(ccx - 4, ccy - 4, c.drop);
                    }
                }
            }
            for (const wall of walls2) {
                if (!wall.alive) continue;
                const wcx = wall.x + wall.w / 2, wcy = wall.y + wall.h / 2;
                const d = Math.hypot(wcx - bx, wcy - by);
                if (d > SPLASH_R2) continue;
                const fall = 0.5 + 0.5 * (1 - d / SPLASH_R2);
                wall.hp -= splashMax2 * fall;
                wall.hitFlash = 5;
                wall.cracks = Math.min(3, Math.floor((6 - wall.hp) / 2));
                if (wall.hp <= 0) {
                    wall.alive = false;
                    particles.explosion(wcx, wcy, '#604030', 16);
                    audio.sfxFrom('wallBreak', wcx);
                    if (wall.drop && game?.pickups?.spawn) {
                        game.pickups.spawn(wcx - 4, wcy - 4, wall.drop);
                    }
                }
            }
        }
        if (bullet.weapon !== 'CHAINSAW' || this._chainsawImpactCooldown <= 0) {
            particles.weaponHitBurst(bullet.x, bullet.y, bullet.weapon, bullet.color, bullet.vx, bullet.vy);
        }
        this._book(bullet.weapon, bullet.damage);
        // A bullet can hit a non-enemy target (e.g. a shot-down sapper mine,
        // which calls onBulletHit with enemy=null). Bullet cleanup + hit FX
        // above still apply, but everything below is enemy/kill bookkeeping —
        // skip it so we don't deref a null enemy (maxHp/x/w).
        if (!enemy) return;
        // Damage numbers on non-kill hits — only for high-HP targets (bosses /
        // miniboss). Grunts die in 1-2 hits, so a number would just be noise.
        // Helps players see chip-damage progress on long boss bars.
        // One running total above the target while the hits keep coming: a label per
        // bullet piled up into an orange smear.
        if (!killed && enemy.maxHp >= 8) {
            const box = enemy.hurtBox?.() || enemy;
            const x = box.x + box.w / 2, y = Math.max(box.y - 6, (this._cameraY || 0) + 48);
            let f = enemy._dmgFloat;
            // Texts come from a recycled pool, so this one may be someone else's by now.
            if (!f?.alive || f.owner !== enemy || f.maxLife - f.life > 20) {
                f = particles.floatingText(x, y, '', '#ff8050', 34, -0.25, 1);
                f.owner = enemy;
                f.total = 0;
                enemy._dmgFloat = f;
            }
            f.total += bullet.damage;
            f.text = '-' + Math.max(1, Math.round(f.total));
            f.x = x;
            f.y = Math.min(f.y, y);
            f.life = Math.max(f.life, f.maxLife - 8);       // past the bounce of a new text
        }
        // Single-frame impact freeze on any non-kill hit so chip damage has
        // weight. Throttled by _impactFreezeCD (independent of fire cadence) so
        // rapid weapons (MG/FLAME/SHOTGUN multi-hit) can't stutter the game by
        // pausing every shot — at most one freeze per ~9 frames.
        if (!killed && (this._impactFreezeCD || 0) <= 0) {
            this.hitPauseFrames = Math.max(this.hitPauseFrames || 0, 1);
            this._impactFreezeCD = 9;
        }
        if (killed) this._creditKill(enemy);
    }

    // Everything a kill earns. Blades, blasts and burn damage enemies directly
    // rather than through a bullet, so each has to call this when hurt() kills.
    // It pays `base` points plus `step` for every link in the combo.
    _creditKill(enemy, base = 100, step = 10) {
        this.kills++;
        if (enemy.behavior === 'boss') this.bossKills++;
        this.tauntKill(enemy.maxHp >= 10);
        this.combo++;
        this.maxCombo = Math.max(this.maxCombo, this.combo);
        this.comboTimer = 90;
        this._addOvercharge(enemy);
        const points = base + this.combo * step;
        this.score += points;
        // Game-feel: short hit-pause + screen-shake on every kill.
        this.hitPauseFrames = Math.max(this.hitPauseFrames || 0, AMBIENT.HIT_PAUSE_KILL_F);
        this.requestShake = Math.max(this.requestShake || 0, 1.6);
        // Per-kill score popup — color, scale, and lifetime ramp by tier.
        // Streak kills produce chunkier popups so the player feels each
        // combo step land.
        const tier = this.combo >= 20 ? '#ff60ff' : this.combo >= 10 ? '#ff8050' : this.combo >= 5 ? '#ffe070' : '#fff';
        const popScale = this.combo >= 20 ? 2 : this.combo >= 10 ? 1.6 : this.combo >= 5 ? 1.3 : 1;
        const popLife = this.combo >= 20 ? 70 : this.combo >= 10 ? 60 : 45;
        particles.floatingText(enemy.x + enemy.w / 2, enemy.y - 2, '+' + points, tier, popLife, -0.8, popScale);
        // Combo milestones — big bouncy label + tiered audio escalation
        if (this.combo === 5 || this.combo === 10 || this.combo === 20 || this.combo === 30) {
            const tierSfx = this.combo >= 30 ? 'combo4' : this.combo >= 20 ? 'combo3' : this.combo >= 10 ? 'combo2' : 'combo';
            audio.sfx(tierSfx);
            particles.floatingText(enemy.x + enemy.w / 2, enemy.y - 26, this._comboLabel(), '#ffe070', 80, -0.4, 2);
            const bonus = this.combo * 100;
            this.score += bonus;
            // Surface the bonus value so the player sees the milestone
            // actually paying out (was silently accruing before).
            // y offset = -36 to clear the combo label (scale=2, ~12px tall
            // starting at y=-14); faster vy=-0.9 so it floats up out of
            // the way before the combo label finishes its intro bounce.
            particles.floatingText(enemy.x + enemy.w / 2, enemy.y - 44, '+' + bonus + ' BONUS', '#ff60ff', 70, -0.9, 1);
            // Shock ring at enemy for the milestone — color matches combo tier
            const ringColor = this.combo >= 20 ? '#ff60ff' : this.combo >= 10 ? '#ff8050' : '#ffe070';
            particles.shockRing(enemy.x + enemy.w / 2, enemy.y + enemy.h / 2, 26, 18, ringColor);
            this.requestShake = Math.max(this.requestShake || 0, 3.5);
        }
    }
    _comboLabel() {
        if (this.combo >= 30) return 'GOD LIKE';
        if (this.combo >= 20) return 'CARNAGE';
        if (this.combo >= 10) return 'RAMPAGE';
        return 'STREAK';
    }

    // R606: feed the overcharge meter on a clean kill. Tougher enemies pay
    // more so the meter ramps with engagement, not just kill count. When the
    // meter tops out it ignites OVERCHARGE — but only if not already lit, so a
    // kill mid-overcharge doesn't refresh the timer indefinitely (you must
    // spend it, then re-earn it). While lit the meter holds at full.
    _addOvercharge(enemy) {
        if (this.overchargeFrames > 0) return;   // already spending it
        const gain = enemy && enemy.maxHp >= 10 ? 28 : enemy && enemy.maxHp >= 8 ? 16 : 10;
        this.overchargeMeter = Math.min(OVERCHARGE_MAX, this.overchargeMeter + gain);
        if (this.overchargeMeter >= OVERCHARGE_MAX) {
            this.overchargeFrames = OVERCHARGE_DURATION;
            this.overchargeFlash = 24;
            audio.sfx('powerup');
            particles.weaponHitBurst(this.x + this.w / 2, this.y + this.h / 2, 'OVERCHARGE', '#ffd040');
            particles.floatingText(this.x + this.w / 2, this.textY(2), 'OVERCHARGE!', '#ffd040', 70, -0.5, 1.6);
            particles.shockRing(this.x + this.w / 2, this.y + this.h - this._bodyMid(), 30, 22, '#ffd040');
            this.requestShake = Math.max(this.requestShake || 0, 4);
        }
    }

    // R606: damage multiplier applied to every bullet while OVERCHARGE is lit.
    // Folds in alongside the existing combo multiplier at each fire site.
    _overchargeMult() {
        return this.overchargeFrames > 0 ? OVERCHARGE_DMG : 1;
    }

    pickup(type) {
        // Visual fanfare for ANY pickup — radial burst at Clippy's center
        const cx = this.x + this.w / 2;
        const cy = this.y + this.h - this._bodyMid();
        const burstBurst = (color, count = 10) => {
            for (let i = 0; i < count; i++) {
                const a = (i / count) * Math.PI * 2 + Math.random() * 0.2;
                const sp = 1.2 + Math.random() * 1.4;
                particles.spawn(cx, cy, Math.cos(a) * sp, Math.sin(a) * sp, 14 + Math.random() * 6, color, 1, -0.05);
            }
            // Center white flash
            for (let i = 0; i < 4; i++) particles.spawn(cx, cy, 0, 0, 5 - i, '#fff', 2, 0);
        };

        if (type === 'LIFE') {
            this.hp = Math.min(this.maxHp, this.hp + 1);
            this.score += 50;
            audio.sfx('pickup_health');
            audio.sfxAt('pickup', 0.5);
            burstBurst('#50ff70');
            particles.shockRing(cx, cy, 18, 12, '#50ff70');
            particles.floatingText(cx, this.textY(), '+1 HP', '#50ff70', 55, -0.8, 1);
            return;
        }
        if (type === '1UP') {
            // Cap at 9 — keeps the HUD "x{N}" label inside its slot, and 9 is
            // already absurd for a Contra-style game (death-tax mechanic only).
            this.lives = Math.min(9, this.lives + 1);
            audio.sfx('powerup');
            burstBurst('#ffe070', 14);
            // 1UP is a bigger deal — double ring (white core + gold flare)
            particles.shockRing(cx, cy, 18, 12, '#fff');
            particles.shockRing(cx, cy, 30, 18, '#ffe070');
            particles.floatingText(cx, this.textY(2), '1 UP!', '#ffe070', 75, -0.7, 2);
            return;
        }
        // R223: CLIPPY_TAG (paperclip dog-tag) — counted collectible.
        // Tag count persists across the entire run, NOT per-stage.
        // Each stage that hides them in breakable walls drops 3, and
        // the achievement "FULL SET" awards on collecting 24 total
        // (3 × 8 main stages). No mechanical benefit beyond pride +
        // score; that's intentional — pure completionist bait.
        if (type === 'CLIPPY_TAG') {
            this.tagsFound = (this.tagsFound || 0) + 1;
            this.score += 500;
            audio.sfx('pickup');
            burstBurst('#e0e0e8', 14);
            particles.shockRing(cx, cy, 22, 14, '#fff');
            particles.shockRing(cx, cy, 32, 18, '#a0a0b8');
            particles.floatingText(cx, this.textY(), 'CLIPPY TAG +500',
                                   '#e0e0e8', 80, -0.7, 1);
            return;
        }
        // R655: EXIT KEY — unlocks the stage's gated EXIT door. Per-stage flag;
        // the exit-gate in game.js checks this before clearing a keyed stage.
        if (type === 'EXITKEY') {
            this.hasExitKey = true;
            this.score += 250;
            audio.sfx('powerup');
            burstBurst('#ffd040', 14);
            particles.shockRing(cx, cy, 20, 14, '#fff');
            particles.shockRing(cx, cy, 30, 18, '#ffd040');
            particles.floatingText(cx, this.textY(), 'EXIT KEY', '#ffd040', 80, -0.7, 1);
            return;
        }
        // His grenade key has other uses, so alone a box of them readies all three at once.
        if (type === 'GRENADE' && this._apeAlone) {
            this._screamCooldown = this._popupCooldown = this._gazeCooldown = 0;
            this.score += 200;
            audio.sfx('pickup_ammo');
            audio.sfxAt('pickup', 0.5);
            burstBurst('#c060ff', 12);
            particles.shockRing(cx, cy, 18, 12, '#c060ff');
            particles.floatingText(cx, this.textY(), 'SPECIALS READY', '#d0a0ff', 60, -0.7, 1);
            return;
        }
        if (type === 'GRENADE') {
            // Held inventory — +GRENADE_PER_PICKUP capped at GRENADE_MAX.
            // Doesn't swap weapon; player decides when to throw.
            const before = this.grenades || 0;
            this.grenades = Math.min(AMBIENT.GRENADE_MAX, before + AMBIENT.GRENADE_PER_PICKUP);
            const gained = this.grenades - before;
            // Score: +100 per grenade actually added; if maxed, +250 consolation
            // (matches the weapon-max-pickup pattern just below).
            if (gained > 0) {
                this.score += 100 * gained;
            } else {
                this.score += 250;
            }
            this.grenadePickupFlash = 30;
            audio.sfx('pickup_ammo');
            audio.sfxAt('pickup', 0.5);
            burstBurst('#80ff40', 12);
            particles.shockRing(cx, cy, 18, 12, '#80ff40');
            particles.floatingText(cx, this.textY(),
                gained > 0 ? `+${gained} GRENADE` : '+250',
                '#80ff40', 60, -0.7, 1);
            return;
        }
        if (WEAPON[type]) {
            // Bonzi cannot hold any of these. Alone he makes his launcher stronger with
            // them, or he would fall behind what Clippy finds: at level 3 it does as much as
            // the machine gun. Beyond that, and in co-op, they are points.
            if (this._apeAlone && this.weaponLevel < 3) {
                const w = WEAPON.BANANA;
                this.weaponLevel++;
                this.weaponPickupFlash = 30;
                audio.sfx('powerup');
                burstBurst(w.color, 12);
                particles.shockRing(cx, cy, 20, 14, w.color);
                particles.floatingText(cx, this.textY(2), 'LV ' + this.weaponLevel + '!', '#ffe070', 60, -0.7, 2);     // his purple is too dark to read
                return;
            }
            if (this.character === 'bonzi') {
                this.score += 250;
                audio.sfx('pickup');
                burstBurst('#ffe070', 10);
                particles.floatingText(cx, this.textY(), '+250', '#ffe070', 60, -0.7, 1);
                return;
            }
            const w = WEAPON[type];
            if (this.weapon === type) {
                if (this.weaponLevel < 3) {
                    this.weaponLevel++;
                    audio.sfx('powerup');
                    burstBurst(w.color, 12);
                    particles.shockRing(cx, cy, 20, 14, w.color);
                    particles.floatingText(cx, this.textY(2),
                        'LV ' + this.weaponLevel + '!', w.color, 60, -0.7, 2);
                } else {
                    // Already maxed — convert into score
                    this.score += 500;
                    audio.sfx('pickup');
                    burstBurst('#ffe070');
                    particles.shockRing(cx, cy, 16, 10, '#ffe070');
                    particles.floatingText(cx, this.textY(), '+500', '#ffe070', 50, -0.7, 1);
                }
            } else {
                this.weapon = type;
                this.weaponLevel = 1;
                // R566o: each gun is picked up with a sound of its own.
                audio.sfx('pickup_' + type.toLowerCase());
                burstBurst(w.color, 14);
                // New-weapon swap is the showy beat — double ring in weapon color
                particles.shockRing(cx, cy, 22, 14, w.color);
                particles.shockRing(cx, cy, 32, 20, '#fff');
                // Weapon name in its own color — bigger scale
                const label = type === 'MG' ? 'MACHINE' : type;
                particles.floatingText(cx, this.textY(2), label, w.color, 80, -0.5, 2);
                this._nameTimer = 80;   // keeps the HIDE sign off the same spot
                // HUD glyph flash flag — read by hud.js
                this.weaponPickupFlash = 30;
                // R421: full-screen wash in the weapon's color so the swap
                // reads as a tactile beat, not just a particle puff.
                const game = (typeof window !== 'undefined') ? window.__game : null;
                game?.triggerScreenFlash?.(8, w.color, 0.35);
                // Append to inventory if not present (keep MG in slot 0).
                // Cap total slots at 4 so the cycle stays readable; oldest
                // non-MG slot drops off on overflow.
                if (!this.weaponInventory.includes(type)) {
                    if (this.weaponInventory.length >= 4) {
                        // Drop the first non-MG entry (slot 1).
                        this.weaponInventory.splice(1, 1);
                    }
                    this.weaponInventory.push(type);
                }
            }
            this.weaponTimer = -1;   // R181: persist until hit
            const game = typeof window !== 'undefined' ? window.__game : null;
            game?._noteWeaponPickup?.(this, type);
        }
    }

    hurt(dmg, knockDir = 0, srcX = null, srcY = null) {
        if (this.iFrames > 0 || this.state === STATE.DIE) return;
        // R418: rage mode — fully invincible, brief deflect spark
        if (this.rageFrames > 0) {
            this.iFrames = Math.max(this.iFrames, 8);
            if (this._now('bounce', 20)) audio.sfxAt('ricochet', 0.7);
            particles.spawn(this.x + this.w / 2, this.y + this.h / 2,
                (Math.random() - 0.5) * 3, (Math.random() - 0.5) * 3, 12, '#ff8060', 2, 0);
            return;
        }
        // Training-ground god mode — show a brief deflect particle so the
        // player sees that an enemy *would* have hit them, but the run
        // continues uninterrupted. Critical for the tutorial flow.
        // Daily Challenge: scale incoming damage (after invincibility checks
        // above so god mode / rage still fully negate). Doubles the bite of
        // every hit on the GLASS WORLD / GLASS CANNON challenges.
        if (this.damageTakenMult && this.damageTakenMult !== 1) {
            dmg = dmg * this.damageTakenMult;
        }
        // R610: relic incoming-damage trade (ADRENALINE etc. take more for a
        // movement upside). Stacks multiplicatively with the daily mult above.
        if (this.relicTakenMult && this.relicTakenMult !== 1) {
            dmg = dmg * this.relicTakenMult;
        }
        if (this.godMode) {
            this.iFrames = Math.max(this.iFrames, 12);
            particles.floatingText(this.x + this.w / 2, this.textY(), 'NOPE', '#80e0ff', 30);
            return;
        }
        // R180: shield absorb. If raised and charged, consume charge equal
        // to the hit's weight (capped by `dmg` so a 1-dmg pellet drains 1
        // unit, a 3-dmg boss melee drains 3). If charge goes to zero, the
        // shield SHATTERS — particles, knockback, cooldown, but the HP hit
        // is still absorbed. Short i-frames after absorb so the next
        // immediate hit isn't free.
        if (this.shieldActive && this.shieldCharge > 0) {
            const cost = Math.min(this.shieldCharge, Math.max(1, dmg));
            this.shieldCharge -= cost;
            this._shieldNoHitFrames = 0;
            this.shieldFlashTimer = 8;
            this.shieldUsedThisStage = true;
            if (srcX != null) {
                this.lastHurtSrc = { x: srcX, y: srcY, frames: AMBIENT.DAMAGE_INDICATOR_F };
            }
            if (this.shieldCharge <= 0) {
                this.shieldCharge = 0;
                this.shieldCooldown = SHIELD_COOLDOWN;
                this.shieldBreakTimer = 20;
                this.shieldActive = false;
                audio.sfx('shieldBreak');
                particles.weaponHitBurst(
                    this.x + this.w / 2, this.y + this.h / 2,
                    'SHIELD', '#80e0ff'
                );
                particles.floatingText(this.x + this.w / 2, this.textY(), 'SHIELD!', '#ff8050', 36);
                // Light knockback on shatter so the player feels the break.
                this.knockX = knockDir * 1.8;
                this.vy = Math.min(this.vy, -2.0);
            } else {
                audio.sfx('shieldHit');
                particles.hitSpark(this.x + this.w / 2, this.y + this.h / 2, '#80e0ff');
                particles.floatingText(this.x + this.w / 2, this.textY(), 'BLOCK', '#80e0ff', 26);
            }
            // Brief i-frames so the next overlapping bullet doesn't drain
            // multiple stacks in one frame.
            this.iFrames = Math.max(this.iFrames, 12);
            return;
        }
        // Remember the damage source for the off-screen indicator
        if (srcX != null) {
            this.lastHurtSrc = { x: srcX, y: srcY, frames: AMBIENT.DAMAGE_INDICATOR_F };
        }
        this.hp -= dmg;
        // Bullet-time second-chance rescue
        if (this.hp <= 0 && !this.secondChanceUsed) {
            this.secondChanceUsed = true;
            this.hp = 1;
            this.bulletTimeFrames = 60;
            // The world slows down (game.js): his heart is louder than the music for as long.
            audio.sfx('heartbeat');
            audio.duck(0.05, 0.3, 0.6, 0.5);
            particles.floatingText(this.x + this.w / 2, this.textY(), 'CLOSE!', '#ff5050', 60);
        }
        if (this.hp <= 0) {
            this.kill();
            return;
        }
        this.state = STATE.HURT;
        this._endCharge();
        this.hurtTimer = HURT_FRAMES;
        this.iFrames = IFRAMES;
        this.knockX = knockDir * 2.4;
        this.vy = -3.0;
        this.combo = 0;
        // R606: a hit cancels overcharge and empties the meter — the whole
        // point is that it rewards staying untouched.
        if (this.overchargeFrames > 0 || this.overchargeMeter > 0) {
            this.overchargeFrames = 0;
            this.overchargeMeter = 0;
        }
        // R181: Contra-style weapon persistence — taking a hit drops power
        // weapons back to MG. Player retains their MG inventory slot but
        // loses anything they'd picked up. weaponInventory is reset to
        // just MG so the cycle key (Q/Tab) won't surface a now-orphan slot.
        // R568j (bug-fix): Bonzi is exempt — BANANA is his ONLY weapon, he
        // can't pick up power weapons in the first place, so the Contra
        // weapon-drop mechanic doesn't apply. Without this, a single hit
        // permanently silences his banana weapon for the rest of the stage.
        if (this.weapon !== 'MG' && this.character !== 'bonzi') {
            const lostWeapon = this.weapon;
            this.weapon = 'MG';
            this.weaponLevel = 1;
            this.weaponTimer = 0;
            this.weaponInventory = ['MG'];
            this._gunFalls = 9;     // it is heard on the floor after his cry
            particles.floatingText(
                this.x + this.w / 2, this.textY(),
                'LOST ' + lostWeapon, '#ff5050', 50, -0.4, 1
            );
        }
        // Drop any anchored state when hurt — being knocked off a ledge or
        // grapple should free Clippy completely, otherwise the anchor can
        // outlive the hurt and re-trap the player on resume. Self-heal in
        // _updateState catches the residue.
        this._grappleAnchor = null;
        this._ledgeAnchor = null;
        this._ledgeCooldown = 18;
        this._grappleCooldown = 12;
        this._grappleReleaseFrames = 0;
        // With his last heart he roars instead, on the next tick (RAGE).
        if (this.hp > 1 || this.rageUsedThisStage) audio.sfx(this._sound.hurt);
        this.input.rumble(0.7, 0.3, 140);   // R666: damage thump on gamepad
        particles.blood(this.x + this.w / 2, this.y + 6, knockDir > 0 ? -1 : 1);
        // Big game-feel: hit-pause + heavy screen shake on player damage
        this.hitPauseFrames = Math.max(this.hitPauseFrames || 0, AMBIENT.HIT_PAUSE_HURT_F);
        this.requestShake = Math.max(this.requestShake || 0, 4.5);
    }

    kill() {
        if (this.state === STATE.DIE) return;
        // Training-mode invincibility — same short-circuit as hurt() so pit
        // falls + other instant-death paths don't bypass god mode. The game
        // layer detects this via godMode + isDead() and teleports back to
        // playerStart instead of decrementing lives.
        if (this.godMode) {
            this.iFrames = Math.max(this.iFrames, 30);
            particles.floatingText(this.x + this.w / 2, this.textY(), 'NOPE', '#80e0ff', 30);
            // Mark for game-layer respawn — uses a one-shot flag rather than
            // STATE.DIE so the death-fanfare animation doesn't play.
            this._godModeRespawn = true;
            return;
        }
        this.state = STATE.DIE;
        this._endCharge();
        this.deathTimer = 0;
        this._grappleReleaseFrames = 0;
        // Bigger pop-up — Clippy launches dramatically before gravity yanks him
        // back. Direction biased away from facing so he flies backward.
        this.vy = -5.5;
        this.vx = -this.facing * 1.6;
        // Lock the spin direction at death time so it doesn't oscillate.
        this._deathSpin = this.facing >= 0 ? -1 : 1;
        // His last cry, and the sting under it (chord and flatline, the music steps back).
        // His body is heard when it comes down: see update().
        this._isDown = false;
        this._gunFalls = 0;
        audio.sfx(this._sound.die);
        audio.sfx('playerDeath');
        this.input.rumble(1.0, 1.0, 450);   // R666: long full-body death rumble
        const cx = this.x + this.w / 2, cy = this.y + this.h / 2;
        // Triple-burst explosion — initial red blast, then orange + smoke
        particles.explosion(cx, cy,         '#a01020', 30);
        particles.explosion(cx + 4, cy - 4, '#ff5050', 18);
        particles.explosion(cx - 4, cy + 2, '#ffe070', 14);
        // Shell-eject burst — Clippy's bullets scatter
        for (let i = 0; i < 6; i++) {
            particles.shellEject(cx + (Math.random() - 0.5) * 8, cy, (i & 1) ? 1 : -1);
        }
        this.requestShake = Math.max(this.requestShake || 0, 8);
        this.hitPauseFrames = Math.max(this.hitPauseFrames || 0, AMBIENT.HIT_PAUSE_HURT_F * 2);
        // Drop in-flight grenades silently — letting them keep ticking would
        // fire 'explode' SFX mid-death-sequence and damage enemies after the
        // player is already dying, which reads as bugged. Death is final.
        this.thrownGrenades.length = 0;
    }

    isDead() {
        return this.state === STATE.DIE && this.deathTimer > 90;
    }

    // R156: pick a random taunt line on kill, floated above Clippy's head.
    // Gated by cooldown + chance so combos don't turn into a wall of text.
    // Boss kills always taunt (cooldown still applies so a boss-then-grunt
    // chain doesn't double up).
    tauntKill(isBoss = false) {
        if (this._tauntCooldown > 0 || this.state === STATE.DIE) return;     // his last shots may still hit
        if (!isBoss && Math.random() >= TAUNT_CHANCE) return;
        const pool = (isBoss ? BOSS_TAUNTS : KILL_TAUNTS)[this.character];
        const line = pool[Math.floor(Math.random() * pool.length)];
        particles.floatingText(
            this.x + this.w / 2, this.textY(),
            line, isBoss ? '#ffe070' : '#80e0ff', 70, -0.45, 1,
        );
        this._tauntCooldown = TAUNT_COOLDOWN_F;
    }

    // R646: draw a projectile/effect sprite centered at screen (sx,sy),
    // rotated to a velocity vector so it points the way it's travelling.
    // `key` must already be loaded (caller gates on sprites.has). When the
    // velocity is ~0 (e.g. an impact FX), we draw unrotated. Pixel-snapped,
    // smoothing off. Returns true if it drew, false if the asset is missing
    // (so the caller can fall through to its procedural draw).
    _drawProjectileSprite(ctx, key, sx, sy, vx = 0, vy = 0) {
        const img = sprites.images.get(key);
        if (!img) return false;
        const speed = Math.hypot(vx, vy);
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        ctx.translate(Math.round(sx), Math.round(sy));
        if (speed > 0.01) {
            // Sprite is authored pointing RIGHT. Rotate to the travel angle.
            // When travelling leftward, mirror vertically after rotating so
            // the art's "up" stays up instead of flipping under the barrel.
            const angle = Math.atan2(vy, vx);
            ctx.rotate(angle);
            if (vx < 0) ctx.scale(1, -1);
        }
        ctx.drawImage(img, -(img.width >> 1), -(img.height >> 1));
        ctx.restore();
        return true;
    }

    // One puff of the flamethrower. The sheet holds four flames for each of five ages, from
    // the jet at the nozzle over tongues and clouds of fire to smoke. `n` counts them along
    // the stream: it picks one, turns it over, and pushes it aside as it gets older.
    _drawFlame(ctx, { x, y, vx, vy, age, n }) {
        const sheet = sprites.images.get('fx_flames');
        if (!sheet) return false;
        const C = 20, speed = Math.hypot(vx, vy) || 1;
        const late = age + n * 5 % 7;       // the ages blend into each other
        const row = late < 11 ? 0 : late < 22 ? 1 : late < 35 ? 2 : age < 47 ? 3 : 4;
        const lick = options.get('reducedMotion') ? 0 : age >> 2;
        const aside = [0, 1.6, -1.2, 0.8, -2, 1.2, -0.6][n % 7] * Math.min(1.4, age / 16);
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        ctx.globalAlpha = row < 4 ? 1 : Math.max(0, 0.7 - (age - 47) * 0.05);
        ctx.translate(Math.round(x - vy / speed * aside), Math.round(y + vx / speed * aside));
        ctx.rotate(Math.atan2(vy, vx) + (row > 2 ? (n * 3 % 4) * Math.PI / 2 : 0));
        if ((n * 5 >> 1) & 1) ctx.scale(1, -1);
        ctx.drawImage(sheet, (n * 7 + lick) % 4 * C, row * C, C, C, -C / 2, -C / 2, C, C);
        ctx.restore();
        return true;
    }

    // ---------- drawing ----------
    // The body can skip a frame (i-frame flicker) or be hidden (ducked in water).
    // His shots, aim and shield must not go with it, so they are drawn apart.
    draw(ctx, camera, level = null) {
        this._drawBody(ctx, camera, level);
        this._drawOverlays(ctx, camera);
        // R568e: Bonzi's special-ability FX layer — GAZE line, popup
        // windows, tantrum tears. Drawn last so they sit above body+bullets.
        if (this.character === 'bonzi' || this._popups?.length) this._drawBonziSpecials(ctx, camera);
    }

    _drawBody(ctx, camera, level) {
        // Plates with words stand clear of his painted head and inside the screen. While
        // one is up, texts that rise from him start above it (see textY).
        this._plateUp = false;
        const py = Math.round(this.y + this.h - 55 - camera.viewY);
        const plateX = (w) => {
            this._plateUp = true;
            return Math.round(Math.max(w / 2 + 2, Math.min(GAME.W - 2 - w / 2, this.x + this.w / 2 - camera.viewX)));
        };
        // One at a time: the name of a weapon just picked up, then HIDE or POUNCE, then how to throw, then his remarks.
        const naming = this._nameTimer > 0;
        const canHide = level && !naming && this.state !== STATE.COVER && this.onGround && this._coverNearby(level);
        const hidden = this.grassHidden || this.waterHidden || this.state === STATE.COVER;
        const canPounce = hidden && this._pounceTarget && this.state !== STATE.POUNCE;
        // The first grenade, for those who skip the READY card, which names the button.
        const canThrow = this.character !== 'bonzi' && this.grenades > 0 && !this._everThrewGrenade && !options.get('showReady')
            && !hidden && !naming && !canHide && this.state !== STATE.POUNCE && this.state !== STATE.DIE;
        // R217: idle bark bubble. Renders BEFORE other prompts so the
        // POUNCE / cover prompts (which are conditional on enemy state)
        // can paint over it without flicker if the situation changes
        // mid-bark. Fades in over the first 12f, holds, fades out over
        // the last 24f.
        if (this._idleBarkTimer > 0 && this._idleBarkText && !naming && !canHide && !canPounce && !canThrow) {
            const w = this._idleBarkText.length * 6 + 8;
            const px = plateX(w);
            const t = this._idleBarkTimer;
            const fadeIn = Math.min(1, (IDLE_BARK_DURATION - t) / 12);
            const fadeOut = Math.min(1, t / 24);
            const a = Math.min(fadeIn, fadeOut);
            ctx.save();
            ctx.globalAlpha = a * 0.9;
            ctx.fillStyle = 'rgba(12, 8, 20, 0.9)';
            ctx.fillRect(px - w / 2, py - 2, w, 11);
            ctx.fillStyle = '#a890b0';
            ctx.fillRect(px - w / 2, py - 2, w, 1);
            ctx.fillRect(px - w / 2, py + 8, w, 1);
            // tail anchored to Clippy's head, wherever the edge of the screen pushed the plate
            ctx.fillRect(Math.round(this.x + this.w / 2 - camera.viewX) - 1, py + 9, 2, 1);
            drawText(ctx, this._idleBarkText, px, py + 1, '#ffe070', 1, 'center');
            ctx.restore();
        }
        // R216: charge-shot ring. Renders BEFORE the player sprite so
        // the ring sits behind Clippy. Two phases: charging (yellow,
        // tightens as t→1) and full (white pulsing ring), to give a
        // clear "release now" tell.
        if (this._chargeTimer > 0) {
            const px = Math.round(this.x + this.w / 2 - camera.viewX);
            const py = Math.round(this.y + this.h - this._bodyMid() - camera.viewY);
            const t = Math.min(1, this._chargeTimer / 45);
            // Outer radius starts wide and tightens toward Clippy as
            // charge fills. Once full, locks at min radius and pulses.
            const baseR = this._chargeActive
                ? 20 + Math.sin(this._chargeTimer * 0.4) * 2
                : 28 - t * 8;
            ctx.save();
            ctx.globalAlpha = this._chargeActive ? 0.85 : 0.4 + t * 0.4;
            ctx.fillStyle = this._chargeActive ? '#ffffff' : '#ffe070';
            ctx.translate(px, py);
            ctx.fill(particles.ringPath(baseR));   // whole pixels, like the art
            ctx.translate(-px, -py);
            // Inner tick marks orbiting the ring — sells "energy."
            const tickCount = 4;
            for (let i = 0; i < tickCount; i++) {
                const a = (this._chargeTimer * 0.08) + i * (Math.PI * 2 / tickCount);
                const tx = px + Math.cos(a) * baseR;
                const ty = py + Math.sin(a) * baseR;
                ctx.fillStyle = this._chargeActive ? '#ffffff' : '#ffe070';
                ctx.fillRect(tx - 1, ty - 1, 2, 2);
            }
            ctx.restore();
        }
        // Cover prompt: a pulsing "↑ HIDE" hint above the player when they're
        // near a cover tile and not already in cover. Drawn FIRST so it sits
        // behind the player sprite — feels less HUD-ish, more diegetic.
        if (canHide) {
            const px = plateX(44);
            const pulse = (Math.sin(performance.now() * 0.012) + 1) * 0.5;
            ctx.save();
            ctx.globalAlpha = 0.55 + pulse * 0.35;
            ctx.fillStyle = 'rgba(8, 4, 14, 0.85)';
            ctx.fillRect(px - 22, py - 2, 44, 11);
            ctx.fillStyle = '#ffe070';
            ctx.fillRect(px - 22, py - 2, 44, 1);
            ctx.fillRect(px - 22, py + 8, 44, 1);
            drawText(ctx, '^ HIDE', px, py + 1, '#ffe070', 1, 'center');
            ctx.restore();
        }
        // Pounce prompt: when player is hidden AND a pounce target is in
        // range, show a pulsing cyan "C TO POUNCE" hint so they discover the move.
        // Cyan palette matches the parry-tier visual language.
        if (canPounce) {
            const text = `${promptFor(this.input, 'special')} TO POUNCE`, w = text.length * 6 + 4;
            const px = plateX(w), left = px - (w >> 1);
            const pulse = (Math.sin(performance.now() * 0.018) + 1) * 0.5;
            ctx.save();
            ctx.globalAlpha = 0.6 + pulse * 0.4;
            ctx.fillStyle = 'rgba(4, 12, 24, 0.9)';
            ctx.fillRect(left, py - 2, w, 11);
            ctx.fillStyle = '#80e0ff';
            ctx.fillRect(left, py - 2, w, 1);
            ctx.fillRect(left, py + 8, w, 1);
            drawText(ctx, text, px, py + 1, '#80e0ff', 1, 'center');
            ctx.restore();
        }
        // Grenade discovery hint — shows above Clippy until the player has
        // thrown one grenade. Suppressed during pounce / death / cover prompt
        // states so it doesn't stack with the cyan POUNCE hint.
        // R212: also suppressed when the READY card is on — that screen
        // already showed "GRENADE V" in the keymap. Veterans who flipped
        // showReady off still get this floating-above-Clippy hint on
        // their first grenade pickup.
        if (canThrow) {
            const text = `${promptFor(this.input, 'grenade')} TO THROW`, w = text.length * 6 + 4;
            const px = plateX(w), left = px - (w >> 1);
            const pulse = (Math.sin(performance.now() * 0.014) + 1) * 0.5;
            ctx.save();
            ctx.globalAlpha = 0.65 + pulse * 0.35;
            ctx.fillStyle = 'rgba(8, 18, 6, 0.9)';
            ctx.fillRect(left, py - 2, w, 11);
            ctx.fillStyle = '#80ff40';
            ctx.fillRect(left, py - 2, w, 1);
            ctx.fillRect(left, py + 8, w, 1);
            drawText(ctx, text, px, py + 1, '#80ff40', 1, 'center');
            ctx.restore();
        }

        // Ground-contact drop shadow. Anchored to _lastGroundY so it stays
        // on the floor while the player jumps, growing slightly larger and
        // dimmer with airtime. Sells "stands in the painted world" — without
        // this the sprite reads as a sticker pasted on top of the bg.
        // Hidden in water-duck (handled below via early-return path).
        if (!this.waterHidden && !this.grassHidden) {
            const shadowY = Math.round(this._lastGroundY - camera.viewY - 1);
            const shadowCX = Math.round(this.x + this.w / 2 - camera.viewX);
            const airHeight = Math.max(0, (this._lastGroundY - (this.y + this.h)));
            // Scale from full at ground → 1.4x faded at peak jump
            const airT = Math.min(1, airHeight / 80);
            const rx = 9 + airT * 3;
            const ry = 2.2 + airT * 0.4;
            const alpha = 0.42 * (1 - airT * 0.55);
            if (alpha > 0.04) {
                ctx.save();
                ctx.fillStyle = `rgba(0,0,0,${alpha.toFixed(3)})`;
                ctx.beginPath();
                ctx.ellipse(shadowCX, shadowY, rx, ry, 0, 0, Math.PI * 2);
                ctx.fill();
                ctx.restore();
            }
        }

        // Flicker on i-frames
        // A grapple holds the timer still, so its blink would hide him for good.
        if (this.iFrames > 0 && this.iFrames % 4 < 2 && this.state !== STATE.GRAPPLE) return;

        // Afterimage trail — render colored silhouettes BEHIND the live
        // sprite. Each snapshot is drawn into an isolated layer (save/restore
        // with a clipped region), painted as a flat-color silhouette, and
        // composited at fading alpha. Without the tint a straight low-alpha
        // draw reads as a ghost-of-self rather than a speed streak; the
        // colored silhouette sells the motion blur.
        // R153 pre-baked silhouettes: resolve the frame name from the
        // afterimage's stored frame string. Falls back to the cached
        // `sprites.drawSilhouette` path which keys by (name, color) so a
        // weapon tint we've seen before reuses the same offscreen canvas
        // forever. Eliminates the per-frame ctx.filter=brightness(0) pipeline
        // state change for the trail.
        for (const a of this._afterimages) {
            const aDims = spriteDims(a.frame);
            // Match the live sprite's body-core anchor so the streak traces the
            // torso, not the bbox center (else wide fire frames drift ~3px).
            const aCoreDX = getFrameAnchorX(a.frame) * (a.facing < 0 ? 1 : -1);
            const acx = a.x + this.w / 2 - camera.viewX + aCoreDX;
            const acy = a.y + this.h - aDims.h / 2 - camera.viewY + 1 + (playerFrameData.get(a.frame)?.footOffset || 0);
            const aAlpha = (1 - a.age / 14) * 0.3;
            if (aAlpha <= 0.03) continue;
            const drawX = Math.round(acx - aDims.w / 2);
            const drawY = Math.round(acy - aDims.h / 2);
            // The frame name in CLIPPY_MANIFEST is the same name we pass to
            // the silhouette cache. Failed lookups (procedural-only frames)
            // fall through to the legacy non-cached path.
            ctx.save();
            ctx.globalAlpha = aAlpha;
            // R173: just skip the afterimage if no baked silhouette is
            // available. The old filter+rect fallback drew a tinted
            // RECTANGLE next to Clippy whenever the captured frame (slide /
            // backdash / pounce / dashatk) wasn't in the manifest — those
            // are procedural-only states, so the fallback fired every dash
            // and read as a translucent red/blue panel hovering beside the
            // player. Better to lose the trail than to paint debug rects.
            sprites.drawSilhouette(ctx, a.frame, a.tint, drawX, drawY, a.facing < 0, 1);
            ctx.restore();
        }

        const pose = this._spritePose(camera);
        const { frame, dims, cx, cy, pivotX } = pose;

        // R606: Overcharge aura — a pulsing molten-gold ring under the sprite
        // while the boost is lit, plus a brighter flash burst on ignition.
        // Pivots on the geometric center so it never wobbles on spin/die.
        if (this.overchargeFrames > 0 && this.state !== STATE.DIE) {
            const bcx = Math.round(pivotX), bcy = Math.round(cy);
            const pulse = (Math.sin(performance.now() * 0.02) + 1) * 0.5;
            // Fade out over the last 30 frames so the boost visibly winds down.
            const fade = Math.min(1, this.overchargeFrames / 30);
            ctx.save();
            ctx.globalAlpha = (0.35 + pulse * 0.3) * fade;
            ctx.strokeStyle = '#ffd040';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.ellipse(bcx, bcy + dims.h / 2 - 2, 13 + pulse * 3, 5 + pulse * 1.5, 0, 0, Math.PI * 2);
            ctx.stroke();
            ctx.globalAlpha = (0.18 + pulse * 0.15) * fade;
            ctx.fillStyle = '#ffd040';
            ctx.beginPath();
            ctx.ellipse(bcx, bcy + dims.h / 2 - 2, 11, 4, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
        }
        if (this.overchargeFlash > 0) {
            const bcx = Math.round(pivotX), bcy = Math.round(cy);
            const t = this.overchargeFlash / 24;
            ctx.save();
            ctx.globalAlpha = 0.5 * t;
            ctx.fillStyle = '#ffffff';
            ctx.translate(bcx, bcy);
            ctx.fill(particles.ringPath(8 + (1 - t) * 30, 2));
            ctx.restore();
        }

        // In the swamp his picture ends at the surface; what is under it only shimmers through.
        const wading = this.inWater && this.waterFeet;
        let waded = false;
        if (this.waterHidden || wading) {
            let surface = Math.floor((this.y + this.h - 2) / GAME.TILE) * GAME.TILE;
            while (level?.isWater?.(this.x + this.w / 2, surface - 1)) surface -= GAME.TILE;
            const surfY = Math.round(surface - camera.viewY), surfX = Math.round(this.x + this.w / 2 - camera.viewX);
            // Ducked: only his loop, bandana and eyes look out, no gun.
            const head = `r720_${this.character === 'bonzi' ? 'bonzi' : 'clippy'}_crouch`;
            const shown = this.waterHidden && sprites.has(head) ? { ...pose, frame: head, dims: spriteDims(head),
                drawX: Math.round(surfX - spriteDims(head).w / 2 + getFrameAnchorX(head) * (this.facing < 0 ? 1 : -1)) } : pose;
            const drawY = this.waterHidden ? surfY - 13 : pose.drawY;
            const half = (top, bottom, alpha) => {
                ctx.save();
                ctx.beginPath();
                ctx.rect(0, top, GAME.W, bottom - top);
                ctx.clip();
                ctx.globalAlpha *= alpha;
                if (alpha < 1) sprites.draw(ctx, shown.frame, shown.drawX, drawY, this.facing < 0);
                else this._drawLit(ctx, camera, level, shown, drawY);
                ctx.restore();
            };
            if (wading && !this.waterHidden) half(surfY + 1, GAME.H, 0.3);
            half(0, surfY + 1, 1);
            this._waterTick = (this._waterTick || 0) + 0.2;
            ctx.fillStyle = '#7af0bf';
            ctx.globalAlpha = 0.45 + Math.sin(this._waterTick) * 0.2;
            ctx.fillRect(surfX - 9, surfY, 18, 1);
            if (this.waterHidden) {     // one ripple tells that he is hiding
                ctx.fillRect(surfX - 15 - Math.round(Math.sin(this._waterTick * 0.5) * 2), surfY + 2, 6, 1);
                ctx.fillRect(surfX + 9 + Math.round(Math.sin(this._waterTick * 0.5) * 2), surfY + 2, 6, 1);
            }
            ctx.globalAlpha = 1;
            if (this.waterHidden) return;
            // R373: shots, aim and recoil below still have to run.
            waded = true;
        }

        // Spin-jump rotates the whole sprite around its center
        if (this.state === STATE.SPIN_JUMP && this._spinJumpVisual
            && !playerFrameData.get(frame)?.pose?.startsWith('somersault_')
            && !(this._airFirePose() && this._posed('jump_aim'))) {
            ctx.save();
            ctx.translate(Math.round(pivotX), Math.round(cy));
            ctx.rotate(this.spinAngle * (this.facing > 0 ? 1 : -1));
            drawClippyFrame(ctx, frame, -dims.w / 2, -dims.h / 2, this.facing < 0);
            ctx.restore();
        } else if (this.state === STATE.DIE && !playerFrameData.get(frame)?.authoredReaction) {
            // R388: was a full-rotation spin + red glow rectangle — user
            // called this "flying spinning red box." Now: a short
            // hit-pop tumble (first 18f) that settles into the painted
            // v2_death sprawled-on-back pose. The painted sprite tells
            // the death story without needing the procedural halo.
            const settleAt = 18;
            const drawX = Math.round(cx - dims.w / 2);
            const drawY = Math.round(cy - dims.h / 2);
            if (this.deathTimer < settleAt) {
                // Brief tumble during the initial pop — pivot on geometric
                // center (pivotX), not the cored cx, so the tumble spins true.
                ctx.save();
                ctx.translate(Math.round(pivotX), Math.round(cy));
                const spinDir = this._deathSpin || -1;
                const tumbleFrac = this.deathTimer / settleAt;
                ctx.rotate(spinDir * tumbleFrac * Math.PI * 0.6);
                drawClippyFrame(ctx, frame, -dims.w / 2, -dims.h / 2, this.facing < 0);
                ctx.restore();
            } else {
                // Settled — paint the death sprite face-up, no rotation
                drawClippyFrame(ctx, frame, drawX, drawY, this.facing < 0);
            }
        } else if (!waded) {   // R373: skip body re-draw when wading already drew clipped body
            this._drawLit(ctx, camera, level, pose, pose.drawY);
        }

        // The painted pose owns the gun; its muzzle metadata also anchors fire.

        // Grapple line — taut diagonal line from Clippy's torso to the anchor.
        // Dark navy outline + cream-yellow core so it reads against painted
        // backgrounds. Anchor pulses at the tile to show "you're attached here".
        // Only draw the grapple line while ACTIVELY in GRAPPLE state with
        // a live anchor AND phase='pull'. The phase guard catches any stale
        // anchor leftover after release that the defensive cleanup hasn't
        // reached yet (draw can fire mid-update on hit-pause frames).
        if (this.state === STATE.GRAPPLE && this._grappleAnchor && this._grapplePhase === 'pull') {
            const ax = Math.round(this._grappleAnchor.x - camera.viewX);
            const ay = Math.round(this._grappleAnchor.y - camera.viewY);
            const grip=playerFrameData.get(frame)?.grappleGrip;
            const px = grip ? Math.round(pose.drawX + (this.facing < 0 ? dims.w-grip[0] : grip[0])) : Math.round(cx);
            const py = grip ? Math.round(pose.drawY + grip[1]) : Math.round(cy-2);
            ctx.save();
            ctx.lineWidth = 2;
            ctx.strokeStyle = '#1a1828';
            ctx.beginPath();
            ctx.moveTo(px, py);
            ctx.lineTo(ax, ay);
            ctx.stroke();
            ctx.lineWidth = 1;
            ctx.strokeStyle = '#ffe070';
            ctx.beginPath();
            ctx.moveTo(px, py);
            ctx.lineTo(ax, ay);
            ctx.stroke();
            // Anchor pulse
            const pulse = options.get('reducedMotion') || ((this._grappleTimer || 0) % 12) < 6 ? '#fff' : '#ffe070';
            ctx.fillStyle = pulse;
            ctx.fillRect(ax - 1, ay - 1, 3, 3);
            ctx.restore();
        }

        // Dash-attack: render a quick knife slash arc out in front
        if (this.state === STATE.DASH_ATTACK && !playerFrameData.get(frame)?.bakedMelee) {
            const t = 1 - (this.dashAtkTimer / DASH_ATK_FRAMES);
            const arcCx = Math.round(cx + this.facing * 8);
            const arcCy = Math.round(cy + 2);
            // Blade — bright streak from inside to outside
            const reach = 4 + Math.round(t * 10);
            ctx.fillStyle = '#fff';
            ctx.fillRect(arcCx, arcCy - 1, this.facing * reach, 2);
            ctx.fillStyle = '#c0e0ff';
            ctx.fillRect(arcCx + this.facing * (reach - 2), arcCy - 3, this.facing * 3, 1);
            ctx.fillRect(arcCx + this.facing * (reach - 2), arcCy + 2, this.facing * 3, 1);
            // Hilt
            ctx.fillStyle = '#604030';
            ctx.fillRect(arcCx - this.facing, arcCy - 1, this.facing * 2, 3);
        }
    }

    // His picture and every light that falls on it, all squashed together on landing.
    _drawLit(ctx, camera, level, pose, drawY) {
        const { frame, dims, drawX } = pose;
        const flip = this.facing < 0, calm = options.get('reducedMotion');
        const solid = ctx.globalAlpha;      // less than 1 while he fades out after a swap: his light goes with him
        ctx.save();
        if (pose.scaleY !== 1) {
            // Anchor at feet so the squash compresses toward the ground,
            // not the center.
            const feetX = drawX + dims.w / 2, feetY = drawY + dims.h;
            ctx.translate(feetX, feetY);
            ctx.scale(pose.scaleX, pose.scaleY);
            ctx.translate(-feetX, -feetY);
        }
        // R344: when hiding in cover, fade Clippy out as he 'steps
        // inside' the door/cave. After 15 frames he's at 25% alpha
        // so the player can still see his position without him
        // visually standing in front of the cover prop.
        if (this.state === STATE.COVER) {
            ctx.globalAlpha = solid * (1 - (Math.min(15, this._coverT || 0) / 15) * 0.6);
            drawClippyFrame(ctx, frame, drawX, drawY, flip);
            ctx.restore();
            return;
        }
        // R418: RAGE. A soft glow behind him, then a red and white rim: he is on
        // fire, and still himself. The last 45 frames fade, "almost over".
        const rage = Math.min(1, this.rageFrames / 45);
        if (rage > 0) {
            const glow = sprites.halo('#ff4020', 30), beat = calm ? 0.8 : 0.7 + 0.2 * Math.sin(performance.now() * 0.02);
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            ctx.globalAlpha = solid * beat * rage;
            ctx.drawImage(glow, Math.round(pose.pivotX) - 30, Math.round(this.y + this.h - this._bodyMid() - camera.viewY) - 30);
            ctx.restore();
        }
        drawClippyFrame(ctx, frame, drawX, drawY, flip);

        const rim = level && (RIM_BY_THEME[level.data.theme] || RIM_NEUTRAL);
        if (rim) {
            ctx.globalAlpha = solid * (rim.alpha || RIM_ALPHA);
            sprites.drawEdge(ctx, frame, rim.color, rim.side + 't', drawX, drawY, flip);
        }
        if (rage > 0) {
            ctx.globalAlpha = solid * rage;
            sprites.drawEdge(ctx, frame, !calm && ((performance.now() / 125) & 1) ? '#ffffff' : '#ff3020', 'lrtb', drawX, drawY, flip);
        } else if (this.hp > 0 && this.hp <= this.maxHp * 0.3 && this.iFrames === 0) {
            // Low health: his edge pulses red.
            const beat = (Math.sin(performance.now() * 0.013) + 1) * 0.5;
            ctx.globalAlpha = solid * (0.35 + beat * 0.6);
            sprites.drawEdge(ctx, frame, '#ff3030', 'lrtb', drawX, drawY, flip);
        }

        // Muzzle light: every shot lights his body and gun from the barrel outward,
        // and nothing around him. Decays with recoilTimer, so it pulses with each shot.
        const picture = sprites.images.get(frame);    // none while he is only a drawn stand-in
        if (picture && this.recoilTimer > 0 && this._shotRecoil && this._shotRecoil.weapon !== 'CHAINSAW' && !calm) {
            const flashT = Math.min(1, this.recoilTimer / this._shotRecoil.duration);
            const hex = parseInt(this._shotRecoil.color.slice(1), 16);
            const rgb = `${hex >> 16},${(hex >> 8) & 255},${hex & 255}`;
            const tip = getFrameMuzzle(frame) || [dims.w, dims.h / 2];
            const c = (lightCanvas ||= document.createElement('canvas')), g = c.getContext('2d');
            if (c.width < dims.w || c.height < dims.h) { c.width = Math.max(128, dims.w); c.height = Math.max(128, dims.h); }
            g.globalCompositeOperation = 'source-over';
            g.clearRect(0, 0, dims.w, dims.h);
            g.drawImage(picture, 0, 0);
            g.globalCompositeOperation = 'source-in';
            const grad = g.createRadialGradient(tip[0], tip[1], 0, tip[0], tip[1], 34);
            grad.addColorStop(0, `rgba(${rgb},${(0.42 * flashT).toFixed(3)})`);
            grad.addColorStop(0.45, `rgba(${rgb},${(0.15 * flashT).toFixed(3)})`);
            grad.addColorStop(1, `rgba(${rgb},0)`);
            g.fillStyle = grad;
            g.fillRect(0, 0, dims.w, dims.h);
            ctx.globalAlpha = solid;
            ctx.globalCompositeOperation = 'lighter';
            ctx.imageSmoothingEnabled = false;
            ctx.translate(drawX + (flip ? dims.w : 0), drawY);
            if (flip) ctx.scale(-1, 1);
            ctx.drawImage(c, 0, 0, dims.w, dims.h, 0, 0, dims.w, dims.h);
        }
        ctx.restore();
    }

    // Where a text goes that must not lie across his face: `scale` 2 for double-size letters.
    textY(scale = 1) {
        return this.y + this.h - 42 - (scale > 1 ? 15 : 8) - (this._plateUp ? 14 : 0);
    }

    // Half the height he is painted at, up from his soles. The hit box only covers his
    // lower half, so its middle is his knees.
    _bodyMid() {
        return this.h > STAND_HEIGHT - 4 ? 20 : this.h > PRONE_HEIGHT ? 14 : 9;
    }

    // Aim reticle, shots, grenades and shield bubble.
    _drawOverlays(ctx, camera) {
        // Aim crosshair at actual cursor. The lead-line from player-to-cursor
        // was previously drawn here but it added visual noise without helping
        // the player aim (the crosshair already shows the target); removed.
        // R698: hasMouse gate — duo P2's stick aim sets aimActive but has no
        // cursor position, so the crosshair would pin at (0,0).
        if (this.weapon !== 'CHAINSAW' && this.input.hasMouse && this.input.aimActive && this.state !== STATE.DIE && this.state !== STATE.HURT) {
            const mx = this.input.mouseX, my = this.input.mouseY;
            // Crosshair: 4 bars + center dot, with a pulsing outer ring so the
            // reticle stays findable against busy painted bgs.
            const cx = Math.round(mx), cy = Math.round(my);
            const pulse = (Math.sin(performance.now() * 0.012) + 1) * 0.5; // 0..1
            ctx.fillStyle = `rgba(255, 224, 112, ${0.18 + pulse * 0.22})`;
            // Outer ring (8 dots forming a diamond)
            ctx.fillRect(cx, cy - 6, 1, 1);
            ctx.fillRect(cx, cy + 6, 1, 1);
            ctx.fillRect(cx - 6, cy, 1, 1);
            ctx.fillRect(cx + 6, cy, 1, 1);
            ctx.fillRect(cx - 4, cy - 4, 1, 1);
            ctx.fillRect(cx + 4, cy - 4, 1, 1);
            ctx.fillRect(cx - 4, cy + 4, 1, 1);
            ctx.fillRect(cx + 4, cy + 4, 1, 1);
            // A dark edge first: bare red ticks vanished on the red and brown stages.
            ctx.fillStyle = '#1a0500';
            ctx.fillRect(cx - 5, cy - 1, 5, 3);
            ctx.fillRect(cx + 1, cy - 1, 5, 3);
            ctx.fillRect(cx - 1, cy - 5, 3, 5);
            ctx.fillRect(cx - 1, cy + 1, 3, 5);
            ctx.fillStyle = '#ff5050';
            ctx.fillRect(cx - 4, cy, 3, 1);
            ctx.fillRect(cx + 2, cy, 3, 1);
            ctx.fillRect(cx, cy - 4, 1, 3);
            ctx.fillRect(cx, cy + 2, 1, 3);
            ctx.fillStyle = '#ffe070';
            ctx.fillRect(cx, cy, 1, 1);
        } else if (this.weapon !== 'CHAINSAW' && !this.input.hasMouse && this.input.aimActive
                   && this.state !== STATE.DIE && this.state !== STATE.HURT) {
            // R699: duo P2 aims with the right stick — no cursor position, so
            // float a small reticle a fixed distance from the player along the
            // aim direction. aimVec is sticky after release, which is correct:
            // aimFor() keeps returning it, so shots still go where this shows.
            const origin = this._damageOrigin();
            const ax = Math.round(origin.x + this.input.aimVec.x * 40 - camera.viewX);
            const ay = Math.round(origin.y + this.input.aimVec.y * 40 - camera.viewY);
            const pulse = (Math.sin(performance.now() * 0.012) + 1) * 0.5; // 0..1
            // Same palette as the mouse crosshair (opaque red ticks + yellow
            // center + pulsing accents) so both reticles read as one language;
            // translucent ticks vanished against busy painted backgrounds.
            ctx.fillStyle = `rgba(255, 224, 112, ${0.18 + pulse * 0.22})`;
            ctx.fillRect(ax - 4, ay - 4, 1, 1);
            ctx.fillRect(ax + 4, ay - 4, 1, 1);
            ctx.fillRect(ax - 4, ay + 4, 1, 1);
            ctx.fillRect(ax + 4, ay + 4, 1, 1);
            ctx.fillStyle = '#1a0500';
            ctx.fillRect(ax - 4, ay - 1, 4, 3);
            ctx.fillRect(ax + 1, ay - 1, 4, 3);
            ctx.fillRect(ax - 1, ay - 4, 3, 4);
            ctx.fillRect(ax - 1, ay + 1, 3, 4);
            ctx.fillStyle = '#ff5050';
            ctx.fillRect(ax - 3, ay, 2, 1);
            ctx.fillRect(ax + 2, ay, 2, 1);
            ctx.fillRect(ax, ay - 3, 1, 2);
            ctx.fillRect(ax, ay + 2, 1, 2);
            ctx.fillStyle = '#ffe070';
            ctx.fillRect(ax, ay, 1, 1);
        }

        // Bullets
        const tip = this.bullets.length ? this._muzzleWorldPos(camera) : null;
        let flame = null;       // the one drawn before, for what burns between the two
        for (const b of this.bullets) {
            const shown = tracerPos(b);
            if (!shown) continue;   // still inside the painted barrel
            // He runs half as fast as a bullet flies and nearly as fast as fire: whatever he
            // shoots shows once it is clear of the gun he points that way. Rockets and flames gain
            // on him too slowly for that: they begin on the barrel.
            if (!b.banana && !b._decorative && !b.stuck) {
                const speed = Math.hypot(b.vx, b.vy) || 1, ux = b.vx / speed, uy = b.vy / speed;
                const ahead = (shown.x - tip.x) * ux + (shown.y - tip.y) * uy;
                if (ahead < ({ HOMING: -14, FLAME: -7 }[b.weapon] ?? 2) && ahead > -40 && ux * this.aim.x + uy * this.aim.y > 0.7) continue;
            }
            // Fire is hardly faster than he runs. Aimed at a slant it would rise beside the gun:
            // the first stretch of the stream bends from the muzzle into its own way.
            if (b.weapon === 'FLAME' && !b._decorative && !b.stuck) {
                const speed = Math.hypot(b.vx, b.vy) || 1, ux = b.vx / speed, uy = b.vy / speed;
                const ahead = (shown.x - tip.x) * ux + (shown.y - tip.y) * uy, k = 1 - Math.max(0, Math.min(1, ahead / 30));
                if (ahead > -40 && ux * this.aim.x + uy * this.aim.y > 0.7) {
                    shown.x -= (shown.x - tip.x - ahead * ux) * k;
                    shown.y -= (shown.y - tip.y - ahead * uy) * k;
                }
            }
            const trailX = shown.x - b.x, trailY = shown.y - b.y;
            const bx = Math.round(shown.x - camera.viewX);
            const by = Math.round(shown.y - camera.viewY);
            // Stuck-in-wall bullets fade out as a tiny embedded pixel — no glow,
            // no hot center. Adds a beat of "you hit the wall, here's the divot"
            // before vanishing, rather than the bullet disappearing on contact.
            if (b.stuck) {
                // R568d/R568k: banana goo uses painted sprites. Pre-detonate
                // pulse alternates between banana_stuck and banana_pulse as
                // the fuse runs; final 30 frames flip to banana_detonate for
                // the warning beat. Other weapons get the small divot below.
                if (b.banana) {
                    const urgent = b.stuckLife < 30;
                    let key;
                    if (urgent) {
                        // Final 0.5s: about-to-pop, fastest flash
                        key = (performance.now() % 140) < 70 ? 'banana_detonate' : 'banana_pulse';
                    } else if (b.stuckLife < 60) {
                        // Mid fuse: slower pulse
                        key = (performance.now() % 240) < 120 ? 'banana_pulse' : 'banana_stuck';
                    } else {
                        // Early fuse: settled
                        key = 'banana_stuck';
                    }
                    if (sprites.has(key)) {
                        // Its peel lies on whatever it hit: ground, wall or ceiling.
                        drawTurned(ctx, sprites.images.get(key), bx, by, b._sits || 0, 4);
                    } else {
                        // Fallback to procedural blob if asset missing
                        ctx.fillStyle = b.color;
                        ctx.fillRect(bx - 4, by - 4, 8, 8);
                    }
                    continue;
                }
                const fade = b.stuckLife / b.stuckLifeMax;
                ctx.globalAlpha = fade * 0.85;
                ctx.fillStyle = b.color;
                ctx.fillRect(bx, by, 2, 2);
                ctx.fillStyle = '#fff';
                ctx.globalAlpha = fade * 0.4;
                ctx.fillRect(bx, by, 1, 1);
                ctx.globalAlpha = 1;
                continue;
            }
            if (b.weapon === 'LASER') {
                // R646: painted dart sprite if present (2-frame flicker by
                // bullet age), else the procedural dart below.
                const laserKey = (sprites.has('proj_laser_2') && (Math.floor((b.life || 0) / 2) % 2 === 0))
                    ? 'proj_laser_2' : 'proj_laser';
                if (sprites.has(laserKey) &&
                    this._drawProjectileSprite(ctx, laserKey, bx, by, b.vx, b.vy)) {
                    continue;
                }
                // Short cyan dart — outer glow + bright core. Previous render
                // drew a continuous prev→current beam that read as a hard
                // white aim-line across the screen, which players described
                // as "weird". Now it's a focused projectile, not a streak.
                ctx.fillStyle = b.color;
                ctx.globalAlpha = 0.55;
                ctx.fillRect(bx - 2, by - 1, 5, 3);
                ctx.globalAlpha = 1;
                ctx.fillRect(bx - 1, by, 3, 1);
                ctx.fillStyle = '#fff';
                ctx.fillRect(bx, by, 1, 1);
            } else if (b.weapon === 'THUNDER') {
                // It stays on the barrel while he moves on, as long as he points that way.
                const ox = b.boltX - b.chainStartX, oy = b.boltY - b.chainStartY, nx = b.boltX - tip.x, ny = b.boltY - tip.y, far = Math.hypot(nx, ny);
                const held = nx * ox + ny * oy > 0.9 * far * Math.hypot(ox, oy) && nx * this.aim.x + ny * this.aim.y > 0.7 * far;
                drawThunderBolt(ctx, b, camera, options.get('reducedMotion'), sprites.images.get('fx_spark_cold_2'), held ? tip : null);
            } else if (b.weapon === 'FLAME') {
                // One stream of fire: between a puff and the one fired before it burns
                // another, and no two neighbours look alike.
                b.puff ??= this._puffs = (this._puffs || 0) + 1;
                const puff = { x: shown.x - camera.viewX, y: shown.y - camera.viewY, vx: b.vx, vy: b.vy, age: 60 - (b.life ?? 60), n: 2 * b.puff };
                if (flame?.n === puff.n - 2 && Math.hypot(flame.x - puff.x, flame.y - puff.y) < 24) {
                    this._drawFlame(ctx, { x: (flame.x + puff.x) / 2, y: (flame.y + puff.y) / 2, vx: flame.vx + b.vx, vy: flame.vy + b.vy, age: (flame.age + puff.age) / 2, n: puff.n - 1 });
                }
                flame = puff;
                if (this._drawFlame(ctx, puff)) continue;
                // Soft flame puff
                ctx.fillStyle = b.color;
                ctx.globalAlpha = 0.6;
                ctx.fillRect(bx - 2, by - 2, 5, 5);
                ctx.globalAlpha = 1;
                ctx.fillStyle = '#ffe070';
                ctx.fillRect(bx - 1, by - 1, 3, 3);
            } else if (b.weapon === 'BANANA') {     // those of the tag-in that pierce as well
                // It tumbles the way it flies: four painted steps, then a quarter turn.
                if (sprites.has('banana_flight')) {
                    const turn = options.get('reducedMotion') ? 0 : Math.floor(b.life / 3) * (b.vx < 0 ? 1 : -1);
                    const step = ((turn % 16) + 16) % 16, name = step & 3 ? `banana_flight_${(step & 3) + 1}` : 'banana_flight';
                    drawTurned(ctx, sprites.images.get(name) || sprites.images.get('banana_flight'), bx, by, step >> 2);
                } else {
                    // Fallback procedural blob
                    ctx.fillStyle = b.color;
                    ctx.fillRect(bx - 2, by - 2, 5, 5);
                }
            } else {
                // R646: HOMING painted missile sprite. Keep the curve trail
                // below (path readability) then draw the missile on top,
                // oriented to travel. 2-frame exhaust flicker if _2 exists.
                if (b.weapon === 'HOMING' && sprites.has('proj_missile_1')) {
                    if (b.prevX != null) {
                        const px = Math.round(b.prevX + trailX - camera.viewX);
                        const py = Math.round(b.prevY + trailY - camera.viewY);
                        ctx.globalAlpha = 0.45;
                        this._line(ctx, px, py, bx, by, b.color, 1);
                        ctx.globalAlpha = 1;
                    }
                    const mKey = (sprites.has('proj_missile_2') && (Math.floor(performance.now() / 60) % 2 === 0))
                        ? 'proj_missile_2' : 'proj_missile_1';
                    if (this._drawProjectileSprite(ctx, mKey, bx, by, b.vx, b.vy)) {
                        continue;
                    }
                }
                // R646: shared painted bullet sprite for MG/SPREAD/SHOTGUN.
                if ((b.weapon === 'MG' || b.weapon === 'SPREAD' || b.weapon === 'SHOTGUN')
                    && sprites.has('proj_bullet')) {
                    // The bright one only: the dark red flicker frame got lost on red stages.
                    const bKey = sprites.has('proj_bullet_2') ? 'proj_bullet_2' : 'proj_bullet';
                    if (this._drawProjectileSprite(ctx, bKey, bx, by, b.vx, b.vy)) {
                        continue;
                    }
                }
                // HOMING gets a curve-revealing trail — its path is non-linear so the trail adds info.
                if (b.weapon === 'HOMING' && b.prevX != null) {
                    const px = Math.round(b.prevX + trailX - camera.viewX);
                    const py = Math.round(b.prevY + trailY - camera.viewY);
                    ctx.globalAlpha = 0.45;
                    this._line(ctx, px, py, bx, by, b.color, 1);
                    ctx.globalAlpha = 1;
                }
                // MG/SPREAD get a short directional motion-streak — 3px behind
                // the bullet along its velocity vector. Sells the "hot pellet
                // ripping through the air" read without crowding the screen
                // (the streak is only 3px, not a full prev→curr line).
                if ((b.weapon === 'MG' || b.weapon === 'SPREAD') && (b.vx || b.vy)) {
                    const sp = Math.hypot(b.vx, b.vy) || 1;
                    const ux = b.vx / sp, uy = b.vy / sp;
                    const tailX = bx - Math.round(ux * 3);
                    const tailY = by - Math.round(uy * 3);
                    ctx.strokeStyle = b.color;
                    ctx.globalAlpha = 0.55;
                    ctx.lineWidth = 1;
                    ctx.beginPath();
                    ctx.moveTo(tailX + 0.5, tailY + 0.5);
                    ctx.lineTo(bx + 0.5, by + 0.5);
                    ctx.stroke();
                    ctx.globalAlpha = 1;
                }
                // Outer glow
                ctx.fillStyle = b.color;
                ctx.globalAlpha = 0.5;
                ctx.fillRect(bx - 2, by - 2, 5, 5);
                ctx.globalAlpha = 1;
                ctx.fillRect(bx - 1, by - 1, 3, 3);
                // Hot center
                ctx.fillStyle = '#fff';
                ctx.fillRect(bx, by, 1, 1);
            }
        }

        // Thrown grenades: the picture of the pickup, tumbling in quarter turns so its
        // pixels stay whole. It blinks red in the final 15 frames before detonation.
        for (const g of this.thrownGrenades) {
            const gx = Math.round(g.x - camera.viewX);
            const gy = Math.round(g.y - camera.viewY);
            const blink = g.fuse < 15 && Math.floor(g.fuse / 3) % 2 === 0;
            const img = sprites.images.get('pickup_grenade');
            if (!img) {
                ctx.fillStyle = blink ? '#ff5050' : '#506030';
                ctx.fillRect(gx - 3, gy - 4, 6, 8);
                continue;
            }
            ctx.save();
            ctx.imageSmoothingEnabled = false;
            ctx.translate(gx, gy);
            ctx.rotate(Math.round(g.spin / (Math.PI / 2)) * (Math.PI / 2));
            ctx.drawImage(img, -(img.width >> 1), -(img.height >> 1));
            if (blink) {
                ctx.globalAlpha = 0.75;
                ctx.drawImage(sprites.silhouette('pickup_grenade', '#ff4030'), -(img.width >> 1), -(img.height >> 1));
            }
            ctx.restore();
        }

        // R180: shield bubble + shatter. Drawn last so it sits over the
        // sprite. Bubble = pulsing cyan ring + filled translucent disc, with
        // segment ticks (one per remaining charge unit) on the perimeter so
        // the player can read remaining strength at a glance. Shatter =
        // expanding broken-ring particles for `shieldBreakTimer` frames.
        if (this.shieldActive || this.shieldBreakTimer > 0) {
            const bcx = Math.round(this.x + this.w / 2 - camera.viewX);
            // Around the painted body, head to soles, not around the short hit box.
            const mid = this._bodyMid();
            const bcy = Math.round(this.y + this.h - mid - camera.viewY);
            const baseR = mid === 20 ? 24 : 20;
            ctx.save();
            if (this.shieldBreakTimer > 0) {
                // Shatter: ring expanding outward over the timer, alpha
                // fading. Render as 8 broken arc dots so it reads as a
                // ring breaking apart, not a smooth fade.
                const t = 1 - (this.shieldBreakTimer / 20);
                const ringR = baseR + t * 14;
                const alpha = (1 - t) * 0.9;
                ctx.fillStyle = '#80e0ff';
                ctx.globalAlpha = alpha;
                for (let i = 0; i < 8; i++) {
                    const a = (i / 8) * Math.PI * 2 + t * 0.3;
                    const px = Math.round(bcx + Math.cos(a) * ringR);
                    const py = Math.round(bcy + Math.sin(a) * ringR);
                    ctx.fillRect(px - 1, py - 1, 3, 3);
                }
            } else {
                // Active bubble
                const pulse = (this.bootTimer = (this.bootTimer || 0) + 1, Math.sin(this.bootTimer * 0.2) * 0.15);
                const lowCharge = this.shieldCharge <= 1;
                const flicker = lowCharge && ((this.bootTimer >> 1) & 1);
                if (flicker) { ctx.restore(); return; }
                const alphaBase = this.shieldFlashTimer > 0 ? 0.55 : 0.28;
                ctx.globalAlpha = alphaBase + pulse;
                // Filled disc (very translucent)
                ctx.fillStyle = '#80e0ff';
                for (let dy = -baseR; dy <= baseR; dy++) {
                    const rowW = Math.floor(Math.sqrt(baseR * baseR - dy * dy));
                    ctx.fillRect(bcx - rowW, bcy + dy, rowW * 2, 1);
                }
                // Ring outline (more opaque)
                ctx.globalAlpha = Math.min(1, alphaBase * 2.4 + pulse * 0.6);
                ctx.fillStyle = this.shieldFlashTimer > 0 ? '#ffffff' : '#80e0ff';
                for (let i = 0; i < 24; i++) {
                    const a = (i / 24) * Math.PI * 2;
                    const px = Math.round(bcx + Math.cos(a) * baseR);
                    const py = Math.round(bcy + Math.sin(a) * baseR);
                    ctx.fillRect(px, py, 1, 1);
                }
                // Charge ticks: bright nodes just above the ring, one per
                // remaining whole-unit charge. Helps the player read "I
                // have 2 hits left" without staring at the HUD.
                const ticks = Math.ceil(this.shieldCharge);
                ctx.globalAlpha = 1;
                ctx.fillStyle = '#ffffff';
                for (let i = 0; i < ticks; i++) {
                    const a = -Math.PI / 2 + (i - (ticks - 1) / 2) * 0.35;
                    const px = Math.round(bcx + Math.cos(a) * (baseR + 4));
                    const py = Math.round(bcy + Math.sin(a) * (baseR + 4));
                    ctx.fillRect(px - 1, py - 1, 3, 3);
                }
            }
            ctx.restore();
        }
    }

    // Grapple fire — line-traces from Clippy's body center along the aim
    // vector up to MAX_RANGE px, sampling each 4px step. The first SOLID tile
    // along that ray becomes the anchor. Returns true if anchored (and sets
    // STATE.GRAPPLE), false otherwise. Failed throws cost a brief cooldown.
    _fireGrapple(level) {
        // Extended range + aim-assist fan: previously a single 96px ray meant
        // any aim drift missed entirely, leading to "9 in 10 throws don't
        // even try" feel. Now we sweep a ±25° cone of rays around the aim
        // vector at 144px range and pick the closest hit. Cheap (15 rays *
        // 36 samples = ~540 isSolid calls, runs once per press).
        const MAX_RANGE = 144;
        const STEP = 4;
        const ax = this.aim?.x ?? this.facing;
        const ay = this.aim?.y ?? -0.4;
        const norm = Math.hypot(ax, ay) || 1;
        const aimAngle = Math.atan2(ay / norm, ax / norm);
        const ox = this.x + this.w / 2;
        const oy = this.y + this.h / 2;
        // Aim-assist cone: 15 rays from -25° to +25° around aim. Picks the
        // closest hit by distance, so the player feels like they auto-locked
        // onto the nearest grappleable surface in roughly the right direction.
        const CONE = (25 * Math.PI) / 180;
        const RAYS = 15;
        let bestX = null, bestY = null, bestD = Infinity;
        for (let r = 0; r < RAYS; r++) {
            const t = RAYS === 1 ? 0.5 : r / (RAYS - 1);
            const angle = aimAngle + (t * 2 - 1) * CONE;
            const nx = Math.cos(angle);
            const ny = Math.sin(angle);
            for (let d = STEP; d <= MAX_RANGE; d += STEP) {
                const px = ox + nx * d;
                const py = oy + ny * d;
                if (level && level.isSolid(px, py)) {
                    if (d < bestD) { bestX = px; bestY = py; bestD = d; }
                    break;
                }
            }
        }
        const foundX = bestX, foundY = bestY;
        if (foundX == null) {
            // Failed throw — short cooldown so the player can retry quickly
            this._grappleCooldown = 12;
            audio.sfxAt('grappleFire', 0.5);
            return false;
        }
        this._grappleAnchor = { x: foundX, y: foundY };
        this._grapplePhase = 'pull';
        this._grappleTipX = foundX;
        this._grappleTipY = foundY;
        this._grappleTimer = 0;
        this._grappleReleaseFrames = 0;
        this.state = STATE.GRAPPLE;
        this.iFrames = Math.max(this.iFrames, 18);
        audio.sfx('grappleFire');
        // Tiny anchor-impact burst at the hit tile
        for (let i = 0; i < 3; i++) {
            particles.spawn(
                foundX, foundY,
                (Math.random() - 0.5) * 0.8,
                (Math.random() - 0.5) * 0.8 - 0.2,
                10, '#fff', 1, 0.04
            );
        }
        return true;
    }

    // Grapple tick — pulls Clippy toward the anchor at a fixed speed.
    // Releases on: arrival (within 8px), hit ceiling/wall, ground contact,
    // or player presses jump/special again. Sets vx/vy each frame from the
    // unit vector toward the anchor.
    _tickGrapple(level) {
        if (!this._grappleAnchor) {
            this.state = STATE.JUMP;
            return;
        }
        const ax = this._grappleAnchor.x - (this.x + this.w / 2);
        const ay = this._grappleAnchor.y - (this.y + this.h / 2);
        const d = Math.hypot(ax, ay);
        const PULL_SPEED = 3.4;
        // Failsafe timeout: 60f (1s) max grapple. Beyond that, the player is
        // probably wedged against a wall/boss hitbox with no clean release
        // path. Force release rather than freeze input forever.
        this._grappleTimer = (this._grappleTimer || 0) + 1;
        const stuck = this._grappleTimer > 60;
        // Wall-stuck detect: pulling but barely moving for 6+ frames means
        // we're jammed against geometry. Release so the player can recover.
        const moved = Math.abs(this.vx) + Math.abs(this.vy);
        if (moved < 0.4) this._grappleStuck = (this._grappleStuck || 0) + 1;
        else this._grappleStuck = 0;
        const wallStuck = this._grappleStuck > 6;
        if (d < 10 || stuck || wallStuck || this.input.isPressed('jump') || this.input.isPressed('special')) {
            // Release: meaningful upward kick so the arrival lands on top of
            // the grappled surface instead of pinging off and falling. Also
            // grant a fresh air-jump so the player has an out if the anchor
            // was a wall mid-pit (chain a double-jump to safety).
            this._grappleAnchor = null;
            this._grapplePhase = null;
            this._grappleTimer = 0;
            this._grappleStuck = 0;
            this.state = STATE.JUMP;
            this.vy = Math.min(this.vy, -4.2);
            this.airJumpsLeft = Math.max(this.airJumpsLeft, 1);
            this._grappleCooldown = 6;
            this._grappleReleaseFrames = GRAPPLE_RELEASE_FRAMES;
            return;
        }
        this.vx = (ax / d) * PULL_SPEED;
        this.vy = (ay / d) * PULL_SPEED;
        audio.sfx('grappleReel');      // a loop: it runs for as long as he is pulled
        // Cap drift to a max so vertical pulls don't snap-teleport
        this.iFrames = Math.max(this.iFrames, 4);
    }

    // ===================== Ledge grab =====================
    // R152: cling to a ledge edge when falling/jumping past it. Probe samples
    // the tile column at Clippy's leading edge:
    //   - tile at HEAD height must be SOLID (the wall)
    //   - tile one row ABOVE the head must be EMPTY (the ledge top has open space)
    //   - player must be moving horizontally toward the wall OR aim is held that way
    // On match, snap into LEDGE_HANG with the player aligned so the top of his
    // sprite sits one pixel BELOW the ledge top line.
    _probeLedgeGrab(level) {
        const T = GAME.TILE;
        // Only fire while descending or slowly rising — avoids cancelling a
        // fresh jump take-off the same frame.
        if (this.vy < -1.5) return;
        // Pick the side to probe: positive vx → right wall, negative → left
        // wall, zero → use facing. Allows a held-jump-into-wall to grab.
        const side = (this.vx > 0.3) ? 1 : (this.vx < -0.3) ? -1 : this.facing;
        // Probe column: just outside Clippy's leading edge
        const probeX = side > 0 ? this.x + this.w + 1 : this.x - 1;
        // Probe rows: at head and one row above
        const headY = this.y + 6;          // ~5px below top of sprite
        const aboveY = this.y - 4;
        const wallSolid = level.isSolid(probeX, headY);
        const lipClear  = !level.isSolid(probeX, aboveY);
        if (!wallSolid || !lipClear) return;
        // Find the exact top edge of the wall tile so we can snap precisely.
        // Walk up from headY until we exit the solid; that y is the ledge top.
        let ty = Math.floor(headY / T);
        while (ty > 0 && level.isSolid(probeX, ty * T + 2)) ty--;
        const ledgeTopY = (ty + 1) * T;  // pixel y of the empty row's bottom
        // Anchor for the hang pose: player's TOP edge sits at (ledgeTopY + 2),
        // so the top sliver of sprite peeks above the ledge — reads as a hand-
        // grip on the lip.
        this.y = ledgeTopY + 2;
        this.x = side > 0 ? (Math.floor(probeX / T) * T - this.w)
                          : ((Math.floor(probeX / T) + 1) * T);
        this.vx = 0; this.vy = 0;
        this.state = STATE.LEDGE_HANG;
        // How far down the floor is, for his picture: in a shaft one tile deep he has no
        // room to hang and kneels at the edge instead.
        const mid = this.x + this.w / 2;
        let room = T;
        while (room < 4 * T && !level.isSolid(mid, ledgeTopY + room + 2) && level.tileAt(mid, ledgeTopY + room + 2) !== 2 /* TILE.PLATFORM */) room += T;
        this._ledgeAnchor = { x: this.x, y: this.y, ledgeY: ledgeTopY, room };
        this._ledgeFacing = side;
        this.facing = side;
        this.airJumpsLeft = 1;             // fresh air-jump granted on release
        this.iFrames = Math.max(this.iFrames, 6);
        audio.sfx(this._sound.grab);
        particles.dust(this.x + this.w / 2, this.y + 4);
    }

    // While hanging: gravity off, can release with DOWN, pull up with UP/jump.
    _tickLedgeHang(level) {
        if (!this._ledgeAnchor) { this.state = STATE.FALL; return; }
        this.vx = 0; this.vy = 0;
        // Re-anchor: in case of camera shake or jitter, keep snapping back.
        this.x = this._ledgeAnchor.x;
        this.y = this._ledgeAnchor.y;
        if (this.input.isPressed('jump') || this.input.isHeld('up')) {
            // Start the climb-up animation
            this.state = STATE.LEDGE_CLIMB;
            this._ledgeClimbT = 0;
            audio.sfxAt(this._sound.grab, 0.5);
            return;
        }
        if (this.input.isHeld('down')) {
            // Drop off the ledge
            this.state = STATE.FALL;
            this._ledgeAnchor = null;
            this.vy = 1.0;
            this._ledgeCooldown = 18;
            return;
        }
    }

    // Climb sequence: lerp player from hang pos to "standing on top" over
    // LEDGE_CLIMB_F frames, then drop to IDLE.
    _tickLedgeClimb(level) {
        const LEDGE_CLIMB_F = 22;
        if (!this._ledgeAnchor) { this.state = STATE.IDLE; return; }
        this._ledgeClimbT++;
        const t = Math.min(1, this._ledgeClimbT / LEDGE_CLIMB_F);
        const startX = this._ledgeAnchor.x;
        const startY = this._ledgeAnchor.y;
        const endY = this._ledgeAnchor.ledgeY - this.h + 1;
        const endX = this._ledgeAnchor.x + this._ledgeFacing * (this.w * 0.6);
        // Ease-in-quad pull, then settle: takes effort to mount, then smooth set
        const ease = t * t;
        this.x = startX + (endX - startX) * ease;
        this.y = startY + (endY - startY) * ease;
        this.vx = 0; this.vy = 0;
        if (t >= 1) {
            this.state = STATE.IDLE;
            this._ledgeAnchor = null;
            this._ledgeCooldown = 18;       // brief cooldown so we don't re-grab
            this.onGround = true;
            this._footfall(level);
            particles.dust(this.x + this.w / 2, this.y + this.h);
        }
    }

    // Stealth pounce — launch a spin-jump arc from cover onto an enemy's head.
    // Phases:
    //   ARC_UP (frames 0-7)   — rising arc toward enemy head
    //   STRIKE (frame 8)      — knife damage hits, stun if survive
    //   VAULT  (frames 9-18)  — continue arc to opposite side of enemy
    // After VAULT ends, one airJumpsLeft is granted so the player can recover
    // from awkward pit landings.
    _startPounce(target) {
        // Snapshot target + spawn-side. Pounce path goes from current x to
        // landing x = (target.x + target.w/2) + side * 14 where `side` is the
        // OPPOSITE of the player's current side. Enemy gets pre-flagged so
        // contact-damage doesn't fire mid-arc.
        const targetCX = target.x + target.w / 2;
        const playerCX = this.x + this.w / 2;
        // Vault to opposite side: if Clippy is left of target, land right.
        const side = playerCX < targetCX ? 1 : -1;
        this._pounce = {
            target,
            phase: 'ARC_UP',
            timer: 0,
            startX: this.x,
            startY: this.y,
            apexX: targetCX - this.w / 2,           // strike position
            apexY: target.y - this.h - 2,           // sit on head
            landX: targetCX + side * 16 - this.w / 2, // vault landing
            side,
            struck: false,
        };
        this.state = STATE.POUNCE;
        this.iFrames = Math.max(this.iFrames, 30);
        this.onCover = false;
        audio.sfx('pounceLaunch');
        // If we came from COVER state, releasing input would normally drop us
        // back to IDLE next tick — but state is now POUNCE so that branch
        // skips. Just clear the visual cover flag.
        this.facing = side; // approach and vault follow the target-facing direction
        // Visual: tight ring burst from spawn point
        particles.dust(playerCX, this.y + this.h);
        for (let i = 0; i < 8; i++) {
            const a = (i / 8) * Math.PI * 2;
            particles.spawn(
                playerCX, this.y + this.h - 2,
                Math.cos(a) * 1.2, Math.sin(a) * 1.2 - 0.3,
                14, '#ffe070', 1, 0.05
            );
        }
    }

    _tickPounce(level) {
        const p = this._pounce;
        if (!p) { this.state = STATE.JUMP; return; }
        // i-frames active throughout. Zero velocities so the post-state-tick
        // collision pass doesn't drift us away from the scripted arc — we set
        // x/y directly each frame.
        this.iFrames = Math.max(this.iFrames, 2);
        this.vx = 0; this.vy = 0;
        this.spinAngle = (this.spinAngle || 0) + 0.5;
        p.timer++;
        // Phase progression
        if (p.phase === 'ARC_UP') {
            // 8-frame parabola from start → apex (target head)
            const t = Math.min(1, p.timer / 8);
            // Ease: cubic ease-out for snap-up feel
            const ease = 1 - Math.pow(1 - t, 2);
            this.x = p.startX + (p.apexX - p.startX) * ease;
            // Y arcs up + over: -20px peak above midpoint
            const midY = (p.startY + p.apexY) / 2 - 20;
            this.y = (1 - t) * (1 - t) * p.startY
                    + 2 * (1 - t) * t * midY
                    + t * t * p.apexY;
            if (t >= 1) {
                p.phase = 'STRIKE';
                p.timer = 0;
            }
        } else if (p.phase === 'STRIKE') {
            // Single-frame damage event, then immediately enter vault
            if (!p.struck && p.target && p.target.alive) {
                const killed = p.target.hurt(5, p.side, { knockBack: 0 });
                p.struck = true;
                // Visual stab + score
                particles.hitSpark(p.target.x + p.target.w / 2, p.target.y, '#ffffff');
                // Shake scales by outcome — kills jolt harder than stuns.
                const shakeMag = killed ? 5 : 3;
                this.requestShake = Math.max(this.requestShake || 0, shakeMag);
                this.hitPauseFrames = Math.max(this.hitPauseFrames || 0, killed ? 6 : 4);
                if (killed) {
                    this.pounceKills = (this.pounceKills || 0) + 1;
                    this._creditKill(p.target, 200, 12);
                } else {
                    // Survived — stun the enemy so the player gets free shots
                    p.target._stunTimer = 60;
                    particles.floatingText(
                        p.target.x + p.target.w / 2, p.target.y - 4,
                        'STUNNED', '#80e0ff', 50, -0.4, 1
                    );
                }
                audio.sfx('pounceStab');
            }
            p.phase = 'VAULT';
            p.timer = 0;
        } else if (p.phase === 'VAULT') {
            // 10-frame arc from apex → land position (other side)
            const t = Math.min(1, p.timer / 10);
            const ease = 1 - Math.pow(1 - t, 2);
            this.x = p.apexX + (p.landX - p.apexX) * ease;
            // Arc up over the head: peak -12px above apex
            const midY = (p.apexY + p.apexY) / 2 - 12;
            this.y = (1 - t) * (1 - t) * p.apexY
                    + 2 * (1 - t) * t * midY
                    + t * t * p.apexY;
            if (t >= 1) {
                // Land on the opposite side; refresh one air-jump so the
                // player can save themselves from pits / hazards.
                this.state = STATE.FALL;
                this.vy = 0;
                this.vx = p.side * 0.5;
                this.airJumpsLeft = 1;
                this.facing = p.side;
                this._pounce = null;
                this._pounceTarget = null;
                // Brief landing dust at the vault end
                particles.dust(this.x + this.w / 2, this.y + this.h);
            }
        }
    }

    // Shared body geometry for rendering and barrel anchoring. Keep pixel
    // snapping, recoil, idle bob and feet-centered landing squash together.
    _spritePose(camera = { viewX: this._cameraX || 0, viewY: this._cameraY || 0 }) {
        const frame = this._maybeBonzifyFrame(this._frameForState());
        const dims = spriteDims(frame);
        const recoil = this._shotRecoilOffset();
        const coreDX = getFrameAnchorX(frame) * (this.facing < 0 ? 1 : -1);
        const sawVibration = this.weapon === 'CHAINSAW' && this._chainsawRevTimer > 0
            && this._chainsawAge >= 3 && this.input.isHeld('shoot') && !options.get('reducedMotion')
            ? (this._chainsawAge % 2) * this.facing : 0;
        const cx = this.x + this.w / 2 - camera.viewX + recoil.x + coreDX + sawVibration;
        const footOffset = playerFrameData.get(frame)?.footOffset || 0;
        // At a ledge his box reaches into a floor that is near, his boots must not.
        const ledge = (this.state === STATE.LEDGE_HANG || this.state === STATE.LEDGE_CLIMB) && this._ledgeAnchor;
        const lift = ledge ? Math.max(0, this.y + this.h + footOffset - ledge.ledgeY - ledge.room) : 0;
        const cy = this.y + this.h - dims.h / 2 - camera.viewY + 1 + recoil.y + footOffset - lift;
        const wading = this.inWater && this.waterFeet;
        // Clippy breathes with his chest instead (r720-player-art.js).
        const bob = this.character === 'bonzi' && !wading && this.state === STATE.IDLE && this.onGround
            && Math.abs(this.vx) < 0.1 && this.recoilTimer <= 0
            && Math.sin(performance.now() * 0.008) > 0 ? -1 : 0;
        let scaleY = 1;
        if (!wading && this._squashFrames > 0 && !playerFrameData.get(frame)?.authoredReaction) {
            const phase = 1 - this._squashFrames / 10;
            scaleY = phase < 0.4 ? 0.75 + phase / 0.4 * 0.25
                : 1 + Math.sin((phase - 0.4) / 0.6 * Math.PI) * 0.10;
        }
        return { frame, dims, cx, cy, pivotX: cx - coreDX,
            drawX: Math.round(cx - dims.w / 2),
            drawY: Math.round(cy - dims.h / 2) + bob,
            scaleX: 2 - scaleY, scaleY };
    }

    _muzzleWorldPos(camera = { viewX: this._cameraX || 0, viewY: this._cameraY || 0 }) {
        const pose = this._spritePose(camera);
        const tip = getFrameMuzzle(pose.frame);
        if (tip) {
            const localX = this.facing < 0 ? pose.dims.w - tip[0] : tip[0];
            return {
                x: camera.viewX + pose.drawX + pose.dims.w / 2
                    + (localX - pose.dims.w / 2) * pose.scaleX,
                y: camera.viewY + pose.drawY + pose.dims.h
                    + (tip[1] - pose.dims.h) * pose.scaleY,
            };
        }
        // Missing art / characters without a measured weapon retain a safe
        // body-relative emitter rather than applying PNG offsets to fallback art.
        const ax = this.aim?.x ?? this.facing, ay = this.aim?.y ?? 0;
        return { x: this.x + this.w / 2 + this.facing * 2 + ax * 13,
            y: this.y + this.h / 2 - 4 + ay * 13 };
    }

    _shotDirection(muzzle) {
        let { x: dx, y: dy } = this.aim;
        // Mouse is a fixed target; directional inputs remain a parallel ray.
        // Measuring from the body would send the newly aligned shot above the
        // crosshair, especially at close range and on the long flame barrel.
        if (this.input.hasMouse && this.input.aimActive) {
            dx = this.input.mouseX + (this._cameraX || 0) - muzzle.x;
            dy = this.input.mouseY + (this._cameraY || 0) - muzzle.y;
        }
        let norm = Math.hypot(dx, dy);
        if (norm < 0.001) { dx = this.aim.x; dy = this.aim.y; norm = Math.hypot(dx, dy) || 1; }
        dx /= norm; dy /= norm;
        // Bonzi's GAZE, relative to the actual emitter.
        if (this._gazeTimer > 0 && this._gazeTarget?.alive) {
            const tx = this._gazeTarget.x + this._gazeTarget.w / 2 - muzzle.x;
            const ty = this._gazeTarget.y + this._gazeTarget.h / 2 - muzzle.y;
            const distance = Math.hypot(tx, ty) || 1;
            // Straight at it, as LOCK ON promises. What is behind him he has to turn to.
            if (dx * tx + dy * ty > 0) { dx = tx / distance; dy = ty / distance; }
        }
        norm = Math.hypot(dx, dy) || 1;
        return { x: dx / norm, y: dy / norm };
    }

    _airFirePose() {
        return this.input.isHeld('shoot') || this.recoilTimer > 0;
    }

    // Where a shot LOOKS like it starts: the painted barrel tip.
    _shotOrigin(level) {
        return this._clearPathTo(this._muzzleWorldPos(), level);
    }

    // Where a shot starts for everything it can HIT. The painted barrel is higher
    // and further out; starting damage there sent level shots over file cabinets,
    // turrets and mortars, and past anything standing right in front of the player.
    //
    // Heights above the floor: standing 18px, crouching 13px, lying down 5px.
    // Standing has to clear a one-tile step (16px) and reach what hangs one tile
    // up, or whole boss rooms and half the crates cannot be hit; whatever is
    // lower than that has a few px of slack on top (Enemy.hurtBox, Crate,
    // BreakableWall). Lying down has to reach a mine, 6px tall.
    _damageOrigin(level) {
        const ax = this.aim?.x ?? this.facing, ay = this.aim?.y ?? 0;
        const up = this.h > STAND_HEIGHT - 4 ? 7 : this.h > PRONE_HEIGHT ? 4 : 1;
        return this._clearPathTo({
            x: this.x + this.w / 2 + this.facing * 2 + ax * 10,
            y: this.y + this.h / 2 - up + ay * 10,
        }, level);
    }

    // A long barrel can overlap a wall. Stop on the near side instead of
    // letting shots originate beyond a whole tile.
    _clearPathTo(point, level) {
        if (!level?.isSolid) return point;
        const x = this.x + this.w / 2, y = this.y + this.h / 2 - 4;
        const dx = point.x - x, dy = point.y - y;
        const steps = Math.ceil(Math.hypot(dx, dy));
        let previous = { x, y };
        for (let i = 1; i <= steps; i++) {
            const step = { x: x + dx * i / steps, y: y + dy * i / steps };
            if (level.isSolid(step.x, step.y)) return previous;
            previous = step;
        }
        return point;
    }

    // R203: `_drawAimArm` is now dead code — no callers in the codebase.
    // The painted v6 per-weapon body sprites own the arm + gun visual.
    // Leaving the implementation in place for now (rather than deleting
    // ~240 lines) in case we want to revive the procedural fallback for
    // a state that doesn't get a painted variant. Safe to delete in a
    // later cleanup pass. `_muzzleWorldPos` above is still used by
    // bullet spawn + muzzle-flash code.
    _drawAimArm(ctx, cx, cy) {
        const ax = this.aim?.x, ay = this.aim?.y;
        if (ax == null) return;
        const sx = Math.round(cx + this.facing * 2);
        const sy = Math.round(cy - 3);
        const armLen = 5;
        // R155: composite the PAINTED weapon sprite at the grip point. Each
        // weapon has its own PNG (WEAPON_MANIFEST) drawn side-on with the
        // barrel pointing right. We translate to the grip point, rotate to
        // aim direction, and flip vertically when facing left (so the gun
        // bottom stays down). Falls through to the procedural barrel below
        // if the sprite hasn't loaded yet.
        const weaponKey = 'weapon_' + (this.weapon || 'mg').toLowerCase();
        if (sprites.has(weaponKey)) {
            const img = sprites.images.get(weaponKey);
            const gripX = sx + ax * armLen;
            const gripY = sy + ay * armLen;
            const angle = Math.atan2(ay, ax);
            // Aim vector inherently flips with `facing` (since ax sign tracks
            // facing). When facing left the angle is in the +PI hemisphere,
            // so the sprite's "up" still reads as up after rotation. Only
            // mirror when facing left so the gun-bottom doesn't end up on top.
            const flipY = this.facing < 0;
            const recoilPull = this.recoilTimer > 0 ? Math.min(3, this.recoilTimer / 2) : 0;
            ctx.save();
            ctx.imageSmoothingEnabled = false;
            ctx.translate(gripX, gripY);
            ctx.rotate(angle);
            if (flipY) ctx.scale(1, -1);
            // Draw with grip at left edge, vertically centered. Pull back by
            // `recoilPull` along the aim vector while firing for kickback.
            ctx.drawImage(img, -recoilPull, -img.height / 2);
            ctx.restore();
            return;
        }
        // Chainsaw: a longer, fatter blade with spinning teeth instead of
        // the rifle barrel. Reads as melee/spin instead of a rifle muzzle.
        if (this.weapon === 'CHAINSAW') {
            const barLen = 14;
            const elbowX = sx + ax * armLen;
            const elbowY = sy + ay * armLen;
            const tipX = elbowX + ax * barLen;
            const tipY = elbowY + ay * barLen;
            // Arm — grip
            this._line(ctx, sx, sy, elbowX, elbowY, '#604030', 2);
            // Saw bar — dark outline + grey core
            this._line(ctx, elbowX, elbowY, tipX, tipY, '#101018', 4);
            this._line(ctx, elbowX, elbowY, tipX, tipY, '#d8d8e0', 2);
            // Spinning-teeth animation along the blade — alternating dots
            const spin = (this.timer || 0) % 4;
            ctx.fillStyle = spin < 2 ? '#ffe070' : '#ff9030';
            const steps = 5;
            for (let i = 1; i <= steps; i++) {
                const t = i / (steps + 1);
                const px = Math.round(elbowX + ax * barLen * t);
                const py = Math.round(elbowY + ay * barLen * t);
                // Tooth-side offset perpendicular to aim
                const px2 = Math.round(px + (-ay) * 2);
                const py2 = Math.round(py + ax * 2);
                if ((i + spin) & 1) ctx.fillRect(px2, py2, 1, 1);
                else ctx.fillRect(Math.round(px - (-ay) * 2), Math.round(py - ax * 2), 1, 1);
            }
            // Engine block — small block at the elbow side
            ctx.fillStyle = '#5a3018';
            ctx.fillRect(Math.round(elbowX - this.facing * 2), Math.round(elbowY - 2), 4, 4);
            ctx.fillStyle = '#a05828';
            ctx.fillRect(Math.round(elbowX - this.facing * 2 + 1), Math.round(elbowY - 1), 2, 2);
            return;
        }
        // Per-weapon barrel length — MG/SHOTGUN are short stocks, LASER is
        // a long sci-fi tube, HOMING is a chunky launcher, THUNDER is a fat
        // coil. Game-zoom silhouette has to read at a glance, so the lengths
        // are intentionally spaced apart.
        const BARREL_LEN = {
            MG: 9, SHOTGUN: 7, SPREAD: 8, LASER: 13, FLAME: 6, HOMING: 11, THUNDER: 8, CHAINSAW: 14,
        };
        const barrelLen = BARREL_LEN[this.weapon] ?? 9;
        const recoilPull = this.recoilTimer > 0 ? Math.min(3, this.recoilTimer / 2) : 0;
        const elbowX = sx + ax * armLen;
        const elbowY = sy + ay * armLen;
        const muzzleX = elbowX + ax * (barrelLen - recoilPull);
        const muzzleY = elbowY + ay * (barrelLen - recoilPull);
        // Perpendicular vector for cross-axis offsets (e.g. double-barrel rake)
        const px = -ay, py = ax;
        // Arm — always rendered the same; weapon variants below paint the
        // barrel/emitter differently so each pickup feels distinct.
        // R196: R192's 4px dark + 2px chrome smeared because `_line` draws
        // thickness×thickness blocks at every Bresenham step — so a "4px"
        // line is a 4×4 block trail, which dwarfs a 20px Clippy and
        // collided with v5's baked body curl. Back to 2px dark + 1px
        // chrome — a clean paperclip wire that still reads against any
        // painted backdrop because dark+light contrast is intrinsic.
        this._line(ctx, sx, sy, elbowX, elbowY, '#101018', 2);
        this._line(ctx, sx, sy, elbowX, elbowY, '#d0d0d8', 1);
        if (this.weapon === 'SHOTGUN') {
            // Double-stacked side-by-side barrels — both 3px thick, 3px apart.
            // Silhouette: short FAT brown rectangle, clearly thicker than MG.
            const tipX = muzzleX, tipY = muzzleY;
            // Upper barrel (+2 on cross axis)
            this._line(ctx, elbowX + px * 2, elbowY + py * 2, tipX + px * 2, tipY + py * 2, '#101018', 3);
            this._line(ctx, elbowX + px * 2, elbowY + py * 2, tipX + px * 2, tipY + py * 2, '#a08070', 1);
            // Lower barrel
            this._line(ctx, elbowX, elbowY, tipX, tipY, '#101018', 3);
            this._line(ctx, elbowX, elbowY, tipX, tipY, '#a08070', 1);
            // Big brown wood stock behind the grip — chunky 6x5
            ctx.fillStyle = '#5a2c0a';
            ctx.fillRect(Math.round(elbowX - this.facing * 6), Math.round(elbowY - 2), 6, 5);
            ctx.fillStyle = '#8a4818';
            ctx.fillRect(Math.round(elbowX - this.facing * 6 + 1), Math.round(elbowY - 1), 4, 3);
            ctx.fillStyle = '#c08030';
            ctx.fillRect(Math.round(elbowX - this.facing * 6 + 2), Math.round(elbowY), 2, 1);
            // Muzzle: bright orange double-flash for shotgun signature
            ctx.fillStyle = '#ff8030';
            ctx.fillRect(Math.round(tipX), Math.round(tipY), 1, 1);
            ctx.fillRect(Math.round(tipX + px * 2), Math.round(tipY + py * 2), 1, 1);
        } else if (this.weapon === 'SPREAD') {
            // Triple-tube fan that flares out at the muzzle.
            for (let lane = -1; lane <= 1; lane++) {
                const offX = px * lane, offY = py * lane;
                this._line(ctx, elbowX + offX, elbowY + offY,
                           muzzleX + offX * 2, muzzleY + offY * 2, '#101018', 2);
                this._line(ctx, elbowX + offX, elbowY + offY,
                           muzzleX + offX * 2, muzzleY + offY * 2, '#80d0ff', 1);
            }
        } else if (this.weapon === 'LASER') {
            // Sci-fi emitter — LONG cyan beam tube. Length is the read here:
            // a 13px barrel reaches well past Clippy's silhouette so the
            // outline screams "long sniper" vs MG's stubby 9.
            this._line(ctx, elbowX, elbowY, muzzleX, muzzleY, '#101018', 3);
            this._line(ctx, elbowX, elbowY, muzzleX, muzzleY, '#80ffe0', 1);
            // Big pulsing emitter ring at the elbow — 6x6 box with cyan core
            const pulse = ((this.timer || 0) % 8) < 4 ? '#80ffe0' : '#20a888';
            ctx.fillStyle = '#101018';
            ctx.fillRect(Math.round(elbowX - 3), Math.round(elbowY - 3), 6, 6);
            ctx.fillStyle = pulse;
            ctx.fillRect(Math.round(elbowX - 2), Math.round(elbowY - 2), 4, 4);
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(Math.round(elbowX), Math.round(elbowY), 1, 1);
            // Cyan glow ball at the muzzle tip — signature of a beam weapon
            ctx.fillStyle = '#80ffe0';
            ctx.fillRect(Math.round(muzzleX - 1), Math.round(muzzleY - 1), 3, 3);
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(Math.round(muzzleX), Math.round(muzzleY), 1, 1);
        } else if (this.weapon === 'FLAME') {
            // Chunky fuel-tank backpack + wide nozzle. Shorter barrel, wider tip.
            const fBarrelLen = 6;
            const tipX = elbowX + ax * (fBarrelLen - recoilPull);
            const tipY = elbowY + ay * (fBarrelLen - recoilPull);
            this._line(ctx, elbowX, elbowY, tipX, tipY, '#101018', 4);
            this._line(ctx, elbowX, elbowY, tipX, tipY, '#a05030', 2);
            // Wide nozzle — 3-wide tip
            ctx.fillStyle = '#101018';
            ctx.fillRect(Math.round(tipX + px - 1), Math.round(tipY + py - 1), 3, 3);
            // Fuel tank on Clippy's back
            ctx.fillStyle = '#3a1a08';
            ctx.fillRect(Math.round(sx - this.facing * 4), Math.round(sy - 1), 3, 6);
            ctx.fillStyle = '#a05030';
            ctx.fillRect(Math.round(sx - this.facing * 4 + 1), Math.round(sy), 1, 4);
        } else if (this.weapon === 'HOMING') {
            // Bulky rocket launcher — wide 5px dark tube, magenta tip, side
            // fin. Silhouette is FAT and ends in a big diamond cone tip.
            this._line(ctx, elbowX, elbowY, muzzleX, muzzleY, '#101018', 5);
            this._line(ctx, elbowX, elbowY, muzzleX, muzzleY, '#3a1838', 3);
            this._line(ctx, elbowX, elbowY, muzzleX, muzzleY, '#7a3878', 1);
            // Big magenta diamond tip — 3x3 cluster reads at game zoom
            ctx.fillStyle = '#ff60ff';
            ctx.fillRect(Math.round(muzzleX - 1), Math.round(muzzleY - 1), 3, 3);
            ctx.fillStyle = '#ffaaff';
            ctx.fillRect(Math.round(muzzleX), Math.round(muzzleY), 1, 1);
            // Top-side launcher fin — 3-wide block sitting on the tube
            ctx.fillStyle = '#a040a0';
            ctx.fillRect(Math.round(elbowX + ax * 3 + px * 3),
                         Math.round(elbowY + ay * 3 + py * 3), 3, 2);
            ctx.fillStyle = '#ff60ff';
            ctx.fillRect(Math.round(elbowX + ax * 4 + px * 3),
                         Math.round(elbowY + ay * 4 + py * 3), 1, 1);
        } else if (this.weapon === 'THUNDER') {
            // Tesla coil — fat purple barrel + spherical coil tip + crackling
            // arc above. Color (purple/yellow) instantly separates from MG.
            this._line(ctx, elbowX, elbowY, muzzleX, muzzleY, '#101018', 5);
            this._line(ctx, elbowX, elbowY, muzzleX, muzzleY, '#6840a8', 3);
            this._line(ctx, elbowX, elbowY, muzzleX, muzzleY, '#c0a8ff', 1);
            // Globe coil at the tip — 3x3 bright sphere, signature shape
            ctx.fillStyle = '#101018';
            ctx.fillRect(Math.round(muzzleX - 1), Math.round(muzzleY - 1), 3, 3);
            ctx.fillStyle = '#fffac8';
            ctx.fillRect(Math.round(muzzleX), Math.round(muzzleY), 1, 1);
            // Crackle arc above the globe — animated zigzag
            const crackle = ((this.timer || 0) % 6) < 3;
            ctx.fillStyle = crackle ? '#ffffff' : '#fffac8';
            ctx.fillRect(Math.round(muzzleX + px * 2), Math.round(muzzleY + py * 2), 1, 1);
            ctx.fillRect(Math.round(muzzleX + px * 3 + ax), Math.round(muzzleY + py * 3 + ay), 1, 1);
            ctx.fillRect(Math.round(muzzleX + px * 4 - ax), Math.round(muzzleY + py * 4 - ay), 1, 1);
        } else {
            // MG (default) — single rifle barrel + side magazine. Adds a
            // tiny block hanging off the cross axis so the silhouette
            // reads as a real gun, not just a stick.
            // R196: pulled back from R192's 4px+2px stack. _line draws
            // thickness×thickness blocks per step, so the barrel was a
            // smudge instead of a barrel. 3px dark + 1px chrome reads as
            // a real rifle barrel at game zoom without crowding Clippy.
            this._line(ctx, elbowX, elbowY, muzzleX, muzzleY, '#101018', 3);
            this._line(ctx, elbowX, elbowY, muzzleX, muzzleY, '#d8d8e0', 1);
            // Magazine — small block hanging below the receiver
            ctx.fillStyle = '#101018';
            ctx.fillRect(Math.round(elbowX + ax * 2 - px * 2),
                         Math.round(elbowY + ay * 2 - py * 2), 2, 3);
            ctx.fillStyle = '#404048';
            ctx.fillRect(Math.round(elbowX + ax * 2 - px * 2),
                         Math.round(elbowY + ay * 2 - py * 2 + 1), 1, 1);
        }
        // Muzzle tip — bright starburst when fireCooldown is fresh (just fired).
        // Cross-pattern + hot center reads as a real muzzle flash instead of a
        // flat yellow square. Decays with recoilTimer.
        const mx = Math.round(muzzleX);
        const my = Math.round(muzzleY);
        if (this.recoilTimer > 2) {
            const flashSize = this.recoilTimer > 4 ? 3 : 2;
            // Warm outer cross (orange)
            ctx.fillStyle = '#ff9030';
            ctx.fillRect(mx - flashSize, my, flashSize * 2 + 1, 1);
            ctx.fillRect(mx, my - flashSize, 1, flashSize * 2 + 1);
            // Mid cross (yellow)
            ctx.fillStyle = '#ffe070';
            ctx.fillRect(mx - 1, my, 3, 1);
            ctx.fillRect(mx, my - 1, 1, 3);
            // White-hot center
            ctx.fillStyle = '#fff';
            ctx.fillRect(mx, my, 1, 1);
        } else if (this.recoilTimer > 0) {
            // Residual yellow dot during the tail of the kickback
            ctx.fillStyle = '#ffe070';
            ctx.fillRect(mx - 1, my - 1, 3, 3);
        } else {
            ctx.fillStyle = '#000';
            ctx.fillRect(mx, my, 1, 1);
        }
    }

    // Bresenham-style stepped fillRect line. No anti-aliasing — preserves pixel canvas feel.
    _line(ctx, x0, y0, x1, y1, color, thickness = 1) {
        ctx.fillStyle = color;
        const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0);
        const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
        let err = dx - dy;
        let x = Math.round(x0), y = Math.round(y0);
        const tEnd = Math.round(x1), eEnd = Math.round(y1);
        const t = thickness;
        let safety = 64;
        while (safety-- > 0) {
            ctx.fillRect(x, y, t, t);
            if (x === tEnd && y === eEnd) break;
            const e2 = 2 * err;
            if (e2 > -dy) { err -= dy; x += sx; }
            if (e2 < dx)  { err += dx; y += sy; }
        }
    }

    // Whether a pose has a picture: Clippy's own, or the one Bonzi shows in its place.
    _posed(name) { return sprites.has(this._maybeBonzifyFrame(name)); }

    // R568c (slice 3): translate a Clippy frame name into the matching Bonzi
    // sprite when this is the Bonzi character. Falls through to the original
    // name if no Bonzi-specific variant exists — the renderer's missing-sprite
    // path (procedural silhouette) takes over so the game stays playable while
    // we incrementally fill in Bonzi's frame set across slices 3-5.
    _maybeBonzifyFrame(frame) {
        if (this.character !== 'bonzi') return frame;
        // R568l: full mapping for animation parity with Clippy. Bonzi has
        // bespoke art for every Clippy animation state. Anything not mapped
        // here (or whose asset isn't loaded) falls through to the Clippy
        // sprite so missing-asset states stay readable.
        const map = {
            // --- Idle / breathing ---
            'idle':            'bonzi_idle',
            'idle_alt':        'bonzi_idle_alt',
            // --- Run cycle ---
            'run_1':           'bonzi_run_1',
            'run_2':           'bonzi_run_2',
            'run_3':           'bonzi_run_3',
            'run_4':           'bonzi_run_4',
            'run_5':           'bonzi_run_1',
            // --- Run-shoot (Bonzi has 3-frame variant) ---
            'run_shoot_1':     'bonzi_run_shoot_1',
            'run_shoot_2':     'bonzi_run_shoot_2',
            'run_shoot_3':     'bonzi_run_shoot_3',
            // --- Aim variants ---
            'shoot':           'bonzi_aim_diag',
            'shoot_alt':       'bonzi_aim_diag',
            'aim_up':          'bonzi_aim_up',
            'aim_diag':        'bonzi_aim_diag',
            'aim_diag_down':   'bonzi_aim_diag',
            // --- Jump / fall / spin ---
            'jump':            'bonzi_jump',
            'jump_aim':        'bonzi_aim_up',
            'jump_peak':       'bonzi_jump',
            'fall':            'bonzi_fall',
            'spin_1':          'bonzi_spin_1',
            'spin_2':          'bonzi_spin_2',
            // --- Crouch + shoot ---
            'crouch':          'bonzi_crouch',
            'crouch_shoot':    'bonzi_crouch_shoot',
            'crouch_shoot_2':  'bonzi_crouch_shoot',
            'crouch_shoot_3':  'bonzi_crouch_shoot',
            // --- Prone / shoulder-charge ---
            'prone':           'bonzi_charge',
            'prone_shoot':     'bonzi_charge',
            'prone_heavy':     'bonzi_charge',
            'prone_2':         'bonzi_charge',
            'prone_shoot_2':   'bonzi_charge',
            // --- Backdash ---
            'backdash':        'bonzi_backdash',
            // --- Hurt / death ---
            'hurt':            'bonzi_hurt',
            'hurt_stagger':    'bonzi_hurt',
            'death_hit':       'bonzi_death_hit',
            'death_explode':   'bonzi_death_explode',
            'death_burning':   'bonzi_death_burning',
            // --- Ledge climb ---
            'ledge_hang':      'bonzi_ledge_hang',
            'ledge_climb_1':   'bonzi_ledge_climb_1',
            'ledge_climb_2':   'bonzi_ledge_climb_2',
            // --- Back-view (FPS/turret stages) ---
            'clippy_back_idle':  'bonzi_back_idle',
            'clippy_back_run_1': 'bonzi_back_run_1',
            'clippy_back_run_2': 'bonzi_back_run_2',
            'clippy_back_run_3': 'bonzi_back_run_1',
            'clippy_back_run_4': 'bonzi_back_run_2',
        };
        const bonziKey = map[frame];
        // Only swap if the bonzi asset actually loaded. Otherwise keep the
        // Clippy frame so the player still sees SOMETHING — placeholder is
        // better than missing during in-progress slices.
        if (bonziKey && sprites.has(bonziKey)) return bonziKey;
        return frame;
    }

    _frameForState() {
        const paintedFrame = playerArtFrame(this, sprites);
        if (paintedFrame) return paintedFrame;
        if (this.character !== 'bonzi' && this.weapon === 'CHAINSAW' && this.state !== STATE.DIE && this.state !== STATE.HURT) {
            const sawFrame = this._chainsawFrame();
            if (sawFrame && sprites.has(sawFrame)) return sawFrame;
        }
        // R202: weapon-specific body sprite override. For every weapon
        // OTHER than MG (which uses the 4-frame run cycle), we have a
        // single painted Clippy-with-weapon pose. RUN/idle/shoot/aim all
        // collapse to that static pose while the weapon is held, so the
        // player sees the right gun in their hand even when not running.
        // MG falls through to the normal aim-band + run-cycle path.
        const weaponPose = {
            SHOTGUN:  'v6_shotgun',
            SPREAD:   'v6_spread',
            LASER:    'v6_laser',
            FLAME:    'v6_flame',
            HOMING:   'v6_homing',
            THUNDER:  'v6_thunder',
            CHAINSAW: 'v6_chainsaw',
        }[this.weapon];
        // Only override when the painted asset is loaded AND we're in a
        // state where the upper-body silhouette is the dominant read
        // (RUN / idle / aim). Jump, prone, hurt, die, etc. still get
        // their own painted poses since the weapon isn't the focus.
        if (weaponPose && sprites.has(weaponPose)) {
            if (this.state === STATE.RUN || this.state === STATE.IDLE ||
                this.state === undefined || this.state === null ||
                this.state === STATE.CROUCH || this.state === STATE.COVER) {
                return weaponPose;
            }
        }
        // Are we shooting (or just shot)? Use shoot-pose variants
        const shooting = this.recoilTimer > 0 || (this.fireCooldown > 0
            && this.fireCooldown >= (WEAPON[this.weapon].fireRate - 4));
        // Fold left/right onto the same elevation. World atan2 angles near
        // +/- PI are horizontal LEFT, not straight down/up.
        const a = Math.atan2(this.aim.y, Math.abs(this.aim.x));
        let aimBand = 'forward';
        if (a < -1.2) aimBand = 'up';
        else if (a < -0.4) aimBand = 'diag-up';
        else if (a > 1.2) aimBand = 'down';
        else if (a > 0.4) aimBand = 'diag-down';

        switch (this.state) {
            case STATE.RUN: {
                if (shooting) {
                    // Run-shoot: aim-aware variant if available so the legs still
                    // cycle but the upper body matches aim direction.
                    if (aimBand === 'up' && this._posed('aim_up')) return 'aim_up';
                    if (aimBand === 'diag-up' && this._posed('aim_diag')) return 'aim_diag';
                    if (aimBand === 'diag-down' && this._posed('aim_diag_down')) return 'aim_diag_down';
                    const phase = Math.floor(this.animFrame / 2) % 3;
                    return ['run_shoot_1', 'run_shoot_2', 'run_shoot_3'][phase];
                }
                // R372: 5-frame cycle had frame 4 land on the IDLE pose
                // (v6_run_4.png is legs-together) and frame 5 was a dupe
                // of frame 1, so the rhythm went stride-stride-stride-
                // STAND-stride and read as "sliding on ice". Use a clean
                // 4-frame walk-cycle: 1 → 2 → 3 → 2 (mirror) → repeat.
                const phase = Math.floor(this.animFrame) % 4;
                return ['run_1', 'run_2', 'run_3', 'run_2'][phase];
            }
            // 3-pose jump arc keyed off vy: rising (vy < -1.5), peak (-1.5..1.5),
            // falling (vy > 1.5). Falls back to plain 'jump' for any missing
            // variant so manifest gaps don't crash the read. Shooting mid-air
            // swaps to the painted rifle-overhead jump pose.
            case STATE.JUMP:
            case STATE.FALL: {
                // Keep the gun visible while firing and through the brief
                // shot recoil, then return to the neutral jump arc.
                if ((this.input.isHeld('shoot') || shooting) && this._posed('jump_aim')) return 'jump_aim';
                if (this.vy < -1.5) return 'jump';                // rising
                if (this.vy > 1.5) return this._posed('fall') ? 'fall' : 'jump';
                // R668: dedicated apex pose completes the 3-beat jump arc.
                return this._posed('jump_peak') ? 'jump_peak' : 'jump';
            }
            case STATE.SPIN_JUMP:
                // Uncoil while firing so the visible gun can stay on the shot
                // line; releasing fire resumes the existing spin jump.
                if (this._airFirePose() && this._posed('jump_aim')) return 'jump_aim';
                // fall through
            case STATE.POUNCE: {
                // 4-frame spin: jump → spin_1 (90°) → spin_2 (180°) → spin_1 mirrored (270°)
                const phase = Math.floor(this.spinAngle / (Math.PI / 2)) % 4;
                const seq = ['jump', 'spin_1', 'spin_2', 'spin_1'];
                return seq[phase];
            }
            case STATE.CROUCH: return shooting ? 'crouch_shoot' : 'crouch';
            // R602: SLIDE/ROLL now use the dedicated low slide pose (falls
            // back to prone if the asset is missing). PRONE/CRAWL keep the
            // flat crawl read.
            case STATE.SLIDE:
            case STATE.ROLL:
                if (shooting && this._posed('slide_brace')) return 'slide_brace';
                return this._posed('slide') ? 'slide' : 'prone';
            case STATE.PRONE: return shooting && this._posed('prone_shoot') ? 'prone_shoot' : 'prone';
            case STATE.CRAWL: {
                // R668: 2-beat hand-over-hand crawl cycle (crawl_1/crawl_2,
                // shoot pair while firing). Previously CRAWL pinned the
                // gun-extended shoot frame — static, and it read as firing
                // even when the trigger wasn't held.
                const alt = Math.floor(this.animFrame) % 2 === 1;
                if (shooting && this._posed('prone_shoot')) {
                    return alt && this._posed('prone_shoot_2') ? 'prone_shoot_2' : 'prone_shoot';
                }
                return alt && this._posed('prone_2') ? 'prone_2' : 'prone';
            }
            case STATE.BACKDASH:
                return shooting && this.character === 'bonzi' ? 'crouch_shoot' : 'backdash';
            // R602: real hand-over-hand climb art (climb_1/climb_2) instead of
            // recycling the run cycle, which made ladder-climbing look like
            // running on the spot.
            case STATE.CLIMB:
                if (shooting) return aimBand === 'up' ? 'aim_up'
                    : aimBand === 'diag-up' ? 'aim_diag'
                    : aimBand === 'diag-down' ? 'aim_diag_down' : 'shoot';
                return this._posed('climb_1')
                    ? (Math.floor(this.animFrame) % 2 === 0 ? 'climb_1' : 'climb_2')
                    : (Math.floor(this.animFrame) % 2 === 0 ? 'run_1' : 'run_2');
            case STATE.COVER: return 'crouch';
            case STATE.LEDGE_HANG:
                return this._posed('ledge_hang') ? 'ledge_hang' : 'jump';
            case STATE.LEDGE_CLIMB: {
                // First half: pull-up frame. Second half: settled-on-top frame.
                const halfway = this._ledgeClimbT >= 11;
                if (halfway && this._posed('ledge_climb_2')) return 'ledge_climb_2';
                if (this._posed('ledge_climb_1')) return 'ledge_climb_1';
                return 'jump';
            }
            // R668: two-beat hurt read — the staggered/recoil pose for the
            // first ~14 frames of the 36-frame hurt window, then the upright
            // lingering wince. hurtTimer counts down from HURT_FRAMES (36).
            case STATE.HURT:
                return this.hurtTimer > 22 && this._posed('hurt_stagger') ? 'hurt_stagger' : 'hurt';
            case STATE.DIE: {
                if (this.deathTimer < 30) return 'death_hit';
                if (this.deathTimer < 60) return 'death_explode';
                return 'death_burning';
            }
            default: {
                // Pick sprite by aim band — fall back gracefully if a variant is missing.
                // Fine-grained shot direction is independent of the painted pose.
                if (aimBand === 'up') return 'aim_up';
                if (aimBand === 'diag-up') return 'aim_diag';
                if (aimBand === 'diag-down' && this._posed('aim_diag_down')) return 'aim_diag_down';
                if (aimBand === 'down' || aimBand === 'diag-down') {
                    return shooting ? 'crouch_shoot' : 'crouch';
                }
                if (shooting) return 'shoot';
                // R516: breathing idle — swap between 'idle' and 'idle_alt'
                // on a ~40-frame cycle so Clippy doesn't look frozen when
                // standing still. The two frames differ subtly (small head/
                // chest delta) — at 1.5Hz alternation it reads as breathing.
                if (this._posed('idle_alt') && Math.floor(this._idleTimer / 30) % 2 === 1) {
                    return 'idle_alt';
                }
                return 'idle';
            }
        }
    }
}
