// A cosmetic visitor, deliberately separate from the enemy/player managers.
// No collisions, damage, pickups, progression writes or wall-clock timers.
import { GAME, STATE } from './constants.js';
import { sprites, getSpriteDims } from './sprites.js';
import { R720_LOCOMOTION_DATA } from './r720-locomotion-data.js';
import { R720_MOVEMENT_DATA } from './r720-movement-data.js';
import { drawText, textWidth } from './pixelfont.js';

const CAMPAIGN_STAGES = new Set([1, 2, 3, 4, 5, 8, 11, 13]);
const TAUNTS = ['STILL THE BEST BUDDY.', 'FINISH YOUR SHIFT, CLIPPY.', 'I WILL SEE YOU AT THE TOP.'];
const ART = { ...R720_LOCOMOTION_DATA, ...R720_MOVEMENT_DATA };
const HUD_BOTTOM = 54, RUN_CAP = 3, LIFE = 270, LAND_AT = 36, LEAVE_AT = 204;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export class BonziSightings {
    constructor({ random = Math.random } = {}) {
        this.random = random;
        this.reset();
    }

    // Call only when beginning a new run. Stage changes preserve the cap.
    reset() {
        this._stage = null;
        this._stageFrames = 0;
        this._safeFrames = 0;
        this._runFrames = 0;
        this._lastSpawn = -Infinity;
        this._count = 0;
        this._visited = new Set();
        this._active = null;
        this._delay = Infinity;
        this._retryAt = 0;
    }

    get active() { return this._active !== null; }
    get count() { return this._count; }
    get current() { return this._active ? { ...this._active } : null; }

    // Call from the host's stage-loading path, including same-stage retries.
    // Run exposure history survives; a visitor cannot leak into a new level.
    enterStage(stage) { this._enterStage(stage); }

    _random() {
        const n = this.random();
        return Number.isFinite(n) ? clamp(n, 0, .999999) : .5;
    }

    _allowed(c) {
        return c.enabled === true && CAMPAIGN_STAGES.has(c.currentStage)
            && !c.bossActive && !c.training && !c.daily && !c.endless
            && !c.coop && !c.unlocked && !!c.level && !!c.camera && !!c.player
            && c.player.character !== 'bonzi';
    }

    _enterStage(stage) {
        this._stage = stage;
        this._stageFrames = 0;
        this._safeFrames = 0;
        this._active = null;
        this._delay = Infinity;
        this._retryAt = 0;
        if (this._visited.has(stage) || this._count >= RUN_CAP || !CAMPAIGN_STAGES.has(stage)) return;
        if (this._count === 0) {
            // First sighting is guaranteed once placement is safe. Moving to
            // stage two quickly cannot perpetually reset the long first wait.
            this._delay = stage >= 2 ? 300 + Math.floor(this._random() * 301)
                : 1200 + Math.floor(this._random() * 1501);
        } else if (this._random() < .35) {
            this._delay = 1200 + Math.floor(this._random() * 1501);
        }
    }

    _safe(c) {
        const p = c.player;
        return c.safe !== false && p.hp > 0 && p.state !== STATE.HURT && p.state !== STATE.DIE
            && !(p.iFrames > 0) && !p.waterHidden && !p.grassHidden;
    }

    _spot(c) {
        const { player: p, camera: cam, level } = c;
        const left = cam.viewX + 36, right = cam.viewX + GAME.W - 36;
        const pc = p.x + p.w / 2;
        const front = (p.facing || 1) * 82;
        const candidates = [clamp(pc + front, left, right), cam.viewX + 194,
            cam.viewX + 62, clamp(pc - front, left, right)];
        for (const x of candidates) {
            if (Math.abs(x - pc) < 55 || x < 20 || x > level.width - 20) continue;
            const start = Math.max(cam.viewY + 132, p.y + p.h - 40);
            for (let foot = Math.ceil(start); foot <= cam.viewY + GAME.H - 12; foot++) {
                if (!level.isSolid(x - 9, foot + 1, true, foot)
                    || !level.isSolid(x + 9, foot + 1, true, foot)) continue;
                if (level.isHazard?.(x, foot + 1) || level.isHazard?.(x, foot - 1)) continue;
                // Painted enemies can extend beyond their collision boxes.
                // Keep a generous gap so a stapler cannot look like part of
                // Bonzi's body, and the taunt doesn't hide an approaching foe.
                if (c.enemies?.some(e => e.alive !== false
                    && x + 18 > e.x - 28 && x - 18 < e.x + e.w + 28
                    && foot > e.y - 28 && foot - 40 < e.y + e.h + 28)) continue;
                let clear = true;
                for (const dx of [-13, 0, 13]) for (const dy of [-39, -24, -8, -1]) {
                    if (level.isSolid(x + dx, foot + dy, true, foot + dy)
                        || level.isHazard?.(x + dx, foot + dy)) clear = false;
                }
                if (clear) return { x, foot, exitDir: x > pc ? 1 : -1 };
            }
        }
        return null;
    }

    update(c) {
        if (c.paused) return null;
        if (this._stage !== c.currentStage) this._enterStage(c.currentStage);
        if (!this._allowed(c)) { this._active = null; return null; }
        this._runFrames++;
        this._stageFrames++;
        this._safeFrames = this._safe(c) ? this._safeFrames + 1 : 0;
        if (this._active) {
            if (c.player.hp <= 0 || c.player.state === STATE.DIE) { this._active = null; return null; }
            const a = this._active;
            a.reducedMotion = !!c.reducedMotion;
            a.age++;
            if (a.age >= LEAVE_AT && !a.reducedMotion) {
                // Run away along the ledge. At a wall/edge, leap clear instead
                // of clipping through terrain or stopping to obstruct play.
                const ahead = a.x + a.exitDir * 15;
                const wall = c.level.isSolid(ahead, a.foot - 18);
                const ground = c.level.isSolid(ahead, a.foot + 1, true, a.foot);
                if (!a.leaping && (wall || !ground)) { a.leaping = true; a.vy = -3.2; }
                a.x += a.exitDir * 2.6;
                if (a.leaping) { a.foot += a.vy; a.vy += .18; }
            }
            const screenX = a.x - c.camera.viewX;
            if (a.age >= LIFE || screenX < -32 || screenX > GAME.W + 32
                || a.foot - c.camera.viewY > GAME.H + 48) {
                this._active = null;
                return { type: 'finished' };
            }
            // For the ear: with reduced motion he fades in and never drops.
            return a.age === LAND_AT && !a.reducedMotion ? { type: 'landed', x: a.x } : null;
        }
        if (this._count >= RUN_CAP || this._visited.has(this._stage)
            || this._stageFrames < this._delay || this._safeFrames < 60
            || this._stageFrames < this._retryAt
            || this._runFrames - this._lastSpawn < 3600) return null;
        const spot = this._spot(c);
        if (!spot) { this._retryAt = this._stageFrames + 30; return null; } // Safety wins over deadline.
        this._visited.add(this._stage);
        this._count++;
        this._lastSpawn = this._runFrames;
        this._active = { ...spot, age: 0, vy: 0, leaping: false,
            taunt: TAUNTS[Math.floor(this._random() * TAUNTS.length)],
            reducedMotion: !!c.reducedMotion };
        return { type: 'appeared', count: this._count, taunt: this._active.taunt, x: spot.x };
    }

    draw(ctx, c) {
        const a = this._active;
        if (!a || !this._allowed(c)) return;
        const leaving = a.age >= LEAVE_AT;
        let pose = 'idle';
        if (!a.reducedMotion) {
            if (a.age < LAND_AT || a.leaping) pose = a.leaping && a.vy < 0 ? 'jump_rise' : 'jump_fall';
            else if (leaving) pose = `walk_${[1, 2, 3, 2][Math.floor(a.age / 6) % 4]}`;
        }
        const frame = `r720_bonzi_${pose}`;
        if (!sprites.has(frame)) return; // Never substitute a procedural body.
        const dims = getSpriteDims(frame), meta = ART[frame];
        const facing = leaving ? a.exitDir : -a.exitDir;
        const screenX = a.x - c.camera.viewX;
        let foot = a.foot - c.camera.viewY;
        if (a.age < LAND_AT && !a.reducedMotion) foot -= 72 * (1 - a.age / LAND_AT) ** 2;
        const anchor = meta?.anchorX ?? dims.w / 2;
        const dx = Math.round(screenX - (facing > 0 ? anchor : dims.w - anchor));
        const dy = Math.round(foot - dims.h);
        ctx.save();
        // The HUD always wins, including while the cameo drops from above.
        ctx.beginPath(); ctx.rect(0, HUD_BOTTOM, GAME.W, GAME.H - HUD_BOTTOM); ctx.clip();
        if (a.reducedMotion) ctx.globalAlpha *= Math.min(1, a.age / 18, (LIFE - a.age) / 36);
        sprites.draw(ctx, frame, dx, dy, facing < 0);
        if (a.age >= LAND_AT && !leaving) {
            const width = Math.min(GAME.W - 12, textWidth(a.taunt) + 12), height = 27;
            const bx = Math.round(clamp(screenX - width / 2, 6, GAME.W - width - 6));
            const by = Math.round(clamp(foot - dims.h - height - 5, HUD_BOTTOM + 2, GAME.H - height - 8));
            ctx.fillStyle = '#10121f'; ctx.fillRect(bx, by, width, height);
            ctx.strokeStyle = '#b57ad7'; ctx.lineWidth = 1; ctx.strokeRect(bx + .5, by + .5, width - 1, height - 1);
            drawText(ctx, 'BONZI?', bx + 6, by + 5, '#c994ee');
            drawText(ctx, a.taunt, bx + 6, by + 16, '#f0e6cb');
        }
        ctx.restore();
    }
}
