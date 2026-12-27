// Desktop saves must survive a restart, and the app has to reach stage 1.
//
// Launches the Electron wrapper twice on one throwaway profile: progress made
// in the first launch has to be there in the second. Also checks what the app
// protocol has to carry (modules, painted art, seekable music, crypto.subtle
// for signed scores) and that a second copy hands over to the first.
//
// Run: node tools/probe-desktop-saves.mjs [packed app [older packed app]]   (the window stays hidden)
//   without an argument: the app from source
//   dist/mac-arm64/Clippy First Blood.app/Contents/MacOS/Clippy First Blood
//   dist/win-unpacked/Clippy First Blood.exe
//   with an older one as well, that one is played first: saves must survive the update
import { _electron as electron } from 'playwright';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const [packed, older] = process.argv.slice(2, 4).map((p) => resolve(p));
for (const p of [packed, older]) if (p && !existsSync(p)) { console.error(`no such file: ${p}`); process.exit(1); }
const profile = mkdtempSync(join(tmpdir(), 'cfb-desktop-probe-'));
process.on('exit', () => {
    try { rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); } catch { /* Windows can hold on to a file */ }
});
const appArgs = [...(packed ? [] : [root]), `--user-data-dir=${profile}`];
console.log(packed ? `packed app: ${packed}${older ? `\nupdated from: ${older}` : ''}` : 'app from source');
const failures = [];
const check = (name, ok, detail = '') => {
    console.log(`${ok ? '  ok  ' : 'FAIL  '}${name}${detail ? `  (${detail})` : ''}`);
    if (!ok) failures.push(name);
};

const started = Date.now();
async function launch(fn, exe = packed) {
    const app = await electron.launch({ args: appArgs, timeout: 40000, ...(exe && { executablePath: exe }) });
    try {
        const page = await app.firstWindow();
        await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.hide()));
        const errors = [];
        page.on('pageerror', (e) => errors.push(e.message));
        // The leaderboard is meant to be missing, and so is the file outside the
        // app that is asked for below. Any other one is an error.
        page.on('console', (m) => {
            if (m.type() === 'error' && !/\/api\/|\/etc\/hosts$/.test(m.location().url)) errors.push(`${m.text()} ${m.location().url}`);
        });
        await page.waitForFunction(() => window.__game && window.__game.scene !== 'boot', null, { timeout: 40000 });
        const result = await fn(page, app);
        await page.waitForTimeout(1200);   // let Chromium flush localStorage
        return { ...result, errors };
    } finally {
        await app.close();
    }
}

// From the title into the first stage with real key presses, like a new player.
async function playStageOne(page) {
    const at = () => page.evaluate(() => ({ scene: window.__game.scene, stage: window.__game.currentStage, x: window.__game.player?.x }));
    const until = Date.now() + 40000;
    let now = await at();
    while (now.scene !== 'play' && Date.now() < until) {
        await page.keyboard.press('x');
        await page.waitForTimeout(200);
        now = await at();
    }
    await page.keyboard.down('ArrowRight');
    await page.waitForFunction((x) => window.__game.player.x > x + 40, now.x, { timeout: 20000 }).catch(() => {});
    await page.keyboard.up('ArrowRight');
    return { from: now, to: await at() };
}

// Start the app again while it runs: that copy has to quit and bring this one forward.
async function startSecondCopy(app, exe) {
    await app.evaluate(({ BrowserWindow }) => {
        const [win] = BrowserWindow.getAllWindows();
        win.show = () => { globalThis.broughtForward = true; };   // noted, not shown
        win.focus = () => {};
    });
    const child = spawn(exe || createRequire(import.meta.url)('electron'), appArgs, { stdio: 'ignore' });
    const quit = await new Promise((res) => {
        const late = setTimeout(() => { child.kill(); res(false); }, 20000);
        child.on('exit', () => { clearTimeout(late); res(true); });
    });
    return { quit, forward: await app.evaluate(() => globalThis.broughtForward === true) };
}

const plays = () => window.__achievements.stats.life.stagePlays[1] || 0;
const firstApp = older || packed;
const first = await launch(async (page, app) => ({
    ...await carriesEverything(page),
    stage: await playStageOne(page),
    plays: await page.evaluate(plays),
    copy: await startSecondCopy(app, firstApp),
    // The profile folder is named after the app: a new name would lose every save.
    name: await app.evaluate(({ app: a }) => a.getName()),
}), firstApp);
const second = await launch(async (page) => ({
    ...await page.evaluate(() => ({ origin: location.origin, marker: localStorage.getItem('cfb_probe') })),
    plays: await page.evaluate(plays),
}));

function carriesEverything(page) { return page.evaluate(async () => {
    localStorage.setItem('cfb_probe', 'progress');
    const digest = await crypto.subtle.digest('SHA-256', new Uint8Array([1]));
    const audio = new Audio('assets/audio/dream.mp3');
    audio.muted = true;
    await new Promise((res, rej) => {
        audio.oncanplay = res;
        audio.onerror = () => rej(new Error('music failed to load'));
        audio.load();
    });
    audio.currentTime = 60;
    await new Promise((res) => { audio.onseeked = res; setTimeout(res, 4000); });
    return {
        origin: location.origin,
        signing: digest.byteLength === 32,
        duration: audio.duration,
        seekedTo: audio.currentTime,
        api: (await fetch('/api/runs').catch(() => ({ status: 0 }))).status,
        outside: (await fetch('/%2e%2e/%2e%2e/etc/hosts').catch(() => ({ status: 0 }))).status,
    };
}); }

check('origin is the same on every launch', first.origin === second.origin, `${first.origin} then ${second.origin}`);
check('saved progress survives a restart', second.marker === 'progress', String(second.marker));
check('and so does the record of the stage played', first.plays === 1 && second.plays === 1, `${first.plays} then ${second.plays}`);
check('the saves folder keeps its name', first.name === 'clippy-first-blood', first.name);
check('stage 1 starts and plays', first.stage.from.scene === 'play' && first.stage.from.stage === 1 && first.stage.to.x > first.stage.from.x + 40,
    `${JSON.stringify(first.stage.from)} -> ${JSON.stringify(first.stage.to)}`);
check('a second copy quits and brings the first forward', first.copy.quit && first.copy.forward, JSON.stringify(first.copy));
check('music loads and seeks', first.duration > 60 && Math.abs(first.seekedTo - 60) < 1, `${first.duration}s, seeked to ${first.seekedTo}`);
check('score signing is available', first.signing);
check('missing leaderboard fails softly', first.api === 404, `status ${first.api}`);
check('files outside the app are refused', first.outside === 403 || first.outside === 404, `status ${first.outside}`);
check('no page errors', !first.errors.length && !second.errors.length, [...first.errors, ...second.errors].join('; '));

console.log(`${((Date.now() - started) / 1000).toFixed(1)}s`);
console.log(failures.length ? `\n${failures.length} failed` : '\nDesktop saves OK');
process.exit(failures.length ? 1 : 0);
