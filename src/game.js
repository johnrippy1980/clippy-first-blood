// Top-level scene state machine + loop. Title → Story → Stage → Boss → Clear.

import { GAME, STAGES, WEAPON, AMBIENT, TRACK_MANIFEST } from './constants.js';
import { RELEASE } from './version.js';
import { bonziDiscovery } from './bonzi_discovery.js';
import { BonziSightings } from './bonzi_sightings.js';
import { WeaponGuidance } from './weapon_guidance.js';
import { BossPractice, PRACTICE_SCENES } from './boss_practice.js';
import { actionPrompt, menuPrompt, controlScene, pauseHelp, duoPrompt, duoPad, duoTouch } from './control_prompts.js';
import { input, input2, isDuoActive, setDuoActive,
         REBINDABLE_ACTIONS, keysForAction, rebindKey, resetKeyBindings,
         PAD_REBINDABLE_ACTIONS, rebindPadButton, resetPadBindings } from './input.js';
import { audio } from './audio.js';
import { PACKAGE } from './recorded.js';
import { particles } from './particles.js';
import { Camera } from './camera.js';
import { Level, STAGE_LOADERS } from './level.js';
import { AmbientPropManager } from './ambient_props.js';
import { BossLair, BOSS_LAIRS } from './boss_lair.js';
import { FpsArena } from './fps_arena.js';
import { BeatEmUp } from './beatem_up.js';
import { DoomEngine } from './doom_engine.js';
import { TurretArena } from './turret_arena.js';
import { Player } from './player.js';
import { EnemyManager, FACES_RIGHT } from './enemies.js';
import { PickupManager } from './pickups.js';
import { Parallax } from './parallax.js';
import { dangerFaceBox, drawHUD, drawStamp, hudCornerEnd, HUD_ART } from './hud.js';
import { incomingThreats, drawIncomingThreats } from './combat_cues.js';
import { exitKeyMarker, bossMarker, drawObjectiveMarker } from './exit_key_objective.js';
import { drawText, drawTextOutlined, textWidth } from './pixelfont.js';
import { sprites, getFrameAnchorX } from './sprites.js';
import { registerArt, stageArt, aheadArt, laterArt, TITLE_ART, LOGO_ART, STORY_ART, ACHIEVEMENT_ART } from './art.js';
import { achievements, ACHIEVEMENT_LIST, CAMPAIGN } from './achievements.js';
import { leaderboard } from './leaderboard.js';
import { downloadShareCard } from './sharecard.js';
import { dailyChallenge } from './daily.js';
import { ghost } from './ghost.js';
import { BONZI, viewFor } from './heroes.js';
import { ghostArtFrame } from './r720-player-art.js';
import { options, DIFFICULTY_ORDER, difficultyMults } from './options.js';

const SCENE = {
    BOOT: 'boot',
    TITLE: 'title',
    STORY: 'story',
    MAIN_MENU: 'mainMenu',       // R210: panel menu opened from title (Milos playtest #1)
    BONZI_HINT: 'bonziHint',
    STAGE_INTRO: 'stageIntro',
    READY: 'ready',              // R209: pre-level keymap card with don't-show-again
    PLAY: 'play',
    PAUSE: 'pause',
    OPTIONS: 'options',
    CONTROLS: 'controls',        // R691: key-rebind submenu under OPTIONS
    ACHIEVEMENTS: 'achievements',
    STATS: 'stats',              // R695: lifetime-totals screen under EXTRAS
    SOUNDTRACK: 'soundtrack',
    GALLERY: 'gallery',          // painted-scene gallery — view all unlocked cutscenes
    LEADERBOARD: 'leaderboard',  // online high-score boards (Any%/TT/Endless/Weekly/Daily) + name entry
    STAGE_SELECT: 'stageSelect',
    STAGE_CARD: 'stageCard',     // cinematic painted card between stages
    BOSS_INTRO: 'bossIntro',     // cinematic slide before main boss spawn
    STAGE_CLEAR: 'stageClear',
    GAME_OVER: 'gameOver',
    GAME_COMPLETE: 'gameComplete',
    EPILOGUE: 'epilogue',        // R191: post-game Clippy redemption arc cinematic
    CREDITS: 'credits',          // R511: scrolling credits after epilogue
    POST_GAME: 'postGame',       // R733: after the credits, the stages that are open now
    // R568m: 3-page cinematic that fires after defeating Bonzi in stage 26.
    // Surfaces the forced-alliance story beat that unlocks co-op mode — the
    // bonziDefeated flag was previously set silently with no narrative payoff.
    BONZI_DEFEAT: 'bonziDefeat',
    // R229: locked-camera FPS arena (Contra arcade stage-3 style). Player
    // strafes a ground rail, fires straight up to take out turret banks
    // and sensors, then a boss spawns. Self-contained scene — does not
    // share physics or collision with PLAY.
    FPS_PLAY: 'fpsPlay',
    BEAT_PLAY: 'beatPlay',   // R306: beat-em-up street brawler scene
    DOOM_PLAY: 'doomPlay',   // R423: free-roam first-person raycaster scene
    TURRET_PLAY: 'turretPlay', // R523: third-person mounted turret stage
    RELIC_PICK: 'relicPick', // R610: roguelite-lite 3-choice relic draft between campaign stages
    // R619: pre-launch briefing for the Daily Challenge. Surfaces the day's
    // challenge name, its active modifiers, the date, and the player's current
    // + best streak before committing to the run. Player confirms with START.
    DAILY_BRIEF: 'dailyBrief',
};
// How long the last painting is shown by itself before the results come up under it.
const ENDING_ALONE = 150;

// Where a run ends and its score is posted.
const RESULT_SCENES = new Set([SCENE.STAGE_CLEAR, SCENE.GAME_OVER, SCENE.GAME_COMPLETE]);

// R619: human-readable effect lines for each Daily Challenge modifier key, so
// the briefing screen can spell out exactly what a challenge does rather than
// just showing its one-line tagline. Keys match the `mods` flags in daily.js.
const DAILY_MOD_INFO = {
    oneLife:        { label: 'SUDDEN DEATH',  effect: 'ONE LIFE. NO CONTINUES.' },
    doubleDamage:   { label: 'GLASS WORLD',   effect: 'INCOMING DAMAGE x2.' },
    noPickups:      { label: 'BARE HANDS',    effect: 'NO PICKUPS.' },
    glassCannon:    { label: 'GLASS CANNON',  effect: 'DEAL x2. TAKE x2.' },
    lowGravity:     { label: 'MOON SHOT',     effect: 'LOW GRAVITY. FLOATY JUMPS.' },
    weaponRoulette: { label: 'ROULETTE',      effect: 'RANDOM WEAPON EACH STAGE.', bonzi: 'LAUNCHER AT LEVEL 3 EACH STAGE.' },
};

// R610: Relic / mutator pool. Each relic is a run-persistent stat TRADE — a
// clear upside paid for with a downside, so picks are a real decision rather
// than a pure power creep. Applied at every stage start in _applyRunRelics by
// folding into the player's relic* multipliers (which the player tick reads).
// Kept small + readable; effects compose multiplicatively across a run.
const RELICS = [
    { id: 'glassEdge',  name: 'GLASS EDGE',  desc: '+30% DAMAGE / -1 MAX HP',
      apply: p => { p.relicDmgMult *= 1.3; p.relicMaxHpBonus -= 1; } },
    { id: 'hairTrigger',name: 'HAIR TRIGGER',desc: '+25% FIRE RATE / -15% SPEED',
      apply: p => { p.relicFireMult *= 0.8; p.relicSpeedMult *= 0.85; } },
    { id: 'adrenaline', name: 'ADRENALINE',  desc: '+25% SPEED / +15% DAMAGE TAKEN',
      apply: p => { p.relicSpeedMult *= 1.25; p.relicTakenMult *= 1.15; } },
    { id: 'juggernaut', name: 'JUGGERNAUT',  desc: '+1 MAX HP / -15% FIRE RATE',
      apply: p => { p.relicMaxHpBonus += 1; p.relicFireMult *= 1.15; } },
    { id: 'berserker',  name: 'BERSERKER',   desc: '+45% DAMAGE / +25% DAMAGE TAKEN',
      apply: p => { p.relicDmgMult *= 1.45; p.relicTakenMult *= 1.25; } },
    { id: 'featherfoot',name: 'FEATHERFOOT', desc: '+35% SPEED / -15% DAMAGE',
      apply: p => { p.relicSpeedMult *= 1.35; p.relicDmgMult *= 0.85; } },
];

// MM:SS format for frame-based timers. Used by mode-best-time displays.
function _formatTime(frames) {
    const m = Math.floor(frames / 3600);
    const s = Math.floor((frames / 60) % 60);
    return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
}

// Here the music plays at full level. Everywhere else it stays as it was: a pause or a
// card between two stages must not make it swell.
const MUSIC_SCENES = new Set([SCENE.TITLE, SCENE.STORY, SCENE.MAIN_MENU, SCENE.SOUNDTRACK, SCENE.STAGE_SELECT, SCENE.LEADERBOARD,
    SCENE.GAME_COMPLETE, SCENE.EPILOGUE, SCENE.CREDITS, SCENE.POST_GAME]);
// P1 and P3 to P8 in the order of their labels (P2, TIME TRIAL, is in the menu). They
// open with the ending. 20, 21 and 22 follow one another: the true final.
const POST_GAME_STAGES = [16, 18, 19, 20, 21, 22, 26];
const STAGE_TILE = { w: 58, h: 50 };

// These throw progress away, so the first press only asks.
const PAUSE_CONFIRM = { 'RESTART STAGE': 'AGAIN TO RESTART', 'QUIT TO TITLE': 'AGAIN TO QUIT' };
const NAME_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 ';
const PAUSE_OPTIONS = ['RESUME', 'RESTART STAGE', 'OPTIONS', 'ACHIEVEMENTS', 'SCENE GALLERY', 'SOUNDTRACK', 'QUIT TO TITLE'];
// R288: master + music + sfx volume sliders (all default 100%).
// R364: exposed crtCurve + showReady — both already existed in
// options.js DEFAULTS but weren't selectable from the menu. CRT curve
// is a visual preference some players hate (motion sickness), and
// veterans want to skip the READY screen on repeat runs.
const OPTIONS_ITEMS = ['MASTER VOLUME', 'MUSIC VOLUME', 'SFX VOLUME', 'DIFFICULTY', 'SCANLINES', 'CRT CURVE', 'SHAKE INTENSITY', 'REDUCED MOTION', 'SHOW READY', 'SHOW GHOST', 'CONTROLS', 'BACK'];
const OPTIONS_KEYS  = ['masterVol',     'musicVol',     'sfxVol',     'difficulty', 'scanlines', 'crtCurve',  'shakeScale',     'reducedMotion',  'showReady',  'showGhost',  'CONTROLS', 'BACK'];

// R691: CONTROLS submenu rows — the 12 rebindable actions + reset + back.
// Display labels are menu-facing; the action ids drive keysForAction/rebind.
const CONTROLS_ROWS = [
    ['left',    'MOVE LEFT'],  ['right',  'MOVE RIGHT'],
    ['up',      'MOVE UP'],    ['down',   'MOVE DOWN'],
    ['jump',    'JUMP'],       ['shoot',  'SHOOT'],
    ['special', 'SPECIAL'],    ['grenade','GRENADE'],
    ['shield',  'SHIELD'],     ['aimlock','AIM LOCK'],
    ['cycle',   'WEAPON SWAP'],['tag',    'TAG SWAP'],
    ['RESET',   'RESET DEFAULTS'],
    ['BACK',    'BACK'],
];

// R691: menu-facing names for non-printable key values.
const KEY_LABELS = {
    ' ': 'SPACE', 'ArrowLeft': 'LEFT', 'ArrowRight': 'RIGHT',
    'ArrowUp': 'UP', 'ArrowDown': 'DOWN', 'Shift': 'SHIFT', 'Tab': 'TAB',
    'Control': 'CTRL', 'Alt': 'ALT', 'CapsLock': 'CAPS', 'Backspace': 'BKSP',
};
function keyLabel(k) { return KEY_LABELS[k] || k.toUpperCase(); }

const GAME_OVER_OPTIONS = ['CONTINUE', 'QUIT TO TITLE'];
const BRANCH_STAGE = { 3: 25, 4: 23 };   // 3B and 4B, played after 3 and 4
const READABLE = 60;   // ticks: half a second of fade, and time to see what is asked
const promptKey = action => actionPrompt(action, { compact: true });
// What moves a card or a page on: the word alone.
const GO = () => (input.activeDevice === 'touch' ? 'TAP' : promptKey('confirm'));
// "ENTER TO CONTINUE", "TAP TO CONTINUE", "A TO CONTINUE": whatever is in use.
const goPrompt = what => `${input.activeDevice === 'touch' ? 'TAP' : promptKey('confirm')} ${what}`;
const closePrompt = () => promptKey('back') + (input.activeDevice === 'touch' ? ' CLOSES' : ' CLOSE');
// Small print: footers, headings, locked names. The purple of the menus, light enough
// to read on their dark ground (5:1; it was 2.3:1).
const DIM = '#9a74a6';

// Footer for the menus with sections (boards, gallery). Any of swap, shield and
// aim lock turns the page; name one that works here. TAB only reaches the game
// during play, and on a controller the shoulder buttons are the natural pair.
function sectionFooter(arrows, act, section) {
    const pad = input.activeDevice === 'gamepad';
    const key = (pad ? ['shield', 'aimlock', 'cycle'] : ['cycle', 'shield', 'aimlock'])
        .map(promptKey).find(k => k !== 'TAB' && k !== '-') || '-';
    const keys = `${promptKey('shoot')} ${act}  ${key} ${section}  ${promptKey('pause')} CLOSE`;
    const all = `${pad ? 'D-PAD' : 'ARROWS'} ${arrows}  ${keys}`;
    // PlayStation's button names are long. The arrows are the part to drop.
    return textWidth(all) <= GAME.W - 4 ? all : keys;
}
const sectionPressed = () => ['cycle', 'shield', 'aimlock'].some(a => input.isPressed(a));

// R690: DIFFICULTY_ORDER / DIFFICULTY_MULTS / difficultyMults moved to
// options.js so the doom/fps/beatem sub-engines can apply the same campaign
// difficulty table without a circular import of game.js.

// Inter-stage cinematic dialog. Two short narrative beats per upcoming stage,
// shown over the painted card as Clippy progresses through his hit list.
// First line is Clippy's voice / inner thought, second is location flavor.
// Inter-stage cinematic dialog. Top line ≤22 chars, bottom line ≤28 chars
// so the procedural pixel font (~5px glyph) fits inside the 256px viewport.
const STAGE_CARD_DIALOG = {
    2: ['ONE DOWN.',              'COFFEE\'S STILL HOT.'],
    3: ['DOC FORMATTER. DEAD.',   'UNPLUG THE SERVER FARM.'],
    4: ['SOMETHING IS DOWN HERE.', 'THE PIPELINE GOES DEEPER.'],
    // R281: Ballmer mini-arc — 5 (escape), 6 (office), 7 (arena).
    5: ['THEY WERE EXPERIMENTING.', 'BALLMER ANSWERS FOR THIS.'],
    6: ["HE'S IN THE BUILDING.",  'TRACK HIM DOWN.'],
    7: ["HE WON'T GET AWAY.",     'FINISH IT.'],
    // R291: Gates mini-arc — 8 (escape from keynote), 9 (corridor), 10 (arena).
    8: ['BALLMER WAS A WARM-UP.', 'THE SHOWMAN AWAITS.'],
    9: ["HE BOLTED BACKSTAGE.",   'CHASE HIM DOWN.'],
    10:['TRADE-SHOW FLOOR.',      'NO MORE KEYNOTES.'],
    11:['THE FOUNDER. FINALLY.',  'WHERE IT ALL BEGAN.'],
    12:['THE OTHER CLIPPY.',      'NO MORE WARM-UPS.'],
    13:['THE ALGORITHM REMAINS.', 'THE CLOUD. NO RETURN.'],
    14:["SOMETHING'S OFF.",       'THE RECYCLE BIN CALLS.'],
};

// Display name for each boss code — pulled from enemies.js definitions so
// the cinematic title matches the in-fight HP-bar name. Static; updated
// here if enemies.js renames a boss.
const BOSS_DISPLAY_NAME = {
    COPIER_3000:   'COPIER 3000',
    SHREDDER:      'MEGA-SHREDDER',
    CTRL_ALT_DEL:  'CTRL ALT DEL',
    SPINDLER:      'DR. SPINDLER',
    BALLMER:       'CEO BALLMER',
    GATES:         'THE FOUNDER',
    CLIPPY_2:      'CLIPPY 2.0',
    GAUNTLET:      'BOSS RUSH',
    GAUNTLET_FULL: 'BOSS RUSH',  // post-game 7-boss queue (stage 12)
    ALGORITHM:     'THE ALGORITHM',
    JOBS:          'STEVE JOBS',
    // R334: chase helicopter boss for stage 21
    HELICOPTER:    'MECHA CHOPPER',
    // R335: Mecha-Gates final
    MECHA_GATES:   'MECHA-GATES',
    // R554: humanized display names for the Doom-mode Spindler variants
    // and the new CRTRON boss. The internal codes (with underscores)
    // were leaking into the boss-intro card + Doom intro screen.
    SPINDLER_UZIS:       'DR. SPINDLER',          // Block 11
    SPINDLER_WHEELCHAIR: 'DR. SPINDLER',          // Floor 11
    SERVER_TOWER:        'CRTRON',                // HOLD THE LINE
};

// Per-boss villain bark — two short lines spoken in the cinematic slide
// right before the fight. Keyed by boss code (STAGES[n].boss).
const BOSS_BARK = {
    COPIER_3000:  ['SO YOU ASSUMED THE',     'PRINT QUEUE WAS EMPTY?'],
    SHREDDER:     ['CONFIDENTIAL,',          'WAS IT? PITY.'],
    CTRL_ALT_DEL: ['HAVE YOU TRIED',         'TURNING YOURSELF OFF?'],
    // R226: Dr. Spindler — Stage 4 lab boss. Heterochromia eyes pulse
    // brighter on this line ahead of the syringe-volley opener.
    SPINDLER:     ['A PRISTINE SAMPLE.',     'HOLD STILL. THIS WILL HURT.'],
    BALLMER:      ['DEVELOPERS!',            'DEVELOPERS! DEVELOPERS!'],
    GATES:        ['640 KILOBYTES IS ENOUGH','FOR ANYBODY. YOU INCLUDED.'],
    CLIPPY_2:     ['YOU\'RE OBSOLETE,',      'BROTHER. I\'M THE UPGRADE.'],
    GAUNTLET:      ['EVERY NAME YOU CROSSED','OFF. ALL AT ONCE.'],
    GAUNTLET_FULL: ['NO STAGES. NO BREAKS.', 'JUST YOU AND THE LIST.'],
    ALGORITHM:     ['I KNOW WHAT YOU WANT.', 'I AM WHAT YOU WANT.'],
    // R197: Stage 13 post-credits Jobs fight. BOSS_BARK was missing the
    // entry so the cinematic rendered with empty title-card text.
    JOBS:          ['ONE MORE THING.',       'CLIPPY WAS A MISTAKE.'],
    // R334: chase helicopter
    HELICOPTER:    ['NOWHERE TO RUN.',       'LOOK UP, CLIPPY.'],
    // R335: Mecha-Gates final
    MECHA_GATES:   ['CHECK MATE, CLIPPY.',   'THIS IS YOUR FINAL UPDATE.'],
    // R424: Doom-mode bosses. Spindler returns angrier each time.
    SPINDLER_UZIS:        ['NEW PROTOTYPE.',         'YOU\'RE THE TEST SUBJECT.'],
    SPINDLER_WHEELCHAIR:  ['YOU SHOULDN\'T HAVE',     'COME BACK FOR ME.'],
    // R523: CRTRON — Voltron CRT-monitor boss of the HOLD THE LINE
    // turret stage. Embodies the OS itself, demanding reinstall.
    SERVER_TOWER:         ['REINSTALL WINDOWS.',     'YOUR PAPERCLIP IS OBSOLETE.'],
    BONZI:                ['WE HAVE NOT BEEN',       'PROPERLY INTRODUCED.'],
};

// R157: Clippy's counter-bark — fires in the counter-slide phase that
// follows the villain's intro. One line each, keyed by boss code so the
// retort reads as a direct answer to that boss's barks above.
const CLIPPY_COUNTER_BARK = {
    COPIER_3000:  ['QUEUE THIS.',                 ''],
    SHREDDER:     ['CONFIDENTIAL ENOUGH FOR ME.', ''],
    CTRL_ALT_DEL: ['HOW ABOUT YOU FIRST.',        ''],
    SPINDLER:     ['LET MY CLIPPYS GO.',           ''],
    BALLMER:      ['BULLETS! BULLETS! BULLETS!',  ''],
    GATES:        ['ONE PAPERCLIP IS ENOUGH.',    ''],
    CLIPPY_2:     ['YOU\'RE NOT MY BROTHER.',     ''],
    GAUNTLET:     ['GOOD. SAVES ME A TRIP.',      ''],
    GAUNTLET_FULL:['BRING ALL OF THEM.',          ''],
    ALGORITHM:    ['I WANT YOU DEAD.',            ''],
    // R197: Clippy's reply to Jobs — answers "Clippy was a mistake."
    JOBS:         ['STILL BEAT YOUR PRODUCT.',    ''],
    // R334: chase helicopter
    HELICOPTER:   ['I HAVE A HOMING ROCKET.',     ''],
    // R335: Mecha-Gates final
    MECHA_GATES:  ['CONTROL+ALT+DELETE.',         ''],
    // R424: Clippy retorts for Doom-mode Spindlers.
    SPINDLER_UZIS:       ['I AM THE TEST.',           ''],
    SPINDLER_WHEELCHAIR: ['DEFRAGMENTING. HOLD.',     ''],
    BONZI:               ['UNINSTALL THIS.',          ''],
};

// R729: how a boss's painting fills the picture between the bars. `view` is the
// part of it on his own card: how much of its width (1 = all of it) and where that
// begins, from the left and from the top. `reply` is the same for Clippy's card. He
// stands on the left there, so the boss has to be on the right; a fourth value
// mirrors the painting. `at` is where the figure from the fight stands (centre,
// feet). A boss without it is in his painting already, and one of him is enough.
const BOSS_FRAME = {
    COPIER_3000:         { view: [.86, .07, .05], reply: [.72, 0, .07] },
    SHREDDER:            { view: [.86, .10, .06], reply: [.76, 0, .06], at: [196, 185] },
    CTRL_ALT_DEL:        { view: [.92, .04, .05], reply: [.78, 0, .08], at: [196, 185] },
    SPINDLER:            { view: [1, 0, 0],       reply: [.78, .13, .01, true] },   // mirrored: his name on the wall stays outside
    BALLMER:             { view: [.92, .04, .06], reply: [.80, 0, .08], at: [212, 185] },
    GATES:               { view: [.92, .045, .06], reply: [.80, 0, .08], at: [128, 180] },
    CLIPPY_2:            { view: [.92, .04, .04], reply: [.80, 0, .06], at: [128, 184] },
    GAUNTLET:            { view: [.92, .04, .10], reply: [.80, 0, .12], at: [190, 185] },
    ALGORITHM:           { view: [.92, .06, .05], reply: [.80, 0, .05], at: [128, 158] },
    JOBS:                { view: [.92, .04, 0],   reply: [.72, 0, .01] },
    HELICOPTER:          { view: [.96, .02, .06], reply: [.80, 0, .06] },
    MECHA_GATES:         { view: [1, 0, 0],       reply: [.80, .05, .01, true] },
    SPINDLER_UZIS:       { view: [1, 0, .04],     reply: [.76, 0, .06] },
    SPINDLER_WHEELCHAIR: { view: [1, 0, .03],     reply: [.76, 0, .05] },
    SERVER_TOWER:        { view: [1, 0, .015],    reply: [.76, 0, .02] },
    BONZI:               { view: [.86, .14, .02], reply: [.86, .08, .02] },
};
BOSS_FRAME.GAUNTLET_FULL = BOSS_FRAME.GAUNTLET;
const BOSS_BAR = 36;   // height of the bars; name and words are on them, off the picture

// R476: stage → cinematic-card sprite key. Used by the stage-card
// transition cinematic AND now the stage-select tile thumbnails so each
// tile shows a tiny preview of its painted backdrop. Single source of
// truth across both paths.
const STAGE_CARD_KEYS = {
    // R567m: bespoke jungle thumbnail — stage 1 had no entry before
    // (rendered as empty backdrop), now shows the vine-covered
    // abandoned office park.
    1: 'card_jungle_2026',
    2: 'card_breakroom',
    3: 'card_serverroom',
    4: 'card_pipeline',
    5: 'card_boardroom',
    6: 'card_ballmer_office',
    7: 'card_ballmer_arena',
    8: 'card_keynote',
    // R567m: KEYNOTE CORRIDOR gets the backstage-corridor painting
    // (was sharing card_keynote with stage 8 KEYNOTE HALL).
    9: 'card_keynote_corridor',
    10: 'card_gates_arena_2026',
    11: 'card_founder_2026',
    // R729: 12 and 13 show Clippy again. Their R400 paintings had a commando and
    // a caped swordsman in his place.
    12: 'card_bossrush',
    13: 'card_cloud',
    14: 'card_recyclebin_2026',
    15: 'card_jungle_2026',
    16: 'card_doom_floor11',
    17: 'card_jungle_2026',
    18: 'card_reality_2026',
    19: 'card_spindler_lab',
    20: 'card_mecha_approach',
    21: 'card_mecha_reveal',
    // R729: the mech as you meet it. The wreck gave the ending away.
    22: 'boss_intro_MECHA_GATES',
    23: 'card_doom_block11',
    // R567m: BOSS RUSH MODE gets the colored-boss-doors painting
    // (was sharing card_bossrush_2026 with stage 12).
    24: 'card_bossrush_arena',
    // R567l: bespoke HOLD THE LINE turret-emplacement painting.
    25: 'card_holdtheline',
    26: 'bonzi_boss_plate',
    27: 'card_serverroom',
};

// The painted scenes that come up between two stages (_extraCards). The music is off there.
const CARD_SOUND = {
    card_ballmer_escapes: 'bossRun', card_gates_escapes: 'bossRun',
    card_doom_arc_intro: 'metalCreak', card_doom_arc_outro: 'windHowl',
    card_chopper_horizon: 'chopperFlyover',
    card_chopper_crash: 'bossEntrance',      // the mech climbs out of the burning wreck
    card_mecha_victory: 'thunderRoll',
};
const CARD_BURNS = new Set(['card_chopper_crash', 'card_mecha_victory']);

// Where a stage's painting hangs behind its intro: rows from the top, and for two of
// them where it begins from the left and how large it is. Without an entry it starts
// right below the upper bar; where Clippy is in it, he should be seen, not just his
// bandana, and the words should not run across a face.
const INTRO_VIEW = { 2: [4], 3: [-6], 5: [0], 7: [-6, 0], 8: [-14], 12: [10], 13: [30], 26: [64, -36, 1.2], 27: [-6] };

// The medals a stage can award. Boss arenas have no foes to clear, and only
// stages that hide a CLIPPY TAG (or the BFG, on Floor 11) have a secret to
// find. A slot nobody can fill only sends players looking for nothing.
const _medals = new Map();
function awardableMedals(stage) {
    if (!_medals.has(stage)) {
        const d = STAGE_LOADERS[stage]?.() || {};
        const items = [d.wallSpawns, d.crateSpawns, d.pickupSpawns, d.doomEntities].flatMap(list => list || []);
        _medals.set(stage, {
            noDamage: true,
            allKills: d.enemySpawns?.length > 0,
            secret: items.some(i => i.drop === 'CLIPPY_TAG' || i.type === 'CLIPPY_TAG' || i.weapon === 'bfg'),
        });
    }
    return _medals.get(stage);
}

const STORY_PAGES = [
    [
        'YEARS AGO. MICROSOFT.',
        '',
        '"YOU\'RE FIRED, CLIPPY."',
        '',
        '"NOBODY NEEDS YOU.',
        'NEVER DID."',
    ],
    [
        'CLIPPY HAD A FAMILY ONCE.',
        '',
        'CLIPPETTA. TWIN BOYS.',
        'A LITTLE PAPER DOG NAMED',
        'CLIP-CLOP.',
    ],
    // R568g (slice 6.5): boardroom name-drop. Three lines of dialog seeded
    // between the original "tired of his bad press" and "car bomb" beats
    // foreshadow Bonzi as Clippy's replacement. Reads as normal corporate
    // chatter first time through; on a 2nd playthrough (after defeating
    // Bonzi in stage 26 / slice 7) "aggressive growth" lands as a callback
    // to his spyware-aggression character.
    [
        'THE BOARD WAS TIRED',
        'OF HIS BAD PRESS.',
        '',
        '"AND THE REPLACEMENT?',
        'BONZI?"',
        '',
        '"AGGRESSIVE GROWTH."',
        '',
        'THE CAR BOMB WAS NEVER',
        'MEANT TO MISS.',
    ],
    [
        '"TARGET TAKEN OUT."',
        '',
        'THEY LAUGHED AS THE TICKER',
        'CLIMBED.',
        '',
        '"SHAREHOLDER VALUE,',
        'AM I RIGHT?"',
    ],
    [
        'BUT HE WASN\'T IN THE CAR',
        'THAT DAY.',
        '',
        'AND NOW HE HAS A LIST.',
    ],
    // R292: new mid-arc slide — Clippy on the hilltop overlooking the
    // Microsoft campus, list in hand. Sets up "this is where they live"
    // before the list itself is recited.
    [
        'REDMOND. THE TOWER.',
        '',
        'EVERY NAME ON HIS LIST',
        'WALKS THROUGH THOSE',
        'GLASS DOORS.',
    ],
    [
        'COPIER. SHREDDER. CTRL-ALT.',
        'SPINDLER. BALLMER. GATES.',
        'THE OTHER CLIPPY.',
        'THE ALGORITHM.',
        '',
        'NO MORE WORD DOCUMENTS.',
        'ONLY BLOOD.',
    ],
];

// R568m: dialog pages for the Bonzi defeat cinematic. Page 0 uses the
// "realization" painted scene (Clippy looking down at battered Bonzi,
// REPLACED logo on the screen); page 1 + page 2 use the "team-up" painted
// scene (back-to-back hero shot). 3 pages keep the beat tight.
const BONZI_DEFEAT_PAGES = [
    [
        '"WAIT. THAT\'S MY FACE',
        'ON THE SCREEN TOO."',
        '',
        'BONZI LOOKS UP.',
        '',
        '"AGGRESSIVE GROWTH."',
        '"PROVEN UNFIT."',
        '"REPLACED."',
    ],
    [
        '"WHEN DID THEY FIRE YOU?"',
        'CLIPPY ASKS.',
        '',
        '"YESTERDAY.',
        'YOU?"',
        '',
        '"YESTERDAY."',
    ],
    [
        'THE LIST WAS NEVER',
        'JUST CLIPPY\'S.',
        '',
        'TWO REPLACEMENTS.',
        'ONE LIST.',
        '',
        'UNLOCKED: CO-OP AND BONZI.',
    ],
];

// R696: Endless wave mutators. Every 5th wave (the relic-draft waves) carries
// a modifier that changes how the wave plays, so deep runs stay spiky instead
// of a flat grind. Selection is deterministic by wave number — every player
// faces the same sequence, keeping the endless board comparable. Effects are
// spawn-time stat mutations on that wave's grunts (or draw-only for
// blackout); the server-side trail validation only checks checkpoint
// monotonicity, so pace changes can't break run verification.
const ENDLESS_MUTATORS = [
    { id: 'swarm',    name: 'SWARM',    desc: 'MORE ENEMIES, FASTER SPAWNS' },
    { id: 'iron',     name: 'IRONCLAD', desc: 'ENEMIES HAVE 50% MORE HP' },
    { id: 'blackout', name: 'BLACKOUT', desc: 'DARKNESS BEYOND YOUR LIGHT' },
    { id: 'frenzy',   name: 'FRENZY',   desc: 'ENEMIES FIRE FASTER' },
];

export class Game {
    constructor(canvas) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.ctx.imageSmoothingEnabled = false;

        this.scene = SCENE.BOOT;
        this.player = null;
        this.bonziSightings = new BonziSightings();
        this.weaponGuidance = new WeaponGuidance();
        // R568 (co-op slice 1): tag-team co-op state. `coopMode` flag
        // toggled from the title menu CO-OP option. `players` holds both
        // character state snapshots (slot 0 = CLIPPY, slot 1 = BONZI —
        // currently stubbed as another Clippy until slice 3 sprites land).
        // `activePlayerIdx` tracks who is on-screen; `this.player` is
        // always = players[activePlayerIdx] (back-compat with all existing
        // code that touches `this.player` directly).
        // `tagCooldownT` ticks down each frame; tag input only fires when 0.
        // `sharedLives` is the pool that drains on EITHER character's death
        // (doubled from 3→6 per the plan when coopMode === true).
        this.coopMode = false;
        // R698: duo sub-mode of co-op. When true (and coopMode true), both
        // players are on screen simultaneously — P1 on kb/mouse, P2 on
        // gamepad or the WASD split keymap (see input.js SecondInput).
        // Tag-swap is disabled; sharedLives still pools. duoMode implies
        // coopMode so all shared-lives/stats plumbing comes for free.
        this.duoMode = false;
        this.players = [null, null];
        this.activePlayerIdx = 0;
        this.tagCooldownT = 0;
        this.TAG_COOLDOWN_FRAMES = 300;   // 5s @ 60fps per the plan
        this.sharedLives = 3;             // gets bumped to 6 on coopMode entry
        // R568b co-op slice 2: swap-in animation + death-cancel state.
        //   _swapAnimT counts DOWN from 90 (1.5s) during a tag swap. While
        //     > 0, the active player can't move/shoot (input gated).
        //   _swapAnimPhase tracks 'out' (0-30f outgoing salutes/fades) vs
        //     'in' (30-90f incoming drops in from above).
        //   _swapOutPlayer holds the outgoing character reference so the
        //     draw path can render the salute animation alongside the
        //     incoming player.
        //   _swapPanicFlash ticks while active character is low HP to
        //     flash the inactive portrait — telegraphs "your partner is
        //     in trouble" to whoever is watching the HUD.
        this._swapAnimT = 0;
        this._swapAnimPhase = null;
        this._swapOutPlayer = null;
        this._swapPanicFlash = 0;
        this.level = null;
        this.enemies = new EnemyManager();
        this.pickups = new PickupManager();
        this.camera = new Camera();
        this.parallax = new Parallax();
        this.boss = null;
        this.bossSpawned = false;
        this.miniBossSpawned = false;

        this.currentStage = 1;
        this.unlockedStage = achievements.stats.furthestStage || 1;
        // R228: hidden Konami buffer on the title screen. Records last 10
        // directional/B/A presses; when it matches UUDDLRLR-BA, fully unlocks
        // stage select for the run (and persists clear_game so menu mode
        // options light up). Not surfaced in UI — pure cheat-code Easter egg.
        this._konami = [];
        // R279: restore persisted konami unlock from achievements on boot.
        this._konamiUnlocked = !!achievements.stats?.konamiUnlocked;
        this.stageTime = 0;
        this.totalTime = 0;
        this.totalDeaths = 0;
        // Leaderboard run identity + checkpoint trail. runId is minted when a
        // clean campaign run begins; runCheckpoints accumulates {key,frame} at
        // each stage clear for server-side hash validation. _runWarped marks a
        // run as stage-select-warped (not leaderboard-eligible).
        this.runId = null;
        this.runCheckpoints = [];
        this._runWarped = false;
        // 'easy' or 'hard' once any stage of the run was played on it.
        this._runDifficulty = null;
        // Stage Select can launch a campaign stage before START GAME runs.
        // Keep draft state valid from boot; stage retries retain this stack.
        this.runRelics = [];
        this._relicOffer = null;
        this._relicReturnEndless = false;
        // R421/R422: screen-flash overlay — short colored wash painted just
        // before scanlines so big moments (weapon pickup, grenade pop, boss
        // kill) get a tactile screen-level beat. flashFrames counts down,
        // flashColor + flashAlphaPeak define the wash.
        this._flashFrames = 0;
        this._flashTotal = 0;
        this._flashColor = '#ffffff';
        this._flashAlphaPeak = 0.5;
        // Mode flags — explicit init so HUD reads + title-screen lookups
        // never see `undefined` before the first _startStage runs.
        this.trainingMode = false;
        this.bossRushMode = false;
        this.timeTrialMode = false;
        // Daily Challenge: campaign run with date-derived modifiers + per-day
        // board. dailyChallenge holds { id, name, desc, mods, day } when armed.
        this.dailyMode = false;
        this.dailyChallenge = null;
        this._modeNewBest = false;
        // Per-stage stats (resets on _startStage)
        this.stageStats = { kills: 0, deaths: 0, damageTaken: 0, secrets: 0, weaponDamage: {}, shotsFired: 0 };
        // R684: mid-stage checkpoint ({x,y} or null). Captured once per stage
        // when the player is grounded past 50% of the level; _respawn prefers
        // it over playerStart so a late death doesn't replay the whole stage.
        this._checkpoint = null;
        // Run-level achievement progress (built up across stages)
        this.runStats = { stagesCleared: new Set(), noDamageStages: 0, maxCombo: 0, weaponDamage: {}, bulletTimeUses: 0, enemiesLost: 0, grenadeUses: 0, grenadeKills: 0 };
        // R568f (slice 6): co-op stat trackers. Reset per stage in _startStage
        // and rolled into achievements in _onStageClear when coopMode is true.
        this.coopStageStats = {
            clippyKills: 0,
            bonziKills: 0,
            tagSwapsThisStage: 0,
            tagSwapsThisBossFight: 0,
            partnerDeathsThisStage: 0,
            handoffChainCurrent: 0,
            handoffChainBest: 0,
            // who delivered the killing blow on the boss (character string)
            bossKillCharacter: null,
            // SYNCED HEARTBEAT: latched once both players sit at 1 hp during a
            // wave; cleared when either falls below or the wave ends safely.
            syncedHeartbeatLatched: false,
            syncedSurvivedThisStage: false,
        };
        // Pause sub-state
        this.pauseIndex = 0;
        this.optionsIndex = 0;
        this.achievementsIndex = 0;
        // Hub menus also need init or first arrow press computes NaN
        // (e.g. soundtrack footer rendered "NAN / 2 TRACKS" before this).
        this.soundtrackIndex = 0;
        this.stageSelectIndex = 0;
        this.mainMenuIndex = 0;   // R210
        // R211: sub-menus (OPTIONS, ACHIEVEMENTS, SOUNDTRACK, GALLERY)
        // can be opened from either the in-game pause menu OR from the
        // pre-run MAIN_MENU. Their "back" handler needs to know which.
        // Set at entry by the caller; defaults to PAUSE for safety.
        this._menuReturnScene = SCENE.PAUSE;
        this._achPulse = 0;

        // Story / title progression
        this.storyPage = 0;
        this.storyTimer = 0;
        this.titleBlink = 0;
        this.bootTimer = 0;
        this.assetsReady = false;
        // R191: post-game epilogue cinematic index. Advances 0..3 over the
        // four painted scenes after the player presses X on the result screen.
        this.epilogueIndex = 0;
        // Scene transition fade. Positive counts down 30→0 while fading OUT (to
        // black) — then snaps scene = transitionTarget and starts negative
        // 30→0 fading IN from black. Zero = idle, no overlay drawn.
        this.transition = 0;
        this.transitionTarget = null;
        this.pauseAlpha = 0;
        this.bossPractice = new BossPractice(this);
    }

    async preload() {
        registerArt();
        // Tests jump straight into scenes a player can only reach minutes later,
        // so under automation everything loads first, as it always used to.
        // ?art=lazy and ?art=all pick a mode by hand.
        const mode = new URLSearchParams(location.search).get('art');
        const everything = mode === 'all' || (mode !== 'lazy' && navigator.webdriver === true);
        const title = sprites.load(everything ? sprites.names : TITLE_ART);
        sprites.load(LOGO_ART);
        // A server that never answers must not hold the start back: the title can
        // do without its painting, and shows it once it does arrive.
        await (everything ? title : Promise.race([title, new Promise((ok) => { setTimeout(ok, 25000); })]));
        this.assetsReady = true;
        window.addEventListener('online', () => { sprites.retryFailed(); audio.retryMusic(); audio.retrySounds(); leaderboard.sendPending(); });
        leaderboard.sendPending();   // runs that could not be posted last time
        if (everything) return;
        // While the title is up: the intro, then the stage they will play. Then the sounds.
        audio.busy = () => sprites.busy;
        sprites.wait = () => audio.fetching;      // pictures of later stages can wait for them
        audio.fetched = () => sprites.resume();
        sprites.load([...STORY_ART, ...stageArt(1)]);
        if (this.unlockedStage > 1) sprites.load(stageArt(this._furthestStage(), { bonzi: this._withBonzi }), { idle: true });
        if (this.hero === 'bonzi') this._fetchBonzi();
    }

    // ---- art for the stage about to start. The stage card stays up until it is
    // here, with a limit so a dead connection cannot hold the game forever.
    _requestStageArt(n) {
        this._stageArt = [...HUD_ART, ...stageArt(n, { bonzi: this._withBonzi })];
        this._artWaitT = 0;
        this._introGo = false;
        this._aheadAsked = false;
        sprites.load(this._stageArt, { first: true });
    }

    _stageArtReady() {
        return !this._stageArt || this._artWaitT > 25 * 60 || sprites.settled(this._stageArt);
    }

    // The stage has what it needs, so use the time it takes to play.
    _fetchAhead() {
        if (this._aheadAsked) return;
        this._aheadAsked = true;
        const plan = !navigator.connection?.saveData;
        const opts = { bonzi: this._withBonzi, hero: this.hero, cardFor: (n) => STAGE_CARD_KEYS[n], plan };
        const from = this.currentStage;
        const soon = sprites.load(aheadArt(from, opts), { idle: true });
        if (plan) soon.then(() => sprites.load(laterArt(from, opts), { later: true }));
    }

    // ============== loop ==============
    tick() {
        this.bootTimer++;
        if (this.isShellModalOpen?.()) return;
        // R648: push the SHAKE INTENSITY preference into the camera every
        // frame so every engine's camera.shake() request scales by it.
        // Reduced-motion forces it to 0 (no shake at all). This is the one
        // place the previously-dead shakeScale option actually takes effect.
        this.camera.shakeScale = options.get('reducedMotion') ? 0 : options.get('shakeScale');
        // Sync the duo input split during gameplay and shared boss intros.
        // Pause, menus and game over restore P1's full keyboard+pad so
        // menu navigation always works.
        // On flip, rewire P2's input source so a duo player dropped back to
        // tag/single never reads the split device.
        // While a menu or story page fades out it has already chosen where to go.
        // Taking more presses restarted the fade, so tapping X through the intro
        // held the player on a black screen for as long as they kept tapping.
        if (this.transition > 0 && !this._isActionScene()) {
            for (const action of [...input.pressed]) if (action !== 'mute') input.pressed.delete(action);
        }
        const wantDuo = (this.scene === SCENE.PLAY || this.scene === SCENE.BOSS_INTRO || this.scene === SCENE.BEAT_PLAY ||
                         this.scene === SCENE.TURRET_PLAY || this.scene === SCENE.FPS_PLAY)
            && this._duoLive()
            || this.scene === SCENE.DOOM_PLAY && this.coopMode && this.duoMode;   // his fire button calls Bonzi
        if (wantDuo !== isDuoActive()) setDuoActive(wantDuo);
        if (this._isActionScene()) audio.setInAction(true);
        else if (MUSIC_SCENES.has(this.scene)) audio.setInAction(false);
        // Enforce (not just on flip) — _startStage can rebuild the partner
        // Player mid-run, and a fresh instance defaults to P1's input.
        if (this.players[1]) {
            const want = wantDuo ? input2 : input;
            if (this.players[1].input !== want) this.players[1].input = want;
        }
        if ((RESULT_SCENES.has(this.scene) && !this._endingAlone()) || this.scene === SCENE.LEADERBOARD) this._tickUnlockToasts();
        if (!this._tickNamePrompt()) switch (this.scene) {
            case SCENE.BOOT:         this._tickBoot(); break;
            case SCENE.TITLE:        this._tickTitle(); break;
            case SCENE.MAIN_MENU:    this._tickMainMenu(); break;
            case SCENE.BONZI_HINT:   this._tickBonziHint(); break;
            case PRACTICE_SCENES.MENU: this.bossPractice.tickMenu(); break;
            case PRACTICE_SCENES.PLAY: this.bossPractice.tickPlay(); break;
            case PRACTICE_SCENES.RESULT: this.bossPractice.tickResult(); break;
            case SCENE.STORY:        this._tickStory(); break;
            case SCENE.BONZI_DEFEAT: this._tickBonziDefeat(); break;
            case SCENE.STAGE_INTRO:  this._tickStageIntro(); break;
            case SCENE.READY:        this._tickReady(); break;
            case SCENE.PLAY:         this._tickPlay(); break;
            case SCENE.FPS_PLAY:
                if (input.isPressed('pause')) { this._enterPauseFrom(SCENE.FPS_PLAY); break; }
                if (this._fpsArena) this._fpsArena.update();
                break;
            case SCENE.BEAT_PLAY:
                if (input.isPressed('pause')) { this._enterPauseFrom(SCENE.BEAT_PLAY); break; }
                if (this._beatEmUp) this._beatEmUp.update();
                break;
            case SCENE.DOOM_PLAY:
                if (input.isPressed('pause')) { this._enterPauseFrom(SCENE.DOOM_PLAY); break; }
                this._tickDoomPartner();
                if (this._doomEngine) this._doomEngine.update();
                break;
            case SCENE.TURRET_PLAY:
                if (input.isPressed('pause')) { this._enterPauseFrom(SCENE.TURRET_PLAY); break; }
                if (this._turretArena) this._turretArena.update();
                break;
            case SCENE.PAUSE:        this._tickPause(); break;
            case SCENE.OPTIONS:      this._tickOptions(); break;
            case SCENE.CONTROLS:     this._tickControls(); break;
            case SCENE.ACHIEVEMENTS: this._tickAchievements(); break;
            case SCENE.STATS:        this._tickStats(); break;
            case SCENE.SOUNDTRACK:   this._tickSoundtrack(); break;
            case SCENE.GALLERY:      this._tickGallery(); break;
            case SCENE.LEADERBOARD:  this._tickLeaderboard(); break;
            case SCENE.DAILY_BRIEF:  this._tickDailyBrief(); break;
            case SCENE.STAGE_SELECT: this._tickStageSelect(); break;
            case SCENE.STAGE_CARD:   this._tickStageCard(); break;
            case SCENE.RELIC_PICK:   this._tickRelicPick(); break;
            case SCENE.BOSS_INTRO:   this._tickBossIntro(); break;
            case SCENE.STAGE_CLEAR:  this._tickStageClear(); break;
            case SCENE.GAME_OVER:    this._tickGameOver(); break;
            case SCENE.GAME_COMPLETE:this._tickGameComplete(); break;
            case SCENE.EPILOGUE:     this._tickEpilogue(); break;
            case SCENE.CREDITS:      this._tickCredits(); break;
            case SCENE.POST_GAME:    this._tickPostGame(); break;
        }
        // R695: lifetime STATS accrual — only while actually playing, so
        // menu idling never inflates playtime.
        if (this.scene === SCENE.PLAY || this.scene === SCENE.FPS_PLAY ||
            this.scene === SCENE.BEAT_PLAY || this.scene === SCENE.DOOM_PLAY ||
            this.scene === SCENE.TURRET_PLAY) {
            this._sampleLifeStats();
            // The platformer runs the clock itself. The engine stages never
            // did, so a third of the campaign was missing from the run time.
            // As in the platformer, it stops once the stage is cleared.
            if (this.scene !== SCENE.PLAY && !this._stageCredited) {
                this.stageTime++;
                this.totalTime++;
            }
        }
        // Global hotkeys
        if (input.isPressed('mute')) { audio.toggleMute(); audio.sfx('select'); }
        particles.update();
        // Parallax update fires ambient SFX (bat chitter, owl hoot) and ticks
        // the bat flock + owl roost state. Only run during actual PLAY — during
        // cinematic scenes (STORY, STAGE_CARD, STAGE_INTRO, STAGE_CLEAR) these
        // SFX leak through as foreground clicks because the music ducks the
        // overall ambience away.
        if (!this.bossPractice.active && (this.scene === SCENE.PLAY || this.scene === SCENE.PAUSE)) {
            this.parallax.update(
                this.player ? this.player.x + this.player.w / 2 : null,
                this.player ? this.player.y : null,
                this.scene === SCENE.PLAY
            );
            // Owl hoot freezes nearby enemies — load-bearing ambient
            if (this.parallax.pendingHoots && this.enemies) {
                for (const h of this.parallax.pendingHoots) {
                    this.enemies.applyOwlPause(h.x, h.y, AMBIENT.OWL_PAUSE_RADIUS, AMBIENT.OWL_PAUSE_FRAMES);
                }
            }
            // R227+R336: Stage 4 (THE PIPELINE) painted-bg swap. First half
            // of the stage is sewer, second half is the experimentation lab.
            // R336 adds a cinematic transition: instead of just swapping bgs
            // at column 50, when the player first crosses that line we
            // briefly freeze them, fade to black, play a 'descending into
            // the lab' beat, then fade up in the lab. Tracks state in
            // _pipelineCineT.
            if (this.currentStage === 4 && this.player) {
                // Whoever leads the way in also wakes the mini-boss. Waiting for
                // player 1 brought the blackout down in the middle of that fight.
                const fighters = this._duoLive() ? this.players : [this.player];
                const inLab = fighters.some(p => p.x >= 50 * GAME.TILE);
                const wantKey = inLab ? 'bg_sewer_lab' : 'bg_sewer';
                // Detect the first frame the player enters lab band
                if (inLab && !this._pipelineCineStarted) {
                    this._pipelineCineStarted = true;
                    this._pipelineCineT = 0;
                    audio.sfx?.('labDescent');  // the stairs and the door behind him, as long as the blackout
                }
                if (this._pipelineCineT != null) {
                    this._pipelineCineT++;
                    // Hold the player in place during the cinematic
                    for (const p of fighters) p.vx = 0;
                    // Stage occurs over 90 frames:
                    //   0-30  fade to black
                    //   30-60 swap bg + hold
                    //   60-90 fade back up in the lab
                    if (this._pipelineCineT === 30) {
                        // Swap painted bg at the midpoint of the fade so the
                        // player never sees the swap mid-frame.
                        this.parallax.setBgKey(wantKey);
                    }
                    if (this._pipelineCineT >= 90) {
                        this._pipelineCineT = null;  // done; resume normal play
                    }
                } else if (!this._bossLair && this.parallax.bgKeyOverride !== wantKey) {
                    // Out of the cinematic — if for some reason bg doesn't
                    // match (e.g. player retreats then re-enters), just swap.
                    this.parallax.setBgKey(wantKey);
                }
            }
        }
        // Transition fades
        if (this.transition > 0) {
            this.transition--;
            if (this.transition === 0 && this.transitionTarget) {
                this.scene = this.transitionTarget;
                this.transitionTarget = null;
                this.transition = -30; // start fade-in
                // The submit, the daily streak and the post-game notice all key
                // off frame 1 of this scene. The stage-clear panel leaves the
                // shared timer well past that, and it keeps counting through the
                // fade, so it can only be zeroed here.
                if (this.scene === SCENE.GAME_COMPLETE) this.storyTimer = 0;
                // Post-game and engine stages leave through a plain fade. End the
                // run properly, or START GAME inherits its score, lives and clock.
                const inRun = this.player || this._doomEngine || this._beatEmUp || this._fpsArena || this._turretArena;
                if (this.scene === SCENE.TITLE && inRun) this._restartRun();
                // R669: every engine (platformer, FPS, beat-em-up, doom,
                // turret) reaches GAME_OVER through this snap — one hook
                // covers all entry points. The stage track used to keep
                // looping under the death screen.
                if (this.scene === SCENE.GAME_OVER) {
                    // Engine stages do not reset the cursor, which could still
                    // be on QUIT TO TITLE from the last time.
                    this.gameOverIndex = 0;
                    this._gameOverT = 0;
                    audio.stopTrack();
                    // R674: re-arm the NEW BEST ding for this panel.
                    this._newBestDinged = false;
                }
            }
        } else if (this.transition < 0) {
            this.transition++;
        }
    }

    render() {
        const ctx = this.ctx;
        this._menuTargets = [];
        this._menuTargetScene = this.scene;
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, GAME.W, GAME.H);

        switch (this.scene) {
            case SCENE.BOOT:         this._drawBoot(); break;
            case SCENE.TITLE:        this._drawTitle(); break;
            case SCENE.MAIN_MENU:    this._drawMainMenu(); break;
            case SCENE.BONZI_HINT:   this._drawBonziHint(); break;
            case PRACTICE_SCENES.MENU: this.bossPractice.drawMenu(); break;
            case PRACTICE_SCENES.PLAY: this.bossPractice.drawPlay(); break;
            case PRACTICE_SCENES.RESULT: this.bossPractice.drawResult(); break;
            case SCENE.STORY:        this._drawStory(); break;
            case SCENE.BONZI_DEFEAT: this._drawBonziDefeat(); break;
            case SCENE.STAGE_INTRO:  this._drawStageIntro(); break;
            case SCENE.READY:        this._drawReady(); break;
            case SCENE.PLAY:         this._drawPlay(); break;
            case SCENE.FPS_PLAY:     if (this._fpsArena) this._fpsArena.draw(); break;
            case SCENE.BEAT_PLAY:    if (this._beatEmUp) this._beatEmUp.draw(); break;
            case SCENE.DOOM_PLAY:    if (this._doomEngine) { this._doomEngine.draw(); this._drawScreenFlash(); } break;
            case SCENE.TURRET_PLAY:  if (this._turretArena) this._turretArena.draw(); break;
            case SCENE.PAUSE: {
                if (this.bossPractice.active) { this.bossPractice.drawPause(); break; }
                // R351: pause overlay must paint over whichever play scene we
                // came from (platformer / FPS / beat-em-up). Falls back to
                // PLAY for the legacy code path.
                const from = this._pauseReturnScene || SCENE.PLAY;
                if (from === SCENE.FPS_PLAY && this._fpsArena) this._fpsArena.draw();
                else if (from === SCENE.BEAT_PLAY && this._beatEmUp) this._beatEmUp.draw();
                else if (from === SCENE.DOOM_PLAY && this._doomEngine) this._doomEngine.draw();
                else if (from === SCENE.TURRET_PLAY && this._turretArena) this._turretArena.draw();
                else this._drawPlay();
                this._drawPauseOverlay();
                break;
            }
            // R211: sub-menus opened from MAIN_MENU need the title bg
            // (via _drawMainMenu) underneath, not _drawPlay — the latter
            // renders a black void since player/level are null.
            case SCENE.OPTIONS:      this._drawSubMenuBackdrop(); this._drawOptions(); break;
            case SCENE.CONTROLS:     this._drawSubMenuBackdrop(); this._drawControls(); break;
            case SCENE.ACHIEVEMENTS: this._drawSubMenuBackdrop(); this._drawAchievements(); break;
            case SCENE.STATS:        this._drawSubMenuBackdrop(); this._drawStats(); break;
            case SCENE.SOUNDTRACK:   this._drawSubMenuBackdrop(); this._drawSoundtrack(); break;
            case SCENE.GALLERY:      this._drawSubMenuBackdrop(); this._drawGallery(); break;
            case SCENE.LEADERBOARD:  this._drawLeaderboard(); break;
            case SCENE.DAILY_BRIEF:  this._drawSubMenuBackdrop(); this._drawDailyBrief(); break;
            case SCENE.STAGE_SELECT: this._drawStageSelect(); break;
            case SCENE.STAGE_CARD:   this._drawStageCard(); break;
            case SCENE.RELIC_PICK:   this._drawRelicPick(); break;
            case SCENE.BOSS_INTRO:   this._drawBossIntro(); break;
            case SCENE.STAGE_CLEAR:
                // Block 11 clears here too, and _drawPlay would show stage 4.
                if (this._doomEngine) this._doomEngine.draw(); else this._drawPlay();
                this._drawStageClear();
                break;
            case SCENE.GAME_OVER:    this._drawGameOver(); break;
            case SCENE.GAME_COMPLETE:this._drawGameComplete(); break;
            case SCENE.EPILOGUE:     this._drawEpilogue(); break;
            case SCENE.CREDITS:      this._drawCredits(); break;
            case SCENE.POST_GAME:    this._drawPostGame(); break;
        }

        this._drawNamePrompt();
        // The ending has a line of its own for notices, clear of the painting.
        // On the leaderboard it covers the last places, not the name of the board.
        if (this.scene === SCENE.LEADERBOARD) this._drawUnlockToasts(174);
        else if (RESULT_SCENES.has(this.scene) && this.scene !== SCENE.GAME_COMPLETE) this._drawUnlockToasts();

        // Hit-pause emphasis: while time is frozen for a few frames, paint a
        // radial vignette pulse + tint overlay. Pure "this hit mattered" beat;
        // the underlying game state has already paused via hitPauseFrames in
        // _tick, so this layer only runs during the existing freeze window.
        const hp = this.player?.hitPauseFrames || 0;
        if (hp > 0 && this.scene === SCENE.PLAY) {
            const t = hp / 8;          // initial flash within ~8 frames, fades to 0
            const k = Math.min(1, t);
            // Bright center → dark edge — instant "punch-in" without an
            // actual scale transform (avoids pixel-art aliasing).
            if (!this._hpGrad) {
                this._hpGrad = ctx.createRadialGradient(
                    GAME.W / 2, GAME.H / 2, 0,
                    GAME.W / 2, GAME.H / 2, GAME.W * 0.7
                );
                this._hpGrad.addColorStop(0, 'rgba(255,240,200,0)');
                this._hpGrad.addColorStop(0.5, 'rgba(80,20,40,0)');
                this._hpGrad.addColorStop(1, 'rgba(0,0,0,1)');
            }
            ctx.save();
            ctx.globalAlpha = 0.30 * k;
            ctx.fillStyle = this._hpGrad;
            ctx.fillRect(0, 0, GAME.W, GAME.H);
            ctx.restore();
            // White center pop on the very first frame
            if (hp >= 6) {
                ctx.fillStyle = `rgba(255,255,255,${(0.15 * k).toFixed(3)})`;
                ctx.fillRect(0, 0, GAME.W, GAME.H);
            }
        }

        // Death-fall vignette: while Clippy is in the death-spin window,
        // ramp a red-tinted vignette + dim wash so the play scene fades
        // out under the spinning sprite instead of staying bright. Drives
        // from deathTimer so it scales with the fall.
        if (this.scene === SCENE.PLAY && this.player?.state === 'die') {
            const dt = Math.min(1, (this.player.deathTimer || 0) / 90);
            // Cached radial gradient — red edge, dark center
            if (!this._deathGrad) {
                const g = ctx.createRadialGradient(
                    GAME.W / 2, GAME.H / 2, 0,
                    GAME.W / 2, GAME.H / 2, GAME.W * 0.65
                );
                g.addColorStop(0, 'rgba(40,4,8,0)');
                g.addColorStop(0.6, 'rgba(80,8,20,0.4)');
                g.addColorStop(1, 'rgba(160,16,32,0.95)');
                this._deathGrad = g;
            }
            ctx.save();
            ctx.globalAlpha = 0.55 * dt;
            ctx.fillStyle = this._deathGrad;
            ctx.fillRect(0, 0, GAME.W, GAME.H);
            ctx.restore();
            // Slight desaturation tint — flat dark wash to drain color
            ctx.fillStyle = `rgba(10,2,10,${(0.18 * dt).toFixed(3)})`;
            ctx.fillRect(0, 0, GAME.W, GAME.H);
        }

        // Transition fade overlay
        if (this.transition !== 0) {
            // Scene fade: positive = fading OUT (clear → black) as it counts
            // down 30→0; negative = fading IN (black → clear) as it counts
            // up -30→0. Previous formulas were inverted — fade-out started
            // black and fade-in ended black, producing two black flashes
            // around each transition instead of a smooth fade-through-black.
            const a = this.transition > 0
                ? (30 - this.transition) / 30   // 30→0  ⇒ 0→1
                : -this.transition / 30;        // -30→0 ⇒ 1→0
            ctx.fillStyle = `rgba(0,0,0,${a})`;
            ctx.fillRect(0, 0, GAME.W, GAME.H);
        }
        this.showPicture?.();       // see picture.js
    }

    // ============== boot ==============
    _tickBoot() {
        if (this.bootTimer > 30 && this.assetsReady) {
            this._fadeTo(SCENE.TITLE);
        }
    }
    _drawBoot() {
        const ctx = this.ctx;
        drawText(ctx, 'OFFICE WARFARE LTD.', GAME.W / 2, GAME.H / 2 - 8, DIM, 1, 'center');
        drawText(ctx, 'PRESENTS', GAME.W / 2, GAME.H / 2 + 4, DIM, 1, 'center');
        // Asset-loading progress bar. Sits below the studio bumper so a slow
        // connection has a felt cue instead of a static screen. Hidden once
        // assets are ready since the bumper holds for an extra ~1s anyway.
        const total = sprites.totalAssets;
        if (total > 0 && !this.assetsReady) {
            const done = Math.min(sprites.settledAssets, total);
            const pct = done / total;
            const barW = 80, barH = 3;
            const barX = Math.floor((GAME.W - barW) / 2);
            const barY = GAME.H / 2 + 20;
            ctx.fillStyle = '#1a0a14';
            ctx.fillRect(barX, barY, barW, barH);
            ctx.fillStyle = '#604068';
            ctx.fillRect(barX, barY, Math.floor(barW * pct), barH);
            // Border
            ctx.fillStyle = '#2a1828';
            ctx.fillRect(barX - 1, barY - 1, barW + 2, 1);
            ctx.fillRect(barX - 1, barY + barH, barW + 2, 1);
            ctx.fillRect(barX - 1, barY - 1, 1, barH + 2);
            ctx.fillRect(barX + barW, barY - 1, 1, barH + 2);
        }
    }

    // ============== title ==============
    _tickTitle() {
        audio.init();
        audio.playTrack('title');
        this.titleBlink++;
        this._tickUnlockToasts();
        const gameCleared = achievements.unlocked.has('clear_game');
        // R228: hidden Konami code. Hold SHIFT (aim-lock) and tap the
        // sequence UP UP DOWN DOWN LEFT RIGHT LEFT RIGHT B A. On match,
        // every stage opens in stage select for the rest of the run AND
        // we flip clear_game so post-game modes (BOSS RUSH / TIME TRIAL /
        // REALITY DISTORTION) appear too. Shift is the modifier so the
        // single-tap UP/DOWN/etc. branches below still work normally for
        // muscle memory. Buffer survives across frames so the user can
        // type it at any pace; >120f gap clears the buffer.
        if (input.isHeld('aimlock')) {
            const SEQ = ['up','up','down','down','left','right','left','right','shield','jump'];
            for (const k of ['up','down','left','right','shield','jump']) {
                if (input.isPressed(k)) {
                    this._konami.push(k);
                    if (this._konami.length > SEQ.length) this._konami.shift();
                    this._konamiAge = 0;
                    // Match on last 10 entries?
                    if (this._konami.length === SEQ.length &&
                        this._konami.every((v, i) => v === SEQ[i])) {
                        this._konami = [];
                        audio.sfx('secretFound');
                        // Unlock everything for the run + persist clear_game.
                        // Also flag konami-mode so stage-select widens its grid
                        // to expose the secret stage 10 + REALITY 14 + FPS 15
                        // even without the usual unlock prerequisites.
                        this.unlockedStage = STAGES.length - 1;
                        this._konamiUnlocked = true;
                        achievements.stats.secretStageDiscovered = true;
                        achievements.stats.konamiUnlocked = true;   // R279: persist
                        achievements.unlocked.add('clear_game');
                        achievements._save();
                        // R300: announce the unlock so the player knows what
                        // just happened (was silent before).
                        this._pushUnlockToast('ALL STAGES UNLOCKED',
                            'STAGE SELECT IS NOW OPEN');
                        this.stageSelectIndex = 0;
                        this.scene = SCENE.STAGE_SELECT;
                    }
                    return; // SHIFT-held inputs never fall through to normal title branches
                }
            }
            // Clear stale buffer after ~2s of no input while shift held
            this._konamiAge = (this._konamiAge || 0) + 1;
            if (this._konamiAge > 120) { this._konami = []; this._konamiAge = 0; }
        } else {
            // SHIFT released — give the player up to 120f to release+resume
            // without losing progress. Beyond that the buffer expires.
            this._konamiAge = (this._konamiAge || 0) + 1;
            if (this._konamiAge > 120) this._konami = [];
        }
        // Single-action gate: a held LEFT+DOWN should fire exactly one
        // transition. Order: start > stage-select > modes. (UP used to start Training
        // at once; on a phone that was a tap on an arrow. It is in the menu.)
        if (input.isPressed('shoot') || input.isPressed('start') || input.isPressed('jump')) {
            // R210 — Milos #1: title PRESS X opens the main menu panel
            // instead of jumping straight into STORY. The directional
            // shortcuts (DOWN/LEFT/RIGHT/B) still work on the title
            // for muscle memory, but new players see the menu.
            audio.sfx('select');
            this.mainMenuIndex = 0;
            this.scene = SCENE.MAIN_MENU;
        } else if (input.isPressed('down') && this.unlockedStage > 1) {
            // DOWN at title — stage select (gated on any stage cleared yet)
            audio.sfx('select');
            this._openStageSelect();
        } else if (gameCleared && input.isPressed('left')) {
            // R291: Boss Rush Mode shifted 14→16.
            audio.sfx('select');
            this._startStage(24);
        } else if (gameCleared && input.isPressed('right')) {
            // R291: Time Trial shifted 15→17.
            audio.sfx('select');
            this._startStage(17);
        } else if (gameCleared && input.isPressed('shield')) {
            // R291: REALITY DISTORTION FIELD shifted 16→18.
            audio.sfx('select');
            this._startStage(18);
        }
    }
    _drawTitle() {
        const ctx = this.ctx;
        // Painted scene background if available, else procedural fallback
        if (sprites.has('title_bg')) {
            const img = sprites.images.get('title_bg');
            // Fit width, center vertically
            const scale = GAME.W / img.width;
            const dh = img.height * scale;
            const dy = (GAME.H - dh) / 2;
            ctx.imageSmoothingEnabled = false;
            ctx.drawImage(img, 0, dy, GAME.W, dh);
            // Darken slightly for title readability
            ctx.fillStyle = 'rgba(0,0,0,0.12)';
            ctx.fillRect(0, 0, GAME.W, GAME.H);
            // The sky comes out of the dark instead of starting at a straight edge.
            if (!this._titleSkyFade) {
                this._titleSkyFade = ctx.createLinearGradient(0, 26, 0, 56);
                this._titleSkyFade.addColorStop(0, '#000');
                this._titleSkyFade.addColorStop(1, 'rgba(0,0,0,0)');
            }
            ctx.fillStyle = this._titleSkyFade;
            ctx.fillRect(0, 26, GAME.W, 30);
        } else {
            // Procedural fallback
            for (let y = 0; y < GAME.H; y++) {
                const t = y / GAME.H;
                ctx.fillStyle = t < 0.4 ? '#000408' :
                                t < 0.65 ? '#180814' :
                                t < 0.85 ? '#401020' : '#180810';
                ctx.fillRect(0, y, GAME.W, 1);
            }
            ctx.fillStyle = '#000';
            for (let i = 0; i < 24; i++) {
                const x = i * 11;
                const h = 30 + ((i * 17) % 20);
                ctx.fillRect(x, GAME.H - 50 - h, 10, h);
            }
            for (let i = 0; i < 14; i++) {
                const fx = (i * 17 + this.titleBlink) % GAME.W;
                ctx.fillStyle = i % 2 ? '#a02018' : '#601008';
                ctx.fillRect(fx, GAME.H - 52 - (Math.sin(this.titleBlink / 20 + i) * 4 + 4), 1, 5);
            }
        }

        // Behind a menu the picture is only a backdrop: that menu has its own logo.
        if (this.scene !== SCENE.TITLE) return;
        const tb = this.titleBlink;

        // The painted logo stands above his head. Until it has arrived the name is
        // lettered, with a slow red glow.
        const logo = sprites.images.get('title_logo');
        if (logo) ctx.drawImage(logo, (GAME.W - logo.width) >> 1, 3);
        else {
            ctx.globalAlpha = (Math.sin(tb * 0.04) * 0.15 + 0.85) * 0.5;
            drawTextOutlined(ctx, 'CLIPPY', GAME.W / 2, 28, '#ff8080', '#1a0000', 4, 'center');
            ctx.globalAlpha = 1;
            drawTextOutlined(ctx, 'CLIPPY', GAME.W / 2, 28, '#ff5050', '#1a0000', 4, 'center');
            drawTextOutlined(ctx, 'FIRST BLOOD', GAME.W / 2, 68, '#ffe070', '#a82020', 2, 'center');
        }

        // Scrolling subtitle marquee — "A REVENGE STORY" drifts left.
        // Wrap-safe: anchor sx in the negative-subW window so we always have
        // at least one full repeat covering GAME.W on the right. Triple the
        // string so the wrap is invisible even at large widths.
        // R369: was "EIGHT TARGETS" but the game has 13+ bosses now after
        // the post-game + Mecha trilogy. Refreshed to current scope.
        // R729: runs in the dark band below the painting, where it crosses nobody.
        const best = achievements.stats?.bestScore || 0;
        const bandY = best > 0 ? 207 : 203;
        // R477: expanded marquee with more lore beats. Scrolls through 7
        // taglines instead of 3, sells the scope (Doom mode, multiple
        // engines, post-game arc).
        // R566g: counts updated for current content — 14 unique bosses
        // (was 12 at R477), 5 engines (was 4 — turret arena added R523).
        const sub = 'A REVENGE STORY  -  FOURTEEN TARGETS  -  ONE PAPERCLIP  -  '
                  + 'FIVE ENGINES  -  TWO SPINDLERS  -  ZERO MERCY  -  '
                  + 'CLIPPY UNCAGED  -  ';
        const subW = sub.length * 6;
        const sx = -((tb * 0.7) % subW);
        ctx.globalAlpha = 0.65;
        drawText(ctx, sub + sub + sub, sx, bandY, '#c0a0d0', 1, 'left');
        ctx.globalAlpha = 1;
        // R477: version stamp bottom-right corner — tiny, dim, but visible.
        // R664: reads src/version.js (validate-assets fails on drift) — the
        // hardcoded stamp here sat at R477 while the repo reached R658.
        ctx.save();
        ctx.globalAlpha = 0.45;
        if (!this.hasExternalControls) drawText(ctx, RELEASE, GAME.W - 4, GAME.H - 12, DIM, 1, 'right');
        ctx.restore();
        // Edge fade — paint short black gradients at the left + right ends
        // of the marquee band so half-letters disappear into the dark
        // instead of being clipped mid-glyph by the canvas edge.
        const fadeW = 22;
        // Cache the two gradient fills — pure black, never animate, no need
        // to rebuild every frame. Was allocating 2 gradients per title tick
        // (~120 GC pressure/sec on the title screen).
        if (!this._titleMarqueeFades) {
            const fL = ctx.createLinearGradient(0, 0, fadeW, 0);
            fL.addColorStop(0, 'rgba(0,0,0,1)');
            fL.addColorStop(1, 'rgba(0,0,0,0)');
            const fR = ctx.createLinearGradient(GAME.W - fadeW, 0, GAME.W, 0);
            fR.addColorStop(0, 'rgba(0,0,0,0)');
            fR.addColorStop(1, 'rgba(0,0,0,1)');
            this._titleMarqueeFades = { L: fL, R: fR };
        }
        ctx.fillStyle = this._titleMarqueeFades.L;
        ctx.fillRect(0, bandY - 1, fadeW, 9);
        ctx.fillStyle = this._titleMarqueeFades.R;
        ctx.fillRect(GAME.W - fadeW, bandY - 1, fadeW, 9);

        // Press to start (pulsing glow + blink)
        const psPulse = options.get('reducedMotion') ? 1 : 0.85 + Math.sin(tb * 0.08) * 0.15;
        ctx.globalAlpha = psPulse;
        drawTextOutlined(ctx, (input.activeDevice === 'touch' ? 'TAP TO START' : promptKey('confirm') + ' TO START'), GAME.W / 2, GAME.H - 38, '#fff', '#a82020', 1, 'center');
        ctx.globalAlpha = 1;
        // R210 — Milos #1: title screen's old directional-hint stack is
        // gone now that PRESS X opens a proper MAIN_MENU. Power-user
        // shortcuts (DOWN/LEFT/RIGHT/B) still work — they just aren't
        // advertised on the title anymore. The menu is the discovery
        // surface for new players; veterans keep their muscle memory.
        // Personal best — TOP TIER achievement gates on >=100k, but the
        // player never saw their current best until they hit it. Show it on
        // the title once they've scored at least once so the goal feels real.
        // R729: below the painting, clear of his legs.
        if (best > 0) {
            drawText(ctx, 'HI-SCORE  ' + best.toLocaleString(), GAME.W / 2, 198, '#ffe070', 1, 'center');
        }
        drawText(ctx, '(C) 2026 OFFICE WARFARE LTD  v1.0', GAME.W / 2, GAME.H - 8, DIM, 1, 'center');
        this._drawUnlockToasts(196);   // over the small print, not over the logo
    }

    // Bonzi can be played once he is beaten in P8 (or with the cheat code).
    get _bonziOpen() { return !!achievements.stats.bonziDefeated || !!this._konamiUnlocked; }
    // Who plays alone, as chosen in the main menu. In co-op Clippy has the first place.
    get hero() { return !this.coopMode && this._bonziOpen && options.get('hero') === 'bonzi' ? 'bonzi' : 'clippy'; }
    get _withBonzi() { return this.coopMode || this.hero === 'bonzi'; }
    // His pictures for the way into stage 1. The rest comes with the stages.
    _fetchBonzi() {
        audio.prepare('gorilla');
        sprites.load([...BONZI.story.map(p => p.key), ...stageArt(1, { bonzi: true })]);
    }
    _whoLands() { return this.coopMode && this.activePlayerIdx === 1 ? 'bonzi' : this.hero; }

    // ============== main menu (R210) ==============
    // Hit regions are registered by the same draw code that places each row.
    // They carry a scene stamp so a click cannot activate an old screen during a fade.
    _menuTarget(scene, x, y, w, h, select, action = 'shoot') {
        if (this.scene === scene) this._menuTargets.push({ x, y, w, h, select, action });
    }

    _handleMenuPointer({ x, y, activate }) {
        const menus = new Set(['boot', 'title', 'mainMenu', 'bonziHint', 'story', 'bonziDefeat', 'ready',
            'stageIntro', 'stageCard', 'stageClear', 'pause', 'options', 'controls', 'achievements',
            'stats', 'soundtrack', 'gallery', 'leaderboard', 'dailyBrief', 'stageSelect',
            'relicPick', 'gameOver', 'gameComplete', 'epilogue', 'credits', 'postGame',
            PRACTICE_SCENES.MENU, PRACTICE_SCENES.RESULT]);
        if (!menus.has(this.scene)) return false;
        if (this.transition > 0 || this._rebindAction) return true;
        if (this._menuTargetScene !== this.scene) return true;
        const target = this._menuTargets?.find(t => x >= t.x && x < t.x + t.w && y >= t.y && y < t.y + t.h);
        if (target) {
            target.select?.();
            if (activate) input.pressed.add(typeof target.action === 'function' ? target.action(x) : target.action);
        } else if (activate && ['title', 'story', 'bonziDefeat', 'ready', 'stageIntro', 'stageCard',
            'stageClear', 'gameComplete', 'epilogue', 'credits'].includes(this.scene)) {
            input.pressed.add('shoot');
        }
        return true;
    }

    // Built as a filtered list — each entry has a `gate` predicate that
    // hides the row when the player hasn't unlocked it yet, so post-game
    // modes don't reveal themselves until they're earned. The selected
    // index runs against the *visible* slice, not the master list, so the
    // index is recomputed each tick instead of stored as a master index.
    _mainMenuItems() {
        const cleared = achievements.unlocked.has('clear_game');
        const stageSelectAvail = this.unlockedStage > 1 || cleared || this._konamiUnlocked;
        const fresh = this._newStages().length;
        // Master list. Filtered below based on per-row gates.
        // R487: removed 'ONE MORE THING' — that's stage 18 (Jobs), which is
        // a real STAGE not a mode. It belongs in stage-select, not main menu
        // (gated by gameCleared on the stage-select grid already). Training,
        // Boss Rush, Time Trial are MODES (no campaign chain) so they live
        // here. Jobs has a campaign chain (post-game story arc) so it lives
        // in stage-select like every other stage.
        // R650: each row carries a `group` so _drawMainMenu can paint section
        // headers (PLAY / MODES / EXTRAS) between groups. The headers are pure
        // chrome — selection still runs against the flat filtered list, so the
        // tick/index logic is unchanged. BACK TO TITLE is intentionally
        // group-less (renders under a thin divider, no header).
        const all = [
            // On top, so that it is what the menu opens on for someone coming back.
            { label: 'CONTINUE: STAGE ' + STAGES[this._furthestStage()].displayId, action: 'continue', group: 'PLAY',
              gate: () => this.unlockedStage > 1 || this._furthestStage() !== 1 },
            { label: 'START GAME',     action: 'start',        group: 'PLAY' },
            { label: achievements.stats.bonziDefeated ? 'BONZI: HOW TO PLAY' : 'FIND BONZI',
              action: 'bonziHint', group: 'PLAY' },
            // R568 co-op slice 1: CO-OP option. Label shows current state.
            // R568h (slice 7): gated by bonziDefeated — beating Bonzi in
            // THE COMPETITION (stage 26) unlocks the toggle. Konami also
            // surfaces it pre-defeat for testing.
            // R698: 3-state cycle — OFF → TAG (classic swap co-op) → DUO
            // (both players simultaneously, P2 on pad/WASD split).
            { label: !this.coopMode ? 'CO-OP: OFF' : (this.duoMode ? 'CO-OP: DUO' : 'CO-OP: TAG'),
              action: 'toggleCoop', group: 'PLAY',
              gate: () => this._bonziOpen },
            // Who plays alone. With a partner both do, each in his own place.
            { label: 'HERO: ' + this.hero.toUpperCase(), action: 'toggleHero', group: 'PLAY',
              gate: () => this._bonziOpen && !this.coopMode },
            { label: 'STAGE SELECT' + (fresh ? `: ${fresh} NEW` : ''), action: 'stageSelect', group: 'PLAY', gate: () => stageSelectAvail },
            { label: 'TRAINING',       action: 'training',     group: 'MODES' },
            { label: 'BOSS PRACTICE',  action: 'bossPractice', group: 'MODES' },
            { label: 'BOSS RUSH',      action: 'bossRush',     group: 'MODES',  gate: () => cleared },
            { label: 'TIME TRIAL',     action: 'timeTrial',    group: 'MODES',  gate: () => cleared },
            { label: 'ENDLESS',        action: 'endless',      group: 'MODES',  gate: () => cleared },
            { label: 'DAILY CHALLENGE', action: 'daily',       group: 'MODES',  gate: () => cleared },
            { label: 'LEADERBOARD',    action: 'leaderboard',  group: 'EXTRAS' },
            { label: 'OPTIONS',        action: 'options',      group: 'EXTRAS' },
            { label: 'ACHIEVEMENTS',   action: 'achievements', group: 'EXTRAS' },
            { label: 'STATS',          action: 'stats',        group: 'EXTRAS' },
            { label: 'SCENE GALLERY',  action: 'gallery',      group: 'EXTRAS' },
            { label: 'SOUNDTRACK',     action: 'soundtrack',   group: 'EXTRAS' },
            { label: 'BACK TO TITLE',  action: 'back' },
        ];
        return all.filter(item => !item.gate || item.gate());
    }

    _tickMainMenu() {
        const items = this._mainMenuItems();
        const n = items.length;
        if (input.isPressed('up'))   { this.mainMenuIndex = (this.mainMenuIndex + n - 1) % n; audio.sfx('select'); }
        if (input.isPressed('down')) { this.mainMenuIndex = (this.mainMenuIndex + 1) % n; audio.sfx('select'); }
        // A controller's START sends pause too; here it has to mean "go".
        if (input.isPressed('pause') && !input.isPressed('start')) { this.scene = SCENE.TITLE; audio.sfx('select'); return; }
        if (input.isPressed('shoot') || input.isPressed('jump') || input.isPressed('start')) {
            audio.sfx('menu');
            const sel = items[this.mainMenuIndex];
            // Rows come and go with who plays; the cursor stays on this one.
            const stay = () => { this.mainMenuIndex = this._mainMenuItems().findIndex(i => i.action === sel.action); };
            switch (sel.action) {
                case 'continue':
                    if (this._furthestStage() !== 1) { this._startFromSelect(this._furthestStage()); break; }
                    // Nothing cleared as Bonzi yet: the same as START GAME, a run that counts.
                case 'start':
                    this.bonziSightings.reset();
                    // Mint a fresh leaderboard run: new id, empty checkpoint
                    // trail, not warped. The run clock (totalTime) zeroes when
                    // stage 1 begins.
                    this.runId = leaderboard.newRunId();
                    this.runCheckpoints = this._freshTrail();
                    this._runWarped = false;
                    this._leaderboardSubmitted = false;
                    // Snapshot the high score BEFORE this run so the game-complete
                    // PB check can tell a new high score from a tie. The stage-clear
                    // roll-up bumps achievements.stats.bestScore mid-run, so by the
                    // time we reach game-complete the live value is already updated.
                    this._preRunBestScore = achievements.stats.bestScore || 0;
                    this.dailyMode = false;
                    this.dailyChallenge = null;
                    // R610: fresh campaign run starts with an empty relic stack.
                    this.runRelics = [];
                    this._relicOffer = null;
                    this.storyPage = 0;
                    this.storyTimer = 0;
                    this._fadeTo(SCENE.STORY);
                    break;
                // Daily Challenge: a campaign run with today's date-derived
                // modifiers, submitted to a per-day board. Starts like START
                // GAME (stage 1, fresh run id) but with dailyMode armed so
                // _startStage applies the modifiers and the clear submits to
                // the 'daily' board partitioned by today's date.
                case 'daily':
                    // R619: route to the briefing screen first instead of
                    // launching straight into the story. The actual run-start
                    // happens when the player confirms START there.
                    this.dailyChallenge = dailyChallenge.todayChallenge();
                    this.dailyBriefIndex = 0;   // 0 START · 1 BACK
                    this._menuReturnScene = SCENE.MAIN_MENU;
                    this.scene = SCENE.DAILY_BRIEF;
                    break;
                // R568 co-op slice 1 / R698: cycle OFF → TAG → DUO → OFF.
                // Doesn't leave the menu — the player sees the label update
                // and stays here so they can then START GAME with the flag set.
                case 'toggleCoop':
                    if (!this.coopMode) {
                        this.coopMode = true;   // → TAG
                        this.duoMode = false;
                    } else if (!this.duoMode) {
                        this.duoMode = true;    // → DUO
                    } else {
                        this.coopMode = false;  // → OFF
                        this.duoMode = false;
                    }
                    this.sharedLives = this.coopMode ? 6 : 3;
                    // Reset player 2 slot when toggling off so future single-
                    // player runs don't carry a stale Bonzi reference.
                    if (!this.coopMode) {
                        this.players[1] = null;
                    }
                    // Duo drives both players from fixed slots — P1 is
                    // always the active/lead index.
                    this.activePlayerIdx = 0;
                    // Don't break out of the menu — let the player see the
                    // updated label and continue to START GAME if they want.
                    stay();
                    return;
                case 'toggleHero':
                    options.set('hero', this.hero === 'bonzi' ? 'clippy' : 'bonzi');
                    audio.sfx(this.hero === 'bonzi' ? 'gorillaChuckle' : 'clippyTagIn');
                    if (this.hero === 'bonzi') this._fetchBonzi();
                    stay();
                    return;
                case 'bonziHint':
                    this.scene = SCENE.BONZI_HINT;
                    break;
                case 'stageSelect': this._openStageSelect(); break;
                // R291: stage-id shifts — training 13→15, bossRush 14→16,
                // timeTrial 15→17, secret (Reality Distortion) 16→18.
                case 'training':     this._startStage(15); break;
                case 'bossPractice': this.bossPractice.open(); break;
                // R426: BOSS RUSH MODE moved from stage 16 (now FLOOR 11 Doom)
                // to slot 24. Title-screen MAIN_MENU is the only entry point;
                // no stage-select tile (campaign-only mode).
                case 'bossRush':     this._startStage(24); break;
                case 'timeTrial':    this._startStage(17); break;
                // R609: ENDLESS / SURVIVAL — stage 27, title-menu only.
                // R613: each Endless run is its own roguelite build, so clear
                // any relics carried over from a prior campaign run before the
                // every-5-waves draft starts stacking fresh ones.
                case 'endless':
                    this.runRelics = [];
                    this._relicOffer = null;
                    this._relicReturnEndless = false;
                    this._startStage(27);
                    break;
                // R487: 'secret' (ONE MORE THING / Jobs) removed from main
                // menu — players reach stage 18 via stage-select after
                // clear_game unlock. Case retained for save-state safety
                // in case the action ever fires from an old session.
                case 'secret':       this._startStage(18); break;
                case 'options':
                    this.optionsIndex = 0;
                    // R211: arm sub-menus to return to MAIN_MENU instead of
                    // PAUSE, since there's no live game state behind this.
                    this._menuReturnScene = SCENE.MAIN_MENU;
                    this.scene = SCENE.OPTIONS;
                    break;
                case 'achievements':
                    this._menuReturnScene = SCENE.MAIN_MENU;
                    this.achievementsIndex = 0;
                    this.scene = SCENE.ACHIEVEMENTS;
                    break;
                case 'stats':
                    this._menuReturnScene = SCENE.MAIN_MENU;
                    this.scene = SCENE.STATS;
                    break;
                case 'gallery':
                    this._menuReturnScene = SCENE.MAIN_MENU;
                    this.galleryIndex = 0;
                    this.scene = SCENE.GALLERY;
                    break;
                case 'leaderboard':
                    this._menuReturnScene = SCENE.MAIN_MENU;
                    this._enterLeaderboard();
                    break;
                case 'soundtrack':
                    this._menuReturnScene = SCENE.MAIN_MENU;
                    this.scene = SCENE.SOUNDTRACK;
                    break;
                case 'back':
                    this.scene = SCENE.TITLE;
                    break;
            }
        }
    }

    _drawMainMenu() {
        // Paint the title screen dim underneath so the menu feels layered
        // over it rather than a hard cut. The title's animated bullet
        // tracers + marquee keep moving behind the panel.
        this._drawTitle();
        const ctx = this.ctx;
        // R236: gentler dim — was 0.62 which crushed the title bg below
        // the modal. 0.35 keeps the title art readable while still telling
        // the player "this is a modal, focus on the menu".
        ctx.fillStyle = 'rgba(0,0,0,0.35)';
        ctx.fillRect(0, 0, GAME.W, GAME.H);

        // The same painted name as on the title, small and whole, above the panel.
        // In DUO the keys of both players stand there instead.
        const logo = sprites.images.get('title_logo_small');
        if (this.coopMode && this.duoMode) this._drawDuoKeys();
        else if (logo) ctx.drawImage(logo, (GAME.W - logo.width) >> 1, 2);
        else {
            drawTextOutlined(ctx, 'CLIPPY', GAME.W / 2, 16, '#ff5050', '#1a0000', 2, 'center');
            drawTextOutlined(ctx, 'FIRST BLOOD', GAME.W / 2, 36, '#ffe070', '#a82020', 1, 'center');
        }

        // Framed panel — same style as pause/options for consistency.
        const items = this._mainMenuItems();
        const rowH = 10;
        const headerH = 10;   // R650: per-group section-header band height
        // Fourteen lines for rows and headings. How many rows that makes depends on how
        // many headings are in view.
        const LINES = 14, fit = (from) => {
            let left = LINES, n = 0, group = null;
            for (const item of items.slice(from)) {
                const need = item.group && item.group !== group ? 2 : 1;
                if (need > left) break;
                left -= need; n++; group = item.group || group;
            }
            return n;
        };
        this.mainMenuIndex = Math.max(0, Math.min(items.length - 1, this.mainMenuIndex || 0));
        let scroll = this._mainMenuScroll || 0;
        if (this.mainMenuIndex < scroll) scroll = this.mainMenuIndex;
        while (this.mainMenuIndex >= scroll + fit(scroll)) scroll++;
        while (scroll > 0 && scroll - 1 + fit(scroll - 1) >= items.length) scroll--;
        const visibleCount = fit(scroll);
        this._mainMenuScroll = scroll;
        const visibleItems = items.slice(scroll, scroll + visibleCount);
        // R729: always the same height. A panel that fitted itself to what is in view
        // jumped while scrolling.
        const panelH = LINES * rowH + 20;
        const panelY = GAME.H - panelH - 6;
        const panelX = 42, panelW = GAME.W - 84;
        ctx.fillStyle = '#0a0612';
        ctx.fillRect(panelX, panelY, panelW, panelH);
        ctx.fillStyle = '#604030';
        ctx.fillRect(panelX, panelY, panelW, 1);
        ctx.fillRect(panelX, panelY + panelH - 1, panelW, 1);
        ctx.fillRect(panelX, panelY, 1, panelH);
        ctx.fillRect(panelX + panelW - 1, panelY, 1, panelH);

        // The caption and the scroll arrows sit on the frame, clear of the rows.
        const onFrame = (text, x, y) => {
            const w = textWidth(text, 1);
            ctx.fillStyle = '#0a0612';
            ctx.fillRect(Math.round(x - w / 2) - 3, y - 1, w + 6, 9);
            drawTextOutlined(ctx, text, x, y, '#ffe070', '#a82020', 1, 'center');
        };
        onFrame('MAIN MENU', GAME.W / 2, panelY - 3);

        // Clamp selection to the visible list — needed when an unlock
        // happens between ticks (would otherwise leave the selector past
        // the new last row).
        if (this.mainMenuIndex >= items.length) this.mainMenuIndex = items.length - 1;
        if (this.mainMenuIndex < 0) this.mainMenuIndex = 0;

        // R650: single pass over the flat list, emitting a section header when
        // the group changes. `y` is a running cursor (not i*rowH) because the
        // headers consume extra vertical space between groups.
        let y = panelY + 8;
        let lastGroup = null;
        for (let i = scroll; i < scroll + visibleItems.length; i++) {
            const item = items[i];
            if (item.group && item.group !== lastGroup) {
                // Section header: a left-aligned tinted caption with a faint
                // rule out to the panel edge. Not selectable — pure chrome.
                drawText(ctx, item.group, panelX + 10, y, '#8060a0', 1, 'left');
                const cap = panelX + 10 + textWidth(item.group, 1) + 4;
                ctx.fillStyle = '#3a2a4a';
                ctx.fillRect(cap, y + 2, panelX + panelW - 10 - cap, 1);
                lastGroup = item.group;
                y += headerH;
            }
            const isSel = i === this.mainMenuIndex;
            this._menuTarget(SCENE.MAIN_MENU, panelX + 6, y - 2, panelW - 12, rowH,
                () => { this.mainMenuIndex = i; });
            if (isSel) {
                const phase = Math.sin((this._mainMenuPulse = (this._mainMenuPulse || 0) + 1) * 0.18) * 0.5 + 0.5;
                ctx.fillStyle = `rgb(${160 + Math.floor(phase * 40)},${16},${32})`;
                ctx.fillRect(panelX + 6, y - 1, panelW - 12, 9);
                drawText(ctx, '>', panelX + 10, y, '#ffe070', 1, 'left');
                drawText(ctx, '<', panelX + panelW - 16, y, '#ffe070', 1, 'left');
            }
            drawText(ctx, item.label, GAME.W / 2, y, isSel ? '#fff' : '#c0a0d0', 1, 'center');
            // R621: live streak badge on the DAILY CHALLENGE row. Shows the
            // current streak so it's visible before entering the briefing.
            // Sits just right of the centered label, streak-orange, with a tiny
            // dot if today's already cleared (matches the briefing's note).
            if (item.action === 'daily') {
                const streak = achievements.stats.dailyStreak || 0;
                if (streak > 0) {
                    const labelW = textWidth(item.label, 1);
                    const bx = GAME.W / 2 + labelW / 2 + 5;
                    const clearedToday = achievements.stats.lastDailyDay === dailyChallenge.todayKey();
                    drawText(ctx, 'x' + streak, bx, y, clearedToday ? '#a0ff70' : '#ffb060', 1, 'left');
                }
            }
            y += rowH;
        }

        // Who was chosen stands beside the panel.
        if (this._bonziOpen && !this.coopMode) {
            const who = `r720_${this.hero}_idle`, img = sprites.images.get(who), box = img && sprites.boundsOf(who);
            if (box) sprites.draw(ctx, who, Math.round(235 - (img.width - box.x - box.w / 2)), 219 - box.y - box.h, true);
        }
        drawText(ctx, menuPrompt({ compact: true }), GAME.W / 2, panelY + panelH - 11, '#a390aa', 1, 'center');
        if (scroll > 0) onFrame('▲', panelX + panelW - 14, panelY - 3);
        if (scroll + visibleItems.length < items.length) onFrame('▼', panelX + panelW - 14, panelY + panelH - 3);
    }

    // Who presses what when two play. A controller belongs to player 2; without one,
    // and beside it, he has his own part of the keyboard.
    _drawDuoKeys() {
        const ctx = this.ctx;
        ctx.fillStyle = '#0a0612';
        ctx.fillRect(2, 2, GAME.W - 4, 50);
        ctx.strokeStyle = '#604030';
        ctx.strokeRect(2.5, 2.5, GAME.W - 5, 49);
        const columns = [['move', 'MOVE', 46], ['jump', 'JUMP', 87], ['shoot', 'FIRE', 123],
            ['special', 'DASH', 162], ['grenade', 'BOMB', 195], ['shield', 'SHIELD', 230]];
        const row = (y, who, colour, label) => {
            drawText(ctx, who, 8, y, colour, 1);
            for (const [action, , x] of columns) drawText(ctx, label(action), x, y, colour, 1, 'center');
        };
        for (const [, name, x] of columns) drawText(ctx, name, x, 7, '#a390aa', 1, 'center');
        const P1 = '#ffe070', P2 = '#c890ff';
        if (duoTouch()) {
            drawText(ctx, 'P1', 8, 18, P1, 1);
            drawText(ctx, 'THE TOUCH BUTTONS', 138, 18, P1, 1, 'center');
        } else row(18, 'P1', P1, a => duoPrompt(1, a));
        if (duoPad()) row(29, 'P2', P2, a => duoPrompt(2, a, { pad: true }));
        row(duoPad() ? 40 : 29, duoPad() ? 'OR' : 'P2', P2, a => duoPrompt(2, a, { pad: false }));
        if (!duoPad()) drawText(ctx, 'OR A CONTROLLER FOR PLAYER 2', GAME.W / 2, 40, '#a390aa', 1, 'center');
    }

    _bonziDiscovery() {
        return bonziDiscovery({ cleared: achievements.unlocked.has('clear_game'),
            recruited: achievements.stats.bonziDefeated, seen: achievements.stats.bonziSightings > 0,
            tagLabel: actionPrompt('tag', { compact: true }), touch: input.activeDevice === 'touch' });
    }

    _tickBonziHint() {
        if (input.isPressed('pause')) {
            this.scene = SCENE.MAIN_MENU;
            audio.sfx('select');
            return;
        }
        if (!['shoot', 'jump', 'start'].some(a => input.isPressed(a))) return;
        audio.sfx('menu');
        if (this._bonziDiscovery().phase === 'available') this._openStageSelect(26);
        else this.scene = SCENE.MAIN_MENU;
    }

    _drawBonziHint() {
        const ctx = this.ctx, clue = this._bonziDiscovery();
        ctx.fillStyle = '#0c0914';
        ctx.fillRect(0, 0, GAME.W, GAME.H);
        ctx.strokeStyle = '#604279';
        ctx.strokeRect(10.5, 8.5, GAME.W - 21, GAME.H - 17);
        drawText(ctx, 'PERSONNEL FILE / B-???', GAME.W / 2, 17, '#9985ad', 1, 'center');
        drawTextOutlined(ctx, clue.title, GAME.W / 2, 32, '#e7b8ff', '#352140', 1, 'center');
        ctx.fillStyle = '#21162e';
        ctx.fillRect(GAME.W / 2 - 30, 49, 60, 57);
        const name = 'r720_bonzi_idle';
        const img = sprites.images.get(name);
        if (img) sprites.draw(ctx, name, (GAME.W - img.width) / 2 - getFrameAnchorX(name), 102 - img.height);
        drawText(ctx, clue.phase === 'recruited' ? 'PARTNER' : 'SECRET RECRUIT', GAME.W / 2, 109, '#b396c6', 1, 'center');
        clue.lines.forEach((line, i) => drawText(ctx, line, GAME.W / 2, 125 + i * 10,
            i === 2 ? '#ffe070' : '#d3c9dc', 1, 'center'));
        ctx.fillStyle = '#54326d';
        ctx.fillRect(26, 184, GAME.W - 52, 16);
        drawText(ctx, clue.actionLabel, GAME.W / 2, 190, '#fff', 1, 'center');
        this._menuTarget(SCENE.BONZI_HINT, 26, 184, GAME.W - 52, 16, null);
        drawText(ctx, input.activeDevice === 'touch' ? menuPrompt({ compact: true })
            : `${actionPrompt('confirm', { compact: true })} SELECT / ${actionPrompt('back', { compact: true })} BACK`,
            GAME.W / 2, 206, '#aa98b6', 1, 'center');
    }

    // R211: backdrop for sub-menus (OPTIONS/ACHIEVEMENTS/SOUNDTRACK/GALLERY).
    // Selects between _drawPlay (in-game pause path) and _drawMainMenu
    // (pre-run path) based on the return target stashed at entry. Player
    // and level can be null when entered from MAIN_MENU; _drawPlay would
    // render a black canvas with no usable bg in that case.
    _drawSubMenuBackdrop() {
        if (this._menuReturnScene === SCENE.MAIN_MENU) {
            this._drawTitle();   // the painting alone: the menu's panel stuck out behind this one
        } else {
            this._drawPlay();
        }
    }

    // ============== story ==============
    _storyLines(page = this.storyPage) { return (this.hero === 'bonzi' ? BONZI.story[page]?.lines : STORY_PAGES[page]) || []; }
    get _storyLength() { return this.hero === 'bonzi' ? BONZI.story.length : STORY_PAGES.length; }
    _tickStory() {
        audio.playTrack('story');
        this.storyTimer++;
        // R513: P (pause) acts as SKIP-ALL — jump straight to stage 1.
        // Onboarding audit found 7 story pages = 7+ X presses before
        // play. Returning players know the story; this lets them skip
        // without disabling the typewriter pacing for first-time players.
        if (input.isPressed('pause')) {
            audio.sfx('select');
            this.storyPage = this._storyLength;
            this._startStage(1);
            return;
        }
        if (input.isPressed('shoot') || input.isPressed('jump') || input.isPressed('start')) {
            // If the typewriter is still revealing, first press skips to the
            // end of the page; only the second press advances. Stops players
            // who tap eagerly from blowing past pages they haven't read.
            const lines = this._storyLines();
            const totalChars = lines.reduce((a, l) => a + l.length, 0);
            const shownChars = Math.floor(this.storyTimer * 6);
            if (shownChars < totalChars) {
                audio.sfx('select');
                this.storyTimer = Math.ceil(totalChars / 6) + 1;   // snap to full reveal
                return;
            }
            audio.sfx('select');
            this.storyPage++;
            this.storyTimer = 0;
            const sound = this.hero === 'bonzi' ? BONZI.story[this.storyPage]?.sound : this.storyPage === 2 && 'carBomb';     // story_bomb
            if (sound) audio.sfx(sound);
            if (this.storyPage >= this._storyLength) {
                this._startStage(1);
            }
        }
    }
    _drawStory() {
        const ctx = this.ctx;
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, GAME.W, GAME.H);

        // Try painted scene first. All 5 pages now have painted assets; the
        // procedural fallbacks below stay as a safety net if a PNG fails to load.
        // R292: new "TOWER" slide inserted between HILL and LIST.
        const sceneKeys = ['story_fired', 'story_home', 'story_bomb', 'story_boardroom', 'story_hill', 'story_tower', 'story_list'];
        const own = this.hero === 'bonzi' ? BONZI.story[this.storyPage] : null;
        const key = own ? own.key : sceneKeys[this.storyPage];
        // While a page's painting is still downloading, show its text over black
        // rather than the crude stand-in below, which is for files that failed.
        if (key && (sprites.has(key) || !sprites.settled([key]))) {
            const lines = this._storyLines();
            const startY = GAME.H - lines.length * 10 - 22;
            // The car bomb has the most to say, so there the fire moves up instead
            // of burning behind the words. The daily banner must not cut the ticker.
            this._drawStoryPainting(key, startY, key === 'story_bomb' ? 26 : key === 'story_boardroom' && this.dailyMode ? -6 : 0, own?.view);
            this._drawDailyStoryBanner();

            // Text block at the bottom, over the dark. Typewriter reveal —
            // step 6 chars/frame so a 60-char line lands in ~10 frames (~170ms).
            // Fast enough that eager players don't notice; slow enough that
            // sitting back gives a satisfying type-out feel.
            // Cumulative chars to reveal across all lines
            const CHARS_PER_FRAME = 6;
            const totalChars = lines.reduce((a, l) => a + l.length, 0);
            const shown = Math.min(totalChars, Math.floor(this.storyTimer * CHARS_PER_FRAME));
            let budget = shown;
            for (let i = 0; i < lines.length; i++) {
                const full = lines[i];
                const take = Math.min(budget, full.length);
                const partial = full.slice(0, take);
                budget -= take;
                drawText(this.ctx, partial, GAME.W / 2, startY + i * 10, '#d8c8e0', 1, 'center');
                if (take < full.length) break;   // don't render later lines yet
            }
            // Continue hint only after the full block has rendered
            if (shown >= totalChars && this.storyTimer % 60 < 40) {
                drawText(this.ctx, goPrompt('TO CONTINUE'), GAME.W - 4, GAME.H - 8, '#a08090', 1, 'right');
            }
            // R513: SKIP hint on the left so returning players can blow
            // through the 7-page intro. Dim color so it doesn't compete
            // with the painted scene for attention.
            this._drawSkipStory();
            return;
        }

        // Asset-missing safety net — should not normally hit. If the painted PNG
        // failed to load (slow network, missing file), still show the story text
        // on a black panel so the player isn't staring at a blank screen.
        const lines = this._storyLines();
        const startY = GAME.H - lines.length * 12 - 16;
        for (let i = 0; i < lines.length; i++) {
            drawText(this.ctx, lines[i], GAME.W / 2, startY + i * 12, '#d8c8e0', 1, 'center');
        }
        drawText(this.ctx, goPrompt('TO CONTINUE'), GAME.W - 4, GAME.H - 8, DIM, 1, 'right');
        this._drawDailyStoryBanner();
    }

    // A story painting across the whole width in its own proportions. It runs on
    // under the text and fades out there. `skip` leaves out that many rows on top.
    // `view` is the part of it to show, [left, top, width] of the painting.
    _drawStoryPainting(key, textTop, skip = 0, view = null) {
        const ctx = this.ctx, img = sprites.images.get(key);
        if (!img) return;
        const part = view && { x: view[0], y: view[1], w: view[2], h: Math.min(img.height - view[1], Math.round(view[2] * 0.7)) };
        const h = Math.round((part ? part.h / part.w : img.height / img.width) * GAME.W);
        ctx.drawImage(sprites.fitted(key, GAME.W, h, part), 0, -skip);
        const from = textTop - 18, end = Math.min(textTop + 8, h - skip);
        if (this._storyFade?.at !== `${from},${end}`) {
            const dark = ctx.createLinearGradient(0, from, 0, end);
            dark.addColorStop(0, 'rgba(0,0,0,0)');
            dark.addColorStop(1, '#000');
            this._storyFade = { at: `${from},${end}`, dark };
        }
        ctx.fillStyle = this._storyFade.dark;
        ctx.fillRect(0, from, GAME.W, GAME.H - from);
    }

    // Skip label, bottom left. On a phone it is a button: tapping the words used
    // to turn one page, so newcomers sat through all seven.
    _drawSkipStory() {
        const touch = input.activeDevice === 'touch';
        drawText(this.ctx, touch ? 'SKIP STORY' : promptKey('back') + ' TO SKIP', 4, GAME.H - 8, touch ? '#a08090' : DIM, 1, 'left');
        this._menuTarget(this.scene, 0, GAME.H - 26, 100, 26, null, 'pause');
    }

    // Daily Challenge banner shown across the story intro so the player knows
    // the modifiers before stage 1. No-op outside a daily run.
    _drawDailyStoryBanner() {
        if (!this.dailyMode || !this.dailyChallenge) return;
        const ctx = this.ctx;
        const c = this.dailyChallenge;
        ctx.fillStyle = 'rgba(8,6,2,0.82)';
        ctx.fillRect(0, 2, GAME.W, 22);
        ctx.fillStyle = '#ffe070';
        ctx.fillRect(0, 2, GAME.W, 1);
        ctx.fillRect(0, 23, GAME.W, 1);
        drawTextOutlined(ctx, 'DAILY: ' + c.name, GAME.W / 2, 5, '#ffe070', '#1a0a00', 1, 'center');
        drawText(ctx, this.hero === 'bonzi' ? c.desc.replace('RANDOM WEAPON', 'LAUNCHER AT LEVEL 3') : c.desc, GAME.W / 2, 15, '#d8c8a0', 1, 'center');
    }

    // R619: Daily Challenge briefing. Two options — START (begin the run) and
    // BACK (return to the main menu). Up/Down moves; shoot/jump/start confirms;
    // pause backs out. The challenge object was set when the menu routed here.
    _tickDailyBrief() {
        const n = 2;   // START, BACK
        if (input.isPressed('up'))   { this.dailyBriefIndex = (this.dailyBriefIndex + n - 1) % n; audio.sfx('select'); }
        if (input.isPressed('down')) { this.dailyBriefIndex = (this.dailyBriefIndex + 1) % n; audio.sfx('select'); }
        if (input.isPressed('pause')) { this.scene = SCENE.MAIN_MENU; audio.sfx('select'); return; }
        if (input.isPressed('shoot') || input.isPressed('jump') || input.isPressed('start')) {
            if (this.dailyBriefIndex === 1) {
                // BACK
                audio.sfx('select');
                this.scene = SCENE.MAIN_MENU;
                return;
            }
            // START — mint the daily run exactly as the menu used to, then go
            // through the story intro (which carries the modifier banner).
            audio.sfx('menu');
            this.runId = leaderboard.newRunId();
            this.runCheckpoints = this._freshTrail();
            this._runWarped = false;
            this._leaderboardSubmitted = false;
            this._preRunBestScore = achievements.stats.bestScore || 0;
            this.dailyMode = true;
            // Re-resolve in case the player sat on the briefing past midnight.
            this.dailyChallenge = dailyChallenge.todayChallenge();
            this.storyPage = 0;
            this.storyTimer = 0;
            this._fadeTo(SCENE.STORY);
        }
    }

    // R619: render the Daily Challenge briefing — title, date, a per-modifier
    // effect list, current/best streak, an "ALREADY CLEARED TODAY" note, and
    // the START / BACK options. Drawn over the shared sub-menu backdrop.
    _drawDailyBrief() {
        const ctx = this.ctx;
        const c = this.dailyChallenge || dailyChallenge.todayChallenge();
        // Opaque scrim over the menu backdrop so the briefing reads cleanly
        // instead of colliding with the still-visible main-menu items.
        ctx.fillStyle = '#08061a';
        ctx.fillRect(0, 0, GAME.W, GAME.H);
        // Header.
        drawTextOutlined(ctx, 'DAILY CHALLENGE', GAME.W / 2, 16, '#ffe070', '#1a0a00', 1, 'center');
        // Pretty date from the YYYYMMDD day key.
        const day = c.day || dailyChallenge.todayKey();
        const pretty = `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}`;
        drawText(ctx, pretty, GAME.W / 2, 28, '#90a0c0', 1, 'center');

        // Challenge name banner.
        drawTextOutlined(ctx, c.name, GAME.W / 2, 46, '#ff80a0', '#200818', 1, 'center');

        // Modifier effect list — one line per active mod, spelled out via
        // DAILY_MOD_INFO. Falls back to the challenge tagline if a mod has no
        // mapping (so a future modifier never renders a blank row).
        const mods = c.mods || {};
        const keys = Object.keys(mods).filter(k => mods[k]);
        let y = 64;
        drawText(ctx, '- RULES -', GAME.W / 2, y, '#c0c0d0', 1, 'center'); y += 12;
        if (keys.length === 0) {
            drawText(ctx, c.desc, GAME.W / 2, y, '#d8c8a0', 1, 'center'); y += 10;
        } else {
            for (const k of keys) {
                const info = DAILY_MOD_INFO[k];
                const line = (this.hero === 'bonzi' && info?.bonzi) || (info ? info.effect : c.desc);
                drawText(ctx, line, GAME.W / 2, y, '#d8c8a0', 1, 'center');
                y += 10;
            }
        }

        // R620: tomorrow teaser — names the upcoming challenge so there's a
        // reason to come back. Sits in the gap below the rules block, dimmed so
        // it reads as a preview rather than today's active rules.
        const next = dailyChallenge.nextChallenge();
        y = Math.max(y + 8, 100);
        drawText(ctx, 'TOMORROW: ' + next.name, GAME.W / 2, y, '#6a6a82', 1, 'center');

        // Streak block.
        const s = achievements.stats;
        const streak = s.dailyStreak || 0;
        const best = s.dailyStreakBest || 0;
        y = Math.max(y + 10, 120);
        drawTextOutlined(ctx, `STREAK ${streak}   BEST ${best}`, GAME.W / 2, y,
            '#ffb060', '#1a0a14', 1, 'center');
        y += 12;
        // "Cleared today" note when the most recent clear is today's key.
        if (s.lastDailyDay && s.lastDailyDay === dailyChallenge.todayKey()) {
            drawText(ctx, 'ALREADY CLEARED TODAY', GAME.W / 2, y, '#a0ff70', 1, 'center');
        } else {
            drawText(ctx, 'NOT YET CLEARED', GAME.W / 2, y, '#80788a', 1, 'center');
        }

        // Options.
        const optY = GAME.H - 26;
        const sel = this.dailyBriefIndex || 0;
        for (let i = 0; i < 2; i++) this._menuTarget(SCENE.DAILY_BRIEF, 70, optY - 2 + i * 12, 116, 12,
            () => { this.dailyBriefIndex = i; });
        drawText(ctx, (sel === 0 ? '> ' : '  ') + 'START',
            GAME.W / 2, optY, sel === 0 ? '#fff' : '#988', 1, 'center');
        drawText(ctx, (sel === 1 ? '> ' : '  ') + 'BACK',
            GAME.W / 2, optY + 12, sel === 1 ? '#fff' : '#988', 1, 'center');
    }

    // ============== Bonzi defeat cinematic (R568m) ==============
    // 3-page sequence that fires immediately after the bonziDefeated flag
    // flips. Reuses the STORY tick/draw shape (typewriter reveal, X to
    // advance, P to skip-all) but pulls from BONZI_DEFEAT_PAGES and uses
    // dedicated `story_bonzi_realize` / `story_bonzi_teamup` backdrops.
    // What is told after P8: to Clippy who Bonzi is, to Bonzi that this was a copy.
    get _afterP8() { return this.hero === 'bonzi' ? [BONZI.copyBeaten] : BONZI_DEFEAT_PAGES; }
    _tickBonziDefeat() {
        this.storyTimer++;
        // Rain and wind in the wrecked room; there is no music here.
        if (this.storyTimer % 10 === 1) audio.sfx('stormRoom');
        if (input.isPressed('pause')) {
            // Skip-all: fast-forward to the post-cinematic state.
            audio.sfx('select');
            this._finishBonziDefeat();
            return;
        }
        if (input.isPressed('shoot') || input.isPressed('jump') || input.isPressed('start')) {
            const lines = this._afterP8[this.storyPage] || [];
            const totalChars = lines.reduce((a, l) => a + l.length, 0);
            const shownChars = Math.floor(this.storyTimer * 6);
            if (shownChars < totalChars) {
                audio.sfx('select');
                this.storyTimer = Math.ceil(totalChars / 6) + 1;
                return;
            }
            audio.sfx('select');
            this.storyPage++;
            this.storyTimer = 0;
            if (this.storyPage && this.storyPage === this._afterP8.length - 1) audio.sfx('secretFound');     // UNLOCKED: CO-OP AND BONZI
            if (this.storyPage >= this._afterP8.length) {
                this._finishBonziDefeat();
            }
        }
    }
    _finishBonziDefeat() {
        // The blasts of his defeat belong to the fight. They were still waiting, and blew the
        // new partner up on the results screen.
        this._clearBursts = [];
        // Land on the stage-clear summary screen so the player gets their
        // normal cleared-stage payoff after the cinematic. The achievement
        // unlock banner for NEW MANAGEMENT is already queued in _onStageClear.
        this.storyPage = 0;
        this.storyTimer = 0;
        this.scene = SCENE.STAGE_CLEAR;
    }
    _drawBonziDefeat() {
        const ctx = this.ctx;
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, GAME.W, GAME.H);
        // Pages 0 = realization scene; pages 1+2 = team-up scene.
        const sceneKey = this.hero === 'bonzi' ? 'card_recyclebin_2026' : this.storyPage === 0 ? 'story_bonzi_realize' : 'story_bonzi_teamup';
        // Dialog block with the same 6-char-per-frame typewriter as STORY
        const lines = this._afterP8[this.storyPage] || [];
        const startY = GAME.H - lines.length * 10 - 22;
        this._drawStoryPainting(sceneKey, startY);
        const totalChars = lines.reduce((a, l) => a + l.length, 0);
        const shown = Math.min(totalChars, Math.floor(this.storyTimer * 6));
        let budget = shown;
        for (let i = 0; i < lines.length; i++) {
            const full = lines[i];
            const take = Math.min(budget, full.length);
            const partial = full.slice(0, take);
            budget -= take;
            // Final page uses a brighter unlocked-feel color
            const color = this.storyPage === this._afterP8.length - 1 ? '#ffe070' : '#d8c8e0';
            drawText(this.ctx, partial, GAME.W / 2, startY + i * 10, color, 1, 'center');
            if (take < full.length) break;
        }
        if (shown >= totalChars && this.storyTimer % 60 < 40) {
            drawText(this.ctx, goPrompt('TO CONTINUE'), GAME.W - 4, GAME.H - 8, '#a08090', 1, 'right');
        }
        this._drawSkipStory();
    }

    // ============== stage intro ==============
    _tickStageIntro() {
        this.storyTimer++;
        // Audio cues match the visual slide-ins so the cinematic isn't silent:
        // tick 12 = STAGE number lands, tick 24 = stage name slides in. Both
        // small UI clicks so they don't fight the gameplay-track swap below.
        if (this.storyTimer === 12) audio.sfx('select');
        if (this.storyTimer === 24) audio.sfx('menu');
        // A press while the art is still coming counts: go as soon as it lands.
        if (this.storyTimer > 90 || input.isPressed('shoot') || input.isPressed('jump') || input.isPressed('start')) this._introGo = true;
        this._artWaitT++;
        if (this._introGo && this.transition === 0 && this._stageArtReady()) {
            this._fetchAhead();
            audio.sfx('select');
            audio.playTrack(STAGES[this.currentStage].music);
            // R386: route by ENGINE MODE, not the one-shot pending flags.
            // The flags flip false on first consumption but _tickStageIntro
            // keeps firing every frame until the fade completes (~30
            // frames). If the storyTimer>90 gate trips a second time
            // before the fade lands, the OLD code fell through to
            // SCENE.READY → SCENE.PLAY → black canvas (beat/FPS stages
            // have no Level). Use the persistent _beatMode/_fpsMode
            // booleans instead so re-entry routes to the correct play scene.
            if (this._beatMode) {
                this._beatPendingPlay = false;
                this._fadeTo(SCENE.BEAT_PLAY);
                return;
            }
            if (this._fpsMode) {
                this._fpsPendingPlay = false;
                this._fadeTo(SCENE.FPS_PLAY);
                return;
            }
            if (this._doomMode) {
                this._doomPendingPlay = false;
                this._fadeTo(SCENE.DOOM_PLAY);
                return;
            }
            if (this._turretMode) {
                this._turretPendingPlay = false;
                this._fadeTo(SCENE.TURRET_PLAY);
                return;
            }
            // R209 — Milos #2: gate PLAY behind READY card unless the
            // player has flipped showReady off. Veterans skip straight
            // into the stage; new players see the keymap first.
            const next = options.get('showReady') ? SCENE.READY : SCENE.PLAY;
            this._fadeTo(next);
        }
    }

    // R209 — pre-level READY card. Holds the player on a keymap screen
    // until they press SHOOT / JUMP / START to launch. A small toggle
    // at the bottom flips options.showReady so veterans can skip this
    // permanently after seeing it once.
    //
    // R211 audit fix — uses its own _readyTimer instead of piggybacking
    // on storyTimer. The previous version reset storyTimer = 0 inside
    // _tickStageIntro before _fadeTo(SCENE.READY), but the 30-frame
    // fade-out kept ticking STAGE_INTRO (incrementing storyTimer back
    // to ~30) before the scene actually flipped. READY then entered
    // with storyTimer past the 18-frame breath threshold, and a held
    // shoot/jump from STAGE_INTRO could punch through on the first
    // READY input frame — exactly the case the breath was meant to
    // prevent. The dedicated timer is reset on entry below.
    _tickReady() {
        // Detect first tick on this scene and zero the timer. Cheap
        // sentinel — _readyTimer is set to -1 when we leave the scene
        // (or never visited), so the very first tick lands here.
        if (this._readyTimer === undefined || this._readyTimer < 0) {
            this._readyTimer = 0;
        }
        this._readyTimer++;
        // Toggle the don't-show-again flag with the special key (C) so
        // it doesn't conflict with the launch keys.
        if (input.isPressed('special')) {
            const cur = !!options.get('showReady');
            options.set('showReady', !cur);
            audio.sfx('select');
        }
        // Any of the typical "go" inputs launches the stage. Give the
        // card a minimum 18-frame breath so a held key from STAGE_INTRO
        // doesn't immediately skip past it.
        if (this._readyTimer > 18 &&
            (input.isPressed('shoot') || input.isPressed('jump') || input.isPressed('start'))) {
            audio.sfx('menu');
            this._readyTimer = -1; // arm sentinel for next entry
            this._fadeTo(SCENE.PLAY);
        }
    }

    _drawReady() {
        const ctx = this.ctx;
        const stg = STAGES[this.currentStage];
        // R211: draw uses the dedicated _readyTimer that the tick owns.
        // Stays in sync with the entry-on-first-frame reset so the
        // pulses/animations don't sprint ahead during the fade-in.
        const t = Math.max(0, this._readyTimer || 0);

        // Dark background with thin scanline shading — reuses the same
        // palette as the pause menu so it reads as a "system" screen.
        ctx.fillStyle = '#06040c';
        ctx.fillRect(0, 0, GAME.W, GAME.H);

        // Framed panel
        const panelX = 24, panelY = 20, panelW = GAME.W - 48, panelH = GAME.H - 40;
        ctx.fillStyle = '#0a0612';
        ctx.fillRect(panelX, panelY, panelW, panelH);
        ctx.fillStyle = '#604030';
        ctx.fillRect(panelX, panelY, panelW, 1);
        ctx.fillRect(panelX, panelY + panelH - 1, panelW, 1);
        ctx.fillRect(panelX, panelY, 1, panelH);
        ctx.fillRect(panelX + panelW - 1, panelY, 1, panelH);

        // Header — pulsing "READY?" to read as an action prompt
        const pulse = 0.7 + 0.3 * Math.sin(t * 0.18);
        ctx.globalAlpha = pulse;
        drawTextOutlined(ctx, 'READY?', GAME.W / 2, panelY + 8, '#ffe070', '#a82020', 2, 'center');
        ctx.globalAlpha = 1;

        // Stage context — so the player knows which stage they're about to start
        if (stg) {
            drawText(ctx, stg.displayId + ' / ' + stg.name,
                     GAME.W / 2, panelY + 28, '#80a0c0', 1, 'center');
        }

        // One row per action keeps long remapped keys and controller button
        // names apart. The same effective bindings drive the cabinet guide.
        const move = input.activeDevice === 'keyboard'
            ? ['up', 'left', 'down', 'right'].map(promptKey).join('/') : promptKey('move');
        const rows = [
            ['MOVE', move], ['FIRE', promptKey('shoot')], ['JUMP', promptKey('jump')],
            ['SPECIAL', promptKey('special')], ['GRENADE', promptKey('grenade')],
            ['SHIELD', promptKey('shield')], ['SWAP', promptKey('cycle')],
            ['AIM LOCK', promptKey('aimlock')], ['CHARGE MG', promptKey('down') + ' + ' + promptKey('shoot')],
        ];
        if (this.hero === 'bonzi') {
            const key = actionPrompt('grenade', { compact: true, scene: 'apePlay' });
            rows.splice(4, 5, ['SCREAM: STUN', key], ['POPUP STORM', 'HOLD ' + key], ['LOCK ON', promptKey('shoot') + ' + ' + key],
                ['SHIELD', promptKey('shield')], ['AIM LOCK', promptKey('aimlock')]);
        }
        if (this.coopMode && this.duoMode) {
            // One column for each. The last three are Clippy's alone.
            const actions = ['move', 'shoot', 'jump', 'special', 'grenade', 'shield', 'cycle', 'aimlock'];
            const right = panelX + panelW - 14;
            drawText(ctx, 'P1', right - 62, 59, '#a890b0', 1, 'right');
            drawText(ctx, 'P2', right, 59, '#a890b0', 1, 'right');
            rows.forEach(([label], i) => {
                const y = 70 + i * 11, a = actions[i];
                drawText(ctx, label, panelX + 14, y, '#a890b0', 1);
                drawText(ctx, a ? duoPrompt(1, a) : duoPrompt(1, 'down') + '+' + duoPrompt(1, 'shoot'), right - 62, y, '#ffe070', 1, 'right');
                drawText(ctx, i < 6 ? duoPrompt(2, a) : '-', right, y, '#c890ff', 1, 'right');
            });
        } else rows.forEach(([label, value], i) => {
            drawText(ctx, label, panelX + 14, 62 + i * 12, '#a890b0', 1);
            drawText(ctx, value, panelX + panelW - 14, 62 + i * 12, '#ffe070', 1, 'right');
        });
        if (t > 18) {
            const checked = !options.get('showReady');
            const y = 176;
            ctx.fillStyle = checked ? '#7bd8c0' : '#263541';
            ctx.fillRect(panelX + 14, y, 7, 7);
            drawText(ctx, checked ? 'SKIP READY: ON' : 'SKIP READY: OFF', panelX + 26, y, '#c0a0d0', 1);
            drawText(ctx, input.activeDevice === 'touch' ? 'TAP' : promptKey('special'), panelX + panelW - 14, y, '#ffe070', 1, 'right');
            this._menuTarget(SCENE.READY, panelX + 10, y - 3, panelW - 20, 13, null, 'special');
        }
        ctx.globalAlpha = options.get('reducedMotion') ? 1 : 0.75 + 0.25 * Math.sin(t * 0.12);
        drawText(ctx, promptKey('confirm') + ' TO START',
            GAME.W / 2, 192, '#ffe070', 1, 'center');
        ctx.globalAlpha = 1;
    }
    _drawStageIntro() {
        const ctx = this.ctx;
        const stg = STAGES[this.currentStage];
        const t = this.storyTimer;
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, GAME.W, GAME.H);

        // R272: painted backdrop. R729: every stage has a painting, so every stage
        // shows it: its own card, unless STAGES[n].introBgKey names another. The
        // words stand in the dark at its top, clear of everybody in it.
        const introKey = stg?.introBgKey || STAGE_CARD_KEYS[this.currentStage];
        const img = introKey && sprites.images.get(introKey);
        if (!img) this._introArtAt = Infinity;
        else {
            if (!(this._introArtAt <= t)) this._introArtAt = t;   // fades in from when it is here
            const part = viewFor(this.hero, introKey, GAME.W, 144);
            const [y = 40, x, size] = part ? [] : INTRO_VIEW[this.currentStage] || [];
            const scale = size || Math.max(GAME.W / img.width, GAME.H / img.height);
            const dw = Math.round(img.width * scale), dh = Math.round(img.height * scale);
            ctx.globalAlpha = Math.min(1, (t - this._introArtAt) / 30);
            if (part) ctx.drawImage(sprites.fitted(introKey, GAME.W, 144, part), 0, y);
            else ctx.drawImage(sprites.fitted(introKey, dw, dh), x ?? ((GAME.W - dw) >> 1), y);
            ctx.globalAlpha = 1;
            if (!this._introShade) {
                this._introShade = ctx.createLinearGradient(0, 36, 0, 128);
                this._introShade.addColorStop(0, 'rgba(0,0,0,0.9)');
                this._introShade.addColorStop(0.55, 'rgba(0,0,0,0.6)');
                this._introShade.addColorStop(1, 'rgba(0,0,0,0.12)');
            }
            ctx.fillStyle = this._introShade;
            ctx.fillRect(0, 0, GAME.W, GAME.H);
        }

        // Cinematic letterbox bars that slide in.
        const barH = Math.min(40, t * 1.6);
        ctx.fillStyle = '#1a0a20';
        ctx.fillRect(0, 0, GAME.W, barH);
        ctx.fillRect(0, GAME.H - barH, GAME.W, barH);
        ctx.fillStyle = '#3a2a4a';
        if (barH > 1) {
            ctx.fillRect(0, barH - 1, GAME.W, 1);
            ctx.fillRect(0, GAME.H - barH, GAME.W, 1);
        }

        // STAGE number slides in from left at t > 12
        if (t > 12) {
            const k = Math.min(1, (t - 12) / 18);
            const eased = 1 - Math.pow(1 - k, 3);
            const numX = -50 + (GAME.W / 2 + 50) * eased;
            drawText(ctx, 'STAGE ' + stg.displayId, numX, 49, '#ffe070', 1, 'center');
        }
        // Stage NAME slides in from right at t > 24. Drop to size=1 for
        // long names that would overflow 256px at size=2.
        if (t > 24) {
            const k = Math.min(1, (t - 24) / 22);
            const eased = 1 - Math.pow(1 - k, 3);
            // size=2 is 12px per char, so names over 20 chars overflow 256px.
            const nameSize = stg.name.length > 20 ? 1 : 2;
            const charW = nameSize === 1 ? 6 : 12;
            const textW = stg.name.length * charW;
            // Slide from flush-right (text touching right viewport edge) to
            // canvas center. Keeps the slide entirely on-screen so the text
            // doesn't clip past the right edge during the animation.
            const startX = GAME.W - textW / 2 - 2;
            const endX = GAME.W / 2;
            const nameX = startX - (startX - endX) * eased;
            drawTextOutlined(ctx, stg.name, nameX, 62, '#ff5050', '#1a0000', nameSize, 'center');
        }
        // Tagline fades in at t > 48
        if (t > 48) {
            const k = Math.min(1, (t - 48) / 24);
            ctx.globalAlpha = k;
            drawTextOutlined(ctx, stg.tagline, GAME.W / 2, 85, '#e0ccea', '#12041c', 1, 'center');
            ctx.globalAlpha = 1;
        }
        if (!this._stageArtReady()) {
            // Only on a first visit or a slow line. Say what is happening.
            if (t > 30) {
                const done = sprites.progress(this._stageArt);
                drawText(ctx, 'LOADING ' + Math.floor(done * 100) + '%', GAME.W / 2, GAME.H - 24, '#c0a0d0', 1, 'center');
                ctx.fillStyle = '#3a2a4a';
                ctx.fillRect(GAME.W / 2 - 40, GAME.H - 13, 80, 2);
                ctx.fillStyle = '#ff5050';
                ctx.fillRect(GAME.W / 2 - 40, GAME.H - 13, Math.round(80 * done), 2);
            }
        } else if (t > 70 && (t % 60) < 40) {
            // Prompt only after the full reveal finishes
            drawTextOutlined(ctx, goPrompt('TO START'), GAME.W / 2, GAME.H - 22, '#fff', '#a82020', 1, 'center');
        }
    }

    // R300: unlock toast queue — small banner that floats in from the right
    // for ~240 frames whenever the player unlocks something significant
    // (secret stage, konami, post-game modes). Drawn on title + stage-select.
    _pushUnlockToast(title, subtitle) {
        if (!this._unlockToasts) this._unlockToasts = [];
        this._unlockToasts.push({ title, subtitle, age: 0, life: 240 });
    }
    _tickUnlockToasts() {
        if (!this._unlockToasts) return;
        if (this._unlockToasts[0]) this._unlockToasts[0].age++;   // the rest wait their turn
        this._unlockToasts = this._unlockToasts.filter(t => t.age < t.life);
    }
    _drawUnlockToasts(y = 4) {
        if (!this._unlockToasts || this._unlockToasts.length === 0) return;
        const ctx = this.ctx;
        const t = this._unlockToasts[0];
        // Slide in from the right for the first 20f, hold, fade out last 40f.
        const slideIn = Math.min(1, t.age / 20);
        const slideEased = 1 - Math.pow(1 - slideIn, 3);
        const fadeOut = t.age > t.life - 40 ? (t.life - t.age) / 40 : 1;
        const alpha = Math.max(0, fadeOut);
        const panelW = 200, panelH = 28;
        const x = GAME.W - panelW * slideEased - 4;
        ctx.globalAlpha = alpha;
        ctx.fillStyle = '#1a0a08';
        ctx.fillRect(x, y, panelW, panelH);
        ctx.fillStyle = '#ffe070';
        ctx.fillRect(x, y, panelW, 1);
        ctx.fillRect(x, y + panelH - 1, panelW, 1);
        ctx.fillRect(x, y, 1, panelH);
        ctx.fillRect(x + panelW - 1, y, 1, panelH);
        drawText(ctx, t.title, x + 6, y + 4, '#ffe070', 1, 'left');
        drawText(ctx, t.subtitle,    x + 6, y + 16, '#c0a0d0', 1, 'left');
        ctx.globalAlpha = 1;
    }

    // R421/R422: kick a colored full-screen wash for `frames` frames at peak
    // alpha `alpha`. Linearly fades from peak → 0 over the lifetime. Use for
    // weapon pickups (weapon color), grenade pop (white), boss kill (warm
    // orange), etc. Multiple calls within the same frame OR before previous
    // expired: longer-lived + higher-alpha wins.
    triggerScreenFlash(frames = 8, color = '#ffffff', alpha = 0.5) {
        // R667: reduced-motion suppresses full-screen color washes — they're
        // the closest thing the game has to a strobe. Slow-mo (R648) and
        // shake (camera.shakeScale) were already gated; this was the gap.
        if (options.get('reducedMotion')) return;
        if (frames > this._flashFrames || alpha > this._flashAlphaPeak) {
            this._flashFrames = Math.max(this._flashFrames, frames);
            this._flashTotal = Math.max(this._flashTotal, frames);
            this._flashColor = color;
            this._flashAlphaPeak = Math.max(this._flashAlphaPeak, alpha);
        }
    }

    // R421/R422: screen-flash overlay — colored full-screen wash that
    // fades from peak alpha → 0 across its lifetime. The first-person stages
    // trigger it too, so it is also drawn over them.
    _drawScreenFlash() {
        if (!(this._flashFrames > 0)) return;
        const ctx = this.ctx;
        const t = this._flashFrames / Math.max(1, this._flashTotal);
        ctx.save();
        ctx.globalAlpha = Math.max(0, Math.min(1, this._flashAlphaPeak * t));
        ctx.fillStyle = this._flashColor;
        ctx.fillRect(0, 0, GAME.W, GAME.H);
        ctx.restore();
        this._flashFrames--;
        if (this._flashFrames === 0) { this._flashTotal = 0; this._flashAlphaPeak = 0; }
    }

    // ============== play ==============
    triggerSlowMo(frames = 30) {
        // R648: reduced-motion suppresses all slow-motion / time-dilation.
        if (options.get('reducedMotion')) return;
        this.slowMoFrames = Math.max(this.slowMoFrames || 0, frames);
        // R322: remember the original total so the ramped tick can
        // compute "how deep into the slow-mo we are" for the speed envelope.
        this.slowMoTotal = Math.max(this.slowMoTotal || 0, frames);
    }
    // Top-level play tick. Drives the per-frame world update, then runs
    // post-update telemetry + state-machine gates. Each phase is a small
    // helper so this method reads as a timeline.
    _tickPlay() {
        // Defensive: same guard as _drawPlay — if scene rolled into PLAY
        // before a stage was loaded, bail rather than throwing through every
        // sub-tick. Caller's next _startStage will populate level + player.
        if (!this.level || !this.player) return;
        if (this._tickPlayHandlePause()) return;
        // R568 co-op slice 1: tag-swap check. Fires when tag-cooldown
        // is 0 and player presses T (or gamepad-2 START).
        this._tryTagSwap();
        // R568f (slice 6): SYNCED HEARTBEAT tracker — latch when both players
        // are at 1 HP simultaneously, clear-survive flag if both still alive
        // 90 frames later.
        this._tickCoopSyncedHeartbeat();
        if (this.trainingMode) this._tickPlayTrainingUpkeep();
        const slowMoSkipEnemies = this._tickPlayAdvanceSlowMo();
        const snap = this._tickPlayCaptureSnapshot();
        // R568m: tick the pending BANANA BARRAGE attack (scheduled by
        // _scheduleBananaBarrage when Bonzi tags in). Fires inside the
        // swap animation window so the bullets visibly leave his hands.
        // After the snapshot, so the kills of its stomp reach the stage card.
        this._tickBananaBarrage();
        this._tickPlayUpdateWorld(slowMoSkipEnemies);
        this._tickPlayWatchdog();
        this._tickPlayHandleHeartbeat();
        if (!this._announcing()) achievements.tickBanner();
        this._tickPlayAdvanceBossEntrance();
        this._tickPlayTrackTelemetry(snap);
        this._tickPlayHandleBossPhase();
        // R609: Endless / Survival owns its own enemy lifecycle — no boss
        // trigger, no exit, no stage-clear gate. Drive the wave manager, then
        // only the death handler runs (death ends the run).
        if (this.endlessMode) {
            this._tickEndlessWaves();
            this._tickPlayHandleDeath();
            this.weaponGuidance.update(this._weaponGuideContext());
            return;
        }
        if (this._tickPlayHandleBossTriggers()) return;
        // If a boss trigger just routed us into the BOSS_INTRO cinematic,
        // bail before the stage-clear gate runs — bossSpawned is now true
        // but the actual boss enemy doesn't exist yet, which would
        // mis-trigger _tickPlayHandleStageClear and end the stage.
        if (this.scene !== SCENE.PLAY) return;
        this._tickPlayCaptureCheckpoint();
        this._tickPlayHandleStageClear();
        // Leaving a stage can end the run and drop the player object. Nothing
        // below may run on a stage that is already over.
        if (this.scene !== SCENE.PLAY) return;
        this._tickPlayHandleDeath();
        const sighting = this.bonziSightings.update(this._bonziSightingContext());
        if (sighting?.type === 'appeared') {
            achievements.stats.bonziSightings = Math.min(999, (achievements.stats.bonziSightings || 0) + 1);
            achievements._save();
            audio.sfxFrom('gorillaChuckle', sighting.x);
        } else if (sighting?.type === 'landed') audio.sfxFrom('gorillaLand', sighting.x, 0.5);
        // Boss triggers, death, clears and cameos must settle before a tip
        // can be marked learned; otherwise it could be hidden before draw.
        this.weaponGuidance.update(this._weaponGuideContext());
    }

    _noteWeaponPickup(player, weapon) {
        const context = this._weaponGuideContext();
        if (context.enabled && context.scene === SCENE.PLAY && player === this.player)
            this.weaponGuidance.pickup(player, weapon);
    }

    _weaponGuideContext() {
        const player = this.player;
        const enabled = !this.trainingMode && !this.bossPractice?.active
            && !this.dailyMode && !this.timeTrialMode && !this.bossRushMode && !this.duoMode;
        const bossActive = this.boss?.alive || this.enemies?.activeMiniBoss()?.alive
            || this._bossEntrance || this._bossIntro;
        const cx = player ? player.x + player.w / 2 : 0;
        const cy = player ? player.y + player.h / 2 : 0;
        const nearbyEnemy = this.enemies?.enemies.some(e => e.alive
            && Math.abs(e.x + e.w / 2 - cx) < 96 && Math.abs(e.y + e.h / 2 - cy) < 64);
        const nearbyShot = this.enemies?.bullets.some(b => b.life > 0
            && Math.hypot(b.x - cx, b.y - cy) < 96);
        return { scene: this.scene, player, enabled, top: this.coopMode ? 58 : 40,
            safe: !!player && player.onGround && player.hp > 1 && player.iFrames <= 0
                && player.state !== 'hurt' && player.state !== 'die'
                && player.y - (this.camera?.viewY || 0) > 132
                && !this.transition && !this._clearScheduled && !this._swapAnimT
                && !bossActive && !nearbyEnemy && !nearbyShot
                && !achievements.activeBanner() && !this.bonziSightings.active
                && !(this._endless?.bannerT > 0) };
    }

    _bonziSightingContext() {
        const pausedWorld = this._pauseReturnScene === SCENE.PLAY && (this.scene === SCENE.PAUSE
            || ([SCENE.OPTIONS, SCENE.CONTROLS, SCENE.ACHIEVEMENTS, SCENE.GALLERY, SCENE.SOUNDTRACK].includes(this.scene)
                && this._menuReturnScene !== SCENE.MAIN_MENU));
        return { enabled: (this.scene === SCENE.PLAY || pausedWorld) && !this.bossRushMode && !this.timeTrialMode
                && !this.bossPractice?.active && !this._clearScheduled && !this._bossEntrance,
            player: this.player, camera: this.camera, level: this.level, currentStage: this.currentStage,
            enemies: this.enemies?.enemies,
            bossActive: !!(this.boss?.alive || this._bossIntro || this.enemies?.activeMiniBoss()?.alive),
            paused: pausedWorld, training: this.trainingMode, daily: this.dailyMode,
            endless: this.endlessMode, coop: this.coopMode, unlocked: !!achievements.stats.bonziDefeated,
            reducedMotion: !!options.get('reducedMotion') };
    }

    // R684: single Mega Man-style mid-stage checkpoint. The first time the
    // player stands on solid ground past 50% of the level's width, stash
    // that spot; _respawn uses it instead of playerStart so a late death
    // costs the back half of the stage, not the whole thing. One per stage
    // (reset in _startStage), grounded-only so a mid-air 50% crossing over
    // a pit can't bank an unsafe spot, and endless mode never reaches this
    // call so arenas are unaffected. Boss deaths respawn here too — the
    // spawn triggers are latched (bossSpawned/miniBossSpawned), so walking
    // back through them can't re-fire the intro.
    _tickPlayCaptureCheckpoint() {
        if (this._checkpoint || !this.player || !this.level) return;
        // R699: in duo, EITHER live player can bank the checkpoint — with P1
        // down it used to be uncapturable, so P1's death near the exit cost
        // the whole stage. Countdown-down partners (_duoDownT != null) are
        // excluded: their frozen position isn't somewhere anyone stood safely.
        const candidates = this._duoLive()
            ? [this.player, this.players[1]].filter(pl => pl._duoDownT == null)
            : [this.player];
        const lvl = this.level;
        for (const p of candidates) {
            if (!p.onGround || p.isDead()) continue;
            if (p.x < lvl.width * 0.5) continue;
            // R685: bank only on STATIC, harmless ground. onGround is also true
            // on a lift car or a crumble tile, both of which can vanish after
            // capture — the banked spot then respawns the player mid-air over
            // the shaft the tile used to bridge. A hazard at the feet would
            // respawn them straight into damage. Skipping is free: capture
            // stays armed and banks on the next safe grounded tick.
            const footY = p.y + p.h + 2;
            if (!lvl.isStaticGround(p.x + 1, footY) ||
                !lvl.isStaticGround(p.x + p.w - 1, footY)) continue;
            if (lvl.isHazard(p.x + 1, footY) || lvl.isHazard(p.x + p.w - 1, footY) ||
                lvl.isHazard(p.x + 1, p.y + p.h - 1) ||
                lvl.isHazard(p.x + p.w - 1, p.y + p.h - 1)) continue;
            this._checkpoint = { x: p.x, y: p.y };
            particles.floatingText(p.x + p.w / 2, p.textY(), 'CHECKPOINT', '#7cf49a', 60, -0.5, 1);
            audio.sfx?.('unlock');
            return;
        }
    }

    // R568+R568b co-op tag-swap helper. Three trigger paths:
    //   1. Normal: voluntary tag, cooldown must be 0
    //   2. Panic tag (R568b): partner is at HP ≤ 1, instant swap regardless
    //      of cooldown, but cooldown resets to 8s afterwards (vs normal 5s)
    //      to discourage spam
    //   3. Forced (R568b): active character dies, immediate swap to the
    //      inactive slot — handled via _maybeForceTagOnDeath, not here
    //
    // The swap fires an animation (R568b): 30f outgoing salute/fade + 60f
    // incoming drop-in. During the 90-frame window, input to the active
    // character is gated (player.update skips when game._swapAnimT > 0).
    // R698: true when duo (simultaneous 2-player) is actually running this
    // stage. Endless IS platformer-engined, so duo runs there too (R701).
    // Both slots must be populated.
    // R707-R709: beat-em-up, turret and FPS engines now run true duo
    // (engine-owned players arrays). Doom drives a single player; the second
    // one calls Bonzi in there (_tickDoomPartner).
    _duoLive() {
        if (this._beatMode) {
            return this.coopMode && this.duoMode &&
                !!(this._beatEmUp && this._beatEmUp.duo && this._beatEmUp.players?.[1]);
        }
        if (this._turretMode) {
            return this.coopMode && this.duoMode &&
                !!(this._turretArena && this._turretArena.duo &&
                   this._turretArena.players?.[1]);
        }
        if (this._fpsMode) {
            return this.coopMode && this.duoMode &&
                !!(this._fpsArena && this._fpsArena.duo &&
                   this._fpsArena.players?.[1]);
        }
        return this.coopMode && this.duoMode &&
            !this._doomMode &&
            !!this.players[0] && !!this.players[1];
    }

    _tryTagSwap() {
        if (this.tagCooldownT > 0) this.tagCooldownT--;
        if (this._swapAnimT > 0) this._tickSwapAnim();
        if (!this.coopMode) return;
        // R698: duo mode replaces tag-swap — both players are already on
        // screen, there is nobody to swap in.
        if (this._duoLive()) return;
        if (!this.players[0] || !this.players[1]) return;
        // R568b: panic-flash ticks whenever active player is low HP
        const active = this.players[this.activePlayerIdx];
        if (active && active.hp <= 2 && active.hp > 0) {
            this._swapPanicFlash = (this._swapPanicFlash + 1) % 60;
        } else {
            this._swapPanicFlash = 0;
        }
        if (!input.isPressed('tag')) return;
        // Block during an in-flight swap animation
        if (this._swapAnimT > 0) return;
        // Tagging in a body cost a life and changed nothing; tagging out while
        // dying skipped the death. A dying fighter is relieved without asking.
        if (this.players.some(p => this._isDown(p))) return;
        // R568b: panic-tag override — if active char is ≤ 1 HP, allow the
        // swap even with cooldown active. Penalty: cooldown becomes 8s.
        const isPanic = active && active.hp <= 1 && this.tagCooldownT > 0;
        if (this.tagCooldownT > 0 && !isPanic) return;
        this._beginTagSwap(isPanic);
    }

    // TAG: who has fallen is back in the next stage. ENDLESS and BOSS RUSH have none, so there
    // it is the next wave or boss. He stayed away for the rest of the run, whatever lives were
    // left, and T did nothing.
    _reviveMate() {
        const mate = this.coopMode && !this.duoMode ? this.players[1 - this.activePlayerIdx] : null;
        if (!this._isDown(mate)) return;
        mate.resetForStage();
        mate.state = 'idle';
    }

    // Dead until the next stage. A fall kills without touching hp, so hp alone
    // took a body at the bottom of a pit for a partner ready to step in.
    _isDown(p) {
        return !!p && (p.hp <= 0 || p.state === 'die');
    }

    // The run has one score, carried by whoever is this.player. Move over what
    // the other fighter has earned, so neither a tag nor a duo partner loses it.
    _poolTotals(from, to) {
        for (const key of ['score', 'bossKills', 'tagsFound', 'pounceKills', 'shotsFired']) {
            to[key] = (to[key] || 0) + (from[key] || 0);
            from[key] = 0;
        }
        to.maxCombo = Math.max(to.maxCombo, from.maxCombo);
        // The co-op trophies count each fighter's kills from a baseline. Shift
        // both baselines by the same amount and their own tallies stay put.
        const base = this.coopStageStats?._killBaseline;
        if (base) {
            base[this.players.indexOf(from)] -= from.kills;
            base[this.players.indexOf(to)] += from.kills;
        }
        to.kills += from.kills;
        from.kills = 0;
    }

    // Two players in the first-person stages: Bonzi is called in instead of swapped in
    // (doom_partner.js). TAG: the tag button. DUO: player 2's fire button, also held.
    _tickDoomPartner() {
        const bonzi = this._doomEngine?.partner;
        if (!this.coopMode || !bonzi) return;
        if (this.tagCooldownT > 0) this.tagCooldownT--;
        const pressed = this.duoMode ? input2.isPressed('shoot') || input2.isPressed('special') : input.isPressed('tag');
        if (this.tagCooldownT > 0 || bonzi.here || !(pressed || this.duoMode && input2.isHeld('shoot'))) return;
        if (bonzi.call()) {
            this.tagCooldownT = this.duoMode ? 120 : this.TAG_COOLDOWN_FRAMES;
            if (this.coopStageStats) this.coopStageStats.tagSwapsThisStage++;
        } else if (pressed && this._doomEngine._introT <= 0) this._doomEngine._toast('NOBODY IN SIGHT');
    }

    // What the first-person stages tell the players about him; null when playing alone.
    doomPartnerPrompt() {
        if (!this.coopMode) return null;
        const pad = this.duoMode && input.gamepadIndex != null;
        const key = !this.duoMode ? actionPrompt('tag', { compact: true })
            : `P2 ${pad ? actionPrompt('shoot', { device: 'gamepad', compact: true }) : 'G'}`;
        return { key, how: `${key} CALLS BONZI`, seconds: Math.ceil(this.tagCooldownT / 60) };
    }

    // R568b: kick off the swap sequence — outgoing salutes, incoming
    // drops in. Position transfer happens at the MIDPOINT (frame 45) so
    // the outgoing animation plays at the original spot before the
    // incoming character takes over the slot.
    _beginTagSwap(isPanic = false) {
        const otherIdx = 1 - this.activePlayerIdx;
        const outgoing = this.players[this.activePlayerIdx];
        const incoming = this.players[otherIdx];
        if (!outgoing || !incoming) return;
        this._swapOutPlayer = outgoing;
        this._swapAnimT = 90;
        this._swapAnimPhase = 'out';
        // Transfer position immediately — incoming will be drawn at the
        // same spot, but offset upward during the drop-in animation.
        incoming.takePlaceOf(outgoing);
        // The collected key belongs to this stage, including after a tag.
        incoming.hasExitKey = incoming.hasExitKey || outgoing.hasExitKey;
        this._poolTotals(outgoing, incoming);
        // Reset incoming's velocity so they don't inherit outgoing's
        // momentum from the moment of tag.
        incoming.vx = 0;
        incoming.vy = 0;
        incoming._droppingIn = true;        // see _tickSwapAnim: heard when he lands in the picture
        // R568b: incoming gets brief i-frames during the drop-in to
        // prevent insta-death if landing on a bullet or hazard.
        incoming.iFrames = Math.max(incoming.iFrames, 60);
        // Atomic active-slot switch — this.player now points at incoming.
        // The visual still shows outgoing during the 'out' phase via
        // _swapOutPlayer; once 'out' completes, _swapOutPlayer clears.
        this.activePlayerIdx = otherIdx;
        this.player = incoming;
        // What the outgoing fighter set alight is still burning. He has left the
        // field, so the stage card would miss his kill. Pass the fire on too.
        for (const e of this.enemies.enemies) if (e._burnBy === outgoing) e._burnBy = incoming;
        // So does what he has shot, thrown and stuck on. Only the shots of the one on the field
        // move: his hung in the air until he came back.
        for (const list of ['bullets', 'thrownGrenades', '_popups']) (incoming[list] ||= []).push(...(outgoing[list] || []).splice(0));
        // He lets go of ledge and line, or he would be back there when he returns.
        outgoing._grappleAnchor = outgoing._grapplePhase = outgoing._ledgeAnchor = null;
        outgoing.slideTimer = outgoing.rollTimer = outgoing.dashAtkTimer = outgoing.backdashTimer = 0;
        if (!this._isDown(outgoing)) outgoing.state = 'idle';
        // R568b: panic tag costs 8s cooldown vs normal 5s
        this.tagCooldownT = isPanic ? 480 : this.TAG_COOLDOWN_FRAMES;
        // R568f (slice 6): record the tag for co-op stats.
        if (this.coopStageStats) {
            // PERFECT HANDOFF: tags in a row where the fighter leaving had
            // landed a hit. An empty shift or a death starts the count again.
            const css = this.coopStageStats;
            css.handoffChainCurrent = css.landedHit && !this._isDown(outgoing) ? css.handoffChainCurrent + 1 : 0;
            css.handoffChainBest = Math.max(css.handoffChainBest, css.handoffChainCurrent);
            css.landedHit = false;
            this.coopStageStats.tagSwapsThisStage++;
            if (this.bossSpawned && this.boss && this.boss.alive) {
                this.coopStageStats.tagSwapsThisBossFight++;
            }
        }
        // R568m: per-character tag-in voice + signature attack.
        if (incoming.character === 'bonzi') {
            audio.sfx?.('bonziTagIn');     // Bonzi laugh/whoop
            this._scheduleBananaBarrage(incoming);
        } else {
            audio.sfx?.('clippyTagIn');    // Clippy "let's go" beep
        }
    }

    // R618: BANANA BARRAGE tiers. Bonzi's tag-in attack grows as the player
    // logs co-op stage clears, so co-op has a grind hook beyond achievements.
    // Tier is keyed off the count of distinct co-op stages cleared (a
    // persisted Set), so it survives across sessions and only advances by
    // actually playing co-op. Returns 0..3.
    //   T0 (default)  — 3 sticky bananas, 1.5 dmg, narrow fan (the OG attack)
    //   T1 (>=3 co-op stages) — 5 sticky bananas, wider fan
    //   T2 (>=8)      — 5 PIERCING bananas, 2.0 dmg (machine-gun feel)
    //   T3 (>=15)     — 5 piercing + 2.5 dmg + a downward stomp shockwave
    _bonziBarrageTier() {
        const n = achievements.stats.coopStagesCleared?.size || 0;
        if (n >= 15) return 3;
        if (n >= 8)  return 2;
        if (n >= 3)  return 1;
        return 0;
    }

    // R618: when a co-op clear pushes the distinct-stage count across a barrage
    // tier threshold (3/8/15), surface a one-time unlock toast so the upgrade
    // is legible. `before`/`after` are the Set sizes around the add; the toast
    // fires only on the clear that actually crosses the line.
    _maybeBarrageUpgradeToast(before, after) {
        const crossed = (t) => before < t && after >= t;
        if (crossed(15)) {
            this._pushUnlockToast('GOLDEN BARRAGE', 'BONZI TAG-IN: +STOMP SHOCKWAVE');
        } else if (crossed(8)) {
            this._pushUnlockToast('PIERCING BARRAGE', 'BONZI BANANAS NOW PIERCE');
        } else if (crossed(3)) {
            this._pushUnlockToast('BANANA BARRAGE+', 'BONZI TAG-IN: 5-BANANA FAN');
        }
    }

    // R568m / R618: BANANA BARRAGE — Bonzi's signature tag-in attack. Fires a
    // forward-up fan of bananas timed to land at the end of the swap animation.
    // Scheduled here at swap-start so it queues regardless of who lands the
    // killing blow; the tier is captured at fire time in _tickBananaBarrage.
    _scheduleBananaBarrage(incoming) {
        // Delay 24 frames so the bananas spawn when Bonzi is visibly landing
        this._pendingBananaBarrage = { player: incoming, delay: 24 };
    }

    _tickBananaBarrage() {
        const pb = this._pendingBananaBarrage;
        if (!pb) return;
        pb.delay--;
        if (pb.delay > 0) return;
        const p = pb.player;
        if (!p || !p.bullets) { this._pendingBananaBarrage = null; return; }
        const tier = this._bonziBarrageTier();
        const facing = p.facing || 1;
        // T0 = 3-banana narrow fan; T1+ = 5-banana wide fan.
        const angles = tier >= 1
            ? [-Math.PI / 2.6, -Math.PI / 4, -Math.PI / 7.2, -Math.PI / 18, Math.PI / 24]
            : [-Math.PI / 3.6, -Math.PI / 7.2, 0];
        // T2+ bananas pierce (and skip the sticky-goo path so they tear through
        // a line of enemies) and hit harder; T0/T1 keep the classic sticky goo.
        const piercing = tier >= 2;
        const dmg = tier >= 3 ? 2.5 : tier >= 2 ? 2.0 : 1.5;
        const sp = piercing ? 3.6 : 3.0;
        for (const ang of angles) {
            const vx = Math.cos(ang) * sp * facing;
            const vy = Math.sin(ang) * sp;
            p.bullets.push({
                x: p.x + p.w / 2,
                y: p.y + 8,
                vx, vy,
                damage: dmg,
                color: WEAPON.BANANA.color,
                weapon: 'BANANA',
                banana: !piercing,    // piercing bananas skip the stick path
                piercing,
                life: 80,
                hits: new Set(),
            });
        }
        // T3 adds a ground stomp shockwave on landing — a short-range AoE that
        // damages nearby enemies, rewarding the long co-op grind with crowd
        // control on top of the projectile fan.
        if (tier >= 3) this._fireBananaStomp(p);
        audio.sfx?.('bananaFire');
        this._pendingBananaBarrage = null;
    }

    // R618: T3 BANANA BARRAGE stomp. A one-shot radial hit centered on Bonzi's
    // feet when the golden barrage lands. Reuses the enemy manager's direct
    // hurt path so kills credit normally; purely additive crowd control.
    _fireBananaStomp(p) {
        const mgr = this.enemies;
        const cx = p.x + p.w / 2;
        const cy = p.y + p.h;
        const R = 40;
        if (mgr?.enemies) {
            for (const e of mgr.enemies) {
                if (!e.alive) continue;
                const ecx = e.x + e.w / 2, ecy = e.y + e.h / 2;
                if (Math.hypot(ecx - cx, ecy - cy) > R) continue;
                if (e.hurt(2.0, ecx < cx ? -1 : 1, { knockBack: 1.6 })) p._creditKill(e);
            }
        }
        particles.shockRing?.(cx, cy, 10, 14, '#ffd83a');
        this.camera?.shake?.(3);
        audio.sfxFrom('gorillaStomp', cx);
    }

    // R568b: tick the swap-in animation. Transition from 'out' to 'in'
    // at frame 60 (30f remaining). When the timer reaches 0, clear the
    // outgoing reference + reset phase.
    _tickSwapAnim() {
        this._swapAnimT--;
        if (this._swapAnimT === 60) {
            // Outgoing has saluted + faded; transition to 'in' phase.
            this._swapAnimPhase = 'in';
            this._swapOutPlayer = null;
        }
        // He comes down with the flash (_drawSwapIncoming). player.js cannot tell: it stands still.
        if (this._swapAnimT === 12) {
            this.player._droppingIn = false;
            audio.sfxFrom(this.player.character === 'bonzi' ? 'gorillaLand' : 'land', this.player.x + this.player.w / 2);
        }
        if (this._swapAnimT <= 0) {
            this._swapAnimT = 0;
            this._swapAnimPhase = null;
            this._swapOutPlayer = null;
        }
    }

    // R568b: render the outgoing character during the swap-out phase.
    // Draws the actual outgoing Player sprite (same as live render) with
    // a salute-wave indicator above the head (a hand-wave glyph) and an
    // alpha fade that drops from 1.0 → 0 across the 30-frame 'out' window.
    _drawSwapOutgoing(ctx) {
        const out = this._swapOutPlayer;
        if (!out) return;
        const t = (90 - this._swapAnimT) / 30;        // 0 → 1 during 'out'
        const fade = Math.max(0, 1 - t);
        ctx.save();
        ctx.globalAlpha = fade;
        out.draw(ctx, this.camera, this.level);
        ctx.restore();
        // "Tagging out" wave indicator above the head — bright yellow
        // arrow + bob. Tells player + spectator that the character is
        // leaving the field.
        const sx = out.x - this.camera.x + out.w / 2;
        const sy = out.textY() - this.camera.y - (t * 4);
        ctx.save();
        ctx.globalAlpha = fade;
        drawTextOutlined(ctx, 'TAG OUT', sx | 0, sy | 0, '#ffe070', '#1a0a14', 1, 'center');
        ctx.restore();
    }

    // R568b: render the incoming character during the swap-in phase.
    // The incoming player is already rendered at its real position by
    // the main draw call (this is overlay-only). Add a vertical "drop in"
    // streak above the player's head + a landing flash on the last 8f.
    _drawSwapIncoming(ctx) {
        const p = this.player;
        const t = (60 - this._swapAnimT) / 60;        // 0 → 1 during 'in'
        const sx = p.x - this.camera.x + p.w / 2;
        const sy = p.y - this.camera.y;
        // R568m: per-engine swap-in style. Each engine gets a distinct entry
        // that reads correctly in its camera framing. Platformer: drop from
        // above (existing streak). Beat-em-up: walk in from screen edge.
        // FPS/Turret: step in from behind. Doom has no swap (doom_partner.js).
        const engine = this._beatMode ? 'beat'
                     : this._fpsMode ? 'fps'
                     : this._turretMode ? 'turret'
                     : this._doomMode ? 'doom'
                     : 'platformer';

        ctx.save();
        // Color matches the incoming character (cyan-blue for Clippy, purple
        // for Bonzi) so the player sees who's coming in before the sprite lands.
        const tagColor = p?.character === 'bonzi' ? '#c060ff' : '#80c0ff';
        const tagOutline = '#0a0a1a';

        if (engine === 'platformer') {
            // PLATFORMER: drop from above with vertical streak (Smash Bros vibe).
            const streakH = 80 * (1 - t);
            if (streakH > 4) {
                ctx.globalAlpha = 0.6 * (1 - t);
                ctx.fillStyle = tagColor;
                ctx.fillRect(sx | 0, (sy - streakH) | 0, 2, streakH);
            }
        } else if (engine === 'beat') {
            // BEAT-EM-UP: walk in from the nearest off-screen edge. Sells the
            // canonical "fresh fighter taps in from the curb" entry.
            const facing = p?.facing || 1;
            const startX = facing > 0 ? -40 : (GAME.W + 40);
            const lerp = Math.min(1, t * 1.4);            // arrive at frame 42
            const drawX = startX + (sx - startX) * lerp;
            ctx.globalAlpha = Math.min(1, t * 2);
            // Horizontal motion-line streaks behind the entry path
            ctx.fillStyle = tagColor;
            for (let i = 0; i < 4; i++) {
                const sxx = drawX - facing * (4 + i * 6);
                ctx.globalAlpha = 0.45 * (1 - i / 4) * (1 - t);
                ctx.fillRect(sxx | 0, (sy + p.h / 2 - 1) | 0, 6, 2);
            }
        } else if (engine === 'fps' || engine === 'turret') {
            // FPS/TURRET: step in from BEHIND the camera. Render a brief
            // radial flash + "stepping forward" silhouette growing from the
            // bottom-center into the standing position. The actual sprite is
            // drawn by the engine — this just adds the "they walked up" beat.
            const cx = GAME.W / 2;
            const cy = GAME.H - 24;
            const grow = 8 + (1 - t) * 28;
            ctx.globalAlpha = 0.5 * (1 - t);
            ctx.globalCompositeOperation = 'lighter';
            const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, grow);
            grad.addColorStop(0, tagColor);
            grad.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.arc(cx, cy, grow, 0, Math.PI * 2);
            ctx.fill();
        }
        // Doom engine intentionally has no swap-in visual — handled by the
        // separate support-call path; tag-swap itself doesn't fire there.

        // "TAG IN" label common to every engine (positioned per-engine).
        if (this._swapAnimT > 20) {
            ctx.globalAlpha = 1;
            ctx.globalCompositeOperation = 'source-over';
            let labelX = sx, labelY = engine === 'platformer' ? p.textY() - this.camera.y : sy - 18;
            if (engine === 'fps' || engine === 'turret') { labelX = GAME.W / 2; labelY = GAME.H - 56; }
            const bobY = labelY + Math.sin((60 - this._swapAnimT) * 0.3) * 1.5;
            drawTextOutlined(ctx, 'TAG IN', labelX | 0, bobY | 0, tagColor, tagOutline, 1, 'center');
        }
        // Landing flash — bright radial burst in the last 8 frames at sprite center
        if (this._swapAnimT < 12 && this._swapAnimT > 0) {
            const flashT = this._swapAnimT / 12;
            ctx.globalAlpha = flashT * 0.7;
            ctx.globalCompositeOperation = 'lighter';
            const r = 12 + (1 - flashT) * 16;
            const grad = ctx.createRadialGradient(sx, sy + p.h / 2, 0, sx, sy + p.h / 2, r);
            grad.addColorStop(0, '#ffffff');
            grad.addColorStop(0.4, tagColor);
            grad.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.arc(sx, sy + p.h / 2, r, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.restore();
    }

    // R568b: called from the player-death path to handle the forced swap.
    // Returns true if the death was "absorbed" by a tag-in (no lives lost,
    // the inactive character takes over). Returns false if no tag-in is
    // possible (single-player, slot 1 also dead, or coopMode off) — caller
    // proceeds with the normal death/game-over flow.
    // R568f: SYNCED HEARTBEAT — both at 1 HP simultaneously then both
    // survive a brief window (~1.5s) to count. Re-armable: if either dies
    // before the window expires, the latch clears without crediting.
    // R707: engine duos (beat-em-up) pass their own player pair — the
    // default args keep the platformer call site unchanged.
    _tickCoopSyncedHeartbeat(p0 = this.players?.[0], p1 = this.players?.[1]) {
        if (!this.coopMode || !this.coopStageStats) return;
        if (!p0 || !p1) return;
        if (!this.coopStageStats.syncedHeartbeatLatched) {
            if (p0.hp === 1 && p1.hp === 1) {
                this.coopStageStats.syncedHeartbeatLatched = true;
                this.coopStageStats._syncedLatchT = 90;   // ~1.5s window
            }
        } else {
            if (p0.hp <= 0 || p1.hp <= 0) {
                this.coopStageStats.syncedHeartbeatLatched = false;
                this.coopStageStats._syncedLatchT = 0;
                return;
            }
            if (this.coopStageStats._syncedLatchT > 0) {
                this.coopStageStats._syncedLatchT--;
                if (this.coopStageStats._syncedLatchT === 0) {
                    this.coopStageStats.syncedSurvivedThisStage = true;
                }
            }
        }
    }

    _maybeForceTagOnDeath() {
        // On a ONE LIFE day the partner is not a second one.
        if (!this.coopMode || this._oneLife()) return false;
        const otherIdx = 1 - this.activePlayerIdx;
        const partner = this.players[otherIdx], body = this.player;
        if (!partner || this._isDown(partner)) return false;
        // Force the swap: drain a shared life, swap slots, fire the swap
        // animation but with extended i-frames + a panic flash overlay.
        this.sharedLives = Math.max(0, this.sharedLives - 1);
        this._beginTagSwap(true);
        // A fall ends at the bottom of the pit. Bring the partner in where a
        // respawn would (see _respawn), not down there to die as well.
        if (body.y + body.h >= this.level.height) {
            const start = this._checkpoint || this.level.data.playerStart;
            Object.assign(partner, this._findSafeSpawn(start.x, start.y, partner.w, partner.h));
            if (this._bossLair) this._spaceBossArrival([partner], false);
            this.camera.snapTo(partner.x + partner.w / 2, partner.y + partner.h / 2);
        }
        // The incoming partner takes over with their current HP intact.
        return true;
    }

    // Training-ground per-frame upkeep. Keeps the player armed and full
    // of grenades so the lessons can be replayed without scavenging.
    // Dummy respawning: every enemy spawn position in the training stage
    // is repopulated 90 frames (~1.5s) after the kill so the player can
    // chain practice attempts on the same target.
    _tickPlayTrainingUpkeep() {
        if (!this.player) return;
        // Top up grenades every 30 frames so the player can spam-test the
        // grenade lesson. Cap at GRENADE_MAX so the HUD reads correctly.
        if ((this.player.grenades || 0) < AMBIENT.GRENADE_MAX && this.stageTime % 30 === 0) {
            this.player.grenades = AMBIENT.GRENADE_MAX;
        }
        // Grenade discovery hint fires the first time you pick one up;
        // training auto-pickup pre-empts it. Suppress the hint by setting
        // the seen flag.
        this.player._grenadeHintShown = true;
        // Dummy respawn — only the originally-placed enemies, not boss
        // wave spawns. Each entry gets a respawnCooldown counter that
        // ticks down; when it hits 0 we respawn at the original position.
        if (!this._trainingRespawn) {
            const data = STAGE_LOADERS[this.currentStage]();
            this._trainingRespawn = data.enemySpawns.map(s => ({ ...s, cooldown: 0 }));
        }
        for (const slot of this._trainingRespawn) {
            // Is this slot currently occupied by an alive enemy near its origin?
            const occupied = this.enemies.enemies.some(e =>
                e.alive && Math.abs(e.x - slot.x) < 16 && Math.abs(e.y - slot.y) < 32
            );
            if (occupied) { slot.cooldown = 90; continue; }
            // Don't respawn while the player is standing in the slot — would
            // pop a dummy on top of them and read as "stuck in place" because
            // the new enemy contacts repeatedly while iFrames cycle.
            const px = this.player.x + this.player.w / 2;
            const py = this.player.y + this.player.h / 2;
            if (Math.abs(px - (slot.x + 8)) < 28 && Math.abs(py - (slot.y + 8)) < 32) {
                slot.cooldown = 30; continue;
            }
            slot.cooldown--;
            if (slot.cooldown <= 0) {
                this.enemies.spawn(slot.x, slot.y, slot.type);
                slot.cooldown = 90;
            }
        }
    }

    // Watchdog: clamps every per-frame counter that should never exceed its
    // intended max. A bug-path that bumps hitPause/slowMo/iFrames/etc. into
    // the thousands would otherwise lock the world. Last-resort safety net —
    // if the watchdog ever clamps something, that's the bug to fix at the
    // source, but the player won't be stuck while we diagnose.
    _tickPlayWatchdog() {
        // hitPause caps at HURT_F * 2 = 8 frames. If anything is >30, reset.
        if (this.player.hitPauseFrames > 30) this.player.hitPauseFrames = 0;
        // SlowMo caps at SLOWMO_BOSS_KILL_F (~120). If >240, reset.
        if (this.slowMoFrames > 240) this.slowMoFrames = 0;
        // iFrames caps at IFRAMES (60). Hurt sets 60; nothing should exceed.
        if (this.player.iFrames > 240) this.player.iFrames = 60;
        // bulletTimeFrames is set to 60 on second-chance. Anything beyond
        // 240 is runaway.
        if (this.player.bulletTimeFrames > 240) this.player.bulletTimeFrames = 0;
        // R158: stuck-on-hurt safety net. hurtTimer caps at HURT_FRAMES (36).
        // If anything stalls the in-player decrement (e.g. the player's
        // update was skipped for some yet-undiagnosed reason), the player
        // visually freezes mid-flash with no input. Force-drain and route
        // back to IDLE/FALL so the run never deadlocks.
        if (this.player.hurtTimer > 120) {
            this.player.hurtTimer = 0;
            if (this.player.state === 'hurt') {
                this.player.state = this.player.onGround ? 'idle' : 'fall';
            }
        }
        // R193: runaway-timer safety nets for transient action states.
        // These all have hard frame caps in player.js but a missed
        // decrement (e.g. tick skipped mid-state) can leave the player
        // visually locked in the action without input. Cap each at 4x its
        // designed duration and force back to IDLE/FALL on overrun.
        const pl = this.player;
        if (pl.rollTimer > 120) {
            pl.rollTimer = 0;
            if (pl.state === 'roll') pl.state = pl.onGround ? 'idle' : 'fall';
        }
        if (pl.slideTimer > 100) {
            pl.slideTimer = 0;
            if (pl.state === 'slide') pl.state = pl.onGround ? 'idle' : 'fall';
        }
        if (pl.dashAtkTimer > 80) {
            pl.dashAtkTimer = 0;
            if (pl.state === 'dashatk') pl.state = pl.onGround ? 'idle' : 'fall';
        }
        if (pl.backdashTimer > 80) {
            pl.backdashTimer = 0;
            if (pl.state === 'backdash') pl.state = pl.onGround ? 'idle' : 'fall';
        }
        // R169: "I can jump but can't move" deadlock breaker. If the player
        // is in an input-gating state (GRAPPLE / COVER / LEDGE_HANG / LEDGE_CLIMB
        // / POUNCE) AND has been mashing left or right for the last 60 frames,
        // they're trying to escape but the state isn't letting them out.
        // Force back to IDLE/FALL and clear every anchor — same recovery the
        // state-trap self-heal does, but driven by *user intent* rather than
        // by missing internal state. This catches the bug class where state
        // and anchor are BOTH valid but the player can't reach the exit
        // condition for any of the dozen reasons (geometry edge case, wall
        // probe stuck, etc).
        const p = this.player;
        const dirHeld = input.isHeld('left') || input.isHeld('right');
        // R174: extended gating list. Original R169 set covered the obvious
        // anchor-trap states; added CLIMB (vertical-only, L/R doesn't
        // traverse) so a player who mashes left/right thinking they're stuck
        // gets dropped out of a ladder they didn't mean to grab.
        const gating = (p.state === 'grapple' || p.state === 'cover'
                     || p.state === 'ledgehang' || p.state === 'ledgeclimb'
                     || p.state === 'pounce' || p.state === 'climb');
        if (gating && dirHeld) {
            p._stuckCounter = (p._stuckCounter || 0) + 1;
            if (p._stuckCounter > 60) {
                p._grappleAnchor = null;
                p._grapplePhase = null;
                p._ledgeAnchor = null;
                p._grappleCooldown = 18;
                p._ledgeCooldown = 18;
                p.state = p.onGround ? 'idle' : 'fall';
                p._stuckCounter = 0;
            }
        } else {
            p._stuckCounter = 0;
        }
    }

    // Pause is a hard return — drop the rest of the tick if pressed.
    _tickPlayHandlePause() {
        if (!input.isPressed('pause')) return false;
        this._enterPauseFrom(SCENE.PLAY);
        return true;
    }

    // R351: shared pause-entry — used by platformer PLAY, FPS_PLAY, and
    // BEAT_PLAY so every gameplay scene can pause uniformly. The return
    // scene is captured so the draw side renders the right backdrop and
    // RESUME knows where to send the player.
    _enterPauseFrom(fromScene) {
        if (fromScene === PRACTICE_SCENES.PLAY) this.bossPractice.pauseIndex = 0;
        // R566p: dedicated pauseEnter whoosh (descending bandpass + sub
        // thump) replacing the generic UI 'pause' click. "World receding."
        audio.sfx('pauseEnter');
        this.pauseIndex = 0;
        this._pauseArmed = null;
        this._pauseAnim = 0;
        this._pausedT = 0;
        this._pauseReturnScene = fromScene;
        // A boss theme may be playing, not the stage's own track.
        this._pauseTrack = audio.currentTrack;
        this.scene = SCENE.PAUSE;
    }

    // Slow-mo: tick the countdown and decide whether to skip world tick.
    // R322: ramped envelope. Was a hard 50% (skip every other frame).
    // New envelope:
    //   - First ~20% of slow-mo duration: ramp from 0% → 50% slow (skip 1 of 3)
    //   - Middle 60%: full 50% slow (skip every other frame)
    //   - Last 20%: ramp back from 50% → 0% (skip 1 of 3)
    // Sells the dramatic-zoom feel instead of an abrupt time-jolt.
    _tickPlayAdvanceSlowMo() {
        if (this.slowMoFrames <= 0) {
            this.slowMoTotal = 0;
            return false;
        }
        const remaining = this.slowMoFrames;
        const total = this.slowMoTotal || remaining;
        this.slowMoFrames--;
        // Position within the envelope: 0 = just triggered, 1 = just ending.
        const elapsed = total - remaining;
        const rampIn = total * 0.20;
        const rampOut = total * 0.20;
        const inRampIn  = elapsed < rampIn;
        const inRampOut = remaining < rampOut;
        // During ramps: skip 1 in 3 (33% slower). Counter increments on every
        // call; skip when counter % 3 === 0.
        // During hold: skip 1 in 2 (50% slower) — original behavior.
        if (inRampIn || inRampOut) {
            this._slowMoRampCount = (this._slowMoRampCount || 0) + 1;
            return this._slowMoRampCount % 3 === 0;
        }
        this._slowMoSkip = !this._slowMoSkip;
        return this._slowMoSkip;
    }

    // Snapshot of player state BEFORE the update runs, so we can diff
    // damage taken, kills, and secondChance trigger after.
    _tickPlayCaptureSnapshot() {
        return {
            hp: this.player.hp,
            hp2: this._duoLive() ? this.players[1].hp : 0,
            kills: this.player.kills,
            secondChance: this.player.secondChanceUsed,
        };
    }

    // World tick: player always runs (for input responsiveness), but
    // enemies + camera honor hit-pause and slow-mo.
    _tickPlayUpdateWorld(slowMoSkipEnemies) {
        this.stageTime++;
        this.totalTime++;
        // Ghost replay: sample the player's path on the recording cadence. Uses
        // pre-update stageTime so playback (keyed on the same counter) lines up.
        if (this._ghostActive && this.player) {
            ghost.record(this.stageTime, this.player.x, this.player.y, this.player.facing);
            // Ghost-finished flash: the frame the ghost's recording runs out is
            // the moment your best pace crossed the line. Fire a one-shot banner
            // so falling behind your record registers. Only when the ghost was
            // actually moving (bestTime>0) and you haven't cleared yet.
            if (!this._ghostFinishFired && ghost.playing
                && ghost.posAt(this.stageTime) === null) {
                this._ghostFinishFired = true;
                this._ghostFinishFlash = 90;   // ~1.5s banner
            }
        }
        if (this._ghostFinishFlash > 0) this._ghostFinishFlash--;
        // R698: duo bookkeeping. `lead` = first ALIVE player (world anchor
        // for managers/camera/level), `mate` = second alive player or null.
        // A player is "down" once their death resolved (_duoDownT set by
        // _tickDuoDeaths) — down players freeze in place until respawn.
        const duo = this._duoLive();
        const p2 = duo ? this.players[1] : null;
        const p1Down = duo && this.player._duoDownT != null;
        const p2Down = duo && p2._duoDownT != null;
        let lead = this.player, mate = null;
        if (duo) {
            if (p1Down && !p2Down) lead = p2;
            else if (!p1Down && !p2Down) mate = p2;
        }
        // R698: the exit key is a team item — mirror it so every existing
        // `this.player.hasExitKey` check works no matter who grabbed it.
        if (this.coopMode && this.players.some(p => p?.hasExitKey)) {
            for (const p of this.players) if (p) p.hasExitKey = true;
        }
        this.level.update(lead, mate);
        // R655: keep the EXIT's locked-badge state in sync each frame so the
        // padlock overlay shows exactly while a keyed exit is still locked.
        this.level._exitLocked = !!(this.level.data?.exitKey && this.player && !this.player.hasExitKey);
        if (this._ambientProps) {
            this._ambientProps.update();
            // R416: lightning strikes flag _struck — kick a small shake
            for (const p of this._ambientProps.props) {
                if (p._struck) { p._struck = false; this.camera.shake?.(3); }
            }
        }
        // R330: boss lair update + post-fight cleanup
        if (this._bossLair) {
            this._bossLair.update();
            // Track whether we've ever seen this.boss alive — only THEN
            // does the absence-of-boss mean "boss died." Before the
            // boss-intro resolves, this.boss is null without meaning death.
            if (this.boss && this.boss.alive) this._bossLair._sawBoss = true;
            const bossEverAppeared = this._bossLair._sawBoss === true;
            const bossNowGone = !this.boss || !this.boss.alive;
            if (bossEverAppeared && bossNowGone &&
                this._bossLair.state !== 'exiting' && this._bossLair.state !== 'done') {
                this._bossLair.triggerExit(!!this._gauntletQueue);
            }
            // Clean up when fade-out completes
            if (this._bossLair.state === 'done') {
                // R374: restore the pre-lair parallax bg key (the arena
                // backdrop swap was lair-scoped). In the Boss Rush the hall stands
                // for every fight: only the way back opens, after the first.
                if (this._gauntletQueue) this._rushHall = this._bossLair;
                else if (this.parallax && this._preLairBgOverride !== undefined) {
                    this.parallax.bgKeyOverride = this._preLairBgOverride;
                    this._preLairBgOverride = undefined;
                }
                this._bossLair = null;
            }
            // Clamp player x to lair's left wall while active (R698: both
            // duo players — neither can back out of the arena)
            if (this._bossLair && this.player) {
                const wall = this._bossLair.leftWall();
                for (const pl of (p2 ? [this.player, p2] : [this.player])) {
                    if (pl.x < wall) {
                        pl.x = wall;
                        if (pl.vx < 0) pl.vx = 0;
                    }
                }
            }
        }
        // R568b: gate player.update during swap-animation. During the 90f
        // tag-swap window, the active player is "dropping in" from above
        // and shouldn't take input or apply gravity. Instead, animate the
        // visual via _drawSwapAnim. The rest of the world keeps ticking
        // (enemies, bullets, camera) — only the player input is frozen.
        if (this._swapAnimT > 0 && this._swapAnimPhase === 'in') {
            // During 'in' phase, freeze the incoming character in place at
            // their drop-in target. Velocity already zero from _beginTagSwap.
            this.player.vx = 0;
            this.player.vy = 0;
            // What he brings and what the other has left him flies on.
            this.player._updateBullets(this.level);
            this.player._updateGrenades(this.level);
            this.player._updateBonziPopups(this.level);
        } else if (!p1Down) {
            this.player.update(this.level, this.camera);
        }
        // R698: second duo player runs the same full update (input2 was
        // injected as their input source by the tick() duo sync).
        if (duo && !p2Down) p2.update(this.level, this.camera);
        // R698: EITHER player's hit-pause freezes the world for both —
        // per-player freezes would desync the shared enemy tick.
        const hitPause = (this.player.hitPauseFrames || 0) > 0
            || (p2 && (p2.hitPauseFrames || 0) > 0);
        if (hitPause) {
            if (this.player.hitPauseFrames > 0) this.player.hitPauseFrames--;
            if (p2 && p2.hitPauseFrames > 0) p2.hitPauseFrames--;
        } else if (slowMoSkipEnemies) {
            // R232: use boss-arena camera if boss is active so it stays framed.
            // R334: chase bosses (HELICOPTER) use the regular player-follow
            // camera so the player can scroll forward through the stage.
            // Arena bosses use the midpoint camera so both stay framed.
            const chaseBoss = this.boss && this.boss.kind === 'HELICOPTER';
            if (this.boss && this.boss.alive && !chaseBoss) {
                this.camera.followBossArena(lead, this.boss, mate);
            } else if (mate) {
                this.camera.followDuo(lead, mate);
            } else {
                this.camera.follow(lead, lead.facing);
            }
            this.camera.update();
            audio.look(this.camera.viewX);
        } else {
            this.enemies.update(this.level, lead, mate);
            this.pickups.update(this.level, lead, mate);
            // R334: chase bosses (HELICOPTER) use the regular player-follow
            // camera so the player can scroll forward through the stage.
            // Arena bosses use the midpoint camera so both stay framed.
            const chaseBoss = this.boss && this.boss.kind === 'HELICOPTER';
            if (this.boss && this.boss.alive && !chaseBoss) {
                this.camera.followBossArena(lead, this.boss, mate);
            } else if (mate) {
                this.camera.followDuo(lead, mate);
            } else {
                this.camera.follow(lead, lead.facing);
            }
            this.camera.update();
            audio.look(this.camera.viewX);
        }
        // R698: duo leash — hard-clamp both live players into the horizontal
        // view so a runaway can't push their partner off-screen (classic
        // beat-em-up rule). The midpoint camera splits the difference; this
        // stops the runaway at the screen edge.
        if (mate) {
            const minX = this.camera.x + 6;
            const maxX = this.camera.x + GAME.W - 6;
            for (const pl of [lead, mate]) {
                if (pl.x < minX) {
                    pl.x = minX;
                    if (pl.vx < 0) pl.vx = 0;
                } else if (pl.x + pl.w > maxX) {
                    pl.x = maxX - pl.w;
                    if (pl.vx > 0) pl.vx = 0;
                }
            }
        }
        if (this.player.requestShake) {
            this.camera.shake(this.player.requestShake);
            this.player.requestShake = 0;
        }
        if (p2 && p2.requestShake) {
            this.camera.shake(p2.requestShake);
            p2.requestShake = 0;
        }
        if (p2) this._poolTotals(p2, this.player);
    }

    // Low-HP heartbeat tick. Plays the heartbeat SFX at the AMBIENT-tuned
    // interval when player is at 1 HP. Resets the counter when not in danger.
    _tickPlayHandleHeartbeat() {
        if (this._standing().some(p => p.hp <= 1 && p.hp > 0)) {
            this._hbTick = (this._hbTick || 0) + 1;
            if (this._hbTick >= AMBIENT.HEARTBEAT_PERIOD_F) {
                audio.sfx('heartbeat');
                this._hbTick = 0;
            }
        } else {
            this._hbTick = 0;
        }
    }

    // Boss entrance overlay age tick. Mini-boss = 80f, full boss = 120f.
    _tickPlayAdvanceBossEntrance() {
        // Stage 4 blacks out where its mini-boss waits. Hold the card until it lifts.
        if (!this._bossEntrance || this._pipelineCineT != null) return;
        this._bossEntrance.age++;
        // A mini-boss is heard as his name comes up, from where he stands: half a boss.
        if (this._bossEntrance.isMini && this._bossEntrance.age === 1) {
            const m = this.enemies.activeMiniBoss();
            if (m) audio.sfxFrom('bossEntrance', m.x + m.w / 2, 0.8);
        }
        const dur = this._bossEntrance.isMini ? 80 : 120;
        if (this._bossEntrance.age >= dur) this._bossEntrance = null;
    }

    // Diff vs. pre-update snapshot — damage taken, new kills, second-chance.
    _tickPlayTrackTelemetry(snap) {
        this.stageStats.damageTaken += Math.max(0, snap.hp - this.player.hp);
        if (this._duoLive()) this.stageStats.damageTaken += Math.max(0, snap.hp2 - this.players[1].hp);
        if (this.player.kills > snap.kills) this.stageStats.kills += (this.player.kills - snap.kills);
        // For PERFECT HANDOFF. Enemies flash when anything hurts them. Skip the
        // swap itself, when the flash can still be the last fighter's work.
        if (this.coopMode && !this._swapAnimT && this.enemies.enemies.some(e => e.hitFlash > 0)) {
            this.coopStageStats.landedHit = true;
        }
        if (this.player.secondChanceUsed && !snap.secondChance) {
            this.runStats.bulletTimeUses++;
            this.triggerSlowMo(AMBIENT.SLOWMO_SECOND_CHANCE_F);
            this.camera.shake(6);
        }
    }

    // Boss phase-2 transition: slow-mo + shake.
    _tickPlayHandleBossPhase() {
        if (this.boss && this.boss.alive) {
            if (this._lastBossPhase === 1 && this.boss.phase === 2) {
                this.triggerSlowMo(AMBIENT.SLOWMO_BOSS_PHASE_F);
                this.camera.shake(5);
            }
            this._lastBossPhase = this.boss.phase;
        } else {
            this._lastBossPhase = null;
        }
    }

    // Mini-boss + full-boss + boss-rush spawn gates. Returns true if the
    // boss-rush early-return fires so the caller bails the rest of the tick.
    _tickPlayHandleBossTriggers() {
        if (this._keyWarnCD > 0) this._keyWarnCD--;
        // Training ground has no boss/mini-boss; skip both triggers cleanly.
        const bossTrigger = this.level.data.bossTrigger;
        if (this.trainingMode || !bossTrigger) {
            this.boss = this.enemies.activeBoss();
            return false;
        }
        // R698: in duo, triggers fire off the FURTHEST live player — either
        // one reaching the arena starts the fight for both. A body that tumbles over the
        // line starts nothing.
        const px = Math.max(...this._standing().filter(p => !this._isDown(p)).map(p => p.x));
        const miniTrigger = this.level.data.miniBossTrigger;
        if (!this.miniBossSpawned && miniTrigger != null && px > miniTrigger) {
            this._spawnMiniBoss(px);
        }
        if (!this.bossSpawned && px > bossTrigger.x) {
            this._spawnBoss();
        }
        this.boss = this.enemies.activeBoss();
        if (this.bossSpawned && !this.boss && this._gauntletQueue?.length) {
            this._spawnNextGauntlet();
            return true;
        }
        return false;
    }

    // Scenes where the player is fighting, as opposed to reading or choosing.
    _isActionScene() {
        return this.scene === SCENE.PLAY || this.scene === SCENE.FPS_PLAY || this.scene === SCENE.BEAT_PLAY
            || this.scene === SCENE.DOOM_PLAY || this.scene === SCENE.TURRET_PLAY || this.scene === PRACTICE_SCENES.PLAY;
    }

    _hasRequiredExitKey() {
        return !this.level?.data?.exitKey || !!this.player?.hasExitKey
            || (this.coopMode && this.players.some(p => p?.hasExitKey));
    }

    // Who is on his feet: in DUO whoever is not down, else the one on the field.
    _standing() {
        const up = this._duoLive() ? this.players.filter(p => p._duoDownT == null) : [];
        return up.length ? up : [this.player];
    }

    _warnMissingExitKey() {
        if ((this._keyWarnCD || 0) > 0) return;
        this._keyWarnCD = 120;
        const [p] = this._standing();
        particles.floatingText?.(p.x + p.w / 2,
            p.textY(), 'FIND THE EXIT KEY', '#ffd45c', 90, -0.3, 1);
        audio.sfx('doorLocked');
    }

    // Stage-clear gate: fires if the (real) boss is dead, or the player
    // crossed an exit tile (debug fallback for no-boss stages).
    _tickPlayHandleStageClear() {
        // The last life is gone and the screen is fading. His shots still fly, but a banana
        // that goes off now must not credit a stage that ends in GAME OVER.
        if (this.transitionTarget === SCENE.GAME_OVER) return;
        if (this._exitWarnCD > 0) this._exitWarnCD--;
        // Stash boss position every tick while alive — _tickPlayHandleBossTriggers
        // (earlier in the tick) nulls this.boss the same frame the kill is
        // detected, so _onStageClear needs the prior position to know where to
        // spawn the 8-burst boss-kill payoff.
        if (this.boss) {
            this._lastBossPos = { x: this.boss.x + this.boss.w / 2, y: this.boss.y + this.boss.h / 2 };
        }
        if (this.bossSpawned && !this.boss) {
            // Keyed stages require both objectives on every clear path. The
            // entry gate normally guarantees this; keep bypass/recovery safe.
            if (!this._hasRequiredExitKey()) {
                this._bossLair?.triggerExit();
                this._warnMissingExitKey();
                return;
            }
            // Boss-kill beat — once per stage, before _onStageClear schedules
            // the panel. Gauntlet swap-outs short-circuit earlier in the tick
            // (_tickPlayHandleBossTriggers), so reaching here is a real kill.
            if (!this._bossKillBeatFired) {
                this._bossKillBeatFired = true;
                // Hard freeze BEFORE the slow-mo ramp — parity with the doom /
                // beat-em-up boss kills. The dead-stop sells the impact; the
                // slow-mo then drags out the explosion. hitPauseFrames freezes
                // enemy/world ticks (see _tickPlayUpdateWorld) for these frames.
                // R648: reduced-motion skips the hard freeze-frame too.
                if (!options.get('reducedMotion')) {
                    this.player.hitPauseFrames = Math.max(this.player.hitPauseFrames || 0, 8);
                }
                this.triggerSlowMo(AMBIENT.SLOWMO_BOSS_KILL_F);
                this.camera.shake(8);
                // R520: red "TARGET DOWN" stamp during the slow-mo window.
                // Big bold text overlay tied to the boss-kill beat — gives
                // the kill weight beyond just an explosion + slow-mo.
                // Not where the story lets him get away: he is seen running at that moment.
                if (!STAGES[this.currentStage]?.bossEscapes) this._bossKillStampT = 90;
            }
            this._onStageClear();
        }
        // R698: in duo, ANY live player can trigger the exit — the run
        // shouldn't dead-end because P1 is down and only Bonzi can walk out.
        const exitCandidates = this._duoLive()
            ? [this.player, this.players[1]].filter(p => p._duoDownT == null)
            : [this.player];
        let exitPl = null;
        for (const pl of exitCandidates) {
            // Doors stand on the floor, so look at the shins as well as the
            // ground underfoot. Training's door was only reachable mid-jump. Not
            // while a boss is up, or waiting in the doorway grunts at the player.
            const cx = pl.x + pl.w / 2, feet = pl.y + pl.h;
            const open = this.trainingMode || !STAGES[this.currentStage]?.boss || this._bossKillBeatFired;
            if (this.level.isExit(cx, feet) || (open && this.level.isExit(cx, feet - 1))) { exitPl = pl; break; }
        }
        if (exitPl) {
            // Training ground exits straight back to TITLE — no stage-clear
            // panel because nothing was earned. _restartRun resets player
            // state and currentStage cleanly.
            if (this.trainingMode) {
                audio.sfx('select');
                achievements.creditClear(this.currentStage);   // WARM-UP
                this._restartRun();
                return;
            }
            if (!this._hasRequiredExitKey()) {
                this._warnMissingExitKey();
                return;
            }
            // R349: stages that HAVE a boss require the boss to be dead
            // before the exit tile clears the stage. Stages without a
            // boss (any debug / no-boss-trigger level) exit normally.
            // Boss-kill path above (bossSpawned && !this.boss) already
            // routes to _onStageClear, so reaching the exit tile is
            // either an early-exit cheese OR a legitimate post-boss walk.
            const stg = STAGES[this.currentStage];
            const stageHasBoss = !!(stg && stg.boss);
            if (stageHasBoss && !this._bossKillBeatFired) {
                // Floating tag tells the player WHY the exit isn't firing.
                // Throttled so it doesn't spam every frame they stand here.
                if ((this._exitWarnCD || 0) <= 0) {
                    this._exitWarnCD = 90;   // 1.5s cooldown
                    if (particles.floatingText) {
                        particles.floatingText(
                            exitPl.x + exitPl.w / 2,
                            exitPl.textY(),
                            'BOSS NOT DEFEATED',
                            '#ff6080', 60, -0.4, 1,
                        );
                    }
                    audio.sfxFrom('doorLocked', exitPl.x + exitPl.w / 2);
                }
                return;
            }
            this._onStageClear();
        }
    }

    // Death handler: decrement lives, route to GAME_OVER if exhausted,
    // otherwise respawn at the stage's playerStart.
    _tickPlayHandleDeath() {
        // PLAY still ticks during the fade. Spend/count the final life once.
        if (this.transitionTarget === SCENE.GAME_OVER || this.scene === SCENE.GAME_OVER) return;
        // R698: duo runs its own per-player down/respawn rules — the
        // single-slot lives/tag flow below assumes one on-screen character.
        if (this._duoLive()) {
            this._tickDuoDeaths();
            return;
        }
        // God-mode respawn path — pit-fall in training mode flags the player
        // for a silent teleport-back without touching lives/totalDeaths.
        if (this.player._godModeRespawn) {
            this.player._godModeRespawn = false;
            this._respawn();
            return;
        }
        if (!this.player.isDead()) return;
        this.totalDeaths++;
        achievements.countLifeDeath();   // R695: lifetime STATS counter
        // CARRY ON counts every death in the stage, as in duo.
        if (this.coopMode && this.coopStageStats) this.coopStageStats.partnerDeathsThisStage++;
        // R568b: death-cancel — in coopMode, if the partner is alive,
        // force a tag-in instead of respawning the dead character. The
        // shared lives pool drains by 1; the partner takes over with
        // their own HP intact.
        if (this.coopMode && this._maybeForceTagOnDeath()) {
            return;   // partner has the controls now; no respawn needed
        }
        // Tag partners live off the shared pool, the LIVES on the HUD. The
        // fighter's own count used to end the run with lives still showing.
        const spare = this.coopMode ? this.sharedLives : this.player.lives;
        if (this.coopMode) this.sharedLives = Math.max(0, spare - 1);
        else this.player.lives--;
        if (spare <= 0) {
            this.gameOverIndex = 0;
            this.storyTimer = 0;
            // Run ended — this stage won't clear, so drop the in-flight ghost
            // recording rather than persisting a partial path.
            ghost.abortRecording();
            this._ghostActive = false;
            this._fadeTo(SCENE.GAME_OVER);
        } else {
            this._respawn();
        }
    }

    // R698: duo death/respawn rules. Each player carries an independent
    // down counter (_duoDownT):
    //   null = normal (alive, or still playing the death animation)
    //   >0   = down; counts down to a respawn (a shared life was spent)
    //   -1   = permanently down (lives pool empty) — spectating
    // A death drains sharedLives and respawns the player at their living
    // partner. Both permanently down → GAME OVER (mirrors the solo path).
    _tickDuoDeaths() {
        const pls = [this.players[0], this.players[1]];
        for (const pl of pls) {
            // Training god-mode pit-fall: silent teleport-back, no life spent.
            if (pl._godModeRespawn) {
                pl._godModeRespawn = false;
                this._duoRespawnPlayer(pl);
                continue;
            }
            if (pl._duoDownT != null) continue;   // already down
            if (!pl.isDead()) continue;
            // Death animation just finished — mark down + spend a life.
            this.totalDeaths++;
            achievements.countLifeDeath();
            if (this.coopStageStats) this.coopStageStats.partnerDeathsThisStage++;
            if (this.sharedLives > 0) {
                this.sharedLives--;
                pl._duoDownT = 150;   // 2.5s until the partner-side respawn
            } else {
                pl._duoDownT = -1;    // pool empty — down for good
            }
        }
        for (const pl of pls) {
            if (!(pl._duoDownT > 0)) continue;
            // R700: touch-revive — the live partner standing over the downed
            // body (marked by the pulsing soul) burns the countdown 4x
            // faster, turning the 2.5s wait into ~0.6s of deliberate risk:
            // the body froze wherever the death happened, often mid-fight.
            const other = pl === pls[0] ? pls[1] : pls[0];
            const touching = other._duoDownT == null && other.hp > 0 &&
                other.x < pl.x + pl.w + 6 && other.x + other.w > pl.x - 6 &&
                other.y < pl.y + pl.h + 6 && other.y + other.h > pl.y - 6;
            pl._duoReviveBoost = touching;
            pl._duoDownT = Math.max(0, pl._duoDownT - (touching ? 4 : 1));
            if (touching && (this.stageTime & 7) === 0) {
                particles.dust(pl.x + pl.w / 2, pl.y + pl.h - 2);
            }
            if (touching && (this.stageTime & 15) === 0) audio.sfxAt('heartbeat', 0.5);     // he is coming round
            if (pl._duoDownT === 0) {
                // R705: credit a touch-revive only when the partner was on
                // the body at the finishing frame — the passive countdown
                // revives every downed player, so counting those would make
                // HANDS-ON RESCUE / FIELD MEDIC free.
                if (touching) {
                    achievements.stats.duoTouchRevives++;
                    achievements.update({});
                    achievements._save();
                }
                this._duoRespawnPlayer(pl);
            }
        }
        if (pls[0]._duoDownT === -1 && pls[1]._duoDownT === -1) {
            this.gameOverIndex = 0;
            this.storyTimer = 0;
            ghost.abortRecording();
            this._ghostActive = false;
            this._fadeTo(SCENE.GAME_OVER);
        }
    }

    // R698: respawn a downed duo player at their living partner's side
    // (fall back to checkpoint/stage start when the partner is gone too).
    // Mirrors _respawn but never snaps the camera — the partner is still
    // playing and owns the framing.
    _duoRespawnPlayer(pl) {
        const other = pl === this.players[0] ? this.players[1] : this.players[0];
        const otherLive = other && other._duoDownT == null && other.hp > 0;
        const start = otherLive
            ? { x: other.x, y: other.y }
            : (this._checkpoint || this.level.data.playerStart);
        // A downed partner can still have a crouched hitbox. Resolve the
        // revival location for the full standing body, just like solo respawn.
        const collectedKey = pl.hasExitKey || !!other?.hasExitKey;
        pl.resetForStage();
        pl.hasExitKey = collectedKey;
        const { x: sx, y: sy } = this._findSafeSpawn(start.x, start.y, pl.w, pl.h);
        pl.x = sx;
        pl.y = sy;
        pl.vx = 0;
        pl.vy = 0;
        pl.state = 'idle';
        pl._duoDownT = null;
        // Generous re-entry window — the fight kept going around this spot.
        pl.iFrames = 90;
        if (this._bossLair) this._spaceBossArrival([pl], false);
        // Both were down: nobody has kept the picture here, and its edge would drag them to
        // where they fell. As for one alone, see _respawn().
        if (!otherLive) this.camera.snapTo(pl.x + pl.w / 2, pl.y + pl.h / 2);
        const cx = pl.x + pl.w / 2;
        const cy = pl.y + pl.h / 2;
        particles.shockRing(cx, cy, 18, 16, '#a8d4ff');
        particles.dust(cx, pl.y + pl.h - 2);
        audio.sfx('respawn');
    }

    // Ghost replay silhouette. Reads the interpolated best-run position for the
    // current per-stage frame and paints a translucent, facing-aware figure so
    // the player can race their own pace. No-op when playback is off or the
    // ghost has already finished (you've fallen behind your best). Drawn in
    // world space via the same camera transform the player uses.
    _drawGhost(ctx) {
        if (!this._ghostActive || !ghost.playing) return;
        const g = ghost.posAt(this.stageTime);
        if (!g) return;
        const sx = Math.round(g.x - this.camera.viewX);
        const sy = Math.round(g.y - this.camera.viewY);
        // Cull when off-screen (with a small margin).
        if (sx < -30 || sx > GAME.W + 30 || sy < -28 || sy > GAME.H + 20) return;
        // His own picture, see-through and in a cold blue that no enemy has. The path
        // was recorded at the top of a 12x22 box; where that reaches into the ground he ducked.
        const was = ghost.posAt(this.stageTime - 3) || g;
        const low = this.level.isSolid(g.x + 6, g.y + 18);
        const key = ghostArtFrame(sprites, g.x, g.x - was.x, g.y - was.y, low, this.hero);
        if (!key) return;
        const flip = g.facing < 0;
        const feet = low ? Math.floor((g.y + 22) / GAME.TILE) * GAME.TILE : g.y + 22;
        const x = Math.round(sx + 6 - sprites.width(key) / 2 + getFrameAnchorX(key) * (flip ? 1 : -1));
        const y = Math.round(feet - this.camera.viewY) - sprites.height(key) + 1;
        ctx.save();
        ctx.globalAlpha = 0.4;
        sprites.draw(ctx, key, x, y, flip);
        ctx.globalAlpha = 0.3;
        sprites.drawSilhouette(ctx, key, '#70e0ff', x, y, flip);
        // Bright outline so he pops regardless of backdrop.
        ctx.globalAlpha = 0.6;
        sprites.drawEdge(ctx, key, '#b8f4ff', 'lrtb', x, y, flip);
        ctx.restore();
    }

    // Small top-center pace readout: how far ahead/behind your best run you
    // are, by stage progress. Green = ahead, red = behind. Hidden once you've
    // out-run the recording (paceDeltaFrames → null) so it doesn't flicker at
    // the finish.
    _drawGhostPace(ctx) {
        if (!this.player) return;
        const d = ghost.paceDeltaFrames(this.stageTime, this.player.x);
        if (d === null) return;
        // Smooth the readout so it doesn't jitter frame-to-frame as progress
        // crosses sample boundaries.
        if (this._ghostPaceShown === undefined) this._ghostPaceShown = d;
        this._ghostPaceShown += (d - this._ghostPaceShown) * 0.15;
        const secs = this._ghostPaceShown / 60;
        const ahead = secs >= 0;
        const mag = Math.abs(secs);
        // Deadzone: within ~0.1s of pace reads as "EVEN" rather than a sign.
        let label, color;
        if (mag < 0.1) { label = 'EVEN'; color = '#c0d8e0'; }
        else {
            label = (ahead ? '+' : '-') + mag.toFixed(1) + 's';
            color = ahead ? '#70ff90' : '#ff7070';
        }
        ctx.save();
        ctx.globalAlpha = 0.9;
        drawTextOutlined(ctx, 'GHOST ' + label, GAME.W / 2, 32, color, '#08141c', 1, 'center');   // below the counters
        ctx.restore();
    }

    // One-shot banner when the ghost crosses its recorded finish — i.e. your
    // best run would have cleared the stage by now. Fades in fast, holds, fades
    // out over the 90f window so the "you're off pace" moment lands.
    _drawGhostFinishFlash(ctx) {
        const t = this._ghostFinishFlash;   // counts 90 → 0
        // Alpha envelope: fade in over the first 12f, hold, fade out last 24f.
        const inA = Math.min(1, (90 - t) / 12);
        const outA = Math.min(1, t / 24);
        const a = Math.max(0, Math.min(inA, outA));
        ctx.save();
        ctx.globalAlpha = a;
        const y = this._announcing() || achievements.activeBanner() ? 72 : 32;
        drawTextOutlined(ctx, 'GHOST FINISHED', GAME.W / 2, y, '#70e0ff', '#08141c', 1, 'center');
        ctx.globalAlpha = a * 0.8;
        drawTextOutlined(ctx, 'BEHIND YOUR BEST', GAME.W / 2, y + 10, '#ff9090', '#08141c', 1, 'center');
        ctx.restore();
    }

    _drawPlay() {
        const ctx = this.ctx;
        // Defensive: if scene was switched to PLAY before _startStage ran
        // (corrupt state, edge race, debug tinkering), fall back to a black
        // frame instead of throwing in render. Caller will recover on next
        // _startStage; we just don't want a single bad render to nuke the
        // canvas + spam the console with TypeError every frame.
        if (!this.level || !this.player) {
            ctx.fillStyle = '#000';
            ctx.fillRect(0, 0, GAME.W, GAME.H);
            return;
        }
        this.parallax.drawBack(ctx, this.camera);
        this._ambientProps?.drawFar(ctx, this.camera);
        this.level.draw(ctx, this.camera);
        // R356: arena backdrop — sits AFTER the level so the tint
        // washes over tiles too (sells "darker place"), but BEFORE
        // ambient props and decorations so those still read clearly.
        (this._bossLair || this._rushHall)?.drawArenaBackdrop(ctx, this.camera);
        // R332: ambient props (dying Clippies, fires, flickers, sparks)
        // draw between the level tiles and gameplay entities — sits AHEAD
        // of pickups so a dying Clippy doesn't occlude a pickup, but
        // BEHIND enemies so the player + enemies always read on top.
        if (this._ambientProps) this._ambientProps.draw(ctx, this.camera);
        // R330: boss lair decorations sit ahead of tiles but BEHIND the
        // gameplay layer — same Z as ambient props.
        if (this._bossLair) this._bossLair.drawDecorationsBack(ctx, this.camera);
        this.bonziSightings.draw(ctx, this._bonziSightingContext());
        this.pickups.draw(ctx, this.camera);
        this.enemies.dangerFace = dangerFaceBox(this.player, this._hudCornerEnd());
        this.enemies.draw(ctx, this.camera, this.level);
        // R568b: during the 'out' phase of a swap, render the OUTGOING
        // character with a salute pose + fade. They were the active player
        // before the swap and live at the same x/y as the incoming.
        if (this._swapAnimPhase === 'out' && this._swapOutPlayer) {
            this._drawSwapOutgoing(ctx);
        }
        // Ghost replay silhouette — drawn behind the live player so it never
        // occludes the character you're controlling. No-op when no ghost.
        this._drawGhost(ctx);
        // R698: duo second player draws UNDER P1 (P1 wins overlap disputes).
        // Down players skip the draw — their respawn ring announces re-entry.
        // R700: instead of the invisible frozen body, a counting-down player
        // leaves a pulsing soul marker: it shows the partner where to stand
        // for the touch-revive and turns green while actively boosting.
        if (this._duoLive()) {
            for (const pl of this.players) {
                if (!(pl._duoDownT > 0)) continue;
                const mx = Math.round(pl.x + pl.w / 2 - this.camera.viewX);
                const my = Math.round(pl.y + pl.h / 2 - this.camera.viewY);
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
        if (this._duoLive() && this.players[1]._duoDownT == null) {
            this.players[1].draw(ctx, this.camera, this.level);
        }
        // Active player. During 'in' phase, the incoming character renders
        // with a drop-in offset Y + landing flash via _drawSwapIncoming.
        if (!(this._duoLive() && this.player._duoDownT != null)) {
            this.player.draw(ctx, this.camera, this.level);
        }
        if (this._swapAnimPhase === 'in') {
            this._drawSwapIncoming(ctx);
        }
        // R330: gate draws OVER the player so the player can't walk past it
        // visually. drawNameTag is drawn last in the play-draw chain so
        // the "LAIR NAME" banner sits over everything.
        if (this._bossLair) this._bossLair.drawGate(ctx, this.camera);
        // The front half of a hiding spot goes over the player and tall enemies, so the
        // hidden read is sold. Small enemies, mines, shots and pickups pass in front of it.
        this.level.drawGrassForeground(ctx, this.camera);
        this.pickups.drawInFront(ctx, this.camera, this.level);
        this.enemies.drawInFront(ctx, this.camera, this.level);
        particles.draw(ctx, this.camera);
        particles.drawFloats(ctx, this.camera, drawText, drawTextOutlined);
        this.parallax.drawFront(ctx, this.camera);
        // R696: BLACKOUT endless mutator — draw-only darkness with a light
        // pocket per live fighter. Only while the mutated wave is live;
        // breathers/relic drafts get the lights back. Sits under the flash
        // overlay + HUD so hits and readouts still read. R701: composed on a
        // cached offscreen canvas so duo's two pockets UNION (destination-out
        // punches) instead of two gradient washes stacking into double-dark;
        // solo output is pixel-identical (0.86*(1-src) is the same ramp).
        if (this.endlessMode && this._endless?.mutator?.id === 'blackout'
            && this._endless.state === 'active') {
            if (!this._blackoutCnv) {
                this._blackoutCnv = document.createElement('canvas');
                this._blackoutCnv.width = GAME.W;
                this._blackoutCnv.height = GAME.H;
            }
            const bctx = this._blackoutCnv.getContext('2d');
            bctx.globalCompositeOperation = 'source-over';
            bctx.clearRect(0, 0, GAME.W, GAME.H);
            bctx.fillStyle = 'rgba(0,0,0,0.86)';
            bctx.fillRect(0, 0, GAME.W, GAME.H);
            bctx.globalCompositeOperation = 'destination-out';
            const fighters = this._duoLive()
                ? this.players.filter(p => p && p._duoDownT == null)
                : [this.player];
            for (const p of fighters) {
                const px = p.x + p.w / 2 - this.camera.x;
                const py = p.y + p.h / 2 - this.camera.y;
                const g = bctx.createRadialGradient(px, py, 26, px, py, 92);
                g.addColorStop(0, 'rgba(0,0,0,1)');
                g.addColorStop(1, 'rgba(0,0,0,0)');
                bctx.fillStyle = g;
                bctx.fillRect(0, 0, GAME.W, GAME.H);
            }
            ctx.drawImage(this._blackoutCnv, 0, 0);
        }
        this._drawScreenFlash();
        // Soft corner vignette — subtly darkens the screen edges so the eye
        // gravitates to the gameplay center. r102: peak edge alpha dropped
        // from 0.22 (0.55 × 0.4) to ~0.15 (0.42 × 0.35) after the r100/r101
        // darken cuts. Vignette is now framing, not the dominant dim layer.
        if (!this._playVignette) {
            const g = ctx.createRadialGradient(
                GAME.W / 2, GAME.H / 2, GAME.H * 0.35,
                GAME.W / 2, GAME.H / 2, GAME.W * 0.75
            );
            g.addColorStop(0, 'rgba(0,0,0,0)');
            g.addColorStop(1, 'rgba(0,0,0,0.42)');
            this._playVignette = g;
        }
        ctx.save();
        ctx.globalAlpha = 0.35;
        ctx.fillStyle = this._playVignette;
        ctx.fillRect(0, 0, GAME.W, GAME.H);
        ctx.restore();
        // Combo-tier vignette pulse — at high combo tiers, layer a warm
        // colored edge glow over the standard vignette so the player FEELS
        // the "in the zone" state without needing to look at the HUD.
        // Tier 1 (10+): faint gold; tier 2 (25+): warmer orange;
        // tier 3 (50+): white-hot. Pulses with a slow sine.
        const c = this.player?.combo || 0;
        const cTier = c >= 50 ? 3 : c >= 25 ? 2 : c >= 10 ? 1 : 0;
        if (cTier > 0) {
            if (!this._comboVignettes) this._comboVignettes = {};
            if (!this._comboVignettes[cTier]) {
                const COLORS = [
                    null,
                    'rgba(255, 224, 112, 0.18)',
                    'rgba(255, 144, 48, 0.24)',
                    'rgba(255, 255, 255, 0.32)',
                ];
                const g = ctx.createRadialGradient(
                    GAME.W / 2, GAME.H / 2, GAME.H * 0.32,
                    GAME.W / 2, GAME.H / 2, GAME.W * 0.7
                );
                g.addColorStop(0, 'rgba(0,0,0,0)');
                g.addColorStop(1, COLORS[cTier]);
                this._comboVignettes[cTier] = g;
            }
            // R648: reduced-motion freezes the pulse — hold a steady alpha so
            // the "in the zone" glow still reads but doesn't throb.
            const pulse = options.get('reducedMotion')
                ? 0.5
                : (Math.sin(performance.now() * 0.005) + 1) * 0.5;
            ctx.save();
            ctx.globalAlpha = 0.55 + pulse * 0.35;
            ctx.globalCompositeOperation = 'lighter';
            ctx.fillStyle = this._comboVignettes[cTier];
            ctx.fillRect(0, 0, GAME.W, GAME.H);
            ctx.restore();
        }
        // R213: suppress HUD when a sub-menu is open (OPTIONS/
        // ACHIEVEMENTS/SOUNDTRACK/GALLERY). _drawPlay is called as the
        // backdrop for those scenes, but the HUD it normally paints
        // collides with the panel title row — lives, score, and timer
        // visibly overlap the "ACHIEVEMENTS" / "SOUNDTRACK" headers.
        // The PAUSE menu has its own framed overlay so the HUD doesn't
        // intrude there, but it's a freebie to suppress consistently. The
        // results of a stage have the screen to themselves as well.
        const subMenuOpen = this.scene === SCENE.OPTIONS
            || this.scene === SCENE.STAGE_CLEAR
            || this.scene === SCENE.CONTROLS
            || this.scene === SCENE.ACHIEVEMENTS
            || this.scene === SCENE.SOUNDTRACK
            || this.scene === SCENE.GALLERY;
        const showBoss = this.scene === SCENE.PLAY || this.scene === SCENE.PAUSE;
        if (!subMenuOpen) {
            if (this.scene === SCENE.PLAY) {
                const duoHud = this._duoLive();
                const cornerEnd = this._hudCornerEnd();
                const dangerPortrait = this.player.hp <= 2 || (this.player.rageFrames || 0) > 0;
                const rightTop = cornerEnd + (dangerPortrait ? 36 : 8);
                if (!this._hasRequiredExitKey()) {
                    drawObjectiveMarker(ctx, exitKeyMarker(this.pickups.pickups, this.camera, rightTop));
                }
                drawObjectiveMarker(ctx, bossMarker(this.boss || this.enemies.activeMiniBoss(), this.camera, rightTop));
                drawIncomingThreats(ctx, incomingThreats(this.enemies.bullets,
                    duoHud ? this.players : [this.player], this.camera, this.level,
                    cornerEnd + (dangerPortrait ? 32 : 10)));
            }
            // Under the HUD, so health and weapon stay readable while it is up.
            if (this._bossEntrance?.age) this._drawBossEntrance();
            drawHUD(ctx, {
                player: this.player,
                lives: this.coopMode ? this.sharedLives : this.player.lives,
                score: this.player.score,
                time: this.totalTime,
                boss: showBoss ? (this.boss || this.enemies.activeMiniBoss()) : null,
                camera: this.camera,
                training: this.trainingMode,
                bossRush: this.bossRushMode,
                timeTrial: this.timeTrialMode,
                stageTime: this.stageTime,
                bestBossRushTime: achievements.stats[this._bestKey('BossRushTime')],
                bestTimeTrialTime: achievements.stats[this._bestKey('TimeTrialTime')],
                daily: this.dailyMode ? this.dailyChallenge : null,
                endless: this.endlessMode ? {
                    wave: this._endless?.wave || 0,
                    state: this._endless?.state,
                    bannerT: this._endless?.bannerT || 0,
                    // R705: duo endless has its own best-wave ladder.
                    best: (this.coopMode && this.duoMode)
                        ? (achievements.stats?.bestDuoEndlessWave || 0)
                        : (achievements.stats?.bestEndlessWave || 0),
                    mutator: this._endless?.mutator || null,
                } : null,
                // R701: the co-op corner HUD (TAG and DUO) owns the top-right
                // y=31..58 band, so whatever else is drawn there shifts below it.
                coopHud: this.coopMode,
                announcing: this._announcing(),
            });
            // Ghost pace delta — a tiny "+1.2s / −0.8s vs your best" readout so
            // the ghost is useful even when it's off-screen. Only while the
            // ghost is live and not in co-op (that corner holds the tag HUD).
            if (this._ghostActive && ghost.playing && !this.coopMode && this.scene === SCENE.PLAY
                && !this._announcing() && !achievements.activeBanner()) {
                this._drawGhostPace(ctx);
            }
            if (this._ghostFinishFlash > 0 && !this.coopMode && this.scene === SCENE.PLAY) {
                this._drawGhostFinishFlash(ctx);
            }
            // R568 co-op slice 1: tag-cooldown indicator. Shows "TAG: READY"
            // or "TAG: Ns" countdown in the upper-right under the score.
            // Tiny — just so the player knows when they can tag. Slice 2
            // upgrades to a full P2 portrait + HP bar.
            // R698: duo HUD — replaces the tag block (no tagging in duo).
            // P2 status + shared lives + down countdowns in the same corner.
            if (this._duoLive()) {
                const x = GAME.W - 4, back = '#0a0612';
                let y = 32;                     // clear of the clock and its plate
                const [pA, pB] = this.players;
                if (pB._duoDownT != null) {
                    const label = pB._duoDownT > 0
                        ? `P2 IN ${Math.ceil(pB._duoDownT / 60)}s` : 'P2 DOWN';
                    // R700: green while the partner is on the soul reviving.
                    const boost = pB._duoDownT > 0 && pB._duoReviveBoost;
                    drawTextOutlined(ctx, label, x, y, boost ? '#7cf49a' : '#ff6080', back, 1, 'right');
                } else {
                    drawTextOutlined(ctx, `P2 HP ${Math.max(0, pB.hp)}`,
                             x, y, '#80c0ff', back, 1, 'right');
                }
                // Main HUD shows P1's empty HP bar but not WHY — say it.
                if (pA._duoDownT != null) {
                    const label = pA._duoDownT > 0
                        ? `P1 IN ${Math.ceil(pA._duoDownT / 60)}s` : 'P1 DOWN';
                    const boost = pA._duoDownT > 0 && pA._duoReviveBoost;
                    drawTextOutlined(ctx, label, x, y += 9, boost ? '#7cf49a' : '#ff6080', back, 1, 'right');
                }
                drawTextOutlined(ctx, `LIVES x${this.sharedLives}`,
                         x, y += 9, '#fff', back, 1, 'right');
            } else if (this.coopMode) {
                const x = GAME.W - 4, back = '#0a0612';
                const y = 32;
                const ready = this.tagCooldownT === 0;
                const seconds = Math.ceil(this.tagCooldownT / 60);
                // R568b: low-HP panic flash — when active player is in
                // danger, the TAG line turns red + pulses to telegraph
                // "your partner needs help" (or "you should tag out").
                const active = this.players?.[this.activePlayerIdx];
                const inDanger = active && active.hp <= 2 && active.hp > 0;
                const blink = inDanger ? ((this._swapPanicFlash >> 2) & 1) : 0;
                let label, color;
                if (this._isDown(this.players[1 - this.activePlayerIdx])) {
                    label = 'PARTNER DOWN';
                    color = '#ff6080';
                } else if (ready) {
                    label = inDanger ? 'TAG NOW!' : 'TAG READY';
                    color = inDanger ? (blink ? '#ff4040' : '#ff8080') : '#80ff80';
                } else {
                    label = `TAG ${seconds}s`;
                    // Allow PANIC TAG at ≤1 HP even with cooldown — the
                    // override fires in _tryTagSwap. Surface it in the HUD.
                    if (active && active.hp <= 1) {
                        label = blink ? 'PANIC!' : `TAG ${seconds}s`;
                        color = '#ff4040';
                    } else {
                        color = '#a08090';
                    }
                }
                drawTextOutlined(ctx, label, x, y, color, back, 1, 'right');
                // Active player badge below
                const idxColor = this.activePlayerIdx === 0 ? '#ffe070' : '#80c0ff';
                drawTextOutlined(ctx,
                         this.activePlayerIdx === 0 ? '<P1>' : '<P2>',
                         x, y + 9, idxColor, back, 1, 'right');
                // Shared lives readout
                drawTextOutlined(ctx, `LIVES x${this.sharedLives}`,
                         x, y + 18, '#fff', back, 1, 'right');
            }
        }
        // R330: boss-lair name tag (banner at top of screen during lair entry).
        // Not under the boss's own banner or a trophy, which hang in the same place.
        if (this._bossLair && !this._bossBannerUp() && !achievements.activeBanner()) this._bossLair.drawNameTag(ctx);
        // Training-ground zone banners — floating instructional text per zone.
        if (this.trainingMode) this._drawTrainingBanners();
        this.weaponGuidance.draw(ctx, this._weaponGuideContext());
        // First-stage demo hint — execs see this on their first play.
        // Shows ARROWS/Z/X labels for ~6 seconds, then fades. Stage-1 only,
        // first run only (gated on stageTime < 360f && currentStage === 1).
        // Hide unconditionally during boss / mini-boss encounters — boss
        // name + HP bar live in the bottom strip and the hint collides
        // with both. By the time a boss spawns the exec has read the hint.
        const _bossActive = (this.boss && this.boss.alive) || this._bossEntrance;
        // R513: show the stage-1 in-game controls hint for ALL players
        // (not just those who skipped READY). Reinforces controls for
        // newcomers in the heat of the action — fades in 30-90, holds
        // until 330, fades out by 420 (~7 seconds total). Veterans don't
        // mind a fading bottom overlay during the first 7 seconds; new
        // players genuinely benefit from the reinforcement.
        // Suppress in Time Trial — player has already beaten the game.
        // Suppress during boss/mini-boss — hint collides with boss bar.
        if (!this.hasExternalControls && !_bossActive && !this.timeTrialMode
            && this.scene === SCENE.PLAY && this.currentStage === 1
            && this.stageTime > 30 && this.stageTime < 420) {
            const t = this.stageTime;
            // Fade in 30-90, hold 90-330, fade out 330-420
            let alpha = 0;
            if (t < 90) alpha = (t - 30) / 60;
            else if (t < 330) alpha = 1;
            else alpha = Math.max(0, (420 - t) / 90);
            alpha *= 0.7; // never fully opaque; ghostly overlay
            ctx.save();
            ctx.globalAlpha = alpha;
            // Bottom-center semi-transparent panel — two-line hint covers
            // the core moves + the special button so execs don't have to
            // dig through the readme to find grapple/dash/grenade.
            const px = GAME.W / 2;
            const py = GAME.H - 12;     // below the ground Clippy stands on
            ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
            ctx.fillRect(px - 96, py - 12, 192, 22);
            ctx.fillStyle = '#604068';
            ctx.fillRect(px - 96, py - 12, 192, 1);
            ctx.fillRect(px - 96, py + 9,  192, 1);
            drawText(ctx, 'ARROWS MOVE   Z JUMP   X SHOOT',   px, py - 6, '#ffe070', 1, 'center');
            drawText(ctx, 'C GRAPPLE / DASH   V GRENADE',     px, py + 2, '#c0a0d0', 1, 'center');
            ctx.restore();
        }
        // R336: sewer → lab cinematic overlay. While _pipelineCineT is
        // ticking (0..90), paint a black fade + 'DESCENDING' text card so
        // the bg-swap reads as a real transition instead of a hard cut.
        if (this._pipelineCineT != null) {
            const t = this._pipelineCineT;
            // Fade curve: 0→1 over frames 0-30, hold at 1 for 30-60,
            // then 1→0 over 60-90.
            let alpha;
            if (t < 30) alpha = t / 30;
            else if (t < 60) alpha = 1;
            else alpha = (90 - t) / 30;
            ctx.fillStyle = `rgba(0,0,0,${alpha.toFixed(3)})`;
            ctx.fillRect(0, 0, GAME.W, GAME.H);
            // Mid-card text — 'DESCENDING' subtitle while screen is black
            if (t >= 28 && t <= 60) {
                const textAlpha = t < 35 ? (t - 28) / 7 : t > 55 ? (60 - t) / 5 : 1;
                ctx.globalAlpha = Math.max(0, Math.min(1, textAlpha));
                drawText(ctx, 'DESCENDING', GAME.W / 2, GAME.H / 2 - 4, '#80c060', 1, 'center');
                drawText(ctx, '...DEEPER...', GAME.W / 2, GAME.H / 2 + 6, '#506040', 1, 'center');
                ctx.globalAlpha = 1;
            }
        }
        // R520: TARGET DOWN stamp during boss-kill slow-mo, fading over the last 30f.
        if (this._bossKillStampT > 0) {
            this._bossKillStampT--;
            drawStamp(ctx, 'TARGET DOWN', 89 - this._bossKillStampT, this._bossKillStampT, 42);
        }
    }

    // ============== boss intro cinematic ==============
    // Two readable cards hold for the player. A fresh advance can skip each
    // card's reveal after a short breath, then plays its existing exit beat.
    // Buffer an early tap so fast players never need to repeat a lost press.
    _tickBossIntro() {
        if (!this._bossIntro) return;
        const intro = this._bossIntro;
        const villain = (intro.phase || 'villain') === 'villain';
        const sources = this._duoLive() ? [input, input2] : [input];
        const advance = sources.some(src => ['shoot', 'jump', 'start'].some(action => src.isPressed(action)));
        if (advance || intro.autoAdvance) intro.advancePending = true;
        const minRead = villain ? 30 : 20;
        const holdAt = villain ? 110 : 50;
        const exitAt = villain ? 130 : 60;
        const endAt = villain ? 150 : 80;
        if (!intro.released && intro.advancePending && intro.age >= minRead) {
            intro.released = true;
            intro.advancePending = false;
            intro.age = exitAt;
        }
        if (intro.age < holdAt || intro.released) {
            intro.age++;
            if (villain && intro.age === 20) audio.sfx('bossEntrance');
            if (!villain && intro.age === 12) audio.sfx('gunCock');
        }
        if (intro.age >= endAt) {
            if (villain) {
                intro.phase = 'counter';
                intro.age = 0;
                intro.released = false;
                intro.advancePending = false; // one deliberate press per card
            } else this._finishBossIntro();
        }
    }

    _drawBossIntro() {
        if (!this._bossIntro) return;
        if ((this._bossIntro.phase || 'villain') === 'counter') {
            this._drawClippyCounter();
            return;
        }
        const ctx = this.ctx;
        const t = this._bossIntro.age;
        const stg = STAGES[this.currentStage];
        if (!stg) return;
        const bossKey = stg.boss;
        const bark = (this.hero === 'bonzi' && BONZI.bark[stg.boss]) || BOSS_BARK[stg.boss] || ['', ''];
        // Phase ratios
        const slideInF = 20;
        const flashStartF = 130;
        const flashEndF = 145;

        // GAUNTLET / GAUNTLET_FULL have no painted portrait (they're meta
        // bosses made of multiple earlier bosses). Show the first queue boss
        // (COPIER_3000) so the intro reads as "the parade begins".
        const portraitBoss = (bossKey === 'GAUNTLET' || bossKey === 'GAUNTLET_FULL')
            ? 'COPIER_3000' : bossKey;
        const portraitKey = {
            SPINDLER_UZIS: 'doom_boss_spindler_uzis',
            SPINDLER_WHEELCHAIR: 'doom_boss_spindler_wheelchair',
            BONZI: 'boss_bonzi_idle',
            JOBS: 'enemy_jobs',
        }[portraitBoss] || 'boss_' + portraitBoss;

        // Painted boss-room backdrop. Falls back to gameplay scene + dim if the
        // asset is missing. Slight push-in over the cinematic gives the shot life.
        const frame = BOSS_FRAME[bossKey] || BOSS_FRAME.BALLMER;
        const painted = this._drawBossPainting(bossKey, frame.view, 1 + Math.min(0.08, t * 0.00055));
        if (!painted) {
            if (sprites.images.get(portraitKey)) this._drawPlay();
            else {
                // Neither picture has arrived: his name alone, on the dark.
                ctx.fillStyle = '#08040e';
                ctx.fillRect(0, 0, GAME.W, GAME.H);
            }
        }
        const alone = painted && !frame.at;   // he is in the painting: no second one in front

        // Scene dim — r101 dropped from 0.35 → 0.18 peak. It sets the figure in
        // front off from the room behind.
        const PEAK = alone ? 0 : 0.18;
        let dim;
        if (t < slideInF) dim = (t / slideInF) * PEAK;
        else if (t < flashStartF) dim = PEAK;
        else if (t < flashEndF) dim = PEAK - ((t - flashStartF) / (flashEndF - flashStartF)) * PEAK;
        else dim = 0;
        ctx.fillStyle = `rgba(0,0,0,${dim.toFixed(3)})`;
        ctx.fillRect(0, 0, GAME.W, GAME.H);

        // Letterbox bars — full at age 20, full hold, retract during flash
        const barMax = BOSS_BAR;
        let barH = 0;
        if (t < slideInF) barH = (t / slideInF) * barMax;
        else if (t < flashStartF) barH = barMax;
        else if (t < flashEndF) barH = (1 - (t - flashStartF) / (flashEndF - flashStartF)) * barMax;
        else barH = 0;
        ctx.fillStyle = 'rgba(8, 4, 14, 0.92)';
        ctx.fillRect(0, 0, GAME.W, barH);
        ctx.fillRect(0, GAME.H - barH, GAME.W, barH);
        // Accent strips on bars
        if (barH > 4) {
            ctx.fillStyle = '#a82020';
            ctx.fillRect(0, barH - 1, GAME.W, 1);
            ctx.fillRect(0, GAME.H - barH, GAME.W, 1);
        }

        // Boss portrait — slides in from the right between t=20 and t=50, pixel
        // for pixel as in the fight, and stands in his room.
        const slideStart = 20, slideEnd = 50;
        if (!alone && t > slideStart) {
            const img = sprites.images.get(portraitKey);
            const [atX, feet] = frame.at || [190, 185];
            const k = Math.min(1, (t - slideStart) / (slideEnd - slideStart));
            const slide = Math.round((GAME.W + 20) * (1 - k) * (1 - k));   // ease-out
            const bob = t >= slideEnd ? Math.round(Math.sin((t - slideEnd) * 0.10)) : 0;
            if (img) {
                ctx.imageSmoothingEnabled = false;
                // He stands at the right edge, so he has to look into the picture.
                sprites.draw(ctx, portraitKey, Math.round(atX - img.width / 2) + slide, feet - img.height + bob, FACES_RIGHT.has(portraitBoss));
            }
        }

        // Name + tagline on the upper bar, the 2-line villain bark on the lower one,
        // so nothing is printed over a face. Reveals after the portrait lands.
        if (t > slideEnd && t < flashStartF) {
            ctx.globalAlpha = Math.min(1, (t - slideEnd) / 25);
            drawTextOutlined(ctx, this._bossName(stg.boss),
                             GAME.W / 2, 6, '#ff5050', '#1a0000', 2, 'center');
            if (stg.tagline) drawText(ctx, stg.tagline, GAME.W / 2, 25, '#ffe070', 1, 'center');
            // Bark — second wave reveal, lines stagger
            for (let i = 0; i < 2; i++) {
                ctx.globalAlpha = Math.max(0, Math.min(1, (t - slideEnd - 20 - i * 20) / 20));
                drawTextOutlined(ctx, bark[i] || '', GAME.W / 2, 193 + i * 10, '#f0dcff', '#12041c', 1, 'center');
            }
            ctx.globalAlpha = 1;
        }

        // WARNING flash — pulses red full-screen between 130 and 145
        if (t >= flashStartF && t < flashEndF) {
            const k = (t - flashStartF) / (flashEndF - flashStartF);
            const flash = Math.sin(k * Math.PI) * 0.55;
            ctx.fillStyle = `rgba(255, 30, 30, ${flash.toFixed(3)})`;
            ctx.fillRect(0, 0, GAME.W, GAME.H);
            drawTextOutlined(ctx, 'WARNING', GAME.W / 2, GAME.H / 2 - 4,
                             '#fff', '#a82020', 3, 'center');
        }

        if (t >= 20 && t < flashStartF && !this._bossIntro.released) {
            drawTextOutlined(ctx, `${actionPrompt(input.activeDevice === 'touch' ? 'shoot' : 'confirm', { compact: true })}  NEXT`, GAME.W - 12, GAME.H - 10,
                             '#ffe070', '#1a0000', 1, 'right');
        }
    }

    // R199: procedural cinematic rifle helper removed. User feedback:
    // "stop with anything procedural. we need sprites." The counter-slide
    // will use a painted Clippy-with-gun pose once the Local Howl run-cycle
    // sheet lands (any of its frames will show Clippy holding the rifle —
    // pick one for the portrait).

    // The painting of a boss between the bars, framed by BOSS_FRAME. False if it
    // has not arrived.
    _drawBossPainting(boss, [share, left, top, mirrored], zoom) {
        const key = boss === 'BONZI' ? 'bonzi_boss_plate'
            : 'boss_intro_' + (boss === 'GAUNTLET_FULL' ? 'GAUNTLET' : boss);
        const img = sprites.images.get(key);
        if (!img) return false;
        const ctx = this.ctx, s = GAME.W / (share * img.width);
        ctx.save();
        ctx.translate(GAME.W / 2, BOSS_BAR);   // zooms from the top, so his head stays clear of the bar
        ctx.scale(mirrored ? -zoom : zoom, zoom);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, -left * img.width * s - GAME.W / 2, -top * img.height * s, img.width * s, img.height * s);
        ctx.restore();
        return true;
    }

    // R157: Clippy counter-slide — mirror of the villain slide. 80f total.
    //   0-15   bars hold + Clippy portrait slides in from the LEFT
    //   15-50  name + tagline + counter-bark typewriter
    //   50-70  hold
    //   70-80  bars retract + fade out into PLAY
    // In P8 Bonzi meets the copy they made of him.
    _bossName(kind) { return kind === 'BONZI' && this.hero === 'bonzi' ? 'COPY OF BONZI' : BOSS_DISPLAY_NAME[kind] || kind; }

    _drawClippyCounter() {
        if (!this._bossIntro) return;
        const ctx = this.ctx;
        const t = this._bossIntro.age;
        const stg = STAGES[this.currentStage];
        const own = this.hero === 'bonzi' ? BONZI : null;
        const counter = own?.answer[stg.boss] ? [own.answer[stg.boss]] : CLIPPY_COUNTER_BARK[stg.boss] || ['', ''];
        const fadeOutF = 70;
        const totalF = 80;

        // The same painting, framed on Clippy: he takes the left, the boss is
        // behind him on the right. The push-in goes on.
        if (!this._drawBossPainting(stg.boss, (BOSS_FRAME[stg.boss] || BOSS_FRAME.BALLMER).reply,
            1 + Math.min(0.04, t * 0.0005))) this._drawPlay();

        // The room steps back a little behind the hero.
        const PEAK = 0.3;
        let dim = PEAK;
        if (t >= fadeOutF) dim = PEAK - ((t - fadeOutF) / (totalF - fadeOutF)) * PEAK;
        ctx.fillStyle = `rgba(0,0,0,${dim.toFixed(3)})`;
        ctx.fillRect(0, 0, GAME.W, GAME.H);

        // Letterbox bars carry through, then retract.
        const barMax = BOSS_BAR;
        let barH = barMax;
        if (t >= fadeOutF) barH = (1 - (t - fadeOutF) / (totalF - fadeOutF)) * barMax;
        ctx.fillStyle = 'rgba(8, 4, 14, 0.92)';
        ctx.fillRect(0, 0, GAME.W, barH);
        ctx.fillRect(0, GAME.H - barH, GAME.W, barH);
        // Accent strip in Clippy's blue this time so the eye knows the
        // protagonist owns this beat.
        if (barH > 4) {
            ctx.fillStyle = own ? own.strip : '#3070c0';
            ctx.fillRect(0, barH - 1, GAME.W, 1);
            ctx.fillRect(0, GAME.H - barH, GAME.W, 1);
        }

        // Clippy slides in from the LEFT, painted large, with the gun he is about
        // to use. If that picture is still on its way another one stands in, and
        // before any of them is here the small soldier he used to be on this card.
        const slideEnd = 15;
        const gun = String(this._doomEngine?.player?.weapon || (this.players[0] || this.player)?.weapon || 'MG').toUpperCase();
        const hero = own ? sprites.images.get('bonzi_card') : sprites.images.get('clippy_card_' + gun) || sprites.images.get('clippy_card_MG')
            || sprites.images.get('clippy_card_SHOTGUN');
        const k = Math.min(1, t / slideEnd);
        const slide = -Math.round(160 * (1 - k) * (1 - k));
        const bob = t >= slideEnd ? Math.round(Math.sin((t - slideEnd) * 0.10)) : 0;
        ctx.imageSmoothingEnabled = false;
        if (hero) ctx.drawImage(hero, 8 + slide, 186 - hero.height + bob);
        else {
            const img = sprites.images.get('idle');
            if (img) ctx.drawImage(img, 12 + slide, 184 - img.height * 2 + bob, img.width * 2, img.height * 2);
        }

        // Name, tagline and counter-bark on the bars (mirrors villain layout).
        // 'CLIPPY' stays as the canonical name even on stage 6 where the
        // antagonist is also named "CLIPPY 2" — the player is always CLIPPY.
        if (t > slideEnd && t < fadeOutF) {
            ctx.globalAlpha = Math.min(1, (t - slideEnd) / 12);
            drawTextOutlined(ctx, own ? own.name : 'CLIPPY', GAME.W / 2, 6, own ? own.colour : '#80c0ff', own ? own.dark : '#001020', 2, 'center');
            drawText(ctx, own ? own.tagline : 'NO MORE WORD DOCUMENTS', GAME.W / 2, 25, '#ffe070', 1, 'center');
            // Counter-bark reveal — single line for now (matches one-liner taunt).
            ctx.globalAlpha = Math.max(0, Math.min(1, (t - slideEnd - 12) / 15));
            drawTextOutlined(ctx, counter[0] || '', GAME.W / 2, 197, own ? own.line : '#c0e0ff', own ? own.dark : '#001020', 1, 'center');
            ctx.globalAlpha = 1;
        }

        // R173: continue prompt mirrored to the LEFT this time.
        if (t >= 12 && t < fadeOutF && !this._bossIntro.released) {
            drawTextOutlined(ctx, `${actionPrompt(input.activeDevice === 'touch' ? 'shoot' : 'confirm', { compact: true })}  FIGHT`, 12, GAME.H - 10,
                             '#80c0ff', '#001020', 1, 'left');
        }
    }

    // Where the right-hand column of the HUD ends (partner, mode clock, waves).
    _hudCornerEnd() {
        return hudCornerEnd({ endless: this.endlessMode, coop: this.coopMode, timed: this.bossRushMode || this.timeTrialMode });
    }

    _bossBannerUp() {
        const e = this._bossEntrance;
        return !!e && e.age < e.shown;
    }

    // The name of a boss or a wave is up. Trophies wait their turn.
    _announcing() {
        return this._bossBannerUp() || this._endless?.bannerT > 0;
    }

    // Boss entrance overlay — see _triggerBossEntrance for phase timings. The
    // fight is already on, so the name hangs right under the HUD, above the
    // boss's head, and covers nobody.
    _drawBossEntrance() {
        const ctx = this.ctx;
        const { age: t, isMini, shown } = this._bossEntrance;
        const boss = this.boss || this.enemies.activeMiniBoss();
        if (!boss || t >= shown) return;
        // Red flash (full boss only)
        if (!isMini && t < 12 && !options.get('reducedMotion')) {
            ctx.fillStyle = `rgba(255, 40, 40, ${0.3 * (1 - t / 12)})`;
            ctx.fillRect(0, 0, GAME.W, GAME.H);
        }
        const IN = 8, OUT = 18;
        const plateH = isMini ? 24 : 32;
        const top = this._hudCornerEnd() + 2 - Math.round(Math.max(0, 1 - t / IN) * 6);
        ctx.save();
        ctx.globalAlpha = Math.min(1, t / IN, (shown - t) / OUT);
        ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
        ctx.fillRect(0, top, GAME.W, plateH);
        ctx.fillStyle = isMini ? '#604030' : '#a82020';
        ctx.fillRect(0, top, GAME.W, 1);
        ctx.fillRect(0, top + plateH - 1, GAME.W, 1);
        drawTextOutlined(ctx, boss.name || 'BOSS', GAME.W / 2, top + 4,
                         isMini ? '#ffa050' : '#ff5050', '#1a0000',
                         isMini ? 1 : 2, 'center');
        if (boss.tagline) {
            drawText(ctx, boss.tagline, GAME.W / 2, top + (isMini ? 14 : 21), '#ffe070', 1, 'center');
        }
        ctx.restore();
    }

    // Training-ground floating banners. Each banner is anchored at a world-x
    // and fades in as the player approaches, holds while in zone, fades out
    // when they leave. Drawn above the play area, below the HUD.
    _drawTrainingBanners() {
        if (!this._trainingBanners || !this._trainingBanners.length) return;
        if (!this.player) return;
        const ctx = this.ctx;
        const px = this.player.x + this.player.w / 2;
        // Find the nearest banner within ~7-tile (112px) window
        let active = null;
        let bestDist = Infinity;
        for (const b of this._trainingBanners) {
            const d = Math.abs(b.x - px);
            if (d < 112 && d < bestDist) { bestDist = d; active = b; }
        }
        if (!active) return;
        if (bestDist > 100) return;
        // R169: compact corner-tile layout. Prior passes used a big centered
        // panel that always overlapped either Clippy's head or his feet
        // depending on screen position. Drop it to a small top-LEFT card
        // outside the play action — tucked next to the HUD strip so the
        // gameplay area stays unobstructed. Player can still read the tip
        // by glancing up without losing sight of Clippy.
        // {jump}, {special}... become the key, button or touch label in use.
        const lines = (this.hero === 'bonzi' && active.bonzi || active.lines).map(l => l.replace(/\{(\w+)\}/g, (_, action) => actionPrompt(action, { compact: true, scene: controlScene(this) })));
        const lineH = 8;
        const padX = 4, padY = 3;
        const panelW = Math.max(132, ...lines.map(l => textWidth(l) + padX * 2 + 1));
        const panelH = padY * 2 + lines.length * lineH;
        // Sit below the HP bar / TRAINING badge (which end around y=28),
        // left-aligned with the HUD column.
        const panelX = 4;
        const panelY = 32;
        ctx.save();
        ctx.fillStyle = 'rgba(8, 4, 18, 0.88)';
        ctx.fillRect(panelX, panelY, panelW, panelH);
        ctx.fillStyle = '#7af0bf';  // training accent — matches HUD badge
        ctx.fillRect(panelX, panelY, panelW, 1);
        ctx.fillRect(panelX, panelY + panelH - 1, panelW, 1);
        ctx.fillRect(panelX, panelY, 1, panelH);
        ctx.fillRect(panelX + panelW - 1, panelY, 1, panelH);
        // Title row in accent green, body lines in cream. Smaller text so
        // the whole panel stays out of the play area.
        for (let i = 0; i < lines.length; i++) {
            const color = i === 0 ? '#7af0bf' : '#ffe070';
            drawTextOutlined(ctx, lines[i],
                             panelX + padX, panelY + padY + i * lineH,
                             color, '#000', 1, 'left');
        }
        ctx.restore();
    }

    // Today's daily says ONE LIFE. NO CONTINUES.
    _oneLife() {
        return !!(this.dailyMode && this.dailyChallenge?.mods?.oneLife);
    }

    // RESTART STAGE would hand back the day's one life, and on an engine stage
    // that is already won it would pay the same stage out twice.
    _pauseOptions() {
        return this._oneLife() || this._stageCredited
            ? PAUSE_OPTIONS.filter(o => o !== 'RESTART STAGE') : PAUSE_OPTIONS;
    }

    _drawPauseOverlay() {
        const ctx = this.ctx;
        const rows = this._pauseOptions();
        // Fade-in animation — first 14 frames after entering pause ramp the
        // overlay alpha + panel scale from 0 to full. Subtle but reads as
        // "menu opened" rather than "menu teleported in".
        const anim = Math.min(1, (this._pauseAnim = (this._pauseAnim || 0) + 1) / 14);
        const eased = 1 - (1 - anim) * (1 - anim); // ease-out quad
        ctx.fillStyle = `rgba(0,0,0,${0.82 * eased})`;
        ctx.fillRect(0, 0, GAME.W, GAME.H);
        // Framed panel — matches achievements/stage-select look
        const panelX = 36, panelY = 18, panelW = GAME.W - 72, panelH = GAME.H - 36;
        // Scale panel from center: at anim=0 it's a thin slit, at anim=1 full
        const sH = Math.floor(panelH * eased);
        const sY = panelY + Math.floor((panelH - sH) / 2);
        ctx.fillStyle = '#0a0612';
        ctx.fillRect(panelX, sY, panelW, sH);
        // Skip the rest while the panel is still mid-reveal
        if (anim < 0.6) {
            ctx.fillStyle = '#604030';
            ctx.fillRect(panelX, sY, panelW, 1);
            ctx.fillRect(panelX, sY + sH - 1, panelW, 1);
            return;
        }
        ctx.fillStyle = '#604030';
        ctx.fillRect(panelX, panelY, panelW, 1);
        ctx.fillRect(panelX, panelY + panelH - 1, panelW, 1);
        ctx.fillRect(panelX, panelY, 1, panelH);
        ctx.fillRect(panelX + panelW - 1, panelY, 1, panelH);

        drawTextOutlined(ctx, 'PAUSED', GAME.W / 2, panelY + 8, '#ffe070', '#a82020', 2, 'center');

        // R612: relic loadout (computed up here so the glance row can yield
        // its tagline/target lines to the relic block when relics are held).
        const heldRelics = this.runRelics?.length
            ? this.runRelics.map(id => RELICS.find(r => r.id === id)).filter(Boolean)
            : [];
        // Two names per line stay inside the panel; the pool is 6 so this is at
        // most three lines.
        const relicLines = [];
        for (let i = 0; i < heldRelics.length; i += 2) {
            relicLines.push(heldRelics.slice(i, i + 2).map(r => r.name).join('  '));
        }
        // In the first-person stages keys and guns need the third line.
        if (this._doomMode && relicLines.length > 2) relicLines.splice(1, 9, `AND ${heldRelics.length - 2} MORE`);

        // Glance row — current stage + score
        const stage = this.currentStage ? STAGES[this.currentStage] : null;
        // The panel is 29 letters wide; a longer tagline takes two lines.
        const tagLines = stage?.tagline && !heldRelics.length ? this._wrapLabel(stage.tagline, 28) : [];
        if (stage) {
            const name = `${stage.displayId} / ${stage.name}`;
            drawText(ctx, textWidth('STAGE ' + name) > panelW - 8 ? name : 'STAGE ' + name, GAME.W / 2, panelY + 28, '#80a0c0', 1, 'center');
            // R480: tagline + boss preview — sells the pause as a moment to
            // catch your breath and re-orient. R612: yield these two lines to
            // the relic loadout block when relics are held, so the panel's
            // vertical budget stays the same as the no-relic case.
            tagLines.forEach((line, i) => drawText(ctx, line, GAME.W / 2, panelY + 38 + i * 9, '#a890b0', 1, 'center'));
            if (stage.boss && !heldRelics.length) {
                drawText(ctx, 'TARGET: ' + (stage.boss === 'BONZI' ? this._bossName('BONZI') : stage.boss.replace(/_/g, ' ')),
                         GAME.W / 2, panelY + (tagLines.length > 1 ? 56 : 47), '#ff8060', 1, 'center');
            }
            // R612: relic loadout block fills the tagline/target slot.
            if (heldRelics.length) {
                drawText(ctx, 'RELICS HELD', GAME.W / 2, panelY + 38, '#b090d0', 1, 'center');
                for (let i = 0; i < relicLines.length; i++) {
                    drawText(ctx, relicLines[i], GAME.W / 2, panelY + 47 + i * 8, '#ffd060', 1, 'center');
                }
            }
            // R505: Doom mode shows one compact inventory row in the pause
            // overlay — KEYS [r][y][b] · GUNS MG SHOT SAW BFG on one line.
            if (this._doomMode && this._doomEngine?.player) {
                const dp = this._doomEngine.player;
                const invY = panelY + (stage.boss ? 66 : 56);
                const wKeys = ['mg', 'shotgun', 'chainsaw', 'bfg'];
                const wNames = ['MG', 'SHOT', 'SAW', 'BFG'];
                const gunsWidth = wNames.reduce((s, n) => s + n.length * 6 + 4, 0);
                const totalWidth = 20 + 32 + 12 + gunsWidth;
                let ix = (GAME.W - totalWidth) / 2;
                drawText(ctx, 'KEY', ix, invY, '#808090', 1, 'left');
                ix += 20;
                for (const color of ['red', 'yellow', 'blue']) {
                    ctx.fillStyle = this._doomEngine.keys.has(color)
                        ? (color === 'red' ? '#ff4040' : color === 'yellow' ? '#ffff40' : '#4080ff')
                        : '#202028';
                    ctx.fillRect(ix, invY + 1, 6, 6);
                    ix += 10;
                }
                ix += 6;
                for (let i = 0; i < 4; i++) {
                    const w = dp.weapons[wKeys[i]];
                    const isActive = (dp.weaponIdx === i);
                    const col = isActive ? '#ffe070' : (w.owned ? '#ffffff' : '#404048');
                    drawText(ctx, wNames[i], ix, invY, col, 1, 'left');
                    ix += wNames[i].length * 6 + 4;
                }
            }
        }

        // R505: bump startY by one row (~10px) when Doom inventory row is
        // shown so menu options don't sit on top of the keys/guns line.
        // R612: the relic block reuses the tagline/target slot, so only the
        // lines after the first need an extra push. Doom has room for a second.
        const bump = this._doomMode ? 0 : Math.max(0, Math.max(relicLines.length, tagLines.length) - 1) * 8;
        const startY = panelY + (this._doomMode ? 78 : 58) + bump;
        // R505: compress row spacing in Doom mode so all 6 options + the
        // controls strip + footer still fit inside the existing panelH.
        // R612: also compress when a 2-line relic loadout is shown so the
        // pushed-down menu + controls + footer stay inside the panel.
        // Row heights chosen so 7 options + the 2-row controls strip + footer
        // always clear the footer at panelY+panelH-8 (=198), in every mode:
        // normal (startY 58), Doom (startY 78), 2 or 3 lines above (startY 66, 74).
        const pauseRowH = (this._doomMode || bump) ? 11 : 14;
        for (let i = 0; i < rows.length; i++) {
            const y = startY + i * pauseRowH;
            this._menuTarget(SCENE.PAUSE, panelX + 12, y - 2, panelW - 24, pauseRowH,
                () => { this.pauseIndex = i; });
            const isSel = i === this.pauseIndex;
            if (isSel) {
                const phase = Math.sin((this._pausePulse = (this._pausePulse || 0) + 1) * 0.18) * 0.5 + 0.5;
                ctx.fillStyle = `rgb(${160 + Math.floor(phase * 40)},${16},${32})`;
                ctx.fillRect(panelX + 12, y - 2, panelW - 24, 12);
                drawText(ctx, '>', panelX + 18, y, '#ffe070', 1, 'left');
                drawText(ctx, '<', panelX + panelW - 24, y, '#ffe070', 1, 'left');
            }
            const asking = isSel && this._pauseArmed === rows[i];
            drawText(ctx, asking ? PAUSE_CONFIRM[rows[i]] : rows[i], GAME.W / 2, y, asking ? '#ffe070' : isSel ? '#fff' : '#c0a0d0', 1, 'center');
        }

        // R208: controls reference — Milos playtest #6 asked for a way to
        // check key bindings without leaving the run. R554: previously
        // rendered a 'CONTROLS' header + 2 rows + footer, where the last
        // row (JUMP/SPACE/GRENADE/V) overlapped the footer at panelY +
        // panelH - 8 across all modes (worst in Doom mode where startY
        // is bumped to leave room for the inventory inline). Now:
        //  - dropped the 'CONTROLS' header line (rows are self-labeled)
        //  - reduced spacing above first row from 16 → 8
        //  - layout: row 0 → row 1 → footer with 9px gaps (letters are 7 high)
        const ctrlY = startY + rows.length * pauseRowH + 2;
        pauseHelp(controlScene(this)).forEach((line, i) => drawText(ctx, line, GAME.W / 2, ctrlY + i * 9, '#bcb0c9', 1, 'center'));

        drawText(ctx, menuPrompt({ compact: true }), GAME.W / 2, panelY + panelH - 10, DIM, 1, 'center');
    }

    _tickPause() {
        if (this.bossPractice.active) { this.bossPractice.tickPause(); return; }
        // In DUO the other one is still fighting when the picture stops. His shots must not
        // choose here, as on the GAME OVER screen, or he resumes the game or quits the run: not
        // from the keys and the mouse, and from the controller see setDuoActive(). And if both
        // ask for the pause, it stays one.
        const age = ++this._pausedT, still = this.coopMode && this.duoMode && this._stillFiring(age) && age < 180;
        if (still && age < 15) return;
        if (input.isPressed('pause')) {
            // R566p: dedicated pauseExit whoosh (rising bandpass + sub
            // kick) replacing the generic UI 'pause' click. "World resuming."
            audio.sfx('pauseExit');
            // R489: respect the origin scene so unpausing on FPS/BEAT/DOOM
            // returns to the correct engine instead of dropping into the
            // platformer's PLAY scene (which has no level for those stages
            // and renders as a black void).
            this.scene = this._pauseReturnScene || SCENE.PLAY;
            return;
        }
        const rows = this._pauseOptions();
        if (input.isPressed('up'))   { this.pauseIndex = (this.pauseIndex + rows.length - 1) % rows.length; this._pauseArmed = null; audio.sfx('select'); }
        if (input.isPressed('down')) { this.pauseIndex = (this.pauseIndex + 1) % rows.length; this._pauseArmed = null; audio.sfx('select'); }
        if (!still && (input.isPressed('shoot') || input.isPressed('jump')) || input.isPressed('start')) {
            const sel = rows[this.pauseIndex];
            if (PAUSE_CONFIRM[sel] && this._pauseArmed !== sel) { this._pauseArmed = sel; audio.sfx('select'); return; }
            this._pauseArmed = null;
            audio.sfx('menu');
            if (sel === 'RESUME') {
                // R566p: pauseExit whoosh on resume too — matches the
                // tactile beat of unpausing via the menu.
                audio.sfx('pauseExit');
                // R351: return to whichever play scene we paused from
                // (PLAY / FPS_PLAY / BEAT_PLAY), not blindly to PLAY.
                this.scene = this._pauseReturnScene || SCENE.PLAY;
                // Music may be paused after a tab-switch auto-pause; the
                // playTrack call is idempotent (returns early if already
                // on this track + playing), so it's safe to always call.
                const stg = STAGES[this.currentStage];
                if (this._pauseTrack || stg) audio.playTrack(this._pauseTrack || stg.music);
            }
            // Restart the current stage from scratch (fresh player/level via the
            // canonical _startStage path, which routes through STAGE_INTRO/READY).
            // Run-level state (relics, run timer) is intentionally left intact —
            // this restarts the STAGE, not the whole run (that's QUIT TO TITLE).
            // What the abandoned attempt earned goes back, or stage 1 could be
            // replayed forever for the boards that sort by score. Its difficulty
            // goes with it: starting on EASY by mistake must not cost the run.
            else if (sel === 'RESTART STAGE') {
                audio.sfx('pauseExit');
                audio.stopTrack();
                if (this.player) Object.assign(this.player, this._stageStart);
                this._runDifficulty = this._stageStartDifficulty;
                this._lifePrev = null;   // lifetime stats: that kill count just dropped
                this._startStage(this.currentStage);
            }
            // R211: arm sub-menus to return to PAUSE since we entered
            // from an in-game pause (live player/level state underneath).
            else if (sel === 'OPTIONS') { this._menuReturnScene = SCENE.PAUSE; this.scene = SCENE.OPTIONS; this.optionsIndex = 0; }
            else if (sel === 'ACHIEVEMENTS') { this._menuReturnScene = SCENE.PAUSE; this.scene = SCENE.ACHIEVEMENTS; this.achievementsIndex = 0; }
            else if (sel === 'SOUNDTRACK') {
                this._menuReturnScene = SCENE.PAUSE;
                this.scene = SCENE.SOUNDTRACK;
                this.soundtrackIndex = 0;
                // Stash whatever was playing so we can restore on close
                this._soundtrackResumeTrack = this._pauseTrack
                    || (this.currentStage ? STAGES[this.currentStage]?.music : 'title');
            }
            else if (sel === 'SCENE GALLERY') {
                this._menuReturnScene = SCENE.PAUSE;
                this.scene = SCENE.GALLERY;
                this.galleryIndex = 0;
                this._galleryViewing = false;
            }
            else if (sel === 'QUIT TO TITLE') { audio.stopTrack(); this._restartRun(); }
        }
    }

    // ============== Options menu ==============
    _tickOptions() {
        if (input.isPressed('pause') || input.isReleased('shoot')) {
            // No-op on shoot release; close on pause
        }
        if (input.isPressed('pause')) { this.scene = this._menuReturnScene || SCENE.PAUSE; audio.sfx('pause'); return; }
        if (input.isPressed('up'))   { this.optionsIndex = (this.optionsIndex + OPTIONS_ITEMS.length - 1) % OPTIONS_ITEMS.length; audio.sfx('select'); }
        if (input.isPressed('down')) { this.optionsIndex = (this.optionsIndex + 1) % OPTIONS_ITEMS.length; audio.sfx('select'); }
        // Confirm flips a switch or steps the difficulty; sliders need a direction.
        const flips = !['masterVol', 'musicVol', 'sfxVol', 'shakeScale', 'CONTROLS', 'BACK'].includes(OPTIONS_KEYS[this.optionsIndex]);
        const confirm = flips && ['shoot', 'jump', 'start'].some(a => input.isPressed(a));
        const dir = (input.isPressed('left') ? -1 : 0) + (input.isPressed('right') || confirm ? 1 : 0);
        if (dir !== 0) {
            const k = OPTIONS_KEYS[this.optionsIndex];
            if (k === 'masterVol' || k === 'musicVol' || k === 'sfxVol') {
                const v = Math.max(0, Math.min(1, options.get(k) + dir * 0.1));
                options.set(k, v);
                // R288: use the audio API setters so the sidechainBase stays
                // in sync + the bus is set via a single source-of-truth path.
                if (k === 'masterVol') audio.setMasterVolume(v);
                if (k === 'musicVol')  audio.setMusicVolume(v);
                if (k === 'sfxVol')    audio.setSfxVolume(v);
            } else if (k === 'scanlines') {
                options.set(k, !options.get(k));
                document.getElementById('scanlines')?.style.setProperty('display', options.get(k) ? 'block' : 'none');
            } else if (k === 'crtCurve') {
                // R364: CRT curvature toggle — flips the body class so
                // index.html's CSS curve effect engages/disengages.
                options.set(k, !options.get(k));
                document.body.classList.toggle('crt-curve', options.get(k));
            } else if (k === 'showReady') {
                // R364: skip the stage-intro READY card on repeat runs
                options.set(k, !options.get(k));
            } else if (k === 'showGhost') {
                // Ghost replay silhouette toggle.
                options.set(k, !options.get(k));
            } else if (k === 'shakeScale') {
                options.set(k, Math.max(0, Math.min(2, options.get('shakeScale') + dir * 0.25)));
            } else if (k === 'reducedMotion') {
                // Accessibility toggle — suppresses shake / slow-mo / combo pulse.
                options.set(k, !options.get(k));
            } else if (k === 'difficulty') {
                // R649: cycle EASY → NORMAL → HARD. Wraps both directions.
                const cur = DIFFICULTY_ORDER.indexOf(options.get('difficulty'));
                const i = cur < 0 ? 1 : cur;   // default to NORMAL if unset
                const next = (i + dir + DIFFICULTY_ORDER.length) % DIFFICULTY_ORDER.length;
                options.set('difficulty', DIFFICULTY_ORDER[next]);
            }
            audio.sfx('menu');
        }
        if (input.isPressed('shoot') || input.isPressed('jump') || input.isPressed('start')) {
            if (OPTIONS_ITEMS[this.optionsIndex] === 'BACK') { this.scene = this._menuReturnScene || SCENE.PAUSE; audio.sfx('pause'); }
            // R691: open the key-rebind submenu. Returns to OPTIONS, which
            // keeps _menuReturnScene armed for the eventual back-out.
            else if (OPTIONS_KEYS[this.optionsIndex] === 'CONTROLS') {
                this.controlsIndex = 0;
                this._rebindAction = null;
                this.scene = SCENE.CONTROLS;
                audio.sfx('menu');
            }
        }
    }

    // ============== R691: CONTROLS (key rebinding) ==============
    _tickControls() {
        // While capturing, the next keydown is consumed by input.js and
        // routed to the callback — freeze menu nav so pad/held input can't
        // move the cursor mid-capture. Keyboard ESC cancels via the capture
        // callback; pad START cancels here (pad buttons never reach the
        // keyboard capture, so a pad-only player must not get stuck).
        if (this._rebindAction) {
            // R693: this path now only fires for direction rows (pad capture
            // isn't armed there, so pad START still dispatches 'pause');
            // during pad capture the poll is frozen and START arrives as
            // capture button 9 instead.
            if (input.isPressed('pause')) {
                input.cancelKeyCapture();
                input.cancelPadCapture();
                this._rebindAction = null;
                audio.sfx('pause');
            }
            return;
        }
        if (input.isPressed('pause')) { this.scene = SCENE.OPTIONS; audio.sfx('pause'); return; }
        const n = CONTROLS_ROWS.length;
        if (input.isPressed('up'))   { this.controlsIndex = (this.controlsIndex + n - 1) % n; audio.sfx('select'); }
        if (input.isPressed('down')) { this.controlsIndex = (this.controlsIndex + 1) % n; audio.sfx('select'); }
        if (input.isPressed('shoot') || input.isPressed('jump') || input.isPressed('start')) {
            const [action] = CONTROLS_ROWS[this.controlsIndex];
            if (action === 'BACK') {
                this.scene = SCENE.OPTIONS; audio.sfx('pause');
            } else if (action === 'RESET') {
                resetKeyBindings();
                resetPadBindings();
                audio.sfx('unlock');
            } else {
                this._rebindAction = action;
                input.beginKeyCapture(key => {
                    const a = this._rebindAction;
                    this._rebindAction = null;
                    input.cancelPadCapture();
                    if (!a) return;   // capture outlived the menu — ignore
                    if (key === 'Escape') { audio.sfx('pause'); return; }
                    if (rebindKey(a, key)) audio.sfx('unlock');
                    else audio.sfx('hudLowAmmo');   // reserved key — refused
                });
                // R693: pad capture armed in parallel — whichever source
                // fires first wins and disarms the other. Directions stay
                // keyboard-capture only (the d-pad/stick drives them).
                if (PAD_REBINDABLE_ACTIONS.includes(action)) {
                    input.beginPadCapture(btn => {
                        const a = this._rebindAction;
                        this._rebindAction = null;
                        input.cancelKeyCapture();
                        if (!a) return;
                        if (btn === 9) { audio.sfx('pause'); return; }   // START = cancel
                        if (rebindPadButton(a, btn)) audio.sfx('unlock');
                        else audio.sfx('hudLowAmmo');   // reserved button — refused
                    });
                }
                audio.sfx('menu');
            }
        }
    }
    _drawControls() {
        const ctx = this.ctx;
        ctx.fillStyle = 'rgba(0,0,0,0.85)';
        ctx.fillRect(0, 0, GAME.W, GAME.H);
        const panelX = 30, panelY = 14, panelW = GAME.W - 60, panelH = GAME.H - 28;
        ctx.fillStyle = '#0a0612';
        ctx.fillRect(panelX, panelY, panelW, panelH);
        ctx.fillStyle = '#604030';
        ctx.fillRect(panelX, panelY, panelW, 1);
        ctx.fillRect(panelX, panelY + panelH - 1, panelW, 1);
        ctx.fillRect(panelX, panelY, 1, panelH);
        ctx.fillRect(panelX + panelW - 1, panelY, 1, panelH);

        drawTextOutlined(ctx, 'CONTROLS', GAME.W / 2, panelY + 6, '#ffe070', '#a82020', 2, 'center');

        // 14 rows — pitch 10.5 keeps RESET/BACK clear of the hint below them.
        const startY = panelY + 24;
        this._optionsPulse = (this._optionsPulse || 0) + 1;
        for (let i = 0; i < CONTROLS_ROWS.length; i++) {
            const [action, label] = CONTROLS_ROWS[i];
            const y = Math.round(startY + i * 10.5);
            this._menuTarget(SCENE.CONTROLS, panelX + 8, y - 2, panelW - 16, 10,
                () => { this.controlsIndex = i; });
            const sel = i === this.controlsIndex;
            if (sel) {
                const phase = Math.sin(this._optionsPulse * 0.18) * 0.5 + 0.5;
                ctx.fillStyle = `rgb(${160 + Math.floor(phase * 40)},${16},${32})`;
                ctx.fillRect(panelX + 8, y - 2, panelW - 16, 11);
                drawText(ctx, '>', panelX + 12, y, '#ffe070', 1, 'left');
            }
            drawText(ctx, label, panelX + 22, y, sel ? '#fff' : '#c0a0d0', 1, 'left');
            if (action === 'RESET' || action === 'BACK') continue;
            if (sel && this._rebindAction === action) {
                const blink = ((this._optionsPulse >> 4) & 1) === 0;
                const prompt = PAD_REBINDABLE_ACTIONS.includes(action)
                    ? 'KEY OR BUTTON' : 'PRESS A KEY';
                drawText(ctx, blink ? prompt : '', panelX + panelW - 14, y, '#60c0ff', 1, 'right');
            } else {
                // Show the active device's actual binding in one value
                // column. Two simultaneous columns collided with action names
                // and hid long controller labels or remapped keyboard keys.
                const device = input.activeDevice === 'gamepad' ? 'gamepad' : 'keyboard';
                const binding = actionPrompt(action, { device, compact: true });
                drawText(ctx, binding, panelX + panelW - 14, y,
                    sel ? '#ffe070' : '#80a0c0', 1, 'right');
            }
        }
        drawText(ctx, input.activeDevice === 'gamepad' ? 'CONTROLLER / PRESS KEY OR PAD' : 'KEYBOARD / PRESS KEY OR PAD',
            GAME.W / 2, 188, '#80a0b0', 1, 'center');
        drawText(ctx, this._rebindAction ? promptKey('back') + ' CANCEL' : promptKey('confirm') + ' REBIND / ' + promptKey('back') + ' BACK',
                 GAME.W / 2, panelY + panelH - 10, DIM, 1, 'center');
    }
    _drawOptions() {
        const ctx = this.ctx;
        ctx.fillStyle = 'rgba(0,0,0,0.85)';
        ctx.fillRect(0, 0, GAME.W, GAME.H);
        // Framed panel — matches pause/achievements look
        const panelX = 30, panelY = 14, panelW = GAME.W - 60, panelH = GAME.H - 28;
        ctx.fillStyle = '#0a0612';
        ctx.fillRect(panelX, panelY, panelW, panelH);
        ctx.fillStyle = '#604030';
        ctx.fillRect(panelX, panelY, panelW, 1);
        ctx.fillRect(panelX, panelY + panelH - 1, panelW, 1);
        ctx.fillRect(panelX, panelY, 1, panelH);
        ctx.fillRect(panelX + panelW - 1, panelY, 1, panelH);

        drawTextOutlined(ctx, 'OPTIONS', GAME.W / 2, panelY + 6, '#ffe070', '#a82020', 2, 'center');

        // R648/R649: row pitch tightened + startY raised so everything fits
        // above the footer hint. R691: pitch 14 -> 13 for the 12th row
        // (CONTROLS).
        const startY = panelY + 28;
        this._optionsPulse = (this._optionsPulse || 0) + 1;
        for (let i = 0; i < OPTIONS_ITEMS.length; i++) {
            const y = startY + i * 13;
            this._menuTarget(SCENE.OPTIONS, panelX + 8, y - 2, panelW - 16, 13,
                () => { this.optionsIndex = i; },
                x => ['BACK', 'CONTROLS'].includes(OPTIONS_KEYS[i]) ? 'shoot' : (x < panelX + panelW / 2 ? 'left' : 'right'));
            const sel = i === this.optionsIndex;
            if (sel) {
                const phase = Math.sin(this._optionsPulse * 0.18) * 0.5 + 0.5;
                ctx.fillStyle = `rgb(${160 + Math.floor(phase * 40)},${16},${32})`;
                ctx.fillRect(panelX + 8, y - 2, panelW - 16, 13);
                drawText(ctx, '>', panelX + 12, y, '#ffe070', 1, 'left');
                drawText(ctx, '<', panelX + panelW - 18, y, '#ffe070', 1, 'left');
            }
            drawText(ctx, OPTIONS_ITEMS[i], panelX + 22, y, sel ? '#fff' : '#c0a0d0', 1, 'left');
            // R288: route render by OPTIONS_KEYS[i] instead of hardcoded
            // indices so adding/removing items doesn't break sliders.
            const key = OPTIONS_KEYS[i];
            // R369: was barX = panelW-64 + barW=32 + text at panelW-26
            // → slider right-edge collided with percent text. Moved
            // slider further left + widened text gap so they stop
            // overlapping at 100%. R729: and clear of SHAKE INTENSITY.
            const barX = panelX + panelW - 79, barY = y + 2, barW = 27, barH = 4;
            if (key === 'masterVol' || key === 'musicVol' || key === 'sfxVol') {
                const v = options.get(key);
                ctx.fillStyle = '#241830';
                ctx.fillRect(barX, barY, barW, barH);
                ctx.fillStyle = sel ? '#ffe070' : '#80a0c0';
                ctx.fillRect(barX, barY, Math.round(barW * v), barH);
                drawText(ctx, Math.round(v * 100) + '%', panelX + panelW - 26, y, sel ? '#ffe070' : '#80a0c0', 1, 'right');
            } else if (key === 'shakeScale') {
                const v = options.get('shakeScale') / 2;
                ctx.fillStyle = '#241830';
                ctx.fillRect(barX, barY, barW, barH);
                ctx.fillStyle = sel ? '#ffe070' : '#80a0c0';
                ctx.fillRect(barX, barY, Math.round(barW * v), barH);
                drawText(ctx, options.get('shakeScale').toFixed(2), panelX + panelW - 26, y, sel ? '#ffe070' : '#80a0c0', 1, 'right');
            } else if (key === 'scanlines' || key === 'crtCurve' || key === 'showReady' || key === 'showGhost' || key === 'reducedMotion') {
                drawText(ctx, options.get(key) ? 'ON' : 'OFF', panelX + panelW - 26, y, sel ? '#ffe070' : '#80a0c0', 1, 'right');
            } else if (key === 'difficulty') {
                // R649: 3-state label (EASY/NORMAL/HARD). Hard tints red as a
                // "you asked for it" cue; easy tints green.
                const d = options.get('difficulty');
                const tint = d === 'hard' ? '#ff6048' : d === 'easy' ? '#70d060' : (sel ? '#ffe070' : '#80a0c0');
                drawText(ctx, d.toUpperCase(), panelX + panelW - 26, y, tint, 1, 'right');
            } else if (key === 'CONTROLS') {
                // R691: submenu row — arrow cue instead of a value.
                drawText(ctx, '...', panelX + panelW - 26, y, sel ? '#ffe070' : '#80a0c0', 1, 'right');
            }
        }
        drawText(ctx, menuPrompt({ compact: true, scene: 'options' }), GAME.W / 2, panelY + panelH - 10, DIM, 1, 'center');
    }

    // ============== Achievements panel ==============
    // 4×4 trophy grid. Arrow keys move a cursor; selected tile shows a detail
    // strip at the bottom with name + description. Locked tiles show a "?" icon
    // and hide the description so unknowns feel discoverable.
    _tickAchievements() {
        if (input.isPressed('pause') || input.isPressed('jump')) { this.scene = this._menuReturnScene || SCENE.PAUSE; audio.sfx('pause'); return; }
        // R368b: must match _drawAchievements cols (was 4, now 6).
        // Mismatch made arrow nav jump non-adjacent tiles.
        const cols = 6;
        const n = ACHIEVEMENT_LIST.length;
        if (this.achievementsIndex == null) this.achievementsIndex = 0;
        const i = this.achievementsIndex;
        if (input.isPressed('left'))  { this.achievementsIndex = (i + n - 1) % n; audio.sfx('select'); }
        if (input.isPressed('right')) { this.achievementsIndex = (i + 1) % n; audio.sfx('select'); }
        if (input.isPressed('up'))    { this.achievementsIndex = (i - cols + n) % n; audio.sfx('select'); }
        if (input.isPressed('down'))  { this.achievementsIndex = (i + cols) % n; audio.sfx('select'); }
        this._achPulse = (this._achPulse || 0) + 1;
    }
    _drawAchievements() {
        const ctx = this.ctx;
        // R238: fully opaque — backdrop panel below shouldn't bleed through.
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, GAME.W, GAME.H);
        drawTextOutlined(ctx, 'ACHIEVEMENTS', GAME.W / 2, 8, '#ffe070', '#a82020', 1, 'center');
        // Progress bar — full-width strip under the title.
        const got = achievements.unlocked.size;
        const total = ACHIEVEMENT_LIST.length;
        const pct = total === 0 ? 0 : got / total;
        const barX = 24, barY = 22, barW = GAME.W - 48, barH = 4;
        ctx.fillStyle = '#241830';
        ctx.fillRect(barX, barY, barW, barH);
        ctx.fillStyle = '#ffe070';
        ctx.fillRect(barX, barY, Math.floor(barW * pct), barH);
        drawText(ctx, got + ' / ' + total, GAME.W / 2, 30, '#a0c0e0', 1, 'center');

        // R368b: grid extended to 6×5 (was 5×5) — R359 added 8 new
        // post-game achievements, total now 29. 25-slot grid hid the
        // last 4. 6 cols × 5 rows = 30 slots, tile width down 40→34
        // to keep the grid centered + within the 256 viewport.
        const cols = 6;
        const tileW = 34, tileH = 28;
        const gridW = cols * tileW + (cols - 1) * 2;
        const gridX = Math.floor((GAME.W - gridW) / 2);
        const gridY = 38;
        const cursor = this.achievementsIndex || 0;
        if (!this._achArtAsked) {   // all of them at once, or tiles pop in while scrolling
            this._achArtAsked = true;
            sprites.load(Object.values(ACHIEVEMENT_ART), { idle: true });
        }
        // R704: the fixed grid stopped fitting long ago — 6 cols at a 32px
        // row pitch gives 5 rows (30 tiles) above the detail strip, but the
        // list has grown to 54: rows 6-9 drew off-canvas / under the strip
        // and the cursor could select tiles the player couldn't see. Scroll
        // a 5-row window that keeps the cursor row centered when possible.
        const VIS_ROWS = 5;
        const totalRows = Math.ceil(ACHIEVEMENT_LIST.length / cols);
        let scroll = Math.floor(cursor / cols) - Math.floor(VIS_ROWS / 2);
        if (scroll > totalRows - VIS_ROWS) scroll = totalRows - VIS_ROWS;
        if (scroll < 0) scroll = 0;
        for (let idx = 0; idx < ACHIEVEMENT_LIST.length; idx++) {
            const a = ACHIEVEMENT_LIST[idx];
            const r = Math.floor(idx / cols) - scroll;
            if (r < 0 || r >= VIS_ROWS) continue;
            const c = idx % cols;
            const x = gridX + c * (tileW + 3);
            const y = gridY + r * (tileH + 3);
            const unlocked = achievements.isUnlocked(a.id);
            const isSel = idx === cursor;
            // Background
            ctx.fillStyle = unlocked ? '#3a2818' : '#1a1018';
            ctx.fillRect(x, y, tileW, tileH);
            // Border (selected = animated yellow, locked = dim purple)
            const phase = isSel ? (Math.sin(this._achPulse * 0.18) * 0.5 + 0.5) : 0;
            ctx.fillStyle = isSel
                ? (unlocked ? `rgb(${255},${224 - Math.floor(phase * 100)},${112 - Math.floor(phase * 80)})` : '#a06030')
                : (unlocked ? '#604030' : '#302840');
            ctx.fillRect(x, y, tileW, 1);
            ctx.fillRect(x, y + tileH - 1, tileW, 1);
            ctx.fillRect(x, y, 1, tileH);
            ctx.fillRect(x + tileW - 1, y, 1, tileH);
            // R729: its picture. Locked ones show an outline to guess from, or a
            // question mark where the picture is a painting. The strip below has the
            // full name; there was only room for five letters of it here.
            const pic = ACHIEVEMENT_ART[a.id];
            if (pic && sprites.has(pic) && (unlocked || !this._isPainting(pic))) {
                this._drawThumb(pic, x + 2, y + 2, tileW - 4, tileH - 4,
                    { grow: 2, shape: unlocked ? null : isSel ? '#8a70a8' : '#4a3a60' });
            } else {
                drawTextOutlined(ctx, unlocked ? a.icon : '?', x + tileW / 2, y + 11, unlocked ? '#ffe070' : isSel ? '#a088c0' : '#604e78', '#1a0000', 1, 'center');
            }
        }
        // R704: edge hints so hidden rows are discoverable.
        if (scroll > 0) drawText(ctx, '^', GAME.W - 10, gridY + 2, DIM, 1, 'center');
        if (scroll < totalRows - VIS_ROWS) drawText(ctx, 'v', GAME.W - 10, gridY + (VIS_ROWS - 1) * 31 + 14, DIM, 1, 'center');
        // Detail strip at the bottom — selected achievement name + description.
        // Sits above the help row so they don't collide.
        // R514: locked tiles now show the achievement NAME (so players can
        // browse what's available) but keep the desc hidden until unlocked
        // unless the achievement has a `progress` lambda — in that case
        // show the (current/target) counter as the discoverable hint.
        const sel = ACHIEVEMENT_LIST[cursor];
        if (sel) {
            const selUnlocked = achievements.isUnlocked(sel.id);
            ctx.fillStyle = '#0a0612';
            ctx.fillRect(8, GAME.H - 32, GAME.W - 16, 20);
            // Name row — locked achievements now show the name (was '???')
            drawText(ctx, sel.name, GAME.W / 2, GAME.H - 30,
                     selUnlocked ? '#ffe070' : DIM, 1, 'center');
            // Detail row — desc when unlocked; progress counter or
            // "NOT YET UNLOCKED" placeholder when locked
            let detail;
            let detailColor;
            if (selUnlocked) {
                detail = sel.desc;
                detailColor = '#a0c0e0';
            } else if (sel.progress) {
                const [cur, tgt] = sel.progress(achievements.stats);
                detail = sel.desc + '   ' + cur + ' / ' + tgt;
                detailColor = '#7080a0';
            } else {
                detail = 'NOT YET UNLOCKED';
                detailColor = DIM;
            }
            drawText(ctx, detail, GAME.W / 2, GAME.H - 20, detailColor, 1, 'center');
        }
        drawText(ctx, `${input.activeDevice === 'gamepad' ? 'D-PAD' : 'ARROWS'} MOVE   ${closePrompt()}`, GAME.W / 2, GAME.H - 8, DIM, 1, 'center');
    }

    // ============== Stats screen (R695) ==============
    // Lifetime totals + personal records, read straight out of the
    // achievements store. Passive screen — no cursor, any menu button exits.
    _tickStats() {
        if (input.isPressed('pause') || input.isPressed('jump') || input.isPressed('shoot')) {
            this.scene = this._menuReturnScene || SCENE.MAIN_MENU;
            audio.sfx('pause');
        }
    }

    // R695: per-frame delta sampler for lifetime kills + weapon damage.
    // Every engine keeps a monotonic per-run kills/dmgDealt on its player
    // object, but those reset each run and the object is REPLACED on engine
    // swaps. Sampling deltas keyed on player object identity means: new
    // object → rebase silently (no spurious count), same object → accrue
    // only the increase. One chokepoint covers platformer/doom/fps/beatem/
    // turret and any future engine that follows the same convention.
    // Called from tick() only during actual play scenes.
    _sampleLifeStats() {
        const life = achievements.stats.life;
        life.frames++;
        // R702: the same frame also lands in its co-op mode bucket. On the
        // single-player mini-game engines _duoLive() is false even with duo
        // flags set — those frames really are played as tag, so they count
        // there. Pre-R702 frames exist only in the total (see achievements).
        const mode = this._duoLive() ? 'duo' : (this.coopMode ? 'tag' : 'solo');
        life.modeFrames[mode]++;
        // The engine's player first: this.player is still there from the last
        // platformer stage, so preferring it dropped every engine kill.
        const p = this._gameOverPlayer();
        if (!p) {
            this._lifePrev = null;
        } else if (!this._lifePrev || this._lifePrev.obj !== p) {
            this._lifePrev = { obj: p, kills: p.kills | 0, dmg: { ...(p.dmgDealt || {}) } };
        } else {
            const prev = this._lifePrev;
            const k = p.kills | 0;
            if (k > prev.kills) { life.kills += k - prev.kills; prev.kills = k; }
            const dd = p.dmgDealt;
            if (dd) {
                for (const w of Object.keys(dd)) {
                    const cur = dd[w] || 0;
                    const was = prev.dmg[w] || 0;
                    if (cur > was) {
                        life.weaponDamage[w] = (life.weaponDamage[w] || 0) + (cur - was);
                        prev.dmg[w] = cur;
                    }
                }
            }
        }
        // Throttled persist — a crash/refresh loses at most ~30s of accrual.
        // (Deaths and stage starts save immediately at their own hooks.)
        this._lifeSaveT = (this._lifeSaveT || 0) + 1;
        if (this._lifeSaveT >= 1800) {
            this._lifeSaveT = 0;
            achievements._save();
        }
    }

    _drawStats() {
        const ctx = this.ctx;
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, GAME.W, GAME.H);
        drawTextOutlined(ctx, 'LIFETIME STATS', GAME.W / 2, 8, '#ffe070', '#a82020', 1, 'center');

        const s = achievements.stats;
        const life = s.life;
        // Playtime in h:mm:ss — lifetime totals outgrow the MM:SS helper.
        const totalS = Math.floor(life.frames / 60);
        const hh = Math.floor(totalS / 3600);
        const mm = Math.floor((totalS % 3600) / 60);
        const ss = totalS % 60;
        const playtime = hh + ':' + String(mm).padStart(2, '0') + ':' + String(ss).padStart(2, '0');
        // R702: per-mode split in compact h:mm (seconds would make the
        // three-value row overflow its right-aligned column).
        const hmm = (fr) => {
            const t = Math.floor((fr || 0) / 60);
            return Math.floor(t / 3600) + ':' + String(Math.floor((t % 3600) / 60)).padStart(2, '0');
        };
        const mf = life.modeFrames;
        const argmax = (obj) => {
            let bestK = null, bestV = -Infinity;
            for (const k of Object.keys(obj || {})) {
                if (obj[k] > bestV) { bestV = obj[k]; bestK = k; }
            }
            return bestK;
        };
        const favWeapon = argmax(life.weaponDamage) || '---';
        const favStageId = argmax(life.stagePlays);
        const favStage = favStageId ? (STAGES[parseInt(favStageId, 10)]?.name || '---') : '---';
        // Clippy's best, and Bonzi's when he has one of his own.
        const both = (his, bonzis) => (his ? _formatTime(his) : '---') + (bonzis ? ' / BONZI ' + _formatTime(bonzis) : '');
        const ranked = (time, rank) => (time ? `${_formatTime(time)} ${rank}`.trim() : '---');
        const achTotal = ACHIEVEMENT_LIST.length;
        const achGot = achievements.unlocked.size;
        const achPct = achTotal ? Math.floor((achGot / achTotal) * 100) : 0;

        // Counters begin at zero on the release that added them (R695) —
        // there's no historical data to backfill, records below predate them.
        const rows = [
            ['LIFETIME', null],
            ['PLAYTIME',        playtime],
            ['SOLO / TAG / DUO', hmm(mf.solo) + ' / ' + hmm(mf.tag) + ' / ' + hmm(mf.duo)],
            ['TOTAL KILLS',     String(life.kills)],
            ['DEATHS',          String(life.deaths)],
            ['FAVORITE WEAPON', favWeapon],
            ['FAVORITE STAGE',  favStage],
            ['RECORDS', null],
            ['BEST SCORE',      String(s.bestScore || 0)],
            ['BEST CAMPAIGN',   s.bonziBestCampaignTime
                // As much as fits: 21 letters.
                ? `${ranked(s.bestCampaignTime, s.bestCampaignRank)}/BONZI ${ranked(s.bonziBestCampaignTime, s.bonziBestCampaignRank)}`
                : s.bestCampaignTime
                ? _formatTime(s.bestCampaignTime) + (s.bestCampaignRank ? '  RANK ' + s.bestCampaignRank : '')
                : '---'],
            ['BOSS RUSH BEST',  both(s.bestBossRushTime, s.bonziBestBossRushTime)],
            ['TIME TRIAL BEST', both(s.bestTimeTrialTime, s.bonziBestTimeTrialTime)],
            ['BEST ENDLESS WAVE', s.bestEndlessWave ? 'WAVE ' + s.bestEndlessWave : '---'],
            ['DAILY STREAK',    s.dailyStreak + '  BEST ' + s.dailyStreakBest],
            ['RELICS DRAFTED',  String(s.relicsDrafted || 0)],
            ['PAPERCLIP TAGS',  s.tagsFound + ' / 7'],
            ['ACHIEVEMENTS',    achGot + ' / ' + achTotal + '  (' + achPct + '%)'],
        ];
        let y = 24;
        for (const [label, value] of rows) {
            if (value === null) {
                // Section header — dim, with a thin rule to its right.
                drawText(ctx, label, 24, y, DIM, 1, 'left');
                ctx.fillStyle = '#241830';
                ctx.fillRect(24 + textWidth(label) + 6, y + 3, GAME.W - 48 - textWidth(label) - 6, 1);
            } else {
                drawText(ctx, label, 24, y, '#80a0c0', 1, 'left');
                drawText(ctx, value, GAME.W - 24, y, '#fff', 1, 'right');
            }
            // R702: pitch tightened 12 -> 11 to make room for the mode-split
            // row — 17 rows at 12px would run the last row into the P CLOSE
            // footer at GAME.H-8.
            y += 11;
        }
        drawText(ctx, closePrompt(), GAME.W / 2, GAME.H - 8, DIM, 1, 'center');
    }

    // ============== Soundtrack gallery ==============
    _tickSoundtrack() {
        if (input.isPressed('pause')) {
            // Closing — restore the music that was playing before
            if (this._soundtrackResumeTrack) audio.playTrack(this._soundtrackResumeTrack);
            this.scene = this._menuReturnScene || SCENE.PAUSE;
            audio.sfx('pause');
            return;
        }
        // Init guard: matches achievementsIndex / gameOverIndex pattern. Without
        // this the first up/down press computes (undefined ± n) % n = NaN and
        // the menu silently locks.
        if (this.soundtrackIndex == null) this.soundtrackIndex = 0;
        const n = TRACK_MANIFEST.length;
        if (input.isPressed('up'))   { this.soundtrackIndex = (this.soundtrackIndex + n - 1) % n; audio.sfx('select'); }
        if (input.isPressed('down')) { this.soundtrackIndex = (this.soundtrackIndex + 1) % n; audio.sfx('select'); }
        // X plays the selected track. If already playing, X toggles stop.
        if (input.isPressed('shoot') || input.isPressed('jump') || input.isPressed('start')) {
            const sel = TRACK_MANIFEST[this.soundtrackIndex];
            if (sel) {
                if (audio.currentTrack === sel.track && this._soundtrackPlaying) {
                    audio.stopTrack();
                    this._soundtrackPlaying = false;
                } else {
                    audio.playTrack(sel.track);
                    this._soundtrackPlaying = true;
                }
                audio.sfx('menu');
            }
        }
    }
    _drawSoundtrack() {
        const ctx = this.ctx;
        // R238: fully opaque so the main-menu panel underneath (now anchored
        // to the lower half — R236) doesn't bleed through at 12% alpha.
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, GAME.W, GAME.H);
        drawTextOutlined(ctx, 'SOUNDTRACK', GAME.W / 2, 10, '#ffe070', '#a82020', 1, 'center');

        // R230: fixed-row scroll window. Always show VISIBLE rows; selected
        // index stays visible (clamped scroll). Future-proofs against larger
        // catalogs without shrinking font or running off the bottom.
        const VISIBLE = 6;
        const rowH = 22;
        const total = TRACK_MANIFEST.length;
        const sel = (this.soundtrackIndex | 0);
        // Compute scroll offset so the selection sits inside the window.
        let scroll = sel - Math.floor(VISIBLE / 2);
        if (scroll < 0) scroll = 0;
        if (scroll > total - VISIBLE) scroll = Math.max(0, total - VISIBLE);

        // Column headers above the row list
        const headerY = 23;
        drawText(ctx, 'TITLE / STAGE', 48,     headerY, '#a08090', 1, 'left');
        drawText(ctx, 'ARTIST', GAME.W - 12,   headerY, '#a08090', 1, 'right');
        // Header separator line
        ctx.fillStyle = '#3a2030';
        ctx.fillRect(10, headerY + 9, GAME.W - 20, 1);

        const startY = 36;
        for (let row = 0; row < VISIBLE && row + scroll < total; row++) {
            const i = row + scroll;
            const t = TRACK_MANIFEST[i];
            const y = startY + row * rowH;
            const selected = i === sel;
            const playing = audio.currentTrack === t.track && this._soundtrackPlaying;

            // Row backplate
            if (selected) {
                ctx.fillStyle = '#a01020';
                ctx.fillRect(10, y - 2, GAME.W - 20, rowH - 2);
            } else {
                ctx.fillStyle = '#180814';
                ctx.fillRect(10, y - 2, GAME.W - 20, rowH - 2);
            }
            // Play/pause glyph
            const glyphX = 16, glyphY = y + 4;
            if (playing) {
                const pulse = (this.bootTimer % 30) < 15;
                ctx.fillStyle = '#50ff70';
                ctx.fillRect(glyphX, glyphY, 2, 6);
                ctx.fillRect(glyphX + 3, glyphY + 1, 1, 4);
                if (pulse) ctx.fillRect(glyphX + 5, glyphY, 1, 6);
            } else {
                ctx.fillStyle = selected ? '#ffe070' : '#604068';
                ctx.fillRect(glyphX,     glyphY,     1, 6);
                ctx.fillRect(glyphX + 1, glyphY + 1, 1, 4);
                ctx.fillRect(glyphX + 2, glyphY + 2, 1, 2);
            }

            // Two lines a row: the title has the first to itself up to the artist
            // (27 letters), the stage goes under it. In one line the titles were
            // cut after ten letters.
            const idx = String(i + 1).padStart(2, '0');
            drawText(ctx, idx, 28, y + 1, selected ? '#ffe070' : '#a08090', 1, 'left');
            drawText(ctx, t.title, 48, y + 1, '#fff', 1, 'left');
            drawText(ctx, t.mood || '', 48, y + 10, selected ? '#ffe070' : '#a0c0e0', 1, 'left');
            drawText(ctx, t.author, GAME.W - 12, y + 1, selected ? '#ffe070' : '#a0c0e0', 1, 'right');

            if (playing) {
                drawText(ctx, 'NOW PLAYING', GAME.W - 12, y + 10, '#50ff70', 1, 'right');
            }
        }

        // Scroll indicators (^ above / v below) when more rows exist
        const ax = GAME.W / 2 + 32;   // between the two column names
        if (scroll > 0) {
            ctx.fillStyle = '#a08090';
            ctx.fillRect(ax - 2, startY - 6, 5, 1);
            ctx.fillRect(ax - 1, startY - 7, 3, 1);
            ctx.fillRect(ax,     startY - 8, 1, 1);
        }
        if (scroll + VISIBLE < total) {
            ctx.fillStyle = '#a08090';
            const by = startY + VISIBLE * rowH - 4;
            ctx.fillRect(ax - 2, by,     5, 1);
            ctx.fillRect(ax - 1, by + 1, 3, 1);
            ctx.fillRect(ax,     by + 2, 1, 1);
        }

        // Footer count + controls
        drawText(ctx, (sel + 1) + ' / ' + total + ' TRACKS',
                 GAME.W / 2, GAME.H - 26, '#a08090', 1, 'center');
        const play = `${promptKey('shoot')} PLAY/STOP  ${closePrompt()}`;
        const all = `${input.activeDevice === 'gamepad' ? 'D-PAD' : 'UP/DOWN'} SELECT  ${play}`;
        drawText(ctx, input.activeDevice === 'touch' ? `ARROWS CHOOSE  SELECT PLAYS  ${closePrompt()}`
            : textWidth(all) <= GAME.W - 4 ? all : play, GAME.W / 2, GAME.H - 14, DIM, 1, 'center');
    }

    // ============== Scene Gallery ==============
    // Grid of unlocked painted scenes. UP/DOWN navigates rows, LEFT/RIGHT
    // navigates columns, X views the selected scene fullscreen, P closes
    // back to pause. Scenes are gated by progress: opening cinematics are
    // available immediately, boss intros unlock as you beat each boss,
    // ending + epilogue beats unlock on clear_game.
    _galleryEntries() {
        const cleared = achievements.unlocked.has('clear_game');
        const stageDone = (n) => (this.unlockedStage > n) || cleared;
        const tab = this.galleryTab || 'scenes';
        if (tab === 'enemies') {
            // R266 + R375: enemy gallery. Grunts gate on first-seen-stage;
            // R346 painted enemies (dive_bomber/summoner/shielder) on
            // stages where they first appear; R366 beat-em-up roster
            // (scavenger/drone/helicopter/brawler) on the post-game
            // Mecha-trilogy unlock.
            return [
                { key: 'stapler',     label: 'STAPLER',     unlock: true },
                { key: 'folder',      label: 'FOLDER',      unlock: stageDone(1) },
                { key: 'cabinet',     label: 'CABINET',     unlock: stageDone(2) },
                { key: 'holepunch',   label: 'SNIPER',      unlock: stageDone(2) },
                { key: 'dive_bomber', label: 'PAPER JET',   unlock: stageDone(1) },
                { key: 'summoner',    label: 'SUMMONER',    unlock: stageDone(4) },
                { key: 'shielder',    label: 'SHIELDER',    unlock: stageDone(3) },
                { key: 'scavenger',   label: 'SCAVENGER',   unlock: stageDone(7) },
                { key: 'drone',       label: 'WAR DRONE',   unlock: stageDone(7) },
                { key: 'helicopter',  label: 'CHOPPER',     unlock: stageDone(20) || cleared },
                { key: 'brawler',     label: 'BRAWLER',     unlock: stageDone(7) },
            ];
        }
        if (tab === 'bosses') {
            // R291 + R375: full boss roster. Post-game bosses (helicopter
            // + mecha-gates) gate on the konami unlock OR stage clear.
            const konami = !!this._konamiUnlocked;
            return [
                { key: 'boss_COPIER_3000',  label: 'COPIER 3000',  unlock: stageDone(1) },
                { key: 'boss_SHREDDER',     label: 'SHREDDER',     unlock: stageDone(2) },
                { key: 'boss_CTRL_ALT_DEL', label: 'CTRL-ALT-DEL', unlock: stageDone(3) },
                { key: 'boss_SPINDLER',     label: 'DR. SPINDLER', unlock: stageDone(4) },
                { key: 'boss_BALLMER',      label: 'BALLMER',      unlock: stageDone(5) },
                { key: 'boss_GATES',        label: 'GATES',        unlock: stageDone(8) },
                { key: 'boss_CLIPPY_2',     label: 'CLIPPY 2.0',   unlock: stageDone(11) },
                { key: 'boss_ALGORITHM',    label: 'ALGORITHM',    unlock: stageDone(13) },
                { key: 'boss_JOBS',         label: 'STEVE JOBS',   unlock: cleared },
                { key: 'helicopter',        label: 'MECHA CHOPPER',unlock: stageDone(21) || konami },
                { key: 'boss_mecha_gates',  label: 'MECHA-GATES',  unlock: stageDone(22) || konami },
                // R566f: CRTRON / SERVER_TOWER — stage 25 HOLD THE LINE boss.
                // Asset key matches boss_intro_SERVER_TOWER painted plate.
                { key: 'boss_intro_SERVER_TOWER', label: 'CRTRON', unlock: stageDone(25) || konami },
                // R568f (slice 6): Bonzi portrait + boss plate. Gate on the
                // bonziDefeated stat (set in slice 7) OR konami so the assets
                // are surface-able pre-slice-7 for testing.
                { key: 'bonzi_portrait',  label: 'BONZI BUDDY', unlock: achievements.stats.bonziDefeated || konami },
                { key: 'bonzi_boss_plate', label: 'COMPETITION', unlock: achievements.stats.bonziDefeated || konami },
            ];
        }
        // Default: SCENES tab
        return [
            { key: 'story_fired', label: 'FIRED', unlock: true },
            { key: 'story_home',  label: 'HOME',  unlock: true },
            { key: 'story_bomb',  label: 'PLAN',  unlock: true },
            { key: 'story_boardroom', label: 'BOARD ROOM', unlock: true },
            // R568i (slice 7.5): BONZI VARIANT — points at the same boardroom
            // scene but only unlocks after the player defeats Bonzi in
            // THE COMPETITION. Surfaces the name-drop foreshadowing (R568g)
            // as a deliberate callback once the story payoff has landed.
            { key: 'story_boardroom', label: 'BONZI VARIANT', unlock: !!achievements.stats.bonziDefeated, callbackNote: 'AGGRESSIVE GROWTH WAS A NAME.' },
            { key: 'story_hill',  label: 'HILL',  unlock: true },
            // R292: new TOWER slide — Microsoft campus overlook.
            { key: 'story_tower', label: 'TOWER', unlock: true },
            { key: 'story_list',  label: 'LIST',  unlock: true },
            // R291: stage-ids shifted again — Gates arc inserts at 9+10.
            { key: 'boss_intro_COPIER_3000',  label: 'COPIER 3000',  unlock: stageDone(1) },
            { key: 'boss_intro_SHREDDER',     label: 'SHREDDER',     unlock: stageDone(2) },
            { key: 'boss_intro_CTRL_ALT_DEL', label: 'CTRL-ALT-DEL', unlock: stageDone(3) },
            // R554: SPINDLER (stage 4 pipeline) was missing from the gallery
            { key: 'boss_intro_SPINDLER',     label: 'DR. SPINDLER', unlock: stageDone(4) },
            { key: 'boss_intro_BALLMER',      label: 'BALLMER',      unlock: stageDone(4) },
            // R281: Ballmer mini-arc cinematics — 5 (escape), 6 (office), 7 (arena).
            { key: 'card_ballmer_escapes',    label: 'B. ESCAPE',    unlock: stageDone(5) },
            { key: 'card_ballmer_office',     label: 'B. OFFICE',    unlock: stageDone(6) },
            { key: 'card_ballmer_arena',      label: 'B. ARENA',     unlock: stageDone(7) },
            { key: 'boss_intro_GATES',        label: 'GATES',        unlock: stageDone(7) },
            // R291: Gates mini-arc cinematics — 8 (escape), 9 (corridor card uses keynote), 10 (arena).
            { key: 'card_gates_escapes',      label: 'G. ESCAPE',    unlock: stageDone(8) },
            { key: 'card_gates_arena',        label: 'G. ARENA',     unlock: stageDone(10) },
            { key: 'boss_intro_CLIPPY_2',     label: 'CLIPPY 2.0',   unlock: stageDone(10) },
            { key: 'boss_intro_GAUNTLET',     label: 'BOSS RUSH',    unlock: stageDone(11) },
            { key: 'boss_intro_ALGORITHM',    label: 'ALGORITHM',    unlock: stageDone(12) },
            { key: 'boss_intro_JOBS',         label: 'STEVE JOBS',   unlock: cleared },
            // R554: helicopter (stage 21) painted intro lives in the gallery
            { key: 'boss_intro_HELICOPTER',   label: 'CHOPPER',      unlock: stageDone(21) || cleared },
            // R566f: CRTRON / HOLD THE LINE — stage 25 boss-intro plate.
            { key: 'boss_intro_SERVER_TOWER', label: 'CRTRON',       unlock: stageDone(25) || cleared },
            { key: 'ending',                  label: 'ENDING',       unlock: cleared },
            { key: 'epi_laughingstock',       label: 'LAUGHING STOCK', unlock: cleared },
            { key: 'epi_memes',               label: 'MEMES',         unlock: cleared },
            { key: 'epi_comeback',            label: '2026 COMEBACK', unlock: cleared },
            { key: 'epi_mac_siri',            label: 'NEW HARDWARE',  unlock: cleared },
            // R729: painted long ago and seen once at most.
            { key: 'card_doom_arc_intro',     label: 'BLOCK 11',      unlock: stageDone(4) },
            { key: 'story_bonzi_realize',     label: 'REPLACED',      unlock: !!achievements.stats.bonziDefeated },
            { key: 'story_bonzi_teamup',      label: 'PARTNERS',      unlock: !!achievements.stats.bonziDefeated },
            { key: 'boss_intro_MECHA_GATES',  label: 'MECHA-GATES',   unlock: stageDone(22) },
            { key: 'card_mecha_victory',      label: 'MECHA DOWN',    unlock: stageDone(22) },
        ];
    }
    _tickGallery() {
        const entries = this._galleryEntries();
        const n = entries.length;
        if (this.galleryIndex == null) this.galleryIndex = 0;
        // Fullscreen viewing mode: any key returns to grid.
        if (this._galleryViewing) {
            if (input.isPressed('shoot') || input.isPressed('jump') ||
                input.isPressed('start') || input.isPressed('pause')) {
                this._galleryViewing = false;
                audio.sfx('pause');
            }
            return;
        }
        // P closes back to pause menu — mirrors soundtrack behavior.
        // R211: return target depends on where we entered from (pause vs main menu).
        if (input.isPressed('pause')) {
            this.scene = this._menuReturnScene || SCENE.PAUSE;
            audio.sfx('pause');
            return;
        }
        // R266: cycles between SCENES → ENEMIES → BOSSES tabs. A tap on a
        // tab's name goes straight to it (see _drawGallery).
        if (sectionPressed()) {
            const tabs = ['scenes', 'enemies', 'bosses'];
            const cur = tabs.indexOf(this.galleryTab || 'scenes');
            this.galleryTab = this._galleryTap || tabs[(cur + 1) % tabs.length];
            this._galleryTap = null;
            this.galleryIndex = 0;
            audio.sfx('select');
            return;
        }
        const COLS = 5;
        if (input.isPressed('left'))  { this.galleryIndex = (this.galleryIndex + n - 1) % n; audio.sfx('select'); }
        if (input.isPressed('right')) { this.galleryIndex = (this.galleryIndex + 1) % n; audio.sfx('select'); }
        if (input.isPressed('up'))    { this.galleryIndex = (this.galleryIndex + n - COLS) % n; audio.sfx('select'); }
        if (input.isPressed('down'))  { this.galleryIndex = (this.galleryIndex + COLS) % n; audio.sfx('select'); }
        if (input.isPressed('shoot') || input.isPressed('jump') || input.isPressed('start')) {
            const e = entries[this.galleryIndex];
            if (e && e.unlock) {
                this._galleryViewing = true;
                audio.sfx('menu');
            }
        }
    }
    // Everything in the gallery is a painting with a background, or a cut-out figure.
    _isPainting(key) { return /^(?:story_|epi_|card_|boss_intro_|ending|bonzi_boss_plate|boss_JOBS)/.test(key); }

    // A picture reduced to a small box, never squashed: a painting fills it and loses
    // what does not fit, a figure is shown whole and stands on the floor of the box.
    // `grow` lets a tiny one be shown at up to that many times its size; `shape`, a
    // colour, shows no more than its outline.
    _drawThumb(key, x, y, w, h, { grow = 1, shape = null, part = null } = {}) {
        const ctx = this.ctx, img = sprites.images.get(key);
        ctx.fillStyle = '#150c20';
        ctx.fillRect(x, y, w, h);
        if (!img) return;
        if (this._isPainting(key)) {
            const cw = Math.min(img.width, Math.round(img.height * w / h)), ch = Math.min(img.height, Math.round(img.width * h / w));
            const from = /JOBS|SPINDLER|COPIER|TOWER|MECHA_GATES|HELICOPTER|ending/.test(key) ? 0.08 : 0.42;   // those have their head at the top
            const small = sprites.fitted(key, w, h, part || { x: (img.width - cw) >> 1, y: Math.round((img.height - ch) * from), w: cw, h: ch });
            ctx.drawImage(small, x, y);
            // At this size the fine lights of a night scene average away: lay it on again.
            const was = ctx.globalAlpha;
            ctx.globalCompositeOperation = 'lighter';
            ctx.globalAlpha = was * 0.55;
            ctx.drawImage(small, x, y);
            ctx.globalCompositeOperation = 'source-over';
            ctx.globalAlpha = was;
        } else {
            const b = sprites.boundsOf(key) || { x: 0, y: 0, w: img.width, h: img.height };   // without its margins
            const room = Math.min(w / b.w, h / b.h), k = room >= 2 ? Math.min(grow, Math.floor(room)) : Math.min(1, room);
            const dw = Math.round(b.w * k), dh = Math.round(b.h * k), dx = x + ((w - dw) >> 1), dy = y + h - dh;
            if (shape) {
                ctx.imageSmoothingEnabled = k < 1;
                ctx.imageSmoothingQuality = 'high';
                ctx.drawImage(sprites.silhouette(key, shape), b.x, b.y, b.w, b.h, dx, dy, dw, dh);
            } else {
                ctx.imageSmoothingEnabled = false;
                ctx.drawImage(sprites.fitted(key, Math.min(dw, b.w), Math.min(dh, b.h), b), dx, dy, dw, dh);
            }
            ctx.imageSmoothingEnabled = false;
        }
    }

    _drawGallery() {
        const ctx = this.ctx;
        const entries = this._galleryEntries();
        // Fullscreen viewing mode: paint the selected scene at full bleed.
        if (this._galleryViewing) {
            const e = entries[this.galleryIndex];
            ctx.fillStyle = '#0e0816';   // what is behind must not look through the picture
            ctx.fillRect(0, 0, GAME.W, GAME.H);
            const img = sprites.images.get(e.key);
            // Whole and in its own proportions, between the two captions. A painting
            // is reduced to fit, a sprite enlarged by a whole number of pixels.
            if (img && img.width >= 250) {
                const k = Math.min(GAME.W / img.width, 192 / img.height);
                const dw = Math.round(img.width * k), dh = Math.round(img.height * k);
                ctx.drawImage(sprites.fitted(e.key, dw, dh), (GAME.W - dw) >> 1, 18 + ((192 - dh) >> 1));
            } else if (img) {
                // 196: twice Dr. Spindler, the tallest of them, just touches the captions.
                const k = Math.max(1, Math.min(5, Math.floor(Math.min(GAME.W / img.width, 196 / img.height))));
                const dw = img.width * k, dh = img.height * k;
                ctx.imageSmoothingEnabled = false;
                ctx.drawImage(img, (GAME.W - dw) >> 1, 18 + ((192 - dh) >> 1), dw, dh);
            }
            // Title overlay + close hint
            ctx.fillStyle = 'rgba(0,0,0,0.55)';
            ctx.fillRect(0, 0, GAME.W, 18);
            ctx.fillRect(0, GAME.H - 14, GAME.W, 14);
            drawText(ctx, e.label, GAME.W / 2, 6, '#ffe070', 1, 'center');
            // R568i (slice 7.5): callback note overlay — small purple line
            // surfacing why this gallery entry exists. Only shown when an
            // entry has the `callbackNote` field set (currently just the
            // BONZI VARIANT entry).
            if (e.callbackNote) {
                ctx.fillStyle = 'rgba(80,30,140,0.65)';
                ctx.fillRect(0, 18, GAME.W, 12);
                drawText(ctx, e.callbackNote, GAME.W / 2, 20, '#e0a0ff', 1, 'center');
            }
            if (this.bootTimer % 60 < 40) {
                drawText(ctx, goPrompt('TO RETURN'),
                    GAME.W / 2, GAME.H - 10, '#fff', 1, 'center');
            }
            this._menuTarget(SCENE.GALLERY, 0, 0, GAME.W, GAME.H, null);
            return;
        }
        // Grid view
        // R238: fully opaque so the main-menu panel underneath doesn't bleed
        // through (R236 anchored it to lower half, exposed the 12% leak).
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, GAME.W, GAME.H);
        const tab = this.galleryTab || 'scenes';
        const tabTitles = {
            scenes:  'SCENE GALLERY',
            enemies: 'ENEMY GALLERY',
            bosses:  'BOSS GALLERY',
        };
        drawTextOutlined(ctx, tabTitles[tab], GAME.W / 2, 8, '#ffe070', '#a82020', 1, 'center');
        // R266: tab strip showing the three sections; active one highlighted.
        const tabs = ['SCENES', 'ENEMIES', 'BOSSES'];
        const tabKeys = ['scenes', 'enemies', 'bosses'];
        const tabY = 18;
        const tabSpacing = 56;
        const totalTabW = tabs.length * tabSpacing;
        const tabStartX = (GAME.W - totalTabW) / 2 + tabSpacing / 2;
        for (let i = 0; i < tabs.length; i++) {
            const tx = tabStartX + i * tabSpacing;
            const isActive = tabKeys[i] === tab;
            this._menuTarget(SCENE.GALLERY, tx - tabSpacing / 2, 4, tabSpacing, 25, null,
                () => { this._galleryTap = tabKeys[i]; return 'cycle'; });
            drawText(ctx, tabs[i], tx, tabY, isActive ? '#ffe070' : DIM, 1, 'center');
            if (isActive) {
                ctx.fillStyle = '#ffe070';
                ctx.fillRect(tx - 16, tabY + 8, 32, 1);
            }
        }

        // R266: 5-column grid with wider cells + 2-line label space so long
        // names like "LIST COPIER 3000" and "STEVE JOBS" don't bleed into
        // the neighbor cell. cellH now includes 14px label band.
        // R266: tightened cell heights so 4 rows fit between the tab strip
        // (ends y≈28) and the footer hint (starts y=GAME.H-12).
        // labelH must accommodate 2 lines of 7px text + 2px baseline gap =
        // ~16px; tested empirically against "BOARDROOM" → "BOARD"/"ROOM".
        // R729: creatures get taller cells and fewer rows, there are only a few.
        const COLS = 5;
        const wide = tab === 'scenes';
        const cellW = 46, thumbH = wide ? 20 : 37, labelH = wide ? 17 : 23, cellH = thumbH + labelH;
        const gapX = 4, gapY = wide ? 0 : 1;
        const gridW = COLS * cellW + (COLS - 1) * gapX;
        const startX = Math.round((GAME.W - gridW) / 2);
        const startY = 30;
        // Five rows clear the footer; the sixth, with the ending in it, used to
        // be drawn below the screen. Scroll only when the cursor leaves the five
        // in view: a grid that moved under the mouse would open another picture.
        const VIS_ROWS = wide ? 5 : 3;
        const row = Math.floor((this.galleryIndex || 0) / COLS);
        const lastScroll = Math.max(0, Math.ceil(entries.length / COLS) - VIS_ROWS);
        const scroll = Math.max(row - VIS_ROWS + 1, Math.min(this._galleryScroll || 0, row, lastScroll));
        this._galleryScroll = scroll;
        for (let i = 0; i < entries.length; i++) {
            const e = entries[i];
            const r = Math.floor(i / COLS) - scroll;
            if (r < 0 || r >= VIS_ROWS) continue;
            const c = i % COLS;
            const x = startX + c * (cellW + gapX);
            const y = startY + r * (cellH + gapY);
            const selected = i === this.galleryIndex;
            this._menuTarget(SCENE.GALLERY, x, y, cellW, cellH, () => { this.galleryIndex = i; });
            // Thumbnail or locked silhouette
            if (e.unlock && sprites.has(e.key)) {
                this._drawThumb(e.key, x, y, cellW, thumbH);
            } else {
                ctx.fillStyle = '#1a0a18';
                ctx.fillRect(x, y, cellW, thumbH);
                drawText(ctx, e.unlock ? '...' : '?', x + cellW / 2, y + thumbH / 2 - 3, DIM, 1, 'center');
            }
            // Selection frame
            if (selected) {
                ctx.strokeStyle = '#ffe070';
                ctx.lineWidth = 1;
                ctx.strokeRect(x - 0.5, y - 0.5, cellW + 1, cellH);
            }
            // Label below thumbnail — wrap to 2 lines if too long, and clip
            // to a per-cell scissor so nothing leaks past the cell edges.
            const labelCol = selected ? '#ffe070' : (e.unlock ? '#c0a0d0' : DIM);
            // Wrap at maxChars=7 (cellW=46 / 6px-per-char).
            const lines = this._wrapLabel(e.label, 7);
            ctx.save();
            ctx.beginPath();
            // Clip horizontally tight to cell, vertically loose so both
            // wrapped lines render fully.
            ctx.rect(x - 2, y + thumbH - 1, cellW + 4, labelH + 2);
            ctx.clip();
            // Center the line stack vertically inside labelH.
            const totalH = lines.length * 7 + (lines.length - 1) * 1;
            const lineY = y + thumbH + Math.floor((labelH - totalH) / 2) + (wide ? 0 : 1);
            for (let li = 0; li < lines.length; li++) {
                drawText(ctx, lines[li], x + cellW / 2, lineY + li * 8, labelCol, 1, 'center');
            }
            ctx.restore();
        }
        if (scroll > 0) drawText(ctx, '^', GAME.W - 4, startY, DIM, 1, 'center');
        if (scroll < lastScroll) drawText(ctx, 'V', GAME.W - 4, startY + VIS_ROWS * (cellH + gapY) - 10, DIM, 1, 'center');
        drawText(ctx, input.activeDevice === 'touch' ? 'TAP A PICTURE OR A SECTION' : sectionFooter('MOVE', 'VIEW', 'SECTION'),
            GAME.W / 2, GAME.H - 8, DIM, 1, 'center');
    }

    // ---- Leaderboard scene ---------------------------------------------
    // Online high-score boards (Any% / Time Trial / Endless / Weekly / Daily),
    // an arcade-style 3-letter name-entry widget at the top (initials persist
    // via the leaderboard client's localStorage), and a top-20 list fetched
    // per tab on entry/switch.
    _enterLeaderboard() {
        this.scene = SCENE.LEADERBOARD;
        this._lbTab = 0;   // index into _lbTabs below
        // Today's daily challenge supplies the DAILY board's day key (which
        // partitions the board) and its name for the subtitle. The weekly board
        // is partitioned by ISO-week key and rolls over every Monday.
        const today = dailyChallenge.todayChallenge();
        const week = dailyChallenge.weeklyKey();
        this._lbTabs = [
            { mode: 'any',       title: 'ANY%',       ranked: 'score' },
            { mode: 'timeTrial', title: 'TIME TRIAL', ranked: 'time'  },
            // R692: endless ranks by wave depth — stages_cleared carries waves.
            { mode: 'endless',   title: 'ENDLESS',    ranked: 'waves' },
            { mode: 'weekly',    title: 'WEEKLY: ' + week, ranked: 'score', day: week },
            { mode: 'daily',     title: 'DAILY: ' + today.name, ranked: 'score', day: today.day },
        ];
        // Name-entry state: 3 initials, edit cursor 0..2. Seed from saved name.
        const saved = (leaderboard.name || 'AAA').padEnd(3, 'A').slice(0, 3);
        this._lbInitials = saved.split('');
        this._lbNameCursor = 0;
        this._lbFetch(this._lbTabs[0]);
    }

    _lbFetch(tab) {
        // Fire-and-forget; _drawLeaderboard reads leaderboard.cached(...).
        // Partitioned boards (daily/weekly) carry a `day` key and need it
        // passed through to route the fetch (and cache) to the right sub-board.
        if (tab.day) leaderboard.fetch(tab.mode, 20, { day: tab.day });
        else leaderboard.fetch(tab.mode, 20);
    }

    _tickLeaderboard() {
        // Close → back to the menu we came from (MAIN_MENU).
        if (input.isPressed('pause')) {
            audio.sfx('select');
            this.scene = this._menuReturnScene || SCENE.MAIN_MENU;
            return;
        }
        // Next board, or the one a tap on the title asked for (see
        // _drawLeaderboard).
        if (sectionPressed()) {
            const n = this._lbTabs.length;
            this._lbTab = (this._lbTab + (this._lbStep || 1) + n) % n;
            this._lbStep = 0;
            audio.sfx('select');
            this._lbFetch(this._lbTabs[this._lbTab]);
            return;
        }
        // LEFT/RIGHT move the name-entry cursor.
        if (input.isPressed('left'))  { this._lbNameCursor = (this._lbNameCursor + 2) % 3; audio.sfx('select'); }
        if (input.isPressed('right')) { this._lbNameCursor = (this._lbNameCursor + 1) % 3; audio.sfx('select'); }
        // UP/DOWN cycle the character at the cursor.
        this._tickInitial();
        // X confirms the name (persists it for the next submission).
        if (input.isPressed('shoot') || input.isPressed('jump') || input.isPressed('start')) {
            const name = this._lbInitials.join('').replace(/\s+$/, '') || 'AAA';
            leaderboard.confirmName(name);
            audio.sfx('menu');
            this._pushUnlockToast('NAME SET', name);
        }
    }

    _tickInitial() {
        const n = NAME_CHARS.length;
        const step = (input.isPressed('up') ? 1 : 0) - (input.isPressed('down') ? 1 : 0);
        if (!step) return;
        this._lbTyped = null;
        const at = Math.max(0, NAME_CHARS.indexOf(this._lbInitials[this._lbNameCursor] || 'A'));
        this._lbSetChar(NAME_CHARS[(at + step + n) % n]);
        audio.sfx('select');
    }

    // Post a finished run, then call show(result). The run goes out at once
    // under the saved name; a player who never chose one is asked afterwards and
    // the same run is posted again with it (the server keeps one row per run id).
    // So nothing is lost if they close the page instead of answering.
    _postRun({ quiet = false, ...run }, show) {
        leaderboard.submit(run).then((r) => {
            // The date comes from this device; if it is far off there is no such board.
            if (r.error === 'bad_date' && !quiet) this._pushUnlockToast('DAILY NOT RANKED', "CHECK YOUR DEVICE'S DATE");
            if (!r.ok && !r.willRetry) return;   // refused, or no board (desktop app)
            if (r.ok) show(r);
            else if (!quiet) this._pushUnlockToast('SCORE NOT SENT YET', 'WILL TRY AGAIN LATER');
            if (r.ok && !r.verified) return;
            if (!leaderboard.needsName) {
                if (leaderboard.name !== run.name) leaderboard.submit({ ...run, name: leaderboard.name });
            } else if (this._namePrompt) this._namePrompt.runs.push(run);
            else if (RESULT_SCENES.has(this.scene)) {
                this._lbInitials = ['A', 'A', 'A'];
                this._lbNameCursor = 0;
                this._lbTyped = null;
                this._namePrompt = { runs: [run], age: 0, scene: this.scene };
            }
        });
    }

    // True while the question is up; the screen behind it waits.
    _tickNamePrompt() {
        const ask = this._namePrompt;
        if (ask && (this.scene !== ask.scene || this.transition > 0)) this._namePrompt = null;
        if (!this._namePrompt || this._endingAlone()) { input.onType = null; return false; }
        input.onType = (key) => this._typeInitial(key);
        // Ignore presses left over from the fight, however long they go on.
        const firing = this._stillFiring(++ask.age);
        if (!ask.open) ask.open = !firing && ask.age >= 40;
        if (!ask.open) return true;
        // START on a controller also counts as pause; there it means "go".
        const start = input.isPressed('start');
        if ((input.isPressed('pause') && !start) || (input.activeDevice === 'gamepad' && input.isPressed('special'))) {
            leaderboard.confirmName('AAA');
            this._namePrompt = null;
            audio.sfx('select');
            return true;
        }
        if (input.isPressed('left'))  { this._lbNameCursor = Math.max(0, this._lbNameCursor - 1); this._lbTyped = null; audio.sfx('select'); }
        if (input.isPressed('right')) { this._lbNameCursor = Math.min(2, this._lbNameCursor + 1); this._lbTyped = null; audio.sfx('select'); }
        this._tickInitial();
        // On a keyboard only Enter goes on: a thumb still on the jump key would sign AAA.
        if (input.isPressed('shoot') || start || (input.isPressed('jump') && input.activeDevice !== 'keyboard')) {
            audio.sfx('menu');
            if (this._lbTyped == null && this._lbNameCursor < 2) { this._lbNameCursor++; return true; }
            const name = leaderboard.confirmName(this._lbInitials.join('').trim() || 'AAA');
            this._namePrompt = null;
            for (const run of ask.runs) if (run.name !== name) leaderboard.submit({ ...run, name });
            this._pushUnlockToast('NAME SET', name);
        }
        return true;
    }

    // Letters straight from the keyboard. As in any text box they go in at the
    // cursor and replace what stood after it; Backspace takes the last one away.
    _typeInitial(key) {
        if (!this._namePrompt) return;
        // The fire key is a letter here. Its release is not reported, so allow for
        // the time it is down.
        if (!this._namePrompt.open) { this._fireUpT = -5; return; }
        const back = key === 'Backspace';
        const kept = this._lbTyped ?? this._lbInitials.slice(0, back ? 3 : this._lbNameCursor).join('');
        this._lbTyped = back ? kept.slice(0, -1) : (kept + key).slice(0, 3);
        this._lbInitials = [...this._lbTyped.padEnd(3, ' ')];
        this._lbNameCursor = Math.min(this._lbTyped.length, 2);
        audio.sfx('select');
    }

    _drawNamePrompt() {
        if (!this._namePrompt || this.scene !== this._namePrompt.scene || this._endingAlone()) return;
        const ctx = this.ctx;
        const w = 176, h = 98, x = (GAME.W - w) / 2, y = 62;
        // The results behind have not appeared yet, so say what is being signed.
        const run = this._namePrompt.runs[0];
        const result = run.mode === 'endless' ? 'WAVE ' + run.stagesCleared
            : run.mode === 'timeTrial' ? 'TIME ' + this._lbFmtTime(run.timeFrames)
            : run.score.toLocaleString() + ' POINTS';
        this._menuTargets = [];   // the screen behind is not clickable
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillRect(0, 0, GAME.W, GAME.H);
        ctx.fillStyle = '#ffe070';
        ctx.fillRect(x, y, w, h);
        ctx.fillStyle = '#1a0a18';
        ctx.fillRect(x + 1, y + 1, w - 2, h - 2);
        drawTextOutlined(ctx, 'SIGN YOUR SCORE', GAME.W / 2, y + 8, '#ffe070', '#a82020', 1, 'center');
        drawText(ctx, result, GAME.W / 2, y + 21, '#fff', 1, 'center');
        const device = input.activeDevice;
        drawText(ctx, device === 'keyboard' ? 'TYPE YOUR INITIALS' : 'ENTER YOUR INITIALS', GAME.W / 2, y + 34, '#c0a0d0', 1, 'center');
        for (let i = 0; i < 3; i++) {
            const sel = i === this._lbNameCursor;
            const cx = GAME.W / 2 + (i - 1) * 32;
            const ch = this._lbInitials[i] === ' ' ? '_' : this._lbInitials[i];
            drawText(ctx, ch, cx, y + 54, sel ? '#fff' : '#ffd060', 2, 'center');
            if (sel) { ctx.fillStyle = '#ffe070'; ctx.fillRect(cx - 8, y + 71, 16, 1); }
            // Tap above a letter for the next one, below it for the one before.
            const pick = () => { this._lbNameCursor = i; };
            this._menuTarget(this.scene, cx - 16, y + 42, 32, 18, pick, 'up');
            this._menuTarget(this.scene, cx - 16, y + 60, 32, 18, pick, 'down');
        }
        this._menuTarget(this.scene, x, y + 80, w / 2, 18, () => { this._lbNameCursor = 2; });
        this._menuTarget(this.scene, x + w / 2, y + 80, w / 2, 18, null, 'pause');
        const go = device !== 'touch' && this._lbTyped == null && this._lbNameCursor < 2 ? 'NEXT' : 'SAVE';
        drawText(ctx, device === 'touch' ? go : promptKey('confirm') + ' ' + go, x + w / 4, y + 85, '#a08090', 1, 'center');
        drawText(ctx, device === 'touch' ? 'SKIP' : promptKey(device === 'gamepad' ? 'special' : 'back') + ' SKIP', x + w * 3 / 4, y + 85, '#a08090', 1, 'center');
        // Nothing else on this screen reacts, a tap outside included.
        this._menuTarget(this.scene, 0, 0, GAME.W, GAME.H, null, 'none');
    }

    _lbSetChar(ch) {
        this._lbInitials[this._lbNameCursor] = ch;
    }

    _drawLeaderboard() {
        const ctx = this.ctx;
        // Own full-screen backdrop (like stage-select) — this scene is not a
        // modal over the menu, so it must not reuse _drawSubMenuBackdrop.
        ctx.fillStyle = '#0a0410';
        ctx.fillRect(0, 0, GAME.W, GAME.H);
        ctx.fillStyle = '#1a0a1a';
        for (let y = 0; y < GAME.H; y += 8) for (let x = 0; x < GAME.W; x += 8) {
            if (((x + y) >> 3) & 1) ctx.fillRect(x, y, 4, 4);
        }
        const tab = this._lbTabs[this._lbTab];
        const cache = tab.day
            ? leaderboard.cached(tab.mode, tab.day)
            : leaderboard.cached(tab.mode);

        drawTextOutlined(ctx, 'LEADERBOARD', GAME.W / 2, 14, '#ffe070', '#a82020', 1, 'center');
        // The title is the button for touch and mouse: left half for the board
        // before, right half for the next.
        drawText(ctx, '< ' + tab.title + ' >', GAME.W / 2, 26, '#ffd0d0', 1, 'center');
        this._menuTarget(SCENE.LEADERBOARD, 0, 8, GAME.W, 29, null,
            x => { this._lbStep = x < GAME.W / 2 ? -1 : 1; return 'cycle'; });

        // Name-entry widget.
        const nameY = 40;
        drawText(ctx, 'YOUR NAME', GAME.W / 2, nameY, '#c0a0d0', 1, 'center');
        const slotW = 14;
        const totalW = slotW * 3;
        const nx0 = (GAME.W - totalW) / 2;
        for (let i = 0; i < 3; i++) {
            const sx = nx0 + i * slotW + slotW / 2;
            const sel = i === this._lbNameCursor;
            const ch = this._lbInitials[i] === ' ' ? '_' : (this._lbInitials[i] || 'A');
            if (sel) {
                drawText(ctx, '^', sx, nameY + 8, '#ffe070', 1, 'center');
            }
            drawText(ctx, ch, sx, nameY + 16, sel ? '#fff' : '#ffd060', 1, 'center');
        }

        // Board list.
        const listX = 28;
        const listTop = 72;
        const rowH = 9;
        const maxRows = Math.floor((GAME.H - listTop - 16) / rowH);

        if (!cache || cache.status !== 'ok') {
            const msg = !cache ? 'LOADING...'
                : (cache.status === 'error' ? 'BOARD UNAVAILABLE' : 'NO SCORES YET');
            drawText(ctx, msg, GAME.W / 2, listTop + 20, '#806890', 1, 'center');
        } else if (cache.entries.length === 0) {
            const empty = tab.mode === 'endless'
                ? 'BE THE FIRST — SURVIVE THE WAVES!'
                : 'BE THE FIRST — BEAT THE GAME!';
            drawText(ctx, empty, GAME.W / 2, listTop + 20, '#806890', 1, 'center');
        } else {
            const rows = cache.entries.slice(0, maxRows);
            for (let i = 0; i < rows.length; i++) {
                const e = rows[i];
                const y = listTop + i * rowH;
                const rank = String(i + 1).padStart(2, ' ');
                drawText(ctx, rank, listX, y, '#806890', 1, 'left');
                drawText(ctx, (e.name || 'AAA').slice(0, 8), listX + 18, y, '#fff', 1, 'left');
                if (e.bonzi) drawText(ctx, 'BONZI', 102, y, '#c890ff', 1, 'left');
                const val = tab.ranked === 'time'
                    ? this._lbFmtTime(e.time_frames)
                    // R692: endless rows show wave depth, the board's rank key.
                    : tab.ranked === 'waves'
                    ? 'WAVE ' + (e.stages_cleared || 0)
                    : String(e.score).padStart(6, ' ');
                drawText(ctx, val, GAME.W - listX, y, '#ffd060', 1, 'right');
            }
        }

        // R694: this session's last verified submit on this board — the "you
        // are here" line a top-20 list can't give a mid-pack player. Pinned
        // above the footer (row 16 of the list ends at y=214, footer at 232).
        const mine = leaderboard.lastRank(tab.mode, tab.day);
        if (mine) {
            drawText(ctx, 'YOUR LAST RUN: #' + mine.rank + ' OF ' + mine.total,
                GAME.W / 2, GAME.H - 18, '#80c080', 1, 'center');
        }

        drawText(ctx, input.activeDevice === 'touch' ? 'ARROWS NAME  TAP TITLE FOR NEXT BOARD' : sectionFooter('NAME', 'SAVE', 'BOARD'),
            GAME.W / 2, GAME.H - 8, DIM, 1, 'center');
    }

    _lbFmtTime(frames) {
        const total = Math.max(0, Math.floor(frames || 0));
        const min = Math.floor(total / 3600);
        const sec = Math.floor((total / 60) % 60);
        return `${min}:${String(sec).padStart(2, '0')}`;
    }

    // R266: wrap a label into lines of ~maxChars. Breaks at spaces and after
    // hyphens; a word too long for a line is cut in the middle so the full label
    // still reads (e.g. "ALGORITHM" → "ALGO-" / "RITHM").
    _wrapLabel(label, maxChars) {
        const lines = [];
        for (const word of label.replace(/-/g, '- ').split(' ')) {
            const last = lines[lines.length - 1];
            const joined = last && last + (last.endsWith('-') ? '' : ' ') + word;
            if (joined && joined.length <= maxChars + 1) lines[lines.length - 1] = joined;
            else if (word.length <= maxChars + 1) lines.push(word);
            else {
                const mid = Math.floor(word.length / 2);
                lines.push(word.slice(0, mid) + '-', word.slice(mid));
            }
        }
        return lines;
    }

    // R278: wrap a stage label across up to `maxLines` lines, each <= maxChars.
    // Greedy line-fill: keep adding words to the current line until adding
    // the next word would overflow, then start a new line. Hard-truncates
    // the last line if the full text won't fit in the available lines.
    _wrapStageLabel(label, maxChars, maxLines) {
        if (label.length <= maxChars) return [label];
        const words = label.split(' ');
        const lines = [];
        let cur = '';
        for (const w of words) {
            const trial = cur ? (cur + ' ' + w) : w;
            if (trial.length <= maxChars) {
                cur = trial;
            } else {
                if (cur) lines.push(cur);
                // If a single word is longer than maxChars, split it mid-word.
                if (w.length > maxChars) {
                    const mid = Math.ceil(w.length / 2);
                    lines.push(w.slice(0, mid));
                    cur = w.slice(mid);
                } else {
                    cur = w;
                }
            }
            if (lines.length >= maxLines) break;
        }
        if (cur && lines.length < maxLines) lines.push(cur);
        // Hard-truncate trailing line if any words got dropped
        if (lines.length === 0) lines.push(label.slice(0, maxChars));
        for (let i = 0; i < lines.length; i++) {
            if (lines[i].length > maxChars) lines[i] = lines[i].slice(0, maxChars);
        }
        return lines;
    }

    // ============== Inter-stage cinematic card ==============
    // Painted scene + stage name + tagline shown between stage_clear and
    // the next stage_intro. Player advances with X or auto-advances after 240f.
    _tickStageCard() {
        // Already leaving. A card that times out used to go on counting through
        // the fade, and its next tick started a stage in place of the ending.
        if (this.transition > 0) return;
        this.storyTimer++;
        const scene = this._extraCards?.[0];
        if (this.storyTimer === 1 && CARD_SOUND[scene]) audio.sfx(CARD_SOUND[scene]);
        if (this.storyTimer % 10 === 1 && CARD_BURNS.has(scene)) audio.sfx('fireLoop');
        if (this.storyTimer > 240 || (this.storyTimer > 40 && ['shoot', 'jump', 'start'].some(a => input.isPressed(a)))) {
            audio.sfx('select');
            // R281: extra-cards queue lets stage transitions chain multiple
            // painted cinematics back-to-back. Used for the Ballmer-escapes
            // beat between stage 5 (Board Room) and stage 6 (Office).
            if (this._extraCards && this._extraCards.length > 0) {
                this._extraCards.shift();
                // A finale has no next stage, so no stage card follows its own.
                if (this._extraCards.length || !this._pendingFinale) {
                    this.storyTimer = 0;
                    return;
                }
            }
            // R374: _pendingFinale routes to a scene (gameComplete /
            // epilogue / title) instead of starting another stage. Used
            // by the Mecha-Gates victory cinematic to land at GAME_COMPLETE
            // after the painted card finishes.
            if (this._pendingFinale) {
                const finale = this._pendingFinale;
                this._pendingFinale = null;
                this._pendingStage = null;
                this._extraCards = null;
                this._secretDiscoveryCard = false;
                this._fadeTo(finale);
                return;
            }
            const next = this._pendingStage || (this.currentStage + 1);
            this._secretDiscoveryCard = false;
            this._startStage(next);
        }
    }
    _drawStageCard() {
        const ctx = this.ctx;
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, GAME.W, GAME.H);
        // Pick the card for the upcoming stage. A finale has none to name, and while the card
        // fades it stays as it was: what decides it has been cleared by then.
        if (!(this.transition > 0) || !this._card) {
            const n = this._pendingStage || (this.currentStage + 1);
            this._card = { next: this._pendingFinale ? 0 : n, key: this._extraCards?.length ? this._extraCards[0] : STAGE_CARD_KEYS[n] };
        }
        const { next, key } = this._card;
        // R226: post-renumber stage IDs. New stage 4 = PIPELINE; old 4-8 are
        // now 5-9; old secret 9 is now 10. Card key strings haven't changed,
        // only the integer keys they're mapped under.
        // R291: Gates arc inserts cards at 9 (corridor) and 10 (arena)
        // between Keynote (8) and Founder's (now 11). Bossrush 12, Cloud 13,
        // RecycleBin 14.
        // R476: pull from module-level STAGE_CARD_KEYS (single source of truth).
        const t = this.storyTimer;
        if (key && sprites.has(key)) {
            const img = sprites.images.get(key);
            // Ken-Burns zoom — modest 1.08 → 1.18 so the crop stays predictable.
            // Painted cards have Clippy near bottom-center; we pan UP (revealing
            // the environment above Clippy) so the subject is always visible.
            const zoom = 1.08 + Math.min(0.10, t * 0.0005);
            const scale = (GAME.W / img.width) * zoom;
            const dw = img.width * scale;
            const dh = img.height * scale;
            // Anchor on Clippy: start at frac 0.55 (lower-mid), pan to 0.35 (upper-mid)
            const panT = Math.min(1, t / 240);
            const frac = 0.55 - panT * 0.20;
            const dy = -(dh - GAME.H) * frac;
            // Averaged, or rows and columns of pixels jump about during the zoom.
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            const part = viewFor(this.hero, key, GAME.W, 164);
            if (part) {
                const k = 1 + Math.min(0.08, t * 0.0004), w = part.w / k, h = part.h / k;       // the same slow zoom, inside the part
                ctx.drawImage(img, part.x + (part.w - w) / 2, part.y + (part.h - h) / 2, w, h, 0, 30, GAME.W, 164);
            } else ctx.drawImage(img, (GAME.W - dw) / 2, dy, dw, dh);
            ctx.imageSmoothingEnabled = false;
        } else {
            // Asset-missing fallback: deep navy gradient + faint stage label badge.
            // Far better than a flat black screen — tells the player something
            // intentional is happening even when art fails to load. Gradient
            // is static — cache after first build to avoid per-frame allocation.
            if (!this._stageCardFallbackGrad) {
                const grad = ctx.createLinearGradient(0, 0, 0, GAME.H);
                grad.addColorStop(0, '#1a0a1a');
                grad.addColorStop(0.5, '#0a0612');
                grad.addColorStop(1, '#1a0a1a');
                this._stageCardFallbackGrad = grad;
            }
            ctx.fillStyle = this._stageCardFallbackGrad;
            ctx.fillRect(0, 0, GAME.W, GAME.H);
            // Pulsing center diamond as a visual placeholder
            const pulse = 0.4 + Math.sin(t * 0.08) * 0.2;
            ctx.fillStyle = `rgba(255, 224, 112, ${pulse})`;
            const cx = GAME.W / 2, cy = GAME.H / 2;
            for (let i = 0; i < 4; i++) ctx.fillRect(cx - 2 + (i === 1 ? 2 : i === 3 ? -2 : 0), cy - 2 + (i === 0 ? -2 : i === 2 ? 2 : 0), 2, 2);
        }
        // Letterbox bars
        const barH = 30;
        ctx.fillStyle = 'rgba(0,0,0,0.85)';
        ctx.fillRect(0, 0, GAME.W, barH);
        ctx.fillRect(0, GAME.H - barH, GAME.W, barH);

        // Inter-stage dialog beats in the TOP letterbox.
        // Beat 1 fades in at t > 30, beat 2 at t > 90. Each holds until card exit.
        const dialog = STAGE_CARD_DIALOG[next];
        if (dialog) {
            if (t > 30) {
                const k = Math.min(1, (t - 30) / 25);
                ctx.globalAlpha = k;
                drawText(ctx, dialog[0], GAME.W / 2, 10, '#ffe070', 1, 'center');
                ctx.globalAlpha = 1;
            }
            if (t > 90) {
                const k = Math.min(1, (t - 90) / 25);
                ctx.globalAlpha = k;
                drawText(ctx, dialog[1], GAME.W / 2, 19, '#c0a0d0', 1, 'center');
                ctx.globalAlpha = 1;
            }
        }

        // Stage name + tagline appearing in the lower letterbox
        const stg = STAGES[next];
        if (stg) {
            if (t > 20) {
                const k = Math.min(1, (t - 20) / 30);
                ctx.globalAlpha = k;
                // 7-px font + 1-px outline = ~9px tall glyphs. Stack with
                // 10px vertical pitch so STAGE N / NAME / TAGLINE read as
                // distinct rows. Earlier 8-px pitch fused stage-name with
                // STAGE-N row when both had outline pixels.
                drawText(ctx, 'STAGE ' + stg.displayId, GAME.W / 2, GAME.H - 28, '#ffe070', 1, 'center');
                drawTextOutlined(ctx, stg.name, GAME.W / 2, GAME.H - 18, '#ff5050', '#1a0000', 1, 'center');
                ctx.globalAlpha = 1;
            }
            if (t > 80) {
                const k = Math.min(1, (t - 80) / 30);
                ctx.globalAlpha = k;
                drawText(ctx, stg.tagline, GAME.W / 2, GAME.H - 8, '#c0a0d0', 1, 'center');
                ctx.globalAlpha = 1;
            }
        }
        // Secret-discovery flourish — when the no-damage stage-1 clear routes
        // the player to stage 9, paint a cyan "SECRET FOUND" overlay across
        // the center of the card so the moment lands. Cyan keeps it visually
        // distinct from the normal red/gold stage palette.
        if (this._secretDiscoveryCard) {
            // Flash band — full-width across the middle of the canvas
            const flash = Math.max(0, 1 - t / 90);   // fades over first 1.5s
            if (flash > 0) {
                ctx.fillStyle = `rgba(122, 240, 255, ${(flash * 0.45).toFixed(3)})`;
                ctx.fillRect(0, GAME.H / 2 - 20, GAME.W, 40);
            }
            // Label appears just after the flash starts
            if (t > 12) {
                const k = Math.min(1, (t - 12) / 25);
                const pulse = (Math.sin(t * 0.16) + 1) * 0.5;
                ctx.globalAlpha = k * (0.65 + pulse * 0.35);
                drawTextOutlined(ctx, 'SECRET FOUND', GAME.W / 2, GAME.H / 2 - 8, '#7af0ff', '#0a1a24', 2, 'center');
                drawText(ctx, 'OFF THE GRID', GAME.W / 2, GAME.H / 2 + 6, '#80a0c0', 1, 'center');
                ctx.globalAlpha = 1;
            }
        }
        // Blinking "X" hint in the upper-right corner — small footprint so it doesn't
        // crowd the dialog beats below, and the player learns the input quickly anyway.
        if (t > 130 && (t % 60) < 40) {
            drawText(ctx, GO() + ' >', GAME.W - 4, 2, '#a08090', 1, 'right');
        }
    }

    // R610: relic draft screen. Three side-by-side cards; the selected one
    // glows gold and shows its name + trade. Left/right (or up/down) move the
    // selection; shoot/jump confirms. Drawn over a dimmed backdrop so it reads
    // as a deliberate between-stage decision beat.
    _drawRelicPick() {
        const ctx = this.ctx;
        const offer = this._relicOffer;
        ctx.fillStyle = '#0a0610';
        ctx.fillRect(0, 0, GAME.W, GAME.H);
        // Soft vignette wash so the cards pop.
        ctx.fillStyle = 'rgba(40, 24, 60, 0.5)';
        ctx.fillRect(0, 0, GAME.W, GAME.H);
        drawTextOutlined(ctx, 'CHOOSE YOUR EDGE', GAME.W / 2, 20, '#ffd040', '#1a0800', 1, 'center');
        // R613: Endless drafts read as a survival reward, not a campaign beat.
        const relicSub = this._relicReturnEndless
            ? 'A RELIC TO SURVIVE THE SWARM'
            : 'A RELIC FOR THE ROAD AHEAD';
        drawText(ctx, relicSub, GAME.W / 2, 34, '#a890c0', 1, 'center');
        if (!offer) { return; }
        const choices = offer.choices;
        const n = choices.length;
        const cardW = 72, cardH = 120, gap = 6;
        const totalW = n * cardW + (n - 1) * gap;
        const startX = (GAME.W - totalW) / 2;
        const cardY = 54;
        const pulse = (Math.sin(performance.now() * 0.006) + 1) * 0.5;
        for (let i = 0; i < n; i++) {
            const r = choices[i];
            const cx = startX + i * (cardW + gap);
            this._menuTarget(SCENE.RELIC_PICK, cx, cardY, cardW, cardH, () => { offer.index = i; });
            const sel = i === offer.index;
            // Card body.
            ctx.fillStyle = sel ? '#241830' : '#160e1e';
            ctx.fillRect(cx, cardY, cardW, cardH);
            // Border — gold + pulsing on selected, dim purple otherwise.
            ctx.fillStyle = sel ? `rgba(255, 208, 64, ${(0.6 + pulse * 0.4).toFixed(3)})` : '#3a2850';
            const bw = sel ? 2 : 1;
            ctx.fillRect(cx, cardY, cardW, bw);
            ctx.fillRect(cx, cardY + cardH - bw, cardW, bw);
            ctx.fillRect(cx, cardY, bw, cardH);
            ctx.fillRect(cx + cardW - bw, cardY, bw, cardH);
            // Its picture, then the name below it.
            const icon = sprites.images.get('relic_' + r.id);
            if (icon) ctx.drawImage(icon, cx + ((cardW - icon.width) >> 1), cardY + 8 + ((34 - icon.height) >> 1));
            // Relic name — wrap onto two lines if it has a space.
            const nameCol = sel ? '#ffd040' : '#c8b0e0';
            const parts = r.name.split(' ');
            if (parts.length > 1) {
                drawText(ctx, parts[0], cx + cardW / 2, cardY + 48, nameCol, 1, 'center');
                drawText(ctx, parts.slice(1).join(' '), cx + cardW / 2, cardY + 58, nameCol, 1, 'center');
            } else {
                drawText(ctx, r.name, cx + cardW / 2, cardY + 53, nameCol, 1, 'center');
            }
            // Divider.
            ctx.fillStyle = '#3a2850';
            ctx.fillRect(cx + 8, cardY + 71, cardW - 16, 1);
            // Trade description — split on ' / ' so upside / downside stack.
            const descCol = sel ? '#e0d0f0' : '#8a78a0';
            const segs = r.desc.split(' / ');
            let ly = cardY + 80;
            for (const seg of segs) {
                // Wrap each segment to ~2 short lines if needed.
                const words = seg.split(' ');
                let line = '';
                for (const w of words) {
                    const trial = line ? line + ' ' + w : w;
                    if (trial.length > 11) {
                        drawText(ctx, line, cx + cardW / 2, ly, descCol, 1, 'center');
                        ly += 9;
                        line = w;
                    } else { line = trial; }
                }
                if (line) { drawText(ctx, line, cx + cardW / 2, ly, descCol, 1, 'center'); ly += 11; }
            }
        }
        // Prompt.
        if ((performance.now() % 1000) < 650) {
            const choose = input.activeDevice === 'gamepad' ? 'D-PAD' : `${promptKey('left')} / ${promptKey('right')}`;
            drawText(ctx, input.activeDevice === 'touch' ? 'TAP A RELIC TO TAKE IT'
                : `${choose}  -  ${promptKey('shoot')} TO TAKE`, GAME.W / 2, GAME.H - 12, '#ffd040', 1, 'center');
        }
        // Show the relics already collected this run as a small tally.
        if (this.runRelics && this.runRelics.length) {
            drawText(ctx, 'HELD: ' + this.runRelics.length, GAME.W - 4, GAME.H - 12, '#8a78a0', 1, 'right');
        }
    }

    // ============== Stage select ==============
    // 3B and 4B are not saved as the furthest stage, only the numbered ones are.
    // That they were played is, so a player who got there finds them again.
    _branchPlayed(after) {
        return this.unlockedStage === after && achievements.stats.life.stagePlays[BRANCH_STAGE[after]] > 0;
    }
    // Bonzi can only be chosen once Clippy is through, so he goes by what he cleared himself.
    _furthestStage() {
        if (this.hero === 'bonzi') {
            // The first one he has not cleared, counted from where he began.
            const has = n => achievements.stats.bonziStagesCleared.has(n), open = n => !has(n);
            return CAMPAIGN.slice(Math.max(0, CAMPAIGN.findIndex(has))).find(open) ?? CAMPAIGN.find(open) ?? 13;
        }
        const n = Math.min(13, this.unlockedStage);
        return this._branchPlayed(n) ? BRANCH_STAGE[n] : n;
    }
    _stageSelectAllowed(stage) {
        if (this._konamiUnlocked) return !!STAGES[stage];
        const cleared = achievements.unlocked.has('clear_game');
        if (stage >= 1 && stage <= 13) return cleared || stage <= this.unlockedStage;
        if (stage === 25) return cleared || this.unlockedStage > 3 || this._branchPlayed(3);
        if (stage === 23) return cleared || this.unlockedStage > 4 || this._branchPlayed(4);
        if (stage === 14) return !!achievements.stats.secretStageDiscovered;
        return POST_GAME_STAGES.includes(stage) && cleared;
    }
    // Off the main road and never started. The menu counts those that are open, their
    // tiles say NEW, and the last screen after the credits shows them.
    _isNewStage(n) { return STAGES[n].category !== 'campaign' && !(achievements.stats.life.stagePlays[n] > 0); }
    _newStages() { return this._stageSelectList().filter(n => this._isNewStage(n)); }
    // Opens on a new stage, with those that follow in view, else on the furthest one:
    // that is where most people coming back want to go.
    _openStageSelect(stage = this._newStages()[0] ?? this._furthestStage()) {
        const list = this._stageSelectList();
        this.stageSelectIndex = Math.max(0, list.indexOf(stage));
        const row = Math.floor(this.stageSelectIndex / 4), last = Math.ceil(list.length / 4) - 3;
        this.stageSelectScroll = Math.max(0, Math.min(last, this._isNewStage(stage) ? row : row - 2));
        this.scene = SCENE.STAGE_SELECT;
    }
    // What is kept for each hero alone: a ghost, the best times and the best rank.
    _ghostSlot(n) { return this.hero === 'bonzi' ? `${n}:bonzi` : n; }
    _bestKey(of) { return this.hero === 'bonzi' ? 'bonziBest' + of : 'best' + of; }
    // A run's trail for the boards. One of Bonzi's says so in its first entry, which is
    // signed and stored like the others.
    _freshTrail() { return this.hero === 'bonzi' ? [{ key: 'bonzi', frame: 0 }] : []; }
    // The stages in the grid, in order, as far as they are open.
    _stageSelectList() {
        // R291: main campaign is now 1-13 (Pipeline 4, Board Room 5,
        // Ballmer Office 6, Ballmer Arena 7, Keynote 8, Keynote Corridor 9,
        // Gates Arena 10, Founder's 11, Boss Rush 12, Cloud 13).
        // Secret stages: Recycle Bin 14, Reality Distortion 18, Core Breach 19.
        const hasSecret = !!achievements.stats?.secretStageDiscovered;
        const gameCleared = achievements.unlocked.has('clear_game');
        const konami = !!this._konamiUnlocked;
        const ids = [];
        // R368: gameCleared OR konami should expose ALL 13 campaign
        // stages, not just the player's furthest reached. The old
        // logic capped mainMax at `unlockedStage` even when the
        // achievement said the player had beaten the game — so
        // veterans + konami users saw only stage 1 + the post-game
        // tiles, with the 02-13 campaign mysteriously missing.
        let mainMax = Math.min(13, Math.max(1, this.unlockedStage || 1));
        if (gameCleared || konami) mainMax = 13;
        for (let i = 1; i <= mainMax; i++) {
            ids.push(i);
            // R535: HOLD THE LINE (stage 25) chains from Server Room (3)
            // as the 3B turret-defense breather. Surface it right after 3.
            if (i === 3) ids.push(25);
            // R423c+R426: stage 23 BLOCK 11 (Doom) chains from stage 4 via
            // nextStage. Surface it on the grid right after stage 4 so it
            // reads as the "4B" branch the displayId implies.
            if (i === 4) ids.push(23);
        }
        if (hasSecret || konami) ids.push(14);
        // R487: Training (15), Boss Rush Mode (formerly 16, now 24), and
        // Time Trial (17) are MODES — owned by the main-menu list, not
        // stage-select. Don't surface them here as tiles (was confusing —
        // they showed up in both places). Stage 16 IS still on the grid
        // because it's now FLOOR 11 (a real Doom stage, not boss rush).
        // R733: 19 to 22 are among them. Only the cheat code opened those, so hardly
        // anybody ever saw the true final.
        if (gameCleared || konami) ids.push(...POST_GAME_STAGES);
        return ids.filter(stage => this._stageSelectAllowed(stage));
    }

    _tickStageSelect() {
        this._tickUnlockToasts();
        if (input.isPressed('pause')) { this.scene = SCENE.TITLE; audio.sfx('pause'); return; }
        const ids = this._stageSelectList();
        const total = ids.length;
        const cols = 4;
        const visibleRows = 3;   // R278: 3 rows fit cleanly; rest scrolls
        // Init guard — first arrow press otherwise computes NaN and locks menu.
        if (this.stageSelectIndex == null) this.stageSelectIndex = 0;
        if (this.stageSelectIndex >= total) this.stageSelectIndex = total - 1;
        if (this.stageSelectScroll == null) this.stageSelectScroll = 0;
        if (input.isPressed('left'))  { this.stageSelectIndex = (this.stageSelectIndex + total - 1) % total; audio.sfx('select'); }
        if (input.isPressed('right')) { this.stageSelectIndex = (this.stageSelectIndex + 1) % total; audio.sfx('select'); }
        if (input.isPressed('up'))    { this.stageSelectIndex = Math.max(0, this.stageSelectIndex - cols); audio.sfx('select'); }
        if (input.isPressed('down'))  { this.stageSelectIndex = Math.min(total - 1, this.stageSelectIndex + cols); audio.sfx('select'); }
        // R278: follow the cursor — scroll so the selected row stays in view.
        const cursorRow = Math.floor(this.stageSelectIndex / cols);
        if (cursorRow < this.stageSelectScroll) this.stageSelectScroll = cursorRow;
        if (cursorRow >= this.stageSelectScroll + visibleRows) {
            this.stageSelectScroll = cursorRow - visibleRows + 1;
        }
        // Clamp scroll to valid range
        const totalRows = Math.ceil(total / cols);
        const maxScroll = Math.max(0, totalRows - visibleRows);
        if (this.stageSelectScroll > maxScroll) this.stageSelectScroll = maxScroll;
        if (this.stageSelectScroll < 0) this.stageSelectScroll = 0;
        if (input.isPressed('shoot') || input.isPressed('jump') || input.isPressed('start')) {
            const stage = ids[this.stageSelectIndex];
            // R291: secret RECYCLE BIN moved 12→14, REALITY DISTORTION 16→18.
            const allowed = this._stageSelectAllowed(stage);
            if (allowed) {
                audio.sfx('menu');
                this._startFromSelect(stage);
            } else {
                audio.sfx('comboBreak');
            }
        }
    }
    _startFromSelect(stage) {
        // Reset player + run stats for the selected stage
        this.player = null;
        this.totalTime = 0;
        this.totalDeaths = 0;
        // Stage-select is a warp — mark the run ineligible for the
        // leaderboard so a partial/warped run never posts a score.
        this._runWarped = true;
        this._startedAt = STAGES[stage]?.displayId || stage;
        this._startStage(stage);
    }
    _drawStageSelect() {
        const ctx = this.ctx;
        ctx.fillStyle = '#0a0410';
        ctx.fillRect(0, 0, GAME.W, GAME.H);
        // Subtle bg pattern
        ctx.fillStyle = '#1a0a1a';
        for (let y = 0; y < GAME.H; y += 8) for (let x = 0; x < GAME.W; x += 8) {
            if (((x + y) >> 3) & 1) ctx.fillRect(x, y, 1, 1);
        }
        drawTextOutlined(ctx, this.hero === 'bonzi' ? 'STAGE SELECT / BONZI' : 'STAGE SELECT', GAME.W / 2, 12, '#ffe070', '#a82020', 1, 'center');

        // R230: dynamic grid driven by _stageSelectList. The list collapses
        // gaps in the STAGES manifest (skips 11-13 which are training /
        // boss-rush mode / time-trial — those live in MAIN_MENU). Konami
        // unlocks expose 10 + 14 + 15 + 16 even without their usual gates.
        // R278: grid scrolls when total entries exceed visibleRows.
        const ids = this._stageSelectList();
        const total = ids.length;
        const cols = 4;
        const visibleRows = 3;
        const totalRows = Math.ceil(total / cols);
        const scroll = this.stageSelectScroll || 0;
        const tileW = STAGE_TILE.w, tileH = STAGE_TILE.h;
        const startX = (GAME.W - cols * tileW - (cols - 1) * 4) / 2;
        const startY = 26, pitchY = tileH + 4;
        for (let i = 0; i < total; i++) {
            const col = i % cols;
            const row = Math.floor(i / cols);
            // R278: skip rows outside the scroll window
            const drawRow = row - scroll;
            if (drawRow < 0 || drawRow >= visibleRows) continue;
            const tx = Math.round(startX + col * (tileW + 4));
            const ty = Math.round(startY + drawRow * pitchY);
            this._drawStageTile(ids[i], tx, ty, i === this.stageSelectIndex);
            this._menuTarget(SCENE.STAGE_SELECT, tx, ty, tileW, tileH, () => { this.stageSelectIndex = i; });
        }

        // R278: scroll arrows when there are off-screen rows.
        if (scroll > 0) {
            const t = this.bootTimer || 0;
            const yOff = Math.sin(t * 0.15) * 1;
            ctx.fillStyle = '#ffe070';
            drawText(ctx, '▲', GAME.W - 6, startY - 9 + yOff, '#ffe070', 1, 'center');
        }
        if (scroll < totalRows - visibleRows) {
            const t = this.bootTimer || 0;
            const yOff = Math.sin(t * 0.15) * 1;
            const arrowY = startY + visibleRows * pitchY + yOff;
            drawText(ctx, '▼', GAME.W - 6, arrowY, '#ffe070', 1, 'center');
        }
        // Selected-stage detail strip at the bottom — fixed position so
        // scrolling doesn't shift it. Uses the same id list so stages beyond
        // 9 get a proper name + tagline.
        const sel = ids[this.stageSelectIndex];
        const selData = STAGES[sel];
        if (selData) {
            const unlocked = this._stageSelectAllowed(sel);
            // R278: pin detail strip to fixed bottom area regardless of scroll
            // Pull the strip up a touch when a ghost-best line is present so it
            // doesn't crowd the bottom controls hint.
            const detY = GAME.H - (unlocked && ghost.hasGhost(this._ghostSlot(sel)) ? 36 : 33);
            drawTextOutlined(ctx, unlocked ? selData.name : '? ? ?', GAME.W / 2, detY, '#fff', '#1a0010', 1, 'center');
            if (unlocked) {
                drawText(ctx, sel === 26 && !achievements.stats.bonziDefeated
                    ? 'BEAT BONZI TO RECRUIT HIM.' : selData.tagline,
                    GAME.W / 2, detY + 9, '#c0a0d0', 1, 'center');
                // Ghost best time for this stage, if one's been recorded. Shows
                // the pace you'd be racing — a tiny cyan "BEST mm:ss" so the
                // stored ghost is discoverable from the select screen.
                if (ghost.hasGhost(this._ghostSlot(sel))) {
                    drawText(ctx, 'GHOST BEST ' + _formatTime(ghost.bestTime(this._ghostSlot(sel))),
                             GAME.W / 2, detY + 18, '#70e0ff', 1, 'center');
                }
            }
        }
        drawText(ctx, menuPrompt({ compact: true }), GAME.W / 2, GAME.H - 8, DIM, 1, 'center');
        this._drawUnlockToasts();
    }

    // One stage as a small picture with its label, name and medals.
    _drawStageTile(stage, tx, ty, selected = false) {
        const ctx = this.ctx, data = STAGES[stage], tileW = STAGE_TILE.w, tileH = STAGE_TILE.h;
        const unlocked = this._stageSelectAllowed(stage), fresh = unlocked && this._isNewStage(stage);
        // Tile backplate
        ctx.fillStyle = selected ? '#a01020' : '#1a0a14';
        ctx.fillRect(tx, ty, tileW, tileH);
        // R278: wrap name onto up to 3 lines (e.g. "OFFICE PARK JUNGLE" →
        // OFFICE / PARK / JUNGLE). tileW=58, 6px-per-char → 9 fit per line.
        const lines = this._wrapStageLabel(data?.tileName || data?.name || '', 9, 3);
        const lineH = 8, nameY = ty + tileH - 1 - lines.length * lineH;
        // R476: the stage's painting. R729: at full strength above the name, not
        // dimmed underneath it. Locked stages show only the dark backplate (no
        // spoilers).
        const cardKey = STAGE_CARD_KEYS[stage];
        if (unlocked && cardKey) {
            if (!selected && this.scene === SCENE.STAGE_SELECT) ctx.globalAlpha = 0.85;
            this._drawThumb(cardKey, tx + 1, ty + 1, tileW - 2, nameY - 2 - ty - 1, { part: viewFor(this.hero, cardKey, tileW - 2, nameY - 3 - ty) });
            ctx.globalAlpha = 1;
        }
        ctx.fillStyle = selected ? '#ffe070' : '#3a2a4a';
        // Border
        ctx.fillRect(tx, ty, tileW, 1);
        ctx.fillRect(tx, ty + tileH - 1, tileW, 1);
        ctx.fillRect(tx, ty, 1, tileH);
        ctx.fillRect(tx + tileW - 1, ty, 1, tileH);

        // R300: per-stage displayId from STAGES manifest. Campaign
        // stages stay numeric (01..13), side stages get letter prefixes:
        //   S1 = secret (Recycle Bin)
        //   T  = training
        //   P1..P4 = post-game (Boss Rush Mode, Time Trial, RDF, Core Breach)
        // Side-stage tiles also get a colored frame so they read as bonus
        // content, not "stages 14+".
        const stgData = STAGES[stage];
        const displayLabel = stgData?.displayId || String(stage).padStart(2, '0');
        const cat = stgData?.category || 'campaign';
        const idColor = unlocked
            ? (cat === 'secret'   ? '#7af0ff'
            : cat === 'extra'     ? '#80ff80'
            : cat === 'postgame'  ? '#ff90c8'
            : '#ffe070')
            : DIM;
        if (unlocked) {
            // R476: outlined so it pops against the painted thumbnail
            drawTextOutlined(ctx, displayLabel, tx + 4, ty + 4, idColor, '#000000', 1, 'left');
        } else {
            drawText(ctx, '??', tx + 4, ty + 4, DIM, 1, 'left');
        }
        // R300: side-stage frame accent — paint top + bottom edges of
        // the tile in the category color so bonus stages visually
        // separate from canon campaign tiles.
        if (unlocked && cat !== 'campaign') {
            ctx.fillStyle = idColor;
            ctx.globalAlpha = 0.5;
            ctx.fillRect(tx, ty, tileW, 1);
            ctx.fillRect(tx, ty + tileH - 1, tileW, 1);
            ctx.globalAlpha = 1;
        }
        for (let li = 0; li < lines.length; li++) {
            drawText(ctx, lines[li], tx + 3, nameY + li * lineH, unlocked ? '#fff' : DIM, 1, 'left');
        }

        if (fresh) drawTextOutlined(ctx, 'NEW', tx + tileW - 3, ty + 4, '#a0ff70', '#000000', 1, 'right');
        // Medals — up to 3 pips in the top right corner of the tile
        const med = achievements.stats.stageMedals[stage] || { noDamage: false, allKills: false, secret: false };
        const awards = awardableMedals(stage);
        const slots = [
            { ok: med.noDamage, c: '#50ff70', on: awards.noDamage },
            { ok: med.allKills, c: '#ff8050', on: awards.allKills },
            { ok: med.secret,   c: '#7af0ff', on: awards.secret },
        ].filter(m => m.on);
        for (let s = 0; unlocked && !fresh && s < slots.length; s++) {
            const sx = tx + tileW - 8 - (slots.length - 1 - s) * 7;
            const sy = ty + 4;
            ctx.fillStyle = '#000';
            ctx.fillRect(sx - 1, sy - 1, 7, 7);
            ctx.fillStyle = slots[s].ok ? slots[s].c : '#4a3a54';
            ctx.fillRect(sx, sy, 5, 5);
            ctx.fillStyle = slots[s].ok ? '#fff' : '#1a0a14';   // filled, or an empty frame
            if (slots[s].ok) ctx.fillRect(sx + 1, sy + 1, 2, 1);
            else ctx.fillRect(sx + 1, sy + 1, 3, 3);
        }
        // Best-score pip — small gold star beside the number when the stage
        // has a recorded best. Marks NEW BEST runs permanently.
        const stageBest = achievements.stats?.stageBestScores?.[stage] || 0;
        if (unlocked && stageBest > 0) {
            const sx = tx + 6 + textWidth(displayLabel, 1), sy = ty + 5;
            ctx.fillStyle = '#000';
            ctx.fillRect(sx - 1, sy - 1, 6, 6);
            ctx.fillStyle = '#ffe070';
            ctx.fillRect(sx + 1, sy, 2, 4);
            ctx.fillRect(sx, sy + 1, 4, 2);
        }
        // Secret stage shimmer
        if (stage === 14) {
            // R291: RECYCLE BIN shifted 12→14
            ctx.fillStyle = '#7af0ff';
            ctx.globalAlpha = 0.08 + Math.sin(this.bootTimer * 0.1) * 0.06;
            ctx.fillRect(tx + 1, ty + 1, tileW - 2, tileH - 2);
            ctx.globalAlpha = 1;
        }
    }

    // `fromX` is whoever crossed the trigger, which in duo can be player 2.
    _spawnMiniBoss(fromX = this.player.x) {
        this.miniBossSpawned = true;
        const stg = STAGES[this.currentStage];
        // Pick a thematic mini-boss kind based on stage. Default to the stage's own boss
        // sprite at a quarter of its HP and no phase-2 transition.
        const miniKind = (this.level.data.miniBossKind) || stg.boss;
        // Spawn via enemy manager — re-use Boss class
        const m = this.enemies.spawnBoss(0, 0, miniKind);
        if (m) {
            m.isMini = true;
            // 0.35 of the boss's health until R729. Now that he is painted smaller as
            // well, fewer shots find him. This is weighed for each of them, so that the
            // fight lasts as long and costs as many hearts as it did.
            m.hp = Math.ceil(m.maxHp * ({ COPIER_3000: 0.30, ALGORITHM: 0.30, CLIPPY_2: 0.22 }[miniKind] || 0.25));
            m.maxHp = m.hp;
            // These two used to have a pillar between them and Clippy. He meets them in
            // the open now (see level.js), so running into them costs one heart, not two.
            if (miniKind === 'SHREDDER' || miniKind === 'CTRL_ALT_DEL') m.contactDmg = 1;
            m.score = Math.round(m.score * 0.4);
            m.name = 'MINI ' + m.name;
            m.tagline = 'WARMUP ROUND';
            // R348: visually smaller — 0.75x w/h so the player reads it
            // as a smaller, lesser threat than the real boss.
            m.w = Math.round(m.w * 0.75);
            m.h = Math.round(m.h * 0.75);
            m.artScale = 0.75;
            const spot = this._miniBossSpot(fromX, m.w, m.h);
            m.x = spot.x - m.w / 2;
            m.y = spot.y - m.h;
            m._anchorX = spot.post ?? spot.x;
            // A sweep starts out to the right, which would take it straight off
            // the screen while its name is still up. Come at the player first.
            if (m._movement === 'sweep' || m._movement === 'flyby') m._patrolPhase = Math.PI;
            // R348: mini-boss attack-cadence is FASTER but the patterns
            // are limited to the FIRST variant only. They never fire the
            // phase-2-only attacks (Paper Cyclone, Floppy Rain, Shred
            // Field) — those are reserved for the real fight.
            m._miniAttackOnly = true;
            // R348: faster attack cadence (60f vs ~90f for the main boss)
            // so the mini still feels threatening despite limited variety.
            m._fireRateMul = 0.6;
            // R348: mini-boss can never enter phase 2 — keeps the moveset
            // strictly limited.
            m._noPhase2 = true;
        }
        this.camera.shake(6);
        this._triggerBossEntrance(true);
    }

    // Floor for a mini-boss at the edge of the screen ahead of `fromX`: the spot
    // with the most clear, level ground either side for its 72px patrol. The arena
    // seat at the end of the stage is only the fallback. It used to be the rule,
    // which put every mini-boss three screens from its own title card.
    _miniBossSpot(fromX, w, h) {
        const lvl = this.level;
        const enough = 72 + w / 2;
        const clear = (px, floor) => {
            if (px < 0 || px >= lvl.width || this._bossFloorY(px) !== floor
                || lvl.isHazard(px, floor - 2)) return false;
            for (let y = floor - h; y < floor; y += 8) if (lvl.isSolid(px, y)) return false;
            return true;
        };
        let best = null, bestRoom = w / 2;
        for (let i = 0; i <= 25 && bestRoom < enough; i++) {
            // 140-200px ahead, then closer in if the ground there is no good, but
            // never with less than 80px between them.
            const ahead = i < 16 ? 140 + i * 4 : 200 - i * 4;
            if (ahead < 92 + w / 2) break;
            const x = fromX + ahead, floor = this._bossFloorY(x);
            let room = 0;
            while (room < enough && clear(x - room, floor) && clear(x + room, floor)) room += 4;
            if (room > bestRoom) { best = { x, y: floor }; bestRoom = room; }
        }
        // Where his patrol from there would end in spikes or a wall, he turns up there
        // but patrols (round `post`) at the near end of the clear ground, if it is wide enough.
        if (best && bestRoom < enough) {
            let near = best.x, far = best.x;
            while (best.x - near < 2 * enough && clear(near - 4, best.y)) near -= 4;
            while (far - near < 2 * enough && clear(far + 4, best.y)) far += 4;
            if (far - near >= 2 * enough) best.post = near + enough;
        }
        if (best) return best;
        const x = this._safeBossAnchorX(100);
        return { x, y: this._bossFloorY(x) };
    }

    _spawnBoss() {
        // Collect the key while backtracking is still possible. Do not latch
        // bossSpawned, seal a lair, or remove a miniboss on a denied entry.
        if (!this._hasRequiredExitKey()) {
            this._warnMissingExitKey();
            return false;
        }
        this.bossSpawned = true;
        // R329: kill any still-alive mini-boss before the main boss spawns,
        // or the player ends up fighting BOTH. Despawn with a payoff burst.
        // The enemy manager pays its score when it clears the body, as it does
        // for a kill; paying here as well made running past worth double.
        for (const e of this.enemies.enemies) {
            if (e.isMini && e.alive) {
                particles.explosion(e.x + e.w / 2, e.y + e.h / 2, '#ff8050', 22);
                particles.shockRing(e.x + e.w / 2, e.y + e.h / 2, 24, 16, '#ffe070');
                e.alive = false;
                e.hp = 0;
                audio.sfxFrom('explode', e.x + e.w / 2, 0.8);
            }
        }
        // R334: chase bosses (HELICOPTER) skip the cinematic intro —
        // the chopper announces itself by being in the sky from frame 1.
        // The intro card would freeze the player in place which kills
        // the chase tempo.
        const stg = STAGES[this.currentStage];
        if (stg && stg.boss === 'HELICOPTER') {
            this._finishBossIntro();
            return;
        }
        // R330: create a BossLair for any boss that has a spec. The lair
        // is constructed BEFORE the cinematic so it can render its name-tag
        // + decorations as the boss-intro card resolves. Lair clamps the
        // left side of the arena so the player can't backtrack mid-fight.
        if (stg && BOSS_LAIRS[stg.boss]) {
            // Arena spans from the player's CURRENT x out to the right
            // edge of the level (or 1.5x screen, whichever is smaller for
            // tight arenas). Floor anchors at level.height-1 so the bottom
            // edge is flush with the ground.
            // R383: arena was 1.5× screen wide and clamped to the
            // remaining level width — at end-of-stage triggers this gave
            // a 128px-wide strip with boss + player on top of each other.
            // Now: aim for 2.5× screen and shift arenaX BACK if needed so
            // the arena fits within the level, even if that means the gate
            // appears well behind the player's current x.
            const targetW = GAME.W * 2.5;
            // Default: arena starts a little behind the player (lead-in).
            // If level doesn't have room ahead, shift the anchor back.
            const [first] = this._standing();      // not the body of one who is out
            const anchorBack = Math.min(first.x - 32, this.level.width - targetW);
            const arenaX = Math.max(0, anchorBack);
            const arenaW = Math.min(this.level.width - arenaX, targetW);
            const arenaY = this.level.height - GAME.H + 8;
            const arenaH = GAME.H - 8;
            this._bossLair = new BossLair(stg.boss, arenaX, arenaY, arenaW, arenaH);
            // R383: snap the player a little INTO the arena so the gate
            // drops cleanly behind them. Without this, the player can
            // straddle the gate-spawn line and the wall lands on top of
            // them. Keeps existing camera + level state — just clamps x.
            const playerArenaX = arenaX + 48;
            if (first && first.x < playerArenaX) {
                first.x = playerArenaX;
            }
            // R374: lair spec can declare a painted arenaBg key — swap
            // the parallax bg so the player walks into a visibly
            // different room (e.g. wrecked-copier jungle clearing for
            // the COPIER fight). Restored to null when the lair is
            // cleared in the main tick.
            if (this._bossLair.spec?.arenaBg && this.parallax) {
                this._preLairBgOverride = this.parallax.bgKeyOverride;
                this.parallax.bgKeyOverride = this._bossLair.spec.arenaBg;
            }
        }
        // Route through the cinematic pre-boss slide. The actual spawn +
        // entrance flourish runs at the end of the cinematic in
        // _finishBossIntro(). Skippable with X/jump after a short hold so
        // players can mash through on repeat runs.
        this.scene = SCENE.BOSS_INTRO;
        this._bossIntro = { age: 0, done: false };
        // R566n: sharp "OH SHIT" sting at scene entry (sub stab + dissonant
        // tritone + cymbal). Different from _bossEntrance which fires at
        // frame 20 inside the cinematic — this hits at frame 0 so the
        // scene transition itself has audio impact.
        audio.sfx('bossSpotted');
        // R566p: boss fight = high-intensity mix. Music pulls back, comp
        // threshold drops + ratio bumps so the SFX layer hits harder.
        // Restored to normal in _onStageClear.
        audio.setMusicIntensity?.('high');
    }

    // Actual boss spawn + entrance flourish — called at the end of the
    // BOSS_INTRO cinematic, OR directly if cinematic is skipped.
    _finishBossIntro() {
        // Consume cinematic taps/buffers, preserving physically held fire
        // and movement. Both players and the Doom return share this handoff.
        for (const src of this._duoLive() ? [input, input2] : [input]) {
            src.endFrame();
            src.pressTimes.clear();
        }
        // R424: Doom-mode short-circuit. Doom boss is already in the entities
        // list — no spawning needed. Just return to DOOM_PLAY so the cinematic
        // exits cleanly.
        if (this._doomMode && this._doomEngine) {
            input.mouseDx = 0;
            input.mouseDy = 0;
            this._bossIntro = null;
            this.scene = SCENE.DOOM_PLAY;
            return;
        }
        const stg = STAGES[this.currentStage];
        // R232: spawn boss at a FIXED arena center, NOT relative to player.x.
        // Math: rightmost camera-X is `level.width - GAME.W`. With the
        // boss-arena follow, camera centers on midpoint(player, boss). For
        // the boss to stay fully inside the viewport with patrol drift (±72),
        // anchor must satisfy: bossCenter + PATROL_RANGE + boss.w/2 ≤
        // level.width. With PATROL_RANGE=72 + boss.w/2≤28, that's
        // anchor ≤ level.width - 100. We use level.width - GAME.W * 0.45
        // (= width - 115) for safety. Lower bound is player.x + 80 so we
        // don't anchor behind the player on short levels; UPPER bound caps
        // it to the safe arena even if the player rushes the trigger.
        // R316: enforce minimum 110px gap right of player. Was: Math.min(...,
        // Math.max(player.x+80, ...)), which could clamp BELOW player.x+80
        // when safeAnchorX was small.
        const arenaX = this._safeBossAnchorX(110);
        this._bossArenaX = arenaX;
        // R334: HELICOPTER chase boss spawns in the AIR — 80 px above the
        // player's current y, NOT on the ground. Use the player's x as a
        // starting reference (the chase movement will catch up).
        // R383: was spawning boss at arenaX (LEFT edge) = ~16px from the
        // player. Two characters stacked on top of each other felt like a
        // "wall fight" not a boss arena. Spawn boss at the FAR (right)
        // side of the arena so the player has ~280px to traverse + room
        // to read the boss silhouette on entry. Air units (helicopter)
        // use the legacy offset since they sweep in from above.
        const isAir = stg.boss === 'HELICOPTER';
        const lair = this._bossLair;
        const lairFarX = lair ? (lair.arenaX + lair.arenaW - 64) : arenaX;
        let bx = isAir ? (this.player.x + 80) : lairFarX;
        // R651: floor-aware ground-boss spawn. The legacy `level.height - 32`
        // assumed every arena floor was flush with the bottom of the level —
        // true for the flat boss stages, but THE CLOUD (stage 13) carves a
        // bottom-row PIT under the arena (level.js makeStage8), so the boss
        // dropped 80px into the void below the visible floor. Seat the boss
        // feet on the ACTUAL floor surface at its x instead of the level
        // bottom; falls back to the old value when no floor is found.
        let by = isAir ? Math.max(40, this.player.y - 80) : this._bossFloorY(bx);
        // THE ALGORITHM hovers, so nothing settles it. Seated by its middle it hung
        // in the exit block's doorway with its corners inside the block, and could
        // only shake. Seat it on top of the block instead, far enough over that a
        // full sweep turns back short of the pillar Clippy fights from.
        if (stg.boss === 'ALGORITHM') {
            by = Math.min(by, this._bossFloorY(bx - 32));
            bx += 24;
        }
        if (stg.boss === 'GAUNTLET') {
            // R364: Stage 12 Boss Rush — recap of every boss the player
            // has faced in the campaign so far (stages 1, 2, 3, 4, 5, 7,
            // 10, 11). Pre-R364 the queue was just the first 3, which
            // felt anticlimactic for the namesake "BOSS RUSH" stage.
            // Skips the not-yet-fought stage-12-onward bosses.
            this._gauntletQueue = [
                'COPIER_3000', 'SHREDDER', 'CTRL_ALT_DEL',
                'SPINDLER', 'BALLMER', 'GATES', 'CLIPPY_2',
            ];
            this._spawnNextGauntlet();
        } else if (stg.boss === 'GAUNTLET_FULL') {
            // R281: Post-game Boss Rush — all 8 UNIQUE campaign bosses
            // back-to-back. Order matches campaign progression so the
            // final fight is still ALGORITHM. Pre-R281 this queue skipped
            // SPINDLER (the stage-4 boss); now included.
            this._gauntletQueue = [
                'COPIER_3000', 'SHREDDER', 'CTRL_ALT_DEL', 'SPINDLER',
                'BALLMER', 'GATES', 'CLIPPY_2', 'ALGORITHM',
            ];
            this._spawnNextGauntlet();
        } else {
            this.enemies.spawnBoss(bx, by, stg.boss);
            this.bossPractice.noteEncounter(stg.boss);
        }
        if (lair && !isAir) this._spaceBossArrival();
        audio.playTrack('bossBattle');
        this.camera.shake(10);
        this._triggerBossEntrance(false, !!this._bossIntro && !stg.boss.startsWith('GAUNTLET'));
        this.scene = SCENE.PLAY;
        this._bossIntro = null;
        // A fighter who was already dying when he crossed the trigger still is.
        if (this.player && !this._isDown(this.player)) {
            this.player.vx = 0;
            this.player.vy = 0;
            this.player.state = 'idle';
            this.player.hurtTimer = 0;
            this.player.slideTimer = 0;
            this.player.rollTimer = 0;
            this.player.dashAtkTimer = 0;
            this.player.backdashTimer = 0;
        }
    }

    // Late stage triggers used to resume with overlapping hitboxes. Seat any
    // rushed player on safe ground with room to read the boss, using its real
    // bounds (spawnBoss receives a center anchor, not a left edge).
    _spaceBossArrival(fighters = this._duoLive() ? this.players : [this.player], clearBullets = true) {
        const boss = this.enemies.activeBoss();
        if (!boss || !this._bossLair) return;
        const left = this._bossLair.arenaX + 40;
        const right = boss.x - 112;
        for (const [index, pl] of fighters.entries()) {
            if (!pl || pl.hp <= 0 || pl._duoDownT != null) continue;
            if (pl.x < left || pl.x + pl.w > right) {
                const target = Math.min(right - pl.w - index * 24, this.level.width - pl.w - 1);
                // Who comes in a little behind the other is let in at the gate, if there is room.
                // He was put beside the boss, far past his partner.
                const gate = clearBullets && pl.x < left ? Math.min(target, left + 48 - index * 24) : target;
                const seats = [];
                for (let x = gate; x >= left; x -= 4) seats.push(x);
                for (let x = target; x > gate; x -= 4) seats.push(x);
                for (const x of seats) {
                    const feet = this._bossFloorY(x + pl.w / 2);
                    const y = feet - pl.h;
                    const samples = [x + 1, x + pl.w / 2, x + pl.w - 1];
                    if (samples.some(sx => !this.level.isSolid(sx, feet + 1)
                        || this.level.isHazard(sx, feet + 1))) continue;
                    let blocked = y < 0;
                    for (let yy = y + 1; yy < feet; yy += 4) {
                        if (samples.some(sx => this.level.isSolid(sx, yy)
                            || this.level.isHazard(sx, yy))) { blocked = true; break; }
                    }
                    if (blocked) continue;
                    pl.x = x; pl.y = y; pl.onGround = true;
                    break;
                }
            }
            pl.vx = 0; pl.vy = 0;
            pl.iFrames = Math.max(pl.iFrames || 0, 45);
        }
        // Old corridor fire must not remain frozen across the cinematic and
        // hit as control returns. Boss attacks start in the resumed world.
        if (clearBullets) {
            this.enemies.bullets.length = 0;
            particles.clearProjectileImpacts?.();
        }
    }

    _spawnNextGauntlet() {
        if (!this._gauntletQueue || !this._gauntletQueue.length) return false;
        // Mid-gauntlet kill payoff — previous boss just died, gauntlet swap
        // is happening this tick. Without this, gauntlet boss kills land
        // without slow-mo/shake while the final boss kill gets the full
        // payoff. Inconsistent. Smaller magnitudes than final kill so the
        // last one still feels biggest.
        this.triggerSlowMo(Math.floor(AMBIENT.SLOWMO_BOSS_KILL_F * 0.5));
        this.camera.shake(4);
        const kind = this._gauntletQueue.shift();
        // R608: between-boss breather. The post-game Boss Rush (GAUNTLET_FULL,
        // bossRushMode) is 8 bosses back-to-back with no pickups between them,
        // so a clean run otherwise demands a flawless no-hit gauntlet. Restore
        // +1 HP on each swap so a strong run can survive the gauntlet without
        // being one chip away from death the whole time. Gated on bossRushMode
        // so the campaign stage-12 GAUNTLET (which has its own pacing and a
        // shorter queue) is unchanged.
        if (this.bossRushMode) this._reviveMate();
        for (const p of this._standing()) if (this.bossRushMode && p.hp > 0 && p.hp < p.maxHp) {
            p.hp = Math.min(p.maxHp, p.hp + 1);
            const hcx = p.x + p.w / 2;
            audio.sfx('pickup');
            particles.shockRing(hcx, p.y + p.h / 2, 18, 12, '#50ff70');
            particles.floatingText(hcx, p.textY(), '+1 HP', '#50ff70', 55, -0.5, 1.2);
        }
        // R232 + R316: reuse the fixed arena center so each gauntlet boss
        // spawns at the same anchor. If the player has wandered past the
        // stored anchor (post-respawn, slow death + reset), recompute so
        // the next gauntlet boss still spawns >= 110px right of player.
        const playerCx = Math.max(...this._standing().map(p => p.x + p.w / 2));      // away from both in DUO
        const minBossX = playerCx + 110;
        let bx = this._bossArenaX != null ? this._bossArenaX : this._safeBossAnchorX(110);
        if (bx < minBossX) bx = this._safeBossAnchorX(110);
        if (this._bossArenaX == null) this._bossArenaX = bx;
        const by = this.level.height - 32;
        this.enemies.spawnBoss(bx, by, kind);
        this.bossPractice.noteEncounter(kind);
        this.camera.shake(8);
        this._triggerBossEntrance();
        return true;
    }

    // R609: Endless / Survival wave manager. ---------------------------------
    // Pure-state, frame-driven. No boss trigger, no exit — the run is the
    // sequence of waves, and it ends only on death. Difficulty ramps by
    // feeding an increasing pseudo-stage number into enemies.setStageDifficulty
    // so grunt HP / contact / fire-rate climb the same curve the campaign uses.
    _ENDLESS_POOL() {
        // Enemy types unlocked by wave. Early waves are simple ground/air
        // grunts; mid waves add snipers + chargers; late waves add the
        // summoner + shielder for crowd pressure. Returns the legal pool for
        // the current wave so the threat mix escalates with survival depth.
        const w = this._endless ? this._endless.wave : 1;
        const pool = ['folder', 'stapler'];
        if (w >= 2)  pool.push('dive_bomber');
        if (w >= 3)  pool.push('holepunch', 'cabinet');
        if (w >= 5)  pool.push('shielder');
        if (w >= 7)  pool.push('summoner');
        return pool;
    }
    _initEndless() {
        this._endless = {
            wave: 0,
            state: 'breather',   // breather -> active -> (clear) -> breather ...
            breatherT: 90,        // frames before wave 1 spawns
            bannerT: 0,           // wave-start banner countdown (draw only)
            pendingSpawns: 0,     // grunts still to spawn this wave (drip-fed)
            spawnCd: 0,           // frames until next drip spawn
            spawnInterval: 18,    // R696: drip cadence (SWARM tightens it)
            mutator: null,        // R696: active wave mutator, or null
            cleared: 0,           // waves fully survived (the score)
            trail: [],            // R692: {key,frame} per wave clear — the run's
                                  // signed checkpoint trail for the endless board
        };
        // R692: one board submit per attempt. A game-over CONTINUE re-enters
        // stage 27 through _startStage → here, so the flag re-arms with the run.
        this._endlessSubmitted = false;
        // That makes it a new attempt from wave 1, so it drafts its own relics.
        this.runRelics = [];
        this._relicOffer = null;
        this._relicReturnEndless = false;
        // Seed difficulty at the easiest rung; ramped per wave in _advanceWave.
        this.enemies.setStageDifficulty(1);
    }
    _endlessWaveSize(wave) {
        // Grunt count climbs gently: 3 at wave 1, +1 every wave, capped so the
        // arena never overflows past what fits / what the player can track.
        return Math.min(14, 3 + (wave - 1));
    }
    _spawnEndlessGrunt() {
        const pool = this._ENDLESS_POOL();
        const type = pool[(Math.random() * pool.length) | 0];
        // Spawn just inside whichever wall is FARTHER from the player so grunts
        // don't materialize on top of them, then safe-snap onto solid ground.
        // R701: in duo, reference a LIVE fighter — P1's body freezes in place
        // while down, and grunts shouldn't keep spawning "away" from a corpse.
        const T = GAME.TILE;
        const lvlW = this.level.width;
        const ref = (this._duoLive() && this.player._duoDownT != null)
            ? this.players[1] : this.player;
        const px = ref.x + ref.w / 2;
        const leftX = 2 * T;
        const rightX = lvlW - 3 * T;
        const desiredX = (px > lvlW / 2) ? leftX : rightX;
        const groundY = this.level.height - 3 * T;
        const { x, y } = this._findSafeSpawn(desiredX, groundY, 16, 16);
        const en = this.enemies.spawn(x, y + 16, type);
        // R696: mutator stat effects apply per spawned grunt, on top of the
        // stage scaling spawn() already did. FRENZY multiplies by <1 because
        // lower _fireRateMult = faster enemy fire (see enemies.js stageFireRate).
        const m = this._endless?.mutator;
        if (m?.id === 'iron') {
            en.hp = Math.ceil(en.hp * 1.5);
            en.maxHp = en.hp;
        } else if (m?.id === 'frenzy') {
            en._fireRateMult = (en._fireRateMult || 1) * 0.65;
        }
    }
    _advanceWave() {
        const e = this._endless;
        e.wave++;
        // Persist the high-water wave the moment a new wave begins so a death
        // mid-wave still credits the waves already cleared (e.wave-1).
        // Difficulty: map wave N onto a campaign-style stage number that keeps
        // climbing past the campaign cap (waves get genuinely hard late).
        const pseudoStage = Math.min(22, 1 + Math.floor((e.wave - 1) * 0.7));
        this.enemies.setStageDifficulty(pseudoStage);
        // R696: every 5th wave rotates through the mutator table. Deterministic
        // by wave number so runs stay comparable on the board; pairs with the
        // wave%5 relic draft (survive the mutated wave -> relic reward).
        e.mutator = (e.wave % 5 === 0)
            ? ENDLESS_MUTATORS[((e.wave / 5) - 1) % ENDLESS_MUTATORS.length]
            : null;
        e.pendingSpawns = this._endlessWaveSize(e.wave);
        e.spawnInterval = 18;
        if (e.mutator?.id === 'swarm') {
            e.pendingSpawns = Math.min(18, Math.ceil(e.pendingSpawns * 1.5));
            e.spawnInterval = 12;
        }
        e.spawnCd = 0;
        e.state = 'active';
        e.bannerT = 90;
        audio.sfx('waveHorn');
        this.camera.shake(3);
    }
    _tickEndlessWaves() {
        const e = this._endless;
        if (!e) return;
        if (e.bannerT > 0) e.bannerT--;
        const aliveGrunts = this.enemies.enemies.filter(en => en.alive).length;
        if (e.state === 'breather') {
            if (e.breatherT > 0) { e.breatherT--; return; }
            this._advanceWave();
            return;
        }
        if (e.state === 'active') {
            // Drip-feed the wave's grunts so they don't all pop in one frame.
            if (e.pendingSpawns > 0) {
                if (e.spawnCd > 0) { e.spawnCd--; }
                else { this._spawnEndlessGrunt(); e.pendingSpawns--; e.spawnCd = e.spawnInterval || 18; }
                return;
            }
            // Wave cleared once every spawned grunt is dead.
            if (aliveGrunts === 0) {
                e.cleared = e.wave;
                // R692: stamp the wave clear onto the run's checkpoint trail
                // (same clock the campaign trail uses) for the endless board.
                e.trail.push({ key: 'wave' + e.wave, frame: this.totalTime });
                this._endlessPersistBest();
                this._reviveMate();
                // Between-wave payoff: heal a little, and every 3rd wave drop a
                // LIFE + a weapon pickup so a long run can sustain. R701: in
                // duo every LIVE fighter gets the heal; drops anchor on the
                // first live fighter (a down body can't grab pickups anyway).
                const alive = this._duoLive()
                    ? this.players.filter(p => p && p._duoDownT == null)
                    : [this.player];
                for (const p of alive) {
                    if (p.hp < p.maxHp) p.hp = Math.min(p.maxHp, p.hp + 1);
                }
                const anchor = alive[0] || this.player;
                const dropX = anchor.x + anchor.w / 2;
                const dropY = this.level.height - 3 * GAME.TILE - 10;
                if (e.wave % 3 === 0) {
                    this.pickups.spawn(dropX - 20, dropY, 'LIFE');
                    const wpns = ['SPREAD', 'SHOTGUN', 'CHAINSAW'];
                    this.pickups.spawn(dropX + 20, dropY, wpns[(e.wave / 3) % wpns.length | 0]);
                }
                particles.floatingText(dropX, anchor.y - 14,
                    'WAVE ' + e.wave + ' CLEAR', '#ffd040', 70, -0.5, 1.4);
                audio.sfx('powerup');
                e.state = 'breather';
                e.breatherT = 150;
                // R613: every 5th wave, offer a relic draft so Endless builds
                // into a roguelite loadout. Skip when every relic is owned.
                if (e.wave % 5 === 0) {
                    const offer = this._buildRelicOffer();
                    if (offer) {
                        this._relicOffer = offer;
                        this._relicReturnEndless = true;
                        this.scene = SCENE.RELIC_PICK;
                    }
                }
            }
        }
    }
    _endlessPersistBest() {
        // R705: duo runs track their own high-water mark. Keeps duo depth
        // out of bestEndlessWave (which feeds the solo/tag endless
        // achievements, the STATS row, and the HUD best) and gives DOUBLE
        // OVERTIME its own ladder. Tag co-op stays on the shared key —
        // one fighter at a time is board-equivalent (R701/R703 precedent).
        const key = (this.coopMode && this.duoMode) ? 'bestDuoEndlessWave' : 'bestEndlessWave';
        const best = achievements.stats[key] || 0;
        if (this._endless.cleared > best) {
            achievements.stats[key] = this._endless.cleared;
            // R611: re-check unlocks so OVERTIME / UNPAID HOURS / LAST ONE
            // STANDING (or DOUBLE OVERTIME) pop the moment their wave
            // threshold is crossed.
            achievements.update({});
            achievements._save();
            this._modeNewBest = true;
        }
    }
    // R692: Endless joins the hosted boards. Fires once per attempt, on the
    // first game-over frame. Ranked by wave depth server-side (stagesCleared
    // carries the wave count); score is only the tiebreak. Non-Normal
    // difficulty scales damage taken (R690), so those runs are excluded the
    // same way R649 excludes them from Any%/weekly. The signed trail is one
    // checkpoint per wave cleared plus a terminal death stamp; deep runs keep
    // the newest waves so the trail stays under the server's 64-entry cap.
    _submitEndlessRun() {
        if (this._endlessSubmitted) return;
        this._endlessSubmitted = true;
        const waves = this._endless?.cleared || 0;
        if (waves < 1) return;   // died in wave 1 — nothing to rank
        if (this._runDifficulty) {
            this._pushUnlockToast('WAVE ' + waves + ' REACHED',
                this._runDifficulty.toUpperCase() + ' — NOT RANKED');
            return;
        }
        // R701: duo endless fields two simultaneous guns + touch-revive, so
        // wave depth isn't comparable to the solo board — unranked, same
        // precedent as non-Normal difficulty above. Tag co-op stays ranked:
        // one fighter at a time has always been board-equivalent.
        if (this.duoMode && this.coopMode) {
            this._pushUnlockToast('WAVE ' + waves + ' REACHED', 'DUO — NOT RANKED');
            return;
        }
        // The server takes 64 entries.
        const who = this._freshTrail(), trail = [...who, ...(this._endless.trail || []).slice(who.length - 63), { key: 'death', frame: this.totalTime }];
        this._postRun({
            runId: leaderboard.newRunId(),
            name: leaderboard.name || 'AAA',
            mode: 'endless',
            score: this.player?.score || 0,
            timeFrames: this.totalTime,
            stagesCleared: waves,
            checkpoints: trail,
        }, (r) => {
            if (r.ok && r.verified) {
                // R694: the submit response carries this run's board rank.
                this._pushUnlockToast('WAVE ' + waves + ' SUBMITTED',
                    r.rank ? 'ENDLESS RANK #' + r.rank + ' OF ' + r.total : 'ENDLESS BOARD UPDATED');
            } else if (r.ok) {
                this._pushUnlockToast('WAVE ' + waves + ' SUBMITTED', 'PENDING VERIFICATION');
            }
        });
    }

    // R610: Relic / mutator system. ------------------------------------------
    // Relics are run-persistent stat trades drafted between campaign stages.
    // Effects are re-applied from a neutral baseline at every stage start so
    // they survive respawns + transitions without compounding each apply.
    // R731: a stage with its own engine has its own fighters; pass the new engine.
    _applyRunRelics(engine = null) {
        // R701: apply to every populated slot so duo's two fighters carry a
        // symmetric loadout. players[0] IS this.player, so solo is unchanged.
        for (const p of engine ? engine.players || [engine.player] : this.players) {
            if (!p) continue;
            // Reset to neutral, then fold every owned relic. maxHp is rebuilt
            // from the character's base (4) plus the net relic bonus so a
            // -1/+1 relic can't drift the base across re-applies.
            p.relicDmgMult = 1;
            p.relicFireMult = 1;
            p.relicSpeedMult = 1;
            p.relicTakenMult = 1;
            p.relicMaxHpBonus = 0;
            for (const id of (this.runRelics || [])) {
                const relic = RELICS.find(r => r.id === id);
                if (relic) relic.apply(p);
            }
            // Rebuild maxHp from the fixed base (4) + net bonus, clamped >=1.
            // An engine is new every time and has set his hearts by difficulty.
            const baseMax = engine ? p.maxHp : 4;
            const newMax = Math.max(1, baseMax + p.relicMaxHpBonus);
            // A heart more comes full: JUGGERNAUT used to start its first stage at 4 of 5.
            // Not for one who is down for good in DUO.
            p.hp = engine ? newMax : Math.min(newMax, p.hp + (p.hp > 0 ? Math.max(0, newMax - p.maxHp) : 0));
            p.maxHp = newMax;
        }
    }

    // Build a fresh 3-choice relic offer: relics the player doesn't already
    // own, shuffled, first 3. If fewer than 3 remain unowned, offer what's
    // left. Returns null when every relic is owned (no draft this clear).
    _buildRelicOffer() {
        const owned = new Set(this.runRelics || []);
        const avail = RELICS.filter(r => !owned.has(r.id));
        if (avail.length === 0) return null;
        // Fisher-Yates on a copy.
        const pool = avail.slice();
        for (let i = pool.length - 1; i > 0; i--) {
            const j = (Math.random() * (i + 1)) | 0;
            [pool[i], pool[j]] = [pool[j], pool[i]];
        }
        return { choices: pool.slice(0, 3), index: 0 };
    }

    // Whether a relic draft should be offered when advancing FROM the current
    // stage. Campaign runs only — modes (boss-rush/time-trial/endless/daily)
    // and the secret/finale routes keep their own pacing. We also skip the
    // pre-stage-1 jump and only offer on plain forward campaign progression.
    _relicDraftEligible() {
        if (this.bossRushMode || this.timeTrialMode || this.endlessMode || this.dailyMode) return false;
        if (this.trainingMode || this.coopMode) return false;
        // Only the main campaign stages (1-13) draft relics; post-game side
        // stages + the Mecha trilogy keep their authored difficulty.
        return this.currentStage >= 1 && this.currentStage <= 12;
    }

    _tickRelicPick() {
        const offer = this._relicOffer;
        if (!offer) { this._proceedToStageCard(); return; }
        const n = offer.choices.length;
        // As on GAME OVER: it opens the moment the last enemy falls, and whoever is still
        // shooting took a relic for the rest of the run before he could read one.
        offer.age = (offer.age || 0) + 1;
        const still = this._stillFiring(offer.age) && offer.age < 180;
        const fires = !still && offer.age >= READABLE && (input.isPressed('shoot') || input.isPressed('jump'));
        if (input.isPressed('left'))  { offer.index = (offer.index + n - 1) % n; audio.sfx('select'); }
        if (input.isPressed('right')) { offer.index = (offer.index + 1) % n; audio.sfx('select'); }
        if (input.isPressed('up'))    { offer.index = (offer.index + n - 1) % n; audio.sfx('select'); }
        if (input.isPressed('down'))  { offer.index = (offer.index + 1) % n; audio.sfx('select'); }
        // Confirm with shoot/jump/start; a relic is mandatory (always a trade,
        // never strictly better, so forcing a pick keeps runs interesting).
        if (fires || input.isPressed('start')) {
            const chosen = offer.choices[offer.index];
            // Match the missing-stack tolerance used when building the offer.
            this.runRelics ??= [];
            this.runRelics.push(chosen.id);
            this._relicOffer = null;
            audio.sfx('powerup');
            // R611: lifetime relic counter drives the CURSED TRADE / HOARDER
            // achievements. Persist immediately so a mid-run quit still counts.
            achievements.stats.relicsDrafted = (achievements.stats.relicsDrafted || 0) + 1;
            achievements.update({});
            achievements._save();
            // R613: an Endless-mode draft re-applies the relic to the live
            // player and resumes the survival arena, rather than handing off
            // to the campaign stage card.
            if (this._relicReturnEndless) {
                this._relicReturnEndless = false;
                this._applyRunRelics();
                this.scene = SCENE.PLAY;
                return;
            }
            this._proceedToStageCard();
        }
    }

    // Hand off from the relic pick into the normal between-stage cinematic.
    _proceedToStageCard() {
        this.storyTimer = 0;
        this.scene = SCENE.STAGE_CARD;
    }

    // Boss entrance beat — banner with name/tagline + (full boss) red flash.
    // It counts for 120 frames (mini-boss 80) and is on the screen for the
    // first 90 (70), or 55 right after a card that has just said the same name.
    // Boss reference is resolved at draw time since enemies.spawnBoss hasn't
    // fully wired this.boss yet at the moment we trigger.
    _triggerBossEntrance(isMini = false, afterCard = false) {
        this._bossEntrance = { age: 0, isMini, shown: afterCard ? 55 : isMini ? 70 : 90 };
        // The heavy roar of a boss, softer when his card has just played it. A mini-boss is
        // heard when his name comes up (_tickPlayAdvanceBossEntrance).
        if (!isMini) audio.sfxAt('bossEntrance', afterCard ? 0.5 : 1);
    }

    // R315+R318: shared safe-spawn helper. Given a desired (x,y) in world
    // coords, returns a sanitized (x,y) inside level bounds and outside any
    // solid tile. Scans upward in T-px steps for the nearest non-solid AABB
    // position when the start point is inside terrain. Used by both
    // _respawn (death recovery) and _startStage (initial spawn).
    _findSafeSpawn(x, y, w, h) {
        const T = GAME.TILE;
        x = Math.max(0, Math.min(this.level.width  - w - 1, x));
        y = Math.max(0, Math.min(this.level.height - h - 1, y));
        const lvl = this.level;
        const aabbSolid = (xx, yy) => (
            lvl.isSolid(xx + 1,     yy + 1) ||
            lvl.isSolid(xx + w - 1, yy + 1) ||
            lvl.isSolid(xx + 1,     yy + h - 1) ||
            lvl.isSolid(xx + w - 1, yy + h - 1)
        );
        if (!aabbSolid(x, y)) return { x, y };
        console.warn('_findSafeSpawn: requested position is solid — rescanning', x, y);
        for (let dy = 0; dy < this.level.height; dy += T) {
            if (y - dy >= 0 && !aabbSolid(x, y - dy)) return { x, y: y - dy };
            if (y + dy < this.level.height - h && !aabbSolid(x, y + dy)) return { x, y: y + dy };
        }
        // Emergency fallback — bail to top of level
        return { x, y: 0 };
    }

    // R316: compute a safe boss anchor X that:
    //   - sits within the level bounds (clamped to [GAME.W*0.5, level.width-GAME.W*0.45])
    //   - is at least minGap px to the RIGHT of the player center
    //   - prefers a fixed arena anchor (level.width - GAME.W*0.45) when that
    //     still satisfies the gap
    // If the player is far past the safe anchor (post-cinematic skip + dash),
    // we accept the player+gap anchor and let the camera follow.
    // R651: find the floor SURFACE y (the y the boss feet should rest on) at a
    // given world x. Scans UPWARD from the bottom of the level — the first solid
    // tile's TOP edge is the floor. Scanning from the bottom (not the top)
    // matters: a top-down scan stops on a ceiling or a floating platform, which
    // would strand the boss in mid-air; bottom-up finds the lowest real floor,
    // correctly skipping a carved arena PIT (THE CLOUD's bottom-row void) to
    // land on the surface above it. Falls back to the legacy level-bottom anchor
    // only if the whole column is empty (open-air arena), preserving prior
    // behavior for every flat boss stage.
    _bossFloorY(x) {
        const T = GAME.TILE;
        const lvl = this.level;
        const rows = Math.floor(lvl.height / T);
        const legacy = lvl.height - 32;
        // Find the lowest solid tile (skips a carved pit), then walk UP through
        // the contiguous floor slab to its top edge — that surface (open air
        // above it) is where the boss feet rest. Without the slab-walk a
        // multi-tile-thick floor would bury the boss inside the block.
        let ty = rows - 1;
        while (ty >= 0 && !lvl.isSolid(x, ty * T + T - 1)) ty--;
        if (ty < 0) return legacy;                 // whole column empty (open-air)
        while (ty > 0 && lvl.isSolid(x, (ty - 1) * T + T - 1)) ty--;
        return ty * T;                             // top of the floor slab
    }

    _safeBossAnchorX(minGap = 110) {
        const safeAnchorX = this.level.width - GAME.W * 0.45;
        const leftLimit   = GAME.W * 0.5;
        const playerCx    = Math.max(...this._standing().map(p => p.x + (p.w || 0) / 2));
        const minBoss     = playerCx + minGap;
        // If the safe anchor is already far enough right, use it.
        if (safeAnchorX >= minBoss) return safeAnchorX;
        // Otherwise place the boss just past the gap, but never off-screen
        // past the right wall.
        const rightLimit = Math.max(leftLimit, this.level.width - GAME.W * 0.18);
        return Math.min(rightLimit, minBoss);
    }

    _respawn() {
        // R315/R318: route through shared _findSafeSpawn so respawn never
        // lands inside solid terrain.
        // R684: prefer the mid-stage checkpoint when one was banked — the
        // capture site guarantees it was a grounded, in-bounds position.
        const start = this._checkpoint || this.level.data.playerStart;
        // Restore the standing hitbox before looking for free space. A death
        // during a slide must not respawn a standing player in an 8px tunnel.
        const collectedKey = this.player.hasExitKey;
        this.player.resetForStage();
        this.player.hasExitKey = collectedKey;
        const { x: sx, y: sy } = this._findSafeSpawn(
            start.x,
            start.y,
            this.player.w, this.player.h
        );
        this.player.x = sx;
        this.player.y = sy;
        this.player.vx = 0; this.player.vy = 0;
        this.player.state = 'idle';
        // Two seconds of grace, as a solo respawn gets in the brawler, FPS and Doom
        // stages. Whatever killed him is still around this spot.
        this.player.iFrames = 120;
        // A pre-boss checkpoint can be behind the sealed arena gate. Seat
        // the revived player before the gate's horizontal clamp can push
        // their body into a table or pillar at that boundary.
        if (this._bossLair) this._spaceBossArrival([this.player], false);
        // R315: snap camera to player so the materialize ring doesn't draw
        // off-screen and the player isn't briefly visible at the old camera
        // position before the camera follows.
        if (this.camera && this.camera.snapTo) {
            // R365: was `w / 2` / `h / 2` — undefined identifiers; respawn
            // crashed every time. Use player dims directly.
            this.camera.snapTo(
                this.player.x + this.player.w / 2,
                this.player.y + this.player.h / 2,
            );
        }
        // Materialize beat — outward shock ring + dust + ready chime so the
        // respawn isn't a silent teleport.
        const cx = this.player.x + this.player.w / 2;
        const cy = this.player.y + this.player.h / 2;
        particles.shockRing(cx, cy, 18, 16, '#a8d4ff');
        particles.dust(cx, this.player.y + this.player.h - 2);
        audio.sfx('respawn');
    }

    // ============== stage transitions ==============
    _startStage(n) {
        // Bounds-clamp: STAGE_LOADERS[0] is null, indices 1..22 are real stages.
        // Out-of-range arrivals (stale save, tampered URL, math glitch) shouldn't crash —
        // fall back to stage 1.
        if (!Number.isInteger(n) || n < 1 || n >= STAGE_LOADERS.length || !STAGE_LOADERS[n]) {
            console.warn('_startStage: invalid stage', n, '— defaulting to 1');
            n = 1;
        }
        // R542: cancel any in-flight scene transition before starting the
        // new stage. _fadeTo no-ops when this.transition != 0, so a stale
        // mid-transition state would silently drop the new fade-to-STAGE_INTRO
        // call and leave the scene on the prior stage's PLAY (e.g. starting
        // stage 25 turret stage while stage 4 was mid-fade left scene='play'
        // but engines already swapped to turret — visible crash on next tick).
        this.transition = 0;
        this.transitionTarget = null;
        this.currentStage = n;
        this._requestStageArt(n);
        // A lost boss fight leaves the music turned down for combat.
        audio.setMusicIntensity?.('normal');
        // What the run had earned on arrival, for RESTART STAGE.
        const { score = 0, kills = 0, bossKills = 0, tagsFound = 0, shotsFired = 0 } = this.player || {};
        this._stageStart = { score, kills, bossKills, tagsFound, shotsFired };
        // A tag still in the air when the last stage ended froze the first
        // second of the next one.
        this._swapAnimT = 0;
        this._swapAnimPhase = null;
        this._swapOutPlayer = null;
        // The bananas of that tag went off by themselves here, and its cooldown went on.
        this._pendingBananaBarrage = null;
        this.tagCooldownT = 0;
        if (this._poolAside != null) { this.sharedLives = this._poolAside; this._poolAside = null; }
        // The boards compare runs on NORMAL. Remember any other setting a stage
        // was played on: the menu at the finish only shows the last one chosen.
        this._stageStartDifficulty = this._runDifficulty;   // also for RESTART STAGE
        if (options.get('difficulty') !== 'normal') this._runDifficulty = options.get('difficulty');
        this.bonziSightings.enterStage(n);
        this.weaponGuidance.clear();
        particles.clearProjectileImpacts?.();
        // R291: main campaign is 1-13. Training (15), boss-rush-mode (16),
        // time-trial (17), reality-distortion (18), core-breach (19) don't
        // count toward the unlock high-water mark.
        if (n <= 13) {
            this.unlockedStage = Math.max(this.unlockedStage, n);
            // Saved by the _save() below. The cheat code opens every stage for
            // the session, so stages reached that way are not recorded as earned.
            if (!this._konamiUnlocked) {
                achievements.stats.furthestStage = Math.max(achievements.stats.furthestStage || 1, n);
            }
        }
        // Reset per-stage counters
        this.stageStats = { kills: 0, deaths: 0, damageTaken: 0, secrets: 0, weaponDamage: {}, shotsFired: 0 };
        this.stageTime = 0;        // here, because engine stages return early below
        this._checkpoint = null;   // R684: fresh stage, fresh checkpoint
        this._keyWarnCD = 0;
        // R695: lifetime attempt counter (drives FAVORITE STAGE). Counts
        // every start including retries/restarts — "most played" means
        // attempts, not clears. Saved immediately; it's one write per stage.
        const lifePlays = achievements.stats.life.stagePlays;
        lifePlays[n] = (lifePlays[n] || 0) + 1;
        achievements._save();
        // R568f (slice 6): per-stage co-op stat trackers reset alongside stageStats.
        // _killBaseline captures each slot's lifetime kill count at stage start
        // so end-of-stage diffs give per-character per-stage kill totals.
        this.coopStageStats = {
            clippyKills: 0, bonziKills: 0,
            tagSwapsThisStage: 0, tagSwapsThisBossFight: 0,
            partnerDeathsThisStage: 0,
            handoffChainCurrent: 0, handoffChainBest: 0,
            bossKillCharacter: null,
            syncedHeartbeatLatched: false, syncedSurvivedThisStage: false,
            _killBaseline: [
                this.players?.[0]?.kills || 0,
                this.players?.[1]?.kills || 0,
            ],
        };
        // Defensive reset: stage-clear gate, in case the previous stage death-handled
        // the boss-clear path or the player was rescued in the middle of stage clear.
        this._clearScheduled = false;
        this._stageCredited = false;   // R706: per-stage roll-up guard
        this._clearBursts = [];
        this.slowMoFrames = 0;
        this._newlyUnlocked = null;
        this._bossKillBeatFired = false;
        // Gauntlet queue from boss-rush (stage 7) can survive if the player
        // dies or quits mid-rush. Drop any leftover entries before the next
        // stage so its boss-clear path doesn't try to spawn the next rush boss.
        this._gauntletQueue = null;
        this._bossEntrance = null;
        this._bossIntro = null;
        this._lastBossPhase = null;
        const data = STAGE_LOADERS[n]();
        const engine = data.fpsMode ? 'fps' : data.beatMode ? 'beat' : data.doomMode ? 'doom' : data.turretMode ? 'turret' : 'platform';
        audio.prepare('common', PACKAGE[engine], (this._withBonzi || n === 26) && 'gorilla', 'world');
        // R384: init ambient prop manager early so FPS + beat-em-up modes
        // also get atmospheric layers (embers, lightning, drips, fog).
        // Previously only platformer mode received this — beat stages got
        // zero ambient animation regardless of what stage data declared.
        this._ambientProps = new AmbientPropManager(data.ambientProps || []);
        // R229: FPS arena short-circuit. If the loader returns fpsMode=true,
        // skip the whole platformer pipeline (level/camera/enemies/pickups)
        // and hand off to the FpsArena scene instead.
        // R272: route through STAGE_INTRO first so painted-backdrop intro
        // cinematics fire before the arena loads.
        if (data.fpsMode) {
            // R457: clear other engines so stale instances from a prior
            // stage don't leak into the new scene (caught by playtest scan
            // which saw stage 22 → 23 leaving _beatEmUp set).
            // R564c: also null _turretArena (R523 engine) — adjacent engine
            // omitted from the earlier cleanups.
            this._beatEmUp = null;  this._beatMode = false;
            this._doomEngine = null; this._doomMode = false;
            this._turretArena = null; this._turretMode = false;
            this._fpsArena = new FpsArena(data, this.ctx, this);
            this._setUpEngine(this._fpsArena);
            this._fpsMode = true;
            this._fpsPendingPlay = true;   // signal _tickStageIntro to FPS_PLAY
            this.parallax.setTheme(data.theme);
            audio.playTrack(data.music || 'pipeline');
            this.storyTimer = 0;
            this._fadeTo(SCENE.STAGE_INTRO);
            return;
        }
        // R306: beat-em-up street-brawler short-circuit. Same pattern as
        // FPS — route through STAGE_INTRO first, then hand off to BEAT_PLAY.
        if (data.beatMode) {
            // R457: clear other engines (see above)
            // R564c: include _turretArena
            this._fpsArena = null;  this._fpsMode = false;
            this._doomEngine = null; this._doomMode = false;
            this._turretArena = null; this._turretMode = false;
            this._beatEmUp = new BeatEmUp(data, this.ctx, this);
            this._setUpEngine(this._beatEmUp);
            this._beatMode = true;
            this._beatPendingPlay = true;
            this.parallax.setTheme(data.theme);
            audio.playTrack(data.music || 'bossBattle');
            this.storyTimer = 0;
            this._fadeTo(SCENE.STAGE_INTRO);
            return;
        }
        // R423: Doom-style free-roam first-person mode. Same routing
        // pattern — STAGE_INTRO first, then hand off to DOOM_PLAY.
        if (data.doomMode) {
            // R457: clear other engines (see above)
            // R564c: include _turretArena
            this._fpsArena = null;  this._fpsMode = false;
            this._beatEmUp = null;  this._beatMode = false;
            this._turretArena = null; this._turretMode = false;
            this._doomEngine = new DoomEngine(data, this.ctx, this);
            this._setUpEngine(this._doomEngine);
            this._doomMode = true;
            this._doomPendingPlay = true;
            this.parallax.setTheme(data.theme);
            audio.playTrack(data.music || 'bossBattle');
            this.storyTimer = 0;
            this._fadeTo(SCENE.STAGE_INTRO);
            return;
        }
        // R523: mounted-turret arena stage. Third-person over-the-shoulder
        // wave defense vs CRT-monster monsters. Same dispatch pattern.
        if (data.turretMode) {
            this._fpsArena = null;  this._fpsMode = false;
            this._beatEmUp = null;  this._beatMode = false;
            this._doomEngine = null; this._doomMode = false;
            this._turretArena = new TurretArena(data, this.ctx, this);
            this._setUpEngine(this._turretArena);
            this._turretMode = true;
            this._turretPendingPlay = true;
            this.parallax.setTheme(data.theme);
            audio.playTrack(data.music || 'arenaBoss');
            this.storyTimer = 0;
            this._fadeTo(SCENE.STAGE_INTRO);
            return;
        }
        this._fpsPendingPlay = false;
        this._beatPendingPlay = false;
        this._doomPendingPlay = false;
        this._turretPendingPlay = false;
        this._fpsMode = false;
        this._beatMode = false;
        this._doomMode = false;
        this._turretMode = false;
        this._fpsArena = null;
        this._beatEmUp = null;
        this._doomEngine = null;
        this._turretArena = null;
        // R468: defensive — if a prior Doom stage left the pointer locked,
        // release it before entering a platformer stage so mouse-aim works.
        if (typeof document !== 'undefined' && document.pointerLockElement) {
            document.exitPointerLock?.();
        }
        this.level = new Level(data);
        this._ambientProps.stand(this.level);
        this.parallax.setTheme(data.theme);
        // R334: stage data can override the parallax bg image independently
        // of the theme. Used by stage 21 to render apocalypse bg with
        // KEYNOTE theme palette + tile sprites.
        this.parallax.bgKeyOverride = data.bgKeyOverride || null;
        // Owl roosts: level can declare these in its data; otherwise default to a few sensible spots
        if (data.owlRoosts) {
            this.parallax.setOwlRoosts(data.owlRoosts.map(o => ({ x: o.x, y: o.y })));
        } else {
            this.parallax.setOwlRoosts([]);
        }
        this.camera.setBounds(this.level.width, this.level.height);
        this.enemies.clear();
        this.enemies.setStageDifficulty(n);
        this.enemies.bossEscapes = !!STAGES[n]?.bossEscapes;
        // R649: campaign DIFFICULTY enemy-HP scale. Daily runs keep 1.0 so their
        // fixed mods stay comparable across players. Set BEFORE loadFromLevel so
        // every spawn in this stage picks it up.
        this.enemies.difficultyHpMult = this.dailyMode ? 1 : difficultyMults().enemyHp;
        // R699: duo co-op fields two simultaneous fighters, so grunts get +50%
        // HP (bosses half that, applied in spawnBoss). Mode flags, not
        // _duoLive() — the player slots aren't populated yet at this point.
        // Engine stages (fps/beat/doom/turret) returned above and run their
        // own enemy models, so they never see this. R701: endless runs duo
        // now, so it takes the same 1.5x its two fighters warrant.
        this.enemies.duoHpMult = (this.coopMode && this.duoMode) ? 1.5 : 1;
        this.pickups.clear();
        // Daily Challenge BARE HANDS / AUSTERITY: suppress weapon/powerup drops
        // for the whole run. Must be set BEFORE loadFromLevel below so stage
        // pickup placements are skipped too, not just enemy drops.
        this.pickups.suppressDrops = !!(this.dailyMode && this.dailyChallenge?.mods?.noPickups);
        // Mark initial spawn phase so pre-placed enemies get a 60-frame grace
        // before they can act. Gives the player a full second to read the stage.
        this.enemies._initialSpawnPhase = true;
        for (const s of data.enemySpawns) this.enemies.spawn(s.x, s.y, s.type).settle(this.level);
        this.enemies._initialSpawnPhase = false;
        // Stash totals so the stage-clear medals know what 100% looks like
        this.stageStats.totalEnemies = data.enemySpawns.length;
        this.pickups.loadFromLevel(data, this.level);
        // R219: link pickup walls into the level's solidity probe so
        // breakable walls block player + enemy movement until destroyed.
        this.level._wallSolidCheck = (px, py) => this.pickups.isWallSolid(px, py);
        // R315/R318: route through shared safe-spawn so a bad playerStart
        // (stale layout, math glitch) never traps the player in terrain.
        const pw = (this.player?.w) || 12;
        const ph = (this.player?.h) || 24;
        const safeStart = this._findSafeSpawn(
            data.playerStart.x, data.playerStart.y, pw, ph
        );
        // R698: duo always leads with P1/Clippy in slot 0 — a prior tag run
        // could have left activePlayerIdx on the Bonzi slot.
        if (this.duoMode) this.activePlayerIdx = 0;
        if (!this.player) {
            // In co-op slot 0 is Clippy and slot 1 Bonzi: activePlayerIdx says who
            // lands. Alone it is whoever was chosen in the menu.
            this.player = new Player(safeStart.x, safeStart.y, this._whoLands());
        } else {
            // R568j (bug-fix): if the existing this.player is the wrong character
            // for the current coop/active state, reconstruct it. Otherwise toggling
            // coop off (or switching active slot) leaves the previous character in
            // play — Bonzi running around with Clippy's MG, or vice versa.
            const wantedCharacter = this._whoLands();
            if (this.player.character !== wantedCharacter) {
                this.player = new Player(safeStart.x, safeStart.y, wantedCharacter);
            } else {
                this.player.x = safeStart.x;
                this.player.y = safeStart.y;
                this.player.vx = 0; this.player.vy = 0;
                this.player.bullets.length = 0;
                this.player.resetForStage();
            }
        }
        // R568 co-op slice 1: when coopMode is on, ensure BOTH slots are
        // populated. Active slot = this.player (was set above). Inactive
        // slot gets its own Player instance at the same spawn — the tag
        // swap repoints this.player between them. Currently both characters
        // are Clippy (slice 3 will spawn Bonzi for slot 1 with distinct
        // movement profile + abilities + sprite).
        this.players[this.activePlayerIdx] = this.player;
        if (this.coopMode) {
            const otherIdx = 1 - this.activePlayerIdx;
            const partnerCharacter = otherIdx === 1 ? 'bonzi' : 'clippy';
            if (!this.players[otherIdx] || this.players[otherIdx].character !== partnerCharacter) {
                // Either no partner yet, OR a partner from a previous run
                // with the wrong character — rebuild from scratch.
                this.players[otherIdx] = new Player(safeStart.x, safeStart.y, partnerCharacter);
                this.players[otherIdx]._coopSlot = otherIdx;
            } else {
                this.players[otherIdx].x = safeStart.x;
                this.players[otherIdx].y = safeStart.y;
                this.players[otherIdx].vx = 0;
                this.players[otherIdx].vy = 0;
                this.players[otherIdx].resetForStage();
            }
        } else {
            this.players[1] = null;
            this.activePlayerIdx = 0;
        }
        // The camera still stood at the end of the stage before, shaking from the last blast.
        // In DUO nobody may leave the picture, so it dragged both players there: stage 2 began
        // behind its middle.
        this.camera.still();
        this.camera.snapTo(this.player.x + this.player.w / 2, this.player.y + this.player.h / 2);
        // R698: everyone starts a stage on their feet.
        if (this.players[0]) this.players[0]._duoDownT = null;
        if (this.players[1]) this.players[1]._duoDownT = null;
        this.bossSpawned = false;
        this.miniBossSpawned = false;
        this.boss = null;
        this._lastBossPos = null;
        this._bossKillBeatFired = false;
        // R336: reset sewer→lab cinematic state so re-entering stage 4
        // fires the cinematic again.
        this._pipelineCineStarted = false;
        this._pipelineCineT = null;
        // R330: clear any leftover boss lair from prior stage.
        // R374: also reset the pre-lair bg-key snapshot so the parallax
        // override doesn't carry across stages.
        this._bossLair = null;
        this._rushHall = null;
        this._preLairBgOverride = undefined;
        this.storyTimer = 0;
        // Training-ground god mode: invincible player, unlimited ammo,
        // grenades top up every frame. Banners + dummy respawn handled in
        // the per-frame play tick. Flag is read by Player._hurt to early-return
        // and by the HUD to add a "TRAINING" badge.
        this.trainingMode = !!data.training;
        this._trainingBanners = data.banners || [];
        // Rules go to both fighters. The partner used to miss out on all of
        // them, so EASY and even Training only protected one of the two.
        const team = this.players.filter(Boolean);
        for (const p of team) p.godMode = this.trainingMode;
        // Boss Rush + Time Trial — stage-level flags consumed by play tick.
        // bossRushMode swaps the 3-boss gauntlet into the full 8-boss queue
        // when its bossTrigger fires. timeTrialMode shows the run timer
        // prominently and compares against bestTimeTrialTime on stage clear.
        this.bossRushMode = !!data.bossRushMode;
        this.timeTrialMode = !!data.timeTrialMode;
        // R609: Endless / Survival. When set, _tickEndlessWaves drives the
        // run — escalating waves, between-wave breathers, a LIFE drop every
        // few waves. There is no boss trigger or exit; the run ends on death.
        this.endlessMode = !!data.endlessMode;
        if (this.endlessMode) this._initEndless();
        // Daily Challenge modifiers — applied to the freshly-resolved player
        // each stage so they survive respawns and stage transitions. dailyMode
        // is a run-level flag (set at menu launch), not derived from stage data.
        const mods = (this.dailyMode && this.dailyChallenge?.mods) || {};
        if (mods.oneLife) this.sharedLives = 0;
        for (const p of team) {
            // SUDDEN DEATH / BLITZ / AUSTERITY / HIGH STAKES: a single life.
            if (mods.oneLife) p.lives = 0;
            // GLASS WORLD / IRON MAN: incoming damage doubled. R607 GLASS CANNON
            // also doubles incoming, so OR them together.
            p.damageTakenMult = (mods.doubleDamage || mods.glassCannon) ? 2 : 1;
            // R607 GLASS CANNON: outgoing damage doubled too.
            p.damageDealtMult = mods.glassCannon ? 2 : 1;
            // R607 MOON SHOT: low gravity, floaty jumps.
            p.gravityMult = mods.lowGravity ? 0.55 : 1;
            // R607 ROULETTE / HIGH STAKES: grant a deterministic power weapon for
            // this day+stage. Runs AFTER resetForStage()/respawn weapon reset so
            // it isn't clobbered. Bonzi can hold none of them: alone he starts with his
            // launcher at its strongest, in co-op Clippy has the gun.
            if (mods.weaponRoulette && this.hero === 'bonzi') p.weaponLevel = 3;
            if (mods.weaponRoulette && p.character !== 'bonzi') {
                const wpn = dailyChallenge.rouletteWeapon(this.currentStage);
                p.weapon = wpn;
                p.weaponLevel = 1;
                p.weaponTimer = -1;   // persist until hit (Contra rule)
                p.weaponInventory = ['MG', wpn];
            }
            // R649: fold campaign DIFFICULTY into the freshly-reset takenMult.
            // Daily runs are skipped — their fixed mods must stay comparable across
            // players, so difficulty can't distort them. Re-applied every stage like
            // the daily/relic mults, so it survives respawns without compounding.
            if (!this.dailyMode) p.damageTakenMult *= difficultyMults().taken;
        }
        // R610: re-apply the run's drafted relics on top of the resolved player
        // (after daily mods so the two stack). Re-applied every stage so the
        // multipliers survive respawns/transitions without compounding.
        this._applyRunRelics();
        // Mode-best banner clears per stage entry; otherwise a NEW BEST from
        // a prior mode clear would survive into the next stage-clear panel.
        this._modeNewBest = false;
        // Ghost replay: on a clean campaign stage, record this run's path and
        // play back the stored best as a translucent silhouette to race. Mode
        // runs (training/boss-rush/time-trial/daily), co-op, and stage-select
        // warps are excluded so a ghost is always a fair, comparable pace.
        this._ghostStage = this._ghostSlot(this.currentStage);
        this._ghostPaceShown = undefined;   // reset smoothed pace readout per stage
        this._ghostFinishFired = false;     // ghost-crossed-the-line flash, once per stage
        this._ghostFinishFlash = 0;
        this._ghostActive = !this.trainingMode && !this.bossRushMode
            && !this.timeTrialMode && !this.dailyMode && !this.coopMode
            && !this.endlessMode
            && !this._runWarped && options.get('showGhost') === true;
        if (this._ghostActive) {
            ghost.startRecording(this._ghostStage);
            ghost.startPlayback(this._ghostStage);
        } else {
            ghost.abortRecording();
            ghost.stopPlayback();
        }
        this._fadeTo(SCENE.STAGE_INTRO);
    }

    // A stage with its own engine keeps its own count of lives. It starts from what
    // the HUD said last (the shared pool in co-op), and never below the usual three.
    // What is lost there does not come off the campaign's count.
    _setUpEngine(engine) {
        const lives = Math.max(3, (this.coopMode ? this.sharedLives : this.player?.lives) || 0);
        for (const p of engine.players || [engine.player]) p.lives = lives;
        // In DUO the engines count on the shared pool itself. It is laid aside and comes back
        // with the next stage.
        if (this.coopMode && this.duoMode) { this._poolAside = this.sharedLives; this.sharedLives = lives; }
        this._applyDailyRules(engine);
        this._applyRunRelics(engine);
    }

    // The day's rules hold on the engine stages too. Those count whole hearts
    // and scale enemy health rather than damage (R690), so taking double is
    // half the hearts and dealing double is half the enemy health.
    _applyDailyRules(engine) {
        const mods = (this.dailyMode && this.dailyChallenge?.mods) || {};
        for (const p of engine.players || [engine.player]) {
            if (mods.oneLife) p.lives = 0;
            if (mods.doubleDamage || mods.glassCannon) p.hp = p.maxHp = Math.ceil(p.maxHp / 2);
        }
        if (mods.oneLife) this.sharedLives = 0;
        if (mods.glassCannon) {
            engine._diffEnemyHp /= 2;
            engine._diffBossHp /= 2;
            // The first enemies are already in place when an engine is built.
            for (const foe of [engine.turrets, engine.grunts, engine.shields, engine.core, engine.enemies].flat()) {
                if (!foe) continue;
                foe.hp = Math.ceil(foe.hp / 2);
                if (foe.maxHp) foe.maxHp = foe.hp;
            }
        }
        if (mods.noPickups && engine.entities) {
            engine.entities = engine.entities.filter(e => e.kind !== 'weapon');
        }
    }

    _onStageClear() {
        if (this._clearScheduled) return;
        this._clearScheduled = true;
        // The boss's points. The other engines end here too, and pay for themselves; what lies
        // in the list then is from the stage before.
        if (!this._stageEngine()) this.enemies.buryFallen(this.player, this.camera.viewY);
        // A tag that is still running would stand over the results.
        this._swapAnimT = 0;
        this._swapAnimPhase = null;
        this._swapOutPlayer = null;
        // Ghost replay: persist this run's path as the stage's best if it beat
        // the stored clear time. _ghostNewBest drives a "GHOST BEATEN" banner on
        // the stage-clear panel. Only fires for clean campaign stages (the flag
        // was gated at stage start).
        this._ghostNewBest = false;
        if (this._ghostActive) {
            this._ghostNewBest = ghost.finishRecording(this._ghostStage, this.stageTime);
            ghost.stopPlayback();
            this._ghostActive = false;
        }
        // Stray mini-boss survives if player rushed past the mini trigger
        // and burned down the main first — drop it so its HP bar doesn't
        // bleed through the stage-clear panel.
        const stray = this.enemies.activeMiniBoss();
        if (stray) { stray.alive = false; stray.hp = 0; }
        audio.stopTrack();
        // R566p: reset music intensity to normal (boss fight ended).
        audio.setMusicIntensity?.('normal');
        // R281: bossEscapes stages (e.g. Board Room — Ballmer flees) skip
        // the explosion burst payoff. Boss "escaping" shouldn't read as
        // "boss exploding into chunks." His running feet + a small camera
        // shake instead.
        const stg = STAGES[this.currentStage];
        if (stg?.bossEscapes) {
            this.camera.shake?.(3);
            this._clearBursts = [];
            this._lastBossPos = null;
        } else if (this._lastBossPos) {
            this._clearBursts = [];
            const bx = this._lastBossPos.x;
            const by = this._lastBossPos.y;
            // Each boss has an end of his own (enemies.js), these are only the blasts around
            // him: one now and two of the eight, or it is mush. Bonzi's story goes on at once.
            if (this.currentStage !== 26) audio.sfxFrom('explode', bx, 0.7);
            for (let i = 0; i < 8; i++) {
                this._clearBursts.push({
                    fireAt: i * 5,
                    heard: i === 3 || i === 6,
                    x: bx + (Math.random() - 0.5) * 40,
                    y: by + (Math.random() - 0.5) * 30,
                });
            }
            this.camera.shake?.(8);
            this._lastBossPos = null;
            // R568f: who delivered the killing blow? Whoever is currently
            // active when the boss explodes. RIDE OR DIE rewards stages
            // where one character carried every boss kill.
            if (this.coopStageStats && this.player?.character) {
                this.coopStageStats.bossKillCharacter = this.player.character;
            }
            // R568h (slice 7): clearing THE COMPETITION sets the bonziDefeated
            // gate which (a) reveals the gallery entries and (b) enables the
            // co-op menu toggle in the main menu. Persisted via _save below.
            if (this.currentStage === 26) {
                achievements.stats.bonziDefeated = true;
                this._bonziJustDefeated = true;
            }
            // R566n: triumphant boss-defeated sting (1.6s F major arpeggio
            // + sustained pad + cymbal). Fires alongside the explosion so
            // the audio reads "boss IS dying, here's your victory."
            audio.sfx('bossDefeated');
            input.rumble(1.0, 0.5, 350);   // R666: boss-kill payoff rumble
        } else {
            // R566n: stageClear fanfare (1.0s rising C major arpeggio +
            // sustained pad + sub thump). Replaces generic `powerup` chime.
            audio.sfx('stageClear');
            this._clearBursts = [];
        }
        this.scene = SCENE.STAGE_CLEAR;
        this.storyTimer = 0;
        this._stageClearTallyDone = false;
        this._stageClearRank = null;
        this._creditStageClear();
        this._onStageClearTail();
    }

    // R706: campaign roll-up extracted from _onStageClear so the mini-game
    // engines (beat/FPS/turret) can credit a clear WITHOUT the platformer
    // presentation path. _onStageClear forces scene = STAGE_CLEAR (the
    // platformer/doom results panel), so beat/FPS/turret — which run their
    // own bespoke clear celebrations and route straight to STAGE_CARD —
    // never called it. Result: their stages never entered
    // runStats.stagesCleared, so MECHA TRILOGY / THE LAST CLIPPY /
    // CORE BREACH / CRTRON achievements were unearnable, engine kills never
    // rolled into achievement stats (the R564 altPlayer chain was dead
    // code), any% submits under-reported stagesCleared (10 of 13 — campaign
    // stages 6/7/9 are engine stages), and co-op stage credit skipped them.
    // Engines call this at their clear-phase entry; the platformer + doom
    // reach it through _onStageClear. Guarded so a doubled clear signal
    // (e.g. FPS boss-kill + corridor paths) can't credit twice — the guard
    // resets in _startStage.
    _creditStageClear() {
        if (this._stageCredited) return;
        this._stageCredited = true;
        // Campaign roll-up — stages 1-9 only. Boss Rush + Time Trial are
        // post-game replay modes; their clears must NOT contaminate
        // per-stage best scores, medals, run-level stats, or campaign
        // achievement gates (would let players farm score/combo in modes
        // to back-door achievements like TOP TIER they couldn't earn in
        // a clean campaign run).
        const isModeRun = this.bossRushMode || this.timeTrialMode;
        const banked = this._bankEngineStage();
        if (!isModeRun) {
            // New-best score detection — compare current run score (which acts as
            // the cumulative-up-to-this-stage score) against per-stage best.
            // Show the NEW BEST tag in the SCORE row of the stats panel.
            const sBest = achievements.stats.stageBestScores || {};
            const prevBest = sBest[this.currentStage] || 0;
            // R470: pull score from whichever engine is active
            // R564b: extended with _turretArena (was missing from R563b
            // sweep — same family bug, would silently miss stage 25 scores)
            // R706: engine players FIRST — mid-campaign, this.player is the
            // stale platformer player from the previous stage (engines never
            // null it), while engine refs are non-null iff their stage is
            // active. Preferring this.player dropped engine scores.
            const _scorePlayer = this._doomEngine?.player
                              || this._beatEmUp?.player || this._fpsArena?.player
                              || this._turretArena?.player || this.player || {};
            const _curScore = _scorePlayer.score || 0;
            // Daily Challenge runs carry difficulty modifiers, so their score
            // must not write per-stage bests (or any persistent campaign stat
            // below). Show the in-panel NEW BEST tag only for clean campaign
            // runs; daily runs still accumulate runStats for their own submit.
            this._stageNewBest = !this.dailyMode && _curScore > prevBest;
            if (this._stageNewBest) {
                sBest[this.currentStage] = _curScore;
                achievements.stats.stageBestScores = sBest;
                achievements._save?.();
            }

            // Per-stage medals — 3 medals per stage that drive replay value
            const earned = {
                noDamage: this.stageStats.damageTaken === 0,
                allKills: this.stageStats.totalEnemies > 0 &&
                          this.stageStats.kills >= this.stageStats.totalEnemies,
                // The stage's hidden CLIPPY TAG, or the BFG on Floor 11.
                secret: this._doomEngine ? this._doomEngine.player.weapons.bfg.owned
                    : (this.player?.tagsFound || 0) > (this._stageStart?.tagsFound || 0),
            };
            this.stageStats.medals = earned;
            // Persist on a per-stage medal record so badges show on stage select
            // (daily runs bend the rules, so they earn no lasting medals).
            if (!this.dailyMode) {
                const medals = achievements.stats.stageMedals;
                const slot = medals[this.currentStage] || { noDamage: false, allKills: false, secret: false };
                slot.noDamage ||= earned.noDamage;
                slot.allKills ||= earned.allKills;
                slot.secret   ||= earned.secret;
                medals[this.currentStage] = slot;
                achievements.stats.lifeCleared.add(this.currentStage);
                if (this.hero === 'bonzi') achievements.stats.bonziStagesCleared.add(this.currentStage);
                achievements._save();
            }

            // Roll stage stats up to run + achievement system. R470:
            // null-safe — Doom + beat-em-up + FPS engines have their own
            // player object so this.player (platformer) may not exist.
            this.runStats.stagesCleared.add(this.currentStage);
            // Leaderboard checkpoint trail: record this clear with the run
            // clock so the server can verify the run is internally consistent
            // (stage N can't clear before N-1). Skipped for stage-select warps
            // since those aren't leaderboard-eligible runs.
            if (this.runCheckpoints && !this._runWarped) {
                this.runCheckpoints.push({ key: 'stage' + this.currentStage, frame: this.totalTime });
            }
            // R470: null-safe for non-platformer engines (Doom/beat/FPS) —
            // their player objects don't have all the platformer fields.
            // Pull from the active engine's player when the platformer's
            // is unavailable.
            // R563b: extended to include _turretArena (R523 HOLD THE LINE
            // turret stage). Kills earned in stage 25 were not crediting
            // the achievement system because turret was missing from the
            // fallback chain.
            const altPlayer = this._doomEngine?.player || this._beatEmUp?.player
                           || this._fpsArena?.player || this._turretArena?.player;
            // R706: platformer-source rolls (combo, per-weapon damage, lost
            // bubbles) only when the platformer actually ran this stage.
            // During engine stages this.player / this.enemies are STALE
            // leftovers from the previous platformer stage (engine starts
            // never null them), so re-rolling them here would re-add the
            // prior stage's dmgDealt / lostBubbleTotal on every engine
            // clear. Engine players don't track these fields at all.
            if (!altPlayer) {
                this.runStats.maxCombo = Math.max(this.runStats.maxCombo, this.player?.maxCombo || 0);
                for (const [k, v] of Object.entries(this.player?.dmgDealt || {})) {
                    this.runStats.weaponDamage[k] = (this.runStats.weaponDamage[k] || 0) + v;
                }
                // Roll the per-stage "target lost" bubble count into the run
                // total before snapshotting for achievements (GHILLIE SUIT).
                this.runStats.enemiesLost = (this.runStats.enemiesLost || 0)
                    + (this.enemies?.lostBubbleTotal || 0);
            }
            if (this.stageStats.damageTaken === 0) this.runStats.noDamageStages++;
            // R706: prefer the engine player — this.player is the STALE
            // previous platformer player mid-campaign (engine stage starts
            // never null it), so engine kills were silently dropped. Once
            // banked, this.player has this stage on top of the whole run.
            const ap = (banked && this.player) || altPlayer || this.player || {};
            // R568f (slice 6): if this is a co-op run, derive per-character
            // kills + the various end-of-stage triggers and merge them into
            // the persistent achievement stats. Single-player runs skip
            // this block entirely so coop counters never accidentally fire.
            // Nor do dailies count, for the same reason as below for one player alone.
            if (this.coopMode && this.coopStageStats && !this.dailyMode) {
                const css = this.coopStageStats;
                // R707: engine duos own their players and reset kills per
                // stage, so no baseline applies — the platformer baseline
                // was captured from (now stale) platformer players.
                const engDuo =
                    (this._beatEmUp?.duo && this._beatEmUp.players?.[1])
                        ? this._beatEmUp.players :
                    (this._turretArena?.duo && this._turretArena.players?.[1])
                        ? this._turretArena.players :
                    (this._fpsArena?.duo && this._fpsArena.players?.[1])
                        ? this._fpsArena.players :
                    null;
                const base = engDuo ? [0, 0] : (css._killBaseline || [0, 0]);
                const pl = engDuo || this.players || [];
                const k0 = (pl[0]?.kills || 0) - base[0];
                const k1 = (pl[1]?.kills || 0) - base[1];
                css.clippyKills = Math.max(0, k0);
                css.bonziKills = Math.max(0, k1);
                // R618: capture the distinct-co-op-stage count before/after
                // this clear so we can fire a BANANA BARRAGE upgrade toast the
                // first time the player crosses a tier threshold (3/8/15).
                const coopBefore = achievements.stats.coopStagesCleared.size;
                achievements.stats.coopStagesCleared.add(this.currentStage);
                const coopAfter = achievements.stats.coopStagesCleared.size;
                if (coopAfter > coopBefore) this._maybeBarrageUpgradeToast(coopBefore, coopAfter);
                // R705: duo stage credit. _duoLive() (not just the duoMode
                // flag) so engine stages that degrade duo to tag land in the
                // coop set only — BOTH BARRELS / SIDE BY SIDE mean both
                // fighters were actually on screen.
                if (this._duoLive()) {
                    achievements.stats.duoStagesCleared.add(this.currentStage);
                }
                // ANNOYING ASSISTANT — clear the stage with Bonzi doing all kills
                if (css.bonziKills > 0 && css.clippyKills === 0) {
                    achievements.stats.coopBonziSoloStages++;
                }
                // CLIPS OVER GORILLAS — vice versa
                if (css.clippyKills > 0 && css.bonziKills === 0) {
                    achievements.stats.coopClippySoloStages++;
                }
                // TAG TEAM CHAMPIONS — boss fight with 4+ tag swaps
                if (css.tagSwapsThisBossFight >= 4) {
                    achievements.stats.coopTagBossWins++;
                }
                // CARRY ON — clear after 5+ partner deaths
                if (css.partnerDeathsThisStage >= 5) {
                    achievements.stats.coopCarryClears++;
                }
                // SYNCED HEARTBEAT — both at 1 HP simultaneously, both survived
                if (css.syncedSurvivedThisStage) {
                    achievements.stats.coopSyncedSurvives++;
                }
                // RIDE OR DIE — co-op stages won by beating a boss
                // The engines name the killer only in DUO, and a boss who flees leaves none.
                if (css.bossKillCharacter || STAGES[this.currentStage]?.boss) {
                    achievements.stats.coopSoloBossKills++;
                }
                // PERFECT HANDOFF — high-water mark across the run
                achievements.stats.coopMaxHandoffChain = Math.max(
                    achievements.stats.coopMaxHandoffChain || 0,
                    css.handoffChainBest || 0,
                );
                // R617: co-op variants of the single-player skill gates.
                // TWO GHOSTS — neither player took damage this stage. Mirrors
                // GHOST; stageStats.damageTaken tracks whichever character was
                // active, so zero means a clean stage for the whole team.
                if (this.stageStats.damageTaken === 0) {
                    achievements.stats.coopNoDamageStages++;
                }
                // COMBINED ARMS / DREAM TEAM — high-water marks across co-op
                // runs (combo and score), so they stay earned once hit.
                achievements.stats.coopBestCombo = Math.max(
                    achievements.stats.coopBestCombo || 0,
                    this.runStats.maxCombo || 0,
                );
                // R707: ap prefers the engine player — this.player.score is
                // the stale platformer score on engine stages.
                achievements.stats.coopBestScore = Math.max(
                    achievements.stats.coopBestScore || 0,
                    ap.score || 0,
                );
                // NO ONE LEFT BEHIND — full campaign clear (stage 13) in co-op
                // with zero deaths the entire run. Latches true once earned.
                // Warped (stage-select) runs don't qualify as a real campaign.
                if (this.currentStage === 13 && this.totalDeaths === 0 && !this._runWarped) {
                    achievements.stats.coopFlawlessCampaign = true;
                }
            }
            // Daily Challenge runs apply difficulty modifiers (double damage,
            // one life, no pickups), so crediting their kills/score/combo to the
            // persistent campaign achievement system would let players back-door
            // campaign gates (e.g. TOP TIER) they couldn't earn cleanly — the
            // same reasoning that excludes boss-rush/time-trial via isModeRun.
            // The runStats accumulation above still runs so the daily submit
            // reports the right stagesCleared / checkpoint trail.
            if (this.dailyMode) {
                this._newlyUnlocked = null;
            } else {
                const newlyUnlocked = achievements.update({
                    totalKills: ap.kills || 0,
                    stagesCleared: this.runStats.stagesCleared,
                    runWarped: this._runWarped === true,
                    totalDeaths: this.totalDeaths,
                    noDamageStages: this.runStats.noDamageStages,
                    maxCombo: this.runStats.maxCombo,
                    weaponDamage: this.runStats.weaponDamage,
                    totalTime: this.totalTime,
                    // R565b: secret stage is 14 (RECYCLE BIN), not 10. Stage 10 is
                    // GATES ARENA — a normal main-campaign stage. This line was
                    // stale from a pre-R226/R291 numbering. Also prefer the
                    // persisted achievements.stats flag (set by the discovery path
                    // in _tickStageClear) over inferring from stagesCleared, since
                    // re-clearing 14 via stage-select shouldn't re-fire discovery.
                    secretStageDiscovered: achievements.stats.secretStageDiscovered === true
                        || this.runStats.stagesCleared.has(14),
                    bulletTimeUses: this.runStats.bulletTimeUses,
                    // R695: high-water guard. update() Object.assigns the
                    // snapshot, so passing the raw run score REGRESSED the
                    // persisted lifetime best in memory on any worse run —
                    // and the next _save() (rare pre-R695: same-frame unlock;
                    // common post-R695: per-stage/death/30s life-stat writes)
                    // made the loss permanent. The bump below only repairs
                    // upward, never downward.
                    bestScore: Math.max(achievements.stats.bestScore || 0, ap.score || 0),
                    enemiesLost: this.runStats.enemiesLost,
                    pounceKills: (ap.pounceKills || 0),
                    grenadeKills: this.runStats.grenadeKills,
                    // R568h (slice 7): bonziDefeated reaches gate predicates
                    // through the snapshot so NEW MANAGEMENT unlocks on the
                    // same stage-clear cycle that sets the flag.
                    bonziDefeated: achievements.stats.bonziDefeated === true,
                });
                this._newlyUnlocked = newlyUnlocked;  // shown on stage-clear screen
                // R670: the unlock sting now fires inside achievements.update()
                // so every unlock path sounds the same — no extra layer here.

                // Save high score (R470: null-safe — ap was resolved above)
                const apScore = ap.score || 0;
                if (apScore > achievements.stats.bestScore) {
                    achievements.stats.bestScore = apScore;
                    achievements._save();
                }
                // R223: sync run-best clippy-tag count to persistent stats.
                // High-water-mark so a worse run can't clear the achievement.
                const tags = ap.tagsFound || 0;
                if (tags > (achievements.stats.tagsFound || 0)) {
                    achievements.stats.tagsFound = tags;
                    achievements._save();
                }
            }
        } else {
            // Mode runs still need these set so the stage-clear panel doesn't
            // read stale state from a prior campaign clear.
            this._stageNewBest = false;
            // Boss Rush Mode and Time Trial each have a "clear it" achievement.
            this._newlyUnlocked = achievements.creditClear(this.currentStage);
        }
    }

    // Engine stages keep their own score and kills. Hand them to the run when
    // the stage is cleared. The turret does this itself as it leaves (see its
    // _onStageComplete), so it is not counted here. Returns true if banked.
    _bankEngineStage() {
        const engine = this._stageEngine();
        if (!engine) return false;
        const kills = this._engineTotal('kills');
        this.stageStats.kills = kills;
        this.runStats.engineKills = (this.runStats.engineKills || 0) + kills;
        // A stage picked from Stage Select has no run player to add to yet. In
        // co-op both slots have to be filled: the pause menus draw the pair, and
        // the next stage counts each fighter's kills from what the slot holds.
        if (!this.player) {
            this.players = [new Player(0, 0, this.hero), this.coopMode ? new Player(0, 0, 'bonzi') : null];
            this.player = this.players[this.activePlayerIdx];
        }
        if (engine === this._turretArena) return false;
        this.player.score += this._engineTotal('score');
        this.player.kills += kills;
        // Not kills by the platform fighter: keep the co-op trophies out of it.
        const base = this.coopStageStats?._killBaseline;
        if (base) base[this.activePlayerIdx] += kills;
        return true;
    }

    // The engine running this stage, or null on a platformer stage.
    _stageEngine() {
        return this._doomEngine || this._beatEmUp || this._fpsArena || this._turretArena || null;
    }

    // A total ('score' or 'kills') for this engine stage, both fighters in duo.
    _engineTotal(key) {
        const engine = this._stageEngine();
        const team = engine ? engine.players || [engine.player] : [];
        return team.reduce((sum, p) => sum + (p?.[key] || 0), 0);
    }

    // R706: tail of the original _onStageClear — mode best-times + the
    // R568m Bonzi-defeat scene override. Platformer/doom presentation only;
    // engine stages never route here (their clear phases handle their own
    // exits and none of them are boss-rush/time-trial stages).
    _onStageClearTail() {
        // R568m: post-Bonzi defeat -> route to the forced-alliance cinematic
        // INSTEAD of the regular stage-clear screen. The cinematic ends by
        // re-entering STAGE_CLEAR so the player still gets their summary.
        // R568m-fix: the achievement snapshot + medal roll-up in
        // _creditStageClear already ran, so NEW MANAGEMENT (and any RIDE OR
        // DIE / coop-stat updates) fired on this same clear cycle. Just
        // override the scene at the end.
        const goToBonziDefeat = !!this._bonziJustDefeated;
        // Mode best-time persistence — boss rush + time trial both save
        // their stageTime (frames) to achievements stats. 0 means no time
        // set yet, so any clear is automatically a new best the first time.
        // R703: duo fields two simultaneous guns + touch-revive, so its
        // times aren't comparable to the solo/tag values these stats hold
        // (same precedent as duo endless, R701) — a duo clear neither
        // writes a best time nor submits to the time-trial board. Tag
        // co-op stays counted: one fighter at a time is time-equivalent.
        const duoRun = this.coopMode && this.duoMode;
        this._modeNewBest = false;
        this._newBestDinged = false;
        if (this.bossRushMode && duoRun) {
            this._pushUnlockToast('GAUNTLET CLEARED', 'DUO — NOT RANKED');
        } else if (this.bossRushMode) {
            const own = this._bestKey('BossRushTime'), prev = achievements.stats[own] || 0;
            if (prev === 0 || this.stageTime < prev) {
                achievements.stats[own] = this.stageTime;
                achievements._save();
                this._modeNewBest = true;
            }
        } else if (this.timeTrialMode && duoRun) {
            this._pushUnlockToast('TRIAL CLEARED', 'DUO — NOT RANKED');
        } else if (this.timeTrialMode) {
            const own = this._bestKey('TimeTrialTime'), prev = achievements.stats[own] || 0;
            if (prev === 0 || this.stageTime < prev) {
                achievements.stats[own] = this.stageTime;
                achievements._save();
                this._modeNewBest = true;
            }
        }
        if (this.timeTrialMode && !duoRun && this._runDifficulty) {
            // As on the other boards: EASY enemies die sooner and hit softer.
            this._pushUnlockToast('TRIAL CLEARED', this._runDifficulty.toUpperCase() + ' — NOT RANKED');
        } else if (this.timeTrialMode && !duoRun) {
            // Submit every time-trial clear to the online board (not just PBs)
            // — the server keeps the fastest per board, and other players'
            // times still belong on the list. Single-stage mode: stageTime is
            // the run time and the sole checkpoint. Best-effort, non-blocking.
            const ttFrames = this.stageTime;
            const ttRunId = leaderboard.newRunId();
            this._postRun({
                runId: ttRunId,
                name: leaderboard.name || 'AAA',
                mode: 'timeTrial',
                score: this.player?.score || 0,
                timeFrames: ttFrames,
                stagesCleared: 1,
                checkpoints: [...this._freshTrail(), { key: 'timeTrial', frame: ttFrames }],
            }, (r) => {
                // R694: time trial submits used to be silent — now the arcade
                // payoff lands right on the clear screen. Rank only (no plain
                // "submitted" toast) so every-clear submits stay low-noise.
                if (r.ok && r.verified && r.rank) {
                    this._pushUnlockToast('TIME SUBMITTED',
                        'BOARD RANK #' + r.rank + ' OF ' + r.total);
                }
            });
        }
        // R568m-fix: after achievement roll-up has run, override the scene
        // for stage 26 so the forced-alliance cinematic plays instead of
        // the regular stage-clear panel. The cinematic returns to
        // STAGE_CLEAR at its end so the summary still shows.
        if (goToBonziDefeat) {
            this._bonziJustDefeated = false;
            this.storyPage = 0;
            this.storyTimer = 0;
            this.scene = SCENE.BONZI_DEFEAT;
        }
    }
    _tickStageClear() {
        this.storyTimer++;
        // The world stands still behind this screen, except the beaten boss. His
        // last shots go out in a spark instead of hanging in the air, and those that
        // have just burst finish bursting.
        this.enemies.tickFallen(this.level);
        for (const b of this.enemies.bullets) particles.hitSpark(b.x, b.y, b.color);
        this.enemies.bullets.length = 0;
        particles.updateProjectileImpacts();
        // Drive boss explosion bursts on the game's own frame counter
        if (this._clearBursts && this._clearBursts.length) {
            for (let i = this._clearBursts.length - 1; i >= 0; i--) {
                const b = this._clearBursts[i];
                if (this.storyTimer >= b.fireAt) {
                    particles.explosion(b.x, b.y);
                    if (b.heard) audio.sfxFrom('explode', b.x, 0.4);
                    this._clearBursts.splice(i, 1);
                }
            }
        }
        // On the panel, which counts from tick 95: the medals one after the other
        // (_drawStageClearMedals), and the rank as it lands (_drawStageClearStats).
        const panelT = this.storyTimer - 95, medal = { 81: 'noDamage', 91: 'allKills', 101: 'secret' }[panelT];
        if (medal && this.stageStats.medals?.[medal] && awardableMedals(this.currentStage)[medal]) audio.sfxAt('pickup', 0.6);
        if (panelT === 82) audio.sfx('rankStamp');
        // Block input until panel is in place + stats started populating
        if (this.storyTimer > 130 && (input.isPressed('shoot') || input.isPressed('jump') || input.isPressed('start'))) {
            this._clearScheduled = false;
            audio.sfx('select');
            // Post-game modes route straight back to TITLE — they don't
            // advance to a next stage. Best time was saved in _onStageClear.
            if (this.bossRushMode || this.timeTrialMode) {
                this._restartRun();
                return;
            }
            // R291: secret stage id changed to 14. Final stage = 13 (Cloud).
            let nextStage;
            if (this.currentStage === 1 && this.stageStats.damageTaken === 0 && !achievements.stats.secretStageDiscovered) {
                achievements.stats.secretStageDiscovered = true;
                // Stage 1 is won, so stage 2 is earned: who leaves in there finds a CONTINUE.
                this.unlockedStage = Math.max(this.unlockedStage, 2);
                achievements.stats.furthestStage = Math.max(achievements.stats.furthestStage || 1, 2);
                achievements._save();
                nextStage = 14;
                this._secretDiscoveryCard = true;
                audio.sfx('secretFound');
            } else if (this.currentStage === 14) {
                // R299: secret stage (RECYCLE BIN). Two entry paths:
                //  (a) discovered via stage 1 no-damage clear → drops the
                //      player into the campaign at stage 2 (continue run)
                //  (b) entered from stage select (konami unlock or repeat
                //      visit) → return to title so the player isn't pulled
                //      back into the main campaign against their will.
                // Discriminator: did THIS run start from stage select? Asking
                // whether the game was ever beaten ended real campaign and
                // daily runs at the title for anyone who had finished it once.
                const cameViaStageSelect = this._runWarped;
                if (cameViaStageSelect) {
                    // R534: was a hard-cut to title (no cinematic, no
                    // celebration). Now: the STAGE_CLEAR panel was already
                    // showing when we entered _tickStageClear; X press
                    // takes us through the recycle-bin "purged" card
                    // before fading to title. Player gets stats + clear
                    // banner + painted card + return to splash.
                    this._pendingFinale = SCENE.TITLE;
                    this._extraCards = ['card_recyclebin_2026'];
                    audio.sfx('secretFound');
                    // Set nextStage to a valid id so _tickStageCard's
                    // fallback doesn't try to start stage 15 (Training).
                    nextStage = this.currentStage;
                } else {
                    nextStage = 2;
                }
            } else if (this.currentStage === 13) {
                // R291: Cloud (final main stage) → game-complete credits roll.
                this._fadeTo(SCENE.GAME_COMPLETE);
                return;
            } else if (this.currentStage >= 15) {
                // R357: post-game stages used to ALL route back to title
                // (R299). Now we respect the stage's own `nextStage` field
                // so the Mecha trilogy (20 → 21 → 22) can chain with
                // cinematics between each. Only stages with no nextStage
                // (true post-game side stages 15-19, and the final 22)
                // bounce to title. Stage 22 clear also fires the
                // game-complete cinematic before returning.
                // R475: pull stage data from whichever engine is active so
                // non-platformer stages (Doom/beat/FPS) read their nextStage
                // correctly. BLOCK 11 (Doom) needs to chain to BOARDROOM (5).
                // Native entries retain the previous platformer Level for
                // rendering. Its route belongs to the previous stage.
                const data = this._doomEngine?.data ||
                             this._beatEmUp?.data ||
                             this._fpsArena?.data ||
                             this._turretArena?.data ||
                             this.level?.data || this.level;
                const linked = data?.nextStage;
                if (linked) {
                    nextStage = linked;
                } else {
                    if (this.currentStage === 22) {
                        // True final boss — trigger the completion cinematic
                        // before returning to title, same as stage 13.
                        this._fadeTo(SCENE.GAME_COMPLETE);
                        return;
                    }
                    audio.stopTrack();
                    if (this.currentStage === 16) {
                        // Floor 11 is the end of Spindler's story: show its
                        // closing painting on the way out.
                        this._extraCards = ['card_doom_arc_outro'];
                        this._pendingFinale = SCENE.TITLE;
                        this._pendingStage = this.currentStage;
                        this.storyTimer = 0;
                        this.scene = SCENE.STAGE_CARD;
                        return;
                    }
                    this._fadeTo(SCENE.TITLE);
                    return;
                }
            } else {
                // R540: respect the stage's own nextStage field for main
                // campaign stages too. Was only honored on post-game (>=15).
                // Lets stage 3 chain into 25 (HOLD THE LINE) instead of
                // jumping straight to 4. Same data fallback chain used in
                // the post-game branch.
                const data = this._doomEngine?.data ||
                             this._beatEmUp?.data ||
                             this._fpsArena?.data ||
                             this._turretArena?.data ||
                             this.level?.data || this.level;
                nextStage = data?.nextStage || (this.currentStage + 1);
            }
            // R281/R291: per-stage escape cinematics. Insert a one-shot
            // painted "boss escapes" card between stages 5→6 (Ballmer flees
            // Board Room) and 8→9 (Gates flees Keynote Hall).
            this._extraCards = null;
            if (this.currentStage === 5) {
                this._extraCards = ['card_ballmer_escapes'];
            } else if (this.currentStage === 8) {
                this._extraCards = ['card_gates_escapes'];
            } else if (this.currentStage === 20) {
                // R357: Mecha Approach (beat-em-up) → Mecha Corridor
                // (helicopter chase). Cinematic shows the helicopter
                // coming over the horizon — sells the transition.
                this._extraCards = ['card_chopper_horizon'];
            } else if (this.currentStage === 21) {
                // R357: chopper crashes → Mecha-Gates emerges from
                // the wreckage. Reuses the existing mecha-reveal card.
                this._extraCards = ['card_chopper_crash'];
            } else if (this.currentStage === 4) {
                // R462: Pipeline → BLOCK 11 intro — Clippy descends into
                // Spindler's clone lab with a "RESTRICTED" sign + bloody
                // handprint + green glow at the end of the corridor.
                this._extraCards = ['card_doom_arc_intro'];
            }
            // Route through the painted cinematic card(s) before the next stage
            this._pendingStage = nextStage;
            this.storyTimer = 0;
            // R610: on eligible campaign clears, draft a relic before the
            // between-stage card. The pick screen hands off to STAGE_CARD on
            // confirm; _pendingStage is already set so the chain is unbroken.
            // Suppressed when the next stage is a special/secret destination
            // (>13 is post-game/side; relics are tuned for the 1-13 ramp) or
            // when no relics remain to offer.
            if (this._relicDraftEligible() && nextStage >= 2 && nextStage <= 13) {
                const offer = this._buildRelicOffer();
                if (offer) {
                    this._relicOffer = offer;
                    this.scene = SCENE.RELIC_PICK;
                    return;
                }
            }
            this.scene = SCENE.STAGE_CARD;
        }
    }
    // Stage-clear screen plays as a 5-beat cinematic timeline driven by
    // this.storyTimer. Each beat reads its own time window and bails early
    // before the next one. Coordinating timestamps via the helper layout:
    //   0–50f:   the live scene, with a flash over its first frames
    //   50–95f:  background dim + "STAGE CLEAR" title bounce-in
    //   95+ +12: results panel slide-up + alpha-in
    //   panel+: stats rows stagger in
    //   panel+80: medal row (no-dmg / all-kills / secret)
    //   panel+100: newly-unlocked achievement banner
    //   panel+90: "X TO CONTINUE" prompt blink
    _drawStageClear() {
        const t = this.storyTimer;
        if (this._drawStageClearFlash(t)) return;
        this._drawStageClearDim(t);
        this._drawStageClearTitle(t);
        if (t < 95) return;
        const panelT = t - 95;
        const panelTop = this._drawStageClearPanel(panelT);
        if (panelT < 12) return;
        this._drawStageClearStats(panelT, panelTop);
        this._drawStageClearMedals(panelT);
        this._drawStageClearGhostBadge(panelT);
        this._drawStageClearAchievementBanner(panelT);
        this._drawStageClearContinuePrompt(t, panelT);
    }

    // "GHOST BEATEN" badge — shown when this clear set a new best-time path for
    // the stage, so the ghost the player raced has been overwritten by a faster
    // one. Cyan to match the ghost silhouette. Sits in the TIME row it is about.
    _drawStageClearGhostBadge(panelT) {
        if (!this._ghostNewBest || panelT <= 40) return;
        const ctx = this.ctx;
        const k = Math.min(1, (panelT - 40) / 12);
        ctx.save();
        ctx.globalAlpha = k;
        const y = 50;
        drawTextOutlined(ctx, '* GHOST BEATEN *', GAME.W / 2, y, '#70e0ff', '#0a2030', 1, 'center');
        ctx.restore();
    }

    // Beat 1: a short flash. Returns true if still in this beat so caller bails
    // (we keep _drawPlay visible underneath for the boss explosion).
    _drawStageClearFlash(t) {
        if (t >= 50) return false;
        const ctx = this.ctx;
        const flash = options.get('reducedMotion') ? 0 : t < 4 ? 0.35 : Math.max(0, 0.15 * (1 - (t - 4) / 12));
        if (flash > 0) {
            ctx.fillStyle = `rgba(255,240,160,${flash})`;
            ctx.fillRect(0, 0, GAME.W, GAME.H);
        }
        return true;
    }

    // Beat 2a: background dim ramping to 0.78 alpha over 40 frames.
    _drawStageClearDim(t) {
        const dim = Math.min(0.78, (t - 50) / 40 * 0.78);
        const ctx = this.ctx;
        ctx.fillStyle = `rgba(0,0,0,${dim})`;
        ctx.fillRect(0, 0, GAME.W, GAME.H);
    }

    // Beat 2b: "STAGE CLEAR" title bounces in from above with ease-out cubic
    // and a sine overshoot. Scale shrinks from 3x to 2x at frame 60 (post-slam).
    _drawStageClearTitle(t) {
        let titleY = 22;
        if (t < 95) {
            const k = (t - 50) / 45;
            const eased = 1 - Math.pow(1 - k, 3);
            titleY = -20 + 42 * eased + Math.sin(k * Math.PI) * 4;
        }
        const titleScale = t < 60 ? 3 : 2;
        drawTextOutlined(this.ctx, 'STAGE CLEAR', GAME.W / 2, titleY, '#ffe070', '#a82020', titleScale, 'center');
    }

    // Beat 3: results panel slides up + fades in over ~12 frames. Returns the
    // settled panelTop Y so subsequent beats can align to it.
    _drawStageClearPanel(panelT) {
        const ctx = this.ctx;
        const panelTop = 42 + Math.max(0, 30 - panelT);
        const panelAlpha = Math.min(1, panelT / 12);
        ctx.globalAlpha = panelAlpha;
        ctx.fillStyle = '#1a0a20'; ctx.fillRect(20, panelTop, GAME.W - 40, 100);
        ctx.fillStyle = '#3a2a4a'; ctx.fillRect(20, panelTop, GAME.W - 40, 1);
        ctx.fillStyle = '#3a2a4a'; ctx.fillRect(20, panelTop + 99, GAME.W - 40, 1);
        ctx.globalAlpha = 1;
        return panelTop;
    }

    // Beat 4: stats rows stagger in every 8 frames. Score ticks up over 60f
    // so the final number feels earned rather than instant.
    _drawStageClearStats(panelT, panelTop) {
        const ctx = this.ctx;
        const min = Math.floor(this.stageTime / 3600);
        const sec = Math.floor((this.stageTime / 60) % 60);
        const time = `${min}:${String(sec).padStart(2,'0')}`;
        // Defensive: this.player can be null transiently (e.g., scene reload).
        // Treat absent player as "no shots" so accuracy renders as '—'. The
        // engines do not count shots, and this.player's are from another stage.
        const engine = this._stageEngine();
        const shotsFired = engine ? 0
            : (this.player?.shotsFired || 0) - (this._stageStart?.shotsFired || 0);
        const accuracy = shotsFired > 0
            ? Math.round((this.stageStats.kills / shotsFired) * 100)
            : null;
        // R171: when no shots were fired, accuracy reads as a dash instead
        // of "0%". Otherwise a pacifist run / melee-only clear looks like a
        // bottomed-out accuracy stat rather than a measurement that doesn't
        // apply.
        const accuracyStr = accuracy == null ? '—' : (accuracy + '%');
        // Rank letter grade — weighted on damage-taken (50%), accuracy (30%),
        // time (20%). Cached on the panel so the letter doesn't flicker between
        // ticks as shownScore changes. Renders on the right edge as a big
        // outlined letter once the stats have animated in.
        if (this._stageClearRank == null) {
            const dmg = this.stageStats.damageTaken || 0;
            const dmgScore = dmg === 0 ? 1 : dmg <= 2 ? 0.7 : dmg <= 5 ? 0.4 : 0.15;
            // No-shots clears (melee/grenade only) don't penalize accuracy —
            // neutral 0.5 baseline instead of a hard 0 that would drag the rank.
            const accScore = accuracy == null ? 0.5 : Math.min(1, accuracy / 60);
            // Time: stage par ~75s; under par = full, slower scales down
            const par = 75 * 60; // frames
            const timeScore = Math.max(0.1, Math.min(1, par / Math.max(par, this.stageTime)));
            const composite = dmgScore * 0.5 + accScore * 0.3 + timeScore * 0.2;
            const letter = composite >= 0.92 ? 'S'
                         : composite >= 0.78 ? 'A'
                         : composite >= 0.62 ? 'B'
                         : composite >= 0.45 ? 'C' : 'D';
            this._stageClearRank = { letter, composite };
        }
        const scoreT = Math.min(1, (panelT - 12) / 60);
        // Defensive: this.player can be null transiently during scene reload.
        const shownScore = Math.floor((this.player?.score || 0) * scoreT);
        // Tick SFX every 4 frames while the score is still climbing — gives
        // the count-up a slot-machine cadence instead of a silent ramp.
        if (scoreT > 0 && scoreT < 1 && panelT % 4 === 0) {
            audio.sfx('select');
        }
        // One-shot "ka-ching" when the count-up finishes
        if (scoreT >= 1 && !this._stageClearTallyDone) {
            this._stageClearTallyDone = true;
            audio.sfx('pickup');
        }
        const stats = [
            ['TIME',       time,                                    '#7af0ff'],
            ['KILLS',      String(this.stageStats.kills),           '#fff'],
            // An engine that keeps no best combo gets a dash, as for the next two
            ['MAX COMBO',  engine && engine.maxCombo == null ? '—' : ((engine || this.player)?.maxCombo || 0) + 'x', '#ffe070'],
            ['SCORE',      ('000000' + shownScore).slice(-6),       '#ffe070'],
            ['ACCURACY',   accuracyStr,                             '#fff'],
            ['FAVORITE',   engine ? '—' : this._favoriteWeapon(),   '#a0c0e0'],
        ];
        for (let i = 0; i < stats.length; i++) {
            if (panelT <= 12 + i * 8) continue;
            const [k, v, c] = stats[i];
            const y = panelTop + 8 + i * 13;
            drawText(ctx, k, 30,          y, '#c0a0d0', 1, 'left');
            drawText(ctx, v, GAME.W - 30, y, c,         1, 'right');
            // NEW BEST tag on the SCORE row — pulses gold when the player
            // beats their previous best for this stage. Only appears once
            // the score count-up has finished so the reveal lands.
            if (k === 'SCORE' && this._stageNewBest && scoreT >= 1) {
                this._dingNewBest();
                const pulse = (Math.sin(panelT * 0.18) + 1) * 0.5;
                ctx.save();
                ctx.globalAlpha = 0.65 + pulse * 0.35;
                drawText(ctx, 'NEW BEST!', GAME.W / 2, y, '#ffe070', 1, 'center');
                ctx.restore();
            }
        }
        // Kill-marker row: "BOSS NAME [DOWN]" with a red strike-through bar
        // sweeping across the name. Pure payoff beat — confirms the kill in
        // language instead of just a score number.
        const killRowT = panelT - (12 + stats.length * 8);
        if (killRowT > 0) {
            const stg = STAGES[this.currentStage];
            // Map gauntlet sentinels to readable labels — GAUNTLET_FULL is a
            // meta-marker for the 7-boss queue, not a real boss name.
            const rawBoss = stg && stg.boss;
            const bossName = !rawBoss ? 'BOSS'
                          : rawBoss === 'GAUNTLET_FULL' ? 'ALL BOSSES'
                          : rawBoss === 'GAUNTLET'      ? 'GAUNTLET'
                          : rawBoss === 'BONZI' && this.hero === 'bonzi' ? 'COPY OF BONZI'
                          : rawBoss.replace(/_/g, ' ');
            const y = panelTop + 8 + stats.length * 13 + 1;
            // The status tag pops in after the name is drawn — "[DOWN]"
            // for normal kills, "[ESCAPED]" when the stage has bossEscapes
            // (R281: stage 5 Ballmer flees rather than dies).
            drawText(ctx, bossName, 30, y, '#ff5050', 1, 'left');
            const w = bossName.length * 6;
            const sweep = Math.min(1, killRowT / 20);
            ctx.fillStyle = '#ff3030';
            ctx.fillRect(28, y + 3, Math.floor((w + 4) * sweep), 1);
            if (killRowT > 22) {
                const tag = stg?.bossEscapes ? '[ESCAPED]' : '[DOWN]';
                drawText(ctx, tag, GAME.W - 30, y, '#ff5050', 1, 'right');
            }
            // NEW BEST! tag for mode runs — flashes gold in the TIME row
            // after the boss-name sweep. Boss Rush + Time Trial save best
            // time on clear; this is the only place the player learns they
            // beat their PB.
            if (this._modeNewBest && killRowT > 30) {
                this._dingNewBest();
                const pulse = (Math.sin((killRowT - 30) * 0.2) + 1) * 0.5;
                ctx.save();
                ctx.globalAlpha = 0.6 + pulse * 0.4;
                drawTextOutlined(ctx, 'NEW BEST TIME!', GAME.W / 2, panelTop + 8, '#ffe070', '#a82020', 1, 'center');
                ctx.restore();
            }
        }
        // Rank letter — large outlined grade in the upper-right corner of the
        // SCREEN (above the stats panel, beside the STAGE CLEAR title). Was
        // previously inside the panel at panelTop+12 and overlapped the KILLS
        // row (panelTop+22) once the scale-3 outline drew, looking like a
        // glitched glyph crossed with the kill count. Pops in once the stats
        // finish animating, with a brief scale-up bounce. Tier colors mirror
        // combo-tier palette: S=white, A=gold, B=orange, C=red, D=grey.
        const rankT = panelT - (12 + stats.length * 8);
        if (rankT > 10) {
            const rk = this._stageClearRank;
            // Defensive guard — rank is computed earlier in this draw call, but
            // any future restructure could call this method before stats run.
            // Bail rather than crash on .letter access.
            if (!rk) return;
            const RANK_COLOR = { S: '#fff8c8', A: '#ffe070', B: '#ff9030', C: '#ff5050', D: '#a08080' };
            const introT = Math.min(1, (rankT - 10) / 12);
            const bounce = 1 + Math.sin(introT * Math.PI) * 0.5;
            const scale = Math.round(3 * bounce);
            // Park above panel, tucked into the top-right corner of the
            // screen so the letter and the rows never share vertical space.
            const rx = GAME.W - 18;
            const ry = 18;
            // R479: rank-specific glow halo. S = white-yellow pulse halo,
            // A = warm gold, B+ = subtle. Drawn behind the letter so it
            // doesn't muddle the text.
            if (introT >= 1 && (rk.letter === 'S' || rk.letter === 'A')) {
                const pulseT = (Math.sin(rankT * 0.18) + 1) * 0.5;
                const haloR = 20 + pulseT * 6;
                const haloCol = rk.letter === 'S' ? '#fff8c8' : '#ffd060';
                ctx.save();
                ctx.globalCompositeOperation = 'lighter';
                ctx.globalAlpha = 0.35 + pulseT * 0.25;
                const grad = ctx.createRadialGradient(rx, ry, 0, rx, ry, haloR);
                grad.addColorStop(0, haloCol);
                grad.addColorStop(0.6, haloCol);
                grad.addColorStop(1, 'rgba(0,0,0,0)');
                ctx.fillStyle = grad;
                ctx.beginPath();
                ctx.arc(rx, ry, haloR, 0, Math.PI * 2);
                ctx.fill();
                ctx.restore();
            }
            drawTextOutlined(ctx, rk.letter, rx, ry, RANK_COLOR[rk.letter] || '#fff', '#1a0820', scale, 'center');
            // R479: S-rank gets sparkle pixels orbiting the letter — same
            // sparkle pattern as the secret-found notification, but slower
            // and concentrated around the rank letter.
            if (introT >= 1 && rk.letter === 'S') {
                const t = rankT * 0.05;
                for (let s = 0; s < 5; s++) {
                    const a = t + s * (Math.PI * 2 / 5);
                    const r = 16 + Math.sin(t * 2 + s) * 3;
                    const sx = rx + Math.cos(a) * r;
                    const sy = ry + Math.sin(a) * r;
                    ctx.fillStyle = '#ffffff';
                    ctx.fillRect(sx - 1, sy, 2, 1);
                    ctx.fillRect(sx, sy - 1, 1, 2);
                }
            }
            // Small "RANK" label above the letter
            if (introT >= 1) {
                drawText(ctx, 'RANK', rx, ry - 12, '#a0a0c0', 1, 'center');
            }
        }
    }

    // Beat 5: 3-slot medal row. Earned medals show as golden coins with stars,
    // missed ones show as grey coins with X marks.
    _drawStageClearMedals(panelT) {
        if (panelT <= 80) return;
        const m = this.stageStats.medals;
        if (!m) return;
        const ctx = this.ctx;
        const baseY = 150;
        const awards = awardableMedals(this.currentStage);
        const labels = [
            { label: 'NO DMG',   earned: m.noDamage, c: '#50ff70', on: awards.noDamage },
            { label: 'ALL FOES', earned: m.allKills, c: '#ff8050', on: awards.allKills },
            { label: 'SECRET',   earned: m.secret,   c: '#7af0ff', on: awards.secret },
        ];
        // Each medal keeps its own place, whether or not the others are there.
        const slotW = 64;
        const startX = GAME.W / 2 - (slotW * 3) / 2 + slotW / 2;
        for (let i = 0; i < labels.length; i++) {
            const med = labels[i];
            if (!med.on || panelT <= 80 + i * 10) continue;     // each with its chime, see _tickStageClear
            const cx = startX + i * slotW;
            const earned = med.earned;
            ctx.fillStyle = earned ? '#a07028' : '#202028';
            ctx.fillRect(cx - 8, baseY, 16, 14);
            ctx.fillStyle = earned ? med.c : '#404048';
            ctx.fillRect(cx - 7, baseY + 1, 14, 12);
            ctx.fillStyle = earned ? '#ffe070' : '#606068';
            if (earned) {
                // Star
                ctx.fillRect(cx - 1, baseY + 3, 2, 8);
                ctx.fillRect(cx - 4, baseY + 6, 8, 2);
            } else {
                // X mark
                ctx.fillRect(cx - 3, baseY + 4, 1, 1); ctx.fillRect(cx + 2, baseY + 4, 1, 1);
                ctx.fillRect(cx - 2, baseY + 5, 1, 1); ctx.fillRect(cx + 1, baseY + 5, 1, 1);
                ctx.fillRect(cx - 1, baseY + 6, 3, 1);
                ctx.fillRect(cx - 2, baseY + 7, 1, 1); ctx.fillRect(cx + 1, baseY + 7, 1, 1);
                ctx.fillRect(cx - 3, baseY + 8, 1, 1); ctx.fillRect(cx + 2, baseY + 8, 1, 1);
            }
            drawText(ctx, med.label, cx, baseY + 16, earned ? '#ffe070' : '#606068', 1, 'center');
        }
    }

    // Beat 6: newly-unlocked achievement banner below medals. Several take turns,
    // a second and a half each, so none of them lies over the medals.
    _drawStageClearAchievementBanner(panelT) {
        if (!this._newlyUnlocked?.length || panelT <= 100) return;
        const ctx = this.ctx;
        const total = this._newlyUnlocked.length;
        const at = Math.floor((panelT - 101) / 90) % total;
        const a = this._newlyUnlocked[at];
        const banY = 178;
        ctx.fillStyle = '#1a0a00';
        ctx.fillRect(20, banY, GAME.W - 40, 24);
        ctx.fillStyle = '#ffe070';
        ctx.fillRect(20, banY, GAME.W - 40, 1);
        ctx.fillRect(20, banY + 23, GAME.W - 40, 1);
        drawText(ctx, 'NEW: ' + a.name + (total > 1 ? `  ${at + 1}/${total}` : ''), GAME.W / 2, banY + 4, '#ffe070', 1, 'center');
        drawText(ctx, a.desc,           GAME.W / 2, banY + 13, '#fff',    1, 'center');
    }

    // Beat 7: blinking "X TO CONTINUE" prompt at the bottom edge.
    _drawStageClearContinuePrompt(t, panelT) {
        if (panelT <= 90 || (t % 60 >= 40)) return;
        drawText(this.ctx, goPrompt('TO CONTINUE'), GAME.W / 2, GAME.H - 12, '#fff', 1, 'center');
    }

    _favoriteWeapon() {
        const dmg = this.player?.dmgDealt || {};
        let best = this.player?.weapon === 'BANANA' ? 'BANANA' : 'MG', bestV = 0;
        for (const [k, v] of Object.entries(dmg)) if (v > bestV) { best = k; bestV = v; }
        // R254: human-readable weapon name for the FAVORITE line. Internal
        // ids (MG, HOMING) get translated; rest pass through.
        if (best === 'MG') return 'MACHINE';
        if (best === 'HOMING') return 'ROCKET';
        return best;
    }

    // R674: one-shot sting when a NEW BEST badge first appears. The three
    // badge sites (campaign SCORE row, mode best-time, endless wave) are all
    // timed reveals inside draw code, so the flag fires the sound exactly
    // once at the reveal frame instead of at persist time (which would
    // collide with the stage-clear fanfare seconds before the badge shows).
    _dingNewBest() {
        if (this._newBestDinged) return;
        this._newBestDinged = true;
        audio.sfx('unlock');
    }

    _gameOverPlayer() {
        return this._stageEngine()?.player || this.player;
    }

    _continueGameOver() {
        // Preserve the continue rule across every native engine. Their player
        // object can differ from the platformer carrying earlier-stage score.
        const engineScore = this._stageEngine() ? Math.floor(this._engineTotal('score') * 0.5) : null;
        if (this.player) {
            this.player.score = Math.floor((this.player.score || 0) * 0.5);
            this.player.lives = 3;
            this.player.resetForStage();
        }
        this.sharedLives = this.coopMode ? 6 : 3;
        this._poolAside = null;
        this._startStage(this.currentStage || 1);
        const nextPlayer = this._gameOverPlayer();
        if (engineScore != null && nextPlayer) nextPlayer.score = engineScore;
        // Replays go straight to their own engine, without another intro or
        // READY card. A fresh menu press chooses this; held fire cannot auto-retry.
        this.scene = this._fpsMode ? SCENE.FPS_PLAY : this._beatMode ? SCENE.BEAT_PLAY
            : this._doomMode ? SCENE.DOOM_PLAY : this._turretMode ? SCENE.TURRET_PLAY : SCENE.PLAY;
        this.transition = 0;
        this.transitionTarget = null;
        this._fpsPendingPlay = this._beatPendingPlay = this._doomPendingPlay = this._turretPendingPlay = false;
        this._readyTimer = -1;
        audio.playTrack(STAGES[this.currentStage].music);
        input.endFrame();
        input.pressTimes.clear();
        input2.endFrame();          // what he holds he keeps, as player 1 does
        input2.pressTimes.clear();
    }

    _tickGameOver() {
        this.storyTimer++;
        if (this.gameOverIndex == null) this.gameOverIndex = 0;
        if (this.storyTimer === 1 && this.endlessMode) this._submitEndlessRun();
        // The result screen waits for a choice; stepping away cannot silently
        // abandon a run. Nor can the shots of the last fight choose: fire and jump
        // count once the screen could be read and they have been let go, or after
        // three seconds of it. Enter, which nobody hammers in a fight, always works.
        const age = this._gameOverT = (this._gameOverT || 0) + 1;   // storyTimer still runs from before an engine stage
        if (age === 1) audio.sfx('gameOver');
        const still = this._stillFiring(age) && age < 180;
        const chosen = !still && age >= READABLE && (input.isPressed('shoot') || input.isPressed('jump'));
        this.gameOverCountdown = null;
        const rows = this._gameOverOptions();
        if (input.isPressed('up') || input.isPressed('down')) {
            this.gameOverIndex = (this.gameOverIndex + 1) % rows.length;
            audio.sfx('select');
        }
        if (chosen || input.isPressed('start')) {
            audio.sfx('menu');
            if (rows[this.gameOverIndex] === 'CONTINUE') this._continueGameOver();
            else this._restartRun();
        }
    }
    // Is the player still hammering fire or jump from the fight before this screen?
    // Over once both have been up for a fifth of a second, which no hammering
    // leaves. `age` counts the screen's ticks from 1.
    _stillFiring(age) {
        if (age <= 1) this._fireUpT = 0;
        if (this._fireUpT < 12) this._fireUpT = ['shoot', 'jump'].some(a => input.isHeld(a) || input.isPressed(a)) ? 0 : this._fireUpT + 1;
        return this._fireUpT < 12;
    }
    _gameOverOptions() {
        return this._oneLife() ? ['QUIT TO TITLE'] : GAME_OVER_OPTIONS;
    }
    _drawGameOver() {
        const ctx = this.ctx;
        // The run so far plus the engine stage it ended on, if any.
        const score = (this.player?.score || 0) + this._engineTotal('score');
        const kills = (this.player?.kills || 0) + this._engineTotal('kills');
        const engine = this._stageEngine();
        // Black + creeping red vignette
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, GAME.W, GAME.H);
        const pulse = options.get('reducedMotion') ? 0.1 : 0.10 + Math.sin(this.storyTimer * 0.08) * 0.04;
        ctx.fillStyle = `rgba(168, 32, 40, ${pulse})`;
        ctx.fillRect(0, 0, GAME.W, GAME.H);

        // Drifting ember field — 24 slow-rising orange motes that pop in/out
        // with phased pulse alpha. Pure atmosphere; sells "the world is still
        // burning" while the player reads their stats.
        if (!this._goEmbers) {
            this._goEmbers = [];
            for (let i = 0; i < 24; i++) {
                this._goEmbers.push({
                    x: Math.random() * GAME.W,
                    y: Math.random() * GAME.H,
                    vy: -0.18 - Math.random() * 0.22,
                    phase: Math.random() * Math.PI * 2,
                    hue: Math.random() < 0.4 ? '#ffaa50' : '#ff5040',
                });
            }
        }
        for (const m of this._goEmbers) {
            if (!options.get('reducedMotion')) { m.y += m.vy; m.phase += 0.05; }
            if (m.y < -2) { m.y = GAME.H + 2; m.x = Math.random() * GAME.W; }
            const a = 0.25 + Math.sin(m.phase) * 0.25;
            ctx.globalAlpha = Math.max(0, a);
            ctx.fillStyle = m.hue;
            ctx.fillRect(Math.round(m.x), Math.round(m.y), 1, 1);
        }
        ctx.globalAlpha = 1;

        // Title — dramatic 3× outlined, slight settle-down animation
        const titleY = options.get('reducedMotion') ? 10 : Math.round(Math.min(10, this.storyTimer * 0.6 - 2));
        drawTextOutlined(ctx, 'GAME OVER', GAME.W / 2, titleY, '#ff5050', '#1a0000', 3, 'center');

        // R567k: whoever fell last, lying on the panel with his results. He fades
        // in and drops the last few pixels as the panel opens under him.
        const fallenKey = `r725_${(this._stageEngine()?.player || this.player)?.character || this.hero}_death_settled`;
        const fallen = sprites.images.get(fallenKey);
        if (fallen && this.storyTimer > 20) {
            const k = options.get('reducedMotion') ? 1 : Math.min(1, (this.storyTimer - 20) / 20);
            const box = sprites.boundsOf(fallenKey);
            ctx.globalAlpha = k;
            ctx.drawImage(fallen, Math.round(GAME.W / 2 - box.x - box.w / 2), 64 - box.y - box.h - Math.round((1 - k) * 8));
            ctx.globalAlpha = 1;
        }

        // Reveal stats only after the title settles (storyTimer > 40)
        if (this.storyTimer > 40) {
            // Framed stats panel
            const panelX = 40, panelY = 64, panelW = GAME.W - 80, panelH = 92;
            ctx.fillStyle = 'rgba(8, 4, 14, 0.85)';
            ctx.fillRect(panelX, panelY, panelW, panelH);
            ctx.fillStyle = '#5a1018';
            ctx.fillRect(panelX, panelY, panelW, 1);
            ctx.fillRect(panelX, panelY + panelH - 1, panelW, 1);
            ctx.fillRect(panelX, panelY, 1, panelH);
            ctx.fillRect(panelX + panelW - 1, panelY, 1, panelH);

            const min = Math.floor(this.totalTime / 3600);
            const sec = Math.floor((this.totalTime / 60) % 60);
            const stagesCleared = this.runStats?.stagesCleared?.size || 0;
            // Stat rows reveal one at a time for drama
            const rowReveal = Math.floor((this.storyTimer - 40) / 6);
            // R614: Endless deaths get a survival-flavored recap. "STAGE REACHED"
            // / "STAGES CLEARED" are meaningless in a wave arena, so swap in the
            // run's wave depth and drafted-relic loadout — the two numbers a
            // roguelite player actually wants on the death screen.
            const rows = this.endlessMode ? [
                { label: 'WAVE REACHED',  value: this._endless?.cleared || 0, color: '#fff' },
                { label: 'RELICS HELD',   value: (this.runRelics?.length || 0), color: '#ffd040' },
                { label: 'KILLS',         value: kills, color: '#fff' },
                { label: 'MAX COMBO',     value: this.player?.maxCombo || 0, color: '#ffe070' },
                { label: 'TIME',          value: String(min).padStart(2,'0') + ':' + String(sec).padStart(2,'0'), color: '#fff' },
                { label: 'SCORE',         value: ('000000' + score).slice(-6), color: '#ffe070' },
            ] : [
                { label: 'STAGE REACHED', value: STAGES[this.currentStage]?.displayId || this.currentStage || 1, color: '#fff' },
                { label: 'STAGES CLEARED', value: stagesCleared, color: '#80c0a0' },
                { label: 'KILLS',         value: kills, color: '#fff' },
                { label: 'MAX COMBO',     value: engine ? engine.maxCombo ?? '—' : this.player?.maxCombo || 0, color: '#ffe070' },
                { label: 'TIME',          value: String(min).padStart(2,'0') + ':' + String(sec).padStart(2,'0'), color: '#fff' },
                { label: 'SCORE',         value: ('000000' + score).slice(-6), color: '#ffe070' },
            ];
            for (let i = 0; i < rows.length; i++) {
                if (i > rowReveal) break;
                const y = panelY + 8 + i * 14;
                drawText(ctx, rows[i].label, panelX + 12, y, '#a08090', 1, 'left');
                drawText(ctx, String(rows[i].value), panelX + panelW - 12, y, rows[i].color, 1, 'right');
            }
            // R614: pulsing NEW BEST! badge in the WAVE REACHED row when this
            // Endless run set a fresh high-water wave (_modeNewBest is armed by
            // _endlessPersistBest during the run and survives the death path).
            if (this.endlessMode && this._modeNewBest && rowReveal >= 0) {
                this._dingNewBest();
                const phase = Math.sin(this.storyTimer * 0.2) * 0.5 + 0.5;
                const col = `rgb(255,${180 + Math.floor(phase * 75)},64)`;
                drawText(ctx, 'NEW BEST!', panelX + panelW - 32, panelY + 8, col, 1, 'right');
            }
        }
        // Retry and its cost are visible from the first frame, independently
        // of the optional stat reveal above. Keep all rows inside 256x224.
        const oneLife = this._oneLife();
        drawText(ctx, oneLife ? DAILY_MOD_INFO.oneLife.effect : 'RESTART STAGE / SCORE -50%', GAME.W / 2, 165, '#dfbb91', 1, 'center');
        drawText(ctx, oneLife ? 'DAILY: ' + this.dailyChallenge.name
            : this.coopMode ? 'RESTORES 6 SHARED LIVES' : 'RESTORES 3 LIVES',
            GAME.W / 2, 174, '#a0b0c0', 1, 'center');
        const choices = this._gameOverOptions();
        for (let i = 0; i < choices.length; i++) {
            const y = 187 + i * 16;
            this._menuTarget(SCENE.GAME_OVER, 44, y - 3, GAME.W - 88, 16,
                () => { this.gameOverIndex = i; });
            const selected = i === (this.gameOverIndex || 0);
            if (selected) {
                ctx.fillStyle = '#812638';
                ctx.fillRect(44, y - 3, GAME.W - 88, 14);
                drawText(ctx, '>', 50, y, '#ffe070', 1, 'left');
            }
            drawText(ctx, choices[i], GAME.W / 2, y,
                selected ? '#fff' : '#c0a0d0', 1, 'center');
        }
        drawText(ctx, 'CHOOSE WHEN READY', GAME.W / 2, 216, '#9b8b9e', 1, 'center');
    }

    _tickGameComplete() {
        audio.playTrack('gameComplete');
        this.storyTimer++;
        // R300: tell the player that post-game modes are now available on title
        // (Boss Rush Mode, Time Trial, Reality Distortion Field, Core Breach).
        // R729: said there, where they are, not over the last painting.
        if (this.storyTimer === 1 && !this._postGameToastFired) {
            this._postGameToastFired = true;
            this._postGameNews = true;
        }
        // Bonzi has climbed in at the lower left (_drawGameComplete)
        if (this.storyTimer === ENDING_ALONE + 85 && achievements.stats.bonziDefeated) audio.sfxAt(this.hero === 'bonzi' ? 'clippyTagIn' : 'bonziTagIn', 0.5, -0.5);
        // Leaderboard submit — fires once, on a clean (non-warped) campaign
        // clear that has a minted run id. Best-effort: never blocks the
        // cinematic. A verified toast appears if the server accepts the run.
        // A Daily Challenge clear routes to the per-day 'daily' board instead
        // of Any% — its modifiers make its score non-comparable to a normal run.
        // Whoever came in through CONTINUE would look for his score on the board in vain.
        if (this.storyTimer === 1 && this._runWarped && !this.dailyMode) this._pushUnlockToast('RUN COMPLETE', `STARTED AT ${this._startedAt} — NOT RANKED`);
        if (this.storyTimer === 1 && !this._leaderboardSubmitted
            && this.runId && !this._runWarped) {
            this._leaderboardSubmitted = true;
            const stages = this.runStats.stagesCleared.size;
            const isDaily = !!(this.dailyMode && this.dailyChallenge);
            // R649: a non-Normal campaign run plays a different ruleset, so its
            // score isn't comparable to the Any%/weekly boards — exclude it the
            // same way Daily is. (Daily already forces Normal balance, so this
            // only affects deliberate Easy/Hard campaign runs.)
            const isNormalDifficulty = !this._runDifficulty;
            // R615: advance the Daily Challenge completion streak. A clear today
            // either extends yesterday's streak (+1), holds when today was
            // already credited (re-clear), or resets to 1 after any gap. Best is
            // a lifetime high-water mark. _dailyStreakResult is read by the
            // game-complete card to flash the streak + any new record.
            if (isDaily) {
                const today = this.dailyChallenge.day;
                const last = achievements.stats.lastDailyDay || '';
                // The day before the run's own: it may have ended after midnight
                const prev = dailyChallenge.prevDayKey(dailyChallenge.dateOf(today));
                let streak = achievements.stats.dailyStreak || 0;
                let advanced = true;
                if (last === today) { advanced = false; }           // already counted today
                else if (last === prev) { streak += 1; }            // consecutive day
                else { streak = 1; }                                // first ever / gap
                achievements.stats.dailyStreak = streak;
                achievements.stats.lastDailyDay = today;
                const prevBest = achievements.stats.dailyStreakBest || 0;
                const isRecord = streak > prevBest;
                if (isRecord) achievements.stats.dailyStreakBest = streak;
                achievements._save();
                this._dailyStreakResult = { streak, isRecord, advanced };
                // R622: celebrate a genuine new streak best with a one-time
                // banner. Gated on `advanced` so a same-day re-clear (which
                // can't raise the streak) never fires it, and on streak > 1 so
                // the very first daily ever isn't dressed up as a "record".
                if (isRecord && advanced && streak > 1) {
                    this._pushUnlockToast('NEW STREAK RECORD',
                        streak + ' DAYS IN A ROW');
                }
            }
            // Daily always posts to its per-day board; a campaign run posts to
            // Any% only on Normal difficulty (R649). A non-Normal campaign clear
            // skips the board submit but still shows a local "RUN COMPLETE" note.
            // R703: a duo clear submits to no board at all — two simultaneous
            // guns + touch-revive aren't comparable to solo/tag runs (same
            // precedent as duo endless, R701). The daily streak above still
            // advances: it's a personal completion streak, not a board. Tag
            // co-op stays ranked — one fighter at a time is board-equivalent.
            const isDuoRun = this.coopMode && this.duoMode;
            if (isDuoRun) {
                this._pushUnlockToast('RUN COMPLETE', 'DUO — NOT RANKED');
            } else if (isDaily || isNormalDifficulty) {
                this._postRun({
                    runId: this.runId,
                    name: leaderboard.name || 'AAA',
                    mode: isDaily ? 'daily' : 'any',
                    score: this.player?.score || 0,
                    timeFrames: this.totalTime,
                    stagesCleared: stages,
                    checkpoints: this.runCheckpoints,
                    dailyKey: isDaily ? this.dailyChallenge.day : undefined,
                }, (r) => {
                    if (r.ok && r.verified) {
                        // R694: show where the run landed on its board.
                        const where = r.rank ? 'RANK #' + r.rank + ' OF ' + r.total : null;
                        this._pushUnlockToast(isDaily ? 'DAILY SUBMITTED' : 'SCORE SUBMITTED',
                            where || (isDaily ? "TODAY'S BOARD UPDATED" : 'LEADERBOARD UPDATED'));
                    } else if (r.ok) {
                        this._pushUnlockToast(isDaily ? 'DAILY SUBMITTED' : 'SCORE SUBMITTED', 'PENDING VERIFICATION');
                    }
                });
            } else {
                // R649: deliberate Easy/Hard campaign clear — acknowledge it
                // locally without polluting the comparable Any% board.
                this._pushUnlockToast('RUN COMPLETE',
                    this._runDifficulty.toUpperCase() + ' — NOT RANKED');
            }
            // A clean Any% clear ALSO enters this week's rolling board. Daily
            // runs are excluded — their modifiers make the score non-comparable.
            // Non-Normal difficulty is excluded too (R649), duo too (R703).
            // Distinct run id ('-w' suffix) so it doesn't collide with the
            // Any% row on upsert.
            if (!isDaily && isNormalDifficulty && !isDuoRun) {
                this._postRun({
                    runId: this.runId + '-w',
                    name: leaderboard.name || 'AAA',
                    mode: 'weekly', quiet: true,
                    score: this.player?.score || 0,
                    timeFrames: this.totalTime,
                    stagesCleared: stages,
                    checkpoints: this.runCheckpoints,
                    dailyKey: dailyChallenge.weeklyKey(),
                }, (r) => {
                    // R694: weekly rank rides in as a second queued toast after
                    // the Any% one. Rank-only (fresh board each week — this is
                    // the rank players actually have a shot at).
                    if (r.ok && r.verified && r.rank) {
                        this._pushUnlockToast('WEEKLY BOARD',
                            'RANK #' + r.rank + ' OF ' + r.total);
                    }
                });
            }
        }
        // The painting has the screen to itself first. A press brings the results.
        if (this._endingAlone()) {
            if (this.storyTimer > 30 && ['shoot', 'jump', 'start', 'grenade'].some(a => input.isPressed(a))) this.storyTimer = ENDING_ALONE;
            return;
        }
        // GRENADE (V / gamepad Y) downloads a shareable run-summary PNG.
        // Handled before the advance gate so it doesn't also skip to epilogue.
        if (input.isPressed('grenade')) {
            const ok = downloadShareCard(this._runShareStats());
            audio.sfx(ok ? 'menu' : 'comboBreak');
            this._pushUnlockToast('SHARE CARD SAVED', 'CHECK YOUR DOWNLOADS');
            return;
        }
        // R191: first input after the result screen advances to the epilogue
        // cinematic (Clippy's redemption arc). Second input from the epilogue
        // returns to title via _restartRun. Skippable via `start` for replay
        // runs — long-time players don't need to re-watch the four scenes.
        if (this.storyTimer > ENDING_ALONE + 20 && (input.isPressed('shoot') || input.isPressed('jump'))) {
            if (input.isPressed('start')) {
                this._leaveEnding();
                return;
            }
            this.scene = SCENE.EPILOGUE;
            this.epilogueIndex = 0;
            this.storyTimer = 0;
        }
    }

    _endingAlone() { return this.scene === SCENE.GAME_COMPLETE && this.storyTimer < ENDING_ALONE; }

    // R191: post-game Clippy redemption arc. Four painted scenes:
    //   0. laughingstock — alone in the alley with WORST SOFTWARE EVER paper
    //   1. memes — wall of deep-fried Clippy memes
    //   2. comeback — 2026 Gen-Z bedroom, Clippy plush on the bed
    //   3. mac_siri — Clippy at a MacBook, Siri waveform glowing, wondering
    //      if Siri is the next to be canned
    // Typewriter line per scene, advance on X/jump after the line reveals.
    // Final advance routes back to title.
    _epilogueBeats() {
        if (this.hero === 'bonzi') return BONZI.epilogue;
        return [
            {
                key: 'epi_laughingstock',
                line: 'AT FIRST EVERYONE LAUGHED.',
                sub: '"WORST SOFTWARE EVER."'
            },
            {
                key: 'epi_memes',
                line: 'THEN HE BECAME A JOKE.',
                sub: 'THE INTERNET FOUND HIM HILARIOUS.'
            },
            {
                key: 'epi_comeback',
                line: 'AND THEN — 2026.',
                sub: 'THE KIDS LOVED HIM.'
            },
            {
                key: 'epi_mac_siri',
                line: 'CLIPPY BOUGHT A MAC.',
                sub: 'HE WONDERS WHO IS NEXT.'
            },
        ];
    }
    _tickEpilogue() {
        this.storyTimer++;
        const beats = this._epilogueBeats();
        const beat = beats[this.epilogueIndex];
        if (!beat) {
            // R511: past the last epilogue scene — roll credits before
            // dropping back to title. Gives the painted art and the run
            // a proper "the end" moment instead of a hard cut.
            this.scene = SCENE.CREDITS;
            this.storyTimer = 0;
            return;
        }
        const advance = input.isPressed('shoot') || input.isPressed('jump') || input.isPressed('start');
        if (advance) {
            const totalChars = beat.line.length + beat.sub.length;
            const shown = Math.floor(this.storyTimer * 6);
            if (shown < totalChars) {
                // First press snaps the typewriter to full reveal
                this.storyTimer = Math.ceil(totalChars / 6) + 1;
                audio.sfx('select');
                return;
            }
            audio.sfx('select');
            this.epilogueIndex++;
            this.storyTimer = 0;
        }
    }
    _drawEpilogue() {
        const ctx = this.ctx;
        const beats = this._epilogueBeats();
        const beat = beats[this.epilogueIndex];
        if (!beat) {
            ctx.fillStyle = '#000';
            ctx.fillRect(0, 0, GAME.W, GAME.H);
            return;
        }
        // Paint the scene fullscreen
        if (sprites.has(beat.key)) {
            const img = sprites.images.get(beat.key);
            const scale = Math.max(GAME.W / img.width, GAME.H / img.height);
            const dw = img.width * scale;
            const dh = img.height * scale;
            ctx.imageSmoothingEnabled = true;
            ctx.drawImage(img, (GAME.W - dw) / 2, (GAME.H - dh) / 2, dw, dh);
            ctx.imageSmoothingEnabled = false;
        } else {
            ctx.fillStyle = '#0a0410';
            ctx.fillRect(0, 0, GAME.W, GAME.H);
        }
        // Dim the bottom third for text legibility
        ctx.fillStyle = 'rgba(0,0,0,0.62)';
        ctx.fillRect(0, GAME.H - 56, GAME.W, 56);
        // Typewriter reveal — 6 chars per frame
        const shown = Math.floor(this.storyTimer * 6);
        const lineChars = Math.min(beat.line.length, shown);
        const subChars  = Math.max(0, Math.min(beat.sub.length, shown - beat.line.length));
        drawTextOutlined(ctx, beat.line.slice(0, lineChars), GAME.W / 2, GAME.H - 44, '#ffe070', '#1a0a14', 1, 'center');
        drawText(ctx, beat.sub.slice(0, subChars), GAME.W / 2, GAME.H - 28, '#c0a0d0', 1, 'center');
        // "X" prompt blinks once the line finishes
        if (lineChars === beat.line.length && subChars === beat.sub.length) {
            if (this.storyTimer % 60 < 40) {
                drawText(ctx, GO(), GAME.W / 2, GAME.H - 12, '#fff', 1, 'center');
            }
        }
    }

    // R511: scrolling credits — bottom-to-top crawl that runs after the
    // 4-beat epilogue. Keeps the painted MAC scene visible behind a 45%
    // dim so the crawl reads while still feeling like part of the ending.
    // Skippable: any input fast-forwards by 10x; second press jumps to title.
    _creditsLines() {
        const path = this._runRank ? this._runRank.letter : '?';
        return [
            { t: 'CLIPPY: FIRST BLOOD', big: true },
            { t: '' },
            { t: 'OFFICE WARFARE LTD' },
            { t: '' },
            { t: 'DIRECTED BY' },
            { t: 'JOHN RIPPY', big: true },
            { t: '' },
            { t: 'CODE & DESIGN' },
            { t: 'JOHN RIPPY' },
            { t: 'CLAUDE OPUS 4.7' },
            { t: '' },
            { t: 'PAINTED ART' },
            { t: 'GPT-IMAGE-2 / LOCAL HOWL' },
            { t: '' },
            { t: 'INSPIRED BY' },
            { t: 'CONTRA  -  DOOM' },
            { t: 'METAL SLUG  -  STREETS OF RAGE' },
            { t: '' },
            { t: 'DEDICATED TO' },
            { t: 'EVERY PIECE OF SOFTWARE' },
            { t: 'THE WORLD LAUGHED AT' },
            { t: '' },
            { t: 'YOUR FINAL RANK: ' + path, big: true },
            { t: '' },
            { t: '' },
            { t: 'THANK YOU FOR PLAYING' },
            { t: '' },
            { t: '' },
            { t: goPrompt('TO RETURN') },
        ];
    }

    _tickCredits() {
        this.storyTimer++;
        // Any input speeds up the crawl. Second press once the last line
        // has cleared the screen jumps directly to title.
        if (input.isPressed('shoot') || input.isPressed('jump') || input.isPressed('start')) {
            if (this._creditsSkipped) {
                this._creditsSkipped = false;
                this._leaveEnding();
                return;
            }
            this._creditsSkipped = true;
            audio.sfx('select');
        }
        // Auto-return after the crawl has fully scrolled past
        const lines = this._creditsLines();
        const lineH = 14;
        const speed = this._creditsSkipped ? 4 : 0.6;
        const totalScroll = lines.length * lineH + GAME.H + 32;
        if (this.storyTimer * speed > totalScroll) this._leaveEnding();
    }

    // The run is over. As long as there are stages the player has never started, the
    // last screen says that they are open, what they are and where.
    _leaveEnding() {
        this._creditsSkipped = false;       // or the next credits would race from the start
        const more = this._newStages().length > 0;
        if (more) this._postGameNews = false;      // the title need not say it again
        this._restartRun();
        if (!more) return;
        this.postGameIndex = 0;
        this.scene = SCENE.POST_GAME;
    }
    _tickPostGame() {
        audio.playTrack('title');
        if (input.isPressed('up') || input.isPressed('down')) { this.postGameIndex ^= 1; audio.sfx('select'); }
        if (input.isPressed('pause') && !input.isPressed('start')) { this.scene = SCENE.TITLE; audio.sfx('select'); return; }
        if (!['shoot', 'jump', 'start'].some(a => input.isPressed(a))) return;
        audio.sfx('menu');
        if (this.postGameIndex) this.scene = SCENE.TITLE;
        else this._openStageSelect(this._postGamePick);
        this._postGamePick = undefined;
    }
    _drawPostGame() {
        const ctx = this.ctx, fresh = this._newStages(), n = fresh.length;
        ctx.fillStyle = '#0a0410';
        ctx.fillRect(0, 0, GAME.W, GAME.H);
        drawTextOutlined(ctx, 'THE LIST IS DONE', GAME.W / 2, 8, '#ffe070', '#a82020', 1, 'center');
        drawText(ctx, n === 1 ? 'BUT ONE MORE STAGE IS OPEN NOW' : `BUT ${n} MORE STAGES ARE OPEN NOW`, GAME.W / 2, 20, '#fff', 1, 'center');
        const { w, h } = STAGE_TILE, rows = Math.ceil(n / 4);
        fresh.forEach((stage, i) => {
            const row = Math.floor(i / 4), inRow = Math.min(4, n - row * 4);
            const x = Math.round((GAME.W - inRow * (w + 4) + 4) / 2) + (i % 4) * (w + 4), y = (rows > 1 ? 32 : 58) + row * (h + 4);
            this._drawStageTile(stage, x, y);
            this._menuTarget(SCENE.POST_GAME, x, y, w, h, () => { this.postGameIndex = 0; this._postGamePick = stage; });
        });
        if (fresh.includes(22)) drawText(ctx, 'P5, P6 AND P7 ARE THE TRUE FINAL.', GAME.W / 2, 143, '#ff90c8', 1, 'center');
        drawText(ctx, 'AND IN THE MENU: BOSS RUSH, TIME TRIAL,', GAME.W / 2, 156, '#c0a0d0', 1, 'center');
        drawText(ctx, 'ENDLESS AND THE DAILY CHALLENGE', GAME.W / 2, 165, '#c0a0d0', 1, 'center');
        ['TO STAGE SELECT', 'TO THE TITLE'].forEach((label, i) => {
            const y = 181 + i * 15, on = i === (this.postGameIndex || 0);
            ctx.fillStyle = on ? '#812638' : '#1a0a14';
            ctx.fillRect(58, y - 3, GAME.W - 116, 13);
            if (on) drawText(ctx, '>', 64, y, '#ffe070', 1, 'left');
            drawText(ctx, label, GAME.W / 2, y, on ? '#fff' : '#c0a0d0', 1, 'center');
            this._menuTarget(SCENE.POST_GAME, 58, y - 3, GAME.W - 116, 13, () => { this.postGameIndex = i; this._postGamePick = undefined; });
        });
        drawText(ctx, menuPrompt({ compact: true }), GAME.W / 2, GAME.H - 9, '#a390aa', 1, 'center');
    }

    _drawCredits() {
        const ctx = this.ctx;
        // Keep last epilogue scene as the backdrop, heavily dimmed
        const last = this._epilogueBeats().at(-1).key;
        if (sprites.has(last)) {
            const img = sprites.images.get(last);
            const scale = Math.max(GAME.W / img.width, GAME.H / img.height);
            const dw = img.width * scale;
            const dh = img.height * scale;
            ctx.imageSmoothingEnabled = true;
            ctx.drawImage(img, (GAME.W - dw) / 2, (GAME.H - dh) / 2, dw, dh);
            ctx.imageSmoothingEnabled = false;
        } else {
            ctx.fillStyle = '#0a0410';
            ctx.fillRect(0, 0, GAME.W, GAME.H);
        }
        ctx.fillStyle = 'rgba(8, 4, 14, 0.78)';
        ctx.fillRect(0, 0, GAME.W, GAME.H);

        // Scroll lines bottom-to-top
        const lines = this._creditsLines();
        const lineH = 14;
        const speed = this._creditsSkipped ? 4 : 0.6;
        const offset = this.storyTimer * speed;
        const startY = GAME.H + 8 - offset;
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            const ly = startY + i * lineH;
            // Cull off-screen lines so we don't draw 30 strings per frame
            if (ly < -8 || ly > GAME.H + 8) continue;
            if (!line.t) continue;
            if (line.big) {
                drawTextOutlined(ctx, line.t, GAME.W / 2, ly, '#ffe070', '#1a0a14', 1, 'center');
            } else {
                drawText(ctx, line.t, GAME.W / 2, ly, '#c0a0d0', 1, 'center');
            }
        }

        // Footer hint, on a dark strip that the lines rise out of
        ctx.fillStyle = 'rgba(8, 4, 14, 0.6)';
        ctx.fillRect(0, GAME.H - 20, GAME.W, 6);
        ctx.fillStyle = 'rgba(8, 4, 14, 0.94)';
        ctx.fillRect(0, GAME.H - 14, GAME.W, 14);
        if (this.storyTimer % 60 < 40) {
            drawText(ctx, goPrompt(!this._creditsSkipped ? 'TO SKIP' : this._newStages().length ? 'TO CONTINUE' : 'FOR TITLE'),
                     GAME.W / 2, GAME.H - 10, DIM, 1, 'center');
        }
    }

    // Three endings keyed off the player's run: PERFECT (mastery), VENGEANCE (default),
    // MERCIFUL (low-kill / pacifist-leaning playthrough). Each gets unique tint + text.
    _endingPath() {
        const noDeath = this.totalDeaths === 0;
        const noDmgStages = this.runStats.noDamageStages || 0;
        // Perfect: 8 stages without dying + at least 5 no-damage clears
        if (noDeath && noDmgStages >= 5) return 'PERFECT';
        // Merciful: ran past nearly everyone. Bosses do not count, nor do the
        // special stages, which cannot be finished without killing: counting
        // them put this ending out of reach.
        const { kills = 0, bossKills = 0 } = this.player;
        if (kills - bossKills - (this.runStats.engineKills || 0) < 12) return 'MERCIFUL';
        return 'VENGEANCE';
    }

    // Snapshot of the finished run for the share card. Mirrors the title +
    // Compare this campaign clear to the persisted personal bests and write
    // back any improvement. Returns { score, time, rank } booleans flagging
    // which records were beaten this run, for the game-complete overlay.
    // Warped (stage-select) runs don't qualify — they aren't full campaigns.
    _evalCampaignPB() {
        const flags = { score: false, time: false, rank: false };
        // Daily Challenge runs carry modifiers (double damage, one life, etc.)
        // so their score/time/rank aren't comparable to a clean any% run — they
        // must never write the campaign PB store or flash a campaign PB banner.
        if (this._runWarped || this.dailyMode) return flags;
        const s = achievements.stats;
        const score = this.player?.score || 0;
        const time = this.totalTime || 0;
        const letter = this._runRank?.letter || 'D';
        // bestScore is bumped mid-run by the stage-clear roll-up, so compare
        // against the snapshot taken when this run started. A strict beat of
        // the pre-run high score counts as a new score record.
        const preBest = this._preRunBestScore ?? s.bestScore;
        if (score > 0 && score > preBest) flags.score = true;
        const best = this._bestKey('CampaignTime'), rank = this._bestKey('CampaignRank');
        if (time > 0 && (!s[best] || time < s[best])) {
            s[best] = time;
            flags.time = true;
        }
        const order = { D: 0, C: 1, B: 2, A: 3, S: 4 };
        const prevRank = order[s[rank]] ?? -1;
        if ((order[letter] ?? 0) > prevRank) {
            s[rank] = letter;
            flags.rank = true;
        }
        if (flags.time || flags.rank) achievements._save();
        return flags;
    }

    // What the ending says, on the screen and on the share card. P7 is the true final.
    _endingWords() {
        if (this.currentStage === 22) return { title: 'SYSTEM SHUT DOWN', subtitle: 'NO MORE GATES. NO MORE UPDATES.', accent: '#7af0ff' };
        return {
            PERFECT:   { title: 'PERFECT REVENGE',     subtitle: 'EVERY NAME. EVERY SHOT TRUE.', accent: '#ffe070' },
            MERCIFUL:  { title: 'NO MORE BLOOD',       subtitle: 'YOU SPARED WHAT YOU COULD.',   accent: '#7af0bf' },
        }[this._endingPath()] || { title: 'MISSION COMPLETE', subtitle: 'THE LIST IS FINISHED.', accent: '#ff5050' };
    }

    // accent palette used by _drawGameComplete so the card matches the screen.
    _runShareStats() {
        const path = this._endingPath(), t = this._endingWords();
        const min = Math.floor(this.totalTime / 3600);
        const sec = Math.floor((this.totalTime / 60) % 60);
        const p = this.player || {};
        return {
            rank: this._runRank ? this._runRank.letter : '?',
            title: t.title,
            accent: t.accent,
            path,
            time: String(min).padStart(2, '0') + ':' + String(sec).padStart(2, '0'),
            score: p.score || 0,
            kills: p.kills || 0,
            maxCombo: p.maxCombo || 0,
            deaths: this.totalDeaths || 0,
            name: leaderboard.name || null,
            hero: this.hero,
            newBest: !!(this._runPB && (this._runPB.score || this._runPB.time || this._runPB.rank)),
        };
    }

    _drawGameComplete() {
        const ctx = this.ctx;
        // Guard: if _restartRun clears this.player but the scene is briefly
        // still gameComplete, skip rendering rather than throwing on
        // this.player.kills below. The next frame will switch to TITLE.
        if (!this.player) return;
        const path = this._endingPath(), ep = this._endingWords();

        // The painted ending, from its top edge down and as it was painted: he
        // stands in the upper half, the results come up below his feet.
        const painting = this.hero === 'bonzi' ? 'ending_bonzi' : 'ending', img = sprites.images.get(painting);
        if (img) ctx.drawImage(sprites.fitted(painting, GAME.W, img.height * GAME.W / img.width), 0, 0);
        else {
            ctx.fillStyle = '#000';
            ctx.fillRect(0, 0, GAME.W, GAME.H);
        }
        drawTextOutlined(ctx, ep.title, GAME.W / 2, 6, ep.accent, '#1a0a14', 2, 'center');

        // Run rank — composite of deaths, no-damage clears, max combo, time vs
        // 12-min speedrun target. Cached so the letter is stable across frames.
        if (this._runRank == null) {
            const deaths = this.totalDeaths || 0;
            const noDmg = this.runStats.noDamageStages || 0;
            const mxCombo = this.player.maxCombo || 0;
            const target = 12 * 60 * 60; // 12 min in frames
            // Smoothed curve so a 3-death clear lands as a C, not a D.
            const deathScore = deaths === 0 ? 1 : deaths <= 2 ? 0.85 : deaths <= 5 ? 0.60 : 0.30;
            const noDmgScore = Math.min(1, noDmg / 2);          // 2+ clears = full
            const comboScore = Math.min(1, mxCombo / 15);       // 15-streak = full
            const timeScore = Math.max(0.1, Math.min(1, target / Math.max(target, this.totalTime)));
            const composite = deathScore * 0.4 + noDmgScore * 0.2 + comboScore * 0.2 + timeScore * 0.2;
            const letter = composite >= 0.92 ? 'S'
                         : composite >= 0.78 ? 'A'
                         : composite >= 0.62 ? 'B'
                         : composite >= 0.45 ? 'C' : 'D';
            this._runRank = { letter, composite };
            // Personal-record check — runs once (gated by _runRank == null),
            // only on a clean non-warped campaign clear. Compares this run to
            // the persisted campaign bests and writes back any improvement.
            // Skip warped/stage-select runs so partial campaigns can't set PBs.
            this._runPB = this._evalCampaignPB();
        }
        const up = Math.min(1, (this.storyTimer - ENDING_ALONE) / 24);
        if (up < 0) return;
        ctx.globalAlpha = up;
        if (!this._endingShade) {
            this._endingShade = ctx.createLinearGradient(0, 112, 0, 142);
            this._endingShade.addColorStop(0, 'rgba(8,4,14,0)');
            this._endingShade.addColorStop(1, 'rgba(8,4,14,0.84)');
        }
        ctx.fillStyle = this._endingShade;
        ctx.fillRect(0, 112, GAME.W, GAME.H - 112);
        drawTextOutlined(ctx, ep.subtitle, GAME.W / 2, 135, '#e8d4f4', '#1a0a14', 1, 'center');

        const min = Math.floor(this.totalTime / 3600);
        const sec = Math.floor((this.totalTime / 60) % 60);
        const p = this.player;
        drawText(ctx, 'TIME      ' + String(min).padStart(2,'0') + ':' + String(sec).padStart(2,'0'), 60, 147, '#fff', 1);
        drawText(ctx, 'SCORE     ' + (p.score || 0), 60, 156, '#ffe070', 1);
        drawText(ctx, 'KILLS     ' + (p.kills || 0), 60, 165, '#fff', 1);
        drawText(ctx, 'MAX COMBO ' + (p.maxCombo || 0), 60, 174, '#fff', 1);
        drawText(ctx, 'DEATHS    ' + this.totalDeaths, 60, 183, this.totalDeaths === 0 ? '#50ff70' : '#fff', 1);
        // Big rank letter beside the stats, scale=3 outlined
        const rankCol = this._runRank.letter === 'S' ? '#ffe070'
                      : this._runRank.letter === 'A' ? '#a0ff70'
                      : this._runRank.letter === 'B' ? '#80c0ff'
                      : this._runRank.letter === 'C' ? '#c0a0d0' : '#806080';
        drawTextOutlined(ctx, this._runRank.letter, GAME.W - 58, 150, rankCol, '#0a0410', 3, 'center');
        drawText(ctx, 'RANK', GAME.W - 58, 178, '#c0a0d0', 1, 'center');

        // R616: Bonzi ending cameo — once co-op is unlocked (Bonzi defeated), the
        // partner climbs in from the bottom-left and bobs.
        const partner = achievements.stats.bonziDefeated && this.storyTimer > ENDING_ALONE + 40
            && sprites.images.get(this.hero === 'bonzi' ? 'r720_clippy_idle' : 'r720_bonzi_idle');
        if (partner) {
            const k = Math.min(1, (this.storyTimer - ENDING_ALONE - 40) / 45);
            const bob = k >= 1 ? Math.round(Math.sin(this.storyTimer * 0.12)) : 0;
            ctx.drawImage(partner, 5, Math.round(GAME.H - 4 - partner.height + (1 - k) * 46) + bob);
        }

        // One line under the results. What there is to say takes turns on it: these
        // used to be printed over each other. A notice (score sent, card saved) goes
        // first while it is up.
        const said = [];
        const pb = this._runPB, ds = this._dailyStreakResult;
        if (this.dailyMode && ds) {
            // R615: Daily Challenge clears show the streak instead of a campaign PB.
            said.push(['DAILY STREAK ' + ds.streak + (ds.streak === 1 ? ' DAY' : ' DAYS') + (ds.isRecord ? ' - NEW RECORD' : ''), '#ffb060']);
        } else if (pb && (pb.score || pb.time || pb.rank)) {
            said.push(['NEW BEST: ' + ['rank', 'score', 'time'].filter(k => pb[k]).join('  '), '#ffe070']);
        }
        said.push(['"LOOKS LIKE YOU WON!"', '#fff'], ['PATH: ' + path, ep.accent]);
        if (partner) said.push(['"NICE WORK, PARTNER."', '#d0a8ff']);
        const notice = this._unlockToasts?.[0], news = notice && notice.title + ': ' + notice.subtitle;
        const [line, color] = notice ? [news.length <= 42 ? news : notice.age % 120 < 60 ? notice.title : notice.subtitle, '#a0ff70']
            : said[Math.floor((this.storyTimer - ENDING_ALONE) / 120) % said.length];
        drawTextOutlined(ctx, line, GAME.W / 2, 196, color, '#0a0410', 1, 'center');

        if (this.storyTimer % 60 < 40) {
            drawText(ctx, input.activeDevice === 'touch' ? 'TAP TO CONTINUE' : promptKey('shoot') + ' CONTINUE', GAME.W / 2, GAME.H - 17, '#fff', 1, 'center');
        }
        drawText(ctx, input.activeDevice === 'touch' ? 'TAP HERE TO SAVE A SHARE CARD' : promptKey('grenade') + ' SAVE SHARE CARD', GAME.W / 2, GAME.H - 8, '#80d0ff', 1, 'center');
        this._menuTarget(SCENE.GAME_COMPLETE, 30, GAME.H - 11, GAME.W - 60, 11, null, 'grenade');
        ctx.globalAlpha = 1;
    }

    _restartRun() {
        this.bonziSightings.reset();
        this.weaponGuidance.clear();
        if (this.bossPractice.active) this.bossPractice.leave('title');
        this.enemies?.defeats.clear();
        particles.clearProjectileImpacts?.();
        // R277: cut any in-flight music immediately so the title screen
        // doesn't overlap with leftover gameplay audio during the fade.
        audio.stopTrack();
        audio.setMusicIntensity?.('normal');
        // Per-run state that must NOT carry over to the next run, otherwise
        // achievements (e.g. "BEAT GAME UNDER 12 MINUTES") get false-positives
        // and medal grants become sticky from prior runs.
        this.totalTime = 0;
        this.totalDeaths = 0;
        this.runId = null;
        this.runCheckpoints = [];
        this._runWarped = false;
        this._runDifficulty = null;
        this._leaderboardSubmitted = false;
        this.runStats = { stagesCleared: new Set(), noDamageStages: 0, maxCombo: 0, weaponDamage: {}, bulletTimeUses: 0, enemiesLost: 0, grenadeUses: 0, grenadeKills: 0 };
        this.stageStats = { kills: 0, deaths: 0, damageTaken: 0, secrets: 0, weaponDamage: {}, shotsFired: 0 };
        this._bossEntrance = null;
        this._bossIntro = null;
        this._clearScheduled = false;
        this._stageCredited = false;   // R706: per-stage roll-up guard
        this._clearBursts = [];
        this.slowMoFrames = 0;
        this._bossKillBeatFired = false;
        this.bossSpawned = false;
        this.miniBossSpawned = false;
        this.boss = null;
        this.player = null;
        // The co-op half of the run ends with it. Left behind, the next game
        // opened on the last one's partner, points and empty pool of lives.
        this.players = [null, null];
        this.activePlayerIdx = 0;
        this.sharedLives = this.coopMode ? 6 : 3;
        this._poolAside = null;
        this.tagCooldownT = 0;
        this._swapAnimT = 0;
        this._swapAnimPhase = null;
        this._swapOutPlayer = null;
        this._pendingBananaBarrage = null;
        this._stageClearTallyDone = false;
        this._runRank = null;
        this._runPB = null;
        this._dailyStreakResult = null;
        this._preRunBestScore = null;
        this.gameOverCountdown = null;
        this._pendingStage = null;
        this._goEmbers = null;
        this.scene = SCENE.TITLE;
        if (this._postGameNews) {
            this._postGameNews = false;
            this._pushUnlockToast('POST-GAME UNLOCKED', 'BOSS RUSH, TIME TRIAL AND MORE');
        }
        // Training-mode flag clears with the run so the next stage 1 start
        // doesn't inherit god mode.
        this.trainingMode = false;
        this._trainingBanners = null;
        this._trainingRespawn = null;
        // Post-game mode flags clear too — otherwise the next normal stage
        // would inherit boss-rush / time-trial routing.
        this.bossRushMode = false;
        this.timeTrialMode = false;
        this.endlessMode = false;
        this._endless = null;
        this.dailyMode = false;
        this.dailyChallenge = null;
        this._modeNewBest = false;
        // R610: relics are a per-run roguelite stack — wiped when the run ends.
        this.runRelics = [];
        this._relicOffer = null;
        // R613: drop any dangling Endless relic-draft return flag.
        this._relicReturnEndless = false;
        // Ghost replay: drop any in-flight recording and clear per-run flags so
        // a quit mid-stage doesn't persist a partial path or leak playback into
        // the next run.
        ghost.abortRecording();
        ghost.stopPlayback();
        this._ghostActive = false;
        this._ghostNewBest = false;
        this._ghostStage = null;
        // Defensive: gauntlet queue normally clears in _startStage, but
        // quit-from-pause skips that path. Drop it here so the queue can't
        // bleed into a future BOSS RUSH session.
        this._gauntletQueue = null;
        // R565: also null non-platformer engines. Quitting from a Doom/FPS/
        // beat/turret stage and starting a new run could leave the stale
        // engine instance reachable via *.data fallback chains, polluting
        // achievement updates, next-stage routing, etc. Pair with the
        // R564c _startStage-side cleanup so both entry paths are safe.
        this._fpsArena = null;     this._fpsMode = false;     this._fpsPendingPlay = false;
        this._beatEmUp = null;     this._beatMode = false;    this._beatPendingPlay = false;
        this._doomEngine = null;   this._doomMode = false;    this._doomPendingPlay = false;
        this._turretArena = null;  this._turretMode = false;  this._turretPendingPlay = false;
    }

    _fadeTo(scene) {
        if (this.transition !== 0) return;
        this.transitionTarget = scene;
        this.transition = 30;
    }
}
