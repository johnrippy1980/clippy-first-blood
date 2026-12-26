// R729: the art of the corridor stages (6, 9, 19) and the first-person stages (16, 23).
//  - Clippy from behind was a beige man squeezed to a new width in every frame
//  - a web of drawn lines, lamps and a door lay over the painted rooms
//  - the runners came down through the air, on legs that never moved
//  - ammo, medkits, keys and barrels were flat squares as tall as a wall
//  - every shot swapped the gun for another, see-through one
//  - signs were mirror-written or cut in half, doors bulged like in a fish-eye
//  - after each hit a red ball hung in the middle of the picture
//
// Everything is read off the real canvas: its pixels, or what was painted on it
// and where. The engines are stepped by hand, so a slow machine changes nothing.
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
// Note down every string the canvas font is asked to draw, and where.
await page.route('**/src/pixelfont.js', async (route) => {
    const res = await route.fetch();
    const body = (await res.text()).replace(/(export function drawText(?:Outlined)?\(ctx, s, x, y, [^)]*align = 'left'\) \{)/g,
        "$1\n    if (ctx.canvas.id === 'screen') window.__said?.push({ s: String(s).toUpperCase(), x, y, scale });");
    await route.fulfill({ response: res, body });
});
await page.goto('http://localhost:8765/?art=lazy', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__game && window.__game.scene === 'title', null, { timeout: 40000 });
await page.evaluate(async () => {
    const { input } = await import('/src/input.js');
    const { sprites } = await import('/src/sprites.js');
    const { stageArt } = await import('/src/art.js');
    const g = window.__game, ctx = g.ctx;
    window.input = input;
    g.isShellModalOpen = () => true;                 // hold the real loop still
    await sprites.load([6, 9, 19, 16, 23].flatMap((n) => stageArt(n)));
    window.room = (n, segment = 0) => {
        g._startStage(n); g.transition = 0; g.transitionTarget = null; g.scene = 'fpsPlay'; input.releaseAll();
        const a = g._fpsArena;
        a.segment = segment; a.phase = 'fight'; a._loadSegment(segment);
        return a;
    };
    window.floor = (n, x, y, angle) => {
        g._startStage(n); g.transition = 0; g.transitionTarget = null; g.scene = 'doomPlay'; input.releaseAll();
        const d = g._doomEngine;
        d._introT = 0; d.t = 700; d.entities.length = 0; d._bossIntroFired = true;
        Object.assign(d.player, { x, y, angle });
        return d;
    };
    window.step = (e, n = 1) => { for (let i = 0; i < n; i++) { e.update(); input.endFrame(); } };
    // One frame, and every picture painted in it: file, place and size on screen, mirrored or not
    window.painted = () => {
        const list = [], draw = ctx.drawImage, line = ctx.stroke;
        list.strokes = 0;
        ctx.drawImage = function (img, ...r) {
            const m = this.getTransform(), [x, y, w = img.width, h = img.height] = r.length > 4 ? r.slice(4) : r;
            const c = [[x, y], [x + w, y + h]].map(([a, b]) => [m.a * a + m.c * b + m.e, m.b * a + m.d * b + m.f]);
            list.push({ file: (img.src || '').split('/').slice(-2).join('/').split('?')[0], x: Math.min(c[0][0], c[1][0]), y: Math.min(c[0][1], c[1][1]),
                w: Math.abs(c[1][0] - c[0][0]), h: Math.abs(c[1][1] - c[0][1]), natural: [img.width, img.height], flip: m.a < 0, from: r.length > 4 ? r[0] : 0, img });
            return draw.call(this, img, ...r);
        };
        ctx.stroke = function (...r) { list.strokes++; return line.call(this, ...r); };
        g.render();
        delete ctx.drawImage; delete ctx.stroke;
        return list;
    };
    window.pixels = (x = 0, y = 0, w = 256, h = 224) => ctx.getImageData(x, y, w, h).data;
    window.said = () => { window.__said = []; g.render(); const t = window.__said; window.__said = null; return t; };
});

// ---- Clippy from behind
const hero = await page.evaluate(() => {
    const out = {}, him = () => painted().find((p) => /clippy_/.test(p.file));
    const a = room(6, 0), p = a.player;
    a.turrets.length = 0; a.turrets.push({ originX: 36, t: 0.45, w: 28, h: 22, hp: 99, alive: true, fireT: -9999, hitFlash: 0 });
    const note = (k) => { const s = him(); out[k] = s && { file: s.file, size: [Math.round(s.w), Math.round(s.h)], true: s.w === s.natural[0] && s.h === s.natural[1], feet: Math.round(s.y + s.h), mid: Math.round(s.x + s.w / 2 - p.x - p.w / 2) }; };
    step(a, 2); note('stands');
    p._moving = true;
    for (let i = 0; i < 4; i++) { p.runFrame = i; note('runs' + i); }
    p._moving = false;
    p.x = 60; a._damagePlayer(1); note('hit');
    p.iframes = 0; p.rageUsedThisStage = true; a._damagePlayer(99);
    step(a, 3); p.iframes = 1;                        // the next life blinks: this is a frame without him
    const down = painted().filter((s) => /clippy_/.test(s.file)).find((s) => s.x + s.w / 2 < 90);
    out.lies = down && [Math.round(down.w), Math.round(down.h), Math.round(down.y + down.h)];
    return out;
});
const poses = Object.entries(hero).filter(([k]) => k !== 'lies');
check('from behind he is painted at his own size, never stretched', poses.every(([, s]) => s?.true), poses.map(([k, s]) => `${k} ${s?.size}`).join(', '));
check('as tall as in the platform stages, feet on the ground in every step', hero.stands?.size[1] === 40 && poses.every(([, s]) => s && Math.abs(s.feet - 196) <= 2 && Math.abs(s.mid) <= 1), JSON.stringify(hero.stands));
check('a hit and a lost life have pictures of their own', hero.hit && hero.hit.file !== hero.stands.file && hero.lies && hero.lies[0] > hero.lies[1] && Math.abs(hero.lies[2] - 196) <= 2, `${hero.hit?.file}, body ${hero.lies}`);

// ---- the rooms and who runs through them
const halls = await page.evaluate(() => {
    const out = {};
    for (const n of [6, 9, 19]) {
        const o = out[n] = { strokes: 0, rooms: new Set() };
        for (const s of [0, 1, 2]) { const a = room(n, s); step(a, 5); const p = painted(); o.strokes += p.strokes; o.rooms.add([...pixels(100, 60, 56, 40)].reduce((h, v) => (h * 31 + v) | 0, 7)); }
        o.rooms = o.rooms.size;
        // Follow the first runner from the far door to the rail, shooting at him once he is halfway
        const a = room(n, 1), man = a.grunts[0], way = [];
        a.grunts.length = 1;
        for (let t = 0; t < 232; t++) { step(a); const s = painted().find((p) => /grunt|runner/.test(p.file)); if (s) way.push({ feet: s.y + s.h, flip: s.flip }); }
        o.start = Math.round(way[0]?.feet); o.end = Math.round(way.at(-1)?.feet); o.steps = way.filter((w, i) => i && w.flip !== way[i - 1].flip).length;
        // Where is a shot in the picture in the tick before it hits him?
        const b = room(n, 1), p = b.player, he = b.grunts[0];
        b.grunts.length = 1; o.met = [];
        for (let t = 0; t < 200 && o.met.length < 2; t++) {
            p.x = 128 + (he.originX - 128) * Math.min(1, (he.runT + 14) / 240) - p.w / 2; p.iframes = 9;
            if (t > 50 && t % 8 === 0) b._fire(p);
            const was = he.hp, seen = painted(), man = seen.find((s) => /grunt|runner/.test(s.file));
            step(b);
            if (he.hp < was && man) {
                const near = seen.filter((s) => /proj_bullet/.test(s.file)).map((s) => s.y + s.h / 2 - (man.y + man.h)).sort((x, y) => Math.abs(x + 12) - Math.abs(y + 12))[0];
                o.met.push(near === undefined ? null : Math.round(near));
            }
        }
    }
    return out;
});
// The painted floors of these rooms begin between rows 100 and 107.
for (const [n, o] of Object.entries(halls)) {
    check(`stage ${n}: nothing is drawn over the paintings, and the rooms differ`, o.strokes === 0 && o.rooms === 3, `${o.strokes} lines in three rooms`);
    check(`stage ${n}: a runner comes along the painted floor, step by step`, o.start >= 98 && o.start <= 112 && o.end >= 188 && o.end <= 198 && o.steps >= 20, `feet from row ${o.start} to ${o.end}, ${o.steps} steps`);
    check(`stage ${n}: shots hit him where he is seen`, o.met.length === 2 && o.met.every((d) => d !== null && d > -34 && d < 4), `${o.met} px from his feet`);
}

const lift = await page.evaluate(() => {
    step(room(6, 2), 2); window.__game.render();
    const px = pixels(119, 54, 18, 34); let dark = 0;
    for (let i = 0; i < px.length; i += 4) dark += Math.max(px[i], px[i + 1], px[i + 2]) < 45;
    return dark / (18 * 34);
});
check('stage 6: nobody sits in the lift, where the shots fly', lift < 0.1, `${Math.round(lift * 100)}% of its inside is dark`);

const hint = await page.evaluate(() => {
    const a = room(6, 2), told = () => said().some((t) => /LASER/.test(t.s));
    a.turrets.forEach((t) => { t.fireT = -9999; });
    step(a, 3); const fighting = told();
    a.turrets.forEach((t) => { t.alive = false; });
    step(a, 3); return { fighting, cleared: told() };
});
check('the laser hint is there in the fight and gone once the room is cleared', hint.fighting && !hint.cleared, JSON.stringify(hint));

const boss = await page.evaluate(async () => {
    const { particles } = await import('/src/particles.js');
    const a = room(19, 3); a.phase = 'boss'; a._bossNameplateT = 0; step(a, 3);
    const him = painted().find((p) => /spindler/i.test(p.file) && !/intro/.test(p.file)), out = { h: Math.round(him?.h), true: him && him.h === him.natural[1] };
    window.__game.camera.shakeScale = 0;              // the option, so a shaking picture does not count as life
    a.shields.forEach((s) => { s.alive = false; }); a.core.hp = 1;
    a.bullets.push({ x: 128, y: a.core.y, vx: 0, vy: -1, life: 30, _pIdx: 0 }); step(a, 3); a._hitStopFrames = a._slowMoFrames = 0;
    // The fight is won. The screen darkens later, so only a blast that goes on makes anything brighter.
    // (Beside him water drips from the pipes, so only the middle counts.)
    const look = () => { window.__game.render(); return [...pixels(90, 40, 76, 100)]; };
    const both = (n) => { for (let i = 0; i < n; i++) { step(a); particles.update(); } };
    both(3); const one = look(); both(7); const two = look();
    out.moves = one.filter((v, i) => two[i] - v > 24).length;
    return out;
});
check('Dr. Spindler stands in his lab at full height', boss.h >= 88 && boss.true, `${boss.h} px tall`);
check('and going down he does not freeze', boss.moves > 200, `${boss.moves} values get brighter in 7 ticks`);

// ---- first person: things on the floor
const things = await page.evaluate(() => {
    const g = window.__game, out = {};
    // [name, thing, least and most height as a part of the wall's]
    for (const [name, e, lo, hi] of [['medkit', { kind: 'health' }, 0.3, 0.5], ['ammo', { kind: 'ammo', weapon: 'mg' }, 0.3, 0.5], ['red key', { kind: 'key', color: 'red' }, 0.3, 0.5],
        ['shotgun', { kind: 'weapon', weapon: 'shotgun' }, 0.18, 0.4], ['BFG', { kind: 'weapon', weapon: 'bfg' }, 0.18, 0.4], ['barrel', { kind: 'barrel' }, 0.55, 0.8]]) {
        const d = floor(16, 20.5, 30.5, 0);
        g.render(); const bare = pixels(0, 0, 256, 120 + 40).slice();
        d.entities.push({ alive: true, x: 22.5, y: 30.15, ...e });
        g.render(); const now = pixels(0, 0, 256, 160);
        let top = 999, bottom = -1; const colours = new Set();
        for (let i = 0; i < now.length; i += 4) if (now[i] !== bare[i] || now[i + 1] !== bare[i + 1] || now[i + 2] !== bare[i + 2]) {
            const x = (i / 4) % 256, y = (i / 4 / 256) | 0;
            if (x > 200 && y < 60) continue;          // the radar
            top = Math.min(top, y); bottom = Math.max(bottom, y); colours.add(now[i] << 16 | now[i + 1] << 8 | now[i + 2]);
        }
        const wall = 184 / 2, h = bottom - top + 1;   // two tiles away
        out[name] = { ok: h / wall >= lo && h / wall <= hi && Math.abs(bottom - (184 + wall) / 2) <= 3 && colours.size >= 40, share: +(h / wall).toFixed(2), bottom, colours: colours.size };
    }
    return out;
});
check('things in first person are paintings that stand on the floor', Object.values(things).every((t) => t.ok), Object.entries(things).map(([k, t]) => `${k} ${t.share} of the wall, ${t.colours} colours`).join('; '));

const bang = await page.evaluate(() => {
    const g = window.__game, d = floor(16, 20.5, 30.5, 0);
    const fire = () => { const px = pixels(92, 40, 72, 110); let n = 0; for (let i = 0; i < px.length; i += 4) n += px[i] > 190 && px[i + 1] > 70 && px[i + 1] < px[i] - 20 && px[i + 2] < px[i + 1] - 30; return n; };
    g.render(); const before = fire();
    d.entities.push({ alive: true, kind: 'barrel', x: 23, y: 30.5, hp: 1 });
    d.bullets.push({ x: 22.4, y: 30.5, vx: 0.1, vy: 0, life: 9, dmg: 1 });
    step(d, 9);
    for (let i = 0; i < 12; i++) g.render();          // the flash over the whole picture fades with every frame
    const burning = fire();
    step(d, 30); g.render();
    return { before, burning, after: fire() };
});
check('a barrel goes up in a ball of fire that burns out', bang.burning > bang.before + 400 && bang.after < bang.before + 40, JSON.stringify(bang));

// ---- first person: Dr. Spindler shoots and falls as himself
const doctor = await page.evaluate(() => {
    const d = floor(23, 30.6, 8.5, 0), him = () => painted().filter((p) => /uzis/.test(p.file)).at(-1);
    const data = (img) => { const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const x = c.getContext('2d'); x.drawImage(img, 0, 0); return x.getImageData(0, 0, c.width, c.height).data; };
    // the olive green of the goggles that another man wore (in pixels one can see)
    const green = (px) => { let n = 0; for (let i = 0; i < px.length; i += 4) n += px[i + 3] > 100 && px[i + 1] > 60 && px[i + 2] < px[i + 1] * 0.5 && px[i] < px[i + 1] * 1.1; return n; };
    const boss = { alive: true, kind: 'boss', x: 27.6, y: 8.5, hp: 50, maxHp: 50 };
    d.entities.push(boss); d.player.angle = Math.PI;
    const calm = data(him().img); boss._attackArtT = 10; const shoots = data(him().img); boss._attackArtT = 0;
    let body = 0, same = 0;
    if (shoots.length === calm.length) for (let i = 0; i < calm.length; i += 4) if (calm[i + 3] > 200) { body++; same += Math.abs(calm[i] - shoots[i]) + Math.abs(calm[i + 1] - shoots[i + 1]) + Math.abs(calm[i + 2] - shoots[i + 2]) < 40; }
    d._killEnemy(boss); d.entities.length = 0;
    const falls = new Map(); for (let i = 0; i < 40; i++) { const p = him(); if (p) falls.set(p.file, green(data(p.img))); d.t++; }
    return { alive: green(calm), same: +(same / Math.max(1, body)).toFixed(2), falls: Object.fromEntries(falls) };
});
check('Dr. Spindler shoots and falls as the man he is', doctor.alive === 0 && doctor.same > 0.9 && Object.keys(doctor.falls).length === 4 && Object.values(doctor.falls).every((n) => n === 0), JSON.stringify(doctor));

// ---- first person: the guns
const guns = await page.evaluate(() => {
    const out = {}, d = floor(23, 1.5, 24.5, -Math.PI / 2), names = ['mg', 'shotgun', 'chainsaw', 'bfg'];
    const put = (img) => { const c = document.createElement('canvas'); c.width = 160; c.height = 100; const x = c.getContext('2d'); x.drawImage(img, 80 - (img.width >> 1), 100 - img.height); return x.getImageData(0, 0, 160, 100).data; };
    names.forEach((name, i) => {
        d.player.weaponIdx = i;
        const [rest, fire] = [0, 11].map((m) => { d.player.muzzleFlash = m; return painted().filter((p) => p.file.includes(`doom_weapon_${name}`)).at(-1); });
        const a = put(rest.img), b = put(fire.img);
        let gun = 0, same = 0, holes = 0;
        for (let k = 0; k < a.length; k += 4) if (a[k + 3] > 200) { gun++; same += Math.abs(a[k] - b[k]) + Math.abs(a[k + 1] - b[k + 1]) + Math.abs(a[k + 2] - b[k + 2]) < 40 && b[k + 3] > 200; holes += b[k + 3] < 120; }
        out[name] = { same: +(same / gun).toFixed(2), holes, true: rest.w === rest.natural[0] && rest.h === rest.natural[1] };
    });
    return out;
});
check('a gun is the same gun at rest and when fired, without holes', Object.values(guns).every((w) => w.same > 0.9 && w.holes < 40 && w.true), Object.entries(guns).map(([k, w]) => `${k} ${Math.round(w.same * 100)}% the same, ${w.holes} holes`).join('; '));

// ---- first person: walls
const walls = await page.evaluate(() => {
    const out = { signs: 0, wrong: 0, bulge: 0 };
    const d = floor(16, 5.5, 9.5, 0);
    // A closed door seen head-on: its upper edge is one straight line
    const top = painted().filter((p) => /doom_wall_2\.png/.test(p.file)).map((p) => p.y);
    out.door = top.length; out.bulge = Math.max(...top) - Math.min(...top);
    // Pictures with writing or one object, looked at from the next tile: they run from left to right, once
    for (let y = 1; y < d.mapH - 1; y++) for (let x = 1; x < d.mapW - 1; x++) for (const [dx, dy, a] of [[-1, 0, 0], [1, 0, Math.PI], [0, -1, Math.PI / 2], [0, 1, -Math.PI / 2]]) {
        if (d.map[y][x] !== 1 || d.map[y + dy]?.[x + dx]) continue;
        Object.assign(d.player, { x: x + 0.5 + dx * 1.6, y: y + 0.5 + dy * 1.6, angle: a });
        const cols = []; const c = window.__game.ctx, draw = c.drawImage;
        c.drawImage = function (img, ...r) { if (r[2] === 1 && r[4] > 90 && r[4] < 166) cols.push([(img.src || '').match(/doom_wall_(\d+)/)?.[1], r[0]]); };
        d._raycast(); delete c.drawImage;
        if (!['1', '5', '6', '7', '8', '10', '11', '12', '14'].includes(cols[38]?.[0])) continue;
        out.signs++;
        const run = cols.map((k) => k[1]);
        if (run.some((v, i) => i && v < run[i - 1])) out.wrong++;
        if (out.signs >= 160) return out;
    }
    return out;
});
check('doors are straight and every sign reads from left to right, whole', walls.door > 60 && walls.bulge <= 1 && walls.signs >= 100 && walls.wrong === 0, `door edge ${walls.bulge.toFixed(1)} px off over ${walls.door} columns, ${walls.wrong} of ${walls.signs} pictures wrong`);

// ---- first person: status bar
const bar = await page.evaluate(() => {
    const d = floor(16, 20.5, 30.5, 0), marks = [];
    d.player.score = 12450; d._hudScore = 12450;
    const low = said().filter((t) => t.y + 7 * (t.scale || 1) > 224).map((t) => t.s);
    // How much of the face is no longer the fresh one, from 6 hearts to the last.
    let fresh;
    for (let hp = 6; hp > 0; hp--) {
        d.player.hp = hp; d.t = 0; window.__game.render();
        const px = pixels(106, 187, 44, 28);
        fresh ||= px;
        let n = 0;
        for (let i = 0; i < px.length; i += 4) n += Math.max(Math.abs(px[i] - fresh[i]), Math.abs(px[i + 1] - fresh[i + 1]), Math.abs(px[i + 2] - fresh[i + 2])) > 60;
        marks.push(n);
    }
    return { low, marks };
});
check('no line of the status bar is cut off', !bar.low.length, bar.low.join(', ') || 'ok');
check('the face only ever gets worse', bar.marks.every((v, i) => !i || v >= bar.marks[i - 1]) && bar.marks[1] >= 8 && bar.marks[5] >= bar.marks[1] * 3, `pixels unlike the fresh face at 6 to 1 hearts: ${bar.marks}`);

// ---- the mark after a hit
const mark = await page.evaluate(() => {
    const out = {}, g = window.__game;
    const reds = (a, b, box) => { let n = 0; for (let y = box[1]; y < box[3]; y++) for (let x = box[0]; x < box[2]; x++) { const i = (y * 256 + x) * 4; n += b[i] - a[i] > 14; } return n; };
    // Hit from straight ahead; look when the short red flash of the whole view is over
    // (on a touch screen, where no hint about the keys comes up)
    input.activeDevice = 'touch';
    const d = floor(16, 20.5, 30.5, 0);
    g.render(); let one = pixels().slice();
    d.bullets.push({ x: 20.7, y: 30.5, vx: -0.05, vy: 0, life: 9, fromEnemy: true, dmg: 1 });
    step(d, 14); d.player.hp = 6; g.render(); let two = pixels();
    out['first person'] = { hit: d.player.iframes > 0, edge: reds(one, two, [96, 0, 160, 12]), middle: reds(one, two, [50, 44, 200, 150]) };
    const a = room(6, 0), p = a.player; a.turrets.forEach((t) => { t.fireT = -9999; });
    step(a, 2); g.render(); one = pixels().slice();
    a.enemyBullets.push({ x: p.x + 12, y: p.y - 4, vx: 0, vy: 2, life: 20 });
    step(a, 6); g.render(); two = pixels();
    out.corridor = { hit: p.iframes > 0, edge: reds(one, two, [96, 16, 160, 26]), middle: reds(one, two, [30, 44, 226, 150]) };
    return out;
});
check('a hit lights the edge it came from and leaves the middle clear', Object.values(mark).every((m) => m.hit && m.edge > 60 && m.middle < 40), JSON.stringify(mark));

check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
process.exit(fails.length ? 1 : 0);
