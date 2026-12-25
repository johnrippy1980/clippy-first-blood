// R724: native Doom flight art. Rendering receives the loaded image map so
// this module does not import sprites.js (which consumes this manifest).
export const R724_DOOM_PROJECTILE_MANIFEST = Object.fromEntries(
    ['tracer', 'hostile', 'bfg'].flatMap(type => [1, 2].map(frame =>
        [`r724_doom_${type}_${frame}`, `r724/doom-projectiles/${type}_${frame}.png`])));

const STYLES = {
    tracer: { worldSize: .065, min: 2, max: 8, aspect: .5, color: '#ffc85a', core: '#fff6d1' },
    hostile: { worldSize: .12, min: 3, max: 9, aspect: 1, color: '#ef4932', core: '#fff0b8' },
    bfg: { worldSize: .28, min: 5, max: 22, aspect: 1, color: '#57d843', core: '#dcffd3' },
};

export function doomProjectileAlive(bullet) {
    return !!bullet && bullet.alive !== false && !bullet.dead && Number.isFinite(bullet.life) && bullet.life > 0;
}

export function doomProjectileFrame(bullet, time, reducedMotion = false) {
    if (!doomProjectileAlive(bullet)) return null;
    const type = bullet.isBFG ? 'bfg' : bullet.fromEnemy ? 'hostile' : 'tracer';
    const frame = reducedMotion ? 1 : 1 + (Math.floor(time / 4) & 1);
    return `r724_doom_${type}_${frame}`;
}

// All dimensions include the baked translucent glow. Tight limits prevent
// near-camera shots from covering enemies, walls, or the first-person weapon.
export function doomProjectileProjection(bullet, depth, screenX, viewHeight = 184) {
    if (!doomProjectileAlive(bullet) || !Number.isFinite(depth) || depth <= .05 || !Number.isFinite(screenX)) return null;
    const type = bullet.isBFG ? 'bfg' : bullet.fromEnemy ? 'hostile' : 'tracer';
    const style = STYLES[type];
    const width = Math.round(Math.max(style.min, Math.min(style.max, viewHeight * style.worldSize / depth)));
    const height = Math.max(2, Math.round(width * style.aspect));
    return { type, width, height, left: Math.round(screenX - width / 2), top: Math.round((viewHeight - height) / 2) };
}

export function drawDoomProjectile(ctx, { bullet, depth, screenX, time, zbuffer, images,
    viewWidth = 256, viewHeight = 184, reducedMotion = false }) {
    const projected = doomProjectileProjection(bullet, depth, screenX, viewHeight);
    if (!projected) return false;
    const { left, top, width, height, type } = projected;
    const first = Math.max(0, left), end = Math.min(viewWidth, left + width);
    if (first >= end) return false;
    const key = doomProjectileFrame(bullet, time, reducedMotion);
    let image = images?.get(key);
    const ready = img => img && img.complete !== false && (img.naturalWidth ?? img.width) > 0 && img.width > 0 && img.height > 0;
    // An absent animation frame may use its paired raster before falling back.
    if (!ready(image)) image = images?.get(`r724_doom_${type}_1`);
    if (!ready(image)) image = images?.get(`r724_doom_${type}_2`);
    const painted = ready(image), style = STYLES[type];
    let drawn = false;
    ctx.save(); ctx.imageSmoothingEnabled = false;
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha *= Math.max(.6, 1 - depth / 24);
    for (let x = first; x < end; x++) {
        // Test every occupied column, including edge-on-screen/center-off-screen
        // shots. Baked glow travels through exactly the same clipping path.
        if (!(zbuffer[x] >= depth)) continue;
        if (painted) {
            const u = Math.min(image.width - 1, Math.floor((x - left) * image.width / width));
            ctx.drawImage(image, u, 0, 1, image.height, x, top, 1, height);
        } else {
            // Emergency missing-art cue, still compact and column-occluded.
            const edge = Math.abs((x - left + .5) / width * 2 - 1);
            const h = Math.max(1, Math.round(height * (1 - edge * .7)));
            ctx.fillStyle = edge < .35 ? style.core : style.color;
            ctx.fillRect(x, top + Math.floor((height - h) / 2), 1, h);
        }
        drawn = true;
    }
    ctx.restore(); return drawn;
}
