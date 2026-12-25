// Authored hazard data + pure drawing. Never import the sprite registry here:
// sprites.js consumes this manifest during its own module initialization.
const sequence = (name, count, framesEach, size, pivot) => ({
    frames: Array.from({ length: count }, (_, i) => `r725_${name}_${i + 1}`),
    framesEach, size, pivot,
});
export const R725_HAZARD_DATA = {
    mortar_flight: sequence('mortar_flight', 4, 5, [12, 12], [6, 6]),
    mine_arming: sequence('mine_arming', 2, 16, [12, 12], [6, 6]),
    mine_armed: sequence('mine_armed', 2, 8, [12, 12], [6, 6]),
    mine_punted: sequence('mine_punted', 4, 4, [12, 12], [6, 6]),
    mortar_blast: sequence('mortar_blast', 3, 4, [24, 24], [12, 12]),
    mine_blast: sequence('mine_blast', 3, 4, [24, 24], [12, 12]),
    punt_blast: sequence('punt_blast', 3, 4, [24, 24], [12, 12]),
    hazard_clear: sequence('hazard_clear', 3, 4, [16, 16], [8, 8]),
};
export const R725_HAZARD_MANIFEST = Object.fromEntries(
    Object.values(R725_HAZARD_DATA).flatMap(data => data.frames.map(key =>
        [key, `r725/hazards/${key.slice(5)}.png`])),
);

export function hazardState(bullet) {
    if (bullet?._mine) return bullet._minePunt ? 'mine_punted'
        : bullet._mineArm <= 0 ? 'mine_armed' : 'mine_arming';
    return bullet?._mortar ? 'mortar_flight' : null;
}
export function hazardFrame(family, age = 0, reducedMotion = false, impact = false) {
    const data = R725_HAZARD_DATA[family];
    if (!data) return null;
    const elapsed = Math.max(0, Math.floor(age / data.framesEach));
    const index = reducedMotion ? 0 : impact ? Math.min(data.frames.length - 1, elapsed) : elapsed % data.frames.length;
    return data.frames[index];
}
function drawFrame(ctx, camera, object, family, sprites, reducedMotion, impact) {
    const data = R725_HAZARD_DATA[family];
    const key = hazardFrame(family, object.age, reducedMotion, impact);
    const image = key && sprites.images.get(key);
    if (!image) return false;
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(image, Math.round(object.x - camera.viewX) - data.pivot[0],
        Math.round(object.y - camera.viewY) - data.pivot[1]);
    ctx.restore();
    return true;
}
export function drawHazard(ctx, camera, bullet, sprites, reducedMotion = false) {
    return drawFrame(ctx, camera, bullet, hazardState(bullet), sprites, reducedMotion, false);
}
export function drawHazardImpact(ctx, camera, impact, sprites, reducedMotion = false) {
    return drawFrame(ctx, camera, impact, impact.family, sprites, reducedMotion, true);
}
export function hazardImpactLife(family, sprites) {
    if (!['mortar_blast', 'mine_blast', 'punt_blast', 'hazard_clear'].includes(family)) return 0;
    const data = R725_HAZARD_DATA[family];
    return data.frames.every(key => sprites.has(key)) ? data.frames.length * data.framesEach : 0;
}
