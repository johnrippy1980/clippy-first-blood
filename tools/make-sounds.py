"""Cuts the recorded effects out of their originals and packs them: assets/sfx/<package>.bank.

    python3 tools/make-sounds.py            what has changed in tools/sounds.json
    python3 tools/make-sounds.py all        everything
    python3 tools/make-sounds.py mg shotgun these

The originals are not in the repository. They lie in _reference/sfx/<name>/<take>.flac and
were made with a sound generator from the text in tools/sounds.json; what was cut out of
them is kept in _reference/sfx/_cut. The list says which takes are used and what happens
to them (how the game plays them stands in src/recorded.js):

    bank    the package it belongs to
    takes   the originals, in order. "file" borrows them from another effect
    loud    how loud the finished effect is: its loudest 50 ms as the ear weighs them, in dB
    from    seconds to skip at the start, once for all or one for each take
    len     seconds that are kept, `fade` of them fading out
    cut     everything below this many hertz goes (rumble, drift)
    bass, air   lifts or lowers what is below 150 Hz and above 5 kHz, in dB
    thump   a short deep push under the attack: [from hertz, to hertz, seconds, level 0 to 1]
    drive   1 = clean, 3 = rough
    alike   the first take is the model: the others are brought near its tone
    pitch   1 = as it is, 0.8 = lower and slower, once for all or one for each take
    layer   other originals mixed in: [[path, level, seconds later, seconds until it is gone], ...]
    hit     starts at the blow, not at the rustle before it
    rise    decibels it gains from start to end
    loop    makes it an endless piece of this many seconds, beginning at `from`
    echo    [seconds, 0 to 1]: only the echo of the take in a room, brighter towards 1
    wide    keeps both channels

Needs ffmpeg, numpy and scipy.
"""
import hashlib, json, os, struct, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
import numpy as np
from scipy import signal

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ORIGINALS = os.environ.get('SOUND_ORIGINALS', os.path.join(ROOT, '_reference', 'sfx'))
CUT = os.path.join(ORIGINALS, '_cut')
OUT = os.path.join(ROOT, 'assets', 'sfx')
SR = 44100
EDGE = 0.1      # a loop repeats this much of itself at both ends, see _keepRunning in src/audio.js


def original(take):
    """<effect>/<take>, as it was made (.wav) or packed without loss (.flac)."""
    path = os.path.join(ORIGINALS, take)
    return path + ('.flac' if os.path.exists(path + '.flac') else '.wav')


def load(path):
    raw = subprocess.run(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-i', path, '-f', 'f32le', '-ac', '2', '-ar', str(SR), '-'],
                         capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32).reshape(-1, 2).astype(np.float64)


def db(v): return 10 ** (v / 20)


def loudness(x, ms=50):
    """The loudest 50 ms with the weighting of loudness meters (ITU-R BS.1770)."""
    y = signal.lfilter([1.0, -2.0, 1.0], [1, -1.9891696736297957, 0.9891990357870394],
                       signal.lfilter([1.5308412300503478, -2.6509799951547297, 1.1690790799215869], [1, -1.6636551132560204, 0.7125954280732254], x, axis=0), axis=0)
    p = (y * y).mean(axis=1); n = int(SR * ms / 1000)
    if len(p) < n: p = np.pad(p, (0, n - len(p)))
    return -0.691 + 10 * np.log10(max(np.convolve(p, np.ones(n) / n, 'valid').max(), 1e-12))


def shelf(x, hz, gain, high):
    """A shelf filter after the well-known cookbook formulas."""
    if not gain: return x
    a = db(gain / 2); w = 2 * np.pi * hz / SR; c = np.cos(w); al = np.sin(w) / 2 * np.sqrt(2); s = 2 * np.sqrt(a) * al; k = 1 if high else -1
    b = [a * ((a + 1) + k * (a - 1) * c + s), -2 * k * a * ((a - 1) + k * (a + 1) * c), a * ((a + 1) + k * (a - 1) * c - s)]
    d = [(a + 1) - k * (a - 1) * c + s, 2 * k * ((a - 1) - k * (a + 1) * c), (a + 1) - k * (a - 1) * c - s]
    return signal.lfilter(np.array(b) / d[0], np.array(d) / d[0], x, axis=0)


def tone(x):
    """Smoothed spectrum in third-octave steps."""
    n = 1 << 15; p = np.abs(np.fft.rfft(x.mean(axis=1)[:n], n)) ** 2; f = np.fft.rfftfreq(n, 1 / SR)
    c = 50 * 2 ** (np.arange(0, 26) / 3)
    return c, np.array([10 * np.log10(p[(f >= q / 1.19) & (f < q * 1.19)].mean() + 1e-12) for q in c])


def alike(x, model, most=6):
    c, a = tone(x); _, b = tone(model)
    d = (b - b.mean()) - (a - a.mean()); d = np.clip(np.convolve(np.pad(d, 1, 'edge'), [0.25, 0.5, 0.25], 'valid'), -most, most)
    grid = np.concatenate([[0], c[c < SR / 2 - 500], [SR / 2]]); g = db(np.concatenate([[d[0]], d[c < SR / 2 - 500], [d[-1]]]))
    taps = signal.minimum_phase(signal.firwin2(2047, grid, g ** 2, fs=SR), n_fft=8192)
    return np.stack([signal.lfilter(taps, [1], x[:, i]) for i in (0, 1)], axis=1)


def start_of(x):
    m = np.abs(x).max(axis=1); return max(0, int(np.argmax(m > m.max() * 0.05)) - int(SR * 0.001))


def cut_one(x, r, i):
    x = signal.sosfilt(signal.butter(2, r.get('cut', 38), 'highpass', fs=SR, output='sos'), x, axis=0)
    skip = r.get('from', 0); skip = skip[i] if isinstance(skip, list) else skip
    at = start_of(x)
    if skip:        # an event in the middle of the take: look for its own beginning
        at = max(0, at + int((skip - 0.03) * SR)); m = np.abs(x[at:at + int(0.12 * SR)]).max(axis=1)
        at += max(0, int(np.argmax(m > m.max() * 0.12)) - 44)
    if r.get('hit') and not skip:       # the blow itself, not the rustle before it
        e = np.sqrt(np.convolve((x[at:at + int(0.6 * SR)] ** 2).mean(axis=1), np.ones(132) / 132, 'same')); top = int(np.argmax(e > e.max() * 0.4))
        if top > 0.02 * SR: skip = 1; at += max(0, top - int(0.012 * SR))
    x = x[at:].copy()
    if skip: x[:44] *= np.linspace(0, 1, 44)[:, None]
    n = min(len(x), int(r['len'] * SR)); x = x[:n].copy(); f = min(n, int(r.get('fade', r['len'] * 0.5) * SR))
    x[n - f:] *= (0.5 + 0.5 * np.cos(np.linspace(0, np.pi, f)))[:, None] ** 1.5
    if 'rise' in r: x *= db(np.linspace(-r['rise'], 0, n))[:, None]
    return x


def echo(x, seconds, bright):
    """The take in a room of plain noise that dies away, without the take itself."""
    n = int(seconds * SR); t = np.arange(n) / SR; g = np.random.default_rng(7)
    room = g.standard_normal(n) * np.exp(-6.0 * t / seconds) * np.minimum(1, t / 0.03)
    dull = signal.sosfilt(signal.butter(2, 900, fs=SR, output='sos'), room); hall = dull + bright * room * np.exp(-9 * t / seconds)
    wet = signal.fftconvolve(x[:int(0.25 * SR), 0], hall)[int(0.03 * SR):]
    return np.repeat(wet[:, None], 2, axis=1)


def finish(x, r, name):
    x = shelf(shelf(x, 150, r.get('bass', 0), False), 5000, r.get('air', 0), True)
    x = x / np.abs(x).max()
    if 'thump' in r:
        f0, f1, sec, level = r['thump']; t = np.arange(int(SR * sec)) / SR
        phase = 2 * np.pi * np.cumsum(f1 + (f0 - f1) * np.exp(-t / (sec * 0.22))) / SR
        push = np.sin(phase) * np.minimum(1, t / 0.002) * np.exp(-t / (sec * 0.3)) * level
        if len(x) < len(push): x = np.pad(x, ((0, len(push) - len(x)), (0, 0)))
        x[:len(push)] += push[:, None]
    k = r.get('drive', 1.2); x = np.tanh(k * x / np.abs(x).max()) / np.tanh(k)
    x *= db(r['loud'] - loudness(x))
    top = np.abs(x).max()
    if top > 0.92:      # round off what sticks out instead of turning the whole sound down
        over = np.abs(x) > 0.7; x[over] = np.sign(x[over]) * (0.7 + 0.25 * np.tanh((np.abs(x[over]) - 0.7) / 0.25))
    return x


def endless(x, seconds, start):
    """The end is blended into the beginning, so that the piece can follow itself."""
    n, b = int(seconds * SR), int(0.25 * SR); x = x[int(start * SR):]
    if len(x) < n + b: raise SystemExit(f'too short for a loop of {seconds} s')
    up = np.sin(np.linspace(0, np.pi / 2, b))[:, None]; y = x[:n].copy()
    y[:b] = x[:b] * up + x[n:n + b] * up[::-1]
    return y


def write(x, path, wide):
    if not wide: x = x.mean(axis=1, keepdims=True)
    subprocess.run(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', str(x.shape[1]), '-i', '-', '-map_metadata', '-1',
                    '-c:a', 'libmp3lame', '-b:a', '160k' if wide else '96k', '-write_id3v2', '0', path], input=x.astype(np.float32).tobytes(), check=True)


def make(name, r):
    src = r.get('file', name); done = []
    raw = [load(original(t if '/' in t else f'{src}/{t}')) for t in r['takes']]
    if not r.get('wide'): raw = [np.repeat(x.mean(axis=1, keepdims=True), 2, axis=1) for x in raw]
    if 'echo' in r: raw = [echo(x[start_of(x):], *r['echo']) for x in raw]
    p = r.get('pitch', 1); p = p if isinstance(p, list) else [p] * len(raw)
    raw = [x if q == 1 else signal.resample(x, int(len(x) / q)) for x, q in zip(raw, p)]
    model = None
    for i, x in enumerate(raw):
        if 'loop' in r:
            x = signal.sosfilt(signal.butter(2, r.get('cut', 38), 'highpass', fs=SR, output='sos'), x, axis=0); x = endless(x, r['loop'], r.get('from', 0.15))
            x = finish(np.concatenate([x, x, x]), r, name); n = int(r['loop'] * SR); e = int(EDGE * SR); x = x[n - e:2 * n + e]
        else:
            x = cut_one(x, r, i)
            if r.get('alike'):
                if model is None: model = x
                else: x = alike(x, model)
            for path, level, later, *gone in r.get('layer', []):
                y = load(original(path)).mean(axis=1, keepdims=True); y = y[start_of(y):]; y = y / np.abs(y).max() * level
                if gone: y = y * np.exp(-3 * np.arange(len(y)) / SR / gone[0])[:, None]
                at = int(later * SR); m = np.abs(x).max(); y = y[:max(0, len(x) - at)]; x = x / m; x[at:at + len(y)] += y
            x = finish(x, r, name)
        path = os.path.join(CUT, f'{name}_{i + 1}.mp3'); write(x, path, r.get('wide')); done.append((path, x))
    return done


def pack(recipes):
    """package = length of the list, the list (name -> [start, bytes, seconds] of each take), the sounds."""
    total = 0
    for bank in dict.fromkeys(r['bank'] for r in recipes.values()):
        table, blob = {}, b''
        for name, r in recipes.items():
            if r['bank'] != bank: continue
            table[name] = []
            for i in range(len(r['takes'])):
                data = open(os.path.join(CUT, f'{name}_{i + 1}.mp3'), 'rb').read()
                table[name].append([len(blob), len(data), round(r.get('loop', r.get('len', 0)), 2)]); blob += data
        head = json.dumps(table, separators=(',', ':')).encode(); size = 4 + len(head) + len(blob); total += size
        open(os.path.join(OUT, bank + '.bank'), 'wb').write(struct.pack('<I', len(head)) + head + blob)
        print(f'{bank:10} {len(table):3} effects, {sum(map(len, table.values())):3} takes, {size / 1024:6.0f} KB')
    print(f'{total / 1024:.0f} KB in all')


if __name__ == '__main__':
    recipes = json.load(open(os.path.join(ROOT, 'tools', 'sounds.json')))
    os.makedirs(CUT, exist_ok=True); os.makedirs(OUT, exist_ok=True)
    seen_file = os.path.join(CUT, 'made.json'); seen = json.load(open(seen_file)) if os.path.exists(seen_file) else {}
    mark = {n: hashlib.md5(json.dumps({k: v for k, v in r.items() if k not in ('text', 'bank')}, sort_keys=True).encode()).hexdigest() for n, r in recipes.items()}
    names = list(recipes) if sys.argv[1:] == ['all'] else sys.argv[1:] or [n for n in recipes if seen.get(n) != mark[n]]
    with ThreadPoolExecutor(4) as pool: results = list(pool.map(lambda n: (n, make(n, recipes[n])), names))
    for name, done in results:
        seen[name] = mark[name]
        print(f"{name:20} {len(done)} x {len(done[0][1]) / SR:.2f} s  loud " + ' '.join(f'{loudness(x):.1f}' for _, x in done) + '  peak ' + ' '.join(f'{np.abs(x).max():.2f}' for _, x in done))
    json.dump(seen, open(seen_file, 'w'))
    pack(recipes)
