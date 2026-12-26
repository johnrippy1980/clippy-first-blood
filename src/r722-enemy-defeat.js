// Data-only manifest: safe to import from sprites.js without an import cycle.
export const ENEMY_DEFEAT_TYPES = Object.freeze([
    'turret', 'mortar', 'sapper', 'dive_bomber', 'summoner',
    'shielder', 'cabinet', 'folder', 'stapler', 'holepunch',
]);
export const R722_ENEMY_DEFEAT_MANIFEST = Object.fromEntries(
    ENEMY_DEFEAT_TYPES.flatMap(type => [1, 2].map(frame => [
        `defeat_${type}_${frame}`, `r722/enemy-defeats/${type}_${frame}.png`,
    ])),
);
export const ENEMY_DEFEAT_LIFE = 24;
export const ENEMY_DEFEAT_CAP = 24;
const supported = new Set(ENEMY_DEFEAT_TYPES);

// Each EnemyManager owns its own inert visuals. These snapshots are never put
// into enemy/collision/loot arrays and retain no live Enemy reference.
export class EnemyDefeatSprites {
    constructor() { this.clear(); }

    clear() {
        this.entries = [];
        this._seen = new WeakSet();
    }

    add(enemy, registry) {
        if (enemy.alive || enemy.behavior === 'boss' || enemy.isMini
                || !supported.has(enemy.type) || this._seen.has(enemy)) return false;
        // Missing art keeps the established explosion fallback. No blank corpse.
        if (!registry.has(`defeat_${enemy.type}_1`)
                || !registry.has(`defeat_${enemy.type}_2`)) return false;
        this._seen.add(enemy);
        if (this.entries.length >= ENEMY_DEFEAT_CAP) this.entries.shift();
        this.entries.push({
            type: enemy.type,
            cx: enemy.x + enemy.w / 2,
            groundY: enemy.y + enemy.h,
            facing: enemy.facing,
            front: !!enemy._inFront,        // of the hiding spot it fell in, as it was drawn alive
            age: 0,
        });
        return true;
    }

    update() {
        for (let i = this.entries.length - 1; i >= 0; i--) {
            if (++this.entries[i].age >= ENEMY_DEFEAT_LIFE) this.entries.splice(i, 1);
        }
    }

    draw(ctx, camera, registry, reducedMotion = false, front = false) {
        for (const entry of this.entries) {
            if (entry.front !== front) continue;
            // Reduced motion uses one still wreck with the same short lifetime.
            const frame = !reducedMotion && entry.age < 8 ? 1 : 2;
            const key = `defeat_${entry.type}_${frame}`;
            const width = registry.width(key), height = registry.height(key);
            if (!width || !height) continue;
            const x = Math.round(entry.cx - width / 2 - camera.viewX);
            const y = Math.round(entry.groundY - height - camera.viewY);
            if (x + width < 0 || x > 256 || y + height < 0 || y > 224) continue;
            ctx.save();
            ctx.globalAlpha *= Math.min(1, (ENEMY_DEFEAT_LIFE - entry.age) / 8);
            registry.draw(ctx, key, x, y, entry.facing > 0);
            ctx.restore();
        }
    }
}
