// R730: with two players, Bonzi can be called in the first-person stages.
//
// BLOCK 11 is part of the campaign, and co-op players lost Bonzi there without a word: the
// call that docs/COOP_BONZI_PLAN.md promises was written but nothing ever asked for it, and
// in DUO both sets of keys steered the same hero. Lives came out of a private pool nobody saw.
//
// The keys are pressed for real; the test only holds the clock and places the enemies.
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
await page.route('**/api/runs**', (route) => route.fulfill({ json: { ok: true, verified: true, entries: [] } }));
await page.route('**/src/pixelfont.js', async (route) => {
    const r = await route.fetch();
    const log = "\n if (globalThis.__text && ctx.canvas.id === 'screen') globalThis.__text.push(String(s).toUpperCase());";
    await route.fulfill({ response: r, body: (await r.text()).replace(/(export function drawText(?:Outlined)?\([^{]*\{)/g, `$1${log}`) });
});
await page.goto('http://localhost:8765/', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__game?.scene === 'title', null, { timeout: 40000 });

await page.evaluate(async () => {
    const g = window.__game;
    const { sprites } = await import('/src/sprites.js');
    window.requestAnimationFrame = () => 0;
    await new Promise((ok) => { setTimeout(ok, 50); });
    const { input, input2 } = await import('/src/input.js');
    window.__achievements.stats.bonziDefeated = true;
    window.tick = (n = 1) => { for (let i = 0; i < n; i++) { g.tick(); input.endFrame(); input2.endFrame?.(); } };
    window.texts = () => { window.__text = []; g.render(); const all = window.__text; window.__text = null; return all; };
    const ctx = document.getElementById('screen').getContext('2d', { willReadFrequently: true });
    // How much of Bonzi's purple there is in the left of the view.
    window.purple = () => {
        g.render(); const d = ctx.getImageData(0, 60, 90, 120).data; let n = 0;
        for (let i = 0; i < d.length; i += 4) if (d[i + 2] > 130 && d[i] > 70 && d[i] < 200 && d[i + 1] < d[i] - 20 && d[i + 2] > d[i] + 25) n++;
        return n;
    };
    // BLOCK 11 with the given crew: standing at the head of a clear stretch, clones ahead of him.
    window.enter = async (mode, foes = [3, 4]) => {
        g.coopMode = mode !== 'solo'; g.duoMode = mode === 'duo'; g.sharedLives = 6; g.tagCooldownT = 0; g.activePlayerIdx = 0;
        g._startStage(23);
        await sprites.load(['bonzi_portrait', 'popup_warning', 'popup_visitor', 'popup_virus', 'popup_singles', 'r724_popup_impact_1', 'r724_popup_impact_2', 'r724_popup_impact_3']);
        for (let i = 0; i < 1500 && !(g.scene === 'doomPlay' && !g.transition); i++) { if (i % 20 === 0) input.pressed.add('shoot'); tick(); if (i % 100 === 99) await new Promise((ok) => { setTimeout(ok, 30); }); }
        const e = window.engine = g._doomEngine; e._introT = 0; e.t = 0;
        let spot = null;
        for (let y = 1; y < e.mapH - 1 && !spot; y++) for (let x = 1; x < e.mapW - 6 && !spot; x++) {
            if ([0, 1, 2, 3, 4, 5].every((k) => !e._solidAt(x + k + 0.5, y + 0.5))) spot = { x: x + 0.5, y: y + 0.5 };
        }
        Object.assign(e.player, spot, { angle: 0, iframes: 0 }); window.spot = spot;
        e.entities = foes.map((d) => ({ kind: 'clone', alive: true, x: spot.x + d, y: spot.y, hp: 4, maxHp: 4, fireCD: 1e9, hitFlash: 0 }));
        window.foes = e.entities.slice();
        return g.scene;
    };
    window.state = () => ({ hp: window.foes.map((f) => (f.alive ? f.hp : 0)), wait: g.tagCooldownT, here: engine.partner.here, x: +engine.player.x.toFixed(2), lives: g.sharedLives, own: engine.player.lives });
});
const press = async (key, ticks = 1) => { await page.keyboard.down(key); await page.evaluate((n) => tick(n), ticks); await page.keyboard.up(key); };
const state = () => page.evaluate(() => state());
const enter = (mode, foes) => page.evaluate(([m, f]) => enter(m, f), [mode, foes]);
const texts = () => page.evaluate(() => texts());

// ---- TAG: one player, the tag button ----
check('co-op reaches BLOCK 11', await enter('tag') === 'doomPlay');
let said = await texts();
check('the how-to box names the key', said.includes('T CALLS BONZI'), said.filter((t) => /BONZI/.test(t)).join(' | '));
check('and the view says he is ready', said.includes('T BONZI'));
const before = await page.evaluate(() => purple());
await press('t');
await page.evaluate(() => tick(16));
const during = await page.evaluate(() => purple());
check('T brings Bonzi into the picture', (await state()).here && during > before + 1500, `${before} -> ${during} purple pixels`);
await page.evaluate(() => tick(24));
let s = await state();
check('his windows hit the two nearest enemies', s.hp[0] === 0 && s.hp[1] === 2, `4, 4 -> ${s.hp.join(', ')}`);
await page.evaluate(() => tick(20));
said = await texts();
check('the wait is shown', s.wait > 200 && said.some((t) => /^BONZI [1-5]S$/.test(t)), said.filter((t) => /BONZI/.test(t)).join(' | '));
await page.evaluate(() => tick(10));
check('then he is gone', !(await state()).here && await page.evaluate(() => purple()) < before + 200);
await press('t');
check('he does not come again before the wait is over', !(await state()).here);

await page.evaluate(() => { tick(320); foes.forEach((f) => { f.alive = false; }); engine.entities = []; });
await press('t');
s = await state(); said = await texts();
check('with nobody in sight the call is not wasted', !s.here && s.wait === 0 && said.includes('NOBODY IN SIGHT'), `wait ${s.wait}`);

await enter('tag', [3]);
await page.evaluate(() => { const f = foes[0]; for (let a = 0; a < 6.3; a += 0.05) for (let d = 1.5; d < 7; d += 0.5) { const x = spot.x + Math.cos(a) * d, y = spot.y + Math.sin(a) * d; if (!engine._solidAt(x, y) && !engine._hasLOS(spot.x, spot.y, x, y)) { f.x = x; f.y = y; engine.player.angle = a; return; } } });
await press('t'); await page.evaluate(() => tick(60));
s = await state();
check('an enemy behind a wall is not hit', s.hp[0] === 4 && s.wait === 0, `health ${s.hp[0]}`);

const touch = await page.evaluate(async () => {
    const { input } = await import('/src/input.js');
    input.hasTouch = true; input.activeDevice = 'touch'; document.dispatchEvent(new Event('fullscreenchange'));   // the page around the picture looks again
    const b = document.getElementById('touch-tag'); const r = { hidden: b.hidden, label: b.getAttribute('aria-label') };
    input.hasTouch = false; input.activeDevice = 'keyboard'; return r;
});
check('phones get the TAG button for it', !touch.hidden && touch.label === 'Call Bonzi', JSON.stringify(touch));

// ---- DUO: player 2 has a job ----
await enter('duo', [3, 4]);
said = await texts();
check('player 2 is told which key', said.includes('P2 G CALLS BONZI') && said.includes('P2 G BONZI'), said.filter((t) => /BONZI/.test(t)).join(' | '));
const x0 = (await state()).x;
await press('w', 20); await press('d', 10);
check('player 2 no longer steers the hero', (await state()).x === x0, `${x0} -> ${(await state()).x}`);
await page.evaluate(() => { foes.forEach((f) => { f.hp = 40; }); });
await page.keyboard.down('g');
await page.evaluate(() => tick(45));
const one = (await state()).hp.reduce((a, b) => a + b);
await page.evaluate(() => tick(130));
const two = (await state()).hp.reduce((a, b) => a + b);
await page.keyboard.up('g');
check('G calls him, and holding it calls him again', one === 74 && two === 68, `80 -> ${one} -> ${two}`);
await page.evaluate(() => { engine.player.angle = 0; });
await press('ArrowUp', 10);
check('player 1 walks with the arrows', (await state()).x > x0, `${x0} -> ${(await state()).x}`);

const died = await page.evaluate(() => {
    const g = window.__game, r = [];
    engine.player.iframes = 0; engine._damagePlayer(99); r.push([g.sharedLives, engine.player.hp > 0]);
    g.sharedLives = 0; engine.player.rageFrames = 0; engine._damagePlayer(99); r.push([g.sharedLives, g._nextScene || g.transitionTo || g.scene, g.transition > 0]);
    return r;
});
check('a death takes one of the shared lives', died[0][0] === 5 && died[0][1], JSON.stringify(died[0]));
check('and without any left the run is over', died[1][0] === 0 && died[1][2], JSON.stringify(died[1]));

// ---- alone, everything as before ----
await enter('solo', [3]);
await press('t'); await page.evaluate(() => tick(45));
s = await state(); said = await texts();
check('alone there is no Bonzi', s.hp[0] === 4 && !said.some((t) => /BONZI/.test(t)));
const solo = await page.evaluate(() => { const e = engine; e.player.iframes = 0; e._damagePlayer(99); e.t = 600; return { own: e.player.lives, pool: window.__game.sharedLives, said: texts() }; });
check('and his own lives count, and are shown', solo.own === 2 && solo.pool === 6 && solo.said.includes('X2'), `lives ${solo.own}, ${solo.said.filter((t) => /^X\d/.test(t)).join(' ')}`);
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
console.log(fails.length ? `\nFAILED: ${fails.join('; ')}` : '\nall good');
process.exit(fails.length ? 1 : 0);
