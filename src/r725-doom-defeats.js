import { R725_DOOM_DEFEAT_DATA } from './r725-doom-defeat-data.js';
export { R725_DOOM_DEFEAT_MANIFEST } from './r725-doom-defeat-data.js';

export const DOOM_DEFEAT_CAPACITY = 24;
export function doomDefeatFamily(enemy, bossKind) {
    if (enemy?.kind === 'clone') return 'clone';
    if (enemy?.kind !== 'boss') return null;
    return bossKind === 'SPINDLER_UZIS' ? 'uzis' : bossKind === 'SPINDLER_WHEELCHAIR' ? 'wheelchair' : null;
}
export function doomDefeatFrame(record, time, reducedMotion = false) {
    const data = R725_DOOM_DEFEAT_DATA[record?.family];
    if (!record?.alive || !data) return null;
    const age = Math.max(0, time - record.bornAt);
    if (age >= record.maxLife) return null;
    return data.frames[reducedMotion ? data.frames.length - 1 : Math.min(data.frames.length - 1, Math.floor(age / data.framesEach))];
}

// Fixed inert render records: never inserted into the live enemy/pickup list.
// Overflow retires the oldest ordinary clone before an existing boss corpse.
export class DoomDefeats {
    constructor() {
        this.records = Array.from({ length: DOOM_DEFEAT_CAPACITY }, () => ({ alive: false, kind: 'doomDefeat', x: 0, y: 0,
            family: null, bornAt: 0, life: 0, maxLife: 0, scale: 1 }));
    }
    spawn(enemy, bossKind, time) {
        const family = doomDefeatFamily(enemy, bossKind), data = R725_DOOM_DEFEAT_DATA[family];
        if (!data) return false;
        let record = null, oldestClone = null, oldest = this.records[0];
        for (const candidate of this.records) {
            if (!candidate.alive) { record = candidate; break; }
            if (candidate.bornAt < oldest.bornAt) oldest = candidate;
            if (candidate.family === 'clone' && (!oldestClone || candidate.bornAt < oldestClone.bornAt)) oldestClone = candidate;
        }
        record ||= oldestClone || oldest;
        record.alive = true; record.family = family; record.x = enemy.x; record.y = enemy.y;
        record.bornAt = time; record.life = record.maxLife = data.life; record.scale = family === 'clone' ? 1 : 1.5;
        return true;
    }
    update(time) {
        for (const record of this.records) if (record.alive) {
            record.life = Math.max(0, record.maxLife - Math.max(0, time - record.bornAt));
            if (record.life <= 0) record.alive = false;
        }
    }
    clear() { for (const record of this.records) record.alive = false; }
}

export function drawDoomDefeat(ctx, record, time, screenX, depth, spriteHeight, viewHeight, viewWidth, zbuffer, images, reducedMotion) {
    const key = doomDefeatFrame(record, time, reducedMotion), data = R725_DOOM_DEFEAT_DATA[record.family];
    if (!key) return false;
    let image = images.get(key);
    // Keep a real settled painting if just one animation file failed to load.
    if (!image?.width) image = images.get(data.frames[data.frames.length - 1]);
    if (!image?.width) return false;
    const height = spriteHeight * data.drawScale, width = height * data.canvasWidth / data.canvasHeight;
    const floor = (viewHeight + spriteHeight) / 2;
    const left = screenX - width * data.anchorX / data.canvasWidth;
    const top = floor - height * data.footY / data.canvasHeight;
    const first = Math.max(0, Math.floor(left)), end = Math.min(viewWidth, Math.ceil(left + width));
    const age = Math.max(0, time - record.bornAt), remaining = record.maxLife - age;
    ctx.save(); ctx.imageSmoothingEnabled = false;
    ctx.globalAlpha *= Math.min(1, remaining / 60);
    for (let x = first; x < end; x++) {
        if (!(zbuffer[x] >= depth)) continue;
        const u = Math.floor((x - left) / width * image.width);
        if (u < 0 || u >= image.width) continue;
        ctx.drawImage(image, u, 0, 1, image.height, x, top, 1, height);
    }
    ctx.restore(); return true;
}

const HIT_MASK_KEYS = ['doom_clone', 'doom_clone_walk_1', 'doom_clone_walk_2', 'doom_clone_walk_3', 'doom_clone_walk_4',
    'doom_clone_attack', 'doom_clone_hurt', 'doom_boss_spindler_uzis', 'doom_boss_spindler_uzis_fire',
    'doom_boss_spindler_wheelchair', 'doom_boss_spindler_wheelchair_fire', 'doom_barrel'];
// The cache belongs to an engine. prepare() runs only in construction/update,
// including late asset loads. Rendering uses get() and never allocates or mutates.
export class DoomHitMasks {
    constructor(sprites) { this.masks = new WeakMap(); this.prepare(sprites); }
    prepare(sprites) {
        for (const key of HIT_MASK_KEYS) {
            const image = sprites.images.get(key);
            if (!image?.complete || !image.naturalWidth || this.masks.has(image) || sprites.blank(key)) continue;
            const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
            const ctx = canvas.getContext('2d'); ctx.drawImage(image, 0, 0);
            ctx.globalCompositeOperation = 'source-in'; ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
            this.masks.set(image, canvas);
        }
    }
    get(image) { return this.masks.get(image); }
}
