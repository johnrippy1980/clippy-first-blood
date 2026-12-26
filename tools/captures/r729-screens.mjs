// R729: what a player sees between the fights.
//  - the title had no painted logo, and moving text and tracers ran across Clippy
//  - the main menu cut the logo in half and its red bar covered the PLAY heading
//  - story paintings were squashed flat, the ending was dimmed under its captions
//  - boss cards printed words over faces and hid heads behind the bar, and Clippy's
//    own card showed a small see-through soldier
//  - stage intros were black, two stage cards showed another hero, relics had no
//    pictures, the gallery showed close-ups with the menu looking through
// Reads the real canvas; the only thing listened in on is which words are drawn where.
// @probe-timeout 45000
import { chromium } from 'playwright';

const fails = [], errors = [];
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) fails.push(name);
};
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
page.on('pageerror', (e) => errors.push(e.message));
const bytes = {};
page.on('response', async (r) => { if (/scenes\/(scene_title|title_logo)/.test(r.url())) bytes[r.url().split('/').pop()] = (await r.body().catch(() => '')).length; });
await page.route('**/api/runs**', (r) => r.fulfill({ status: 404, json: {} }));
await page.route('**/src/pixelfont.js', async (route) => {
    const r = await route.fetch();
    const log = "\n if (globalThis.__text && ctx.canvas.id === 'screen' && s) globalThis.__text.push({ s: String(s), x, y, scale, align });";
    await route.fulfill({ response: r, body: (await r.text()).replace(/(export function drawText(?:Outlined)?\([^{]*\{)/g, `$1${log}`) });
});
await page.goto('http://localhost:8765/', { waitUntil: 'commit' });
await page.waitForFunction(() => window.__game && window.__game.scene === 'title', null, { timeout: 30000 });
await page.evaluate(async () => {
    const { input } = await import('/src/input.js');
    const g = window.__game, c = document.getElementById('screen').getContext('2d');
    window.requestAnimationFrame = () => 0;                 // from here on the test turns the crank
    await new Promise((r) => setTimeout(r, 60));
    window.go = (scene) => { g.transition = 0; g.transitionTarget = null; g.scene = scene; };
    window.steps = (n) => { for (let i = 0; i < n; i++) { g.tick(); input.pressed.clear(); g.render(); } };
    window.pixels = (x = 0, y = 0, w = 256, h = 224) => c.getImageData(x, y, w, h).data;
    window.count = (d, f) => { let n = 0; for (let i = 0; i < d.length; i += 4) if (f(d[i], d[i + 1], d[i + 2])) n++; return n; };
    window.colours = (d) => { const s = new Set(); for (let i = 0; i < d.length; i += 4) s.add(d[i] << 16 | d[i + 1] << 8 | d[i + 2]); return s.size; };
    // Box around every pixel that f picks out of a region.
    window.box = (f, x, y, w, h) => {
        const d = pixels(x, y, w, h); let l = w, t = h, r = -1, b = -1;
        for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const k = (j * w + i) * 4; if (f(d[k], d[k + 1], d[k + 2])) { l = Math.min(l, i); r = Math.max(r, i); t = Math.min(t, j); b = Math.max(b, j); } }
        return { x: x + l, y: y + t, w: r - l + 1, h: b - t + 1 };
    };
    // Every word on the screen with the room it takes up.
    window.words = () => {
        window.__text = []; g.render(); const t = window.__text; window.__text = null;
        return t.map((e) => { const w = (e.s.length * 6 - 1) * e.scale; return { s: e.s, x: Math.round(e.align === 'center' ? e.x - w / 2 : e.align === 'right' ? e.x - w : e.x), y: e.y, w, h: 7 * e.scale }; });
    };
});

// --- title and main menu ---
const title = await page.evaluate(() => {
    const g = window.__game;
    go('title'); steps(40);
    // Its letters are bright steel; the lettering it replaces was flat red and yellow.
    const logo = count(pixels(30, 4, 196, 60), (r, gr, b) => b > 200 && gr > 150 && b >= r), a = pixels(0, 0, 256, 184);
    steps(47);
    const b = pixels(0, 0, 256, 184), moving = count(a.map((v, i) => Math.abs(v - b[i])), (r, gr, bl) => r + gr + bl > 24);
    const start = words().find((w) => /TO START/.test(w.s));
    go('mainMenu'); g.mainMenuIndex = 0; steps(3);
    const play = words().filter((w) => w.s === 'PLAY').at(-1), foot = pixels(play.x, play.y + 6, 1, 1), stem = pixels(play.x, play.y, 1, 1);
    // The name above the panel: bright, and all of it between the top edge and the frame.
    const name = box((r, gr, bl) => Math.max(r, gr, bl) > 200, 30, 0, 196, play.y - 12);
    return { logo, moving, start: !!start && start.y > 183, heading: [...foot].join() === [...stem].join(), name, room: play.y - 12 - (name.y + name.h) };
});
check('the title has a painted logo', title.logo > 1200, `${title.logo} pixels of bright steel where the name stands`);
check('nothing moves across Clippy or the logo on the title', title.moving < 40 && title.start, `${title.moving} pixels change`);
const heavy = Object.values(bytes).reduce((a, b) => a + b, 0);
check('and the title is not much heavier to load', heavy > 0 && heavy < (140 + 40) * 1024, `${(heavy / 1024).toFixed(0)} KB`);
check('the main menu shows a whole logo and a whole PLAY heading', title.heading && title.name.h > 40 && title.name.y > 0 && title.room >= 0, JSON.stringify(title));

// --- story and ending ---
const story = await page.evaluate(() => {
    const g = window.__game;
    go('story'); g.storyPage = 4; g.storyTimer = 400; g.render();
    const moon = box((r, gr, b) => r > 120 && gr > 105 && b > 140, 56, 0, 44, 42);
    return { moon, words: words().filter((w) => w.y < 60).length };
});
check('the moon over the grave is round', story.moon.w > 12 && Math.abs(story.moon.w / story.moon.h - 1) < 0.16, JSON.stringify(story.moon));
const ending = await page.evaluate(async () => {
    const { sprites } = await import('/src/sprites.js');
    const g = window.__game;
    window.__achievements.stats.bonziDefeated = true;
    g._startStage(13); go('gameComplete');
    g.totalTime = 90000; g.player.score = 123450; g._runRank = null; g._runPB = null; g.storyTimer = 0;
    steps(80);
    const mean = (d) => { let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2]; return s / d.length * 4 / 3; };
    const c = document.createElement('canvas'); c.width = c.height = 256;
    const q = c.getContext('2d'); q.drawImage(sprites.images.get('ending'), 0, 0, 256, 256);
    const shown = mean(pixels(0, 40, 256, 70)), painted = mean(q.getImageData(0, 48, 256, 70).data);
    const clash = new Set();
    for (let i = 0; i < 40; i++) {
        steps(15);
        const w = words();
        w.forEach((a, k) => w.slice(k + 1).forEach((b) => { if (a.s !== b.s && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) clash.add(`${a.s} / ${b.s}`); }));
    }
    const eyes = words().filter((w) => w.y + w.h > 30 && w.y < 124).map((w) => w.s);
    return { light: shown / painted, clash: [...clash], eyes };
});
check('the ending painting is shown as it was painted', ending.light > 0.9, `${Math.round(ending.light * 100)}% of its brightness`);
check('no caption of the ending covers another, or Clippy', !ending.clash.length && !ending.eyes.length, ending.clash.concat(ending.eyes).slice(0, 3).join('; '));

// --- boss cards ---
const boss = await page.evaluate(() => {
    const g = window.__game, over = [], out = {};
    for (const n of [1, 2, 3, 4, 23, 5, 8, 10, 11, 12, 13, 18, 26]) {
        g._startStage(n); go('bossIntro');
        for (const phase of ['villain', 'counter']) {
            g._bossIntro = { phase, age: phase === 'villain' ? 108 : 48 };
            for (const w of words()) if (w.y + w.h > 37 && w.y < 187) over.push(`${n}: ${w.s}`);
        }
    }
    // Clippy walks in on his card. What changes between the bars is his figure;
    // see-through, it would take on the colours of the room behind.
    const figure = {};
    for (const n of [3, 8]) {
        g._startStage(n); go('bossIntro');
        g._bossIntro = { phase: 'counter', age: 0 }; g.render(); const room = pixels(0, 38, 128, 148);
        g._bossIntro = { phase: 'counter', age: 48 }; g.render(); const him = pixels(0, 38, 128, 148);
        figure[n] = { room, him };
    }
    let l = 148, b = 0, same = 0, all = 0;
    for (let y = 0; y < 148; y++) for (let x = 0; x < 128; x++) {
        const k = (y * 128 + x) * 4, d = (p, q) => Math.abs(p[k] - q[k]) + Math.abs(p[k + 1] - q[k + 1]) + Math.abs(p[k + 2] - q[k + 2]);
        if (d(figure[3].him, figure[3].room) < 60 || d(figure[8].him, figure[8].room) < 60) continue;
        all++; if (d(figure[3].him, figure[8].him) < 12) same++;
        l = Math.min(l, y); b = Math.max(b, y);
    }
    return { over: over.slice(0, 4), tall: b - l + 1, solid: same / all };
});
check('no words over the pictures of the boss cards', !boss.over.length, boss.over.join('; '));
check('Clippy stands on his card large and solid', boss.tall > 110 && boss.tall < 146 && boss.solid > 0.93, `${boss.tall} px tall, ${Math.round(boss.solid * 100)}% solid`);

// --- stage cards, stage intros, relics, gallery ---
const rest = await page.evaluate(() => {
    const g = window.__game, black = [], bare = [], reds = [];
    const bandana = (r, gr, b) => r > 95 && gr < 62 && b < 62 && r > 2 * gr;
    for (const [n, x, y, least] of [[2, 10, 90, 60], [3, 95, 105, 22], [5, 8, 105, 90], [8, 40, 120, 50], [12, 95, 110, 20], [13, 25, 70, 60]]) {
        g._startStage(1); g._pendingStage = n; g._extraCards = null; g.storyTimer = 120; go('stageCard'); g.render();
        const red = count(pixels(x, y, 66, 50), bandana);
        if (red < least) bare.push(`${n}: ${red}`);
        reds.push(red);
    }
    for (const n of [1, 2, 3, 25, 4, 23, 5, 6, 7, 8, 9, 10, 11, 12, 13]) {
        g._startStage(n); go('stageIntro'); g.storyTimer = 0; steps(60);
        if (colours(pixels(0, 110, 256, 70)) < 400) black.push(n);
    }
    g._startStage(2); g.runRelics = []; g._relicOffer = g._buildRelicOffer(); go('relicPick'); g.render();
    const relics = [0, 1, 2].map((i) => colours(pixels(24 + i * 78, 60, 56, 40)));
    window.__achievements.stats.stagesCleared.add(5); window.__achievements.unlocked.add('clear_game');
    g._menuReturnScene = 'mainMenu'; go('gallery'); g.galleryTab = 'bosses'; g.galleryIndex = 4; g._galleryViewing = true; g.render();
    // Ballmer, whole: the picture ends before the edges, and they show one plain colour.
    const edge = colours(pixels(0, 20, 20, 186)) + colours(pixels(236, 20, 20, 186)), skin = box((r, gr, b) => r > 150 && gr > 80 && gr < 150 && b < 120, 40, 18, 176, 90);
    g._galleryViewing = false; go('title');
    return { bare, reds, black, relics, edge, head: skin.y };
});
check('Clippy wears his bandana on the old stage cards, and is on 12 and 13', !rest.bare.length, `red pixels where his head is: ${rest.reds.join(', ')}`);
check('every campaign stage opens on a painting', !rest.black.length, rest.black.length ? `black: ${rest.black.join(', ')}` : '15 stages');
check('each relic has a picture', rest.relics.every((n) => n > 60), rest.relics.join(', '));
check('the gallery shows a boss whole, with nothing behind him', rest.edge === 2 && rest.head > 18, `${rest.edge} colours at the edges, face from row ${rest.head}`);
const gallery = await page.evaluate(() => {
    const g = window.__game;
    window.__achievements.stats.bonziDefeated = true; g._konamiUnlocked = true;
    go('gallery'); g.galleryTab = 'bosses'; const list = g._galleryEntries();
    g.galleryIndex = list.length - 1; g._galleryViewing = false; g.render();
    // The selected tile has a frame in gold; its name stands inside.
    const frame = box((r, gr, b) => r > 240 && gr > 200 && gr < 236 && b < 130, 150, 140, 90, 80), last = words().filter((w) => w.y > 185 && w.y < 215 && w.x >= frame.x - 2);
    g._galleryViewing = true; const tall = {};
    for (const [i, e] of list.entries()) if (/COPIER|SPINDLER$|BALLMER$/.test(e.key)) { g.galleryIndex = i; g.render(); tall[e.label] = box((r, gr, b) => Math.abs(r - 14) + Math.abs(gr - 8) + Math.abs(b - 22) > 20, 0, 18, 256, 192).h; }
    g._galleryViewing = false; go('title');
    return { tall, lines: last.length, foot: Math.max(...last.map((w) => w.y + w.h)), frame: frame.y + frame.h };
});
check('the bosses of the gallery are shown at one size', Object.values(gallery.tall).every((h) => h > 150), JSON.stringify(gallery.tall));
check('a name in the gallery stays inside its tile', gallery.lines > 0 && gallery.foot < gallery.frame, `${gallery.lines} lines end at row ${gallery.foot}, the frame at ${gallery.frame}`);

// --- boss practice, in a browser like Safari ---
// While Safari unpacks a picture, nothing is drawn from it. What is made out of one in that
// moment must not be kept: the boss was missing here for the rest of the visit.
const practice = await page.evaluate(async () => {
    const g = window.__game, B = g.bossPractice, busy = new Set(), empty = [], covered = [];
    const image = HTMLImageElement.prototype, context = CanvasRenderingContext2D.prototype, decode = image.decode, draw = context.drawImage;
    image.decode = function () { busy.add(this); return new Promise((ok) => { setTimeout(() => { busy.delete(this); ok(); }, 50); }); };
    context.drawImage = function (img, ...r) { if (!busy.has(img)) draw.call(this, img, ...r); };
    B.open(); B.phaseIndex = 1;                         // PHASE 1 ONLY, the longest word beside the figure
    for (let i = 0; i < 10; i++) {
        B.bossIndex = i; steps(2);
        await new Promise((r) => { setTimeout(r, 90); });
        g.render(); const him = pixels(110, 100, 125, 100);
        const open = B.isUnlocked; B.isUnlocked = () => false; g.render(); const none = pixels(110, 100, 125, 100); B.isUnlocked = open;
        let figure = 0, letters = 0;
        for (let k = 0; k < him.length; k += 4) {
            if (Math.abs(him[k] - none[k]) + Math.abs(him[k + 1] - none[k + 1]) + Math.abs(him[k + 2] - none[k + 2]) < 30) continue;
            figure++; if ((k / 4) % 125 > 48 && none[k] > 200 && none[k + 1] > 190) letters++;
        }
        if (figure < 400) empty.push(B.entry.kind);
        if (letters) covered.push(`${B.entry.kind} ${letters} px`);
    }
    image.decode = decode; context.drawImage = draw; B.leave();
    return { empty, covered };
});
check('Boss Practice shows every boss, also in Safari', !practice.empty.length, practice.empty.join(', '));
check('and none of them covers the settings', !practice.covered.length, practice.covered.join(', '));
// ---- after the last fight, and the card one can keep
const last = await page.evaluate(async () => {
    const { sprites } = await import('/src/sprites.js');
    const { input } = await import('/src/input.js');
    const g = window.__game, out = {};
    await sprites.load(['card_mecha_victory', 'card_doom_block11', 'ending']);
    const loop = window.requestAnimationFrame; window.requestAnimationFrame = () => 0;
    const look = () => {
        g.render(); const d = g.ctx.getImageData(0, 0, 256, 224).data; let red = 0, green = 0, words = 0;
        for (let y = 30; y < 180; y++) for (let x = 0; x < 256; x++) { red += d[(y * 256 + x) * 4]; green += d[(y * 256 + x) * 4 + 1]; }
        for (let y = 190; y < 212; y++) for (let x = 60; x < 196; x++) words += d[(y * 256 + x) * 4] > 120;
        return { red: +(red / green).toFixed(2), words };
    };
    g._startStage(22); g.transition = 0; g.transitionTarget = null;
    Object.assign(g, { _extraCards: ['card_mecha_victory'], _pendingFinale: 'gameComplete', _pendingStage: null, storyTimer: 0, scene: 'stageCard' });
    for (let i = 0; i < 60; i++) { g.tick(); input.pressed.clear(); }
    out.card = look();
    input.pressed.add('shoot'); g.tick(); input.pressed.clear();
    for (let i = 0; i < 8; i++) g.tick();
    out.fade = look();
    g._startStage(13); g.transition = 0; g.transitionTarget = null;
    Object.assign(g, { totalTime: 9000, storyTimer: 220, runId: 'x', scene: 'gameComplete' });
    g.tick(); g.render(); window.requestAnimationFrame = loop; loop(() => {});
    return out;
});
check('the last victory is no stage 4B, and it stays until the ending', last.card.words < 30 && last.fade.words < 30 && last.card.red > 1.5 && last.fade.red > 1.5, JSON.stringify(last));
{
    const b = await page.locator('#screen').boundingBox();
    const saved = page.waitForEvent('download', { timeout: 5000 }).then((d) => d.suggestedFilename(), () => '');
    await page.evaluate(() => { const g = window.__game; g.render(); });
    await page.mouse.click(b.x + b.width / 2, b.y + b.height * 219 / 224);
    await page.evaluate(() => { const g = window.__game; g.tick(); g.render(); });
    const name = await saved;
    check('the line about the share card can be tapped', /\.png$/.test(name), name || 'nothing saved');
}
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
process.exit(fails.length ? 1 : 0);
