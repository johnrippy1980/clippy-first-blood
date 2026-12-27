// Two players in the first-person stages (BLOCK 11, FLOOR 11). There is one pair of
// eyes, so Bonzi cannot walk along. Called in, he leans into the picture and throws
// three pop-up windows at the nearest enemies in sight (docs/COOP_BONZI_PLAN.md).
// In TAG the tag button calls him. In DUO it is player 2's fire button, and he is back
// sooner: it is all player 2 has to do in here.
import { sprites } from './sprites.js';
import { audio } from './audio.js';
import { options } from './options.js';

const LEAN_IN = 8, STAY = 44, OUT = 54;          // frames
const THROW = [9, 14, 19], FLIGHT = 13, BURST = 12;
const DAMAGE = 2;                                // per window; a clone has four
const WINDOWS = ['popup_warning', 'popup_visitor', 'popup_virus', 'popup_singles'];
const HAND = { x: 74, y: 40 };                   // where they leave him, from his top left

const shown = (name) => {
    const img = sprites.images?.get(name);
    return img?.complete && img.naturalWidth && !sprites.blank(name) ? img : null;
};

export class DoomPartner {
    // `world` answers four questions: who can be hit (nearest first), where on the
    // screen something is, what a hit does, and how a sound comes from there.
    constructor(world) {
        this.world = world;
        this.t = null;          // null = not here
        this.windows = [];
        this._calls = 0;
    }

    get here() { return this.t !== null; }

    // False when there is nobody to throw at, so that a call is never wasted.
    call() {
        if (this.here) return false;
        const foes = this.world.inSight().slice(0, THROW.length);
        if (!foes.length) return false;
        this.t = 0;
        // Fewer foes than windows: the nearest ones get the rest.
        this.windows = THROW.map((at, i) => ({
            at, foe: foes[i % foes.length], name: WINDOWS[(this._calls + i) % WINDOWS.length], landed: null,
        }));
        this._calls++;
        // He leans in from the left with a grin and throws. The modem scream belongs to his
        // other special: it lasts a second and buried the three hits.
        audio.sfxAt?.('gorillaChuckle', 1, -0.6);
        audio.sfxAt?.('popupStorm', 0.7, -0.6);
        return true;
    }

    tick() {
        if (!this.here) return;
        this.t++;
        for (const w of this.windows) {
            // The first window may have finished him: the others still burst there.
            if (this.t < w.at + FLIGHT) { w.spot = this.world.project(w.foe) || w.spot; continue; }
            if (w.landed !== null) continue;
            w.landed = this.t;
            this.world.heard('popupPop', w.foe);
            this.world.hit(w.foe, DAMAGE);
        }
        if (this.t >= OUT) { this.t = null; this.windows = []; }
    }

    draw(ctx, floor) {
        if (!this.here) return;
        const me = shown('bonzi_portrait');
        const still = options.get('reducedMotion');
        const share = still ? 1 : this.t < LEAN_IN ? this.t / LEAN_IN : this.t > STAY ? Math.max(0, 1 - (this.t - STAY) / (OUT - STAY)) : 1;
        const x = Math.round(-96 + 84 * (1 - (1 - share) ** 2)), y = floor - 92;
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        if (me) ctx.drawImage(me, x, y);
        for (const w of this.windows) {
            if (this.t < w.at || !w.spot) continue;
            if (w.landed === null) {
                const p = (this.t - w.at) / FLIGHT;
                const img = shown(w.name);
                if (!img) continue;
                // Big in front of his nose, small by the time it reaches a distant foe.
                const scale = 1.5 + (w.spot.size / 60 - 1.5) * p;
                const px = x + HAND.x + (w.spot.x - x - HAND.x) * p;
                const py = y + HAND.y + (w.spot.y - y - HAND.y) * p - Math.sin(p * Math.PI) * 14;
                const W = Math.max(6, img.width * scale), H = Math.max(5, img.height * scale);
                ctx.drawImage(img, Math.round(px - W / 2), Math.round(py - H / 2), Math.round(W), Math.round(H));
            } else {
                const age = this.t - w.landed;
                const img = age < BURST && shown(`r724_popup_impact_${1 + (age * 3 / BURST | 0)}`);
                if (!img) continue;
                const s = Math.max(14, w.spot.size * 0.55);
                ctx.drawImage(img, Math.round(w.spot.x - s / 2), Math.round(w.spot.y - s / 2), Math.round(s), Math.round(s));
            }
        }
        ctx.restore();
    }
}
