// R731: six small faults of the platform stages.
//
// Bonzi's banana blast did nothing to crates and breakable walls, running right into a wall
// was running and standing in turn, the shots of a dying Clippy hung in the air, a sapper's
// mines lay there for good, a shot at a mine or a shell took a second bullet with it, and
// Clippy's face in the corner covered what enemies think.
//
// The real game loop runs; the test only holds the clock and places things.
// @probe-timeout 45000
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
// Where words are written into the picture.
await page.route('**/src/pixelfont.js', async (route) => {
    const r = await route.fetch();
    const log = "\n if (globalThis.__text && ctx.canvas.id === 'screen') globalThis.__text.push({ s: String(s), x, y });";
    await route.fulfill({ response: r, body: (await r.text()).replace(/(export function drawText\([^{]*\{)/, `$1${log}`) });
});
await page.goto('http://localhost:8765/', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__game?.scene === 'title', null, { timeout: 40000 });

const r = await page.evaluate(async () => {
    const { input } = await import('/src/input.js');
    const { sprites } = await import('/src/sprites.js');
    const { stageArt } = await import('/src/art.js');
    const g = window.__game, T = 16, out = {};
    window.requestAnimationFrame = () => 0;
    await new Promise((ok) => { setTimeout(ok, 50); });
    await sprites.load([...stageArt(1), 'face_clippy_hurt', 'face_clippy_low', 'face_clippy_rage']);
    const start = (n = 1) => {
        g._startStage(n); g.transition = 0; g.transitionTarget = null; g.scene = 'play'; g.miniBossSpawned = true;
        g.enemies.enemies.length = 0; g.enemies.bullets.length = 0; g.pickups.clear();
        g.player.rageUsedThisStage = true;
        return g.player;
    };
    const step = (n, keys = [], seen = null) => {
        for (const k of keys) { input.held.add(k); input.pressed.add(k); }
        for (let i = 0; i < n; i++) { g.tick(); input.pressed.clear(); input.released.clear(); seen?.(i); }
        for (const k of keys) input.held.delete(k);
    };
    const shot = (p, x, y, more = {}) => { const b = { x, y, prevX: x, prevY: y, vx: 0, vy: 0, damage: 1, color: '#fff', weapon: 'MG', life: 80, hits: new Set(), ...more }; p.bullets.push(b); return b; };
    let p = start();

    // ---- 1. the banana ----
    const blast = (n, x, y) => { for (let i = 0; i < n; i++) p._detonateBanana({ x, y }); };
    g.pickups.spawnCrate(300, 100, 'SPREAD'); g.pickups.spawnCrate(360, 100, 'LASER');
    g.pickups.spawnWall(300, 60, 16, 16, 'GRENADE', 'JUNGLE');
    const [near, far] = g.pickups.crates, wall = g.pickups.walls[0];
    blast(1, 307, 120); out.crate = [near.hp, far.hp];
    blast(1, 307, 120); out.broken = [near.alive, far.alive]; out.drops = g.pickups.pickups.map((k) => k.type);
    blast(1, 308, 50); out.wall = [wall.hp, wall.cracks];
    blast(2, 308, 50); out.wallGone = !wall.alive; out.wallDrops = g.pickups.pickups.map((k) => k.type);
    step(1); out.left = [g.pickups.crates.length, g.pickups.walls.length, g.pickups.pickups.length];

    // ---- 2. against a wall, both ways ----
    const flat = () => { for (let c = 14; c < 90; c++) for (let row = 6; row < g.level.data.height; row++) { const s = (a, b) => g.level.isSolid((c + a) * T + 8, (row + b) * T + 8); if ([-3, -2, -1, 0, 1, 2, 3].every((k) => s(k, 0) && !s(k, -1) && !s(k, -2) && !s(k, -3))) return { x: c * T, y: row * T }; } return null; };
    const at = flat();
    const push = (key, side) => {
        p = start(); p.iFrames = 60;
        for (let up = 1; up < 4; up++) g.level.tiles[at.y / T - up][at.x / T + side * 2] = 1;
        p.x = at.x + 2; p.y = at.y - p.h; step(60, [key]);
        const seen = []; step(40, [key], () => seen.push(p.state));
        return { states: [...new Set(seen)].join(' '), x: p.x - at.x };
    };
    const tiles = g.level.tiles.map((row) => [...row]);
    out.right = push('right', 1); g.level.tiles.forEach((row, i) => row.splice(0, row.length, ...tiles[i]));
    out.leftWall = push('left', -1); g.level.tiles.forEach((row, i) => row.splice(0, row.length, ...tiles[i]));

    // ---- 3. shots of the dying ----
    p = start(); p.x = at.x; p.y = at.y - p.h; step(2);
    const flying = shot(p, p.x + 20, p.y - 20, { vx: 2 });
    p.kill(); p.deathTimer = 0;
    const from = flying.x; step(20); out.flown = flying.x - from; out.dying = p.state;
    step(70); out.after = p.bullets.length;

    // ---- 4. mines ----
    p = start(); p.x = 40; p.iFrames = 9999;
    g.enemies.spawn(at.x, at.y - 12, 'sapper');
    const sapper = g.enemies.enemies[0]; sapper._dropMine(g.level); g.enemies.enemies.length = 0;
    const mine = g.enemies.bullets.find((b) => b._mine);
    let ticks = 0; for (; ticks < 1500 && g.enemies.bullets.includes(mine); ticks++) { step(1); if (ticks === 300) out.armed = mine._mineSettled && mine._mineArm <= 0; }
    out.mine = { ticks, meant: sapper.tpl.mineLife, bangs: g.enemies.bullets.length };

    // ---- 5. one mine or shell, one bullet ----
    const hit = (kind) => {
        p = start(); p.x = 40; p.iFrames = 9999;
        g.enemies.spawn(at.x, at.y - 12, 'sapper');
        g.enemies.enemies[0]._dropMine(g.level); g.enemies.enemies.length = 0;
        const m = g.enemies.bullets.find((b) => b._mine);
        if (kind === 'shell') { m._mine = false; m._mortar = true; m._reticleY = m.y + 99; m._reticleX = m.x; }
        const used = shot(p, m.x, m.y), others = [shot(p, m.x + 60, m.y - 30), shot(p, m.x + 80, m.y - 30)];
        g.enemies.update(g.level, p);
        return { cleared: !!m._intercepted, used: !p.bullets.includes(used), others: others.filter((b) => p.bullets.includes(b)).length };
    };
    out.hitMine = hit('mine'); out.hitShell = hit('shell');

    // ---- 6. thoughts and the face ----
    const bubble = (hp, dx, top, line = 'MUST\'VE BEEN THE WIND') => {
        p = start(); p.x = at.x; p.y = at.y - p.h; p.hp = hp; step(3); p.hp = hp;
        g.enemies.enemies.length = 0; g.enemies.spawn(g.camera.viewX + dx, g.camera.viewY + top, 'stapler');
        const e = g.enemies.enemies.at(-1); e._lostBubble = { text: line, life: 100 };
        globalThis.__text = []; g.render(); const all = globalThis.__text; globalThis.__text = null;
        const t = all.find((w) => w.s === line);       // written around its middle
        return t ? { x0: Math.round(t.x - (line.length * 6 + 7) / 2), x1: Math.round(t.x + (line.length * 6 + 7) / 2), y0: t.y - 2, y1: t.y + 9 } : null;
    };
    const lap = (b) => !!b && b.x1 > 224 && b.x0 < 254 && b.y1 > 31 && b.y0 < 59;
    out.bubbles = [];
    for (const hp of [2, 1]) for (let dx = 130; dx <= 240; dx += 10) for (let top = 40; top <= 100; top += 6) {
        const b = bubble(hp, dx, top); if (b) out.bubbles.push(lap(b));
    }
    const well = bubble(p.maxHp, 236, 60); out.healthy = well && well.x1;
    return out;
});
check('the blast hurts a crate in its reach, not the one beside it', r.crate[0] < 3 && r.crate[0] > 0 && r.crate[1] === 3, `3, 3 -> ${r.crate.join(', ')}`);
check('the second one breaks it and frees what is in it', !r.broken[0] && r.broken[1] && r.drops.join() === 'SPREAD', `${r.broken} ${r.drops}`);
check('a breakable wall cracks, then breaks, and drops its secret', r.wall[0] < 6 && r.wall[1] > 0 && r.wallGone && r.wallDrops.includes('GRENADE'), `${r.wall} ${r.wallGone} ${r.wallDrops}`);
check('each is gone, and pays once', r.left.join() === '1,0,2', r.left.join());
check('running right into a wall he stands still, as on the left', r.right.states === 'idle' && r.leftWall.states === 'idle', `right: ${r.right.states}, left: ${r.leftWall.states}`);
check('flush with it on both sides', r.right.x === 20 && r.leftWall.x === -16, `${r.right.x}, ${r.leftWall.x}`);
check('his shots fly on while he dies', r.dying === 'die' && r.flown === 40, `${r.flown} px in 20 ticks`);
check('and none is left hanging there', r.after === 0, `${r.after}`);
check('a mine lies there as long as the sapper is meant to leave it', r.armed && Math.abs(r.mine.ticks - r.mine.meant) < 5 && !r.mine.bangs, JSON.stringify(r.mine));
for (const [what, h] of [['mine', r.hitMine], ['shell', r.hitShell]]) check(`shooting a ${what} costs one bullet`, h.cleared && h.used && h.others === 2, JSON.stringify(h));
check('a thought never lies under his face', r.bubbles.length > 100 && !r.bubbles.some(Boolean), `${r.bubbles.filter(Boolean).length} of ${r.bubbles.length} did`);
check('in good health it may use the whole width', r.healthy > 245, `right edge ${r.healthy}`);
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
console.log(fails.length ? `\nFAILED: ${fails.join('; ')}` : '\nall good');
process.exit(fails.length ? 1 : 0);
