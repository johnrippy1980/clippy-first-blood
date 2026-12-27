// R735: the modes beside the campaign, for one and for two.
//
// ENDLESS: a paper folder backs off when the hero comes near. At the side walls it backed out
// through the wall, where nothing hits it, and the wave did not end for minutes.
// TAG in ENDLESS and BOSS RUSH: who falls is back in the next stage, but these have none. He
// stayed away for the rest of the run, whatever lives were left, and T did nothing.
// A daily challenge counts for no trophy of the campaign. In co-op it did.
// @probe-timeout 60000
import { chromium } from 'playwright';

const fails = [], errors = [];
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) fails.push(name);
};
const browser = await chromium.launch();
const page = await browser.newPage();
page.on('pageerror', (e) => errors.push(e.message));
await page.route('**/api/runs**', (r) => r.fulfill({ json: { ok: true, entries: [] } }));
await page.goto('http://localhost:8765/', { waitUntil: 'commit' });
await page.waitForFunction(() => window.__game?.scene === 'title', null, { timeout: 40000 });
await page.evaluate(async () => {
    const [i, a, d] = await Promise.all(['input', 'achievements', 'daily'].map((m) => import(`/src/${m}.js`)));
    const g = window.__game, input = i.input, real = g.tick.bind(g); g.tick = () => {}; window.requestAnimationFrame = () => 0;
    Object.assign(window, { g, input, achievements: a.achievements, daily: d });
    window.tick = (n = 1, k = null) => { for (let x = 0; x < n; x++) { input.update(); if (k && !x) input.pressed.add(k); real(); input.endFrame(); i.input2.endFrame(); } };
    window.playing = () => g.scene === 'play' && !g.transition;
    window.enter = (n, mode = null) => {
        g._restartRun(); g.coopMode = !!mode; g.duoMode = mode === 'duo'; g.sharedLives = mode ? 6 : 3; g.transition = 0; g.transitionTarget = null; g.scene = 'stageCard'; g._startStage(n);
        for (let x = 0; x < 2500 && !playing(); x++) tick(1, x % 30 === 29 ? 'start' : null);
    };
    window.safe = () => { for (const p of g.players) if (p && !g._isDown(p)) Object.assign(p, { iFrames: 60, hp: p.maxHp }); };
    window.fall = () => { const p = g.player; p.kill(); for (let t = 0; t < 400 && (g.player === p || g._swapAnimT > 0); t++) tick(); return g.player !== p; };
});

// ---- ENDLESS: the hero stands at either wall, the folders keep their distance ----
const folders = await page.evaluate(() => {
    enter(27); const W = g.level.width, out = [];
    for (const side of [0, 1]) {
        g.enemies.enemies.length = 0; const p = g.player, x = side ? W - 60 : 48; let far = 0;
        const e = g.enemies.spawn(side ? W - 48 : 32, 120, 'folder'); e.spawnY = 100;
        for (let t = 0; t < 900 && e.alive; t++) { Object.assign(p, { x, vx: 0 }); safe(); g._endless.pendingSpawns = 0; g.enemies.bullets.length = 0; tick(); far = Math.max(far, side ? e.x + e.w - (W - 16) : 16 - e.x); }
        out.push([e.behavior || e.tpl?.behavior, Math.round(e.x), Math.round(far)]);
    }
    return { W, out };
});
check('ENDLESS: a folder that backs off stays in front of the wall', folders.out.every(([kind, , far]) => kind === 'fly_sine' && far <= 0), JSON.stringify(folders));

// ---- TAG: who has fallen comes back with the next wave, and with the next boss ----
const back = await page.evaluate(() => {
    const out = {}; enter(27, 'tag'); const other = () => g.players[1 - g.activePlayerIdx];
    const swapped = fall(), down = g._isDown(other()), pool = g.sharedLives; g.tagCooldownT = 0; let was = g.player; tick(1, 'tag'); const early = g.player !== was;
    const wave = g._endless.wave; for (let t = 0; t < 4000 && g._endless.cleared < wave; t++) { safe(); g._endless.pendingSpawns = 0; g.enemies.enemies.length = 0; tick(); }
    const up = !g._isDown(other()), hp = other().hp; g.tagCooldownT = 0; was = g.player; tick(1, 'tag'); out.endless = [swapped, down, early, g._endless.cleared, up, hp, g.player !== was, g.sharedLives === pool].join();
    enter(24, 'tag'); g.miniBossSpawned = true; const at = g._findSafeSpawn(g.level.data.bossTrigger.x + 20, 150, 12, 24);
    for (let t = 0; t < 3000 && !(playing() && g.enemies.activeBoss()); t++) { if (playing() && !g.bossSpawned) { Object.assign(g.player, { x: Math.min(at.x, g.player.x + 12), y: at.y, vx: 0, vy: 0 }); safe(); } tick(1, !playing() && t % 20 === 19 ? 'shoot' : null); }
    fall(); const lay = g._isDown(other()), queue = g._gauntletQueue.length; for (let t = 0; t < 1500 && g._gauntletQueue.length === queue; t++) { safe(); const b = g.enemies.activeBoss(); if (b && t % 6 === 0) { b.hp = Math.min(b.hp, 0.4); g.player.bullets.push({ x: b.x + b.w / 2, y: b.y + b.h / 2, prevX: b.x, prevY: b.y, vx: 0.1, vy: 0, damage: 9, weapon: 'MG', color: '#fff', life: 30, hits: new Set() }); } tick(1, !playing() && t % 20 === 19 ? 'shoot' : null); }
    out.rush = [lay, g._gauntletQueue.length < queue, !g._isDown(other())].join(); return out;
});
check('TAG in ENDLESS: the fallen one is back with the next wave, and T works again', back.endless === 'true,true,false,1,true,4,true,true', back.endless);
check('TAG in BOSS RUSH: with the next boss', back.rush === 'true,true,true', back.rush);

// ---- a daily challenge in co-op leaves the trophies of the campaign alone ----
const credit = await page.evaluate(() => {
    const read = () => { const s = achievements.stats; return [s.coopBestScore, s.coopStagesCleared.size, s.duoStagesCleared.size, s.coopNoDamageStages, s.coopFlawlessCampaign].join(); }, out = {};
    for (const mode of ['tag', 'duo']) for (const isDaily of [true, false]) {
        achievements.stats.coopStagesCleared.clear(); achievements.stats.duoStagesCleared.clear(); Object.assign(achievements.stats, { coopBestScore: 0, coopNoDamageStages: 0, coopFlawlessCampaign: false });
        g._restartRun(); g.dailyMode = isDaily; g.dailyChallenge = isDaily ? { mods: {}, id: 'x', date: '2027-01-04' } : null; g.coopMode = true; g.duoMode = mode === 'duo'; g.sharedLives = 6; g.transition = 0; g.transitionTarget = null; g.scene = 'stageCard'; g._startStage(1); g.dailyMode = isDaily;
        for (let x = 0; x < 2500 && !playing(); x++) tick(1, x % 30 === 29 ? 'start' : null); g.player.score = 250000; g._onStageClear(); tick(30); out[mode + (isDaily ? ' daily' : '')] = read(); g.dailyMode = false;
    }
    return out;
});
check('a daily in co-op counts for no trophy of the campaign, a campaign does', credit['tag daily'] === '0,0,0,0,false' && credit['duo daily'] === '0,0,0,0,false' && /^250\d+,1,0,/.test(credit.tag) && /^250\d+,1,1,/.test(credit.duo), JSON.stringify(credit));
const bare = await page.evaluate(async () => (await (await fetch('/src/daily.js')).text()).match(/name: 'BARE HANDS',\s+desc: '([^']*)'/)?.[1]);
check('BARE HANDS says that no pickups come at all', bare === 'NO PICKUPS.', bare);
check('no errors', !errors.length, errors.slice(0, 3).join(' | '));

await browser.close();
process.exit(fails.length ? 1 : 0);
