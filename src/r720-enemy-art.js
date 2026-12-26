// Generated painted sprite sheets, extracted with common body/feet anchors.
// Spread after the legacy entries so these six grunt bases replace old art.
// R729: the four that were as dark as their rooms come in a lighter cut.
export const R720_ENEMY_MANIFEST = Object.fromEntries([
    ...['turret', 'turret_attack', 'turret_cool',
        'mortar', 'mortar_attack', 'mortar_fire',
        'sapper', 'sapper_walk', 'sapper_attack',
        'summoner', 'summoner_attack', 'summoner_cast',
    ].map(name => [name, `r729/enemies/${name}.png`]),
    ...['dive_bomber', 'dive_bomber_attack', 'dive_bomber_dive',
        'shielder', 'shielder_lower', 'shielder_down',
        'boss_COPIER_3000_windup', 'boss_COPIER_3000_recover',
    ].map(name => [name, `r720/enemies/${name}.png`]),
]);

// Pure render selection: clocks are advanced by Enemy.update, never draw.
// These poses preserve every existing attack interval and collision box.
export function r720EnemyPose(enemy) {
    switch (enemy.behavior) {
        case 'turret':
            if (enemy._overheat > 0) return 'turret_cool';
            if (enemy.subTimer > 0 || enemy._burstLeft > 0) return 'turret_attack';
            return 'turret';
        case 'mortar':
            if (enemy._mCharge > 0) return 'mortar_attack';
            return enemy._artAction > 0 ? 'mortar_fire' : 'mortar';
        case 'sapper':
            if (enemy._artAction > 0) return 'sapper_attack';
            return Math.abs(enemy.vx) > .1 && Math.floor(enemy.timer / 7) % 2
                ? 'sapper_walk' : 'sapper';
        case 'dive_bomb':
            if (enemy._diveWindup > 0) return 'dive_bomber_attack';
            return enemy._dived ? 'dive_bomber_dive' : 'dive_bomber';
        case 'summon':
            if (enemy._artAction > 0) return 'summoner_cast';
            return enemy._artSummonWindup ? 'summoner_attack' : 'summoner';
        case 'shielded_walk': {
            const t = (enemy._shieldT || 0) % (enemy.tpl.shieldUpTime + enemy.tpl.shieldDownTime);
            if (enemy.shieldUp) return 'shielder';
            return t < enemy.tpl.shieldUpTime + 6 ? 'shielder_lower' : 'shielder_down';
        }
        default: return null;
    }
}
