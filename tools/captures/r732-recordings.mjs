// R732: the effects are recordings now (src/recorded.js, assets/sfx/*.bank).
//
// What must never happen: a shot that comes late, an effect that is silent because its file is
// missing, a flame that stutters, a sound from the left that is heard on the right, or the
// sounds of six kinds of stages filling the memory of a phone.
// @probe-timeout 90000
import { chromium } from 'playwright';

const browser = await chromium.launch();
const fails = [];
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) fails.push(name);
};
async function open(before) {
    const page = await (await browser.newContext()).newPage();
    page.problems = []; page.fetched = [];
    page.on('pageerror', (e) => page.problems.push(e.message));
    page.on('console', (m) => { if (/\[audio\]|rejection/i.test(m.text())) page.problems.push(m.text()); });
    page.on('request', (r) => { const m = r.url().match(/sfx\/(\w+)\.bank/); if (m) page.fetched.push(m[1]); });
    await page.route('**/api/runs**', (route) => route.fulfill({ json: { ok: true, verified: true, entries: [] } }));
    if (before) await before(page);
    await page.goto('http://localhost:8765/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__game?.scene === 'title' && window.__audio?.ctx, null, { timeout: 40000 });
    return page;
}

const page = await open();
await page.waitForFunction(() => window.__audio.isRecorded('mg') && window.__audio.isRecorded('diePaper'), null, { timeout: 20000 });
await page.waitForTimeout(400);
check('the title fetches what every stage and the first one need, and nothing else', page.fetched.slice(0, 2).join() === 'common,platform' && !page.fetched.some((b) => !['common', 'platform', 'world'].includes(b)), page.fetched.join(', '));

const r = await page.evaluate(async () => {
    const A = window.__audio, out = {};
    const { HOW, INSTEAD } = await import('/src/recorded.js');
    const recipes = await (await fetch('/tools/sounds.json')).json();
    const S = 48000;
    // Plays `script` ([second, function of the engine]) through an engine of its own into memory.
    const render = async (seconds, script) => {
        const off = new OfflineAudioContext(2, S * seconds, S), a = A.twin(), sources = [];
        const make = off.createBufferSource.bind(off);
        off.createBufferSource = () => { const s = make(); sources.push(s); return s; };
        a.ctx = off; a.sfxBus = off.createGain(); a.sfxBus.connect(off.destination); a._sfxLast = new Map(); a._duckGain = null;
        for (const [at, act] of script) { if (at <= 0) act(a); else off.suspend(Math.round(at * S / 128) * 128 / S).then(() => { act(a); off.resume(); }); }
        const b = await off.startRendering();
        return { l: b.getChannelData(0), r: b.getChannelData(1), sources, a };
    };
    const power = (d, from = 0, to = d.length / S) => { let q = 0; for (let i = from * S | 0; i < to * S; i++) q += d[i] ** 2; return q / Math.max(1, (to - from) * S); };
    const dB = (x) => 10 * Math.log10(Math.max(x, 1e-12));

    await A.everything('common', 'platform', 'first', 'turret', 'corridor', 'brawler', 'gorilla', 'world');
    out.names = A._takes.size; out.recipes = Object.keys(recipes).length;
    out.late = []; out.silent = []; out.broken = [];
    for (const [name, takes] of A._takes) {
        if (takes.some((t) => t.broken || !t.sound)) { out.broken.push(name); continue; }
        const { l } = await render(0.5, [[0, (a) => a.sfx(name)]]);
        let top = 0; for (const v of l) top = Math.max(top, Math.abs(v));
        const at = l.findIndex((v) => Math.abs(v) > top * 0.05);
        if (top < 0.004) out.silent.push(name); else if (!recipes[name].loop && at / S > 0.02) out.late.push(`${name} ${Math.round(at / S * 1000)} ms`);
    }

    // Never the same take twice in a row.
    let last = null, twice = 0; const many = A.twin(); many.ctx = new OfflineAudioContext(1, S, S); many.sfxBus = many.ctx.createGain(); many._duckGain = null;
    for (let i = 0; i < 40; i++) { many._playRecorded('mg'); const now = many._voice.get('mg').i; twice += now === last; last = now; }
    out.twice = twice;

    // A flame: asked for every other tick for 1.2 s, then not any more.
    const burn = Array.from({ length: 36 }, (_, i) => [i / 30, (a) => a.sfx('flame')]);
    const fire = await render(2.4, burn);
    out.flame = { sources: fire.sources.length, on: dB(power(fire.l, 0.6, 1.1)), off: dB(power(fire.l, 1.9, 2.4)) };
    let hole = Infinity; for (let t = 0.6; t < 1.15; t += 0.03) hole = Math.min(hole, dB(power(fire.l, t, t + 0.03)));
    out.flame.hole = hole;
    // Let go and pressed again while it dies away: no jump in the wave.
    const again = await render(1.6, [...Array.from({ length: 12 }, (_, i) => [i / 30, (a) => a.sfx('flame')]), ...Array.from({ length: 12 }, (_, i) => [0.62 + i / 30, (a) => a.sfx('flame')])]);
    let step = 0, usual = 0; for (let i = 0.5 * S | 0; i < 0.8 * S; i++) { const d = Math.abs(again.l[i] - again.l[i - 1]); step = Math.max(step, d); usual += d / (0.3 * S); }
    out.again = { sources: again.sources.length, step, usual };

    // From the side: as loud as in the middle, and on the right side.
    const hear = async (pan, gain = 1) => { let l = 0, r = 0; for (let i = 0; i < 6; i++) { const x = await render(0.6, [[0, (a) => a.sfxAt('bossHit', gain, pan)]]); l += power(x.l); r += power(x.r); } return [l, r]; };
    const mid = await hear(0), right = await hear(0.5), left = await hear(-0.5);
    out.side = { mid: dB(mid[0] + mid[1]), right: dB(right[0] + right[1]), rightIsRight: right[1] > right[0] * 2, leftIsLeft: left[0] > left[1] * 2 };
    const from = async (x) => { const y = await render(0.6, [[0, (a) => { a.look(100, 256); a.sfxFrom('explode', x); }]]); return [power(y.l), power(y.r)]; };
    const near = await from(228), edge = await from(350), gone = await from(700);
    out.place = { near: dB(near[0] + near[1]), edge: dB(edge[0] + edge[1]), gone: dB(gone[0] + gone[1]), edgeRight: edge[1] > edge[0] };

    // Behind a wall the highs are gone.
    const bright = async (dull) => { const y = await render(0.6, [[0, (a) => a.sfxAt('mg', 1, 0, undefined, dull)]]); let hi = 0, all = 0; for (let i = 1; i < y.l.length; i++) { hi += (y.l[i] - y.l[i - 1]) ** 2; all += y.l[i] ** 2; } return hi / all; };
    out.wall = [await bright(0), await bright(0.8)];

    // The echo of a burst, after the last shot; none after a single one.
    const tails = async (shots) => { let n = 0; const real = A.sfx; A.sfx = function (name, x) { if (name === 'mgTail') n++; else return real.call(this, name, x); }; const was = A.muted; A.muted = false; for (let i = 0; i < shots; i++) { A._thenTail('mg', HOW.mg.after, i * 0.083); await new Promise((ok) => setTimeout(ok, 20)); } await new Promise((ok) => setTimeout(ok, 320)); A.sfx = real; A.muted = was; return n; };
    out.tail = [await tails(1), await tails(8)];

    // One stop() for each source: older iPhones throw at the second, in the middle of a game.
    const Source = AudioBufferSourceNode.prototype, stop = Source.stop, stopped = new WeakSet();
    Source.stop = function (...a) { if (stopped.has(this)) throw new Error('stop() again'); stopped.add(this); return stop.apply(this, a); };
    try { const old = await render(1.5, Array.from({ length: 30 }, (_, i) => [i / 30, (a) => a.sfx('flame')])); out.oneStop = dB(power(old.l, 0.5, 0.9)); } catch (e) { out.oneStop = e.message; } finally { Source.stop = stop; }

    // A request to a running loop makes no new nodes.
    const busy = A.twin(); let nodes = 0; busy.ctx = new OfflineAudioContext(2, S, S); busy.sfxBus = busy.ctx.createGain(); busy._duckGain = null;
    for (const make of ['createGain', 'createStereoPanner', 'createBiquadFilter', 'createBufferSource']) { const real = busy.ctx[make].bind(busy.ctx); busy.ctx[make] = () => { nodes++; return real(); }; }
    busy.sfxAt('fireLoop', 0.5, 0.2); const first = nodes; for (let i = 0; i < 50; i++) { busy._sfxLast.clear(); busy.sfxAt('fireLoop', 0.5 + i / 200, 0.2); } out.nodes = [first, nodes - first];

    // A loop behind a wall is muffled like everything else.
    const hum = async (dull) => { const y = await render(1, Array.from({ length: 9 }, (_, i) => [i / 10, (a) => a.sfxAt('chainsaw', 1, 0, undefined, dull)])); let hi = 0, all = 0; for (let i = 1; i < y.l.length; i++) { hi += (y.l[i] - y.l[i - 1]) ** 2; all += y.l[i] ** 2; } return hi / all; };
    out.wallLoop = [await hum(0), await hum(0.8)];

    // A damaged take: the others play, not the computed sound between them.
    const steps = A._takes.get('step'), was = steps.map((k) => k.broken); steps[1].broken = steps[3].broken = true;
    let computed = 0; const real = many._sfxDispatch; for (let i = 0; i < 40; i++) { if (!many._playRecorded('step')) computed++; } out.damaged = [computed, new Set(Array.from({ length: 40 }, () => { many._playRecorded('step'); return many._voice.get('step').i; })).size];
    steps.forEach((k) => { k.broken = true; }); out.allDamaged = many._playRecorded('step'); steps.forEach((k, i) => { k.broken = was[i]; });

    // No place, no sound, and no exception that would end the game.
    try { for (const act of [() => A.sfxFrom('hit', undefined), () => A.sfxFrom('hit', NaN), () => A.sfxAt('hit', NaN), () => A.sfxAt('hit', 1, NaN), () => A.sfxAt('fireLoop', 1, NaN)]) act(); out.nowhere = 'quiet'; } catch (e) { out.nowhere = e.message; }

    // A soft blast does not lift what a loud one is holding down.
    const mix = A.twin(); mix.ctx = new OfflineAudioContext(1, S * 2, S); mix._duckGain = mix.ctx.createGain(); const tone = mix.ctx.createConstantSource(); tone.connect(mix._duckGain).connect(mix.ctx.destination); tone.start();
    mix.duck(0.05, 0.3, 0.5, 0.5); mix.ctx.suspend(0.3).then(() => { mix.duck(0.03, 0.9, 0.15, 0.3); mix.ctx.resume(); });
    const level = (await mix.ctx.startRendering()).getChannelData(0); out.duck = [0.2, 0.45, 1.9].map((t) => level[t * S | 0]);

    // The title's own request comes late: it must not take back what a stage has asked for.
    const early = A.twin(); delete early.prepare; Object.assign(early, { _banks: new Map(), _needed: [], _fetchNext() {} }); const live = window.AudioContext; window.AudioContext = function () { return new OfflineAudioContext(1, S, S); };
    try { early.init(); } finally { window.AudioContext = live; }
    early.prepare('common', 'brawler', 'world'); await new Promise((ok) => setTimeout(ok, 750)); out.early = early._needed.join();

    // On to another stage while the last one's sounds are being unpacked.
    A.prepare('platform'); A.prepare('first'); await new Promise((ok) => setTimeout(ok, 400)); out.leftOver = [...A._takes.values()].flat().filter((t) => t.bank === 'platform' && t.sound).length;

    // Another stage: what only the last one needed is packed again.
    const held = (bank) => [...A._takes.values()].flat().filter((t) => t.bank === bank && t.sound).length;
    A.prepare('first');
    out.memory = { platform: held('platform'), common: held('common'), first: held('first') };
    out.instead = Object.keys(INSTEAD).length;
    return out;
});
check('every effect of the list is in a package and can be unpacked', r.names === r.recipes && !r.broken.length, `${r.names} of ${r.recipes}${r.broken.length ? ', broken: ' + r.broken.join(', ') : ''}`);
check('none is silent', !r.silent.length, r.silent.join(', '));
check('they come at once', !r.late.length, r.late.join(', ') || 'all within 20 ms');
check('never the same take twice in a row', r.twice === 0, `${r.twice} of 39`);
check('a flame is one sound that burns without a hole', r.flame.sources <= 2 && r.flame.hole > r.flame.on - 9, `${r.flame.sources} sources, ${r.flame.on.toFixed(0)} dB, weakest moment ${r.flame.hole.toFixed(0)} dB`);
check('and dies away when it is let go', r.flame.off < r.flame.on - 40, `${r.flame.off.toFixed(0)} dB`);
check('pressed again while it dies, it comes back without a click', r.again.sources <= 3 && r.again.step < r.again.usual * 14, `largest step ${r.again.step.toFixed(3)}, usual ${r.again.usual.toFixed(4)}`);
check('a sound from the side is as loud as one in the middle', Math.abs(r.side.right - r.side.mid) < 1.5, `${r.side.mid.toFixed(1)} and ${r.side.right.toFixed(1)} dB`);
check('left is left and right is right', r.side.rightIsRight && r.side.leftIsLeft && r.place.edgeRight);
check('beyond the picture it fades', r.place.near > r.place.edge && r.place.edge > r.place.gone + 20, [r.place.near, r.place.edge, r.place.gone].map((v) => v.toFixed(0)).join(' > ') + ' dB');
check('a wall takes the highs', r.wall[1] < r.wall[0] * 0.5, `${r.wall[0].toFixed(3)} to ${r.wall[1].toFixed(3)}`);
check('a burst echoes once when it stops, a single shot does not', r.tail[0] === 0 && r.tail[1] === 1, r.tail.join(' and '));
check('a loop is stopped once and not with every request', typeof r.oneStop === 'number' && r.oneStop > -40, String(r.oneStop));
check('asking a running loop to go on makes nothing new', r.nodes[0] >= 4 && r.nodes[1] === 0, r.nodes.join(' and '));
check('a loop behind a wall is muffled too', r.wallLoop[1] < r.wallLoop[0] * 0.5, r.wallLoop.map((v) => v.toFixed(3)).join(' to '));
check('a damaged take is skipped, only without any the effect is computed', r.damaged[0] === 0 && r.damaged[1] === 3 && r.allDamaged === false, r.damaged.join(', '));
check('a sound without a place is silent and stops nothing', r.nowhere === 'quiet', r.nowhere);
check('a soft blast does not lift the music a loud one holds down', Math.abs(r.duck[0] - 0.3) < 0.02 && Math.abs(r.duck[1] - 0.3) < 0.02 && r.duck[2] > 0.98, r.duck.map((v) => v.toFixed(2)).join(', '));
check('a stage started at once keeps its own sounds first', r.early === 'common,brawler,world', r.early);
check('leaving a stage ends the unpacking for it', r.leftOver <= 2, `${r.leftOver} left over`);
check('a new stage lets go of the sounds of the last one', r.memory.platform === 0 && r.memory.common > 100, JSON.stringify(r.memory));
check('no page errors', !page.problems.length, page.problems.slice(0, 3).join('; '));

// Without the packages, and with a broken one, the game still sounds.
for (const [what, answer] of [['missing', (route) => route.fulfill({ status: 404, body: 'gone' })], ['broken', (route) => route.fulfill({ status: 200, body: 'this is no package' })]]) {
    const bare = await open((p) => p.route('**/assets/sfx/**', answer));
    await bare.waitForTimeout(1500);
    const n = await bare.evaluate(async () => {
        const A = window.__audio, { INSTEAD } = await import('/src/recorded.js');
        A.prepare('corridor');
        await new Promise((ok) => setTimeout(ok, 300));
        const make = A.ctx.createOscillator, noise = A.ctx.createBufferSource; let made = 0;
        A.ctx.createOscillator = () => { made++; return make(); }; A.ctx.createBufferSource = () => { made++; return noise(); };
        const quiet = [];
        for (const name of ['mg', 'shotgun', 'explode', 'step', ...Object.keys(INSTEAD).filter((k) => INSTEAD[k])]) { made = 0; A._sfxLast.clear(); A.sfx(name); if (!made) quiet.push(name); }
        for (const name of Object.keys(INSTEAD).filter((k) => !INSTEAD[k])) A.sfx(name);
        return { recorded: A._takes.size, quiet };
    });
    check(`packages ${what}: everything that sounded before is computed as before`, n.recorded === 0 && !n.quiet.length && !bare.problems.length, n.quiet.join(', ') || bare.problems.slice(0, 2).join('; '));
}
await browser.close();
console.log(fails.length ? `\nFAILED: ${fails.join('; ')}` : '\nall good');
process.exit(fails.length ? 1 : 0);
