// R731: at the top of a ladder he stands on it, and DOWN takes him back onto it.
//
// Holding UP up there switched between climbing and falling (14 times in 80 frames), his
// feet 7 px below the last rung: nobody could stand on a ladder, only jump off it.
//
// Every ladder of every stage is climbed, stood on, left and taken again, with the real
// game loop. The keys are put into the input; the test only holds the clock.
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
await page.goto('http://localhost:8765/', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__game?.scene === 'title', null, { timeout: 40000 });

const ladders = await page.evaluate(async () => {
    const { input } = await import('/src/input.js');
    const { STAGE_LOADERS } = await import('/src/level.js');
    const g = window.__game, T = 16, out = [];
    window.requestAnimationFrame = () => 0;
    await new Promise((ok) => { setTimeout(ok, 50); });
    const step = (n, keys = [], seen = null) => {
        for (const k of keys) { input.held.add(k); input.pressed.add(k); }
        for (let i = 0; i < n; i++) {
            g.enemies.enemies.length = 0; g.enemies.bullets.length = 0;
            g.player.iFrames = 60; g.player.hp = g.player.maxHp;
            g.tick(); input.pressed.clear(); input.released.clear();
            seen?.(g.player);
        }
        for (const k of keys) input.held.delete(k);
    };
    for (const n of Object.keys(STAGE_LOADERS).map(Number)) {
        const grid = STAGE_LOADERS[n]?.()?.tiles;
        if (!grid?.some((row) => row.includes(3))) continue;
        g._startStage(n); g.transition = 0; g.transitionTarget = null; g.scene = 'play'; g.miniBossSpawned = true;
        g.pickups.clear();          // two ladders have a block to shoot on them or beside them
        const L = g.level, p = g.player;
        for (let c = 0; c < grid[0].length; c++) for (let row = 1; row < grid.length; row++) {
            if (grid[row][c] !== 3 || grid[row - 1][c] === 3) continue;
            let end = row; while (grid[end + 1]?.[c] === 3) end++;
            // A platform laid across the ladder is where it ends.
            const top = (grid[row - 1][c] === 2 ? row - 1 : row) * T, mid = c * T + 8;
            const r = { at: `${n}/${c}` };
            // He holds on to the lowest rungs, `off` px beside the middle of the ladder.
            const hold = (off = 0) => {
                p.resetForStage(); p.x = mid - p.w / 2 + off; p.y = end * T + 2 - p.h / 2; p.vx = p.vy = 0;
                g.camera.snapTo(p.x, p.y); step(1, ['up']);
            };
            const feet = () => +(p.y + p.h - top).toFixed(2);
            const climb = (off = 0) => { hold(off); step(Math.ceil((end - row + 3) * T / 1.4) + 8, ['up']); };

            climb();
            const states = new Set(); let turns = 0, last = p.state;
            step(80, ['up'], (q) => { states.add(q.state); if (q.state !== last) turns++; last = q.state; });
            Object.assign(r, { turns, up: feet(), states: [...states].join(' ') });
            step(30); r.still = feet();
            // From a hop he comes down on it again.
            step(2, ['jump']); step(70); r.hop = feet();
            // DOWN and he climbs; he can stop on the way, and goes up again.
            step(12, ['down']); r.down = p.state; r.low = feet();
            step(20); r.waits = p.state === 'climb' && feet() === r.low;
            step(30, ['up']); r.again = feet();
            // All the way down, wherever on it he stood, he gets past what is built beside it.
            r.stuck = [];
            for (const off of [-6, -3, 3, 6]) {
                climb(off); p.x = mid - p.w / 2 + off;
                if ([1, 12, 21].some((dy) => L.isSolid(p.x, p.y + dy) || L.isSolid(p.x + p.w - 0.01, p.y + dy))) continue;   // a wall is there
                step(2);
                if (feet() !== 0) { r.stuck.push(`${off} not on top`); continue; }
                const want = Math.min((end + 1) * T, L.height - T);
                step(Math.ceil((want - top) / 1.4) + 14, ['down']);
                if (p.y + p.h < want - 1) r.stuck.push(`${off} ends at ${feet()}`);
            }
            // Off to either side he never ends up inside anything.
            r.side = [];
            for (const key of ['left', 'right']) {
                climb(); step(14, [key]);
                const inside = [2, 11, 20].some((dy) => L.isSolid(p.x + 1, p.y + dy) || L.isSolid(p.x + p.w - 1, p.y + dy));
                const free = !L.isSolid(mid + (key === 'left' ? -1 : 1) * T, top - 4);
                if (inside || (free && Math.abs(p.x + p.w / 2 - mid) < 9)) r.side.push(key);
            }
            // A fall past the top, with nothing pressed, ends on it.
            p.resetForStage(); p.x = mid - p.w / 2; p.y = top - p.h - 20; p.vx = p.vy = 0; step(50); r.fall = feet();
            out.push(r);
        }
    }
    return out;
});
const every = (name, ok, tell) => {
    const bad = ladders.filter((l) => !ok(l));
    check(name, ladders.length >= 14 && !bad.length, bad.length ? `${bad.length} of ${ladders.length}: ${bad.slice(0, 4).map((l) => `${l.at} ${tell(l)}`).join(', ')}` : `${ladders.length} ladders`);
};
every('UP held at the top: he stands there, nothing flickers', (l) => l.turns === 0 && l.up === 0, (l) => `${l.turns} changes (${l.states}), feet ${l.up}`);
every('he stays when the key is let go', (l) => l.still === 0, (l) => `feet ${l.still}`);
every('he lands on it again after a jump', (l) => l.hop === 0, (l) => `feet ${l.hop}`);
every('a fall onto the top ends there', (l) => l.fall === 0, (l) => `feet ${l.fall}`);
every('DOWN takes him back onto the ladder', (l) => l.down === 'climb' && l.low > 8, (l) => `${l.down}, feet ${l.low}`);
every('he can wait on it and go up again', (l) => l.waits && l.again === 0, (l) => `waits ${l.waits}, feet ${l.again}`);
every('nothing beside it holds him up on the way down', (l) => !l.stuck.length, (l) => l.stuck.join('; '));
every('he walks off to both sides', (l) => !l.side.length, (l) => l.side.join(' '));
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
console.log(fails.length ? `\nFAILED: ${fails.join('; ')}` : '\nall good');
process.exit(fails.length ? 1 : 0);
