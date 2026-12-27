// R735: lives in the stages that have an engine of their own.
//
// One rule, whoever plays: he enters with the lives of the campaign, but with three at least;
// a death in there costs one of those; and the campaign's own count is untouched afterwards.
// Alone and in TAG that was so. In DUO the engines count on the shared pool itself, so a pair
// with no life left entered with none, and what they lost inside was missing from then on.
// @probe-timeout 60000
import { chromium } from 'playwright';

const browser = await chromium.launch();
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.route('**/api/runs**', (r) => r.fulfill({ json: { ok: true, entries: [] } }));
await page.goto('http://localhost:8765/', { waitUntil: 'commit' });
await page.waitForFunction(() => window.__game?.scene === 'title', null, { timeout: 40000 });

const rows = await page.evaluate(async () => {
    const g = window.__game, { input } = await import('/src/input.js'), real = g.tick.bind(g);
    g.tick = () => {};
    const tick = (n = 1, k = null) => { for (let x = 0; x < n; x++) { input.update(); if (k && !x) input.pressed.add(k); real(); input.endFrame(); } };
    const playing = () => /Play$|^play$/.test(g.scene) && !g.transition;
    const go = (n) => {
        g.transition = 0; g.transitionTarget = null; g.scene = 'stageCard'; g._startStage(n);
        for (let x = 0; x < 2500 && !playing(); x++) tick(1, x % 30 === 29 ? 'start' : null);
    };
    const rows = [];
    for (const mode of ['alone', 'tag', 'duo']) for (const stage of [6, 7, 25, 23]) for (const had of [0, 5]) {
        g._restartRun(); g.coopMode = mode !== 'alone'; g.duoMode = mode === 'duo'; go(2);
        if (g.coopMode) g.sharedLives = had; else g.player.lives = had;
        const campaign = () => (g.coopMode ? g.sharedLives : g.player.lives);
        go(stage);
        const e = g._stageEngine(), left = () => (g.duoMode ? g.sharedLives : e.player.lives), inside = left();
        let died = null;
        for (let t = 0; t < 1800 && died == null; t++) {
            Object.assign(e.player, { hp: 1, iframes: 0, iFrames: 0, rageUsedThisStage: true });
            // In 3B the enemies see to it: on his last heart their first hit does it.
            if (t % 40 === 5) (e._hitPlayer || e._damagePlayer)?.call(e, 5, e.player);
            tick();
            if (left() < inside) died = left();
        }
        go(8); rows.push({ mode, stage, had, inside, died, after: campaign() });
    }
    return rows;
});
await browser.close();

const want = (r) => r.inside === Math.max(3, r.had) && r.died === r.inside - 1 && r.after === r.had;
let failed = 0;
for (const mode of ['alone', 'tag', 'duo']) {
    const own = rows.filter((r) => r.mode === mode), ok = own.length === 8 && own.every(want);
    if (!ok) failed++;
    console.log(`${ok ? 'PASS' : 'FAIL'} ${mode}: three lives at least in there, one less after a death, none missing in the next stage — ${own.map((r) => `${r.stage}: ${r.had}>${r.inside}>${r.died}>${r.after}${want(r) ? '' : ' !'}`).join(', ')}`);
}
if (errors.length) failed++;
console.log(`${errors.length ? 'FAIL' : 'PASS'} no page errors${errors.length ? ` — ${errors.slice(0, 3).join(' | ')}` : ''}`);
process.exit(failed ? 1 : 0);
