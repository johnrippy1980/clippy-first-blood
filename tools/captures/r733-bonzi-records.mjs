// R733: what is kept of a run with Bonzi, and that every record says whose it is.
//
// He is slower on his feet, so against Clippy's times he would never set one: his ghost,
// his best times and his way through the campaign are his own. On the boards both play for
// the same places, and his rows are marked. The mark is the first entry of the run's
// trail, which is signed, so the test asks the server's own code whether it takes it.
// @probe-timeout 60000
import { chromium } from 'playwright';
import { validateRun, malformed } from '../../api/_validate.js';

const fails = [], errors = [], posts = [];
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) fails.push(name);
};
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1024, height: 768 } })).newPage();
page.on('pageerror', (e) => errors.push(e.message));
const entries = [{ name: 'ABCDEFGH', score: 9000, time_frames: 9000, stages_cleared: 120, bonzi: true }, { name: 'CLP', score: 8000, time_frames: 9500, stages_cleared: 9, bonzi: false }, { name: 'OLD', score: 7000, time_frames: 9900, stages_cleared: 8 }];
await page.route('**/api/runs**', (r) => {
    if (r.request().method() === 'POST') posts.push(r.request().postDataJSON());
    return r.fulfill({ json: { ok: true, verified: true, rank: 1, total: 3, entries } });
});
await page.route('**/src/pixelfont.js', async (route) => {
    const r = await route.fetch();
    const log = "\n if (globalThis.__text && s) globalThis.__text.push({ s: String(s).toUpperCase(), x, y, color: arguments[4] });";
    await route.fulfill({ response: r, body: (await r.text()).replace(/(export function drawText(?:Outlined)?\([^{]*\{)/g, `$1${log}`) });
});
const open = async () => {
    await page.goto('http://localhost:8765/', { waitUntil: 'commit' });
    await page.waitForFunction(() => window.__game?.scene === 'title', null, { timeout: 40000 });
    await page.evaluate(async () => {
        const mods = await Promise.all(['input', 'achievements', 'options', 'ghost', 'sprites', 'leaderboard'].map((m) => import(`/src/${m}.js`)));
        const g = window.__game;
        Object.assign(window, { g, input: mods[0].input, achievements: mods[1].achievements, options: mods[2].options, ghost: mods[3].ghost, sprites: mods[4].sprites, leaderboard: mods[5].leaderboard });
        const real = g.tick.bind(g); g.tick = () => {};
        window.tick = (n = 1, a = null) => { for (let i = 0; i < n; i++) { input.update(); if (a && !i) input.pressed.add(a); real(); input.endFrame(); mods[0].input2.endFrame(); } };
        window.go = (scene) => { g.transition = 0; g.transitionTarget = null; g._menuReturnScene = 'mainMenu'; g.scene = scene; };
        window.texts = (draw = () => g.render()) => { window.__text = []; draw(); const t = window.__text; window.__text = null; return t; };
        window.toPlay = () => { for (let i = 0; i < 1500 && !(/Play$|^play$/.test(g.scene) && !g.transition); i++) tick(1, i % 40 === 39 ? 'start' : null); return g.scene; };
        window.enter = (n, warped = false) => { go('stageCard'); g._runWarped = warped; g._startStage(n); return toPlay(); };
        window.menu = (action) => { go('mainMenu'); g.mainMenuIndex = g._mainMenuItems().findIndex((i) => i.action === action); tick(1, 'shoot'); };
        window.cont = () => g._mainMenuItems().find((i) => i.action === 'continue')?.label;
        // The stage is won, as when its boss is down; waits until it has been counted.
        window.clear = (time) => { if (time) g.stageTime = time; g._onStageClear(); for (let i = 0; i < 900 && g.scene !== 'stageClear'; i++) tick(); for (let i = 0; i < 30; i++) tick(); return g.scene; };
    });
};
await open();

// ---- a fresh save where Clippy has finished the game and Bonzi has done nothing yet ----
await page.evaluate(() => { achievements.stats.bonziDefeated = true; achievements.unlocked.add('clear_game'); g.unlockedStage = 13; achievements.stats.furthestStage = 13; achievements.stats.bestTimeTrialTime = 1000; achievements.stats.bestBossRushTime = 5000; achievements._save(); });

// ---- CONTINUE ----
const cont = await page.evaluate(() => {
    const out = [cont()]; options.set('hero', 'bonzi'); out.push(cont());
    achievements.stats.bonziStagesCleared.add(1).add(2).add(3); out.push(cont());
    achievements.stats.bonziStagesCleared.add(25); out.push(cont());
    // Begun at stage 5 from STAGE SELECT: on from there, and at the end back to what is missing.
    const from = (...n) => { achievements.stats.bonziStagesCleared.clear(); for (const s of n) achievements.stats.bonziStagesCleared.add(s); out.push(cont()); };
    from(5); from(1, 5, 6); from(5, 6, 7, 8, 9, 10, 11, 12, 13);
    achievements.stats.bonziStagesCleared.clear(); return out;
});
check('CONTINUE goes by how far this hero has come', cont.map((c) => c?.slice(16)).join() === '13,01,3B,04,06,02,01', cont.join(' | '));

// ---- the trail of a run says who ran, and the server takes it ----
const trails = await page.evaluate(async () => {
    const out = {};
    for (const hero of ['clippy', 'bonzi']) {
        options.set('hero', hero); menu('start'); out[hero] = JSON.stringify(g.runCheckpoints); g._restartRun();
        // Endless, 80 waves deep: the server takes no more than 64 entries.
        g.endlessMode = true; g._endless = { wave: 81, cleared: 80, trail: Array.from({ length: 80 }, (_, i) => ({ key: `wave${i + 1}`, frame: (i + 1) * 900 })) };
        g.totalTime = 80 * 900 + 50; g.player = { score: 4000 }; g._runDifficulty = null; g._endlessSubmitted = false;
        g._submitEndlessRun();
        await new Promise((r) => setTimeout(r, 400)); g._restartRun();
    }
    return out;
});
check('a new run of his begins with his mark, Clippy\'s with nothing', trails.bonzi === '[{"key":"bonzi","frame":0}]' && trails.clippy === '[]', `${trails.bonzi}, ${trails.clippy}`);
const endless = posts.filter((p) => p.mode === 'endless'), of = (p) => `${p?.checkpoints[0].key} ... ${p?.checkpoints.at(-1).key}, ${p?.checkpoints.length} entries: ${p && (malformed(p) || validateRun(p).reason || 'taken')}`;
check('a long ENDLESS run is taken with the mark and without', endless.length === 2 && endless.every((p) => !malformed(p) && validateRun(p).verified && p.checkpoints.length <= 64) && endless[1].checkpoints[0].key === 'bonzi' && endless[0].checkpoints[0].key === 'wave18', endless.map(of).join('; '));

// ---- best times: one for each ----
const trial = await page.evaluate(async () => {
    const out = [];
    for (const [hero, n, time] of [['bonzi', 17, 1500], ['bonzi', 17, 1700], ['clippy', 17, 1200], ['clippy', 17, 900], ['bonzi', 24, 8000]]) {
        options.set('hero', hero); g._restartRun(); enter(n, true); g._modeNewBest = null; clear(time);
        out.push(`${hero} ${n}: ${g._modeNewBest ? 'new best' : '-'} ${achievements.stats.bestTimeTrialTime}/${achievements.stats.bonziBestTimeTrialTime} ${achievements.stats.bestBossRushTime}/${achievements.stats.bonziBestBossRushTime}`);
        await new Promise((r) => setTimeout(r, 100));
    }
    return out;
});
check('each hero has a best time of his own in TIME TRIAL and BOSS RUSH', trial.join(', ') === 'bonzi 17: new best 1000/1500 5000/0, bonzi 17: - 1000/1500 5000/0, clippy 17: - 1000/1500 5000/0, clippy 17: new best 900/1500 5000/0, bonzi 24: new best 900/1500 5000/8000', trial.join(', '));
const timed = posts.filter((p) => p.mode === 'timeTrial');
check('his times go to the board with his mark', timed.length === 4 && timed.map((p) => p.checkpoints.map((c) => c.key).join('+')).join() === 'bonzi+timeTrial,bonzi+timeTrial,timeTrial,timeTrial' && timed.every((p) => validateRun(p).verified), timed.map(of).join('; '));
const stats = await page.evaluate(() => { go('mainMenu'); menu('stats'); tick(3); return texts().map((t) => t.s); });
check('STATS shows both', stats.some((s) => /^0?0:15.* \/ BONZI 0?0:25/.test(s)) && stats.some((s) => / \/ BONZI /.test(s) && /01:23/.test(s)), stats.filter((s) => /BONZI/.test(s)).join(' | '));

// ---- his stages count for him alone, and none of it is co-op ----
const credit = await page.evaluate(() => {
    const coop = () => JSON.stringify(Object.entries(achievements.stats).filter(([k]) => /^(?:coop|duo)/.test(k)).map(([k, v]) => [k, v instanceof Set ? [...v] : v])), before = coop();
    options.set('hero', 'clippy'); g._restartRun(); enter(1); clear(); const clippys = [...achievements.stats.bonziStagesCleared].join();
    options.set('hero', 'bonzi'); g._restartRun(); enter(1); clear();
    return { clippys, his: [...achievements.stats.bonziStagesCleared].join(), untouched: coop() === before, next: cont() };
});
check('a cleared stage counts for the one who played it', credit.clippys === '' && credit.his === '1' && credit.next === 'CONTINUE: STAGE 02', JSON.stringify(credit));
check('and moves no counter of co-op', credit.untouched);

// ---- his ghost beside Clippy's ----
const ghosts = await page.evaluate(() => {
    const out = {}; options.set('showGhost', true);
    const race = (hero, time) => { options.set('hero', hero); g._restartRun(); enter(2); const had = ghost.playing; const run = (n) => { for (let i = 0; i < n; i++) { g.player.x += 2; tick(); } }; run(48); let art = null; if (had) { const real = sprites.draw.bind(sprites); const seen = []; sprites.draw = (c, k, ...a) => { seen.push(k); return real(c, k, ...a); }; g._drawGhost(g.ctx); sprites.draw = real; art = seen[0]; } run(42); clear(time); return { had, art }; };
    out.first = [race('clippy', 1000).had, race('bonzi', 1300).had]; out.times = [ghost.bestTime(2), ghost.bestTime('2:bonzi')];
    out.again = [race('clippy', 990), race('bonzi', 1290)]; out.after = [ghost.bestTime(2), ghost.bestTime('2:bonzi')];
    const strip = (hero) => { options.set('hero', hero); go('stageSelect'); g.stageSelectIndex = g._stageSelectList().indexOf(2); return texts().map((t) => t.s).find((s) => /GHOST BEST/.test(s)); };
    out.strip = [strip('clippy'), strip('bonzi')]; options.set('showGhost', false);
    return out;
});
check('each hero races his own ghost', String(ghosts.first) === 'false,false' && String(ghosts.times) === '1000,1300' && String(ghosts.after) === '990,1290', JSON.stringify([ghosts.first, ghosts.times, ghosts.after]));
check('and it looks like him', /clippy/.test(ghosts.again[0].art) && /bonzi/.test(ghosts.again[1].art), `${ghosts.again[0].art}, ${ghosts.again[1].art}`);
check('STAGE SELECT shows the pace of the one who plays', /16/.test(ghosts.strip[0]) && /21/.test(ghosts.strip[1]), ghosts.strip.join(', '));

// ---- the boards ----
const board = await page.evaluate(async () => {
    go('mainMenu'); menu('leaderboard'); await new Promise((r) => setTimeout(r, 500)); tick(2);
    return texts().filter((t) => t.y >= 70 && t.y < 100);
});
const marks = board.filter((t) => t.s === 'BONZI');
check('on the boards his rows say BONZI, the others nothing', marks.length === 1 && marks[0].y === board.find((t) => t.s === 'ABCDEFGH')?.y && marks[0].x >= 28 + 18 + 8 * 6, board.map((t) => t.s).join(' '));

// ---- the card to share ----
const card = await page.evaluate(async () => {
    const { buildShareCanvas } = await import('/src/sharecard.js');
    const asked = [], real = sprites.images.get.bind(sprites.images); sprites.images.get = (k) => { asked.push(k); return real(k); };
    const line = (hero) => texts(() => buildShareCanvas({ hero, name: 'AAA', path: 'SURVIVOR', rank: 'A', time: '20:00', score: 1, kills: 1, maxCombo: 1, deaths: 0 })).map((t) => t.s).find((s) => /PATH/.test(s));
    const out = [line('bonzi'), line('clippy')]; sprites.images.get = real; return { lines: out, art: asked.filter((k) => /ending/.test(k)) };
});
check('the card to share names him and shows him', card.lines.join(' | ') === 'BONZI: AAA  PATH: SURVIVOR | RUN BY AAA  PATH: SURVIVOR' && card.art[0] === 'ending_bonzi' && card.art.includes('ending'), `${card.lines.join(' | ')}; ${card.art}`);

// ---- HOSTILE TAKEOVER: the whole campaign, over several evenings ----
const trophy = await page.evaluate(() => { for (const n of [1, 2, 3, 25, 4, 23, 5, 6]) achievements.stats.bonziStagesCleared.add(n); achievements._save(); achievements.update({}); return achievements.unlocked.has('bonzi_campaign'); });
await open();
const later = await page.evaluate(() => {
    const kept = achievements.stats.bonziStagesCleared.size, times = [achievements.stats.bonziBestTimeTrialTime, achievements.stats.bonziBestBossRushTime], at = cont();
    for (const n of [7, 8, 9, 10, 11, 12]) achievements.stats.bonziStagesCleared.add(n); achievements.update({}); const almost = achievements.unlocked.has('bonzi_campaign');
    achievements.stats.bonziStagesCleared.add(13); achievements.update({});
    return { kept, times, at, almost, done: achievements.unlocked.has('bonzi_campaign'), end: cont(), hero: g.hero };
});
check('his way through the campaign is kept, and all of it earns HOSTILE TAKEOVER', !trophy && later.kept === 8 && !later.almost && later.done && later.hero === 'bonzi' && later.at === 'CONTINUE: STAGE 07' && later.end === 'CONTINUE: STAGE 13', JSON.stringify(later));
check('and so are his times', String(later.times) === '1500,8000', String(later.times));
check('no errors', !errors.length, errors.slice(0, 3).join(' | '));

await browser.close();
process.exit(fails.length ? 1 : 0);
