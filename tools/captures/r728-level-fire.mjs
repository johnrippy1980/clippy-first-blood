// R728: a level shot must hit what is standing in front of the player.
//
// Damage used to start at the painted barrel, 23-29px above the floor, so
// standing fire passed over (or visibly through) file cabinets, turrets,
// mortars and floor crates. Damage now starts on the body line everything is
// tuned to, while tracers still leave the painted barrel.
//
// Real keys and the real game loop for the hits; direct calls for geometry.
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
await page.waitForFunction(() => window.__game && window.__game.scene !== 'boot', null, { timeout: 25000 });

// Fresh stage 1, on a flat stretch of ground, with nothing else around.
async function stage() {
    await page.evaluate(() => window.__game._startStage(1));
    await page.focus('#screen');
    // A restart fades out for about half a second before the intro card, so
    // wait for the card, then press through it.
    await page.waitForFunction(() => window.__game.scene === 'stageIntro', null, { timeout: 5000 });
    for (let i = 0; i < 60 && await page.evaluate(() => window.__game.scene) !== 'play'; i++) {
        await page.keyboard.press('Enter');
        await page.waitForTimeout(100);
    }
    return page.evaluate(() => {
        const g = window.__game, p = g.player, T = 16;
        const solid = (x, y) => g.level.isSolid(x, y);
        for (let x = 32; x < g.level.width - 260; x += T) {
            for (let floor = g.level.height - T; floor > 80; floor -= T) {
                let flat = true;
                for (let i = -1; i <= 11 && flat; i++) {
                    if (!solid(x + i * T + 8, floor + 4)) flat = false;
                    for (let up = 4; up < 52 && flat; up += 8) if (solid(x + i * T + 8, floor - up)) flat = false;
                }
                if (!flat) continue;
                window.__spot = { x, floor };
                window.__Enemy = g.enemies.enemies[0].constructor;
                g.enemies.enemies.length = 0;
                p.x = x; p.y = floor - p.h; p.vx = p.vy = 0; p.facing = 1;
                g.camera.x = Math.max(0, x - 60);
                return true;
            }
        }
        return false;
    });
}

async function holdFire(ms) {
    const from = await page.evaluate(() => window.__game.player.shotsFired);
    await page.keyboard.down('x');
    for (let t = 0; t < ms; t += 200) {
        await page.waitForTimeout(200);
        await page.evaluate(() => { window.__game.player.hp = 4; });
    }
    await page.keyboard.up('x');
    return page.evaluate((f) => ({ shots: window.__game.player.shotsFired - f, scene: window.__game.scene }), from);
}

check('found flat ground', await stage());
for (const [type, gap] of [['cabinet', 90], ['turret', 70], ['mortar', 70], ['turret', 16]]) {
    await stage();
    await page.evaluate(([t, d]) => {
        const g = window.__game, s = window.__spot;
        const e = new window.__Enemy(s.x + d, 0, t);
        e.y = s.floor - e.h; e.hp = e.maxHp = 500;
        g.enemies.enemies.push(e);
        window.__target = e;
    }, [type, gap]);
    const { shots, scene } = await holdFire(1000);
    const dealt = await page.evaluate(() => 500 - window.__target.hp);
    check(`standing fire hits a ${type} ${gap}px away`, scene === 'play' && shots >= 5 && dealt >= shots * 0.5,
        `${dealt} damage from ${shots} shots, scene ${scene}`);
}

await stage();
const crate = await page.evaluate(() => {
    const g = window.__game, s = window.__spot, c = g.pickups.crates.find((k) => k.alive);
    if (!c) return false;
    c.x = s.x + 60; c.y = s.floor - c.h; c.hp = 500;
    window.__target = c;
    return true;
});
await holdFire(800);
check('standing fire hits a crate on the floor', crate && await page.evaluate(() => window.__target.hp < 495),
    await page.evaluate(() => `hp ${window.__target.hp} of 500`));

// Geometry, with the loop held still.
await stage();
const geo = await page.evaluate(async () => {
    const { tracerPos } = await import('/src/player.js');
    const g = window.__game, p = g.player;
    g.isShellModalOpen = () => true;
    const lineGap = (b, x, y) => Math.abs((x - b.x) * b.vy - (y - b.y) * b.vx) / Math.hypot(b.vx, b.vy);
    const out = {};
    for (const weapon of ['MG', 'LASER', 'SHOTGUN', 'HOMING']) {
        p.weapon = weapon; p.weaponLevel = 1; p.bullets.length = 0; p.fireCooldown = 0;
        p.aim = { x: 1, y: 0 };
        p._shoot(g.level);
        const tip = p._muzzleWorldPos(), b = p.bullets[0];
        if (weapon === 'SHOTGUN') b.vy = 0;       // drop the random spread
        b.homing = false;
        let shown = null, frames = 0, last = null, jump = 0;
        while (frames++ < 40 && p.bullets.includes(b)) {
            p._updateBullets(g.level);
            const at = tracerPos?.(b);
            if (!at) continue;
            shown ||= { dx: at.x - tip.x, dy: at.y - tip.y };
            if (last) jump = Math.max(jump, Math.abs(at.y - last.y));
            last = at;
        }
        out[weapon] = shown
            ? { dx: +shown.dx.toFixed(1), dy: +shown.dy.toFixed(1), jump: +jump.toFixed(2) }
            : { dx: null, dy: null, jump: null };
    }
    // Mouse aim: the damage line has to run through the cursor.
    p.weapon = 'MG'; p.bullets.length = 0; p.fireCooldown = 0;
    const real = p.input;
    p.input = Object.create(real, {
        hasMouse: { value: true }, aimActive: { value: true },
        mouseX: { value: p.x + 80 - (p._cameraX || 0) }, mouseY: { value: p.y - 30 - (p._cameraY || 0) },
    });
    const random = Math.random;
    Math.random = () => 0.5;                  // no weapon spread
    p._shoot(g.level);
    Math.random = random;
    out.mouseGap = +lineGap(p.bullets[0], p.x + 80, p.y - 30).toFixed(2);
    p.input = real;
    return out;
});
for (const [weapon, t] of Object.entries(geo)) {
    if (weapon === 'mouseGap') continue;
    check(`${weapon} tracer appears at the painted barrel`, t.dy !== null && Math.abs(t.dy) <= 2 && t.dx >= -1 && t.dx <= 9, `${t.dx}, ${t.dy}px from the tip`);
    check(`${weapon} tracer closes on the damage line smoothly`, t.jump !== null && t.jump <= 2, `largest step ${t.jump}px`);
}
check('mouse shots pass through the cursor', geo.mouseGap <= 1.5, `${geo.mouseGap}px off`);
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));

await browser.close();
process.exit(fails.length ? 1 : 0);
