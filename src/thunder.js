export const THUNDER_BOLT_LIFE = 14;

function pixelLine(ctx, x0, y0, x1, y1, thickness) {
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))));
    for (let i = 0; i <= steps; i++) {
        ctx.fillRect(Math.round(x0 + (x1 - x0) * i / steps),
            Math.round(y0 + (y1 - y0) * i / steps), thickness, thickness);
    }
}

// Hitscan resolves damage before this visual exists. Its shape changes only
// with simulated age, keeping pause/reduced motion stable and RNG untouched.
// `star` is the picture of the strike at its end, `from` where the gun is by now.
export function drawThunderBolt(ctx, bolt, camera, reducedMotion = false, star = null, from = null) {
    if (bolt.life <= 0) return;
    const sx = Math.round((from?.x ?? bolt.chainStartX ?? bolt.x) - camera.viewX);
    const sy = Math.round((from?.y ?? bolt.chainStartY ?? bolt.y) - camera.viewY);
    const ex = Math.round((bolt.boltX ?? bolt.x) - camera.viewX);
    const ey = Math.round((bolt.boltY ?? bolt.y) - camera.viewY);
    const dx = ex - sx, dy = ey - sy, length = Math.hypot(dx, dy) || 1;
    const segments = Math.max(4, Math.floor(length / 6));
    const phase = reducedMotion ? 0 : Math.floor(Math.max(0, THUNDER_BOLT_LIFE - bolt.life) / 2);
    const seed = ((bolt.chainStartX ?? bolt.x) + (bolt.chainStartY ?? bolt.y)) * .13;
    ctx.save();
    // All pixel passes share the same path, keeping the white core inside its warm
    // halo and blue edge without introducing antialiasing into the pixel canvas.
    for (const [color, wide] of [['#2a56e8', 5], ['#fff08a', 3], ['#ffffff', 1]]) {
        ctx.fillStyle = color;
        const off = wide >> 1;
        let x = sx, y = sy;
        for (let i = 1; i <= segments; i++) {
            const jitter = i === segments ? 0 : Math.sin(i * 2.4 + phase * 1.7 + seed) * 2;
            const nx = sx + dx * i / segments - dy / length * jitter;
            const ny = sy + dy * i / segments + dx / length * jitter;
            pixelLine(ctx, x - off, y - off, nx - off, ny - off, wide);
            x = nx; y = ny;
        }
    }
    if (star) ctx.drawImage(star, ex - (star.width >> 1), ey - (star.height >> 1));
    else { ctx.fillStyle = '#fffac8'; ctx.fillRect(ex - 3, ey - 3, 7, 7); }
    ctx.restore();
}
