// @probe-timeout 60000
// R728: a sweeping boss turns round at the arena wall instead of leaping.
//
// Touching a wall used to add half a turn to the patrol, which put its target
// on the far side of the arena in one frame. The COPIER and DR. SPINDLER jumped
// at up to 9px a frame (Clippy runs at 2), and THE ALGORITHM shook for the whole
// final fight because it was seated half inside the exit block. In Boss Rush it
// also dipped into the floor, which counts as a wall.
//
// The game spawns every boss itself; the loop is held and ticked by hand, so the
// result does not depend on how busy the machine is.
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
await page.waitForFunction(() => window.__game && window.__game.scene !== 'boot', null, { timeout: 40000 });

const fights = await page.evaluate(async () => {
    const { input } = await import('/src/input.js');
    const { sprites } = await import('/src/sprites.js');
    const g = window.__game;
    let held = true;
    g.isShellModalOpen = () => held;
    const tick = () => { held = false; input.update(); g.tick(); input.endFrame(); held = true; };

    // Walk in over the real trigger, then skip the cinematic.
    const enter = (stage) => {
        g._startStage(stage);
        g.transition = 0; g.transitionTarget = null; g.scene = 'play';
        g.enemies.enemies.length = 0; g.miniBossSpawned = true;
        const p = g.player, x = g.level.data.bossTrigger.x + 6;
        p.hasExitKey = true;                       // some bosses wait for the key
        const at = g._findSafeSpawn(x, g._bossFloorY(x + 6) - p.h - 1, p.w, p.h);
        p.x = at.x; p.y = at.y;
        for (const lift of g.level.liftCars()) { lift.y = lift.bottomY; lift.state = 'bottom'; }   // he rode it down
        for (let i = 0; i < 4 && g.scene === 'play'; i++) tick();
        if (g._bossIntro) g._finishBossIntro();
    };
    const embedded = (b) => {
        for (let x = b.x + 1; x < b.x + b.w; x += 4) for (let y = b.y + 1; y < b.y + b.h; y += 4) {
            if (g.level.isSolid(x, y)) return true;
        }
        return false;
    };
    const watch = (name, topSpeed) => {
        const b = g.enemies.activeBoss(), p = g.player;
        if (!b) return { name, missing: true };
        const out = { name, topSpeed, embedded: embedded(b), jump: 0, lift: 0, rest: 0, left: 0, right: 0, turns: 0, near: 999 };
        const half = sprites.width(`boss_${b.kind}`) / 2;   // the painting is far wider than the box
        let x = b.x, y = b.y, resting = 0, dir = 1, furthest = b.x;
        for (let i = 0; i < 1500; i++) {           // 25 seconds
            p.hp = 4; p.iFrames = 60; g.enemies.bullets.length = 0;
            tick();
            const dx = b.x - x, dy = b.y - y;
            x = b.x; y = b.y;
            out.jump = Math.max(out.jump, Math.abs(dx));
            if (i > 60) out.lift = Math.max(out.lift, Math.abs(dy));   // after it settles on the floor
            resting = Math.abs(dx) < 0.05 ? resting + 1 : 0;
            out.rest = Math.max(out.rest, resting);
            const cx = b.x + b.w / 2;
            out.left = Math.max(out.left, b._anchorX - cx);
            out.right = Math.max(out.right, cx - b._anchorX);
            out.near = Math.min(out.near, cx - half - p.x - p.w);
            // A turn is 5px back from the furthest point, so the small step
            // every boss takes after an attack is not one.
            if ((b.x - furthest) * dir > 0) furthest = b.x;
            else if (Math.abs(b.x - furthest) > 5) { out.turns++; dir = -dir; furthest = b.x; }
        }
        for (const k of ['jump', 'lift', 'left', 'right', 'near']) out[k] = +out[k].toFixed(1);
        return out;
    };

    const out = [];
    // Both halves of a fight. Enraged bosses are meant to move 1.6 times as fast.
    const bothPhases = (name, top) => {
        out.push(watch(name, top));
        const b = g.enemies.activeBoss();
        if (!b) return;
        b.hp = b.maxHp * 0.4;
        for (let i = 0; i < 60; i++) { g.player.iFrames = 60; tick(); }
        out.push(watch(`${name}, enraged`, top * 1.6));
    };
    for (const [stage, name, top] of [[1, 'COPIER, stage 1', 2.5], [4, 'DR. SPINDLER, stage 4', 2.5], [13, 'THE ALGORITHM, stage 13', 3]]) {
        enter(stage);
        bothPhases(name, top);
    }
    // Boss Rush ends with the same ALGORITHM over a flat floor.
    enter(24);
    g.enemies.enemies.length = 0;
    g._gauntletQueue = ['ALGORITHM'];
    g._spawnNextGauntlet();
    bothPhases('THE ALGORITHM, Boss Rush', 3);
    return out;
});

for (const f of fights) {
    if (f.missing) { check(`${f.name}: the boss arrived`, false); continue; }
    check(`${f.name}: arrives in the open, not inside a wall`, !f.embedded);
    check(`${f.name}: never leaps`, f.jump <= f.topSpeed && f.lift <= 1, `fastest frame ${f.jump}px sideways, ${f.lift}px up or down`);
    // The cure must not park it: it still has to patrol both halves of its beat.
    check(`${f.name}: keeps patrolling both ways`, f.left >= 40 && f.right >= 15 && f.rest <= 60 && f.turns >= 5 && f.turns <= 40,
        `reaches ${f.left}px left and ${f.right}px right of its post, ${f.turns} turns, longest rest ${f.rest} frames`);
    // In stage 13 Clippy fights from a pillar one tile wide with a pit either
    // side, so he has nowhere to step back to if the boss flies over him.
    if (f.name.includes('stage 13')) check(`${f.name}: never flies over his pillar`, f.near > 0, `its painted body comes within ${f.near}px of him`);
}
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
process.exit(fails.length ? 1 : 0);
