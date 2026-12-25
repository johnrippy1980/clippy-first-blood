// HUD overlay. Lives, hp, weapon, score, combo, boss bar, speedrun timer.

import { GAME, WEAPON } from './constants.js';
import { drawText, drawTextOutlined } from './pixelfont.js';
import { drawClippyFrame, sprites } from './sprites.js';
import { input } from './input.js';
import { achievements } from './achievements.js';

export function drawHUD(ctx, state) {
    const { player, score, time, boss, camera, training,
            bossRush, timeTrial, stageTime,
            bestBossRushTime, bestTimeTrialTime, daily, endless, coopHud,
            lives = player.lives } = state;   // co-op passes its shared pool
    // Lazy-build a single radial gradient cached on the function (geometry is constant)
    if (!drawHUD._vignetteGrad) {
        const g = ctx.createRadialGradient(GAME.W / 2, GAME.H / 2, 30, GAME.W / 2, GAME.H / 2, GAME.W * 0.7);
        g.addColorStop(0, 'rgba(255,0,0,0)');
        g.addColorStop(0.6, 'rgba(180,0,0,0.3)');
        g.addColorStop(1, 'rgba(255,40,40,1)');
        drawHUD._vignetteGrad = g;
    }
    // Only actual damage flashes red. Respawn, dodge and shield invulnerability
    // also grant iFrames and must not falsely signal that the player was hit.
    if (player.hurtTimer > 0) {
        const t = player.hurtTimer / 36;
        const alpha = Math.min(0.55, t * 0.55);
        ctx.globalAlpha = alpha;
        ctx.fillStyle = drawHUD._vignetteGrad;
        ctx.fillRect(0, 0, GAME.W, GAME.H);
        ctx.globalAlpha = 1;
    }
    // Off-screen damage indicator — arrow on the screen edge pointing to the source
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
            // Project the source position onto the screen edge from screen center
            const cxn = GAME.W / 2, cyn = GAME.H / 2;
            const dx = sx - cxn, dy = sy - cyn;
            const ang = Math.atan2(dy, dx);
            // Find edge intersection
            const mx = GAME.W / 2 - 12, my = GAME.H / 2 - 12;
            const sc = Math.min(mx / Math.abs(Math.cos(ang) || 0.001), my / Math.abs(Math.sin(ang) || 0.001));
            const ax = Math.round(cxn + Math.cos(ang) * sc);
            const ay = Math.round(cyn + Math.sin(ang) * sc);
            // Pulse + fade with frames
            const a = Math.min(1, s.frames / 30) * (0.6 + Math.sin(s.frames * 0.4) * 0.3);
            ctx.globalAlpha = a;
            ctx.fillStyle = '#ff3030';
            // Triangle arrow pointing toward source
            const len = 7;
            const c = Math.cos(ang), si = Math.sin(ang);
            for (let i = 0; i < len; i++) {
                const w = len - i;
                for (let j = -w; j <= w; j++) {
                    const px = ax + c * (i - len) - si * j;
                    const py = ay + si * (i - len) + c * j;
                    ctx.fillRect(Math.round(px), Math.round(py), 1, 1);
                }
            }
            ctx.globalAlpha = 1;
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

    // Lives icon — tiny Clippy paperclip silhouette. Flashes red when on
    // the final life (lives===0 = last respawn ahead).
    const lastLife = lives <= 0;
    const lifePulse = lastLife && (Math.floor(performance.now() / 250) % 2 === 0);
    const clipCol = lifePulse ? '#ff5050' : '#c0c0d0';
    // Mini-Clippy paperclip shape (8px tall × 6px wide), anchored at (2, 3).
    // Outer loop + inner notch on the right side — reads as paperclip even
    // at this size.
    ctx.fillStyle = clipCol;
    ctx.fillRect(2, 4, 5, 1); // top bar
    ctx.fillRect(2, 4, 1, 9); // left vert
    ctx.fillRect(6, 4, 1, 7); // right outer vert
    ctx.fillRect(2, 12, 6, 1); // bottom bar
    ctx.fillRect(4, 6, 1, 6); // inner divider
    ctx.fillRect(4, 6, 2, 1); // inner top
    // Red headband across the top — Clippy's signature
    ctx.fillStyle = '#ff3030';
    ctx.fillRect(2, 3, 5, 1);
    // Two eye dots
    ctx.fillStyle = '#000';
    ctx.fillRect(3, 7, 1, 1);
    ctx.fillRect(5, 7, 1, 1);
    drawText(ctx, 'x' + lives, 10, 5, lifePulse ? '#ff5050' : '#fff', 1);

    // R207: heart icon beside the HP bar. 5×5 pixel-art heart sits in
    // the 6px gutter between lives-counter and bar start. Pulses red
    // when HP is low so it doubles as a danger telltale even if the
    // bar itself is hidden by overlays.
    const heartX = 22, heartY = 6;
    const heartPulse = (player.hp <= 1) && (Math.floor(performance.now() / 200) % 2 === 0);
    ctx.fillStyle = heartPulse ? '#fff' : '#ff4060';
    // Heart shape — two top bumps + diamond tail
    ctx.fillRect(heartX + 0, heartY + 1, 2, 1);   // left bump
    ctx.fillRect(heartX + 3, heartY + 1, 2, 1);   // right bump
    ctx.fillRect(heartX + 0, heartY + 2, 5, 1);   // mid bar
    ctx.fillRect(heartX + 1, heartY + 3, 3, 1);   // tail wide
    ctx.fillRect(heartX + 2, heartY + 4, 1, 1);   // tail tip
    // Highlight pixel — top-left of the left bump
    ctx.fillStyle = heartPulse ? '#ff8080' : '#ffa0b0';
    ctx.fillRect(heartX + 0, heartY + 1, 1, 1);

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
    // Weapon icon glyph: 7x7 colored bullet shape based on weapon.
    // On pickup, flash a bright ring behind the glyph for ~30 frames.
    const ix = 94, iy = 4;
    if ((player.weaponPickupFlash || 0) > 0) {
        const t = player.weaponPickupFlash / 30;
        ctx.globalAlpha = t;
        ctx.fillStyle = w.color;
        ctx.fillRect(ix - 2, iy - 2, 11, 11);
        ctx.fillStyle = '#fff';
        ctx.fillRect(ix - 1, iy - 1, 9, 9);
        ctx.globalAlpha = 1;
    }
    ctx.fillStyle = w.color;
    if (player.weapon === 'SPREAD') {
        // 3-prong fan
        ctx.fillRect(ix, iy + 2, 2, 2);
        ctx.fillRect(ix + 2, iy, 2, 2);
        ctx.fillRect(ix + 2, iy + 4, 2, 2);
        ctx.fillRect(ix + 4, iy + 2, 2, 2);
    } else if (player.weapon === 'LASER') {
        ctx.fillRect(ix, iy + 2, 7, 2);
    } else if (player.weapon === 'FLAME') {
        ctx.fillRect(ix + 1, iy + 1, 5, 5);
        ctx.fillStyle = '#ffe070';
        ctx.fillRect(ix + 2, iy + 2, 3, 3);
    } else if (player.weapon === 'HOMING') {
        // diamond
        ctx.fillRect(ix + 3, iy, 2, 2);
        ctx.fillRect(ix + 1, iy + 2, 6, 2);
        ctx.fillRect(ix + 3, iy + 4, 2, 2);
    } else if (player.weapon === 'THUNDER') {
        // lightning zigzag
        ctx.fillRect(ix + 2, iy, 2, 2);
        ctx.fillRect(ix + 1, iy + 2, 2, 2);
        ctx.fillRect(ix + 3, iy + 4, 2, 2);
    } else if (player.weapon === 'SHOTGUN') {
        // 6-pellet scatter cluster
        ctx.fillRect(ix, iy, 2, 2);
        ctx.fillRect(ix + 3, iy, 2, 2);
        ctx.fillRect(ix + 5, iy + 1, 2, 2);
        ctx.fillRect(ix + 1, iy + 3, 2, 2);
        ctx.fillRect(ix + 4, iy + 4, 2, 2);
        ctx.fillRect(ix + 6, iy + 5, 1, 1);
    } else if (player.weapon === 'CHAINSAW') {
        // Tiny chainsaw bar w/ teeth
        ctx.fillRect(ix, iy + 2, 7, 2);
        ctx.fillStyle = '#fff';
        ctx.fillRect(ix + 1, iy + 4, 1, 1);
        ctx.fillRect(ix + 3, iy + 4, 1, 1);
        ctx.fillRect(ix + 5, iy + 4, 1, 1);
        ctx.fillStyle = w.color;
    } else {
        // MG: 3-round burst
        ctx.fillRect(ix, iy + 2, 2, 2);
        ctx.fillRect(ix + 3, iy + 2, 2, 2);
        ctx.fillRect(ix + 6, iy + 2, 2, 2);
    }
    // Weapon name (shorter for HUD: drop the long ones)
    const label = WEAPON_LABELS[player.weapon] || player.weapon;
    drawText(ctx, label, ix + 12, 5, w.color, 1);
    // Weapon tier indicator: up to 3 filled chevrons next to the name showing
    // the current weapon level. Filled chevrons in weapon color, unfilled
    // muted grey. Replaces the old "xN" text — reads as an upgrade tier
    // strip instead of a multiplier number.
    const tier = Math.max(1, Math.min(3, player.weaponLevel || 1));
    const tx = ix + 12 + (label.length * 6) + 3;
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
        const hx = ix + 12;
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

    // Grenade inventory slot — resource row, below the weapon. Always
    // visible so the player learns where to look for it; dimmed when
    // count is 0 (Milos playtest feedback: needs to be a persistent slot
    // so it reads as "this is where grenades live", not appear/vanish).
    {
        const gx = 96, gy = 19;
        const grenCount = player.grenades || 0;
        const hasGren = grenCount > 0;
        // Pickup flash — green halo behind the pellet, decays over 30f
        if (hasGren && (player.grenadePickupFlash || 0) > 0) {
            const t = player.grenadePickupFlash / 30;
            ctx.globalAlpha = t;
            ctx.fillStyle = '#80ff40';
            ctx.fillRect(gx - 2, gy - 2, 8, 9);
            ctx.fillStyle = '#fff';
            ctx.fillRect(gx - 1, gy - 1, 6, 7);
            ctx.globalAlpha = 1;
        }
        // Pellet body — full color when held, dimmed when empty.
        ctx.fillStyle = hasGren ? '#406030' : '#1a2418';
        ctx.fillRect(gx, gy, 4, 5);
        ctx.fillStyle = hasGren ? '#80a040' : '#3a4830';
        ctx.fillRect(gx + 1, gy + 1, 2, 3);
        // Pin/lever
        ctx.fillStyle = hasGren ? '#a0a0a0' : '#404040';
        ctx.fillRect(gx + 1, gy - 1, 2, 1);
        // Count text — green when held, dim grey when empty.
        drawText(ctx, 'x' + grenCount, gx + 6, gy + 1,
                 hasGren ? '#80ff40' : '#404848', 1);
    }

    // R223: CLIPPY TAG counter — next to the grenade slot. Persists
    // across stages so the run-total stays visible. 24 max (3 × 8
    // main stages) drives the FULL SET achievement. Drawn even when
    // 0 so the player learns the slot exists; dim when empty.
    {
        const tx = 132, ty = 19;
        const count = player.tagsFound || 0;
        const has = count > 0;
        // Tiny paperclip glyph (5×7)
        ctx.fillStyle = has ? '#c0c0d0' : '#404048';
        ctx.fillRect(tx, ty, 1, 5);          // left wire
        ctx.fillRect(tx + 3, ty + 1, 1, 4);  // right wire (inset)
        ctx.fillRect(tx, ty, 4, 1);          // top arc
        ctx.fillRect(tx, ty + 4, 3, 1);      // bottom curl
        if (has) {
            ctx.fillStyle = '#fff';
            ctx.fillRect(tx + 1, ty + 1, 1, 1);  // glint
        }
        drawText(ctx, 'x' + count, tx + 6, ty,
                 has ? '#e0e0e8' : '#404848', 1);
    }

    // A collected exit key remains visible after its world-space fanfare.
    if (player.hasExitKey) {
        ctx.fillStyle = '#ffd040';
        ctx.fillRect(200, 19, 4, 4);
        ctx.fillRect(203, 21, 5, 1);
        ctx.fillRect(206, 22, 1, 2);
        ctx.fillRect(208, 21, 1, 2);
        ctx.fillStyle = '#0a0612';
        ctx.fillRect(201, 20, 2, 2);
    }

    // Weapon inventory dots — small color-keyed pips to the right of the
    // weapon icon block showing held weapons. Active slot gets a 2px halo;
    // inactive slots are 1px dots in the weapon's color. Only renders if
    // the player has picked up at least one non-MG weapon.
    const inv = player.weaponInventory;
    if (inv && inv.length > 1) {
        const dx0 = ix + 36;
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

    // R467: Doom-style face portrait — only shown during DANGER (HP ≤ 2) or
    // RAGE. Avoids cluttering the platformer HUD during normal play but
    // gives a strong visual beat when things get dire. Uses the Doom face
    // sprites generated in R435.
    let faceKey = null;
    if ((player.rageFrames || 0) > 0) faceKey = 'doom_face_rage';
    else if (player.hp <= 1) faceKey = 'doom_face_hurt3';
    else if (player.hp <= 2) faceKey = 'doom_face_hurt2';
    if (faceKey) {
        const faceImg = sprites.images?.get(faceKey);
        if (faceImg?.complete && faceImg.naturalWidth > 0) {
            // Timer and special-mode pace readouts own the top-right.
            const fx = GAME.W - 28 - 4;
            const fy = endless ? (coopHud ? 82 : 58) : coopHud ? 54 : bossRush || timeTrial ? 48 : 30;
            ctx.save();
            ctx.imageSmoothingEnabled = false;
            // Damage shake when iframes high
            const shake = (player.iFrames > 60) ? ((Math.random() - 0.5) * 2) | 0 : 0;
            ctx.drawImage(faceImg, fx + shake, fy + shake, 24, 24);
            ctx.restore();
        }
    }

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
    const banner = achievements.activeBanner?.();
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
            const bx = GAME.W / 2 - 70, by = 32 + slideY, bw = 140, bh = 22;
            ctx.fillStyle = '#0a0612';
            ctx.fillRect(bx, by, bw, bh);
            ctx.fillStyle = '#ffe070';
            ctx.fillRect(bx, by, bw, 1);
            ctx.fillRect(bx, by + bh - 1, bw, 1);
            // Trophy chip on the left
            ctx.fillStyle = '#3a2818';
            ctx.fillRect(bx + 3, by + 3, 14, 16);
            ctx.fillStyle = '#1a0000';
            ctx.fillRect(bx + 4, by + 4, 12, 14);
            drawText(ctx, a.icon, bx + 10, by + 7, '#ffe070', 1, 'center');
            drawText(ctx, 'ACHIEVEMENT UNLOCKED', bx + 21, by + 4, '#ffe070', 1, 'left');
            drawText(ctx, a.name, bx + 21, by + 13, '#fff', 1, 'left');
            ctx.globalAlpha = 1;
        }
    }

    // Boss HP bar
    if (boss && boss.alive) {
        const bx = 30, by = GAME.H - 18, bw = GAME.W - 60, bh = 6;
        ctx.fillStyle = 'rgba(0,0,0,0.8)';
        ctx.fillRect(bx - 2, by - 8, bw + 4, bh + 12);
        drawTextOutlined(ctx, boss.name || 'BOSS', GAME.W / 2, by - 7, '#ff5050', '#1a0000', 1, 'center');
        const bp = boss.hp / boss.maxHp;
        // Damage-chip ghost bar — track the previous HP we drew. When boss.hp
        // drops, the ghost bar drains from old → new over ~24 frames so the
        // player can read the magnitude of the hit. Cached on the boss instance
        // (so per-boss; clears with the boss).
        if (boss._ghostHp == null || boss._ghostHp < boss.hp) boss._ghostHp = boss.hp;
        if (boss._ghostHp > boss.hp) {
            // Drain at ~maxHp/24 per tick — landing at boss.hp after ~24 frames.
            const drainRate = boss.maxHp / 24;
            boss._ghostHp = Math.max(boss.hp, boss._ghostHp - drainRate);
        }
        ctx.fillStyle = '#1a0810';
        ctx.fillRect(bx, by, bw, bh);
        // Ghost (white "lost chunk") band — drawn BEFORE the real red bar so
        // the red bar sits on top and the ghost extends past it.
        const ghostP = (boss._ghostHp || 0) / boss.maxHp;
        if (ghostP > bp + 0.005) {
            ctx.fillStyle = '#fff8c8';
            ctx.fillRect(bx, by, Math.floor(bw * Math.max(0, ghostP)), bh);
        }
        // Three-tier color: dark red > 75%, medium red > 25%, bright pulsing
        // red below 25% (boss is nearly dead — telegraphs the finishing window).
        let barColor;
        if (bp > 0.75) {
            barColor = '#7a1018';
        } else if (bp > 0.25) {
            barColor = '#c01a28';
        } else {
            // Pulse between bright red and warning orange at low HP
            const pulse = Math.sin(performance.now() * 0.012);
            barColor = pulse > 0 ? '#ff5050' : '#ff9030';
        }
        ctx.fillStyle = barColor;
        ctx.fillRect(bx, by, Math.floor(bw * Math.max(0, bp)), bh);
        // tick marks at 75% and 25% — threshold beats
        ctx.fillStyle = '#000';
        ctx.fillRect(bx + bw * 0.75 - 1, by, 1, bh);
        ctx.fillRect(bx + bw * 0.25 - 1, by, 1, bh);
        ctx.fillStyle = '#3a2a4a';
        ctx.fillRect(bx + bw / 2 - 1, by, 1, bh);
        // outline
        ctx.fillStyle = '#3a2a4a';
        ctx.fillRect(bx, by, bw, 1);
        ctx.fillRect(bx, by + bh - 1, bw, 1);
        // Off-screen arrow — if boss is outside the visible camera rect,
        // pulse a red triangle at the edge pointing toward it. Keeps players
        // oriented during big arenas where the boss can drift off-screen.
        if (camera) {
            const bossCX = boss.x + boss.w / 2;
            const bossCY = boss.y + boss.h / 2;
            const viewL = camera.viewX, viewR = camera.viewX + GAME.W;
            const viewT = camera.viewY, viewB = camera.viewY + GAME.H;
            const off = bossCX < viewL || bossCX > viewR || bossCY < viewT || bossCY > viewB;
            if (off) {
                const pulse = (Math.sin(performance.now() * 0.012) + 1) * 0.5;
                ctx.fillStyle = `rgba(255,80,80,${0.5 + pulse * 0.5})`;
                // Pick edge — clamp boss center to screen rect, position arrow at clamp
                const ax = Math.max(8, Math.min(GAME.W - 8, bossCX - camera.viewX));
                const ay = Math.max(20, Math.min(GAME.H - 22, bossCY - camera.viewY));
                // Triangle pointing toward bossCX/bossCY from clamped position
                const dx = (bossCX - camera.viewX) - ax;
                const dy = (bossCY - camera.viewY) - ay;
                const ang = Math.atan2(dy, dx);
                const r = 6;
                ctx.beginPath();
                ctx.moveTo(ax + Math.cos(ang) * r, ay + Math.sin(ang) * r);
                ctx.lineTo(ax + Math.cos(ang + 2.6) * r, ay + Math.sin(ang + 2.6) * r);
                ctx.lineTo(ax + Math.cos(ang - 2.6) * r, ay + Math.sin(ang - 2.6) * r);
                ctx.closePath();
                ctx.fill();
            }
        }
    }
    // Boss Rush + Time Trial badges — same top-left slot as training so
    // mode-flagged runs always show a visible identifier. Boss-rush + time-
    // trial also surface the current stageTime + best on the right side of
    // the HUD so progress reads at a glance.
    if (bossRush || timeTrial) {
        const pulse = 0.7 + Math.sin(performance.now() * 0.005) * 0.25;
        ctx.save();
        ctx.globalAlpha = pulse;
        const tx = 4;
        const ty = 18;
        const label = bossRush ? 'BOSS RUSH' : 'TIME TRIAL';
        const tint = bossRush ? '#ff80a0' : '#80c0ff';
        const bgTint = bossRush ? '#1a0810' : '#08141a';
        const labelW = 56;
        ctx.fillStyle = bgTint;
        ctx.fillRect(tx, ty, labelW, 9);
        ctx.fillStyle = tint;
        ctx.fillRect(tx, ty, labelW, 1);
        ctx.fillRect(tx, ty + 8, labelW, 1);
        drawText(ctx, label, tx + labelW / 2, ty + 2, tint, 1, 'center');
        ctx.restore();
        // Prominent run-clock + best — drawn under the score / timer column
        // on the top-right so the player sees their pace as they fight.
        const m = Math.floor((stageTime || 0) / 3600);
        const s = Math.floor(((stageTime || 0) / 60) % 60);
        const runStr = String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
        const best = bossRush ? (bestBossRushTime || 0) : (bestTimeTrialTime || 0);
        // Run clock pulses gold when ahead of personal best — feedback that
        // the player is on PB pace without needing them to do mental math.
        // No best yet → neutral tint (no pace to beat).
        const aheadOfBest = best > 0 && (stageTime || 0) < best;
        const runCol = aheadOfBest ? '#80ff80' : tint;
        drawText(ctx, 'RUN  ' + runStr, GAME.W - 4, 30, runCol, 1, 'right');
        if (best > 0) {
            const bm = Math.floor(best / 3600);
            const bs = Math.floor((best / 60) % 60);
            const bestStr = String(bm).padStart(2, '0') + ':' + String(bs).padStart(2, '0');
            drawText(ctx, 'BEST ' + bestStr, GAME.W - 4, 38, '#c0a0d0', 1, 'right');
        }
    }
    // R609: Endless / Survival badge + wave readout. Gold pulsing label in the
    // top-left mode slot; current wave + best survived on the top-right under
    // the score so survival depth reads at a glance. A centered "WAVE N" banner
    // flashes at each wave start (bannerT > 0).
    if (endless) {
        const pulse = 0.7 + Math.sin(performance.now() * 0.005) * 0.25;
        ctx.save();
        ctx.globalAlpha = pulse;
        const tx = 4, ty = 18;
        const labelW = 52;
        ctx.fillStyle = '#1a1408';
        ctx.fillRect(tx, ty, labelW, 9);
        ctx.fillStyle = '#ffd040';
        ctx.fillRect(tx, ty, labelW, 1);
        ctx.fillRect(tx, ty + 8, labelW, 1);
        drawText(ctx, 'ENDLESS', tx + labelW / 2, ty + 2, '#ffd040', 1, 'center');
        ctx.restore();
        // Wave + best on the right column. R701: the co-op corner HUD (P1/P2
        // labels) owns y=24..44 top-right, so the column drops below it.
        const ey = coopHud ? 54 : 30;
        drawText(ctx, 'WAVE ' + (endless.wave || 0), GAME.W - 4, ey, '#ffd040', 1, 'right');
        if (endless.best > 0) {
            drawText(ctx, 'BEST ' + endless.best, GAME.W - 4, ey + 8, '#c0a0d0', 1, 'right');
        }
        // R696: active mutator tag under the wave readout — persistent
        // reminder of what's twisting the current wave.
        if (endless.mutator && endless.state === 'active') {
            drawText(ctx, endless.mutator.name, GAME.W - 4, ey + 16, '#ff6040', 1, 'right');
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
                drawText(ctx, endless.mutator.desc, GAME.W / 2, 68, '#c0a0d0', 1, 'center');
            }
            ctx.restore();
        }
    }
    // Training-ground badge — small green pulsing label tucked into the
    // top-LEFT, just under the HP bar. Won't collide with the score / timer
    // on the right, the lives icon stack, or the centered zone banners.
    if (training) {
        const pulse = 0.65 + Math.sin(performance.now() * 0.005) * 0.25;
        ctx.save();
        ctx.globalAlpha = pulse;
        const tx = 4;
        const ty = 18;
        ctx.fillStyle = '#0a1a14';
        ctx.fillRect(tx, ty, 50, 9);
        ctx.fillStyle = '#7af0bf';
        ctx.fillRect(tx, ty, 50, 1);
        ctx.fillRect(tx, ty + 8, 50, 1);
        drawText(ctx, 'TRAINING', tx + 25, ty + 2, '#7af0bf', 1, 'center');
        ctx.restore();
    }
    // Daily Challenge badge — gold pulsing label in the same top-left slot,
    // showing the active challenge name (e.g. "AUSTERITY") so the player is
    // always reminded which modifiers are in effect this run.
    if (daily && daily.name) {
        const pulse = 0.65 + Math.sin(performance.now() * 0.005) * 0.25;
        ctx.save();
        ctx.globalAlpha = pulse;
        const tx = 4;
        const ty = 18;
        const w = Math.max(50, daily.name.length * 6 + 8);
        ctx.fillStyle = '#1a1408';
        ctx.fillRect(tx, ty, w, 9);
        ctx.fillStyle = '#ffe070';
        ctx.fillRect(tx, ty, w, 1);
        ctx.fillRect(tx, ty + 8, w, 1);
        drawText(ctx, daily.name, tx + w / 2, ty + 2, '#ffe070', 1, 'center');
        ctx.restore();
    }
}

// Small icon for title and menus.
export function drawClippyIcon(ctx, x, y) {
    drawClippyFrame(ctx, 'idle', x, y, false);
}
