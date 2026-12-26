// R729: what is written and drawn over the action hides nothing that matters.
//
// The audit found a boss's name across his face and his bar across Clippy's legs,
// shouts on the boss's belly, a pale sheet and a crooked stamp over the best explosion
// in the game, RANK printed over the clock, trophies over the medals, relics running
// out of their panel, a red ball in the middle of the picture after every hit, and a
// see-through face nobody could make out.
//
// The test reads the screen like a player: every text with its place and size, and the
// pixels of the real canvas. The loop is held and ticked by hand.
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
await page.route('**/api/runs**', (route) => route.fulfill({ json: { ok: true, verified: true, entries: [] } }));
// Keep a copy of every string drawn on the screen, with where it stands.
await page.route('**/src/pixelfont.js', async (route) => {
    const r = await route.fetch();
    const log = "\n if (globalThis.__text && ctx.canvas.id === 'screen') globalThis.__text.push({ s: String(s).toUpperCase(), x, y, scale, align, alpha: ctx.globalAlpha });";
    const body = (await r.text())
        .replace(/(export function drawText\([^{]*\{)/, `$1${log}`)
        .replace(/(export function drawTextOutlined\([^{]*\{)/, `$1${log}`);
    await route.fulfill({ response: r, body });
});
await page.goto('http://localhost:8765/', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__game && window.__game.scene === 'title', null, { timeout: 40000 });

await page.evaluate(async () => {
    const { input } = await import('/src/input.js');
    const g = window.__game;
    window.requestAnimationFrame = () => 0;
    await new Promise((ok) => { setTimeout(ok, 50); });
    const ctx = document.getElementById('screen').getContext('2d', { willReadFrequently: true });
    let clock = 1000;
    performance.now = () => clock;
    window.tick = (n = 1, { press = null, hold = [], safe = true } = {}) => {
        for (const k of hold) input.held.add(k);
        for (let i = 0; i < n; i++) {
            if (safe) for (const p of g.players || []) if (p) { p.hp = p.maxHp; p.iFrames = 60; }
            if (press && i === 0) input.pressed.add(press);
            clock += 1000 / 60;
            g.tick(); input.pressed.clear(); input.released.clear();
        }
        for (const k of hold) input.held.delete(k);
    };
    window.pixels = () => { g.render(); return ctx.getImageData(0, 0, 256, 224).data; };
    // Everything written in this frame that can be seen, as rectangles.
    window.texts = () => {
        window.__text = []; g.render(); const all = window.__text; window.__text = null;
        return all.filter((t) => t.alpha > 0.15 && t.s.trim()).map((t) => {
            const w = t.s.length * 6 * t.scale - t.scale, h = 7 * t.scale;
            const x = Math.round(t.align === 'center' ? t.x - w / 2 : t.align === 'right' ? t.x - w : t.x);
            return { s: t.s, x, y: Math.round(t.y), w, h };
        });
    };
    // Pairs that lie on each other, and texts that leave the picture.
    window.clashes = (list, gap = 0) => {
        const out = list.filter((t) => t.x < 0 || t.y < 0 || t.x + t.w > 256 || t.y + t.h > 224).map((t) => `${t.s} leaves the picture`);
        list.forEach((a, i) => list.slice(i + 1).forEach((b) => {
            if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap) out.push(`${a.s} over ${b.s}`);
        }));
        return out;
    };
    window.enter = (n, { duo = null, relics = [] } = {}) => {
        g.coopMode = duo != null; g.duoMode = !!duo; g.sharedLives = 6;
        g.player = null; g.players = [null, null]; g.activePlayerIdx = 0; g.runRelics = relics;
        g.bossRushMode = g.timeTrialMode = g.endlessMode = g.dailyMode = g.trainingMode = false;
        g._startStage(n); g.transition = 0; g.transitionTarget = null;
        g.scene = g._fpsArena ? 'fpsPlay' : g._beatEmUp ? 'beatPlay' : g._doomEngine ? 'doomPlay' : g._turretArena ? 'turretPlay' : 'play';
        window.__achievements.banner.length = 0;
    };
    // Up to the boss, past his card, by walking.
    window.fight = (n, how) => {
        enter(n, how);
        const L = g.level, p = g.player, tx = L.data.bossTrigger.x;
        g.miniBossSpawned = true; g.enemies.enemies.length = 0;
        for (const q of g.players) if (q) q.hasExitKey = true;
        Object.assign(p, g._findSafeSpawn(tx - 30, L.height - 80, p.w, p.h));
        g.camera.snapTo(p.x, p.y);
        for (let i = 0; i < 900 && !(g.boss && g.scene === 'play'); i++) {
            tick(1, g.scene === 'play' ? { hold: ['right'] } : i % 40 === 0 ? { press: 'start' } : {});
            if (g.scene === 'play' && i > 60 && p.x < tx + 2) p.x += 1;
        }
        return g.boss;
    };
    window.view = (y) => y - g.camera.viewY;
});

// ---- 1. the boss's name, his shouts and his bar
const boss = await page.evaluate(() => {
    const g = window.__game, out = { banner: [], shouts: [], legs: null };
    for (const n of [1, 5, 14]) {
        const b = fight(n), name = b.name.toUpperCase();
        let seen = 0, below = 0, hud = 0, last = 0;
        for (let i = 0; i < 125; i++) {
            tick(1);
            const t = texts(), big = t.find((e) => e.s === name && e.h > 7);
            const head = view(b.hurtBox().y);
            if (big) { seen++; last = i; if (big.y + big.h > head) below++; }
            // health bar row and clock are not under a bar of any kind
            const px = pixels();
            let light = 0;
            for (let x = 30; x < 88; x++) light = Math.max(light, px[(8 * 256 + x) * 4 + 1]);
            if (light > 200) hud++;
        }
        out.banner.push([n, seen, below, hud, last].join('/'));
        // half beaten: RAGE and what he shouts over it
        b.hp = b.maxHp / 2;
        let words = 0, low = 0, cut = 0, piled = 0;
        for (let i = 0; i < 100; i++) {
            tick(1);
            const head = view(b.hurtBox().y);
            const t = texts().filter((e) => e.y > 29 && e.y < 200 && Math.abs(e.x + e.w / 2 - (b.x + b.w / 2 - g.camera.viewX)) < 60 && e.s !== name && !/^[-+]?\d/.test(e.s));
            words += t.length;
            low += t.filter((e) => e.y + e.h > head + 6).length;
            cut += t.filter((e) => e.x < 0 || e.x + e.w > 256).length;
            piled += clashes(t).filter((c) => / over /.test(c)).length;
        }
        out.shouts.push([n, words, low, cut, piled].join('/'));
    }
    // The arrow to a boss above or below the picture: not while his head still shows, or it lies on it.
    {
        const b = fight(8), h = b.hurtBox().h;
        out.arrow = [194, 45 - h, 236, -20 - h].map((top) => {
            b.y += g.camera.viewY + top - b.hurtBox().y;
            const t = texts().find((e) => e.s === 'V' || e.s === '^');
            return t ? t.s : '-';
        }).join(' ');
    }
    // Clippy at the lowest point of the first arena, with and without the boss's bar.
    // While he is briefly invincible every other frame leaves him out; that is used here.
    const b = fight(1), p = g.player, L = g.level;
    let at = null;
    for (let x = p.x - 200; x < L.width - 40 && at == null; x += 8) {
        if ([0, 12, 24].every((d) => L.isSolid(x + d, L.height - 12) && !L.isSolid(x + d, L.height - 20))) at = x + 8;
    }
    p.x = at; p.y = L.height - 16 - p.h; b.x = p.x + 130;
    tick(20);
    const boots = () => {
        const keep = p.iFrames, feet = Math.round(view(p.y + p.h)), mid = Math.round(p.x + p.w / 2 - g.camera.viewX);
        p.iFrames = 1; const a = pixels(); p.iFrames = 0; const c = pixels(); p.iFrames = keep;
        let sum = 0;
        for (let y = feet - 11; y < feet; y++) for (let x = mid - 12; x < mid + 12; x++) for (let k = 0; k < 3; k++) sum += Math.abs(a[(y * 256 + x) * 4 + k] - c[(y * 256 + x) * 4 + k]);
        return { sum, feet };
    };
    const withBar = boots();
    g.enemies.enemies.length = 0; g.boss = null;
    const free = boots();
    out.legs = { feet: withBar.feet, share: +(withBar.sum / free.sum).toFixed(2) };
    return out;
});
check('the banner with the boss\'s name hangs above his head and is gone within a second and a half', boss.banner.every((b) => { const [, seen, below, , last] = b.split('/').map(Number); return seen > 20 && below === 0 && last < 90; }), `stage/frames/over his head/HUD readable/last frame: ${boss.banner.join('  ')}`);
check('health stays readable while he arrives', boss.banner.every((b) => +b.split('/')[3] === 125), boss.banner.map((b) => b.split('/')[3]).join());
check('what a boss shouts stands above his head, inside the picture, one line per line', boss.shouts.every((b) => { const [, words, low, cut, piled] = b.split('/').map(Number); return words > 40 && !low && !cut && !piled; }), `stage/texts/too low/cut off/on each other: ${boss.shouts.join('  ')}`);
check('Clippy\'s boots are never behind the boss bar', boss.legs.feet >= 206 && boss.legs.share > 0.8, JSON.stringify(boss.legs));
check('an arrow points at a boss above or below the picture, but never lies on his head', boss.arrow === '- - V ^', `30px of his head at the bottom, 15px of his feet at the top, below, above: ${boss.arrow}`);

// ---- 2. the moment he falls, and the results
const kill = await page.evaluate(() => {
    const g = window.__game, out = {}, A = window.__achievements;
    const mean = (px) => { let s = 0; for (let i = 0; i < px.length; i += 16) s += px[i] + px[i + 1] + px[i + 2]; return s / (px.length / 16) / 3; };
    const b = fight(1); tick(130);
    A.unlocked.clear();
    const head = view(b.hurtBox().y), before = mean(pixels());
    b.hurt(9999, 1);
    let pale = 0, stamp = null, onHim = 0;
    for (let i = 1; i <= 45; i++) {
        tick(1);
        if (i > 4) pale = Math.max(pale, mean(pixels()) - before);
        const t = texts().find((e) => e.s === 'TARGET DOWN');
        if (t) { stamp = t; if (t.y < 0 || t.y + t.h > head) onHim++; }
    }
    out.pale = Math.round(pale); out.stamp = stamp && [stamp.y, stamp.h].join(); out.head = Math.round(head); out.onHim = onHim;
    // the results of a new player's first clear, once everything has arrived
    g.player.score = 23450; tick(190);
    out.scene = g.scene;
    const names = new Set(); out.clash = []; let medal = 0, news = 224;
    for (let i = 0; i < 300; i++) {
        tick(1);
        if (i % 10) continue;
        const t = texts();
        out.clash.push(...clashes(t));
        for (const e of t) if (/^NEW: /.test(e.s)) { names.add(e.s.replace(/\s+\d\/\d$/, '')); news = Math.min(news, e.y); }
        medal = Math.max(medal, ...t.filter((e) => ['NO DMG', 'ALL FOES', 'SECRET'].includes(e.s)).map((e) => e.y + e.h));
    }
    out.clash = [...new Set(out.clash)]; out.news = [...names]; out.unlocked = A.unlocked.size; out.below = news > medal;
    // the last row stays off the bottom edge of the panel
    const t = texts(), down = t.find((e) => e.s === '[DOWN]'), px = pixels(), col = (x, y) => [...px.slice((y * 256 + x) * 4, (y * 256 + x) * 4 + 3)].join();
    let edge = null;
    for (let y = 125; y < 170 && edge == null; y++) if (col(24, y) === '58,42,74') edge = y;
    out.row = [down.y + down.h, edge];
    return out;
});
check('no pale sheet over the explosion', kill.pale < 45, `the picture gets at most ${kill.pale} of 255 brighter`);
check('TARGET DOWN stands above the beaten boss', kill.stamp && kill.onHim === 0, `text at y,h ${kill.stamp}, his head at ${kill.head}, ${kill.onHim} frames too low`);
check('stage clear: nothing is printed over anything else', kill.scene === 'stageClear' && !kill.clash.length, kill.clash.slice(0, 3).join('; '));
check('stage clear: the last row ends inside the panel', kill.row[1] != null && kill.row[0] + 2 <= kill.row[1], `text ends at ${kill.row[0]}, edge at ${kill.row[1]}`);
check('stage clear: every new trophy gets its turn, below the medals', kill.news.length >= 2 && kill.news.length === kill.unlocked && kill.below, `${kill.news.join(', ')} of ${kill.unlocked}`);

// 4B, in first person, ends on the same screen
const block = await page.evaluate(() => {
    const g = window.__game;
    enter(23); tick(600);                                                 // past its title and the hints
    const bar = texts().filter((e) => e.y > 180).map((e) => e.s);       // what the bar at the bottom says during the fight
    g._onStageClear(); tick(45);                                          // the flash is over, nothing is dimmed yet
    const px = pixels(); let bright = 0, light = 0;                       // below the room: where the bar was
    for (let i = 188 * 1024; i < 224 * 1024; i += 4) { const v = Math.max(px[i], px[i + 1], px[i + 2]); bright += v > 110; light += v; }
    tick(185);
    const t = texts();
    return { scene: g.scene, bar, bright, light: Math.round(light / (36 * 256)), left: t.filter((e) => e.s !== '%' && !/^\d+$/.test(e.s) && bar.includes(e.s)).map((e) => e.s), clash: clashes(t) };
});
check('stage clear in first person: the bar of the fight is gone', block.scene === 'stageClear' && block.bar.includes('HEALTH') && !block.left.length && !block.clash.length, `${block.left.join()} ${block.clash.slice(0, 2).join('; ')}`);

check('stage clear in first person: an empty bar closes the room, and no gun hangs out of it', block.bright === 0 && block.light > 12, `${block.bright} bright pixels there, ${block.light} of 255 on average`);

// ---- 3. game over and pause
const menus = await page.evaluate(() => {
    const g = window.__game, out = {};
    enter(3); tick(30);
    g.gameOverIndex = 0; g.storyTimer = 0; g.scene = 'gameOver';
    tick(150);
    const px = pixels(), t = texts();
    const title = t.find((e) => e.s === 'GAME OVER'), first = t.find((e) => e.s === 'STAGE REACHED');
    const count = (x0, x1, y0, y1, f) => { let n = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * 256 + x) * 4; if (f(px[i], px[i + 1], px[i + 2])) n++; } return n; };
    // between the title and the first row of the panel lies Clippy: chrome and a red bandana
    const y0 = title.y + title.h + 4, y1 = first.y - 6;
    out.over = { red: count(60, 196, y0, y1, (r, gg, b) => r > 130 && gg < 45 && b < 45 && r > gg * 3), chrome: count(60, 196, y0, y1, (r, gg, b) => r > 120 && gg > 110 && b > 110), clash: clashes(t) };
    const pause = (n, relics) => {
        enter(n, { relics }); tick(5); g._enterPauseFrom(g.scene); tick(20); for (let i = 0; i < 20; i++) g.render();
        const all = texts(), at = all.findIndex((e) => e.s === 'PAUSED'), panel = all.slice(at);
        return [...clashes(panel), ...panel.filter((e) => e.x < 38 || e.x + e.w > 218).map((e) => `${e.s} leaves the panel`)];
    };
    const all = ['glassEdge', 'hairTrigger', 'adrenaline', 'juggernaut', 'berserker', 'featherfoot'];
    out.pause = [...pause(6, all.slice(0, 3)), ...pause(6, all), ...pause(5, []), ...pause(23, []), ...pause(26, [])];
    g.transition = 0; g.transitionTarget = null; g._menuReturnScene = 'mainMenu';
    for (const s of ['controls', 'options']) {
        g.scene = s; tick(5);
        const l = texts(), from = l.findLastIndex((e) => e.s === s.toUpperCase() && e.h > 7);   // the main menu is behind it
        out[s] = clashes(l.slice(from), 1);
    }
    return out;
});
check('game over: Clippy lies there with his red bandana', menus.over.red >= 20 && menus.over.chrome >= 15 && !menus.over.clash.length, JSON.stringify(menus.over));
check('pause: relics and taglines stay in the panel', !menus.pause.length, menus.pause.slice(0, 2).join('; '));
check('controls: every line on its own', !menus.controls.length && !menus.options.length, [...menus.controls, ...menus.options].slice(0, 2).join('; '));

// ---- 4. the HUD: painted guns, who is playing, two players, after a hit
const hud = await page.evaluate(async () => {
    const g = window.__game, out = {};
    enter(1); tick(60);
    const p = g.player, area = (px, x0, y0, w, h) => { const s = new Map(); for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) { const i = (y * 256 + x) * 4, k = px[i] << 16 | px[i + 1] << 8 | px[i + 2]; s.set(k, (s.get(k) || 0) + 1); } return s; };
    const seen = new Set(); let fewest = 99;
    for (const w of ['MG', 'SHOTGUN', 'SPREAD', 'LASER', 'FLAME', 'HOMING', 'THUNDER', 'CHAINSAW']) {
        p.weapon = w; p.weaponInventory = [w]; p.weaponPickupFlash = 0;
        // only what is brighter than the dark bar it stands on
        const a = [...area(pixels(), 90, 3, 17, 9).keys()].filter((k) => (k >> 16) + (k >> 8 & 255) + (k & 255) > 190);
        fewest = Math.min(fewest, a.length); seen.add(a.sort().join());
    }
    out.guns = [seen.size, fewest];
    // the face at two hearts: solid, with the bandana; Bonzi's own when he plays
    const face = () => {
        const px = pixels(); let red = 0, violet = 0, x0 = 256, x1 = 0;
        for (let y = 29; y < 110; y++) for (let x = 214; x < 256; x++) {
            const i = (y * 256 + x) * 4, [r, gg, b] = [px[i], px[i + 1], px[i + 2]];
            if (r > 175 && gg < 40 && b < 40) { red++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); }
            if (b > 150 && r > 90 && gg < 90 && b > r) violet++;
        }
        return { red, violet };
    };
    p.weapon = 'MG'; p.hp = 2; p.iFrames = 0; out.clippy = face(); p.hp = p.maxHp; const calm = face();
    out.clippy.red -= calm.red;
    enter(8, { duo: false }); tick(60);
    out.tag = clashes(texts());
    tick(1, { press: 'tag' }); tick(110);
    out.who = g.player.character; g.player.hp = 2; g.player.iFrames = 0; out.bonzi = face().violet; g.player.hp = g.player.maxHp; out.bonzi -= face().violet;
    enter(5, { duo: true }); tick(60); out.duo = clashes(texts());
    // a hit from behind: red at the edge, the middle as it was
    const stain = (hit) => {
        const a = pixels(); hit(); const b = pixels();
        const red = (x0, x1, y0, y1) => { let s = 0, n = 0; for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) { const i = (y * 256 + x) * 4; s += (b[i] - b[i + 1]) - (a[i] - a[i + 1]); n++; } return Math.round(s / n); };
        const edges = [];
        for (let y = 32; y < 200; y += 24) edges.push(red(0, 8, y, y + 24), red(248, 256, y, y + 24));
        for (let x = 0; x < 256; x += 32) edges.push(red(x, x + 32, 0, 8), red(x, x + 32, 204, 212));
        return { middle: Math.max(red(40, 84, 56, 170), red(84, 128, 56, 170), red(128, 172, 56, 170), red(172, 216, 56, 170)), edge: Math.max(...edges) };
    };
    enter(1); tick(60); g.enemies.enemies.length = 0;
    const q = g.player; q.hp = 4; q.iFrames = 0; q.godMode = false;
    out.platform = stain(() => { q.hurt(1, 1, q.x - 60, q.y); });
    enter(7); tick(200);
    const e = g._beatEmUp, c = e.player;
    for (let i = 0; i < 40; i++) { e.enemies.length = 0; tick(1); g.render(); }     // earlier hits have faded
    c.iframes = 0; c.hp = c.maxHp;
    out.brawl = stain(() => { e._hitPlayer(1, c, c.x + 60, c.y); });
    return out;
});
check('eight guns, eight painted icons', hud.guns[0] === 8 && hud.guns[1] >= 8, `${hud.guns[0]} different, at least ${hud.guns[1]} colours each`);
check('in danger: Clippy\'s own face with the bandana, and Bonzi\'s when he plays', hud.clippy.red > 25 && hud.who === 'bonzi' && hud.bonzi > 150, `${hud.clippy.red} red pixels; ${hud.who}: ${hud.bonzi} violet ones`);
check('two players: the partner\'s lines are not on the clock', !hud.tag.length && !hud.duo.length, [...hud.tag, ...hud.duo].slice(0, 3).join('; '));
check('a hit reddens the edge, not the middle', [hud.platform, hud.brawl].every((s) => s.middle <= 5 && s.edge >= 12), `platform ${JSON.stringify(hud.platform)}, brawl ${JSON.stringify(hud.brawl)}`);

// ---- 5. on an ordinary monitor every pixel of the game takes the same room on the page
const strokes = [];
const fine = await browser.newPage({ viewport: { width: 1280, height: 610 }, deviceScaleFactor: 1.5 });   // Windows at 150 %
fine.on('pageerror', (e) => errors.push(e.message));
await fine.goto('http://localhost:8765/?art=lazy', { waitUntil: 'commit' });
await fine.waitForFunction(() => window.__game && window.__game.scene === 'title', null, { timeout: 40000 });
await fine.evaluate(() => { window.requestAnimationFrame = () => 0; });
for (const [sheet, width, height] of [[page, 1440, 780], [page, 1366, 650], [page, 1920, 950], [fine, 1280, 610], [fine, 1280, 680]]) {
    await sheet.setViewportSize({ width, height });
    await sheet.waitForTimeout(80);
    const box = await sheet.evaluate(() => {
        for (const id of ['scanlines', 'vignette']) document.getElementById(id).style.display = 'none';
        const g = window.__game, c = document.getElementById('screen'), x = c.getContext('2d'), draw = g._drawTitle;
        // the game's own way to the screen, with a picture of stripes
        g._drawTitle = () => { x.fillStyle = '#000'; x.fillRect(0, 0, 256, 224); x.fillStyle = '#fff'; for (let i = 0; i < 256; i += 2) x.fillRect(i, 0, 1, 224); };
        g.scene = 'title'; g.transition = 0; g.render(); g._drawTitle = draw;
        const r = c.getBoundingClientRect();
        return { x: r.x, y: r.y + r.height / 2, width: r.width, height: 2, size: [c.width, c.height].join('x') };
    });
    const shot = (await sheet.screenshot({ clip: { x: box.x, y: box.y, width: box.width, height: box.height } })).toString('base64');
    const [min, max] = await page.evaluate(async (data) => {
        const i = new Image(); i.src = `data:image/png;base64,${data}`; await i.decode();
        const c = document.createElement('canvas'); c.width = i.width; c.height = 1;
        const x = c.getContext('2d'); x.drawImage(i, 0, 0);
        const d = x.getImageData(0, 0, i.width, 1).data, s = i.width / 256, light = [];
        // the light of one white stripe, from the middle of one black one to the next
        for (let k = 2; k < 252; k += 2) { let sum = 0; for (let q = Math.round((k - 0.5) * s); q < Math.round((k + 1.5) * s); q++) sum += d[q * 4] / 255; light.push(sum); }
        light.sort((a, b) => a - b);
        return [light[4], light[light.length - 5]];
    }, shot);
    strokes.push({ at: `${width}x${height}${sheet === fine ? ' at 150 %' : ''}`, min: +min.toFixed(2), max: +max.toFixed(2), size: box.size });
}
await fine.close();
check('one stroke is as wide as the next at usual window sizes', strokes.every((s) => s.max - s.min < 0.45 && s.size === '256x224'), strokes.map((s) => `${s.at}: ${s.min} to ${s.max} dots`).join(', '));

// Where the enlarged copy of the picture costs a millisecond it goes, also by the clock of
// Firefox and Safari, which knows whole milliseconds only. It stays away until the window changes.
await page.setViewportSize({ width: 1366, height: 650 });
await page.waitForTimeout(80);
const copy = await page.evaluate(async () => {
    const e = document.getElementById('even-picture'), out = { first: !!e && !e.hidden }, now = performance.now;
    let ms = 0; performance.now = () => ++ms;
    const draw = () => { for (let i = 0; i < 125; i++) window.__game.showPicture(); return !e.hidden; };
    if (e) {
        out.slow = draw();
        document.body.dataset.playing = 'true'; await null; out.play = !e.hidden;
        performance.now = () => 0; window.dispatchEvent(new Event('resize')); out.anew = draw();
    }
    performance.now = now; document.body.dataset.playing = 'false';
    return out;
});
check('a copy of the picture that costs too much goes, and stays away', copy.first && copy.slow === false && copy.play === false && copy.anew, JSON.stringify(copy));

// ---- 6. on a touch screen the buttons take their room when play starts, not from the picture
const touch = await browser.newPage({ viewport: { width: 1366, height: 688 }, hasTouch: true });
touch.on('pageerror', (e) => errors.push(e.message));
await touch.goto('http://localhost:8765/?art=lazy', { waitUntil: 'commit' });
await touch.waitForFunction(() => window.__game && window.__game.scene === 'title', null, { timeout: 40000 });
await touch.touchscreen.tap(683, 344);
await touch.evaluate(() => { const g = window.__game; g._startStage(1); g.tick = () => {}; g.transition = 0; });
const held = [];
// Windows on a touch laptop, a small tablet on its side, one upright; and how wide the picture is there at least.
for (const [width, height, least] of [[1366, 688, 510], [1280, 720, 545], [1920, 945, 700], [1024, 544, 480], [600, 976, 500], [600, 640, 250]]) {
    await touch.evaluate(() => { window.__game.scene = 'title'; });
    await touch.setViewportSize({ width, height });
    await touch.waitForTimeout(120);
    const s = await touch.evaluate(async () => {
        const wide = () => document.getElementById('crt').getBoundingClientRect().width;
        const show = async (scene) => { window.__game.scene = scene; for (let i = 0; i < 3; i++) await new Promise((r) => { requestAnimationFrame(r); }); return Math.round(wide()); };
        const out = { menu: await show('title'), play: await show('play') };
        const round = [...document.querySelectorAll('#touch-overlay .act-btn, #touch-overlay .dpad-btn')].map((b) => ({ n: b.dataset.act, r: b.getBoundingClientRect() })).filter((b) => b.r.width);
        out.piled = round.flatMap((a, i) => round.slice(i + 1).filter((b) => (a.r.width + b.r.width) / 2 - Math.hypot((a.r.left + a.r.right - b.r.left - b.r.right) / 2, (a.r.top + a.r.bottom - b.r.top - b.r.bottom) / 2) > 3).map((b) => `${a.n}/${b.n}`));
        return { ...out, pause: await show('pause'), again: await show('play') };
    });
    held.push({ at: `${width}x${height}`, least, ...s });
}
await touch.close();
check('touch: the picture is as large in play as the window allows', held.every((s) => s.play >= s.least && s.again === s.play && s.pause === s.menu), held.map((s) => `${s.at}: ${s.menu} in the menu, ${s.play} in play`).join(', '));
check('touch: no button lies on another', held.every((s) => !s.piled.length), held.flatMap((s) => s.piled.map((p) => `${s.at} ${p}`)).slice(0, 6).join(', '));
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));

await browser.close();
process.exit(fails.length ? 1 : 0);
