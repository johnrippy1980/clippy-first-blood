// R728: a daily or ranked run has to keep to its own rules to count.
//  - ONE LIFE. NO CONTINUES. offered a continue, and RESTART STAGE healed for free
//  - the engine stages (3B, 4B, 6, 7, 9) ignored the day's rules
//  - playing on EASY and switching to NORMAL before the end posted as ranked
//    (restarting the stage on NORMAL is fine: nothing of the EASY attempt is kept)
//  - RESTART STAGE kept the points, so stage 1 could be farmed for score
//  - CONTINUE in Endless kept every relic and submitted again
//
// Runs start from the real menus. The test then steps the game's own tick.
// Nothing leaves this machine: /api is intercepted.
// @probe-timeout 90000
import { chromium } from 'playwright';

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
const errors = [], posts = [];
page.on('pageerror', (e) => errors.push(e.message));
const fails = [];
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) fails.push(name);
};
await page.route('**/api/runs**', (route) => {
    if (route.request().method() === 'POST') posts.push(route.request().postDataJSON());
    route.fulfill({ json: { ok: true, verified: true, rank: 1, total: 1, entries: [] } });
});
// Keep a copy of every string the game draws, to read the menus as a player does.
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
    const g = window.__game;
    window.__achievements.unlocked.add('clear_game');       // opens the daily, Endless and the rest
    window.__achievements.stats.bonziDefeated = true;       // and co-op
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
    window.engine = () => g._turretArena || g._doomEngine || g._fpsArena || g._beatEmUp;
    window.readScreen = () => { window.__text = []; g.render(); const t = window.__text; window.__text = null; return t; };
    window.toPlay = () => { for (let i = 0; i < 900 && !(/Play$|^play$/.test(g.scene) && g.transition === 0); i++) step(1, i % 40 === 39 ? 'start' : null); };
    window.enter = (n) => { g.scene = 'stageCard'; g._startStage(n); toPlay(); };
    // Leave whatever is running, then pick an entry from the main menu.
    window.launch = (action, mods = null) => {
        g.transition = 0; g.transitionTarget = null; g._restartRun();
        step(2); step(1, 'start'); step(2);
        g.mainMenuIndex = g._mainMenuItems().findIndex((i) => i.action === action);
        step(1, 'start'); step(2);
        if (action === 'daily') {
            step(1, 'start');
            // The date picks the challenge; the test picks the rules.
            g.dailyChallenge = { ...g.dailyChallenge, name: 'TEST DAY', mods };
        }
        if (g.transition) step(32);
        if (g.scene === 'story') { step(1, 'pause'); }
        toPlay();
    };
    // A real, final hit on whoever is on screen, then wait for the outcome.
    window.die = (frames = 150) => {
        const p = g.player;
        p.secondChanceUsed = true; p.rageUsedThisStage = true; p.rageFrames = 0; p.iFrames = 0; p.shieldActive = false; p.hp = 0.1;
        p.hurt(9, 1);
        step(frames);
    };
    window.openPause = (enter = () => step(1, 'pause')) => {
        enter();
        g._pauseAnim = 99;                                  // the panel unfolds as it is drawn; take it as open
        return readScreen();
    };
    window.choose = (label) => {                            // move to a pause row with the keys, then confirm
        for (let i = 0; i < 9; i++) {
            const rows = readScreen(), at = rows.indexOf(label);
            if (at < 0) return false;
            if (rows[at - 1] === '<') { step(1, 'start'); if (window.__game._pauseArmed) step(1, 'start'); return true; }
            step(1, 'down');
        }
        return false;
    };
});

// --- ONE LIFE. NO CONTINUES. ---
const life = await page.evaluate(() => {
    const g = window.__game, out = {};
    launch('daily', { oneLife: true });
    out.pause = openPause().filter((s) => /^[A-Z ]{6,}$/.test(s));
    out.resumed = choose('RESUME') && g.scene;
    g.player.score = 40000;
    die();
    out.scene = g.scene;
    step(60);
    out.over = readScreen();
    step(1, 'start'); step(2);
    out.after = g.scene; out.daily = g.dailyMode;
    // Quitting from the pause menu still works with one row fewer.
    launch('daily', { oneLife: true });
    openPause();
    out.quit = choose('QUIT TO TITLE') && g.scene;
    return out;
});
check('one life: the first death ends the run', life.scene === 'gameOver', life.scene);
check('one life: no CONTINUE is offered', !life.over.includes('CONTINUE') && !life.over.some((s) => /RESTORES|-50%/.test(s)), life.over.filter((s) => /CONTINUE|RESTORES|-50|QUIT/.test(s)).join(' | '));
check('one life: the screen says why', life.over.some((s) => s.includes('NO CONTINUES')));
check('one life: confirming returns to the title', life.after === 'title' && !life.daily, `${life.after}, daily ${life.daily}`);
check('one life: the pause menu has no RESTART STAGE', !life.pause.includes('RESTART STAGE') && life.pause.includes('OPTIONS'), life.pause.join(' | '));
check('one life: RESUME and QUIT TO TITLE still work', life.resumed === 'play' && life.quit === 'title', `${life.resumed}, ${life.quit}`);

// --- the day's rules on the engine stages ---
const STAGES = [[25, 'HOLD THE LINE'], [23, 'BLOCK 11'], [6, 'BALLMER OFFICE'], [7, 'BALLMER ARENA'], [9, 'KEYNOTE CORRIDOR']];
const rules = await page.evaluate((stages) => {
    const g = window.__game, out = {};
    const look = (n) => {
        enter(n);
        const e = engine();
        // Let the first enemies arrive, then note their health.
        for (let i = 0; i < 400 && !(e.monsters?.length || e.enemies?.length || e.turrets?.length || e.core || e.entities?.some((x) => x.maxHp)); i++) { e.player.iframes = 99; step(1); }
        const foe = e.monsters?.[0] || e.enemies?.[0] || e.turrets?.[0] || e.core || e.entities?.find((x) => x.kind === 'clone' && x.maxHp);
        if (g._turretArena) e._spawnVoltron();              // one boss, to compare its health as well
        return { lives: e.player.lives, hearts: e.player.maxHp, hp: e.player.hp, foe: foe?.hp, boss: e.voltron?.hp,
            guns: e.entities?.filter((x) => x.kind === 'weapon').length, keys: e.entities?.filter((x) => x.kind === 'key').length };
    };
    const day = (mods) => { launch('daily', mods); const r = {}; for (const [n] of stages) r[n] = look(n); return r; };
    launch('start');
    out.normal = {}; for (const [n] of stages) out.normal[n] = look(n);
    out.plain = day({ lowGravity: true });
    out.ironMan = day({ oneLife: true, doubleDamage: true });
    out.cannon = day({ glassCannon: true });
    out.bare = day({ noPickups: true });
    // And one real death each.
    launch('daily', { oneLife: true });
    out.deaths = {};
    for (const [n] of stages) {
        enter(n);
        const e = engine(), p = e.player;
        p.iframes = 0; p.rageFrames = 0; p.rageUsedThisStage = true; p.hp = 1;
        if (e._bossProjectileHit) e._bossProjectileHit({ damage: 1 }); else (e._damagePlayer || e._hitPlayer).call(e, 1);
        step(40);
        out.deaths[n] = [g.scene, readScreen().includes('CONTINUE')];
    }
    return out;
}, STAGES);
for (const [n, name] of STAGES) {
    const { normal, plain, ironMan, cannon, bare } = rules, N = normal[n];
    check(`${name}: a normal run is unchanged`, N.lives === 3 && N.hearts === 6 && plain[n].lives === 3 && plain[n].hearts === 6 && plain[n].foe === N.foe, JSON.stringify([N, plain[n]]));
    check(`${name}: one life means one life`, ironMan[n].lives === 0 && rules.deaths[n][0] === 'gameOver' && !rules.deaths[n][1],
        `${ironMan[n].lives} spare, after a death: ${rules.deaths[n].join(', continue ')}`);
    check(`${name}: double damage halves the hearts`, ironMan[n].hearts === 3 && ironMan[n].hp === 3, `${ironMan[n].hp}/${ironMan[n].hearts}`);
    check(`${name}: GLASS CANNON cuts both ways`, cannon[n].hearts === 3 && cannon[n].foe === Math.ceil(N.foe / 2) && cannon[n].lives === 3, `${cannon[n].hearts} hearts, enemy ${N.foe} -> ${cannon[n].foe}`);
    if (n === 25) check(`${name}: GLASS CANNON halves the boss too`, N.boss > 0 && cannon[n].boss === Math.ceil(N.boss / 2) && plain[n].boss === N.boss, `${N.boss} -> ${cannon[n].boss}`);
    if (n === 23) check(`${name}: BARE HANDS leaves the guns out and the keys in`, N.guns > 0 && bare[n].guns === 0 && bare[n].keys === N.keys && N.keys > 0, `${bare[n].guns} guns, ${bare[n].keys} keys`);
}

// --- difficulty is what was played, not what the menu says at the end ---
async function finish(setup) {
    posts.length = 0;
    const toasts = await page.evaluate(async (src) => {
        const g = window.__game;
        window.__options.set('difficulty', 'normal');
        g._unlockToasts = [];
        (0, eval)(`(${src})`)(g, window.__options);
        // Stand in for the stages in between and arrive at the results.
        [1, 2, 3, 25, 4, 23, 5, 6, 7, 8, 9, 10, 11, 12, 13].forEach((s) => { g.runStats.stagesCleared.add(s); g.runCheckpoints.push({ key: 'stage' + s, frame: g.totalTime += 3000 }); });
        g.scene = 'stageClear'; g.transition = 0;
        g._fadeTo('gameComplete');
        step(33);
        await new Promise((r) => setTimeout(r, 400));       // the submit is asynchronous
        const t = g._unlockToasts.map((x) => `${x.title}: ${x.subtitle}`);
        window.__options.set('difficulty', 'normal');
        return t;
    }, setup.toString());
    return { boards: posts.map((p) => p.mode).sort().join(','), toasts };
}
const swapped = await finish((g, o) => { o.set('difficulty', 'easy'); launch('start'); o.set('difficulty', 'normal'); });
check('EASY switched to NORMAL before the end is not ranked', swapped.boards === '' && swapped.toasts.some((t) => /EASY.*NOT RANKED/.test(t)), `posted to: ${swapped.boards || 'nothing'}; ${swapped.toasts.join(' / ')}`);
const mixed = await finish((g, o) => { launch('start'); o.set('difficulty', 'hard'); enter(2); o.set('difficulty', 'normal'); enter(3); });
check('one stage on HARD is not ranked either', mixed.boards === '' && mixed.toasts.some((t) => /HARD.*NOT RANKED/.test(t)), `posted to: ${mixed.boards || 'nothing'}; ${mixed.toasts.join(' / ')}`);
const looked = await finish((g, o) => { launch('start'); o.set('difficulty', 'easy'); o.set('difficulty', 'normal'); enter(2); });
check('a run played on NORMAL throughout is ranked', looked.boards === 'any,weekly', `posted to: ${looked.boards || 'nothing'}`);
const next = await finish((g, o) => { o.set('difficulty', 'easy'); launch('start'); o.set('difficulty', 'normal'); launch('start'); });
check('the next run starts clean', next.boards === 'any,weekly', `posted to: ${next.boards || 'nothing'}`);
// RESTART STAGE throws the attempt away, so its difficulty goes with it. Not so
// for a stage that was already won, or an attempt that CONTINUE paid half for.
const redo = await finish((g, o) => { o.set('difficulty', 'easy'); launch('start'); o.set('difficulty', 'normal'); openPause(); choose('RESTART STAGE'); toPlay(); });
check('started on EASY by mistake, then restarted on NORMAL: ranked', redo.boards === 'any,weekly', `posted to: ${redo.boards || 'nothing'}; ${redo.toasts.join(' / ')}`);
const late = await finish((g, o) => { o.set('difficulty', 'easy'); launch('start'); enter(2); o.set('difficulty', 'normal'); openPause(); choose('RESTART STAGE'); toPlay(); });
check('restarting stage 2 does not clean a stage 1 won on EASY', late.boards === '' && late.toasts.some((t) => /EASY.*NOT RANKED/.test(t)), `posted to: ${late.boards || 'nothing'}`);
const paid = await finish((g, o) => {
    o.set('difficulty', 'easy'); launch('start'); g.player.lives = 0; g.player.score = 9000; g.enemies.enemies.length = 0; die();
    g.gameOverIndex = 0; step(3); step(1, 'start'); step(2);
    o.set('difficulty', 'normal'); openPause(); choose('RESTART STAGE'); toPlay();
});
check('nor does it clean points kept by CONTINUE on EASY', paid.boards === '' && paid.toasts.some((t) => /EASY.*NOT RANKED/.test(t)), `posted to: ${paid.boards || 'nothing'}`);

// --- RESTART STAGE ---
const restart = await page.evaluate(() => {
    const g = window.__game, out = { stage1: [] };
    launch('start');
    const earn = () => {
        for (const e of g.enemies.enemies.slice(0, 5)) {   // real kills, credited to the player
            const b = { x: e.x, y: e.y, vx: 1, vy: 0, damage: 99, weapon: 'MG', color: '#fff', hits: new Set() };
            g.player.onBulletHit(b, e, e.hurt(99, 1));
        }
        g.player.pickup('CLIPPY_TAG');
        step(5);
        return g.player.score;
    };
    const again = () => { openPause(); const ok = choose('RESTART STAGE'); toPlay(); return ok; };
    for (let i = 0; i < 3; i++) { const made = earn(), ok = again(); out.stage1.push([made, g.player.score, g.player.kills, g.player.tagsFound, ok]); }
    // Points brought in from earlier stages stay; so does a lost life.
    enter(2);
    g.player.score = 5000; g.player.kills = 30; g.player.tagsFound = 1;
    enter(3);
    g.player.lives = 1;
    earn(); again();
    out.stage3 = [g.player.score, g.player.kills, g.player.tagsFound, g.player.lives];
    // Kills made after a restart still reach the lifetime total.
    const lifetime = window.__achievements.stats.life;
    step(2); const from = lifetime.kills; g.player.kills += 4; step(2);
    out.lifetime = lifetime.kills - from;
    // An engine stage that is already won offers no restart, however it was paused.
    enter(6);
    engine().phase = 'doorApproach'; engine().doorT = 179; step(3);
    out.won = g._stageCredited;
    const rows = openPause(() => g._enterPauseFrom(g.scene));   // what switching tabs does
    out.wonPause = [rows.includes('RESUME'), rows.includes('RESTART STAGE')];
    return out;
});
check('restarting stage 1 cannot be farmed', restart.stage1.every(([made, s, k, t, ok]) => ok && made > 500 && s === 0 && k === 0 && t === 0), restart.stage1.map((r) => `${r[0]} -> ${r[1]}`).join(', '));
check('restarting keeps what earlier stages earned, and the lives lost', restart.stage3.join() === '5000,30,1,1', restart.stage3.join());
check('lifetime kills keep counting after a restart', restart.lifetime === 4, `${restart.lifetime} of 4`);
check('a cleared engine stage cannot be restarted for more points', restart.won && restart.wonPause.join() === 'true,false', `RESUME, RESTART STAGE: ${restart.wonPause}`);

// --- Endless ---
posts.length = 0;
const endless = await page.evaluate(async () => {
    const g = window.__game, out = {};
    launch('endless');
    g.runRelics.push('berserker', 'glassEdge'); g._applyRunRelics();
    g._endless.cleared = g._endless.wave = 11;
    g._endless.trail = Array.from({ length: 11 }, (_, i) => ({ key: 'wave' + (i + 1), frame: 100 * (i + 1) }));
    g.totalTime = 5000; g.player.lives = 0;
    out.damageBefore = g.player.relicDmgMult;
    die(); step(5);
    out.scene = g.scene; out.shown = readScreen().includes('CONTINUE');
    g.gameOverIndex = 0; step(1, 'start'); step(2);
    out.next = { scene: g.scene, wave: g._endless.wave, relics: g.runRelics.length, damage: g.player.relicDmgMult };
    await new Promise((r) => setTimeout(r, 300));
    return out;
});
check('Endless: the finished attempt is posted', endless.scene === 'gameOver' && posts.length === 1 && posts[0].stagesCleared === 11, `${posts.length} posts`);
check('Endless: CONTINUE starts over without the old relics', endless.shown && endless.next.scene === 'play' && endless.next.relics === 0 && endless.next.damage === 1,
    `wave ${endless.next.wave}, ${endless.next.relics} relics, damage x${endless.next.damage.toFixed(2)} (was x${endless.damageBefore.toFixed(2)})`);
for (const restarted of [false, true]) {
    posts.length = 0;
    const toasts = await page.evaluate(async (again) => {
        const g = window.__game;
        window.__options.set('difficulty', 'easy'); launch('endless');
        window.__options.set('difficulty', 'normal');
        if (again) { openPause(); choose('RESTART STAGE'); toPlay(); }
        g._unlockToasts = [];
        g._endless.cleared = g._endless.wave = 6; g._endless.trail = [{ key: 'wave1', frame: 100 }];
        g.player.lives = 0; die(); step(5);
        await new Promise((r) => setTimeout(r, 300));
        return g._unlockToasts.map((t) => t.subtitle).join();
    }, restarted);
    if (restarted) check('Endless: an attempt restarted on NORMAL is ranked', posts.length === 1 && posts[0].stagesCleared === 6, `${posts.length} posts; ${toasts}`);
    else check('Endless: EASY switched to NORMAL half way is not', posts.length === 0 && /EASY.*NOT RANKED/.test(toasts), `${posts.length} posts; ${toasts}`);
}
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));

await browser.close();
process.exit(fails.length ? 1 : 0);
