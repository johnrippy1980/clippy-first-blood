// Encode the large paintings for the web.
//
// Masters are PNGs in sourceart/, laid out like assets/. This writes a WebP of
// the same pixel size next to where the game loads it from:
//   sourceart/bg/bg_jungle.png  ->  assets/bg/bg_jungle.webp
// The platform stages show reworked copies of the grounds, platforms and
// backdrops (assets/bg/stage, assets/bg/loop). tools/process-r729-stages.py makes
// those from the same masters: run it after repainting one of them.
//
// Small sprites are not here on purpose. Their alpha edge drives hit boxes and
// anchors, so they ship as untouched PNGs.
//
// Run:  node tools/encode-art.mjs          (only what changed)
//       node tools/encode-art.mjs --all    (everything)
// Needs cwebp: brew install webp
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const from = join(root, 'sourceart'), to = join(root, 'assets');
const all = process.argv.includes('--all');

// The title is the first thing anyone sees and is drawn without smoothing, so
// it gets a near-lossless setting. So do the cut-out figures and the logo, shown
// pixel for pixel. The rest are shown at a quarter of their size or less, where
// quality 90 is indistinguishable from the original.
const NEAR_LOSSLESS = /^scenes\/(?:scene_title|title_logo|title_logo_small|clippy_card_\w+|relic_\w+)\.png$/;

const masters = [];
(function walk(dir) {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory()) walk(join(dir, e.name));
        else if (e.name.endsWith('.png')) masters.push(relative(from, join(dir, e.name)));
    }
})(from);

let done = 0, before = 0, after = 0;
async function encode(file) {
    const src = join(from, file), out = join(to, file.replace(/\.png$/, '.webp'));
    if (all || !existsSync(out) || statSync(out).mtimeMs < statSync(src).mtimeMs) {
        mkdirSync(dirname(out), { recursive: true });
        const quality = NEAR_LOSSLESS.test(file.split('\\').join('/'))
            ? ['-near_lossless', '40'] : ['-q', '90', '-sharp_yuv'];
        await run('cwebp', ['-quiet', '-m', '6', ...quality, src, '-o', out]);
        done++;
    }
    before += statSync(src).size;
    after += statSync(out).size;
}
const queue = [...masters];
await Promise.all([0, 1].map(async () => { while (queue.length) await encode(queue.shift()); }));
console.log(`${done} encoded, ${masters.length - done} already current. ${(before / 1e6).toFixed(1)} MB of masters -> ${(after / 1e6).toFixed(1)} MB shipped.`);
