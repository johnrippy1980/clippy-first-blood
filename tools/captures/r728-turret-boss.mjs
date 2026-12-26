// R728: HOLD THE LINE (stage 25), the mounted gun against CRTRON.
//  - he went on attacking for three seconds after he was dead, so winning on the
//    last heart always ended in GAME OVER (solo has one life here)
//  - grenades went off in the middle of the screen on the first frame
//  - he died in four seconds of holding fire, and nothing he threw could be
//    stopped, although the player cannot move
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
// Note down every string the canvas font is asked to draw, and where.
await page.route('**/src/pixelfont.js', async (route) => {
    const res = await route.fetch();
    const body = (await res.text()).replace(/(export function drawText(?:Outlined)?\(ctx, s, x, y, [^)]*align = 'left'\) \{)/g,
        "$1\n    if (ctx.canvas.id === 'screen') window.__said?.push({ s: String(s).toUpperCase(), x, y, scale, align });");
    await route.fulfill({ response: res, body });
});
await page.goto('http://localhost:8765/?art=lazy', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__game && window.__game.scene === 'title', null, { timeout: 40000 });
await page.evaluate(async () => {
    const { input } = await import('/src/input.js');
    const g = window.__game, screen = document.getElementById('screen');
    let seed = 7;                                    // the same throws every run
    Math.random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    g.isShellModalOpen = () => true;                 // hold the real loop still
    window.key = (k, down) => screen.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup',
        { key: k, code: k.length === 1 ? 'Key' + k.toUpperCase() : k, bubbles: true, cancelable: true }));
    // CRTRON in place and past his entrance, with nothing else going on.
    window.boss = (hp) => {
        g._startStage(25); g.transition = 0; g.transitionTarget = null; g.scene = 'turretPlay';
        input.releaseAll();
        const a = g._turretArena;
        a._introT = 0; a.waveIdx = 4; a.waveBreakT = 0; a._voltronSpawned = true;
        a._spawnVoltron();
        const v = a.voltron;
        v.introT = 0; v.scale = v.targetScale;
        if (hp) v.hp = hp;
        return a;
    };
    window.step = (n, each) => { const a = g._turretArena; for (let i = 0; i < n; i++) { if (each?.(i) === false) return i; a.update(); input.endFrame(); } return n; };
    window.said = () => { window.__said = []; g.render(); const t = window.__said; window.__said = null; return t; };
});

// ---- winning on the last heart
const wins = await page.evaluate(() => {
    const out = { runs: 0, lost: 0, cleared: 0, after: 0 };
    for (let idx = 0; idx < 6; idx++) for (const cd of [2, 12, 30, 44, 60, 74]) {
        const a = boss(1), g = window.__game;
        a.voltron.attackIdx = idx; a.voltron.attackCD = cd; a.voltron.phase = 2; a.voltron.maxHp = 60;
        // Things already in the air when the last shot lands
        a._voltronThrowMouse(); a._voltronThrowFloppy();
        a.player.hp = 1;
        key('x', true);
        step(30, () => a.voltron.hp > 0);
        key('x', false);
        if (a.voltron.hp > 0) continue;
        out.runs++;
        const dmg = g.stageStats.damageTaken;
        step(300, () => a.phase === 'fight' && a.player.hp > 0);
        out.after += g.stageStats.damageTaken - dmg;
        if (a.player.hp <= 0) out.lost++;
        if (a.phase === 'clear') out.cleared++;
        g.transition = 0; g.transitionTarget = null;
    }
    return out;
});
check('winning on the last heart is a win', wins.runs >= 30 && wins.lost === 0 && wins.cleared === wins.runs, JSON.stringify(wins));

// ---- grenades
const bombs = await page.evaluate(() => {
    const rows = [];
    for (const [x, y] of [[24, 100], [70, 60], [168, 140], [232, 90]]) {
        const a = boss(), p = a.player;
        a.voltron = null; p.aimX = x; p.aimY = y;
        key('v', true); step(1); key('v', false);
        const g0 = a.grenadeProjectiles[0];
        let at = null;
        const n = 1 + step(120, () => { if (g0 && a.grenadeProjectiles.includes(g0)) { at = [g0.x, g0.y]; return true; } return false; });
        const e = a.explosions.find((k) => k.maxAge === 24);
        rows.push({ aim: [x, y], ticks: n, off: e ? Math.round(Math.hypot(e.x - x, e.y - y)) : null, seen: at && Math.round(Math.hypot(at[0] - x, at[1] - y)) });
    }
    const a = boss(), hp = a.voltron.hp;
    a.voltron.attackCD = 9999;
    a.player.aimX = 128; a.player.aimY = 140;
    key('v', true); step(1); key('v', false); step(60);
    return { rows, boss: hp - a.voltron.hp };
});
check('a grenade goes off on the crosshair', bombs.rows.every((r) => r.off !== null && r.off <= 3 && r.seen <= 10), bombs.rows.map((r) => `${r.aim}: ${r.off}px off`).join(', '));
check('after a flight you can see', bombs.rows.every((r) => r.ticks >= 20), bombs.rows.map((r) => `${r.ticks} ticks`).join(', '));
check('and it hurts CRTRON', bombs.boss >= 4, `${bombs.boss} HP`);

// ---- what he throws
const thrown = await page.evaluate(() => {
    const out = {};
    for (const kind of ['Mouse', 'Floppy']) {
        const run = (shoot) => {
            let landed = 0, downed = 0, flight = 0;
            for (let i = 0; i < 10; i++) {
                const a = boss(), p = a.player;
                a.voltron.attackCD = 9999; a.voltron.attackIdx = i;
                p.aimX = 128; p.aimY = 104;
                a['_voltronThrow' + kind]();
                const o = a.bossProjectiles[0];
                key('x', shoot);
                flight += step(200, () => {
                    // Follow it with the crosshair, pointing a little past it.
                    if (shoot) {
                        const d = Math.max(1, Math.hypot(o.x - 128, o.y - 156)), f = Math.max(d + 14, 46) / d;
                        const tx = 128 + (o.x - 128) * f, ty = 156 + (o.y - 156) * f;
                        key('ArrowLeft', p.aimX - tx > 3); key('ArrowRight', tx - p.aimX > 3);
                        key('ArrowUp', p.aimY - ty > 3); key('ArrowDown', ty - p.aimY > 3);
                    }
                    return a.bossProjectiles.includes(o);
                });
                for (const k of ['x', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) key(k, false);
                if (p.hp < p.maxHp) landed++; else downed++;
            }
            return { landed, downed, flight: Math.round(flight / 10) };
        };
        out[kind] = { left: run(false), shot: run(true) };
    }
    return out;
});
for (const [kind, r] of Object.entries(thrown)) {
    check(`a thrown ${kind.toLowerCase()} gives time to react`, r.left.landed >= 6 && r.left.flight >= 45, `${r.left.flight} ticks, hits ${r.left.landed} of 10 if ignored`);
    check('and can be shot out of the air', r.shot.downed >= 8, `${r.shot.downed} of 10`);
}
const wave = await page.evaluate(() => {
    const run = (fire) => {
        const a = boss();
        a.voltron.attackCD = 9999;
        a._voltronBsodWave();
        key('x', fire); step(120); key('x', false);
        return a.player.maxHp - a.player.hp;
    };
    return { ignored: run(false), shot: run(true) };
});
check('the blue screen can be stopped by shooting him', wave.ignored === 1 && wave.shot === 0, JSON.stringify(wave));

// ---- a real fight
const fight = await page.evaluate(() => {
    const a = boss(), p = a.player, v = a.voltron;
    let over = 0, was = false, phase2 = 0;
    key('x', true);
    const n = step(60 * 60, () => { p.hp = p.maxHp; if (p.overheated && !was) over++; was = p.overheated; if (v.phase === 2) phase2++; return v.hp > 0; });
    key('x', false);
    return { seconds: +(n / 60).toFixed(1), over, phase2: +(phase2 / 60).toFixed(1) };
});
check('CRTRON outlasts one held trigger', fight.seconds >= 8 && fight.over >= 1 && fight.phase2 >= 3, JSON.stringify(fight));

const rig = await page.evaluate(() => {
    const out = [];
    // R731: with two. Alone his spare lives repair the gun (r731-last-look.mjs).
    for (const [cleared, hp, duo = true] of [[0, 3], [3, 3], [3, 6], [0, 3, false]]) {
        const a = boss(), p = a.player;
        a.duo = duo;
        a.voltron = null; a._voltronSpawned = false; a.waveIdx = cleared; a.monsters.length = 0; a.waveSpawned = 99;
        p.hp = hp;
        step(1);
        out.push({ next: a.waveIdx, from: hp, to: p.hp, told: said().map((t) => t.s).find((s) => /\+\d HP/.test(s)) || '' });
    }
    return out;
});
check('a cleared wave repairs the rig of two, more before the boss, and says so', rig[0].to === 4 && rig[1].to === 5 && rig[2].to === 6 && rig[3].to === 3
    && /\+1 HP/.test(rig[0].told) && /\+2 HP/.test(rig[1].told) && !rig[2].told, JSON.stringify(rig));

// ---- honest labels
const text = await page.evaluate(async () => {
    const { rebindKey, resetKeyBindings } = await import('/src/input.js');
    const out = {};
    const row = () => said().filter((t) => t.y === 18 && t.x < 60).map((t) => t.s).join(' ');
    boss(); out.before = row();
    rebindKey('grenade', 'k'); rebindKey('shoot', 'j');
    const a = boss(); out.after = row();
    a.voltron = null; a.phase = 'clear';
    for (a.clearT = 91; a.clearT < 120 && !out.clear; a.clearT++) out.clear = said().map((t) => t.s).find((s) => /CONTINUE/.test(s));
    resetKeyBindings();
    return out;
});
check('the grenade key on screen is the one that throws', text.before === 'V X3' && text.after === 'K X3', `${text.before} -> ${text.after}`);
check('so is the key on the clear screen', text.clear === 'J TO CONTINUE', text.clear);

check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
process.exit(fails.length ? 1 : 0);
