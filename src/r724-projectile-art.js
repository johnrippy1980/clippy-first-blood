// Pure selectors/drawing for authored boss projectiles. Registry and reduced
// motion are passed in so this module stays safe to use beside manifest data.
import { R724_PROJECTILE_DATA } from './r724-projectile-data.js';

export function bossProjectileFamily(bullet) {
    const family = bullet?._bonziShot || bullet?._spindlerShot;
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
    const key = bossProjectileFrame(family, bullet.age, reducedMotion);
    const image = key && sprites.images.get(key);
    if (!image) return false;
    const angle = data.rotation === 'velocity'
        ? Math.atan2(bullet.vy, bullet.vx) - (data.facing === -1 ? Math.PI : 0) : 0;
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.translate(Math.round(bullet.x - camera.viewX), Math.round(bullet.y - camera.viewY));
    if (angle) ctx.rotate(angle);
    ctx.drawImage(image, -data.flightPivot[0], -data.flightPivot[1]);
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
