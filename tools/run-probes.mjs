// Run the regression probes: every tools/captures/r<number>*.mjs and every
// tools/probe-*.mjs. Each is its own program that exits 0 on pass.
//
//   npm run test:probes                    all of them
//   npm run test:probes -- r728            only names containing "r728"
//   npm run test:probes -- --jobs 2        fewer at a time (default: half the cores)
//
// Several run at once, longest first. Many measure real time, so a busy machine
// can fail one that is fine: whatever fails is run again alone, and only a second
// failure counts.
import { spawn } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ensureServer } from './serve.mjs';

const tools = dirname(fileURLToPath(import.meta.url));
const root = resolve(tools, '..');
const quiet = pathToFileURL(join(tools, 'quiet-browser.mjs')).href;
const args = process.argv.slice(2);
const at = args.indexOf('--jobs');
const jobs = Math.max(1, at >= 0 ? Number(args.splice(at, 2)[1]) || 1 : Math.floor(availableParallelism() / 2));

// Opens the desktop app, so it has its own command: npm run test:desktop
const APART = new Set(['probe-desktop-saves.mjs']);
const found = [
    ...(await readdir(join(tools, 'captures'))).filter((f) => /^r\d+.*\.mjs$/.test(f)).map((f) => join(tools, 'captures', f)),
    ...(await readdir(tools)).filter((f) => /^probe-.*\.mjs$/.test(f) && !APART.has(f)).map((f) => join(tools, f)),
].filter((f) => !args.length || args.some((a) => f.includes(a)));

// Default per-probe limit. Long playthroughs declare their own with a
// `// @probe-timeout <ms>` line; the limit is stretched while others run.
const DEFAULT_LIMIT = 30000;
const probes = await Promise.all(found.sort().map(async (file) => {
    const own = (await readFile(file, 'utf8')).match(/@probe-timeout\s+(\d+)/);
    return { file, limit: Math.max(DEFAULT_LIMIT, own ? Number(own[1]) : 0) };
}));

function run({ file, limit }, stretch) {
    return new Promise((done) => {
        const started = Date.now();
        const p = spawn(process.execPath, ['--import', quiet, file], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
        let out = '';
        const keep = (d) => { out = (out + d).slice(-4000); };
        p.stdout.on('data', keep);
        p.stderr.on('data', keep);
        const timer = setTimeout(() => { out += `\n[stopped after ${Math.round(limit * stretch / 1000)}s]`; p.kill('SIGKILL'); }, limit * stretch);
        p.on('close', (code) => { clearTimeout(timer); done({ file, limit, ok: code === 0, code, out, ms: Date.now() - started }); });
    });
}

if (!probes.length) { console.error(`No probe matches ${args.join(' ')}`); process.exit(1); }
const stop = await ensureServer();
const t0 = Date.now();
const queue = [...probes].sort((a, b) => b.limit - a.limit);
const again = [];
console.log(`${probes.length} probes, ${jobs} at a time`);
await Promise.all(Array.from({ length: jobs }, async () => {
    while (queue.length) {
        const r = await run(queue.shift(), jobs > 1 ? 2 : 1);
        process.stdout.write(r.ok ? '.' : 'r');
        if (!r.ok) again.push(r);
    }
}));
const failed = [], flaky = [];
for (const r of again) {
    const second = await run(r, 1);
    process.stdout.write(second.ok ? '.' : 'F');
    (second.ok ? flaky : failed).push(second);
}
stop();
const name = (r) => relative(tools, r.file);
console.log(`\n\n${probes.length - failed.length} passed, ${failed.length} failed in ${Math.round((Date.now() - t0) / 1000)}s`);
if (flaky.length) console.log(`Passed only when run alone: ${flaky.map(name).join(', ')}`);
for (const r of failed) console.log(`\n=== ${name(r)} (exit ${r.code})\n${r.out.trim().slice(-1200)}`);
process.exit(failed.length ? 1 : 0);
