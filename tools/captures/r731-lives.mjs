// R731: the lives a player has count in every stage.
//
// Nine stages run on an engine of their own, and each opened with three lives of its own:
// with 5 lives the HUD said X3, in TAG four deaths ended the run under LIVES X6, and on
// the mounted gun (3B) the first death ended it. They start from the player's lives now,
// never below three, and what is lost there still does not come off the campaign's count.
// @probe-timeout 60000
import { chromium } from 'playwright';

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
const errors = [], fails = [];
page.on('pageerror', (e) => errors.push(e.message));
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) fails.push(name);
};
await page.route('**/api/runs**', (route) => route.fulfill({ json: { ok: true, verified: true, entries: [] } }));
await page.route('**/src/pixelfont.js', async (route) => {
    const r = await route.fetch();
    const log = "\n if (globalThis.__text && ctx.canvas.id === 'screen') globalThis.__text.push(String(s).toUpperCase());";
    await route.fulfill({ response: r, body: (await r.text()).replace(/(export function drawText\([^{]*\{)/, `$1${log}`) });
});
await page.goto('http://localhost:8765/?art=lazy', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__game?.assetsReady && window.__game.scene === 'title', null, { timeout: 40000 });
await page.evaluate(async () => {
    const g = window.__game, { input, input2 } = await import('/src/input.js');
    window.requestAnimationFrame = () => 0;
    await new Promise((ok) => { setTimeout(ok, 50); });
    window.tick = (n = 1) => { for (let i = 0; i < n; i++) { g.tick(); input.endFrame(); input2.endFrame?.(); } };
    window.press = (a) => { input.pressed.add(a); tick(); };
    window.engine = () => g._fpsArena || g._beatEmUp || g._doomEngine || g._turretArena;
    window.scenes = { 6: 'fpsPlay', 9: 'fpsPlay', 19: 'fpsPlay', 21: 'play', 7: 'beatPlay', 20: 'beatPlay', 22: 'beatPlay', 16: 'doomPlay', 23: 'doomPlay', 25: 'turretPlay' };
    window.arrive = (n) => { g.transition = 0; g.transitionTarget = null; g.scene = scenes[n] || 'play'; const e = engine(); if (e) { e._introT = 0; e.t = 700; } return e; };
    // Arrive at stage n in the middle of a run, with these lives on the HUD.
    window.enter = (n, { lives = 3, pool = null, duo = false } = {}) => {
        g.coopMode = pool != null; g.duoMode = duo; g._restartRun(); g._startStage(1);
        g.player.lives = lives; if (pool != null) g.sharedLives = pool;
        g._startStage(n); return arrive(n);
    };
    window.shown = () => { window.__text = []; g.render(); const t = window.__text; window.__text = null; return t.filter((s) => /^X\d+$/.test(s)); };
    // What a last hit does in each engine; returns the deaths it takes to end the run.
    window.die = (e) => { const p = e.player; p.hp = 0; p.iframes = 0; (e._onRigDown || e._onPlayerDeath).call(e); };
    window.deaths = (e) => { for (let n = 1; n < 20; n++) { die(e); if (g.transitionTarget === 'gameOver') return n; } return 99; };
});
const STAGES = [6, 7, 9, 25, 23, 16, 19, 20, 22];

for (const n of STAGES) {
    const r = await page.evaluate((n) => {
        const g = window.__game, out = {};
        let e = enter(n, { lives: 5 }); out.five = e.player.lives; out.seen = shown().includes('X5');
        out.deaths = deaths(e); out.after = g.player.lives;
        out.one = enter(n, { lives: 0 }).player.lives;
        e = enter(n, { lives: 1, pool: 6 }); out.tag = e.player.lives; out.tagDeaths = deaths(e); out.pool = g.sharedLives;
        out.low = enter(n, { lives: 5, pool: 1 }).player.lives;
        return out;
    }, n);
    check(`stage ${n}: five lives stay five`, r.five === 5 && r.seen && r.deaths === 6, `${r.five}, ${r.seen ? '' : 'not '}on the HUD, over at death ${r.deaths}`);
    check(`stage ${n}: and never fewer than three`, r.one === 3 && r.low === 3, `${r.one}, ${r.low}`);
    check(`stage ${n}: in TAG the shared six count`, r.tag === 6 && r.tagDeaths === 7, `${r.tag}, over at death ${r.tagDeaths}`);
    check(`stage ${n}: the campaign's count is left alone`, r.after === 5 && r.pool === 6, `${r.after}, pool ${r.pool}`);
}

const ways = await page.evaluate(() => {
    const g = window.__game, out = {};
    // RESTART STAGE from the pause menu, after losing two
    let e = enter(7, { lives: 5 }); die(e); die(e); g._enterPauseFrom('beatPlay');
    g.pauseIndex = g._pauseOptions().indexOf('RESTART STAGE'); press('start'); press('start'); arrive(7); out.restart = engine().player.lives;
    // CONTINUE gives back three, or six between two
    for (const pool of [null, 6]) {
        e = enter(7, { lives: 5, pool }); deaths(e); tick(40); const over = g.scene; press('start'); tick(2);
        out[pool ? 'contTag' : 'cont'] = [over, g.scene, engine().player.lives].join();
    }
    // STAGE SELECT starts a run of its own
    enter(7, { lives: 5 }); g.coopMode = false; g._restartRun(); g.transition = 0; g.transitionTarget = null; g.unlockedStage = 7; g.scene = 'stageSelect'; g.stageSelectIndex = g._stageSelectList().indexOf(7);
    press('start'); out.select = [g.currentStage, engine().player.lives].join();
    // DUO: the shared pool, as before
    e = enter(25, { pool: 4, duo: true }); out.duo = shown().includes('X4'); out.duoDeaths = 0;
    for (let i = 0; i < 9 && g.transitionTarget !== 'gameOver'; i++) { die(e); out.duoDeaths++; tick(2); } out.duoPool = g.sharedLives;
    // a daily with one life
    g.coopMode = g.duoMode = false; g._restartRun(); g._startStage(1); g.player.lives = 5; g.dailyMode = true; g.dailyChallenge = { name: 'TEST', mods: { oneLife: true } };
    out.daily = [6, 7, 23, 25].map((n) => { g.player.lives = 5; g._startStage(n); return deaths(arrive(n)); });
    g._restartRun();
    return out;
});
check('RESTART STAGE starts with the same lives again', ways.restart === 5, String(ways.restart));
check('CONTINUE gives three, and six in TAG', ways.cont === 'gameOver,beatPlay,3' && ways.contTag === 'gameOver,beatPlay,6', `${ways.cont} / ${ways.contTag}`);
check('STAGE SELECT starts with three', ways.select === '7,3', ways.select);
check('DUO keeps its shared pool', ways.duo && ways.duoDeaths === 5 && ways.duoPool === 0, `over at death ${ways.duoDeaths}`);
check('a one-life daily still has one', ways.daily.join() === '1,1,1,1', ways.daily.join());
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
console.log(fails.length ? `\nFAILED: ${fails.join('; ')}` : '\nall good');
process.exit(fails.length ? 1 : 0);
