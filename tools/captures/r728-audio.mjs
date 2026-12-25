// R728: sound starts when it should, stays off when told to, and survives a bad
// connection.
// @probe-timeout 90000
import { chromium } from 'playwright';

const browser = await chromium.launch();
const fails = [];
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) fails.push(name);
};
async function open(setup, opts = {}) {
    const ctx = await browser.newContext({ viewport: { width: 1024, height: 768 } });
    const page = await ctx.newPage();
    const errors = [], music = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('request', (r) => { if (/\/assets\/audio\//.test(r.url())) music.push(r.url().split('/').pop()); });
    await setup?.(page);
    await page.goto('http://localhost:8765/?art=lazy', { waitUntil: 'commit' });
    if (opts.untouched) return { ctx, page, errors, music };
    await page.waitForFunction(() => window.__game && window.__game.scene === 'title', null, { timeout: 30000 });
    return { ctx, page, errors, music };
}
const scene = (page) => page.evaluate(() => window.__game.scene);
async function play(page, stage) {
    await page.evaluate((n) => window.__game._startStage(n), stage);
    await page.waitForFunction(() => window.__game.scene === 'stageIntro', null, { timeout: 8000 });
    for (let i = 0; i < 80 && await scene(page) !== 'play'; i++) { await page.keyboard.press('Enter'); await page.waitForTimeout(100); }
}

{
    // Playwright's evaluate counts as a user gesture, so look at this page only
    // from the outside: its requests, and the title art as a sign of life.
    let art = 0;
    const { ctx, page, music } = await open((p) => p.on('requestfinished', (r) => { if (/\.(webp|png)/.test(r.url())) art++; }), { untouched: true });
    for (let i = 0; i < 100 && art < 120; i++) await page.waitForTimeout(200);
    await page.waitForTimeout(1500);
    check('no music is downloaded before the first press', art >= 120 && music.length === 0, `${art} pictures, music: ${music.join(', ') || 'none'}`);
    await page.keyboard.press('ArrowRight');                    // Shift alone does not count as a press for sound
    for (let i = 0; i < 25 && !music.length; i++) await page.waitForTimeout(200);
    check('and it is fetched on the first press', music.includes('dream.mp3'), music.join(', ') || 'none');
    await ctx.close();
}

{
    const { ctx, page, errors } = await open();
    await page.focus('#screen');
    await page.keyboard.press('Shift');                         // a real press that changes nothing on screen
    await page.waitForTimeout(700);
    const st = await page.evaluate(() => ({ ctx: window.__audio.ctx.state, playing: !!window.__audio._fileEl && !window.__audio._fileEl.paused }));
    check('the first press starts the title theme', st.ctx === 'running' && st.playing, JSON.stringify(st));

    await play(page, 1);
    const before = await page.evaluate(() => window.__audio.currentTrack);
    await page.locator('#screen').click({ position: { x: 300, y: 200 } });
    await page.waitForTimeout(200);
    const after = await page.evaluate(() => window.__audio.currentTrack);
    check('clicking the picture mid-stage keeps the stage music', before === 'jungle' && after === 'jungle', `${before} -> ${after}`);

    const off = await page.evaluate(async () => {
        const a = window.__audio;
        a.setMusicVolume(0);
        a.duck(0.02, 0.2, 0.05, 0.1);
        await new Promise((r) => setTimeout(r, 500));
        const silent = a.musicBus.gain.value;
        a.setMusicVolume(0.8);
        a.duck(0.02, 0.25, 0.3, 0.1);
        // Follow the level instead of trusting the clock: a busy machine runs late.
        const level = () => (a._duckGain ? a._duckGain.gain.value : a.musicBus.gain.value);
        let dipped = 1;
        for (let i = 0; i < 60 && dipped > 0.3; i++) { await new Promise((r) => setTimeout(r, 25)); dipped = Math.min(dipped, level()); }
        for (let i = 0; i < 80 && level() < 0.99; i++) await new Promise((r) => setTimeout(r, 50));
        return { silent, dipped, back: level() };
    });
    check('music turned off stays off through an explosion', off.silent === 0, `volume ${off.silent} afterwards`);
    check('ducking still dips and recovers', off.dipped < 0.4 && off.back > 0.95, `${off.dipped.toFixed(2)} then ${off.back.toFixed(2)}`);

    await page.keyboard.press('m');
    await page.waitForTimeout(150);
    await page.reload({ waitUntil: 'commit' });
    await page.waitForFunction(() => window.__game && window.__game.scene === 'title', null, { timeout: 30000 });
    await page.waitForTimeout(200);
    const muted = await page.evaluate(() => ({ muted: window.__audio.muted, master: window.__audio.master.gain.value, label: document.getElementById('sound-button').textContent }));
    check('mute is remembered after a reload', muted.muted && muted.master === 0 && /off/i.test(muted.label), JSON.stringify(muted));
    check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
    await ctx.close();
}

{
    // The stage track fails once; the boss track takes two seconds to arrive.
    let tries = 0;
    const { ctx, page } = await open((p) => p.route('**/assets/audio/**', async (route) => {
        const file = route.request().url();
        if (file.includes('revenge') && ++tries === 1) return route.abort();
        if (file.includes('gears')) await new Promise((r) => setTimeout(r, 2000));
        return route.continue();
    }));
    await page.focus('#screen');
    await page.keyboard.press('Shift');
    await play(page, 1);
    let ok = false;
    for (let i = 0; i < 50 && !ok; i++) { await page.waitForTimeout(100); ok = await page.evaluate(() => !!window.__audio._fileEl && !window.__audio._fileEl.error && !window.__audio._fileEl.paused && window.__audio._fileEl.currentTime > 0); }
    check('a failed music download is tried again', ok, `${tries} requests`);
    const hold = await page.evaluate(async () => {
        const a = window.__audio, old = a._fileEl;
        a.playTrack('gears');
        await new Promise((r) => setTimeout(r, 1200));
        const waiting = !old.paused;
        for (let i = 0; i < 60 && !a._bufSrc; i++) await new Promise((r) => setTimeout(r, 100));
        await new Promise((r) => setTimeout(r, 800));
        return { waiting, started: !!a._bufSrc, oldStopped: old.paused };
    });
    check('the old track plays on until the boss theme is ready', hold.waiting && hold.started && hold.oldStopped, JSON.stringify(hold));
    await ctx.close();
}

// Music that cannot be fetched at all: a few tries, not sixty a second. The title
// and the ending ask for their track on every tick, and the ending's is a gapless
// one, which loads another way.
await Promise.all([['title', 'the title theme'], ['gameComplete', 'the ending theme']].map(async ([track, what]) => {
    let tries = 0, down = true;
    const { ctx, page } = await open((p) => p.route('**/assets/audio/**', async (route) => {
        tries++;
        if (down) return route.abort();
        await new Promise((r) => setTimeout(r, 600));           // takes a moment to arrive
        return route.continue().catch(() => {});
    }));
    await page.focus('#screen');
    await page.keyboard.press('Shift');
    await page.evaluate((t) => {
        window.__game.isShellModalOpen = () => true;            // the loop rests; this asks instead of it
        setInterval(() => window.__audio.playTrack(t), 16);
    }, track);
    await page.waitForTimeout(6000);
    check(`${what} is not asked for on every tick while it will not load`, tries >= 1 && tries <= 8, `${tries} requests in 6s`);
    await page.waitForTimeout(6000);                             // its own retries are used up by now
    down = false;
    const before = tries;
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    const back = await page.waitForFunction(() => { const a = window.__audio, el = a._fileEl; return !!a._bufSrc || (el && !el.error && !el.paused && el.currentTime > 0); }, null, { timeout: 12000 }).then(() => true, () => false);
    check(`${what} plays once the connection is back`, back && tries - before <= 3, `${tries - before} requests to get it`);
    await ctx.close();
}));

{
    const { ctx, page, errors } = await open((p) => p.addInitScript(() => { for (const k of ['AudioContext', 'webkitAudioContext']) Object.defineProperty(window, k, { value: undefined }); })).catch(() => ({}));
    const alive = page && await page.evaluate(async () => { const t = window.__game.bootTimer; await new Promise((r) => setTimeout(r, 400)); return window.__game.bootTimer > t + 5; });
    check('a browser without Web Audio still runs the game', !!alive && !errors.length, errors?.[0] || (alive ? 'running' : 'stopped'));
    await ctx?.close();
}
await browser.close();
process.exit(fails.length ? 1 : 0);
