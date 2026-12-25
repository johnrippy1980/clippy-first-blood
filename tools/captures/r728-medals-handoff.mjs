// R728: two rewards nobody could earn.
//  - the SECRET medal read a flag nothing set. It now means the stage's hidden
//    CLIPPY TAG (or the BFG on Floor 11), and stages that hide nothing, or have
//    no foes to clear, no longer show a medal they cannot give
//  - PERFECT HANDOFF read a counter nothing raised. It now counts tags in a row
//    where the fighter leaving landed a hit first
//
// Walls are broken with bullets, tags are picked up, hits land on real enemies.
// The test steps the game's own tick.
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
// Keep a copy of every string the game draws, to read the panels as a player does.
await page.route('**/src/pixelfont.js', async (route) => {
    const r = await route.fetch();
    const log = "\n if (globalThis.__text && ctx.canvas.id === 'screen') globalThis.__text.push({ s: String(s).toUpperCase(), x });";
    await route.fulfill({ response: r, body: (await r.text()).replace(/(export function drawText(?:Outlined)?\([^{]*\{)/g, `$1${log}`) });
});
const setup = () => page.evaluate(async () => {
    const { input } = await import('/src/input.js');
    const g = window.__game;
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
    window.enter = (n) => {
        g.scene = 'stageCard'; g._startStage(n);
        for (let i = 0; i < 900 && !(/Play$|^play$/.test(g.scene) && g.transition === 0); i++) step(1, i % 40 === 39 ? 'start' : null);
        g.enemies.enemies.length = 0; g.enemies.bullets.length = 0;
    };
    window.newRun = (mode) => {
        g.transition = 0; g.transitionTarget = null; g._restartRun();
        g.coopMode = mode === 'tag' || mode === 'duo'; g.duoMode = mode === 'duo'; g.sharedLives = g.coopMode ? 6 : 3;
    };
    window.shootAt = (x, y, p = g.player) => {
        p.bullets.push({ x, y, vx: 0.1, vy: 0, damage: 99, weapon: 'MG', color: '#fff', life: 20, hits: new Set() });
    };
    // Break the wall hiding `drop`, then walk onto what falls out.
    window.dig = (drop, who = g.player) => {
        const wall = g.pickups.walls.find((w) => w.alive && w.drop === drop);
        if (!wall) return false;
        shootAt(wall.x + 8, wall.y + 8);
        step(1);
        const item = g.pickups.pickups.find((p) => p.type === drop && Math.abs(p.x - wall.x) < 20);
        if (!item) return false;
        for (let i = 0; i < 5 && item.alive; i++) { who.x = item.x; who.y = item.y - 8; who.vy = 0; who.iFrames = 60; step(1); }
        return !item.alive;
    };
    // Win the stage and wait for the panel. Reports the medal row by label.
    window.clearAndRead = () => {
        if (g._doomEngine) {
            const e = g._doomEngine, boss = e.entities.find((x) => x.kind === 'boss' && x.alive);
            if (boss) e._killEnemy(boss);
            for (let i = 0; i < 300 && g.scene !== 'stageClear'; i++) { if (e._exitTilePos) { e.player.x = e._exitTilePos.x; e.player.y = e._exitTilePos.y; } step(1); }
        } else { g.boss = null; g._onStageClear(); }
        step(230);
        const t = readScreen(), row = {};
        for (const label of ['NO DMG', 'ALL FOES', 'SECRET']) {
            const at = t.find((e) => e.s === label);
            if (!at) { row[label] = 'not shown'; continue; }
            const [r, , b] = g.ctx.getImageData(Math.round(at.x) - 6, 152, 1, 1).data;   // the coin above the label
            row[label] = r === 0x40 && b === 0x48 ? 'missed' : 'earned';
        }
        return { row, xs: t.filter((e) => row[e.s]).map((e) => e.x) };
    };
});
const boot = async () => {
    await page.goto('http://localhost:8765/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__game && window.__game.scene === 'title', null, { timeout: 40000 });
    await setup();
};
await boot();

// --- SECRET ---
const secret = await page.evaluate(() => {
    const g = window.__game, out = {}, saved = (n) => window.__achievements.stats.stageMedals[n]?.secret;
    newRun(); enter(2);
    g.player.hp = 2;                                        // health stays on the ground at full hp
    out.other = [dig('LIFE'), clearAndRead().row.SECRET, saved(2)];
    enter(2);
    out.tag = [dig('CLIPPY_TAG'), clearAndRead().row.SECRET, saved(2)];
    enter(3);                                               // the tag from stage 2 is still on the HUD
    out.next = [g.player.tagsFound, clearAndRead().row.SECRET, saved(3)];
    // Lying in the open but out of reach, as on the secret stage.
    enter(14);
    const item = g.pickups.pickups.find((p) => p.type === 'CLIPPY_TAG');
    g.player.x = item.x; g.player.y = item.y; step(2);
    out.shelf = [!item.alive, clearAndRead().row.SECRET];
    // Every stage that has a panel: which medals does it offer?
    out.offers = {};
    for (const n of [1, 4, 5, 8, 10, 11, 12, 13, 18, 23, 16]) {
        newRun(); enter(n);
        out.offers[n] = Object.entries(clearAndRead().row).filter(([, v]) => v !== 'not shown').map(([k]) => k).join('+');
    }
    newRun(); enter(16);
    g._doomEngine.player.weapons.bfg.owned = true;
    out.bfg = clearAndRead().row.SECRET;
    return out;
});
check('breaking another wall is not the secret', secret.other.join() === 'true,missed,false', secret.other.join());
check('finding the hidden CLIPPY TAG earns SECRET', secret.tag.join() === 'true,earned,true', secret.tag.join());
check('a tag from an earlier stage does not count again', secret.next[0] === 1 && secret.next[1] === 'missed' && !secret.next[2], secret.next.join());
check('a tag on a high shelf counts', secret.shelf.join() === 'true,earned', secret.shelf.join());
check('Floor 11: the BFG is the secret', secret.bfg === 'earned', secret.bfg);
// Everything else offers all three.
const fewer = { 10: 'NO DMG', 18: 'NO DMG+ALL FOES', 23: 'NO DMG', 16: 'NO DMG+SECRET' };
const wrong = Object.keys(secret.offers).filter((n) => secret.offers[n] !== (fewer[n] || 'NO DMG+ALL FOES+SECRET'));
check('a stage only shows medals it can give', !wrong.length, wrong.map((n) => `stage ${n}: ${secret.offers[n]}`).join('; ') || 'all 11 panels');

// A first clear without damage: GHOST and BLOCK CLEARED unlock together, and
// their strip of icons is drawn over the middle of the medal row.
const strip = await page.evaluate(async () => {
    const { textWidth } = await import('/src/pixelfont.js');
    const g = window.__game;
    newRun(); enter(23); window.__achievements.unlocked.clear();
    const { row } = clearAndRead(), t = readScreen();
    const medal = t.find((e) => e.s === 'NO DMG'), news = t.find((e) => /^\+\d+ UNLOCKED$/.test(e.s));
    return { row: row['NO DMG'], news: news?.s, gap: medal && news ? Math.abs(medal.x - news.x) - (textWidth(medal.s) + textWidth(news.s)) / 2 : null };
});
check('an earned medal is not hidden by the new trophies', strip.row === 'earned' && strip.gap >= 0, JSON.stringify(strip));

await boot();
check('the SECRET medal survives a reload', await page.evaluate(() => window.__achievements.stats.stageMedals[2]?.secret === true));
const coop = await page.evaluate(() => {
    const g = window.__game, out = {};
    newRun('tag'); enter(2); dig('CLIPPY_TAG');
    step(1, 'tag'); step(100);
    out.tag = [g.player.character, clearAndRead().row.SECRET].join();
    newRun('duo'); enter(3); dig('CLIPPY_TAG', g.players[1]);
    out.duo = [g._duoLive(), clearAndRead().row.SECRET].join();
    return out;
});
check('co-op: whoever finds it, the team has it', coop.tag === 'bonzi,earned' && coop.duo === 'true,earned', `TAG ${coop.tag}, DUO ${coop.duo}`);

// --- PERFECT HANDOFF ---
const handoff = await page.evaluate(() => {
    const g = window.__game, css = () => g.coopStageStats, has = () => window.__achievements.unlocked.has('coop_perfect');
    const out = {};
    // One shift: land a hit (or not), wait out the cooldown, tag.
    const shift = (hit) => {
        for (let i = 0; i < 700 && (g.tagCooldownT > 0 || g._swapAnimT > 0); i++) step(1);
        if (hit) {
            const e = g.enemies.spawn(g.player.x + 60, g.player.y, 'cabinet');
            e.hp = e.maxHp = 500;
            const banana = g.player.character === 'bonzi';  // his goo sticks first and hurts later
            g.player.bullets.push({ x: e.x + e.w / 2, y: e.y + e.h / 2, vx: 0.1, vy: 0, damage: 1, weapon: banana ? 'BANANA' : 'MG', banana, color: '#fff', life: 20, hits: new Set() });
            step(3);
            g.enemies.enemies.length = 0; for (const p of g.players) p.bullets.length = 0;
        }
        g.enemies.bullets.length = 0; g.player.hp = g.player.maxHp;
        const who = g.player.character;
        step(1, 'tag');
        return who !== g.player.character;
    };
    const run = (hits) => { newRun('tag'); enter(2); out.tagged = hits.every((h) => shift(h)); };
    run([1, 1, 1, 1, 0, 1, 1]);
    out.broken = [out.tagged, css().handoffChainBest]; clearAndRead(); out.broken.push(has());
    // A death in the middle breaks the chain as well.
    newRun('tag'); enter(2); shift(1); shift(1); shift(1);
    for (let i = 0; i < 120; i++) step(1);
    const p = g.player; p.secondChanceUsed = true; p.rageUsedThisStage = true; p.rageFrames = 0; p.iFrames = 0; p.hp = 0.1; p.hurt(9, 1); step(140);
    out.death = [css().handoffChainBest, css().handoffChainCurrent].join();
    // One fighter lands a blow, then `next` happens while the enemy still flashes.
    const blow = (next) => {
        const e = g.enemies.spawn(g.player.x + 60, g.player.y, 'cabinet');
        e.hp = e.maxHp = 500; e.hurt(1, 1); next(); step(20); g.enemies.enemies.length = 0;
    };
    const ready = () => { for (let i = 0; i < 700 && (g.tagCooldownT > 0 || g._swapAnimT > 0); i++) step(1); };
    // Dying right after a hit is still a death, not a hand-over.
    newRun('tag'); enter(2); shift(1); shift(1); ready();
    blow(() => step(1)); out.hitThenDeath = css().landedHit;
    const q = g.player; q.secondChanceUsed = true; q.rageUsedThisStage = true; q.rageFrames = 0; q.iFrames = 0; q.hp = 0.1; q.hurt(9, 1); step(140);
    out.hitThenDeath = [out.hitThenDeath, css().handoffChainCurrent].join();
    // An enemy still flashing from the last fighter's hit is not the next one's work.
    newRun('tag'); enter(2); ready(); blow(() => { step(1); step(1, 'tag'); });
    const one = css().handoffChainBest; ready(); step(1, 'tag');
    out.leftover = [one, css().handoffChainBest, css().handoffChainCurrent].join();
    run([1, 1, 1, 1, 1]);
    out.chain = [out.tagged, css().handoffChainBest]; out.early = has(); clearAndRead(); out.chain.push(has());
    return out;
});
check('PERFECT HANDOFF: a shift without a hit breaks the chain', handoff.broken.join() === 'true,4,false', `tags went through, best chain, unlocked: ${handoff.broken.join()}`);
check('PERFECT HANDOFF: so does a death', handoff.death === '3,0', handoff.death);
check('PERFECT HANDOFF: even one right after a hit', handoff.hitThenDeath === 'true,0', handoff.hitThenDeath);
check('PERFECT HANDOFF: the last fighter\'s hit does not count for the next', handoff.leftover === '1,1,0', handoff.leftover);
check('PERFECT HANDOFF: five good tags in a row unlock it', !handoff.early && handoff.chain.join() === 'true,5,true', handoff.chain.join());

// The hint under it has to fit the screen and say what to do.
const hint = await page.evaluate(async () => {
    const { ACHIEVEMENT_LIST } = await import('/src/achievements.js');
    const { textWidth } = await import('/src/pixelfont.js');
    const a = ACHIEVEMENT_LIST.find((x) => x.id === 'coop_perfect');
    return { desc: a.desc, width: textWidth(`${a.desc}   0 / 5`) };
});
check('PERFECT HANDOFF: the hint fits and mentions the hit', hint.width <= 256 && /\bHIT/.test(hint.desc), `"${hint.desc}", ${hint.width}px`);

// The mode trophies, and the two big ones that Stage Select used to give away.
const others = await page.evaluate(() => {
    const g = window.__game, a = window.__achievements, has = (id) => a.unlocked.has(id), out = {};
    a.unlocked.clear();
    for (const [stage, id] of [[17, 'time_trial'], [24, 'boss_rush_mode']]) { newRun(); enter(stage); g.boss = null; g._onStageClear(); out[id] = has(id); }
    newRun(); g._runWarped = true; enter(13); g._onStageClear();
    out.warped = [has('clear_game'), has('no_death_run'), has('speed_run')].join();
    newRun(); enter(13); g._onStageClear();
    out.real = [has('no_death_run'), has('speed_run')].join();
    return out;
});
check('BEAT THE CLOCK and GAUNTLET RIDER unlock', others.time_trial && others.boss_rush_mode, JSON.stringify(others));
check('UNTOUCHABLE and SPEEDRUNNER need a run from the start', others.warped === 'true,false,false' && others.real === 'true,true', `picked: ${others.warped}; full run: ${others.real}`);

// Stage Select draws the same medals: three slots, two or one.
const tiles = await page.evaluate(() => {
    const g = window.__game;
    newRun(); window.__achievements.unlocked.add('clear_game');
    window.__achievements.stats.stageMedals = {};
    const ids = g._stageSelectList(), out = {};
    for (const n of [1, 6, 10, 13, 16]) {
        g.scene = 'stageSelect'; g.stageSelectIndex = ids.indexOf(n); g.stageSelectScroll = 0; step(1); g.render();
        const i = g.stageSelectIndex, tx = Math.round((256 - 4 * 58 - 12) / 2 + (i % 4) * 62), ty = 30 + (Math.floor(i / 4) - g.stageSelectScroll) * 56;
        out[n] = [0, 1, 2].filter((s) => { const [r, gr, b] = g.ctx.getImageData(tx + 6 + s * 14 + 4, ty + 50 - 8, 1, 1).data; return r === 0x3a && gr === 0x2a && b === 0x3a; }).length;
    }
    return out;
});
check('Stage Select shows the same slots', JSON.stringify(tiles) === '{"1":3,"6":1,"10":1,"13":3,"16":2}', JSON.stringify(tiles));
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));

await browser.close();
process.exit(fails.length ? 1 : 0);
