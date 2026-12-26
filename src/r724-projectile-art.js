// Pure selectors/drawing for authored boss projectiles. Registry and reduced
// motion are passed in so this module stays safe to use beside manifest data.
import { R724_PROJECTILE_DATA } from './r724-projectile-data.js';

// A shot Clippy has knocked back is his: `_art` gives way to the plain white
// tracer, so the two sides can always be told apart.
export function bossProjectileFamily(bullet) {
    const family = bullet?._bonziShot || bullet?._spindlerShot || (!bullet?._parried && bullet?._art);
    return R724_PROJECTILE_DATA[family] ? family : null;
}

export function bossProjectileFrame(family, age = 0, reducedMotion = false, impact = false) {
    const data = R724_PROJECTILE_DATA[family];
    const frames = impact ? data?.impact : data?.flight;
    if (!frames?.length) return null;
    const framesEach = impact ? data.impactFramesEach : data.framesEach;
    const elapsed = Math.max(0, Math.floor(age / Math.max(1, framesEach)));
    const index = reducedMotion ? 0 : impact ? Math.min(frames.length - 1, elapsed) : elapsed % frames.length;
    return frames[index];
}

export function drawBossProjectile(ctx, camera, bullet, sprites, reducedMotion = false) {
    const family = bossProjectileFamily(bullet);
    const data = R724_PROJECTILE_DATA[family];
    let key = bossProjectileFrame(family, bullet.age, reducedMotion), angle = 0;
    if (data?.rotation === 'velocity') {
        angle = Math.atan2(bullet.vy, bullet.vx) - (data.facing === -1 ? Math.PI : 0);
    } else if (data?.rotation === 'steps') {
        const step = Math.round(Math.atan2(bullet.vy, bullet.vx) / (Math.PI / 8)) & 15;
        key = data.flight[step & 3];
        angle = (step >> 2) * Math.PI / 2;
    } else if (data?.rotation === 'tumble' && !reducedMotion) {
        // It rolls the way it flies.
        const turn = Math.floor(bullet.age / data.framesEach) * (bullet.vx < 0 ? -1 : 1), n = data.flight.length;
        key = data.flight[((turn % n) + n) % n];
        angle = (Math.floor(turn / n) & 3) * Math.PI / 2;
    }
    const image = key && sprites.images.get(key);
    if (!image) return false;
    const [px, py] = data.flightPivot || [image.width >> 1, image.height >> 1];
    // Fresh from the hand that threw it (MUZZLES in enemies.js).
    const near = bullet._fromX != null && bullet.age < 10 ? 1 - bullet.age / 10 : 0;
    const x = bullet.x + (near && near * bullet._fromX), y = bullet.y + (near && near * bullet._fromY);
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.translate(Math.round(x - camera.viewX), Math.round(y - camera.viewY));
    if (angle) ctx.rotate(angle);
    ctx.drawImage(image, -px, -py);
    ctx.restore();
    return true;
}

export function drawBossProjectileImpact(ctx, camera, impact, sprites, reducedMotion = false) {
    const data = R724_PROJECTILE_DATA[impact.family];
    const key = bossProjectileFrame(impact.family, impact.age, reducedMotion, true);
    const image = key && sprites.images.get(key);
    if (!image) return false;
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(image, Math.round(impact.x - camera.viewX) - data.impactPivot[0],
        Math.round(impact.y - camera.viewY) - data.impactPivot[1]);
    ctx.restore();
    return true;
}

export function bossProjectileImpactLife(family, sprites) {
    const data = R724_PROJECTILE_DATA[family];
    if (!data?.impact?.length || !data.impact.every(key => sprites.has(key))) return 0;
    return data.impact.length * Math.max(1, data.impactFramesEach);
}
