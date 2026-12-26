import { GAME } from './constants.js';
import { drawTextOutlined } from './pixelfont.js';
import { sprites } from './sprites.js';

// Screen-space objective follows the actual pickup, including a moving or
// magnetized key. A steady edge marker also makes a missed upper route visible.
// `rightTop` is how far down the HUD reaches on the right.
export function exitKeyMarker(pickups, camera, rightTop = 62) {
    const key = pickups.find(p => p.alive && p.type === 'EXITKEY');
    if (!key) return null;
    const sx = key.x + key.w / 2 - (camera.viewX ?? camera.x);
    const keyTop = key.y - (camera.viewY ?? camera.y);
    const sy = keyTop - 13;
    const x = Math.max(34, Math.min(GAME.W - 34, sx));
    let y = Math.max(sx > GAME.W - 34 ? Math.max(62, rightTop) : 62, Math.min(GAME.H - 32, sy));
    // A high catwalk can sit exactly at the HUD's lower edge. Place the
    // marker below a visible key instead of painting over its silhouette.
    const beside = sx < 2 ? 'left' : sx > GAME.W - 2 ? 'right' : '';
    if (!beside && keyTop >= 0
        && keyTop + key.h + 7 <= GAME.H - 32
        && y - 3 < keyTop + key.h + 4 && y + 10 > keyTop - 4) {
        y = keyTop + key.h + 7;
    }
    const direction = beside || (sy < 62 ? 'up' : 'down');
    return { x: Math.round(x), y: Math.round(y), direction };
}

// The widest arenas open with the boss beyond the edge of the picture.
export function bossMarker(boss, camera, rightTop = 62) {
    if (!boss?.alive) return null;
    const left = boss.x - (camera.viewX ?? camera.x);
    if (left < GAME.W && left + boss.w > 0) return null;
    const y = boss.y + boss.h / 2 - (camera.viewY ?? camera.y);
    return { label: 'BOSS', x: left > 0 ? GAME.W - 34 : 34,
        y: Math.round(Math.max(left > 0 ? Math.max(62, rightTop) : 62, Math.min(GAME.H - 32, y))), direction: left > 0 ? 'right' : 'left' };
}

// Off to the side: the painted key (or the word BOSS) at the very edge, with an arrow.
// In view: the words above the key. No plate, so nothing behind it is hidden.
export function drawObjectiveMarker(ctx, marker) {
    if (!marker) return;
    const { x, y, direction, label: name = 'KEY' } = marker;
    const say = (text, at, align) => drawTextOutlined(ctx, text, at, y, '#ffd45c', '#17130e', 1, align);
    if (direction !== 'left' && direction !== 'right') {
        say(direction === 'up' ? `^ ${name}` : 'EXIT KEY', x, 'center');
        return;
    }
    const left = direction === 'left', key = name === 'KEY' && sprites.images.get('pickup_key');
    say(left ? '<' : '>', left ? 4 : GAME.W - 4, left ? 'left' : 'right');
    if (!key) { say(name, left ? 14 : GAME.W - 14, left ? 'left' : 'right'); return; }
    const kx = left ? 13 : GAME.W - 13 - key.width, ky = y - 3;
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) sprites.drawSilhouette(ctx, 'pickup_key', '#17130e', kx + dx, ky + dy);
    ctx.drawImage(key, kx, ky);
}
