// Sprite loader. Two paths:
//   1) Individual PNG file per frame (e.g. assets/sprites/run_01.png)
//   2) Procedural pixel-art fallback drawn from CLIPPY_DATA tables
//
// We prefer (1) when art is available, fall back to (2) so the game is
// always playable even if assets are missing.

import { R720_PLAYER_MANIFEST, playerFrameData } from './r720-player-art.js';
import { R725_PLAYER_MANIFEST } from './r725-player-art.js';
import { R720_ENEMY_MANIFEST } from './r720-enemy-art.js';
import { R723_BOSS_MANIFEST } from './r723-boss-art.js';
import { R724_DOOM_PROJECTILE_MANIFEST } from './r724-doom-projectiles.js';
import { R724_PROJECTILE_MANIFEST } from './r724-projectile-data.js';
import { R725_HAZARD_MANIFEST } from './r725-hazard-art.js';
import { R725_DOOM_DEFEAT_MANIFEST } from './r725-doom-defeat-data.js';
import { R722_ENEMY_DEFEAT_MANIFEST } from './r722-enemy-defeat.js';
import { addressOf } from './version.js';

// How pictures download. Enough lanes to fill a fast connection, few enough
// that one file is never stuck behind a hundred others on a slow one. Art that
// is only fetched ahead of time gets a few lanes of its own and gives way.
const LANES = 32;
const IDLE_LANES = 6;
const LATER_LANES = 2;      // art for much later must not starve the music
const ATTEMPTS = 4;
const STALL_MS = 25000;

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// Pictures being unpacked at this moment; SpriteSet.blank() says why that matters.
const unpacking = new WeakSet();
function unpack(img) {
    unpacking.add(img);
    const over = () => { unpacking.delete(img); };
    return img.decode().then(over, over);
}

// One try at one picture. Resolves to a decoded image, or null.
function fetchImage(url, { idle = false, later = false } = {}) {
    return new Promise((resolve) => {
        const img = new Image();
        const finish = (ok) => {
            clearTimeout(timer);
            img.onload = img.onerror = null;
            resolve(ok ? img : null);
        };
        // A request that never answers must not hold a stage back forever.
        let timer = setTimeout(() => { finish(false); img.src = ''; }, STALL_MS);
        img.onload = () => {
            // It is here, so from now on it cannot fail. Unpacking it off the main
            // thread spares the first frame that draws a big painting a stall, but
            // it is only a head start: a tab in the background may not unpack
            // anything until someone looks at it. Art for much later skips it.
            clearTimeout(timer);
            if (later || !img.decode || document.hidden) { finish(true); return; }
            timer = setTimeout(() => finish(true), 2000);
            unpack(img).then(() => finish(true));
        };
        img.onerror = () => finish(false);
        if (idle) img.fetchPriority = 'low';
        img.src = url;
    });
}

// A Map of loaded pictures that notices when the game asks for one it does not
// have yet, so nothing can stay missing just because no list mentioned it.
class LoadedImages extends Map {
    constructor(onMiss) { super(); this._onMiss = onMiss; }
    get(name) {
        const img = super.get(name);
        if (!img) this._onMiss(name);
        return img;
    }
    has(name) {
        if (super.has(name)) return true;
        this._onMiss(name);
        return false;
    }
    loaded(name) { return super.has(name); }   // ask without triggering a download
}

class SpriteSet {
    constructor() {
        // name -> URL for every picture in the manifests, loaded or not.
        this._files = new Map();
        this._jobs = new Map();      // name -> download in progress or queued
        this._failed = new Set();    // names that used up their attempts
        this._queue = [];            // needed now
        this._idleQueue = [];        // fetched ahead of time
        this._active = 0;
        this._activeIdle = 0;
        this.wait = () => false;     // hold back what is fetched ahead of time? Set by the game
        this.images = new LoadedImages((name) => this._miss(name));   // frameName -> HTMLImageElement
        this.dims = new Map();       // frameName -> {w, h}
        // frameName -> body-core horizontal offset (logical px) measured from
        // the sprite's bbox center. Positive = core sits RIGHT of bbox center.
        // Used to anchor the 12px hitbox on the torso, not the geometric box
        // center, so wide firing/crawl frames (gun/limbs overhang one side)
        // don't pull the body off the hitbox and create unfair hits. Computed
        // from real pixels on first use so it self-corrects for any new art.
        this.anchorX = new Map();
        // frameName -> the painted (opaque) part of the PNG, in its own pixels:
        // {x, y, w, h}. Some sheets carry wide transparent margins, so the file
        // size says little about how big a creature looks.
        this.bounds = new Map();
        // Silhouette canvas cache — keyed by `${name}::${color}`. Built on
        // first request (lazy), reused forever. Replaces the old per-frame
        // ctx.filter='brightness(0)' / 'invert(1)' draw path, which forces a
        // GPU pipeline state change on every halo stamp (4×/sprite, 60Hz =
        // 240 filter changes/sec for just Clippy). Pre-baked silhouettes
        // blit as plain images — ~10x cheaper on low-end GPUs and Safari.
        this._silhouettes = new Map();
        // How many downloads have been asked for and how many have finished
        // (loaded or failed). The boot screen's progress bar reads these.
        this.totalAssets = 0;
        this.settledAssets = 0;
    }

    // Build (and cache) a silhouette canvas: same shape as the sprite, but
    // every visible pixel filled with `color`. Alpha is preserved from the
    // source. `color` is any CSS color string ('#000', '#fff', etc).
    _bakeSilhouette(name, color) {
        const img = this.images.get(name);
        if (!img) return null;
        const off = document.createElement('canvas');
        off.width = img.width;
        off.height = img.height;
        const octx = off.getContext('2d');
        // Step 1: draw the sprite normally. We need its alpha mask.
        octx.imageSmoothingEnabled = false;
        octx.drawImage(img, 0, 0);
        // Step 2: tint everything in-place using `source-in`, which keeps
        // only pixels that already exist (the sprite's alpha mask) but
        // recolors them to the fillStyle. No filter, no GPU state change.
        octx.globalCompositeOperation = 'source-in';
        octx.fillStyle = color;
        octx.fillRect(0, 0, off.width, off.height);
        return off;
    }

    // Safari draws nothing from a picture while it is unpacking it, and what is made out
    // of one in that moment comes out empty. Whoever keeps a copy asks here first.
    blank(name) {
        const img = this.images.loaded(name) ? this.images.get(name) : null;
        if (!img || !unpacking.has(img)) return false;
        const c = (this._probe ||= document.createElement('canvas'));
        c.width = c.height = 16;      // this also wipes it
        const g = c.getContext('2d', { willReadFrequently: true });
        g.drawImage(img, 0, 0, 16, 16);
        return g.getImageData(0, 0, 16, 16).data.every((v) => !v);
    }

    // Get-or-bake. Returns null if the source sprite isn't loaded.
    silhouette(name, color) {
        if (!this.images.has(name)) return null;
        const key = name + '::' + color;
        let canv = this._silhouettes.get(key);
        if (!canv) {
            canv = this._bakeSilhouette(name, color);
            if (canv && !this.blank(name)) this._silhouettes.set(key, canv);
        }
        return canv;
    }

    // Only the outline of a sprite, one pixel wide and in one colour, on the sides named
    // in `sides` ('l', 'r', 't', 'b', as painted). For light that catches an edge without
    // washing over the picture; gaps inside the figure stay dark. Cached like silhouettes.
    edge(name, color, sides) {
        const key = `${name}::edge ${sides} ${color}`;
        let canv = this._silhouettes.get(key);
        const img = canv ? null : this.images.get(name);
        if (canv || !img) return canv || null;
        const w = img.width, h = img.height;
        canv = document.createElement('canvas');
        canv.width = w; canv.height = h;
        const c = canv.getContext('2d', { willReadFrequently: true });
        c.drawImage(img, 0, 0);
        let px;
        try { px = c.getImageData(0, 0, w, h).data; } catch { return null; }   // Safari, short of memory: no light this time
        const solid = (x, y) => x >= 0 && y >= 0 && x < w && y < h && px[(y * w + x) * 4 + 3] > 110;
        // Outside is what can be reached from the border without crossing the figure.
        const outside = new Uint8Array((w + 2) * (h + 2)), walk = [[-1, -1]];
        while (walk.length) {
            const [x, y] = walk.pop(), at = (y + 1) * (w + 2) + x + 1;
            if (x < -1 || y < -1 || x > w || y > h || outside[at] || solid(x, y)) continue;
            outside[at] = 1;
            walk.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
        }
        const step = { l: -1, r: 1, t: -(w + 2), b: w + 2 };
        c.clearRect(0, 0, w, h);
        c.fillStyle = color;
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
            const at = (y + 1) * (w + 2) + x + 1;
            if (solid(x, y) && [...sides].some((s) => outside[at + step[s]])) c.fillRect(x, y, 1, 1);
        }
        if (!this.blank(name)) this._silhouettes.set(key, canv);
        return canv;
    }

    // `sides` as seen on screen; a mirrored sprite swaps left and right by itself.
    drawEdge(ctx, name, color, sides, x, y, flipH = false) {
        const canv = this.edge(name, color, flipH ? sides.replace(/[lr]/g, (s) => (s === 'l' ? 'r' : 'l')) : sides);
        if (!canv) return false;
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        ctx.translate(Math.round(x) + (flipH ? canv.width : 0), Math.round(y));
        if (flipH) ctx.scale(-1, 1);
        ctx.drawImage(canv, 0, 0);
        ctx.restore();
        return true;
    }

    // Draw a pre-baked silhouette at (x, y). Mirrors the public `draw`
    // signature so callers can swap them 1:1. Returns false if the sprite
    // hasn't loaded yet (caller can skip the halo cleanly).
    drawSilhouette(ctx, name, color, x, y, flipH = false, scale = 1) {
        const canv = this.silhouette(name, color);
        if (!canv) return false;
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        if (flipH) {
            ctx.translate(Math.round(x) + canv.width * scale, Math.round(y));
            ctx.scale(-1, 1);
            ctx.drawImage(canv, 0, 0, canv.width * scale, canv.height * scale);
        } else {
            ctx.drawImage(canv, Math.round(x), Math.round(y), canv.width * scale, canv.height * scale);
        }
        ctx.restore();
        return true;
    }

    // A soft round light to be drawn with 'lighter': `color` in the middle, nothing at
    // the rim. The canvas is 2r x 2r.
    halo(color, r) {
        const key = `halo ${color} ${r}`;
        let canv = this._silhouettes.get(key);
        if (!canv) {
            canv = document.createElement('canvas');
            canv.width = canv.height = r * 2;
            const c = canv.getContext('2d'), grad = c.createRadialGradient(r, r, 0, r, r, r);
            for (const [at, a] of [[0, 1], [0.35, 0.62], [0.7, 0.18], [1, 0]]) {
                grad.addColorStop(at, color + Math.round(a * 255).toString(16).padStart(2, '0'));
            }
            c.fillStyle = grad;
            c.fillRect(0, 0, r * 2, r * 2);
            this._silhouettes.set(key, canv);
        }
        return canv;
    }

    // Make pictures known without downloading them.
    register(manifest, basePath) {
        for (const [name, file] of Object.entries(manifest)) this._files.set(name, addressOf(`${basePath}/${file}`));
    }

    get names() { return [...this._files.keys()]; }

    // Fetch pictures by name; already loaded ones cost nothing. Resolves when
    // each has loaded or used up its attempts. `idle` marks art that is only
    // being fetched ahead of time, `later` art that is not needed for a while.
    load(names, { idle = false, later = false, first = false } = {}) {
        const wanted = new Set(names);
        const all = Promise.all([...wanted].map((name) => {
            this._failed.delete(name);       // asking again is a fresh start
            return this._fetch(name, idle || later, later);
        }));
        // What a chosen stage waits for goes before what the title still asks for.
        if (first) this._queue.sort((a, b) => wanted.has(b.name) - wanted.has(a.name));
        return all;
    }

    loadAll(manifest, basePath) {
        this.register(manifest, basePath);
        return this.load(Object.keys(manifest));
    }

    // Nothing left to wait for: every name is loaded, failed or unknown.
    settled(names) {
        return names.every((n) => this.images.loaded(n) || this._failed.has(n) || !this._files.has(n));
    }

    // 0 to 1, for progress bars.
    progress(names) {
        if (!names.length) return 1;
        return names.filter((n) => this.images.loaded(n) || this._failed.has(n) || !this._files.has(n)).length / names.length;
    }

    // Something looked up a known picture that is not here yet. If it is waiting
    // among the art for later, this moves it to the front.
    _miss(name) {
        if (this._files.has(name) && !this._failed.has(name)) this._fetch(name);
    }

    _fetch(name, idle = false, later = false) {
        if (this.images.loaded(name)) {
            // Fetched long ago and needed now: unpack it before it is drawn.
            if (!idle && this.images.get(name).decode) unpack(this.images.get(name));
            return Promise.resolve(true);
        }
        const src = this._files.get(name);
        if (!src) return Promise.resolve(false);
        let job = this._jobs.get(name);
        if (job && !later) job.later = false;
        if (!job) {
            job = { name, src, idle, later };
            job.promise = new Promise((resolve) => { job.done = resolve; });
            this._jobs.set(name, job);
            this.totalAssets++;
            (idle ? this._idleQueue : this._queue).push(job);
            this._pump();
        } else if (job.idle && !idle) {
            // Fetched ahead of time, needed now: move it to the front lanes.
            job.idle = false;
            const at = this._idleQueue.indexOf(job);
            if (at >= 0) { this._idleQueue.splice(at, 1); this._queue.push(job); this._pump(); }
        }
        return job.promise;
    }

    resume() { this._pump(); }

    // Is a picture being fetched that somebody is waiting for?
    get busy() { return this._active > 0 || this._queue.length > 0; }

    _pump() {
        while (this._active < LANES && this._queue.length) this._run(this._queue.shift());
        // Ahead of time: the next stage before the ones after it.
        while (!this._queue.length && this._idleQueue.length && !this.wait()) {
            const soon = this._idleQueue.findIndex((j) => !j.later);
            if (this._activeIdle >= (soon < 0 ? LATER_LANES : IDLE_LANES)) break;
            this._run(this._idleQueue.splice(Math.max(0, soon), 1)[0]);
        }
    }

    async _run(job) {
        const lane = job.idle ? '_activeIdle' : '_active';
        this[lane]++;
        const ok = await this._loadOne(job);
        this[lane]--;
        this._jobs.delete(job.name);
        this.settledAssets++;
        if (ok) this._failed.delete(job.name);
        else this._failed.add(job.name);
        job.done(ok);
        this._pump();
    }

    // Give everything that failed another chance, once the network is back.
    retryFailed() {
        const names = [...this._failed];
        this._failed.clear();
        return this.load(names, { idle: true });
    }

    // Measure where the body-core sits horizontally so the hitbox can anchor
    // to the torso instead of the geometric bbox center. We weight toward the
    // UPPER body (the torso/head band) because that's the mass the 12px hitbox
    // is meant to cover; a gun, outstretched arm, or trailing leg lives lower
    // or to one side and would otherwise drag the geometric center off the
    // body. Returns the core's x-offset from bbox center, in logical pixels
    // (sprite is right-facing; sign flips with facing at draw time). Falls back
    // to 0 (geometric center) if the read fails (e.g. tainted canvas).
    _computeAnchorX(img, name = null) {
        try {
            const w = img.width, h = img.height;
            if (!w || !h) return 0;
            const off = document.createElement('canvas');
            off.width = w; off.height = h;
            const octx = off.getContext('2d', { willReadFrequently: true });
            octx.imageSmoothingEnabled = false;
            octx.drawImage(img, 0, 0);
            const data = octx.getImageData(0, 0, w, h).data;
            // Per-column opaque mass, and the silhouette's vertical extent so we
            // can restrict the centroid to the upper torso band.
            const colMass = new Float64Array(w);
            let minY = h, maxY = -1, minX = w, maxX = -1;
            for (let y = 0; y < h; y++) {
                for (let x = 0; x < w; x++) {
                    const a = data[(y * w + x) * 4 + 3];
                    if (a > 24) {
                        if (y < minY) minY = y;
                        if (y > maxY) maxY = y;
                        if (x < minX) minX = x;
                        if (x > maxX) maxX = x;
                    }
                }
            }
            if (maxY < 0) return 0;
            if (name) this.bounds.set(name, { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 });
            // Upper 62% of the silhouette = torso/head core. Weight those rows
            // fully; ignore the lower band (legs/gun-drop/trailing limbs).
            const coreBottom = minY + (maxY - minY) * 0.62;
            let sum = 0, total = 0;
            for (let y = minY; y <= maxY; y++) {
                if (y > coreBottom) break;
                for (let x = 0; x < w; x++) {
                    const a = data[(y * w + x) * 4 + 3];
                    if (a > 24) { colMass[x] += a; }
                }
            }
            for (let x = 0; x < w; x++) { sum += colMass[x] * x; total += colMass[x]; }
            if (total <= 0) return 0;
            const coreCenter = sum / total;
            return coreCenter - (w - 1) / 2;
        } catch {
            return 0;
        }
    }

    async _loadOne(job) {
        const { name, src } = job;
        for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
            if (attempt) {
                await wait(500 * 2 ** (attempt - 1));
                // No point spending retries while the connection is down. The first
                // try always goes out: the desktop app and the browser's own cache
                // need no connection.
                for (let s = 0; s < 60 && navigator.onLine === false; s++) await wait(500);
            }
            // A new address on retries steps around a "not found" the browser
            // may have cached from an earlier visit.
            const img = await fetchImage(attempt ? `${src}?retry=${attempt}` : src, job);
            if (img) {
                this.images.set(name, img);
                this.dims.set(name, { w: img.width, h: img.height });
                return true;
            }
        }
        // Non-fatal: the procedural renderer covers for this frame.
        console.warn(`could not load ${src}`);
        return false;
    }

    // Both of these need every pixel of the picture, so they are worked out the
    // first time someone asks and then kept. Doing it for all art while loading
    // cost half a second on a fast machine, nearly all of it on backdrops that
    // never use the answer.
    anchorOf(name) {
        if (!this.anchorX.has(name) && this.images.loaded(name) && !this.blank(name)) this.anchorX.set(name, this._computeAnchorX(this.images.get(name), name));
        return this.anchorX.get(name) || 0;
    }

    // The painted part of a sprite, or null if it is not loaded.
    boundsOf(name) {
        if (!this.bounds.has(name) && this.images.loaded(name) && !this.blank(name)) this._computeAnchorX(this.images.get(name), name);
        return this.bounds.get(name) || null;
    }

    // A smaller copy of a loaded picture. It gets a name of its own, so drawing,
    // tinting, sizes and outlines all work on it as on any other. Until the
    // picture has loaded this is just its own name.
    shrunk(name, factor) {
        if (factor === 1) return name;
        const small = `${name}@${factor}`;
        if (!this.images.loaded(small)) {
            const img = this.images.get(name);
            if (!img || this.blank(name)) return name;
            const copy = document.createElement('canvas');
            copy.width = Math.round(img.width * factor);
            copy.height = Math.round(img.height * factor);
            const c = copy.getContext('2d');
            c.imageSmoothingQuality = 'high';
            c.drawImage(img, 0, 0, copy.width, copy.height);
            // Solid or clear, like the art itself: half-clear edges look blurred.
            try {
                const px = c.getImageData(0, 0, copy.width, copy.height);
                for (let i = 3; i < px.data.length; i += 4) px.data[i] = px.data[i] > 120 ? 255 : 0;
                c.putImageData(px, 0, 0);
            } catch { /* unreadable canvas: keep the soft edge */ }
            this.images.set(small, copy);
            this.dims.set(small, { w: copy.width, h: copy.height });
        }
        return small;
    }

    // A large painting reduced once to the size it is shown at, to be drawn 1:1.
    // Every step halves the picture, so each painted pixel counts: shrinking a
    // 1536 px painting to 256 px in one go only looks at a few of them and turns
    // fine paintwork into sand. `crop` ({x,y,w,h}, in painting pixels) takes a
    // part of it. Returns null until the painting has arrived.
    fitted(name, w, h, crop = null) {
        w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h));
        const key = `${name}@${w}x${h}${crop ? `:${crop.x},${crop.y},${crop.w},${crop.h}` : ''}`;
        if (this.images.loaded(key)) return this.images.get(key);
        const img = this.images.get(name);
        if (!img) return null;
        const c = crop || { x: 0, y: 0, w: img.width, h: img.height };
        let from = img, sx = c.x, sy = c.y, sw = c.w, sh = c.h;
        for (;;) {
            const tw = Math.max(w, Math.ceil(sw / 2)), th = Math.max(h, Math.ceil(sh / 2));
            const step = document.createElement('canvas');
            step.width = tw; step.height = th;
            const g = step.getContext('2d');
            g.imageSmoothingEnabled = true;
            g.imageSmoothingQuality = 'high';
            g.drawImage(from, sx, sy, sw, sh, 0, 0, tw, th);
            from = step; sx = 0; sy = 0; sw = tw; sh = th;
            if (tw === w && th === h) break;
        }
        if (this.blank(name)) return from;
        this.images.set(key, from);
        this.dims.set(key, { w, h });
        return from;
    }

    // A soft round light, baked once per colour and size: strongest in the middle,
    // nothing at its rim. Meant to be added on top ('lighter').
    glow(r, g, b, radius) {
        const key = `glow@${r},${g},${b},${radius}`;
        if (this.images.loaded(key)) return this.images.get(key);
        const c = document.createElement('canvas');
        c.width = c.height = radius * 2;
        const x = c.getContext('2d'), light = x.createRadialGradient(radius, radius, 0, radius, radius, radius);
        light.addColorStop(0, `rgba(${r},${g},${b},0.6)`);
        light.addColorStop(0.45, `rgba(${r},${g},${b},0.2)`);
        light.addColorStop(1, `rgba(${r},${g},${b},0)`);
        x.fillStyle = light;
        x.fillRect(0, 0, radius * 2, radius * 2);
        this.images.set(key, c);
        return c;
    }

    has(name) { return this.images.has(name); }

    // Natural pixel width of a loaded sprite (0 if missing). Used by callers that
    // need to center a sprite whose width differs from a tile (e.g. the R652
    // lift car art is wider than its 1-tile collision column).
    width(name) { const img = this.images.get(name); return img ? img.width : 0; }

    // Natural pixel height of a loaded sprite (0 if missing). Lets callers
    // base-anchor a tall sprite (e.g. the EXIT doorway rises above its tile).
    height(name) { const img = this.images.get(name); return img ? img.height : 0; }

    draw(ctx, name, x, y, flipH = false, scale = 1) {
        const img = this.images.get(name);
        if (!img) return false;
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        if (flipH) {
            ctx.translate(Math.round(x) + img.width * scale, Math.round(y));
            ctx.scale(-1, 1);
            ctx.drawImage(img, 0, 0, img.width * scale, img.height * scale);
        } else {
            ctx.drawImage(img, Math.round(x), Math.round(y), img.width * scale, img.height * scale);
        }
        ctx.restore();
        return true;
    }
}

export const sprites = new SpriteSet();

// Scene backgrounds — big painted scenes (256x144 region) for the title screen
// and story pages. Loaded lazily, drawn full-width with letterboxing.
export const SCENE_MANIFEST = {
    'title_bg':     'scene_title.webp',
    // R729: the painted name of the game, and a small one for the main menu.
    'title_logo':       'title_logo.webp',
    'title_logo_small': 'title_logo_small.webp',
    // R729: Clippy on his reply card before every boss, with the gun he carries.
    'clippy_card_MG':       'clippy_card_mg.webp',
    'clippy_card_SHOTGUN':  'clippy_card_shotgun.webp',
    'clippy_card_SPREAD':   'clippy_card_spread.webp',
    'clippy_card_LASER':    'clippy_card_laser.webp',
    'clippy_card_FLAME':    'clippy_card_flame.webp',
    'clippy_card_HOMING':   'clippy_card_homing.webp',
    'clippy_card_THUNDER':  'clippy_card_thunder.webp',
    'clippy_card_CHAINSAW': 'clippy_card_chainsaw.webp',
    // R729: the six relics, for the choice between stages.
    'relic_glassEdge':   'relic_glass_edge.webp',
    'relic_hairTrigger': 'relic_hair_trigger.webp',
    'relic_adrenaline':  'relic_adrenaline.webp',
    'relic_juggernaut':  'relic_juggernaut.webp',
    'relic_berserker':   'relic_berserker.webp',
    'relic_featherfoot': 'relic_featherfoot.webp',
    'story_fired':  'scene_story_fired.webp',
    'story_home':   'scene_story_1_home.webp',
    'story_bomb':   'scene_story_2_bomb.webp',
    'story_boardroom': 'scene_story_boardroom.webp',
    'story_hill':   'scene_story_3_hill.webp',
    'story_list':   'scene_story_4_list.webp',
    'ending':       'scene_ending.webp',
    // R568m: post-Bonzi-defeat forced-alliance cinematic backdrops.
    'story_bonzi_realize': 'scene_bonzi_realize.webp',
    'story_bonzi_teamup':  'scene_bonzi_teamup.webp',
    // R733: his own run (tools/process-r733-bonzi.py)
    'story_bonzi_hired':   'scene_story_bonzi_hired.webp',
    'story_bonzi_tower':   'scene_story_bonzi_tower.webp',
    'epi_bonzi_beach':     'scene_epi_bonzi_beach.webp',
    'ending_bonzi':        'scene_ending_bonzi.webp',
    'bonzi_card':          'bonzi_card.webp',
    // Per-stage entrance cinematic cards — displayed between stage clear and
    // the next stage intro. Each shows Clippy arriving at the next location.
    // R226: card filenames retain their pre-renumber number-prefix for git
    // history; mapping by key (game.js STAGE_CARDS) is what shifts.
    // R292: new story slide — Clippy on the hilltop overlooking Microsoft.
    'story_tower':     'scene_story_tower.webp',
    // R293: Spindler FPS lab reveal card (stage 19 CORE BREACH).
    'card_spindler_lab': 'card_spindler_lab.webp',
    // R301: Mecha-Gates reveal card — towering mech over apocalyptic ruins.
    'card_mecha_reveal': 'card_mecha_reveal.webp',
    // R306: Mecha Approach beat-em-up street-card.
    'card_mecha_approach': 'card_mecha_approach.webp',
    'card_breakroom':  'card_stage2_breakroom.webp',
    'card_serverroom': 'card_stage3_serverroom.webp',
    'card_pipeline':   'card_stage4_pipeline.webp',
    'card_boardroom':  'card_stage4_boardroom.webp',
    'card_keynote':    'card_stage5_keynote.webp',
    'card_founder':    'card_stage6_founder.webp',
    'card_bossrush':   'card_stage7_bossrush.webp',
    'card_cloud':      'card_stage8_cloud.webp',
    'card_recyclebin': 'card_stage9_recyclebin.webp',
    // R400: dedicated painted cards for stages 11, 12, 13, 14 + a brand-new
    // stage 18 reality-distortion card. Previously stage 10 reused
    // card_gates_arena (Keynote setting — fine), 11 reused card_founder
    // (founder lair scene from stage 6 — wrong stage), 12 reused
    // card_bossrush (existing), 13 reused card_cloud (the keynote-bg
    // cloud variant — wrong art), 14 reused card_recyclebin (existing
    // stage 9 art). These v2 variants are NEW painted scenes that
    // match each stage's actual setting.
    'card_gates_arena_2026':  'card_stage10_gates_arena.webp',
    'card_founder_2026':      'card_stage11_founder.webp',
    'card_bossrush_2026':     'card_stage12_bossrush.webp',
    'card_cloud_2026':        'card_stage13_cloud.webp',
    'card_recyclebin_2026':   'card_stage14_recyclebin.webp',
    'card_reality_2026':      'card_stage18_reality.webp',
    // R424: Doom-stage cinematic cards. block11 = sewer clone-tank lab,
    // floor11 = burning corporate hallway with wheelchair silhouette.
    'card_doom_block11':      'card_doom_block11.webp',
    // R567l: bespoke HOLD THE LINE thumbnail — replaces the
    // card_serverroom reuse from R523.
    'card_holdtheline':       'card_holdtheline.webp',
    // R567m: 4 more bespoke stage cards filling gaps that were
    // either missing (stage 1) or sharing thumbnails with other stages
    // (9 shared 8, 22 shared 21, 24 shared 12).
    'card_jungle_2026':         'card_jungle_2026.webp',
    'card_keynote_corridor':    'card_keynote_corridor.webp',
    'card_mecha_gates_final':   'card_mecha_gates_final.webp',
    'card_bossrush_arena':      'card_bossrush_arena.webp',
    'card_doom_floor11':      'card_doom_floor11.webp',
    // R462: Doom arc bookends — intro before BLOCK 11, outro after FLOOR 11.
    'card_doom_arc_intro':    'card_doom_arc_intro.webp',
    'card_doom_arc_outro':    'card_doom_arc_outro.webp',
    // R281: Ballmer mini-arc cards — office approach, escape cinematic,
    // and arena boss-reveal. Used by STAGE_CARDS (game.js) for stages 6-7
    // and the boss-escapes cinematic between stage 5 and 6.
    'card_ballmer_office':  'card_ballmer_office.webp',
    'card_ballmer_escapes': 'card_ballmer_escapes.webp',
    'card_ballmer_arena':   'card_ballmer_arena.webp',
    // R291: Gates mini-arc cards — keynote corridor + escape + arena.
    'card_gates_escapes':   'card_gates_escapes.webp',
    'card_gates_arena':     'card_gates_arena.webp',
    // R357: Mecha trilogy cinematic cards — chopper appears over the
    // horizon between stage 20 and 21, then crashes between 21 and 22
    // (Mecha-Gates emerges from the wreckage).
    'card_chopper_horizon': 'card_chopper_horizon.webp',
    'card_chopper_crash':   'card_chopper_crash.webp',
    // R374: Mecha-Gates victory cinematic — painted scene of wrecked
    // mech with defeated Bill Gates pilot half-emerging, Clippy
    // triumphant on the rubble pile, burning skyline behind. Fires
    // between Mecha-Gates kill and the GAME_COMPLETE finale.
    'card_mecha_victory':   'card_mecha_victory.webp',
    // Boss intro cinematic backgrounds — painted villain stages shown
    // during the BOSS_INTRO scene. Keyed by boss code so _drawBossIntro
    // can look up the matching backdrop. Falls back to dim _drawPlay when
    // the asset is missing.
    'boss_intro_COPIER_3000':  'boss_intros/boss_intro_copier.webp',
    'boss_intro_SHREDDER':     'boss_intros/boss_intro_shredder.webp',
    'boss_intro_CTRL_ALT_DEL': 'boss_intros/boss_intro_bsod.webp',
    'boss_intro_BALLMER':      'boss_intros/boss_intro_boardroom.webp',
    // R197: GATES was mapped to founder.png, but GATES is stage 5 = KEYNOTE
    // theme. Each boss should get its own painted plate, so route GATES to
    // the keynote one and leave CLIPPY_2 on founder (its actual stage theme).
    'boss_intro_GATES':        'boss_intros/boss_intro_keynote.webp',
    'boss_intro_CLIPPY_2':     'boss_intros/boss_intro_founder.webp',
    'boss_intro_GAUNTLET':     'boss_intros/boss_intro_bossrush.webp',
    'boss_intro_ALGORITHM':    'boss_intros/boss_intro_algorithm.webp',
    // R177: Steve Jobs as the after-credits secret boss for the future
    // "Reality Distortion Field" stage. Painted portrait used for the
    // boss-intro cinematic + the scene-gallery thumbnail.
    'boss_intro_JOBS':         'boss_intros/boss_intro_jobs.webp',
    // R226: Dr. Spindler boss-intro plate. Re-uses the cinematic portrait
    // from boss_spindler_portrait.png (lab backdrop already baked in).
    'boss_intro_SPINDLER':     'boss_intros/boss_intro_spindler.webp',
    // R566f: CRTRON cinematic plate — stage 25 HOLD THE LINE boss.
    // Generated via Local Howl (gemini-pro) — drops the temporary
    // CTRL_ALT_DEL fallback that was used since R523.
    'boss_intro_SERVER_TOWER': 'boss_intros/boss_intro_server_tower.webp',
    // R359: post-game boss intros. R401: HELICOPTER + MECHA_GATES now
    // get dedicated painted boss-portrait plates (close-up Hind + the
    // Bill-Gates-piloted battle mech) instead of reusing the wide
    // cinematic-transition cards. GAUNTLET_FULL still reuses bossrush.
    'boss_intro_HELICOPTER':     'boss_intros/boss_intro_helicopter.webp',
    'boss_intro_MECHA_GATES':    'boss_intros/boss_intro_mecha_gates.webp',
    'boss_intro_GAUNTLET_FULL':  'boss_intros/boss_intro_bossrush.webp',
    // R424: Doom-mode boss intros — Spindler mini-boss (stage 23) and
    // post-game wheelchair final form (stage 16).
    'boss_intro_SPINDLER_UZIS':       'boss_intros/boss_intro_spindler_uzis.webp',
    'boss_intro_SPINDLER_WHEELCHAIR': 'boss_intros/boss_intro_spindler_wheelchair.webp',
    // R177: post-game epilogue beats. Clippy's redemption arc shown after
    // the main ending: laughing-stock → memes → 2026 comeback → wonders
    // about Siri. Cinematic plays only after the player has beaten the
    // game once (gated by achievements.unlocked has 'clear_game').
    'epi_laughingstock': 'scene_epi_1_laughingstock.webp',
    'epi_memes':         'scene_epi_2_memes.webp',
    'epi_comeback':      'scene_epi_3_comeback.webp',
    'epi_mac_siri':      'scene_epi_4_mac_siri.webp',
};

// Painted parallax backgrounds, one per stage theme. Loaded from assets/bg/.
// These are wide bitmap plates from gpt-image-2 — the parallax renderer scrolls
// them horizontally as the camera moves and tiles them seamlessly.
export const BG_MANIFEST = {
    'bg_jungle':       'bg_jungle.webp',
    // R374: painted boss-arena backdrops — distinct rooms swapped in
    // by the parallax engine while the BossLair is active. Reads as
    // "the boss has its own place", not "same stage with a wall".
    'bg_arena_copier':    'bg_arena_copier.webp',
    'bg_arena_shredder':  'bg_arena_shredder.webp',
    'bg_arena_cad':       'bg_arena_cad.webp',
    'bg_arena_boardroom': 'bg_arena_boardroom.webp',
    'bg_arena_keynote':   'bg_arena_keynote.webp',
    'bg_arena_founder':   'bg_arena_founder.webp',
    'bg_arena_spindler':  'bg_arena_spindler.webp',
    'bg_arena_algorithm': 'bg_arena_algorithm.webp',
    'bg_arena_jobs':      'bg_arena_jobs.webp',
    'bg_breakroom':    'bg_breakroom.webp',
    'bg_serverroom':   'bg_serverroom.webp',
    'bg_boardroom':    'bg_boardroom.webp',
    'bg_keynote':      'bg_keynote.webp',
    'bg_founder':      'bg_founder.webp',
    'bg_cloud':        'bg_cloud.webp',
    // R362: dark companions for the warm-lit themes (founder lair has
    // braziers, breakroom has fluorescents). Parallax engine auto
    // cross-fades when present — flickers the actual painted lights.
    'bg_founder_dark':   'bg_founder_dark.webp',
    'bg_breakroom_dark': 'bg_breakroom_dark.webp',
    // R402: dark companions for the remaining 5 themes. Derived
    // algorithmically from each painted bg (process-r362-dark-bg.py
    // detects warm window/fire pixels + dims them). Parallax engine
    // auto-picks <key>_dark variants when present.
    'bg_jungle_dark':     'bg_jungle_dark.webp',
    'bg_serverroom_dark': 'bg_serverroom_dark.webp',
    'bg_boardroom_dark':  'bg_boardroom_dark.webp',
    'bg_keynote_dark':    'bg_keynote_dark.webp',
    'bg_cloud_dark':      'bg_cloud_dark.webp',
    // R407: differentiated stage 22 bg — helicopter-crash crater scene
    // with crashed Hind wreckage, ruined Microsoft tower with a crashed
    // jet liner sticking out, lightning sky. Distinct from the cleaner
    // stage 20 bg_apocalypse_street.
    'bg_apocalypse_crater': 'bg_apocalypse_crater.webp',
    // R190: Stage 13 (Reality Distortion Field) — painted keynote-auditorium
    // backdrop with floating bondi-blue cube iMacs. Falls back to the
    // procedural REALITY palette if the asset isn't loaded.
    'bg_reality':    'bg_reality_distortion.webp',
    // R226: THE PIPELINE (stage 4). Two painted plates — sewer descent for
    // the first half, lab interior for the second. Parallax draws bg_sewer
    // by default; the lab swap happens partway through (see Level setup).
    'bg_sewer':      'bg_sewer.webp',
    'bg_sewer_lab':  'bg_sewer_lab.webp',
    // R472: FPS-stage 19 segment-3/4 backdrop — deep clone-grow corridor
    'bg_spindler_core_lab': 'bg_spindler_core_lab.webp',
    // R729: stage 6, third room: part of card_doom_floor11 with nobody in the lift
    'bg_office_lift': 'bg_office_lift.webp',
    // Ground tile bitmaps — used by level.js to texture solid blocks. Sampled.
    'ground_jungle':     'stage/ground_jungle.webp',
    'ground_breakroom':  'stage/ground_breakroom.webp',
    'ground_serverroom': 'stage/ground_serverroom.webp',
    'ground_boardroom':  'stage/ground_boardroom.webp',
    'ground_keynote':    'stage/ground_keynote.webp',
    'ground_founder':    'stage/ground_founder.webp',
    'ground_cloud':      'stage/ground_cloud.webp',
    // R311: painted ground tilesets for previously-procedural themes
    'ground_sewer':      'stage/ground_sewer.webp',
    'ground_reality':    'stage/ground_reality.webp',
    'ground_apocalypse': 'stage/ground_apocalypse.webp',
    // R311: painted platform tile strips (top-of-strip = playable surface)
    'plat_jungle':       'stage/plat_jungle.webp',
    'plat_sewer':        'stage/plat_sewer.webp',
    'plat_founder':      'stage/plat_founder.webp',
    'plat_keynote':      'stage/plat_keynote.webp',
    // R320: remaining platform strips. Every theme now painted.
    'plat_breakroom':    'stage/plat_breakroom.webp',
    'plat_serverroom':   'stage/plat_serverroom.webp',
    'plat_boardroom':    'stage/plat_boardroom.webp',
    'plat_cloud':        'stage/plat_cloud.webp',
    'plat_reality':      'stage/plat_reality.webp',
    'plat_apocalypse':   'stage/plat_apocalypse.webp',
    // r108 universal tile sprites — painted via Local Howl, processed
    // through process-v2-sprites.py. Render branches in level.js prefer
    // these when loaded and fall back to the procedural fillRect path
    // otherwise, so missing assets are non-fatal during boot.
    'tile_ladder':       'stage/tile_ladder.png',
    'tile_ladder_steel': 'stage/tile_ladder_steel.png',
    'tile_spike':        'stage/tile_spike.png',
    'tile_crate':        'stage/tile_crate.png',
    'tile_door':         'tile_door.webp',
    // R652: auto-lower lift — the moving deck car + the tileable shaft rail it
    // descends along. Painted, keyed white→alpha by
    // tools/process-r652-lift.py. level.js draws the rail down the shaft span
    // and the car at its live (moving) y.
    'tile_lift':         'tile_lift.webp',
    'tile_lift_rail':    'tile_lift_rail.webp',
    // R653: painted EXIT doorway. Replaces the generic "glowing slot" exit
    // render so the way to the next stage reads as a real door/portal, not a
    // glowing spot. Painted, keyed white→alpha by
    // tools/process-r653-exit.py. level.js base-anchors it on the EXIT tile.
    'tile_exit':         'stage/tile_exit.png',
};

// R729: the backdrops as the stages show them: joined so that they repeat without
// a cut, 224px high, made by tools/process-r729-stages.py. The paintings above are
// still there for cards, corridors and intros. `loopOf` gives the name to draw.
const LOOPS = ['bg_jungle', 'bg_breakroom', 'bg_serverroom', 'bg_boardroom', 'bg_keynote', 'bg_founder', 'bg_cloud',
    'bg_sewer', 'bg_sewer_lab', 'bg_apocalypse', 'bg_apocalypse_street', 'bg_apocalypse_crater', 'bg_arena_copier',
    'bg_arena_shredder', 'bg_arena_cad', 'bg_arena_boardroom', 'bg_arena_keynote', 'bg_arena_founder',
    'bg_arena_spindler', 'bg_arena_algorithm', 'bg_arena_jobs'];
const DARK_LOOPS = ['bg_jungle', 'bg_breakroom', 'bg_serverroom', 'bg_boardroom', 'bg_keynote', 'bg_founder',
    'bg_apocalypse', 'bg_apocalypse_street'];
for (const n of [...LOOPS, ...DARK_LOOPS.map((n) => `${n}_dark`)]) BG_MANIFEST[`${n}_loop`] = `loop/${n}.webp`;
BG_MANIFEST.bg_reality_loop = 'loop/bg_reality_distortion.webp';
BG_MANIFEST.boss_intro_GAUNTLET_loop = 'loop/boss_intro_bossrush.webp';
export const loopOf = (name) => (BG_MANIFEST[`${name}_loop`] ? `${name}_loop` : name);

// Manifest: what we expect on disk. Missing files are non-fatal.
// v2_*.png frames come from the new title-art-quality batch generated via
// gpt-image-2; pack_*.png are the prior pre-existing pack as fallback.
export const CLIPPY_MANIFEST = {
    ...R720_PLAYER_MANIFEST,
    ...R725_PLAYER_MANIFEST,
    // R179: v5 Clippy bodies — the canonical character. Each frame has the
    // iconic chrome-wire paperclip silhouette with the inner curl reading
    // as body, two large white googly eyes with angry black eyebrows, a
    // red Rambo headband with trailing ends, and black combat boots.
    // Generated as 1024x1536 painted PNGs via Local Howl gpt-image-2 and
    // processed through tools/process-r179-v5.py (BFS-flood knockout +
    // LANCZOS to 56px height). Replaces v3 (which had a baked rifle in
    // every pose) and v4 (which lost the face entirely).
    // R201: idle/shoot/aim/jump/crouch all routed to v6 run frames so the
    // painted rifle is visible in EVERY state. v5_idle.png was the original
    // armless idle pose, but the player kept seeing Clippy standing still
    // with no gun and a tiny procedural arm stub. The v6 frames lean
    // slightly forward but the rifle reads correctly at every aim band.
    // Frame 2 (passing-leg) is most "neutral" — used for idle + standing
    // shoot. Frame 1/3 (split-stride) carry over for the aim variants.
    // R600: real standing idle art from the friend's pose pack. Replaces the
    // v6_run_2 placeholder (a passing-leg run frame) that made Clippy look
    // like he was mid-stride while standing still. idle_up/down give a subtle
    // two-frame eye-line shift.
    'idle':            'friend/idle_up.png',
    'idle_alt':        'friend/idle_down.png',
    // R601: real walk cycle from the friend's pose pack (walk_1/2/3).
    // The engine plays a 4-frame cycle 1→2→3→2, so walk_2 is the passing
    // frame reused on beats 2 and 4. run_4/run_5 close the loop back through
    // the passing/lead frames without a duplicate-frame stutter. Replaces the
    // v6_run_* placeholder cycle.
    'run_1':           'friend/walk_1.png',
    'run_2':           'friend/walk_2.png',
    'run_3':           'friend/walk_3.png',
    'run_4':           'friend/walk_2.png',
    'run_5':           'friend/walk_1.png',
    // R263: back-facing Clippy sprites for the FPS arena (Contra-base
    // "into the screen" framing). Generated as a gpt-image-2 sheet,
    // sliced via tools/process-r263-r264-sprites.py.
    'clippy_back_idle':  'clippy_back_idle.png',
    'clippy_back_run_1': 'clippy_back_run_1.png',
    'clippy_back_run_2': 'clippy_back_run_2.png',
    'clippy_back_run_3': 'clippy_back_run_3.png',
    'clippy_back_run_4': 'clippy_back_run_4.png',
    // R729: the heroes from behind in the corridors, cut at the platform stages' size
    // with the body in the middle of every picture (tools/process-r729-corridor.py).
    'r729_back_clippy_idle':  'r729/corridor/clippy_idle.png',
    'r729_back_clippy_run_1': 'r729/corridor/clippy_run_1.png',
    'r729_back_clippy_run_2': 'r729/corridor/clippy_run_2.png',
    'r729_back_clippy_run_3': 'r729/corridor/clippy_run_3.png',
    'r729_back_clippy_run_4': 'r729/corridor/clippy_run_4.png',
    'r729_back_clippy_jump':  'r729/corridor/clippy_jump.png',
    'r729_back_clippy_hurt':  'r729/corridor/clippy_hurt.png',
    'r729_back_clippy_down':  'r729/corridor/clippy_down.png',
    ...Object.fromEntries(['idle', 'run_1', 'run_2', 'run_3', 'run_4', 'jump', 'hurt', 'down']
        .map((n) => [`r729_back_bonzi_${n}`, `r733/bonzi/back_${n}.png`])),
    // R711: Clippy victory pose — game-complete cameo (see _drawGameComplete).
    'clippy_victory':    'clippy_victory.png',
    // R264: FPS-arena enemy sprites — Dr. Spindler's lab theme.
    'lab_turret':        'lab_turret.png',
    'lab_grunt':         'r729/corridor/lab_runner.png',       // strip: 14 to 34 px tall, see _drawGrunts
    'lab_shield':        'lab_shield.png',
    'lab_core':          'lab_core.png',
    // R268: FPS-arena enemy sprites + backdrop — Ballmer office theme.
    'office_turret':     'office_turret.png',     // wall-mounted fax machine
    'office_grunt':      'r729/corridor/office_runner.png',    // suit with a monitor to throw, strip
    'office_drone':      'office_drone.png',      // desk-lamp shield drone
    'boss_ballmer_fps':  'boss_ballmer_fps.png',  // Ballmer w/ chair (core boss)
    'bg_office':         'bg_office.webp',         // corridor backdrop
    // R472: FPS-stage 6 segment-2 backdrop — exec wing corridor
    'bg_office_exec_floor': 'bg_office_exec_floor.webp',
    // R291: Gates FPS arc — keynote auditorium theme.
    'bg_keynote_corridor':      'bg_keynote_corridor.webp',
    'bg_keynote_corridor_dark': 'bg_keynote_corridor_dark.webp',
    // R472: FPS-stage 9 segment-3 backdrop — backstage dark theater
    'bg_keynote_backstage':     'bg_keynote_backstage.webp',
    'keynote_turret':      'keynote_turret.png',
    'keynote_grunt':       'r729/corridor/keynote_runner.png', // strip
    'keynote_drone':       'keynote_drone.png',
    'boss_gates_fps':      'boss_gates_fps.png',
    // R301: super-secret Mecha-Gates stage — post-apocalypse final boss.
    'bg_apocalypse':            'bg_apocalypse.webp',
    // R362: dark companion for the apocalypse rubble bg (stage 21
    // helicopter chase). Same cross-fade model as bg_apocalypse_street.
    'bg_apocalypse_dark':       'bg_apocalypse_dark.webp',
    // R729: the brawls (tools/process-r729-brawler.py), every figure at the one size it
    // is drawn at: how scavengers, bruisers and drones go down, what is left of a
    // machine, the helicopter, Ballmer in his suit and the pilot of MECHA-GATES. Pictures
    // that replace older ones have new file names: browsers keep the old files for a day.
    'r729_scavenger_fall':  'r729_scavenger_fall.png',
    'r729_scavenger_down':  'r729_scavenger_down.png',
    'r729_brawler_fall':    'r729_brawler_fall.png',
    'r729_brawler_down':    'r729_brawler_down.png',
    'r729_drone_down':      'r729_drone_down.png',
    'r729_scrap':           'r729_scrap.png',
    'r729_chopper_1':       'r729_chopper_1.png',
    'r729_chopper_2':       'r729_chopper_2.png',
    'r729_ballmer':         'r729_ballmer.png',
    'r729_ballmer_step':    'r729_ballmer_step.png',
    'r729_ballmer_fire':    'r729_ballmer_fire.png',
    'r729_ballmer_hurt':    'r729_ballmer_hurt.png',
    'r729_pilot':           'r729_pilot.png',
    'r729_pilot_step':      'r729_pilot_step.png',
    'r729_pilot_fire':      'r729_pilot_fire.png',
    'r729_pilot_hurt':      'r729_pilot_hurt.png',
    'r729_pilot_death':     'r729_pilot_death.png',
    // The wreck at the very front of the burning street, laid over the fighters
    'r729_street_front':      'r729_street_front.png',
    'r729_street_front_dark': 'r729_street_front_dark.png',
    'r729_brawl_bits':      'r729_brawl_bits.png',      // hit stars, enemy shot, disc, rubble, the new gun
    'boss_mecha_gates':    'r729_mecha_gates_1.png',
    // R366: painted multi-frame sprite sheets for beat-em-up enemies.
    // Generated via Local Howl gpt-image-2 + sliced to individual
    // frames. Renderer cycles 1→2(→3) based on enemy._animT.
    'boss_mecha_gates_1':  'r729_mecha_gates_1.png',
    'boss_mecha_gates_2':  'r729_mecha_gates_2.png',
    'boss_mecha_gates_3':  'r729_mecha_gates_3.png',
    // R306: beat-em-up Mecha Approach enemy sprites + street backdrop.
    'bg_apocalypse_street':      'bg_apocalypse_street.webp',
    // R362: dark-variant — same composition, lit windows dimmed + fires
    // muted. Cross-faded with the bright version in the beat-em-up
    // renderer so windows flicker + fires pulse on the ACTUAL painted
    // pixel positions (not random vector overlays).
    'bg_apocalypse_street_dark': 'bg_apocalypse_street_dark.webp',
    'scavenger':            'r729_scavenger_1.png',
    'scavenger_1':          'r729_scavenger_1.png',
    'scavenger_2':          'r729_scavenger_2.png',
    'scavenger_3':          'r729_scavenger_3.png',
    'drone':                'r729_drone_1.png',
    'drone_1':              'r729_drone_1.png',
    'drone_2':              'r729_drone_2.png',
    'helicopter':           'r729/bosses/chopper.png',
    'brawler':              'r729_brawler_1.png',
    'brawler_1':            'r729_brawler_1.png',
    'brawler_2':            'r729_brawler_2.png',
    'brawler_3':            'r729_brawler_3.png',
    // R269: FPS-arena electric barrier hazard — 4-frame pulse cycle
    // (full-on → crackling → off → powering up). Tiled across the corridor
    // at mid-depth when segment 3 is active.
    'barrier_1':         'barrier_1.png',
    'barrier_2':         'barrier_2.png',
    'barrier_3':         'barrier_3.png',
    'barrier_4':         'barrier_4.png',
    // R270: spinning floppy-disk projectile — 4-frame rotation cycle for
    // office_grunt shots (suits throwing disks like ninja stars).
    'floppy_1':          'floppy_1.png',
    'floppy_2':          'floppy_2.png',
    'floppy_3':          'floppy_3.png',
    'floppy_4':          'floppy_4.png',
    // R271: tumbling office chair — 4-frame rotation cycle for Ballmer's
    // chair-throw attack pattern.
    'chair_1':           'chair_1.png',
    'chair_2':           'chair_2.png',
    'chair_3':           'chair_3.png',
    'chair_4':           'chair_4.png',
    // R272: Microsoft HQ exterior — stage-intro backdrop for stage 16.
    'bg_microsoft_hq':      'bg_microsoft_hq.webp',
    'bg_microsoft_hq_dark': 'bg_microsoft_hq_dark.webp',
    // R202: per-weapon painted Clippy poses (single static frame each).
    // _frameForState routes RUN/idle to the right one when this.weapon !== 'MG'.
    // R689: repointed at grafts of the friend/ (Milos-style) firing_1 body
    // with each v6 weapon front recolored to the friend palette and pasted
    // at the grip — so holding a non-MG weapon no longer snaps the whole
    // body back to the old lighter-grey v6 art style. Keys stay 'v6_*' so
    // player.js weaponPose routing is untouched. Interim until native
    // per-weapon redraws land (MILOS_SPRITE_GAPS #2).
    'v6_shotgun':      'friend/weapon_shotgun.png',
    'v6_spread':       'friend/weapon_spread.png',
    'v6_laser':        'friend/weapon_laser.png',
    'v6_flame':        'friend/weapon_flame.png',
    'v6_homing':       'friend/weapon_homing.png',
    'v6_thunder':      'friend/weapon_thunder.png',
    'v6_chainsaw':     'friend/weapon_chainsaw.png',
    'chainsaw_attack_1': 'friend/chainsaw_attack_1.png',
    'chainsaw_attack_2': 'friend/chainsaw_attack_2.png',
    'chainsaw_attack_3': 'friend/chainsaw_attack_3.png',
    'chainsaw_attack_4': 'friend/chainsaw_attack_4.png',
    // R204: painted mid-air Clippy holding the rifle. v5_jump.png was
    // armless; the new v6_jump.png keeps the rifle visible mid-air so
    // jump-shooting matches the run/idle/aim states. Used for rising,
    // peak, and falling beats of the jump arc.
    // R339: 'jump' was aliased to v6_jump.png which is a shooting pose
    // (gun extended, muzzle visible). Made it look like Clippy was firing
    // mid-jump when he wasn't. New 'jump_neutral.png' has gun lowered
    // at his side — proper non-shooting jump pose. The 'jump_aim' alias
    // keeps pointing to v6_jump for the mid-air shoot pose.
    // R601/R602: real jump art from the friend's pose pack — jump_rise is the
    // tucked rising/peak pose (gun lowered), jump_fall the descending pose.
    // jump_aim (shoot held mid-air) uses walk_shoot_1: legs tucked + gun
    // extended w/ muzzle flash reads cleanly as airborne firing and is on
    // the same art style, unlike the old lighter-grey v6_jump overhead pose.
    'jump':            'friend/jump_rise.png',
    'jump_aim':        'friend/walk_shoot_1.png',
    // R353: 'fall' was still aliased to v6_jump.png (rifle-extended shoot
    // pose) which made Clippy look like he was firing mid-fall when he
    // wasn't. Use the neutral pose so non-firing falls match non-firing
    // jumps. Shooting-while-falling still hits the 'jump_aim' branch.
    'fall':            'friend/jump_fall.png',
    // R668: dedicated apex pose — on disk since the pose pack landed but
    // never wired; the jump arc reused jump_rise at the peak.
    'jump_peak':       'friend/jump_peak.png',
    // R601: real spin-jump rotation from the friend's Jump-Double sequence
    // (frames 4/5 = the tucked mid-flip and inverted beats). The engine
    // cycles ['jump', spin_1, spin_2, spin_1] off spinAngle, so these two
    // carry the 90°/180° rotation read. Replaces the v2 spin placeholders.
    'spin_1':          'friend/spin_1.png',
    'spin_2':          'friend/spin_2.png',
    // R601: real crouch art from the friend's pose pack. crouch_up is the
    // settled crouch (eyes level), crouch_down the lower compressed pose
    // reused for the shoot variants so a single read carries firing too.
    'crouch':          'friend/crouch_up.png',
    'crouch_shoot':    'friend/crouch_down.png',
    'crouch_shoot_2':  'friend/crouch_down.png',
    'crouch_shoot_3':  'friend/crouch_down.png',
    // R601: real prone/crawl art from the friend's pose pack. crawl_1 is the
    // neutral prone frame; crawl_shoot_1 the gun-extended crawl frame for the
    // firing variant. Both are the wide low silhouette the prone states expect.
    'prone':           'friend/crawl_1.png',
    'prone_shoot':     'friend/crawl_shoot_1.png',
    'prone_heavy':     'friend/crawl_shoot_1.png',
    // R668: second crawl beats — on disk since the pose pack landed but
    // never wired, so crawling was a static single frame.
    'prone_2':         'friend/crawl_2.png',
    'prone_shoot_2':   'friend/crawl_shoot_2.png',
    // R602: dedicated slide pose from the friend's pack (slide-2 = the low
    // streaked slide). Previously SLIDE/ROLL collapsed onto the flat prone
    // crawl frame, which read as "lying down" rather than "sliding". slide
    // is the fast low read; slide_brace (slide-1, gun up) is the recovery/
    // brace frame at the tail of the slide.
    'slide':           'friend/slide.png',
    'slide_brace':     'friend/slide_brace.png',
    // R169: route run-shoot / aim-band / jump-aim back through the CLEAN
    // v3 body sprites. The old v2_* variants have a rifle baked into the
    // pose, so when _drawAimArm composited the separate weapon sprite on
    // top the player would see two weapons + the baked one wouldn't rotate
    // to follow aim. Pointing these to v3_* means the body stays clean and
    // the procedural arm is the only weapon visible.
    // R601: real walk-and-fire art from the friend's pose pack
    // (walk_shoot_1/2/3 = the gun-extended frame of each recoil pair). Legs
    // still cycle while firing; the rifle is painted into every frame so no
    // separate weapon overlay is needed. _frameForState reads 1..3 only.
    'run_shoot_1':     'friend/walk_shoot_1.png',
    'run_shoot_2':     'friend/walk_shoot_2.png',
    'run_shoot_3':     'friend/walk_shoot_3.png',
    'run_shoot_4':     'friend/walk_shoot_2.png',
    // R201: shoot + aim band — point at v6 frames with the rifle baked
    // in. Same painted body as the run cycle so the silhouette stays
    // consistent between RUN and standing-shoot. Aim variants will all
    // show the rifle held forward — the bullet origin/_drawAimArm
    // procedural overlay is now disabled (rifle is in the sprite).
    // R600: real standing-fire art from the friend's pose pack (firing_1/2).
    // Replaces the v6_run_2 placeholder that made every aim band reuse a
    // washed-out neutral run frame. Straight-ahead only for now — aim_up /
    // aim_diag still use the old frames until angled firing poses are cut.
    'shoot':           'friend/firing_1.png',
    'shoot_alt':       'friend/firing_2.png',
    'aim':             'friend/firing_1.png',
    // R645: dedicated angled-firing art from the friend's pose pack — barrel
    // straight up, up-45, and down-45, each muzzle-flashing and facing right.
    // Replaces the firing_1 fallback now that the real angled poses exist.
    'aim_up':          'friend/aim_up.png',
    'aim_diag':        'friend/aim_diag.png',
    'aim_diag_down':   'friend/aim_diag_down.png',
    // R601: real climbing art from the friend's pose pack — two-frame
    // hand-over-hand cycle. Tall narrow silhouette for ladders/ropes.
    'climb_1':         'friend/climb_1.png',
    'climb_2':         'friend/climb_2.png',
    // R602: route cover to the friend's crouch/brace poses. The old
    // pack_cover_* frames were a cruder, off-style art set. COVER state
    // already renders 'crouch'; these keys stay in sync so any cover read
    // stays on-style.
    'cover':           'friend/crouch_up.png',
    'cover_shoot':     'friend/slide_brace.png',
    // R601: real damaged/hurt art from the friend's pose pack ("Low HP").
    // lowhp_down is the staggered/recoil read used for the hit + first death
    // beat; lowhp_up the upright wince used for the lingering hurt pose.
    'hurt':            'friend/lowhp_up.png',
    // R668: the staggered/recoil read for the first beat of a hit —
    // R645 freed it from death-frame duty and left it unreferenced.
    'hurt_stagger':    'friend/lowhp_down.png',
    // R602: backdash uses the friend's gun-up brace pose (the facing flip
    // mirrors it for the dash direction) instead of the old v2_backdash
    // frame, which carried an un-knocked-out grey background box.
    'backdash':        'friend/slide_brace.png',
    // R645: real 3-beat death sequence from the friend's pose pack. hit =
    // muzzle-blast at the chest, still standing; explode = full fireball with
    // the body gone; burning = the settled smoking-rubble pile. Replaces the
    // lowhp_down stand-in + the single recycled v2_death frame.
    'death_hit':       'friend/death_hit.png',
    'death_explode':   'friend/death_explode.png',
    'death_burning':   'friend/death_burning.png',
    // R152: ledge-grab poses — hang from edge, mid-pullup, settled atop.
    // R602: ledge poses derive from the friend's climb cycle (climb_1 = grip/
    // hang read, climb_2 = mid-pull) so the ledge-grab matches the on-style
    // climb art instead of the older flat-grey ledge frames. The settled-
    // on-top beat reuses crouch_up.
    'ledge_hang':      'friend/climb_1.png',
    'ledge_climb_1':   'friend/climb_2.png',
    'ledge_climb_2':   'friend/crouch_up.png',
};

// R155: composited weapon-overlay sprites. Each PNG is drawn at Clippy's
// grip point, rotated to aim direction, and flipped vertically when
// facing left so the gun bottom stays down. R178 rollback: weapon_mg
// overlay disabled while v3 body sprites are restored — v3 bakes a
// rifle into the pose, so loading arm_mg.png on top would double up.
// When v5 lands with armless bodies AND a proper Clippy face, re-add
// 'weapon_mg': 'arm_mg.png' to wire the overlay back in.
export const WEAPON_MANIFEST = {
    'weapon_shotgun':   'r729/player/weapon_shotgun.png',
    'weapon_spread':    'r729/player/weapon_spread.png',
    'weapon_laser':     'r729/player/weapon_laser.png',
    'weapon_flame':     'r729/player/weapon_flame.png',
    'weapon_homing':    'r729/player/weapon_homing.png',
    'weapon_thunder':   'r729/player/weapon_thunder.png',
    'weapon_chainsaw':  'r729/player/weapon_chainsaw.png',
    // R729: 14x8 icons of the same paintings, for the HUD.
    ...Object.fromEntries(['mg', 'shotgun', 'spread', 'laser', 'flame', 'homing', 'thunder', 'chainsaw', 'banana']
        .map((gun) => [`weapon_icon_${gun}`, `r729/player/weapon_icon_${gun}.png`])),
};

// R646: painted projectile/effect sprites that REPLACE the procedural
// canvas-drawn bullets in player.js. Every entry is optional — the bullet
// renderer gates each sprite branch behind `sprites.has(key)` and falls
// through to the existing procedural draw when the asset is absent, so a
// missing file is a no-op (game renders exactly as before). Files don't
// exist yet; loadAll() resolves missing images to `false` without throwing.
//
// All sprites point RIGHT; the renderer rotates to the velocity vector and
// mirrors when facing left. Sizes are target in-game pixels (small).
//   proj_bullet      — shared MG/Spread/Shotgun pellet (~4-6px). _2 = optional flicker frame.
//   proj_laser       — cyan dart (~5-8px). _2 = optional flicker frame.
//   proj_missile_1/2 — homing RPG missile w/ exhaust flicker (~12-16px).
//   fx_explosion_1..4 — homing impact burst (~24-32px), played in sequence.
//   fx_flames        — the flamethrower: 20px cells, a row for each age from jet to smoke,
//                      four different flames in each (see Player._drawFlame).
//   fx_spark_1..3    — star where a shot lands; fx_spark_cold_* for laser and thunder.
//   fx_muzzle_1..3   — generic muzzle flash at barrel (~8-14px).
//   fx_muzzle_shotgun_1..3 — fatter orange shotgun flash (optional override).
// Only the DELIVERED sprites belong here — loadAll() fetches every entry, so a
// key for a not-yet-shipped file 404s and trips probes that assert a clean
// console. The renderer gates each branch on sprites.has(), so a missing key
// just falls back to procedural draw. When Milos ships a new batch, move its
// keys up from the PENDING block below into this object.
//   Delivered 2026-06-22: bullet (MG/Spread/Shotgun) + 4-frame flame.
//   Delivered 2026-06-24: laser dart (2 frames), homing missile (2 frames),
//     missile-impact explosion (4 frames; source shipped 5 but SpriteBurst is
//     fixed at 4), generic muzzle flash (2 frames; MuzzleFlash auto-counts).
//   Delivered 2026-06-25: laser dart redesign (compact cyan star-burst spark,
//     pure asset swap of proj_laser/_2), shotgun-specific muzzle flash (2 frames,
//     fatter/longer orange blast; player.js requests it for SHOTGUN).
export const PROJECTILE_MANIFEST = {
    'proj_bullet':           'proj_bullet.png',
    'proj_bullet_2':         'proj_bullet_2.png',
    'fx_flames':             'r729/player/fx_flames.png',
    'fx_spark_1':            'r729/player/fx_spark_1.png',
    'fx_spark_2':            'r729/player/fx_spark_2.png',
    'fx_spark_3':            'r729/player/fx_spark_3.png',
    'fx_spark_cold_1':       'r729/player/fx_spark_cold_1.png',
    'fx_spark_cold_2':       'r729/player/fx_spark_cold_2.png',
    'fx_spark_cold_3':       'r729/player/fx_spark_cold_3.png',
    'proj_laser':            'r729/player/proj_laser.png',
    'proj_laser_2':          'r729/player/proj_laser_2.png',
    'proj_missile_1':        'r729/player/proj_missile_1.png',
    'proj_missile_2':        'r729/player/proj_missile_2.png',
    'fx_explosion_1':        'fx_explosion_1.png',
    'fx_explosion_2':        'fx_explosion_2.png',
    'fx_explosion_3':        'fx_explosion_3.png',
    'fx_explosion_4':        'fx_explosion_4.png',
    'fx_muzzle_1':           'fx_muzzle_1.png',
    'fx_muzzle_2':           'fx_muzzle_2.png',
    'fx_muzzle_shotgun_1':   'fx_muzzle_shotgun_1.png',
    'fx_muzzle_shotgun_2':   'fx_muzzle_shotgun_2.png',
};

// R729: the small pictures of the HUD (tools/process-r729-hud.py): icons for the bars at
// the top, and the head of whoever is playing for when it gets dangerous. The weapon
// icons are 14x8 cuts of the same paintings as the guns in his hands.
export const HUD_MANIFEST = {
    ...Object.fromEntries(['grenade', 'tag', 'key', 'life', 'chair', 'rubble'].map((n) => [`hud_${n}`, `r729/hud/${n}.png`])),
    ...Object.fromEntries(['hurt', 'low', 'rage'].flatMap((n) => [
        [`face_clippy_${n}`, `r729/hud/face_clippy_${n}.png`], [`face_bonzi_${n}`, `r733/bonzi/face_${n}.png`]])),
    hud_life_bonzi: 'r733/bonzi/life.png',
    ...Object.fromEntries(['mg', 'shotgun', 'spread', 'laser', 'flame', 'homing', 'thunder', 'chainsaw', 'banana']
        .map((n) => [`weapon_icon_${n}`, `r729/player/weapon_icon_${n}.png`])),
};

// R568c (slice 3): Bonzi Buddy sprites for co-op P2. Generated via Local Howl
// gemini-pro and processed through the standard chroma-knockout pipeline.
// All Bonzi keys are prefixed `bonzi_` to keep them isolated from CLIPPY_MANIFEST
// (the renderer picks one set or the other based on `activePlayerIdx`).
// Missing assets fall through to a procedural purple-gorilla silhouette so the
// game stays playable even mid-asset-gen.
export const BONZI_MANIFEST = {
    'bonzi_idle':        'bonzi_idle.png',
    'bonzi_run_1':       'bonzi_run_1.png',
    'bonzi_run_2':       'bonzi_run_2.png',
    'bonzi_run_3':       'bonzi_run_3.png',
    'bonzi_run_4':       'bonzi_run_4.png',
    'bonzi_run_5':       'bonzi_run_1.png',
    'bonzi_jump':        'bonzi_jump.png',
    'bonzi_fall':        'bonzi_fall.png',
    'bonzi_hurt':        'bonzi_hurt.png',
    'bonzi_charge':      'bonzi_charge.png',
    'bonzi_back_idle':   'bonzi_back_idle.png',
    'bonzi_back_run_1':  'bonzi_back_run_1.png',
    'bonzi_back_run_2':  'bonzi_back_run_2.png',
    'bonzi_portrait':    'bonzi_portrait.png',
    'bonzi_boss_plate':  'bonzi_boss_plate.png',
    // R568l: full animation parity with Clippy — 16 additional pose sprites
    // covering aim variants, crouch/crouch-shoot, run-shoot cycle, spin-jump
    // rotation, full death sequence, backdash, and ledge climb.
    'bonzi_idle_alt':       'bonzi_idle_alt.png',
    'bonzi_aim_up':         'bonzi_aim_up.png',
    'bonzi_aim_diag':       'bonzi_aim_diag.png',
    'bonzi_crouch':         'bonzi_crouch.png',
    'bonzi_crouch_shoot':   'bonzi_crouch_shoot.png',
    'bonzi_run_shoot_1':    'bonzi_run_shoot_1.png',
    'bonzi_run_shoot_2':    'bonzi_run_shoot_2.png',
    'bonzi_run_shoot_3':    'bonzi_run_shoot_3.png',
    'bonzi_spin_1':         'bonzi_spin_1.png',
    'bonzi_spin_2':         'bonzi_spin_2.png',
    'bonzi_death_hit':      'bonzi_death_hit.png',
    'bonzi_death_explode':  'bonzi_death_explode.png',
    'bonzi_death_burning':  'bonzi_death_burning.png',
    'bonzi_backdash':       'bonzi_backdash.png',
    'bonzi_ledge_hang':     'bonzi_ledge_hang.png',
    'bonzi_ledge_climb_1':  'bonzi_ledge_climb_1.png',
    'bonzi_ledge_climb_2':  'bonzi_ledge_climb_2.png',
    // R568k: painted FX assets that replace procedural canvas-drawn effects.
    // 19 sprites covering banana goo states, GAZE reticule, POPUP STORM
    // window variants, DIAL-UP SCREAM expanding rings, CRYING TANTRUM tear
    // animation, and the boss-form Bonzi sprite (red-eyed antagonist pose).
    // R734: bananas, yellow. The four of the flying one are a sixteenth of a turn apart.
    'banana_flight':     'r734/bonzi/banana_1.png',
    'banana_flight_2':   'r734/bonzi/banana_2.png',
    'banana_flight_3':   'r734/bonzi/banana_3.png',
    'banana_flight_4':   'r734/bonzi/banana_4.png',
    'banana_stuck':      'r734/bonzi/stuck.png',
    'banana_pulse':      'r734/bonzi/swollen.png',
    'banana_detonate':   'r734/bonzi/hot.png',
    'banana_burst_1':    'r734/bonzi/burst_1.png',
    'banana_burst_2':    'r734/bonzi/burst_2.png',
    'banana_burst_3':    'r734/bonzi/burst_3.png',
    'gaze_reticule':     'gaze_reticule.png',
    'popup_warning':     'r729/player/popup_warning.png',
    'popup_visitor':     'r729/player/popup_visitor.png',
    'popup_virus':       'r729/player/popup_virus.png',
    'popup_singles':     'r729/player/popup_singles.png',
    'scream_ring_1':     'r729/player/scream_ring_1.png',
    'scream_ring_2':     'r729/player/scream_ring_2.png',
    'scream_ring_3':     'r729/player/scream_ring_3.png',
    'scream_ring_4':     'r729/player/scream_ring_4.png',
    'tear_1':            'tear_1.png',
    'tear_2':            'tear_2.png',
    'tear_3':            'tear_3.png',
    'tear_4':            'tear_4.png',
    'boss_bonzi_idle':   'r729/bosses/bonzi.png',
};

export const ENEMY_MANIFEST = {
    // v2 painted enemies — prefer these; fall through to procedural if 404.
    // The r96 swap to *_painted.png 64x64 was reverted: visual review showed
    // the downscaled high-res alts lost too much detail and read as ambiguous
    // blobs in-game (folder looked like a shoe). The painted PNGs stay on disk
    // for future iteration at a different scale or with sharper source art.
    // r105/r106: per-state painted enemy frames. All 4 grunt types now
    // have full walk/attack/hurt/death animation sets — each enemy reads
    // visibly different in each gameplay action (jaws wide on attack,
    // crumpled on hurt, shredded on death) instead of one static pose.
    // R729: each of the four is one painting, taken apart at its joints and cut
    // once (tools/process-r729-enemies.py), so every pose is the same creature.
    'folder':           'r729/enemies/folder.png',
    'folder_walk_2':    'r729/enemies/folder_walk_2.png',
    'folder_walk_3':    'r729/enemies/folder_walk_3.png',
    'folder_attack':    'r729/enemies/folder_attack.png',
    'folder_hurt':      'r729/enemies/folder_hurt.png',
    'stapler':          'r729/enemies/stapler.png',
    'stapler_walk_1':   'r729/enemies/stapler_walk_1.png',
    'stapler_walk_2':   'r729/enemies/stapler_walk_2.png',
    'stapler_attack':   'r729/enemies/stapler_attack.png',
    'stapler_hurt':     'r729/enemies/stapler_hurt.png',
    'cabinet':          'r729/enemies/cabinet.png',
    'cabinet_walk_1':   'r729/enemies/cabinet_walk_1.png',
    'cabinet_walk_2':   'r729/enemies/cabinet_walk_2.png',
    'cabinet_walk_3':   'r729/enemies/cabinet_walk_3.png',
    'cabinet_walk_4':   'r729/enemies/cabinet_walk_4.png',
    'cabinet_attack':   'r729/enemies/cabinet_attack.png',
    'cabinet_hurt':     'r729/enemies/cabinet_hurt.png',
    'holepunch':        'r729/enemies/holepunch.png',
    // R346: painted sprites for the 3 R325 grunt-behaviors. Previously
    // these enemies reused folder/holepunch/cabinet art, so they looked
    // identical to existing grunts despite having different attack patterns.
    'dive_bomber':      'dive_bomber.png',
    'summoner':         'summoner.png',
    'shielder':         'shielder.png',
    // R347: painted dying-Clippy NPC for the R332 ambient_props system.
    // Replaces the procedural 4-pixel grey blob with a wounded paperclip
    // silhouette + corpse on the ground.
    'clippy_dying_stagger': 'clippy_dying_stagger.png',
    'clippy_dying_dead':    'clippy_dying_dead.png',
    // R410: painted flame frames for the ambient_props `fire` kind.
    // Replaces the rgba fillRect flame with a real animated SNES flame.
    // 4 frames cycle at 8f each → 32f loop.
    'ambient_fire_1':       'ambient_fire_1.png',
    'ambient_fire_2':       'ambient_fire_2.png',
    'ambient_fire_3':       'ambient_fire_3.png',
    'ambient_fire_4':       'ambient_fire_4.png',
    // R416: painted 4-frame explosion sheet — used by particles.explosion()
    // for boss kills + carpet bombs + payoff bursts.
    'ambient_explosion_1':  'ambient_explosion_1.png',
    'ambient_explosion_2':  'ambient_explosion_2.png',
    'ambient_explosion_3':  'ambient_explosion_3.png',
    'ambient_explosion_4':  'ambient_explosion_4.png',
    // R423e: Doom-mode painted assets (raycaster textures, billboards, HUD).
    // Wall textures — opaque 64×64 textured tiles indexed by WALL_LIGHT id.
    'doom_wall_1': 'doom_wall_1.png',   // cubicle (TEAMWORK poster)
    'doom_wall_2': 'doom_wall_2.png',   // exec wood door (OFFICE plaque)
    'doom_wall_3': 'doom_wall_3.png',   // glass with server racks behind
    'doom_wall_4': 'doom_wall_4.png',   // bathroom tile w/ cracks
    'doom_wall_5': 'doom_wall_5.png',   // red vending (OUT OF ORDER)
    // R538b: extra wall textures via Local Howl — added to procedural
    // substitution pool in R537 for cubicle baseline variety.
    'doom_wall_6': 'doom_wall_6.png',   // water cooler with blue jug + spigots
    'doom_wall_7': 'doom_wall_7.png',   // boxy late-90s office copier
    'doom_wall_8': 'doom_wall_8.png',   // red fire extinguisher in recessed cradle
    'doom_wall_9': 'doom_wall_9.png',   // open server rack with cable spaghetti
    'doom_wall_10': 'doom_wall_10.png', // cheesy PERSISTENCE eagle poster
    'doom_wall_11': 'doom_wall_11.png', // chaotic sticky-note wall (FIX BUG, etc)
    // R587: four more office faces for corridor variety.
    'doom_wall_12': 'doom_wall_12.png', // dry-erase whiteboard (SHIP IT burndown)
    'doom_wall_13': 'doom_wall_13.png', // window blinds w/ sickly dusk glow
    'doom_wall_14': 'doom_wall_14.png', // cork bulletin board (memos + polaroid)
    'doom_wall_15': 'doom_wall_15.png', // brushed-steel elevator doors (FLOOR 11)
    // R729: what a player can use. Rows 3 to 11 of the door are its lamp, lit in the key's colour.
    'doom_blast_door':  'doom_blast_door.png',
    'doom_switch_up':   'doom_switch_up.png',
    'doom_switch_down': 'doom_switch_down.png',
    // Enemy + boss billboards
    'doom_clone': 'doom_clone.png',
    'doom_boss_spindler_uzis': 'r723/doom-spindler/uzis_idle.png',
    'doom_boss_spindler_wheelchair': 'r723/doom-spindler/wheelchair_idle.png',
    // First-person weapon HUD frames
    'doom_weapon_mg': 'doom_weapon_mg.png',
    'doom_weapon_shotgun': 'doom_weapon_shotgun.png',
    'doom_weapon_chainsaw': 'doom_weapon_chainsaw.png',
    'doom_weapon_bfg': 'doom_weapon_bfg.png',
    // R463: painted fire-pose + recover-pose for each weapon
    'doom_weapon_mg_fire': 'doom_weapon_mg_fire.png',
    'doom_weapon_mg_recover': 'doom_weapon_mg_recover.png',
    'doom_weapon_shotgun_fire': 'doom_weapon_shotgun_fire.png',
    'doom_weapon_shotgun_recover': 'doom_weapon_shotgun_recover.png',
    'doom_weapon_chainsaw_fire': 'doom_weapon_chainsaw_fire.png',
    'doom_weapon_chainsaw_recover': 'doom_weapon_chainsaw_recover.png',
    'doom_weapon_bfg_fire': 'doom_weapon_bfg_fire.png',
    'doom_weapon_bfg_recover': 'doom_weapon_bfg_recover.png',
    // R464: clone 4-frame walk + attack + hurt + boss-fire variants
    'doom_clone_walk_1': 'doom_clone_walk_1.png',
    'doom_clone_walk_2': 'doom_clone_walk_2.png',
    'doom_clone_walk_3': 'doom_clone_walk_3.png',
    'doom_clone_walk_4': 'doom_clone_walk_4.png',
    'doom_clone_attack': 'doom_clone_attack.png',
    'doom_clone_hurt': 'doom_clone_hurt.png',
    'doom_boss_spindler_uzis_fire': 'doom_boss_spindler_uzis_fire.png',
    'doom_boss_spindler_wheelchair_fire': 'doom_boss_spindler_wheelchair_fire.png',
    // R729: things on the floor, painted (keys, health, ammo, weapon pickups, barrel)
    'doom_barrel': 'doom_barrel.png',
    'doom_shells': 'doom_shells.png',
    'doom_key_red': 'doom_key_red.png',
    'doom_key_yellow': 'doom_key_yellow.png',
    'doom_key_blue': 'doom_key_blue.png',
    'doom_health': 'doom_health.png',
    'doom_ammo': 'doom_ammo.png',
    'doom_pickup_shotgun': 'doom_pickup_shotgun.png',
    'doom_pickup_chainsaw': 'doom_pickup_chainsaw.png',
    'doom_pickup_bfg': 'doom_pickup_bfg.png',
    // R431: floor + ceiling textures per theme.
    'doom_floor_carpet':    'doom_floor_carpet.png',
    'doom_floor_concrete':  'doom_floor_concrete.png',
    'doom_ceiling_office':  'doom_ceiling_office.png',
    'doom_ceiling_sewer':   'doom_ceiling_sewer.png',
    // His face in the status bar: fresh (he glances left and right), worse with every
    // heart, furious, and berserk (rage at the last heart).
    ...Object.fromEntries(['full', 'left', 'right', 'hurt1', 'hurt2', 'bloody_med', 'bloody_heavy', 'rage', 'berserk']
        .flatMap((n) => [[`doom_face_${n}`, `r729/hud/status_${n}.png`], [`r733_bonzi_face_${n}`, `r733/bonzi/status_${n}.png`]])),
    // The same guns in Bonzi's arms (tools/process-r733-bonzi.py).
    ...Object.fromEntries(['mg', 'shotgun', 'chainsaw', 'bfg'].flatMap((g) => ['', '_fire', '_recover']
        .map((s) => [`r733_bonzi_weapon_${g}${s}`, `r733/bonzi/weapon_${g}${s}.png`]))),
    'holepunch_walk_2': 'r729/enemies/holepunch_walk_2.png',
    'holepunch_attack': 'r729/enemies/holepunch_attack.png',
    'holepunch_hurt':   'r729/enemies/holepunch_hurt.png',
    // Bosses (painted PNGs already in place)
    // r99: painted bosses re-integrated through process-v2-sprites.py
    // (white-bg corners auto-detected and knocked out, crop tight, downscale
    // to 96h). Original 60x60 boss_*.png files kept on disk as rollback.
    // R711: each boss now ships a full idle/fire/hurt/death set. idle -> the
    // _painted base key below; fire/hurt/death land on the variant keys the
    // boss draw auto-appends (enemies.js: _fireFlash -> _fire, hitFlash ->
    // _hurt, dyingShortly -> _death). Previously only Spindler had the set.
    // R729: all of them cut again on the paintings' own pixel grid, one scale per
    // boss, looking right, the body on the middle column. Ballmer and Gates have no
    // _death: they get away (_run, _run_2), and Ballmer leaves his chair behind, or
    // they are gone in a flash of light, as Jobs is (EnemyManager.tickFallen).
    'boss_COPIER_3000':       'r729/bosses/copier_idle.png',
    'boss_COPIER_3000_fire':  'r729/bosses/copier_fire.png',
    'boss_COPIER_3000_hurt':  'r729/bosses/copier_hurt.png',
    'boss_COPIER_3000_death': 'r729/bosses/copier_death.png',
    'boss_SHREDDER':          'r729/bosses/shredder_idle.png',
    'boss_SHREDDER_fire':     'r729/bosses/shredder_fire.png',
    'boss_SHREDDER_hurt':     'r729/bosses/shredder_hurt.png',
    'boss_SHREDDER_death':    'r729/bosses/shredder_death.png',
    'boss_CTRL_ALT_DEL':      'r729/bosses/cad_idle.png',
    'boss_CTRL_ALT_DEL_fire':  'r729/bosses/cad_fire.png',
    'boss_CTRL_ALT_DEL_hurt':  'r729/bosses/cad_hurt.png',
    'boss_CTRL_ALT_DEL_death': 'r729/bosses/cad_death.png',
    'boss_BALLMER':           'r729/bosses/ballmer_idle.png',
    'boss_BALLMER_fire':      'r729/bosses/ballmer_fire.png',
    'boss_BALLMER_hurt':      'r729/bosses/ballmer_hurt.png',
    'boss_BALLMER_run':       'r729/bosses/ballmer_run.png',
    'boss_BALLMER_run_2':     'r729/bosses/ballmer_run_2.png',
    'boss_BALLMER_left':      'r729/bosses/ballmer_chair.png',
    'boss_GATES':             'r729/bosses/gates_idle.png',
    'boss_GATES_fire':        'r729/bosses/gates_fire.png',
    'boss_GATES_hurt':        'r729/bosses/gates_hurt.png',
    'boss_GATES_run':         'r729/bosses/gates_run.png',
    'boss_GATES_run_2':       'r729/bosses/gates_run_2.png',
    'boss_GATES_left':        'r729/shots/disc_1.png',
    'boss_CLIPPY_2':          'r729/bosses/clippy2_idle.png',
    'boss_CLIPPY_2_fire':     'r729/bosses/clippy2_fire.png',
    'boss_CLIPPY_2_hurt':     'r729/bosses/clippy2_hurt.png',
    'boss_CLIPPY_2_death':    'r729/bosses/clippy2_death.png',
    'boss_ALGORITHM':         'r729/bosses/algorithm_idle.png',
    'boss_ALGORITHM_fire':    'r729/bosses/algorithm_fire.png',
    'boss_ALGORITHM_hurt':    'r729/bosses/algorithm_hurt.png',
    'boss_ALGORITHM_death':   'r729/bosses/algorithm_death.png',
    // R199: real painted Jobs sprites. Two distinct assets:
    //   - `enemy_jobs` — in-game side-view character, as tall as the other
    //     bosses since R729. No hurt or defeat picture of him, on purpose.
    //   - `boss_jobs_portrait.png` (88×88) — boss-intro card portrait,
    //     chest-up with the keynote backdrop baked in. Drops into the
    //     intro renderer's 88×88 slot. Stops the red-rectangle fallback
    //     that fired when boss_JOBS was unmapped.
    'enemy_jobs':       'r729/bosses/jobs.png',
    'boss_JOBS':        'boss_jobs_portrait.png',
    // R334: chase-helicopter boss sprite (gemini-pro). 56x20 AH-1-style
    // attack chopper with motion-blurred rotor baked into the sprite.
    // Key is lowercased to match the Boss.draw lookup pattern
    // `'enemy_' + kind.toLowerCase()`.
    'enemy_helicopter': 'enemy_HELICOPTER.png',
    // R342: painted boss-lair gate sprites. Replaces the procedural
    // drawGate() fillRect path in boss_lair.js.
    'lair_gate_vine':   'lair_gate_vine.png',
    'lair_gate_lava':   'lair_gate_lava.png',
    'lair_gate_server': 'lair_gate_server.png',
    'lair_gate_data':   'lair_gate_data.png',
    // R226: Dr. Spindler — stage 4 lab boss. Multi-frame sheet sliced into
    // separate state PNGs so the boss draw can pick by phase.
    'boss_SPINDLER':         'r729/bosses/spindler_idle.png',
    'boss_SPINDLER_fire':    'r729/bosses/spindler_fire.png',
    'boss_SPINDLER_hurt':    'r729/bosses/spindler_hurt.png',
    'boss_SPINDLER_death':   'r729/bosses/spindler_death.png',
    'boss_SPINDLER_portrait':'boss_spindler_portrait.webp',
    // R312: painted cover-tile props per theme (tree / vending machine /
    // server rack / podium / lava boulder / sewer pipe junction). Loaded
    // alongside enemies because they live in assets/sprites/. level.js
    // _drawTile branches on `sprites.has('cover_<theme>')` and falls back
    // to the procedural render when missing.
    'cover_jungle':     'stage/cover_jungle.png',
    'cover_breakroom':  'stage/cover_breakroom.png',
    'cover_serverroom': 'stage/cover_serverroom.png',
    'cover_keynote':    'stage/cover_keynote.png',
    'cover_founder':    'stage/cover_founder.png',
    'cover_sewer':      'stage/cover_sewer.png',
    // R344: outdoor-stage covers are CAVES / ROCK ALCOVES (no doors).
    // cover_jungle + cover_founder were re-painted as caves; cloud and
    // apocalypse are new — for stages that didn't have COVER tiles
    // placed before R344.
    'cover_cloud':      'stage/cover_cloud.png',
    'cover_apocalypse': 'stage/cover_apocalypse.png',
    'cover_boardroom':  'stage/cover_boardroom.png',
    'cover_reality':    'stage/cover_reality.png',
    // R729: walk-in hiding spots, painted 2, 3 (and 5) tiles wide in one sheet.
    'hide_jungle':      'stage/hide_jungle.png',
    'hide_breakroom':   'stage/hide_breakroom.png',
    'hide_serverroom':  'stage/hide_serverroom.png',
    'hide_boardroom':   'stage/hide_boardroom.png',
    'hide_keynote':     'stage/hide_keynote.png',
    'hide_founder':     'stage/hide_founder.png',
    'hide_cloud':       'stage/hide_cloud.png',
    // R729: ledges that crumble (whole, cracked, about to fall, chunks), blocks to
    // shoot open (a row per theme, a column per damage), the swamp in four moments,
    // and the arcs with the switch that turns them off.
    'crumble_serverroom': 'stage/crumble_serverroom.png',
    'crumble_keynote':    'stage/crumble_keynote.png',
    'crumble_founder':    'stage/crumble_founder.png',
    'wall_break':       'stage/wall_break.png',
    'water':            'stage/water.png',
    'arc_emitter':      'stage/arc_emitter.png',
    'arc_bolt':         'stage/arc_bolt.png',
    'arc_switch':       'stage/arc_switch.png',
    // R729: fallen Clippies as scenery, and bolts for the stormy skies.
    'fallen_buckle':    'stage/fallen_buckle.png',
    'fallen_collapse':  'stage/fallen_collapse.png',
    'fallen_dead':      'stage/fallen_dead.png',
    'sky_bolt':         'stage/sky_bolt.png',
    // R317: painted pickup icons (gemini-pro). pickups.js draw() prefers
    // these when available + falls back to the R318 painted-crate render
    // (gradient body + letter glyph) when the icon for a type is missing.
    'pickup_life':      'pickup_life.png',
    'pickup_grenade':   'r729/player/pickup_grenade.png',
    'pickup_1up':       'pickup_1up.png',
    'pickup_tag':       'r729/player/pickup_tag.png',
    'pickup_chainsaw':  'r729/player/pickup_chainsaw.png',
    // R319: painted weapon-pickup icons.
    'pickup_mg':        'r729/player/pickup_mg.png',
    'pickup_spread':    'r729/player/pickup_spread.png',
    'pickup_laser':     'r729/player/pickup_laser.png',
    'pickup_flame':     'r729/player/pickup_flame.png',
    'pickup_homing':    'r729/player/pickup_homing.png',
    'pickup_thunder':   'r729/player/pickup_thunder.png',
    'pickup_shotgun':   'r729/player/pickup_shotgun.png',
    // R655: painted golden EXIT KEY pickup — unlocks a stage's gated EXIT door.
    // Lives here in ENEMY_MANIFEST (loads from assets/sprites) alongside every
    // other pickup_* icon, NOT in BG_MANIFEST (assets/bg).
    'pickup_key':       'pickup_key.png',
    // R729: stage 25 HOLD THE LINE, cut from the stage's own card and CRTRON's card
    // (tools/process-r729-brawler.py; the layout of the sheets is described there).
    'turret_arena_bg':   'r729_turret_hall.png',      // the hall, with a margin for screen shake
    'turret_crosshair':  'r729_crosshair.png',        // 24x24, the size it is shown at
    'r729_turret_nest':  'r729_turret_nest.png',      // sandbags and ammunition box
    'r729_turret_gun':   'r729_turret_gun.png',       // Clippy at the gun, 21 turns, barrel apart
    'r729_turret_gun_bonzi': 'r733/bonzi/turret_gun.png',
    'r729_turret_bits':  'r729_turret_bits.png',      // thrown monitor, grenade, brass, sparks, smoke
    'r729_crt_walk':     'r729_crt_walk.png',         // walking monitors: 13 sizes, 4 screens, 2 steps, wreck
    'r729_crtron_idle':   'r729_crtron_idle.png',
    'r729_crtron_step_1': 'r729_crtron_step_1.png',
    'r729_crtron_step_2': 'r729_crtron_step_2.png',
    'r729_crtron_throw':  'r729_crtron_throw.png',    // a monitor in his raised hand
    'r729_crtron_open':   'r729_crtron_open.png',     // the same hand empty
    'r729_crtron_charge': 'r729_crtron_charge.png',
    'r729_crtron_hurt':   'r729_crtron_hurt.png',
    'r729_crtron_down':   'r729_crtron_down.png',
    ...R720_ENEMY_MANIFEST,
    ...R723_BOSS_MANIFEST,
    ...R724_DOOM_PROJECTILE_MANIFEST,
    ...R724_PROJECTILE_MANIFEST,
    ...R725_HAZARD_MANIFEST,
    ...R725_DOOM_DEFEAT_MANIFEST,
    ...R722_ENEMY_DEFEAT_MANIFEST,
};

// ============================================================
// Procedural fallback renderer. Pure fillRect, palette-indexed.
// Used when a frame's PNG didn't load.
// ============================================================

export const PALETTE = {
    OUTLINE:    '#0a0608',
    SHADOW:     '#2a1828',
    CLIP_DARK:  '#404858',
    CLIP_MID:   '#80889a',
    CLIP_HI:    '#c8d0e0',
    EYE_WHITE:  '#f0e8e0',
    EYE_DARK:   '#0a0612',
    BANDANA:    '#a01020',
    BANDANA_HI: '#d83040',
    BLOOD:      '#601018',
    GUN_DARK:   '#1a1a1a',
    GUN_MID:    '#4a4a4a',
    GUN_HI:     '#7a7a7a',
};

// Color codes used inside the pixel maps below.
// 0 = transparent, 1 = outline, 2-9 = palette entries.
const P = [
    null,
    PALETTE.OUTLINE,    // 1
    PALETTE.SHADOW,     // 2
    PALETTE.CLIP_DARK,  // 3
    PALETTE.CLIP_MID,   // 4
    PALETTE.CLIP_HI,    // 5
    PALETTE.EYE_WHITE,  // 6
    PALETTE.EYE_DARK,   // 7
    PALETTE.BANDANA,    // 8
    PALETTE.BANDANA_HI, // 9
    PALETTE.GUN_DARK,   // a
    PALETTE.GUN_MID,    // b
    PALETTE.GUN_HI,     // c
    PALETTE.BLOOD,      // d
];

const PALETTE_KEY = '_123456789abcd'; // index 0 is transparent

// Compact sprite string: rows of 16 chars. '_' = transparent.
// 16x24 sprite for Clippy. Dark soldier paperclip.
const CLIPPY_IDLE = [
    '________8888____',
    '_______89998____',
    '_______89998____',
    '________8888____',
    '________1111____',
    '_______155551___',
    '______15555551__',
    '______15555551__',
    '_____1555446751_',
    '_____1555446751_',
    '______155555551_',
    '______1555555a__',
    '_______1555aaa1_',
    '______15555baba_',
    '_____15555ba1cb_',
    '_____155551__cb_',
    '____1555551____1',
    '____15551_______',
    '_____1551_______',
    '______151_______',
    '______151_______',
    '______151_______',
    '_____1551_______',
    '_____1111_______',
];

const CLIPPY_RUN_1 = [
    '________8888____',
    '_______89998____',
    '_______89998____',
    '________1111____',
    '________1111____',
    '_______155551___',
    '______15555551__',
    '_____1555446751_',
    '_____1555446751_',
    '______155555551_',
    '______15555aaaa_',
    '_______1555baba_',
    '______15555cb1cb',
    '_____15551__cb__',
    '_____1551_______',
    '______151_______',
    '____1551________',
    '___155551_______',
    '__1551_1551_____',
    '__151___151_____',
    '_1551___1551____',
    '_111_____111____',
    '________________',
    '________________',
];

const CLIPPY_RUN_2 = [
    '________8888____',
    '_______89998____',
    '_______89998____',
    '________1111____',
    '________1111____',
    '_______155551___',
    '______15555551__',
    '_____1555446751_',
    '_____1555446751_',
    '______155555551_',
    '______15555aaaa_',
    '_______1555baba_',
    '______155555cb1c',
    '_____15555__cb__',
    '______155_______',
    '_______15_______',
    '________1_______',
    '_______151______',
    '______1551______',
    '_____15551______',
    '____15551_______',
    '____111_________',
    '________________',
    '________________',
];

const CLIPPY_JUMP = [
    '________8888____',
    '_______89998____',
    '________1111____',
    '_______155551___',
    '______15555551__',
    '_____1555446751_',
    '_____1555446751_',
    '______155555551_',
    '_____aa55555aaaa',
    '____aba_555_baba',
    '___aba__555__1cb',
    '__aba___155___cb',
    '__a______15_____',
    '__________1_____',
    '_______15555____',
    '______1555551___',
    '_____15511551___',
    '_____151__151___',
    '____1551__1551__',
    '____151____151__',
    '___1551____1551_',
    '___111______111_',
    '________________',
    '________________',
];

const CLIPPY_PRONE = [
    '________________',
    '________________',
    '________________',
    '________________',
    '________________',
    '________________',
    '________________',
    '________________',
    '________________',
    '________________',
    '________________',
    '________________',
    '________________',
    '________________',
    '________________',
    '____888_________',
    '___89998________',
    '___11118________',
    '__15555111______',
    '_155555551111___',
    '_15555aaaaaaa11_',
    '_15555aaaaaaaba_',
    '_1115555aaaab_b_',
    '___1111111111___',
];

const CLIPPY_HURT = [
    '________8888____',
    '_______89998____',
    '_______89_98____',
    '________1111____',
    '_______155551___',
    '______15ddddd1__',
    '______1dddddd1d_',
    '_____1ddddddd1d_',
    '_____1dddddddd1_',
    '______155555551_',
    '_______155555a__',
    '________15555___',
    '_______dd1551___',
    '______dd_151____',
    '_____dd__1551___',
    '_____dd__1551___',
    '_____15____151__',
    '_____151____15__',
    '______15____15__',
    '_______15___15__',
    '________15__15__',
    '_________11111__',
    '________________',
    '________________',
];

const CLIPPY_DEATH = [
    '________________',
    '________________',
    '________________',
    '________________',
    '________________',
    '________________',
    '________________',
    '________888_____',
    '_______89998____',
    '____1ddd1118____',
    '__1d11d11551____',
    '_1ddd1155551____',
    '_1dd11d551dd____',
    '__1ddd1d_1dd____',
    '___1dd1__1dd____',
    '____dd____dd____',
    '____ddd__ddd____',
    '_____ddddddd____',
    '_____1ddddd1____',
    '______11111_____',
    '________________',
    '________________',
    '________________',
    '________________',
];

const CLIPPY_FRAMES = {
    'idle':    CLIPPY_IDLE,
    'run_1':   CLIPPY_RUN_1,
    'run_2':   CLIPPY_RUN_2,
    'run_3':   CLIPPY_IDLE,
    'jump':    CLIPPY_JUMP,
    'fall':    CLIPPY_JUMP,
    'crouch':  CLIPPY_PRONE,
    'prone':   CLIPPY_PRONE,
    'prone_shoot': CLIPPY_PRONE,
    'prone_heavy': CLIPPY_PRONE,
    'run_shoot_1': CLIPPY_RUN_1,
    'run_shoot_2': CLIPPY_RUN_2,
    'death_hit':   CLIPPY_HURT,
    'death_explode': CLIPPY_DEATH,
    'death_burning': CLIPPY_DEATH,
    'hurt':    CLIPPY_HURT,
};

function drawPixelString(ctx, frame, x, y, flipH = false, palette = P) {
    const rows = frame.length;
    const cols = frame[0].length;
    ctx.save();
    if (flipH) {
        ctx.translate(Math.round(x) + cols, Math.round(y));
        ctx.scale(-1, 1);
        x = 0; y = 0;
    } else {
        x = Math.round(x); y = Math.round(y);
    }
    for (let r = 0; r < rows; r++) {
        const row = frame[r];
        for (let c = 0; c < cols; c++) {
            const ch = row[c];
            const idx = PALETTE_KEY.indexOf(ch);
            if (idx <= 0) continue;
            const color = palette[idx];
            if (!color) continue;
            ctx.fillStyle = color;
            ctx.fillRect(x + c, y + r, 1, 1);
        }
    }
    ctx.restore();
}

// Public API: try PNG first, fall back to procedural pixel string.
// `outline` (default true) draws a 1px dark halo so the sprite reads against
// painted backgrounds. R173: was '#ffffff' at 0.55a — read as a white Photoshop
// cutout against the painted swamps. Swapped to a deep navy at lower alpha so
// the halo sells "this sprite is the foreground subject" without screaming
// "fake compositing." Disable for boss intros / death sequences where the
// halo would conflict with white flash effects.
export function drawClippyFrame(ctx, frameName, x, y, flipH = false, scale = 1, outline = true) {
    const hasImg = sprites.has(frameName);
    if (outline && hasImg) {
        const prev = ctx.globalCompositeOperation;
        ctx.save();
        // R173: dark navy halo at 0.35 alpha — the painted body sells itself
        // against the painted bg, the halo is just enough edge contrast for
        // the silhouette to read. Half the alpha + dark color = no more
        // photoshop-cutout feel.
        ctx.globalAlpha *= 0.35;        // a figure that fades takes its halo with it
        sprites.drawSilhouette(ctx, frameName, '#0a0a18', x - 1, y, flipH, scale);
        sprites.drawSilhouette(ctx, frameName, '#0a0a18', x + 1, y, flipH, scale);
        sprites.drawSilhouette(ctx, frameName, '#0a0a18', x, y - 1, flipH, scale);
        sprites.drawSilhouette(ctx, frameName, '#0a0a18', x, y + 1, flipH, scale);
        ctx.globalAlpha = 1;
        ctx.restore();
        ctx.globalCompositeOperation = prev;
    }
    if (hasImg && sprites.draw(ctx, frameName, x, y, flipH, scale)) return;
    const frame = CLIPPY_FRAMES[frameName] || CLIPPY_FRAMES.idle;
    drawPixelString(ctx, frame, x, y, flipH);
}

// Tell callers how big a frame is so they can anchor the sprite to the
// hitbox correctly. Returns rendered (drawn) dimensions, not source size.
export function getSpriteDims(frameName) {
    const d = sprites.dims.get(frameName);
    if (d) return { w: d.w, h: d.h };
    sprites._miss(frameName);
    const frame = CLIPPY_FRAMES[frameName] || CLIPPY_FRAMES.idle;
    return { w: frame[0]?.length || 24, h: frame.length || 32 };
}

// Body-core x-offset (logical px) from the sprite's bbox center, measured from
// real pixels on first use. Lets the player anchor its hitbox to the torso so wide
// firing/crawl frames don't shove the body off the hitbox. 0 for procedural
// frames (geometric center is fine for those).
export function getFrameAnchorX(frameName) {
    const painted = playerFrameData.get(frameName);
    if (painted && sprites.has(frameName)) return painted.anchorX - sprites.width(frameName) / 2;
    // The generated saw poses share a measured torso anchor. The raised
    // blade must not drag the body sideways as the animation changes frame.
    if (frameName.startsWith('chainsaw_attack_') && sprites.has(frameName)) return 26 - 40;
    return sprites.anchorOf(frameName);
}

// R718: barrel lips measured in the current right-facing PNGs, before any
// baked flash. These are sprite coordinates, so mirroring, feet anchoring,
// recoil and landing squash must use the same transform as the body draw.
const FRAME_MUZZLES = {
    idle: [39, 14.5], idle_alt: [39, 14.5],
    run_1: [39, 14.5], run_2: [39, 14.5], run_3: [40, 15.5],
    run_4: [39, 14.5], run_5: [39, 14.5],
    jump: [35, 15.5], jump_peak: [31, 14.5], fall: [35, 15.5],
    shoot: [37, 14.5], aim: [37, 14.5], shoot_alt: [38, 14.5],
    run_shoot_1: [37, 14.5], run_shoot_2: [37, 14.5],
    run_shoot_3: [38, 14.5], run_shoot_4: [37, 14.5],
    jump_aim: [37, 14.5],
    aim_up: [24.5, 1], aim_diag: [39.5, 2.5], aim_diag_down: [35, 27],
    crouch: [22.5, 8.5], crouch_shoot: [27.5, 20],
    crouch_shoot_2: [27.5, 20], crouch_shoot_3: [27.5, 20],
    prone_shoot: [55, 16], prone_heavy: [55, 16], prone_shoot_2: [56, 16],
    prone: [56, 16.5], prone_2: [56, 16.5],
    backdash: [25, 9.5], slide_brace: [25, 9.5],
    v6_shotgun: [37, 13.5], v6_spread: [44, 13.5], v6_laser: [39, 14.5],
    v6_flame: [49, 14], v6_homing: [43, 12.5], v6_thunder: [47, 14.5],
    bonzi_aim_up: [15.5, 0], bonzi_aim_diag: [36.5, 3],
    bonzi_crouch_shoot: [28, 9.5],
    bonzi_run_shoot_1: [50, 15.5], bonzi_run_shoot_2: [44, 11.5],
    bonzi_run_shoot_3: [52, 15.5],
};

export function getFrameMuzzle(frameName) {
    return sprites.has(frameName) ? playerFrameData.get(frameName)?.muzzle || FRAME_MUZZLES[frameName] : null;
}

// Enemy procedural sprites — designed to feel hostile, not cute.
const ENEMY_FOLDER = [
    '__1111111111____',
    '_1ee99eeeeee1___',
    '1e9999eeeeeee1__',
    '1e99eeeeeeeeee1_',
    '1eeeeeeeeeeeeee1',
    '1eee77eeee77eee1',
    '1eee71eeee71eee1',
    '1eeeeeeeeeeeeee1',
    '1eeeeeeddeeeeeed',
    '1eeeeedddddeeeed',
    '1eeeeddddddddeed',
    '1ee111111111111d',
    '1ddddddddddddd1_',
    '_111111111111___',
];
const ENEMY_STAPLER = [
    '_____111111_____',
    '____1aaaaaa1____',
    '___1a111111a1___',
    '__1a1bbbbbb1a1__',
    '_1a1bbcccccba1__',
    '_1abbccccccba1__',
    '_1a1bbbbbb1a1___',
    '__1aa11111aa1___',
    '____1aaaaa1_____',
    '_____11111______',
    '________________',
];
const ENEMY_CABINET = [
    '_1111111111_____',
    '_1cccccccc1_____',
    '_1c111111c1_____',
    '_1c155551c1_____',
    '_1c155551c1_____',
    '_1c111111c1_____',
    '_1cccccccc1_____',
    '_1c111111c1_____',
    '_1c155551c1_____',
    '_1c155551c1_____',
    '_1c111111c1_____',
    '_1cccccccc1_____',
    '_1111111111_____',
];

// R624: wall/floor-mounted sentry turret. A squat armored base with a
// forward gun barrel and a single red optic. Stationary zone-denial enemy —
// reads as a "fixed gun emplacement", visually distinct from the mobile
// grunts. Barrel points right; the renderer flips it to face the player.
const ENEMY_TURRET = [
    '________________',
    '_____1111_______',
    '____1cccc1______',
    '____1cddc1aaaa__',
    '___1ccddcc1bbb1_',
    '___1cddddc1bbb1_',
    '____1cddc1aaaa__',
    '___11111111_____',
    '__1cc1111cc1____',
    '__1c1baaab1c1___',
    '__1c1baaab1c1___',
    '__1ccbbbbccc1___',
    '__1c11111111c1__',
    '_1cc111111ccc1__',
    '_1111111111111__',
    '________________',
];

// R630: mortar emplacement — a squat heavy base (sandbag-style treads) with a
// short fat tube angled up-and-right to lob shells. 'd' optic eye between the
// base plates reads it as hostile, matching the turret's blood-red cue.
const ENEMY_MORTAR = [
    '____________aab_',
    '___________aabb_',
    '__________aabb1_',
    '_________aabb1__',
    '________aabb1___',
    '_______1bbc1____',
    '______1bcc1_____',
    '___1111cc1______',
    '__1ccbbcc111____',
    '__1cbddbc1______',
    '__1cbddbc1______',
    '_1ccbbbbcc1_____',
    '_1c11111111c1___',
    '1cc11111111cc1__',
    '1111111111111___',
    '________________',
];

// R632: mine-layer "sapper" — a low, squat tracked crawler. A rounded hull
// (browns/olive 3-4-5) with a single red 'd' optic up front, riding a dark
// tread line (7) with bolt highlights, plus a stubby rear hopper that dispenses
// mines. Reads as a ground-hugging hazard-layer, distinct from the upright
// turret/mortar emplacements. 16 wide x 12 tall to match the hitbox.
const ENEMY_SAPPER = [
    '________________',
    '_____1111_______',
    '____15554111____',
    '___1544445d51___',
    '__1544444455511_',
    '_1444444445d511_',
    '_1444444444551__',
    '_1334444443311__',
    '11111111111111__',
    '17171717171717_1',
    '_17171717171717_',
    '__1111111111111_',
];

const ENEMY_FRAMES = {
    'folder':  ENEMY_FOLDER,
    'stapler': ENEMY_STAPLER,
    'cabinet': ENEMY_CABINET,
    'turret':  ENEMY_TURRET,
    'mortar':  ENEMY_MORTAR,
    'sapper':  ENEMY_SAPPER,
};

// Enemy palette — bone whites, dirty creams, rust reds. Hostile.
const EP = [
    null,
    PALETTE.OUTLINE,    // 1
    '#3a2818',          // 2
    '#604030',          // 3
    '#806050',          // 4
    '#a08070',          // 5
    PALETTE.EYE_WHITE,  // 6
    PALETTE.EYE_DARK,   // 7
    '#603020',          // 8
    '#b08060',          // 9
    PALETTE.GUN_DARK,   // a
    PALETTE.GUN_MID,    // b
    PALETTE.GUN_HI,     // c
    PALETTE.BLOOD,      // d
    '#d8b890',          // e (manila yellow)
];

export function drawEnemyFrame(ctx, frameName, x, y, flipH = false, outline = true) {
    const hasImg = sprites.has(frameName);
    if (outline && hasImg) {
        // Pre-baked black-silhouette canvas (R153 cached path). Visual
        // hierarchy stays the same: enemies = dark halo, Clippy = bright.
        ctx.save();
        ctx.globalAlpha = 0.65;
        sprites.drawSilhouette(ctx, frameName, '#000000', x - 1, y, flipH);
        sprites.drawSilhouette(ctx, frameName, '#000000', x + 1, y, flipH);
        sprites.drawSilhouette(ctx, frameName, '#000000', x, y - 1, flipH);
        sprites.drawSilhouette(ctx, frameName, '#000000', x, y + 1, flipH);
        ctx.globalAlpha = 1;
        ctx.restore();
    }
    if (hasImg && sprites.draw(ctx, frameName, x, y, flipH)) return;
    const frame = ENEMY_FRAMES[frameName] || ENEMY_FRAMES.folder;
    drawPixelString(ctx, frame, x, y, flipH, EP);
}
