import { STATE } from './constants.js';

// Shared by physics and presentation so adding frames cannot change a move's
// duration, or drift away from the timer that actually owns that movement.
export const MOVE_FRAMES = Object.freeze({ slide: 22, roll: 26, backdash: 16, dashAttack: 18 });

const phase = (remaining, total) => Math.min(4, Math.max(1,
    1 + Math.floor((total - Math.max(0, remaining)) / total * 4)));

export function specialMovementPose(player, { firing = false, reducedMotion = false } = {}) {
    switch (player.state) {
        case STATE.SLIDE: return `slide_${phase(player.slideTimer, MOVE_FRAMES.slide)}`;
        case STATE.ROLL: return `roll_${reducedMotion ? 1 : phase(player.rollTimer, MOVE_FRAMES.roll)}`;
        case STATE.BACKDASH: return `backdash_${phase(player.backdashTimer, MOVE_FRAMES.backdash)}`;
        case STATE.DASH_ATTACK: return `dash_attack_${phase(player.dashAtkTimer, MOVE_FRAMES.dashAttack)}`;
        case STATE.SPIN_JUMP:
            if (player._spinJumpVisual && !firing) {
                const angle = ((player.spinAngle || 0) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
                return `somersault_${reducedMotion ? 1 : Math.floor(angle / (Math.PI / 2)) + 1}`;
            }
    }
    return null;
}
