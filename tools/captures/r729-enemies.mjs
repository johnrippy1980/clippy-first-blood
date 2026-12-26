// R729: what the player sees of enemies and bosses.
//
// The audit found bosses who aimed over their own shoulder, doubled in size when
// they died and did not light up when hit; a mini-boss as big as the boss; one
// 5-pixel dot for every weapon in the game; small enemies nobody could make out;
// and Ballmer dead in his blood while the panel said ESCAPED.
//
// Everything is measured on the real canvas: a figure is what changes when the
// same frame is drawn with and without it. The loop is held and ticked by hand.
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
await page.goto('http://localhost:8765/', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__game && window.__game.scene === 'title', null, { timeout: 40000 });

const r = await page.evaluate(async () => {
    const { input } = await import('/src/input.js');
    const { sprites } = await import('/src/sprites.js');
    const { stageArt } = await import('/src/art.js');
    const E = await import('/src/enemies.js');
    const g = window.__game, W = 256, H = 224;
    window.requestAnimationFrame = () => 0;
    await new Promise((ok) => { setTimeout(ok, 50); });
    const ctx = document.getElementById('screen').getContext('2d', { willReadFrequently: true });
    const tick = (n = 1, each) => {
        for (let i = 0; i < n; i++) {
            for (const p of g.players) if (p) { p.hp = 4; p.iFrames = 60; }
            each?.(i);
            input.update(); g.tick(); input.endFrame();
        }
    };
    // The same luck and the same moment for both pictures, or lamps and rain differ.
    const luck = Math.random, clock = performance.now.bind(performance);
    const picture = () => {
        let s = 7;
        Math.random = () => (s = (s * 16807) % 2147483647) / 2147483647;
        performance.now = () => frozen;
        g.render();
        Math.random = luck; performance.now = clock;
        return ctx.getImageData(0, 0, W, H).data;
    };
    const frozen = clock();
    // The pixels that go away when `hide` is called, inside `box` (screen x0, x1,
    // y0, y1). A third picture, with everything back, sorts out what moves by itself.
    const only = (hide, show, box = [0, W, 30, 197]) => {
        const a = picture(); hide(); const b = picture(); show(); const c = picture();
        const out = { on: new Uint8Array(W * H), n: 0, x0: W, x1: -1, y0: H, y1: -1, light: 0, behind: 0, apart: 0, cx: 0, white: 0, redX: 0, reds: 0, biteX: 0, bites: 0 };
        const far = (p, q, i) => Math.abs(p[i] - q[i]) + Math.abs(p[i + 1] - q[i + 1]) + Math.abs(p[i + 2] - q[i + 2]) >= 12;
        for (let y = Math.max(0, box[2]); y < Math.min(H, box[3]); y++) for (let x = Math.max(0, box[0]); x < Math.min(W, box[1]); x++) {
            const i = (y * W + x) * 4;
            if (!far(a, b, i) || far(a, c, i)) continue;
            out.on[y * W + x] = 1; out.n++; out.cx += x;
            out.x0 = Math.min(out.x0, x); out.x1 = Math.max(out.x1, x); out.y0 = Math.min(out.y0, y); out.y1 = Math.max(out.y1, y);
            out.light += a[i] * 0.3 + a[i + 1] * 0.59 + a[i + 2] * 0.11;
            out.behind += b[i] * 0.3 + b[i + 1] * 0.59 + b[i + 2] * 0.11;
            out.apart += Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]));
            if (Math.min(a[i], a[i + 1], a[i + 2]) > 232) out.white++;
            if (a[i] > 150 && a[i + 1] < 70 && a[i + 2] < 70) { out.reds++; out.redX += x; }
            if (Math.min(a[i], a[i + 1], a[i + 2]) > 185) { out.bites++; out.biteX += x; }
        }
        out.w = out.x1 - out.x0 + 1; out.h = out.y1 - out.y0 + 1;
        if (out.n) { out.cx /= out.n; out.light /= out.n; out.behind /= out.n; out.apart /= out.n; }
        out.redX = out.reds ? out.redX / out.reds : out.cx;          // eyes, lens, glowing drawers
        out.biteX = out.bites ? out.biteX / out.bites : out.cx;      // teeth
        return out;
    };
    const without = (list, box) => {
        const was = list.slice();
        return only(() => { list.length = 0; }, () => { list.push(...was); }, box);
    };
    // One creature, with room for the biggest picture round its body.
    const figure = (e, box = null) => {
        const x = Math.round(e.x + e.w / 2 - g.camera.viewX), feet = Math.round(e.y + e.h - g.camera.viewY);
        return without(g.enemies.enemies, box || [x - 100, x + 100, Math.max(30, feet - 125), feet]);
    };
    const shot = (s) => {
        const x = Math.round(s.x - g.camera.viewX), y = Math.round(s.y - g.camera.viewY);
        return without(g.enemies.bullets, [x - 24, x + 24, y - 24, y + 24]);
    };
    const fallen = (feet) => {           // the beaten boss, seen down to his feet
        const was = E.captureEnemyTransientState();
        return only(() => E.resetEnemyTransientState(), () => E.restoreEnemyTransientState(was), [0, W, feet - 125, feet]);
    };
    const start = async (n) => {
        await sprites.load(stageArt(n));
        g._startStage(n);
        g.transition = 0; g.transitionTarget = null; g.scene = 'play';
        g.miniBossSpawned = true;
        g.enemies.enemies.length = 0;
        return g.player;
    };
    const seat = (x) => {
        const p = g.player, at = g._findSafeSpawn(x, g._bossFloorY(x + 6) - p.h - 1, p.w, p.h);
        p.x = at.x; p.y = at.y; p.vx = p.vy = 0; p.facing = 1;
        g.camera.snapTo(p.x, p.y);
    };
    // Into the real arena, past the cards, to a boss who holds his fire.
    const meet = async (n) => {
        const p = await start(n);
        p.hasExitKey = true;
        seat(g.level.data.bossTrigger.x + 6);
        tick(4);
        if (g._bossIntro) g._finishBossIntro();
        const b = g.enemies.activeBoss();
        tick(130, () => { b.attackTimer = 200; });     // his banner goes
        quiet();
        return b;
    };
    const { particles } = await import('/src/particles.js');
    const quiet = () => {
        for (const pool of [particles.pool, particles.floats, particles.rings, particles.bursts]) for (const q of pool) q.alive = false;
        g._flashFrames = 0;
    };
    const calm = (b, gap) => {
        tick(30, () => { b.attackTimer = 200; b.x = g.player.x + gap - b.w / 2; g.player.speech = null; });
        g.enemies.bullets.length = 0;
        quiet();
    };
    const overlap = (a, b, mirror) => {
        // compare the shapes at their own boxes, one of them mirrored or not
        let both = 0, any = 0;
        for (let y = 0; y < Math.max(a.h, b.h); y++) for (let x = 0; x < Math.max(a.w, b.w); x++) {
            const p = x < a.w && y < a.h && a.on[(a.y1 - y) * W + a.x0 + x], bx = mirror ? b.x1 - x : b.x0 + x;
            const q = x < b.w && y < b.h && b.on[(b.y1 - y) * W + bx];
            if (p || q) { any++; if (p && q) both++; }
        }
        return any ? both / any : 0;
    };
    const out = {};

    // 1. He turns to face Clippy: from the other side he is his own mirror image.
    for (const [n, kind] of [[11, 'CLIPPY_2'], [18, 'JOBS']]) {
        const b = await meet(n);
        calm(b, 100); const left = figure(b);
        // One hit lights him up; a held machine gun must not make a strobe of him.
        const hold = () => { b.attackTimer = 200; b.x = g.player.x + 100 - b.w / 2; };
        b.hurt(1); tick(1, hold); quiet(); const hit = figure(b);
        let before = 0, jumps = 0;
        for (let i = 0; i < 50; i++) {
            if (i % 5 === 0) b.hurt(1);
            tick(1, hold); quiet();
            const now = i < 14 ? 0 : figure(b).light;
            if (before && Math.abs(now - before) > 6) jumps++;
            before = now;
        }
        calm(b, -70); const right = figure(b);
        out[kind] = { mirrored: overlap(left, right, true), same: overlap(left, right, false), h: left.h, w: left.w, glow: hit.light - left.light, jumps };
        if (kind === 'CLIPPY_2') {
            const feet = Math.round(b.y + b.h - g.camera.viewY);
            b.hp = 1; b.hurt(9);
            tick(50); quiet(); g._bossKillStampT = 0;
            const f = fallen(feet); out.fallen = { w: f.w, standing: left.w };
        }
    }

    // 2. A mini-boss is clearly smaller than the boss of the same stage.
    {
        const b = await meet(1); calm(b, 110); const big = figure(b);
        await start(1); g.miniBossSpawned = false; seat(g.level.data.miniBossTrigger - 60);
        g._spawnMiniBoss(); const m = g.enemies.activeMiniBoss();
        tick(100, () => { m.attackTimer = 200; m._guardCycle = 0; }); calm(m, 90);
        const small = figure(m); out.mini = { small: small.h, big: big.h };
    }

    // 3. Ballmer is beaten, not killed: no stamp, and he is off the screen a second later.
    {
        const b = await meet(5); calm(b, 60);
        const feet = Math.round(b.y + b.h - g.camera.viewY);
        b.hp = 1; b.hurt(9);
        tick(6); const stamp = g._bossKillStampT || 0; g._bossKillStampT = 0; quiet(); const at = fallen(feet);
        tick(16);
        // How far apart his feet are while he runs, once he is clear of the chair he dropped
        let later, near = W, wide = 0;
        for (let i = 0; i < 6; i++) {
            tick(2); quiet(); later = fallen(feet);
            const his = []; for (let y = later.y0; y <= later.y1; y++) for (let x = later.x1 - 46; x <= later.x1; x++) if (later.on[y * W + x]) his.push([x, y]);
            const low = Math.max(...his.map((q) => q[1])), shoes = his.filter((q) => q[1] > low - 9).map((q) => q[0]);
            const apart = Math.max(...shoes) - Math.min(...shoes);
            near = Math.min(near, apart); wide = Math.max(wide, apart);
        }
        tick(44); quiet(); const gone = fallen(feet);
        out.escape = { stamp, from: at.x1, to: later.x1, tall: at.h, leftTall: gone.n ? gone.h : 0, scene: g.scene, near, wide };
    }

    // 3b. Gates in his last fight does not: he is seen hit where he stands, and gone.
    {
        const b = await meet(10); calm(b, 60);
        const feet = Math.round(b.y + b.h - g.camera.viewY);
        b.hp = 1; b.hurt(9);
        tick(6); const stamp = g._bossKillStampT || 0; g._bossKillStampT = 0; quiet(); const at = fallen(feet);
        tick(12); quiet(); const later = fallen(feet);
        tick(42); quiet(); const gone = fallen(feet);
        out.down = { stamp, tall: at.h, moved: Math.round(Math.abs(later.cx - at.cx)), left: gone.n, scene: g.scene };
    }

    // 4. Every boss throws something you can recognise, and see in his own dark room.
    out.thrown = [];
    for (const [n, kind, variant, phase] of [[1, 'COPIER_3000', 2, 1], [2, 'SHREDDER', 2, 1], [3, 'CTRL_ALT_DEL', 2, 1], [5, 'BALLMER', 0, 1],
        [8, 'GATES', 3, 2], [11, 'CLIPPY_2', 0, 1], [13, 'ALGORITHM', 2, 1], [18, 'JOBS', 1, 1], [21, 'HELICOPTER', 2, 1]]) {
        const b = await meet(n);
        if (kind !== 'HELICOPTER') calm(b, 110);
        b.phase = phase; b.attackIndex = variant; b.attackTimer = 1;
        tick(); b.attackTimer = 400; tick(kind === 'CLIPPY_2' ? 14 : 22, () => { b.attackTimer = 400; });
        const live = g.enemies.bullets.filter((s) => !s.stuck && s.x > g.camera.viewX + 10 && s.x < g.camera.viewX + W - 10 && s.y > g.camera.viewY + 45 && s.y < g.camera.viewY + 185);
        if (!live.length) { out.thrown.push({ kind, none: true }); continue; }
        g.enemies.bullets.length = 0; g.enemies.bullets.push(live[0]);
        g.enemies.enemies.length = 0; quiet();
        const s = shot(live[0]); out.thrown.push({ kind, w: s.w, h: s.h, n: s.n, apart: Math.round(s.apart) });
    }

    // 5. The small ones: seen in the dark, moving their limbs, looking at Clippy.
    {
        const p = await start(4);
        seat(260); tick(20);
        const put = (type, dx, up) => { const e = g.enemies.spawn(p.x + dx, p.y + p.h - up, type); e.activated = true; e.facing = -1; e._alertBubble = 0; e.vx = -0.6; return e; };
        out.small = [];
        for (const [type, up] of [['folder', 30], ['holepunch', 30], ['stapler', 0], ['cabinet', 0]]) {
            g.enemies.enemies.length = 0; quiet();
            const e = put(type, 80, up), poses = [];
            for (let t = 0; t < 40; t += 2) { e.timer = t; poses.push(figure(e)); }
            const rest = poses[0], moved = Math.min(...poses.map((q) => overlap(rest, q, false)));
            out.small.push({ type, seen: Math.round(rest.apart), moved: +moved.toFixed(2), looks: (type === 'stapler' ? rest.biteX : rest.redX) < rest.cx - 1 });
        }
    }

    // 6. The chopper has no paper left between its blades and under its belly.
    { const b = await meet(21); tick(60, () => { b.attackTimer = 200; }); quiet(); out.paper = figure(b, [0, W, 0, H]).white; }

    // 7. The Shredder's blades cut who stays, and miss who walks away while they glow.
    {
        const b = await meet(2), p = g.player, home = b._anchorX - 120;
        out.blades = {};
        for (const how of ['stays', 'walks']) {
            b.hazards = []; tick(60, () => { b.attackTimer = 200; b.x = home + 110; }); seat(home); tick(10, () => { b.attackTimer = 200; b.x = home + 110; });
            b.phase = 2; b.attackIndex = 3; b.attackTimer = 1;
            let hits = 0; const hurt = p.hurt;
            p.hurt = function (...a) { hits++; hurt.apply(this, a); };
            for (let i = 0; i < 100; i++) {
                if (i > 2) b.attackTimer = 200;
                b.x = home + 110; g.enemies.bullets.length = 0;
                p.hp = 4; p.iFrames = 0; p.secondChanceUsed = true;
                if (how === 'walks' && i === 4) input._down('left');
                input.update(); g.tick(); input.endFrame();
                if (hits) break;
            }
            input._up('left'); p.hurt = hurt; out.blades[how] = hits;
        }
    }

    // 8. Whoever cannot walk or fall stands on something from the start.
    out.floating = [];
    for (const [n, type] of [[11, 'summoner'], [13, 'summoner'], [13, 'mortar'], [11, 'turret']]) {
        g._startStage(n);
        const L = g.level, e = g.enemies.enemies.find((q) => q.type === type);
        let gap = 0;
        while (gap < 200 && !L.isSolid(e.x + e.w / 2, e.y + e.h + gap) && L.tileAt(e.x + e.w / 2, e.y + e.h + gap) !== 2) gap++;
        if (gap > 2) out.floating.push(`${type} in stage ${n}, ${gap}px`);
    }

    // 9. The Shredder's blades grow out of the floor they are on, also at the end of a
    // table and before a step: columns of them with nothing under them, or in the ground.
    {
        const b = await meet(2), L = g.level, p = g.player;
        out.loose = 0; out.saws = 0;
        for (const col of [79, 91, 94]) {
            b._movement = 'static'; b.x = L.width - 60;
            p.x = col * 16 + 2; p.vx = p.vy = 0;
            p.y = 16; while (!L.isSolid(p.x + 6, p.y + p.h) || L.isSolid(p.x + 6, p.y + p.h - 1)) p.y++;
            const x = p.x; b.hazards = []; tick(20, () => { p.x = x; b.attackTimer = 200; });
            b.phase = 2; b.attackIndex = 3; b.attackTimer = 1;
            for (let i = 0; i < 50; i++) { tick(1, () => { p.x = x; }); b.attackTimer = 200; g.enemies.bullets.length = 0; }
            quiet();
            const f = without(b.hazards);
            for (let sx = f.x0; sx <= f.x1; sx++) {
                let low = -1; for (let y = f.y0; y <= f.y1; y++) if (f.on[y * W + sx]) low = y;
                if (low < f.y1 - 2) continue;
                const wx = sx + g.camera.viewX, wy = low + g.camera.viewY;
                out.saws++; if (!(L.isSolid(wx, wy + 3) || L.tileAt(wx, wy + 3) === 2) || L.isSolid(wx, wy - 4)) out.loose++;
            }
        }
    }

    // 10. Where Clippy walks into the mini-bosses of stages 2 and 3, standing fire finds
    // them. Behind the pillars there it went over their heads once they were smaller.
    out.level = [];
    for (const n of [2, 3]) {
        const p = await start(n);
        g.miniBossSpawned = false; seat(g.level.data.miniBossTrigger - 4);
        input._down('right'); for (let i = 0; i < 30 && !g.miniBossSpawned; i++) tick(); input._up('right');
        const m = g.enemies.activeMiniBoss();
        let t = 0;
        input._down('shoot'); while (m?.alive && t < 300) { p.weapon = 'MG'; tick(); t++; } input._up('shoot');
        out.level.push({ n, t: m && !m.alive ? t : 0 });
    }

    // 11. The Boss Rush is fought in one hall: above the fighters the same painting for all.
    for (const [n, name] of [[12, 'halls'], [24, 'hallsMode']]) {
        let b = await meet(n), first = null;
        out[name] = [];
        for (let k = 0; k < 9 && b; k++) {
            g.camera.snapTo(g.level.width - 128, 100); quiet();
            const now = picture(); first ||= now;
            let far = 0;
            for (let i = 68 * W * 4; i < 96 * W * 4; i += 4) if (Math.abs(now[i] - first[i]) + Math.abs(now[i + 1] - first[i + 1]) + Math.abs(now[i + 2] - first[i + 2]) > 40) far++;
            out[name].push(Math.round(100 * far / (28 * W)));
            b.hp = 1; b.hurt(9); tick(130, () => { const q = g.enemies.activeBoss(); if (q) q.attackTimer = 200; });
            b = g.enemies.activeBoss();
        }
        g.bossRushMode = false;
    }

    // 12. What enemies mutter when they lose him: two at a time, and only who is in the picture.
    {
        const p = await start(4); seat(260); tick(20);
        const talk = (at) => {
            g.enemies.enemies.length = 0;
            for (const [x, up] of at) {
                const e = g.enemies.spawn(g.camera.viewX + x, p.y + p.h - up, 'folder');
                e.activated = true; e._alertBubble = 0; e._lostBubble = { text: 'HUH?', life: 100 };
            }
            // A bubble is an unbroken row of white paper right under its dark edge
            const a = picture(), white = (x, y) => { const i = (y * W + x) * 4; return Math.min(a[i], a[i + 1], a[i + 2]) > 150; };
            const dark = (x, y) => { const i = (y * W + x) * 4; return Math.max(a[i], a[i + 1], a[i + 2]) < 80; };
            let n = 0;
            for (let y = 30; y < H; y++) for (let x = 0, run = 0; x <= W; x++) {
                if (x < W && white(x, y) && dark(x, y - 1)) run++; else { if (run >= 20) n++; run = 0; }
            }
            return n;
        };
        out.talk = [talk([[20, 20], [70, 60], [120, 100], [170, 20], [220, 60]]), talk([[-30, 20], [270, 60]])];
    }

    // 13. A shot that is bursting when the boss falls goes on bursting behind the results.
    {
        const b = await meet(3), p = g.player;
        particles.projectileImpact(p.x + 40, p.y + 20, 'popup', 'terrain');
        b.hp = 1; b.hurt(9); tick(40);
        out.shards = { left: particles.projectileImpacts.filter((q) => q.alive).length, scene: g.scene };
    }

    // 14. Pictures that have not arrived do not stop the game: he fires, meets a boss and beats him without any.
    {
        const b = await meet(1), there = new Map(sprites.images), fetch = sprites._fetch;
        sprites._fetch = () => Promise.resolve(false); sprites.images.clear();
        out.bare = 'ok';
        input._down('shoot');
        try {
            for (let i = 0; i < 90; i++) { if (i === 40) { b.hp = 1; b.hurt(9); } tick(); g.render(); }
        } catch (e) { out.bare = e.message.slice(0, 90); }
        input._up('shoot'); sprites._fetch = fetch;
        for (const [k, v] of there) sprites.images.set(k, v);
    }
    return out;
});

for (const kind of ['CLIPPY_2', 'JOBS']) {
    const f = r[kind];
    check(`${kind} turns round to face Clippy`, f.mirrored > 0.9 && f.same < 0.9, `mirror image ${(f.mirrored * 100).toFixed(0)}%, unturned ${(f.same * 100).toFixed(0)}%`);
    check(`${kind} lights up when he is hit, without flickering under held fire`, f.glow > 12 && f.jumps <= 1, `${f.glow.toFixed(1)} brighter, ${f.jumps} jumps in 36 ticks`);
}
check('Steve Jobs is as tall as the other bosses', r.JOBS.h >= 78, `${r.JOBS.h}px`);
check('a fallen boss is no bigger than he was standing', r.fallen.w > 40 && r.fallen.w <= r.fallen.standing * 1.15, `${r.fallen.standing}px wide standing, ${r.fallen.w}px down`);
check('a mini-boss is clearly smaller than the boss', r.mini.small > 40 && r.mini.small <= r.mini.big * 0.82, `${r.mini.small}px against ${r.mini.big}px`);
check('Ballmer gets away: no stamp, he runs off to the right and only his chair is left', !r.escape.stamp && r.escape.to > r.escape.from + 15 && r.escape.leftTall < r.escape.tall * 0.6 && r.escape.scene === 'stageClear',
    `from x ${r.escape.from} to ${r.escape.to}, stamp ${r.escape.stamp}, ${r.escape.tall}px tall at first and ${r.escape.leftTall}px a second later`);
check('and he runs, he does not slide: his legs move', r.escape.wide - r.escape.near >= 10, `feet ${r.escape.near} to ${r.escape.wide}px apart`);
check('Gates goes down in his last fight: the stamp, and he is gone where he stood', r.down.stamp > 0 && r.down.tall >= 60 && r.down.moved <= 4 && r.down.left === 0 && r.down.scene === 'stageClear',
    `stamp ${r.down.stamp}, ${r.down.tall}px tall, moved ${r.down.moved}px in 12 ticks, ${r.down.left} pixels of him left after a second`);
for (const [name, k] of [['stage 12', 'halls'], ['the mode', 'hallsMode']]) check(`the Boss Rush (${name}) has one hall for all its fights`, r[k].length >= 7 && Math.max(...r[k]) <= 10, `${r[k].join(', ')}% of the painting differ from the first fight`);
for (const m of r.level) check(`stage ${m.n}: standing fire beats the mini-boss from where Clippy walks into him`, m.t > 30, m.t ? `after ${m.t} ticks` : 'not in 300 ticks');
for (const s of r.thrown) check(`${s.kind} throws something you can make out`, !s.none && Math.min(s.w, s.h) >= 8 && Math.max(s.w, s.h) <= 24 && s.n >= 50 && s.apart >= 45,
    s.none ? 'nothing on screen' : `${s.w}x${s.h}px, ${s.n} pixels, ${s.apart} of 255 apart from what is behind them`);
for (const e of r.small) check(`${e.type}: stands out in the darkest stage, moves its limbs, looks at Clippy`, e.seen >= 45 && e.moved < 0.93 && e.looks,
    `${e.seen} of 255 apart from what is behind it, poses overlap ${(e.moved * 100).toFixed(0)}%, ${e.looks ? 'looks' : 'turned away'}`);
check('no white paper left in the chopper', r.paper < 60, `${r.paper} white pixels`);
check('the Shredder\'s blades hit who stays and miss who walks out', r.blades.stays > 0 && r.blades.walks === 0, `stays ${r.blades.stays}, walks ${r.blades.walks}`);
check('his blades stand on the floor, none in the air or in a step', r.saws > 60 && r.loose === 0, `${r.loose} of ${r.saws} columns`);
check('summoner, mortar and turret stand on the ground', !r.floating.length, r.floating.join('; '));
check('enemies who lost sight of him speak two at a time, and only those in the picture', r.talk[0] === 2 && r.talk[1] === 0, `${r.talk[0]} bubbles for five of them in the picture, ${r.talk[1]} for two beside it`);
check('a burst goes on when the boss falls, it does not hang behind the results', r.shards.left === 0 && r.shards.scene === 'stageClear', `${r.shards.left} left after 40 ticks`);
check('the game goes on when none of its pictures arrive', r.bare === 'ok', r.bare);
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
process.exit(fails.length ? 1 : 0);
