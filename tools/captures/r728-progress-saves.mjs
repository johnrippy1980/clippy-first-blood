// R728: progress survives a reload, older saves get theirs back, and a finished
// run does not leak into the next one.
// @probe-timeout 60000
import { chromium } from 'playwright';

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const fails = [];
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) fails.push(name);
};
const ready = () => page.waitForFunction(() => window.__game && window.__game.scene === 'title', null, { timeout: 25000 });
const menu = () => page.evaluate(() => window.__game._mainMenuItems().map((i) => i.action));
await page.goto('http://localhost:8765/', { waitUntil: 'domcontentloaded' });
await ready();

await page.evaluate(() => {
    const g = window.__game;
    g._startStage(5);
    g.stageStats.damageTaken = 0;
    g._creditStageClear();                       // a no-damage clear
});
await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
let s = await page.evaluate(() => ({ stage: window.__game.unlockedStage, medal: window.__achievements.stats.stageMedals?.[5]?.noDamage }));
check('the furthest stage survives a reload', s.stage === 5, `stage ${s.stage}`);
check('STAGE SELECT is on the menu', (await menu()).includes('stageSelect'));
check('medals survive a reload', s.medal === true);

// Stage Select opens on the furthest stage.
await page.focus('#screen');
await page.keyboard.press('Enter');
await page.waitForFunction(() => window.__game.scene === 'mainMenu', null, { timeout: 5000 });
await page.waitForTimeout(600);
await page.evaluate(() => { const g = window.__game; g.mainMenuIndex = g._mainMenuItems().findIndex((i) => i.action === 'stageSelect'); });
await page.keyboard.press('Enter'); await page.waitForTimeout(200);
const cursor = await page.evaluate(() => { const g = window.__game; return g._stageSelectList()[g.stageSelectIndex]; });
check('Stage Select opens on the furthest stage', cursor === 5, `cursor on ${cursor}`);

// A save written before this release: only lifetime plays are known.
await page.evaluate(() => {
    for (const k of Object.keys(localStorage)) {
        const d = JSON.parse(localStorage.getItem(k) || 'null');
        if (!d?.stats) continue;
        delete d.stats.furthestStage; delete d.stats.stageMedals; delete d.stats.lifeCleared;
        d.stats.life.stagePlays = { 1: 4, 2: 1, 8: 2, 15: 3 };
        localStorage.setItem(k, JSON.stringify(d));
    }
});
await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
check('an older save gets its progress back', await page.evaluate(() => window.__game.unlockedStage) === 8);

// Damaged saves must not stop the game.
for (const bad of ['{', '{"stats":{"furthestStage":"x","stageMedals":7,"lifeCleared":"no"}}', 'null']) {
    await page.evaluate((v) => { for (const k of Object.keys(localStorage)) localStorage.setItem(k, v); localStorage.setItem('clippy_achievements', v); }, bad);
    await page.reload({ waitUntil: 'domcontentloaded' });
    const ok = await ready().then(() => page.evaluate(() => window.__game.unlockedStage >= 1 && window.__game.unlockedStage <= 13)).catch(() => false);
    check(`a damaged save still boots (${bad.slice(0, 14)})`, ok);
}

// Leaving a post-game stage ends its run.
const after = await page.evaluate(async () => {
    localStorage.clear();
    const g = window.__game;
    g._startStage(18);
    g.runStats.stagesCleared.add(18);
    g.player.score = 25000; g.totalDeaths = 2; g.totalTime = 9999; g.transition = 0;
    g.scene = 'stageClear';
    g._fadeTo('title');
    for (let i = 0; i < 120 && g.scene !== 'title'; i++) await new Promise((r) => requestAnimationFrame(r));
    return { scene: g.scene, player: !!g.player, deaths: g.totalDeaths, time: g.totalTime, cleared: g.runStats.stagesCleared.size };
});
check('leaving a post-game stage ends that run', after.scene === 'title' && !after.player && after.deaths === 0 && after.time === 0 && after.cleared === 0, JSON.stringify(after));

// Someone who has beaten the game still gets routed back into a fresh campaign.
const route = await page.evaluate(() => {
    const g = window.__game;
    window.__achievements.unlocked.add('clear_game');
    g._startStage(14); g._runWarped = false; g.scene = 'stageClear'; g.storyTimer = 200; g._pendingFinale = null; g._pendingStage = null;
    const start = g._startStage; let next = null; g._startStage = (n) => { next = n; };
    const { pressed } = g.player.input; pressed.add('shoot');
    g.transition = 0;
    g._tickStageClear();
    pressed.clear(); g._startStage = start;
    return { finale: g._pendingFinale, pending: g._pendingStage, next };
});
check('the secret stage returns a real run to stage 2', route.finale === null && (route.pending === 2 || route.next === 2), JSON.stringify(route));

// Boss cards: no placeholder block, and Bonzi has something to say.
for (const [stage, name] of [[23, 'SPINDLER_UZIS'], [26, 'BONZI']]) {
    const red = await page.evaluate(async (n) => {
        const g = window.__game;
        g.isShellModalOpen = () => true;
        g._startStage(n); g.currentStage = n; g.scene = 'bossIntro';
        g._bossIntro = { age: 105, phase: 'villain' };
        g._drawBossIntro();
        const d = g.ctx.getImageData(0, 0, 256, 224).data;
        let block = 0;
        for (let i = 0; i < d.length; i += 4) if (d[i] === 0x60 && d[i + 1] === 0x10 && d[i + 2] === 0x20) block++;
        g.isShellModalOpen = () => false;
        return block;
    }, stage);
    check(`${name}: no placeholder over the painted card`, red < 200, `${red} placeholder pixels`);
}
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
process.exit(fails.length ? 1 : 0);
