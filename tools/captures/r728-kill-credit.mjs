// R728: a kill counts however it was made.
//
// Only bullets, blades and pounces credited the player. An enemy finished by a
// grenade, a rocket's splash, flame burn, banana goo, a popup window or Bonzi's
// stomp died without a kill, a combo step or overcharge, which also cost the
// ALL FOES medal.
//
// Real key events wherever a key works. The loop is held and stepped by hand, so
// a busy machine cannot change the result.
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

await page.goto('http://localhost:8765/', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__game && window.__game.scene === 'title', null, { timeout: 25000 });

const rows = await page.evaluate(async () => {
    const { input } = await import('/src/input.js');
    const g = window.__game, T = 16, out = [];
    window.requestAnimationFrame = () => 0;
    const step = (n, each) => {
        for (let i = 0; i < n; i++) { input.update(); g.tick(); input.endFrame(); if (each?.(i) === false) return; }
    };
    const key = (type, k) => window.dispatchEvent(new KeyboardEvent(type, { key: k }));
    const tap = (k, held = 1) => { key('keydown', k); step(held); key('keyup', k); step(1); };
    const play = () => {
        g._startStage(1);
        step(200, () => g.scene !== 'stageIntro');            // the old stage fades out first
        for (let i = 0; i < 400 && g.scene !== 'play'; i++) tap('Enter');
        const L = g.level;
        for (let x = 32; x < L.width - 300; x += T) for (let floor = L.height - T; floor > 80; floor -= T) {
            let flat = true;
            for (let i = -1; i <= 12 && flat; i++) {
                if (!L.isSolid(x + i * T + 8, floor + 4)) flat = false;
                for (let up = 4; up < 68 && flat; up += 8) if (L.isSolid(x + i * T + 8, floor - up)) flat = false;
            }
            if (flat) return { x, floor };
        }
        return null;
    };
    let spot = play();
    if (!spot || g.scene !== 'play') return [{ how: 'setup', scene: g.scene }];

    // One frozen enemy (or more), then `use` whatever should kill it.
    const trial = (how, { weapon = 'MG', foes, use, frames = 60, scorer = g.player }) => {
        const p = g.player;
        for (const k of ['x', 'v']) key('keyup', k);
        g.enemies.enemies.length = 0; g.enemies.bullets.length = 0; g.pickups.crates.length = 0;
        p.resetForStage(); p.x = spot.x; p.y = spot.floor - p.h; p.facing = 1; p.grenades = 1;
        if (p.character === 'clippy') { p.weapon = weapon; p.weaponInventory = ['MG', weapon]; p.weaponTimer = -1; }
        g.camera.snapTo(p.x, p.y);
        step(12);
        const all = foes.map(([type, gap, up, hp]) => {
            const e = g.enemies.spawn(spot.x, spot.floor, type);
            e.x = p.x + p.w + gap; e.y = spot.floor - up - e.h; e.hp = e.maxHp = hp; e.activated = true;
            const tick = e._tickStatus;
            e.update = function () { tick.call(this); };      // stands still, but still burns
            return e;
        });
        const s = scorer, team = (f) => g.players.reduce((n, q) => n + (q?.[f] || 0), 0);   // totals may move over in a tag
        const before = { kills: team('kills'), stage: g.stageStats.kills, score: team('score'), grenades: g.runStats.grenadeKills };
        for (const q of g.players) if (q) q.combo = q.maxCombo = q.overchargeMeter = q.overchargeFrames = 0;
        const worth = all.filter((e) => e.maxHp < 100).reduce((sum, e) => sum + e.score, 0);
        use(p, all);
        step(frames);
        out.push({
            how, dead: all.filter((e) => !e.alive).length, kills: team('kills') - before.kills, stage: g.stageStats.kills - before.stage,
            combo: s.maxCombo, charge: s.overchargeMeter, extra: team('score') - before.score - worth,
            grenadeKills: g.runStats.grenadeKills - before.grenades,
        });
    };
    trial('a bullet', { foes: [['cabinet', 40, 0, 2]], use: () => tap('x', 20) });
    trial('a grenade', { foes: [['cabinet', 90, 0, 2]], use: () => tap('v') });
    trial('a grenade, two at once', { foes: [['cabinet', 90, 0, 2], ['cabinet', 106, 0, 1]], use: () => tap('v') });
    trial('rocket splash', { weapon: 'HOMING', foes: [['cabinet', 60, 0, 500], ['stapler', 68, 6, 0.5]], use: () => tap('x') });
    trial('flame burn', { weapon: 'FLAME', foes: [['cabinet', 40, 0, 2]], use: () => tap('x') });

    g.coopMode = true;
    spot = play();
    g.activePlayerIdx = 1; g.player = g.players[1];
    if (g.player?.character !== 'bonzi') return [...out, { how: 'Bonzi setup', scene: g.scene }];
    trial('banana goo, set off by hand', { foes: [['cabinet', 40, 0, 2.5]], use: () => tap('x', 40) });
    trial('banana goo, left to its timer', { foes: [['cabinet', 40, 0, 2.5]], use: () => tap('x'), frames: 170 });
    // Called directly: his key never reaches it, because its cooldown is never set.
    trial('a popup window', { foes: [['folder', -14, 60, 1]], use: (p) => p._popupStorm() });
    // The stomp comes with Bonzi's entrance once enough co-op stages are cleared.
    window.__achievements.stats.coopStagesCleared = new Set(Array.from({ length: 15 }, (_, i) => i + 1));
    g.activePlayerIdx = 0; g.player = g.players[0]; g.tagCooldownT = 0;
    trial('the golden stomp', { foes: [['cabinet', -44, 0, 1]], use: () => tap('t'), scorer: g.players[1] });
    // Clippy lights it and tags out. It burns down while Bonzi is in play, so the kill is his.
    step(60);
    g.activePlayerIdx = 0; g.player = g.players[0]; g.tagCooldownT = 0;
    trial('flame burn after a tag', {
        weapon: 'FLAME', foes: [['cabinet', 40, 0, 1.5]], scorer: g.players[1],
        use: (p, [e]) => { tap('x'); step(60, () => !e.burnTimer); tap('t'); },
    });
    return out;
});
for (const r of rows) {
    const n = /two/.test(r.how) ? 2 : 1;
    check(`${r.how} counts`, r.dead === n && r.kills === n && r.stage === n && r.combo === n && r.charge === n * 10 && r.extra >= n * 100,
        r.scene ? `scene ${r.scene}` : `${r.dead} dead: ${r.kills} kills, ${r.stage} on the stage card, combo ${r.combo}, overcharge ${r.charge}, ${r.extra} bonus points`);
    if (/grenade/.test(r.how)) check(`${r.how} counts once towards GRENADIER`, r.grenadeKills === n, `${r.grenadeKills}`);
}
check('every weapon was tried', rows.length === 10, `${rows.length}`);
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
process.exit(fails.length ? 1 : 0);
