// R729: Clippy looks like one and the same character, in his own colours, in every move.
//
// The stage light used to paint his whole body in one flat colour, every shot lit up a
// square of background beside the gun, the Clippy who stood and ran was a dark barrel
// with dots for eyes, hits made him a fifth taller, and a weapon's name lay across his face.
// Then what a review found: his first shot stopped the game when one of his pictures was not
// there, he hung out of the picture in a low shaft, words lay on the HIDE sign, only half of
// him faded after a swap, and the flamethrower fired a string of equal beads.
//
// Everything is measured on the real canvas: the same moment is rendered with and without
// him, and what differs is him. The loop and the clock are held, so nothing else moves.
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
await page.focus('#screen');

const r = await page.evaluate(async () => {
    const { input } = await import('/src/input.js');
    const { sprites } = await import('/src/sprites.js');
    const { stageArt } = await import('/src/art.js');
    const { particles } = await import('/src/particles.js');
    const g = window.__game, T = 16, out = { stages: {}, moves: {}, pickups: {} };
    window.requestAnimationFrame = () => 0;
    let clock = performance.now();
    performance.now = () => clock;
    const calm = () => { g.enemies.enemies.length = 0; g.enemies.bullets.length = 0; };
    const step = (n, keys = []) => {
        for (const k of keys) { input.held.add(k); input.pressed.add(k); }
        for (let i = 0; i < n; i++) { calm(); clock += 1000 / 60; g.tick(); input.pressed.clear(); input.released.clear(); }
        for (const k of keys) input.held.delete(k);
    };
    const picture = () => { g.render(); return g.ctx.getImageData(0, 0, 256, 224).data; };

    // On open, flat ground, with nothing else around.
    const enter = async (n) => {
        await sprites.load(stageArt(n));
        g._startStage(n); g.transition = 0; g.transitionTarget = null; g.scene = 'play';
        g.miniBossSpawned = true;
        step(150);
        const L = g.level, p = g.player;
        for (let x = 160; x < L.width - 300; x += T) for (let floor = L.height - T; floor > 100; floor -= T) {
            let flat = true;
            for (let i = -2; i <= 6 && flat; i++) {
                if (!L.isSolid(x + i * T + 8, floor + 4)) flat = false;
                for (let up = 4; up < 68 && flat; up += 8) if (L.tileAt(x + i * T + 8, floor - up)) flat = false;
            }
            if (flat) { window.__at = { x, floor }; return fresh(); }
        }
        return null;
    };
    const fresh = () => {
        const p = g.player;
        p.resetForStage(); p.x = window.__at.x; p.y = window.__at.floor - p.h; p.facing = 1; p.hp = p.maxHp; p.rageUsedThisStage = true;
        p.weapon = 'MG'; p.weaponInventory = ['MG']; p.bullets.length = 0;
        for (const list of [particles.pool, particles.floats, particles.rings, particles.muzzles, particles.bursts]) for (const e of list) e.alive = false;
        g.pickups.clear();
        g.camera.snapTo(p.x, p.y);
        step(20);
        return p;
    };

    // His pixels right now: where the picture with him differs from the one without.
    // While he is briefly invincible every other frame leaves him out; that is used here.
    const him = () => {
        const p = g.player, keep = p.iFrames;
        p.iFrames = 1; const without = picture();
        p.iFrames = 0; const withHim = picture();
        p.iFrames = keep;
        const feet = Math.round(p.y + p.h - g.camera.viewY), mid = Math.round(p.x + p.w / 2 - g.camera.viewX);
        const s = { top: 0, red: 0, white: 0, stray: 0, eyes: 0 };
        for (let y = Math.max(0, feet - 70); y <= feet; y++) for (let x = mid - 30; x <= mid + 44; x++) {
            const i = (y * 256 + x) * 4, [R, G, B] = [withHim[i], withHim[i + 1], withHim[i + 2]];
            if (Math.abs(R - without[i]) + Math.abs(G - without[i + 1]) + Math.abs(B - without[i + 2]) < 6) continue;
            if (x > mid - 8 && x < mid + 9) s.top = Math.max(s.top, feet - y + 1);      // his body, not his gun
            if (R > 175 && G < 50 && B < 50) s.red++;
            if (R > 225 && G > 225 && B > 225 && x > mid - 8 && x < mid + 12) s.white++;
            // over the barrel, between his face and the muzzle, there is only air
            if (x >= mid + 13 && x <= mid + 21 && y >= feet - 39 && y <= feet - 35) s.stray++;
        }
        return s;
    };

    for (const n of [1, 11, 8]) { await enter(n); out.stages[n] = him(); }
    out.moves.standing = him();
    step(14, ['right']); out.moves.running = him(); fresh();
    step(8, ['down']); out.moves.crouching = him(); fresh();
    step(1, ['jump']); step(8); out.moves.jumping = him(); fresh();
    step(14, ['up', 'right', 'shoot']); out.moves['aiming up'] = him(); fresh();
    step(12, ['right']); step(1, ['down', 'jump']); step(8, ['down']); out.moves.sliding = him(); fresh();
    g.player.iFrames = 0; g.player.hurt(1, -1); step(30); out.hurtState = g.player.state; out.moves.hurt = him(); fresh();

    // The brightest moment of a shot.
    out.shot = 0;
    for (let i = 0; i < 12; i++) { step(1, ['shoot']); out.shot = Math.max(out.shot, him().stray); }
    out.shots = g.player.shotsFired;

    // A weapon's name in its own orange (it fades from the start), and his head below it.
    fresh(); g.player.pickup('SHOTGUN');
    step(12);
    for (const list of [particles.pool, particles.rings]) for (const e of list) e.alive = false;
    g.parallax.motes.length = g.parallax.embers.length = 0;     // those on the wind have its colour, too
    const p = g.player, d = picture(), feet = Math.round(p.y + p.h - g.camera.viewY), mid = Math.round(p.x + p.w / 2 - g.camera.viewX);
    out.name = { above: 0, onHim: 0 };
    for (let y = feet - 80; y < feet - 24; y++) for (let x = mid - 9; x < mid + 9; x++) {
        const i = (y * 256 + x) * 4, R = d[i];
        if (R > 170 && d[i + 1] > R * 0.55 && d[i + 1] < R * 0.78 && d[i + 2] < R * 0.4) out.name[y < feet - 40 ? 'above' : 'onHim']++;
    }

    // Weapons on the ground: how many pixels can be told from the floor, how wide, how light.
    for (const type of ['MG', 'SHOTGUN', 'SPREAD', 'LASER', 'FLAME', 'HOMING', 'THUNDER', 'CHAINSAW']) {
        fresh();
        const k = g.pickups.spawn(p.x + 60, window.__at.floor - 14, type);
        k.update = () => {}; k.bob = Math.PI;       // the glow behind it at its faintest
        const a = picture(); g.pickups.pickups.length = 0; const b = picture();
        const x0 = Math.round(k.x - g.camera.viewX), y0 = Math.round(k.y - g.camera.viewY), seen = { left: 99, right: -99, light: 0 };
        for (let y = y0 - 14; y < y0 + 14; y++) for (let x = x0 - 14; x < x0 + 26; x++) {
            const i = (y * 256 + x) * 4, lum = (v) => v[i] * 0.3 + v[i + 1] * 0.59 + v[i + 2] * 0.11;
            if (lum(a) > 85 && lum(a) > lum(b) + 45) { seen.light++; seen.left = Math.min(seen.left, x - x0); seen.right = Math.max(seen.right, x - x0); }
        }
        out.pickups[type] = { wide: Math.max(0, seen.right - seen.left + 1), light: seen.light };
    }
    Object.assign(window, { __enter: enter, __fresh: fresh, __step: step, __him: him, __picture: picture });
    return out;
});

// Moments the review found wrong.
const seen = await page.evaluate(async () => {
    const { input } = await import('/src/input.js');
    const { sprites } = await import('/src/sprites.js');
    const { stageArt } = await import('/src/art.js');
    const { particles } = await import('/src/particles.js');
    const g = window.__game, { __step: step, __picture: picture, __fresh: fresh } = window, out = {};
    const start = async (n) => { await sprites.load(stageArt(n)); g._startStage(n); g.transition = 0; g.transitionTarget = null; g.scene = 'play'; g.miniBossSpawned = true; };
    const differs = (a, b, i) => Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 24;
    const without = (p) => { p.draw = () => {}; const d = picture(); delete p.draw; return d; };

    // Stage 4: just run to the right. He drops into the shaft of the ladder and holds on to its edge.
    await start(4);
    let p = g.player;
    p.x = 500; p.y = 192 - p.h; g.camera.snapTo(p.x, p.y);
    for (let i = 0; i < 90 && p.state !== 'ledgehang'; i++) step(1, ['right']);
    step(8); p.iFrames = 0;
    const edge = without(p), on = picture(), rows = [];
    for (let y = 30; y < 224; y++) for (let x = 0, n = 0; x < 256; x++) if (differs(edge, on, (y * 256 + x) * 4) && ++n === 3) rows.push(y);
    out.hang = { state: p.state, top: rows[0], bottom: rows.at(-1), rows: rows.length, floor: 208 };

    // At the cave of the training, shot at: NOPE has to rise clear of the HIDE sign.
    await start(15);
    p = g.player; p.x = 474; p.y = 192 - p.h; g.camera.snapTo(p.x, p.y);
    step(20); picture();
    p.godMode = true; p.iFrames = 0; p.hurt(1, -1); step(3);
    const words = particles.floats.filter((f) => f.alive && f.text === 'NOPE');
    const sign = p.y + p.h - 57;
    out.nope = { words: words.length, below: words.filter((f) => f.y + 7 > sign && f.y < sign + 11).length };
    for (const f of particles.floats) f.alive = false;

    // The flamethrower: from the nozzle on no gap in the fire, and what burns does not repeat itself.
    await window.__enter(8);
    p = fresh(); p.weapon = 'FLAME'; p.weaponInventory = ['MG', 'FLAME']; p.weaponTimer = -1;
    const at = p.x;
    for (let i = 0; i < 80; i++) { p.x = at; step(1, ['shoot']); }
    const fire = picture(), x0 = Math.round(p.x + 6 - g.camera.viewX) + 40, y0 = Math.round(p.y + p.h - g.camera.viewY) - 34;
    const hot = (x, y) => { const i = (y * 256 + x) * 4; return fire[i] > 150 && fire[i] > fire[i + 2] * 1.7 ? fire[i + 1] + 60 : 0; };
    let gaps = 0;
    for (let x = x0; x < x0 + 60; x++) { let n = 0; for (let y = y0; y < y0 + 30; y++) if (hot(x, y)) n++; if (n < 4) gaps++; }
    // The same stretch of fire against itself, 5 to 19 pixels further on: a string of equal beads fits its own neighbours.
    const apart = Array.from({ length: 15 }, (_, l) => { let d = 0; for (let x = x0 + 20; x < x0 + 46; x++) for (let y = y0; y < y0 + 30; y++) d += Math.abs(hot(x, y) - hot(x + 5 + l, y)); return d; }).sort((a, b) => a - b);
    out.flame = { gaps, repeats: +(1 - apart[0] / apart[7]).toFixed(2) };

    // Clippy hands over to Bonzi: at the end of his farewell nothing of him may be left.
    Object.assign(g, { coopMode: true, duoMode: false, sharedLives: 5, activePlayerIdx: 0 });
    await start(1); step(30);
    g.tagCooldownT = 0; step(1, ['tag']);
    const gone = g._swapOutPlayer;
    step(29);
    const last = gone && g._swapOutPlayer === gone ? picture() : null, rest = last && without(gone);
    out.swap = { left: 0, found: !!last };
    if (last) for (let i = 0; i < last.length; i += 4) if (differs(last, rest, i)) out.swap.left++;
    Object.assign(g, { coopMode: false });
    return out;
});

// A picture that is late, or never comes, must not stop the game. His first shot did: its light
// was cut out of a picture of him that was not there. So: five stages with every single one of
// his pictures missing in turn, then with a random third of all pictures missing while some of
// them still arrive. Running, jumping, aiming, firing, changing guns. Only what the lists in
// art.js name is here to begin with, as for a player.
const gaps = await page.evaluate(async () => {
    const { input } = await import('/src/input.js');
    const { sprites } = await import('/src/sprites.js');
    const { stageArt } = await import('/src/art.js');
    const { HUD_ART } = await import('/src/hud.js');
    const { STATE } = await import('/src/constants.js');
    const g = window.__game, stages = [1, 4, 11, 13, 21], out = { cases: 0, stopped: {}, other: [], pictures: 0 };
    let clock = performance.now(), seed = 7, ticks = 0;
    performance.now = () => clock;
    const luck = Math.random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    await sprites.load([...HUD_ART, ...stages.flatMap((n) => stageArt(n))]);
    const all = new Map(sprites.images), sizes = new Map(sprites.dims);
    const arrive = (k) => { sprites.images.set(k, all.get(k)); sprites.dims.set(k, sizes.get(k)); };
    const have = (n, gone) => {
        for (const k of [...sprites.images.keys()]) { sprites.images.delete(k); sprites.dims.delete(k); }
        sprites._failed = new Set(all.keys());      // and nobody fetches them behind our back
        for (const k of [...HUD_ART, ...stageArt(n)]) if (all.has(k) && !gone.includes(k)) arrive(k);
    };
    const act = (n, ...keys) => {
        for (const k of keys) { input.held.add(k); input.pressed.add(k); }
        for (let i = 0; i < n; i++) {
            g.player.hp = g.player.maxHp;
            clock += 1000 / 60;
            g.tick(); input.pressed.clear(); input.released.clear();
            if (ticks++ % 9) g.player.draw(g.ctx, g.camera, g.level); else g.render();
        }
        for (const k of keys) input.held.delete(k);
    };
    const start = (n) => { g._startStage(n); g.transition = 0; g.transitionTarget = null; g.scene = 'play'; };
    const attempt = (what, play) => {
        out.cases++;
        try { play(); } catch (e) { out.stopped[what] = e.message.slice(0, 60); }
        input.held.clear(); input.pressed.clear();
    };
    // Whatever is missing, he stays the same Clippy: red bandana, white eyes.
    have(1, []); await window.__enter(1);
    for (const name of stageArt(1).filter((k) => /^(r72\d_clippy_|r720_weapon_mg$|weapon_(?!icon))/.test(k))) attempt(`his looks without ${name}`, () => {
        have(1, [name]);
        for (const keys of [['shoot'], ['up', 'right', 'shoot']]) {
            window.__fresh(); window.__step(5, keys);
            const s = window.__him();
            if (s.red < 30 || s.white < 10) out.other.push(`${name} ${s.red}/${s.white}`);
        }
    });
    for (const n of stages) {
        const his = stageArt(n).filter((k) => /^(r72\d_clippy_|r720_weapon_mg$|weapon_|idle$)/.test(k));
        out.pictures = his.length;
        for (const name of his) attempt(`stage ${n} without ${name}`, () => {
            have(n, [name]); start(n);
            const p = g.player, gun = /^weapon_(?!mg)([a-z]+)/.exec(name)?.[1];
            p.pickup(gun ? gun.toUpperCase() : 'SPREAD'); if (!gun) act(1, 'cycle');
            act(3, 'shoot'); act(n === 1 ? 14 : 6, 'right', 'shoot'); act(3, 'right', 'up', 'shoot'); act(3, 'up', 'shoot');
            act(3, 'down', 'shoot'); act(1, 'cycle'); act(1, 'jump'); act(4, 'shoot'); act(6, 'left', 'down', 'shoot');
            // and every state he can be in, in the light of a shot
            for (const state of Object.values(STATE)) {
                Object.assign(p, { state, recoilTimer: 4, hurtTimer: 20, deathTimer: 20, iFrames: 0, _grappleAnchor: { x: p.x + 20, y: p.y - 40 }, _pounce: { phase: 'STRIKE', timer: 1 } });
                p.draw(g.ctx, g.camera, g.level);
            }
            Object.assign(p, { state: STATE.IDLE, _grappleAnchor: null, _pounce: null });
        });
        const list = [...HUD_ART, ...stageArt(n)];
        for (const share of [0.33, 0.33, 1]) attempt(`stage ${n} without ${Math.round(share * 100)}% of all pictures`, () => {
            const gone = list.filter(() => luck() < share); have(n, gone); start(n);
            for (let i = 0; i < 26; i++) {
                if (i % 5 === 0) g.player.pickup(['SHOTGUN', 'LASER', 'FLAME', 'HOMING', 'THUNDER', 'CHAINSAW'][i / 5]);
                if (share < 1) for (const k of gone.splice(0, 2)) if (all.has(k)) arrive(k);
                act(6, ...['left', 'right', 'right', 'up', 'down', 'jump', 'shoot', 'shoot', 'special', 'grenade', 'shield'].filter((k) => luck() < (k === 'shoot' ? 0.6 : 0.25)));
            }
        });
    }
    return out;
});

for (const [n, s] of Object.entries(r.stages)) {
    check(`stage ${n}: his bandana is red and his eyes are white`, s.red >= 35 && s.white >= 14, `${s.red} red, ${s.white} white pixels`);
}
const eyes = Object.entries(r.moves).filter(([k]) => k !== 'hurt');
check('his eyes and bandana stay the same from move to move', eyes.every(([, s]) => s.white >= 12 && s.red >= 35),
    eyes.map(([k, s]) => `${k} ${s.white}/${s.red}`).join(', '));
check('he stands 40 px tall', Math.abs(r.moves.standing.top - 40) <= 2, `${r.moves.standing.top}`);
check('a hit does not make him taller', r.hurtState === 'hurt' && r.moves.hurt.top <= r.moves.standing.top + 3, `${r.moves.hurt.top} against ${r.moves.standing.top}`);
check('a shot lights him and his gun, not the air beside them', r.shots > 0 && r.shot <= 5, `${r.shot} of 45 pixels`);   // embers drift through, a lit square is all 45
check('the name of a weapon stands above his head', r.name.above > 30 && r.name.onHim === 0, JSON.stringify(r.name));
for (const [type, s] of Object.entries(r.pickups)) {
    check(`${type} on the ground can be made out`, s.wide >= 13 && s.light >= 20, `${s.wide} px wide, ${s.light} light pixels`);
}
check('in a low shaft he holds on to the edge and is seen whole, boots on its floor', seen.hang.state === 'ledgehang'
    && seen.hang.bottom <= seen.hang.floor + 1 && seen.hang.rows >= 26, JSON.stringify(seen.hang));
check('words that rise from him do not lie on the HIDE sign', seen.nope.words > 0 && !seen.nope.below, JSON.stringify(seen.nope));
check('the flamethrower fires one stream, not a row of beads', seen.flame.gaps === 0 && seen.flame.repeats < 0.3, JSON.stringify(seen.flame));
check('who leaves after a swap fades away completely', seen.swap.found && seen.swap.left <= 6, `${seen.swap.left} pixels left`);
const stopped = Object.entries(gaps.stopped);
check('no missing picture stops the game', gaps.pictures > 90 && gaps.cases > 550 && !stopped.length,
    `${stopped.length} of ${gaps.cases} tries stopped${stopped.length ? `, first: ${stopped[0].join(': ')}` : ''}`);
check('and he stays himself without any one of them', !gaps.other.length, gaps.other.slice(0, 5).join(', '));
// ---- shots that show, signs that wait for each other, words that stay in their stage
const late = await page.evaluate(async () => {
    const { input } = await import('/src/input.js');
    const { sprites } = await import('/src/sprites.js');
    const { stageArt } = await import('/src/art.js');
    const g = window.__game, out = { shots: {} };
    window.requestAnimationFrame = () => 0;
    await sprites.load([...stageArt(1), ...stageArt(2)]);
    const start = (n) => { g._startStage(n); g.transition = 0; g.transitionTarget = null; g.scene = 'play'; g.miniBossSpawned = true; };
    const tick = (keys = []) => {
        for (const k of keys) { input.held.add(k); input.pressed.add(k); }
        g.enemies.bullets.length = 0; g.player.iFrames = 60; g.tick(); input.pressed.clear(); input.released.clear();
        for (const k of keys) input.held.delete(k);
    };
    const seen = () => {                     // pixels his shots add to the picture
        const p = g.player, box = [Math.round(p.x - g.camera.viewX) + 14, 40, 110, 170];
        g.render(); const a = g.ctx.getImageData(...box).data, shots = p.bullets.splice(0);
        g.render(); const b = g.ctx.getImageData(...box).data; p.bullets.push(...shots);
        let n = 0; for (let i = 0; i < a.length; i += 4) n += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 90;
        return n;
    };
    for (const gun of ['HOMING', 'FLAME']) {
        start(1);
        const p = g.player;
        g.enemies.enemies.length = 0; p.weapon = gun; p.weaponLevel = 1;
        for (let i = 0; i < 30; i++) { g.enemies.enemies.length = 0; tick(); }
        let fired = null, shown = null;
        for (let t = 0; t < 40 && shown == null; t++) {
            g.enemies.enemies.length = 0; tick(['right', 'shoot']);
            if (fired == null && p.bullets.length) fired = t;
            if (fired != null && seen() >= 12) shown = t - fired;
        }
        out.shots[gun] = shown;
    }
    // In the ferns with someone to pounce on, while he makes a remark
    start(1);
    {
        const p = g.player, L = g.level;
        let at = null;
        for (let c = 1; !at && c < L.data.width; c++) for (let r = 1; r < L.data.height; r++) if (L.isGrass(c * 16 + 8, r * 16 + 8)) { at = [c, r]; break; }
        const e = g.enemies.spawn(at[0] * 16 + 60, (at[1] + 1) * 16 - 30, 'cabinet');
        p.x = at[0] * 16 + 8; p.y = (at[1] + 1) * 16 - p.h; p._idleBarkText = 'STILL HERE.'; p._idleBarkTimer = 200;
        for (let i = 0; i < 12; i++) { e.x = p.x + 44; e.vx = 0; tick(); p._idleBarkTimer = 200; p._idleBarkText = 'STILL HERE.'; }
        g.render(); const a = g.ctx.getImageData(0, 0, 256, 224).data;
        p._idleBarkTimer = 0; g.render(); const b = g.ctx.getImageData(0, 0, 256, 224).data;
        let n = 0; for (let i = 0; i < a.length; i += 4) n += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 90;
        out.pounce = [!!p._pounceTarget, n];
    }
    // A shout at the end of one stage
    start(1); g.player._idleBarkText = 'BIG MISTAKE.'; g.player._idleBarkTimer = 200; start(2);
    out.shout = g.player._idleBarkTimer;
    return out;
});
check('running, he still sees his rockets and flames leave the gun', Object.values(late.shots).every((t) => t != null && t <= 14), JSON.stringify(late.shots));
check('a remark waits while the POUNCE sign is up', late.pounce[0] && late.pounce[1] < 60, `target ${late.pounce[0]}, ${late.pounce[1]} pixels of another sign`);
check('what he shouts stays in its stage', late.shout === 0, `${late.shout}`);
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
process.exit(fails.length ? 1 : 0);
