// Light anti-cheat: validate a run's checkpoint trail is internally
// consistent and that the client-sent hash matches a server recomputation.
// This is the "light version" — it stops casual fake submissions (someone
// POSTing score=99999, time=1), not a determined attacker. Suspicious runs
// that carry the game's signature are stored with verified=false rather than
// rejected: no board shows them, but they can be reviewed manually. A run whose
// signature does not match was not made by the game and is not stored at all.
import { createHash } from 'node:crypto';

// Must match the secret used client-side to sign submissions. Not a real
// secret (it ships in the bundle) — it only raises the bar past trivial.
const SIGN_SALT = process.env.CFB_SIGN_SALT || 'clippy-bonzi-1997';

const MODES = new Set(['any', 'hundred', 'bossRush', 'timeTrial', 'daily', 'weekly', 'endless']);

// Modes whose runs are partitioned onto a sub-board by a routing key.
// daily → YYYYMMDD, weekly → <isoYear>W<ww>. Kept here so the API and
// validator agree on which modes require a partition key.
const PARTITIONED_MODES = new Set(['daily', 'weekly']);

// --- Plausibility ceilings ----------------------------------------------
// These reject physically-impossible magnitudes regardless of a valid hash.
// The signing salt ships in the bundle, so a determined faker can produce a
// matching hash for any payload; bounds are the layer that stops "score:
// 99999999, time: 1" even when correctly signed. Set generously above any
// real human run so legitimate players are never flagged.

// Hard cap on score. Real runs land well under 1M; allow a wide margin for
// combo-heavy beat-em-up / FPS clears before calling a submission fake.
const SCORE_MAX = 5_000_000;
// Hard cap on run length: ~3 hours at 60fps. Anything longer is an AFK/idle
// artifact, not a competitive run.
const TIME_MAX = 3 * 60 * 60 * 60;          // 648,000 frames
// Sustained scoring rate ceiling. Even the densest combo corridors don't
// average anywhere near this over a whole run; a tiny-time/huge-score fake
// blows past it. 1200 pts/frame ≈ 72,000 pts/sec.
const MAX_SCORE_PER_FRAME = 1200;
// Per-mode maximum stages a run can legitimately clear. The campaign is 13
// numbered stages plus 3B (HOLD THE LINE) and 4B (BLOCK 11), which every run
// passes through, plus the optional Recycle Bin: 16. The post-game modes have
// their own fixed structures. Used to reject inflated stagesCleared. Modes
// absent here fall back to a generous default.
const MODE_MAX_STAGES = {
    any: 16, hundred: 16, daily: 16, weekly: 16,
    bossRush: 13, timeTrial: 13,
    // R692: endless carries WAVES in stagesCleared. A wave cycle is ≥~400
    // frames (spawn drip + 150-frame breather), so TIME_MAX already bounds a
    // real run to ~1600 waves; 500 sits far above any human run while still
    // rejecting "wave 99999" junk.
    endless: 500,
};
const DEFAULT_MAX_STAGES = 30;              // covers side/post-game tiles
// A checkpoint trail has at most a few entries per stage (stage-enter + boss,
// etc.). Cap relative to stages so a 1-stage run can't ship a 64-deep trail.
const MAX_CHECKPOINTS_PER_STAGE = 6;
const MIN_CHECKPOINT_BUDGET = 8;            // floor so short runs aren't over-tight
// Absolute ceiling on trail length, independent of stage count. The API also
// slices the array to this before hashing; rejecting here with a clear reason
// (rather than letting a >cap trail slip through to a confusing hash_mismatch)
// keeps the failure legible. A full 13-stage run is well under this.
const MAX_CHECKPOINTS = 64;

// Shortest possible time in the timed modes, set to catch fakes and never an
// honest record. An Endless wave ends with a 150-frame breather. The Time Trial
// boss waits 1440px in, which alone is 12 seconds at a run.
const MIN_FRAMES_PER_WAVE = 150;
const MIN_TIME_TRIAL = 8 * 60;

// Shape check for a parsed submission: returns an error code, or null if every
// value can be stored. Whether the run is believable is validateRun's job.
const INT_MAX = 2_147_483_647;               // Postgres INTEGER
const CLEAN = /^[\w .:-]{1,64}$/;
const CHECKPOINT_KEY = /^\w{1,24}$/;         // the game sends stage4, wave12, timeTrial, death
export function malformed(run) {
    if (!MODES.has(run.mode)) return 'unknown_mode';
    if (!CLEAN.test(run.runId)) return 'bad_run_id';
    for (const n of [run.score, run.timeFrames, run.stagesCleared]) {
        if (!Number.isInteger(n) || Math.abs(n) > INT_MAX) return 'out_of_range';
    }
    for (const c of run.checkpoints) {
        if (!c || typeof c !== 'object' || typeof c.key !== 'string' || !CHECKPOINT_KEY.test(c.key) || !Number.isFinite(c.frame)) return 'bad_checkpoint';
    }
    return null;
}

// Recompute the submission hash the same way the client does.
export function computeHash({ runId, mode, score, timeFrames, stagesCleared, checkpoints }) {
    const trail = (checkpoints || [])
        .map((c) => `${c.key}:${c.frame}`)
        .join('|');
    const payload = `${runId}|${mode}|${score}|${timeFrames}|${stagesCleared}|${trail}|${SIGN_SALT}`;
    return createHash('sha256').update(payload).digest('hex');
}

export const isSigned = (run) => run.hash === computeHash(run);

// Returns { verified: boolean, reason?: string }. Never throws on bad data —
// returns verified:false so a signed run is stored but flagged.
export function validateRun(run) {
    const { mode, score, timeFrames, stagesCleared, checkpoints } = run;

    if (!MODES.has(mode)) return { verified: false, reason: 'unknown_mode' };
    if (!Number.isFinite(score) || score < 0) return { verified: false, reason: 'bad_score' };
    if (!Number.isFinite(timeFrames) || timeFrames <= 0) return { verified: false, reason: 'bad_time' };
    if (!Number.isFinite(stagesCleared) || stagesCleared < 0) {
        return { verified: false, reason: 'bad_stages' };
    }

    // Absolute magnitude ceilings — reject impossible values even when the
    // hash matches (the salt is public, so a valid hash proves nothing about
    // honesty). These sit far above any real run.
    if (score > SCORE_MAX) return { verified: false, reason: 'score_too_high' };
    if (timeFrames > TIME_MAX) return { verified: false, reason: 'time_too_high' };
    const maxStages = MODE_MAX_STAGES[mode] ?? DEFAULT_MAX_STAGES;
    if (stagesCleared > maxStages) return { verified: false, reason: 'stages_too_high' };

    // Absolute trail-length ceiling, checked BEFORE the hash. The API slices
    // checkpoints to MAX_CHECKPOINTS before recomputing the hash, so an
    // oversized trail would otherwise surface as a misleading hash_mismatch;
    // reject it here with a clear reason instead.
    const cps = Array.isArray(checkpoints) ? checkpoints : [];
    if (cps.length > MAX_CHECKPOINTS) return { verified: false, reason: 'trail_too_long' };

    // Hash must match — proves the trail wasn't hand-edited after signing.
    if (!isSigned(run)) return { verified: false, reason: 'hash_mismatch' };

    if (cps.length === 0) return { verified: false, reason: 'no_checkpoints' };

    // Checkpoint trail can't be deeper than a few entries per stage cleared —
    // a 1-stage run shipping a 64-deep trail is fabricated padding.
    const cpBudget = Math.max(MIN_CHECKPOINT_BUDGET,
        (stagesCleared + 1) * MAX_CHECKPOINTS_PER_STAGE);
    if (cps.length > cpBudget) return { verified: false, reason: 'trail_too_long' };

    // Frames must be monotonically non-decreasing — checkpoint N can't happen
    // before checkpoint N-1 — and must sit within the run's own timeline.
    for (let i = 0; i < cps.length; i++) {
        const f = cps[i].frame;
        if (!Number.isFinite(f) || f < 0) return { verified: false, reason: 'bad_frame' };
        if (f > timeFrames + 1200) return { verified: false, reason: 'frame_after_end' };
        if (i > 0 && f < cps[i - 1].frame) return { verified: false, reason: 'out_of_order' };
    }

    // The final checkpoint frame should match the reported run time (within a
    // small slop for the post-boss cinematic frames).
    const lastFrame = cps[cps.length - 1].frame;
    if (Math.abs(lastFrame - timeFrames) > 1200) {
        return { verified: false, reason: 'time_trail_mismatch' };
    }

    // Sustained scoring-rate ceiling — catches "huge score, tiny time" fakes
    // for every mode (not just full Any% clears). No legitimate run averages
    // anywhere near MAX_SCORE_PER_FRAME over its full length.
    if (score / timeFrames > MAX_SCORE_PER_FRAME) {
        return { verified: false, reason: 'score_rate_impossible' };
    }

    if (mode === 'timeTrial' && timeFrames < MIN_TIME_TRIAL) return { verified: false, reason: 'impossible_speed' };
    if (mode === 'endless' && timeFrames < stagesCleared * MIN_FRAMES_PER_WAVE) return { verified: false, reason: 'impossible_speed' };

    // Reject physically impossible speeds: a full Any% run touches every main
    // stage; fewer than ~30s total is not humanly plausible for a real clear.
    if (mode === 'any' && stagesCleared >= 13 && timeFrames < 30 * 60) {
        return { verified: false, reason: 'impossible_speed' };
    }

    return { verified: true };
}

// Normalize a partition key for a partitioned mode. daily keys are 8 digits
// (YYYYMMDD); weekly keys are "<isoYear>W<ww>" (e.g. 2026W22). Returns the
// cleaned key, or null if it doesn't fit the mode's shape.
function partitionKey(mode, raw) {
    const s = String(raw ?? '').toUpperCase();
    if (mode === 'daily') {
        const d = s.replace(/[^0-9]/g, '').slice(0, 8);
        return d.length === 8 ? d : null;
    }
    if (mode === 'weekly') {
        const m = s.replace(/[^0-9W]/g, '').match(/^(\d{4})W(\d{2})$/);
        if (!m) return null;
        const wk = parseInt(m[2], 10);
        if (wk < 1 || wk > 53) return null;
        return `${m[1]}W${m[2]}`;
    }
    return null;
}

// May a run still be posted to this daily or weekly board? The key is the
// player's local date, which is at most one day ahead of the server's. Looking
// back, the game keeps a run it could not send until its next visit however long
// that takes, so the window is a year. `key` comes from partitionKey.
const DAY_MS = 86_400_000;
const DAYS_BACK = 366;
export function openForPosting(mode, key, now = Date.now()) {
    const today = Math.floor(now / DAY_MS) * DAY_MS;
    const year = Number(key.slice(0, 4));
    let first, last;
    if (mode === 'daily') {
        first = last = Date.UTC(year, Number(key.slice(4, 6)) - 1, Number(key.slice(6)));
        // The 31st of February would silently become a day in March.
        if (Number.isNaN(first) || new Date(first).toISOString().slice(0, 10).replaceAll('-', '') !== key) return false;
    } else {
        // Monday to Sunday. 4 January is always in week 1, and a week belongs to
        // the year its Thursday is in, so not every year has a week 53.
        const jan4 = Date.UTC(year, 0, 4);
        first = jan4 + ((Number(key.slice(5)) - 1) * 7 - (new Date(jan4).getUTCDay() + 6) % 7) * DAY_MS;
        last = first + 6 * DAY_MS;
        if (new Date(first + 3 * DAY_MS).getUTCFullYear() !== year) return false;
    }
    return first <= today + DAY_MS && last >= today - DAYS_BACK * DAY_MS;
}

export { MODES, PARTITIONED_MODES, MAX_CHECKPOINTS, partitionKey };
