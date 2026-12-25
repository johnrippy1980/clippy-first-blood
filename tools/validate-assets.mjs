// Asset check, run first by `npm test` because it is fast and needs no browser.
//
// Loads the real manifests and stage lists instead of parsing their source, so
// every picture counts, wherever its manifest lives. Fails if:
//   - a picture or music track the game knows about is not on disk, including a
//     difference in letter case (macOS forgives that, the web server does not)
//   - a stage list in src/art.js names a picture that does not exist
//   - a painting in sourceart/ has not been encoded for the web
//   - index.html's module list no longer matches src/
//   - the on-screen release stamp fell behind git history
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { preloadsCurrent } from './module-preloads.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');
const load = (file) => import(pathToFileURL(resolve(root, file)));
const problems = [];

// Every file under a folder, spelled exactly as it is on disk.
function listing(dir, prefix = dir) {
    return readdirSync(resolve(root, dir), { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? listing(`${dir}/${e.name}`, `${prefix}/${e.name}`) : [`${prefix}/${e.name}`]);
}
const onDisk = new Set(listing('assets'));
const need = (path, who) => {
    if (onDisk.has(path)) return;
    const near = [...onDisk].find((f) => f.toLowerCase() === path.toLowerCase());
    problems.push(`${who} -> ${path}${near ? `  (on disk as ${near}: letter case differs)` : '  (missing)'}`);
};

// Pictures.
const { sprites } = await load('src/sprites.js');
const art = await load('src/art.js');
art.registerArt();
for (const name of sprites.names) need(sprites._files.get(name), `picture '${name}'`);

// Stage lists.
const known = new Set(sprites.names);
const { STAGES } = await load('src/constants.js');
const lists = { title: art.TITLE_ART, story: art.STORY_ART, ending: art.ENDING_ART };
for (let n = 1; n < STAGES.length; n++) {
    lists[`stage ${n}`] = art.stageArt(n, { coop: true });
    lists[`after stage ${n}`] = art.aheadArt(n);
}
for (const [who, names] of Object.entries(lists)) {
    if (!names.length && !who.startsWith('after')) problems.push(`the ${who} art list is empty`);
    for (const n of names) if (!known.has(n)) problems.push(`the ${who} art list names '${n}', which is in no manifest`);
}

// Music: FILE_TRACKS in src/audio.js. That module needs a browser, so read it.
const tracks = readFileSync(resolve(root, 'src/audio.js'), 'utf8').match(/const FILE_TRACKS\s*=\s*\{([\s\S]+?)\}/)?.[1] || '';
let trackCount = 0;
for (const m of tracks.matchAll(/^\s*(?:'([^']+)'|(\w+))\s*:\s*'([^']+)'/gm)) {
    trackCount++;
    need(m[3], `track '${m[1] || m[2]}'`);
}
if (!trackCount) problems.push('found no FILE_TRACKS in src/audio.js');

// Paintings: each master needs its encoded copy.
if (existsSync(resolve(root, 'sourceart'))) {
    for (const f of listing('sourceart', 'assets')) {
        if (f.endsWith('.png') && !onDisk.has(f.replace(/\.png$/, '.webp'))) problems.push(`${f.replace('assets', 'sourceart')} is not encoded: run npm run art:encode`);
    }
}
if (!preloadsCurrent()) problems.push('index.html module list is out of date: run npm run preloads');

if (problems.length) {
    console.error(`❌ ${problems.length} asset problem${problems.length === 1 ? '' : 's'}:`);
    for (const p of problems.slice(0, 40)) console.error(`  ${p}`);
    process.exit(1);
}
console.log(`Checked ${sprites.names.length} pictures, ${trackCount} tracks and ${Object.keys(lists).length} art lists.`);

// Scripts that point at files nobody has. Not a failure, but worth seeing.
const scripts = Object.values(JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')).scripts).join(' ');
const absent = [...new Set(scripts.match(/tools\/[\w/.-]+\.mjs/g))].filter((f) => !existsSync(resolve(root, f)));
if (absent.length) console.warn(`⚠️  ${absent.length} test files named in package.json do not exist, e.g. ${absent[0]}`);

// R664: release-stamp drift check. The on-screen stamp (src/version.js
// RELEASE) must not fall behind the newest R-tag in git history — the old
// hardcoded stamp in game.js drifted R477 -> R658 unnoticed. RELEASE may be
// AHEAD of git (the release commit itself isn't committed while tests run).
try {
    const { execSync } = await import('node:child_process');
    const versionSrc = readFileSync(resolve(root, 'src/version.js'), 'utf8');
    const stamped = versionSrc.match(/RELEASE\s*=\s*'R(\d+)'/)?.[1];
    const log = execSync('git log --oneline -100', { cwd: root, encoding: 'utf8' });
    // R687: take the MAX R-number in the window, not the first match. The
    // newest commit can legitimately mention an older release ("revert
    // R650 tweak") — first-match would compare against that stale number
    // and let real stamp drift slide by.
    const rNums = [...log.matchAll(/\bR(\d{3,})\b/g)].map(m => Number(m[1]));
    const latest = rNums.length ? String(Math.max(...rNums)) : undefined;
    if (stamped && latest && Number(stamped) < Number(latest)) {
        console.error(`\n❌ Release stamp drift: src/version.js says R${stamped} but git history is at R${latest}. Bump RELEASE in the release commit.`);
        process.exit(1);
    }
    console.log(`✅ Release stamp R${stamped} is current (git: R${latest}).`);
} catch (e) {
    console.warn(`⚠️  Release-stamp check skipped: ${e.message}`);
}

console.log('✅ All assets accounted for.');
