// R728: what level fire can reach, standing, crouching, crawling and sliding.
// Standing shots do damage 18px above the floor. At 15px they stopped at every
// one-tile step, so whole stretches of the boss rooms were out of reach, and they
// passed 1px under crates, walls and the switch that hang one tile up. Crawling
// and sliding aimed into the floor and hit nothing at all.
//
// Real key events. The loop is held and stepped by hand, so a busy machine
// cannot change the result.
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
const scene = () => page.evaluate(() => window.__game.scene);
await page.goto('http://localhost:8765/', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__game && window.__game.scene !== 'boot', null, { timeout: 25000 });
await page.evaluate(() => window.__game._startStage(1));
await page.focus('#screen');
await page.waitForFunction(() => window.__game.scene === 'stageIntro', null, { timeout: 15000 });
for (let i = 0; i < 100 && await scene() !== 'play'; i++) { await page.keyboard.press('Enter'); await page.waitForTimeout(100); }

const ready = await page.evaluate(async () => {
    const { input } = await import('/src/input.js');
    const g = window.__game, L = g.level, T = 16;
    window.requestAnimationFrame = () => 0;
    window.__step = (n, each) => { for (let i = 0; i < n; i++) { input.update(); g.tick(); input.endFrame(); each?.(i); } };
    window.__key = (type, key) => window.dispatchEvent(new KeyboardEvent(type, { key }));
    // Hold keys for n steps, then let go.
    window.__hold = (keys, n, each) => {
        for (const k of keys) window.__key('keydown', k);
        window.__step(n, (i) => { g.player.hp = 4; g.player.iFrames = 2; each?.(i); });
        for (const k of [...keys].reverse()) window.__key('keyup', k);
        window.__step(1);
    };
    for (let x = 160; x < L.width - 300; x += T) for (let floor = L.height - T; floor > 80; floor -= T) {
        let flat = true;
        for (let i = -9; i <= 13 && flat; i++) {
            if (!L.isSolid(x + i * T + 8, floor + 4)) flat = false;
            for (let up = 4; up < 68 && flat; up += 8) if (L.isSolid(x + i * T + 8, floor - up)) flat = false;
        }
        if (!flat) continue;
        const Crate = g.pickups.crates[0].constructor, Wall = g.pickups.walls[0].constructor;
        window.__spot = { x, floor };
        window.__fresh = (weapon = 'MG') => {
            const p = g.player;
            g.enemies.enemies.length = 0; g.enemies.bullets.length = 0;
            g.pickups.crates.length = 0; g.pickups.walls.length = 0; window.__step_at = null;
            p.resetForStage(); p.x = x; p.y = floor - p.h; p.weapon = weapon; p.weaponInventory = ['MG', weapon]; p.weaponTimer = -1;
            g.camera.snapTo(p.x, p.y);
            window.__step(12);
            return p;
        };
        // Something that takes damage and stays put, `gap` px from Clippy on the side `dir`.
        window.__put = (what, gap, { up = 0, dir = 1 } = {}) => {
            const p = g.player;
            let e;
            if (what === 'crate') { e = new Crate(0, 0, null); g.pickups.crates.push(e); }
            else if (what === 'wall') { e = new Wall(0, 0, null); g.pickups.walls.push(e); }
            else { e = g.enemies.spawn(x, floor, what); e.update = () => {}; e.shieldUp = false; }
            e.x = dir > 0 ? p.x + p.w + gap : p.x - gap - e.w; e.y = floor - up - e.h; e.hp = e.maxHp = 500;
            return e;
        };
        // One solid tile on the floor, `gap` px ahead.
        const solid = L.isSolid.bind(L);
        L.isSolid = (px, py, ...rest) => (window.__step_at != null && px >= window.__step_at && px < window.__step_at + T && py >= floor - T && py < floor) || solid(px, py, ...rest);
        // Let the stage opening play out; it slows time for the first shots.
        window.__fresh(); window.__step(150);
        return g.scene === 'play';
    }
    return false;
});
check('found flat ground', ready);

// Shots fired, and damage done, by one second of held fire.
const fire = (what, gap, opt = {}) => page.evaluate(([t, d, o]) => {
    const p = window.__fresh(o.weapon);
    const e = window.__put(t, d, o);
    if (o.step) window.__step_at = p.x + p.w + o.step;
    if (o.dir === -1) window.__hold(['ArrowLeft'], 2);
    const from = p.shotsFired;
    window.__hold(['x', ...(o.keys || [])], 60);
    return { shots: p.shotsFired - from, dealt: +(500 - e.hp).toFixed(1), state: p.state };
}, [what, gap, opt]);
const say = (r) => `${r.dealt} damage from ${r.shots} shots`;

for (const dir of [1, -1]) {
    const way = dir > 0 ? 'right' : 'left';
    for (const [name, what, up] of [['a crate on the floor', 'crate', 0], ['a crate one tile up', 'crate', 16], ['a wall on the floor', 'wall', 0], ['a wall one tile up', 'wall', 16], ['a stapler', 'stapler', 0], ['a sapper', 'sapper', 0]]) {
        const r = await fire(what, 50, { up, dir });
        check(`standing fire to the ${way} hits ${name}`, r.shots >= 6 && r.dealt >= r.shots * 0.7, say(r));
    }
}
for (const weapon of ['MG', 'LASER']) {
    const r = await fire('cabinet', 90, { step: 30, weapon });
    check(`${weapon} fire goes over a one-tile step`, r.shots >= 5 && r.dealt >= r.shots * 0.7, say(r));
}
const crouch = await fire('stapler', 60, { keys: ['ArrowDown'], weapon: 'LASER' });
check('crouching fire hits a stapler', crouch.dealt >= crouch.shots * 2 && crouch.shots >= 5, say(crouch));
for (const [way, key, dir] of [['right', 'ArrowRight', 1], ['left', 'ArrowLeft', -1]]) {
    const r = await fire('stapler', 110, { keys: ['ArrowDown', key], weapon: 'LASER', dir });
    check(`crawling to the ${way}, fire hits a stapler ahead`, r.dealt >= r.shots * 1.5 && r.shots >= 5, `${say(r)}, ${r.state}`);
}

const slide = await page.evaluate(() => {
    const p = window.__fresh('SHOTGUN');
    window.__hold(['ArrowRight'], 20);
    const e = window.__put('cabinet', 80);
    for (const k of ['ArrowRight', 'ArrowDown', ' ', 'x']) window.__key('keydown', k);
    let slid = false;
    window.__step(24, () => { p.hp = 4; p.iFrames = 2; slid ||= p.state === 'slide'; });
    for (const k of ['x', ' ', 'ArrowDown', 'ArrowRight']) window.__key('keyup', k);
    return { slid, dealt: 500 - e.hp };
});
check('a shotgun blast in a slide hits', slide.slid && slide.dealt > 0, JSON.stringify(slide));

// The machine gun charges while DOWN is held and fires on release.
const mines = await page.evaluate(() => {
    const g = window.__game, out = {};
    for (const weapon of ['LASER', 'MG']) {
        const p = window.__fresh(weapon);
        const s = g.enemies.spawn(window.__spot.x + 130, window.__spot.floor, 'sapper');
        s._dropMine(g.level, 0); s.update = () => {}; window.__step(30);
        g.enemies.enemies.length = 0;
        const laid = g.enemies.bullets.filter((b) => b._mine).length;
        for (const k of ['ArrowDown', 'ArrowRight', 'x']) window.__key('keydown', k);
        window.__step(45, () => { p.hp = 4; p.iFrames = 2; });
        window.__key('keyup', 'x');
        window.__step(20, () => { p.hp = 4; p.iFrames = 2; });
        for (const k of ['ArrowRight', 'ArrowDown']) window.__key('keyup', k);
        window.__step(1);
        out[weapon] = { laid, left: g.enemies.bullets.filter((b) => b._mine).length, gap: Math.round(window.__spot.x + 130 - p.x - p.w) };
    }
    return out;
});
for (const [weapon, m] of Object.entries(mines)) {
    check(`crawling ${weapon} fire clears a mine from a safe distance`, m.laid === 1 && m.left === 0 && m.gap > 20, JSON.stringify(m));
}

// The real rooms. In front of the step in the Shredder's room, on the floor.
const boss = await page.evaluate(() => {
    const g = window.__game;
    g._startStage(2); g.transition = 0; g.transitionTarget = null; g.scene = 'play';
    g.enemies.enemies.length = 0;
    const p = g.player;
    p.x = g.level.width - 380; p.y = 60; g._spawnBoss(); if (g._bossIntro) g._finishBossIntro();
    const b = g.enemies.activeBoss();
    g.scene = 'play'; b.hp = b.maxHp = 1e6; b._noPhase2 = true;
    const x = 89 * 16, y = 192 - 22, from = p.shotsFired;
    window.__key('keydown', 'ArrowRight'); window.__key('keydown', 'x');
    window.__step(240, () => { p.x = x; p.y = y; p.vx = p.vy = 0; p.hp = 4; p.iFrames = 2; p.mgHeat = 0; g.enemies.enemies = g.enemies.enemies.filter((e) => e === b); });
    window.__key('keyup', 'x'); window.__key('keyup', 'ArrowRight');
    return { shots: p.shotsFired - from, dealt: Math.round(1e6 - b.hp), scene: g.scene };
});
check('the Shredder can be hit from the floor of its own room', boss.shots >= 25 && boss.dealt >= boss.shots * 0.6, say(boss));

const arcs = await page.evaluate(() => {
    const g = window.__game;
    g._startStage(11); g.transition = 0; g.transitionTarget = null; g.scene = 'play';
    const L = g.level, p = g.player, T = 16;
    g.enemies.enemies.length = 0; g.pickups.crates.length = 0; g.pickups.walls.length = 0;
    for (let ty = 0; ty < L.data.height; ty++) for (let tx = 0; tx < L.data.width; tx++) {
        if (!L.isArcSwitch(tx * T + 8, ty * T + 8)) continue;
        const floor = (ty + 2) * T;                    // the switch hangs one tile up
        for (const dir of [1, -1]) {
            const x = tx * T + 8 - dir * 40 - p.w / 2;
            if (!L.isSolid(x + 6, floor + 1) || L.isSolid(x + 6, floor - 10)) continue;
            p.resetForStage(); p.x = x; p.y = floor - p.h; p.facing = dir;
            window.__key('keydown', dir > 0 ? 'ArrowRight' : 'ArrowLeft'); window.__step(1); window.__key('keyup', dir > 0 ? 'ArrowRight' : 'ArrowLeft');
            window.__key('keydown', 'x'); window.__step(40, () => { p.hp = 4; p.iFrames = 2; p.x = x; }); window.__key('keyup', 'x');
            return { found: true, off: !!L.arcDisabled };
        }
    }
    return { found: false };
});
check('the arc switch in stage 11 can be shot from the floor', arcs.found && arcs.off, JSON.stringify(arcs));

check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
process.exit(fails.length ? 1 : 0);
