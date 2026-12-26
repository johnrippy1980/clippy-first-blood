// R728: an error outside the game loop must not end the run, and a real crash
// inside the loop must still stop it and say so.
// @probe-timeout 60000
// @page-errors-expected
import { chromium } from 'playwright';

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
const fails = [];
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) fails.push(name);
};

await page.goto('http://localhost:8765/', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__game && window.__game.scene !== 'boot', null, { timeout: 25000 });
await page.evaluate(() => { window.__game._startStage(1); window.__game.scene = 'play'; });

const ticksOver = (ms) => page.evaluate(async (wait) => {
    const from = window.__game.bootTimer;
    await new Promise((r) => setTimeout(r, wait));
    return window.__game.bootTimer - from;
}, ms);

check('game is running', await ticksOver(400) > 5);

// The three stray kinds players actually hit: a listener that throws, a
// ResizeObserver notice, and an injected script failing.
await page.evaluate(() => {
    document.getElementById('sound-button').addEventListener('click', () => { throw new Error('listener failed'); }, { once: true });
    document.getElementById('sound-button').click();
    window.dispatchEvent(new ErrorEvent('error', { message: 'ResizeObserver loop completed with undelivered notifications.' }));
    const s = document.createElement('script');
    s.textContent = 'throw new Error("injected script failed")';
    document.head.append(s);
});
const after = await ticksOver(400);
check('game keeps running after stray errors', after > 5, `${after} ticks`);

await page.evaluate(() => { window.__game.tick = () => { throw new Error('real crash'); }; });
await page.waitForTimeout(200);
const crashed = await page.evaluate(() => {
    const c = document.getElementById('screen');
    const [r, g, b] = c.getContext('2d').getImageData(4, 88, 1, 1).data;   // the crash card's red rule
    return { rgb: [r, g, b], cardShown: r > 140 && g < 60 && b < 60 };
});
check('a real loop crash still shows the crash card', crashed.cardShown, `rgb ${crashed.rgb}`);

await browser.close();
process.exit(fails.length ? 1 : 0);
