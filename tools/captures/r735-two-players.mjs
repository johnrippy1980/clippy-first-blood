// R735: two players for more than one stage.
//
// Nearly every older test starts ONE stage from scratch, so nobody noticed what only shows in
// a run of two that goes on: what a tag, a death or a stage before leaves behind, and all the
// places that asked for player 1 alone. Independent checkers played whole runs in DUO and TAG,
// before and after the repairs. What they found has its line here, or in r735-held-keys.mjs
// (pause and controls), r735-engine-lives.mjs and r735-boss-points.mjs.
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
await page.route('**/src/pixelfont.js', async (route) => {
    const r = await route.fetch();
    const log = "\n if (globalThis.__text && s) globalThis.__text.push(String(s).toUpperCase());";
    await route.fulfill({ response: r, body: (await r.text()).replace(/(export function drawText(?:Outlined)?\([^{]*\{)/g, `$1${log}`) });
});
await page.goto('http://localhost:8765/', { waitUntil: 'commit' });
await page.waitForFunction(() => window.__game?.scene === 'title', null, { timeout: 40000 });
await page.evaluate(async () => {
    const [i, a, o, p] = await Promise.all(['input', 'achievements', 'options', 'particles'].map((m) => import(`/src/${m}.js`)));
    const g = window.__game, input = i.input; Object.assign(window, { g, input, input2: i.input2, achievements: a.achievements, options: o.options, particles: p.particles });
    achievements.stats.bonziDefeated = true; achievements.stats.secretStageDiscovered = true; options.set('hero', 'clippy');
    const real = g.tick.bind(g); g.tick = () => {}; window.requestAnimationFrame = () => 0;      // the page's own loop would eat key presses
    window.tick = (n = 1, k = null) => { for (let x = 0; x < n; x++) { input.update(); input2.update(); if (k && !x) input.pressed.add(k); real(); input.endFrame(); input2.endFrame(); } };
    window.said = (draw = () => g.render()) => { window.__text = []; draw(); const t = window.__text; window.__text = null; return t; };
    window.playing = () => /Play$|^play$/.test(g.scene) && !g.transition;
    window.go = (n) => { g.transition = 0; g.transitionTarget = null; g.scene = 'stageCard'; g._startStage(n); for (let x = 0; x < 2500 && !playing(); x++) tick(1, x % 30 === 29 ? 'start' : null); return g._stageEngine() || g.player; };
    window.start = (mode) => { g._restartRun(); g.coopMode = !!mode; g.duoMode = mode === 'duo'; g.sharedLives = mode ? 6 : 3; };
    window.enter = (n, mode) => { start(mode); return go(n); };
    window.alone = () => { g.enemies.enemies.length = 0; g.enemies.bullets.length = 0; };
    // Both walk to the arena and meet the boss.
    window.meet = (who = g.players.filter(Boolean)) => { g.miniBossSpawned = true; const at = g._findSafeSpawn(g.level.data.bossTrigger.x + 20, 150, 12, 24);
        for (let x = 0; x < 3000 && !(g.scene === 'play' && g.enemies.activeBoss()); x++) { if (g.scene === 'play' && !g.bossSpawned) { for (const q of who) Object.assign(q, { x: Math.min(at.x, q.x + 12), y: at.y, vx: 0, vy: 0, hasExitKey: true }); for (const q of g.players) if (q) q.godMode = true; alone(); } tick(1, g.scene !== 'play' && x % 20 === 19 ? 'shoot' : null); } return g.enemies.activeBoss(); };
    window.out = (q) => { q.godMode = false; q.hp = 0; q.state = 'die'; q._duoDownT = Infinity; q.y = g.level.height - 40; };      // down for good: no lives left
});

// ---- DUO: the picture holds both in a boss fight ----
const frame = await page.evaluate(() => {
    enter(5, 'duo'); const b = meet(), [p1, p2] = g.players, seen = []; tick(30);
    const middle = b.x; for (const [one, two] of [[middle - 200, middle - 60], [middle - 60, middle - 200], [middle - 120, middle - 100]]) { const L = g._bossLair?.leftWall?.() || 0; for (let t = 0; t < 90; t++) { Object.assign(p1, { x: Math.max(L, one), y: 150, vx: 0, vy: 0 }); Object.assign(p2, { x: Math.max(L, two), y: 150, vx: 0, vy: 0 }); b.x = middle; b.hp = b.maxHp; tick(); } seen.push([p1, p2].map((q) => Math.round(q.x - g.camera.viewX)).join('/') + ([p1, p2].every((q) => q.x - g.camera.viewX > 6 && q.x + q.w - g.camera.viewX < 250) ? '' : ' OUT')); }
    return seen;
});
check('both stay in the picture in a boss fight, whoever is behind', !/OUT/.test(frame.join()), frame.join(', '));
const tall = await page.evaluate(() => { enter(8, 'duo'); const [a, b] = g.players, out = []; for (const gap of [0, 100, 224]) { g.camera.followDuo({ x: 0, y: 10, w: 12, h: 22 }, { x: 0, y: 10 + gap, w: 12, h: 22 }); const top = g.camera.targetY; out.push(`${Math.round(10 - top)}/${Math.round(10 + gap - top)}`); } return out; });
check('and when one is a picture above the other, half of each is seen', tall[2].split('/').every((v) => v > -14 && v < 214), tall.join(', '));

// In stage 8 one can stand a picture above the other, on the walk, while GATES fights both.
const walk = await page.evaluate(() => {
    enter(8, 'duo'); const b = meet(), out = [];
    for (const [up, down] of [[0, 1], [1, 0]]) { const u = g.players[up], d = g.players[down]; for (let t = 0; t < 150; t++) { Object.assign(u, { x: 1324, y: 58, vx: 0, vy: 0 }); Object.assign(d, { x: 1374, y: 234, vx: 0, vy: 0 }); b.hp = b.maxHp; g.enemies.bullets.length = 0; tick(); } out.push([u.y - g.camera.viewY, d.y + d.h - g.camera.viewY].map(Math.round)); }
    return out;
});
check('in the fight with GATES both are seen from head to foot, one on the walk and one below', walk.every(([head, foot]) => head >= 0 && foot <= 224), JSON.stringify(walk));

// ---- DUO: both fall in the same moment ----
const fall = await page.evaluate(() => {
    const out = {};
    for (const [n, from] of [[1, 1321], [13, 1331]]) {
        enter(n, 'duo'); alone(); g.miniBossSpawned = true; const at = g._findSafeSpawn(g.level.width * 0.53, 150, 12, 24); g._checkpoint = { x: at.x, y: at.y };
        for (let t = 0; t < 25; t++) { for (const q of g.players) Object.assign(q, { x: from, y: 60, vx: 0, vy: 0 }); alone(); tick(); }
        for (const q of g.players) q.kill(); const back = [];
        for (let t = 0; t < 700 && back.length < 90; t++) { alone(); tick(); if (t > 40 && g.players.every((q) => q._duoDownT == null && !g._isDown(q))) back.push(Math.max(...g.players.map((q) => Math.abs(q.x - at.x)))); }
        out[n] = [Math.round(at.x), Math.round(Math.max(...back)), back.length].join();
    }
    return out;
});
check('both down at once: they come back at the checkpoint and stay there', Object.values(fall).every((v) => +v.split(',')[1] < 24 && v.endsWith(',90')), JSON.stringify(fall));

// ---- DUO: who walks a little behind when the boss comes ----
const behind = await page.evaluate(() => {
    enter(10, 'duo'); for (let t = 0; t < 1500 && !(g.scene === 'play' && g.enemies.activeBoss()); t++) { if (g.scene === 'play') { if (!g.enemies.activeBoss()) alone(); for (const i of [input, input2]) i.held.add('right'); if (g.players[1].x > g.players[0].x - 30) input2.held.delete('right'); } tick(1, g.scene !== 'play' && t % 20 === 19 ? 'shoot' : null); } for (const i of [input, input2]) i.held.clear();
    return [...g.players.map((q) => Math.round(q.x)), Math.round(g.enemies.activeBoss()?.x)];
});
check('he is let in at the gate, beside his partner and not beside the boss', Math.abs(behind[1] - behind[0]) < 60 && behind[2] - behind[1] > 200, behind.join('/'));

// ---- DUO: one is out for good ----
const last = await page.evaluate(() => {
    const out = {}; enter(1, 'duo'); g.sharedLives = 0; const [p1, p2] = g.players; p1.x = 221; tick(2); down1(); const b = meet([p2]); out.p2 = Math.round(p2.x); out.boss = Math.round(b.x); out.wide = g.level.width;
    function down1() { p1.hp = 0; p1.state = 'die'; p1._duoDownT = 1e9; }
    enter(8, 'duo'); g.sharedLives = 0; const [q1, q2] = g.players; q1.hp = 0; q1.state = 'die'; q1._duoDownT = 1e9; q2.x = 900; g._keyWarnCD = 0; const says = [], shout = particles.floatingText; particles.floatingText = (x, y, t, ...r) => { says.push([Math.round(x), t]); return shout.call(particles, x, y, t, ...r); }; g._warnMissingExitKey(); particles.floatingText = shout; out.key = says.join();
    enter(1, 'duo'); alone(); const [, r2] = g.players; g.players[0].hp = 4; r2.hp = 1; r2.maxHp = 4; const beats = []; const au = window.__audio, sfx = au.sfx.bind(au); au.sfx = (n, ...r) => { beats.push(n); return sfx(n, ...r); }; for (let t = 0; t < 200; t++) { r2.hp = 1; r2.rageUsedThisStage = true; alone(); g._tickPlayHandleHeartbeat(); } au.sfx = sfx; out.beats = beats.filter((n) => n === 'heartbeat').length;
    return out;
});
check('the arena is built around the one who is left, not around the body', last.p2 > last.wide - 300 && last.boss > last.wide - 256, JSON.stringify(last));
check('and it is he who is told about the key', /^9\d\d,FIND THE EXIT KEY$/.test(last.key), last.key);
check('the last heart of player 2 is heard', last.beats >= 2, `${last.beats} heartbeats`);

// ---- DUO: BOSS RUSH ----
const rush = await page.evaluate(() => {
    enter(24, 'duo'); const [p1, p2] = g.players, b = meet(); p1.hp = p2.hp = 2; const at = b.x; p1.x = at - 200; p2.x = at + 10; g.enemies.enemies.length = 0; const hearts = [p1.hp, p2.hp]; g._spawnNextGauntlet(); const n = g.enemies.activeBoss();
    return { before: hearts.join('/'), after: `${p1.hp}/${p2.hp}`, gap: Math.round(n.x - (p2.x + p2.w)) };
});
check('the heart between two bosses is for both, and the next one keeps away from both', rush.after === '3/3' && rush.gap > 40, JSON.stringify(rush));

// ---- DUO: lives in the stages with an engine of their own ----
const lives = await page.evaluate(() => {
    const out = {}; enter(5, 'duo'); g.sharedLives = 1; go(6); out.six = g.sharedLives; g.sharedLives = 0; go(7); out.seven = g.sharedLives; g.sharedLives = 2; go(8); out.eight = g.sharedLives;
    g.sharedLives = 5; go(9); out.nine = g.sharedLives; g._continueGameOver(); out.continued = g.sharedLives; go(10); out.ten = g.sharedLives; g._restartRun(); out.fresh = [g.sharedLives, g._poolAside].join(); return out;
});
check('the pool is laid aside there: at least three, and none is missing afterwards', lives.six === 3 && lives.seven === 3 && lives.eight === 1 && lives.nine === 5 && lives.continued === 6 && lives.ten === 6 && lives.fresh === '6,', JSON.stringify(lives));

// ---- DUO: the lift, the hints of 3B, START ----
const small = await page.evaluate(() => {
    const out = {}; enter(13, 'duo'); alone(); const [p1, p2] = g.players, L = g.level.liftCars()[0]; out.lift = [];
    for (const [rider, other] of [[p1, p2], [p2, p1]]) { Object.assign(L, { y: L.topY ?? L.y, state: 'idle' }); const top = L.y; Object.assign(other, { x: 48, y: 150 }); Object.assign(rider, { x: L.col * 16 + 2, y: top - rider.h, vy: 0 }); for (let t = 0; t < 60; t++) g.level._updateLifts(p1, p2); out.lift.push(L.y > top + 8 && Math.abs(rider.y + rider.h - L.y) < 2); L.y = top; L.state = 'idle'; }
    enter(25, 'duo'); out.hints = g._turretArena._controlHintLines(); enter(25, 'tag'); out.one = g._turretArena._controlHintLines().length;
    // Player 2's START held for seven ticks, as a hand does.
    enter(1, 'duo'); alone(); const pad = { axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })), id: 'Xbox', index: 0, connected: true, mapping: 'standard' }, get = input._getGamepad; input._getGamepad = () => pad; tick(3); out.press = [];
    for (const n of [6, 7, 8]) { const seen = [g.scene]; pad.buttons[9].pressed = true; for (let t = 0; t < n; t++) { tick(); if (seen.at(-1) !== g.scene) seen.push(g.scene); } pad.buttons[9].pressed = false; tick(12); if (seen.at(-1) !== g.scene) seen.push(g.scene); out.press.push(seen.join('>')); }
    input._getGamepad = get; return out;
});
check('the lift of stage 13 carries either of them', small.lift.join() === 'true,true', small.lift.join());
check('3B tells both what to press', small.hints.length === 2 && /^P1 /.test(small.hints[0]) && /^P2 /.test(small.hints[1]) && small.hints.every((l) => l.length * 6 <= 240), small.hints.join(' // '));
// Real keys: the second keydown of a key that is down is a repeat, as the computer sends them.
const keys = {}; const scene = () => page.evaluate(() => { tick(); return g.scene; });
await page.evaluate(() => { enter(1, 'duo'); alone(); }); for (const [name, first] of [['Esc', null], ['fire', 'KeyX']]) {
    await page.evaluate(() => { g.transition = 0; g.scene = 'play'; input.releaseAll(); tick(4); }); const seen = [await scene()];
    if (first) { await page.keyboard.down(first); await scene(); await page.evaluate(() => { input2.pressed.add('pause'); input.pressed.add('pause'); }); } else await page.keyboard.down('Escape');
    for (let t = 0; t < 14; t++) { const s = await scene(); if (seen.at(-1) !== s) seen.push(s); await page.keyboard.down(first || 'Escape'); } await page.keyboard.up(first || 'Escape'); keys[name] = seen.join('>');
}
check('a key that is held through a pause is no new press', keys.Esc === 'play>pause' && keys.fire === 'play>pause', JSON.stringify(keys));
check('START on player 2\'s controller pauses once and resumes once', small.press.join(' ') === 'play>pause pause>play play>pause', small.press.join(' '));

// ---- TAG: what the one who leaves takes along, and what he does not ----
const tag = await page.evaluate(() => {
    const out = {}, swap = () => { g.tagCooldownT = 0; g._beginTagSwap(); for (let t = 0; t < 95; t++) tick(); };
    enter(1, 'tag'); alone(); const [c, b] = g.players; c.godMode = b.godMode = true; tick(20);
    const e = g.enemies.spawn(c.x + 150, c.y, 'cabinet'); Object.assign(e, { y: c.y - 12, h: 40, hp: 1000, maxHp: 1000, update() {}, contactDmg: 0, _grace: 0, activated: true });
    for (let k = 0; k < 5; k++) c.bullets.push({ x: c.x + 20 + k * 6, y: c.y + 8, prevX: c.x, prevY: c.y + 8, vx: 5, vy: 0, damage: 2, weapon: 'MG', color: '#fff', life: 60, hits: new Set() }); c._popups = []; b._popups = []; achievements.stats.coopStagesCleared.clear();
    g._beginTagSwap(); g._pendingBananaBarrage = null; out.passed = [c.bullets.length, b.bullets.length]; for (let t = 0; t < 50; t++) tick(); out.hurt = 1000 - e.hp; alone(); for (let t = 0; t < 60; t++) tick();
    // Out on a ledge, in again somewhere else.
    swap(); const who = g.player, other = g.players[1 - g.activePlayerIdx]; who.state = 'ledgehang'; who._ledgeAnchor = { x: 200, y: 80, hangX: 200, hangY: 80 }; swap(); g.player.x = 500; tick(5); swap(); tick(5); out.back = Math.round(g.player.x); out.same = g.player === who;
    // A tag as the stage ends: nothing of it is left over.
    g.tagCooldownT = 0; g._beginTagSwap(); tick(3); g._onStageClear(); out.swap = [g._swapAnimT, g._swapOutPlayer].join(); g._pendingBananaBarrage = { player: g.player, delay: 5 }; g.tagCooldownT = 400; go(2); out.next = [g.tagCooldownT, g._pendingBananaBarrage, g.players[1].bullets.length].join(); return out;
});
check('shots fly on after a tag and hit', tag.passed.join() === '0,5' && tag.hurt === 10, JSON.stringify([tag.passed, tag.hurt]));
check('who left on a ledge comes in where the other one stands', tag.same && Math.abs(tag.back - 500) < 40, String(tag.back));
check('a tag at the end of a stage leaves nothing behind', tag.swap === '0,' && tag.next === '0,,0', `${tag.swap} | ${tag.next}`);

// ---- TAG: out while low, on a thin platform and under a block ----
const low = await page.evaluate(() => {
    const out = {};
    for (const [n, x, y, name] of [[13, 1612, 184, 'ledge'], [4, 882, 184, 'block']]) {
        enter(n, 'tag'); alone(); g.miniBossSpawned = g.bossSpawned = true; g.players.forEach((q) => { q.godMode = true; }); tick(10); const c = g.player; Object.assign(c, { x, y, h: 8, vx: 0, vy: 0, state: 'crawl', onGround: true }); g.camera.snapTo(x, y);
        g.tagCooldownT = 0; g._beginTagSwap(); g._pendingBananaBarrage = null; for (let t = 0; t < 200; t++) { alone(); tick(); } const b = g.player, inside = [1, 6, 11].some((dx) => [1, b.h / 2, b.h - 2].some((dy) => g.level.isSolid(b.x + dx, b.y + dy)));
        out[name] = [b.character, Math.round(b.y + b.h), b.h, b.state, inside]; input.held.add('right'); for (let t = 0; t < 180; t++) { alone(); if (n === 13) break; tick(); } input.held.clear(); out[name].push(Math.round(b.x - x) > 40, b.h);
    }
    // A body that tumbles over the boss line starts nothing.
    enter(1, null); alone(); const p = g.player; g.miniBossSpawned = true; p.x = g.level.data.bossTrigger.x + 10; p.hp = 0; p.state = 'die'; g._tickPlayHandleBossTriggers(); out.body = g.bossSpawned || g.scene === 'bossIntro'; p.hp = 3; p.state = 'idle'; g._tickPlayHandleBossTriggers(); out.alive = g.bossSpawned || g.scene === 'bossIntro'; return out;
});
check('who comes in for one who crawled on a thin platform stays on it', low.ledge.slice(0, 2).join() === 'bonzi,192', low.ledge.join());
check('and under a block he crawls, and gets out by walking', low.block.join() === 'bonzi,192,8,crawl,false,true,22', low.block.join());
check('a body that tumbles over the boss line starts no fight', low.body === false && low.alive === true, `${low.body}, ${low.alive}`);

// ---- a stage with an engine of its own, picked after a platform stage was left with a body in it ----
const doom = await page.evaluate(() => {
    start(null); achievements.stats.lifeCleared.delete(23); delete achievements.stats.stageMedals[23]; go(4); const e = g.enemies.enemies[0]; e.hp = 0; e.alive = false; g._restartRun(); g._runWarped = true; go(23); const lay = g.enemies.enemies.filter((x) => !x.alive).length; g._doomEngine.player.score = 5000; let threw = null; try { g._onStageClear(); } catch (x) { threw = x.message; }
    return { lay, threw, scene: g.scene, credited: achievements.stats.lifeCleared.has(23), score: g.player?.score };
});
check('4B picked from STAGE SELECT counts, whatever lay about in the stage before', doom.lay > 0 && !doom.threw && doom.credited && doom.score === 5000, JSON.stringify(doom));
check('no errors', !errors.length, errors.slice(0, 3).join(' | '));

await browser.close();
process.exit(fails.length ? 1 : 0);
