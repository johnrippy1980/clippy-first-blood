// R728: a faster gun must actually fire more.
//
// The machine gun heated up by the round, whatever the cadence, so RAGE and
// overcharge overheated it within a second or two and spent their few seconds
// venting. RAGE fired no more rounds than usual. Heat now follows the time on
// the trigger. Ordinary fire overheats exactly when it used to.
//
// Real key events. The loop is held and stepped by hand, so a busy machine
// cannot change the result.
// @probe-timeout 60000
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
const scene = () => page.evaluate(() => window.__game.scene);

await page.goto('http://localhost:8765/', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__game && window.__game.scene !== 'boot', null, { timeout: 25000 });
await page.evaluate(() => window.__game._startStage(1));
await page.focus('#screen');
await page.waitForFunction(() => window.__game.scene === 'stageIntro', null, { timeout: 15000 });
for (let i = 0; i < 100 && await scene() !== 'play'; i++) { await page.keyboard.press('Enter'); await page.waitForTimeout(100); }

const r = await page.evaluate(async () => {
    const { input } = await import('/src/input.js');
    const g = window.__game, p = g.player, home = { x: p.x, y: p.y }, out = { scene: g.scene };
    window.requestAnimationFrame = () => 0;
    const key = (type, k) => window.dispatchEvent(new KeyboardEvent(type, { key: k }));
    const step = (n, each) => {
        for (let i = 0; i < n; i++) { input.update(); g.tick(); input.endFrame(); if (each?.(i) === false) return i; }
        return n;
    };
    // Hold X for `frames` (or while `during` holds) with nobody around.
    const hold = (prepare, frames, during = null) => {
        key('keyup', 'x');
        g.enemies.enemies.length = 0; g.enemies.bullets.length = 0;
        p.resetForStage(); p.x = home.x; p.y = home.y; p.relicFireMult = 1; p.rageUsedThisStage = true;
        step(12);
        prepare?.();
        const from = p.shotsFired;
        let venting = 0, firstVent = null, n = 0;
        key('keydown', 'x');
        step(frames, (i) => {
            if (p.mgVentLock > 0) { venting++; firstVent ??= i; }
            n = i + 1;
            return !during || during();
        });
        key('keyup', 'x');
        return { shots: p.shotsFired - from, venting, firstVent, frames: n, weapon: p.weapon };
    };
    // RAGE as it really starts: a hit takes him to his last heart and his gun.
    out.rage = hold(() => {
        p.rageUsedThisStage = false; p.hp = 2; p.weapon = 'SPREAD'; p.weaponInventory = ['MG', 'SPREAD']; p.weaponTimer = -1; p.iFrames = 0;
        p.hurt(1, -1);
        step(40);
    }, 600, () => p.rageFrames > 0);
    out.rageBase = hold(null, out.rage.frames);
    // Overcharge as it really starts: the fifth clean kill.
    out.over = hold(() => { for (let i = 0; i < 5; i++) p._addOvercharge({ maxHp: 2 }); }, 600, () => p.overchargeFrames > 0);
    out.overBase = hold(null, out.over.frames);
    out.relic = hold(() => { p.relicFireMult = 0.8; }, 1500);
    out.plain = hold(null, 1500);
    return out;
});
check('reached the stage', r.scene === 'play', r.scene);
const show = (a, b) => `${a.shots} rounds against ${b.shots} in ${a.frames} frames, ${a.venting} of them venting`;
check('RAGE fires at least twice as much', r.rage.weapon === 'MG' && r.rage.frames > 200 && r.rage.shots >= r.rageBase.shots * 2 && !r.rage.venting, show(r.rage, r.rageBase));
check('overcharge fires at least half as much again', r.over.frames > 140 && r.over.shots >= r.overBase.shots * 1.5 && !r.over.venting, show(r.over, r.overBase));
check('HAIR TRIGGER really is about 25% faster', r.relic.shots >= r.plain.shots * 1.2, show(r.relic, r.plain));
check('ordinary fire still overheats after some 15 seconds', r.plain.firstVent > 850 && r.plain.firstVent < 1000 && r.plain.venting >= 30,
    `first vent at frame ${r.plain.firstVent}`);
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
process.exit(fails.length ? 1 : 0);
