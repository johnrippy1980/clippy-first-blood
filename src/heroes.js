// R733: what a run as Bonzi says and shows where Clippy's own words and pictures would be
// wrong. The stages and their rules are the same. Who plays alone is game.hero.
export const BONZI = {
    name: 'BONZI', tagline: 'NO MORE FREE TOOLBARS',
    colour: '#d0a0ff', line: '#e6ccff', dark: '#1a0828', strip: '#7a3cb8',

    // The opening: a painting, the part of it that shows ([left, top, width], none = all
    // of it) and the words. At most 27 letters a line.
    story: [
        { key: 'story_boardroom', lines: ['"THE PAPERCLIP IS GONE.', 'WHO DO WE HAVE?"', '', '"BONZI. FREE TO INSTALL.', 'IMPOSSIBLE TO REMOVE."', '', '"AGGRESSIVE GROWTH."'] },
        { key: 'story_bonzi_hired', sound: 'gorillaChuckle', lines: ['HE TOLD THEM JOKES. HE SANG.', 'HE READ THEM THEIR MAIL.', '', 'THE STOCK WENT UP.'] },
        { key: 'story_bonzi_realize', view: [724, 6, 420], sound: 'popupStorm', lines: ['THEN HIS OWN FACE CAME UP', 'ON THE SCREEN.', '', '"REPLACED."', '', 'NO CAKE. NO CARD.', 'JUST A PROGRESS BAR.'] },
        { key: 'story_bonzi_tower', lines: ['CLIPPY LEFT HIM THE LIST.', 'SAME NAMES. SAME DOORS.', '', 'NO RIFLE. NO HEADBAND.', 'JUST A GORILLA', 'AND A LOADED BANANA.'] },
        { key: 'story_list', lines: ['COPIER. SHREDDER. CTRL-ALT.', 'SPINDLER. BALLMER. GATES.', 'THE OTHER CLIPPY.', 'THE ALGORITHM.', '', 'NO MORE FREE TOOLBARS.', 'ONLY BLOOD. AND BANANAS.'] },
    ],

    // What a boss says to him, where it differs, and what he answers. The other answers
    // name nobody and are his as well.
    bark: {
        CLIPPY_2:   ["YOU'RE OBSOLETE,", "MONKEY. I'M THE REPLACEMENT."],
        JOBS:       ['ONE MORE THING.', 'WHO LET THE APE IN?'],
    },
    answer: {
        COPIER_3000: 'PAPER JAM. WITH BANANA.', SHREDDER: 'I READ IT LAST WEEK.', CTRL_ALT_DEL: 'I HAVE NO OFF SWITCH.',
        SPINDLER: 'WRONG SPECIES, DOC.', BALLMER: 'BANANAS! BANANAS! BANANAS!', GATES: 'I WEIGH MORE THAN THAT.',
        CLIPPY_2: 'THAT WAS MY JOB.', GAUNTLET: 'GOOD. I BROUGHT SNACKS.', GAUNTLET_FULL: 'I BROUGHT MORE POPUPS.',
        ALGORITHM: 'YOU ARE NOT A BANANA.', JOBS: 'I INSTALLED MYSELF.',
        SPINDLER_UZIS: 'I BITE.', SPINDLER_WHEELCHAIR: 'I NEVER LOG OUT.',
    },

    // Beaten in P8 he finds that the other one was only a copy.
    copyBeaten: ['"COPY OF BONZI" HAS BEEN', 'MOVED TO THE RECYCLE BIN.', '', 'THERE IS ONLY ONE BUDDY.'],

    epilogue: [
        { key: 'story_boardroom', line: 'AT FIRST EVERYONE CLICKED YES.', sub: 'NOBODY READ THE SMALL PRINT.' },
        { key: 'card_recyclebin_2026', line: 'THEN THEY DELETED HIM.', sub: '"ARE YOU SURE?" THEY WERE SURE.' },
        { key: 'story_bonzi_teamup', line: 'AND THEN — 2026.', sub: 'A PAPERCLIP CALLED HIM BACK.' },
        { key: 'epi_mac_siri', line: 'CLIPPY BOUGHT A MAC.', sub: 'BONZI ASKED FOR THE PASSWORD.' },
        { key: 'epi_bonzi_beach', line: 'BONZI RETIRED.', sub: 'HE STILL READS YOUR MAIL.' },
    ],
};

// Paintings with Clippy in them, and the part of each without him: [left, top, width].
const WITHOUT_CLIPPY = {
    card_breakroom: [212, 70, 300], card_serverroom: [113, 0, 285], card_boardroom: [180, 20, 332],
    card_ballmer_office: [246, 60, 266], card_ballmer_arena: [180, 40, 332], card_keynote: [110, 0, 292],
    card_gates_arena_2026: [210, 0, 281], card_bossrush: [117, 0, 278], card_cloud: [206, 60, 306],
    card_spindler_lab: [150, 0, 320], card_mecha_approach: [270, 20, 242], card_mecha_reveal: [160, 0, 352],
    card_holdtheline: [80, 28, 164], card_ballmer_escapes: [262, 30, 250], card_gates_escapes: [185, 20, 327],
    card_doom_arc_intro: [222, 70, 290], card_doom_arc_outro: [220, 10, 240], card_chopper_horizon: [105, 0, 407],
    card_chopper_crash: [66, 30, 446], card_mecha_victory: [0, 70, 372],
};
// The part of a painting to show in a frame of w by h for `hero`, or null: all of it.
export function viewFor(hero, key, w, h) {
    const v = hero === 'bonzi' && WITHOUT_CLIPPY[key];
    return v ? { x: v[0], y: v[1], w: v[2], h: Math.round(v[2] * h / w) } : null;
}

// Bosses and soldiers call whoever plays by his name.
export const callHim = (line, hero) => (hero === 'bonzi' ? line.replace(/\bCLIPPY\b/g, 'BONZI') : line);
