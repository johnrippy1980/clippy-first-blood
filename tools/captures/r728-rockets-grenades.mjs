// R728: rockets and grenades finish what they start.
//  - a rocket whose target died circled the empty spot until it burned out
//  - a grenade sailed through whatever stood in front of Clippy and went off
//    100px away, although it is meant to burst on the first enemy it meets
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
    window.__step = (n, each) => {
        for (let i = 0; i < n; i++) { input.update(); g.tick(); input.endFrame(); if (each?.(i) === false) return; }
    };
    window.__tap = (key) => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key })); window.__step(1);
        window.dispatchEvent(new KeyboardEvent('keyup', { key }));
    };
    for (let x = 32; x < L.width - 300; x += T) for (let floor = L.height - T; floor > 80; floor -= T) {
        let flat = true;
        for (let i = -1; i <= 15 && flat; i++) {
            if (!L.isSolid(x + i * T + 8, floor + 4)) flat = false;
            for (let up = 4; up < 68 && flat; up += 8) if (L.isSolid(x + i * T + 8, floor - up)) flat = false;
        }
        if (!flat) continue;
        // Clippy at the left end, nobody else around, everything placed stands still.
        window.__fresh = (weapon = 'MG') => {
            const p = g.player;
            g.enemies.enemies.length = 0; g.enemies.bullets.length = 0; g.pickups.crates.length = 0;
            p.resetForStage(); p.x = x; p.y = floor - p.h; p.facing = 1;
            p.weapon = weapon; p.weaponInventory = ['MG', weapon]; p.weaponTimer = -1; p.grenades = 1;
            g.camera.snapTo(p.x, p.y);
            window.__step(12);
            return p;
        };
        window.__put = (type, gap, { up = 0, hp = 50, boss = false } = {}) => {
            const p = g.player;
            const e = boss ? g.enemies.spawnBoss(x, floor, type) : g.enemies.spawn(x, floor, type);
            if (boss) e.isMini = true;
            e.x = p.x + p.w + gap; e.y = floor - up - e.h; e.hp = e.maxHp = hp; e.activated = true; e.update = () => {};
            return e;
        };
        return g.scene === 'play';
    }
    return false;
});
check('found flat ground', ready);

const rocket = await page.evaluate(() => {
    const p = window.__fresh('HOMING');
    const first = window.__put('folder', 90, { up: 30 });
    window.__tap('x');
    const shot = p.bullets[0];
    window.__step(6);
    const next = window.__put('folder', 150, { up: 45 });
    first.alive = false;                      // something else finished it off
    let chased = 0;
    window.__step(70, () => { if (p.bullets.includes(shot) && shot._target && !shot._target.alive) chased++; });
    return { fired: !!shot, chased, hit: next.hp < 50, flying: p.bullets.includes(shot) };
});
check('a rocket whose target dies goes for the next enemy', rocket.fired && rocket.hit && !rocket.flying,
    `hit ${rocket.hit}, ${rocket.chased} frames spent chasing the dead one`);
const alone = await page.evaluate(() => {
    const p = window.__fresh('HOMING');
    const first = window.__put('folder', 60, { up: 30 });
    window.__tap('x');
    const shot = p.bullets[0];
    window.__step(6);
    first.alive = false;
    const at = { x: first.x + 7, y: first.y + 6 };
    window.__step(45);
    return Math.hypot(shot.x - at.x, shot.y - at.y);
});
check('with nobody left it flies on instead of circling', alone > 60, `${alone.toFixed(0)}px past the dead target`);

// Throw at one enemy: damage, and how long the grenade was inside its painting.
const lob = (type, gap, opt = {}) => page.evaluate(([t, d, o]) => {
    const p = window.__fresh();
    const e = window.__put(t, d, o);
    const behind = o.behind ? window.__put(t, d + o.behind) : null;
    let inside = 0, burst = null;
    window.__tap('v');
    window.__step(80, () => {
        const k = p.thrownGrenades[0], b = e.hurtBox();
        if (k) burst = Math.round(k.x - p.x);
        if (k && k.x > b.x && k.x < b.x + b.w && k.y > b.y && k.y < b.y + b.h) inside++;
    });
    return { dealt: +(50 - e.hp).toFixed(1), inside, last: burst, behind: behind && +(50 - behind.hp).toFixed(1), left: p.thrownGrenades.length };
}, [type, gap, opt]);
for (const type of ['cabinet', 'shielder', 'summoner']) {
    const rows = [];
    for (const gap of [5, 15, 30, 45, 60, 75, 90]) rows.push({ gap, ...await lob(type, gap) });
    check(`a grenade bursts on a ${type} at any range`, rows.every((r) => r.dealt === 3 && !r.inside && !r.left),
        rows.map((r) => `${r.gap}px: ${r.dealt} damage${r.inside ? `, ${r.inside} frames inside it` : ''}`).join('; '));
}
const pair = await lob('cabinet', 40, { behind: 24 });
check('the blast still reaches the one behind', pair.dealt === 3 && pair.behind > 1, JSON.stringify(pair));
const boss = await lob('SHREDDER', 40, { boss: true });
check('a boss takes a full hit too', boss.dealt === 3, JSON.stringify(boss));
const over = await lob('turret', 20);
check('a lob that clears a low enemy keeps flying', over.dealt === 0 && over.last > 95, JSON.stringify(over));

check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
process.exit(fails.length ? 1 : 0);
