import { GAME } from './constants.js';
import { drawTextOutlined } from './pixelfont.js';

// Screen-space objective follows the actual pickup, including a moving or
// magnetized key. A steady edge marker also makes a missed upper route visible.
export function exitKeyMarker(pickups, camera) {
    const key = pickups.find(p => p.alive && p.type === 'EXITKEY');
    if (!key) return null;
    const sx = key.x + key.w / 2 - (camera.viewX ?? camera.x);
    const keyTop = key.y - (camera.viewY ?? camera.y);
    const sy = keyTop - 13;
    const x = Math.max(34, Math.min(GAME.W - 34, sx));
    let y = Math.max(62, Math.min(GAME.H - 32, sy));
    // A high catwalk can sit exactly at the HUD's lower edge. Place the
    // marker below a visible key instead of painting over its silhouette.
    if (sx >= 34 && sx <= GAME.W - 34 && keyTop >= 0
        && keyTop + key.h + 7 <= GAME.H - 32
        && y - 3 < keyTop + key.h + 4 && y + 10 > keyTop - 4) {
        y = keyTop + key.h + 7;
    }
    const direction = sx < 34 ? 'left' : sx > GAME.W - 34 ? 'right'
        : sy < 62 ? 'up' : 'down';
    return { x: Math.round(x), y: Math.round(y), direction };
}

export function drawExitKeyMarker(ctx, marker) {
    if (!marker) return;
    const { x, y, direction } = marker;
    ctx.save();
    ctx.fillStyle = '#17130e';
    ctx.fillRect(x - 30, y - 3, 60, 13);
    ctx.fillStyle = '#ffd45c';
    ctx.fillRect(x - 30, y - 3, 2, 13);
    const label = direction === 'left' ? '< KEY' : direction === 'right' ? 'KEY >'
        : direction === 'up' ? '^ KEY' : 'EXIT KEY';
    drawTextOutlined(ctx, label, x + 1, y, '#ffd45c', '#17130e', 1, 'center');
    ctx.restore();
}
