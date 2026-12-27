// /api/runs — leaderboard read + submit.
//   GET  /api/runs?mode=any&limit=20   → top runs for a board
//   POST /api/runs   { runId, name, mode, score, timeFrames,
//                      stagesCleared, checkpoints, hash }   → submit a run
import { withSchema } from './_db.js';
import { validateRun, isSigned, malformed, MODES, PARTITIONED_MODES, MAX_CHECKPOINTS, partitionKey, openForPosting } from './_validate.js';

// Score-ranked boards sort high→low; time-ranked boards sort fast→slow.
const TIME_RANKED = new Set(['timeTrial']);
// R692: wave-ranked boards (endless) sort by depth — stages_cleared carries
// the wave count, so deeper runs beat grindier shallow ones; score breaks ties.
const WAVE_RANKED = new Set(['endless']);

// Reject oversized POST bodies before parsing — a legit submission is well
// under 8KB (a 64-entry checkpoint trail is a few hundred bytes). Anything
// bigger is junk or an attempt to exhaust the function.
const MAX_BODY_BYTES = 8 * 1024;

// Best-effort per-IP rate limit. In-memory, so it only spans a warm function
// instance (resets on cold start) — not a hard guarantee, but it blunts burst
// floods from a single source without any external store. Sliding window.
const RATE_WINDOW_MS = 60 * 1000;
const RATE_MAX_POSTS = 20;                 // submissions per IP per minute
const _rate = new Map();                   // ip -> number[] (timestamps)

function rateLimited(ip) {
    const now = Date.now();
    const hits = (_rate.get(ip) || []).filter((t) => now - t < RATE_WINDOW_MS);
    hits.push(now);
    _rate.set(ip, hits);
    // Opportunistic cleanup so the map doesn't grow unbounded across IPs.
    if (_rate.size > 5000) {
        for (const [k, v] of _rate) {
            if (!v.length || now - v[v.length - 1] > RATE_WINDOW_MS) _rate.delete(k);
        }
    }
    return hits.length > RATE_MAX_POSTS;
}

function clientIp(req) {
    const xff = req.headers['x-forwarded-for'];
    if (typeof xff === 'string' && xff.length) return xff.split(',')[0].trim();
    return req.socket?.remoteAddress || 'unknown';
}

// Boards change slowly and everyone sees the same one, so let the edge answer
// repeat views. Players who just posted ask with a new address and skip this.
function cacheBriefly(res) {
    res.setHeader('Cache-Control', 'public, s-maxage=15, stale-while-revalidate=60');
}

function clampName(raw) {
    return String(raw ?? 'AAA')
        .toUpperCase()
        .replace(/[^A-Z0-9 ._-]/g, '')
        .slice(0, 16)
        .trim() || 'AAA';
}

export default async function handler(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') return res.status(204).end();

    try {
        if (req.method === 'GET') {
            const mode = String(req.query.mode || 'any');
            if (!MODES.has(mode)) return res.status(400).json({ error: 'unknown_mode' });
            let limit = parseInt(req.query.limit, 10);
            if (!Number.isFinite(limit) || limit < 1) limit = 20;
            if (limit > 100) limit = 100;

            // Partitioned boards (daily / weekly): one score-ranked board per
            // partition key. The client passes ?day=<key>; runs are filtered by
            // daily_key. daily → YYYYMMDD, weekly → <isoYear>W<ww>.
            if (PARTITIONED_MODES.has(mode)) {
                const key = partitionKey(mode, req.query.day);
                if (!key) return res.status(400).json({ error: 'bad_key' });
                const partRows = await withSchema((sql) => sql`
                    SELECT name, score, time_frames, stages_cleared, verified, created_at, COALESCE(checkpoints->0->>'key' = 'bonzi', false) AS bonzi
                    FROM cfb_runs
                    WHERE mode = ${mode} AND daily_key = ${key} AND verified = true
                    ORDER BY score DESC
                    LIMIT ${limit}`);
                cacheBriefly(res);
                return res.status(200).json({ mode, day: key, entries: partRows });
            }

            const rows = await withSchema((sql) => (TIME_RANKED.has(mode)
                ? sql`
                    SELECT name, score, time_frames, stages_cleared, verified, created_at, COALESCE(checkpoints->0->>'key' = 'bonzi', false) AS bonzi
                    FROM cfb_runs
                    WHERE mode = ${mode} AND verified = true
                    ORDER BY time_frames ASC
                    LIMIT ${limit}`
                : WAVE_RANKED.has(mode)
                ? sql`
                    SELECT name, score, time_frames, stages_cleared, verified, created_at, COALESCE(checkpoints->0->>'key' = 'bonzi', false) AS bonzi
                    FROM cfb_runs
                    WHERE mode = ${mode} AND verified = true
                    ORDER BY stages_cleared DESC, score DESC
                    LIMIT ${limit}`
                : sql`
                    SELECT name, score, time_frames, stages_cleared, verified, created_at, COALESCE(checkpoints->0->>'key' = 'bonzi', false) AS bonzi
                    FROM cfb_runs
                    WHERE mode = ${mode} AND verified = true
                    ORDER BY score DESC
                    LIMIT ${limit}`));

            cacheBriefly(res);
            return res.status(200).json({ mode, entries: rows });
        }

        if (req.method === 'POST') {
            // Burst guard — best-effort per-IP rate limit.
            if (rateLimited(clientIp(req))) {
                return res.status(429).json({ error: 'rate_limited' });
            }
            // Payload-size guard. Reject oversized bodies before JSON.parse so a
            // megabyte of garbage can't tie up the function. Works whether the
            // body arrives as a raw string or pre-parsed object.
            const rawBody = typeof req.body === 'string'
                ? req.body
                : (req.body != null ? JSON.stringify(req.body) : '');
            if (rawBody.length > MAX_BODY_BYTES) {
                return res.status(413).json({ error: 'payload_too_large' });
            }
            let body;
            try {
                body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
            } catch {
                return res.status(400).json({ error: 'bad_json' });
            }
            if (!body || typeof body !== 'object' || Array.isArray(body)) return res.status(400).json({ error: 'bad_json' });
            const run = {
                runId: String(body.runId || '').slice(0, 64),
                name: clampName(body.name),
                mode: String(body.mode || ''),
                score: Math.floor(Number(body.score) || 0),
                timeFrames: Math.floor(Number(body.timeFrames) || 0),
                stagesCleared: Math.floor(Number(body.stagesCleared) || 0),
                // Only what the game sends and signs; anything else is not stored.
                checkpoints: (Array.isArray(body.checkpoints) ? body.checkpoints : [])
                    .slice(0, MAX_CHECKPOINTS).map((c) => ({ key: c?.key, frame: c?.frame })),
                hash: String(body.hash || ''),
            };
            if (!run.runId) return res.status(400).json({ error: 'missing_run_id' });
            // Values the table cannot hold, or that no build of the game sends,
            // are turned away here. They used to reach the INSERT and come back
            // as a server error.
            const bad = malformed(run);
            if (bad) return res.status(400).json({ error: bad });

            // Partition key for daily/weekly boards. Stored in daily_key (a
            // generic partition column), NULL for unpartitioned modes. Not part
            // of the signed hash — it's a routing key, not a scored value.
            const dailyKey = PARTITIONED_MODES.has(run.mode)
                ? partitionKey(run.mode, body.dailyKey)
                : null;
            if (PARTITIONED_MODES.has(run.mode) && !dailyKey) {
                return res.status(400).json({ error: 'missing_partition_key' });
            }
            if (dailyKey && !openForPosting(run.mode, dailyKey)) {
                return res.status(400).json({ error: 'bad_date' });
            }

            const { verified, reason } = validateRun(run);
            // Not made by the game, so nothing worth a review. The answer is the
            // one any unverified run gets, so that no client keeps retrying.
            if (!isSigned(run)) {
                return res.status(200).json({ ok: true, verified: false, reason, rank: null, total: null });
            }

            // Upsert on run_id so a retry from a flaky connection doesn't
            // create duplicate board entries.
            const [saved] = await withSchema((sql) => sql`
                INSERT INTO cfb_runs
                    (run_id, name, mode, score, time_frames, stages_cleared, checkpoints, verified, daily_key)
                VALUES
                    (${run.runId}, ${run.name}, ${run.mode}, ${run.score},
                     ${run.timeFrames}, ${run.stagesCleared},
                     ${JSON.stringify(run.checkpoints)}::jsonb, ${verified}, ${dailyKey})
                ON CONFLICT (run_id) DO UPDATE SET
                    name = EXCLUDED.name,
                    score = EXCLUDED.score,
                    time_frames = EXCLUDED.time_frames,
                    stages_cleared = EXCLUDED.stages_cleared,
                    checkpoints = EXCLUDED.checkpoints,
                    verified = EXCLUDED.verified,
                    daily_key = EXCLUDED.daily_key
                RETURNING id, verified`);

            // R694: board rank for the just-saved run. Strictly-better count + 1
            // = standard competition ranking (ties share the best rank); total
            // includes this run since it's already upserted. One FILTER query
            // per board ordering. Only for verified runs — an unverified run
            // isn't on the board, so a rank would be a lie.
            let rank = null, total = null;
            if (saved.verified) {
                const [r] = await withSchema((sql) => (TIME_RANKED.has(run.mode)
                    ? sql`
                        SELECT COUNT(*) FILTER (WHERE time_frames < ${run.timeFrames})::int AS better,
                               COUNT(*)::int AS total
                        FROM cfb_runs
                        WHERE mode = ${run.mode} AND verified = true`
                    : WAVE_RANKED.has(run.mode)
                    ? sql`
                        SELECT COUNT(*) FILTER (WHERE stages_cleared > ${run.stagesCleared}
                                   OR (stages_cleared = ${run.stagesCleared} AND score > ${run.score}))::int AS better,
                               COUNT(*)::int AS total
                        FROM cfb_runs
                        WHERE mode = ${run.mode} AND verified = true`
                    : dailyKey
                    ? sql`
                        SELECT COUNT(*) FILTER (WHERE score > ${run.score})::int AS better,
                               COUNT(*)::int AS total
                        FROM cfb_runs
                        WHERE mode = ${run.mode} AND daily_key = ${dailyKey} AND verified = true`
                    : sql`
                        SELECT COUNT(*) FILTER (WHERE score > ${run.score})::int AS better,
                               COUNT(*)::int AS total
                        FROM cfb_runs
                        WHERE mode = ${run.mode} AND verified = true`));
                rank = r.better + 1;
                total = r.total;
            }

            return res.status(200).json({ ok: true, verified: saved.verified, reason, rank, total });
        }

        return res.status(405).json({ error: 'method_not_allowed' });
    } catch (err) {
        // Database errors can name hosts, tables and SQL. Keep them in the logs.
        console.error('leaderboard request failed:', err);
        return res.status(500).json({ error: 'server_error' });
    }
}
