// Achievement system. Persisted to localStorage.
// Each definition has: id (string), name, description, icon (1-char emoji or
// glyph), gate(stats) -> bool. Stats are updated after each stage; on every
// update we re-check unlock predicates against the stats object.

import { audio } from './audio.js';
import { dailyChallenge } from './daily.js';

const STORAGE_KEY = 'clippy_achievements';
// A second copy of the save. A tab that still runs an older version of the game, or a step
// back to one, writes the first copy anew from the fields it knows and from what it knew
// when it was opened. What that loses is still in here. Both are put together when the
// game is opened and each time it saves, so nobody's progress goes backwards.
const SECOND_KEY = 'clippy_achievements_2';
const RANKS = ['', 'D', 'C', 'B', 'A', 'S'];
const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v);
const kind = v => (v instanceof Set || Array.isArray(v) ? 'list' : v === null ? 'null' : typeof v);

// The better of two values of a save, field by field.
function better(a, b, name = '') {
    if (a == null || b == null) return a ?? b;
    if (kind(a) !== kind(b)) return b;
    if (Array.isArray(a)) return [...new Set([...a, ...b])];
    if (isMap(a)) return Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map(k => [k, better(a[k], b[k], k)]));
    if (name.endsWith('CampaignRank')) return RANKS.indexOf(b) > RANKS.indexOf(a) ? b : a;
    if (typeof a === 'number') {
        return !name.endsWith('Time') ? Math.max(a, b) : a && b ? Math.min(a, b) : a || b;      // the faster; 0 is none
    }
    return a || b;
}
function together(mine, kept) {
    const all = better(mine, kept);
    // A streak can end. Not the longer one counts but the later.
    // A day after tomorrow comes from a clock that was wrong; it would win for good.
    const late = dailyChallenge.nextDayKey(), day = ({ stats: { lastDailyDay: d } }) => (!d || d > late ? '' : d);
    const { dailyStreak, lastDailyDay } = (day(kept) > day(mine) ? kept : mine).stats;
    return { ...all, stats: { ...all.stats, dailyStreak, lastDailyDay } };
}

// The road from START GAME to the credits, 3B and 4B included.
export const CAMPAIGN = [1, 2, 3, 25, 4, 23, 5, 6, 7, 8, 9, 10, 11, 12, 13];
const asBonzi = s => CAMPAIGN.filter(n => s.bonziStagesCleared?.has?.(n)).length;
const inCoop = s => CAMPAIGN.filter(n => s.coopStagesCleared?.has?.(n)).length;
// 4B never has two fighters on the screen, so it does not count here.
const DUO_CAMPAIGN = CAMPAIGN.filter(n => n !== 23);
const inDuo = s => DUO_CAMPAIGN.filter(n => s.duoStagesCleared?.has?.(n)).length;

export const ACHIEVEMENT_LIST = [
    { id: 'first_blood',   name: 'FIRST BLOOD',     desc: 'KILL YOUR FIRST ENEMY',                 icon: '!',  gate: s => s.totalKills >= 1 },
    { id: 'clear_stage_1', name: 'OFFICE EXIT',     desc: 'CLEAR STAGE 1',                          icon: '1',  gate: s => s.stagesCleared.has(1) },
    // R226: kept id 'clear_stage_4' for save compat. Old stage 4 (BOARDROOM)
    // is now stage 5; new stage 4 is THE PIPELINE.
    { id: 'clear_stage_4', name: 'INTO THE LAB',    desc: 'CLEAR STAGE 4',                          icon: '4',  gate: s => s.stagesCleared.has(4) },
    { id: 'clear_stage_5', name: 'BOARDROOM BLOOD', desc: 'CLEAR STAGE 5',                          icon: '5',  gate: s => s.stagesCleared.has(5) },
    // R291: final stage (THE CLOUD) shifted from id 11 to id 13.
    { id: 'clear_game',    name: 'THE LIST IS DONE',desc: 'COMPLETE THE GAME',                      icon: '*',  gate: s => s.stagesCleared.has(13) },
    { id: 'no_death_run',  name: 'UNTOUCHABLE',     desc: 'BEAT THE GAME WITH ZERO DEATHS',         icon: 'O',  gate: s => s.stagesCleared.has(13) && s.totalDeaths === 0 && !s.runWarped },
    { id: 'no_dmg_stage',  name: 'GHOST',           desc: 'CLEAR A STAGE WITHOUT TAKING DAMAGE',    icon: 'G',  gate: s => s.noDamageStages >= 1 },
    { id: 'combo_5',       name: 'STREAK',          desc: 'CHAIN 5 KILLS',                          icon: '5',  gate: s => s.maxCombo >= 5,  progress: s => [Math.min(s.maxCombo || 0, 5),  5] },
    { id: 'combo_10',      name: 'RAMPAGE',         desc: 'CHAIN 10 KILLS',                         icon: 'X',  gate: s => s.maxCombo >= 10, progress: s => [Math.min(s.maxCombo || 0, 10), 10] },
    { id: 'combo_20',      name: 'CARNAGE',         desc: 'CHAIN 20 KILLS',                         icon: 'C',  gate: s => s.maxCombo >= 20, progress: s => [Math.min(s.maxCombo || 0, 20), 20] },
    { id: 'combo_30',      name: 'GOD-LIKE',        desc: 'CHAIN 30 KILLS',                         icon: '+',  gate: s => s.maxCombo >= 30, progress: s => [Math.min(s.maxCombo || 0, 30), 30] },
    { id: 'all_weapons',   name: 'ARSENAL',         desc: 'FIRE 6 WEAPON TYPES AS CLIPPY',          icon: 'W',  gate: s => Object.keys(s.weaponDamage || {}).filter(k => s.weaponDamage[k] > 0).length >= 6, progress: s => [Math.min(Object.keys(s.weaponDamage || {}).filter(k => s.weaponDamage[k] > 0).length, 6), 6] },
    // R291: speed_run final stage shifted 11→13; boss_rush gauntlet 10→12.
    { id: 'speed_run',     name: 'SPEEDRUNNER',     desc: 'BEAT GAME UNDER 12 MINUTES',             icon: 'T',  gate: s => s.stagesCleared.has(13) && s.totalTime < 12 * 60 * 60 && !s.runWarped },
    { id: 'boss_rush',     name: 'GAUNTLET',        desc: 'BEAT THE BOSS RUSH STAGE',               icon: 'R',  gate: s => s.stagesCleared.has(12) },
    { id: 'secret_room',   name: 'OFF THE GRID',    desc: 'DISCOVER THE SECRET STAGE',              icon: 'S',  gate: s => s.secretStageDiscovered === true },
    { id: 'second_chance', name: 'CLOSE CALL',      desc: 'TRIGGER BULLET-TIME RESCUE',             icon: 'B',  gate: s => s.bulletTimeUses >= 1 },
    // 100,000 until R735. Since then the bosses pay, about 90,000 in a campaign.
    { id: 'high_score',    name: 'TOP TIER',        desc: 'SCORE OVER 200,000',                     icon: '$',  gate: s => s.bestScore >= 200000 },
    { id: 'ghillie',       name: 'GHILLIE SUIT',    desc: 'HIDE FROM 10 ENEMIES IN TALL COVER',     icon: '~',  gate: s => (s.enemiesLost || 0) >= 10, progress: s => [Math.min(s.enemiesLost || 0, 10), 10] },
    { id: 'silent_strike', name: 'SILENT STRIKE',   desc: 'LAND A STEALTH POUNCE KILL',             icon: 'P',  gate: s => (s.pounceKills || 0) >= 1 },
    { id: 'grenadier',     name: 'GRENADIER',       desc: 'KILL 5 WITH GRENADES AS CLIPPY',          icon: '^',  gate: s => (s.grenadeKills || 0) >= 5, progress: s => [Math.min(s.grenadeKills || 0, 5), 5] },
    // R223: paperclip dog-tag full set — 7 tags hidden behind
    // breakable walls across stages 2..8 (one per stage). Most are
    // tucked behind walls that take real exploration or a grenade
    // to reach. Single-run high-water mark; once earned, locked in.
    { id: 'full_set',      name: 'FULL SET',        desc: 'COLLECT 7 CLIPPY TAGS',                  icon: 'P',  gate: s => (s.tagsFound || 0) >= 7, progress: s => [Math.min(s.tagsFound || 0, 7), 7] },
    // R359: post-game + Mecha-trilogy achievements. Each is single-clear
    // gated (set membership), so no per-run reset needed.
    { id: 'clear_training',name: 'WARM-UP',         desc: 'CLEAR THE TRAINING GROUND',              icon: 'T',  gate: s => s.lifeCleared.has(15) },
    // R470: boss-rush moved from stage 16 to stage 24 in R426. Updated.
    { id: 'boss_rush_mode',name: 'GAUNTLET RIDER',  desc: 'CLEAR POST-GAME BOSS RUSH MODE',         icon: 'R',  gate: s => s.lifeCleared.has(24) },
    { id: 'time_trial',    name: 'BEAT THE CLOCK',  desc: 'CLEAR TIME TRIAL',                       icon: 'C',  gate: s => s.lifeCleared.has(17) },
    { id: 'jobs_down',     name: 'REALITY CHECK',   desc: 'DEFEAT STEVE JOBS',                      icon: 'J',  gate: s => s.stagesCleared.has(18) },
    { id: 'core_breach',   name: 'CORE BREACH',     desc: 'CLEAR THE CORE BREACH',                  icon: 'X',  gate: s => s.stagesCleared.has(19) },
    { id: 'mecha_trilogy', name: 'NO PLACE TO HIDE',desc: 'CLEAR THE FULL MECHA TRILOGY',           icon: 'M',  gate: s => s.lifeCleared.has(20) && s.lifeCleared.has(21) && s.lifeCleared.has(22) },
    { id: 'helicopter',    name: 'CHOPPER DOWN',    desc: 'DEFEAT THE MECHA-CHOPPER',               icon: 'H',  gate: s => s.stagesCleared.has(21) },
    { id: 'mecha_gates',   name: 'THE LAST CLIPPY', desc: 'DEFEAT MECHA-GATES',                     icon: '#',  gate: s => s.stagesCleared.has(22) },
    // R470: Doom-mode achievements
    { id: 'block_11',      name: 'BLOCK CLEARED',   desc: 'DEFEAT SPINDLER UZIS IN BLOCK 11',       icon: 'B',  gate: s => s.stagesCleared.has(23) },
    { id: 'floor_11',      name: 'WHEELCHAIR DOWN', desc: 'DEFEAT SPINDLER WHEELCHAIR IN FLOOR 11', icon: 'F',  gate: s => s.stagesCleared.has(16) },
    { id: 'bfg_secret',    name: 'BIG GUN',         desc: 'FIND THE SECRET BFG IN FLOOR 11',         icon: 'G',  gate: s => (s.bfgFound || 0) >= 1 },
    { id: 'doom_combo_x4', name: 'CHAINSAW LOOP',   desc: 'REACH ×4 COMBO IN DOOM MODE',             icon: 'C',  gate: s => (s.doomMaxCombo || 0) >= 5 },
    { id: 'spindler_arc',  name: 'NO MORE SAMPLES', desc: 'DEFEAT BOTH SPINDLER FORMS',              icon: 'S',  gate: s => s.lifeCleared.has(23) && s.lifeCleared.has(16) },
    // R565c: HOLD THE LINE turret stage achievement (R523-introduced).
    // No achievement existed for clearing CRTRON — fixed here.
    { id: 'crtron_down',   name: 'CRT NIGHTMARES OVER',desc: 'DEFEAT CRTRON IN HOLD THE LINE',       icon: 'C',  gate: s => s.stagesCleared.has(25) },
    // R568f (slice 6): co-op-only achievements. Each gates on a coop-mode
    // stat counter so single-player progress never trips them. coopOnly:true
    // tells the gallery to render them in the co-op sub-section.
    { id: 'coop_stage_1',  name: 'TWO PAPERCLIPS',   desc: 'CLEAR STAGE 1 IN CO-OP',                icon: '2',  coopOnly: true, gate: s => s.coopStagesCleared?.has?.(1) },
    { id: 'coop_campaign', name: 'PROFESSIONAL PARTNERSHIP', desc: 'CLEAR THE FULL CAMPAIGN IN CO-OP', icon: '#',  coopOnly: true, gate: s => inCoop(s) >= CAMPAIGN.length, progress: s => [inCoop(s), CAMPAIGN.length] },
    { id: 'coop_sync_hp',  name: 'SYNCED HEARTBEAT', desc: 'BOTH PLAYERS AT 1 HP, BOTH SURVIVE',    icon: 'V',  coopOnly: true, gate: s => (s.coopSyncedSurvives || 0) >= 1 },
    { id: 'coop_tag_boss', name: 'TAG TEAM CHAMPIONS', desc: 'CLEAR A BOSS WITH 4+ TAG SWAPS',      icon: 'T',  coopOnly: true, gate: s => (s.coopTagBossWins || 0) >= 1 },
    { id: 'coop_carry',    name: 'CARRY ON',         desc: 'CLEAR A STAGE AFTER 5+ PARTNER DEATHS', icon: 'C',  coopOnly: true, gate: s => (s.coopCarryClears || 0) >= 1 },
    { id: 'coop_perfect',  name: 'PERFECT HANDOFF',  desc: 'CHAIN 5 TAGS, EACH AFTER A HIT',        icon: 'P',  coopOnly: true, gate: s => (s.coopMaxHandoffChain || 0) >= 5, progress: s => [Math.min(s.coopMaxHandoffChain || 0, 5), 5] },
    { id: 'coop_ride_die', name: 'RIDE OR DIE',      desc: 'WIN 25 BOSS FIGHTS IN CO-OP',              icon: 'R', coopOnly: true, gate: s => (s.coopSoloBossKills || 0) >= 25, progress: s => [Math.min(s.coopSoloBossKills || 0, 25), 25] },
    { id: 'coop_bonzi_solo', name: 'ANNOYING ASSISTANT', desc: 'CO-OP: ONLY BONZI KILLS IN A STAGE', icon: 'B',  coopOnly: true, gate: s => (s.coopBonziSoloStages || 0) >= 1 },
    { id: 'coop_clippy_solo', name: 'CLIPS OVER GORILLAS', desc: 'CO-OP: ONLY CLIPPY KILLS IN A STAGE', icon: 'X', coopOnly: true, gate: s => (s.coopClippySoloStages || 0) >= 1 },
    // R617: co-op variants of the single-player skill achievements that had no
    // partner equivalent — GHOST, the combo ladder, UNTOUCHABLE, and TOP TIER.
    // Each gates on a coop-only counter so single-player progress can't trip
    // them, and the harder bar (campaign-no-death, 20-combo, 100k) makes them
    // distinct trophies rather than freebies.
    { id: 'coop_ghost',    name: 'TWO GHOSTS',       desc: 'CLEAR A CO-OP STAGE WITH ZERO DAMAGE',  icon: 'G',  coopOnly: true, gate: s => (s.coopNoDamageStages || 0) >= 1 },
    { id: 'coop_combo_20', name: 'COMBINED ARMS',    desc: 'CHAIN 20 KILLS IN CO-OP',               icon: 'C',  coopOnly: true, gate: s => (s.coopBestCombo || 0) >= 20, progress: s => [Math.min(s.coopBestCombo || 0, 20), 20] },
    { id: 'coop_no_death', name: 'NO ONE LEFT BEHIND', desc: 'CLEAR THE CAMPAIGN IN CO-OP, ZERO DEATHS', icon: 'O', coopOnly: true, gate: s => s.coopFlawlessCampaign === true },
    { id: 'coop_high_score', name: 'DREAM TEAM',     desc: 'SCORE OVER 200,000 IN CO-OP',           icon: '$',  coopOnly: true, gate: s => (s.coopBestScore || 0) >= 200000 },
    // R705: duo-mode achievements (R698 both-on-screen co-op). Gated on
    // duo-only counters so tag co-op and solo can't trip them. Stage credit
    // uses duoStagesCleared (only added when _duoLive() — engine stages that
    // degrade duo to tag land in coopStagesCleared instead). Touch-revives
    // count only deliberate partner contact (boosted burn), not the passive
    // countdown that self-revives every downed player.
    { id: 'duo_stage_1',   name: 'BOTH BARRELS',     desc: 'CLEAR STAGE 1 IN DUO',                  icon: '2',  coopOnly: true, gate: s => s.duoStagesCleared?.has?.(1) },
    { id: 'duo_campaign',  name: 'SIDE BY SIDE',     desc: 'CLEAR THE FULL CAMPAIGN IN DUO',        icon: '#',  coopOnly: true, gate: s => inDuo(s) >= DUO_CAMPAIGN.length, progress: s => [inDuo(s), DUO_CAMPAIGN.length] },
    { id: 'duo_revive',    name: 'HANDS-ON RESCUE',  desc: 'TOUCH-REVIVE A DOWNED PARTNER',         icon: 'V',  coopOnly: true, gate: s => (s.duoTouchRevives || 0) >= 1 },
    { id: 'duo_revive_10', name: 'FIELD MEDIC',      desc: 'TOUCH-REVIVE 10 DOWNED PARTNERS',       icon: 'M',  coopOnly: true, gate: s => (s.duoTouchRevives || 0) >= 10, progress: s => [Math.min(s.duoTouchRevives || 0, 10), 10] },
    { id: 'duo_endless_10',name: 'DOUBLE OVERTIME',  desc: 'SURVIVE TO WAVE 10 IN DUO ENDLESS',     icon: 'X',  coopOnly: true, gate: s => (s.bestDuoEndlessWave || 0) >= 10, progress: s => [Math.min(s.bestDuoEndlessWave || 0, 10), 10] },
    // R568h (slice 7): NEW MANAGEMENT — defeat Bonzi as the boss of stage 26.
    // This is the *unlock prereq* for co-op mode itself, not a coop-only
    // achievement. Single-player can earn it; co-op mode becomes available
    // afterwards.
    { id: 'new_management',name: 'NEW MANAGEMENT',  desc: 'DEFEAT BONZI IN THE COMPETITION',       icon: 'M',  gate: s => s.bonziDefeated === true },
    { id: 'bonzi_campaign',name: 'HOSTILE TAKEOVER',desc: 'FINISH THE CAMPAIGN AS BONZI',          icon: 'B',  gate: s => asBonzi(s) >= CAMPAIGN.length, progress: s => [asBonzi(s), CAMPAIGN.length] },
    // R611: Endless / Survival (R609) wave milestones + relic (R610) collector.
    // bestEndlessWave is a persisted high-water mark, so these stay earned once
    // hit. The relic counter is additive across runs.
    { id: 'endless_5',     name: 'OVERTIME',        desc: 'SURVIVE TO WAVE 5 IN ENDLESS',          icon: '5',  gate: s => (s.bestEndlessWave || 0) >= 5,  progress: s => [Math.min(s.bestEndlessWave || 0, 5),  5] },
    { id: 'endless_10',    name: 'UNPAID HOURS',    desc: 'SURVIVE TO WAVE 10 IN ENDLESS',         icon: 'X',  gate: s => (s.bestEndlessWave || 0) >= 10, progress: s => [Math.min(s.bestEndlessWave || 0, 10), 10] },
    { id: 'endless_20',    name: 'LAST ONE STANDING',desc: 'SURVIVE TO WAVE 20 IN ENDLESS',        icon: '+',  gate: s => (s.bestEndlessWave || 0) >= 20, progress: s => [Math.min(s.bestEndlessWave || 0, 20), 20] },
    { id: 'relic_first',   name: 'CURSED TRADE',    desc: 'DRAFT YOUR FIRST RELIC',                icon: 'R',  gate: s => (s.relicsDrafted || 0) >= 1 },
    { id: 'relic_10',      name: 'HOARDER',         desc: 'DRAFT 10 RELICS',                       icon: 'H',  gate: s => (s.relicsDrafted || 0) >= 10, progress: s => [Math.min(s.relicsDrafted || 0, 10), 10] },
];

class Achievements {
    constructor() {
        this.unlocked = new Set();
        this.banner = [];   // queue of {id, age} for popup display
        this.stats = {
            totalKills: 0,
            stagesCleared: new Set(),
            totalDeaths: 0,
            noDamageStages: 0,
            maxCombo: 0,
            weaponDamage: {},
            totalTime: 0,
            // Furthest campaign stage reached (1-13) and the medals earned on
            // each stage. Both used to live only in memory, so closing the tab
            // sent the player back to stage 1 with an empty medal board.
            furthestStage: 1,
            stageMedals: {},
            // Every stage ever cleared, across runs and modes. `stagesCleared`
            // is the current run only, so anything that spans several stages or
            // is earned in a mode has to look here.
            lifeCleared: new Set(),
            // True when the current run started from Stage Select.
            runWarped: false,
            secretStageDiscovered: false,
            bulletTimeUses: 0,
            bestScore: 0,
            enemiesLost: 0,    // count of "target lost" thought-bubbles triggered
            pounceKills: 0,    // stealth pounce kills (Round 38)
            stageBestScores: {}, // { 1: 12000, 2: ... } per-stage best (Round 42)
            // Mode best times (frames). 0 = no time set. Persisted.
            bestBossRushTime: 0,
            bestTimeTrialTime: 0,
            // R611: best Endless wave reached (R609) + lifetime relics drafted
            // (R610). bestEndlessWave is a high-water mark; relicsDrafted is an
            // additive lifetime counter. Both persisted.
            bestEndlessWave: 0,
            relicsDrafted: 0,
            // R615: Daily Challenge completion streak. dailyStreak = consecutive
            // calendar days the daily was cleared; dailyStreakBest = lifetime
            // high; lastDailyDay = YYYYMMDD of the most recent clear (the anchor
            // used to decide continue-vs-reset). All persisted.
            dailyStreak: 0,
            dailyStreakBest: 0,
            lastDailyDay: '',
            // Campaign (any%) personal records. bestScore (above) already
            // tracks lifetime high score; these add a best clear time (frames,
            // 0 = none yet) and best rank letter ('' = none) so the game-complete
            // screen can flag a new PB. Lower time / higher rank = better.
            bestCampaignTime: 0,
            bestCampaignRank: '',
            // R223: paperclip dog-tags collected across all runs. Drives
            // the FULL SET achievement at 7 (one per main stage 2..8).
            // High-water mark — once earned, can't lose them.
            tagsFound: 0,
            // R279: persisted konami unlock — once entered, the secret
            // stages stay visible in stage select across sessions.
            konamiUnlocked: false,
            // R568f (slice 6): co-op-only stat counters. Every value here is
            // additive across runs except coopStagesCleared (Set of stage ids,
            // persisted as an Array). coopMaxHandoffChain is a high-water mark.
            coopStagesCleared: new Set(),
            coopSyncedSurvives: 0,
            coopTagBossWins: 0,
            coopCarryClears: 0,
            coopMaxHandoffChain: 0,
            coopSoloBossKills: 0,
            coopBonziSoloStages: 0,
            coopClippySoloStages: 0,
            // R617: co-op variants of single-player skill gates. NoDamage is
            // additive; BestCombo/BestScore are high-water marks; the flawless
            // campaign flag latches true on a zero-death co-op full clear.
            coopNoDamageStages: 0,
            coopBestCombo: 0,
            coopBestScore: 0,
            coopFlawlessCampaign: false,
            // R705: duo-mode counters. duoStagesCleared mirrors the coop Set
            // (persisted as an Array); duoTouchRevives is additive lifetime;
            // bestDuoEndlessWave is a high-water mark kept SEPARATE from
            // bestEndlessWave so duo runs don't feed the solo endless
            // achievements (or vice versa).
            duoStagesCleared: new Set(),
            duoTouchRevives: 0,
            bestDuoEndlessWave: 0,
            // R568h (slice 7): set once when the player defeats Bonzi in
            // THE COMPETITION (stage 26). Gates co-op menu visibility AND
            // the BONZI gallery entries.
            bonziDefeated: false,
            // What Bonzi did alone: the stages he cleared, over all evenings, and his best
            // times. He is slower on his feet, so against Clippy's he would never set one.
            bonziStagesCleared: new Set(),
            bonziBestBossRushTime: 0,
            bonziBestTimeTrialTime: 0,
            bonziBestCampaignTime: 0,
            bonziBestCampaignRank: '',
            bonziSightings: 0,
            // R695: lifetime totals for the STATS screen. Unlike the
            // run-cumulative snapshot fields above (totalKills etc., which
            // reset every run and are NOT persisted), everything in here is
            // additive across all sessions. Counters start at zero on the
            // R695 install — there's no historical data to backfill from.
            // kills/frames/weaponDamage accrue via the per-frame delta
            // sampler in game.js; deaths via countLifeDeath(); stagePlays
            // via _startStage.
            life: {
                kills: 0,
                deaths: 0,
                frames: 0,          // frames spent in actual play scenes (60/s)
                weaponDamage: {},   // { MG: dmg, SPREAD: dmg, ... } lifetime
                stagePlays: {},     // { stageId: attempts } lifetime
                // R702: play frames split by co-op mode. Buckets sum to
                // (roughly) `frames` from R702 onward — frames accrued
                // before R702 live only in the total, so the split can
                // undercount history but never invents it.
                modeFrames: { solo: 0, tag: 0, duo: 0 },
            },
        };
        this._load();
    }

    _load() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY), kept = this._kept();
            if (!raw && !kept) return;
            let data = null;
            try { data = JSON.parse(raw); } catch (e) { if (!kept) throw e; }
            if (!isMap(data?.stats)) data = kept || data || {};      // gone or damaged: the second copy it is
            // R226 migration: pre-version saves used the old 8-stage numbering
            // where stage 4=BOARDROOM, ..., 8=CLOUD, 9=RECYCLE BIN, etc. After
            // inserting THE PIPELINE at id=4 everything ≥4 shifts up by one.
            // Detect old saves by missing schemaVersion and shift their stage
            // refs (stageBestScores keys) up. stagesCleared isn't persisted —
            // it's a per-run Set rebuilt from scratch — so it's not migrated.
            if (!data.schemaVersion && data.stats?.stageBestScores) {
                const shifted = {};
                for (const k of Object.keys(data.stats.stageBestScores)) {
                    const n = parseInt(k, 10);
                    if (Number.isFinite(n) && n >= 4) {
                        shifted[n + 1] = data.stats.stageBestScores[k];
                    } else {
                        shifted[n] = data.stats.stageBestScores[k];
                    }
                }
                data.stats.stageBestScores = shifted;
            }
            // R281 migration: insert BALLMER OFFICE (6) + BALLMER ARENA (7).
            // Stages 6..end shift up by 2 to make room.
            const sv = data.schemaVersion || 0;
            if (sv < 281 && data.stats?.stageBestScores) {
                const shifted = {};
                for (const k of Object.keys(data.stats.stageBestScores)) {
                    const n = parseInt(k, 10);
                    if (Number.isFinite(n) && n >= 6) {
                        shifted[n + 2] = data.stats.stageBestScores[k];
                    } else {
                        shifted[n] = data.stats.stageBestScores[k];
                    }
                }
                data.stats.stageBestScores = shifted;
            }
            // R291 migration: insert KEYNOTE CORRIDOR (9) + GATES ARENA (10).
            // Stages 9..end shift up by another 2.
            if (sv < 291 && data.stats?.stageBestScores) {
                const shifted = {};
                for (const k of Object.keys(data.stats.stageBestScores)) {
                    const n = parseInt(k, 10);
                    if (Number.isFinite(n) && n >= 9) {
                        shifted[n + 2] = data.stats.stageBestScores[k];
                    } else {
                        shifted[n] = data.stats.stageBestScores[k];
                    }
                }
                data.stats.stageBestScores = shifted;
            }
            if (isMap(data.stats)) {
                if (sv < 728) {
                    data.stats.bestCampaignTime = 0;      // it measured something else
                    // Such a save has no furthestStage. Ask the stages played now, or the second copy answers.
                    data.stats.furthestStage ??= Math.max(1, ...Object.keys(data.stats.life?.stagePlays || {}).map(Number).filter(n => n >= 1 && n <= 13));
                }
                this._sound(data);
                if (kept) data = together(data, kept);
            }
            if (Array.isArray(data.unlocked)) {
                for (const id of data.unlocked) {
                    if (ACHIEVEMENT_LIST.some(a => a.id === id)) this.unlocked.add(id);
                }
            }
            if (data.stats) {
                this.stats.bestScore = data.stats.bestScore || 0;
                // Saves from before furthestStage existed still know which stages
                // were played, which is enough to hand the progress back.
                const played = Object.keys(data.stats.life?.stagePlays || {}).map(Number)
                    .filter((n) => Number.isInteger(n) && n >= 1 && n <= 13);
                const furthest = Number(data.stats.furthestStage) || Math.max(1, ...played);
                this.stats.furthestStage = Math.max(1, Math.min(13, Math.floor(furthest)));
                if (data.stats.stageMedals && typeof data.stats.stageMedals === 'object') {
                    for (const [n, m] of Object.entries(data.stats.stageMedals)) {
                        if (m && typeof m === 'object') {
                            this.stats.stageMedals[n] = {
                                noDamage: m.noDamage === true, allKills: m.allKills === true, secret: m.secret === true,
                            };
                        }
                    }
                }
                if (Array.isArray(data.stats.lifeCleared)) {
                    this.stats.lifeCleared = new Set(data.stats.lifeCleared.filter(Number.isInteger));
                }
                this.stats.secretStageDiscovered = data.stats.secretStageDiscovered === true;
                if (data.stats.stageBestScores && typeof data.stats.stageBestScores === 'object') {
                    this.stats.stageBestScores = { ...data.stats.stageBestScores };
                }
                this.stats.bestBossRushTime = data.stats.bestBossRushTime || 0;
                this.stats.bestTimeTrialTime = data.stats.bestTimeTrialTime || 0;
                // R611: Endless/relic persistence.
                this.stats.bestEndlessWave = data.stats.bestEndlessWave || 0;
                this.stats.relicsDrafted = data.stats.relicsDrafted || 0;
                // R615: Daily Challenge streak persistence.
                this.stats.dailyStreak = data.stats.dailyStreak || 0;
                this.stats.dailyStreakBest = data.stats.dailyStreakBest || 0;
                this.stats.lastDailyDay = data.stats.lastDailyDay || '';
                // Before R728 the clock skipped the five engine stages, so an
                // older best time could never be beaten. Let the next run set it.
                this.stats.bestCampaignTime = data.stats.bestCampaignTime || 0;
                this.stats.bestCampaignRank = data.stats.bestCampaignRank || '';
                // R279: konami unlock persists across sessions so the
                // user doesn't have to re-enter the code every time.
                this.stats.konamiUnlocked = data.stats.konamiUnlocked === true;
                // R565d: lifetime high-water tag count for FULL SET (R223).
                this.stats.tagsFound = Math.max(0, data.stats.tagsFound | 0);
                // R568f (slice 6): co-op stats. coopStagesCleared persists
                // as an Array of stage ids; everything else is a counter.
                if (Array.isArray(data.stats.coopStagesCleared)) {
                    this.stats.coopStagesCleared = new Set(data.stats.coopStagesCleared);
                }
                this.stats.coopSyncedSurvives    = data.stats.coopSyncedSurvives | 0;
                this.stats.coopTagBossWins       = data.stats.coopTagBossWins | 0;
                this.stats.coopCarryClears       = data.stats.coopCarryClears | 0;
                this.stats.coopMaxHandoffChain   = data.stats.coopMaxHandoffChain | 0;
                this.stats.coopSoloBossKills     = data.stats.coopSoloBossKills | 0;
                this.stats.coopBonziSoloStages   = data.stats.coopBonziSoloStages | 0;
                this.stats.coopClippySoloStages  = data.stats.coopClippySoloStages | 0;
                // R617: co-op skill-variant stats.
                this.stats.coopNoDamageStages    = data.stats.coopNoDamageStages | 0;
                this.stats.coopBestCombo         = data.stats.coopBestCombo | 0;
                this.stats.coopBestScore         = data.stats.coopBestScore | 0;
                this.stats.coopFlawlessCampaign  = data.stats.coopFlawlessCampaign === true;
                // R705: duo stats — same shape as the coop block above.
                // Pre-705 saves have none of these; defaults stand.
                if (Array.isArray(data.stats.duoStagesCleared)) {
                    this.stats.duoStagesCleared = new Set(data.stats.duoStagesCleared);
                }
                this.stats.duoTouchRevives       = Math.max(0, data.stats.duoTouchRevives | 0);
                this.stats.bestDuoEndlessWave    = Math.max(0, data.stats.bestDuoEndlessWave | 0);
                this.stats.bonziDefeated         = data.stats.bonziDefeated === true;
                if (Array.isArray(data.stats.bonziStagesCleared)) this.stats.bonziStagesCleared = new Set(data.stats.bonziStagesCleared.filter(Number.isInteger));
                for (const k of ['bonziBestBossRushTime', 'bonziBestTimeTrialTime', 'bonziBestCampaignTime']) this.stats[k] = Math.max(0, data.stats[k] | 0);
                this.stats.bonziBestCampaignRank = RANKS.includes(data.stats.bonziBestCampaignRank) ? data.stats.bonziBestCampaignRank : '';
                this.stats.bonziSightings        = Math.max(0, Math.min(999, Number(data.stats.bonziSightings) || 0));
                // R695: lifetime STATS-screen totals. Type-guard each field —
                // a save written by a pre-695 build simply has no life block.
                if (data.stats.life && typeof data.stats.life === 'object') {
                    const l = data.stats.life;
                    this.stats.life.kills  = Math.max(0, l.kills | 0);
                    this.stats.life.deaths = Math.max(0, l.deaths | 0);
                    this.stats.life.frames = Math.max(0, Math.floor(Number(l.frames) || 0));
                    if (l.weaponDamage && typeof l.weaponDamage === 'object') {
                        this.stats.life.weaponDamage = { ...l.weaponDamage };
                    }
                    if (l.stagePlays && typeof l.stagePlays === 'object') {
                        this.stats.life.stagePlays = { ...l.stagePlays };
                    }
                    // R702: mode split — merge only the three known buckets
                    // so pre-702 saves (no modeFrames) keep the zero default.
                    if (l.modeFrames && typeof l.modeFrames === 'object') {
                        for (const k of ['solo', 'tag', 'duo']) {
                            this.stats.life.modeFrames[k] =
                                Math.max(0, Math.floor(Number(l.modeFrames[k]) || 0));
                        }
                    }
                }
            }
            // Persist with the new schema version on next _save() so we don't
            // re-run the migration. _load doesn't write directly.
            this._needsMigrationSave = !data.schemaVersion;
        } catch (e) {
            console.warn('Achievement load failed:', e);
        }
    }

    // The second copy, if there is one.
    _kept(key = SECOND_KEY) {
        try { const k = JSON.parse(localStorage.getItem(key)); return isMap(k?.stats) ? this._sound(k) : null; } catch (e) { return null; }
    }
    // A copy without the fields that are not what they should be.
    _sound(data) {
        for (const k of Object.keys(data.stats)) if (k in this.stats && kind(data.stats[k]) !== kind(this.stats[k])) delete data.stats[k];
        return data;
    }

    _save() {
        try {
            const kept = this._kept(), first = this._kept(STORAGE_KEY), mine = {
                // R705 added the duo stat block — additive with zero/empty
                // defaults. R728 changed what bestCampaignTime measures, and
                // _load drops the value from any save older than that.
                schemaVersion: 728,
                unlocked: Array.from(this.unlocked),
                stats: {
                    bestScore: this.stats.bestScore,
                    furthestStage: this.stats.furthestStage || 1,
                    stageMedals: this.stats.stageMedals,
                    lifeCleared: Array.from(this.stats.lifeCleared),
                    secretStageDiscovered: this.stats.secretStageDiscovered,
                    stageBestScores: this.stats.stageBestScores,
                    bestBossRushTime: this.stats.bestBossRushTime,
                    bestTimeTrialTime: this.stats.bestTimeTrialTime,
                    bestEndlessWave: this.stats.bestEndlessWave || 0,
                    relicsDrafted: this.stats.relicsDrafted || 0,
                    dailyStreak: this.stats.dailyStreak || 0,
                    dailyStreakBest: this.stats.dailyStreakBest || 0,
                    lastDailyDay: this.stats.lastDailyDay || '',
                    bestCampaignTime: this.stats.bestCampaignTime || 0,
                    bestCampaignRank: this.stats.bestCampaignRank || '',
                    konamiUnlocked: this.stats.konamiUnlocked || false,
                    // R565d: tagsFound is a high-water-mark per R223 (paperclip
                    // dog tags). Was being set in memory by _onStageClear and
                    // immediately lost on page reload because _save didn't
                    // persist it. Now schemaVersion bumped 301→302 so the
                    // _load migration can pick it up cleanly.
                    tagsFound: this.stats.tagsFound || 0,
                    // R568f (slice 6): co-op-only stat counters.
                    coopStagesCleared: Array.from(this.stats.coopStagesCleared || []),
                    coopSyncedSurvives:    this.stats.coopSyncedSurvives | 0,
                    coopTagBossWins:       this.stats.coopTagBossWins | 0,
                    coopCarryClears:       this.stats.coopCarryClears | 0,
                    coopMaxHandoffChain:   this.stats.coopMaxHandoffChain | 0,
                    coopSoloBossKills:     this.stats.coopSoloBossKills | 0,
                    coopBonziSoloStages:   this.stats.coopBonziSoloStages | 0,
                    coopClippySoloStages:  this.stats.coopClippySoloStages | 0,
                    // R617: co-op skill-variant stats.
                    coopNoDamageStages:    this.stats.coopNoDamageStages | 0,
                    coopBestCombo:         this.stats.coopBestCombo | 0,
                    coopBestScore:         this.stats.coopBestScore | 0,
                    coopFlawlessCampaign:  this.stats.coopFlawlessCampaign === true,
                    // R705: duo stat counters.
                    duoStagesCleared: Array.from(this.stats.duoStagesCleared || []),
                    duoTouchRevives:       this.stats.duoTouchRevives | 0,
                    bestDuoEndlessWave:    this.stats.bestDuoEndlessWave | 0,
                    bonziDefeated:         this.stats.bonziDefeated === true,
                    bonziStagesCleared:     Array.from(this.stats.bonziStagesCleared),
                    bonziBestBossRushTime:  this.stats.bonziBestBossRushTime,
                    bonziBestTimeTrialTime: this.stats.bonziBestTimeTrialTime,
                    bonziBestCampaignTime:  this.stats.bonziBestCampaignTime,
                    bonziBestCampaignRank:  this.stats.bonziBestCampaignRank,
                    bonziSightings:        this.stats.bonziSightings || 0,
                    // R695: lifetime STATS-screen totals.
                    life: this.stats.life,
                },
            };
            let all = kept ? together(mine, kept) : mine;
            if (first?.schemaVersion >= 728) all = together(all, first);      // what an older tab has won since
            const save = JSON.stringify(all);
            localStorage.setItem(STORAGE_KEY, save);
            localStorage.setItem(SECOND_KEY, save);
        } catch (e) {}
    }

    // R695: one lifetime death for the STATS screen. Called at every
    // player-death site (platformer, doom, fps, beat-em-up, turret). Saves
    // immediately — deaths are rare enough that a write per death is cheap,
    // and it means a death right before closing the tab still counts.
    countLifeDeath() {
        this.stats.life.deaths++;
        this._save();
    }

    // Record a clear that outlives the run, then check what it unlocks.
    creditClear(stage) {
        this.stats.lifeCleared.add(stage);
        this._save();
        return this.update({});
    }

    // Update stats and check unlocks. Returns array of newly unlocked entries.
    update(snapshot) {
        Object.assign(this.stats, snapshot);
        if (snapshot.stagesCleared) this.stats.stagesCleared = snapshot.stagesCleared;
        const newly = [];
        for (const a of ACHIEVEMENT_LIST) {
            if (this.unlocked.has(a.id)) continue;
            try {
                if (a.gate(this.stats)) {
                    this.unlocked.add(a.id);
                    this.banner.push({ id: a.id, age: 0 });
                    newly.push(a);
                }
            } catch (e) {}
        }
        if (newly.length) {
            this._save();
            // R364/R670: one 'achievement' sting per update() batch — the
            // banner queue (R562) reveals entries one at a time, so per-entry
            // chimes just stacked into a louder blob. Firing it here (not at
            // call sites) means every unlock path sounds identical; the
            // stage-clear path in game.js used to layer its own 'achievement'
            // on top of a per-unlock 'unlock' from this loop.
            try { audio.sfx?.('achievement'); } catch (_) {}
        }
        return newly;
    }

    tickBanner() {
        // R562: SEQUENTIAL queue — only the FRONT banner ages. When it
        // hits 300f (5s) it shifts off and the next one starts ticking.
        // Previously all banners aged in parallel and the 2nd+ would
        // expire silently before they ever got display time.
        if (this.banner.length === 0) return;
        const front = this.banner[0];
        front.age++;
        if (front.age >= 300) {
            this.banner.shift();
            // Reset the new front's age so its slide-in animation
            // (gated on age < 20) plays fresh.
            if (this.banner.length > 0) this.banner[0].age = 0;
        }
    }

    activeBanner() {
        return this.banner[0] || null;
    }

    get(id) { return ACHIEVEMENT_LIST.find(a => a.id === id); }
    isUnlocked(id) { return this.unlocked.has(id); }
}

export const achievements = new Achievements();
