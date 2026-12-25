import { WEAPON } from './constants.js';

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

// The extended painted blade ends 40px in front of the torso. A rounded
// cutting band gives its teeth a forgiving 12px edge, including low hoppers.
export function chainsawBlade(player) {
    const cx = player.x + player.w / 2;
    const radius = WEAPON.CHAINSAW.radius;
    const paintedTip = player._chainsawBladeTip?.();
    return { cx, x0: cx + player.facing * 3,
        x1: paintedTip?.x ?? cx + player.facing * (WEAPON.CHAINSAW.range - radius),
        y: paintedTip?.y ?? player.y + player.h - 18, radius, facing: player.facing };
}

// Capsule versus the entire target rectangle, not its center. This reaches
// the near edge of a large boss and has no point-blank dead zone.
export function chainsawContact(blade, target) {
    if (blade.facing > 0 ? target.x + target.w <= blade.cx : target.x >= blade.cx) return null;
    const lo = Math.min(blade.x0, blade.x1), hi = Math.max(blade.x0, blade.x1);
    const x = clamp(clamp((lo + hi) / 2, target.x, target.x + target.w), lo, hi);
    const contact = { x: clamp(x, target.x, target.x + target.w),
        y: clamp(blade.y, target.y, target.y + target.h) };
    return Math.hypot(contact.x - x, contact.y - blade.y) <= blade.radius ? contact : null;
}

export function chainsawCanReach(blade, contact, level, target) {
    if (!level?.isSolid) return true;
    const dx = contact.x - blade.cx, dy = contact.y - blade.y;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy)));
    for (let i = 1; i <= steps; i++) {
        const x = blade.cx + dx * i / steps, y = blade.y + dy * i / steps;
        // A destructible target is itself solid; its near face is hittable.
        if (target && x >= target.x && x <= target.x + target.w
            && y >= target.y && y <= target.y + target.h) return true;
        if (level.isSolid(x, y)) return false;
    }
    return true;
}
