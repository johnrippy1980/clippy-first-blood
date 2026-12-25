// @probe-timeout 60000
// R728: the stage 21 helicopter hurts you when it touches you, not all the time.
//
// It holds a fixed height above Clippy that was set when it was 96px tall. The
// art grew to 128px and the height did not, so its belly rested on a standing
// player's head and took 3 of his 4 HP every time his invincibility ran out.
// Touching the empty corners of its 240px picture hurt as well.
//
// Bullets and foot soldiers are removed: this is only about the machine itself.
// Running and crouching are real keys; the loop is held and ticked by hand, so a
// busy machine changes nothing.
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
await page.waitForFunction(() => window.__game && window.__game.scene !== 'boot', null, { timeout: 40000 });
await page.focus('#screen');
await page.evaluate(async () => {
    const { input } = await import('/src/input.js');
    const { sprites } = await import('/src/sprites.js');
    const g = window.__game;
    let held = true;
    g.isShellModalOpen = () => held;
    const tick = () => { held = false; input.update(); g.tick(); input.endFrame(); held = true; };

    // The painted pixels, to tell a real touch from one with empty air.
    const img = sprites.images.get('helicopter'), c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const paint = ctx.getImageData(0, 0, c.width, c.height).data;
    const paintedGap = (b, p) => {                 // px between his body and the nearest paint
        let best = 99;
        for (let y = 0; y < c.height; y += 2) for (let x = 0; x < c.width; x += 2) {
            if (paint[(y * c.width + x) * 4 + 3] < 60) continue;
            const dx = Math.max(p.x - (b.x + x), 0, b.x + x - p.x - p.w), dy = Math.max(p.y - (b.y + y), 0, b.y + y - p.y - p.h);
            best = Math.min(best, Math.hypot(dx, dy));
        }
        return best;
    };

    window.meet = () => {
        g._startStage(21);
        g.transition = 0; g.transitionTarget = null; g.scene = 'play';
        g.pickups.clear();
        const L = g.level, p = g.player, x = L.data.bossTrigger.x + 6;
        for (const row of L.tiles) for (let i = 0; i < row.length; i++) if (row[i] === 4) row[i] = 1;   // no spikes: a hit is the chopper's
        p.x = x; p.y = g._bossFloorY(x) - p.h; p.vx = p.vy = 0; p.facing = 1;
        g.camera.snapTo(p.x, p.y);
        p.rageUsedThisStage = true;                // rage would make him untouchable
        for (let i = 0; i < 3; i++) tick();
        return !!g.enemies.activeBoss();
    };
    // Tick with whatever keys are down. `jump(i)` answers true to press the jump
    // key on that tick and false to let it go.
    window.fly = (frames, jump = null) => {
        const p = g.player, b = g.enemies.activeBoss();
        const out = { hits: 0, first: null, empty: 0, gap: 99, jumps: 0, seen: 0 };
        const hurt = p.hurt;
        let clock = performance.now();
        const now = performance.now;
        performance.now = () => clock;             // the jump buffer runs on real time
        p.hurt = function (dmg, ...rest) {
            const before = this.hp;
            hurt.call(this, dmg, ...rest);
            if (this.hp < before) { out.hits++; out.first ??= p._at; if (paintedGap(b, p) > 6) out.empty++; }
        };
        for (let i = 0; i < frames; i++) {
            for (const e of g.enemies.enemies) if (e !== b) e.alive = false;
            g.enemies.bullets.length = 0;
            p.hp = 4; p.secondChanceUsed = true; p._at = i;
            if (p.x > g.level.width - 200) { p.x -= 1300; b.x -= 1300; }     // an endless street
            const press = jump?.(i);
            if (press === true) { input._down('jump'); out.jumps++; } else if (press === false) input._up('jump');
            clock += 1000 / 60;
            tick();
            if (p.onGround && b.x < p.x + p.w && b.x + b.w > p.x) out.gap = Math.min(out.gap, p.y - b.y - b.h);
            if (b.y + b.h > g.camera.viewY + 80 && b.x + 210 > g.camera.viewX && b.x + 80 < g.camera.viewX + 256) out.seen++;
        }
        input._up('jump');
        p.hurt = hurt; performance.now = now;
        out.gap = Math.round(out.gap); out.seen = Math.round(out.seen / frames * 100);
        return out;
    };
});

for (const [how, key] of [['standing still', null], ['crouching', 'ArrowDown'], ['running', 'ArrowRight']]) {
    const met = await page.evaluate(() => window.meet());
    if (key) await page.keyboard.down(key);
    const r = await page.evaluate(() => window.fly(1500));
    if (key) await page.keyboard.up(key);
    check(`${how} for 25 seconds: it never touches him`, met && r.hits === 0,
        `${r.hits} hits${r.first !== null ? `, the first ${r.first} frames in` : ''}; closest it came is ${r.gap}px above his head`);
    check(`${how}: it still looms over the street`, r.seen >= 60, `in view ${r.seen}% of the time`);
}

// The highest ledge is close under the top of the screen. It has to clear him
// there too, without flying out of sight.
const ledge = await page.evaluate(() => {
    window.meet();
    const g = window.__game, p = g.player, b = g.enemies.activeBoss();
    const col = g.level.tiles[5].indexOf(2);       // first tile of the first ledge in row 5
    p.x = col * 16 + 18; p.y = 5 * 16 - p.h; p.vx = p.vy = 0;
    const settle = window.fly(200);
    const r = window.fly(1000);
    let shown = 0;
    for (let i = 0; i < 400; i++) { window.fly(1); if (b.y + b.h > 34) shown++; }
    return { up: p.y < 80, hits: settle.hits + r.hits, gap: r.gap, shown: Math.round(shown / 4) };
});
check('standing on the highest ledge: it never touches him', ledge.up && ledge.hits === 0, `${ledge.hits} hits, ${ledge.gap}px clear at the closest`);
check('and it stays in sight there', ledge.shown >= 75, `belly below the HUD ${ledge.shown}% of the time`);

// Jumping is a risk only where there is something to jump into.
let real = 0, jumps = 0, empty = 0;
for (const key of [null, 'ArrowRight']) for (const hold of [4, 22]) {
    await page.evaluate(() => window.meet());
    if (key) await page.keyboard.down(key);
    const r = await page.evaluate((h) => {
        let up = 0, next = 30;
        return window.fly(2400, (i) => {
            if (up && i === up) { up = 0; next = i + 37 + (i * 7) % 31; return false; }
            if (!up && i >= next && window.__game.player.onGround) { up = i + h; return true; }
            return null;
        });
    }, hold);
    if (key) await page.keyboard.up(key);
    real += r.hits - r.empty; empty += r.empty; jumps += r.jumps;
}
check('jumping: every hit is a touch you can see', empty === 0, `${empty} of ${real + empty} hits came from empty air, in ${jumps} jumps`);
check('jumping up into its belly still hurts', real > 0, `${real} hits`);
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
process.exit(fails.length ? 1 : 0);
