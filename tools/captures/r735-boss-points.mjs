// R735: the boss who ends a stage pays his points, and the next stage begins at its beginning.
//
// Every enemy pays on the tick after its death. On the platform stages the last boss ends
// the stage on the tick he dies, so there was no such tick and his points, 5,000 for the
// COPIER and up to 25,000, were lost; only the 110 for the kill arrived. Here every boss of
// every platform stage is beaten with a real shot and has to pay exactly once: also in the
// BOSS RUSH with its queue, where a key is still missing, and in TAG and DUO.
// @probe-timeout 60000
import { chromium } from 'playwright';

const fails = [], errors = [];
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) fails.push(name);
};
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1024, height: 768 } })).newPage();
page.on('pageerror', (e) => errors.push(e.message));
await page.route('**/api/runs**', (r) => r.fulfill({ json: { ok: true, entries: [] } }));
await page.goto('http://localhost:8765/', { waitUntil: 'commit' });
await page.waitForFunction(() => window.__game?.scene === 'title', null, { timeout: 40000 });
await page.evaluate(async () => {
    const [i, a, o, p] = await Promise.all(['input', 'achievements', 'options', 'particles'].map((m) => import(`/src/${m}.js`)));
    const g = window.__game, input = i.input; Object.assign(window, { g, input, achievements: a.achievements, options: o.options, particles: p.particles });
    achievements.stats.bonziDefeated = true;
    const real = g.tick.bind(g); g.tick = () => {};
    window.tick = (n = 1, k = null) => { for (let x = 0; x < n; x++) { input.update(); if (k && !x) input.pressed.add(k); real(); input.endFrame(); i.input2.endFrame(); } };
    const total = () => g.players.reduce((s, q) => s + (q?.score || 0), 0);
    // Plays the bosses of a stage to its end. { paid, owed, bosses, extra, scene }
    window.beat = (n, { hero = 'clippy', mode = null, key = true } = {}) => {
        options.set('hero', hero); g._restartRun(); g.coopMode = !!mode; g.duoMode = mode === 'duo'; g.sharedLives = mode ? 6 : 3;
        g.transition = 0; g.transitionTarget = null; g.scene = 'stageCard'; g._startStage(n);
        for (let x = 0; x < 1500 && !(g.scene === 'play' && !g.transition); x++) tick(1, x % 40 === 39 ? 'start' : null);
        const calm = () => { for (const q of g.players) if (q) { q.godMode = true; q.hasExitKey = key; } for (let x = g.enemies.enemies.length - 1; x >= 0; x--) if (g.enemies.enemies[x].behavior !== 'boss') g.enemies.enemies.splice(x, 1); for (const list of ['items', 'pickups', 'crates', 'walls', 'secrets']) if (Array.isArray(g.pickups[list])) g.pickups[list].length = 0; };
        calm(); g.miniBossSpawned = true;
        const met = new Map(), said = [], shout = particles.floatingText; let low = Infinity; particles.floatingText = (x, y, t, ...r) => { said.push(String(t)); if (/^\+\d{4,}$/.test(t)) low = Math.min(low, y - g.camera.viewY); return shout.call(particles, x, y, t, ...r); };
        let kills = 0; for (const q of g.players) if (q) { const credit = q._creditKill; q._creditKill = function (e, ...r) { const s = this.score; credit.call(this, e, ...r); kills += this.score - s; }; }
        const before = total(); let keyAt = null;
        for (let t = 0; t < 9000 && !/^(?:stageClear|stageCard|title|bonziDefeat|story)$/.test(g.scene); t++) {
            if (g.scene !== 'play') { tick(1, t % 20 === 19 ? 'shoot' : null); continue; }
            calm(); const b = g.enemies.activeBoss(), p = g.player;
            if (!b) {      // to the arena, both of them in DUO
                const at = !g.bossSpawned && g._findSafeSpawn(g.level.data.bossTrigger.x + 20, 150, 12, 24);
                if (at) for (const q of g.players) if (q) Object.assign(q, { x: at.x, y: at.y, vx: 0, vy: 0 });
            }
            else if (!met.has(b)) { met.set(b, b.score); b.hp = 0.4; b.shieldUp = false; }
            else if (t % 6 === 0 && b.alive) { b.hp = Math.min(b.hp, 0.4); p.bullets.push({ x: b.x + b.w / 2, y: b.y + b.h / 2, prevX: b.x + b.w / 2, prevY: b.y + b.h / 2, vx: 0.1, vy: 0, damage: 9, weapon: 'MG', color: '#fff', life: 30, hits: new Set() }); }
            // The boss is down but the key is missing: he pays, and the stage goes on until it is there.
            if (!key && met.size && !b) { keyAt ??= t; if (t - keyAt > 60) { key = true; } }
            tick();
        }
        const cleared = g.scene, paid = total() - before; tick(120); const later = total() - before; particles.floatingText = shout;
        const owed = [...met.values()].reduce((s, v) => s + v, 0); g.coopMode = g.duoMode = false;
        return { n, bosses: [...met.keys()].map((b) => b.kind).join('+'), paid, owed, kills, later, scene: cleared, shown: [...met.values()].every((v) => said.includes('+' + v)), low: Math.round(low) };
    };
});
const run = (n, how) => page.evaluate(([n, how]) => window.beat(n, how), [n, how]);
const tell = (r) => `${r.bosses}: ${r.paid} of ${r.owed} + ${r.kills} for the kills, at ${r.scene}, the number ${r.low} down`;
// TARGET DOWN is stamped over the upper part of the picture: the number starts below it.
const right = (r) => r.owed > 0 && r.paid === r.owed + r.kills && r.later === r.paid && r.shown && r.low >= 105;
for (const n of [1, 14, 2, 3, 4, 5, 8, 10, 11, 12, 13, 17, 18, 21, 24, 26]) { const r = await run(n); check(`stage ${n}: every boss pays once, and it is shown`, right(r), tell(r)); }
{ const r = await run(1, { hero: 'bonzi' }); check('for Bonzi as well', right(r), tell(r)); }
{ const r = await run(2, { key: false }); check('once, too, when the key is still missing', right(r), tell(r)); }
{ const r = await run(3, { mode: 'tag' }); check('in TAG', right(r), tell(r)); }
{ const r = await run(3, { mode: 'duo' }); check('in DUO', right(r), tell(r)); }
// ---- and the next stage begins at its beginning ----
// The camera stayed where the boss had fallen, and in DUO, where nobody may leave the picture,
// it dragged both players along: they began stage 2 behind its middle, with the mini-boss there.
const next = await page.evaluate(() => {
    const out = {};
    for (const mode of ['duo', 'tag', null]) {
        options.set('hero', 'clippy'); g._restartRun(); g.coopMode = !!mode; g.duoMode = mode === 'duo'; g.sharedLives = 6; achievements.stats.secretStageDiscovered = true;
        g.transition = 0; g.transitionTarget = null; g.scene = 'mainMenu'; g._startStage(1); for (let x = 0; x < 2500 && !(g.scene === 'play' && !g.transition); x++) tick(1, x % 25 === 24 ? 'start' : null);
        g.miniBossSpawned = true; const at = g._findSafeSpawn(g.level.data.bossTrigger.x + 20, 150, 12, 24);
        for (let x = 0; x < 900 && !g.bossSpawned; x++) { for (const q of g.players) if (q) Object.assign(q, { x: Math.min(at.x, q.x + 12), y: at.y, vx: 0, vy: 0, godMode: true, hasExitKey: true }); g.enemies.enemies.length = 0; tick(1, g.scene !== 'play' ? 'shoot' : null); }
        for (let x = 0, t = 0; x < 6000 && g.currentStage === 1; x++) { const b = g.scene === 'play' && g.enemies.activeBoss(); if (b && ++t > 60 && t % 5 === 0) { b.hp = Math.min(b.hp, 0.4); g.player.bullets.push({ x: b.x + b.w / 2, y: b.y + b.h / 2, prevX: b.x, prevY: b.y, vx: 0.1, vy: 0, damage: 9, weapon: 'MG', color: '#fff', life: 30, hits: new Set() }); } tick(1, g.scene !== 'play' && x % 25 === 24 ? 'shoot' : null); }
        const seen = new Set(); let k = 0; for (let x = 0; x < 2500 && k < 60; x++) { tick(1, g.scene !== 'play' && x % 25 === 24 ? 'start' : null); if (g.scene === 'play') { seen.add([Math.round(g.camera.viewX), ...g.players.filter(Boolean).map((q) => Math.round(q.x))].join('/')); k++; } }
        out[mode || 'alone'] = `stage ${g.currentStage}: ${[...seen].join(' ')}${g.miniBossSpawned ? ' with the mini-boss' : ''}`; g.coopMode = g.duoMode = false;
    }
    return out;
});
check('stage 2 begins at its beginning, in DUO, in TAG and alone', next.duo === 'stage 2: 0/48/48' && next.tag === 'stage 2: 0/48/48' && next.alone === 'stage 2: 0/48', JSON.stringify(next));
check('no errors', !errors.length, errors.slice(0, 3).join(' | '));
await browser.close();
process.exit(fails.length ? 1 : 0);
