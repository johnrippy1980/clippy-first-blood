// R728: the street-brawl stages (7 BALLMER ARENA, 20 MECHA APPROACH, 22 MECHA-GATES).
//  - enemy shots were deleted the tick they were fired once the street had
//    scrolled, so Ballmer and the true final boss could not hurt anyone
//  - drones and choppers parked past the edge of the screen, out of reach
//  - punches had no weight, RAGE was announced off screen, combos read '?3'
//
// Real key events. The engine is stepped by hand, so a slow machine cannot
// change a result.
// @probe-timeout 60000
import { chromium } from 'playwright';

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
const fails = [], errors = [], glyphs = [];
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) fails.push(name);
};
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (/missing glyph/.test(m.text())) glyphs.push(m.text()); });
// Note down every string the canvas font is asked to draw, and where.
await page.route('**/src/pixelfont.js', async (route) => {
    const res = await route.fetch();
    const body = (await res.text()).replace(/(export function drawText(?:Outlined)?\(ctx, s, x, y, [^)]*align = 'left'\) \{)/g,
        "$1\n    if (ctx.canvas.id === 'screen') window.__said?.push({ s: String(s).toUpperCase(), x, y, scale, align });");
    await route.fulfill({ response: res, body });
});
await page.goto('http://localhost:8765/?art=lazy', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__game && window.__game.scene === 'title', null, { timeout: 40000 });
await page.evaluate(async () => {
    const { input } = await import('/src/input.js');
    const g = window.__game, screen = document.getElementById('screen');
    window.particles = (await import('/src/particles.js')).particles;
    g.isShellModalOpen = () => true;                 // hold the real loop still
    window.key = (k, down) => screen.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup',
        { key: k, code: k.length === 1 ? 'Key' + k.toUpperCase() : k, bubbles: true, cancelable: true }));
    window.enter = (n) => {
        g._startStage(n); g.transition = 0; g.transitionTarget = null; g.scene = 'beatPlay';
        input.releaseAll();
        g._beatEmUp._meleeIntroBark = 0; g._beatEmUp._meleeIntroShown = true;
        return g._beatEmUp;
    };
    // An empty street, scrolled to `at`, with the player standing on it.
    window.street = (n, at) => {
        const b = enter(n);
        b.enemies.length = 0; b.enemyBullets.length = 0; b.waveSpawned = false;
        for (const c of b.data.waveChokepoints || []) c._fired = true;
        b.scroll = at; b.player.x = at + 110; b.player.y = 130;
        return b;
    };
    window.step = (n, each) => { const b = g._beatEmUp; for (let i = 0; i < n; i++) { if (each?.(i) === false) return i; b.update(); input.endFrame(); } return n; };
    window.said = () => { window.__said = []; g.render(); const t = window.__said; window.__said = null; return t; };
});

// ---- enemy shots
const shots = await page.evaluate(() => {
    const out = {};
    for (const at of [0, 600]) {
        const b = street(20, at), hurt = () => window.__game.stageStats.damageTaken;
        b._spawnEnemy({ type: 'drone', x: at + 200, depth: 0.35 });
        let fired = 0, lived = 0, seen = new Set();
        step(600, () => { for (const s of b.enemyBullets) { if (!seen.has(s)) { seen.add(s); fired++; } s._age = (s._age || 0) + 1; if (s._age === 10) lived++; } });
        out[at] = { fired, lived, hurt: hurt() };
    }
    return out;
});
check('a drone shot crosses the street at the start of the stage', shots[0].lived > 0 && shots[0].hurt > 0, JSON.stringify(shots[0]));
check('and still does once the street has scrolled', shots[600].lived > 0 && shots[600].hurt > 0, JSON.stringify(shots[600]));

const bosses = await page.evaluate(() => {
    const rows = [];
    for (const [stage, wave, name, at] of [[7, 3, 'BALLMER', 0], [7, 3, 'BALLMER', 200], [20, 3, 'BRUTE', 700], [22, 6, 'MECHA-GATES', 1178], [22, 8, 'MECHA-GATES exposed', 1200]]) {
        const b = street(stage, at);
        b._spawnWave(wave);
        b.enemies = b.enemies.filter((e) => e.type === 'brawler');
        const e = b.enemies[0];
        step(1200, () => { b.player.hp = b.player.maxHp; e.hp = e.maxHp; });
        rows.push({ name, at, hurt: window.__game.stageStats.damageTaken });
    }
    return rows;
});
for (const r of bosses) check(`${r.name} hurts a player who just stands there (street at ${r.at})`, r.hurt >= 3, `${r.hurt} hearts in 20s`);

const fair = await page.evaluate(() => {
    const g = window.__game, out = {};
    // Off-screen gunners hold their fire.
    let b = street(22, 1178);
    b._spawnWave(6);
    let early = null;
    step(500, () => { const s = b.enemyBullets[0]; if (s && early === null) early = Math.round(s.x - b.scroll); });
    out.firstShotAt = early;
    // Walking into someone gives time to react before the first blow.
    b = street(7, 0);
    b._spawnEnemy({ type: 'scavenger', x: b.player.x + 26, depth: 0.3 });
    const foe = b.enemies[0];
    foe.y = b.player.y;
    out.firstBlow = step(300, () => g.stageStats.damageTaken === 0);
    // Jump over a shot aimed at the chest.
    const dodge = (jump) => {
        const c = street(20, 300), p = c.player;
        c.enemyBullets.push({ x: p.x + 90, y: p.y + p.h / 2, vx: -2, vy: 0, life: 180, damage: 1 });
        step(80, (i) => { if (jump && i === 26) key('z', true); if (i === 30) key('z', false); });
        return g.stageStats.damageTaken;
    };
    out.stood = dodge(false); out.jumped = dodge(true);
    return out;
});
check('a boss walks on screen before it opens fire', fair.firstShotAt !== null && fair.firstShotAt < 256, `first shot from x ${fair.firstShotAt}`);
check('the first blow is wound up, not instant', fair.firstBlow >= 18, `${fair.firstBlow} ticks after contact`);
check('a jump clears a shot', fair.stood === 1 && fair.jumped === 0, `standing ${fair.stood}, jumping ${fair.jumped}`);

// ---- enemies that would not come on screen
for (const [stage, wave] of [[7, 2], [20, 6], [22, 4]]) {
    const r = await page.evaluate(([stage, wave]) => {
        const b = street(stage, stage === 7 ? 60 : 900);
        b._spawnWave(wave);
        key('ArrowRight', true);
        step(900, () => { b.player.hp = b.player.maxHp; b.player.y = 130; });
        key('ArrowRight', false);
        return b.enemies.map((e) => `${e.type} ${Math.round(e.x + e.w / 2 - b.scroll)}`);
    }, [stage, wave]);
    const xs = r.map((s) => +s.split(' ')[1]);
    check(`stage ${stage}: holding right does not leave enemies out of reach`, xs.every((x) => x >= 24 && x <= 232), r.join(', '));
}

// ---- weight and messages
const feel = await page.evaluate(() => {
    const b = street(7, 0), p = b.player, out = {};
    b._spawnEnemy({ type: 'scavenger', x: p.x + 10, depth: 0.3 });
    const e = b.enemies[0];
    e.y = p.y; e.hp = e.maxHp = 50; e.speed = 0; p.facing = 1;
    let frozen = 0;
    const x0 = e.x;
    // jab, cross, hook
    for (let n = 0; n < 3; n++) { key('x', true); step(1); key('x', false); const t = b.t; step(3); if (b.t < t + 3) frozen++; step(11); }
    out.push = Math.round(e.x - x0); out.frozen = frozen; out.damage = 50 - e.hp;
    return out;
});
check('a three-hit combo knocks an enemy back', feel.push >= 12, `${feel.push}px, ${feel.damage} damage`);
check('and each hit lands with a short freeze', feel.frozen === 3, `${feel.frozen} of 3`);

const words = await page.evaluate(() => {
    const g = window.__game, out = {};
    let b = street(20, 1300);
    for (const f of particles.floats) f.alive = false;
    b.player.hp = 2;
    b._hitPlayer(1);
    out.rage = particles.floats.filter((f) => f.alive).map((f) => ({ text: f.text, x: Math.round(f.x) }));
    for (const f of particles.floats) f.alive = false;
    // Five quick kills, then read the screen.
    b = street(20, 1300);
    for (let i = 0; i < 5; i++) {
        b._spawnEnemy({ type: 'scavenger', x: b.player.x + 60, depth: 0.3 });
        const e = b.enemies.at(-1); e.hp = 1;
        b.bullets.push({ x: e.x - 2, y: e.y + 10, vx: 4, vy: 0, life: 30, _pIdx: 0 });
        step(3);
    }
    out.combo = said().filter((t) => /COMBO|[X×?]\s?5$/.test(t.s)).map((t) => t.s);
    // Embers declared for the burning street.
    let drawn = 0;
    const real = particles.draw;
    particles.draw = function (...a) { drawn++; out.cam = a[1].viewX; return real.apply(this, a); };
    g.render();
    particles.draw = real;
    out.embers = drawn;
    return out;
});
check('RAGE is announced on screen', words.rage.length >= 2 && words.rage.every((f) => f.x > 0 && f.x < 256), JSON.stringify(words.rage));
check('the combo counter is readable', words.combo.includes('X5') && words.combo.some((t) => /^COMBO X\d!$/.test(t)), words.combo.join(' | '));
check('the burning street shows its embers', words.embers === 1 && words.cam === 1300, `drawn ${words.embers} time(s), camera ${words.cam}`);

const art = await page.evaluate(async () => {
    const g = window.__game, out = {};
    const { textWidth } = await import('/src/pixelfont.js');
    // The opening speech bubble has to hold its longest line.
    const b = enter(7);
    b._meleeIntroShown = false;
    const rects = [], fill = g.ctx.fillRect;
    g.ctx.fillRect = function (x, y, w, h) { if (h === 22 && this.fillStyle === '#ffffff') rects.push(w); return fill.call(this, x, y, w, h); };
    g.render();
    delete g.ctx.fillRect;
    out.bubble = rects[0]; out.line = textWidth("CLOBBERIN' TIME!");
    // Nobody climbs the back wall. The painted floors begin around y 150.
    out.feet = {};
    for (const n of [7, 20, 22]) {
        const s = street(n, 0), p = s.player;
        key('ArrowUp', true); step(200); key('ArrowUp', false);
        const t = (p.y - 100) / 102, scale = Math.max(0.6, Math.min(1.05, 0.7 + t * 0.4));
        out.feet[n] = Math.round(p.y + p.h * scale);
    }
    // Fog is described as screen-space, so it should not be left behind: without
    // it the same moment must look different. (Between two flickers of the street.)
    const s22 = street(22, 1200); step(1);
    while (s22.t % 4 !== 1) step(1);
    const picture = () => { g.render(); return g.ctx.getImageData(0, 0, 256, 224).data; };
    const props = g._ambientProps.props, foggy = picture();
    g._ambientProps.props = props.filter((p) => p.kind !== 'fogBank');
    const clear = picture();
    g._ambientProps.props = props;
    out.fog = 0;
    for (let i = 0; i < foggy.length; i += 4) if (Math.abs(foggy[i] - clear[i]) + Math.abs(foggy[i + 1] - clear[i + 1]) + Math.abs(foggy[i + 2] - clear[i + 2]) > 3) out.fog++;
    return out;
});
check('the speech bubble holds its text', art.bubble >= art.line + 4, `bubble ${art.bubble}px, longest line ${art.line}px`);
check('feet stay on the floor', Object.values(art.feet).every((y) => y >= 150), JSON.stringify(art.feet));
check('fog is still there after 1200px', art.fog > 1500, `it changes ${art.fog} pixels`);

// ---- relief in the finale, and honest key names
const relief = await page.evaluate(() => {
    const b = enter(22), p = b.player, out = {};
    b.enemies.length = 0;
    const hearts = (b.pickups || []).filter((k) => k.type === 'LIFE');
    out.count = hearts.length;
    if (!hearts.length) return out;
    const k = hearts[0];
    const stand = () => { b.scroll = Math.max(0, k.x - 120); p.x = k.x - p.w / 2; p.y = Math.min(162, k.y - p.h); };
    stand(); step(2); out.full = b.pickups.includes(k);
    p.hp = 2; stand(); step(2); out.hp = p.hp; out.taken = !b.pickups.includes(k);
    return out;
});
check('MECHA-GATES has hearts to pick up', relief.count >= 3 && relief.hp > 2 && relief.taken, JSON.stringify(relief));
check('a heart waits until it can heal', relief.full === true);

const keys = await page.evaluate(async () => {
    const { rebindKey, resetKeyBindings } = await import('/src/input.js');
    const out = {};
    const row = () => said().filter((t) => t.y >= 18 && t.y <= 22 && t.x < 60).map((t) => t.s).join(' ');
    street(7, 0); out.throwDefault = row();
    rebindKey('grenade', 'k'); street(7, 0); out.throwRebound = row();
    rebindKey('shoot', 'j');
    const b = street(22, 0); b.phase = 'clear'; b.clearT = 90;
    out.clear = said().map((t) => t.s).filter((s) => /PRESS|CONTINUE/.test(s)).join(' ');
    resetKeyBindings();
    return out;
});
check('the throw key on screen is the one that throws', /\bV\b/.test(keys.throwDefault) && /\bK\b/.test(keys.throwRebound) && !/\bV\b/.test(keys.throwRebound), `${keys.throwDefault} -> ${keys.throwRebound}`);
check('so is the key on the clear screen', keys.clear === 'PRESS J', keys.clear);

check('every letter drawn exists in the font', !glyphs.length, glyphs.slice(0, 2).join('; '));
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
process.exit(fails.length ? 1 : 0);
