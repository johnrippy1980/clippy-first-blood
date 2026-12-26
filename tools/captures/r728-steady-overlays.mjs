// R728: while Clippy flickers, only Clippy flickers.
//
// Player.draw() skips half of all frames while he is briefly invincible, and it
// skipped his shots, grenades, aiming reticle and shield along with him: they
// strobed for a second and a half after every hit. Ducking in water hid them
// altogether.
//
// Every frame is rendered and looked at. The loop is held and stepped by hand,
// so a busy machine cannot change the result.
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
// Aim with a real mouse, near the middle of the picture.
const box = await page.locator('#screen').boundingBox();
await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.35);
await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.4);

const r = await page.evaluate(async () => {
    const { input } = await import('/src/input.js');
    const { sprites } = await import('/src/sprites.js');
    const g = window.__game, p = g.player, L = g.level, T = 16, out = { scene: g.scene };
    window.requestAnimationFrame = () => 0;
    g.miniBossSpawned = true;                 // or the grenade goes off on it and whites out the picture
    const key = (type, k) => window.dispatchEvent(new KeyboardEvent(type, { key: k }));
    const step = (n) => { for (let i = 0; i < n; i++) { input.update(); g.tick(); input.endFrame(); } };
    const pixel = (x, y) => g.ctx.getImageData(Math.round(x), Math.round(y), 1, 1).data;
    let bodies = 0, shots = 0;
    const silhouette = sprites.drawSilhouette, shot = p._drawProjectileSprite;
    sprites.drawSilhouette = function (...a) { if (a[1] === p._frameForState()) bodies++; return silhouette.apply(this, a); };
    p._drawProjectileSprite = function (...a) { shots++; return shot.apply(this, a); };

    // Render `frames` frames and note, for each, what was on the screen.
    const watch = (frames, { shield = false } = {}) => {
        const seen = { body: '', reticle: '', shots: '', grenade: '', shield: '', head: '', under: '' };
        for (let i = 0; i < frames; i++) {
            step(1);
            const cam = g.camera, gx = p.x + 40, gy = p.y - 40;
            p.bullets.length = 0;
            for (let k = 0; k < 3; k++) p.bullets.push({ x: p.x + 20 + k * 12, y: p.y - 24, vx: 0.01, vy: 0, damage: 1, color: '#ffe070', weapon: 'MG', life: 200, hits: new Set() });
            p.thrownGrenades.length = 0;
            p.thrownGrenades.push({ x: gx, y: gy, vx: 0, vy: 0, fuse: 40, spin: 0, spinSpeed: 0, alive: true });
            bodies = shots = 0;
            g.render();
            const dot = pixel(input.mouseX, input.mouseY), can = pixel(gx - cam.viewX, gy - cam.viewY);
            // R729: the bubble is round his painted body, its strength marks above it.
            const tick = pixel(p.x + p.w / 2 - cam.viewX, p.y + p.h - 48 - cam.viewY);
            seen.body += bodies ? 1 : 0;
            // R729: ducked, his bandana shows above the surface and nothing of him below it.
            const surface = Math.floor((p.y + p.h - 2) / T) * T - cam.viewY, red = (from, rows) => {
                const d = g.ctx.getImageData(Math.round(p.x + p.w / 2 - cam.viewX) - 16, Math.round(from), 32, rows).data;
                let n = 0;
                for (let k = 0; k < d.length; k += 4) if (d[k] > 150 && d[k + 1] < 60 && d[k + 2] < 60) n++;
                return n;
            };
            seen.head += red(surface - 14, 14) > 8 ? 1 : 0;
            seen.under += red(surface + 2, 13) || pixel(p.x + p.w / 2 - cam.viewX, surface + 6)[0] > 120 ? 0 : 1;
            seen.reticle += dot[0] > 200 && dot[1] > 180 && dot[2] < 160 ? 1 : 0;
            seen.shots += shots === 3 ? 1 : 0;
            seen.grenade += Math.abs(can[0] - 80) < 30 && Math.abs(can[1] - 96) < 30 && Math.abs(can[2] - 48) < 30 ? 1 : 0;
            if (shield) seen.shield += tick[0] > 200 && tick[1] > 200 && tick[2] > 200 ? 1 : 0;
        }
        return seen;
    };
    const fresh = (x, floor) => {
        for (const k of ['ArrowRight', 'ArrowDown', 'z', 'c', 'b']) key('keyup', k);
        g.enemies.enemies.length = 0; g.enemies.bullets.length = 0; g.pickups.crates.length = 0;
        p.resetForStage(); p.x = x; p.y = floor - p.h; p.facing = 1; p.rageUsedThisStage = true;
        g.camera.snapTo(p.x + 6, p.y + 11);
        step(34);
    };
    let dry = null, wet = null;
    for (let x = 160; x < L.width - 300 && !(dry && wet); x += T) for (let floor = L.height - T; floor > 100; floor -= T) {
        let flat = true;
        for (let i = -1; i <= 12 && flat; i++) {
            if (!L.isSolid(x + i * T + 8, floor + 4)) flat = false;
            for (let up = 4; up < 68 && flat; up += 8) if (L.isSolid(x + i * T + 8, floor - up) || L.isWater(x + i * T + 8, floor - up)) flat = false;
        }
        if (flat) dry ||= { x, floor };
        if (L.isWater(x + 8, floor - 2) && L.isSolid(x + 8, floor + 4) && !L.isSolid(x + 8, floor - 24)) wet ||= { x: x + 2, floor };
    }
    out.spots = { dry, wet };

    fresh(dry.x, dry.floor); p.hurt(1, -1); step(40);
    out['after a hit'] = watch(32);
    fresh(dry.x, dry.floor); p.hurt(1, -1); step(40); key('keydown', 'b'); step(2);
    out['holding the shield after a hit'] = watch(32, { shield: true });
    fresh(dry.x, dry.floor); key('keydown', 'ArrowRight'); step(12); key('keydown', 'ArrowDown'); key('keydown', 'z'); step(1); out.slid = p.state;
    out['during a slide'] = watch(18);
    fresh(dry.x, dry.floor); key('keydown', 'c'); step(1); key('keyup', 'c'); out.dashed = p.state;
    out['during a knife dash'] = watch(12);
    if (wet) {
        fresh(wet.x, wet.floor); key('keydown', 'ArrowDown'); step(3); out.ducked = p.waterHidden;
        out['ducked in water'] = watch(12);
    }
    return out;
});
check('reached the stage, on dry ground and in water', r.scene === 'play' && r.spots.dry && r.spots.wet && r.slid === 'slide' && r.dashed === 'dashatk' && r.ducked, JSON.stringify([r.spots, r.slid, r.dashed, r.ducked]));
for (const [when, s] of Object.entries(r)) {
    if (!s?.reticle) continue;
    for (const [what, frames] of Object.entries(s)) {
        if (['body', 'head', 'under'].includes(what) || !frames) continue;
        check(`${when}: the ${what} stay${what === 'shots' ? '' : 's'} put`, !frames.includes('0'), frames);
    }
    if (when === 'ducked in water') {
        check(`${when}: Clippy is under the surface`, !s.under.includes('0'), s.under);
        check(`${when}: only his head looks out`, !s.head.includes('0'), s.head);
    }
    else check(`${when}: Clippy himself still flickers`, /0/.test(s.body) && /1/.test(s.body), s.body);
}
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
process.exit(fails.length ? 1 : 0);
