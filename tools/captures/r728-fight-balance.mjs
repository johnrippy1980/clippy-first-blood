// R728: the special stages are winnable and not free, on Normal.
//
// Enemy shots in 7, 20 and 22 never landed before R728, CRTRON (25) died in four
// seconds and Dr. Spindler (16, 23) never got to fire, so their numbers had never
// been played against. These bots are the measure they were tuned with. They see
// everything about a sixth of a second late. The careful one steps back when a
// brawler glows and sidesteps or jumps a shot that is on course; the careless one
// just walks up and hits. A change that crushes the second, or that lets the
// first through untouched, needs another look at the numbers.
// @probe-timeout 90000
import { chromium } from 'playwright';

const RUNS = Number(process.env.RUNS || 6);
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
    const { input } = await import('/src/input.js'), { audio } = await import('/src/audio.js');
    const g = window.__game;
    audio.muted = true;                              // sounds go by the real clock and would use up some of the luck
    let live = false;
    g.isShellModalOpen = () => !live;                // the real loop stands still
    // The same luck every run
    const luck = (s) => () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
    // Play stage n: `think` returns the actions to hold, carried out `lag` ticks late.
    window.play = (n, seed, lag, ready, think, done, maxSec) => {
        Math.random = luck(seed * 7919);
        const rnd = luck(seed * 104729);
        g._startStage(n); g.transition = 0; g.transitionTarget = null;
        g.scene = { 7: 'beatPlay', 20: 'beatPlay', 22: 'beatPlay', 25: 'turretPlay' }[n] || 'doomPlay';
        input.releaseAll(); input.activeDevice = 'keyboard'; input.pointerLocked = false;
        const e = g._beatEmUp || g._turretArena || g._doomEngine, scene = g.scene, late = [];
        const mind = ready(e, rnd) || {};
        let t = 0, delay = lag;
        for (; t < maxSec * 60 && g.scene === scene && !done(e); t++) {
            if (t % 45 === 0) delay = Math.max(4, Math.round(lag + (rnd() - 0.5) * 10));
            late.push(think(e, mind, late, rnd));
            let now = []; while (late.length > delay) now = late.shift();
            // Buttons are tapped, directions are held.
            for (const a of [...input.held]) if (!now.includes(a) || (mind.taps || []).includes(a)) input._up(a);
            for (const a of now) input._down(a);
            live = true; g.tick(); live = false;
            input.endFrame();
        }
        input.releaseAll();
        return { won: !!done(e), lives: 3 - e.player.lives, hearts: e.player.hp, damage: g.stageStats.damageTaken, seconds: Math.round(t / 60) };
    };

    const mid = (e) => [e.x + e.w / 2, e.y + e.h / 2];
    window.brawl = (b, mind) => {
        const p = b.player, [px, py] = mid(p), want = [], scale = Math.max(0.6, Math.min(1.05, 0.7 + (p.y - 100) / 102 * 0.4));
        const feet = p.y + p.h * scale, foes = b.enemies.filter((e) => e.alive);
        let h = 0, v = 0;
        mind.wait--;
        if (!foes.length) {
            const k = (b.pickups || []).find((i) => i.type === 'LIFE' && p.hp < p.maxHp && i.x > b.scroll + 24 && i.x < px + 150);
            h = k ? (Math.abs(k.x - px) > 6 ? Math.sign(k.x - px) : 0) : 1;
            if (k && Math.abs(k.y - feet) > 6) v = Math.sign(k.y - feet);
        } else {
            const e = foes.sort((a, c) => Math.hypot(mid(a)[0] - px, mid(a)[1] - py) - Math.hypot(mid(c)[0] - px, mid(c)[1] - py))[0];
            const dx = mid(e)[0] - px, dy = mid(e)[1] - py, near = 10 + e.w / 3;
            v = Math.abs(dy) > 5 ? Math.sign(dy) : 0;
            if (b.meleeMode) {
                h = Math.abs(dx) > near || p.facing !== Math.sign(dx) ? Math.sign(dx) : 0;
                if (Math.hypot(dx, dy) < near + 12 && mind.wait <= 0) { want.push('shoot'); mind.wait = 14; }
                // The big ones glow before they swing: step out, then back in.
                const big = foes.find((f) => f.type === 'brawler' && f._inRange && f.attackCD > 0 && f.attackCD <= 34);
                if (big && !mind.careless) { h = px >= mid(big)[0] ? 1 : -1; if ((h > 0 && px - b.scroll > 226) || (h < 0 && px - b.scroll < 30)) h = -h; want.length = 0; }
            } else {
                h = p.facing !== Math.sign(dx) ? Math.sign(dx) : Math.abs(dx) > 150 ? Math.sign(dx) : 0;
                want.push('shoot');
            }
        }
        // A shot on course for the body: hop it if it is close, else sidestep.
        let first = 99, at = 0;
        if (!mind.careless) for (const s of b.enemyBullets) for (let k = 1; k <= 30 && k < first; k++) {
            const x = s.x + s.vx * k, y = s.y + s.vy * k + (s.gravity || 0) * k * k / 2;
            if (Math.abs(x - p.x - p.w * scale / 2) < 10 && y > p.y - 2 && y < feet + 2) { first = k; at = y; }
        }
        if (first <= 14) want.push('jump');
        else if (first < 99) { v = at > (p.y + feet) / 2 ? -1 : 1; if (p.y <= 127) v = 1; if (p.y >= 160) v = -1; }
        if (h) want.push(h > 0 ? 'right' : 'left');
        if (v) want.push(v > 0 ? 'down' : 'up');
        return want;
    };
    window.gunner = (a, mind, late) => {
        const p = a.player, want = [], boss = a.voltron?.hp > 0;
        const foes = a.monsters.filter((m) => m.alive).sort((x, y) => y.t - x.t);
        let x, y;
        const thrown = a.bossProjectiles.filter((b) => b.y < 150).sort((b, c) => c.vy - b.vy)[0];
        if (thrown) {
            const bx = thrown.x + thrown.vx * 16 - 128, by = thrown.y + thrown.vy * 16 + thrown.gravity * 128 - 156;
            const far = Math.max(Math.hypot(bx, by) + 14, 46) / Math.max(1, Math.hypot(bx, by));
            x = 128 + bx * far; y = 156 + by * far;                // past it, along the line of fire
        } else if (foes[0]) {
            const m = foes[0], t = m.t + m.speed * 14, size = 0.32 + 0.68 * m.t * m.t;
            x = 128 + (24 + m.lane * 208 - 128) * t; y = 64 + 132 * m.t - m.h * 0.75 * size;
        } else if (boss) { x = 128; y = 128; } else return want;
        y = Math.max(42, Math.min(158, y));
        let ax = p.aimX, ay = p.aimY;                          // moves already on their way
        for (const q of late) { ax += 2.4 * (q.includes('right') - q.includes('left')); ay += 2.4 * (q.includes('down') - q.includes('up')); }
        if (Math.abs(x - ax) > 3) want.push(x > ax ? 'right' : 'left');
        if (Math.abs(y - ay) > 3) want.push(y > ay ? 'down' : 'up');
        mind.cool = p.heat > 86 || (mind.cool && p.heat > 25);
        const on = Math.hypot(x - ax, y - ay) < 20;
        if (on && !mind.cool) want.push('shoot');
        if (on && p.grenades > 0 && p.grenadeCD <= 0 && (boss || foes.length > 2)) want.push('grenade');
        return want;
    };
    // Step out in front of the boss, turn to him, hold the trigger.
    window.duel = (d) => {
        const p = d.player, boss = d.entities.find((e) => e.alive && e.kind === 'boss');
        if (!boss) return [];
        const err = Math.atan2(boss.y - p.y, boss.x - p.x) - p.angle, turn = Math.atan2(Math.sin(err), Math.cos(err));
        return [...(Math.abs(turn) > 0.08 ? [turn > 0 ? 'right' : 'left'] : []), ...(Math.abs(turn) < 0.25 ? ['shoot'] : [])];
    };
});

// HOLD THE LINE stands still until these are there, so how fast they come would decide the fight.
const pictures = () => page.evaluate(async () => {
    const { sprites } = await import('/src/sprites.js');
    window.__game._startStage(25);
    for (let i = 0; i < 400 && !sprites.settled(['r729_crt_walk', 'r729_turret_gun']); i++) await new Promise((ok) => setTimeout(ok, 50));
});

const median = (rows, k) => rows.map((r) => r[k]).sort((a, b) => a - b)[rows.length >> 1];
async function measure(stage, careless = false) {
    const rows = [];
    for (let i = 1; i <= RUNS; i++) rows.push(await page.evaluate(([n, i, careless]) => {
        const lag = careless ? 14 : 10, maxSec = 240;
        if (n === 25) return play(n, i, lag, (a) => { a._introT = 0; return { taps: ['grenade'] }; }, gunner, (a) => a.phase === 'clear', maxSec);
        if (n < 23 && n !== 16) return play(n, i, lag, () => ({ wait: 0, careless, taps: n === 20 ? ['jump'] : ['jump', 'shoot'] }), brawl, (b) => b.phase === 'clear', maxSec);
        // Only the boss, with the player already inside his room.
        return play(n, i, lag, (d) => {
            d._introT = 0; d._bossIntroFired = true;
            const inside = () => { d.player.x = n === 23 ? 27.5 : 24.5; d.player.y = n === 23 ? 8.3 : 2.5; };
            const die = d._onPlayerDeath.bind(d);
            d._onPlayerDeath = () => { die(); inside(); };
            d.entities = d.entities.filter((e) => e.kind === 'boss');
            const boss = d.entities[0];
            if (n === 23) { boss.x = 30.5; boss.y = 8.4; }
            inside();
            return { boss };
        }, duel, (d) => !d.entities.some((e) => e.kind === 'boss' && e.alive), maxSec);
    }, [stage, i, careless]));
    const wins = rows.filter((r) => r.won).length;
    return { rows, wins, lives: median(rows, 'lives'), damage: median(rows, 'damage'), hearts: median(rows, 'hearts'), seconds: median(rows, 'seconds') };
}

const tale = (r) => `won ${r.wins} of ${RUNS}, ${r.seconds}s, ${r.damage} hearts lost, ${r.lives} lives, ${r.hearts} hearts left`;
// [stage, name, most lives it may cost, least and most hearts lost, longest run in seconds]
for (const [stage, name, lives, low, high, longest] of [
    [7, 'BALLMER ARENA', 0, 1, 8, 80],
    [20, 'MECHA APPROACH', 0, 1, 8, 90],
    [22, 'MECHA-GATES', 1, 2, 18, 160],
    [25, 'HOLD THE LINE', 0, 1, 8, 80],
    [23, 'BLOCK 11, the boss', 1, 2, 10, 25],
    [16, 'FLOOR 11, the boss', 2, 3, 18, 40],
]) {
    if (stage === 25) await pictures();
    const r = await measure(stage);
    check(`${name} (${stage}): a careful player wins, but not for free`, r.wins >= Math.ceil(RUNS * 0.8)
        && r.lives <= lives && r.damage >= low && r.damage <= high && r.seconds <= longest, tale(r));
}
// [stage, name, most lives it may cost]. 7 is on the way to the ending.
for (const [stage, name, lives] of [[7, 'BALLMER ARENA', 1], [20, 'MECHA APPROACH', 1], [22, 'MECHA-GATES', 2]]) {
    const r = await measure(stage, true);
    check(`${name} (${stage}): someone who only walks up and hits still gets through`, r.wins >= Math.ceil(RUNS * 0.8) && r.lives <= lives, tale(r));
}
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
process.exit(fails.length ? 1 : 0);
