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
    BONZI_MANIFEST, SCENE_MANIFEST, BG_MANIFEST, loopOf,
} from './sprites.js';
import { BONZI } from './heroes.js';
import { HUD_MANIFEST } from './sprites.js';

// Later manifests win when two use the same name, so the order matters.
export function registerArt() {
    for (const m of [CLIPPY_MANIFEST, ENEMY_MANIFEST, WEAPON_MANIFEST, PROJECTILE_MANIFEST, BONZI_MANIFEST]) {
        sprites.register(m, 'assets/sprites');
    }
    sprites.register(HUD_MANIFEST, 'assets/sprites');
    sprites.register(SCENE_MANIFEST, 'assets/scenes');
    sprites.register(BG_MANIFEST, 'assets/bg');
}

// A picture for every achievement, by id. The screen draws it small, and the
// one-letter icon from achievements.js until it is here.
export const ACHIEVEMENT_ART = {
    first_blood: 'stapler', clear_stage_1: 'boss_COPIER_3000', clear_stage_4: 'boss_intro_SPINDLER', clear_stage_5: 'boss_BALLMER',
    clear_game: 'story_list', no_death_run: 'clippy_victory', no_dmg_stage: 'r722_clippy_backdash_3',
    combo_5: 'fx_explosion_1', combo_10: 'fx_explosion_2', combo_20: 'ambient_explosion_1', combo_30: 'ambient_explosion_2',
    all_weapons: 'clippy_card_SPREAD', speed_run: 'r722_clippy_dash_attack_3', boss_rush: 'boss_CTRL_ALT_DEL',
    secret_room: 'card_recyclebin_2026', second_chance: 'doom_face_bloody_heavy', high_score: 'pickup_key', ghillie: 'cover_jungle',
    silent_strike: 'r725_clippy_pounce_strike', grenadier: 'pickup_grenade', full_set: 'r720_clippy_idle', clear_training: 'folder',
    boss_rush_mode: 'boss_SHREDDER', time_trial: 'dive_bomber', jobs_down: 'boss_JOBS', core_breach: 'lab_core',
    mecha_trilogy: 'boss_mecha_gates_1', helicopter: 'helicopter', mecha_gates: 'boss_intro_MECHA_GATES',
    block_11: 'boss_intro_SPINDLER_UZIS', floor_11: 'boss_intro_SPINDLER_WHEELCHAIR', bfg_secret: 'clippy_card_LASER',
    doom_combo_x4: 'clippy_card_CHAINSAW', spindler_arc: 'doom_boss_spindler_uzis', crtron_down: 'boss_intro_SERVER_TOWER',
    coop_stage_1: 'story_bonzi_teamup', coop_campaign: 'r720_bonzi_idle', coop_sync_hp: 'r725_bonzi_hurt_recoil',
    coop_tag_boss: 'r725_bonzi_pounce_strike', coop_carry: 'r725_bonzi_grapple_pull', coop_perfect: 'r722_bonzi_somersault_2',
    coop_ride_die: 'r722_bonzi_slide_2', coop_bonzi_solo: 'bonzi_portrait', coop_clippy_solo: 'clippy_card_MG',
    coop_ghost: 'r722_bonzi_backdash_3', coop_combo_20: 'r724_banana_impact_2', coop_no_death: 'r720_bonzi_ledge_pullup',
    coop_high_score: 'r720_bonzi_air_fire', duo_stage_1: 'clippy_card_SHOTGUN', duo_campaign: 'r720_bonzi_walk_2',
    duo_revive: 'r725_clippy_grapple_reach', duo_revive_10: 'pickup_life', duo_endless_10: 'r722_bonzi_dash_attack_3',
    new_management: 'bonzi_boss_plate', bonzi_campaign: 'r720_bonzi_air_fire_up', endless_5: 'drone', endless_10: 'scavenger', endless_20: 'brawler',
    relic_first: 'relic_berserker', relic_10: 'relic_juggernaut',
};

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
// Asked for together with the title painting, but the title does not wait for it:
// until the logo is here the name is lettered.
export const LOGO_ART = ['title_logo', 'title_logo_small'];
// The last one is the painting of stage 1, shown right after the story.
export const STORY_ART = ['story_fired', 'story_home', 'story_bomb', 'story_boardroom', 'story_hill', 'story_tower', 'story_list', 'card_jungle_2026'];
const HIS_ENDING = ['ending_bonzi', 'r720_clippy_idle', ...BONZI.epilogue.map(p => p.key)];
export const ENDING_ART = ['ending', 'r720_bonzi_idle', 'epi_laughingstock', 'epi_memes', 'epi_comeback', 'epi_mac_siri'];

// Clippy, his guns, effects and pickups, plus the few
// poses Bonzi needs for his cameo. Every platform stage uses all of it.
const shared = () => [
    ...matching('r7(?:2[0259]|30)_clippy_.*|r720_weapon_mg|weapon_.*|idle'),
    ...matching('r720_bonzi_(?:idle|jump_rise|jump_fall|walk_[123])'),
    ...matching('proj_.*|fx_.*|ambient_explosion_.*|pickup_.*|tile_(?:crate|ladder|ladder_steel|spike|exit)|wall_break'),
    ...matching('shot_(?:round|paper|missile).*'),   // what the small enemies and the chopper fire
];
// Bonzi, alone or as the partner. What he needs besides in the stages of another kind:
// the gun with him behind it, and the guns and faces of the first-person stages.
const ape = () => matching('r72[025]_bonzi_.*|r720_weapon_banana|banana_.*|popup_.*|scream_ring.*|tear_.*|gaze_reticule|bonzi_.*|r724_popup_impact_.*');

const APE_AT = { 25: () => ['r729_turret_gun_bonzi'], 16: () => matching('r733_bonzi_.*'), 23: () => matching('r733_bonzi_.*') };

const ENEMY_EXTRAS = {
    mortar: '|r725_mortar.*|r725_hazard.*',
    sapper: '|r725_mine.*|r725_punt.*|r725_hazard.*',
};
function enemy(name) {
    const own = matching(`${name}(?:_(?:walk(?:_\\d)?|attack|hurt|cool|fire|cast|dive|lower|down))?|defeat_${name}_\\d${ENEMY_EXTRAS[name] || ''}`);
    return name === 'summoner' ? [...own, ...enemy('folder')] : own;   // it summons folders
}

// What each boss throws, and the flames on those who burn once they are half beaten.
const BOSS_EXTRAS = {
    COPIER_3000: '|shot_(?:staple|ink).*|ambient_fire_.*',
    SHREDDER: '|shot_(?:strip|saws).*|ambient_fire_.*',
    CTRL_ALT_DEL: '|r724_popup_.*|ambient_fire_.*',
    SPINDLER: '|r723_spindler_.*|r724_(?:syringe|vial)_.*',
    BALLMER: '|shot_(?:chair|sweat).*|dust_.*|vanish_.*',
    GATES: '|shot_(?:disc|floppy).*|dust_.*|vanish_.*',
    CLIPPY_2: '|shot_clip.*|ambient_fire_.*',
    ALGORITHM: '|shot_(?:shard|bolt).*',
    BONZI: '|boss_bonzi_.*|r723_bonzi_.*|r724_(?:banana|popup|scream)_.*',
    JOBS: '|enemy_jobs|shot_(?:ipod|imac|bolt|apple).*|vanish_.*',
};
const boss = (kind) => matching(`boss_${kind}(?:_(?:fire|hurt|death|run|run_2|left|windup|recover))?${BOSS_EXTRAS[kind] || ''}`);

const theme = (t) => known([`bg_${t}_loop`, `bg_${t}_dark_loop`, `ground_${t}`, `plat_${t}`, `cover_${t}`, `hide_${t}`, `crumble_${t}`]);
const fire = () => matching('ambient_fire_.*');
const arcs = () => matching('arc_.*');
const dying = () => matching('fallen_.*');
const doom = () => matching('doom_(?:wall|clone|weapon|key|pickup|face|switch)_.*|doom_(?:clone|barrel|shells|blast_door)|ambient_explosion_.*|r724_doom_.*|r725_doom_clone.*|doom_health|doom_ammo|idle');
const GRUNTS = ['stapler', 'folder', 'cabinet', 'holepunch'];
const RUSH = ['COPIER_3000', 'SHREDDER', 'CTRL_ALT_DEL', 'SPINDLER', 'BALLMER', 'GATES', 'CLIPPY_2'];
// boss_JOBS is his portrait, which only the gallery shows.
const fighter = (kind) => boss(kind).filter((n) => n !== 'boss_JOBS');

const platform = (t, grunts, bosses, ...extra) => [
    ...shared(), ...theme(t), ...grunts.flatMap(enemy), ...bosses.flatMap(fighter), ...extra.flat(),
];
const corridor = (rooms, name, ...extra) => [
    ...known(rooms), ...matching(`${name}_(?:turret|grunt|shield)|r729_back_.*|barrier_.*|fx_(?:explosion|muzzle)_\\d|ambient_explosion_.*|proj_bullet_2|r724_doom_hostile_.|idle|run_1`), ...extra.flat(),
];
// The backdrop of a street with its dark twin; of a painting that has a looped copy, that copy.
const street = (name) => known([name, `${name}_dark`].map((n) => (sprites._files.has(`${n}_loop`) ? `${n}_loop` : n)));
const brawl = (rooms, extra) => [
    ...known(rooms), ...matching(`(?:scavenger|drone)_\\d|r729_(?:scavenger|drone|chopper)_.*|r729_(?:scrap|brawl_bits)|proj_bullet_2|fx_muzzle_\\d|ambient_explosion_.*|pickup_(?:life|grenade)|${extra}`),
    // Clippy: every picture beatem_up.js names in POSES
    ...matching('r729_clippy_(?:idle|run_\\d)|r720_clippy_jump_(?:rise|fall)|r722_clippy_(?:backdash|dash_attack)_\\d|r725_clippy_(?:hurt|death|pounce_vault).*|r720_weapon_mg|weapon_mg_high'),
];

// What a stage must have before it starts...
const STAGE = {
    1: () => platform('jungle', [...GRUNTS, 'sapper', 'dive_bomber'], ['COPIER_3000'], ['water'], fire()),
    2: () => platform('breakroom', GRUNTS, ['SHREDDER'], dying()),
    3: () => platform('serverroom', [...GRUNTS, 'shielder', 'dive_bomber'], ['CTRL_ALT_DEL'], dying()),
    4: () => platform('sewer', GRUNTS, ['SPINDLER'], ['bg_sewer_lab_loop']),
    5: () => platform('boardroom', [...GRUNTS, 'shielder'], ['BALLMER']),
    // Its intro shows the building from outside (introBgKey in constants.js).
    6: () => corridor(['bg_microsoft_hq', 'bg_office', 'bg_office_exec_floor', 'bg_office_lift'], 'office', matching('floppy_.*')),
    7: () => brawl(street('bg_boardroom'), 'r729_ballmer.*|chair_\\d'),
    8: () => platform('keynote', GRUNTS, ['GATES']),
    9: () => corridor(['bg_keynote_corridor', 'bg_keynote_corridor_dark', 'bg_keynote_backstage', 'card_keynote_corridor'], 'keynote', matching('floppy_.*')),
    10: () => platform('keynote', [], ['GATES']),
    11: () => platform('founder', [...GRUNTS, 'summoner', 'dive_bomber', 'turret'], ['CLIPPY_2'], arcs(), fire(), dying()),
    12: () => platform('serverroom', ['stapler'], RUSH),
    13: () => platform('cloud', ['holepunch', 'folder', 'summoner', 'dive_bomber', 'mortar'], ['ALGORITHM'], ['tile_lift', 'tile_lift_rail'], arcs()),
    14: () => platform('serverroom', ['cabinet', 'holepunch'], ['SHREDDER']),
    15: () => platform('jungle', GRUNTS, []),
    16: () => [...doom(), ...matching('doom_floor_carpet|doom_ceiling_office|doom_boss_spindler_wheelchair.*|r725_doom_wheelchair.*')],
    17: () => STAGE[1](),
    18: () => platform('reality', GRUNTS, ['JOBS'], ['hide_keynote']),
    19: () => corridor(['card_doom_arc_intro', 'card_doom_block11', 'bg_spindler_core_lab'], 'lab', ['boss_intro_SPINDLER'], matching('boss_SPINDLER(?:_(?:fire|hurt|death))?|r724_syringe_.*')),
    20: () => brawl(['bg_apocalypse', ...street('bg_apocalypse_street')], 'brawler_\\d|r729_(?:brawler|street)_.*|sky_bolt'),
    21: () => platform('apocalypse', ['stapler', 'cabinet'], [], ['bg_apocalypse', 'helicopter', 'sky_bolt'], fire(), dying()),
    22: () => brawl(['bg_apocalypse', ...street('bg_apocalypse_crater')], 'boss_mecha_gates_\\d|r729_pilot.*|brawler_\\d|r729_brawler_.*|sky_bolt'),
    23: () => [...doom(), ...matching('doom_floor_concrete|doom_ceiling_sewer|doom_boss_spindler_uzis.*|r725_doom_uzis.*')],
    24: () => platform('serverroom', [], [...RUSH, 'ALGORITHM']),
    25: () => matching('turret_(?:crosshair|arena_bg)|r729_turret_(?:nest|gun|bits)|r729_crt.*|proj_bullet_2|fx_muzzle_[12]|ambient_explosion_.*|floppy_.*'),
    26: () => platform('boardroom', [], ['BONZI']),
    27: () => platform('serverroom', [...GRUNTS, 'dive_bomber', 'shielder', 'summoner'], []),
};

// ...and the boss-room paintings that can arrive while it is being played.
const PLATES = {
    1: ['boss_intro_COPIER_3000', 'bg_arena_copier_loop', 'lair_gate_vine'],
    2: ['boss_intro_SHREDDER', 'bg_arena_shredder_loop', 'lair_gate_server'],
    3: ['boss_intro_CTRL_ALT_DEL', 'bg_arena_cad_loop', 'lair_gate_server'],
    4: ['boss_intro_SPINDLER', 'bg_arena_spindler_loop'],
    5: ['boss_intro_BALLMER', 'bg_arena_boardroom_loop'],
    8: ['boss_intro_GATES', 'bg_arena_keynote_loop'],
    10: ['boss_intro_GATES', 'bg_arena_keynote_loop'],
    11: ['boss_intro_CLIPPY_2', 'bg_arena_founder_loop', 'lair_gate_lava'],
    12: ['boss_intro_GAUNTLET', 'boss_intro_GAUNTLET_loop', 'lair_gate_server'],
    13: ['boss_intro_ALGORITHM', 'bg_arena_algorithm_loop', 'lair_gate_data'],
    14: ['boss_intro_SHREDDER', 'bg_arena_shredder_loop', 'lair_gate_server'],
    16: ['boss_intro_SPINDLER_WHEELCHAIR'],
    17: ['boss_intro_COPIER_3000', 'bg_arena_copier_loop', 'lair_gate_vine'],
    18: ['boss_intro_JOBS', 'bg_arena_jobs_loop'],
    21: ['boss_intro_HELICOPTER'],
    23: ['boss_intro_SPINDLER_UZIS'],
    24: ['boss_intro_GAUNTLET', 'boss_intro_GAUNTLET_loop', 'lair_gate_server'],
    26: ['bonzi_boss_plate', 'story_bonzi_realize', 'story_bonzi_teamup'],
};

// Clippy's answer before a boss, one picture for every gun he may be holding.
const replyCards = () => matching('clippy_card_.*');

// Paintings shown on the way out of a stage.
const EXIT_CARDS = {
    4: ['card_doom_arc_intro'], 5: ['card_ballmer_escapes'], 8: ['card_gates_escapes'],
    14: ['card_recyclebin_2026'], 16: ['card_doom_arc_outro'],
    20: ['card_chopper_horizon'], 21: ['card_chopper_crash'], 22: ['card_mecha_victory'],
};

// Campaign order, with 3B (25) and 4B (23) where they are played.
const NEXT = { 1: 2, 2: 3, 3: 25, 25: 4, 4: 23, 23: 5, 5: 6, 6: 7, 7: 8, 8: 9, 9: 10, 10: 11, 11: 12, 12: 13, 14: 2, 20: 21, 21: 22 };

export const nextStage = (n) => NEXT[n] || null;

export function stageArt(n, { bonzi = false } = {}) {
    return [...new Set([...(STAGE[n] ? STAGE[n]() : shared()), ...(bonzi ? [...ape(), ...(APE_AT[n]?.() || [])] : [])])];
}

// Worth fetching once stage n is under way: the rest of this stage, then the
// next one. `plan` false (data saver) keeps it to what this stage will show.
// `bonzi`: he is on the field, alone or as the partner. `hero`: who plays alone, and
// so whose ending it is.
export function aheadArt(n, { bonzi = false, hero = 'clippy', cardFor = () => null, plan = true } = {}) {
    const names = [...(PLATES[n] || []), ...(PLATES[n] ? replyCards() : []), ...matching('relic_.*'), ...(EXIT_CARDS[n] || [])];
    if (plan) {
        const next = NEXT[n];
        if (next) names.push(cardFor(next), ...stageArt(next, { bonzi }));
        if (n === 13 || n === 22) names.push(...(hero === 'bonzi' ? HIS_ENDING : ENDING_ART));
        if (n === 26 && hero === 'bonzi') names.push('card_recyclebin_2026');      // his page after P8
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

export function practiceArt(entry, arenaBg, bonzi = false) {
    return [...new Set([...shared(), ...(bonzi ? ape() : []), ...fighter(entry.kind), ...known([loopOf(arenaBg)]), ...stageArt(entry.stage).filter((n) => /^(?:ground|plat|bg)_/.test(n))])];
}
