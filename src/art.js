// Which pictures each part of the game needs, and when to fetch them.
//
// The game used to download every picture before the title appeared: 67 MB, ending
// included. Now the title waits for its own painting, a stage waits for its own
// set behind the stage card, and the next stage is fetched during this one.
//
// These lists only decide WHEN something loads. Any other known picture starts
// downloading the first time the game looks it up (SpriteSet._miss), so a gap
// here costs a moment of pop-in, never missing art.
import {
    sprites, CLIPPY_MANIFEST, ENEMY_MANIFEST, WEAPON_MANIFEST, PROJECTILE_MANIFEST,
    BONZI_MANIFEST, SCENE_MANIFEST, BG_MANIFEST,
} from './sprites.js';

// Later manifests win when two use the same name, so the order matters.
export function registerArt() {
    for (const m of [CLIPPY_MANIFEST, ENEMY_MANIFEST, WEAPON_MANIFEST, PROJECTILE_MANIFEST, BONZI_MANIFEST]) {
        sprites.register(m, 'assets/sprites');
    }
    sprites.register(SCENE_MANIFEST, 'assets/scenes');
    sprites.register(BG_MANIFEST, 'assets/bg');
}

const memo = new Map();
function matching(pattern) {
    if (!memo.has(pattern)) {
        const re = new RegExp(`^(?:${pattern})$`);
        memo.set(pattern, sprites.names.filter((n) => re.test(n)));
    }
    return memo.get(pattern);
}
const known = (names) => names.filter((n) => sprites._files.has(n));

export const TITLE_ART = ['title_bg'];
export const STORY_ART = ['story_fired', 'story_home', 'story_bomb', 'story_boardroom', 'story_hill', 'story_tower', 'story_list'];
export const ENDING_ART = ['ending', 'clippy_victory', 'bonzi_idle', 'epi_laughingstock', 'epi_memes', 'epi_comeback', 'epi_mac_siri'];

// Clippy, his guns, effects, pickups and the cracked-face HUD, plus the few
// poses Bonzi needs for his cameo. Every platform stage uses all of it.
const shared = () => [
    ...matching('r72[025]_clippy_.*|r720_weapon_mg|weapon_.*|chainsaw_attack_.*|idle'),
    ...matching('r720_bonzi_(?:idle|jump_rise|jump_fall|walk_[123])'),
    ...matching('proj_.*|fx_.*|ambient_explosion_.*|pickup_.*|tile_(?:crate|ladder|spike|exit)'),
    ...matching('doom_face_(?:hurt2|hurt3|rage)'),
];
const bonzi = () => matching('r72[025]_bonzi_.*|r720_weapon_banana|banana_.*|popup_.*|scream_ring.*|tear_.*|gaze_reticule|bonzi_.*');

const ENEMY_EXTRAS = {
    mortar: '|r725_mortar.*|r725_hazard.*',
    sapper: '|r725_mine.*|r725_punt.*|r725_hazard.*',
};
function enemy(name) {
    const own = matching(`${name}(?:_(?:walk|attack|hurt|cool|fire|cast|dive|lower|down))?|defeat_${name}_\\d${ENEMY_EXTRAS[name] || ''}`);
    return name === 'summoner' ? [...own, ...enemy('folder')] : own;   // it summons folders
}

const BOSS_EXTRAS = {
    SPINDLER: '|r723_spindler_.*|r724_(?:syringe|vial)_.*',
    BONZI: '|boss_bonzi_.*|r723_bonzi_.*|r724_(?:banana|popup|scream)_.*',
    JOBS: '|enemy_jobs',
};
const boss = (kind) => matching(`boss_${kind}(?:_(?:fire|hurt|death|windup|recover))?${BOSS_EXTRAS[kind] || ''}`);

const theme = (t) => known([`bg_${t}`, `bg_${t}_dark`, `ground_${t}`, `plat_${t}`, `cover_${t}`]);
const fire = () => matching('ambient_fire_.*');
const dying = () => matching('clippy_dying_.*');
const doom = () => matching('doom_(?:wall|clone|weapon|key|pickup|face)_.*|doom_clone|r724_doom_.*|r725_doom_clone.*|doom_health|doom_ammo|idle');
const GRUNTS = ['stapler', 'folder', 'cabinet', 'holepunch'];
const RUSH = ['COPIER_3000', 'SHREDDER', 'CTRL_ALT_DEL', 'SPINDLER', 'BALLMER', 'GATES', 'CLIPPY_2'];

const platform = (t, grunts, bosses, ...extra) => [
    ...shared(), ...theme(t), ...grunts.flatMap(enemy), ...bosses.flatMap(boss), ...extra.flat(),
];
const corridor = (rooms, name, ...extra) => [
    ...known(rooms), ...matching(`${name}_(?:turret|grunt|shield)|clippy_back_.*|barrier_.*|doom_face_(?:hurt2|hurt3|rage)|idle|run_1`), ...extra.flat(),
];
const brawl = (rooms, extra) => [
    ...known(rooms), ...matching(`(?:scavenger|drone)(?:_\\d)?|helicopter|idle|run_[1-4]|jump|doom_face_(?:hurt2|hurt3|rage)|${extra}`),
];

// What a stage must have before it starts...
const STAGE = {
    1: () => platform('jungle', [...GRUNTS, 'sapper', 'dive_bomber'], ['COPIER_3000'], fire()),
    2: () => platform('breakroom', GRUNTS, ['SHREDDER'], dying()),
    3: () => platform('serverroom', [...GRUNTS, 'shielder', 'dive_bomber'], ['CTRL_ALT_DEL'], dying()),
    4: () => platform('sewer', GRUNTS, ['SPINDLER'], ['bg_sewer_lab']),
    5: () => platform('boardroom', [...GRUNTS, 'shielder'], ['BALLMER'], ['tile_door']),
    6: () => corridor(['bg_office', 'bg_office_exec_floor', 'bg_microsoft_hq', 'bg_boardroom'], 'office', matching('floppy_.*')),
    7: () => brawl(['bg_boardroom', 'bg_boardroom_dark'], 'boss_ballmer_fps'),
    8: () => platform('keynote', GRUNTS, ['GATES']),
    9: () => corridor(['bg_keynote_corridor', 'bg_keynote_corridor_dark', 'bg_keynote_backstage', 'bg_keynote'], 'keynote', matching('floppy_.*')),
    10: () => platform('keynote', [], ['GATES']),
    11: () => platform('founder', [...GRUNTS, 'summoner', 'dive_bomber', 'turret'], ['CLIPPY_2'], fire(), dying()),
    12: () => platform('serverroom', ['stapler'], RUSH),
    13: () => platform('cloud', ['holepunch', 'folder', 'summoner', 'dive_bomber', 'mortar'], ['ALGORITHM'], ['tile_lift', 'tile_lift_rail']),
    14: () => platform('serverroom', ['cabinet', 'holepunch'], ['SHREDDER']),
    15: () => platform('jungle', GRUNTS, []),
    16: () => [...doom(), ...matching('doom_floor_carpet|doom_ceiling_office|doom_boss_spindler_wheelchair.*|r725_doom_wheelchair.*')],
    17: () => STAGE[1](),
    18: () => platform('reality', GRUNTS, ['JOBS'], ['tile_door']),
    19: () => corridor(['bg_sewer', 'bg_sewer_lab', 'bg_spindler_core_lab'], 'lab', ['boss_SPINDLER', 'boss_intro_SPINDLER']),
    20: () => brawl(['bg_apocalypse', 'bg_apocalypse_street', 'bg_apocalypse_street_dark'], 'brawler.*'),
    21: () => platform('apocalypse', ['stapler', 'cabinet'], [], ['plat_keynote', 'helicopter'], fire(), dying()),
    22: () => brawl(['bg_apocalypse', 'bg_apocalypse_crater'], 'boss_mecha_gates.*|boss_GATES'),
    23: () => [...doom(), ...matching('doom_floor_concrete|doom_ceiling_sewer|doom_boss_spindler_uzis.*|r725_doom_uzis.*')],
    24: () => platform('serverroom', [], [...RUSH, 'ALGORITHM']),
    25: () => matching('turret_(?:crosshair|crt|arena_bg|mount|base|barrel).*|clippy_back_.*|idle'),
    26: () => platform('boardroom', [], ['BONZI'], ['tile_door']),
    27: () => platform('serverroom', [...GRUNTS, 'dive_bomber', 'shielder', 'summoner'], []),
};

// ...and the boss-room paintings that can arrive while it is being played.
const PLATES = {
    1: ['boss_intro_COPIER_3000', 'bg_arena_copier', 'lair_gate_vine'],
    2: ['boss_intro_SHREDDER', 'bg_arena_shredder', 'lair_gate_server'],
    3: ['boss_intro_CTRL_ALT_DEL', 'bg_arena_cad', 'lair_gate_server'],
    4: ['boss_intro_SPINDLER', 'bg_arena_spindler'],
    5: ['boss_intro_BALLMER', 'bg_arena_boardroom'],
    8: ['boss_intro_GATES', 'bg_arena_keynote'],
    10: ['boss_intro_GATES', 'bg_arena_keynote'],
    11: ['boss_intro_CLIPPY_2', 'bg_arena_founder', 'lair_gate_lava'],
    12: ['boss_intro_CTRL_ALT_DEL', 'lair_gate_server'],
    13: ['boss_intro_ALGORITHM', 'bg_arena_algorithm', 'lair_gate_data'],
    14: ['boss_intro_SHREDDER', 'bg_arena_shredder', 'lair_gate_server'],
    16: ['boss_intro_SPINDLER_WHEELCHAIR'],
    17: ['boss_intro_COPIER_3000', 'bg_arena_copier', 'lair_gate_vine'],
    18: ['boss_intro_JOBS', 'boss_JOBS', 'bg_arena_jobs'],
    23: ['boss_intro_SPINDLER_UZIS'],
    24: ['boss_intro_CTRL_ALT_DEL', 'lair_gate_server'],
    26: ['bonzi_boss_plate', 'story_bonzi_realize', 'story_bonzi_teamup'],
};

// Paintings shown on the way out of a stage.
const EXIT_CARDS = {
    4: ['card_doom_arc_intro'], 5: ['card_ballmer_escapes'], 8: ['card_gates_escapes'],
    14: ['card_recyclebin_2026'], 16: ['card_doom_arc_outro'],
    20: ['card_chopper_horizon'], 21: ['card_chopper_crash'], 22: ['card_mecha_victory'],
};

// Campaign order, with 3B (25) and 4B (23) where they are played.
const NEXT = { 1: 2, 2: 3, 3: 25, 25: 4, 4: 23, 23: 5, 5: 6, 6: 7, 7: 8, 8: 9, 9: 10, 10: 11, 11: 12, 12: 13, 14: 2, 20: 21, 21: 22 };

export const nextStage = (n) => NEXT[n] || null;

export function stageArt(n, { coop = false } = {}) {
    return [...new Set([...(STAGE[n] ? STAGE[n]() : shared()), ...(coop ? bonzi() : [])])];
}

// Worth fetching once stage n is under way: the rest of this stage, then the
// next one. `plan` false (data saver) keeps it to what this stage will show.
export function aheadArt(n, { coop = false, cardFor = () => null, plan = true } = {}) {
    const names = [...(PLATES[n] || []), ...(EXIT_CARDS[n] || [])];
    if (plan) {
        const next = NEXT[n];
        if (next) names.push(cardFor(next), ...stageArt(next, { coop }));
        if (n === 13 || n === 22) names.push(...ENDING_ART);
    }
    return [...new Set(names.filter(Boolean))];
}

// Everything after that to the end of the campaign, nearest first. Small enough to
// fetch in the background, so losing the connection halfway costs no pictures.
export function laterArt(n, opts) {
    const names = [];
    for (let m = NEXT[n], left = 30; m && left--; m = NEXT[m]) names.push(...aheadArt(m, opts));
    return [...new Set(names)];
}

export function practiceArt(entry, arenaBg) {
    return [...new Set([...shared(), ...boss(entry.kind), ...known([arenaBg]), ...stageArt(entry.stage).filter((n) => /^(?:ground|plat|bg)_/.test(n))])];
}
