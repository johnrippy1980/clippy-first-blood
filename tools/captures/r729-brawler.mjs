// R729: what a player sees in the turret stage (25, played as 3B) and the street
// brawls (7, 20, 22).
//  - the walking monitors were grey chequered cards, a hit was a white box, and
//    CRTRON a stack of drawn boxes behind the player's own gun
//  - the gun was a loose barrel hovering over its mount
//  - Clippy was a half see-through soldier whose punch was a drawn stick, and
//    the last enemy never fell: he stood frozen behind the "cleared" text
//
// Everything is measured on the game's own canvas: the same moment is drawn with
// and without a figure, and what differs is that figure. The engines are stepped
// by hand, so a slow machine cannot change a result.
// @probe-timeout 45000
import { chromium } from 'playwright';

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
const fails = [], errors = [];
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) fails.push(name);
};
page.on('pageerror', (e) => errors.push(e.message));
await page.goto('http://localhost:8765/?art=lazy', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__game && window.__game.scene === 'title', null, { timeout: 40000 });
await page.evaluate(async () => {
    const { input } = await import('/src/input.js');
    const { sprites } = await import('/src/sprites.js');
    const { stageArt } = await import('/src/art.js');
    const { particles } = await import('/src/particles.js');
    const g = window.__game, screen = document.getElementById('screen');
    g.isShellModalOpen = () => true;                 // hold the real loop still
    Math.random = () => 0.5;                         // same flicker, no shake
    window.key = (k, down) => screen.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup',
        { key: k, code: k.length === 1 ? 'Key' + k.toUpperCase() : k, bubbles: true, cancelable: true }));
    window.enter = async (n, scene) => {
        await sprites.load(stageArt(n));
        g._startStage(n); g.transition = 0; g.transitionTarget = null; g.scene = scene;
        input.releaseAll();
        for (const pool of ['pool', 'floats', 'rings', 'bursts', 'muzzles']) for (const p of particles[pool]) p.alive = false;
        return g._turretArena || g._beatEmUp;
    };
    window.step = (e, n) => { for (let i = 0; i < n; i++) { e.update(); input.endFrame(); } };
    window.grab = () => { g.render(); return screen.getContext('2d').getImageData(0, 0, 256, 224).data; };
    // Where two pictures differ inside a box: how many pixels, their bounds, how much of
    // the box they fill, by how much they differ, and how many of them are plain grey
    window.differ = (a, b, [x0, y0, x1, y1], least = 24) => {
        let n = 0, l = 999, t = 999, r = -1, d = -1, sum = 0, grey = 0;
        for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
            const i = (y * 256 + x) * 4, v = Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
            if (v < least) continue;
            if (Math.max(a[i], a[i + 1], a[i + 2]) - Math.min(a[i], a[i + 1], a[i + 2]) < 12 && a[i] > 60) grey++;
            n++; sum += v / 3; l = Math.min(l, x); t = Math.min(t, y); r = Math.max(r, x); d = Math.max(d, y);
        }
        return { n, x: l, y: t, w: r - l + 1, h: d - t + 1, bottom: d, full: +(n / ((r - l + 1) * (d - t + 1))).toFixed(2), by: Math.round(sum / Math.max(1, n)), grey: +(grey / Math.max(1, n)).toFixed(2) };
    };
    // How often a figure flashes in two seconds: swings of its brightness, up and down, by a
    // tenth of full light. `hide` returns it to the picture again; `each` is one tick of the fight
    window.flashes = (hide, [x0, y0, x1, y1], each) => {
        const seen = grab(), show = hide(), gone = grab(), body = []; show();
        for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * 256 + x) * 4; if (Math.abs(seen[i] - gone[i]) + Math.abs(seen[i + 1] - gone[i + 1]) + Math.abs(seen[i + 2] - gone[i + 2]) > 24) body.push(i); }
        const lin = (c) => ((c / 255 + 0.055) / 1.055) ** 2.4;
        let dir = 0, last = null, turns = 0;
        for (let t = 0; t < 120; t++) {
            each(t);
            const q = grab(); let s = 0; for (const i of body) s += (0.2126 * lin(q[i]) + 0.7152 * lin(q[i + 1]) + 0.0722 * lin(q[i + 2])) / body.length;
            last ??= s;
            if (dir >= 0 ? s > last : s < last) last = s;
            else if (Math.abs(s - last) >= 0.1) { dir = Math.sign(s - last); last = s; turns++; }
        }
        return turns / 2;
    };
});

// ---- the turret stage
const rig = await page.evaluate(async () => {
    const out = {}, HALL = [0, 28, 256, 190];
    const a = await enter(25, 'turretPlay');
    a._introT = 0; a.waveBreakT = 0; a.waveIdx = 1; a.waveSpawned = 99; a.player.aimX = 30; a.player.aimY = 60;
    const monster = (t, lane) => { a.monsters.length = 0; a._spawnMonster({ speedMul: 0, hpMul: 9 }); const m = a.monsters[0]; m.t = t; m.lane = lane; return m; };
    const empty = grab();
    // Out on the open floor, right of the middle
    const m = monster(0.55, 0.85), calm = grab();
    out.body = differ(calm, empty, HALL);
    out.floor = Math.round(64 + 132 * m.t);
    m.hitFlash = 4; out.lit = differ(grab(), calm, HALL); m.hitFlash = 0;
    // The hall itself: hard steps between neighbours. A painting blown up to the screen has none
    out.sharp = 0;
    for (let y = 70; y < 190; y++) for (let x = 190; x < 255; x++) { const i = (y * 256 + x) * 4; if (Math.abs(empty[i + 1] - empty[i + 5]) > 20) out.sharp++; }
    // The gun: turned to the right, everything on the line from the muzzle flash back to Clippy has to be gun
    a.monsters.length = 0;
    const p = a.player;
    p.aimX = 200; p.aimY = 96; step(a, 1);
    const right = grab();
    key('x', true); step(a, 2); key('x', false);
    const flash = grab();
    let bx = 0, by = 0, n = 0;
    for (let y = 100; y < 200; y++) for (let x = 100; x < 230; x++) { const i = (y * 256 + x) * 4; if (flash[i] > 235 && flash[i + 1] > 215 && flash[i + 2] > 120 && flash[i] - right[i] > 60) { bx += x; by += y; n++; } }
    bx /= n; by /= n;
    a.bullets.length = 0; a.casings.length = 0; a.smokePuffs.length = 0;
    p.aimX = 56; p.muzzleFlashT = 0;
    const left = grab(), d = Math.hypot(200 - bx, 96 - by), ux = (200 - bx) / d, uy = (96 - by) / d;
    let gun = 0;
    for (let k = 8; k < 48; k++) { const i = (Math.round(by - uy * k) * 256 + Math.round(bx - ux * k)) * 4; if (Math.abs(left[i] - right[i]) + Math.abs(left[i + 1] - right[i + 1]) + Math.abs(left[i + 2] - right[i + 2]) > 18) gun++; }
    out.gun = { flash: [Math.round(bx), Math.round(by)], joined: gun };
    // CRTRON, past his entrance
    a.waveIdx = 4; a._voltronSpawned = true; p.aimX = 24; p.aimY = 40; step(a, 1);
    const alone = grab();
    a._spawnVoltron(); const v = a.voltron; v.introT = 0; v.scale = v.targetScale; a.bossBark = null; v.attackCD = 50;
    out.boss = differ(grab(), alone, [0, 28, 256, 190]);
    // Low fire, also far to both sides: it always hurt him, when he still stood right on the gun
    v.attackCD = 1e9; out.low = [];
    for (const x of [40, 128, 216]) {
        const hp = v.hp;
        p.aimX = x; p.aimY = 150; a.bullets.length = 0;
        key('x', true); step(a, 40); key('x', false);
        out.low.push(hp - v.hp);
    }
    p.aimX = 150; p.aimY = 110; key('x', true);
    out.flashes = flashes(() => { a.voltron = null; return () => { a.voltron = v; }; }, [60, 45, 196, 150],
        () => { p.heat = 0; p.overheated = false; v.hp = v.maxHp; step(a, 1); });
    key('x', false);
    return out;
});
check('a walking monitor is a whole figure, not a thin grey card', rig.body.w >= rig.body.h * 0.75 && rig.body.full < 0.85 && rig.body.grey < 0.2, JSON.stringify(rig.body));
check('and stands on the floor', Math.abs(rig.body.bottom - rig.floor) <= 2, `feet at y ${rig.body.bottom}, floor at ${rig.floor}`);
check('a hit lights up the figure, not a box', rig.lit.n > 150 && rig.lit.full < 0.85, JSON.stringify(rig.lit));
check('the hall is sharp', rig.sharp >= 100, `${rig.sharp} hard edges on the right side`);
check('the gun is one piece from the muzzle flash to Clippy', rig.gun.joined >= 36, `${rig.gun.joined} of 40 px, flash at ${rig.gun.flash}`);
check('CRTRON stands in full view behind the sandbags', rig.boss.h >= 95 && rig.boss.w >= 90 && rig.boss.y < 70 && rig.boss.n > 4500, JSON.stringify(rig.boss));
check('and is no harder to hit than before', Math.min(...rig.low) >= 8, `${rig.low} hits with ten shots to the left, middle and right`);
check('held fire lights him up without flashing', rig.flashes <= 2, `${rig.flashes} flashes in two seconds`);

// ---- the brawls
const brawl = await page.evaluate(async () => {
    const out = {};
    const street = async (n, at = 0) => {
        const b = await enter(n, 'beatPlay');
        b._meleeIntroBark = 0; b._meleeIntroShown = true; b._meleeBarkT = 0;
        b.enemies.length = 0; b.waveSpawned = false; b.pickups.length = 0;
        for (const c of b.data.waveChokepoints || []) c._fired = true;
        b.scroll = at; b.player.x = at + 90; b.player.y = 140; b.player.facing = 1;
        return b;
    };
    const away = (b, f) => { const x = b.player.x; b.player.x = -500; const d = f(); b.player.x = x; return d; };
    // Clippy against the dark crater, standing and punching
    let b = await street(22), p = b.player;
    const nobody = away(b, grab), still = grab();
    out.hero = differ(still, nobody, [60, 110, 190, 212]);
    key('x', true); step(b, 1); key('x', false); step(b, 1);
    for (let i = 0; i < 6; i++) window.__game.render();        // into the middle of the blow
    const body = [out.hero.x, out.hero.y, out.hero.x + out.hero.w, out.hero.y + out.hero.h];
    out.moved = +(differ(grab(), still, body).n / out.hero.n).toFixed(2);
    // Indoors: no drawn line across the windows, no post in the room
    b = await street(7); p = b.player;
    const room = away(b, grab), row = (y) => { let s = 0; for (let x = 0; x < 256; x++) { const i = (y * 256 + x) * 4; s += room[i] + room[i + 1] + room[i + 2]; } return s; };
    out.line = +((row(99) + row(100)) / (row(97) + row(102))).toFixed(2);
    // The last of them is punched; two thirds of a second later he has to be lying there
    b._spawnEnemy({ type: 'scavenger', x: p.x + 17, depth: 0.4 });
    const foe = b.enemies[0];
    foe.y = p.y; foe.hp = 1; foe.speed = 0; foe.attackCD = 999;
    b.waveIdx = b.data.waves.length - 1; b.waveSpawned = true;
    out.stood = away(b, () => differ(grab(), room, [60, 60, 230, 212]));
    key('x', true); step(b, 2); key('x', false);
    out.cleared = b.phase;
    for (let i = 0; i < 40; i++) { step(b, 1); window.__game.render(); }
    b._meleeGunPickup = null; b._meleeFloater = null; b._meleeImpacts = [];
    out.fell = away(b, () => { const with_ = grab(); b.enemies.length = 0; return differ(with_, grab(), [40, 60, 256, 212]); });
    // The wreck at the front of the burning street hides the legs of whoever walks behind it
    b = await street(20); p = b.player;
    b._spawnEnemy({ type: 'scavenger', x: 60, depth: 0.5 });
    b.enemies[0].y = 160; p.x = -500;
    const behind = grab(); b.enemies.length = 0;
    out.car = differ(behind, grab(), [20, 100, 140, 224]);
    // A helicopter coming down blows up once per tick, not once per picture: paused, it hung there exploding
    const { particles } = await import('/src/particles.js'), explode = particles.explosion;
    let blasts = 0;
    particles.explosion = function (...a) { blasts++; return explode.apply(this, a); };
    b = await street(20);
    b._spawnEnemy({ type: 'helicopter', x: 150, depth: 0.5 }); b._fell(b.enemies[0], 1);
    out.paused = 0; blasts = 0;
    for (let i = 0; i < 30; i++) { step(b, 1); const n = blasts; for (let k = 0; k < 10; k++) window.__game.render(); out.paused += blasts - n; }
    out.blasts = blasts - out.paused; particles.explosion = explode;
    // Held fire on a soldier in the street, held punches on the mech in the crater
    out.flashes = {};
    for (const [n, name, spec, gap] of [[20, 'soldier', { type: 'scavenger' }, 70], [22, 'mech', { type: 'brawler', isMechaPhase1: true }, 0]]) {
        b = await street(n); p = b.player;
        b._spawnEnemy({ ...spec, x: p.x + gap, depth: 0.5 });
        const q = b.enemies[0]; q.y = p.y + (gap ? p.h - q.h : (p.h - q.h) / 2);
        const [x, y] = [q.x, q.y], hp = q.hp = q.maxHp = 1e6;
        out.flashes[name] = flashes(() => { b.enemies.length = 0; return () => b.enemies.push(q); }, [40, 40, 250, 200], (t) => {
            Object.assign(q, { x, y, vx: 0, vy: 0, attackCD: 60, _patternCD: 80 }); p.x = 90; p.y = 140; p.facing = 1; b.enemyBullets.length = 0;
            if (gap ? t === 0 : t % 13 === 0) key('x', true);
            step(b, 1); if (!gap) key('x', false);
        });
        key('x', false);
        out.flashes[`${name} hits`] = hp - q.hp;
    }
    // Punched from the left, the red light is on the left edge, and the other way round
    out.edge = {};
    for (const [side, d] of [['left', -20], ['right', 20]]) {
        b = await street(7); p = b.player; p.x = 110; p.iframes = 0; b._lastHitAngle = undefined;
        b._spawnEnemy({ type: 'scavenger', x: p.x + d, depth: 0.5 }); b.enemies[0].y = p.y;
        for (let i = 0; i < 300 && !(b._damageIndicatorT > 0); i++) step(b, 1);
        const lit = grab(); b._damageIndicatorT = 0; const dark = grab();
        out.edge[side] = [differ(lit, dark, [0, 40, 24, 200]).n, differ(lit, dark, [232, 40, 256, 200]).n];
    }
    // Pictures that never arrive must not stop a fight. The mech's own three did
    const { sprites } = await import('/src/sprites.js'), fetch = sprites._fetch;
    const lost = ['boss_mecha_gates_1', 'boss_mecha_gates_2', 'r729_pilot_fire'];
    await sprites.load(lost);
    const kept = lost.map((k) => sprites.images.get(k));
    sprites._fetch = () => Promise.resolve(false);
    out.lost = [];
    for (const gone of [...lost.map((k) => [k]), lost]) {
        for (const k of gone) { sprites.images.delete(k); sprites._silhouettes.delete(`${k}::#ffffff`); }
        try {
            b = await street(22);
            for (const w of b.data.waves.keys()) {
                if (!b.data.waves[w].spawns.some((q) => q.isBoss)) continue;
                b.enemies.length = 0; b.waveIdx = w; b._spawnWave(w); out.met = (out.met || 0) + b.enemies.length;
                for (const q of b.enemies) q.x = b.scroll + 190;
                for (let i = 0; i < 90; i++) { b.player.hp = b.player.maxHp; for (const q of b.enemies) if (i % 9 === 0) q.hitFlash = 6; step(b, 1); window.__game.render(); }
                for (const q of b.enemies) if (q.alive) b._fell(q, 1);
                for (let i = 0; i < 30; i++) { step(b, 1); window.__game.render(); }
            }
        } catch (e) { out.lost.push(`${gone.join(' + ')}: ${e.message}`); }
        lost.forEach((k, i) => sprites.images.set(k, kept[i]));
    }
    sprites._fetch = fetch;
    return out;
});
check('Clippy stands out from the street, solid and 40 px tall', brawl.hero.h >= 36 && brawl.hero.h <= 44 && brawl.hero.by >= 38, JSON.stringify(brawl.hero));
check('a punch is a pose of his whole body', brawl.moved >= 0.35, `${Math.round(brawl.moved * 100)}% of him moved`);
check('no drawn line crosses the boardroom', brawl.line > 0.85, `rows 99 and 100 have ${brawl.line} of their neighbours' light`);
check('the last enemy is seen lying on the floor before the text', brawl.cleared === 'clear' && brawl.stood.h > 40 && brawl.fell.n > 200 && brawl.fell.h <= 24 && brawl.fell.w >= 40, `standing ${brawl.stood.w}x${brawl.stood.h}, then ${brawl.fell.w}x${brawl.fell.h}`);
check('the burning car stands in front of the fighters', brawl.car.n > 200 && brawl.car.bottom < 190, `lowest visible pixel of a man standing at y 200: ${brawl.car.bottom}`);
check('a helicopter blows up as it comes down, but not while the game is paused', brawl.blasts > 0 && brawl.paused === 0, `${brawl.blasts} explosions in its fall, ${brawl.paused} in the pictures of a pause`);
check('nobody flashes while he is shot at or punched', brawl.flashes['soldier hits'] > 10 && brawl.flashes['mech hits'] > 3 && brawl.flashes.soldier <= 6 && brawl.flashes.mech <= 6, `in two seconds: soldier ${brawl.flashes.soldier}, mech ${brawl.flashes.mech} flashes`);
check('the red light is on the side the punch came from', brawl.edge.left[0] > 200 && brawl.edge.left[1] < 20 && brawl.edge.right[1] > 200 && brawl.edge.right[0] < 20, `pixels lit at the left and right edge: from the left ${brawl.edge.left}, from the right ${brawl.edge.right}`);
check('the fight goes on when a picture of the mech or its pilot never arrives', brawl.met >= 4 && !brawl.lost.length, brawl.lost.join('; ') || `${brawl.met} fights with a boss`);
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
process.exit(fails.length ? 1 : 0);
