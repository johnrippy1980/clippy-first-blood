// R728: pictures load on demand, so the awkward cases have to work too: the
// desktop app with no internet, a tab opened in the background, a connection
// that goes away in the middle of the campaign.
// @probe-timeout 90000
import { chromium } from 'playwright';

const browser = await chromium.launch();
const fails = [], errors = [];
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) fails.push(name);
};
async function open(setup) {
    const ctx = await browser.newContext({ viewport: { width: 1024, height: 768 } });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    if (setup) await page.addInitScript(setup);
    const t0 = Date.now();
    await page.goto('http://localhost:8765/?art=lazy', { waitUntil: 'commit' });
    const up = await page.waitForFunction(() => window.__game?.scene === 'title', null, { timeout: 20000 }).then(() => true, () => false);
    return { ctx, page, up, took: (Date.now() - t0) / 1000 };
}
const have = (page, stage) => page.evaluate(async (n) => {
    const { sprites } = await import('/src/sprites.js');
    const { stageArt } = await import('/src/art.js');
    const need = stageArt(n);
    return { need: need.length, have: need.filter((k) => sprites.images.loaded(k)).length };
}, stage);
// Start a stage the way a player does. Seconds until it can be played, or null.
async function start(page, n, limit = 15) {
    await page.focus('#screen');
    const t0 = Date.now();
    await page.evaluate((s) => window.__game._startStage(s), n);
    await page.waitForFunction(() => window.__game.scene === 'stageIntro', null, { timeout: 8000 });
    while (Date.now() - t0 < limit * 1000) {
        if (await page.evaluate(() => window.__game.scene) === 'play') return (Date.now() - t0) / 1000;
        await page.keyboard.press('Enter'); await page.waitForTimeout(100);
    }
    return null;
}

await Promise.all([
    (async () => {
        // The desktop app on a plane: the browser says "offline", the files are local.
        const { ctx, page, up, took } = await open(() => Object.defineProperty(Navigator.prototype, 'onLine', { get: () => false }));
        check('files that need no connection load without one', up && took < 12, up ? `title after ${took.toFixed(1)}s` : 'no title in 20s');
        const t = await start(page, 1), art = await have(page, 1);
        check('and a stage starts complete', t !== null && art.have === art.need, `${art.have} of ${art.need} pictures${t === null ? ', never started' : ` after ${t.toFixed(1)}s`}`);
        await ctx.close();
    })(),
    (async () => {
        // A hidden tab: pictures arrive, but unpacking them does not finish.
        const { ctx, page, up, took } = await open(() => {
            HTMLImageElement.prototype.decode = () => new Promise(() => {});
            Object.defineProperty(Document.prototype, 'hidden', { get: () => true, configurable: true });
        });
        check('a tab opened in the background gets its title painting', up && took < 12 && await page.evaluate(async () => (await import('/src/sprites.js')).sprites.images.loaded('title_bg')), `${took.toFixed(1)}s`);
        await ctx.close();
        // And one that is looked at while a picture is still being unpacked.
        const b = await open(() => { HTMLImageElement.prototype.decode = () => new Promise(() => {}); });
        check('a picture that never finishes unpacking is shown anyway', b.up && b.took < 14, `${b.took.toFixed(1)}s`);
        await b.ctx.close();
    })(),
]);

{
    // Play stage 1 for a while, then the connection is gone for good.
    const { ctx, page } = await open();
    await start(page, 1);
    let last = null;
    for (let i = 0; i < 100; i++) { last = await have(page, 13); if (last.have === last.need) break; await page.waitForTimeout(250); }
    check('the rest of the campaign arrives in the background', last.have === last.need, `last stage: ${last.have} of ${last.need}`);
    await ctx.setOffline(true);
    for (const n of [3, 8]) {
        const t = await start(page, n), art = await have(page, n);
        check(`offline later on, stage ${n} still starts complete`, t !== null && t < 8 && art.have === art.need, `${t === null ? 'did not start' : `${t.toFixed(1)}s`}, ${art.have} of ${art.need}`);
    }
    await ctx.close();
}
{
    // While the later stages trickle in, a picture somebody asks for goes first.
    const { ctx, page } = await open();
    await page.route('**/assets/**/*.{png,webp}*', async (route) => { await new Promise((r) => setTimeout(r, 120)); return route.continue().catch(() => {}); });
    await start(page, 1);
    const r = await page.evaluate(async () => {
        const { sprites } = await import('/src/sprites.js');
        const nap = (ms) => new Promise((done) => setTimeout(done, ms));
        for (let i = 0; i < 400 && !(sprites._idleQueue.length > 40 && sprites._idleQueue.every((j) => j.later)); i++) await nap(25);
        await nap(300);                                     // let the lanes for the next stage run dry
        const waiting = sprites._idleQueue.length, lanes = sprites._activeIdle;
        const name = sprites._idleQueue.at(-1)?.name, before = sprites.settledAssets;
        sprites.has(name);                                  // what drawing it does
        for (let i = 0; i < 400 && !sprites.images.loaded(name); i++) await nap(25);
        return { name, waiting, lanes, overtook: sprites.settledAssets - before, left: sprites._idleQueue.length };
    });
    check('a picture that is needed now jumps the queue', r.waiting > 40 && r.overtook <= 8 && r.left > 20, JSON.stringify(r));
    check('art for later uses two connections at most', r.lanes <= 2, `${r.lanes}`);
    await ctx.close();
}
{
    // Somebody saving data keeps to what the stage needs.
    const { ctx, page } = await open(() => Object.defineProperty(navigator, 'connection', { value: { saveData: true }, configurable: true }));
    await start(page, 1); await page.waitForTimeout(2500);
    const far = await have(page, 8);
    check('Data Saver stops the fetching ahead', far.have < far.need, `stage 8: ${far.have} of ${far.need}`);

    // Boss Practice waits for its art. BACK has to work meanwhile.
    await page.route('**/assets/**', () => {});                // from here on nothing answers
    const back = await page.evaluate(async () => {
        const g = window.__game, pr = g.bossPractice, nap = (ms) => new Promise((r) => setTimeout(r, ms));
        const key = async (k) => { dispatchEvent(new KeyboardEvent('keydown', { key: k })); await nap(60); dispatchEvent(new KeyboardEvent('keyup', { key: k })); await nap(80); };
        g._konamiUnlocked = true; pr.open(); pr.bossIndex = 6; await nap(200);
        pr.menuIndex = 4; await key('Enter');
        const waiting = pr.waiting;
        await key('ArrowDown'); await key('Enter');
        return { waiting, still: pr.waiting, active: pr.active, row: pr.menuIndex };
    });
    check('BACK cancels a practice fight that is still loading', back.waiting && !back.still && !back.active, JSON.stringify(back));
    await ctx.close();
}
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
process.exit(fails.length ? 1 : 0);
