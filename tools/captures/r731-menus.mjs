// R731: the menus say what they mean, and wait for an answer.
//
// Somebody still tapping fire while dying took CONTINUE, at half his score, 86 ms after
// GAME OVER came up, and the same taps signed X X X on the board. The main menu opened on
// START GAME for a player who had reached stage 5, a quarter of the song titles were cut
// off, and a few lines and boxes lay on top of each other.
//
// Keys go in as real key events; the test holds the clock.
// @probe-timeout 60000
import { chromium } from 'playwright';

const browser = await chromium.launch();
const errors = [], fails = [];
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) fails.push(name);
};
const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
page.on('pageerror', (e) => errors.push(e.message));
await page.route('**/api/runs**', (route) => route.fulfill({ json: { ok: true, verified: true, rank: 2, total: 9, entries: [] } }));
// Note down every text on the picture and where it stands.
await page.route('**/src/pixelfont.js', async (route) => {
    const r = await route.fetch();
    const log = "\n if (globalThis.__text && ctx.canvas.id === 'screen') globalThis.__text.push({ s: String(s).toUpperCase(), x, y, align, w: String(s).length * 6 * scale });";
    await route.fulfill({ response: r, body: (await r.text()).replace(/(export function drawText\([^{]*\{)/, `$1${log}`) });
});
async function open(save) {
    if (save) await page.evaluate((s) => { const a = window.__achievements; localStorage.clear();      /* another player: a save never goes backwards */ Object.assign(a.stats, s.stats); Object.assign(a.stats.life.stagePlays, s.plays || {}); a._save(); }, save);
    await page.goto('http://localhost:8765/?art=lazy', { waitUntil: 'commit' });
    await page.waitForFunction(() => window.__game?.assetsReady && window.__game.scene === 'title', null, { timeout: 40000 });
    await page.evaluate(async () => {
        const g = window.__game, { input, input2 } = await import('/src/input.js');
        window.requestAnimationFrame = () => 0;
        await new Promise((ok) => { setTimeout(ok, 50); });
        window.input = input;
        window.tick = (n = 1) => { for (let i = 0; i < n; i++) { g.tick(); input.endFrame(); input2.endFrame?.(); } };
        window.key = (k, down) => window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { key: k, code: k.length === 1 ? 'Key' + k.toUpperCase() : k, bubbles: true, cancelable: true }));
        window.press = (k, up = 7) => { key(k, true); tick(3); key(k, false); tick(up); };   // six a second
        window.texts = () => { window.__text = []; g.render(); const all = window.__text; window.__text = null; return all; };
        window.quit = () => { g._restartRun(); g.transition = 0; g.transitionTarget = null; input.releaseAll(); };
        window.toSelect = () => { for (let i = 0; i < 20 && g._mainMenuItems()[g.mainMenuIndex].action !== 'stageSelect'; i++) press('ArrowDown'); press('Enter'); };
        window.left = (t) => (t.align === 'right' ? t.x - t.w : t.align === 'center' ? t.x - t.w / 2 : t.x);
        // A last death in the middle of a fight, `keys` hammered until the screen is there.
        window.lastDeath = (keys, { endless = false } = {}) => {
            quit(); g._startStage(1); g.transition = 0; g.transitionTarget = null; g.scene = 'play'; tick(2);
            if (endless) { g.endlessMode = true; g._endlessSubmitted = false; g._endless = { cleared: 4, wave: 4, trail: [1, 2, 3, 4].map((w) => ({ key: 'wave' + w, frame: w * 900 })) }; g.totalTime = 4000; }
            const p = g.player;
            Object.assign(p, { lives: 0, score: 1000, iFrames: 0, secondChanceUsed: true, shieldActive: false, rageFrames: 0, rageUsedThisStage: true, hp: 0.2 });
            p.hurt(9, 1); p.score = 1000;
            for (let i = 0; i < 400 && g.scene !== 'gameOver'; i++) { if (keys && i % 10 < 3) key(keys, i % 10 === 0); tick(); if (keys && i % 10 === 2) key(keys, false); }
            if (keys) key(keys, false);
            return g.scene;
        };
    });
}
await open();

// ---- a new player's menu
const fresh = await page.evaluate(() => { key('Enter', true); tick(); key('Enter', false); tick(); const g = window.__game; return { scene: g.scene, first: g._mainMenuItems()[0].label, at: g.mainMenuIndex, said: texts().map((t) => t.s) }; });
check('a new player sees the menu as it was', fresh.scene === 'mainMenu' && fresh.first === 'START GAME' && fresh.at === 0 && !fresh.said.some((s) => /CONTINUE/.test(s)), fresh.first);

// ---- GAME OVER
for (const [name, k] of [['fire', 'x'], ['jump', 'z']]) {
    const r = await page.evaluate((k) => {
        const g = window.__game, from = lastDeath(k); let n = 0;
        while (n < 13 && g.scene === 'gameOver') { press(k); n++; }
        const stayed = [g.scene, g.player?.score];
        tick(15); key(k, true); tick(2); key(k, false); tick();
        return { from, taps: n, stayed, then: [g.scene, g.player?.score] };
    }, k);
    check(`tapping ${name} through the last death chooses nothing`, r.from === 'gameOver' && r.stayed.join() === 'gameOver,1000', `${r.taps} taps later: ${r.stayed.join(', ')}`);
    check('and once let go it does', r.then.join() === 'play,500', r.then.join(', '));
}
const go = await page.evaluate(() => {
    const g = window.__game, out = {};
    lastDeath(); let t = 0; while (g.scene === 'gameOver' && t < 300) { press('x', 17); t += 20; } out.calm = t;   // a calm press, three a second
    lastDeath(); tick(3); key('Enter', true); tick(); key('Enter', false); out.enter = g.scene; tick();
    lastDeath(); key('x', true); tick(100); out.held = g.scene; key('x', false); tick(15); press('x'); out.heldThen = g.scene;
    lastDeath(); tick(70); g.render(); const row = g._menuTargets[0]; g._handleMenuPointer({ x: row.x + 60, y: row.y + 6, activate: true }); tick(); out.click = g.scene;
    // stages with their own engine never set the screen's clock back
    g._restartRun(); g._startStage(7); g.transition = 0; g.transitionTarget = null; g.scene = 'beatPlay'; g.storyTimer = 900; tick(2);
    const p = g._beatEmUp.player; p.lives = 0; p.iframes = 0; p.hp = 0; g._beatEmUp._onPlayerDeath();
    for (let i = 0; i < 20; i++) press('x'); out.engine = g.scene;
    return out;
});
check('a quick, deliberate retry stays quick', go.calm >= 40 && go.calm <= 80, `${go.calm} ticks`);
check('Enter works at once', go.enter === 'play', go.enter);
check('holding fire chooses nothing, letting go and pressing does', go.held === 'gameOver' && go.heldThen === 'play', `${go.held}, ${go.heldThen}`);
check('a click on CONTINUE works', go.click === 'play', go.click);
check('the same after a stage with its own engine', go.engine === 'gameOver', go.engine);

// ---- the initials
const sign = await page.evaluate(async () => {
    const g = window.__game; window.__leaderboard.name = null; try { localStorage.removeItem('clippy_lb_name'); } catch { /* none yet */ }
    lastDeath('x', { endless: true });
    let asked = 0;
    for (let i = 0; i < 300 && !g._namePrompt; i++) await new Promise((r) => { setTimeout(r, 10); });      // the board's answer, on a busy computer too
    for (let i = 0; i < 25; i++) { press('x'); await new Promise((r) => { setTimeout(r, 2); }); if (g._namePrompt) asked++; }
    const out = { asked, scene: g.scene, hammered: g._lbInitials?.join('') };
    tick(20); for (const k of 'bob') press(k, 3);
    out.typed = g._lbInitials?.join(''); press('Enter'); out.name = window.__leaderboard.name;
    return out;
});
check('the same taps do not sign the score', sign.asked > 15 && sign.hammered === 'AAA', JSON.stringify(sign));
check('and typing them afterwards does', sign.typed === 'BOB' && sign.name === 'BOB', `${sign.typed}, saved ${sign.name}`);

// ---- songs, small overlaps
const list = await page.evaluate(async () => {
    const g = window.__game, { TRACK_MANIFEST } = await import('/src/constants.js'), out = { cut: [], hit: [] };
    g._restartRun(); g._menuReturnScene = 'mainMenu'; g.scene = 'soundtrack';
    const ctx = document.getElementById('screen').getContext('2d'), fill = ctx.fillRect; let line = null;
    ctx.fillRect = function (x, y, w, h) { if (h === 1 && w > 200 && y > 20 && y < 40) line = y; return fill.call(this, x, y, w, h); };
    TRACK_MANIFEST.forEach((t, i) => {
        g.soundtrackIndex = i; const all = texts(), me = all.find((q) => q.s === t.title.toUpperCase());
        if (!me) out.cut.push(t.title);
        else for (const q of all) if (q !== me && Math.abs(q.y - me.y) < 8 && left(q) < left(me) + me.w && left(q) + q.w > left(me)) out.hit.push(`${t.title} / ${q.s}`);
        if (!all.some((q) => q.s === (t.mood || '').toUpperCase())) out.cut.push(t.mood);
        if (!i) out.head = Math.max(...all.filter((q) => /^(TITLE( \/ STAGE)?|ARTIST)$/.test(q.s)).map((q) => q.y)) + 7;
    });
    delete ctx.fillRect; out.line = line;
    // ALGORITHM in the gallery
    g.scene = 'gallery'; g._galleryViewing = false; g.galleryTab = 'bosses'; g.galleryIndex = 0;
    out.gallery = texts().map((t) => t.s).filter((s) => /^(ALG|RITHM|ITHM)/.test(s));
    // saving a name on the leaderboard
    g._unlockToasts = []; g._enterLeaderboard(); g._pushUnlockToast('NAME SET', 'BOB'); g._unlockToasts[0].age = 60;
    const board = texts(); out.toast = board.find((t) => t.s === 'NAME SET')?.y; out.name = board.find((t) => t.s === 'YOUR NAME')?.y; g._unlockToasts = [];
    // boss practice
    g.bossPractice.open(); const rows = texts(); const boss = rows.find((t) => t.s.startsWith('< ')); out.boss = rows.filter((t) => t.y === boss.y).map((t) => t.s.trim()).filter(Boolean).join(' ');
    // pause
    out.pause = [[1, 'play'], [23, 'doomPlay'], [16, 'doomPlay']].map(([n, scene]) => {
        g._restartRun(); g._startStage(n); g.transition = 0; g.transitionTarget = null; g.scene = scene; tick(); g._enterPauseFrom(scene); g._pauseAnim = 20;
        const all = texts(), t = all.slice(all.findIndex((q) => /^STAGE \S+ \/ /.test(q.s))), y = (re) => t.filter((q) => re.test(q.s)).map((q) => q.y);
        const rem = t.filter((q) => q.x === 128 && q.y > y(/^QUIT TO/)[0]).map((q) => q.y).sort((a, b) => a - b);
        return { n, lines: rem.slice(1).map((v, i) => v - rem[i]), key: scene === 'doomPlay' ? y(/^KEY$/)[0] - y(/^TARGET:/)[0] : 9 };
    });
    return out;
});
check('every song title and its stage can be read', !list.cut.length && !list.hit.length, list.cut.concat(list.hit).join(', '));
check('the line stands under the column names', list.line >= list.head, `line at ${list.line}, letters down to ${list.head}`);
check('ALGO-RITHM is broken with a hyphen', list.gallery.join() === 'ALGO-,RITHM', list.gallery.join());
check('NAME SET leaves the board\'s name readable', list.toast > list.name + 30, `box text at ${list.toast}`);
check('the first row of boss practice has a label', / ?BOSS </.test(list.boss), list.boss);
for (const p of list.pause) check(`pause in stage ${p.n}: no line touches the next`, p.lines.length === 2 && Math.min(...p.lines, p.key) >= 9, `steps ${p.lines.join(', ')}${p.n > 1 ? `, TARGET to KEY ${p.key}` : ''}`);

// ---- somebody who comes back
await open({ stats: { furthestStage: 5 } });
const back = await page.evaluate(() => {
    const g = window.__game, out = {}, menu = () => { quit(); press('Enter'); };
    const run = () => { const r = [g.currentStage, !!g._runWarped, !!g.runId, g.player?.score || 0].join(); return r; };
    menu(); out.row = g._mainMenuItems()[g.mainMenuIndex].label; out.shown = texts().some((t) => t.s === 'CONTINUE: STAGE 05');
    press('Enter'); out.go = run();
    menu(); toSelect(); press('Enter'); out.select = run();
    menu(); g.render(); const at = (i) => { const t = g._menuTargets[i]; g._handleMenuPointer({ x: t.x + 50, y: t.y + 4, activate: true }); tick(); };
    at(0); out.tap = run();
    menu(); g.render(); at(1); tick(40); out.start = [g.scene, !!g.runId, !!g._runWarped].join();
    menu(); input.activeDevice = 'gamepad'; input._set('start', true); input._set('pause', true); tick(); input._set('start', false); input._set('pause', false); out.pad = run(); input.activeDevice = 'keyboard';
    return out;
});
check('coming back, the menu opens on CONTINUE with the stage reached', back.row === 'CONTINUE: STAGE 05' && back.shown, back.row);
check('it does what STAGE SELECT does there', back.go === '5,true,false,0' && back.go === back.select, `${back.go} and ${back.select}`);
check('with a click or a tap, and with START on a controller', back.tap === back.go && back.pad === back.go, `${back.tap}, ${back.pad}`);
check('START GAME is still the fresh, ranked run', back.start === 'story,true,false', back.start);

await open({ stats: { furthestStage: 3 }, plays: { 25: 1 } });
const b3 = await page.evaluate(() => {
    const g = window.__game; press('Enter'); const row = g._mainMenuItems()[0].label; press('Enter'); const n = g.currentStage;
    quit(); press('Enter'); toSelect();
    return { row, n, open: g._stageSelectList()[g.stageSelectIndex] };
});
check('3B counts as reached once it has been played', b3.row === 'CONTINUE: STAGE 3B' && b3.n === 25 && b3.open === 25, JSON.stringify(b3));
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
console.log(fails.length ? `\nFAILED: ${fails.join('; ')}` : '\nall good');
process.exit(fails.length ? 1 : 0);
