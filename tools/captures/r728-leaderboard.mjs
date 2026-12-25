// R728: the score server refuses what it cannot store, recovers from a database
// hiccup, and the game keeps a run it could not post. No real server or database:
// the driver is a stub and /api is intercepted.
// @probe-timeout 60000
import { createHash } from 'node:crypto';
import { register } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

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
const log = [];
let behave = () => [];
globalThis.__sql = async (strings, ...values) => {
    const text = strings.join('?').trim().replace(/\s+/g, ' ');
    log.push(text.split(' ').slice(0, 2).join(' '));
    return behave(text, values);
};
const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const { default: handler } = await import(pathToFileURL(join(root, 'api/runs.js')));
console.error = () => {};
let ip = 0;
async function call(method, { query = {}, body } = {}) {
    log.length = 0;
    const out = { status: 200, headers: {} };
    const res = {
        setHeader: (k, v) => { out.headers[k.toLowerCase()] = v; },
        status(c) { out.status = c; return this; }, json(o) { out.body = o; return this; }, end() { return this; },
    };
    await handler({ method, query, body, headers: { 'x-forwarded-for': `10.0.0.${++ip}` }, socket: {} }, res);
    return { ...out, sql: [...log] };
}
const run = (o = {}) => {
    const b = { runId: 'r-test-1', name: 'TST', mode: 'any', score: 1000, timeFrames: 40000, stagesCleared: 15, checkpoints: [{ key: 'stage13', frame: 40000 }], ...o };
    const trail = b.checkpoints.map((c) => `${c?.key}:${c?.frame}`).join('|');
    b.hash = createHash('sha256').update(`${b.runId}|${b.mode}|${b.score}|${b.timeFrames}|${b.stagesCleared}|${trail}|clippy-bonzi-1997`).digest('hex');
    return b;
};
const working = (text, values) => (text.startsWith('INSERT') ? [{ id: 1, verified: values[7] }] : text.includes('COUNT') ? [{ better: 0, total: 1 }] : []);

behave = working;
let r = await call('GET', { query: { mode: 'any' } });
check('reading a board takes one query and may be cached briefly', r.status === 200 && r.sql.length === 1 && /s-maxage/.test(r.headers['cache-control']), r.sql.join(', '));
r = await call('POST', { body: run() });
check('a full 15-stage campaign is accepted', r.status === 200 && r.body.verified && r.body.rank === 1, JSON.stringify(r.body));
for (const [what, body] of [['a score too big to store', run({ score: 3e9 })], ['an infinite time', '{"runId":"r-1","mode":"any","timeFrames":1e999}'],
    ['an empty checkpoint', { ...run(), checkpoints: [null] }], ['an unknown board', run({ mode: 'nope' })], ['"null"', 'null'], ['a list', []]]) {
    r = await call('POST', { body });
    check(`${what} is refused without touching the database`, r.status === 400 && !r.sql.length, `${r.status} ${r.body?.error}`);
}
r = await call('POST', { body: run({ mode: 'timeTrial', timeFrames: 1, stagesCleared: 1, checkpoints: [{ key: 'timeTrial', frame: 1 }] }) });
check('a one-frame Time Trial does not reach the board', r.status === 200 && r.body.verified === false, r.body.reason);
r = await call('POST', { body: run({ mode: 'timeTrial', timeFrames: 1500, stagesCleared: 1, checkpoints: [{ key: 'timeTrial', frame: 1500 }] }) });
check('a 25-second Time Trial does', r.body.verified === true, JSON.stringify(r.body));

let made = false;
behave = (text, values) => {
    if (/^(CREATE|ALTER)/.test(text)) { made = true; return []; }
    if (!made) throw Object.assign(new Error('relation "cfb_runs" does not exist'), { code: '42P01' });
    return working(text, values);
};
r = await call('GET', { query: { mode: 'any' } });
check('a missing table is created on first use', r.status === 200 && made);
let down = true;
behave = (text, values) => { if (down) throw new Error('connect ECONNREFUSED db-host.internal:5432'); return working(text, values); };
r = await call('GET', { query: { mode: 'any' } });
check('a database error does not leak details', r.status === 500 && !/db-host|ECONN/.test(JSON.stringify(r.body)), JSON.stringify(r.body));
down = false;
r = await call('GET', { query: { mode: 'any' } });
check('and the next request works again', r.status === 200);

// --- the game keeps what it could not post
const browser = await chromium.launch();
const page = await (await browser.newContext()).newPage();
let mode = 'down';
const posts = [];
await page.route('**/api/runs**', (route) => {
    if (route.request().method() !== 'POST') return route.fulfill({ json: { entries: [] } });
    posts.push(route.request().postDataJSON().runId);
    if (mode === 'down') return route.fulfill({ status: 503, json: { error: 'busy' } });
    if (mode === 'offline') return route.abort();
    return route.fulfill({ json: { ok: true, verified: true, rank: 3, total: 9 } });
});
const open = async () => { await page.goto('http://localhost:8765/?art=lazy', { waitUntil: 'commit' }); await page.waitForFunction(() => window.__game?.assetsReady, null, { timeout: 40000 }); };
await open();
const send = (id) => page.evaluate((runId) => window.__leaderboard.submit({ runId, name: 'TST', mode: 'endless', score: 10, timeFrames: 9000, stagesCleared: 4, checkpoints: [{ key: 'wave4', frame: 9000 }] }), id);
const a = await send('r-a');
mode = 'offline';
const b = await send('r-b');
check('a failed post is reported as waiting', a.willRetry && b.willRetry && !a.ok, JSON.stringify(a));
mode = 'up'; posts.length = 0;
await open();
await page.waitForFunction(() => !localStorage.getItem('clippy_lb_pending'), null, { timeout: 8000 }).catch(() => {});
check('both runs are sent on the next visit, once each', posts.join() === 'r-a,r-b' && !(await page.evaluate(() => localStorage.getItem('clippy_lb_pending'))), posts.join());
await browser.close();
process.exit(fails.length ? 1 : 0);
