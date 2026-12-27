// R733: what is open after the ending, and that the player gets to know it.
//
// P4 to P7, the true final among them, could only be reached with the cheat code.
// They open with the ending now. The last screen after the credits shows the stages
// that are open, their tiles say NEW until they have been started, and the menu
// counts them. A player who knows them all goes from the credits to the title.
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
    const log = "\n if (globalThis.__text && ctx.canvas.id === 'screen' && s) globalThis.__text.push({ s: String(s).toUpperCase(), x, y, scale, align });";
    await route.fulfill({ response: r, body: (await r.text()).replace(/(export function drawText(?:Outlined)?\([^{]*\{)/g, `$1${log}`) });
});
await page.goto('http://localhost:8765/', { waitUntil: 'commit' });
await page.waitForFunction(() => window.__game?.scene === 'title', null, { timeout: 30000 });
await page.evaluate(async () => {
    const { input, input2 } = await import('/src/input.js'), { achievements } = await import('/src/achievements.js');
    const g = window.__game;
    Object.assign(window, { g, input, achievements });
    window.requestAnimationFrame = () => 0;                 // from here on the test turns the crank
    await new Promise((r) => setTimeout(r, 60));
    window.tick = (n = 1) => { for (let i = 0; i < n; i++) { g.tick(); input.endFrame(); input2.endFrame(); } };
    window.press = (a) => { input.pressed.add(a); tick(); };
    window.settle = () => { for (let i = 0; i < 90 && g.transition > 0; i++) tick(); };
    window.go = (scene) => { g.transition = 0; g.transitionTarget = null; g._menuReturnScene = 'mainMenu'; g.scene = scene; };
    window.words = () => { window.__text = []; g._menuTargets = []; g.render(); const t = window.__text; window.__text = null; return t; };
    window.said = () => words().map((w) => w.s);
    window.names = (ids) => ids.map((n) => ({ 16: 'P1', 18: 'P3', 19: 'P4', 20: 'P5', 21: 'P6', 22: 'P7', 26: 'P8' })[n] || n).join(' ');
    window.fresh = (cleared, plays = {}) => {
        achievements.unlocked.delete('clear_game'); achievements.stats.konamiUnlocked = false; g._konamiUnlocked = false;
        achievements.stats.life.stagePlays = { ...plays }; achievements.stats.secretStageDiscovered = false;
        g.unlockedStage = cleared ? 13 : 5;
        if (cleared) achievements.unlocked.add('clear_game');
    };
    // The run is won and its results are up.
    window.ending = (stage = 13) => {
        go('play'); g._startStage(stage); g.transition = 0; g.transitionTarget = null;
        go('gameComplete'); g.storyTimer = 400; g._leaderboardSubmitted = true; if (!g.player) g.players[g.activePlayerIdx] = g.player = { score: 5, kills: 1 };
    };
    window.wide = () => words().filter((w) => { const len = w.s.length * 6 * (w.scale || 1); return w.align === 'center' && len > 256 || (!w.align || w.align === 'left') && w.x + len > 257 || w.y < 0 || w.y > 217; }).map((w) => w.s);
});

// ---- closed until the game is finished ----
const before = await page.evaluate(() => { fresh(false); return { list: g._stageSelectList().filter((n) => n > 13 && n !== 25 && n !== 23), row: g._mainMenuItems().find((i) => i.action === 'stageSelect').label, open: [19, 20, 21, 22].some((n) => g._stageSelectAllowed(n)) }; });
check('none of them is open before the game is finished', !before.list.length && !before.open && before.row === 'STAGE SELECT', JSON.stringify(before));

// ---- open afterwards, in the order of their labels, without the cheat code ----
const after = await page.evaluate(() => { fresh(true); const l = g._stageSelectList(); return { list: names(l.slice(l.indexOf(13) + 1)), row: g._mainMenuItems().find((i) => i.action === 'stageSelect').label, cheat: g._konamiUnlocked }; });
check('P1 and P3 to P8 are open once it is finished', after.list === 'P1 P3 P4 P5 P6 P7 P8' && !after.cheat, after.list);
check('and the menu counts what is new', after.row === 'STAGE SELECT: 7 NEW', after.row);

// ---- the way there: results, epilogue, credits, and the screen that says so ----
const way = await page.evaluate(async () => {
    fresh(true); ending(); const scenes = [];
    const note = () => { if (scenes.at(-1) !== g.scene) scenes.push(g.scene); };
    for (let i = 0; i < 40 && g.scene !== 'postGame' && g.scene !== 'title'; i++) { note(); tick(30); press('shoot'); }
    note(); tick(3);
    const text = said(), out = { scenes: scenes.join(' > '), text: text.join(' | '), wide: wide(), tiles: g._menuTargets.length, toast: g._unlockToasts?.map((t) => t.title) };
    document.getElementById('screen').toBlob && (out.png = document.getElementById('screen').toDataURL());
    return out;
});
check('the credits lead to it', way.scenes === 'gameComplete > epilogue > credits > postGame', way.scenes);
check('it names the seven stages, the true final and the modes', ['P1', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'BUT 7 MORE STAGES ARE OPEN NOW', 'P5, P6 AND P7 ARE THE TRUE FINAL.', 'TO STAGE SELECT', 'TO THE TITLE'].every((w) => way.text.includes(w)) && /BOSS RUSH.*ENDLESS/.test(way.text), way.text.slice(0, 160));
check('all of it fits the picture', !way.wide.length, way.wide.join(' | '));
check('seven tiles and two buttons can be tapped', way.tiles === 9, String(way.tiles));
const quick = await page.evaluate(() => { fresh(true); ending(); input.pressed.add('start'); press('shoot'); const on = g.scene; press('down'); press('shoot'); return [on, g.scene, (g._unlockToasts || []).map((t) => t.title).includes('POST-GAME UNLOCKED')]; });
check('START past the epilogue leads there too, its second button to the title, which does not say it again', quick.join() === 'postGame,title,false', quick.join());

// ---- from there to the stage ----
const pick = await page.evaluate(() => {
    fresh(true); ending(); input.pressed.add('start'); press('shoot'); press('shoot');
    const first = [g.scene, g._stageSelectList()[g.stageSelectIndex]];
    fresh(true); ending(); input.pressed.add('start'); press('shoot'); words();
    const tile = g._menuTargets[5]; g.pointerMenu?.(tile.x + 5, tile.y + 5, true); if (g.scene === 'postGame') { tile.select(); press('shoot'); } else tick();
    return { first, tapped: [g.scene, g._stageSelectList()[g.stageSelectIndex]] };
});
check('it opens STAGE SELECT on the first new stage', pick.first.join() === 'stageSelect,16', pick.first.join());
check('and on the one that was tapped', pick.tapped.join() === 'stageSelect,22', pick.tapped.join());

// ---- every one of them starts, and then it is not new any more ----
const starts = await page.evaluate(async () => {
    const out = [];
    for (const n of [16, 18, 19, 20, 21, 22, 26]) {
        fresh(true); go('mainMenu'); g._openStageSelect(n); const was = said().includes('NEW');
        press('shoot'); settle();
        out.push([n, g.currentStage === n, was, g._isNewStage(n), g._newStages().length]);
    }
    return out;
});
check('each of the seven starts from STAGE SELECT', starts.every(([, on, was, still, left]) => on && was && !still && left === 6), JSON.stringify(starts));
const tiles = await page.evaluate(() => {
    const count = (plays) => { fresh(true, plays); go('stageSelect'); g.stageSelectIndex = g._stageSelectList().length - 1; tick(); return said().filter((s) => s === 'NEW').length; };
    return [count({}), count({ 16: 1, 20: 3, 26: 1 })];
});
check('their tiles say NEW until they have been started', tiles[0] >= 6 && tiles[1] === tiles[0] - 3, tiles.join(' then '));

// ---- somebody who knows them all is not told again ----
const known = await page.evaluate(() => {
    const all = { 16: 1, 18: 1, 19: 1, 20: 1, 21: 1, 22: 1, 26: 1 };
    fresh(true, all); ending(); input.pressed.add('start'); press('shoot'); const out = [g.scene, g._mainMenuItems().find((i) => i.action === 'stageSelect').label];
    g._openStageSelect(); out.push(g._stageSelectList()[g.stageSelectIndex]);
    fresh(true, { ...all, 21: 0 }); ending(); input.pressed.add('start'); press('shoot'); tick(); out.push(said().includes('BUT ONE MORE STAGE IS OPEN NOW'), g._menuTargets.length);
    return out;
});
check('who has started them all goes to the title, and STAGE SELECT opens on the furthest stage', known.slice(0, 3).join() === 'title,STAGE SELECT,13', known.join());
check('with one left it speaks of one', known[3] === true && known[4] === 3, known.join());

// ---- the true final ----
const last = await page.evaluate(() => {
    fresh(true); ending(22); tick(); const own = said(), card = g._runShareStats().title;
    fresh(true); ending(13); tick(); return { own: own.includes('SYSTEM SHUT DOWN') && own.includes('NO MORE GATES. NO MORE UPDATES.'), card, usual: said().some((s) => /MISSION COMPLETE|PERFECT REVENGE|NO MORE BLOOD/.test(s)), secret: [19, 20, 21, 22].map((n) => { fresh(true); g._openStageSelect(n); return said().join(' '); }).some((t) => /SUPER SECRET/.test(t)) };
});
check('P7 ends in its own words, on the share card too', last.own && last.card === 'SYSTEM SHUT DOWN' && last.usual, JSON.stringify(last));
check('and nothing calls these stages a secret any more', !last.secret);
check('no errors', !errors.length, errors.slice(0, 3).join(' | '));

if (process.env.OUT) {
    const { writeFileSync } = await import('node:fs');
    writeFileSync(`${process.env.OUT}/postgame.png`, Buffer.from(way.png.split(',')[1], 'base64'));
    for (const [name, run] of [['select', () => { fresh(true); go('stageSelect'); g._openStageSelect(); tick(); }], ['menu', () => { fresh(true); go('mainMenu'); g.mainMenuIndex = 3; tick(); }], ['p7', () => { fresh(true); ending(22); tick(); }]]) {
        const png = await page.evaluate(`(${run})(); g.render(); document.getElementById('screen').toDataURL()`);
        writeFileSync(`${process.env.OUT}/${name}.png`, Buffer.from(png.split(',')[1], 'base64'));
    }
}
await browser.close();
process.exit(fails.length ? 1 : 0);
