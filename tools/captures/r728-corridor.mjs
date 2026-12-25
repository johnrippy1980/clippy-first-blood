// R728: the into-the-screen corridor stages (6, 9 and 19).
//  - the floor laser was already on when its room loaded, and stayed on for
//    longer than any jump lasts, so it was a tax and not a hazard
//  - the turrets shooting at you were drawn 13 pixels tall
//  - RAGE and COMBO were never shown, and the Core Breach boss was called CORE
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
    const { sprites } = await import('/src/sprites.js');
    const { textWidth } = await import('/src/pixelfont.js');
    const g = window.__game, screen = document.getElementById('screen');
    g.isShellModalOpen = () => true;                 // hold the real loop still
    window.key = (k, down) => screen.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup',
        { key: k, code: k.length === 1 ? 'Key' + k.toUpperCase() : k, bubbles: true, cancelable: true }));
    window.room = (n, segment = 0) => {
        g._startStage(n); g.transition = 0; g.transitionTarget = null; g.scene = 'fpsPlay';
        input.releaseAll();
        const a = g._fpsArena;
        a.segment = segment; a.phase = 'fight'; a._loadSegment(segment);
        return a;
    };
    window.step = (n, each) => { const a = g._fpsArena; for (let i = 0; i < n; i++) { if (each?.(i) === false) return i; a.update(); input.endFrame(); } return n; };
    window.said = () => { window.__said = []; g.render(); const t = window.__said; window.__said = null; return t; };
    // Left and right edge of a drawn string
    window.span = (t) => { const w = textWidth(t.s, t.scale); const l = t.align === 'center' ? t.x - w / 2 : t.align === 'right' ? t.x - w : t.x; return [l, l + w]; };
    await sprites.load(['office_turret', 'keynote_turret', 'lab_turret', 'barrier_1', 'barrier_2', 'barrier_3', 'barrier_4']);
});

// ---- the laser
for (const stage of [6, 9, 19]) {
    const r = await page.evaluate(async (stage) => {
        const { input } = await import('/src/input.js');
        const g = window.__game, out = {};
        // Straight from the previous room, feet on the ground, no turrets.
        let a = room(stage, 1);
        a.grunts.length = 0; a.phase = 'advance'; a.advanceT = 59;
        step(1);
        a.turrets.forEach((t) => { t.fireT = -9999; });
        const hint = () => said().map((t) => t.s).find((s) => /JUMP/.test(s)) || '';
        input.activeDevice = 'touch'; out.touchHint = hint();
        input.activeDevice = 'keyboard'; out.hint = hint();
        out.firstHit = step(400, () => g.stageStats.damageTaken === 0);
        step(240); out.later = hint();
        // One jump, begun n ticks before the pulse
        out.clears = [];
        for (let n = 0; n <= 14; n++) {
            a = room(stage, 2);
            a.turrets.forEach((t) => { t.fireT = -9999; });
            const b = a.barriers[0];
            step(400, () => b.phase !== 60);                         // well inside the off part
            let on = 0;
            while (b.phase + on + 1 < 110) on++;
            step(on - n);
            const before = g.stageStats.damageTaken;
            key('z', true); step(1); key('z', false); step(55);
            if (g.stageStats.damageTaken === before) out.clears.push(n);
        }
        return out;
    }, stage);
    check(`stage ${stage}: the laser gives warning before its first pulse`, r.firstHit >= 60 && r.firstHit < 400, `first hit ${r.firstHit} ticks in`);
    check(`stage ${stage}: and the room says what to do about it`, r.hint === 'Z TO JUMP THE LASER' && r.touchHint === 'JUMP THE LASER' && !r.later, `${r.hint} / ${r.touchHint}`);
    check(`stage ${stage}: one jump clears a pulse`, r.clears.length >= 9, `any jump begun ${r.clears[0]} to ${r.clears.at(-1)} ticks early`);
}

// ---- the turrets
const turrets = await page.evaluate(() => {
    const g = window.__game, out = {};
    for (const [stage, art] of [[6, 'office_turret'], [9, 'keynote_turret'], [19, 'lab_turret']]) {
        const a = room(stage, 0), sizes = [], draw = g.ctx.drawImage;
        g.ctx.drawImage = function (img, ...r) { if (img.src?.includes(art)) sizes.push(r.slice(-2)); return draw.call(this, img, ...r); };
        g.render();
        delete g.ctx.drawImage;
        out[stage] = { n: a.turrets.length, sizes: sizes.map(([w, h]) => [Math.round(w), Math.round(h)]), box: [a.turrets[0].w, a.turrets[0].h] };
    }
    return out;
});
for (const [stage, r] of Object.entries(turrets)) {
    check(`stage ${stage}: turrets are drawn about as big as the box you shoot`, r.sizes.length === r.n && r.sizes.every(([w, h]) => h >= r.box[1] - 2 && w >= 16), JSON.stringify(r));
}

// ---- messages
const words = await page.evaluate(() => {
    const out = {};
    let a = room(6, 0);
    a.player.hp = 2; a._damagePlayer(1);
    out.rage = said().map((t) => t.s);
    a = room(6, 0);
    for (let i = 0; i < 5; i++) { a._scoreKill(100, 128, 100); step(2); }
    out.combo = said().filter((t) => /COMBO|[X×?]5$/.test(t.s)).map((t) => t.s);
    a = room(19, 3);
    out.boss = said().map((t) => t.s);
    return out;
});
check('RAGE is announced', words.rage.includes('RAGE!!'), words.rage.join(' | '));
check('combos are announced and readable', words.combo.includes('X5') && words.combo.some((t) => /^COMBO X\d!$/.test(t)), words.combo.join(' | '));
check('Core Breach names its boss', words.boss.includes('BOSS APPROACHING') && words.boss.includes('DR. SPINDLER') && !words.boss.includes('CORE'), words.boss.join(' | '));

// ---- the top row, with six hearts and with twelve
for (const [difficulty, hearts] of [['normal', 6], ['easy', 12]]) {
    const r = await page.evaluate(async (difficulty) => {
        const { options } = await import('/src/options.js');
        options.set('difficulty', difficulty);
        const rows = [];
        for (const stage of [6, 9, 19]) for (let s = 0; s < 3; s++) {
            const a = room(stage, s);
            const label = said().find((t) => t.y === 6 && !/ \/ 4$/.test(t.s));
            const [l, r] = span(label);
            rows.push({ s: label.s, l: Math.round(l), r: Math.round(r), hearts: 12 + a.player.maxHp * 8 });
        }
        options.set('difficulty', 'normal');
        return rows;
    }, difficulty);
    const bad = r.filter((t) => t.l < t.hearts || t.r > 224);
    check(`${hearts} hearts do not cover the room's name`, r.every((t) => t.hearts === 12 + hearts * 8) && !bad.length, bad.length ? JSON.stringify(bad[0]) : r[0].s);
}

const clear = await page.evaluate(async () => {
    const { rebindKey, resetKeyBindings } = await import('/src/input.js');
    rebindKey('shoot', 'j');
    const a = room(19, 0);
    a.phase = 'clear'; a.clearT = 90;
    const t = said().map((x) => x.s).find((s) => /PRESS/.test(s));
    resetKeyBindings();
    return t;
});
check('the key on the clear screen is the real one', clear === 'PRESS J', clear);
check('every letter drawn exists in the font', !glyphs.length, glyphs.slice(0, 2).join('; '));
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
process.exit(fails.length ? 1 : 0);
