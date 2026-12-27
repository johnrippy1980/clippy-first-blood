// Particle system. Ring buffer; particles age out automatically.
import { sprites } from './sprites.js';
import { options } from './options.js';
import { GAME } from './constants.js';
import { bossProjectileImpactLife, drawBossProjectileImpact } from './r724-projectile-art.js';
import { hazardImpactLife, drawHazardImpact } from './r725-hazard-art.js';

// Per-weapon muzzle-flash geometry. `count`/`size`/`life` shape the forward
// spark cone; `spread` is its angular width; `speed`/`speedVar` its velocity;
// `core` the bright white center sparkles; `smoke` the trailing puff count.
// Tuned so each gun's flash reads at a glance: MG snappy, SHOTGUN fat, LASER a
// thin lance, HOMING a heavy smoky launch, THUNDER an electric crackle.
const MUZZLE_FLASH_PROFILES = {
    _default: { core: 3, coreSize: 3, count: 8,  spread: 0.6,  speed: 1.4, speedVar: 1.2, life: 5, size: 1, smoke: 4 },
    MG:       { core: 2, coreSize: 2, count: 5,  spread: 0.35, speed: 1.6, speedVar: 1.0, life: 4, size: 1, smoke: 2 },
    SPREAD:   { core: 3, coreSize: 3, count: 11, spread: 1.1,  speed: 1.3, speedVar: 1.3, life: 6, size: 1, smoke: 3 },
    LASER:    { core: 0, coreSize: 4, count: 6,  spread: 0.12, speed: 2.6, speedVar: 1.4, life: 7, size: 1, smoke: 1 },
    FLAME:    { core: 0, coreSize: 2, count: 2,  spread: 0.5,  speed: 1.1, speedVar: 0.8, life: 5, size: 1, smoke: 1 },
    HOMING:   { core: 0, coreSize: 4, count: 8,  spread: 0.7,  speed: 2.2, speedVar: 1.0, life: 6, size: 1, smoke: 6 },
    THUNDER:  { core: 0, coreSize: 3, count: 9,  spread: 0.9,  speed: 1.8, speedVar: 1.6, life: 5, size: 1, smoke: 1 },
    SHOTGUN:  { core: 4, coreSize: 4, count: 12, spread: 1.0,  speed: 1.7, speedVar: 1.5, life: 6, size: 2, smoke: 5 },
    BANANA:   { core: 0, coreSize: 1, count: 4,  spread: 0.8,  speed: 0.8, speedVar: 0.6, life: 7, size: 2, smoke: 0 },
};

class Particle {
    constructor() { this.alive = false; }
    init(x, y, vx, vy, life, color, size = 1, gravity = 0, fade = true) {
        this.x = x; this.y = y;
        this.vx = vx; this.vy = vy;
        this.life = life; this.maxLife = life;
        this.color = color; this.size = size;
        this.gravity = gravity;
        this.fade = fade;
        this.floor = null; // bounce floor, set by callers that need a floor collision
        this.lands = null; // told once, with its x, when it first meets that floor
        this.alive = true;
    }
    update() {
        this.x += this.vx;
        this.y += this.vy;
        this.vy += this.gravity;
        // Sub-particle pseudo-bounce: if a settling particle is marked with
        // a floor (set on spawn), reflect vy with damping when it crosses.
        // Only fires once per particle (this.floor cleared after bounce).
        if (this.floor != null && this.y >= this.floor && this.vy > 0) {
            this.lands?.(this.x);
            this.lands = null;
            this.y = this.floor;
            this.vy = -this.vy * 0.35;
            this.vx *= 0.6;
            // Tiny bounce only — second touch settles
            if (Math.abs(this.vy) < 0.4) {
                this.vy = 0;
                this.floor = null;
            }
        }
        this.life--;
        if (this.life <= 0) this.alive = false;
    }
    draw(ctx, camera) {
        // Use viewX/viewY (camera.x + shakeX) so particles track screen shake
        // along with the rest of the world. Raw camera.x/y is the smoothed
        // target, NOT the rendered position — using it left explosions and
        // floating "+points" sitting still while the world juddered around them.
        const dx = (this.x - camera.viewX) | 0;
        const dy = (this.y - camera.viewY) | 0;
        ctx.fillStyle = this.color;
        if (this.fade) {
            const a = this.life / this.maxLife;
            ctx.globalAlpha = Math.max(0, Math.min(1, a));
        }
        ctx.fillRect(dx, dy, this.size, this.size);
        ctx.globalAlpha = 1;
    }
}

class FloatingText {
    constructor() { this.alive = false; }
    init(x, y, text, color, life = 40, vy = -0.6, scale = 1) {
        this.x = x; this.y = y;
        this.text = text; this.color = color;
        this.life = life; this.maxLife = life;
        this.vy = vy;
        this.scale = scale;
        this.owner = null;      // whose running total this is (see Player.onBulletHit)
        this.alive = true;
        this.who = null;        // whose words these are (see shout)
    }
    update() {
        this.y += this.vy;
        if (this.who?.alive) {
            this.rise -= this.vy;
            this.x = this.who.x + this.who.w / 2;
            this.y = this.who.hurtBox().y - this.rise;
        }
        this.vy *= 0.96;
        this.life--;
        if (this.life <= 0) this.alive = false;
    }
}

// A ring in whole pixels round 0,0: rings drawn with arc() are smooth thin lines
// that look foreign on pixel art. One path per size, made once and kept. `broken`
// leaves gaps, for a ring that is only gathering.
const rings = new Map();
export function pixelRing(r, thick = 1, broken = false) {
    r = Math.max(1, Math.round(r));
    const key = (r * 8 + thick) * (broken ? -1 : 1);
    let path = rings.get(key);
    if (!path) {
        path = new Path2D();
        const whole = (x) => Math.floor(Math.sqrt(Math.max(0, x)));
        for (let y = -r; y <= r; y++) {
            // One run of pixels on the right of this row and its mirror image.
            const out = whole((r + 0.5) ** 2 - y * y), hole = (r + 0.5 - thick) ** 2 - y * y;
            const from = hole > 0 ? whole(hole) + 1 : 0;
            if (!broken) {
                path.rect(from, y, out - from + 1, 1);
                path.rect(-out, y, out - from + 1, 1);
            } else for (let x = from; x <= out; x++) for (const at of [x, -x]) {
                if (Math.floor((Math.atan2(y, at) + Math.PI) / (Math.PI / 12)) % 2) path.rect(at, y, 1, 1);
            }
        }
        rings.set(key, path);
    }
    return path;
}

class ShockRing {
    constructor() { this.alive = false; }
    init(x, y, maxR, life, color, inward = false, follow = null) {
        this.x = x; this.y = y;
        this.maxR = maxR;
        this.life = life; this.maxLife = life;
        this.color = color;
        this.inward = inward;
        // Optional follow target — keep ring centered on a moving entity
        // (used by boss attack telegraphs so the ring tracks the wind-up).
        this.follow = follow;
        this.alive = true;
    }
    update() {
        if (this.follow && this.follow.alive !== false) {
            // Round what is painted, not round the small box at a boss's feet.
            const on = this.follow.hurtBox ? this.follow.hurtBox() : this.follow;
            this.x = on.x + (on.w || 0) / 2;
            this.y = on.y + (on.h || 0) / 2;
        }
        this.life--;
        if (this.life <= 0) this.alive = false;
    }
    draw(ctx, camera) {
        // viewX/viewY so the shock ring rides screen shake on enemy kills.
        const dx = (this.x - camera.viewX) | 0;
        const dy = (this.y - camera.viewY) | 0;
        const t = 1 - (this.life / this.maxLife);   // 0 → 1 over lifetime
        let r, a;
        if (this.inward) {
            // Contracting: starts at maxR, shrinks toward 0; ramps brightness
            // UP as it converges — signals "incoming impact at this point."
            r = Math.max(1, this.maxR * (1 - t));
            a = 0.35 + t * 0.55;
        } else {
            r = Math.max(1, this.maxR * t);
            a = (1 - t) * 0.85;
        }
        ctx.save();
        ctx.globalAlpha = a;
        ctx.fillStyle = this.color;
        ctx.translate(dx, dy);
        // The warning is two pixels thick: it has to be seen.
        ctx.fill(pixelRing(r, this.inward && r > 3 ? 2 : 1));
        ctx.restore();
    }
}

// R416: painted explosion burst — cycles through ambient_explosion_1..4
// over its lifetime, anchored to a world point. Used by particles.explosion().
class SpriteBurst {
    constructor() { this.alive = false; }
    init(x, y, scale = 1, framesEach = 4, prefix = 'ambient_explosion', frames = 4) {
        this.x = x; this.y = y;
        this.scale = scale;
        this.framesEach = framesEach;
        this.frames = frames;
        this.life = framesEach * frames;
        this.maxLife = this.life;
        // R646: painted FX packs can override the default fireball frames.
        // If the requested prefix's frame 1 isn't loaded, fall back to the
        // stock ambient_explosion_* so a missing pack is a no-op.
        this.prefix = sprites.has(`${prefix}_1`) ? prefix : 'ambient_explosion';
        this.alive = true;
    }
    update() {
        this.life--;
        if (this.life <= 0) this.alive = false;
    }
    draw(ctx, camera) {
        const elapsed = this.maxLife - this.life;
        const frameIdx = Math.min(this.frames, Math.floor(elapsed / this.framesEach) + 1);
        const img = sprites.images.get(`${this.prefix || 'ambient_explosion'}_${frameIdx}`);
        if (!img) return;
        const dx = Math.round(this.x - camera.viewX);
        const dy = Math.round(this.y - camera.viewY);
        const w = Math.round(img.width * this.scale);
        const h = Math.round(img.height * this.scale);
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(img, dx - w / 2 | 0, dy - h / 2 | 0, w, h);
        ctx.restore();
    }
}

// R646: oriented muzzle-flash sprite. A short 2-3 frame painted flash stamped
// at the barrel, rotated to the firing direction, mirrored when shooting left.
// Self-disables if the requested prefix's frame 1 isn't loaded, so the
// procedural particle flash (still spawned alongside) is the only thing seen
// when no art is present.
class MuzzleFlash {
    constructor() { this.alive = false; }
    init(x, y, dx, dy, prefix = 'fx_muzzle', framesEach = 2, centred = false, who = null) {
        this.centred = centred;
        // Whoever fired it: the flash stays at his gun, also in a jump. Seen from him:
        this.who = who;
        if (who) { this.fromX = x - who.x; this.fromY = y - who.y; }
        this.prefix = sprites.has(`${prefix}_1`) ? prefix : null;
        if (!this.prefix) { this.alive = false; return; }
        // Frame count = however many sequential frames exist (1..N).
        let n = 0;
        while (sprites.has(`${this.prefix}_${n + 1}`)) n++;
        this.frameCount = Math.max(1, n);
        this.x = x; this.y = y;
        this.angle = Math.atan2(dy, dx);
        this.flipY = dx < 0;
        this.framesEach = framesEach;
        this.life = framesEach * this.frameCount;
        this.maxLife = this.life;
        this.alive = true;
    }
    update() {
        this.life--;
        if (this.life <= 0) this.alive = false;
    }
    draw(ctx, camera) {
        if (!this.prefix) return;
        const elapsed = this.maxLife - this.life;
        const idx = Math.min(this.frameCount, Math.floor(elapsed / this.framesEach) + 1);
        const img = sprites.images.get(`${this.prefix}_${idx}`);
        if (!img) return;
        if (this.who) { this.x = this.who.x + this.fromX; this.y = this.who.y + this.fromY; }
        const dx = Math.round(this.x - camera.viewX);
        const dy = Math.round(this.y - camera.viewY);
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        ctx.translate(dx, dy);
        ctx.rotate(this.angle);
        if (this.flipY) ctx.scale(1, -1);
        // Flash authored pointing right, grip end at left edge so it reads as
        // erupting from the barrel tip outward.
        ctx.drawImage(img, this.centred ? -(img.width >> 1) : 0, -(img.height >> 1));
        ctx.restore();
    }
}

// Renderer-only contact art: it owns no collision or damage state. Age follows
// EnemyManager's simulation clock, not the menu/global particle clock.
class BossProjectileImpact {
    constructor() { this.alive = false; }
    init(x, y, family, life, contact) {
        this.x = x; this.y = y; this.family = family; this.contact = contact;
        this.age = 0; this.life = life; this.alive = true;
    }
    update() {
        this.age++;
        if (--this.life <= 0) this.alive = false;
    }
    draw(ctx, camera) {
        if (!drawHazardImpact(ctx, camera, this, sprites, options.get('reducedMotion'))) {
            drawBossProjectileImpact(ctx, camera, this, sprites, options.get('reducedMotion'));
        }
    }
}

class ParticleSystem {
    constructor() {
        this.pool = Array.from({ length: 512 }, () => new Particle());
        this.next = 0;
        this.floats = Array.from({ length: 32 }, () => new FloatingText());
        this.nextFloat = 0;
        this.rings = Array.from({ length: 16 }, () => new ShockRing());
        this.nextRing = 0;
        this.bursts = Array.from({ length: 12 }, () => new SpriteBurst());
        this.nextBurst = 0;
        // R646: muzzle-flash sprite pool (rapid-fire, so give it headroom).
        this.muzzles = Array.from({ length: 16 }, () => new MuzzleFlash());
        this.nextMuzzle = 0;
        this.projectileImpacts = Array.from({ length: 24 }, () => new BossProjectileImpact());
        this.nextProjectileImpact = 0;
    }
    projectileImpact(x, y, family, contact = 'terrain') {
        const life = bossProjectileImpactLife(family, sprites) || hazardImpactLife(family, sprites);
        if (!life) return false;
        let impact = null;
        for (let i = 0; i < this.projectileImpacts.length; i++) {
            const candidate = this.projectileImpacts[this.nextProjectileImpact];
            this.nextProjectileImpact = (this.nextProjectileImpact + 1) % this.projectileImpacts.length;
            if (!candidate.alive) { impact = candidate; break; }
        }
        if (!impact) {
            impact = this.projectileImpacts[this.nextProjectileImpact];
            this.nextProjectileImpact = (this.nextProjectileImpact + 1) % this.projectileImpacts.length;
        }
        impact.init(x, y, family, life, contact);
        return true;
    }
    updateProjectileImpacts() {
        for (const impact of this.projectileImpacts) if (impact.alive) impact.update();
    }
    clearProjectileImpacts() {
        for (const impact of this.projectileImpacts) impact.alive = false;
        this.nextProjectileImpact = 0;
    }
    // R678: every pool's exhaustion path used to `return pool[0]` — so when
    // a pool filled up (boss fights, big explosion chains), EVERY overflow
    // spawn in the same frame stomped slot 0. Only the last overflow of the
    // frame survived and slot 0 flickered through several inits. Stealing at
    // the cursor (and advancing it) spreads overwrites round-robin across
    // the pool, killing the oldest-ish live entries one each instead.
    _takeMuzzle() {
        for (let i = 0; i < this.muzzles.length; i++) {
            const m = this.muzzles[this.nextMuzzle];
            this.nextMuzzle = (this.nextMuzzle + 1) % this.muzzles.length;
            if (!m.alive) return m;
        }
        const m = this.muzzles[this.nextMuzzle];
        this.nextMuzzle = (this.nextMuzzle + 1) % this.muzzles.length;
        return m;
    }
    // R646: spawn an oriented painted muzzle flash. No-op (init disables it)
    // when the prefix's frames aren't loaded, so callers can fire-and-forget
    // alongside the procedural muzzleFlash() particle burst.
    muzzleFlashSprite(x, y, dx, dy, prefix = 'fx_muzzle', who = null) {
        this._takeMuzzle().init(x, y, dx, dy, prefix, 2, false, who);
    }
    // The same for guns that spark instead: a star on the end of the barrel.
    muzzleStar(x, y, prefix, who = null) {
        this._takeMuzzle().init(x, y, 1, 0, prefix, 2, true, who);
    }
    // A painted star where a shot lands. One for a whole volley: pellets that arrive
    // together on the same spot share it.
    hitStar(x, y, prefix = 'fx_spark') {
        for (const m of this.muzzles) {
            if (m.alive && m.centred && m.life > m.maxLife - 3 && Math.hypot(m.x - x, m.y - y) < 10) return;
        }
        this._takeMuzzle().init(x, y, 1, 0, prefix, 2, true);
    }
    _takeBurst() {
        for (let i = 0; i < this.bursts.length; i++) {
            const b = this.bursts[this.nextBurst];
            this.nextBurst = (this.nextBurst + 1) % this.bursts.length;
            if (!b.alive) return b;
        }
        const b = this.bursts[this.nextBurst];
        this.nextBurst = (this.nextBurst + 1) % this.bursts.length;
        return b;
    }
    // R416: painted sprite burst alongside particles for that arcade impact.
    spriteBurst(x, y, scale = 1, framesEach = 4, prefix = 'ambient_explosion', frames = 4) {
        this._takeBurst().init(x, y, scale, framesEach, prefix, frames);
    }

    // R646: explosion variant that prefers a painted FX pack (e.g. the
    // homing-rocket impact). Identical debris/spark layering to explosion();
    // only the anchoring sprite frames differ. Falls back to the stock
    // fireball when the pack's frames aren't loaded (handled in init()).
    explosionFx(x, y, prefix, color = '#ff8050', count = 24, { frames = 4, scale = count >= 22 ? 1.0 : 0.7 } = {}) {
        this.spriteBurst(x, y, scale, 5, prefix, frames);
        for (let i = 0; i < count; i++) {
            const a = (Math.PI * 2 * i) / count + Math.random() * 0.3;
            const sp = 0.8 + Math.random() * 2;
            this.spawn(x, y, Math.cos(a) * sp, Math.sin(a) * sp, 25 + Math.random() * 15, color, 1 + (Math.random() < 0.3 ? 1 : 0), 0.1);
        }
        for (let i = 0; i < 8; i++) {
            this.spawn(x, y, (Math.random() - 0.5) * 1.5, (Math.random() - 0.5) * 1.5, 8, '#fff', 1, 0);
        }
    }

    _takeRing() {
        for (let i = 0; i < this.rings.length; i++) {
            const r = this.rings[this.nextRing];
            this.nextRing = (this.nextRing + 1) % this.rings.length;
            if (!r.alive) return r;
        }
        const r = this.rings[this.nextRing];
        this.nextRing = (this.nextRing + 1) % this.rings.length;
        return r;
    }

    // For whoever draws a ring of his own (centre at 0,0; see pixelRing).
    ringPath(r, thick = 1, broken = false) { return pixelRing(r, thick, broken); }

    // Outward-expanding shock ring — pairs with enemy death to sell the
    // impact beat. Tunable: maxR default 22, life default 14f (~233ms).
    shockRing(x, y, maxR = 22, life = 14, color = '#fff') {
        this._takeRing().init(x, y, maxR, life, color, false, null);
    }

    // Contracting telegraph ring — opposite direction. Used for boss attack
    // wind-up so the player gets a spatial "incoming" beat. Optional follow
    // target keeps the ring pinned to a moving entity.
    chargeRing(x, y, maxR, life, color, follow = null) {
        this._takeRing().init(x, y, maxR, life, color, true, follow);
    }

    _take() {
        for (let i = 0; i < this.pool.length; i++) {
            const p = this.pool[this.next];
            this.next = (this.next + 1) % this.pool.length;
            if (!p.alive) return p;
        }
        const p = this.pool[this.next];
        this.next = (this.next + 1) % this.pool.length;
        return p;
    }

    _takeFloat() {
        for (let i = 0; i < this.floats.length; i++) {
            const f = this.floats[this.nextFloat];
            this.nextFloat = (this.nextFloat + 1) % this.floats.length;
            if (!f.alive) return f;
        }
        const f = this.floats[this.nextFloat];
        this.nextFloat = (this.nextFloat + 1) % this.floats.length;
        return f;
    }

    spawn(x, y, vx, vy, life, color, size = 1, gravity = 0, fade = true) {
        this._take().init(x, y, vx, vy, life, color, size, gravity, fade);
    }

    floatingText(x, y, text, color, life = 40, vy = -0.6, scale = 1) {
        const f = this._takeFloat();
        f.init(x, y, text, color, life, vy, scale);
        return f;
    }

    explosion(x, y, color = '#ff8050', count = 24) {
        // R416: painted 4-frame fireball anchors the burst; the particles
        // ride on top as debris/sparks so the rim feels alive.
        const scale = count >= 22 ? 1.0 : 0.7;
        this.spriteBurst(x, y, scale, 5);
        for (let i = 0; i < count; i++) {
            const a = (Math.PI * 2 * i) / count + Math.random() * 0.3;
            const sp = 0.8 + Math.random() * 2;
            this.spawn(x, y, Math.cos(a) * sp, Math.sin(a) * sp, 25 + Math.random() * 15, color, 1 + (Math.random() < 0.3 ? 1 : 0), 0.1);
        }
        // Bright core flash
        for (let i = 0; i < 8; i++) {
            this.spawn(x, y, (Math.random() - 0.5) * 1.5, (Math.random() - 0.5) * 1.5, 8, '#fff', 1, 0);
        }
    }

    // Words from somebody's mouth: they start `above` his painted head and rise from
    // there, and wherever he goes meanwhile they go with him.
    shout(who, above, text, color, life, vy, scale = 1) {
        const f = this.floatingText(who.x + who.w / 2, who.hurtBox().y - above, text, color, life, vy, scale);
        f.who = who;
        f.rise = above;
    }

    hitSpark(x, y, color = '#fff') {
        for (let i = 0; i < 6; i++) {
            this.spawn(
                x, y,
                (Math.random() - 0.5) * 3,
                (Math.random() - 0.5) * 3,
                8 + Math.random() * 6,
                color, 1, 0
            );
        }
    }

    // Bigger impact for bullet→enemy contact: radial spark burst + bright flash + small smoke
    hitBurst(x, y, color = '#ffe070') {
        // 8 radial sparks
        for (let i = 0; i < 8; i++) {
            const a = (i / 8) * Math.PI * 2 + Math.random() * 0.3;
            const sp = 1.6 + Math.random() * 1.2;
            this.spawn(x, y, Math.cos(a) * sp, Math.sin(a) * sp, 6 + Math.random() * 4, color, 2, 0);
        }
        // 3-frame core flash
        for (let i = 0; i < 3; i++) {
            this.spawn(x, y, 0, 0, 3, '#fff', 3 - i, 0);
        }
        // Smoke puff
        for (let i = 0; i < 2; i++) {
            this.spawn(x, y, (Math.random() - 0.5) * 0.5, -0.3 - Math.random() * 0.3,
                       10 + Math.random() * 4, '#605060', 1, -0.04);
        }
    }

    // Per-weapon hit burst variant — selects a tailored particle pattern so
    // each weapon's impact reads visually distinct, on top of the existing
    // damage / knockback / DOT differences.
    weaponHitBurst(x, y, weapon, color, vx = 1, vy = 0) {
        const impactAngle = Math.atan2(vy, vx);
        if (weapon === 'MG' || weapon === 'SHOTGUN' || weapon === 'SPREAD') this.hitStar(x, y);
        else if (weapon === 'LASER') this.hitStar(x, y, 'fx_spark_cold');
        switch (weapon) {
            case 'MG':
                // Tight 4-spark fan in the direction of fire — punchy, minimal
                for (let i = 0; i < 4; i++) {
                    const a = impactAngle + (Math.random() - 0.5) * Math.PI * 0.8;
                    const sp = 1.4 + Math.random() * 0.9;
                    this.spawn(x, y, Math.cos(a) * sp, Math.sin(a) * sp, 5 + Math.random() * 3, color, 2, 0);
                }
                this.spawn(x, y, 0, 0, 3, '#fff', 3, 0);
                break;
            case 'SHOTGUN':
                // Short, broad flecks carry the pellet's momentum. Fewer
                // particles than the generic burst keep six simultaneous
                // contacts readable rather than blanketing the target.
                for (let i = 0; i < 6; i++) {
                    const a = impactAngle + (i / 5 - 0.5) * Math.PI * 0.85;
                    const sp = 1.6 + Math.random();
                    this.spawn(x, y, Math.cos(a) * sp, Math.sin(a) * sp,
                        4 + Math.random() * 3, color, i % 2 + 1, 0.03);
                }
                this.spawn(x, y, 0, 0, 2, '#fff', 2, 0);
                break;
            case 'SPREAD':
                // Wide shotgun burst — 10 sparks in a full radial fan
                for (let i = 0; i < 10; i++) {
                    const a = (i / 10) * Math.PI * 2 + Math.random() * 0.2;
                    const sp = 1.8 + Math.random() * 1.4;
                    this.spawn(x, y, Math.cos(a) * sp, Math.sin(a) * sp, 7 + Math.random() * 4, color, 2, 0);
                }
                for (let i = 0; i < 2; i++) this.spawn(x, y, 0, 0, 3, '#fff', 3 - i, 0);
                break;
            case 'LASER':
                // Crisp cyan spark + bright core, no smoke — energy weapon
                for (let i = 0; i < 6; i++) {
                    const a = (i / 6) * Math.PI * 2;
                    const sp = 2.2 + Math.random() * 0.6;
                    this.spawn(x, y, Math.cos(a) * sp, Math.sin(a) * sp, 4 + Math.random() * 3, '#7af0ff', 2, 0);
                }
                // Hot white core
                this.spawn(x, y, 0, 0, 4, '#fff', 4, 0);
                this.spawn(x, y, 0, 0, 3, '#fff', 3, 0);
                break;
            case 'FLAME':
                // Lingering ember puffs — drifts up like the flame itself
                for (let i = 0; i < 6; i++) {
                    this.spawn(
                        x + (Math.random() - 0.5) * 4,
                        y + (Math.random() - 0.5) * 4,
                        (Math.random() - 0.5) * 0.8,
                        -0.5 - Math.random() * 0.5,
                        12 + Math.random() * 6,
                        i < 3 ? '#ff5040' : '#ffe070', 2, -0.06
                    );
                }
                break;
            case 'HOMING':
                // Magenta pinwheel — sparks spiral outward
                for (let i = 0; i < 8; i++) {
                    const a = (i / 8) * Math.PI * 2;
                    const sp = 1.6 + Math.random() * 0.8;
                    this.spawn(x, y, Math.cos(a) * sp, Math.sin(a) * sp - 0.4, 8 + Math.random() * 4, '#ff60ff', 2, -0.02);
                }
                this.spawn(x, y, 0, 0, 4, '#fff', 3, 0);
                break;
            case 'THUNDER':
                // Vertical strike — sparks rocket up + down from impact point
                for (let i = 0; i < 6; i++) {
                    this.spawn(x + (Math.random() - 0.5) * 2, y, (Math.random() - 0.5) * 0.6, -2 - Math.random() * 1.5, 8 + Math.random() * 4, '#fffac8', 2, 0);
                    this.spawn(x + (Math.random() - 0.5) * 2, y, (Math.random() - 0.5) * 0.6,  2 + Math.random() * 1.5, 8 + Math.random() * 4, '#fffac8', 2, 0);
                }
                for (let i = 0; i < 3; i++) this.spawn(x, y, 0, 0, 4, '#fff', 4 - i, 0);
                break;
            default:
                this.hitBurst(x, y, color);
        }
    }

    // Per-weapon flash signature. Each gun gets a distinct core sparkle + a
    // forward cone whose width/speed/count/size telegraphs its character: MG is
    // a tight rapid pop, SHOTGUN a wide fat blast, LASER a needle-thin lance,
    // HOMING a chunky smoky launch, THUNDER a crackling electric burst. Color
    // still comes from the weapon; the `weapon` arg drives the geometry. Falls
    // back to the original generic cone when weapon is unknown/omitted.
    muzzleFlash(x, y, dx, dy, color = '#ffe070', weapon = null) {
        const P = MUZZLE_FLASH_PROFILES[weapon] || MUZZLE_FLASH_PROFILES._default;
        // Bright core sparkle — count + size from profile.
        for (let i = 0; i < P.core; i++) {
            this.spawn(x, y, 0, 0, P.coreSize + i, '#fff', Math.max(1, P.core - i), 0);
        }
        // Forward cone of bright particles.
        for (let i = 0; i < P.count; i++) {
            const vx = dx * (P.speed + Math.random() * P.speedVar) + (Math.random() - 0.5) * P.spread;
            const vy = dy * (P.speed + Math.random() * P.speedVar) + (Math.random() - 0.5) * P.spread;
            this.spawn(x, y, vx, vy, P.life + Math.random() * 4, color, P.size + (Math.random() < 0.5 ? 1 : 0), 0);
        }
        // Smoke trail puff — heavier weapons leave more smoke.
        for (let i = 0; i < P.smoke; i++) {
            this.spawn(x, y, -dx * 0.4 + (Math.random() - 0.5) * 0.5, -dy * 0.4 + (Math.random() - 0.5) * 0.5,
                       14 + Math.random() * 4, '#605060', 1, -0.02);
        }
    }

    shellEject(x, y, dx, floorY = null, shotgun = false, lands = null) {
        // Brass casing ejecting sideways + falling. floorY (optional) makes
        // the shell bounce once when it hits, then settle in place — sells
        // the casing as a real object instead of fading into space. `lands` hears of it.
        const p = this._take();
        p.init(
            x, y,
            -dx * 0.8 + (Math.random() - 0.5) * 0.3,
            -1.4 - Math.random() * 0.4,
            34, shotgun ? '#e75a42' : '#ffd040', shotgun ? 2 : 1, 0.18
        );
        if (floorY != null) { p.floor = floorY; p.lands = lands; }
    }

    dust(x, y) {
        for (let i = 0; i < 6; i++) {
            this.spawn(
                x + (Math.random() - 0.5) * 6,
                y,
                (Math.random() - 0.5) * 1.2,
                -Math.random() * 0.8 - 0.2,
                14 + Math.random() * 6,
                '#a08070', 1, 0.05
            );
        }
    }

    // Water splash — upward droplet fan + flat ripple ring. Use on entry/exit
    // of water tiles. Droplets arc up and fall under gravity; the ring marks
    // the surface so the beat reads even when the player is mid-jump.
    waterSplash(x, y) {
        const dropColors = ['#cfe8ff', '#a8d4f0', '#6fb0d8'];
        for (let i = 0; i < 10; i++) {
            const a = -Math.PI / 2 + (Math.random() - 0.5) * 1.6;
            const sp = 0.8 + Math.random() * 1.6;
            this.spawn(
                x + (Math.random() - 0.5) * 4,
                y,
                Math.cos(a) * sp,
                Math.sin(a) * sp,
                18 + (Math.random() * 8 | 0),
                dropColors[i % dropColors.length], 1, 0.14
            );
        }
        this.shockRing(x, y, 10, 12, '#cfe8ff');
    }

    // Chunky death debris — heavier 2-wide squares with strong gravity that
    // arc outward and fall. Sits on top of explosion + dust ring to give the
    // grunt-death beat physical weight. Colors should match the enemy's body
    // palette (folder = manila, stapler = silver, cabinet = grey, etc.).
    gibChunks(x, y, palette = ['#806040', '#a08060', '#403028']) {
        for (let i = 0; i < 6; i++) {
            const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.4; // upward fan
            const sp = 1.4 + Math.random() * 1.6;
            const color = palette[i % palette.length];
            this.spawn(
                x, y,
                Math.cos(a) * sp + (Math.random() - 0.5) * 0.6,
                Math.sin(a) * sp,
                34 + Math.random() * 16,
                color, 2, 0.18  // gravity strong → debris falls quickly
            );
        }
    }

    blood(x, y, dir = 1) {
        for (let i = 0; i < 10; i++) {
            this.spawn(
                x, y,
                dir * (Math.random() * 1.4 + 0.4),
                (Math.random() - 0.5) * 2 - 0.5,
                20 + Math.random() * 8,
                Math.random() < 0.5 ? '#a01020' : '#601018',
                1, 0.15
            );
        }
    }

    update() {
        for (const p of this.pool) if (p.alive) p.update();
        for (const f of this.floats) if (f.alive) f.update();
        for (const r of this.rings) if (r.alive) r.update();
        for (const b of this.bursts) if (b.alive) b.update();
        for (const m of this.muzzles) if (m.alive) m.update();
    }

    draw(ctx, camera) {
        // Bursts under particles so debris/sparks read on top of the fireball.
        for (const b of this.bursts) if (b.alive) b.draw(ctx, camera);
        for (const impact of this.projectileImpacts) if (impact.alive) impact.draw(ctx, camera);
        for (const p of this.pool) if (p.alive) p.draw(ctx, camera);
        for (const r of this.rings) if (r.alive) r.draw(ctx, camera);
        // Muzzle flashes on top — they're a foreground accent at the barrel.
        for (const m of this.muzzles) if (m.alive) m.draw(ctx, camera);
    }

    drawFloats(ctx, camera, drawText, drawTextOutlined = null) {
        const shown = [];
        for (const f of this.floats) {
            if (!f.alive) continue;
            const age = f.maxLife - f.life;
            // Bouncy intro: scale up over first ~6 frames then settle
            const intro = Math.min(1, age / 6);
            const bounce = 1 + Math.sin(intro * Math.PI) * 0.4;
            const scale = Math.round((f.scale || 1) * (intro < 1 ? bounce : 1));
            // viewX/viewY so floating score/combo text tracks shake on hits.
            const x = Math.round(f.x - camera.viewX), y = Math.round(f.y - camera.viewY);
            const half = f.text.length * 3 * scale;
            if (x + half < 0 || x - half > GAME.W || y < -40 || y > GAME.H) continue;
            // Whole words: a text that reaches over the side of the picture moves in,
            // and one that rises out of it stays below the HUD.
            shown.push({ f, age, scale, half, h: 8 * scale, y: Math.max(32, y),
                x: half * 2 + 6 > GAME.W ? GAME.W >> 1 : Math.max(half + 3, Math.min(GAME.W - half - 3, x)) });
        }
        // Where two meet, the newer one stays with whoever it belongs to and the older
        // one makes room above it, for up to three lines. Numbers of hits and the same
        // words once more just take the older one's place.
        shown.sort((a, b) => a.age - b.age);
        for (let i = 1; i < shown.length; i++) {
            const t = shown[i], own = t.y;
            for (let k = 0; k < i; k++) {
                const o = shown[k];
                if (o.gone || Math.abs(t.x - o.x) >= t.half + o.half || t.y >= o.y + o.h || t.y + t.h <= o.y) continue;
                t.y = o.y - t.h;
                if (t.f.text[0] === '-' || t.f.text === o.f.text || t.y < 30 || t.y < own - 26) { t.gone = true; break; }
                k = -1;             // it may have landed on another one
            }
        }
        for (const { f, x, y, scale, gone } of shown) {
            if (gone) continue;
            ctx.globalAlpha = Math.max(0, Math.min(1, f.life / f.maxLife));
            // Outline if the helper is available — float text reads against
            // painted bgs without it, since the color often clashes with the
            // bg tones (yellow damage numbers vs. jungle moonlight, etc).
            if (drawTextOutlined) {
                drawTextOutlined(ctx, f.text, x, y, f.color, '#000', scale, 'center');
            } else {
                drawText(ctx, f.text, x, y, f.color, scale, 'center');
            }
            ctx.globalAlpha = 1;
        }
    }
}

export const particles = new ParticleSystem();
