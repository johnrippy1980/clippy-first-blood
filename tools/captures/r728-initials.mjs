// R728: scores were posted as AAA without ever asking, nothing on the result
// screens said whether a post worked, one stray press in the pause menu threw a
// run away, and the gallery showed pictures still loading as locked.
// Talks to a stand-in board: nothing leaves this machine.
// @probe-timeout 90000
import { chromium } from 'playwright';

const fails = [];
const check = (what, ok, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}${info ? ' — ' + info : ''}`); if (!ok) fails.push(what); };
const browser = await chromium.launch();
const errors = [];

async function open({ status = 200, store = {} } = {}) {
    const page = await (await browser.newContext({ viewport: { width: 900, height: 800 } })).newPage();
    const posts = [], answer = { status };
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript((s) => { for (const [k, v] of Object.entries(s)) if (localStorage.getItem(k) == null) localStorage.setItem(k, v); }, store);
    await page.route('**/api/runs**', (route) => {
        if (route.request().method() !== 'POST') return route.fulfill({ json: { entries: [] } });
        posts.push(route.request().postDataJSON());
        return answer.status === 200 ? route.fulfill({ json: { ok: true, verified: true, rank: 2, total: 9 } }) : route.fulfill({ status: answer.status, json: {} });
    });
    await page.goto('http://localhost:8765/?art=lazy', { waitUntil: 'commit' });
    await page.waitForFunction(() => window.__game?.assetsReady, null, { timeout: 40000 });
    return { page, posts, answer };
}
// A real Endless death, from the fourth wave.
const die = (page) => page.evaluate(() => {
    const g = window.__game;
    g._startStage(1); g.endlessMode = true; g._runDifficulty = null; g._endlessSubmitted = false;
    g._endless = { ...(g._endless || {}), cleared: 4, wave: 4, trail: [1, 2, 3, 4].map((w) => ({ key: 'wave' + w, frame: w * 900 })) };
    g.totalTime = 4000; g.transition = 0; g.transitionTarget = null; g.storyTimer = 0; g.gameOverIndex = 0; g.scene = 'gameOver';
});
const state = (page) => page.evaluate(() => { const g = window.__game; return { scene: g.scene, ask: !!g._namePrompt, name: window.__leaderboard.name, toasts: (g._unlockToasts || []).map((t) => t.title), at: g._lbNameCursor }; });
const asked = (page) => page.waitForFunction(() => window.__game._namePrompt?.age >= 45, null, { timeout: 15000 }).then(() => true, () => false);
const tap = async (page, key) => { await page.keyboard.press(key, { delay: 70 }); await page.waitForTimeout(120); };

// --- a new player
{
    const { page, posts } = await open();
    await die(page);
    check('a first ranked run asks for initials', await asked(page), JSON.stringify(await state(page)));
    check('the run was already posted', posts.length === 1 && posts[0].name === 'AAA', posts.map((p) => p.name).join());
    await page.screenshot({ path: process.env.SHOT || '/tmp/r728-initials.png' });
    await tap(page, 'ArrowUp'); await tap(page, 'Enter'); await tap(page, 'ArrowUp'); await tap(page, 'ArrowUp'); await tap(page, 'Enter');
    check('the screen behind does not react', (await state(page)).scene === 'gameOver');
    await tap(page, 'ArrowDown'); await tap(page, 'Enter');
    await page.waitForTimeout(400);
    const s = await state(page);
    check('the initials are saved', s.name === 'BC' && !s.ask, JSON.stringify(s));
    check('and put on the same run', posts.length === 2 && posts[1].name === 'BC' && posts[1].runId === posts[0].runId && posts[1].hash === posts[0].hash, posts.map((p) => p.name).join());
    check('the results play out once it is answered', await page.waitForFunction(() => window.__game.scene === 'gameOver' && window.__game.storyTimer > 100, null, { timeout: 15000 }).then(() => true, () => false));
    check('the result screen shows its notices', s.toasts.length > 0 && await page.evaluate(async () => { const t = window.__game._unlockToasts[0], a = t.age; await new Promise((r) => setTimeout(r, 200)); return t.age > a; }), s.toasts.join());
    await die(page); await page.waitForTimeout(1200);
    check('later runs do not ask again', !(await state(page)).ask && posts.at(-1).name === 'BC');
    await page.context().close();
}
// --- a thumb still hammering the jump key when the question comes up
{
    const { page, posts } = await open();
    await die(page); await asked(page);
    for (let i = 0; i < 5; i++) await tap(page, ' ');
    const s = await state(page);
    check('mashing jump signs nothing', s.ask && s.name === null && s.scene === 'gameOver' && posts.length === 1, JSON.stringify(s));
    await page.context().close();
}
// --- skipping, and names from older versions
{
    const { page, posts } = await open({ store: { clippy_lb_name: 'AAA' } });
    await die(page);
    check('AAA saved by an older version still asks', await asked(page));
    await tap(page, 'Escape'); await die(page); await page.waitForTimeout(1200);
    check('skipping keeps AAA and is remembered', !(await state(page)).ask && posts.length === 2);
    await page.context().close();
}
{
    const { page } = await open({ store: { clippy_lb_name: 'JED' } });
    await die(page); await page.waitForTimeout(1200);
    check('a player with a name is not asked', !(await state(page)).ask);
    await page.context().close();
}
// --- a keyboard has letters on it. P must not leave, M must not mute, X must not fire.
for (const [keys, want] of [['PAM', 'PAM'], ['MX', 'MX'], ['AB<C', 'AC'], ['TOMMY', 'TOM'], ['R2D', 'R2D']]) {
    const { page, posts } = await open();
    await die(page); await asked(page);
    for (const k of keys) await tap(page, k === '<' ? 'Backspace' : k.toLowerCase());
    const shown = await page.evaluate(() => window.__game._lbInitials.join('').trim());
    await tap(page, 'Enter'); await page.waitForTimeout(300);
    const s = await state(page);
    const muted = await page.evaluate(() => window.__audio.muted);
    check(`typing ${keys.replace('<', '(Backspace)')} signs as ${want}`, shown === want && s.name === want && !s.ask && !muted && posts.at(-1).name === want && posts.length === 2, `${shown}, saved ${s.name}, ${muted ? 'MUTED' : 'sound on'}, posted ${posts.map((p) => p.name).join()}`);
    if (want === 'PAM') {
        await tap(page, 'm');
        check('afterwards M mutes again', await page.evaluate(() => window.__audio.muted));
    }
    await page.context().close();
}
// --- with a controller, START goes on and B skips
for (const [how, buttons, want] of [['START', [12, 9, 9, 9], 'BAA'], ['B', [1], 'AAA']]) {
    const { page, posts } = await open();
    await page.evaluate(() => {
        window.__pad = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
        const pad = { id: 'Xbox', index: 0, connected: true, mapping: 'standard', buttons: window.__pad, axes: [0, 0, 0, 0] };
        navigator.getGamepads = () => [pad];
    });
    const push = async (i) => { for (const on of [true, false]) { await page.evaluate(([b, v]) => { window.__pad[b].pressed = v; }, [i, on]); await page.waitForTimeout(100); } };
    await push(13); await die(page); await asked(page);
    for (const b of buttons) await push(b);
    await page.waitForTimeout(300);
    const s = await state(page);
    check(`controller: ${how} ${how === 'B' ? 'skips' : 'moves on and saves'}`, s.name === want && !s.ask && s.scene === 'gameOver', `${JSON.stringify(s)}, posted ${posts.map((p) => p.name).join()}`);
    await page.context().close();
}
// --- the first post fails, the signed one works: the old copy must not come back
{
    const { page, posts, answer } = await open({ status: 500 });
    await die(page); await asked(page);
    answer.status = 200;
    for (const k of ['b', 'b', 'b', 'Enter']) await tap(page, k);
    await page.waitForTimeout(400);
    const left = await page.evaluate(() => localStorage.getItem('clippy_lb_pending'));
    await page.reload({ waitUntil: 'commit' });
    await page.waitForFunction(() => window.__game?.assetsReady, null, { timeout: 40000 }); await page.waitForTimeout(600);
    check('a signed score does not turn back into AAA', !left && posts.map((p) => p.name).join() === 'AAA,BBB', `posted ${posts.map((p) => p.name).join()}, waiting: ${left || 'nothing'}`);
    await page.context().close();
}
// --- the board is down, or missing (the desktop app)
{
    const { page } = await open({ status: 503 });
    await die(page);
    const ask = await asked(page), s = await state(page);
    check('a failed post says so', s.toasts.includes('SCORE NOT SENT YET'), s.toasts.join());
    await tap(page, 'ArrowUp'); await tap(page, 'Enter'); await tap(page, 'Enter'); await tap(page, 'Enter'); await page.waitForTimeout(400);
    const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('clippy_lb_pending') || '[]').map((b) => b.name));
    check('the run waits once, under the chosen name', ask && kept.join() === 'BAA', kept.join());
    await page.context().close();
}
{
    const { page } = await open({ status: 404 });
    await die(page); await page.waitForTimeout(1200);
    const s = await state(page);
    check('no board, no question', !s.ask && !s.toasts.length, JSON.stringify(s));

    // --- pause menu, on the same page
    const menu = await page.evaluate(async () => {
        const { input } = await import('/src/input.js');
        const g = window.__game, out = {};
        g.endlessMode = false; g._startStage(1); g.transition = 0; g.transitionTarget = null; g.scene = 'play';
        g.isShellModalOpen = () => true;           // hold the loop; the test steps the menu itself
        const press = (a) => { input.pressed.clear(); input.pressed.add(a); g._tickPause(); input.pressed.clear(); };
        g._enterPauseFrom('play');
        g.pauseIndex = g._pauseOptions().indexOf('QUIT TO TITLE');
        press('shoot'); out.first = [g.scene, g._pauseArmed].join();
        press('up'); press('down'); out.moved = g._pauseArmed;
        press('shoot'); press('shoot'); out.second = [g.scene, g.transitionTarget?.scene || g.transitionTarget || ''].join();
        g.isShellModalOpen = () => false;
        return out;
    }).catch((e) => ({ error: e.message }));
    check('QUIT TO TITLE asks first', menu.first === 'pause,QUIT TO TITLE', JSON.stringify(menu));
    check('moving away takes the question back', menu.moved === null);
    check('a second press quits', /title/.test(menu.second || ''), menu.second);

    // --- gallery
    const gallery = await page.evaluate(async () => {
        const { sprites } = await import('/src/sprites.js');
        const g = window.__game;
        g.transition = 0; g.transitionTarget = null; g._menuReturnScene = 'mainMenu'; g.scene = 'gallery'; g.galleryTab = 'scenes'; g._galleryViewing = false;
        const open = g._galleryEntries().filter((e) => e.unlock).length;
        await new Promise((r) => setTimeout(r, 2500));
        return { open, loaded: g._galleryEntries().filter((e) => e.unlock && sprites.images.loaded(e.key)).length };
    });
    check('unlocked gallery pictures arrive by themselves', gallery.open > 0 && gallery.loaded === gallery.open, JSON.stringify(gallery));
    await page.context().close();
}
check('no page errors', !errors.length, errors.slice(0, 2).join(' | '));
await browser.close();
process.exit(fails.length ? 1 : 0);
