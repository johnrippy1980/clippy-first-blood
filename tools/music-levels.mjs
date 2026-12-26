// music-levels.mjs : measures how loud each music file is and prints the MASTER_LUFS
// table for src/music_levels.js. Run it after adding or replacing a track. Needs ffmpeg.
import { execFile } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { cpus } from 'node:os';
import { fileURLToPath } from 'node:url';
import { MASTER_LUFS } from '../src/music_levels.js';

const dir = fileURLToPath(new URL('../assets/audio/', import.meta.url));
const names = readdirSync(dir).filter((f) => f.endsWith('.mp3')).map((f) => f.slice(0, -4)).sort();

const measure = (name) => new Promise((done, fail) => {
    execFile('ffmpeg', ['-hide_banner', '-nostats', '-i', `${dir}${name}.mp3`, '-af', 'ebur128', '-f', 'null', '-'],
        { maxBuffer: 1e8 }, (err, _out, log) => {
            if (err) return fail(err);
            done(Number(/I:\s+(-?[\d.]+) LUFS\s+Threshold/.exec(log)[1]));
        });
});

const queue = [...names], found = {};
await Promise.all(Array.from({ length: Math.max(2, cpus().length >> 1) }, async () => {
    for (let name; (name = queue.shift());) found[name] = await measure(name);
}));
const lines = names.map((n) => `'${n}': ${found[n].toFixed(1)},`);
for (let i = 0; i < lines.length; i += 3) console.log('    ' + lines.slice(i, i + 3).join(' '));
const off = names.filter((n) => Math.abs((MASTER_LUFS[n] ?? 99) - found[n]) > 0.3);
console.log(off.length ? `\nput the lines above into MASTER_LUFS in src/music_levels.js, these differ: ${off.join(', ')}` : '\nthe table in src/music_levels.js is right');
