import { STATE } from './constants.js';
export { R725_PLAYER_MANIFEST, R725_PLAYER_DATA } from './r725-player-data.js';

export const GRAPPLE_RELEASE_FRAMES = 6;

// Presentation only: selectors read the gameplay clocks and never advance
// them. A held strike shows through hitstop without delaying its damage.
export function playerReactionPose(player, { reducedMotion = false } = {}) {
    switch (player.state) {
        case STATE.HURT:
            if (player.hurtTimer <= 10) return 'hurt_recover';
            return !reducedMotion && player.hurtTimer > 22 ? 'hurt_recoil' : 'hurt_brace';
        case STATE.DIE:
            if (reducedMotion || player.deathTimer >= 30) return 'death_settled';
            return player.deathTimer < 12 ? 'death_buckle' : 'death_collapse';
        case STATE.GRAPPLE:
            if (!player._grappleAnchor) return null;
            return !reducedMotion && (player._grappleTimer || 0) < 4 ? 'grapple_reach' : 'grapple_pull';
        case STATE.POUNCE: {
            const pounce=player._pounce;
            if (!pounce) return null;
            if (pounce.phase === 'ARC_UP') return 'pounce_launch';
            if (pounce.phase === 'STRIKE' || pounce.phase === 'VAULT' && pounce.timer < 3) return 'pounce_strike';
            return 'pounce_vault';
        }
        case STATE.JUMP: case STATE.FALL:
            // A release never masks an aimed shot or a fresh jump animation.
            if (player._grappleReleaseFrames > 0 && !player.onGround
                && !player.input.isHeld('shoot') && player.recoilTimer <= 0) return 'grapple_release';
    }
    return null;
}

export function playerReactionFrame(player, sprites, settings) {
    const pose=playerReactionPose(player,settings);
    if (!pose) return null;
    const key=`r725_${player.character==='bonzi'?'bonzi':'clippy'}_${pose}`;
    return sprites.has(key) ? key : null;
}
