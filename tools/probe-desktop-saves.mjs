// Desktop saves must survive a restart.
//
// Launches the Electron wrapper twice on one throwaway profile: progress
// written in the first launch has to be there in the second. Also checks what
// the app protocol has to carry: modules, painted art, seekable music, and
// crypto.subtle for signed scores.
//
// Run: node tools/probe-desktop-saves.mjs   (the app window stays hidden)
import { _electron as electron } from 'playwright';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const profile = mkdtempSync(join(tmpdir(), 'cfb-desktop-probe-'));
const failures = [];
const check = (name, ok, detail = '') => {
    console.log(`${ok ? '  ok  ' : 'FAIL  '}${name}${detail ? `  (${detail})` : ''}`);
    if (!ok) failures.push(name);
};

async function launch(fn) {
    const app = await electron.launch({ args: [root, `--user-data-dir=${profile}`], timeout: 40000 });
    try {
        const page = await app.firstWindow();
        await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.hide()));
        const errors = [];
        page.on('pageerror', (e) => errors.push(e.message));
        await page.waitForFunction(() => window.__game && window.__game.scene !== 'boot', null, { timeout: 40000 });
        const result = await fn(page);
        await page.waitForTimeout(1200);   // let Chromium flush localStorage
        return { ...result, errors };
    } finally {
        await app.close();
    }
}

const first = await launch((page) => page.evaluate(async () => {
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
}));
const second = await launch((page) => page.evaluate(() => ({
    origin: location.origin,
    marker: localStorage.getItem('cfb_probe'),
})));
rmSync(profile, { recursive: true, force: true });

check('origin is the same on every launch', first.origin === second.origin, `${first.origin} then ${second.origin}`);
check('saved progress survives a restart', second.marker === 'progress', String(second.marker));
check('music loads and seeks', first.duration > 60 && Math.abs(first.seekedTo - 60) < 1, `${first.duration}s, seeked to ${first.seekedTo}`);
check('score signing is available', first.signing);
check('missing leaderboard fails softly', first.api === 404, `status ${first.api}`);
check('files outside the app are refused', first.outside === 403 || first.outside === 404, `status ${first.outside}`);
check('no page errors', !first.errors.length && !second.errors.length, [...first.errors, ...second.errors].join('; '));

console.log(failures.length ? `\n${failures.length} failed` : '\nDesktop saves OK');
process.exit(failures.length ? 1 : 0);
