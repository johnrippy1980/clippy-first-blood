// Has new takes of a sound effect made from a description, for tools/make-sounds.py.
//
//   FAL_KEY=... node tools/new-takes.mjs <effect> <seconds> <how many> "<description>"
//   FAL_KEY=... node tools/new-takes.mjs ricochet 1 6 "Bullet bounces off a steel plate, hard clang, short whine, close, dry"
//
// They land in _reference/sfx/<effect>/, next to the ones that are there. Listen to them, put
// the names of the good ones into tools/sounds.json and run python3 tools/make-sounds.py.
//
// What works: one short plain sentence that names one event, the material, "close, dry". Long
// descriptions with several things in them give poor results. Costs about a fifth of a cent for
// a second of sound. The key is only read from the environment: never write it into a file here,
// the repository is public.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const [name, seconds, count, text] = process.argv.slice(2);
const key = process.env.FAL_KEY;
if (!text || !/^\w+$/.test(name) || !(+seconds >= 0.5 && +seconds <= 22) || !(+count >= 1 && +count <= 20)) {
    console.error('node tools/new-takes.mjs <effect> <seconds, 0.5 to 22> <how many, up to 20> "<description>"');
    process.exit(2);
}
if (!key) { console.error('FAL_KEY is not set (fal.ai, Dashboard, Keys).'); process.exit(2); }
const dir = resolve(dirname(fileURLToPath(import.meta.url)), '../_reference/sfx', name);
mkdirSync(dir, { recursive: true });
let letter = 97;
while (['wav', 'flac'].some((kind) => existsSync(`${dir}/${String.fromCharCode(letter)}1.${kind}`))) letter++;
const made = await Promise.all(Array.from({ length: +count }, async (_, i) => {
    const r = await fetch('https://fal.run/fal-ai/elevenlabs/sound-effects/v2', {
        method: 'POST', headers: { Authorization: `Key ${key}`, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(120000),
        body: JSON.stringify({ text, duration_seconds: +seconds, prompt_influence: 0.65, output_format: 'pcm_48000' }),
    });
    if (!r.ok) return `failed: ${r.status} ${(await r.text()).replaceAll(key, '***').slice(0, 160)}`;
    const file = `${String.fromCharCode(letter)}${i + 1}.wav`;
    writeFileSync(`${dir}/${file}`, Buffer.from(await (await fetch((await r.json()).audio.url)).arrayBuffer()));
    return file;
}));
console.log(`${dir}\n${made.join('\n')}`);
process.exit(made.every((m) => m.startsWith('failed')) ? 1 : 0);
