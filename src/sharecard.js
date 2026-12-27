// Run-summary share card. Composes a standalone PNG from end-of-run stats —
// rank, time, score, kills, combo, deaths, path — under the painted ending art,
// with the painted logo and the game URL. Built for sharing on
// Twitter/YouTube thumbnails, so it's a purpose-made composition at 2x the
// game resolution rather than a raw screen grab.
//
// Pure client-side: renders to an offscreen canvas and triggers a download.
// No backend, no deps.

import { drawText, drawTextOutlined } from './pixelfont.js';
import { sprites } from './sprites.js';

const SHARE_URL = 'clippy-first-blood.vercel.app';

// Card is 2x the 256x224 game frame for crisp text/sprites when shared.
const SCALE = 2;
const CARD_W = 256 * SCALE;
const CARD_H = 224 * SCALE;

const RANK_COLOR = {
    S: '#ffe070', A: '#a0ff70', B: '#80c0ff', C: '#c0a0d0', D: '#806080',
};

// Build the card and return the offscreen canvas. Pulls all values from a
// plain stats object so it has no dependency on live game state.
export function buildShareCanvas(stats) {
    const canvas = document.createElement('canvas');
    canvas.width = CARD_W;
    canvas.height = CARD_H;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    // All pixelfont/sprite math is in game-space (256x224); scale the context
    // so drawText et al. land at 2x without per-call multipliers.
    ctx.scale(SCALE, SCALE);

    // The painted ending, as on the final screen: he stands in the upper half with
    // nothing printed on him, and everything else goes below his feet.
    const img = sprites.images.get(stats.hero === 'bonzi' ? 'ending_bonzi' : 'ending');
    if (img) {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, 256, img.height * 256 / img.width);
        ctx.imageSmoothingEnabled = false;
    } else {
        ctx.fillStyle = '#0a0410';
        ctx.fillRect(0, 0, 256, 224);
    }
    const shade = ctx.createLinearGradient(0, 108, 0, 142);
    shade.addColorStop(0, 'rgba(8,4,14,0)');
    shade.addColorStop(1, 'rgba(8,4,14,0.86)');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 108, 256, 116);
    drawTextOutlined(ctx, stats.title || 'MISSION COMPLETE', 128, 6, stats.accent || '#ff5050', '#1a0a14', 2, 'center');

    // The name of the game on the left, big rank letter on the right.
    const logo = sprites.images.get('title_logo_small');
    if (logo) ctx.drawImage(logo, 8, 134);
    else {
        drawTextOutlined(ctx, 'CLIPPY', 64, 146, '#ff5050', '#1a0000', 2, 'center');
        drawTextOutlined(ctx, 'FIRST BLOOD', 64, 166, '#ffe070', '#a82020', 1, 'center');
    }
    const rank = stats.rank || '?';
    drawTextOutlined(ctx, rank, 230, 137, RANK_COLOR[rank] || '#fff', '#0a0410', 4, 'center');
    drawText(ctx, 'RANK', 230, 171, '#c0a0d0', 1, 'center');

    const rows = [
        ['TIME', stats.time],
        ['SCORE', String(stats.score)],
        ['KILLS', String(stats.kills)],
        ['COMBO', String(stats.maxCombo)],
        ['DEATHS', String(stats.deaths)],
    ];
    let y = 137;
    for (const [label, val] of rows) {
        drawText(ctx, label, 132, y, '#a890c0', 1, 'left');
        const col = label === 'DEATHS' && stats.deaths === 0 ? '#50ff70'
                  : label === 'SCORE' ? '#ffe070' : '#ffffff';
        drawText(ctx, val, 208, y, col, 1, 'right');
        y += 9;
    }

    // Who, by which path, and a word when this run set a record.
    const by = stats.hero === 'bonzi' ? 'BONZI' + (stats.name ? ': ' + stats.name : '') + '  ' : stats.name ? 'RUN BY ' + stats.name + '  ' : '';
    drawText(ctx, by + 'PATH: ' + (stats.path || ''), 8, 192, stats.accent || '#ff5050', 1, 'left');
    if (stats.newBest) drawText(ctx, 'NEW BEST', 248, 192, '#ffe070', 1, 'right');
    // Footer URL / CTA.
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(0, 202, 256, 22);
    drawTextOutlined(ctx, 'BEAT MY RANK AT', 128, 205, '#fff', '#1a0a14', 1, 'center');
    drawText(ctx, SHARE_URL, 128, 215, '#80d0ff', 1, 'center');

    return canvas;
}

// Build the card and trigger a download. Returns true on success.
export function downloadShareCard(stats) {
    try {
        const canvas = buildShareCanvas(stats);
        const url = canvas.toDataURL('image/png');
        const a = document.createElement('a');
        const stamp = (stats.rank || 'run') + '-' + (stats.time || '').replace(':', 'm') + 's';
        a.download = `clippy-first-blood-${stamp}.png`;
        a.href = url;
        document.body.appendChild(a);
        a.click();
        a.remove();
        return true;
    } catch (err) {
        console.warn('share card failed:', err);
        return false;
    }
}
