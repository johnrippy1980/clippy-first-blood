// R731: the score server stores only what the game sends, and a daily or weekly
// run only for a date a player can really have.
//
// A post with a wrong signature used to be stored, with any extra data in it, and
// 99999999 or a day in 2030 was as good a date as today. The other half matters as
// much: runs signed by the real client must still get through, from every time zone,
// late ones included, and a player whose run is turned down is told why.
// No browser, no server, no database: the driver is a stub.
import { createHash } from 'node:crypto';
import { register } from 'node:module';

const fails = [];
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) fails.push(name);
};

// --- the real handler on a stub driver
const js = (code) => 'data:text/javascript,' + encodeURIComponent(code);
register(js(`export async function resolve(s, c, next) {
    return s === '@neondatabase/serverless'
        ? { url: ${JSON.stringify(js('export const neon = () => (...a) => globalThis.__sql(...a);'))}, shortCircuit: true }
        : next(s, c);
}`));
process.env.DATABASE_URL = 'postgres://stub.invalid/none';
let rows = [];
const asked = [];                                       // how the boards are read
globalThis.__sql = async (strings, ...v) => {
    const text = strings.join('?').trim();
    if (text.startsWith('INSERT')) {
        rows.push({ runId: v[0], mode: v[2], checkpoints: v[6], verified: v[7], dailyKey: v[8], bytes: JSON.stringify(v).length });
        return [{ id: 1, verified: v[7] }];
    }
    if (text.startsWith('SELECT name')) asked.push(text.replace(/\s+/g, ' '));
    return text.includes('COUNT') ? [{ better: 0, total: 1 }] : [];
};
const { default: handler } = await import('../../api/runs.js');
let ip = 0;
async function call(method, { query = {}, body } = {}) {
    const out = { status: 200 };
    const res = { setHeader() {}, status(c) { out.status = c; return this; }, json(o) { out.body = o; return this; }, end() { return this; } };
    await handler({ method, query, body, headers: { 'x-forwarded-for': `10.0.0.${++ip}` }, socket: {} }, res);
    return out;
}
const sign = (b) => ({ ...b, hash: createHash('sha256').update(`${b.runId}|${b.mode}|${b.score}|${b.timeFrames}|${b.stagesCleared}|${b.checkpoints.map((c) => `${c.key}:${c.frame}`).join('|')}|clippy-bonzi-1997`).digest('hex') });
const run = (o = {}) => sign({ runId: 'r-1', name: 'TST', mode: 'any', score: 1000, timeFrames: 40000, stagesCleared: 15, checkpoints: [{ key: 'stage13', frame: 40000 }], ...o });
const post = async (body) => { rows = []; return call('POST', { body }); };

// --- what is stored
let r = await post({ ...run(), hash: 'f'.repeat(64) });
check('a run with a wrong signature is answered but not stored', r.status === 200 && r.body.ok && r.body.verified === false && !rows.length, `${r.status} ${JSON.stringify(r.body)}, ${rows.length} rows`);
r = await post({ ...run({ score: 9e6 }), hash: 'nope' });
check('also when its score is impossible as well', r.status === 200 && r.body.verified === false && !rows.length, `${rows.length} rows`);
r = await post(run({ score: 9e6 }));
check('a signed but impossible run stays stored for review', r.body.verified === false && r.body.reason === 'score_too_high' && rows[0]?.verified === false, JSON.stringify(r.body));
const junk = 'x'.repeat(3500);
r = await post(run({ checkpoints: [{ key: 'stage13', frame: 40000, junk }], junk }));
check('extra fields are left out', r.body.verified && rows[0]?.checkpoints === '[{"key":"stage13","frame":40000}]', `${rows[0]?.bytes} bytes stored`);
r = await post(run({ checkpoints: [{ key: 'k'.repeat(60), frame: 40000 }] }));
check('a checkpoint name no build of the game uses is refused', r.status === 400 && !rows.length, `${r.status} ${r.body.error}`);

// --- R733: a run of Bonzi's says so in its first entry. It is stored like the others, and
// every board is read with it; a run without entries, or an old one, is Clippy's.
const mark = { key: 'bonzi', frame: 0 };
for (const [mode, o] of Object.entries({ any: {}, timeTrial: { stagesCleared: 1, checkpoints: [mark, { key: 'timeTrial', frame: 40000 }] }, endless: { stagesCleared: 80, timeFrames: 80 * 900, checkpoints: [mark, ...Array.from({ length: 62 }, (_, i) => ({ key: `wave${i + 19}`, frame: (i + 19) * 900 })), { key: 'death', frame: 80 * 900 }] } })) {
    r = await post(run({ mode, checkpoints: [mark, { key: 'stage13', frame: 40000 }], ...o }));
    check(`a run of Bonzi's is ranked: ${mode}`, r.body.verified && JSON.parse(rows[0]?.checkpoints || '[]')[0]?.key === 'bonzi', JSON.stringify(r.body));
}
for (const query of [{ mode: 'any' }, { mode: 'timeTrial' }, { mode: 'endless' }, { mode: 'weekly', day: '2026W52' }]) await call('GET', { query });
check('each board is read with who played', asked.length === 4 && asked.every((t) => t.includes("COALESCE(checkpoints->0->>'key' = 'bonzi', false) AS bonzi FROM cfb_runs")), `${asked.length} boards`);

// --- dates. The server's clock is ours; it counts in UTC.
const realNow = Date.now;
const clock = (iso) => { const t = Date.parse(iso); Date.now = () => t; };
const dated = async (mode, dailyKey) => { const a = await post({ ...run({ mode }), dailyKey }); return a.status === 200 && a.body.verified && rows[0]?.dailyKey === dailyKey; };
clock('2026-12-26T12:00:00Z');
for (const [mode, yes, no] of [
    ['daily', ['20261226', '20261227', '20261225', '20261001', '20260101'], ['20261228', '20300101', '99999999', '00000000', '20260231', '20261301', '20261200', '20200101']],
    ['weekly', ['2026W52', '2026W51', '2026W53', '2026W01'], ['2027W01', '2030W01', '9999W10', '0000W01', '2025W53', '2020W10']],
]) {
    // Monday 28 December opens week 53, and that is two days ahead on the 26th.
    if (mode === 'weekly') clock('2026-12-27T12:00:00Z');
    const lost = [], let_in = [];
    for (const k of yes) if (!(await dated(mode, k))) lost.push(k);
    for (const k of no) if (await dated(mode, k)) let_in.push(k);
    check(`${mode}: real dates up to tomorrow are taken`, !lost.length, lost.length ? 'refused ' + lost.join() : yes.join());
    check(`${mode}: future, impossible and long gone ones are not`, !let_in.length, let_in.length ? 'taken ' + let_in.join() : no.join());
}
r = await call('GET', { query: { mode: 'daily', day: '20200101' } });
check('an old board can still be read', r.status === 200 && Array.isArray(r.body.entries));

// --- the real client, through the real handler
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
let online = true;
globalThis.fetch = async (url, { method = 'GET', body } = {}) => {
    if (!online) throw new Error('offline');
    const a = await call(method, { body });
    return { ok: a.status < 400, status: a.status, json: async () => a.body };
};
const { leaderboard } = await import('../../src/leaderboard.js');
const { dailyChallenge } = await import('../../src/daily.js');

// Three and a half years, at all hours, at both ends of the world's clocks.
const refused = [];
let tried = 0;
for (let t = Date.UTC(2026, 5, 1); t < Date.UTC(2030, 0, 10); t += 31 * 3600e3) {
    Date.now = () => t;
    for (const zone of [-12, 14]) {
        const there = new Date(t + zone * 3600e3);
        const local = new Date(there.getUTCFullYear(), there.getUTCMonth(), there.getUTCDate(), 12);
        for (const [mode, key] of [['daily', dailyChallenge.todayKey(local)], ['weekly', dailyChallenge.weeklyKey(local)]]) {
            tried++;
            if (!(await dated(mode, key))) refused.push(`${key} at ${new Date(t).toISOString()}`);
        }
    }
}
check('no player is refused for living far east or west', !refused.length, `${tried} posts, ${refused.length} refused ${refused.slice(0, 3).join(', ')}`);

clock('2026-12-26T12:00:00Z');
const trail = (n, key) => Array.from({ length: n }, (_, i) => ({ key: key + (i + 1), frame: (i + 1) * 3000 }));
const waves = [...trail(80, 'wave').slice(-63), { key: 'death', frame: 240500 }];
const honest = {
    any: { stagesCleared: 15, timeFrames: 45000, checkpoints: trail(15, 'stage') },
    daily: { stagesCleared: 15, timeFrames: 45000, checkpoints: trail(15, 'stage'), dailyKey: '20261226' },
    weekly: { stagesCleared: 15, timeFrames: 45000, checkpoints: trail(15, 'stage'), dailyKey: '2026W52' },
    timeTrial: { stagesCleared: 1, timeFrames: 2400, checkpoints: [{ key: 'timeTrial', frame: 2400 }] },
    endless: { stagesCleared: 80, timeFrames: 240500, checkpoints: waves },
};
for (const [mode, o] of Object.entries(honest)) {
    rows = [];
    r = await leaderboard.submit({ runId: leaderboard.newRunId(), name: 'TST', mode, score: 54321, ...o });
    check(`${mode}: what the game sends is ranked and stored whole`, r.ok && r.verified && r.rank === 1 && rows[0]?.checkpoints === JSON.stringify(o.checkpoints), `${rows[0]?.bytes} bytes`);
}

online = false;
r = await leaderboard.submit({ runId: 'r-late', name: 'TST', mode: 'daily', score: 1, ...honest.daily });
online = true; rows = [];
clock('2027-03-26T12:00:00Z');
await leaderboard.sendPending();
check('a daily run that could not be sent still counts three months later', r.willRetry && rows[0]?.verified && rows[0].dailyKey === '20261226' && !store.has('clippy_lb_pending'), JSON.stringify(rows[0]?.dailyKey));

// A device that thinks it is 2030: told once, and not tried again for ever.
rows = [];
r = await leaderboard.submit({ runId: 'r-2030', name: 'TST', mode: 'daily', score: 1, ...honest.daily, dailyKey: '20300101' });
check('a run turned down for its date says so to the game', !r.ok && !r.willRetry && r.error === 'bad_date' && !rows.length && !store.has('clippy_lb_pending'), JSON.stringify(r));
Date.now = realNow;
process.exit(fails.length ? 1 : 0);
