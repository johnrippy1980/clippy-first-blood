// R728: BLOCK 11 and FLOOR 11 can be finished, with the keys in order.
//  - BLOCK 11's boss could be reached in eleven seconds with no keys at all
//  - FLOOR 11's blue key and secret BFG were sealed inside solid walls
//  - eighteen pickups and enemies stood inside wall tiles
//
// First by flood fill, then by walking each map from the first step to the exit
// with nothing but key presses. The engine is stepped by hand.
// @probe-timeout 60000
import { chromium } from 'playwright';

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
const fails = [], errors = [];
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) fails.push(name);
};
page.on('pageerror', (e) => errors.push(e.message));
await page.goto('http://localhost:8765/?art=lazy', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__game && window.__game.scene === 'title', null, { timeout: 40000 });

await page.evaluate(async () => {
    const { input } = await import('/src/input.js');
    const { STAGE_LOADERS } = await import('/src/level.js');
    const g = window.__game, screen = document.getElementById('screen');
    window.input = input;
    window.load = (n) => STAGE_LOADERS[n]();
    g.isShellModalOpen = () => true;                 // hold the real loop still
    window.key = (k, down) => screen.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup',
        { key: k, code: k.length === 1 ? 'Key' + k.toUpperCase() : k, bubbles: true, cancelable: true }));
    window.KEY = { 12: 'red', 13: 'yellow', 14: 'blue' };
    // Shortest way over the grid. `pass(x, y)` says what may be crossed.
    window.search = (map, sx, sy, pass) => {
        const W = map[0].length, prev = new Map([[sy * W + sx, -1]]), q = [[sx, sy]];
        for (const [x, y] of q) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const X = x + dx, Y = y + dy, k = Y * W + X;
            if (map[Y]?.[X] === undefined || prev.has(k) || !pass(X, Y)) continue;
            prev.set(k, y * W + x); q.push([X, Y]);
        }
        return {
            has: (x, y) => prev.has(Math.floor(y) * W + Math.floor(x)),
            path: (x, y) => { const out = []; for (let k = Math.floor(y) * W + Math.floor(x); prev.has(k) && k !== -1; k = prev.get(k)) out.unshift([k % W, (k / W) | 0]); return out; },
        };
    };
});

const rule = { 23: { name: 'BLOCK 11', needs: ['red', 'blue'], order: { red: [], blue: ['red'] }, weapons: ['chainsaw', 'shotgun'] },
    16: { name: 'FLOOR 11', needs: ['red', 'blue'], order: { red: [], yellow: [], blue: ['yellow'] }, weapons: ['bfg', 'chainsaw', 'shotgun'] } };

for (const n of [23, 16]) {
    const { name, needs, order, weapons } = rule[n];
    const r = await page.evaluate((n) => {
        const d = load(n), M = d.doomMap, out = {};
        const reach = (keys, plain = true) => search(M, Math.floor(d.doomStart.x), Math.floor(d.doomStart.y),
            (x, y) => !M[y][x] || M[y][x] === 30 || (plain && M[y][x] === 10) || keys.includes(KEY[M[y][x]]));
        const boss = d.doomEntities.find((e) => e.kind === 'boss');
        const keys = d.doomEntities.filter((e) => e.kind === 'key');
        out.keys = keys.map((k) => k.color).sort();
        // Every set of keys a player can really be carrying, starting from none.
        // Which of them get you to the boss, and to each key?
        out.boss = {}; out.get = {};
        for (const sets = [[]]; sets.length;) {
            const set = sets.shift(), label = set.join('+') || 'none', s = reach(set);
            if (label in out.boss) continue;
            out.boss[label] = s.has(boss.x, boss.y);
            for (const k of keys) if (!set.includes(k.color) && s.has(k.x, k.y)) {
                (out.get[k.color] ||= []).push(label);
                sets.push([...set, k.color].sort());
            }
        }
        const all = reach(['red', 'yellow', 'blue']);
        out.exit = all.has(d.exitAt.x, d.exitAt.y);
        out.buried = d.doomEntities.filter((e) => M[Math.floor(e.y)][Math.floor(e.x)] !== 0).map((e) => `${e.kind} ${e.x},${e.y}`);
        out.sealed = d.doomEntities.filter((e) => !all.has(e.x, e.y)).map((e) => `${e.kind}${e.color || e.weapon ? ' ' + (e.color || e.weapon) : ''} ${e.x},${e.y}`);
        out.weapons = d.doomEntities.filter((e) => e.kind === 'weapon' && all.has(e.x, e.y)).map((e) => e.weapon).sort();
        return out;
    }, n);
    const opens = Object.entries(r.boss).filter(([, v]) => v).map(([k]) => k);
    check(`${name}: the boss is behind ${needs.join(' and ')}`, opens.length > 0 && opens.every((s) => needs.every((k) => s.includes(k))), `reachable with ${opens.join(', ')}`);
    for (const [k, before] of Object.entries(order)) {
        const with_ = r.get[k] || [];
        check(`${name}: ${k} key ${before.length ? `needs ${before.join(' and ')} first` : 'is free to take'}`,
            with_.length > 0 && (before.length ? with_.every((s) => before.every((b) => s.includes(b))) : with_.includes('none')), `reachable with ${with_.join(', ') || 'nothing'}`);
    }
    check(`${name}: nothing is buried in a wall or sealed off`, !r.buried.length && !r.sealed.length, [...r.buried, ...r.sealed].join('; ') || 'ok');
    check(`${name}: every weapon it should have can be found`, r.weapons.join() === weapons.join(), r.weapons.join(', '));
    check(`${name}: the exit can be reached`, r.exit);

    // Walk it. No monsters, so this is only about the building.
    const walk = await page.evaluate(([n, goals]) => {
        const g = window.__game;
        g._startStage(n); g.transition = 0; g.transitionTarget = null; g.scene = 'doomPlay';
        input.releaseAll(); input.pointerLocked = false; input.activeDevice = 'keyboard';
        const d = g._doomEngine, p = d.player, M = d.map, log = [];
        d._introT = 0;
        const boss = d.entities.find((e) => e.kind === 'boss');
        const keys = d.entities.filter((e) => e.kind === 'key');
        d.entities = keys.slice(); d._bossIntroFired = true;
        const held = new Set();
        const hold = (want) => { for (const k of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'z']) if (want.includes(k) !== held.has(k)) { key(k, want.includes(k)); held[want.includes(k) ? 'add' : 'delete'](k); } };
        const open = (x, y) => d.doorsOpened.has(`${x},${y}`);
        const pass = (x, y) => !M[y][x] || M[y][x] === 30 || open(x, y) || M[y][x] === 10 || d.keys.has(KEY[M[y][x]]);
        let ticks = 0;
        const go = (gx, gy, done) => {
            for (let i = 0; i < 60 * 90; i++, ticks++) {
                if (done()) { hold([]); return true; }
                const path = search(M, Math.floor(p.x), Math.floor(p.y), pass).path(gx, gy);
                if (!path.length) { hold([]); log.push(`no way to ${gx},${gy}`); return false; }
                const [tx, ty] = path[1] ? [path[1][0] + 0.5, path[1][1] + 0.5] : [gx, gy];
                const err = Math.atan2(Math.sin(Math.atan2(ty - p.y, tx - p.x) - p.angle), Math.cos(Math.atan2(ty - p.y, tx - p.x) - p.angle));
                const want = [];
                if (Math.abs(err) > 0.05) want.push(err > 0 ? 'ArrowRight' : 'ArrowLeft');
                const door = path[1] && M[path[1][1]][path[1][0]] && M[path[1][1]][path[1][0]] !== 30 && !open(...path[1]);
                if (door && Math.hypot(tx - p.x, ty - p.y) < 0.95) { if (Math.abs(err) < 0.4 && i % 6 === 0) { want.push('z'); if (KEY[M[path[1][1]][path[1][0]]]) log.push(`${KEY[M[path[1][1]][path[1][0]]]} door`); } }
                else if (Math.abs(err) < 0.45) want.push('ArrowUp');
                hold(want);
                d.update(); input.endFrame();
            }
            hold([]); log.push(`gave up at ${p.x.toFixed(1)},${p.y.toFixed(1)}`);
            return false;
        };
        for (const c of goals) { const k = keys.find((e) => e.color === c); if (!k || !go(k.x, k.y, () => d.keys.has(c))) return { ok: false, log }; log.push(`${c} key`); }
        if (!go(boss.x, boss.y, () => Math.hypot(boss.x - p.x, boss.y - p.y) < 0.6)) return { ok: false, log };
        log.push('boss');
        d._onBossKill(boss); d._hitStopFrames = 0; d._slowMoFrames = 0;
        const out = go(d.data.exitAt.x + 0.5, d.data.exitAt.y + 0.5, () => d._levelCleared);
        log.push(out ? 'exit' : 'no exit');
        return { ok: out, log: log.filter((s, i) => s !== log[i - 1]), seconds: Math.round(ticks / 60) };
    }, [n, Object.keys(order)]);
    check(`${name}: walked from start to exit on the keyboard`, walk.ok, `${walk.log.join(' > ')}${walk.seconds ? `, ${walk.seconds}s` : ''}`);
}

// Without the card, the door stays shut and nothing gets past it.
const denied = await page.evaluate(() => {
    const g = window.__game;
    g._startStage(23); g.transition = 0; g.transitionTarget = null; g.scene = 'doomPlay';
    const d = g._doomEngine, p = d.player;
    d._introT = 0; d.entities.length = 0;
    p.x = 23.5; p.y = 6.5; p.angle = 0;
    key('ArrowUp', true);
    for (let i = 0; i < 120; i++) { key('z', i % 10 < 5); d.update(); input.endFrame(); }
    key('ArrowUp', false); key('z', false);
    return +p.x.toFixed(2);
});
check('a locked door holds without its card', denied < 24, `stopped at x ${denied}, the door is at 24`);
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
process.exit(fails.length ? 1 : 0);
