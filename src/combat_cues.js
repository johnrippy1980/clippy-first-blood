// Screen-edge warnings for approaching hostile fire. This module only reads
// simulation state: it never changes projectile speed, damage, aim, or lifetime.
import { GAME } from './constants.js';

const ENTRY_WINDOW = 45; // at most 0.75s before the shot enters the view
const DANGER_WINDOW = 90;
const PLAYER_MARGIN = 14;

// Forward ray / rectangle interval, in simulation frames.
function rayRect(x, y, vx, vy, left, top, right, bottom) {
    let entry = 0, exit = Infinity;
    for (const [position, velocity, min, max] of [[x, vx, left, right], [y, vy, top, bottom]]) {
        if (Math.abs(velocity) < 0.0001) {
            if (position < min || position > max) return null;
            continue;
        }
        const a = (min - position) / velocity;
        const b = (max - position) / velocity;
        entry = Math.max(entry, Math.min(a, b));
        exit = Math.min(exit, Math.max(a, b));
        if (exit < entry) return null;
    }
    return { entry, exit };
}

export function incomingThreats(bullets, players, camera, level, rightTop = players.length > 1 ? 58 : 36) {
    const live = players.filter(p => p && p.hp > 0 && p.state !== 'die' && p._duoDownT == null);
    if (!live.length) return [];
    const left = camera.viewX, top = camera.viewY;
    const right = left + GAME.W, bottom = top + GAME.H;
    const candidates = [];
    for (const b of bullets) {
        // Mines/mortars have their own spatial tells. Curved/homing shots
        // cannot truthfully be predicted with a straight trajectory.
        if (!b || b.life <= 0 || b.dmg <= 0 || b.stuck || b._parried || b._minePunt
            || b._intercepted || b._mine || b._mortar || b._gravity || b._homeTarget) continue;
        if (![b.x, b.y, b.vx, b.vy].every(Number.isFinite)) continue;
        if (b.x >= left && b.x <= right && b.y >= top && b.y <= bottom) continue;
        if (b.vx * b.vx + b.vy * b.vy < 0.04) continue;
        const view = rayRect(b.x, b.y, b.vx, b.vy, left, top, right, bottom);
        if (!view || view.entry > ENTRY_WINDOW || b.life < view.entry) continue;
        let danger = Infinity;
        let closestTime = Infinity;
        for (const p of live) {
            const hit = rayRect(b.x, b.y, b.vx, b.vy,
                p.x - PLAYER_MARGIN, p.y - PLAYER_MARGIN,
                p.x + p.w + PLAYER_MARGIN, p.y + p.h + PLAYER_MARGIN);
            if (hit && hit.exit >= view.entry && hit.entry <= DANGER_WINDOW && hit.entry <= b.life && hit.entry < danger) {
                danger = hit.entry;
                const projection = ((p.x + p.w / 2 - b.x) * b.vx + (p.y + p.h / 2 - b.y) * b.vy)
                    / (b.vx * b.vx + b.vy * b.vy);
                closestTime = Math.max(hit.entry, Math.min(hit.exit, projection));
            }
        }
        if (!Number.isFinite(danger)) continue;
        // Suppress bullets that will strike terrain before reaching the
        // threatened lane, including shots hidden behind a solid wall.
        if (level?.isSolid) {
            const distance = Math.hypot(b.vx, b.vy) * closestTime;
            const samples = Math.ceil(distance / 4);
            let blocked = false;
            for (let i = 0; i <= samples; i++) {
                const t = samples ? closestTime * i / samples : 0;
                if (level.isSolid(b.x + b.vx * t, b.y + b.vy * t)) { blocked = true; break; }
            }
            if (blocked) continue;
        }
        const ex = b.x + b.vx * view.entry - left;
        const ey = b.y + b.vy * view.entry - top;
        const edgeDistances = [Math.abs(ex), Math.abs(ex - GAME.W), Math.abs(ey), Math.abs(ey - GAME.H)];
        const side = edgeDistances.indexOf(Math.min(...edgeDistances)); // left/right/top/bottom
        const x = side === 0 ? 6 : side === 1 ? GAME.W - 7 : Math.max(12, Math.min(GAME.W - 13, ex));
        // Leave the HUD and boss strip untouched. Co-op, mode counters,
        // and the danger portrait can reserve more of the right corner.
        const inset = x >= GAME.W / 2 ? rightTop : 36;
        const y = side === 2 ? inset : side === 3 ? GAME.H - 25 : Math.max(inset + 2, Math.min(GAME.H - 27, ey));
        candidates.push({ x: Math.round(x), y: Math.round(y), side, eta: view.entry });
    }
    candidates.sort((a, b) => a.eta - b.eta);
    const cues = [];
    for (const cue of candidates) {
        // A spread volley gets one cue per nearby entry lane, not a stack
        // of overlapping arrows. The closest three threats have priority.
        if (cues.some(other => other.side === cue.side && Math.hypot(other.x - cue.x, other.y - cue.y) < 18)) continue;
        cues.push(cue);
        if (cues.length === 3) break;
    }
    return cues;
}

export function drawIncomingThreats(ctx, cues) {
    if (!cues.length) return;
    ctx.save();
    // A steady, small chevron is legible without blinking or screen pulses,
    // including with reduced motion enabled. The tip faces into the screen.
    for (const cue of cues) {
        ctx.save();
        ctx.translate(cue.x, cue.y);
        ctx.rotate([0, Math.PI, Math.PI / 2, -Math.PI / 2][cue.side]);
        ctx.fillStyle = '#100d14';
        ctx.beginPath();
        ctx.moveTo(-5, -6); ctx.lineTo(5, 0); ctx.lineTo(-5, 6); ctx.closePath(); ctx.fill();
        ctx.fillStyle = cue.eta <= 12 ? '#fff1c2' : '#ffc36d';
        ctx.beginPath();
        ctx.moveTo(-3, -4); ctx.lineTo(3, 0); ctx.lineTo(-3, 4); ctx.lineTo(-1, 0); ctx.closePath(); ctx.fill();
        ctx.restore();
    }
    ctx.restore();
}

// Where the last hit came from: a red light on the edge of the picture on that side,
// fading with `fade` (1 to 0). It leaves the middle, where the enemies are, alone.
// `angle` points from the middle to the source, 0 to the right, down is positive.
// Returns the spot on the edge.
export function drawHurtEdge(ctx, angle, fade, w = GAME.W, h = GAME.H) {
    const R = 36, dx = Math.cos(angle), dy = Math.sin(angle);
    const reach = Math.min(w / 2 / Math.max(0.001, Math.abs(dx)), h / 2 / Math.max(0.001, Math.abs(dy)));
    const x = w / 2 + dx * reach, y = h / 2 + dy * reach;
    const glow = ctx.createRadialGradient(x, y, 0, x, y, R);
    glow.addColorStop(0, 'rgba(255, 48, 48, 1)');
    glow.addColorStop(0.5, 'rgba(208, 24, 24, 0.55)');
    glow.addColorStop(1, 'rgba(192, 16, 16, 0)');
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.clip();
    ctx.globalAlpha = 0.6 * Math.max(0, Math.min(1, fade));
    ctx.fillStyle = glow;
    ctx.fillRect(x - R, y - R, R * 2, R * 2);
    ctx.restore();
    return { x, y };
}
