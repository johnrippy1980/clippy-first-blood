// Relics in the stages with their own engines (first person, corridors, brawler, turret).
// A relic is worth 15 to 45 percent, but there a shot takes one off, a hit costs one
// heart and a gun waits four ticks. So each fighter keeps what a whole number leaves
// over and adds it the next time: with +15% every seventh hit or so counts for one more.
// Without relics the number comes back as it went in.
function whole(p, key, n) {
    const mult = p[key] ?? 1;
    if (mult === 1) return n;
    const over = p._relicOver ||= {};
    const sum = n * mult + (over[key] ?? 0.5);      // from the middle, so it rounds up as often as down
    const now = Math.floor(sum + 1e-9);
    over[key] = sum - now;
    return now;
}

export const relicDamage = (p, n) => whole(p, 'relicDmgMult', n);     // what he deals; can be 0
export const relicHurt = (p, n) => whole(p, 'relicTakenMult', n);     // what he takes
export const relicWait = (p, n) => whole(p, 'relicFireMult', n);      // ticks to his next shot
export const relicSpeed = (p) => p.relicSpeedMult ?? 1;
