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
export function drawThunderBolt(ctx, bolt, camera, reducedMotion = false) {
    if (bolt.life <= 0) return;
    const sx = Math.round((bolt.chainStartX ?? bolt.x) - camera.viewX);
    const sy = Math.round((bolt.chainStartY ?? bolt.y) - camera.viewY);
    const ex = Math.round((bolt.boltX ?? bolt.x) - camera.viewX);
    const ey = Math.round((bolt.boltY ?? bolt.y) - camera.viewY);
    const dx = ex - sx, dy = ey - sy, length = Math.hypot(dx, dy) || 1;
    const segments = Math.max(4, Math.floor(length / 6));
    const phase = reducedMotion ? 0 : Math.floor(Math.max(0, THUNDER_BOLT_LIFE - bolt.life) / 2);
    const seed = ((bolt.chainStartX ?? bolt.x) + (bolt.chainStartY ?? bolt.y)) * .13;
    ctx.save();
    // Both pixel passes share the same path, keeping the white core inside
    // its warm halo without introducing antialiasing into the pixel canvas.
    for (let pass = 0; pass < 2; pass++) {
        ctx.fillStyle = pass ? '#ffffff' : '#fffac8';
        let x = sx, y = sy;
        for (let i = 1; i <= segments; i++) {
            const jitter = i === segments ? 0 : Math.sin(i * 2.4 + phase * 1.7 + seed) * 2;
            const nx = sx + dx * i / segments - dy / length * jitter;
            const ny = sy + dy * i / segments + dx / length * jitter;
            pixelLine(ctx, x, y, nx, ny, pass ? 1 : 2);
            x = nx; y = ny;
        }
    }
    ctx.globalAlpha *= .7; ctx.fillStyle = '#fffac8'; ctx.fillRect(ex - 3, ey - 3, 7, 7);
    ctx.globalAlpha /= .7; ctx.fillStyle = '#ffffff'; ctx.fillRect(ex - 1, ey - 1, 3, 3);
    ctx.restore();
}
