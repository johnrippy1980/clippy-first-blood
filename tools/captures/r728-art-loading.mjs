// R728: pictures load on demand, and a bad connection never leaves the player
// with missing art. Runs with ?art=lazy, the way real visitors get the game.
// @probe-timeout 90000
import { chromium } from 'playwright';

const browser = await chromium.launch();
const fails = [];
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) fails.push(name);
};
const URL_ = 'http://localhost:8765/?art=lazy';
async function open(setup) {
    const ctx = await browser.newContext({ viewport: { width: 1024, height: 768 } });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await setup?.(page, ctx);
    await page.goto(URL_, { waitUntil: 'commit' });
    return { ctx, page, errors };
}
const title = (page) => page.waitForFunction(() => window.__game && window.__game.scene === 'title', null, { timeout: 40000 });
const stats = (page, stage) => page.evaluate(async (n) => {
    const { sprites } = await import('/src/sprites.js');
    const { stageArt } = await import('/src/art.js');
    const need = stageArt(n);
    return { need: need.length, have: need.filter((k) => sprites.images.loaded(k)).length, failed: sprites._failed.size, scene: window.__game.scene };
}, stage);
async function startStage(page, n) {
    await page.focus('#screen');
    await page.evaluate((s) => window.__game._startStage(s), n);
    await page.waitForFunction(() => window.__game.scene === 'stageIntro', null, { timeout: 8000 });
}
async function pressUntilPlay(page, tries) {
    for (let i = 0; i < tries; i++) {
        if (await page.evaluate(() => window.__game.scene) === 'play') return true;
        await page.keyboard.press('Enter');
        await page.waitForTimeout(100);
    }
    return false;
}

// 1. The title depends on its own painting and nothing else: every other
// picture is left hanging, and it still has to appear.
{
    const { ctx, page } = await open((p) => p.route('**/assets/**', (route) => {
        if (route.request().url().includes('scene_title')) return route.continue();
        return undefined;                                   // never answered
    }));
    const ok = await title(page).then(() => true).catch(() => false);
    check('the title waits for its own painting only', ok, await page.evaluate(() => window.__game.scene));
    await ctx.close();
}

{
    const { ctx, page, errors } = await open();
    await title(page);
    // 2. A picture no list mentions still arrives when something looks it up.
    const late = await page.evaluate(async () => {
        const { sprites } = await import('/src/sprites.js');
        const before = sprites.images.loaded('epi_memes');
        sprites.has('epi_memes');
        for (let i = 0; i < 100 && !sprites.images.loaded('epi_memes'); i++) await new Promise((r) => setTimeout(r, 50));
        return { before, after: sprites.images.loaded('epi_memes') };
    });
    check('looking up an unloaded picture fetches it', !late.before && late.after);
    check('no page errors on a normal visit', !errors.length, errors.slice(0, 2).join('; '));
    await ctx.close();
}

// 3. Two seconds offline while stage 2 loads.
{
    const { ctx, page } = await open();
    await title(page);
    await page.waitForTimeout(800);
    await ctx.setOffline(true);
    await startStage(page, 2);
    await page.waitForTimeout(2000);
    const during = await stats(page, 2);
    const early = await pressUntilPlay(page, 5);
    await ctx.setOffline(false);
    const ok = await pressUntilPlay(page, 150);
    const after = await stats(page, 2);
    check('a dropped connection holds the stage card', !early && during.have < during.need, `${during.have} of ${during.need} pictures while offline`);
    check('and the stage starts complete once it is back', ok && after.have === after.need && !after.failed, `${after.have} of ${after.need}, ${after.failed} failed`);
    await ctx.close();
}

// 4. A file that fails twice, and one the server says is missing at first.
{
    const hits = {};
    const { ctx, page } = await open((p) => p.route('**/assets/**', (route) => {
        const file = new URL(route.request().url()).pathname.split('/').pop();
        hits[file] = (hits[file] || 0) + 1;
        if (file === 'bg_breakroom.webp' && hits[file] <= 2) return route.abort();
        if (file === 'ground_breakroom.webp' && hits[file] === 1) return route.fulfill({ status: 404, headers: { 'cache-control': 'public, max-age=31536000, immutable' }, body: 'no' });
        return route.continue();
    }));
    await title(page);
    await startStage(page, 2);
    const ok = await pressUntilPlay(page, 150);
    const s = await stats(page, 2);
    check('failed files are fetched again', ok && s.have === s.need, `${s.have} of ${s.need}; backdrop asked ${hits['bg_breakroom.webp']} times, ground ${hits['ground_breakroom.webp']}`);
    await ctx.close();
}

// 5. One request that never answers cannot keep the game from starting.
{
    const { ctx, page } = await open((p) => p.route('**/story*fired*', () => {}));
    const ok = await title(page).then(() => true).catch(() => false);
    await startStage(page, 1);
    check('a stalled request does not block the game', ok && await pressUntilPlay(page, 150), await page.evaluate(() => window.__game.scene));
    await ctx.close();
}

await browser.close();
process.exit(fails.length ? 1 : 0);
