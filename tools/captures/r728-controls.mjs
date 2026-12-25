// R728: touch buttons stay off the action, one thumb can steer eight ways, and
// the keyboard always comes back to the game.
// @probe-timeout 90000
import { chromium } from 'playwright';

const browser = await chromium.launch();
const fails = [], errors = [];
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) fails.push(name);
};
async function open(opts) {
    const ctx = await browser.newContext(opts);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('http://localhost:8765/?art=lazy', { waitUntil: 'commit' });
    await page.waitForFunction(() => window.__game && window.__game.scene === 'title', null, { timeout: 40000 });
    return { ctx, page };
}
// Straight into stage 1, with the tick loop left running.
async function play(page) {
    await page.evaluate(() => { const g = window.__game; g._startStage(1); g.transition = 0; g.transitionTarget = null; g.scene = 'play'; g.enemies.enemies.length = 0; });
    await page.waitForTimeout(400);
}
const held = (page) => page.evaluate(() => [...window.__game.player.input.held].sort().join('+'));

for (const [name, width, height] of [['phone upright', 390, 844], ['small phone upright', 360, 640], ['phone sideways', 844, 390], ['tablet upright', 820, 1180], ['tablet sideways', 1180, 820],
    ['short phone upright', 375, 553], ['unfolded phone', 690, 729], ['wider unfolded phone', 701, 741]]) {
    const { ctx, page } = await open({ viewport: { width, height }, isMobile: true, hasTouch: true });
    await play(page);
    const r = await page.evaluate(() => {
        const pic = document.getElementById('screen').getBoundingClientRect();
        const btn = [...document.querySelectorAll('#touch-overlay [data-act]')].filter((b) => !b.hidden && b.offsetParent)
            .map((b) => ({ act: b.dataset.act, r: b.getBoundingClientRect() }));
        const over = btn.filter(({ r }) => Math.min(r.right, pic.right) - Math.max(r.left, pic.left) > 4 && Math.min(r.bottom, pic.bottom) - Math.max(r.top, pic.top) > 4);
        const off = btn.filter(({ r }) => r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1);
        const small = btn.filter(({ r }) => Math.min(r.width, r.height) < 40);
        return { n: btn.length, over: over.map((b) => b.act), off: off.map((b) => b.act), small: small.map((b) => `${b.act} ${Math.round(b.r.width)}`), pic: Math.round(pic.width), sideways: document.documentElement.scrollWidth > innerWidth + 1 };
    });
    check(`${name}: no button covers the picture`, r.n >= 9 && !r.over.length, `${r.n} buttons, picture ${r.pic}px wide${r.over.length ? `, covering: ${r.over}` : ''}`);
    check(`${name}: every button is on screen and big enough`, !r.off.length && !r.small.length && !r.sideways, [...r.off.map((b) => `${b} off screen`), ...r.small].join(', ') || 'ok');
    if (name === 'phone upright') {
        // One thumb: right, roll to up-right, to up, then lift.
        const pad = await page.locator('#touch-overlay .dpad').boundingBox();
        const cdp = await ctx.newCDPSession(page);
        const at = (fx, fy) => [{ x: pad.x + pad.width * fx, y: pad.y + pad.height * fy, id: 1 }];
        const seen = [];
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0.9, 0.5) }); await page.waitForTimeout(80); seen.push(await held(page));
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(0.82, 0.18) }); await page.waitForTimeout(80); seen.push(await held(page));
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(0.5, 0.1) }); await page.waitForTimeout(80); seen.push(await held(page));
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await page.waitForTimeout(80); seen.push(await held(page) || 'none');
        check('one thumb rolls through a diagonal', seen.join(' > ') === 'right > right+up > up > none', seen.join(' > '));
    }
    await ctx.close();
}

{
    // A laptop with a touchscreen: buttons only while a finger is in use.
    const { ctx, page } = await open({ viewport: { width: 1280, height: 800 }, hasTouch: true });
    await play(page);
    const deck = () => page.evaluate(() => document.getElementById('touch-overlay').dataset.active);
    await page.keyboard.press('ArrowRight'); await page.waitForTimeout(250);
    const keys = await deck();
    const box = await page.locator('#screen').boundingBox();
    await page.touchscreen.tap(box.x + 200, box.y + 200); await page.waitForTimeout(250);
    check('touch buttons follow the device in use', keys === 'false' && await deck() === 'true', `keys: ${keys}, after a tap: ${await deck()}`);

    // The mouse crosses the picture once, then the player uses the keys.
    await page.mouse.move(box.x + 60, box.y + 60); await page.mouse.move(box.x + 90, box.y + 80);
    await page.waitForTimeout(1700);
    await page.evaluate(() => { const p = window.__game.player; p.facing = 1; p.bullets.length = 0; });
    await page.keyboard.down('ArrowRight'); await page.waitForTimeout(100);
    await page.keyboard.down('x'); await page.waitForTimeout(150);
    const shot = await page.evaluate(() => { const b = window.__game.player.bullets.at(-1); return b ? [b.vx, b.vy] : null; });
    await page.keyboard.up('x'); await page.keyboard.up('ArrowRight');
    check('the keys take the aim back from an idle mouse', !!shot && shot[0] > 3 && Math.abs(shot[1]) < 0.3, JSON.stringify(shot));

    // A letter key on a Russian layout.
    const jumped = await page.evaluate(() => {
        const g = window.__game;
        dispatchEvent(new KeyboardEvent('keydown', { key: '\u044f', code: 'KeyZ', bubbles: true }));
        const down = g.player.input.held.has('jump');
        dispatchEvent(new KeyboardEvent('keyup', { key: '\u044f', code: 'KeyZ', bubbles: true }));
        return down && !g.player.input.held.has('jump');
    });
    check('letter keys work on a non-Latin layout', jumped);

    // Someone who bound Fire to that very letter, and Jump to a French one.
    const bound = await page.evaluate(async () => {
        const { rebindKey, resetKeyBindings } = await import('/src/input.js');
        const input = window.__game.player.input;
        const press = (key, code, action) => {
            dispatchEvent(new KeyboardEvent('keydown', { key, code, bubbles: true }));
            const down = input.held.has(action);
            dispatchEvent(new KeyboardEvent('keyup', { key, code, bubbles: true }));
            return down;
        };
        rebindKey('shoot', '\u0447'); rebindKey('jump', '\u00e9');
        const out = { fire: press('\u0447', 'KeyX', 'shoot'), jump: press('\u00e9', 'Digit2', 'jump') };
        resetKeyBindings();
        return out;
    });
    check('keys bound on a non-Latin layout work', bound.fire && bound.jump, JSON.stringify(bound));

    // In duo that key may sit in player 2's cluster. Then it is player 2's alone.
    const duo = await page.evaluate(async () => {
        const { input, input2, rebindKey, resetKeyBindings, setDuoActive } = await import('/src/input.js');
        rebindKey('jump', '\u0444');                        // the A key on a Russian layout
        setDuoActive(true);
        dispatchEvent(new KeyboardEvent('keydown', { key: '\u0444', code: 'KeyA', bubbles: true }));
        const out = { one: [...input.held].join(), two: [...input2.held].join() };
        dispatchEvent(new KeyboardEvent('keyup', { key: '\u0444', code: 'KeyA', bubbles: true }));
        setDuoActive(false); resetKeyBindings();
        return out;
    });
    check('in duo one key moves one player', duo.one === '' && duo.two === 'left', JSON.stringify(duo));

    // Aim with the mouse, stand still, fire with the key: the aim stays.
    const spot = await page.evaluate(() => { const g = window.__game, p = g.player; p.bullets.length = 0; return { x: p.x + 60 - g.camera.viewX, y: p.y - 50 - g.camera.viewY }; });
    const at = (dx) => [box.x + (spot.x + dx) / 256 * box.width, box.y + spot.y / 224 * box.height];
    await page.mouse.move(...at(-20)); await page.mouse.move(...at(0));
    await page.waitForTimeout(1800);
    await page.keyboard.down('x'); await page.waitForTimeout(120); await page.keyboard.up('x');
    const aimed = await page.evaluate(() => { const b = window.__game.player.bullets.at(-1); return b ? Math.round(Math.atan2(-b.vy, b.vx) * 180 / Math.PI) : null; });
    check('a mouse left on its target keeps aiming while the key fires', aimed > 20 && aimed < 70, `${aimed} degrees up`);

    // Some browsers do not report how far the mouse moved.
    const aims = await page.evaluate(() => {
        const input = window.__game.player.input, c = document.getElementById('screen'), r = c.getBoundingClientRect();
        input.aimActive = false;
        const e = new MouseEvent('mousemove', { clientX: r.left + 90, clientY: r.top + 60, bubbles: true });
        for (const k of ['movementX', 'movementY']) Object.defineProperty(e, k, { value: undefined });
        c.dispatchEvent(e);
        return input.aimActive;
    });
    check('the mouse aims in browsers that do not report movement', aims);

    // Esc leaves fullscreen and is delivered as a key as well: one pause.
    const esc = await page.evaluate(async () => {
        const g = window.__game;
        dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        document.dispatchEvent(new Event('fullscreenchange'));
        await new Promise((r) => setTimeout(r, 200));
        dispatchEvent(new KeyboardEvent('keyup', { key: 'Escape', bubbles: true }));
        const scene = g.scene; g.scene = 'play';
        return scene;
    });
    check('Esc out of fullscreen pauses, and stays paused', esc === 'pause', esc);

    // A controller that goes away pauses, but only if it was in use.
    const pads = await page.evaluate(async () => {
        const g = window.__game, input = g.player.input, nap = (ms) => new Promise((r) => setTimeout(r, ms)), out = {};
        const tell = (type, gamepad) => { const e = new Event(type); e.gamepad = gamepad; dispatchEvent(e); };
        for (const used of [false, true]) {
            const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
            let list = [{ id: 'Xbox', index: 0, connected: true, mapping: 'standard', buttons, axes: [0, 0, 0, 0] }];
            navigator.getGamepads = () => list;
            g.scene = 'play';
            tell('gamepadconnected', list[0]); await nap(80);
            if (used) { buttons[0].pressed = true; await nap(100); buttons[0].pressed = false; await nap(80); }
            const device = input.activeDevice, gone = list[0];
            list = []; tell('gamepaddisconnected', gone); await nap(80);
            out[used ? 'used' : 'idle'] = `${device} > ${g.scene}`;
        }
        return out;
    });
    check('losing the controller pauses the game', pads.used === 'gamepad > pause', pads.used);
    check('one that was only plugged in does not', pads.idle === 'keyboard > play', pads.idle);

    // Reduced motion covers the lightning.
    const flash = await page.evaluate(async () => {
        const { options } = await import('/src/options.js');
        const { Parallax } = await import('/src/parallax.js');
        const px = new Parallax(); px.setTheme(window.__game.parallax.theme);
        let fills = 0;
        const ctx = new Proxy({}, { get: (_, k) => (k === 'fillRect' ? () => { fills++; } : () => {}), set: () => true });
        px._lightningT = 5; px._lightning = { x: 1, y: 1 };
        options.values.reducedMotion = true;
        try { px._drawLightning(ctx); } catch (_) { fills = -1; }
        options.values.reducedMotion = false;
        return fills;
    });
    check('Reduced Motion stops the lightning flash', flash === 0, `${flash} fills`);
    await ctx.close();
}

{
    // Click Controls, close the guide, press Enter: the game must get the key.
    const { ctx, page } = await open({ viewport: { width: 1280, height: 800 } });
    await page.click('#help-button'); await page.waitForTimeout(200);
    await page.click('#close-help'); await page.waitForTimeout(200);
    await page.keyboard.press('Enter'); await page.waitForTimeout(900);
    const s = await page.evaluate(() => ({ open: document.getElementById('controls-dialog').open, scene: window.__game.scene }));
    check('Enter reaches the game after closing the guide', !s.open && s.scene !== 'title', JSON.stringify(s));
    await ctx.close();
}
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
process.exit(fails.length ? 1 : 0);
