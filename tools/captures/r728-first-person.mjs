// R728: the first-person stages (23 BLOCK 11, campaign 4B, and 16 FLOOR 11).
//  - doors were painted as office posters, and stayed solid walls once opened
//  - no key turned the view, and swapping weapon threw the map over the fight
//  - almost every message was placed inside the player's own head and never shown
//  - a boss under fire never got to shoot back
//
// Real key events. The engine is stepped by hand, so a slow machine cannot
// change a result.
// @probe-timeout 60000
import { chromium } from 'playwright';

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
const fails = [], errors = [], glyphs = [];
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) fails.push(name);
};
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (/missing glyph/.test(m.text())) glyphs.push(m.text()); });
// Note down every string the canvas font is asked to draw, and where.
await page.route('**/src/pixelfont.js', async (route) => {
    const res = await route.fetch();
    const body = (await res.text()).replace(/(export function drawText(?:Outlined)?\(ctx, s, x, y, [^)]*align = 'left'\) \{)/g,
        "$1\n    if (ctx.canvas.id === 'screen') window.__said?.push({ s: String(s).toUpperCase(), x, y, scale, align, a: ctx.globalAlpha });");
    await route.fulfill({ response: res, body });
});
await page.goto('http://localhost:8765/?art=lazy', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__game && window.__game.scene === 'title', null, { timeout: 40000 });
await page.evaluate(async () => {
    const { input } = await import('/src/input.js');
    const { sprites } = await import('/src/sprites.js');
    const { stageArt } = await import('/src/art.js');
    const { textWidth } = await import('/src/pixelfont.js');
    const g = window.__game, screen = document.getElementById('screen');
    window.input = input;
    await sprites.load([...stageArt(16), ...stageArt(23)]);
    g.isShellModalOpen = () => true;                 // hold the real loop still
    const CODE = { Shift: 'ShiftLeft' };
    window.key = (k, down) => screen.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup',
        { key: k, code: CODE[k] || (k.length === 1 ? 'Key' + k.toUpperCase() : k), bubbles: true, cancelable: true }));
    // A stage with the intro spin over. `quiet` leaves only the walls.
    window.stage = (n, quiet = true) => {
        g._startStage(n); g.transition = 0; g.transitionTarget = null; g.scene = 'doomPlay';
        input.releaseAll(); input.pointerLocked = false; input.activeDevice = 'keyboard';
        const d = g._doomEngine;
        d._introT = 0; d.t = 600;
        if (quiet) { d.entities.length = 0; d._bossIntroFired = true; }
        return d;
    };
    window.stand = (d, x, y, angle) => { d.player.x = x; d.player.y = y; d.player.angle = angle; };
    // How far the middle of the picture sees
    window.sees = (d) => { d._raycast(); return +d.zbuffer[128].toFixed(2); };
    window.step = (n, each) => { const d = g._doomEngine; for (let i = 0; i < n; i++) { if (each?.(i) === false) return i; d.update(); input.endFrame(); } return n; };
    window.tap = (k) => { key(k, true); step(1); key(k, false); };
    window.said = () => { window.__said = []; g.render(); const t = window.__said; window.__said = null; return t; };
    window.shown = (t) => { const w = textWidth(t.s, t.scale); const l = t.align === 'center' ? t.x - w / 2 : t.align === 'right' ? t.x - w : t.x; return t.a > 0.2 && l >= 0 && l + w <= 256 && t.y >= 0 && t.y < 178; };
});

// ---- doors
const doors = await page.evaluate(() => {
    const rows = [];
    // [stage, x, y, angle, key]: standing in front of a door, facing it
    for (const [n, x, y, a, need] of [[16, 5.5, 9.5, 0, null], [23, 22.5, 6.5, 0, 'red'], [16, 19.5, 7.5, -Math.PI / 2, 'red']]) {
        const d = stage(n);
        stand(d, x, y, a);
        const shut = sees(d);
        if (need) d.keys.add(need);
        // Walk up, press the button, step back to where we were.
        stand(d, x + Math.cos(a) * (shut - 0.4), y + Math.sin(a) * (shut - 0.4), a);
        tap('z');
        stand(d, x, y, a);
        rows.push({ door: `${need || 'plain'} (stage ${n})`, shut, open: sees(d) });
    }
    return rows;
});
for (const r of doors) check(`${r.door}: opening it lets you see through`, r.open >= r.shut + 1, `sees ${r.shut} tiles, then ${r.open}`);

const looks = await page.evaluate(() => {
    const g = window.__game, out = { doors: {}, walls: {}, colours: {} };
    const DOOR = { 10: 'plain', 12: 'red', 13: 'yellow', 14: 'blue' };
    for (const n of [23, 16]) {
        const d = stage(n);
        let face = null;
        const draw = g.ctx.drawImage;
        g.ctx.drawImage = function (img, ...r) { if (r[4] === 128 && r[2] === 1) face = (img.src || '').split('/').pop(); return draw.call(this, img, ...r); };
        for (let y = 1; y < d.mapH - 1; y++) for (let x = 1; x < d.mapW - 1; x++) {
            const id = d.map[y][x];
            if (!id || id === 20) continue;
            const side = [[-1, 0, 0], [1, 0, Math.PI], [0, -1, Math.PI / 2], [0, 1, -Math.PI / 2]].find(([dx, dy]) => !d.map[y + dy][x + dx]);
            if (!side) continue;
            stand(d, x + side[0] + 0.5, y + side[1] + 0.5, side[2]);
            face = 'flat';
            d._raycast();
            const kind = DOOR[id];
            if (kind) {
                (out.doors[kind] ||= new Set()).add(face);
                // The colour is in the lamp over the door since R729 (the whole door was
                // washed in it before), so look at it from a tile and a half away.
                stand(d, x + 2 * side[0] + 0.5, y + 2 * side[1] + 0.5, side[2]);
                d._raycast();
                const [r, gr, b] = g.ctx.getImageData(110, 38, 1, 1).data;
                out.colours[kind] = [r, gr, b];
            } else (out.walls[face] ||= 0, out.walls[face]++);
        }
        delete g.ctx.drawImage;
    }
    for (const k in out.doors) out.doors[k] = [...out.doors[k]];
    return out;
});
const doorFaces = [...new Set(Object.values(looks.doors).flat())];
check('no ordinary wall is painted like a door', doorFaces.every((f) => !looks.walls[f]), `doors use ${doorFaces}; ${doorFaces.map((f) => `${looks.walls[f] || 0} walls use ${f}`).join(', ')}`);
const hue = looks.colours;
check('keyed doors show the colour of their key', hue.red[0] > hue.red[1] * 1.4 && hue.red[0] > hue.red[2] * 1.4
    && hue.blue[2] > hue.blue[0] * 1.4 && hue.yellow[0] > hue.yellow[2] * 1.4 && hue.yellow[1] > hue.yellow[2] * 1.4, JSON.stringify(hue));

const pad = await page.evaluate(() => {
    const d = stage(23);
    d._onBossKill({ x: 28.5, y: 8.5 });
    const [ex, ey] = [d.data.exitAt.x, d.data.exitAt.y];
    stand(d, ex - 1.5, ey + 0.5, 0);
    return { to: 1.5, sees: sees(d) };
});
check('the exit is a light to walk into, not a green block', pad.sees > pad.to + 0.5, JSON.stringify(pad));

const art = await page.evaluate(async () => {
    const { sprites } = await import('/src/sprites.js');
    await sprites.load(['pickup_chainsaw', 'pickup_shotgun']);
    const colours = (ctx, ...area) => { const px = ctx.getImageData(...area).data, seen = new Set(); for (let i = 0; i < px.length; i += 4) if (px[i + 3]) seen.add(px[i] << 16 | px[i + 1] << 8 | px[i + 2]); return seen.size; };
    const d = stage(23);
    stand(d, 4.5, 18.9, -Math.PI / 2);               // the switch behind the first door
    d._raycast();
    const out = { switch: colours(window.__game.ctx, 100, 70, 56, 40) };
    for (const weapon of ['chainsaw', 'shotgun']) {
        const img = d._getSpriteFor({ kind: 'weapon', weapon }), c = document.createElement('canvas');
        c.width = img.width; c.height = img.height;
        c.getContext('2d').drawImage(img, 0, 0);
        out[weapon] = colours(c.getContext('2d'), 0, 0, c.width, c.height);
    }
    return out;
});
check('the switch and the weapons on the floor are pictures, not flat squares', Object.values(art).every((n) => n > 12), `different colours: ${JSON.stringify(art)}`);

// ---- controls
const turn = await page.evaluate(() => {
    const out = {};
    const run = (keys, n, setup) => {
        const d = stage(16);
        stand(d, 20.5, 30.5, 0);
        setup?.(d);
        for (const k of keys) key(k, true);
        step(n);
        for (const k of keys) key(k, false);
        return { a: +(d.player.angle * 180 / Math.PI).toFixed(1), dx: +(d.player.x - 20.5).toFixed(2), dy: +(d.player.y - 30.5).toFixed(2) };
    };
    for (const k of ['ArrowRight', 'ArrowLeft', 'd', 'a']) out[k] = run([k], 20);
    out.walk = run(['ArrowUp'], 20);
    out.tap = run(['ArrowRight'], 5);
    out.quarter = null;
    for (let n = 10; n <= 90 && !out.quarter; n += 5) if (run(['ArrowRight'], n).a >= 90) out.quarter = n;
    out.mouse = run(['ArrowRight'], 5, () => { input.pointerLocked = true; });
    out.shift = run(['Shift', 'ArrowRight'], 5);
    input.pointerLocked = false;
    return out;
});
check('the arrows turn the view', turn.ArrowRight.a > 15 && turn.ArrowLeft.a < -15 && turn.d.a > 15 && turn.a.a < -15, `right ${turn.ArrowRight.a}, left ${turn.ArrowLeft.a} degrees in 20 ticks`);
check('and walk it', turn.walk.dx > 1 && turn.walk.a === 0, `${turn.walk.dx} tiles`);
check('a short tap is fine enough to aim, a hold is quick', turn.tap.a > 0 && turn.tap.a <= 6 && turn.quarter && turn.quarter <= 60, `tap ${turn.tap.a} degrees, quarter turn in ${turn.quarter} ticks`);
check('with mouse look on they sidestep instead', turn.mouse.a === 0 && turn.mouse.dy > 0.1, JSON.stringify(turn.mouse));
check('holding the aim-lock key sidesteps without a mouse', turn.shift.a === 0 && turn.shift.dy > 0.1, JSON.stringify(turn.shift));

const map = await page.evaluate(async () => {
    const { rebindKey, resetKeyBindings } = await import('/src/input.js');
    const out = {};
    let d = stage(16);
    d.player.weapons.shotgun.owned = true; d.player.weapons.shotgun.ammo = 9;
    tap('Tab'); step(14);
    out.swap = [d.player.weaponIdx, !!d._automapOpen];
    tap('b'); step(2);
    out.open = [d.player.weaponIdx, !!d._automapOpen];
    const close = () => said().map((t) => t.s).find((s) => /CLOSE/.test(s)) || '';
    out.closeKey = close();
    input.activeDevice = 'gamepad'; out.closePad = close();
    input.activeDevice = 'touch'; out.closeTouch = close();
    input.activeDevice = 'keyboard';
    rebindKey('shield', 'n'); out.closeRebound = close(); resetKeyBindings();
    tap('b'); step(2);
    out.shut = [d.player.weaponIdx, !!d._automapOpen];
    // The first seconds of the stage, on each device
    out.hint = {};
    for (const dev of ['keyboard', 'gamepad', 'touch']) {
        d = stage(23); d.t = 120; input.activeDevice = dev;
        const t = said().filter((s) => /DOOR|TURN|MAP|CLICK/.test(s.s));
        out.hint[dev] = { text: t.map((s) => s.s).join(' / '), ok: t.length > 0 && t.every(shown) };
    }
    input.activeDevice = 'keyboard';
    return out;
});
check('swapping weapon no longer opens the map', map.swap.join() === '1,false', `weapon ${map.swap[0]}, map ${map.swap[1]}`);
check('the map has its own button', map.open.join() === '1,true' && map.shut.join() === '1,false', JSON.stringify([map.open, map.shut]));
check('and says which one', /^B /.test(map.closeKey) && /^LB /.test(map.closePad) && /^SHIELD /.test(map.closeTouch) && /^N /.test(map.closeRebound),
    [map.closeKey, map.closePad, map.closeTouch, map.closeRebound].join(' | '));
for (const [dev, want] of Object.entries({ keyboard: [/TURN/, /Z .*DOOR/, /B .*MAP/, /CLICK/], gamepad: [/R STICK .*TURN/, /A .*DOOR/, /LB .*MAP/], touch: [/TURN/, /JUMP .*DOOR/, /SHIELD .*MAP/] })) {
    check(`the opening hint is right on ${dev}`, map.hint[dev].ok && want.every((w) => w.test(map.hint[dev].text)), map.hint[dev].text);
}

const start = await page.evaluate(() => {
    const d = stage(23);
    const out = { view: sees(d) };
    // Coming back from a death looks the same way.
    d.player.angle = 2; d.player.hp = 1; d._damagePlayer(5);
    out.again = sees(d);
    return out;
});
check('BLOCK 11 opens on a corridor, not a wall', start.view >= 3 && start.again >= 3, `sees ${start.view} tiles, ${start.again} after a death`);

const ahead = await page.evaluate(() => {
    const out = {}, at = (n, x, y, a) => { const d = stage(n); stand(d, x, y, a); step(1); return said().filter(shown).map((t) => t.s).filter((s) => /OPEN|KEYCARD|SWITCH/.test(s)).join(' '); };
    out.plain = at(16, 6.6, 9.5, 0);
    out.red = at(23, 23.6, 6.5, 0);
    out.wall = at(23, 1.5, 6.5, Math.PI);
    return out;
});
check('facing a door says how to open it', /^Z .*OPEN/.test(ahead.plain) && /RED KEYCARD/.test(ahead.red) && ahead.wall === '', JSON.stringify(ahead));

// ---- messages
const words = await page.evaluate(() => {
    const out = {}, seen = (d) => { let t = []; step(3); t = said().filter(shown).map((x) => x.s); return t.join(' | '); };
    const give = (e) => { const d = stage(16); stand(d, 20.5, 30.5, 0); d.player.hp = 3; d.entities.push({ alive: true, x: 20.5, y: 30.5, ...e }); return seen(d); };
    out['+ RED KEYCARD'] = give({ kind: 'key', color: 'red' });
    out['+2 HP'] = give({ kind: 'health', amount: 2 });
    out['+12 SHOTGUN'] = give({ kind: 'ammo', weapon: 'shotgun', amount: 12 });
    out['GOT SHOTGUN!'] = give({ kind: 'weapon', weapon: 'shotgun' });
    let d = stage(23); stand(d, 23.6, 6.5, 0); key('z', true); step(1); key('z', false); out['NEED RED KEYCARD'] = seen(d);
    d = stage(23); d.keys.add('red'); stand(d, 23.6, 6.5, 0); key('z', true); step(1); key('z', false); out['RED DOOR UNLOCKED'] = seen(d);
    d = stage(23); stand(d, 4.5, 18.3, -Math.PI / 2); key('z', true); step(1); key('z', false); out['SWITCH ACTIVATED'] = seen(d);
    d = stage(23); d.player.hp = 2; d._damagePlayer(1); out['RAGE!!'] = seen(d);
    // Three quick kills in front of us
    d = stage(16); stand(d, 20.5, 30.5, 0);
    for (let i = 0; i < 3; i++) d._killEnemy({ alive: true, kind: 'clone', x: 23.5, y: 30.5 });
    out['COMBO X2!'] = seen(d); out['X3'] = out['COMBO X2!'];
    return out;
});
for (const [text, said] of Object.entries(words)) check(`"${text}" is shown`, said.split(' | ').includes(text), said);

const flash = await page.evaluate(() => {
    const g = window.__game, d = stage(16);
    stand(d, 20.5, 30.5, 0);
    const px = () => { g.render(); const p = g.ctx.getImageData(30, 90, 1, 1).data; return [p[0], p[1], p[2]]; };
    // The weapon picked up in the check before this one still glows for a few
    // frames, more or fewer with the speed of the machine. Let that pass first.
    for (let i = 0; i < 30; i++) g.render();
    const before = px();
    g.triggerScreenFlash(20, '#00ff00', 0.6);
    const during = px();
    for (let i = 0; i < 30; i++) g.render();
    return { before, during, after: px(), left: g._flashFrames };
});
check('pickups and blasts flash the screen', flash.during[1] > flash.before[1] + 40 && flash.during[0] < flash.before[0] - 40 && Math.abs(flash.after[1] - flash.before[1]) < 12 && flash.left === 0, JSON.stringify(flash));

// ---- the bosses
for (const [n, name, x, y] of [[23, 'UZIS', 30.4, 8.5], [16, 'WHEELCHAIR', 24.5, 2.5]]) {
    const r = await page.evaluate(([n, x, y]) => {
        const d = stage(n, false);
        d._bossIntroFired = true;
        d.entities = d.entities.filter((e) => e.kind === 'boss');
        const boss = d.entities[0], p = d.player;
        let bursts = 0;
        const real = d._enemyAttack.bind(d);
        d._enemyAttack = (...r) => { if (r[0] === boss) bursts++; real(...r); };
        key('x', true);
        const t = step(60 * 40, () => { p.hp = p.maxHp; stand(d, x, y, 0); p.angle = Math.atan2(boss.y - y, boss.x - x); return boss.alive; });
        key('x', false);
        return { seconds: +(t / 60).toFixed(1), bursts, dead: !boss.alive };
    }, [n, x, y]);
    check(`SPINDLER (${name}) shoots back while you shoot him`, r.bursts >= 5, `${r.bursts} attacks`);
    check('and the fight lasts', r.dead && r.seconds >= 7 && r.seconds <= 20, `${r.seconds}s of steady fire`);
}

// ---- the status bar with twelve hearts
const bar = await page.evaluate(async () => {
    const { options } = await import('/src/options.js');
    const g = window.__game, out = {};
    for (const difficulty of ['normal', 'easy', 'hard']) {
        options.set('difficulty', difficulty);
        const d = stage(16), rects = [], fill = g.ctx.fillRect;
        g.ctx.fillRect = function (x, y, w, h) { if (['#ff4040', '#400808'].includes(this.fillStyle) && y >= 194 && y < 210 && w > 1) rects.push([x, y, w, h]); return fill.call(this, x, y, w, h); };
        const t = said().find((s) => s.y === 197 && s.x > 40);
        delete g.ctx.fillRect;
        out[difficulty] = { hearts: rects.length, max: d.player.maxHp, right: Math.max(...rects.map((r) => r[0] + r[2])), ammoAt: t?.x };
    }
    options.set('difficulty', 'normal');
    return out;
});
for (const [k, r] of Object.entries(bar)) check(`${k}: hearts do not cover the ammo count`, r.hearts === r.max && r.right <= r.ammoAt, JSON.stringify(r));

const skip = await page.evaluate(async () => {
    const { rebindKey, resetKeyBindings } = await import('/src/input.js');
    rebindKey('shoot', 'j');
    const d = stage(23); d._introT = 60;
    const t = said().map((s) => s.s).find((s) => /SKIP/.test(s));
    resetKeyBindings();
    return t;
});
check('the skip key on the opening shot is the real one', skip === 'PRESS J TO SKIP', skip);
check('every letter drawn exists in the font', !glyphs.length, glyphs.slice(0, 2).join('; '));
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
process.exit(fails.length ? 1 : 0);
