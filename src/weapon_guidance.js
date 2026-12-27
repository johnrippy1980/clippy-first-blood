import { WEAPON } from './constants.js';
import { actionPrompt } from './control_prompts.js';
import { drawText, textWidth } from './pixelfont.js';

export const WEAPON_TIP_STORAGE = 'clippy_weapon_tips_v1';
export const WEAPON_TIP_FRAMES = 240;
const WAIT_LIMIT = 900;
const ownsWeapon = weapon => Object.hasOwn(WEAPON, weapon);
// Alone the guns Bonzi cannot hold make his launcher stronger. That is worth a card of its
// own, also for those who met the launcher in co-op.
const ALONE = 'BANANA alone';
const alone = () => globalThis.__game?.hero === 'bonzi';
const card = weapon => (weapon === 'BANANA' && alone() ? ALONE : weapon);

// The same facts drive the persistent cabinet advice and short first-use card.
// Resolve prompts at display time so remaps and device changes remain truthful.
export function weaponGuide(weapon, { compact = false, device } = {}) {
    if (!ownsWeapon(weapon)) return null;
    // On a touchscreen the button has another name while Bonzi plays.
    const prompt = action => actionPrompt(action, { compact, device, scene: weapon === 'BANANA' ? 'apePlay' : 'play' });
    const fire = prompt('shoot'), down = prompt('down'), special = prompt('grenade');
    const bound = value => value !== '—' && value !== '-';
    const hold = bound(fire) ? `Hold ${fire}` : 'Bind Fire in Controls';
    const guides = {
        MG: ['MACHINE GUN', compact
            ? bound(fire) && bound(down) ? `${down} + hold ${fire}: charge. Release to pierce.` : 'Bind Down + Fire in Controls to charge.'
            : bound(fire) && bound(down) ? `Hold ${down} + ${fire} to charge a piercing shot. Release to fire through a line of enemies.` : 'Bind Down and Fire in Controls to charge a piercing shot.'],
        SHOTGUN: ['SHOTGUN', compact ? `${hold}. Get close for more pellet hits.`
            : `${hold} to fire. Close the gap so more pellets connect; each blast has a short recovery.`],
        SPREAD: ['SPREAD', compact ? `${hold}. A wide fan catches groups.`
            : `${hold} to cover a wide area. The five-shot fan is useful against groups and moving targets.`],
        LASER: ['LASER', compact ? `${hold}. Line up enemies to pierce them.`
            : `${hold} to fire piercing shots. Line up enemies to hit several with one beam.`],
        FLAME: ['FLAMETHROWER', compact ? `${hold}. Short reach; burns keep hurting.`
            : `${hold} at close range. Flames have short reach and leave enemies burning after contact.`],
        HOMING: ['HOMING ROCKETS', compact ? `${hold}. Rockets steer toward enemies.`
            : `${hold} to launch rockets that steer toward enemies. Keep a clear path around walls.`],
        THUNDER: ['THUNDER', compact ? `${hold}. Lightning chains through groups.`
            : `${hold} to strike. Lightning chains to nearby enemies, making clustered targets valuable.`],
        CHAINSAW: ['CHAINSAW', compact ? `${hold}. Keep enemies against the blade.`
            : `${hold} to rev and cut. Keep targets in front of the blade; walls block its reach.`],
        BANANA: ['BANANA LAUNCHER', !bound(fire) ? 'Bind Fire in Controls to launch and detonate bananas.'
            : compact ? `Bananas stick. ${fire} again detonates them.${alone() ? ' Guns make the launcher stronger.' : ''}${bound(special) ? ` ${special} stuns who is near. Hold ${special}: popups.` : ''}`
            : `Bananas stick to enemies and walls. Press ${fire} again to detonate stuck bananas, or wait for the fuse.${bound(special)
                ? ` ${special} stuns nearby enemies, holding ${special} throws popups, and ${special} while firing locks his gaze on a target.` : ''}${alone() ? ' Every gun you pick up makes the launcher stronger, up to level 3.' : ''}`],
    };
    const [title, text] = guides[weapon];
    return { weapon, title, text, color: WEAPON[weapon].color };
}

export function wrapWeaponTip(text, maxWidth = 224) {
    const lines = [];
    let line = '';
    for (const word of text.toUpperCase().split(/\s+/)) {
        const candidate = line ? `${line} ${word}` : word;
        if (textWidth(candidate) <= maxWidth) { line = candidate; continue; }
        if (line) lines.push(line);
        line = '';
        // Long remapped key labels must also fit the bitmap canvas.
        for (const ch of word) {
            if (textWidth(line + ch) > maxWidth) { lines.push(line); line = ''; }
            line += ch;
        }
    }
    if (line) lines.push(line);
    return lines;
}

export class WeaponGuidance {
    constructor({ storage } = {}) {
        this.seen = new Set();
        try {
            this.storage = storage ?? globalThis.localStorage;
            const saved = JSON.parse(this.storage?.getItem(WEAPON_TIP_STORAGE) || '[]');
            if (Array.isArray(saved)) this.seen = new Set(saved.filter(k => k === ALONE || ownsWeapon(k)));
        } catch (_) { /* Advice still works when browser storage is unavailable. */ }
        this.clear();
    }

    clear() { this.pending = null; this.active = null; this.player = null; }

    pickup(player, weapon) {
        if (!player || !ownsWeapon(weapon) || this.seen.has(card(weapon))) return;
        // One pending card, always for the current equipment. Rapid pickups
        // never create a queue of instructions for weapons no longer held.
        this.player = player;
        this.pending = { weapon, age: 0 };
        this.active = null;
    }

    update(context) {
        if (context.scene !== 'play') return;
        const { player, enabled, safe } = context;
        if (!enabled || !player) { this.clear(); return; }
        if (this.player !== player) {
            this.clear(); this.player = player;
            // Bonzi starts with his own weapon instead of collecting it.
            if (player.character === 'bonzi') this.pickup(player, 'BANANA');
        }
        if (this.pending?.weapon !== player.weapon) this.pending = null;
        if (this.active?.weapon !== player.weapon) this.active = null;
        if (this.pending) {
            if (++this.pending.age > WAIT_LIMIT) this.pending = null;
            else if (safe && this.pending.age >= 30) {
                const weapon = this.pending.weapon;
                this.active = { weapon, remaining: WEAPON_TIP_FRAMES, age: 0 };
                this.pending = null;
                this.seen.add(card(weapon));
                try { this.storage?.setItem(WEAPON_TIP_STORAGE, JSON.stringify([...this.seen])); } catch (_) {}
            }
        } else if (this.active) {
            this.active.age++;
            if (safe) this.active.remaining--;
            if (this.active.remaining <= 0 || this.active.age > WAIT_LIMIT) this.active = null;
        }
    }

    card(context, settings = {}) {
        if (context.scene !== 'play' || !context.enabled || !context.safe
                || !this.active || context.player !== this.player
                || context.player.weapon !== this.active.weapon) return null;
        return weaponGuide(this.active.weapon, { ...settings, compact: true });
    }

    draw(ctx, context) {
        const card = this.card(context);
        if (!card) return;
        const lines = wrapWeaponTip(card.text), height = 19 + lines.length * 8;
        const top = context.top || 40;
        ctx.save();
        ctx.fillStyle = 'rgba(10, 12, 22, 0.92)';
        ctx.fillRect(8, top, 240, height);
        ctx.fillStyle = card.color; ctx.fillRect(8, top, 2, height);
        drawText(ctx, `${card.title} / FIELD TIP`, 16, top + 5, card.color);
        lines.forEach((line, i) => drawText(ctx, line, 16, top + 16 + i * 8, '#eee8db'));
        ctx.restore();
    }
}
