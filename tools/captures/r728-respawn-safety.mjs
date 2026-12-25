// R728: coming back to life must leave time to react.
//
// A solo player reappeared among the enemies and shots that had just killed him
// with half a second of protection, and was hit again on the first frame after
// it. He now gets two seconds, as he always did in the brawler, FPS and Doom
// stages.
//
// The checkpoint, the death and the respawn are the game's own. The loop is held
// and stepped by hand, so a busy machine cannot change the result.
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

const r = await page.evaluate(async () => {
    const { input } = await import('/src/input.js');
    const g = window.__game, T = 16, out = { stages: [] };
    window.requestAnimationFrame = () => 0;
    const key = (type, k) => window.dispatchEvent(new KeyboardEvent(type, { key: k }));
    const step = (n, each) => {
        for (let i = 0; i < n; i++) { input.update(); g.tick(); input.endFrame(); if (each?.(i) === false) return i; }
        return n;
    };
    const play = (n) => {
        g._startStage(n);
        step(200, () => g.scene !== 'stageIntro');
        for (let i = 0; i < 400 && g.scene !== 'play'; i++) { key('keydown', 'Enter'); step(1); key('keyup', 'Enter'); step(1); }
        g.miniBossSpawned = true;                 // its arrival is another test's business
        return g.scene === 'play';
    };
    // The first safe footing past the middle of the stage, where the game banks it.
    const footing = () => {
        const L = g.level;
        for (let x = Math.ceil(L.width / 2); x < L.width; x += 2) for (let y = L.height - T; y > T * 2; y -= T) {
            if (L.isStaticGround(x + 1, y + 2) && L.isStaticGround(x + 11, y + 2)
                && ![4, 12, 20].some((up) => L.isSolid(x + 1, y - up) || L.isSolid(x + 11, y - up))) return { x, y: y - 22 };
        }
        return null;
    };
    for (const n of [1, 11, 13, 17, 18]) {
        const row = { n, ready: play(n) };
        out.stages.push(row);
        const p = g.player, spot = footing();
        if (!spot) { row.ready = false; continue; }
        p.x = spot.x; p.y = spot.y; p.vx = p.vy = 0;
        g.camera.snapTo(p.x, p.y);
        step(160, () => { p.iFrames = 100; p.hp = p.maxHp; });      // the locals wake up and gather
        row.banked = !!g._checkpoint;
        p.lives = 3; p.iFrames = 0; p.hp = 0; p.kill();
        step(200, () => p.lives === 3);
        row.back = p.lives === 2 && p.hp === p.maxHp && g.scene === 'play';
        row.near = g.enemies.enemies.filter((e) => e.alive && Math.abs(e.x - p.x) < 110).length;
        row.shots = g.enemies.bullets.filter((b) => !b.stuck && Math.hypot(b.x - p.x, b.y - p.y) < 200).length;
        // Stand still: how long until something hurts?
        let hit = null;
        step(300, (i) => { if (p.hp < p.maxHp) hit = i + 1; return hit === null; });
        row.hit = hit;
    }
    // Co-op's own window, for comparison: both read on the frame he comes back.
    g.coopMode = g.duoMode = true;
    out.duo = play(1);
    const mate = g.players[1];
    mate.iFrames = 0; mate.kill();
    step(300, () => mate._duoDownT == null);
    step(300, () => mate._duoDownT != null);
    out.coop = mate.iFrames;
    g.coopMode = g.duoMode = false;
    out.alone = play(1);
    g.player.lives = 3; g.player.iFrames = 0; g.player.kill();
    step(300, () => g.player.lives === 3);
    out.solo = g.player.iFrames;
    return out;
});
for (const s of r.stages) {
    check(`stage ${s.n}: no hit in the first two seconds`, s.ready && s.banked && s.back && (s.hit === null || s.hit >= 120),
        s.back ? `${s.near} enemies and ${s.shots} shots around him, first hit ${s.hit === null ? 'never' : `on frame ${s.hit}`}` : JSON.stringify(s));
}
check('the enemies are still a threat afterwards', r.stages.some((s) => s.hit !== null && s.hit < 180));
check('two seconds alone, and co-op keeps its own window', r.duo && r.alone && r.solo === 120 && r.coop === 90, `solo ${r.solo}, co-op ${r.coop} frames`);
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
process.exit(fails.length ? 1 : 0);
