// R731: when the game cannot start, the page says so and offers to reload.
//
// One missing file out of nearly sixty is enough, and the page went on saying
// "Loading the arsenal…" for ever. The start itself also waited for the title
// painting without a limit, 104 seconds when the server never answered.
// A slow line is not trouble: nothing may be said while files still arrive.
// Long waits run on a clock the test turns.
// @probe-timeout 60000
// @page-errors-expected
import { chromium } from 'playwright';

const URL0 = 'http://localhost:8765/?art=lazy';
const fails = [];
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) fails.push(name);
};
const browser = await chromium.launch();
async function open(block, { clock = false, waitUntil = 'commit' } = {}) {
    const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    await page.route('**/api/runs**', (route) => route.fulfill({ json: { ok: true, verified: true, entries: [] } }));
    if (clock) {
        // The turned clock brings a performance object that lists no files.
        await page.addInitScript(() => { window.__files = performance.getEntriesByType.bind(performance); });
        await page.clock.install();
        await page.addInitScript(() => { performance.getEntriesByType = window.__files; });
    }
    await block?.(page);
    await page.goto(URL0, { waitUntil });
    return page;
}
const look = (page) => page.evaluate(() => {
    const box = document.getElementById('load-failed');
    const seen = !!box?.checkVisibility();
    const mid = box?.querySelector('button')?.getBoundingClientRect();
    return {
        seen, text: seen ? box.querySelector('[role=alert]').textContent : '',
        button: seen && document.elementFromPoint(mid.x + mid.width / 2, mid.y + mid.height / 2)?.textContent,
        label: document.getElementById('scene-label').textContent, game: !!window.__game, scene: window.__game?.scene,
    };
});
// Every file that is going to come has come, however busy the computer is.
const settled = async (page) => {
    for (let n = 0, same = 0, i = 0; same < 4 && i < 120; i++) {
        await page.waitForTimeout(250);
        const now = await page.evaluate(() => performance.getEntriesByType('resource').length);
        same = now > 50 && now === n ? same + 1 : 0;
        n = now;
    }
};
const told = (s) => s.seen && /reload/i.test(s.text) && s.button === 'Reload' && !/Loading/.test(s.label);
const appears = (page) => page.waitForFunction(() => document.getElementById('load-failed')?.checkVisibility(), null, { timeout: 5000 }).catch(() => {});

async function missingFile() {
    let broken = true;
    const page = await open((p) => p.route('**/src/daily.js', (route) => (broken ? route.fulfill({ status: 404, body: 'gone' }) : route.continue())));
    await appears(page);
    const s = await look(page);
    check('a missing file: the page says so and offers to reload', told(s), JSON.stringify(s));
    broken = false;
    if (s.seen) await page.click('#load-failed button');
    await page.waitForFunction(() => window.__game?.scene === 'title', null, { timeout: 15000 }).catch(() => {});
    const again = await look(page);
    check('the button starts the game once the file is back', s.seen && again.scene === 'title' && !again.seen, JSON.stringify(again));
    await page.close();
}
async function mixedFiles() {
    const page = await open((p) => p.route('**/src/daily.js', (route) => route.fulfill({ contentType: 'text/javascript', body: 'export const other = 1;' })));
    await appears(page);
    const s = await look(page);
    check('files of two releases that do not fit: the same', told(s), JSON.stringify(s));
    await page.close();
}
async function slowLine() {
    // Three files come one after another, each after more than a minute.
    const held = [];
    const page = await open(async (p) => {
        for (const f of ['daily', 'ghost', 'hud']) await p.route(`**/src/${f}.js`, (route) => { held.push(route); });
    }, { clock: true });
    await settled(page);
    await page.clock.runFor(2000);
    const seen = [];
    for (let i = 0; i < 3; i++) {
        await page.clock.runFor(70000);
        seen.push((await look(page)).seen);
        await held.shift()?.continue();
        await page.waitForTimeout(400);
        await page.clock.runFor(1000);
    }
    await page.waitForFunction(() => window.__game, null, { timeout: 10000 }).catch(() => {});
    const s = await look(page);
    check('a slow line: nothing is said in three and a half minutes, and the game starts', s.game && !s.seen && !seen.includes(true), `${seen.join()} ${JSON.stringify(s)}`);
    await page.close();
}
async function neverAnswers() {
    let held;
    const page = await open((p) => p.route('**/src/daily.js', (route) => { held = route; }), { clock: true });
    await settled(page);
    await page.clock.runFor(100000);
    const s = await look(page);
    check('a file the server never answers for: told after a minute and a half', told(s), JSON.stringify(s));
    await held.continue();
    await page.waitForFunction(() => window.__game, null, { timeout: 10000 }).catch(() => {});
    await page.clock.runFor(1000);
    const late = await look(page);
    check('it goes away when the file comes after all', s.seen && late.game && !late.seen && !/Not loaded/.test(late.label), JSON.stringify(late));
    await page.close();
}
async function titlePainting() {
    let asked = 0, back = false;
    const page = await open((p) => p.route('**/scene_title.webp**', (route) => { asked++; if (back) route.continue(); }), { clock: true });
    await page.waitForFunction(() => window.__game, null, { timeout: 15000 });
    await page.clock.runFor(20000);
    const early = await look(page);
    await page.clock.runFor(8000);
    const s = await look(page);
    const drawn = await page.evaluate(() => {
        const d = document.getElementById('screen').getContext('2d').getImageData(0, 0, 256, 224).data;
        let lit = 0;
        for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 60) lit++;
        return lit;
    });
    check('without the title painting the start waits 25 seconds, not 104', asked > 0 && early.scene === 'boot' && s.scene === 'title' && drawn > 2000 && !s.seen, `after 20 s ${early.scene}, after 28 s ${s.scene}, ${drawn} px lit`);
    back = true;
    for (let i = 0; i < 20 && !(await page.evaluate(async () => (await import('/src/sprites.js')).sprites.has('title_bg'))); i++) {
        await page.clock.runFor(5000);
        await page.waitForTimeout(100);
    }
    check('and the painting is used when it does come', await page.evaluate(async () => (await import('/src/sprites.js')).sprites.has('title_bg')), `${asked} requests`);
    await page.close();
}
async function normal() {
    const page = await open(null, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__game?.scene === 'title', null, { timeout: 15000 });
    const s = await look(page);
    check('a normal start says nothing', !s.seen, JSON.stringify(s));
    // What the server answers to a run dated by a device whose clock is years off.
    await page.unroute('**/api/runs**');
    await page.route('**/api/runs**', (route) => route.fulfill({ status: 400, json: { error: 'bad_date' } }));
    const toasts = await page.evaluate(async () => {
        const g = window.__game;
        g._unlockToasts = [];
        g._postRun({ runId: 'r-1', name: 'AAA', mode: 'daily', score: 1, timeFrames: 9, stagesCleared: 1, checkpoints: [], dailyKey: '20300101' }, () => g._pushUnlockToast('SHOWN AS SENT', ''));
        await new Promise((ok) => { setTimeout(ok, 500); });
        return g._unlockToasts.map((t) => `${t.title}: ${t.subtitle}`);
    });
    check('a daily run turned down for its date tells the player', toasts.length === 1 && /^DAILY NOT RANKED: .*DATE/.test(toasts[0]) && toasts[0].length <= 42, toasts.join() || 'nothing said');
    await page.close();
}
await Promise.all([missingFile(), mixedFiles(), slowLine()]);
await Promise.all([neverAnswers(), titlePainting(), normal()]);
await browser.close();
process.exit(fails.length ? 1 : 0);
