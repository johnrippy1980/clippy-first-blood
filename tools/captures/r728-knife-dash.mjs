// R728: dashing through an enemy with the knife must not cost health.
//
// The dash's invincibility ran out four frames before the lunge did, so Clippy
// took touch damage inside whatever he had just cut. An enemy he cuts now stays
// harmless to the touch until he has had time to step clear of it. Everything
// else that could hurt him still can.
//
// Real key events and live enemy AI. The loop is held and stepped by hand, so a
// busy machine cannot change the result.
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
    window.__key = (type, key) => window.dispatchEvent(new KeyboardEvent(type, { key }));
    // A flat stretch of floor with room to run on both sides.
    for (let x = 32; x < L.width - 300; x += T) for (let floor = L.height - T; floor > 80; floor -= T) {
        let flat = true;
        for (let i = -4; i <= 14 && flat; i++) {
            if (!L.isSolid(x + i * T + 8, floor + 4)) flat = false;
            for (let up = 4; up < 52 && flat; up += 8) if (L.isSolid(x + i * T + 8, floor - up)) flat = false;
        }
        if (flat) { window.__spot = { x, floor }; return g.scene === 'play'; }
    }
    return false;
});
check('found flat ground', ready);

// One dash at one enemy. Returns the frame it cost health, if it did.
const dash = (o) => page.evaluate((opt) => {
    const g = window.__game, p = g.player, s = window.__spot, key = window.__key;
    for (const k of ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'c', 'z']) key('keyup', k);
    g.enemies.enemies.length = 0; g.enemies.bullets.length = 0; g.pickups.crates.length = 0;
    p.resetForStage(); p.x = s.x; p.y = s.floor - p.h; p.facing = 1; p.rageUsedThisStage = true;
    g.camera.snapTo(p.x, p.y);
    window.__step(12);
    let e;
    if (opt.boss) {
        e = g.enemies.spawnBoss(p.x + 90, s.floor, opt.boss);
        e._movement = 'static'; e.isMini = true;          // a mini-boss: the stage goes on without it
    } else e = g.enemies.spawn(p.x + 90, s.floor, opt.type);
    e.y = s.floor - e.h; e._grace = 0; e.activated = true;
    window.__step(opt.warm || 0, () => { p.iFrames = 2; });
    e.x = p.x + p.w + opt.gap;
    p.iFrames = 0; p.hp = 4; g.enemies.bullets.length = 0;
    const hp = e.hp;
    let at = 0, hurtAt = null, cut = null;
    const go = (n, each) => window.__step(n, (i) => {
        at++; g.enemies.bullets.length = 0; e.attackTimer = 999;
        if (cut === null && e.hp < hp) cut = at;
        if (hurtAt === null && p.hp < 4) hurtAt = at;
        return each?.(i);
    });
    if (opt.enter === 'double tap') {
        key('keydown', 'ArrowRight'); go(3); key('keyup', 'ArrowRight'); go(3); key('keydown', 'ArrowRight');
        go(8, () => p.state !== 'dashatk');
    } else if (opt.enter === 'slide') {
        key('keydown', 'ArrowRight'); go(8); key('keydown', 'ArrowDown'); key('keydown', 'z'); go(2);
        key('keyup', 'z'); key('keyup', 'ArrowDown'); go(2); key('keydown', 'c'); go(1); key('keyup', 'c');
    } else { if (opt.after === 'forward') key('keydown', 'ArrowRight'); key('keydown', 'c'); go(1); key('keyup', 'c'); }
    const dashed = p.state === 'dashatk';
    if (opt.enter) { e.x = p.x + p.w + opt.gap; e.hp = hp; p.dashAtkHits.clear(); cut = null; }   // measure from where the dash began
    at = 0;
    if (opt.swap) { go(18); e.x = -900; const k = g.enemies.spawn(p.x, s.floor, 'cabinet'); k.x = p.x; k.update = () => {}; }
    if (opt.after === 'back') { go(18); key('keyup', 'ArrowRight'); key('keydown', 'ArrowLeft'); }
    go(opt.frames - at);
    for (const k of ['ArrowRight', 'ArrowLeft']) key('keyup', k);
    return { dashed, cut, hurtAt, lost: 4 - p.hp };
}, o);

for (const type of ['cabinet', 'turret', 'mortar', 'sapper', 'shielder', 'summoner']) {
    let runs = 0, cuts = 0; const hurt = [];
    for (const after of ['forward', 'back']) for (const gap of [8, 16, 24, 32]) for (const warm of [0, 40]) {
        const r = await dash({ type, gap, warm, after, frames: 46 });
        runs++;
        if (r.cut) cuts++;
        if (r.hurtAt) hurt.push(`${r.hurtAt}`);
    }
    check(`dashing through a ${type} costs nothing`, cuts === runs && !hurt.length,
        `${cuts} of ${runs} cut it, ${hurt.length} were hurt${hurt.length ? ` on frames ${hurt.join(' ')}` : ''}`);
}
for (const enter of ['double tap', 'slide']) {
    const r = await dash({ type: 'shielder', gap: 20, after: 'forward', frames: 46, enter });
    check(`the same when the dash starts from a ${enter}`, r.dashed && r.cut && !r.hurtAt, JSON.stringify(r));
}

// It is not a shield: these all still hurt.
const stay = await dash({ type: 'turret', gap: 26, frames: 90 });
check('staying inside the enemy hurts after half a second', stay.cut && stay.hurtAt > 40 && stay.hurtAt < 60, JSON.stringify(stay));
const other = await dash({ type: 'stapler', gap: 20, frames: 40, swap: true });
check('an enemy he did not cut hurts at once', other.hurtAt > 18 && other.hurtAt < 26, JSON.stringify(other));
const boss = await dash({ boss: 'SHREDDER', gap: 16, frames: 46, after: 'forward' });
check('touching a boss costs what it did before', boss.cut && boss.hurtAt === 14, JSON.stringify(boss));

check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
process.exit(fails.length ? 1 : 0);
