// R728: prompts name what the player is holding, and they are true.
// @probe-timeout 60000
import { chromium } from 'playwright';

const browser = await chromium.launch();
const fails = [], errors = [];
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) fails.push(name);
};
async function open(opts) {
    const page = await (await browser.newContext(opts)).newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('http://localhost:8765/?art=lazy', { waitUntil: 'commit' });
    await page.waitForFunction(() => window.__game && window.__game.scene === 'title', null, { timeout: 40000 });
    await page.waitForTimeout(600);
    return page;
}
const hint = (page) => page.evaluate(() => document.getElementById('hint').textContent);

{
    const page = await open({ viewport: { width: 1024, height: 768 } });
    check('the title hint tells the truth', /^Enter to start$/.test(await hint(page)), await hint(page));

    // Options: Enter flips a switch.
    const flipped = await page.evaluate(async () => {
        const { options } = await import('/src/options.js');
        const g = window.__game, press = (a) => { g.constructor; window.__press.add(a); };
        const { input } = await import('/src/input.js');
        window.__press = input.pressed;
        g.scene = 'options'; g.optionsIndex = 4;               // SCANLINES
        const before = options.get('scanlines');
        press('start'); g._tickOptions(); input.pressed.clear();
        const after = options.get('scanlines');
        g.optionsIndex = 0;                                    // MASTER VOLUME: confirm must not change it
        const vol = options.get('masterVol');
        press('start'); g._tickOptions(); input.pressed.clear();
        return { flips: before !== after, volumeKept: vol === options.get('masterVol') };
    });
    check('Enter flips a switch in Options and leaves sliders alone', flipped.flips && flipped.volumeKept, JSON.stringify(flipped));

    // A controller's START sends start and pause together.
    const go = await page.evaluate(async () => {
        const { input } = await import('/src/input.js');
        const g = window.__game;
        g.scene = 'mainMenu'; g.mainMenuIndex = 0; g.transition = 0;
        input.pressed.add('start'); input.pressed.add('pause');
        g._tickMainMenu(); input.pressed.clear();
        return { scene: g.scene, target: g.transitionTarget };
    });
    check('START on a controller starts the game from the menu', go.target === 'story', JSON.stringify(go));

    // Training text, filled in for each device.
    const cards = await page.evaluate(async () => {
        const { STAGE_LOADERS } = await import('/src/level.js');
        const { actionPrompt } = await import('/src/control_prompts.js');
        const { textWidth } = await import('/src/pixelfont.js');
        const out = {};
        for (const device of ['keyboard', 'gamepad', 'touch']) {
            const lines = STAGE_LOADERS[15]().banners.flatMap((b) => b.lines)
                .map((l) => l.replace(/\{(\w+)\}/g, (_, a) => actionPrompt(a, { compact: true, device })));
            const widest = lines.reduce((a, l) => (textWidth(l) > textWidth(a) ? l : a), '');
            out[device] = { widest, px: textWidth(widest), braces: lines.some((l) => /[{}?]/.test(l)), jump: lines.find((l) => /TO LEAP/.test(l)) };
        }
        return out;
    });
    for (const [device, c] of Object.entries(cards)) check(`Training text fits and is filled in (${device})`, c.px <= 190 && !c.braces, `"${c.jump}", widest ${c.px}px "${c.widest}"`);
    await page.context().close();
}
{
    // A phone: the words SKIP STORY are a button.
    const page = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const box = await page.locator('#screen').boundingBox();
    const tap = (x, y) => page.touchscreen.tap(box.x + box.width * x / 256, box.y + box.height * y / 224);
    await tap(128, 60); await page.waitForTimeout(500);
    check('the phone hint does not mention keys', !/Enter|Esc|↑/.test(await hint(page)), await hint(page));
    await page.evaluate(() => { const g = window.__game; g.transition = 0; g.storyPage = 0; g.storyTimer = 0; g.scene = 'story'; });
    await page.waitForTimeout(500);
    await tap(128, 60); await page.waitForTimeout(200);
    const read = await page.evaluate(() => window.__game.currentStage && window.__game.scene);
    await tap(30, 218);
    const left = await page.waitForFunction(() => window.__game.scene === 'stageIntro', null, { timeout: 6000 }).then(() => true).catch(() => false);
    check('tapping SKIP STORY skips the story', read === 'story' && left, await page.evaluate(() => window.__game.scene));
    await page.context().close();
}
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
process.exit(fails.length ? 1 : 0);
