// R728: a shot that touches the painting hurts the creature, and one that
// misses the painting does not. Touch damage keeps the small body box.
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
await page.waitForFunction(() => window.__game && window.__game.scene !== 'boot', null, { timeout: 25000 });
await page.evaluate(() => { window.__game._startStage(1); window.__game.isShellModalOpen = () => true; });

const rows = await page.evaluate(async () => {
    const { sprites } = await import('/src/sprites.js');
    const g = window.__game, p = g.player, Enemy = g.enemies.enemies[0].constructor;
    g.level.isSolid = () => false;
    const FLOOR = 150;
    // One bullet at (dx from centre, height above the floor): did it hurt?
    const hurtsAt = (e, dx, up) => {
        g.enemies.enemies.length = 0;
        g.enemies.enemies.push(e);
        p.x = -400; p.y = 0; p.bullets.length = 0;
        e.alive = true; e.hp = e.maxHp = 500; e.shieldUp = false; e._guardActive = false;
        const x = e.x, y = e.y;
        e.update = () => { e.x = x; e.y = y; };
        p.bullets.push({ x: e.x + e.w / 2 + dx, y: FLOOR - up, vx: 0.01, vy: 0, damage: 1, weapon: 'MG', life: 60, hits: new Set() });
        g.enemies.update(g.level, p);
        return e.hp < 500;
    };
    const paintedTop = (e, key) => e.h ? sprites.height(key) - sprites.boundsOf(key).y : 0;
    const out = [];
    for (const t of ['folder', 'stapler', 'cabinet', 'turret', 'mortar', 'sapper', 'summoner', 'shielder', 'dive_bomber']) {
        const e = new Enemy(100, 0, t);
        e.y = FLOOR - e.h;
        const top = sprites.boundsOf ? paintedTop(e, e.sprite) : 0;
        out.push({ name: t, top, body: e.h, line: hurtsAt(e, 0, 18), nearTop: hurtsAt(e, 0, top - 2), above: hurtsAt(e, 0, top + 4), touch: [e.w, e.h] });
    }
    return out;
});
for (const r of rows) {
    if (r.name !== 'folder' && r.name !== 'dive_bomber') check(`${r.name}: a standing shot (18px up) hurts it`, r.line);
    check(`${r.name}: a shot at the top of its art hurts it`, r.nearTop, `art ${r.top}px tall, body box ${r.body}px`);
    check(`${r.name}: a shot clearly above it does not`, !r.above);
}

// Lightning has its own hit test. It once ran straight through Gates and Dr.
// Spindler, who are taller and thinner than the shape it checked.
const bolt = await page.evaluate(async () => {
    const source = await (await fetch('/src/enemies.js')).text();
    const names = (from, to, rx) => [...source.slice(source.indexOf(from), to ? source.indexOf(to) : undefined).matchAll(rx)].map((m) => m[1]);
    const g = window.__game, p = g.player, Enemy = g.enemies.enemies[0].constructor;
    const { input } = await import('/src/input.js');
    input.aimActive = input.hasMouse = false;
    g.pickups.crates = []; g.pickups.walls = [];
    const FLOOR = 150;
    // Standing on the floor, firing level. `gap` lifts the target clear of the bolt.
    const hurts = (e, gap = 0) => {
        p.x = 60; p.y = FLOOR - 22; p.h = 22; p.vx = p.vy = 0; p.onGround = true; p.state = 'idle';
        p.facing = 1; p.aim = { x: 1, y: 0 }; p.weapon = 'THUNDER'; p.weaponLevel = 1; p.fireCooldown = 0; p.bullets.length = 0;
        g.enemies.enemies.length = 0; g.enemies.enemies.push(e);
        e.x = 130; e.y = FLOOR - e.h;
        if (gap) e.y -= (e.hurtBox().y + e.hurtBox().h) - (p._damageOrigin().y - gap);
        e.alive = true; e.hp = e.maxHp = 500; e.shieldUp = false; e._guardActive = false;
        p._shoot(g.level);
        return e.hp < 500;
    };
    const out = { missed: [], grazed: [], cleared: [], count: 0 };
    const all = [...names('const TYPES = {', 'const BOSS_TEMPLATES', /^    ([a-z_]+): \{/gm).map((t) => [t, () => new Enemy(0, 0, t)]),
        ...names('const BOSS_TEMPLATES = {', '', /^    ([A-Z][A-Z0-9_]+): \{/gm).map((k) => [k, () => g.enemies.spawnBoss(160, FLOOR, k)])];
    for (const [name, make] of all) {
        out.count++;
        if (!hurts(make())) out.missed.push(name);
        if (!hurts(make(), 8)) out.grazed.push(name);
        if (hurts(make(), 16)) out.cleared.push(name);
    }
    return out;
});
check('a level lightning bolt hits every enemy and boss on the floor', bolt.count >= 21 && !bolt.missed.length, `${bolt.count - bolt.missed.length} of ${bolt.count}${bolt.missed.length ? '; missed ' + bolt.missed.join(', ') : ''}`);
check('its glow reaches 8px', !bolt.grazed.length, bolt.grazed.join(', '));
check('but not 16px', !bolt.cleared.length, bolt.cleared.join(', '));

// Bosses, spawned by the game itself.
for (const [stage, name] of [[1, 'COPIER_3000'], [2, 'SHREDDER'], [4, 'SPINDLER'], [11, 'CLIPPY_2']]) {
    const r = await page.evaluate(async (n) => {
        const { sprites } = await import('/src/sprites.js');
        const g = window.__game;
        g._startStage(n);
        g.player.hasExitKey = true;               // some bosses wait for the key
        g._spawnBoss();
        if (g._bossIntro) g._finishBossIntro();   // the boss arrives after its card
        const b = g.enemies.activeBoss();
        if (!b) return null;
        const key = sprites.has('enemy_' + b.kind.toLowerCase()) ? 'enemy_' + b.kind.toLowerCase() : 'boss_' + b.kind;
        const art = sprites.boundsOf?.(key);
        const top = art ? sprites.height(key) - art.y : 90;
        const p = g.player;
        const at = (up) => {
            b.hp = b.maxHp; b.phase = 1; b._guardActive = false;
            const x = b.x, y = b.y;
            b.update = () => { b.x = x; b.y = y; };
            p.bullets.length = 0;
            p.bullets.push({ x: b.x + b.w / 2, y: b.y + b.h - up, vx: 0.01, vy: 0, damage: 1, weapon: 'MG', life: 60, hits: new Set() });
            p.x = b.x - 300;
            g.enemies.update(g.level, p);
            return b.hp < b.maxHp;
        };
        return { kind: b.kind, top, body: b.h, head: at(top * 0.85), chest: at(top * 0.55), hips: at(b.h * 0.5), above: at(top + 6) };
    }, stage);
    if (!r) { check(`${name}: boss spawned`, false); continue; }
    check(`${r.kind}: head, chest and hips all take damage`, r.head && r.chest && r.hips, `art ${r.top}px, body box ${r.body}px; head ${r.head}, chest ${r.chest}, hips ${r.hips}`);
    check(`${r.kind}: a shot over its head misses`, !r.above);
}
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
process.exit(fails.length ? 1 : 0);
