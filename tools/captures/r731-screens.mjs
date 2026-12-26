// R731: what the screens tell the player is true, whoever plays and on whatever.
//
//  - the relic screen and the credits named the X key on every device
//  - in the first-person stages the shield button opens the map, but was called Shield
//  - the keys of a second player at the same keyboard stood nowhere
//  - one press of UP on the title started Training, on a phone a tap on an arrow
//  - the small print of the menus had a contrast of 2.3 to 1
//  - while pictures were missing, boss cards showed a dark red block, and a boss room
//    that was still loading got the old silhouettes drawn over the stage's own painting
//
// Reads the page and listens in on which words are drawn, where and in which colour.
// @probe-timeout 45000
import { chromium } from 'playwright';

const fails = [], errors = [];
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) fails.push(name);
};
const browser = await chromium.launch();
async function open(options) {
    const page = await (await browser.newContext(options)).newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/api/runs**', (r) => r.fulfill({ json: { ok: true, entries: [] } }));
    await page.route('**/src/pixelfont.js', async (route) => {
        const r = await route.fetch();
        const log = "\n if (globalThis.__text && ctx.canvas.id === 'screen' && s) globalThis.__text.push({ s: String(s).toUpperCase(), x, y, color, scale, align });";
        await route.fulfill({ response: r, body: (await r.text()).replace(/(export function drawText(?:Outlined)?\([^{]*\{)/g, `$1${log}`) });
    });
    await page.goto('http://localhost:8765/', { waitUntil: 'commit' });
    await page.waitForFunction(() => window.__game?.scene === 'title', null, { timeout: 30000 });
    await page.evaluate(async () => {
        const { input, input2 } = await import('/src/input.js');
        const g = window.__game;
        Object.assign(window, { g, input, realFrame: window.requestAnimationFrame });
        window.requestAnimationFrame = () => 0;                 // from here on the test turns the crank
        await new Promise((r) => setTimeout(r, 60));
        const clock = performance.now.bind(performance);
        performance.now = () => Math.floor(clock() / 1000) * 1000;   // blinking lines are on
        window.go = (scene) => { g.transition = 0; g.transitionTarget = null; g._menuReturnScene = 'mainMenu'; g.scene = scene; };
        window.tick = (n = 1) => { for (let i = 0; i < n; i++) { g.tick(); input.endFrame(); input2.endFrame(); } };
        window.use = (device, style = 'xbox') => {
            input.activeDevice = device; input.gamepadStyle = style; input.gamepadIndex = device === 'gamepad' ? 0 : null;
            if (device !== 'gamepad') input._lastNonPadDevice = device;
        };
        window.words = () => { window.__text = []; g.render(); const t = window.__text; window.__text = null; return t; };
        window.said = () => words().map((w) => w.s);
        // The page around the picture looks again. (Leaving fullscreen would pause the game.)
        Object.defineProperty(document, 'fullscreenElement', { get: () => document.body });
        window.shell = () => document.dispatchEvent(new Event('fullscreenchange'));
        window.panel = () => { shell(); return document.querySelector('.guide-controls').innerText.replace(/\s+/g, ' '); };
        window.enter = async (stage) => {
            g._startStage(stage);
            for (let i = 0; i < 1500 && !(/play$/i.test(g.scene) && !(g.transition > 0)); i++) {
                if (i % 20 === 0) input.pressed.add('shoot');
                tick();
                if (i % 60 === 59) await new Promise((r) => setTimeout(r, 20));
            }
            return g.scene;
        };
    });
    return page;
}

const page = await open({ viewport: { width: 1280, height: 860 } });

// ---- UP on the title ----
const title = await page.evaluate(async () => {
    go('title'); await new Promise((r) => setTimeout(r, 0));
    input.pressed.add('up'); tick();
    const up = [g.scene, g.currentStage, g.transition > 0];
    go('mainMenu'); tick();
    return { up, menu: g._mainMenuItems().some((i) => i.action === 'training') };
});
check('UP on the title does not start Training, which is in the menu', title.up[0] === 'title' && !title.up[2] && title.menu, JSON.stringify(title));

// ---- relics and credits ----
const lines = await page.evaluate(() => {
    const out = {};
    for (const [name, device, style] of [['keyboard', 'keyboard'], ['pad', 'gamepad'], ['playstation', 'gamepad', 'playstation'], ['touch', 'touch']]) {
        use(device, style);
        go('relicPick');
        g._relicOffer = { index: 0, choices: [['juggernaut', 'JUGGERNAUT'], ['berserker', 'BERSERKER']].map(([id, n]) => ({ id, name: n, desc: 'A / B' })) };
        const relic = said().find((s) => /TAKE/.test(s));
        go('credits'); g.storyTimer = 0;
        const credits = g._creditsLines().map((l) => l.t).find((t) => /RETURN/.test(t));
        out[name] = [relic, credits];
    }
    g._relicOffer = null; use('keyboard');
    return out;
});
const want = { keyboard: ['LEFT / RIGHT  -  X TO TAKE', 'ENTER TO RETURN'], pad: ['D-PAD  -  X TO TAKE', 'X TO RETURN'],
    playstation: ['D-PAD  -  SQUARE TO TAKE', 'SQUARE TO RETURN'], touch: ['TAP A RELIC TO TAKE IT', 'TAP TO RETURN'] };
for (const [device, w] of Object.entries(want)) check(`relics and credits name what is in use (${device})`, w.join() === lines[device].join(), lines[device].join(' | '));

// ---- small print ----
const small = await page.evaluate(async () => {
    const light = (c) => { const v = (c.length === 4 ? [...c.slice(1)].map((x) => x + x) : c.slice(1).match(/../g)).map((h) => parseInt(h, 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
    const contrast = (c) => (light(c) + 0.05) / (light('#0a0612') + 0.05);
    const out = [];
    for (const device of ['keyboard', 'gamepad', 'touch']) for (const scene of ['title', 'options', 'controls', 'achievements', 'stats', 'soundtrack', 'gallery', 'stageSelect', 'leaderboard', 'credits']) {
        use(device); go(scene); g._creditsSkipped = false; g.storyTimer = 0; g.stageSelectIndex = 0; if (scene === 'leaderboard') g._enterLeaderboard();
        // The last line of the screen is its footer.
        const foot = words().filter((w) => w.y <= 224 - 7).sort((a, b) => b.y - a.y)[0];
        const w = foot.s.length * 6 * foot.scale;
        out.push({ scene, device, s: foot.s, c: +contrast(foot.color).toFixed(2), fits: w <= 256 });
    }
    use('keyboard');
    return out;
});
const pale = small.filter((f) => f.c < 4.5);
check('every footer has a contrast of 4.5 to 1', small.length === 30 && !pale.length, pale.length ? pale.map((f) => `${f.scene} ${f.c}`).slice(0, 5).join(', ') : `at least ${Math.min(...small.map((f) => f.c))}`);
check('and fits the screen', small.every((f) => f.fits), small.filter((f) => !f.fits).map((f) => f.s).join(' | '));
const fixed = small.filter((f) => f.device !== 'keyboard' && /\bP CLOSE|\bESC\b/.test(f.s));
check('no footer names a key of the keyboard on other devices', !fixed.length, fixed.map((f) => `${f.scene} on ${f.device}: ${f.s}`).slice(0, 3).join(' | '));

// ---- pictures that are not here ----
const missing = await page.evaluate(async () => {
    const { sprites } = await import('/src/sprites.js');
    const at = async (stage) => { g.coopMode = g.duoMode = false; return enter(stage); };
    const out = { scene: await at(1) };
    // The boss room is on its way: the stage's own painting stays, with nothing drawn over it.
    const p = g.parallax, own = p.bgKeyOverride, ctx = document.getElementById('screen').getContext('2d');
    let shadows = 0; const draw = p._drawForegroundSilhouettes;
    p._drawForegroundSilhouettes = () => { shadows++; };
    const has = sprites.has;
    p.bgKeyOverride = 'bg_not_here_yet'; p.drawFront(ctx, g.camera); out.loading = shadows; shadows = 0;
    p.bgKeyOverride = null; p.drawFront(ctx, g.camera); out.loaded = shadows; shadows = 0;
    sprites.has = () => false; p.drawFront(ctx, g.camera); out.nothing = shadows; sprites.has = has;
    p.bgKeyOverride = own; p._drawForegroundSilhouettes = draw;
    // A boss card with neither painting nor portrait.
    go('bossIntro'); g._bossIntro = { age: 90, phase: 'villain' };
    const get = sprites.images.get;
    sprites.images.get = function (k) { return /^boss_|^enemy_/.test(k) ? undefined : get.call(this, k); };
    out.said = said().filter((s) => s.length > 3);
    sprites.images.get = get;
    const d = ctx.getImageData(20, 60, 216, 120).data; let red = 0, bright = 0;
    for (let i = 0; i < d.length; i += 4) { if (d[i] > 60 && d[i] > d[i + 1] * 2) red++; bright = Math.max(bright, d[i], d[i + 1], d[i + 2]); }
    g._bossIntro = null;
    return Object.assign(out, { red, bright });
});
check('a boss room that is still loading gets no silhouettes over the painting', missing.loading === 0 && missing.loaded === 0, JSON.stringify([missing.loading, missing.loaded]));
check('without any painting they are still there', missing.nothing === 1);
check('a boss card without pictures is his name on the dark', missing.red === 0 && missing.bright < 40 && missing.said.includes('COPIER 3000'), `${missing.red} red pixels, brightest ${missing.bright}, ${missing.said[0]}`);

// ---- first-person stages ----
const doom = await page.evaluate(async () => {
    const out = { scene: await enter(23) };
    const e = g._doomEngine; e._introT = 0;
    const hint = () => document.getElementById('hint').textContent, tip = () => document.getElementById('context-tip').textContent;
    for (const device of ['keyboard', 'gamepad']) { use(device); out[device] = { panel: panel(), hint: hint(), tip: tip() }; }
    use('keyboard');
    // (the how-to box in the picture is over by then, and the panel has opened)
    e.t = 700; g._enterPauseFrom('doomPlay'); g._pauseAnim = 99; out.pause = said().filter((s) => /DOOR|MAP|JUMP|SHIELD/.test(s));
    out.paused = panel();
    g.coopMode = g.duoMode = false;
    out.after = [await enter(1), panel()];
    return out;
});
for (const [device, door, map] of [['keyboard', 'Z', 'B'], ['gamepad', 'A', 'LB']]) {
    const d = doom[device];
    check(`first person: the page says doors and map (${device})`, d.panel.includes(`Open doors ${door}`) && d.panel.includes(`map ${map}`) && !/shield|jump|grenade|dash/i.test(d.panel + d.hint) && /door/.test(d.hint) && /map/.test(d.hint) && /map/.test(d.tip), `${d.panel} || ${d.hint}`);
}
check('and so does the pause screen', doom.pause.join() === 'Z OPENS DOORS,B FOR THE MAP' && /map B/.test(doom.paused), doom.pause.join(' | '));
check('in other stages the words are the usual ones', /Jump Z/.test(doom.after[1]) && /Grenade V/.test(doom.after[1]) && /Hold shield B/.test(doom.after[1]), doom.after[1]);

// ---- two players ----
const keys = 'ARROWS Z X C V B', second = 'WASD F G H R E', pad = 'L STICK A X B Y LB';
const duo = await page.evaluate(async () => {
    window.__achievements.stats.bonziDefeated = true;
    const row = (label) => { const w = words(), a = w.find((t) => t.s === label && t.x < 20); return a ? w.filter((t) => t.y === a.y && t !== a).sort((p, q) => p.x - q.x).map((t) => t.s).join(' ') : ''; };
    const table = () => [...document.querySelectorAll('.duo-keys tbody tr')].map((r) => [...r.querySelectorAll('kbd')].map((k) => k.textContent).join(' '));
    const out = {};
    use('keyboard'); g.coopMode = g.duoMode = false;
    go('mainMenu'); g.mainMenuIndex = g._mainMenuItems().findIndex((i) => i.action === 'toggleCoop');
    out.off = row('P2');
    for (let i = 0; i < 2; i++) { input.pressed.add('shoot'); tick(); }
    out.menu = [row('P1'), row('P2')];
    use('gamepad'); out.withPad = [row('P1'), row('P2'), row('OR')];
    // Longest names of all: nothing may touch its neighbour.
    use('gamepad', 'playstation');
    const boxes = words().filter((t) => t.y < 50).map((t) => { const w = t.s.length * 6 - 1; return { s: t.s, y: t.y, l: t.align === 'center' ? t.x - w / 2 : t.x, r: t.align === 'center' ? t.x + w / 2 : t.x + w }; });
    out.clash = boxes.filter((a) => boxes.some((b) => a !== b && a.y === b.y && a.l < b.r + 2 && b.l < a.r + 2) || a.l < 4 || a.r > 252).map((b) => b.s);
    use('touch'); out.touch = said().includes('THE TOUCH BUTTONS');
    use('keyboard'); g.currentStage = 1; go('ready'); g._readyTimer = 60;
    const ready = words(); const line = (l) => { const a = ready.find((t) => t.s === l); return ready.filter((t) => t.y === a.y).map((t) => t.s).join(' '); };
    out.ready = ['MOVE', 'FIRE', 'JUMP', 'SHIELD'].map(line);
    go('title'); shell(); document.getElementById('help-button').click(); out.guide = table(); document.getElementById('close-help').click();
    await enter(1); shell(); out.hint = document.getElementById('hint').textContent;
    // Player 2 picks up a controller and jumps with it.
    const button = (pressed) => ({ pressed, touched: pressed, value: +pressed });
    const held = { id: 'Xbox', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => button(false)) };
    navigator.getGamepads = () => [held];
    const poll = (n) => { for (let i = 0; i < n; i++) { input.update(); tick(); } };
    const jump = () => { poll(2); held.buttons[0] = button(true); poll(3); held.buttons[0] = button(false); poll(1); };
    poll(20); jump(); out.padJumps = g.players[1].vy < 0;
    out.padPanel = panel(); out.padHint = document.getElementById('hint').textContent;
    // In the first-person stages player 1's arrows used to stop turning then.
    await enter(23); const e = g._doomEngine; e._introT = 0; e.t = 20;
    jump(); out.padDoom = said().filter((s) => /TURN|DOOR|MAP|BONZI/.test(s));
    input.held.add('right'); const a = e.player.angle; tick(10); out.turned = e.player.angle - a; input.held.delete('right');
    navigator.getGamepads = () => []; g.scene = 'title'; poll(2); use('keyboard');
    await enter(1);
    return out;
});
check('choosing DUO shows the keys of both players', !duo.off && duo.menu.join('|') === `${keys}|${second}`, duo.menu.join(' | '));
check('with a controller, that is player 2, and his keys stay', duo.withPad.join('|') === `${keys}|${pad}|${second}`, duo.withPad.join(' | '));
check('the longest names have room', !duo.clash.length, duo.clash.join(' '));
check('on a phone player 1 has the touch buttons', duo.touch);
check('the card before the stage has a column for each', duo.ready.join() === 'MOVE ARROWS WASD,FIRE X G,JUMP Z F,SHIELD B E', duo.ready.join(' | '));
check('the guide of the page lists both', duo.guide.join('|') === `${keys}|${second}|${pad}`, duo.guide.join(' | '));
check('and the line under the picture', /Player 1: Z jump.*Player 2: WASD move, F jump, G fire/.test(duo.hint), duo.hint);
check('player 1 is still told his keys when player 2 uses the controller', duo.padJumps && /Jump Z/.test(duo.padPanel) && /Player 1: Z jump.*Player 2: .*A jump, X fire/.test(duo.padHint), duo.padHint);
check('also in the first-person stages, where his arrows go on turning', duo.turned > 0.1 && ['LEFT RIGHT TO TURN', 'Z OPENS DOORS', 'B FOR THE MAP', 'P2 X CALLS BONZI'].every((s) => duo.padDoom.includes(s)), `${duo.turned.toFixed(2)} rad, ${duo.padDoom.join(' | ')}`);

// The words are true: his keys, pressed for real, move player 2.
const at = () => page.evaluate(() => { const p = g.players[1]; return { x: p.x, vy: p.vy, y: p.y }; });
await page.evaluate(() => { tick(2); document.getElementById('screen').focus(); });
const before = await at();
await page.keyboard.down('d'); await page.evaluate(() => tick(15)); await page.keyboard.up('d');
const ran = await at();
await page.keyboard.down('f'); await page.evaluate(() => tick(4)); await page.keyboard.up('f');
const jumped = await at();
check('D and F do move player 2', ran.x > before.x + 5 && jumped.y < ran.y - 3, JSON.stringify([before, ran, jumped]));
await page.context().close();

// ---- a phone ----
const phone = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
await phone.evaluate(() => { go('title'); tick(); shell(); });
await phone.locator('#menu-nav [data-menu-input="up"]').tap();
const tapped = await phone.evaluate(() => { tick(); return [g.scene, g.transition > 0]; });
check('a tap on the up arrow of the title stays on the title', tapped[0] === 'title' && !tapped[1], tapped.join());
const deck = () => phone.evaluate(() => { shell(); return [...document.querySelectorAll('#touch-overlay .act-btn')].filter((b) => b.offsetParent).map((b) => b.firstChild.textContent.trim() || b.textContent.trim()).join(' '); });
await phone.evaluate(async () => { await enter(23); g._doomEngine._introT = 0; g._doomEngine.t = 20; });
const buttons = await deck();
check('first person on a phone: Use and Map, and no button that does nothing', buttons === 'Use Fire Map Swap', buttons);
await phone.locator('#touch-overlay [data-act="shield"]').tap();
const map = await phone.evaluate(() => { tick(); return [g._doomEngine._automapOpen, said().find((s) => /CLOSE/.test(s))]; });
check('Map opens the map, and the map names the button', map[0] && map[1] === 'MAP TO CLOSE', map.join());
await phone.evaluate(async () => { await enter(1); });
const usual = await deck();
check('and elsewhere the usual six', usual === 'Jump Fire Dash Bomb Shield Swap', usual);

check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
console.log(fails.length ? `\nFAILED: ${fails.join('; ')}` : '\nall good');
process.exit(fails.length ? 1 : 0);
