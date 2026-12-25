// Manifest/data-only imports are safe from sprites.js; no registry or DOM use.
import { R723_SPINDLER_MANIFEST, R723_SPINDLER_DATA } from './r723-spindler-data.js';

const BONZI_VARIANTS = ['banana', 'popup', 'scream'];
const SPINDLER_VARIANTS = ['syringe', 'vial'];
// Native PNG coordinates: throwing fingertips, popup palm, and open mouth.
const BONZI_RELEASE_POINTS = { banana: [14, 34], popup: [16, 46], scream: [36, 50] };
const BONZI_KEYS = BONZI_VARIANTS.flatMap(variant =>
    ['windup', 'release', 'recover'].map(phase => ({ variant, phase, key: `r723_bonzi_${variant}_${phase}` })),
);
export const R723_BOSS_MANIFEST = {
    ...Object.fromEntries(BONZI_KEYS.map(({ variant, phase, key }) =>
        [key, `r723/bonzi/${variant}_${phase}.png`])),
    ...R723_SPINDLER_MANIFEST,
};
export const R723_BOSS_DATA = {
    ...Object.fromEntries(BONZI_KEYS.map(({ variant, phase, key }) => [key, {
        character: 'bonzi', variant, phase, facing: -1,
        anchorX: 60, footY: 87, canvasWidth: 120, canvasHeight: 88,
        releasePoint: phase === 'release' ? BONZI_RELEASE_POINTS[variant] : null,
    }])),
    ...R723_SPINDLER_DATA,
};

// The update path retains the attack that actually committed/fired, because
// attackIndex already points to the next pattern during release/recovery.
// Missing assets are handled by each renderer's existing painted fallback.
export function r723BossPose(boss) {
    if (!boss?.alive || boss._artAttackPhase !== boss.phase) return null;
    const variants = boss.kind === 'BONZI' ? BONZI_VARIANTS
        : boss.kind === 'SPINDLER' ? SPINDLER_VARIANTS : null;
    const variant = variants?.[boss._artAttackVariant];
    if (!variant) return null;
    const pending = boss.kind === 'BONZI' ? boss._bonziAttack : boss._spindlerTarget;
    const phase = pending && boss.attackTimer > 0 ? 'windup'
        : boss._fireFlash > 0 ? 'release'
        : boss._artRecovery > 0 ? 'recover' : null;
    return phase ? `r723_${boss.kind.toLowerCase()}_${variant}_${phase}` : null;
}

// Match the renderer's native-size, pixel-rounded body/feet placement. Camera
// view coordinates are whole pixels, so this world point survives scrolling
// and shake without needing camera state in the simulation. The caller checks
// that this release frame is loaded before opting out of the legacy origin.
export function r723BossReleasePoint(boss, bodyX = boss.x, jitterX = 0) {
    const key = r723BossPose(boss);
    const data = R723_BOSS_DATA[key];
    if (data?.phase !== 'release' || !data.releasePoint) return null;
    const flipH = boss._artAttackFacing !== data.facing;
    const scale = boss.artScale || 1;
    const anchorX = (flipH ? data.canvasWidth - data.anchorX : data.anchorX) * scale;
    const pointX = (flipH ? data.canvasWidth - data.releasePoint[0] : data.releasePoint[0]) * scale;
    // Bonzi's custom template receives an already-rounded body origin; keep
    // that extra rounding step for odd-width mini-bosses (36 × .75 = 27).
    const x = boss.kind === 'BONZI' ? Math.round(bodyX) : bodyX;
    const y = boss.kind === 'BONZI' ? Math.round(boss.y) : boss.y;
    return {
        key,
        x: Math.round(x + boss.w / 2 - anchorX) + jitterX + pointX,
        y: Math.round(y + boss.h - data.footY * scale) + data.releasePoint[1] * scale,
    };
}
