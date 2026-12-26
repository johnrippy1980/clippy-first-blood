// R728: the five campaign stages with their own engines (3B, 4B, 6, 7, 9) are
// part of the run. Time spent there, lives lost there and points earned there
// used to vanish, so a run full of deaths still ended as UNTOUCHABLE.
//
// Each stage is reached through its real intro. After that the test steps the
// game's own tick, so a busy machine cannot change the numbers.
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
// Keep a copy of every string the game draws, to read the panels as a player does.
await page.route('**/src/pixelfont.js', async (route) => {
    const r = await route.fetch();
    const log = "\n if (globalThis.__text && ctx.canvas.id === 'screen') globalThis.__text.push({ s: String(s).toUpperCase(), x, y });";
    await route.fulfill({ response: r, body: (await r.text()).replace(/(export function drawText(?:Outlined)?\([^{]*\{)/g, `$1${log}`) });
});
await page.goto('http://localhost:8765/', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__game && window.__game.scene === 'title', null, { timeout: 40000 });
await page.focus('#screen');
await page.evaluate(async () => {
    const { input } = await import('/src/input.js');
    const g = window.__game;
    // Hold the browser's own loop still; only step() moves the game from here.
    const tick = g.tick.bind(g);
    g.tick = () => {};
    window.step = (n = 1, press = null) => {
        for (let i = 0; i < n; i++) {
            input.update();
            if (press && i === 0) input.pressed.add(press);
            tick();
            input.endFrame();
        }
    };
    window.engine = () => g._turretArena || g._doomEngine || g._fpsArena || g._beatEmUp;
    // From the card between stages to a stage's first live frame.
    window.enter = (n) => {
        g.scene = 'stageCard';
        g._startStage(n);
        for (let i = 0; i < 900 && !(/Play$|^play$/.test(g.scene) && g.transition === 0); i++) step(1, i % 40 === 39 ? 'start' : null);
        return g.scene;
    };
    // The text on screen right now.
    window.readScreen = () => { window.__text = []; g.render(); const t = window.__text; window.__text = null; return t; };
    // Value printed on the same line as a label.
    window.valueOf = (label) => {
        const t = readScreen(), at = t.find((e) => e.s === label);
        return at ? t.filter((e) => e.y === at.y && e !== at).map((e) => e.s).join(' ') : null;
    };
    // Finish the current engine stage the way the engine itself does.
    window.finish = () => {
        const e = engine();
        for (let i = 0; i < 4000 && !g._stageCredited; i++) {
            if (g._turretArena) {
                e._introT = 0;
                if (!e.voltron) { e.waveIdx = 4; e.monsters.length = 0; e._spawnVoltron(); }
                if (e.voltron && !e.voltron._deathTriggered) { e.voltron.hp = 0; e._triggerVoltronDeath(0); }
            } else if (g._doomEngine) {
                const boss = e.entities.find((x) => x.kind === 'boss' && x.alive);
                if (boss) e._killEnemy(boss);
                if (e._exitTilePos) { e.player.x = e._exitTilePos.x; e.player.y = e._exitTilePos.y; }
            } else if (g._fpsArena) {
                if (e.phase !== 'clear' && e.phase !== 'doorApproach') { e.phase = 'doorApproach'; e.doorT = 170; }
            } else {
                for (const x of e.enemies) x.alive = false;
                e.scroll = e.targetScroll = Math.max(e.scroll, 0);
            }
            e.player.hp = e.player.maxHp;
            step(1);
        }
        return g._stageCredited;
    };
});

// A run already in progress: stage 5 done, 5000 points, 12 kills.
await page.evaluate(() => {
    const g = window.__game;
    enter(5);
    g.player.score = 5000; g.player.kills = 12; g.player.maxCombo = 7; g.player.shotsFired = 300;
    g.stageTime = 4000;
    step(1);
});

for (const [stage, name, hit] of [
    [25, 'HOLD THE LINE', (e) => e._bossProjectileHit({ damage: 1 })],
    [23, 'BLOCK 11', (e) => e._damagePlayer(1)],
    [6, 'BALLMER OFFICE', (e) => e._damagePlayer(1)],
    [7, 'BALLMER ARENA', (e) => e._hitPlayer(1)],
    [9, 'KEYNOTE CORRIDOR', (e) => e._damagePlayer(1)],
]) {
    const r = await page.evaluate(([n, hitSrc]) => {
        const g = window.__game, out = {};
        g.totalDeaths = 0; g.totalTime = 10000;
        out.scene = enter(n);
        out.startClock = g.stageTime;
        const from = g.totalTime;
        engine().player.iframes = 9999;                 // just let time pass
        step(300);
        out.ran = g.totalTime - from; out.stageClock = g.stageTime;
        // Lose one life to a real hit.
        const e = engine(), p = e.player;
        p.iframes = 0; p.rageFrames = 0; p.rageUsedThisStage = true; p.hp = 1;
        if (n === 25) p.lives = 0;                      // here his last one, to go through CONTINUE too
        (0, eval)(`(${hitSrc})`)(e);
        out.deaths = g.totalDeaths; out.lifetime = window.__achievements.stats.life.deaths;
        if (g.transitionTarget === 'gameOver') {        // see above
            step(40); out.over = g.scene; out.overScore = valueOf('SCORE');
            g.gameOverIndex = 0; step(1, 'start');
        }
        // Earn something, then clear the stage.
        const e2 = engine(), before = { score: g.player.score, kills: g.player.kills };
        for (const q of e2.players || [e2.player]) { q.score = 9000; q.kills = 22; }
        out.credited = finish();
        out.stageKills = g.stageStats.kills;
        const at = g.totalTime;
        out.earned = e2.player.score;                   // clearing can add a bounty
        out.killed = e2.player.kills;
        step(100); step(1, 'shoot'); step(2);           // off the clear screen
        out.clockOnClear = g.totalTime - at;
        out.gained = g.player.score - before.score; out.kills = g.player.kills - before.kills;
        return out;
    }, [stage, hit.toString()]);
    check(`${name}: the run clock runs`, r.ran === 300, `${r.ran} of 300 frames, scene ${r.scene}`);
    check(`${name}: the stage clock starts from zero`, r.startClock <= 30 && Math.abs(r.stageClock - r.startClock - 300) <= 1, `${r.startClock} -> ${r.stageClock}`);
    check(`${name}: a death counts`, r.deaths === 1, `${r.deaths} deaths on the run`);
    check(`${name}: its points and kills join the run once`, r.credited && r.gained === r.earned && r.gained >= 9000 && r.kills === r.killed,
        `${r.gained} of ${r.earned} points, ${r.kills} of ${r.killed} kills`);
    check(`${name}: the clock stops at the clear`, r.clockOnClear === 0, `${r.clockOnClear} frames on the clear screen`);
}

// Block 11 is the one engine stage with the full STAGE CLEAR panel.
const panel = await page.evaluate(() => {
    const g = window.__game;
    g.player.score = 5000; g.player.kills = 12;
    enter(23);
    step(180 - g.stageTime % 60);                       // a few seconds, not stage 4's time
    const p = engine().player;
    p.score = 12000; p.kills = 21;
    finish();
    const shown = Math.floor(g.stageTime / 60), mmss = `${Math.floor(shown / 60)}:${String(shown % 60).padStart(2, '0')}`;
    step(260);
    // The picture on both sides of the panel, then the same strips of his room and of stage 4.
    // It used to be told by the word HEALTH, but the HUD no longer lies under the results (R729).
    const ctx = document.getElementById('screen').getContext('2d');
    const sides = (draw) => {
        draw();
        const out = [];
        for (const x of [2, 238]) {
            const d = ctx.getImageData(x, 64, 16, 108).data;
            for (let i = 0; i < d.length; i += 4) out.push(d[i] + d[i + 1] + d[i + 2]);
        }
        const mean = out.reduce((a, b) => a + b, 0) / out.length;
        return out.map((v) => v - mean);
    };
    const like = (a, b) => {
        const dot = (p, q) => p.reduce((s, v, i) => s + v * q[i], 0);
        return +(dot(a, b) / Math.sqrt(dot(a, a) * dot(b, b) || 1)).toFixed(2);
    };
    const seen = sides(() => g.render()), room = like(seen, sides(() => engine().draw())), four = like(seen, sides(() => g._drawPlay()));
    return { scene: g.scene, room, four, time: valueOf('TIME'), kills: valueOf('KILLS'), score: valueOf('SCORE'), accuracy: valueOf('ACCURACY'),
        record: window.__achievements.stats.bestScore - g.player.score,
        want: { time: mmss, kills: String(p.kills), score: String(5000 + p.score).padStart(6, '0') } };
});
check('BLOCK 11: STAGE CLEAR shows its own time', panel.time === panel.want.time, `${panel.time}, expected ${panel.want.time}`);
check('BLOCK 11: STAGE CLEAR shows its own kills', panel.kills === panel.want.kills, `${panel.kills}, expected ${panel.want.kills}`);
check('BLOCK 11: STAGE CLEAR shows the run score with this stage in it', (panel.score || '').includes(panel.want.score), `${panel.score}, expected ${panel.want.score}`);
check('BLOCK 11: no accuracy is made up from another stage', panel.accuracy === '—', panel.accuracy);
check('BLOCK 11: its own room is behind the panel, not stage 4', panel.room > 0.9 && panel.four < 0.6, `like his room ${panel.room}, like stage 4 ${panel.four}`);
check('BLOCK 11: the high score counts it right away', panel.record >= 0, `${panel.record} against the run score`);

// The game over screen adds the stage in progress to what the run already had.
const over = await page.evaluate(() => {
    const g = window.__game;
    g.player.score = 30000; g.player.kills = 40; g.player.maxCombo = 9;
    enter(7);
    const p = engine().player;
    p.score = 900; p.kills = 3; p.lives = 0; p.hp = 1; p.iframes = 0; p.rageUsedThisStage = true;
    g.totalDeaths = 0;
    g.gameOverIndex = 1;                                // the last game over was left on QUIT TO TITLE
    engine()._hitPlayer(1);
    step(120);
    const seen = { scene: g.scene, score: valueOf('SCORE'), kills: valueOf('KILLS'), deaths: g.totalDeaths };
    step(1, 'start');
    return { ...seen, next: g.scene, after: (g.player?.score || 0) + (engine()?.player.score || 0) };
});
check('game over in an engine stage shows the whole run', over.score === '030900' && over.kills === '43', `score ${over.score}, kills ${over.kills}`);
check('the last life counts as one death', over.scene === 'gameOver' && over.deaths === 1, `${over.scene}, ${over.deaths}`);
check('and the screen opens on CONTINUE, whatever was chosen last time', over.next === 'beatPlay', over.next);
check('CONTINUE there halves the whole run', over.after === 15450, `${over.after}`);

// Lifetime totals keep counting kills made in an engine stage mid-campaign.
const life = await page.evaluate(() => {
    enter(7);
    step(2);
    const s = window.__achievements.stats.life, from = s.kills;
    engine().player.kills += 5;
    step(2);
    return s.kills - from;
});
check('lifetime kills include engine stages', life === 5, `${life} of 5`);

// Picking an engine stage from Stage Select: nothing earlier to add to, but its
// points still carry into the next stage.
const picked = await page.evaluate(() => {
    const g = window.__game;
    g._restartRun(); g._runWarped = true;
    enter(23);
    engine().player.score = 3000;
    finish();
    const earned = engine().player.score;
    enter(5);
    return { earned, carried: g.player.score };
});
check('points from a stage picked on its own carry on', picked.carried === picked.earned, `${picked.carried} of ${picked.earned}`);

// Watching the ending without touching anything has to reach it. The card after
// MECHA-GATES moves on by itself, and used to land in Block 11.
const ending = await page.evaluate(() => {
    const g = window.__game;
    g.transition = 0; g._restartRun(); g._runWarped = true;
    enter(22);
    const e = engine();
    e.player.score = 4000;
    e.waveIdx = e.data.waves.length - 1; e.enemies.length = 0; e._spawnWave(e.waveIdx);
    for (let i = 0; i < 600 && !g._stageCredited; i++) { for (const x of e.enemies) x.alive = false; step(1); }
    for (let i = 0; i < 1500 && g.scene !== 'gameComplete' && g.currentStage === 22; i++) step(1);
    const at = `${g.scene} ${g.currentStage}`;
    step(200);   // R729: the painting has the first 2.5 seconds to itself, then the results come up by themselves
    return { at, score: readScreen().find((t) => /^SCORE/.test(t.s))?.s };
});
check('MECHA-GATES: the ending plays by itself, with results on it', ending.at === 'gameComplete 22' && /4000/.test(ending.score || ''), `${ending.at}, "${ending.score}"`);

// Best campaign times from before this release left these stages out, so nothing
// could ever beat them. They are retired once; new ones are kept.
const times = [];
for (const version of [705, 'current']) {
    await page.evaluate((v) => {
        window.__achievements._save();
        const d = JSON.parse(localStorage.getItem('clippy_achievements'));
        if (v !== 'current') d.schemaVersion = v;
        d.stats.bestCampaignTime = 20000; d.stats.bestCampaignRank = 'A'; d.stats.bestScore = 77000;
        window.__achievements._save = () => {};
        localStorage.setItem('clippy_achievements', JSON.stringify(d));
    }, version);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__achievements && window.__game, null, { timeout: 40000 });
    times.push(await page.evaluate(() => { const s = window.__achievements.stats; return [s.bestCampaignTime, s.bestCampaignRank, s.bestScore]; }));
}
check('an old best campaign time is retired, the rest of the save stays', times[0][0] === 0 && times[0][1] === 'A' && times[0][2] === 77000, JSON.stringify(times[0]));
check('a best campaign time from this release is kept', times[1][0] === 20000, JSON.stringify(times[1]));
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));

await browser.close();
process.exit(fails.length ? 1 : 0);
