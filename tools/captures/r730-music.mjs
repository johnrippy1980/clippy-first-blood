// R730: the music plays the way it was mastered.
//
// The mixer still carried a bass boost, make-up gain and a compressor made for the first,
// unmastered tracks. On the finished masters (R644) that cut off up to 900 samples a second
// and made them 6 dB louder than the game was balanced for. Now each track is only turned
// down to one common level, and the effects keep the saturation they always had.
//
// The game builds its real mixer on an OfflineAudioContext here, so the sound that reaches
// the loudspeaker is measured, not a copy of the chain.
// @probe-timeout 90000
import { chromium } from 'playwright';

const browser = await chromium.launch();
const page = await browser.newPage();
const errors = [], warned = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (/AudioContext/.test(m.text())) warned.push(m.text()); });
const fails = [];
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) fails.push(name);
};
await page.route('**/api/runs**', (route) => route.fulfill({ json: { ok: true, verified: true, entries: [] } }));
await page.goto('http://localhost:8765/', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__game?.scene === 'title', null, { timeout: 40000 });
await page.waitForTimeout(1500);
check('waiting on the title does not fill the console', warned.length <= 4, `${warned.length} warnings in 1.5 s`);

const r = await page.evaluate(async () => {
    const { audio } = await import('/src/audio.js');
    const { trackGain, MASTER_LUFS, MUSIC_LUFS } = await import('/src/music_levels.js');
    await audio.everything('common', 'platform', 'world');       // the recordings, not what is computed until they are there
    const S = 44100, dB = (x) => 10 * Math.log10(x);
    // The game's mixer on a context that renders into memory.
    const mixer = (seconds) => {
        const off = new OfflineAudioContext(2, S * seconds, S), real = window.AudioContext;
        window.AudioContext = function () { return off; };
        const a = audio.twin();
        try { a.init(); a.setMusicVolume(1); a.setSfxVolume(1); a.setMasterVolume(1); } finally { window.AudioContext = real; }
        return a;
    };
    const load = async (name) => new OfflineAudioContext(2, S, S).decodeAudioData(await (await fetch(`/assets/audio/${name}.mp3`)).arrayBuffer());
    const play = (a, buf, name, from = 0) => {
        const src = a.ctx.createBufferSource(), g = a.ctx.createGain();
        src.buffer = buf; g.gain.value = trackGain(`assets/audio/${name}.mp3`);
        src.connect(g).connect(a.musicBus); src.start(0, from);
    };
    // Loudness as broadcasters measure it (ITU-R BS.1770, without the gate).
    const loudness = async (buf) => {
        const off = new OfflineAudioContext(2, buf.length, buf.sampleRate), s = off.createBufferSource(), hi = off.createBiquadFilter(), lo = off.createBiquadFilter();
        s.buffer = buf; hi.type = 'highshelf'; hi.frequency.value = 1682; hi.gain.value = 4; lo.type = 'highpass'; lo.frequency.value = 38; lo.Q.value = -6;
        s.connect(hi).connect(lo).connect(off.destination); s.start();
        const y = await off.startRendering(); let sum = 0;
        for (let c = 0; c < 2; c++) for (const v of y.getChannelData(c)) sum += v * v;
        return -0.691 + dB(sum / y.length);
    };
    const out = { tracks: [] };
    for (const name of ['conduit', 'steel-tongues', 'dont-go', 'bonus-2']) {   // the short ones, quiet and loud
        const buf = await load(name), a = mixer(10), from = buf.duration * 0.3;
        play(a, buf, name, from);
        const y = await a.ctx.startRendering();
        let xy = 0, xx = 0, yy = 0; const o = Math.round(from * buf.sampleRate);
        for (let c = 0; c < 2; c++) {
            const Y = y.getChannelData(c), X = buf.getChannelData(Math.min(c, buf.numberOfChannels - 1));
            for (let i = S; i < 9 * S; i++) { xy += X[o + i] * Y[i]; xx += X[o + i] ** 2; yy += Y[i] ** 2; }
        }
        out.tracks.push({ name, changed: 100 * Math.sqrt(Math.max(0, yy - xy * xy / xx) / yy), own: await loudness(buf), table: MASTER_LUFS[name], inGame: dB((xy / xx) ** 2) + MASTER_LUFS[name] });
    }
    out.level = MUSIC_LUFS;
    // Loudest track, a boss dying and shots on top.
    const buf = await load('dont-go'), a = mixer(6);
    play(a, buf, 'dont-go', 12);
    for (const n of ['explode', 'bossDefeated', 'shotgun', 'thunder', 'mg']) a.sfx(n);
    const y = (await a.ctx.startRendering()).getChannelData(0);
    let peak = 0, run = 0, cut = 0;
    for (let i = 1; i < y.length; i++) { const v = Math.abs(y[i]); peak = Math.max(peak, v); run = v > 0.9 && Math.abs(y[i] - y[i - 1]) < 1e-6 ? run + 1 : 0; if (run === 3) cut++; }
    out.mix = { peak, cut };
    // Boss fight: a steady tone shows the level.
    const b = mixer(3), tone = b.ctx.createOscillator(), low = b.ctx.createGain();
    low.gain.value = 0.3; tone.connect(low).connect(b.musicBus); tone.start(); b.setMusicIntensity('high');
    const t = (await b.ctx.startRendering()).getChannelData(0); const rms = (s, e) => { let q = 0; for (let i = s * S; i < e * S; i++) q += t[i | 0] ** 2; return q; };
    out.boss = dB(rms(1.5, 2.5) / 1 / S * 2 / 0.09);
    out.shooter = await (async () => { const m = mixer(2); m.sfx('mg'); const d = (await m.ctx.startRendering()).getChannelData(0); let p = 0, z = 0; for (const v of d) p = Math.max(p, Math.abs(v)); for (let i = d.length - 2000; i < d.length; i++) z += d[i]; return { peak: p, rest: Math.abs(z / 2000) }; })();
    return out;
});
for (const t of r.tracks) check(`${t.name} leaves the mixer as it was mastered`, t.changed < 0.5, `${t.changed.toFixed(2)} % changed`);
const levels = r.tracks.map((t) => t.inGame);
check('tracks play equally loud', Math.max(...levels) - Math.min(...levels) < 0.3 && Math.abs(levels[0] - r.level) < 0.3, levels.map((l) => l.toFixed(1)).join(', '));
check('the table matches the files', r.tracks.every((t) => Math.abs(t.own - t.table) < 1), r.tracks.map((t) => `${t.name} ${t.own.toFixed(1)}/${t.table}`).join(', '));
check('music, a dying boss and shots together never crack', r.mix.peak <= 1 && r.mix.cut === 0, `peak ${r.mix.peak.toFixed(3)}, ${r.mix.cut} flat tops`);
check('a boss fight takes the music down a little', r.boss < -1.4 && r.boss > -2.6, `${r.boss.toFixed(1)} dB`);
check('shots are as loud as ever, and silence is silent', r.shooter.peak > 0.5 && r.shooter.rest < 1e-5, `peak ${r.shooter.peak.toFixed(2)}, rest ${r.shooter.rest.toExponential(1)}`);

// In the running game: the title theme at its own level, through the real element.
await page.locator('#screen').click();
await page.waitForFunction(async () => { const { audio } = await import('/src/audio.js'); return audio._fileEl && !audio._fileEl.paused && audio.ctx.state === 'running'; }, null, { timeout: 15000 }).catch(() => {});
await page.waitForTimeout(900);
const live = await page.evaluate(async () => { const { audio } = await import('/src/audio.js'); const { trackGain } = await import('/src/music_levels.js'); return { track: audio._fileEl?.src.split('/').pop(), gain: audio._fileGainNode?.gain.value, want: trackGain(audio._fileEl?.src) }; });
check('the title theme plays at its level', live.want < 1 && Math.abs(live.gain - live.want) < 0.02, JSON.stringify(live));
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
console.log(fails.length ? `\nFAILED: ${fails.join('; ')}` : '\nall good');
process.exit(fails.length ? 1 : 0);
