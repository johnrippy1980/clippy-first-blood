// R731: results that were wrong.
//  - the clear panel of BLOCK 11 showed the best combo and favourite weapon of the
//    platform stage before it
//  - the first-person engine's own STAGE CLEAR counted only the dead that were still in
//    the list, promised a third key in a stage with two and a secret in a stage without
//  - a kill by fist gave no points, a shot did
//  - a daily run that went past midnight broke the streak it should have extended
//  - RIDE OR DIE asked for something else than it counts
//
// The test steps the game's own tick; for the streak it also sets the clock.
// Nothing leaves this machine: /api is intercepted.
// @probe-timeout 60000
import { chromium } from 'playwright';

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1024, height: 768 }, timezoneId: 'Europe/Berlin' });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const fails = [];
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) fails.push(name);
};
await page.route('**/api/runs**', (route) => route.fulfill({ json: { ok: true, verified: true, rank: 1, total: 1, entries: [] } }));
// Keep a copy of every string the game draws, to read the panels as a player does.
await page.route('**/src/pixelfont.js', async (route) => {
    const r = await route.fetch();
    const log = "\n if (globalThis.__text && ctx.canvas.id === 'screen') globalThis.__text.push({ s: String(s).toUpperCase(), y });";
    await route.fulfill({ response: r, body: (await r.text()).replace(/(export function drawText(?:Outlined)?\([^{]*\{)/g, `$1${log}`) });
});
await page.goto('http://localhost:8765/', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__game?.scene === 'title', null, { timeout: 40000 });
await page.evaluate(async () => {
    const { input } = await import('/src/input.js');
    const g = window.__game;
    window.__achievements.unlocked.add('clear_game');       // opens the daily
    const tick = g.tick.bind(g);
    g.tick = () => {};                                      // only step() moves the game from here
    window.step = (n = 1, press = null) => {
        for (let k = 0; k < n; k++) {
            input.update();
            if (press && k === 0) input.pressed.add(press);
            tick();
            input.endFrame();
        }
    };
    window.readScreen = () => { window.__text = []; g.render(); const t = window.__text; window.__text = null; return t; };
    // What is printed on the same line as a label.
    window.valueOf = (label) => {
        const t = readScreen(), at = t.find((e) => e.s === label);
        return at ? t.filter((e) => e.y === at.y && e !== at).map((e) => e.s).join(' ') : null;
    };
    window.enter = (n) => {
        g.transition = 0; g.scene = 'stageCard'; g._startStage(n);
        for (let i = 0; i < 1500 && !(/Play$|^play$/.test(g.scene) && g.transition === 0); i++) step(1, i % 40 === 39 ? 'start' : null);
    };
    // One player shot on each of the next enemies, as it would arrive.
    window.shoot = (e, foe) => {
        for (let i = 0; i < 9 && foe.alive; i++) {
            e.bullets = [{ x: foe.x, y: foe.y, vx: 0, vy: 0, life: 9, dmg: 1 }];
            e._tickBullets();
        }
    };
});

// ---- the first-person stages: 4B has two keys and no secret, FLOOR 11 has three and the BFG ----
const clear = await page.evaluate(() => {
    const g = window.__game, r = {};
    enter(4);
    g.player.maxCombo = 23; g.player.dmgDealt = { FLAME: 400 };
    for (const n of [23, 16]) {
        enter(n);
        const e = g._doomEngine; e._introT = 0;
        const foes = e.entities.filter((x) => x.kind === 'clone').slice(0, 6);
        foes.slice(0, 4).forEach((f) => shoot(e, f));       // four in a row,
        e.t += 300;                                         // a pause,
        foes.slice(4).forEach((f) => shoot(e, f));          // and two more
        e._tickEntities(); e.t = Math.ceil(e.t / 60) * 60; e._tickEntities();       // the dead are cleared away
        e.keys.add('red'); if (n === 16) e.player.weapons.bfg.owned = true;
        e._levelCleared = true; e._exitT = 60;
        r[n] = { own: readScreen().map((t) => t.s).filter((s) => /^(KILLS|KEYS|SECRET) /.test(s)) };
        e._exitT = 91; e.player.iframes = 1e6;
        for (let i = 0; i < 600 && !(g.scene === 'stageClear' && g.storyTimer > 200); i++) step(1);
        r[n].panel = ['KILLS', 'MAX COMBO', 'ACCURACY', 'FAVORITE'].map((l) => valueOf(l));
    }
    return r;
});
check('BLOCK 11: its own six kills, one of two keys, no word of a secret', clear[23].own.join(' | ').replace(/ +/g, ' ') === 'KILLS 6 | KEYS 1/2', clear[23].own.join(' | '));
check('FLOOR 11: three keys and the secret found', clear[16].own.join(' | ').replace(/ +/g, ' ') === 'KILLS 6 | KEYS 1/3 | SECRET FOUND', clear[16].own.join(' | '));
for (const n of [23, 16]) check(`stage ${n}: the panel shows the best combo of this stage, no foreign weapon`, clear[n].panel.join(' ') === '6 4X — —', `kills, combo, accuracy, favorite: ${clear[n].panel.join(' ')}`);
const plain = await page.evaluate(() => {
    const g = window.__game;
    g.transition = 0; g._restartRun(); enter(1);
    g.player.maxCombo = 7; g.player.dmgDealt = { FLAME: 9 };
    g._onStageClear(); g.storyTimer = 0; step(260);
    return ['MAX COMBO', 'FAVORITE'].map((l) => valueOf(l)).join(' ');
});
check('a platform stage shows its own, as before', plain === '7X FLAME', plain);

// ---- fists ----
const brawl = await page.evaluate(() => {
    const g = window.__game;
    // Score and combo after beating five in a row and, after a pause, a sixth.
    const fight = (how) => {
        enter(7);
        const e = g._beatEmUp, p = e.player, steps = [];
        e._waveCleared = () => false;
        for (let i = 0; i < 6; i++) {
            if (i === 5) e.t += 300;
            const foe = { type: 'scavenger', alive: true, hp: 1, maxHp: 1, w: 28, h: 40, x: p.x + p.w / 2 + 2, y: p.y, attackCD: 99, hitFlash: 0 };
            e.enemies = [foe];
            if (how === 'fist') { p.shootCD = 0; e._hitStopFrames = 0; step(1, 'shoot'); }
            else { e.bullets = [{ x: foe.x + 5, y: foe.y + 5, vx: 0, vy: 0, life: 9, _pIdx: 0 }]; e._tickBullets(); }
            steps.push(foe.alive ? 'missed' : p.score);
        }
        return `${steps.join(' ')}, ${p.kills} kills`;
    };
    return { fist: fight('fist'), shot: fight('shot') };
});
check('a fist earns what a shot does', brawl.fist === brawl.shot && brawl.shot.startsWith('150 300 600 '), `fist ${brawl.fist}; shot ${brawl.shot}`);

// ---- the daily streak ----
// Start the daily from the menu at one time, finish it at another.
async function daily(start, end, last, streak) {
    await page.clock.setFixedTime(new Date(start));
    await page.evaluate(([l, s]) => {
        const g = window.__game, st = window.__achievements.stats;
        g.transition = 0; g.transitionTarget = null; g._restartRun();
        Object.assign(st, { lastDailyDay: l, dailyStreak: s, dailyStreakBest: 9 });
        step(2); step(1, 'start'); step(2);
        g.mainMenuIndex = g._mainMenuItems().findIndex((i) => i.action === 'daily');
        step(1, 'start'); step(2); step(1, 'start'); step(60);
    }, [last, streak]);
    await page.clock.setFixedTime(new Date(end));
    return page.evaluate(() => {
        const g = window.__game, st = window.__achievements.stats;
        if (!g.dailyMode || !g.runId) return 'the daily did not start';
        g.transition = 0; g.scene = 'gameComplete'; g.storyTimer = 0; step(1);
        return `${st.dailyStreak} on ${st.lastDailyDay}`;
    });
}
for (const [name, start, end, last, want] of [
    ['on one evening', '2026-12-26T20:00:00+01:00', '2026-12-26T21:00:00+01:00', '20261225', '5 on 20261226'],
    ['past midnight', '2026-12-26T23:30:00+01:00', '2026-12-27T00:10:00+01:00', '20261225', '5 on 20261226'],
    ['into the new year', '2026-12-31T23:30:00+01:00', '2027-01-01T00:10:00+01:00', '20261230', '5 on 20261231'],
    ['from New Year on', '2027-01-01T23:30:00+01:00', '2027-01-02T00:10:00+01:00', '20261231', '5 on 20270101'],
    ['into the night summer time starts', '2026-03-28T23:30:00+01:00', '2026-03-29T03:10:00+02:00', '20260327', '5 on 20260328'],
    ['the day after that', '2026-03-29T23:30:00+02:00', '2026-03-30T00:10:00+02:00', '20260328', '5 on 20260329'],
    ['the night it ends', '2026-10-25T23:50:00+01:00', '2026-10-26T00:10:00+01:00', '20261024', '5 on 20261025'],
]) {
    const got = await daily(start, end, last, 4);
    check(`a streak of 4 grows ${name}`, got === want, got);
}
const gap = await daily('2026-12-26T23:30:00+01:00', '2026-12-27T00:10:00+01:00', '20261224', 4);
check('a day left out still ends it', gap === '1 on 20261226', gap);
const twice = await daily('2026-12-26T23:30:00+01:00', '2026-12-27T00:10:00+01:00', '20261226', 4);
check('the same day twice counts once', twice === '4 on 20261226', twice);

// ---- the trophy ----
const ride = await page.evaluate(async () => {
    const { ACHIEVEMENT_LIST: all } = await import('/src/achievements.js');
    const g = window.__game;
    g.transition = 0; g.scene = 'achievements'; g.achievementsIndex = all.findIndex((a) => a.id === 'coop_ride_die');
    window.__achievements.stats.coopSoloBossKills = 24;
    return readScreen().map((t) => t.s).find((s) => / 24 \/ 25$/.test(s));
});
check('RIDE OR DIE says what it counts, inside the panel', /25 BOSS/.test(ride) && !/ALL|SAME/.test(ride) && ride.length * 6 <= 240, `${ride} (${ride?.length * 6}px)`);
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
console.log(fails.length ? `\nFAILED: ${fails.join('; ')}` : '\nall good');
process.exit(fails.length ? 1 : 0);
