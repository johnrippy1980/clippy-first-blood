// R728: Bonzi's bananas and specials.
//  - a banana sticks to a boss's painted edge, and its blast has to reach him
//  - V alone is the scream, V while firing is the gaze, for mouse players too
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
await page.goto('http://localhost:8765/', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__game && window.__game.scene === 'title', null, { timeout: 25000 });

const out = await page.evaluate(async () => {
    const { input } = await import('/src/input.js');
    const g = window.__game;
    window.requestAnimationFrame = () => 0;
    const step = (n, each) => { for (let i = 0; i < n; i++) { input.update(); g.tick(); input.endFrame(); each?.(); } };
    const key = (type, k) => window.dispatchEvent(new KeyboardEvent(type, { key: k }));
    g._startStage(1); g.transition = 0; g.transitionTarget = null; g.scene = 'play';
    const Player = g.player.constructor, res = { blast: {} };
    // A flat stretch of the stage, open above.
    const L = g.level, T = 16;
    let spot = null;
    for (let x = 32; x < L.width - 260 && !spot; x += T) for (let floor = L.height - T; floor > 110 && !spot; floor -= T) {
        let flat = true;
        for (let i = -1; i <= 13 && flat; i++) {
            if (!L.isSolid(x + i * T + 8, floor + 4)) flat = false;
            for (let up = 4; up < 100 && flat; up += 8) if (L.isSolid(x + i * T + 8, floor - up)) flat = false;
        }
        if (flat) spot = { x, floor };
    }
    if (!spot) return res;
    const fresh = () => {
        const p = new Player(spot.x, spot.floor - 22, 'bonzi');
        g.player = p; g.players = [p, null]; p.weapon = 'BANANA'; p.weaponInventory = ['BANANA']; p.weaponTimer = -1; p.onGround = true;
        g.enemies.enemies.length = 0; g.enemies.bullets.length = 0; g.pickups.crates.length = 0; g.pickups.walls.length = 0;
        return p;
    };
    // Stick one banana to each boss, then set it off.
    for (const kind of ['COPIER_3000', 'BALLMER', 'GATES', 'SPINDLER', 'CLIPPY_2', 'ALGORITHM']) {
        const p = fresh();
        const b = g.enemies.spawnBoss(spot.x, spot.floor, kind);
        b.isMini = false; b.x = spot.x + 70; b.y = spot.floor - b.h; b.update = () => {}; b.hp = b.maxHp = 500; b._guardActive = false;
        key('keydown', 'x'); step(2); key('keyup', 'x');
        let stuck = false;
        for (let i = 0; i < 60 && !stuck; i++) { step(1, () => { p.hp = 4; p.iFrames = 2; }); stuck = p.bullets.some((q) => q.stuck && q._stickTarget === b); }
        for (let i = 0; i < 40 && p.fireCooldown > 0; i++) step(1, () => { p.hp = 4; p.iFrames = 2; });   // the launcher needs a moment
        const before = b.hp;
        key('keydown', 'x'); step(2, () => { p.hp = 4; p.iFrames = 2; }); key('keyup', 'x'); step(4);
        res.blast[kind] = { stuck, dealt: +(before - b.hp).toFixed(1) };
    }
    // The specials, with a mouse resting on the picture.
    for (const how of ['tap', 'firing']) {
        const p = fresh();
        input.hasMouse = true; input.aimActive = true; input.mouseX = 200; input.mouseY = 60;
        g.enemies.spawn(spot.x + 60, spot.floor, 'cabinet').update = () => {};
        const done = [];
        p._gaze = () => done.push('gaze'); p._dialUpScream = () => done.push('scream'); p._popupStorm = () => done.push('popups');
        p._gazeCooldown = p._screamCooldown = p._popupCooldown = 0;
        if (how === 'firing') key('keydown', 'x');
        step(2); key('keydown', 'v'); step(4); key('keyup', 'v'); step(3);
        key('keyup', 'x'); step(1);
        res[how] = done.join();
    }
    return res;
});
check('found flat ground', Object.keys(out.blast).length === 6);
for (const [kind, r] of Object.entries(out.blast)) check(`a banana stuck to ${kind} hurts it when it goes off`, r.stuck && r.dealt > 0.5, JSON.stringify(r));
check('V is the scream, even with a mouse on the picture', out.tap === 'scream', out.tap);
check('V while firing is the gaze', out.firing === 'gaze', out.firing);
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
process.exit(fails.length ? 1 : 0);
