// R728: corners of the special stages the other engine tests do not reach.
//  - clearing a wave repaired a gun that the last monster had just destroyed, so
//    a duo with no lives left never got its game over
//  - CRTRON stopped counting his timers down when he died, so the white flash of
//    the last hit covered him like a box for the whole death scene
//  - CRTRON's blue screen left a fifth of a second to stop it, less than anyone
//    needs to react, and a grenade could never arrive in time
//  - the short freeze on every punch swallowed a jump or a throw pressed in it
//  - the opening speech bubble left the screen as soon as Clippy walked right
//  - fog banks blinked in and out at the edge of a moving street
//
// Real key events. The engine is stepped by hand, so a slow machine cannot
// change a result.
// @probe-timeout 60000
import { chromium } from 'playwright';

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
const fails = [], errors = [];
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) fails.push(name);
};
page.on('pageerror', (e) => errors.push(e.message));
// Note down every string the canvas font is asked to draw.
await page.route('**/src/pixelfont.js', async (route) => {
    const res = await route.fetch();
    const body = (await res.text()).replace(/(export function drawText(?:Outlined)?\(ctx, s, x, y, [^)]*align = 'left'\) \{)/g,
        "$1\n    if (ctx.canvas.id === 'screen') window.__said?.push(String(s).toUpperCase());");
    await route.fulfill({ response: res, body });
});
await page.goto('http://localhost:8765/?art=lazy', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__game && window.__game.scene === 'title', null, { timeout: 40000 });
await page.evaluate(async () => {
    const { input } = await import('/src/input.js');
    const g = window.__game, screen = document.getElementById('screen');
    g.isShellModalOpen = () => true;                 // hold the real loop still
    window.key = (k, down) => screen.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup',
        { key: k, code: k.length === 1 ? 'Key' + k.toUpperCase() : k, bubbles: true, cancelable: true }));
    window.enter = (n, scene, duo = false) => {
        g.coopMode = g.duoMode = duo;
        g._startStage(n); g.transition = 0; g.transitionTarget = null; g.scene = scene;
        input.releaseAll(); input.activeDevice = 'keyboard'; input.pointerLocked = false;
        return g._turretArena || g._beatEmUp || g._doomEngine;
    };
    window.step = (e, n, each) => { for (let i = 0; i < n; i++) { if (each?.(i) === false) return i; e.update(); input.endFrame(); } return n; };
    window.said = () => { window.__said = []; g.render(); const t = window.__said; window.__said = null; return t; };
});

// ---- the mounted gun (25)
const rig = await page.evaluate(() => {
    const g = window.__game, out = {};
    for (const duo of [false, true]) {
        const a = enter(25, 'turretPlay', duo);
        g.sharedLives = a.player.lives = 0;          // R730: alone he has spare lives here too
        a._introT = 0; a.waveBreakT = 0; a.waveIdx = 1; a.waveSpawned = 99; a.monsters.length = 0;
        a._spawnMonster({ speedMul: 1, hpMul: 1 });
        a.monsters[0].t = 0.999; a.player.hp = 1;    // the last of the wave gets through
        step(a, 5);
        out[duo ? 'duo' : 'solo'] = { hp: a.player.hp, next: g.transitionTarget };
    }
    g.coopMode = g.duoMode = false; g.transition = 0; g.transitionTarget = null;
    return out;
});
check('a destroyed gun is not repaired by the wave it lost to', rig.solo.hp === 0 && rig.duo.hp === 0, JSON.stringify(rig));
check('and the game ends, alone or together', rig.solo.next === 'gameOver' && rig.duo.next === 'gameOver');

const blue = await page.evaluate(() => {
    // Hearts lost to one blue screen when the first answer comes `react` ticks in
    const run = (k, react) => {
        const a = enter(25, 'turretPlay');
        a._introT = 0; a.waveIdx = 4; a.waveBreakT = 0; a._voltronSpawned = true; a._spawnVoltron();
        const v = a.voltron;
        v.introT = 0; v.scale = v.targetScale; v.phase = 2; v.attackCD = 9999;
        a.player.aimX = 128; a.player.aimY = 128;
        a._voltronBsodWave();
        step(a, 140, (i) => { if (i === react) key(k, true); if (k === 'v' && i === react + 2) key(k, false); });
        key(k, false);
        return a.player.maxHp - a.player.hp;
    };
    const last = (k) => { let n = -1; while (n < 100 && run(k, n + 1) === 0) n++; return n; };
    return { ignored: run('x', 999), gun: last('x'), grenade: last('v') };
});
check('CRTRON\'s blue screen still hurts someone who ignores it', blue.ignored === 1, `${blue.ignored} heart`);
check('there is time to see it and shoot', blue.gun >= 24, `the trigger can wait ${blue.gun} ticks`);
check('or to throw a grenade', blue.grenade >= 15, `the throw can wait ${blue.grenade} ticks`);

const scene = await page.evaluate(() => {
    const g = window.__game, out = {};
    for (const [how, k, hp] of [['gun', 'x', 1], ['grenade', 'v', 5]]) {
        const a = enter(25, 'turretPlay');
        a._introT = 0; a.waveIdx = 4; a.waveBreakT = 0; a._voltronSpawned = true; a._spawnVoltron();
        const v = a.voltron;
        v.introT = 0; v.scale = v.targetScale; v.phase = 2; v.attackCD = 9999; v.hp = hp;
        a.player.aimX = 128; a.player.aimY = 128;
        a._voltronBsodWave();                             // he dies with his screen charging
        key(k, true); step(a, 60, () => v.hp > 0); key(k, false);
        // Ticks of his death scene on which a flash or a glow is drawn over him
        let ticks = 0, white = 0, glow = 0;
        step(a, 400, () => { if (a.phase !== 'fight') return false; ticks++; white += v.hitFlash > 0 && v.hitFlash % 2 === 0; glow += v._bsodCharge > 0; });
        out[how] = { dead: v.hp <= 0, ticks, white, glow, end: a.phase };
    }
    g.transition = 0; g.transitionTarget = null;
    return out;
});
check('CRTRON\'s death scene is not hidden by the flash of the last hit', Object.values(scene).every((s) => s.dead && s.ticks > 100 && s.white <= 8 && !s.glow && s.end === 'clear'), JSON.stringify(scene));

// ---- the brawls (7, 20, 22)
const presses = await page.evaluate(() => {
    const out = {};
    for (const [name, k, done] of [['jump', 'z', (b) => b.player.airY > 0], ['throw', 'v', (b) => b.player.debrisAmmo < 3]]) {
        out[name] = 0;
        for (let at = 0; at < 42; at++) {
            const b = enter(7, 'beatPlay'), p = b.player;
            b._meleeIntroBark = 0; b._meleeIntroShown = true;
            b.enemies.length = 0; b.waveSpawned = false;
            b._spawnEnemy({ type: 'scavenger', x: p.x + 14, depth: 0.3 });
            const e = b.enemies[0];
            e.y = p.y; e.hp = e.maxHp = 500; e.speed = 0; e.attackEvery = e.attackCD = 1e9;
            let did = false;
            // Punching at a steady pace, with the other button pressed at every possible moment
            step(b, 84, (i) => { did ||= done(b); key('x', i % 14 < 5); if (i === 20 + at) key(k, true); if (i === 24 + at) key(k, false); });
            key('x', false); key(k, false);
            if (!did && !done(b)) out[name]++;
        }
    }
    return out;
});
check('no jump or throw is lost while punching', presses.jump === 0 && presses.throw === 0, `lost ${presses.jump} jumps and ${presses.throw} throws of 42 each`);

const bubble = await page.evaluate(() => {
    const g = window.__game, out = [];
    for (const x of [24, 120, 170, 220]) {
        const b = enter(7, 'beatPlay'), fill = g.ctx.fillRect;
        let box = null;
        b._meleeIntroBark = 0; b.player.x = x;
        g.ctx.fillRect = function (x, y, w, h) { if (h === 22 && this.fillStyle === '#ffffff') box ||= [x, x + w]; return fill.call(this, x, y, w, h); };
        g.render();
        delete g.ctx.fillRect;
        out.push(box);
    }
    return out;
});
check('his opening line can be read wherever he walks', bubble.every((b) => b && b[0] >= 0 && b[1] <= 256), `speech bubble at x ${bubble.map((b) => b?.join('-')).join(', ')}`);

const fog = await page.evaluate(async () => {
    const { AmbientPropManager } = await import('/src/ambient_props.js');
    const ctx = document.createElement('canvas').getContext('2d'), at = [], jumps = [];
    ctx.ellipse = (x) => { at.push(x); };
    const m = new AmbientPropManager([{ kind: 'fogBank', x: 0, y: 120, speed: 0.22 }]);
    let was = null;
    for (let i = 0; i < 6000; i++) {
        m.update(); at.length = 0;
        m.draw(ctx, { viewX: Math.min(1280, i * 0.4), viewY: 0 });
        // A bank is 80 wide each way, so these can be seen.
        const now = at.filter((x) => x > -70 && x < 326);
        if (was) for (const [a, b] of [[now, was], [was, now]]) for (const x of a) if (x > -60 && x < 316 && !b.some((y) => Math.abs(x - y) < 6)) jumps.push(`${i}:${Math.round(x)}`);
        was = now.slice();
    }
    return jumps;
});
check('fog drifts past without blinking', !fog.length, fog.length ? `${fog.length} jumps, tick:x ${fog.slice(0, 4).join(' ')}` : '');

// ---- the first-person boss (23)
const doc = await page.evaluate(() => {
    const d = enter(23, 'doomPlay'), p = d.player, out = {};
    d._introT = 0; d.t = 600;
    d.entities = d.entities.filter((e) => e.kind === 'boss');
    const boss = d.entities[0], x = boss.x, y = boss.y;
    p.x = 25.5; p.y = 2.5;                           // near him, on the far side of the walls
    step(d, 600);
    out.moved = +Math.hypot(boss.x - x, boss.y - y).toFixed(2);
    out.before = said().includes('DR. SPINDLER');
    d._bossIntroFired = true; p.x = 27.5; p.y = 8.5;
    d._damagePlayer(1);
    const t = said();
    out.bar = t.includes('DR. SPINDLER'); out.hint = t.find((s) => /SIDESTEP/.test(s));
    return out;
});
check('Dr. Spindler waits in his room until you meet', doc.moved === 0, `moved ${doc.moved} tiles`);
check('then his health is shown, and the first hit says how to dodge', !doc.before && doc.bar && doc.hint === 'HOLD SHIFT TO SIDESTEP', JSON.stringify(doc));

check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
process.exit(fails.length ? 1 : 0);
