// Asset check, run first by `npm test` because it is fast and needs no browser.
//
// Loads the real manifests and stage lists instead of parsing their source, so
// every picture counts, wherever its manifest lives. Fails if:
//   - a picture or music track the game knows about is not on disk, including a
//     difference in letter case (macOS forgives that, the web server does not)
//   - a music track has no level in src/music_levels.js
//   - a stage list in src/art.js names a picture that does not exist, or lacks the
//     painting its intro opens on
//   - a painting in sourceart/ has not been encoded for the web
//   - index.html's module list no longer matches src/
//   - the on-screen release stamp fell behind git history
//   - a picture changed since the last release but kept its address (see src/version.js)
//   - a file the last release still asks for is gone (see there, too)
//
// It also counts the files in assets/ that nothing in the game names any more. That is
// only a warning; `node tools/validate-assets.mjs --unused` lists them.
import { readFileSync, existsSync, readdirSync, statSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { preloadsCurrent } from './module-preloads.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');
const load = (file) => import(pathToFileURL(resolve(root, file)));
const problems = [];

// Every file under a folder, spelled exactly as it is on disk.
function listing(dir, prefix = dir, tree = root) {
    return readdirSync(resolve(tree, dir), { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? listing(`${dir}/${e.name}`, `${prefix}/${e.name}`, tree) : [`${prefix}/${e.name}`]);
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
const fileOf = (name) => sprites._files.get(name).split('?')[0];
for (const name of sprites.names) need(fileOf(name), `picture '${name}'`);

// Stage lists.
const known = new Set(sprites.names);
const { STAGES } = await load('src/constants.js');
const lists = { title: [...art.TITLE_ART, ...art.LOGO_ART], story: art.STORY_ART, ending: art.ENDING_ART, achievements: Object.values(art.ACHIEVEMENT_ART) };
for (let n = 1; n < STAGES.length; n++) {
    lists[`stage ${n}`] = art.stageArt(n, { coop: true });
    lists[`after stage ${n}`] = art.aheadArt(n);
    const intro = STAGES[n].introBgKey;
    if (intro && !lists[`stage ${n}`].includes(intro)) problems.push(`stage ${n} opens on '${intro}', which is not on its art list`);
}
for (const [who, names] of Object.entries(lists)) {
    if (!names.length && !who.startsWith('after')) problems.push(`the ${who} art list is empty`);
    for (const n of names) if (!known.has(n)) problems.push(`the ${who} art list names '${n}', which is in no manifest`);
}

// Music: FILE_TRACKS in src/audio.js. That module needs a browser, so read it.
const { MASTER_LUFS } = await load('src/music_levels.js');
const tracks = readFileSync(resolve(root, 'src/audio.js'), 'utf8').match(/const FILE_TRACKS\s*=\s*\{([\s\S]+?)\}/)?.[1] || '';
let trackCount = 0;
for (const m of tracks.matchAll(/^\s*(?:'([^']+)'|(\w+))\s*:\s*'([^']+)'/gm)) {
    trackCount++;
    need(m[3], `track '${m[1] || m[2]}'`);
    if (!(m[3].split('/').pop().replace('.mp3', '') in MASTER_LUFS)) problems.push(`${m[3]} has no level in src/music_levels.js: run node tools/music-levels.mjs`);
}
if (!trackCount) problems.push('found no FILE_TRACKS in src/audio.js');

// Recorded effects: what lies in the packages, what the game knows about them, and what it
// plays as long as they have not arrived.
const { HOW, INSTEAD, WEAK, PACKAGE } = await load('src/recorded.js');
const recipes = JSON.parse(readFileSync(resolve(root, 'tools/sounds.json'), 'utf8'));
const computed = new Set([...readFileSync(resolve(root, 'src/audio.js'), 'utf8').matchAll(/^\s+case\s+'(\w+)'/gm)].map((m) => m[1]));
const recorded = new Set();
for (const bank of new Set([...Object.values(recipes).map((r) => r.bank), ...Object.values(PACKAGE)])) {
    const file = `assets/sfx/${bank}.bank`;
    need(file, 'the recorded effects');
    if (!existsSync(resolve(root, file))) continue;
    const data = readFileSync(resolve(root, file)), head = 4 + data.readUInt32LE(0);
    for (const [name, takes] of Object.entries(JSON.parse(data.subarray(4, head)))) {
        recorded.add(name);
        if (recipes[name]?.bank !== bank || recipes[name].takes.length !== takes.length) problems.push(`${file} and tools/sounds.json disagree about '${name}': run python3 tools/make-sounds.py`);
        if (takes.some(([at, bytes]) => head + at + bytes > data.length)) problems.push(`${file} is cut off at '${name}'`);
        if (!computed.has(name) && !(name in INSTEAD)) problems.push(`the recorded effect '${name}' has no substitute in INSTEAD (src/recorded.js)`);
    }
}
for (const name of Object.keys(recipes)) if (!recorded.has(name)) problems.push(`tools/sounds.json has '${name}', which is in no package: run python3 tools/make-sounds.py`);
for (const [name, how] of Object.entries(HOW)) {
    for (const other of [how.like || name, how.first, how.after?.[0]]) if (other && !recorded.has(other)) problems.push(`HOW.${name} (src/recorded.js) names '${other}', which is not recorded`);
    if (how.loop && how.loop !== recipes[how.like || name]?.loop) problems.push(`HOW.${name}: the loop is ${recipes[how.like || name]?.loop} s long, not ${how.loop}`);
}
for (const [name, other] of Object.entries(INSTEAD)) if (other && !computed.has(other)) problems.push(`INSTEAD.${name} names '${other}', which audio.js does not compute`);
for (const name of Object.keys(WEAK)) if (!computed.has(name)) problems.push(`WEAK names '${name}', which audio.js does not compute`);
// Every effect the code asks for by name.
for (const f of listing('src')) {
    if (!f.endsWith('.js') || f === 'src/audio.js' || f === 'src/recorded.js') continue;
    const code = readFileSync(resolve(root, f), 'utf8');
    for (const m of code.matchAll(/\b(?:sfx|sfxAt|sfxFrom|_heard|hush)\??\.?\(/g)) {
        // The first argument, up to its comma: a name, or a choice between names.
        let end = m.index + m[0].length, deep = 0;
        for (; end < code.length && (deep || !/[,)]/.test(code[end])); end++) deep += /[([]/.test(code[end]) - /[)\]]/.test(code[end]);
        const first = code.slice(m.index + m[0].length, end);
        for (const [, name] of first.matchAll(/(?<![=!]==?\s*)'(\w+)'(?!\s*\+)/g)) {
            if (!computed.has(name) && !(name in INSTEAD)) problems.push(`${f} plays '${name}', which does not exist`);
        }
    }
}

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

// Every file in assets/ that a copy of the game names: in its picture manifests, or as a
// path anywhere in its page, code or desktop wrapper (that covers the music). Comments do not count.
async function namedIn(tree) {
    const from = (file) => import(pathToFileURL(resolve(tree, file)));
    const set = (await from('src/sprites.js')).sprites;
    (await from('src/art.js')).registerArt();
    const named = new Set([...set._files.values()].map((f) => f.split('?')[0]));
    const code = ['src', 'electron'].flatMap((dir) => (existsSync(resolve(tree, dir)) ? listing(dir, dir, tree) : []));
    for (const f of [...code, 'index.html', 'manifest.webmanifest']) {
        if (!existsSync(resolve(tree, f))) continue;
        const text = readFileSync(resolve(tree, f), 'utf8').replace(/^\s*\/\*[\s\S]*?\*\/|(^|\s)\/\/.*$/gm, '');
        for (const m of text.matchAll(/assets\/[\w@./-]+\.\w+/g)) named.add(m[0]);
    }
    return named;
}
const present = await namedIn(root);
const unused = [...onDisk].filter((f) => !present.has(f) && !f.endsWith('.DS_Store')).sort();

// Scripts that point at files nobody has. Not a failure, but worth seeing.
const scripts = Object.values(JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')).scripts).join(' ');
const absent = [...new Set(scripts.match(/tools\/[\w/.-]+\.mjs/g))].filter((f) => !existsSync(resolve(root, f)));
if (absent.length) console.warn(`⚠️  ${absent.length} test files named in package.json do not exist, e.g. ${absent[0]}`);

let stillAsked = [], release = '';   // see "What nothing names any more" below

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

    // Pictures repainted under their old name since the release before this one.
    // That is the commit that brought in the stamp before this one: a message may name any
    // release, and work on this one may have been committed before its stamp was raised.
    const stampAt = (c) => execSync(`git show ${c}:src/version.js`, { cwd: root, encoding: 'utf8' }).match(/RELEASE\s*=\s*'(R\d+)'/)?.[1];
    const stamps = execSync('git log --format=%h -40 -- src/version.js', { cwd: root, encoding: 'utf8' }).trim().split('\n').filter(Boolean).map((c) => [c, stampAt(c)]);
    const last = stamps.find(([, r]) => r && r !== `R${stamped}`)?.[1];
    const before = last && stamps.findLast(([, r]) => r === last)[0];
    if (before) {
        const changed = new Set(execSync(`git diff --name-only --diff-filter=M ${before} -- assets`, { cwd: root, encoding: 'utf8' }).trim().split('\n'));
        const stale = [...new Set(sprites.names.map((n) => sprites._files.get(n)))].filter((f) => changed.has(f.split('?')[0]) && !f.endsWith(`?r${stamped}`));
        if (stale.length) {
            console.error(`\n❌ ${stale.length} pictures changed since R${stamped - 1} but kept their address, so returning players would see the old ones.\n   Add them to REPAINTED in src/version.js: ${stale.slice(0, 8).join(' ')}${stale.length > 8 ? ' ...' : ''}`);
            process.exit(1);
        }
    }

    // What nothing names any more. Players who still have the release before open in a tab
    // go on asking for its pictures, so those stay for one release and go with the next.
    let gone = [];
    if (before) {
        const old = mkdtempSync(join(tmpdir(), 'clippy-before-'));
        try {
            const parts = execSync(`git ls-tree --name-only ${before}`, { cwd: root, encoding: 'utf8' }).split('\n')
                .filter((f) => ['src', 'electron', 'index.html', 'manifest.webmanifest', 'package.json'].includes(f));
            execSync(`git archive ${before} ${parts.join(' ')} | tar -x -C "${old}"`, { cwd: root });
            const then = await namedIn(old);
            stillAsked = unused.filter((f) => then.has(f));
            gone = [...then].filter((f) => !onDisk.has(f));
            release = last;
        } catch (e) {
            console.warn(`⚠️  Could not see what the release before still uses: ${e.message}`);
        } finally {
            rmSync(old, { recursive: true, force: true });
        }
    }
    if (gone.length) {
        console.error(`\n❌ ${gone.length} files are gone that ${release} still asks for: players who have it open would lose those pictures.\n   Bring them back for this release, git checkout ${before} -- <file>: ${gone.slice(0, 6).join(' ')}${gone.length > 6 ? ' ...' : ''}`);
        process.exit(1);
    }
} catch (e) {
    console.warn(`⚠️  Release-stamp check skipped: ${e.message}`);
}

if (unused.length) {
    const size = (f) => statSync(resolve(root, f)).size;
    const weigh = (files) => `${files.length} files, ${(files.reduce((sum, f) => sum + size(f), 0) / 1048576).toFixed(1)} MB`;
    const dead = unused.filter((f) => !stillAsked.includes(f));
    console.warn(`⚠️  Nothing in the game names these any more: ${weigh(unused)} in assets/.`);
    if (stillAsked.length) console.warn(`   ${release} still used ${weigh(stillAsked)}. They stay for players who have it open: delete them with the next release.`);
    if (process.argv.includes('--unused')) {
        for (const [title, files] of [[`${release} still used them, delete with the next release`, stillAsked], ['Unused for longer', dead]]) {
            if (files.length) console.log(`\n${title} (${weigh(files)}):`);
            for (const f of files) {
                const master = f.replace(/^assets/, 'sourceart').replace(/\.webp$/, '.png');
                console.log(`  ${f}  ${(size(f) / 1024).toFixed(1)} KB${existsSync(resolve(root, master)) ? `  (with its original ${master})` : ''}`);
            }
        }
        console.log('');
    } else console.warn('   List: node tools/validate-assets.mjs --unused');
}
console.log('✅ All assets accounted for.');
