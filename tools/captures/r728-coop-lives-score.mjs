// R728: co-op lives and score work the way the screen says.
//  - TAG ended on a hidden count, with LIVES x4 still on the HUD
//  - a dead partner could be tagged in, costing a life for nothing
//  - in TAG, falling into the last arena's pit killed both fighters forever
//  - tagging at 30,000 points showed 0, and DUO dropped the partner's points
//  - EASY and the daily rules reached only one of the two fighters
//  - the next run inherited the last one's lives, partner and score
//  - an engine stage picked from Stage Select left co-op without its fighters
//
// TAG and DUO are picked from the real menu. The test then steps the game's
// own tick, with real hits, falls and kills.
// @probe-timeout 90000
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
await page.route('**/api/runs**', (route) => route.fulfill({ json: { ok: true, verified: true, entries: [] } }));
// Keep a copy of every string the game draws, to read the HUD as a player does.
await page.route('**/src/pixelfont.js', async (route) => {
    const r = await route.fetch();
    const log = "\n if (globalThis.__text && ctx.canvas.id === 'screen') globalThis.__text.push(String(s).toUpperCase());";
    await route.fulfill({ response: r, body: (await r.text()).replace(/(export function drawText(?:Outlined)?\([^{]*\{)/g, `$1${log}`) });
});
await page.goto('http://localhost:8765/', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__game && window.__game.scene === 'title', null, { timeout: 40000 });
await page.evaluate(async () => {
    const { input } = await import('/src/input.js');
    const { options } = await import('/src/options.js');
    const g = window.__game, stats = window.__achievements.stats;
    window.__achievements.unlocked.add('clear_game');
    stats.bonziDefeated = true;                             // co-op is on the menu
    window.__options = options;
    const tick = g.tick.bind(g);
    g.tick = () => {};                                      // only step() moves the game from here
    window.step = (n = 1, press = null) => {
        for (let i = 0; i < n; i++) {
            input.update();
            if (press && i === 0) input.pressed.add(press);
            tick();
            input.endFrame();
        }
    };
    window.readScreen = () => { window.__text = []; g.render(); const t = window.__text; window.__text = null; return t; };
    window.toPlay = () => { for (let i = 0; i < 900 && !(/Play$|^play$/.test(g.scene) && g.transition === 0); i++) step(1, i % 40 === 39 ? 'start' : null); };
    window.enter = (n) => { g.scene = 'stageCard'; g._startStage(n); toPlay(); };
    window.menu = (action) => {
        step(2);
        if (g.scene === 'title') { step(1, 'start'); step(2); }
        g.mainMenuIndex = g._mainMenuItems().findIndex((i) => i.action === action);
        step(1, 'start'); step(2);
    };
    window.coop = (mode) => { for (let i = 0; i < 3 && (mode === 'duo' ? !g.duoMode : !g.coopMode || g.duoMode); i++) menu('toggleCoop'); };
    window.quit = () => { step(1, 'pause'); g.pauseIndex = g._pauseOptions ? g._pauseOptions().length - 1 : 6; step(1, 'start'); if (g._pauseArmed) step(1, 'start'); step(2); };
    window.start = (mode, action = 'start', mods = null) => {
        if (g.scene !== 'title' && g.scene !== 'mainMenu') { g.transition = 0; g.transitionTarget = null; g._restartRun(); }
        coop(mode); menu(action);
        if (action === 'daily') { step(1, 'start'); g.dailyChallenge = { ...g.dailyChallenge, mods }; }
        if (g.transition) step(32);
        if (g.scene === 'story') step(1, 'pause');
        toPlay();
    };
    // A real, final hit, then the whole death and whatever follows it.
    window.die = (p = g.player, frames = 125) => {
        p.secondChanceUsed = true; p.rageUsedThisStage = true; p.rageFrames = 0; p.iFrames = 0; p.shieldActive = false; p.hp = 0.1;
        p.hurt(9, 1);
        step(frames);
    };
    // Real kills: one of this fighter's bullets, already on the target.
    window.kill = (p, n = 1) => {
        for (let i = 0; i < n; i++) {
            const e = g.enemies.spawn(p.x + 60, p.y, 'folder');
            e.hp = 0.5;
            for (let t = 0; t < 10 && e.alive; t++) {
                p.bullets.push({ x: e.x + e.w / 2, y: e.y + e.h / 2, vx: 0.1, vy: 0, damage: 9, weapon: 'MG', color: '#fff', life: 20, hits: new Set() });
                step(1);
            }
            for (const q of g.players) if (q) q.bullets.length = 0;
            step(12);                                       // the base score lands once the body is cleared
            g.pickups.pickups.length = 0;                   // a random drop would change the score
        }
    };
    window.quiet = () => { g.enemies.enemies.length = 0; g.enemies.bullets.length = 0; };
    window.lives = () => { const t = readScreen(); return { pool: g.sharedLives, hud: t.find((s) => /^LIVES X/.test(s)), corner: t.find((s) => /^X\d+$/.test(s)) }; };
    window.clearStage = () => { g.player.iFrames = 9999; g.boss = null; g._clearScheduled = false; g._onStageClear(); step(1); };
});

// --- TAG: one pool of lives ---
const tag = await page.evaluate(() => {
    const g = window.__game, out = { hud: [], pool: [] };
    start('tag'); quiet();
    out.who = g.players.map((p) => p.character).join('+');
    const seen = lives(); out.start = seen;
    die(); quiet();
    out.first = { who: g.player.character, pool: g.sharedLives, partner: g.players[0].hp };
    step(500);                                              // past the longest tag cooldown
    const text = readScreen();
    out.down = [text.includes('PARTNER DOWN'), text.some((s) => /^TAG (READY|NOW|\d)/.test(s) || s === 'PANIC!')];
    const before = [g.player.character, g.sharedLives, g.totalDeaths];
    step(1, 'tag'); step(120);
    out.corpse = [before.join(), [g.player.character, g.sharedLives, g.totalDeaths].join()];
    // Now lose lives until the run ends, comparing the HUD at every step.
    out.deaths = 1;
    for (let i = 0; i < 12 && g.scene === 'play'; i++) {
        const n = lives();
        out.hud.push(`${n.hud} ${n.corner}`); out.pool.push(n.pool);
        quiet(); die(); out.deaths++;
    }
    out.end = { scene: g.scene, pool: g.sharedLives };
    step(5); g.gameOverIndex = 0; step(1, 'start'); step(2);
    out.cont = { scene: g.scene, pool: g.sharedLives, hp: g.players.map((p) => p.hp) };
    return out;
});
check('TAG starts with six shared lives', tag.who === 'clippy+bonzi' && tag.start.hud === 'LIVES X6', `${tag.who}, ${tag.start.hud}`);
check('TAG: both life counters on screen agree', tag.start.corner === 'X6' && tag.pool.every((n, i) => tag.hud[i] === `LIVES X${n} X${n}`), [tag.start.corner, ...tag.hud].join(', '));
check('TAG: a death costs one life and brings the partner in', tag.first.who === 'bonzi' && tag.first.pool === 5, JSON.stringify(tag.first));
check('TAG: the HUD says PARTNER DOWN, not TAG READY', tag.down.join() === 'true,false', tag.down.join());
check('TAG: a dead partner cannot be tagged in', tag.corpse[0] === tag.corpse[1], tag.corpse.join(' -> '));
check('TAG: the run ends when the shown lives run out', tag.end.scene === 'gameOver' && tag.end.pool === 0 && tag.deaths === 7, `${tag.end.scene} with ${tag.end.pool} left after ${tag.deaths} deaths`);
check('TAG: CONTINUE refills the pool and both fighters', tag.cont.scene === 'play' && tag.cont.pool === 6 && tag.cont.hp.every((h) => h > 0), JSON.stringify(tag.cont));

// --- TAG: one score ---
const score = await page.evaluate(() => {
    const g = window.__game, out = {}, hudScore = () => readScreen().find((s) => /^\d{6}$/.test(s));
    start('tag'); quiet();
    g.player.score = 30000; g.player.kills = 20; g.player.tagsFound = 2; g.player.maxCombo = 14;
    g.coopStageStats._killBaseline = [20, 0];               // those were made on earlier stages
    kill(g.player, 3);
    const had = [g.player.score, g.player.kills, g.player.tagsFound];
    step(1, 'tag'); step(100);
    out.swap = { who: g.player.character, had: had.join(), now: [g.player.score, g.player.kills, g.player.tagsFound].join(), hud: hudScore(), combo: g.player.maxCombo };
    kill(g.player, 2); step(300);
    const more = g.player.score;
    step(1, 'tag'); step(100);
    out.back = { who: g.player.character, more, now: g.player.score, kills: g.player.kills };
    clearStage();
    out.each = [g.coopStageStats.clippyKills, g.coopStageStats.bonziKills];
    out.best = window.__achievements.stats.stageBestScores[1];
    // A forced tag on death carries it too.
    enter(2); quiet(); g.player.score = 50000;
    die(); out.forced = [g.player.character, g.player.score];
    return out;
});
const { swap, back } = score;
check('TAG: score, kills and tags come along', swap.who === 'bonzi' && swap.had === swap.now && +swap.hud === +swap.had.split(',')[0],
    `${swap.had} -> ${swap.now}, HUD ${swap.hud}`);
check('TAG: and back again, with nothing counted twice', back.who === 'clippy' && back.now === back.more && back.kills === 25 && swap.combo >= 14,
    JSON.stringify(back));
check('TAG: the stage record is the team score', score.best >= back.now, `${score.best} of ${back.now}`);
check('TAG: each fighter still gets credit for their own kills', score.each.join() === '3,2', `Clippy ${score.each[0]}, Bonzi ${score.each[1]}`);
check('TAG: a partner coming in on a death keeps the score', score.forced[0] === 'bonzi' && score.forced[1] >= 50000, score.forced.join());

// --- TAG: arriving safely ---
const arrive = await page.evaluate(() => {
    const g = window.__game, out = {};
    start('tag'); quiet();
    step(1, 'tag'); step(45);                               // halfway through the drop-in
    const hp = g.player.hp;
    g.player.hurt(1, 1); out.during = hp - g.player.hp;
    step(200); g.player.iFrames = 0;
    const later = g.player.hp;
    g.player.hurt(1, 1); out.after = later - g.player.hp;
    // THE CLOUD's boss fight has a pit in the floor. Clippy falls in, then Bonzi.
    start('tag'); enter(13);
    Object.assign(g.player, g._findSafeSpawn(g.level.data.bossTrigger.x + 8, g.level.height - 80, g.player.w, g.player.h));
    for (let i = 0; i < 900 && !(g.scene === 'play' && g.boss); i++) step(1, i % 40 === 39 ? 'start' : null);
    const T = 16, L = g.level;
    let pit = 0;
    for (let c = 60; c < L.width / T - 3 && !pit; c++) {
        let open = true;
        for (const dx of [8, 24, 40]) for (let y = L.height - 5 * T; y < L.height; y += 4) if (L.isSolid(c * T + dx, y)) open = false;
        if (open) pit = c * T + 16;
    }
    const fall = () => {
        const who = g.player, from = [g.sharedLives, g.totalDeaths];
        who.x = pit; who.y = L.height - 70; who.vx = 0;
        for (let i = 0; i < 420 && g.scene === 'play'; i++) {
            for (const p of g.players) p.iFrames = 9999;    // the boss cannot hit them; a pit still can
            step(1);
        }
        return { who: g.player.character, hp: g.player.hp, state: g.player.state === 'die' ? 'dead' : 'alive', lives: from[0] - g.sharedLives, deaths: g.totalDeaths - from[1] };
    };
    out.boss = !!g.boss; out.pit = pit;
    out.fall = fall();
    out.second = fall();
    return out;
});
check('TAG: the partner is protected while dropping in', arrive.during === 0 && arrive.after > 0, `${arrive.during} damage during, ${arrive.after} later`);
for (const [name, f] of [['a fall into the last arena\'s pit costs one life, and the partner lands safely', arrive.fall], ['and when the partner falls too, one more', arrive.second]]) {
    check(`TAG: ${name}`, arrive.boss && arrive.pit > 0 && f.who === 'bonzi' && f.state === 'alive' && f.lives === 1 && f.deaths === 1, JSON.stringify(f));
}

// Pressing T during the death animation must not make the death go away.
const dying = await page.evaluate(() => {
    const g = window.__game;
    start('tag'); quiet();
    die(g.player, 30); step(1, 'tag'); step(200);
    return [g.player.character, g.sharedLives, g.totalDeaths].join();
});
check('TAG: a death cannot be tagged away', dying === 'bonzi,5,1', dying);

// --- CARRY ON: five deaths in a stage, then clear it ---
const carry = await page.evaluate(() => {
    const g = window.__game;
    start('tag');
    for (let i = 0; i < 5; i++) { quiet(); die(g.player, 220); }
    const deaths = g.coopStageStats.partnerDeathsThisStage;
    clearStage();
    return [deaths, window.__achievements.unlocked.has('coop_carry')];
});
check('TAG: CARRY ON can still be earned', carry.join() === '5,true', carry.join());

// --- both fighters play by the same rules ---
const both = await page.evaluate(() => {
    const g = window.__game, out = {}, taken = () => g.players.map((p) => p.damageTakenMult).join();
    for (const mode of ['tag', 'duo']) {
        window.__options.set('difficulty', 'easy'); start(mode); out[mode + ' EASY'] = taken();
        window.__options.set('difficulty', 'normal');
        start(mode, 'daily', { glassCannon: true, lowGravity: true }); enter(2);
        out[mode + ' daily'] = [taken(), ...g.players.map((p) => p.damageDealtMult), ...g.players.map((p) => p.gravityMult)].join();
    }
    start('duo', 'training');
    const p2 = g.players[1], hp = p2.hp;
    p2.iFrames = 0; p2.hurt(3, 1); step(1); p2.kill(); step(130);
    out.training = [p2.hp === hp, g.sharedLives, g.scene].join();
    enter(1); out.leaves = g.players.map((p) => !!p.godMode).join();
    // One life, in co-op: no partner to the rescue, no pool to draw on.
    start('tag', 'daily', { oneLife: true }); enter(2); quiet();
    out.oneLife = [lives().hud]; die(); out.oneLife.push(g.scene);
    start('duo', 'daily', { oneLife: true }); enter(2); quiet();
    out.duoLife = [lives().hud]; die(g.players[1]); step(200); out.duoLife.push(g.players[1]._duoDownT, g.scene);
    return out;
});
check('EASY protects both fighters', both['tag EASY'] === '0.5,0.5' && both['duo EASY'] === '0.5,0.5', `${both['tag EASY']} / ${both['duo EASY']}`);
check('the daily rules reach both fighters', both['tag daily'] === '2,2,2,2,0.55,0.55' && both['duo daily'] === both['tag daily'], `${both['tag daily']} / ${both['duo daily']}`);
check('nobody dies in Training, either player', both.training === 'true,6,play' && both.leaves === 'false,false', `${both.training}; after: ${both.leaves}`);
check('one life in TAG: the first death ends the run', both.oneLife.join() === 'LIVES X0,gameOver', both.oneLife.join());
check('one life in DUO: a fallen fighter stays down', both.duoLife.join() === 'LIVES X0,-1,play', both.duoLife.join());

// --- DUO: one score, and a full pool for the next run ---
const duo = await page.evaluate(() => {
    const g = window.__game, out = {};
    start('duo'); quiet();
    const [p1, p2] = g.players;
    kill(p1, 2); const own = p1.score;
    kill(p2, 3); step(2);
    const shots = p1.shotsFired;
    p2.shotsFired += 7; step(1);
    out.shots = g.player.shotsFired - shots;
    out.team = { own, now: g.player.score, hud: readScreen().find((s) => /^\d{6}$/.test(s)), kills: g.player.kills, stage: g.stageStats.kills };
    clearStage();
    out.each = [g.coopStageStats.clippyKills, g.coopStageStats.bonziKills];
    // An engine stage: the game over screen and CONTINUE use the team's points.
    // (Such a stage starts with three lives at least, so the pool is emptied inside it.)
    g.player.score = 10000; enter(7); g.sharedLives = 0;
    const team = g._beatEmUp.players;
    team[0].score = 1000; team[1].score = 600;
    for (const q of team) { q.iframes = 0; q.rageUsedThisStage = true; q.hp = 1; g._beatEmUp._hitPlayer(1, q); }
    step(60);
    out.over = [g.scene, readScreen().find((s) => /^\d{6}$/.test(s))].join();
    g.gameOverIndex = 0; step(1, 'start');
    out.cont = g.player.score + g._beatEmUp.players.reduce((n, q) => n + q.score, 0);
    enter(2);
    for (let i = 0; i < 6; i++) { quiet(); g.players[0].iFrames = 9999; die(g.players[1], 260); }
    out.spent = lives().hud;
    g.player.score = 40000;
    quit(); start('duo');
    out.next = { ...lives(), score: g.player.score };
    return out;
});
const { team, next } = duo;
check('DUO: the partner\'s points and kills count', team.now >= team.own + 330 && +team.hud === team.now && team.kills === 5 && team.stage === 5,
    JSON.stringify(team));
check('DUO: accuracy counts both guns', duo.shots === 7, `${duo.shots} of the partner's 7 shots`);
check('DUO: each fighter still gets credit for their own kills', duo.each.join() === '2,3', duo.each.join());
check('DUO: game over and CONTINUE use the whole team\'s points', duo.over === 'gameOver,011600' && duo.cont === 5800, `${duo.over}, then ${duo.cont}`);
check('DUO: the next run starts with six lives', duo.spent === 'LIVES X0' && next.hud === 'LIVES X6' && next.corner === 'X6' && next.score === 0,
    `${duo.spent}, then ${next.hud} ${next.corner}, score ${next.score}`);

// --- an engine stage picked on its own: no fighters exist until it is won ---
const picked = await page.evaluate(() => {
    const g = window.__game, out = {};
    const pick = (mode, n) => {
        g.transition = 0; g.transitionTarget = null; g._restartRun();
        coop(mode); menu('stageSelect');
        g.stageSelectIndex = g._stageSelectList().indexOf(n); step(1, 'start'); toPlay();
    };
    const win = () => {
        const e = g._turretArena || g._beatEmUp;
        for (let i = 0; i < 4000 && !g._stageCredited; i++) {
            if (g._turretArena) {
                if (!e.voltron) { e.waveIdx = 4; e.monsters.length = 0; e._spawnVoltron(); }
                if (!e.voltron._deathTriggered) { e.voltron.hp = 0; e._triggerVoltronDeath(0); }
            } else for (const x of e.enemies) x.alive = false;
            step(1);
        }
    };
    // Won, then paused to look at the options, with the last stage drawn behind.
    pick('duo', 25); win();
    // DUO gives player 1 every key back for the menu. In its first fifth of a second nothing
    // counts there: it is meant for the fight (r735-held-keys.mjs).
    step(1, 'pause'); step(20);
    g.pauseIndex = g._pauseOptions().indexOf('OPTIONS'); step(1, 'start');
    try { out.menu = g.scene; readScreen(); } catch (e) { out.menu = e.message; }
    // The next stage is Bonzi's alone. The engine's kills are nobody's here.
    pick('tag', 7);
    g._beatEmUp.player.kills = 9; win();
    out.engine = [g.coopStageStats.clippyKills, g.coopStageStats.bonziKills].join();
    enter(8); quiet();
    step(1, 'tag'); step(100); quiet(); kill(g.player, 2); clearStage();
    out.each = [g.coopStageStats.clippyKills, g.coopStageStats.bonziKills].join();
    return out;
});
check('DUO: an engine stage picked on its own can be paused after the win', picked.menu === 'options', picked.menu);
check('TAG: nobody gets a solo trophy for an engine stage', picked.engine === '0,0', `Clippy, Bonzi: ${picked.engine}`);
check('TAG: its kills are not credited to Clippy in the stage after', picked.each === '0,2', `Clippy, Bonzi: ${picked.each}`);

// --- TAG: nothing left over from the last run ---
const stale = await page.evaluate(() => {
    const g = window.__game, out = {};
    start('tag'); quiet();
    g.player.score = 40000; g.sharedLives = 1;
    step(1, 'tag'); step(100);
    quit(); out.menu = [g.scene, g.sharedLives, g.activePlayerIdx, g.tagCooldownT].join();
    start('tag'); quiet();
    out.lead = [g.player.character, g.player.score, g.sharedLives].join();
    step(1, 'tag'); step(100);
    out.partner = [g.player.character, g.player.score, g.sharedLives].join();
    // And co-op off means one ordinary fighter again.
    quit(); menu('toggleCoop'); menu('toggleCoop');
    menu('start'); step(32); step(1, 'pause'); toPlay();
    const t = readScreen();
    out.solo = [g.coopMode, g.player.character, g.players[1], t.find((s) => /^X\d+$/.test(s)), t.some((s) => /^LIVES/.test(s))].join();
    return out;
});
check('the next TAG run starts as Clippy with a full pool', stale.lead === 'clippy,0,6', `${stale.lead} (title: ${stale.menu})`);
check('and its partner arrives without old points', stale.partner === 'bonzi,0,6', stale.partner);
check('solo is unchanged', stale.solo === 'false,clippy,,X3,false', stale.solo);
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));

await browser.close();
process.exit(fails.length ? 1 : 0);
