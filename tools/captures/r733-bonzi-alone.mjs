// R733: Bonzi can be played alone.
//
// He is chosen in the main menu once he has been beaten, and then he is the one who
// plays: in all engines, with his looks, his name in the story and his own words. A run
// that starts in an engine stage keeps its points. In co-op everything is as before.
// @probe-timeout 60000
import { chromium } from 'playwright';

const fails = [], errors = [];
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) fails.push(name);
};
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1024, height: 768 } })).newPage();
page.on('pageerror', (e) => errors.push(e.message));
await page.route('**/api/runs**', (r) => r.fulfill({ json: { ok: true, entries: [] } }));
await page.route('**/src/pixelfont.js', async (route) => {
    const r = await route.fetch();
    const log = "\n if (globalThis.__text && s) globalThis.__text.push(String(s).toUpperCase());";
    await route.fulfill({ response: r, body: (await r.text()).replace(/(export function drawText(?:Outlined)?\([^{]*\{)/g, `$1${log}`) });
});
await page.goto('http://localhost:8765/', { waitUntil: 'commit' });
await page.waitForFunction(() => window.__game?.scene === 'title', null, { timeout: 40000 });
await page.evaluate(async () => {
    const { input, input2 } = await import('/src/input.js'), { achievements } = await import('/src/achievements.js'), { options } = await import('/src/options.js');
    const { particles } = await import('/src/particles.js');
    const g = window.__game;
    Object.assign(window, { g, input, achievements, options, particles });
    const real = g.tick.bind(g); g.tick = () => {};         // from here on the test turns the crank
    window.tick = (n = 1, a = null) => { for (let i = 0; i < n; i++) { input.update(); if (a && !i) input.pressed.add(a); real(); input.endFrame(); input2.endFrame(); } };
    window.go = (scene) => { g.transition = 0; g.transitionTarget = null; g._menuReturnScene = 'mainMenu'; g.scene = scene; };
    window.said = (draw = () => g.render()) => { window.__text = []; draw(); const t = window.__text; window.__text = null; return t; };
    window.row = (action) => g._mainMenuItems().find((i) => i.action === action);
    window.beaten = (yes) => { achievements.stats.bonziDefeated = yes; achievements.stats.konamiUnlocked = false; g._konamiUnlocked = false; g.coopMode = g.duoMode = false; };
    window.choose = (action) => { go('mainMenu'); g.mainMenuIndex = g._mainMenuItems().findIndex((i) => i.action === action); tick(1, 'shoot'); };
    window.engine = () => g._turretArena || g._doomEngine || g._fpsArena || g._beatEmUp;
    window.enter = (n) => { go('stageCard'); g._startStage(n); for (let i = 0; i < 1500 && !(/Play$|^play$/.test(g.scene) && !g.transition); i++) tick(1, i % 40 === 39 ? 'start' : null); return g.scene; };
    window.fighter = () => { const e = engine(); return e ? e.players?.[0] || e.player : g.player; };
});

// ---- the choice ----
const menu = await page.evaluate(() => {
    const out = {};
    beaten(false); options.set('hero', 'bonzi');
    out.early = [!!row('toggleHero'), g.hero];
    beaten(true); options.set('hero', 'peedy'); out.odd = g.hero;
    options.set('hero', 'clippy'); out.label = row('toggleHero')?.label;
    if (!row('toggleHero')) return out;
    choose('toggleHero'); out.after = [g.hero, row('toggleHero').label, options.get('hero'), g.scene];
    out.kept = JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => /options/.test(k))) || '{}').hero;
    const list = g._mainMenuItems().map((i) => i.action); out.under = list[list.indexOf('toggleHero') - 1];
    choose('toggleCoop'); out.tag = [g.hero, !!row('toggleHero'), g._mainMenuItems()[g.mainMenuIndex].action];
    choose('toggleCoop'); out.duo = [g.duoMode, g._mainMenuItems()[g.mainMenuIndex].action];
    choose('toggleCoop'); out.back = [g.hero, !!row('toggleHero')];
    // Clippy has reached stage 5 and Bonzi nothing yet. No row above may come or go, or a second click hits another one.
    options.set('hero', 'clippy'); g.unlockedStage = 5; const at = () => `${g._mainMenuItems()[g.mainMenuIndex].action} in row ${g.mainMenuIndex + 1}`;
    choose('toggleHero'); out.cursor = [at()]; tick(1, 'shoot'); out.cursor.push(at()); tick(1, 'shoot'); choose('toggleCoop'); out.cursor.push(at()); choose('toggleCoop'); choose('toggleCoop'); out.cursor.push(at()); g.unlockedStage = 1;
    return out;
});
check('he is not on offer before he is beaten', !menu.early[0] && menu.early[1] === 'clippy', String(menu.early));
check('a hero nobody knows is Clippy', menu.odd === 'clippy', menu.odd);
check('the menu asks who plays, right under CO-OP', menu.label === 'HERO: CLIPPY' && menu.under === 'toggleCoop', `${menu.label}, under ${menu.under}`);
check('one press makes it Bonzi, and that is remembered', String(menu.after) === 'bonzi,HERO: BONZI,bonzi,mainMenu' && menu.kept === 'bonzi', `${menu.after}; stored ${menu.kept}`);
check('co-op has both of them: no such row, and the cursor stays', String(menu.tag) === 'clippy,false,toggleCoop' && String(menu.duo) === 'true,toggleCoop', `${menu.tag}; ${menu.duo}`);
check('HERO and CO-OP stay under the cursor and in their place, however often they are pressed', menu.cursor?.[0] === menu.cursor[1] && /^toggleHero/.test(menu.cursor[0]) && menu.cursor[2] === menu.cursor[3] && /^toggleCoop/.test(menu.cursor[2]), String(menu.cursor));
check('without co-op he is the hero again', String(menu.back) === 'bonzi,true', String(menu.back));

// ---- who plays, in every engine; and co-op as before ----
const who = await page.evaluate(async () => {
    const out = {};
    beaten(true); options.set('hero', 'bonzi');
    for (const n of [1, 6, 7, 16, 25, 20, 26]) { const scene = enter(n), p = fighter(); out[n] = `${scene} ${p.character}${g.coopMode ? ' co-op' : ''}`; }
    options.set('hero', 'clippy'); enter(1); out.clippy = fighter().character;
    options.set('hero', 'bonzi'); g.coopMode = true; enter(1); out.tag = g.players.map((p) => p?.character).join(); g.coopMode = false;
    return out;
});
check('he plays the stages on foot and in every engine', JSON.stringify([1, 6, 7, 16, 25, 20, 26].map((n) => who[n])) === JSON.stringify(['play', 'fpsPlay', 'beatPlay', 'doomPlay', 'turretPlay', 'beatPlay', 'play'].map((s) => `${s} bonzi`)), JSON.stringify(who));
check('Clippy is still Clippy, and TAG begins with him', who.clippy === 'clippy' && /^clippy/.test(who.tag), `${who.clippy}; ${who.tag}`);

// ---- points earned in an engine stage reach the next stage ----
const points = await page.evaluate(() => {
    options.set('hero', 'bonzi'); g._restartRun(); enter(9); const p = fighter(); p.score = 5000; p.kills = 7;
    g._bankEngineStage(); enter(10);
    return [g.player.character, g.player.score, g.player.kills, g.scene];
});
check('points and kills from the corridor are his at the next stage', points[0] === 'bonzi' && points[1] >= 5000 && points[2] >= 7, String(points));

// ---- the story is his, and nobody takes him for Clippy ----
const words = await page.evaluate(async () => {
    const out = { story: [], shouts: [], boss: [] };
    options.set('hero', 'bonzi'); go('story'); g.storyTimer = 0;
    for (let i = 0; i < 40 && g.scene === 'story'; i++) { tick(20); out.story.push(...said()); tick(1, 'shoot'); }
    // Every shout of every boss, through the code that shows it.
    enter(1);
    const real = particles.shout.bind(particles); particles.shout = (who, dy, text) => { out.shouts.push(text); };
    const list = ['COPIER_3000', 'SHREDDER', 'CTRL_ALT_DEL', 'SPINDLER', 'BALLMER', 'GATES', 'CLIPPY_2', 'ALGORITHM', 'JOBS', 'BONZI', 'HELICOPTER'];
    for (const kind of list) {
        g.enemies.enemies.length = 0; let b; try { b = g.enemies.spawnBoss(240, 180, kind); } catch { continue; }
        g.player.godMode = true;
        out.boss.push(`${kind}: ${b.name}`);
        for (let t = 300; t < 300 * 40; t += 300) { b.timer = t - 1; b.hp = b.maxHp; b.phase = 1; b.update(g.level, g.player); }
        b.hp = b.maxHp * 0.2; b.timer = 400; for (let i = 0; i < 60; i++) b.update(g.level, g.player);
    }
    particles.shout = real; g.enemies.enemies.length = 0;
    return out;
});
const taken = [...new Set(words.shouts)].filter((t) => /CLIPPY/.test(t) && !/CLIPPY IS NOT A NAME|SERIES|CLIPPY 2|CLONE/.test(t));
check('the story he tells is about him', words.story.some((t) => /BONZI/.test(t)) && !words.story.some((t) => /I AM CLIPPY|YOU ARE CLIPPY/.test(t)), [...new Set(words.story)].slice(0, 4).join(' / '));
check('no boss calls him Clippy', words.shouts.length > 60 && !taken.length, taken.slice(0, 4).join(' / ') || `${new Set(words.shouts).size} different shouts of ${words.boss.length} bosses`);
check('in THE COMPETITION he meets a copy', words.boss.includes('BONZI: COPY OF BONZI'), words.boss.find((b) => /^BONZI/.test(b)));

// ---- training teaches his weapon; the drill room is his too ----
const drill = await page.evaluate(async () => {
    const out = {};
    options.set('hero', 'bonzi'); enter(15);
    const read = () => { const all = []; for (let x = 0; x < g.level.width; x += 48) { g.player.x = x; g.camera.snapTo?.(Math.max(0, x - 100), 0); all.push(...said()); } return [...new Set(all)].join(' | '); };
    out.his = read(); options.set('hero', 'clippy'); out.clippys = read(); options.set('hero', 'bonzi');
    g._restartRun?.(); go('mainMenu');
    choose('bossPractice'); tick(3); out.menu = said().join(' | ');
    g.bossPractice.start();
    out.fighter = [g.player?.character, g.player?.weapon];
    return out;
});
check('training explains bananas and specials to him, guns to Clippy', /BANANAS/.test(drill.his) && /V STUNS WHO IS NEAR/.test(drill.his) && !/PICK UP THE GRENADE/.test(drill.his) && /PICK UP THE GRENADE/.test(drill.clippys) && !/BANANAS/.test(drill.clippys), drill.his.match(/ZONE 2[^|]*\|[^|]*/)?.[0]);
check('boss practice is his too, with his launcher', /BANANA LV 1/.test(drill.menu) && String(drill.fighter) === 'bonzi,BANANA', `${drill.menu.match(/WEAPON[^|]*\|[^|]*/)?.[0]}; ${drill.fighter}`);
// ---- the controls dialog beside the game ----
const dialog = await page.evaluate(() => {
    const read = (hero) => { options.set('hero', hero); g._restartRun(); go('mainMenu'); document.getElementById('help-button').click(); const d = document.getElementById('controls-dialog'), t = d.innerText; d.close(); return t.replace(/\s+/g, ' '); };
    return { bonzi: read('bonzi'), clippy: read('clippy') };
});
check('the controls dialog tells each what his keys do', /V A scream that stuns/.test(dialog.bonzi) && /launcher stronger/.test(dialog.bonzi) && !/Throw a grenade|Charge the machine gun|Cycle collected/.test(dialog.bonzi)
    && /V Throw a grenade/.test(dialog.clippy) && /Cycle collected/.test(dialog.clippy) && !/scream/i.test(dialog.clippy), dialog.bonzi.match(/V A scream[^.]*\./)?.[0]);
check('no errors', !errors.length, errors.slice(0, 3).join(' | '));

await browser.close();
process.exit(fails.length ? 1 : 0);
