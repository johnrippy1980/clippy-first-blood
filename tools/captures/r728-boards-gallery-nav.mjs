// R728: the leaderboard and gallery can be browsed the way they say, on every
// device.
//  - both footers promised TAB, which in a menu moves browser focus instead
//  - phones had no way at all to change board or gallery section
//  - the gallery's last row, the reward for finishing, was below the screen
//
// Real key presses, a controller seen by the browser, and real taps on a
// phone-sized page. The control pressed is always the one named on screen.
// @probe-timeout 90000
import { chromium } from 'playwright';

const browser = await chromium.launch();
const errors = [];
const fails = [];
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) fails.push(name);
};
async function open(options) {
    const page = await (await browser.newContext(options)).newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/api/runs**', (route) => route.fulfill({ json: { ok: true, entries: [{ name: 'ACE', score: 9000, time_frames: 4000, stages_cleared: 9 }] } }));
    // Keep a copy of every string the game draws, to read the screen as a player does.
    await page.route('**/src/pixelfont.js', async (route) => {
        const r = await route.fetch();
        const log = "\n if (globalThis.__text && ctx.canvas.id === 'screen') globalThis.__text.push({ s: String(s).toUpperCase(), x, y, color });";
        await route.fulfill({ response: r, body: (await r.text()).replace(/(export function drawText(?:Outlined)?\([^{]*\{)/g, `$1${log}`) });
    });
    await page.addInitScript(() => {
        const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
        window.__pad = null;
        window.plugIn = (id) => { window.__pad = { index: 0, id, connected: true, buttons, axes: [0, 0, 0, 0] }; };
        window.padButton = (i, down) => { buttons[i].pressed = down; };
        navigator.getGamepads = () => [window.__pad];
    });
    await page.goto('http://localhost:8765/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__game && window.__game.scene === 'title', null, { timeout: 40000 });
    await page.evaluate(() => {
        window.__achievements.unlocked.add('clear_game');
        window.readScreen = () => { window.__text = []; window.__game.render(); const t = window.__text; window.__text = null; return t; };
        // The last line drawn at the bottom; the menu behind is painted over.
        window.footer = () => readScreen().filter((e) => e.y >= 214).at(-1)?.s || '';
        window.where = () => { const g = window.__game; return g.scene === 'leaderboard' ? g._lbTabs[g._lbTab].mode : g.scene === 'gallery' ? g.galleryTab || 'scenes' : g.scene; };
    });
    const go = async (action) => {
        await page.evaluate((a) => {
            const g = window.__game;
            g.scene = 'mainMenu'; g.galleryTab = 'scenes'; g._galleryViewing = false;
            g.mainMenuIndex = g._mainMenuItems().findIndex((i) => i.action === a);
        }, action);
        await page.waitForTimeout(80);
    };
    return { page, go };
}
const where = (page) => page.evaluate(() => where());
// Wait until the screen has moved on from `from`; report where it is.
const moved = async (page, from) => { await page.waitForFunction((f) => where() !== f, from, { timeout: 1500 }).catch(() => {}); return where(page); };
// The control the footer names for an action, e.g. "Q" in "Q BOARD".
const named = async (page, what) => (await page.evaluate(() => footer())).match(new RegExp(`(\\S+) ${what}\\b`))?.[1];

const { page, go } = await open({ viewport: { width: 1024, height: 768 } });
const box = await page.locator('#screen').boundingBox();
const at = (x, y) => [box.x + x / 256 * box.width, box.y + y / 224 * box.height];

// --- keyboard ---
{
    await page.focus('#screen');
    for (const [action, what, all] of [['leaderboard', 'BOARD', 'any timeTrial endless weekly daily'], ['gallery', 'SECTION', 'scenes enemies bosses']]) {
        await go(action); await page.keyboard.press('Enter');
        await page.waitForFunction((s) => window.__game.scene === s, action, { timeout: 3000 });
        const key = await named(page, what), seen = [await where(page)];
        const presses = all.split(' ').length;
        for (let i = 0; i < presses; i++) { await page.keyboard.press(key === 'TAB' ? 'Tab' : (key || 'F9').toLowerCase()); seen.push(await moved(page, seen.at(-1))); }
        check(`keyboard, ${action}: the key it names goes through every one`, seen.join(' ') === `${all} ${all.split(' ')[0]}`, `${key}: ${seen.join(' ')}`);
        check(`keyboard, ${action}: the game keeps the focus`, await page.evaluate(() => document.activeElement.id) === 'screen');
        const close = await named(page, 'CLOSE');
        await page.focus('#screen'); await page.keyboard.press({ ESC: 'Escape' }[close] || close);
        check(`keyboard, ${action}: so does the one for closing`, await moved(page, seen.at(-1)) === 'mainMenu', close);
    }
    // Shift and B were the only keys that worked before. They still do.
    await go('leaderboard'); await page.keyboard.press('Enter'); await page.waitForFunction(() => window.__game.scene === 'leaderboard');
    await page.keyboard.press('Shift'); const shift = await moved(page, 'any');
    await page.keyboard.press('b'); check('keyboard, leaderboard: Shift and B still work', shift === 'timeTrial' && await moved(page, 'timeTrial') === 'endless', shift);
    // The mouse can do it too, and hovering alone changes nothing.
    const title = await page.evaluate(() => { const t = readScreen().find((e) => /ENDLESS/.test(e.s)); return t && [t.x, t.y + 3]; });
    await page.mouse.move(...at(title[0] + 30, title[1])); await page.waitForTimeout(150);
    const hover = await where(page);
    await page.mouse.click(...at(title[0] + 30, title[1])); const right = await moved(page, 'endless');
    await page.mouse.click(...at(title[0] - 30, title[1])); const left = await moved(page, right);
    check('mouse, leaderboard: the title steps either way', [hover, right, left].join() === 'endless,weekly,endless', [hover, right, left].join());
}

// --- a player who gave Q to something else: only TAB is left on "swap" ---
{
    await page.evaluate(async () => (await import('/src/input.js')).rebindKey('grenade', 'q'));
    await go('leaderboard'); await page.keyboard.press('Enter'); await page.waitForFunction(() => window.__game.scene === 'leaderboard', null, { timeout: 3000 });
    const key = await named(page, 'BOARD');
    await page.keyboard.press(key === 'TAB' ? 'Tab' : (key || 'F9').toLowerCase());
    check('keyboard, Q remapped: the key it names still works', await moved(page, 'any') === 'timeTrial', key);
    await page.evaluate(async () => (await import('/src/input.js')).resetKeyBindings());
}

// --- the gallery: every picture can be reached, seen and opened ---
{
    await go('gallery'); await page.keyboard.press('Enter'); await page.waitForFunction(() => window.__game.scene === 'gallery', null, { timeout: 3000 });
    const grid = await page.evaluate(() => {
        const g = window.__game, out = { hidden: [], clash: [], total: 0 };
        for (const tab of ['scenes', 'enemies', 'bosses']) {
            g.galleryTab = tab;
            const list = g._galleryEntries();
            for (let i = 0; i < list.length; i++) {
                g.galleryIndex = i;
                const t = readScreen(), foot = t.filter((e) => e.y >= 214 && /CLOSE/.test(e.s))[0]?.y ?? 216;
                const from = t.findLastIndex((e) => /GALLERY$/.test(e.s));   // below that is the menu behind
                const lit = t.slice(from).filter((e) => e.color === '#ffe070' && e.y > 30), plain = (x) => x.replace(/[^A-Z0-9]/g, '');
                out.total++;
                if (!plain(lit.map((e) => e.s).join('')).includes(plain(list[i].label)) || lit.some((e) => e.y + 7 > foot)) out.hidden.push(`${tab}/${list[i].label}`);
                if (t.slice(from).some((e) => e.y < foot && e.y + 7 > foot)) out.clash.push(`${tab}/${i}`);
            }
        }
        g.galleryTab = 'scenes'; g.galleryIndex = 0;
        return out;
    });
    check('gallery: every entry is on screen when selected', !grid.hidden.length, grid.hidden.join(', ') || `${grid.total} entries`);
    check('gallery: no label runs into the footer', !grid.clash.length, `${grid.clash.length} of ${grid.total} positions`);
    // Down to the ending with the keys, and open it.
    for (let i = 0; i < 5; i++) { await page.keyboard.press('ArrowDown'); await page.waitForTimeout(60); }
    await page.keyboard.press('x'); await page.waitForTimeout(150);
    const ending = await page.evaluate(() => [window.__game._galleryViewing, readScreen().map((e) => e.s).includes('ENDING')].join());
    check('gallery: five rows down is the ENDING, and it opens', ending === 'true,true', ending);
    await page.keyboard.press('x'); await page.waitForTimeout(100);
    // Pointing at a row must not move the grid, or the click opens another picture.
    const spot = await page.evaluate(() => { window.__game.galleryIndex = 0; const t = readScreen().filter((e) => /CHOPPER/.test(e.s))[0]; return t && [t.x, t.y - 12]; });
    let opened = 'not on screen';
    if (spot) {
        await page.mouse.move(...at(spot[0] - 3, spot[1])); await page.waitForTimeout(120);
        await page.mouse.move(...at(spot[0], spot[1])); await page.waitForTimeout(120);
        await page.mouse.click(...at(...spot)); await page.waitForTimeout(200);
        opened = await page.evaluate(() => { const g = window.__game; return g._galleryViewing ? g._galleryEntries()[g.galleryIndex].label : 'nothing opened'; });
    }
    check('gallery: a click opens the picture under the pointer', opened === 'CHOPPER', opened);
}

// --- controllers ---
for (const [pad, id] of [['Xbox', 'Xbox 360 Controller'], ['PlayStation', 'DualSense Wireless Controller (054c)']]) {
    const BUTTONS = { X: 2, LB: 4, RB: 5, VIEW: 8, MENU: 9, SQUARE: 2, L1: 4, R1: 5, SHARE: 8, OPTIONS: 9 };
    const press = async (i) => { await page.evaluate((b) => padButton(b, true), i); await page.waitForTimeout(90); await page.evaluate((b) => padButton(b, false), i); await page.waitForTimeout(60); };
    await page.evaluate((name) => plugIn(name), id);
    for (const [action, what, all] of [['leaderboard', 'BOARD', 'any timeTrial endless weekly daily'], ['gallery', 'SECTION', 'scenes enemies bosses']]) {
        await go(action); await press(2);
        await page.waitForFunction((s) => window.__game.scene === s, action, { timeout: 3000 });
        const text = await page.evaluate(() => footer()), button = await named(page, what), seen = [await where(page)];
        for (let i = 0; i < all.split(' ').length; i++) { if (button in BUTTONS) await press(BUTTONS[button]); seen.push(await moved(page, seen.at(-1))); }
        check(`${pad}, ${action}: the button it names goes through every one`, seen.join(' ') === `${all} ${all.split(' ')[0]}`, `${button}: ${seen.join(' ')}`);
        await press(8); check(`${pad}, ${action}: the weapon-swap button works too`, await moved(page, seen.at(-1)) !== seen.at(-1));
        const fits = await page.evaluate(async (t) => (await import('/src/pixelfont.js')).textWidth(t) <= 256, text);
        const close = await named(page, 'CLOSE'), from = await where(page);
        if (close in BUTTONS) await press(BUTTONS[close]);
        check(`${pad}, ${action}: the footer fits, and its close button closes`, fits && await moved(page, from) === 'mainMenu', text);
    }
}
await page.context().close();

// --- a phone ---
{
    const { page, go } = await open({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    const tap = async (x, y) => { const b = await page.locator('#screen').boundingBox(); await page.touchscreen.tap(b.x + x / 256 * b.width, b.y + y / 224 * b.height); await page.waitForTimeout(120); };
    const nav = async (which) => { await page.locator(`[data-menu-input="${which}"]`).tap(); await page.waitForTimeout(120); };
    const spot = (re) => page.evaluate((src) => { const t = readScreen().filter((e) => new RegExp(src).test(e.s))[0]; return t ? [t.x, t.y + 3] : null; }, re);
    await tap(128, 200);                                    // title -> main menu
    await go('leaderboard'); await nav('shoot');
    await page.waitForFunction(() => window.__game.scene === 'leaderboard', null, { timeout: 3000 });
    const seen = [await where(page)];
    for (let i = 0; i < 5; i++) { const t = await spot('ANY%|TIME TRIAL|ENDLESS|WEEKLY|DAILY'); await tap(t[0] + 25, t[1]); seen.push(await moved(page, seen.at(-1))); }
    check('phone, leaderboard: tapping the board name reaches every board', seen.join(' ') === 'any timeTrial endless weekly daily any', seen.join(' '));
    const t = await spot('ANY%'); await tap(t[0] - 25, t[1]);
    check('phone, leaderboard: and back the other way', await moved(page, 'any') === 'daily', await where(page));
    const lbFoot = await page.evaluate(() => footer());
    check('phone, leaderboard: no keys it does not have are promised', !/\bTAB\b|\bX SAVE|\bQ\b|\bP CLOSE|SWAP/.test(lbFoot) && /TAP/.test(lbFoot), lbFoot);
    await nav('up'); await nav('shoot');
    check('phone, leaderboard: entering a name still works', await page.evaluate(() => window.__leaderboard.name) === 'BAA', await page.evaluate(() => window.__leaderboard.name));

    await go('gallery'); await nav('shoot');
    await page.waitForFunction(() => window.__game.scene === 'gallery', null, { timeout: 3000 });
    const tabs = [];
    for (const tab of ['BOSSES', 'ENEMIES', 'SCENES']) { await tap(...await spot(`^${tab}$`)); tabs.push(await where(page)); }
    check('phone, gallery: each section opens with a tap on its name', tabs.join(' ') === 'bosses enemies scenes', tabs.join(' '));
    const pic = await spot('^HOME$'); await tap(pic[0], pic[1] - 14);
    const shown = await page.evaluate(() => { const g = window.__game; return g._galleryViewing ? g._galleryEntries()[g.galleryIndex].label : 'nothing'; });
    await tap(128, 110);
    check('phone, gallery: a tap opens a picture, another closes it', shown === 'HOME' && !await page.evaluate(() => window.__game._galleryViewing), shown);
    for (let i = 0; i < 5; i++) await nav('down');
    const last = await spot('MEMES'); if (last) await tap(last[0], last[1] - 14);
    const reached = await page.evaluate(() => { const g = window.__game; return g._galleryViewing && g._galleryEntries()[g.galleryIndex].label; });
    check('phone, gallery: the last row can be reached and opened', reached === 'MEMES', last ? `MEMES at y ${last[1]}` : 'not on screen');
    await nav('pause');
    const gFoot = await page.evaluate(() => footer());
    check('phone, gallery: the footer talks about tapping', !/\bTAB\b|\bX VIEW|\bQ\b|SWAP/.test(gFoot) && /TAP/.test(gFoot), gFoot);
    await page.context().close();
}
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));

await browser.close();
process.exit(fails.length ? 1 : 0);
