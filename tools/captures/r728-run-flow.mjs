// R728: the ways a new player used to get stuck. Real key presses throughout.
//  - tapping X through the intro held them on a black screen
//  - Training's exit door did nothing, and jumping in it crashed the game
//  - RESUME during a boss fight swapped the boss theme for the stage theme
//  - the stage-clear screen named a key that did nothing
// @probe-timeout 90000
import { chromium } from 'playwright';

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/404|Failed to load/.test(m.text())) errors.push(m.text()); });
const fails = [];
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) fails.push(name);
};
const scene = () => page.evaluate(() => window.__game.scene);
await page.goto('http://localhost:8765/', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__game && window.__game.scene === 'title', null, { timeout: 25000 });
await page.focus('#screen');

// Five taps a second from the title until the stage starts.
const t0 = Date.now();
let arrived = false;
while (Date.now() - t0 < 14000 && !arrived) {
    await page.keyboard.press('x');
    await page.waitForTimeout(200);
    arrived = ['stageIntro', 'ready', 'play'].includes(await scene());
}
const starts = await page.evaluate(() => window.__achievements.stats.life.stagePlays[1] || 0);
check('tapping X gets through the intro', arrived, `${await scene()} after ${((Date.now() - t0) / 1000).toFixed(1)}s`);
check('and stage 1 starts once, not once per tap', starts === 1, `${starts} starts recorded`);

// Training: walk through the door, then again jumping into it.
for (const how of ['walking', 'jumping']) {
    await page.evaluate(() => window.__game._startStage(15));
    await page.waitForFunction(() => window.__game.scene === 'stageIntro', null, { timeout: 5000 });
    for (let i = 0; i < 60 && await scene() !== 'play'; i++) { await page.keyboard.press('Enter'); await page.waitForTimeout(100); }
    await page.evaluate(() => {
        const g = window.__game, L = g.level, T = 16;
        g.enemies.enemies.length = 0;
        // Stand 60px short of the exit tile, on the floor below it.
        for (let x = L.width - 8; x > 0; x -= T) {
            for (let y = 8; y < L.height; y += T) {
                if (!L.isExit(x, y)) continue;
                let floor = y;
                while (!L.isSolid(x - 60, floor) && floor < L.height) floor++;
                g.player.x = x - 60; g.player.y = floor - g.player.h; g.player.vx = g.player.vy = 0;
                g.camera.x = Math.max(0, x - 160);
                return;
            }
        }
    });
    await page.keyboard.down('ArrowRight');
    let out = false;
    for (let i = 0; i < 30 && !out; i++) {
        if (how === 'jumping' && i % 4 === 1) await page.keyboard.press('z');
        await page.waitForTimeout(100);
        out = await scene() === 'title';
    }
    await page.keyboard.up('ArrowRight');
    const alive = await page.evaluate(async () => {
        const from = window.__game.bootTimer;
        await new Promise((r) => setTimeout(r, 300));
        return window.__game.bootTimer > from + 3;
    });
    check(`Training ends when ${how} into the door`, out && alive, `scene ${await scene()}, loop ${alive ? 'running' : 'STOPPED'}`);
}
check('finishing Training unlocks WARM-UP', await page.evaluate(() => window.__achievements.unlocked.has('clear_training')));

// Pause and RESUME during a boss fight.
await page.evaluate(() => { window.__audio.init(); window.__game._startStage(1); });
await page.waitForFunction(() => window.__game.scene === 'stageIntro', null, { timeout: 5000 });
for (let i = 0; i < 60 && await scene() !== 'play'; i++) { await page.keyboard.press('Enter'); await page.waitForTimeout(100); }
const theme = await page.evaluate(() => { window.__audio.playTrack('bossBattle'); return window.__audio.currentTrack; });
await page.keyboard.press('Escape'); await page.waitForTimeout(200);
const paused = await scene();
await page.keyboard.press('Enter'); await page.waitForTimeout(200);
const resumed = await page.evaluate(() => window.__audio.currentTrack);
check('RESUME keeps the boss theme', paused === 'pause' && theme === 'bossBattle' && resumed === theme, `${theme} -> ${resumed}`);

// Waiting in the exit doorway while the boss is alive: no grunting. Stepped by
// hand, with the boss held at the far side of its room.
const door = await page.evaluate(async () => {
    const g = window.__game, L = g.level, T = 16, p = g.player, a = window.__audio;
    let spot = null;
    for (let x = 8; x < L.width && !spot; x += T) for (let y = 8; y < L.height; y += T) if (L.isExit(x, y) && L.isSolid(x, y + T)) { spot = { x, floor: y + 8 }; break; }
    if (!spot) return { spot };
    p.godMode = true; p.x = Math.max(spot.x - 60, L.data.bossTrigger.x + 4); p.y = spot.floor - 60; p.vx = 0;
    for (let i = 0; i < 900 && !(g.scene === 'play' && g.boss); i++) { g.tick(); if (g._bossIntro) g._finishBossIntro(); }
    const seen = [], sfx = a.sfx; a.sfx = function (n, ...r) { seen.push(n); return sfx.call(this, n, ...r); };
    const boss = !!g.boss;
    for (let i = 0; i < 400; i++) {
        p.x = spot.x - p.w / 2; p.vx = 0;
        if (g.boss) { g.boss.x = spot.x - 200; g.boss.attackTimer = 1e9; }
        g.enemies.bullets.length = 0; g.tick();
    }
    a.sfx = sfx;
    return { boss, atDoor: L.isExit(p.x + p.w / 2, p.y + p.h - 1), hurt: seen.filter((n) => n === 'hurt').length, scene: g.scene };
});
check('waiting in the exit doorway during a boss fight is quiet', door.boss && door.atDoor && door.scene === 'play' && door.hurt === 0, JSON.stringify(door));

// One press on the stage card makes one click.
await page.evaluate(() => {
    const g = window.__game, a = window.__audio, sfx = a.sfx;
    window.__clicks = [];
    a.sfx = function (n, ...r) { if (g.scene === 'stageIntro') window.__clicks.push(n); return sfx.call(this, n, ...r); };
    g.player.facing = -1; g._startStage(2);
});
await page.waitForFunction(() => window.__game.scene === 'stageIntro' && window.__game.transition === 0 && window.__game.storyTimer > 30, null, { timeout: 8000 });
await page.evaluate(() => { window.__clicks.length = 0; });
await page.keyboard.press('Enter');
await page.waitForFunction(() => window.__game.scene !== 'stageIntro', null, { timeout: 5000 });
const clicks = await page.evaluate(() => window.__clicks.length);
check('one press on the stage card makes one click', clicks === 1, `${clicks} clicks`);
for (let i = 0; i < 60 && await scene() !== 'play'; i++) { await page.keyboard.press('Enter'); await page.waitForTimeout(100); }
check('a stage starts facing the way it runs', await page.evaluate(() => window.__game.player.facing) === 1);

// The stage-clear screen says ENTER TO CONTINUE.
await page.evaluate(() => { const g = window.__game; g.stageStats.damageTaken = 1; g._onStageClear(); });
await page.waitForFunction(() => window.__game.scene === 'stageClear' && window.__game.storyTimer > 140, null, { timeout: 15000 });
await page.keyboard.press('Enter'); await page.waitForTimeout(300);
check('Enter continues from the stage-clear screen', await scene() !== 'stageClear', await scene());

check('no errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
process.exit(fails.length ? 1 : 0);
