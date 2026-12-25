// @probe-timeout 60000
// R728: a mini-boss turns up where its title card does.
//
// The card, the hit sound and the health bar fired in the middle of the stage
// while the mini-boss itself was seated at the end of it, three to four screens
// away beside the real boss, whose trigger then deleted it. R316 only meant to
// keep it from landing behind a player who ran past the trigger.
//
// Clippy walks over each real trigger with a real key press and then stands
// still. The loop is held and ticked by hand, so a busy machine changes nothing.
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
await page.focus('#screen');
await page.evaluate(async () => {
    const { input } = await import('/src/input.js');
    const g = window.__game;
    let held = true;
    g.isShellModalOpen = () => held;
    window.tick = () => { held = false; input.update(); g.tick(); input.endFrame(); held = true; };
    // Live play on a stage, standing just short of its mini-boss trigger.
    window.arrive = (stage, duo = false) => {
        g.player = null; g.players = [null, null]; g.activePlayerIdx = 0;
        g.coopMode = g.duoMode = duo;
        g._startStage(stage);
        g.transition = 0; g.transitionTarget = null; g.scene = 'play';
        g.enemies.enemies.length = 0;
        const x = g.level.data.miniBossTrigger - 3;
        for (const p of g.players.filter(Boolean)) {
            const at = g._findSafeSpawn(x, g._bossFloorY(x + 6) - p.h - 1, p.w, p.h);
            p.x = at.x; p.y = at.y; p.facing = 1;
        }
        g.camera.snapTo(g.player.x, g.player.y);
    };
    window.inWall = (b) => {
        for (let x = b.x + 1; x < b.x + b.w; x += 4) for (let y = b.y + 1; y < b.y + b.h - 1; y += 4) {
            if (g.level.isSolid(x, y)) return true;
        }
        return false;
    };
});

for (const stage of [1, 2, 3, 4, 5, 8, 11, 13, 17]) {
    await page.evaluate((n) => window.arrive(n), stage);
    await page.keyboard.down('ArrowRight');
    await page.evaluate(() => { for (let i = 0; i < 30 && !window.__game.miniBossSpawned; i++) window.tick(); });
    await page.keyboard.up('ArrowRight');
    const r = await page.evaluate(() => {
        const g = window.__game, p = g.player, m = g.enemies.activeMiniBoss();
        if (!m) return null;
        const floor = g._bossFloorY(m.x + m.w / 2);
        const out = {
            kind: m.kind, card: !!g._bossEntrance?.isMini, gap: Math.round(m.x - p.x - p.w),
            wall: window.inWall(m), drop: Math.round(floor - m.y - m.h), before: m.x < g.level.data.bossTrigger.x - 300,
            seen: 0, stuck: 0, fell: 0, leap: 0, spikes: 0, range: [0, 0],
        };
        const post = m._anchorX;
        let x = m.x;
        for (let i = 0; i < 900; i++) {           // the 80-frame card, then on to 15 seconds
            p.hp = 4; p.iFrames = 60; g.enemies.bullets.length = 0;
            window.tick();
            const mid = m.x + m.w / 2;
            if (i < 80 && mid > g.camera.viewX && mid < g.camera.viewX + 256) out.seen++;
            if (window.inWall(m)) out.stuck++;
            if (m.y + m.h > floor + 2) out.fell++;
            if (g.level.isHazard(mid, m.y + m.h - 2)) out.spikes++;
            out.leap = Math.max(out.leap, Math.abs(m.x - x));
            x = m.x;
            out.range = [Math.min(out.range[0], mid - post), Math.max(out.range[1], mid - post)].map(Math.round);
        }
        out.leap = +out.leap.toFixed(1);
        return out;
    });
    const name = `stage ${stage}${r ? ` ${r.kind}` : ''}`;
    if (!r) { check(`${name}: the mini-boss arrived`, false); continue; }
    check(`${name}: comes into view while its card is up`, r.card && r.seen >= 20 && r.before, `${r.gap}px ahead, on screen for ${r.seen} of the card's 80 frames`);
    check(`${name}: leaves room to react`, r.gap >= 80, `${r.gap}px`);
    check(`${name}: stands on open floor`, !r.wall && r.drop >= 0 && r.drop <= 12, `${r.drop}px above the floor${r.wall ? ', inside a wall' : ''}`);
    check(`${name}: patrols there without leaping, sticking or falling in`, !r.stuck && !r.fell && !r.spikes && r.leap <= 3,
        `${r.range[0]}..${r.range[1]}px round its post, fastest frame ${r.leap}px, ${r.stuck} frames in a wall, ${r.fell} below the floor, ${r.spikes} in spikes`);
}

// Two players: whoever is ahead sets off the trigger, so the gap is theirs.
const duo = await page.evaluate(() => {
    const g = window.__game;
    window.arrive(1, true);
    const [one, two] = g.players;
    one.x -= 150;
    g.camera.snapTo(one.x + 75, one.y);
    two.x += 8;
    for (let i = 0; i < 5 && !g.miniBossSpawned; i++) window.tick();
    const m = g.enemies.activeMiniBoss();
    return m && { gap: Math.round(m.x - two.x - two.w), behind: Math.round(two.x - one.x) };
});
check('two players: it keeps clear of the one in front', duo && duo.gap >= 80 && duo.gap <= 220, duo ? `${duo.gap}px ahead of player 2, who leads by ${duo.behind}px` : 'no mini-boss');

// Stage 4 goes black for a moment on the way into the lab, exactly on the
// mini-boss trigger. It used to wait for player 1, so with player 2 in front it
// came down in the middle of the fight and they were shot in the dark.
const dark = await page.evaluate(() => {
    const g = window.__game;
    window.arrive(4, true);
    const [one, two] = g.players;
    one.x -= 60;
    two.x += 8;
    for (let i = 0; i < 5 && !g.miniBossSpawned; i++) window.tick();
    const together = g.miniBossSpawned && g._pipelineCineT != null;
    for (let i = 0; i < 120; i++) window.tick();   // it lasts 90 frames
    one.x = two.x;                                 // player 1 catches up
    let again = false;
    for (let i = 0; i < 30; i++) { window.tick(); again ||= g._pipelineCineT != null; }
    return { together, again };
});
check('two players, stage 4: the blackout comes as the mini-boss arrives', dark.together);
check('and not again when player 1 catches up', !dark.again);

// Running past it pays its score once, the same as beating it. It used to pay
// twice, so stopping to fight a mini-boss cost you points.
const skipped = await page.evaluate(() => {
    const g = window.__game;
    window.arrive(1);
    g.pickups.clear();                             // nothing else may score
    const p = g.player;
    p.x += 8;
    for (let i = 0; i < 5 && !g.miniBossSpawned; i++) window.tick();
    const worth = g.enemies.activeMiniBoss()?.score, before = p.score;
    p.x = g.level.data.bossTrigger.x + 4;
    g.camera.snapTo(p.x, p.y);
    for (let i = 0; i < 4 && !g.bossSpawned; i++) window.tick();
    if (g._bossIntro) g._finishBossIntro();
    for (let i = 0; i < 10; i++) { p.hp = 4; p.iFrames = 60; window.tick(); }
    return { worth, paid: p.score - before, boss: !!g.enemies.activeBoss(), left: !!g.enemies.activeMiniBoss() };
});
check('running past it: the real boss replaces it', skipped.boss && !skipped.left);
check('running past it pays its score once, like beating it', skipped.worth > 0 && skipped.paid === skipped.worth, `worth ${skipped.worth}, paid ${skipped.paid}`);
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
process.exit(fails.length ? 1 : 0);
