// R728: finishing the game posts the run, and the server accepts it. The daily
// also advances its streak. Nothing leaves this machine: /api is intercepted,
// and the repo's own validator judges what would have been sent.
// @probe-timeout 90000
import { chromium } from 'playwright';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const { validateRun } = await import(join(here, '../../api/_validate.js'));
const browser = await chromium.launch();
const fails = [];
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) fails.push(name);
};
const CAMPAIGN = [1, 2, 3, 25, 4, 23, 5, 6, 7, 8, 9, 10, 11, 12];   // everything before THE CLOUD

async function finish(kind, { down = false } = {}) {
    const page = await (await browser.newContext({ viewport: { width: 1024, height: 768 } })).newPage();
    const posts = [], errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/api/runs**', (route) => {
        if (route.request().method() === 'POST') posts.push(route.request().postDataJSON());
        route.fulfill(down ? { status: 503, json: { error: 'busy' } } : { json: { ok: true, verified: true, rank: 1, total: 1, entries: [] } });
    });
    await page.goto('http://localhost:8765/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__game && window.__game.scene === 'title', null, { timeout: 25000 });
    await page.focus('#screen');
    await page.evaluate(() => { const g = window.__game, push = g._pushUnlockToast.bind(g); window.__notices = []; g._pushUnlockToast = (t, s) => { window.__notices.push(t); push(t, s); }; });
    const scene = () => page.evaluate(() => window.__game.scene);
    // Begin the run through the menus so it gets a real run id.
    await page.evaluate((k) => { if (k === 'daily') window.__achievements.unlocked.add('clear_game'); }, kind);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.__game.scene === 'mainMenu', null, { timeout: 5000 });
    await page.waitForTimeout(700);
    await page.evaluate((k) => {
        const g = window.__game;
        g.mainMenuIndex = g._mainMenuItems().findIndex((i) => i.action === (k === 'daily' ? 'daily' : 'start'));
    }, kind);
    await page.keyboard.press('Enter');
    if (kind === 'daily') { await page.waitForTimeout(400); await page.keyboard.press('Enter'); }
    await page.waitForFunction(() => window.__game.scene === 'story', null, { timeout: 5000 });
    await page.waitForTimeout(700);
    await page.keyboard.press('Escape');                                   // skip the story
    await page.waitForFunction(() => window.__game.scene === 'stageIntro', null, { timeout: 5000 });
    // Stand in for the first fourteen stages, then clear the last one for real.
    await page.evaluate((stages) => {
        const g = window.__game;
        stages.forEach((s, i) => { g.runStats.stagesCleared.add(s); g.runCheckpoints.push({ key: 'stage' + s, frame: (i + 1) * 3000 }); });
        g.totalTime = stages.length * 3000 + 600;
        g._startStage(13);
    }, CAMPAIGN);
    await page.waitForFunction(() => window.__game.scene === 'stageIntro', null, { timeout: 5000 });
    for (let i = 0; i < 60 && await scene() !== 'play'; i++) { await page.keyboard.press('Enter'); await page.waitForTimeout(100); }
    await page.evaluate(() => { const g = window.__game; g.player.score = 41000; g.player.hasExitKey = true; g._spawnBoss(); if (g._bossIntro) g._finishBossIntro(); });
    await page.waitForTimeout(300);
    await page.evaluate(() => { const b = window.__game.enemies.activeBoss(); b.hp = 1; b.hurt(9999, 1, {}); });
    let done = false;
    for (let i = 0; i < 150 && !done; i++) { await page.keyboard.press('x'); await page.waitForTimeout(120); done = await scene() === 'gameComplete'; }
    await page.waitForTimeout(900);
    const stats = await page.evaluate(() => ({ streak: window.__achievements.stats.dailyStreak, day: window.__achievements.stats.lastDailyDay }));
    const at = await scene();
    const notices = await page.evaluate(() => window.__notices);
    const waiting = await page.evaluate(() => JSON.parse(localStorage.getItem('clippy_lb_pending') || '[]').map((b) => b.mode).sort().join());
    await page.context().close();
    return { done, at, posts, stats, errors, notices, waiting };
}

const [any, daily, offline] = await Promise.all([finish('campaign'), finish('daily'), finish('campaign', { down: true })]);
for (const [kind, r, mode] of [['campaign', any, 'any'], ['daily', daily, 'daily']]) {
    check(`${kind}: reached the results`, r.done, r.at);
    const post = r.posts.find((p) => p.mode === mode);
    check(`${kind}: the run was posted to the ${mode} board`, !!post, `posts: ${r.posts.map((p) => p.mode).join(', ') || 'none'}`);
    const verdict = post ? validateRun({ ...post, checkpoints: post.checkpoints.slice(0, 64) }) : {};
    check(`${kind}: the server's own validator accepts it`, verdict.verified === true, verdict.reason || (post ? `${post.stagesCleared} stages` : 'nothing to check'));
    check(`${kind}: no page errors`, !r.errors.length, r.errors.slice(0, 2).join('; '));
}
// The run goes to two boards. If neither answers, that is one piece of news.
check('board down: both posts are kept for later', offline.done && offline.waiting === 'any,weekly', offline.waiting || 'nothing kept');
check('board down: the player is told once', offline.notices.filter((n) => n === 'SCORE NOT SENT YET').length === 1, offline.notices.join(' / '));
check('daily: the streak advances', daily.stats.streak === 1 && !!daily.stats.day, JSON.stringify(daily.stats));
await browser.close();
process.exit(fails.length ? 1 : 0);
