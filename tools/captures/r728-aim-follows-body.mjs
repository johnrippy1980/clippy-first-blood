// R728: without a mouse or stick, the gun points where Clippy faces.
// @probe-timeout 60000
import { chromium } from 'playwright';

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const fails = [];
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) fails.push(name);
};
await page.goto('http://localhost:8765/', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__game && window.__game.scene !== 'boot', null, { timeout: 25000 });
await page.evaluate(() => window.__game._startStage(1));
await page.waitForFunction(() => window.__game.scene === 'stageIntro', null, { timeout: 5000 });
await page.focus('#screen');
for (let i = 0; i < 60 && await page.evaluate(() => window.__game.scene) !== 'play'; i++) {
    await page.keyboard.press('Enter');
    await page.waitForTimeout(100);
}
await page.evaluate(() => { const g = window.__game; g.enemies.enemies.length = 0; g.player.weapon = 'MG'; });
const state = () => page.evaluate(() => {
    const p = window.__game.player, b = p.bullets.filter((k) => !k.stuck).at(-1);
    return { facing: p.facing, vx: b ? b.vx : null, vy: b ? b.vy : null, aimActive: p.input.aimActive, x: p.x };
});
const clear = () => page.evaluate(() => { window.__game.player.bullets.length = 0; });

await page.keyboard.down('ArrowRight'); await page.waitForTimeout(500); await page.keyboard.up('ArrowRight');
await page.keyboard.down('ArrowLeft'); await page.waitForTimeout(250); await page.keyboard.up('ArrowLeft');
await page.waitForTimeout(150);
const rest = await state();
check('letting go of LEFT leaves Clippy facing left', rest.facing === -1, `facing ${rest.facing}`);
await clear();
await page.keyboard.down('x'); await page.waitForTimeout(180);
const left = await state(); await page.keyboard.up('x');
check('and he shoots left', left.vx < 0 && Math.abs(left.vy) < 0.1, `bullet velocity ${left.vx}, ${left.vy}`);

await clear();
await page.keyboard.down('ArrowUp'); await page.keyboard.down('x'); await page.waitForTimeout(140);
const up = await state(); await page.keyboard.up('x'); await page.keyboard.up('ArrowUp');
check('UP still aims up', up.vy !== null && up.vy < -3, `velocity ${up.vx}, ${up.vy}`);

await clear();
await page.keyboard.down('ArrowDown'); await page.keyboard.down('x'); await page.waitForTimeout(1300);
await page.keyboard.up('x'); await page.waitForTimeout(60);
const charged = await state(); await page.keyboard.up('ArrowDown');
check('DOWN + X releases the charged shot level, not into the floor', charged.vx !== null && Math.abs(charged.vx) > 3 && Math.abs(charged.vy) < 0.01,
    `velocity ${charged.vx}, ${charged.vy}`);

const box = await page.locator('#screen').boundingBox();
await page.touchscreen.tap(box.x + box.width * 0.2, box.y + box.height * 0.3);
await page.waitForTimeout(150);
check('a tap on the picture does not lock the aim', !(await state()).aimActive);
await page.keyboard.down('ArrowRight'); await page.waitForTimeout(200);
const after = await state(); await page.keyboard.up('ArrowRight');
check('the arrows turn him again after a tap', after.facing === 1, `facing ${after.facing}`);
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
process.exit(fails.length ? 1 : 0);
