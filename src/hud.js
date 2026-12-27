// HUD overlay. Lives, hp, weapon, score, combo, boss bar, speedrun timer.

import { GAME, WEAPON } from './constants.js';
import { drawText, drawTextOutlined, textWidth } from './pixelfont.js';
import { drawClippyFrame, sprites, HUD_MANIFEST } from './sprites.js';
import { input } from './input.js';
import { achievements } from './achievements.js';
import { options } from './options.js';
import { drawHurtEdge } from './combat_cues.js';

// What every stage needs, whatever its engine: these small pictures (15 KB in all) and
// fallen Clippy, for the game over screen that may follow.
export const HUD_ART = [...Object.keys(HUD_MANIFEST), 'r725_clippy_death_settled'];

// How far down the column under the clock reaches. The partner's lines come first, then
// what a special mode counts; the danger face sits right below.
const column = (coop) => (coop ? 58 : 30);
export const hudCornerEnd = ({ endless, coop, timed }) => column(coop) + (endless ? 26 : timed ? 18 : 0);

// ---- pieces all engines share, so hearts, lives, icons and boss bars look the same everywhere

// A small painted icon with its top left corner at x, y; pale for a slot that is empty.
export function drawHudIcon(ctx, name, x, y, empty = false) {
    const img = sprites.images.get(name);
    if (!img) return false;
    const a = ctx.globalAlpha;
    if (empty) ctx.globalAlpha = a * 0.3;
    ctx.drawImage(img, x, y);
    ctx.globalAlpha = a;
    return true;
}

// What Bonzi's grenade button does, small: scream, pop-ups, lock-on. While one of them
// recharges it is pale and fills up from below.
const SPECIALS = [['scream_ring_1', '_screamCooldown', 720], ['popup_warning', '_popupCooldown', 360], ['gaze_reticule', '_gazeCooldown', 480]];
function drawSpecials(ctx, player, x, y) {
    SPECIALS.forEach(([name, left, full], i) => {
        const img = sprites.images.get(name);
        if (!img) return;
        const w = 10, h = Math.max(6, Math.min(10, Math.round(img.height * w / img.width))), small = sprites.fitted(name, w, h);
        const ready = 1 - Math.min(1, Math.max(0, player[left] || 0) / full), rows = Math.floor(ready * h), a = ctx.globalAlpha;
        const px = x + i * 11, py = y + ((10 - h) >> 1);
        ctx.globalAlpha = a * 0.3;
        ctx.drawImage(small, px, py);
        ctx.globalAlpha = a;
        if (rows) ctx.drawImage(small, 0, h - rows, w, rows, px, py + h - rows, w, rows);
    });
}

export const weaponIcon = (weapon) => 'weapon_icon_' + String(weapon || 'MG').toLowerCase();

// The head of whoever plays, and how many of him are left: 9x10 px, the number at +10.
// Blinks red with the last one.
export function drawLives(ctx, x, y, lives, color = '#fff') {
    const head = window.__game?.hero === 'bonzi' ? 'hud_life_bonzi' : 'hud_life';
    const last = lives <= 0 && Math.floor(performance.now() / 250) % 2 === 0;
    if (!drawHudIcon(ctx, head, x, y)) {
        ctx.fillStyle = '#c0c0d0'; ctx.fillRect(x + 1, y + 1, 7, 9);
        ctx.fillStyle = '#ff3030'; ctx.fillRect(x, y + 3, 9, 2);
    }
    if (last) sprites.drawSilhouette(ctx, head, '#ff5050', x, y);
    drawText(ctx, 'x' + lives, x + 10, y + 2, last ? '#ff5050' : color, 1);
}

// Health as one heart per point, 8 px apart. They blink while only two are left.
const HEART = [[1, 0, 2], [4, 0, 2], [0, 1, 7], [0, 2, 7], [1, 3, 5], [2, 4, 3], [3, 5, 1]];
export function drawHearts(ctx, x, y, hp, max, { full = '#ff4048', empty = '#3a1018' } = {}) {
    const beat = hp <= 2 && Math.floor(performance.now() / 133) % 2 === 0;
    for (let i = 0; i < max; i++, x += 8) {
        ctx.fillStyle = i < hp ? (beat ? '#ffe070' : full) : empty;
        for (const [dx, dy, w] of HEART) ctx.fillRect(x + dx, y + dy, w, 1);
        if (i < hp) { ctx.fillStyle = 'rgba(255,255,255,0.6)'; ctx.fillRect(x + 1, y + 1, 2, 1); }
    }
}

// A boss's name and health: one thin strip along the bottom edge. The floor of the
// lowest arenas ends 5 px above it, so nobody's feet are ever behind it.
export function drawBossBar(ctx, boss, { name = boss.name || 'BOSS', shielded = false } = {}) {
    const top = GAME.H - 11, h = 7, y = top + 2;
    const x = textWidth(name) + 11, w = GAME.W - 4 - x;
    ctx.fillStyle = 'rgba(8, 4, 14, 0.85)';
    ctx.fillRect(0, top, GAME.W, 11);
    ctx.fillStyle = '#3a2a4a';
    ctx.fillRect(0, top, GAME.W, 1);
    drawText(ctx, name, 5, y, '#ff6060', 1);
    // What the last hits took stays pale for a moment and then drains away.
    if (boss._ghostHp == null || boss._ghostHp < boss.hp) boss._ghostHp = boss.hp;
    if (boss._ghostHp > boss.hp) boss._ghostHp = Math.max(boss.hp, boss._ghostHp - boss.maxHp / 24);
    const share = Math.max(0, boss.hp / boss.maxHp), was = Math.max(0, boss._ghostHp / boss.maxHp);
    ctx.fillStyle = '#5a4668';
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = '#1a0810';
    ctx.fillRect(x + 1, y + 1, w - 2, h - 2);
    if (was > share + 0.005) {
        ctx.fillStyle = '#fff8c8';
        ctx.fillRect(x + 1, y + 1, Math.round((w - 2) * was), h - 2);
    }
    // Three steps: dark red above three quarters, red, and a pulse in the last quarter.
    ctx.fillStyle = shielded ? '#7a4a68' : share > 0.75 ? '#b41e2c' : share > 0.25 ? '#e03038'
        : Math.sin(performance.now() * 0.012) > 0 ? '#ff5050' : '#ff9030';
    const fill = share > 0 ? Math.max(1, Math.round((w - 2) * share)) : 0;
    ctx.fillRect(x + 1, y + 1, fill, h - 2);
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.fillRect(x + 1, y + 1, fill, 1);
    ctx.fillStyle = '#1a0810';
    for (const q of [0.25, 0.5, 0.75]) ctx.fillRect(x + Math.round(w * q), y + 1, 1, h - 2);
}

// Who is playing, once it gets dangerous: two hearts left, the last one, or in a rage.
const dangerMood = (p) => ((p.rageFrames || 0) > 0 ? 'rage' : p.hp <= 1 ? 'low' : p.hp <= 2 ? 'hurt' : '');
// Where drawHUD puts it below the column that ends at `corner`; null while there is no danger.
export const dangerFaceBox = (p, corner) => (dangerMood(p) ? { x: GAME.W - 32, y: corner + 1, w: 30, h: 28 } : null);
export function drawDangerFace(ctx, p, x, y, { bonzi = p.character === 'bonzi', shake = 0 } = {}) {
    const mood = dangerMood(p);
    const img = mood && sprites.images.get(`face_${bonzi ? 'bonzi' : 'clippy'}_${mood}`);
    if (!img) return;
    ctx.fillStyle = mood === 'rage' ? '#3a060c' : '#0e0814';
    ctx.fillRect(x + 1, y + 1, 28, 26);
    ctx.drawImage(img, x + 1 + shake, y + 1);
    ctx.fillStyle = mood === 'rage' ? '#a82020' : '#5a4668';
    ctx.fillRect(x, y, 30, 1); ctx.fillRect(x, y + 27, 30, 1);
    ctx.fillRect(x, y, 1, 28); ctx.fillRect(x + 29, y, 1, 28);
}

// The verdict on a beaten boss. It drops in above him, straight and in whole pixels, so
// his last moment stays in view. `t` counts up from 0, `left` down to 0; y is its top.
export function drawStamp(ctx, text, t, left, y) {
    const w = textWidth(text, 2) + 12, h = 22, x = (GAME.W - w) >> 1;
    y -= Math.round(Math.max(0, 1 - t / 7) * 14);
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, (t + 1) / 5, left / 30));
    ctx.fillStyle = 'rgba(26, 2, 6, 0.6)';
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = '#ff1a1a';
    for (const [d, thick] of [[0, 2], [-3, 1]]) {
        ctx.fillRect(x + d, y + d, w - 2 * d, thick);
        ctx.fillRect(x + d, y + h - d - thick, w - 2 * d, thick);
        ctx.fillRect(x + d, y + d, thick, h - 2 * d);
        ctx.fillRect(x + w - d - thick, y + d, thick, h - 2 * d);
    }
    drawTextOutlined(ctx, text, GAME.W / 2, y + 4, '#ff3030', '#3a0a0a', 2, 'center');
    ctx.restore();
}

// The name of a game mode in its slot under the health bar, clear of both lines.
function drawBadge(ctx, label, tint, back) {
    const w = textWidth(label) + 8;
    ctx.save();
    ctx.globalAlpha = 0.75 + Math.sin(performance.now() * 0.005) * 0.25;
    ctx.fillStyle = back;
    ctx.fillRect(4, 17, w, 11);
    ctx.fillStyle = tint;
    ctx.fillRect(4, 17, w, 1);
    ctx.fillRect(4, 27, w, 1);
    drawText(ctx, label, 8, 19, tint, 1);
    ctx.restore();
}

// Red light along the edges only, 22 px deep. The middle stays clear.
function hurtFrame() {
    const c = document.createElement('canvas'), D = 22;
    c.width = GAME.W; c.height = GAME.H;
    const g = c.getContext('2d');
    for (const [x0, y0, x1, y1] of [[0, 0, D, 0], [GAME.W, 0, GAME.W - D, 0], [0, 16, 0, 16 + D], [0, GAME.H, 0, GAME.H - D]]) {
        const s = g.createLinearGradient(x0, y0, x1, y1);
        s.addColorStop(0, 'rgba(255,40,40,0.9)');
        s.addColorStop(0.4, 'rgba(210,10,10,0.4)');
        s.addColorStop(1, 'rgba(180,0,0,0)');
        g.fillStyle = s;
        g.fillRect(0, 0, GAME.W, GAME.H);
    }
    return c;
}

export function drawHUD(ctx, state) {
    const { player, score, time, boss, camera, training,
            bossRush, timeTrial, stageTime,
            bestBossRushTime, bestTimeTrialTime, daily, endless, coopHud, announcing,
            lives = player.lives } = state;   // co-op passes its shared pool
    // Only actual damage flashes red. Respawn, dodge and shield invulnerability
    // also grant iFrames and must not falsely signal that the player was hit.
    if (player.hurtTimer > 0) {
        ctx.globalAlpha = Math.min(1, player.hurtTimer / 36) * 0.8;
        ctx.drawImage(drawHUD._hurtFrame ||= hurtFrame(), 0, 0);
        ctx.globalAlpha = 1;
    }
    // Off-screen damage indicator — light and an arrow on the edge, towards the source
    // Note: frame countdown happens in player.update, not here
    if (player.lastHurtSrc && player.lastHurtSrc.frames > 0 && camera) {
        const s = player.lastHurtSrc;
        const sx = s.x - camera.viewX;
        const sy = s.y - camera.viewY;
        const onScreen = sx >= 0 && sx < GAME.W && sy >= 0 && sy < GAME.H;
        // Also show arrow if damage came from BEHIND the player's facing direction —
        // even if it's on-screen, you couldn't see it without turning.
        const dxFromPlayer = s.x - (player.x + player.w / 2);
        const fromBehind = (player.facing > 0 && dxFromPlayer < -20) ||
                           (player.facing < 0 && dxFromPlayer >  20);
        if (!onScreen || fromBehind) {
            const ang = Math.atan2(sy - GAME.H / 2, sx - GAME.W / 2);
            const at = drawHurtEdge(ctx, ang, s.frames / 30);
            ctx.save();
            ctx.globalAlpha = Math.min(1, s.frames / 30);
            ctx.translate(Math.max(10, Math.min(GAME.W - 10, at.x)), Math.max(40, Math.min(GAME.H - 22, at.y)));
            ctx.rotate(ang);
            for (const [r, color] of [[8, '#1a0408'], [5, '#ff5a50']]) {
                ctx.fillStyle = color;
                ctx.beginPath();
                ctx.moveTo(r, 0); ctx.lineTo(2 - r, -r); ctx.lineTo(2 - r, r);
                ctx.fill();
            }
            ctx.restore();
        }
    }

    // Two fixed rows: health / weapon / boost / score above, resources /
    // combo / clock below. Keep the lower-left free for the mode badge.
    ctx.fillStyle = 'rgba(8, 4, 14, 0.85)';
    ctx.fillRect(0, 0, GAME.W, 16);
    // Resource backplate avoids text floating over busy stage artwork.
    ctx.fillStyle = 'rgba(8, 4, 14, 0.75)';
    ctx.fillRect(92, 16, GAME.W - 92, 13);
    ctx.fillStyle = '#3a2a4a';
    ctx.fillRect(0, 15, GAME.W, 1);
    ctx.fillRect(92, 28, GAME.W - 92, 1);
    ctx.fillRect(91, 16, 1, 13);

    drawLives(ctx, 0, 3, lives);

    // R207: heart icon beside the HP bar, in the gutter between the lives
    // and the bar. Blinks when HP is low so it doubles as a danger telltale.
    const heartX = 22;
    drawHearts(ctx, heartX, 5, player.hp > 1 ? 3 : player.hp, 1, { full: '#ff4060', empty: '#ff4060' });

    // HP bar — dark grey-violet bg so empty segments read as "empty" not
    // "red"; was #1a1018 which merged with the low-HP red border treatment.
    // R207: shifted barX from 28 to 30 to make room for the heart icon
    // in the gutter at x=22..26.
    const barX = 30, barY = 5, barW = 58, barH = 7;
    ctx.fillStyle = '#1a1428'; ctx.fillRect(barX, barY, barW, barH);
    const pct = Math.max(0, Math.min(1, player.hp / Math.max(1, player.maxHp)));
    const fillW = Math.floor(barW * pct);
    let fillColor = pct > 0.6 ? '#50ff70' : pct > 0.3 ? '#ffe070' : '#ff5050';
    // Low-HP pulse — alternate between red and bright white when ≤ 1
    if (player.hp <= 1) {
        const pulse = Math.sin(performance.now() * 0.015) > 0;
        fillColor = pulse ? '#ff5050' : '#fff';
    }
    ctx.fillStyle = fillColor;
    ctx.fillRect(barX, barY, fillW, barH);
    ctx.fillStyle = '#3a2a4a';
    ctx.fillRect(barX, barY, barW, 1);
    ctx.fillRect(barX, barY + barH - 1, barW, 1);
    // Segment dividers — one thin dark line at each HP unit boundary so the
    // bar reads as discrete chunks ("3 of 4 hp") instead of an analog fill.
    if (player.maxHp > 1) {
        ctx.fillStyle = '#0a0410';
        const segW = barW / player.maxHp;
        for (let i = 1; i < player.maxHp; i++) {
            const sx = barX + Math.floor(i * segW);
            ctx.fillRect(sx, barY, 1, barH);
        }
    }
    // Extra: when low HP, pulse a thin red border around HP bar
    if (player.hp <= 1) {
        ctx.fillStyle = '#ff3030';
        ctx.fillRect(barX - 1, barY - 1, barW + 2, 1);
        ctx.fillRect(barX - 1, barY + barH, barW + 2, 1);
        ctx.fillRect(barX - 1, barY - 1, 1, barH + 2);
        ctx.fillRect(barX + barW, barY - 1, 1, barH + 2);
    }

    // R180: shield charge bar — slim 3px strip directly under the HP bar.
    // R207: now always visible with a shield icon glyph in the gutter so
    // the player sees "shield exists, here's its state" even before they
    // use it (Milos playtest: needs persistent status indicator).
    // States read in this order:
    //   - shieldActive  : cyan glyph + pulsing white-cyan bar (held, absorbing)
    //   - shieldCooldown: dim grey glyph + recovery sweep bar
    //   - default       : blue glyph + charge bar (ready to deploy)
    {
        const sx = barX, sy = barY + barH + 1, sw = barW, sh = 3;
        // Shield icon — 4×4 chevron in the gutter, color-coded by state.
        const isActive = !!player.shieldActive;
        const inCD = (player.shieldCooldown || 0) > 0;
        const iconCol = isActive ? '#a0ffff' : (inCD ? '#405068' : '#60c0ff');
        const ix = heartX, iy = sy - 1; // align with shield bar row
        ctx.fillStyle = iconCol;
        // Shield chevron — 5-wide top, narrowing to point
        ctx.fillRect(ix + 0, iy + 0, 5, 1);
        ctx.fillRect(ix + 0, iy + 1, 5, 1);
        ctx.fillRect(ix + 1, iy + 2, 3, 1);
        ctx.fillRect(ix + 2, iy + 3, 1, 1);
        // Bar background
        ctx.fillStyle = '#0a1424';
        ctx.fillRect(sx, sy, sw, sh);
        if (inCD) {
            // Cooldown: bar fills from left → right as cooldown ticks down
            const cdMax = 300;
            const recovered = Math.max(0, Math.min(1, 1 - (player.shieldCooldown / cdMax)));
            ctx.fillStyle = '#405068';
            ctx.fillRect(sx, sy, Math.floor(sw * recovered), sh);
        } else {
            const sPct = Math.max(0, Math.min(1, (player.shieldCharge || 0) / 3));
            const sFill = Math.floor(sw * sPct);
            const sColor = isActive ? '#a0ffff' : '#60c0ff';
            ctx.fillStyle = sColor;
            ctx.fillRect(sx, sy, sFill, sh);
        }
        // Segment ticks at each whole-charge boundary
        ctx.fillStyle = '#0a0410';
        for (let i = 1; i < 3; i++) {
            const tx = sx + Math.floor((i / 3) * sw);
            ctx.fillRect(tx, sy, 1, sh);
        }
    }

    // Weapon: small color-coded glyph + abbreviated name
    const w = WEAPON[player.weapon] || WEAPON.MG;
    // R254: HOMING internal id remains for save compat, but the user-facing
    // label is ROCKET to match its R248 redesign (orange-red RPG with
    // explosive impact, not a magical pink homing bolt).
    const WEAPON_LABELS = {
        MG: 'MACHINE', SPREAD: 'SPREAD', LASER: 'LASER',
        FLAME: 'FLAME',   HOMING: 'ROCKET', THUNDER: 'THUNDER',
        SHOTGUN: 'SHOTGUN', CHAINSAW: 'CHAINSAW', BANANA: 'BANANA',
    };
    // The gun itself, 14x8, cut from the same painting as the one in his hands.
    // On pickup, flash its colour behind it for ~30 frames.
    const ix = 92, iy = 4, nameX = ix + 17;
    if ((player.weaponPickupFlash || 0) > 0) {
        ctx.globalAlpha = player.weaponPickupFlash / 30;
        ctx.fillStyle = w.color;
        ctx.fillRect(ix - 1, iy - 2, 16, 12);
        ctx.globalAlpha = 1;
    }
    drawHudIcon(ctx, weaponIcon(player.weapon), ix, iy);
    // Weapon name (shorter for HUD: drop the long ones)
    const label = WEAPON_LABELS[player.weapon] || player.weapon;
    drawText(ctx, label, nameX, 5, w.color, 1);
    // Weapon tier indicator: up to 3 filled chevrons next to the name showing
    // the current weapon level. Filled chevrons in weapon color, unfilled
    // muted grey. Replaces the old "xN" text — reads as an upgrade tier
    // strip instead of a multiplier number.
    const tier = Math.max(1, Math.min(3, player.weaponLevel || 1));
    const tx = nameX + (label.length * 6) + 3;
    for (let i = 0; i < 3; i++) {
        const filled = i < tier;
        ctx.fillStyle = filled ? w.color : '#3a2a4a';
        const px = tx + i * 3;
        // Tiny chevron > shape (3x5)
        ctx.fillRect(px, 5, 1, 1);
        ctx.fillRect(px + 1, 6, 1, 1);
        ctx.fillRect(px, 7, 1, 1);
    }

    // MG heat bar — 20px wide bar below the chevrons, fills warm-yellow at
    // low heat → red at high heat. Pulses red while venting. Only renders
    // for MG since it's the only weapon with heat.
    if (player.weapon === 'MG') {
        const heat = player.mgHeat || 0;
        const venting = (player.mgVentLock || 0) > 0;
        const hx = nameX;
        const hy = 13;   // clear of the weapon name, whose last row it used to hide
        const hw = 20, hh = 2;
        ctx.fillStyle = '#1a0810';
        ctx.fillRect(hx, hy, hw, hh);
        const fillW = Math.max(0, Math.min(hw, Math.floor(hw * heat / 100)));
        let hColor;
        if (venting) {
            const flash = (performance.now() % 200) < 100;
            hColor = flash ? '#ff4040' : '#a02020';
        } else if (heat > 75) hColor = '#ff8030';
        else if (heat > 40) hColor = '#ffc060';
        else hColor = '#80c080';
        ctx.fillStyle = hColor;
        ctx.fillRect(hx, hy, fillW, hh);
    }

    if (player.character === 'bonzi') drawSpecials(ctx, player, 93, 17);
    // Grenade inventory slot — resource row, below the weapon. Always
    // visible so the player learns where to look for it; dimmed when
    // count is 0 (Milos playtest feedback: needs to be a persistent slot
    // so it reads as "this is where grenades live", not appear/vanish).
    else {
        const gx = 95, gy = 17;
        const grenCount = player.grenades || 0;
        const hasGren = grenCount > 0;
        // Pickup flash — green halo behind the grenade, decays over 30f
        if (hasGren && (player.grenadePickupFlash || 0) > 0) {
            ctx.globalAlpha = player.grenadePickupFlash / 30;
            ctx.fillStyle = '#80ff40';
            ctx.fillRect(gx - 2, gy - 1, 11, 12);
            ctx.globalAlpha = 1;
        }
        drawHudIcon(ctx, 'hud_grenade', gx, gy, !hasGren);
        // Count text — green when held, dim grey when empty.
        drawText(ctx, 'x' + grenCount, gx + 9, gy + 2,
                 hasGren ? '#80ff40' : '#606868', 1);
    }

    // R223: CLIPPY TAG counter — next to the grenade slot. Persists
    // across stages so the run-total stays visible. 24 max (3 × 8
    // main stages) drives the FULL SET achievement. Drawn even when
    // 0 so the player learns the slot exists; dim when empty.
    {
        const tx = 128, ty = 17;
        const count = player.tagsFound || 0;
        const has = count > 0;
        drawHudIcon(ctx, 'hud_tag', tx, ty, !has);
        drawText(ctx, 'x' + count, tx + 12, ty + 2,
                 has ? '#e0e0e8' : '#606868', 1);
    }

    // A collected exit key remains visible after its world-space fanfare.
    if (player.hasExitKey) drawHudIcon(ctx, 'hud_key', 193, 19);

    // Weapon inventory dots — small color-keyed pips to the right of the
    // weapon icon block showing held weapons. Active slot gets a 2px halo;
    // inactive slots are 1px dots in the weapon's color. Only renders if
    // the player has picked up at least one non-MG weapon.
    const inv = player.weaponInventory;
    if (inv && inv.length > 1) {
        const dx0 = nameX + 24;
        for (let i = 0; i < inv.length; i++) {
            const code = inv[i];
            const wInv = WEAPON[code] || { color: '#fff' };
            const active = code === player.weapon;
            const px = dx0 + i * 4;
            const py = 13;
            if (active) {
                ctx.fillStyle = '#fff';
                ctx.fillRect(px - 1, py - 1, 3, 3);
            }
            ctx.fillStyle = wInv.color;
            ctx.fillRect(px, py, 1, 1);
        }
    }

    // Combo + decay bar — bar below the number shrinks as comboTimer drains.
    // Telegraphs the "how long do I have to land the next hit" window so
    // players can keep streaks alive intentionally.
    if (player.combo >= 3) {
        const x = 168;
        // Tier color matches combo milestones
        const cColor = player.combo >= 20 ? '#ff60ff'
                     : player.combo >= 10 ? '#ff8050'
                     : player.combo >= 5  ? '#ffe070' : '#fff';
        // Cap the display width; long endless streaks must not eat the key
        // or clock slots. The real combo and score multiplier stay intact.
        const comboLabel = player.combo > 99 ? '99+' : player.combo + 'x';
        drawText(ctx, comboLabel, x, 18, cColor, 1);
        // Decay bar — comboTimer maxes at 90 frames (1.5s) per hit. Bar
        // shrinks left-to-right as the timer drains; flashes red under 20%.
        const cMax = 90;
        const cT = Math.min(1, (player.comboTimer || 0) / cMax);
        const barW = 18;
        const fillW = Math.max(0, Math.floor(barW * cT));
        ctx.fillStyle = '#1a0810';
        ctx.fillRect(x, 26, barW, 1);
        const lowFlash = cT < 0.2 && (performance.now() % 200 < 100);
        ctx.fillStyle = lowFlash ? '#ff5050' : cColor;
        ctx.fillRect(x, 26, fillW, 1);
    }

    // R606: Overcharge meter. While filling, a gold bar charges left-to-right;
    // when lit, the label pulses and the bar drains as the boost burns down.
    const ocMax = 50, ocDur = 150;
    const ocActive = (player.overchargeFrames || 0) > 0;
    if (ocActive || (player.overchargeMeter || 0) > 0) {
        const x = 176, y = 12, barW = 18;
        if (ocActive) {
            const lit = (performance.now() % 320 < 160);
            drawText(ctx, 'OVR', x, 5, lit ? '#fff' : '#ffd040', 1);
            const t = Math.min(1, (player.overchargeFrames || 0) / ocDur);
            ctx.fillStyle = '#241a04';
            ctx.fillRect(x, y, barW, 2);
            ctx.fillStyle = '#ffd040';
            ctx.fillRect(x, y, Math.max(0, Math.floor(barW * t)), 2);
        } else {
            const t = Math.min(1, (player.overchargeMeter || 0) / ocMax);
            drawText(ctx, 'OVR', x, 5, '#7a6a30', 1);
            ctx.fillStyle = '#241a04';
            ctx.fillRect(x, y, barW, 2);
            ctx.fillStyle = '#c8a020';
            ctx.fillRect(x, y, Math.max(0, Math.floor(barW * t)), 2);
        }
    }

    // Score — flashes briefly when score increases. Static counters feel
    // dead; the flash makes kills feel rewarding even when the popup is
    // off-screen or buried in particle noise.
    if (drawHUD._lastScore == null || drawHUD._scorePlayer !== player || score < drawHUD._lastScore) {
        drawHUD._lastScore = score;
        drawHUD._scoreFlash = 0;
    }
    if (score > drawHUD._lastScore) {
        drawHUD._scoreFlash = 12;
    }
    drawHUD._lastScore = score;
    drawHUD._scorePlayer = player;
    const scoreFlash = drawHUD._scoreFlash || 0;
    if (scoreFlash > 0) drawHUD._scoreFlash = scoreFlash - 1;
    const scoreColor = scoreFlash > 6 ? '#fff' : '#ffe070';
    // Outlined score so it stays readable across all painted bgs — same
    // treatment as the floating damage numbers.
    drawTextOutlined(ctx, ('000000' + score).slice(-6), GAME.W - 4, 5, scoreColor, '#1a0800', 1, 'right');

    // Speedrun timer (small, under bar)
    const min = Math.floor(time / 3600);
    const sec = Math.floor((time / 60) % 60);
    const t = `${String(min).padStart(2,'0')}:${String(sec).padStart(2,'0')}`;
    drawTextOutlined(ctx, t, GAME.W - 4, 18, '#7af0ff', '#001020', 1, 'right');

    // R467: face portrait — only shown during DANGER (HP ≤ 2) or RAGE. Avoids
    // cluttering the platformer HUD during normal play but gives a strong visual
    // beat when things get dire. The timer and the special modes' pace own the
    // corner above it.
    drawDangerFace(ctx, player, GAME.W - 32,
        hudCornerEnd({ endless, coop: coopHud, timed: bossRush || timeTrial }) + 1,
        // Damage shake when iframes high
        { shake: player.iFrames > 60 && !options.get('reducedMotion') ? ((Math.random() - 0.5) * 3) | 0 : 0 });

    // Controller icon (small) when gamepad connected
    if (input.gamepadIndex != null) {
        const ix = 212, iy = 20;
        ctx.fillStyle = '#50ff70';
        ctx.fillRect(ix, iy, 8, 4);
        ctx.fillRect(ix - 2, iy + 1, 2, 2);
        ctx.fillRect(ix + 8, iy + 1, 2, 2);
        ctx.fillRect(ix + 2, iy - 1, 1, 1);
        ctx.fillRect(ix + 5, iy - 1, 1, 1);
    }

    // In-game achievement unlock banner — top-center, fades over 300f (5s).
    // Phases: 0-20 slide-in + fade-in, 20-250 hold, 250-300 fade-out.
    // One announcement at a time: it waits for the name of a boss or a wave.
    const banner = announcing ? null : achievements.activeBanner?.();
    if (banner) {
        const a = achievements.get(banner.id);
        if (a) {
            const age = banner.age;
            let alpha = 1;
            let slideY = 0;
            if (age < 20) {
                const t = age / 20;
                alpha = t;
                // Slide-in from 16px above final position, eased
                const eased = 1 - (1 - t) * (1 - t);
                slideY = -16 * (1 - eased);
            }
            else if (age > 250) alpha = Math.max(0, (300 - age) / 50);
            ctx.globalAlpha = alpha;
            // Moved over where a column hangs under the clock, down in Training
            const bw = 146, bh = 23, by = (training ? 84 : 32) + slideY;
            const bx = coopHud || endless || bossRush || timeTrial ? 40 : (GAME.W - bw) / 2;
            ctx.fillStyle = '#0a0612';
            ctx.fillRect(bx, by, bw, bh);
            ctx.fillStyle = '#ffe070';
            ctx.fillRect(bx, by, bw, 1);
            ctx.fillRect(bx, by + bh - 1, bw, 1);
            // Trophy chip on the left
            ctx.fillStyle = '#3a2818';
            ctx.fillRect(bx + 3, by + 3, 14, 17);
            ctx.fillStyle = '#1a0000';
            ctx.fillRect(bx + 4, by + 4, 12, 15);
            drawText(ctx, a.icon, bx + 10, by + 8, '#ffe070', 1, 'center');
            drawText(ctx, 'ACHIEVEMENT UNLOCKED', bx + 21, by + 4, '#ffe070', 1, 'left');
            drawText(ctx, a.name, bx + 21, by + 13, '#fff', 1, 'left');
            ctx.globalAlpha = 1;
        }
    }

    // Boss HP bar
    if (boss && boss.alive) {
        drawBossBar(ctx, boss);
        // A boss off to the side has a marker of its own (bossMarker). One above
        // or below the picture gets a pulsing arrow at the edge, but only when
        // nothing that is painted of him shows any more, or it lies on his face.
        const body = boss.hurtBox?.() || boss;
        const above = camera && body.y + body.h - camera.viewY < 30;
        const below = camera && body.y - camera.viewY > GAME.H - 14;
        const beside = camera && (boss.x >= camera.viewX + GAME.W || boss.x + boss.w <= camera.viewX);
        if ((above || below) && !beside) {
            const x = Math.max(10, Math.min(GAME.W - 10, Math.round(boss.x + boss.w / 2 - camera.viewX)));
            ctx.save();
            ctx.globalAlpha = 0.75 + Math.sin(performance.now() * 0.012) * 0.25;
            drawTextOutlined(ctx, above ? '^' : 'v', x + 1, above ? 34 : GAME.H - 34, '#ff5050', '#1a0000', 2, 'center');
            ctx.restore();
        }
    }
    // Boss Rush + Time Trial badges — same top-left slot as training so
    // mode-flagged runs always show a visible identifier. Boss-rush + time-
    // trial also surface the current stageTime + best on the right side of
    // the HUD so progress reads at a glance.
    if (bossRush || timeTrial) {
        const tint = bossRush ? '#ff80a0' : '#80c0ff';
        drawBadge(ctx, bossRush ? 'BOSS RUSH' : 'TIME TRIAL', tint, bossRush ? '#1a0810' : '#08141a');
        // Prominent run-clock + best — drawn under the score / timer column
        // on the top-right so the player sees their pace as they fight.
        const ry = column(coopHud) + 2;
        const m = Math.floor((stageTime || 0) / 3600);
        const s = Math.floor(((stageTime || 0) / 60) % 60);
        const runStr = String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
        const best = bossRush ? (bestBossRushTime || 0) : (bestTimeTrialTime || 0);
        // Run clock pulses gold when ahead of personal best — feedback that
        // the player is on PB pace without needing them to do mental math.
        // No best yet → neutral tint (no pace to beat).
        const aheadOfBest = best > 0 && (stageTime || 0) < best;
        const runCol = aheadOfBest ? '#80ff80' : tint;
        drawTextOutlined(ctx, 'RUN  ' + runStr, GAME.W - 4, ry, runCol, '#0a0612', 1, 'right');
        if (best > 0) {
            const bm = Math.floor(best / 3600);
            const bs = Math.floor((best / 60) % 60);
            const bestStr = String(bm).padStart(2, '0') + ':' + String(bs).padStart(2, '0');
            drawTextOutlined(ctx, 'BEST ' + bestStr, GAME.W - 4, ry + 8, '#c0a0d0', '#0a0612', 1, 'right');
        }
    }
    // R609: Endless / Survival badge + wave readout. Gold pulsing label in the
    // top-left mode slot; current wave + best survived on the top-right under
    // the score so survival depth reads at a glance. A centered "WAVE N" banner
    // flashes at each wave start (bannerT > 0).
    if (endless) {
        drawBadge(ctx, 'ENDLESS', '#ffd040', '#1a1408');
        // Wave + best on the right column. R701: below the co-op corner HUD.
        const ey = column(coopHud) + 2;
        drawTextOutlined(ctx, 'WAVE ' + (endless.wave || 0), GAME.W - 4, ey, '#ffd040', '#0a0612', 1, 'right');
        if (endless.best > 0) {
            drawTextOutlined(ctx, 'BEST ' + endless.best, GAME.W - 4, ey + 8, '#c0a0d0', '#0a0612', 1, 'right');
        }
        // R696: active mutator tag under the wave readout — persistent
        // reminder of what's twisting the current wave.
        if (endless.mutator && endless.state === 'active') {
            drawTextOutlined(ctx, endless.mutator.name, GAME.W - 4, ey + 16, '#ff6040', '#0a0612', 1, 'right');
        }
        // Center wave-start banner.
        if (endless.bannerT > 0 && endless.state === 'active') {
            const a = Math.min(1, endless.bannerT / 30);
            ctx.save();
            ctx.globalAlpha = a;
            drawTextOutlined(ctx, 'WAVE ' + endless.wave, GAME.W / 2, 40, '#ffd040', '#1a0800', 2, 'center');
            // R696: mutator callout rides the wave banner so the twist is
            // announced the moment the wave starts.
            if (endless.mutator) {
                drawTextOutlined(ctx, endless.mutator.name, GAME.W / 2, 58, '#ff6040', '#1a0800', 1, 'center');
                drawTextOutlined(ctx, endless.mutator.desc, GAME.W / 2, 68, '#c0a0d0', '#0a0612', 1, 'center');
            }
            ctx.restore();
        }
    }
    // Training-ground badge — small green pulsing label tucked into the
    // top-LEFT, just under the HP bar. Won't collide with the score / timer
    // on the right, the lives icon stack, or the centered zone banners.
    if (training) drawBadge(ctx, 'TRAINING', '#7af0bf', '#0a1a14');
    // Daily Challenge badge — gold pulsing label in the same top-left slot,
    // showing the active challenge name (e.g. "AUSTERITY") so the player is
    // always reminded which modifiers are in effect this run.
    if (daily && daily.name) drawBadge(ctx, daily.name, '#ffe070', '#1a1408');
}

// Small icon for title and menus.
export function drawClippyIcon(ctx, x, y) {
    drawClippyFrame(ctx, 'idle', x, y, false);
}
