// R729: the platform stages as places. What a player sees, measured on the real canvas:
//
//  - the ground is one picture (it was a shuffle of unrelated 16px squares) with a light edge
//  - platforms are painted planks, never black bars, light on top
//  - backdrops repeat without a cut
//  - hiding hides: his lower half is behind the picture; no hiding place stands on a card
//  - crates, fires and fallen comrades stand on something, fires light softly
//  - the way out is taller than Clippy
//  - hiding places hide him only: small enemies and armed mines in them stay in sight
//  - no crate stands on something that lies there to be picked up
//  - the air belongs to the backdrop: embers over the burning city, too
//
// The loop is held and every frame is drawn by hand, so a busy machine changes nothing.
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
await page.waitForFunction(() => window.__game && window.__game.scene !== 'boot', null, { timeout: 40000 });

const r = await page.evaluate(async () => {
    const { sprites } = await import('/src/sprites.js');
    const { stageArt } = await import('/src/art.js');
    const g = window.__game, T = 16, SOLID = 1, PLATFORM = 2, COVER = 7, EXIT = 9, HIDE = 10;
    window.requestAnimationFrame = () => 0;
    const out = { ground: [], edge: [], planks: [], joins: [], hide: [], cards: [], floating: [], discs: [], doors: [] };
    const lum = (d, i) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    const grab = () => g.ctx.getImageData(0, 0, 256, 224).data;
    const load = async (n) => { await sprites.load(stageArt(n)); g._startStage(n); g.transition = 0; g.transitionTarget = null; g.scene = 'play'; };
    const look = (x, y) => {
        const c = g.camera;
        c.x = c.targetX = Math.max(0, Math.min(x, g.level.width - 256));
        c.y = c.targetY = Math.max(0, Math.min(y, g.level.height - 224));
        c.snapTo(c.x + 128, c.y + 112);
        return c;
    };
    // The scene as the game stacks it; `hero` draws him between the level and its foreground.
    const paint = ({ back = true, level = true, props = false, hero = false } = {}) => {
        const { ctx, camera: c } = g;
        if (back) g.parallax.drawBack(ctx, c); else { ctx.fillStyle = '#404048'; ctx.fillRect(0, 0, 256, 224); }
        if (level) g.level.draw(ctx, c);
        if (props) g._ambientProps.draw(ctx, c);
        if (hero) g.player.draw(ctx, c, g.level);
        if (level) g.level.drawGrassForeground(ctx, c);
        return grab();
    };
    const mean = (v) => v.reduce((a, b) => a + b, 0) / (v.length || 1);

    for (const n of [1, 2, 3, 4, 5, 8, 11, 13, 18, 21]) {
        await load(n);
        const L = g.level, H = L.data.height, W = L.data.width, floor = (H - 2) * T;
        // Ground: how much two neighbouring columns differ at the border of two tiles, against inside a tile.
        const at = [], inside = [], edge = [], below = [];
        for (const x0 of [16, 272, 528]) {
            const c = look(x0, floor), d = paint({ back: false }), y0 = floor - c.viewY;
            for (let x = 1; x < 256; x++) {
                const col = Math.floor((x + c.viewX) / T), left = Math.floor((x - 1 + c.viewX) / T);
                if (![col, left].every((q) => L.tiles[H - 2][q] === SOLID && L.tiles[H - 3][q] === 0)) continue;
                const dy = []; for (let y = y0 + 3; y < Math.min(224, y0 + 32); y++) dy.push(Math.abs(lum(d, (y * 256 + x) * 4) - lum(d, (y * 256 + x - 1) * 4)));
                (col === left ? inside : at).push(mean(dy));
                edge.push(lum(d, (y0 * 256 + x) * 4)); below.push(lum(d, ((y0 + 12) * 256 + x) * 4));
            }
        }
        out.ground.push([n, +(mean(at) / Math.max(0.5, mean(inside))).toFixed(2)]);
        out.edge.push([n, Math.round(mean(edge)), Math.round(mean(below))]);
        // Platforms: rows under the walking line that show something, how bright they are, and their upper edge.
        const rows = [], light = [], top = [];
        for (let y = 1; y < H - 2; y++) for (let x = 1; x < W - 1; x++) {
            if (L.tiles[y][x] !== PLATFORM || L.tiles[y][x - 1] !== PLATFORM || L.tiles[y][x + 1] !== PLATFORM || L.tiles[y + 1][x] || rows.length > 11) continue;
            const c = look(x * T - 120, y * T - 100), d = paint({ back: false }), sx = x * T - c.viewX + 8, sy = y * T - c.viewY;
            if (sx < 4 || sx > 250 || sy < 4 || sy > 200) continue;
            let k = 0; const v = [];
            for (let q = 0; q < 20; q++) { const i = ((sy + q) * 256 + sx) * 4; if (Math.abs(d[i] - 64) + Math.abs(d[i + 1] - 64) + Math.abs(d[i + 2] - 72) > 9) { k++; v.push(lum(d, i)); } }
            rows.push(k); light.push(mean(v)); top.push(lum(d, (sy * 256 + sx) * 4));
        }
        out.planks.push([n, Math.min(...rows), Math.round(mean(light)), Math.round(mean(top))]);
        // Backdrop: find where the painting starts over, put that place in the middle of the screen and see
        // in how many rows the sharpest step nearby lies exactly on it. A cut jumps in every row at once.
        if ([1, 2, 4, 5, 11, 18].includes(n)) {
            const at = (x) => { g.parallax.drawBack(g.ctx, { viewX: x, viewY: 0 }); return grab(); };
            const first = at(0); let period = 0, best = Infinity;
            for (let w = 257; w < 400; w++) { const d = at(Math.round(w / 0.45)); let s = 0; for (let i = 0; i < d.length; i += 148) s += Math.abs(d[i] - first[i]); if (s < best) { best = s; period = w; } }
            const d = at(Math.round((period - 128) / 0.45)), step = (y, x) => { const i = (y * 256 + x) * 4; return Math.abs(d[i] - d[i - 4]) + Math.abs(d[i + 1] - d[i - 3]) + Math.abs(d[i + 2] - d[i - 2]); };
            let share = 0;
            for (let q = 126; q <= 130; q++) { let k = 0; for (let y = 0; y < 224; y++) { let m = -1, x = 0; for (let j = q - 6; j <= q + 6; j++) if (step(y, j) > m) { m = step(y, j); x = j; } if (x === q) k++; } share = Math.max(share, k / 224); }
            out.joins.push([n, Math.round(100 * share)]);
        }
        // Hiding spots: with him inside, how much of what he paints over his lower 14 rows can be seen.
        search: for (let y = 1; y < H; y++) for (let x = 1; x < W; x++) if (L.tiles[y][x] === HIDE && L.tiles[y + 1]?.[x] === SOLID && L.tiles[y][x + 1] === HIDE) {
            const p = g.player; p.x = (x + 1) * T - p.w / 2; p.y = (y + 1) * T - p.h; p.vx = p.vy = 0; p.iFrames = 0; p.onGround = true; p._lastGroundY = (y + 1) * T;
            const c = look(p.x - 120, p.y - 120), without = paint({ back: false }), withHim = paint({ back: false, hero: true }), foot = (y + 1) * T - c.viewY;
            let seen = 0, all = 0; const mid = Math.round(p.x + p.w / 2 - c.viewX);
            for (let q = foot - 14; q < foot; q++) for (let k = mid - 9; k <= mid + 9; k++) { const i = (q * 256 + k) * 4; all++; if (Math.abs(without[i] - withHim[i]) + Math.abs(without[i + 1] - withHim[i + 1]) + Math.abs(without[i + 2] - withHim[i + 2]) > 24) seen++; }
            out.hide.push([n, Math.round(100 * seen / all)]);
            break search;
        }
        // Covers: a picture with its background still on fills its whole box.
        search2: for (let y = 1; y < H; y++) for (let x = 2; x < W - 2; x++) if (L.tiles[y][x] === COVER) {
            const c = look(x * T - 120, y * T - 120), withIt = paint({ back: false }); L.tiles[y][x] = 0; const without = paint({ back: false }); L.tiles[y][x] = COVER;
            const foot = (y + 1) * T - c.viewY; let x0 = 256, x1 = 0, y0 = 224, n2 = 0;
            for (let q = foot - 46; q < foot; q++) for (let k = x * T - c.viewX - 40; k < x * T - c.viewX + 56; k++) { const i = (q * 256 + k) * 4; if (Math.abs(withIt[i] - without[i]) + Math.abs(withIt[i + 1] - without[i + 1]) + Math.abs(withIt[i + 2] - without[i + 2]) > 6) { n2++; x0 = Math.min(x0, k); x1 = Math.max(x1, k); y0 = Math.min(y0, q); } }
            out.cards.push([n, x1 - x0 + 1, Math.round(100 * n2 / ((x1 - x0 + 1) * (foot - y0)))]);
            break search2;
        }
        // Things that lie or stand: is there something right under them? Crates high up are rewards in mid-air.
        const gap = (x, y) => { let k = 0; while (k < 200 && ![SOLID, PLATFORM, 8].includes(L.tileAt(x, y + k))) k++; return k; };
        for (const q of g.pickups.crates) { const k = gap(q.x + 7, q.y + q.h); if ((k > 1 && k < 40) || [SOLID, PLATFORM].includes(L.tileAt(q.x + 7, q.y + q.h - 2))) out.floating.push(`${n}: crate ${k}`); }
        for (const q of g._ambientProps.props) if (q.kind === 'fire' || q.kind === 'dyingClippy') { const k = gap(q.x, q.y); if (k > 1) out.floating.push(`${n}: ${q.kind} ${k}`); }
        // A fire's light: the sharpest step in it, away from the flame itself.
        const fire = g._ambientProps.props.find((q) => q.kind === 'fire');
        if (fire) {
            const c = look(fire.x - 128, fire.y - 120), fx = Math.round(fire.x - c.viewX), fy = Math.round(fire.y - c.viewY); fire.t = 4;
            const lit = paint({ back: false, props: true }), dark = paint({ back: false }), add = (x, y) => { const i = (y * 256 + x) * 4; return Math.abs(lit[i] - dark[i]); };
            let step = 0;
            for (let y = fy - 44; y < Math.min(222, fy + 6); y++) for (let x = fx - 40; x < fx + 40; x++) if (Math.abs(x - fx) > 9) step = Math.max(step, Math.abs(add(x, y) - add(x + 1, y)));
            out.discs.push([n, step]);
        }
        // The way out.
        search3: for (let y = 1; y < H; y++) for (let x = 1; x < W; x++) if (L.tiles[y][x] === EXIT) {
            const c = look(x * T - 120, y * T - 120), withIt = paint({ back: false }); L.tiles[y][x] = 0; const without = paint({ back: false }); L.tiles[y][x] = EXIT;
            const foot = (y + 1) * T - c.viewY; let tall = 0;
            for (let q = foot - 60; q < foot; q++) { let k = 0; for (let j = 4; j < 12; j++) { const i = (q * 256 + x * T - c.viewX + j) * 4; if (Math.abs(withIt[i] - without[i]) + Math.abs(withIt[i + 1] - without[i + 1]) + Math.abs(withIt[i + 2] - without[i + 2]) > 60) k++; } if (k > 5) { tall = foot - q; break; } }
            out.doors.push([n, tall]);
            break search3;
        }
    }

    // What of an enemy in the middle of a hiding place can be seen, against open ground beside it.
    const changed = (a, b) => { let k = 0; for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 36) k++; return k; };
    const frame = () => { g.render(); return grab(); };
    const now = performance.now(), luck = Math.random;
    performance.now = () => now; Math.random = () => 0.4;       // nothing else may move between two pictures
    out.ambush = []; out.piled = []; out.air = [];
    for (const n of [1, 2, 3, 5, 8, 11, 13]) {
        await load(n);
        const L = g.level, H = L.data.height, row = L.tiles.findIndex((r, y) => y < H - 1 && r.some((t, x) => t === HIDE && L.tiles[y + 1][x] === SOLID)), from = L.tiles[row].indexOf(HIDE);
        let wide = 1; while (L.tiles[row][from + wide] === HIDE) wide++;
        const mid = (from + wide / 2) * T, floor = (row + 1) * T;
        g.miniBossSpawned = true; g.player.x = -500; g.pickups.pickups.length = g.pickups.crates.length = 0;
        const share = (type) => {
            g.enemies.enemies.length = g.enemies.bullets.length = 0;
            const e = g.enemies.spawn(0, 0, type), seen = (x) => {
                g.enemies.enemies.length = 0; e.x = x - e.w / 2; e.y = floor - e.h; e.timer = 0; e._alertBubble = 0; look(x - 128, floor - 120);
                const none = frame(); g.enemies.enemies.push(e); const with_ = frame(); return changed(none, with_);
            };
            return Math.round(100 * seen(mid) / seen(mid + wide * 8 + 26));
        };
        out.ambush.push([n, share('stapler'), share('sapper')]);
        if (n === 1) {      // the sapper drops a mine himself, then it is moved
            g.enemies.enemies.length = 0;
            const s = g.enemies.spawn(mid + 80, floor - 12, 'sapper');
            for (let i = 0; i < 900 && !g.enemies.bullets.some((b) => b._mine); i++) { g.player.x = mid + 20; g.player.y = floor - g.player.h; g.player.hp = g.player.maxHp; g.player.iFrames = 9; s.hp = s.maxHp; g.tick(); }
            const mine = g.enemies.bullets.find((b) => b._mine);
            g.enemies.enemies.length = 0; g.player.x = -500;
            const seen = (x) => { g.enemies.bullets.length = 0; look(x - 128, floor - 120); const none = frame(); mine.x = x; mine.y = floor - 2; mine._mineArm = 0; mine.age = 0; g.enemies.bullets.push(mine); return changed(none, frame()); };
            out.mine = mine ? [seen(mid), seen(mid + wide * 8 + 26)] : null;
        }
    }
    for (const n of [1, 2, 3, 4, 5, 8, 10, 11, 12, 13, 14, 15, 17, 18, 21, 24, 27]) {
        await load(n);
        g.enemies.enemies.length = 0; g.miniBossSpawned = true;
        const p = g.player, [x, y] = [p.x, p.y];
        for (let i = 0; i < 90; i++) { p.x = x; p.y = y; g.pickups.update(g.level, p); }
        for (const c of g.pickups.crates) for (const q of g.pickups.pickups) if (q.x < c.x + c.w - 2 && q.x + q.w > c.x + 2 && q.y < c.y + c.h - 2 && q.y + q.h > c.y + 2) out.piled.push(`${n}: ${q.type} and a crate`);
        if (n === 11 || n === 21) out.air.push([n, g.parallax.embers.length, g.parallax.motes.length]);
        if (n === 15) out.lesson = g.level.data.banners.filter((b) => g.level.tiles.some((r) => r.slice(b.x / T - 1, b.x / T + 4).includes(COVER))).map((b) => b.lines[1]);
    }
    Math.random = luck;
    return out;
});
const list = (v) => v.map((q) => q.join(':')).join(' ');
check('the ground runs on from tile to tile', r.ground.length === 10 && r.ground.every(([, k]) => k < 1.45), `step at a tile border against inside a tile, by stage: ${list(r.ground)}`);
check('its edge is light, so one sees where to stand', r.edge.every(([, top, low]) => top > 60 && top > low * 1.5), `edge and 12px below: ${list(r.edge)}`);
check('platforms show at least 10 rows of plank', r.planks.length === 10 && r.planks.every(([, rows]) => rows >= 10), `rows, brightness, edge: ${list(r.planks)}`);
check('no platform is a black bar, and its edge is light', r.planks.every(([, , light, top]) => light > 34 && top > 70), list(r.planks));
check('backdrops repeat without a cut', r.joins.length === 6 && r.joins.every(([, k]) => k <= 26), `percent of rows that jump right at the join: ${list(r.joins)}`);
check('whoever stands in a hiding spot is behind it to the waist', r.hide.length >= 8 && r.hide.every(([, seen]) => seen <= 20), `percent of his legs still to be seen: ${list(r.hide)}`);
check('no hiding place stands on a card of its own', r.cards.length >= 9 && r.cards.every(([, wide, full]) => wide <= 44 && full < 97), `width and percent filled: ${list(r.cards)}`);
check('crates, fires and the fallen stand on something', !r.floating.length, r.floating.slice(0, 6).join(', ') + (r.floating.length > 6 ? ` and ${r.floating.length - 6} more` : ''));
check('fires light their surroundings softly', r.discs.length === 3 && r.discs.every(([, step]) => step <= 16), `sharpest step in the light: ${list(r.discs)}`);
check('the way out is taller than Clippy', r.doors.length >= 8 && r.doors.every(([, tall]) => tall >= 41), `height: ${list(r.doors)}`);
check('small enemies in a hiding place are in full sight', r.ambush.length === 7 && r.ambush.every(([, a, b]) => a >= 75 && b >= 75), `stapler and sapper, percent of what one sees on open ground: ${list(r.ambush)}`);
check('so is an armed mine', r.mine && r.mine[0] >= r.mine[1] * 0.7, `${r.mine?.[0]} pixels of ${r.mine?.[1]}`);
check('no crate stands on a weapon', !r.piled.length, r.piled.join(', '));
check('the burning city has the embers of the burning castle', r.air.length === 2 && r.air[0][1] === r.air[1][1] && r.air[0][2] === r.air[1][2] && r.air[0][1] > 6, `embers and motes: ${list(r.air)}`);
check('the lessons call the cave a cave', r.lesson?.length === 2 && r.lesson.every((s) => /CAVE/.test(s)), r.lesson?.join(' / '));
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
process.exit(fails.length ? 1 : 0);
