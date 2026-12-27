// R332: ambient-prop system. Levels can populate a list of decorative
// entities that tick + draw with the world, and are heard if near. No
// gameplay impact, only storytelling: a dying Clippy staggers and falls,
// a fluorescent fixture flickers, a fire dances, etc.
//
// Stage data adds `ambientProps: [{kind, x, y, ...}]` and the level
// instantiates AmbientPropManager which owns the lifecycle.

import { TILE } from './constants.js';
import { options } from './options.js';
import { particles } from './particles.js';
import { sprites } from './sprites.js';
import { audio } from './audio.js';

// A colour from the stage data as a soft round spot (see sprites.glow).
function softSpot(hex) {
    const n = parseInt(hex.slice(1), 16);
    return sprites.glow(n >> 16, (n >> 8) & 255, n & 255, 32);
}
let skyLight = null;     // the light of a lightning strike, made once
const FAR = new Set(['lightning', 'fogBank', 'smokeColumn', 'distantBird']);
const SCREEN = new Set(['lightning', 'fogBank', 'distantBird', 'rain']);     // these have no place in the world
const inView = (p, camera) => SCREEN.has(p.kind) || Math.abs(p.x - camera.viewX - 128) < 220;

// Per-kind tick + draw. Each entry takes the prop state object + camera.
const KINDS = {
    // Dying Clippy NPC — staggers in place, drops to knees, dies with a
    // final-breath particle puff + brief floating-text gasp. After dying,
    // body lies on the ground as a static silhouette for the rest of the
    // stage.
    dyingClippy: {
        tick(p) {
            if (p.state === 'dead') return;
            p.t = (p.t || 0) + 1;
            if (p.state === 'stagger') {
                // Brief stagger pose for first 60 frames, then drop
                if (p.t >= 60) {
                    p.state = 'falling';
                    p.t = 0;
                    p.vy = -1.4;
                }
            } else if (p.state === 'falling') {
                p.vy += 0.18;
                p.fallY = (p.fallY || 0) + p.vy;
                if (p.fallY >= 0) {
                    p.fallY = 0;
                    p.state = 'dead';
                    audio.sfxFrom('bodyFall', p.x, 0.5);
                    // Final-breath puff: 5 grey particles drifting upward
                    for (let i = 0; i < 5; i++) {
                        particles.spawn?.(
                            p.x + (Math.random() - 0.5) * 6,
                            p.y - 4 + (Math.random() - 0.5) * 3,
                            (Math.random() - 0.5) * 0.4,
                            -0.4 - Math.random() * 0.3,
                            40 + (Math.random() * 20) | 0,
                            '#a0a0a8', 1, -0.01,
                        );
                    }
                    // Gasp text — single line that fades quickly
                    particles.floatingText?.(p.x, p.y - 28, '...help', '#c0c0d0', 90, -0.25, 1);
                }
            }
        },
        draw(ctx, p, camera) {
            const dx = Math.round(p.x - camera.viewX);
            const dy = Math.round(p.y - camera.viewY + (p.fallY || 0));
            // R729: the painted death poses of the hero, in the grey of old wire so
            // nobody takes a fallen comrade for the player: buckling, going down,
            // lying still. Every other one lies the other way round.
            const img = sprites.images.get(p.state === 'stagger' ? 'fallen_buckle' : p.state === 'falling' ? 'fallen_collapse' : 'fallen_dead');
            if (!img) return;
            const sway = p.state === 'stagger' ? Math.round(Math.sin(p.t * 0.18)) : 0;
            ctx.save();
            ctx.translate(dx + sway, dy + 1);
            if ((p.x >> 4) & 2) ctx.scale(-1, 1);
            ctx.drawImage(img, -Math.round(img.width / 2), -img.height);
            ctx.restore();
        },
    },

    // Burning-fire prop — pulses orange/yellow with rising sparks.
    // Decorative; never hits the player.
    // R410: painted sprite frames replace the legacy rgba fillRect.
    // 4 frames cycle at 8f each → 32f loop. Soft additive glow
    // underlay stays so the flame casts light on the painted bg.
    fire: {
        tick(p) {
            p.t = (p.t || 0) + 1;
            // Emit a rising ember every ~10 frames
            if ((p.t % 12) === 0) {
                particles.spawn?.(
                    p.x + (Math.random() - 0.5) * 4,
                    p.y - 2,
                    (Math.random() - 0.5) * 0.3,
                    -0.5 - Math.random() * 0.4,
                    24 + (Math.random() * 12) | 0,
                    Math.random() < 0.4 ? '#ff5020' : '#ffaa50', 1, -0.02,
                );
            }
        },
        draw(ctx, p, camera) {
            const dx = Math.round(p.x - camera.viewX);
            const dy = Math.round(p.y - camera.viewY);
            // Painted-sprite path with 4-frame cycle. Each frame plays
            // for 8 ticks so the loop is 32 ticks (~0.5s at 60fps).
            const frameIdx = Math.floor((p.t || 0) / 8) % 4 + 1;
            const key = `ambient_fire_${frameIdx}`;
            const img = sprites.images.get(key);
            if (img) {
                // R729: its light, soft to the rim, on the wall behind and flat on
                // the ground. (It was one flat disc with a hard edge.)
                const flicker = 0.75 + 0.25 * Math.sin((p.t || 0) * 0.4);
                const light = sprites.glow(255, 104, 36, 30);
                ctx.save();
                ctx.globalCompositeOperation = 'lighter';
                ctx.globalAlpha = 0.8 * flicker;
                ctx.drawImage(light, dx - 30, dy - 40);
                ctx.globalAlpha = 0.6 * flicker;
                ctx.drawImage(light, dx - 26, dy - 4, 52, 9);
                ctx.restore();
                // Painted flame, anchored bottom-center on the prop's
                // emit point (which sits on the ground).
                ctx.imageSmoothingEnabled = false;
                ctx.drawImage(img,
                    dx - Math.round(img.width / 2),
                    dy - img.height);
                return;
            }
            // Fallback to legacy rgba — only fires if the sprite didn't load
            const flicker = 0.7 + 0.3 * Math.sin(p.t * 0.4);
            const sizeFlick = 0.85 + 0.15 * Math.sin(p.t * 0.55 + 1.3);
            const w = Math.round(6 * sizeFlick);
            const h = Math.round(10 * sizeFlick);
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            ctx.globalAlpha = 0.4 * flicker;
            ctx.fillStyle = '#a01020';
            ctx.fillRect(dx - w, dy - h, w * 2, h);
            ctx.globalAlpha = 0.7 * flicker;
            ctx.fillStyle = '#ff7030';
            ctx.fillRect(dx - w / 2, dy - h + 2, w, h - 2);
            ctx.globalAlpha = 0.85 * flicker;
            ctx.fillStyle = '#ffe070';
            ctx.fillRect(dx - 1, dy - h + 2, 2, h / 2 | 0);
            ctx.restore();
        },
    },

    // R384: drifting embers — for apocalyptic / mecha-gates stages.
    // Anchor point at p.x/p.y is the SOURCE; embers stream up and
    // drift sideways with a wind bias. Spawns one every few frames
    // and never owns its own draw — particles handle the rendering.
    embers: {
        tick(p) {
            p.t = (p.t || 0) + 1;
            const period = p.period || 6;
            const wind = p.wind ?? 0.5;
            if ((p.t % period) === 0) {
                const sx = p.x + (Math.random() - 0.5) * (p.spread || 60);
                const sy = p.y + (Math.random() - 0.5) * 8;
                particles.spawn?.(
                    sx, sy,
                    wind + (Math.random() - 0.5) * 0.4,
                    -0.3 - Math.random() * 0.6,
                    80 + (Math.random() * 40) | 0,
                    Math.random() < 0.5 ? '#ff5020' : '#ffaa50', 1, -0.005,
                );
            }
        },
        draw() {},
    },

    // R384: lightning — full-screen white flash on a slow random cycle.
    // For mecha-gates / cloud / nightmare stages. p.x/p.y unused; the
    // flash is a screen-space overlay drawn by the manager itself.
    lightning: {
        tick(p) {
            p.t = (p.t || 0) + 1;
            p.cd = (p.cd || (180 + Math.random() * 240)) - 1;
            if (p.cd <= 0 && (p.flashT || 0) <= 0) {
                // Multi-stroke: main flash + 1-2 quick afterstrokes
                p.flashT = 8;
                p.strokeQueue = (Math.random() < 0.5) ? [4, 6] : [3];
                p.cd = 240 + Math.random() * 360;
                // R416: signal a screen-shake to whoever owns this prop
                p._struck = true;
                // One of three painted bolts, somewhere in the sky, as often as not
                // the other way round.
                p.bolt = { kind: (Math.random() * 3) | 0, x: 40 + Math.random() * 176, flip: Math.random() < 0.5 };
                p.age = 0;
            }
            p.age = (p.age || 0) + 1;
            // The thunder needs a moment, from 0.3 to 0.9 s after its own bolt, and comes from
            // where that was. The strobes of a hall have none.
            if (p.bolt && !p.indoors && p.age === 18 + p.bolt.kind * 18) audio.sfxAt('thunderRoll', 1, (p.bolt.x - 128) / 200);
            if (p.flashT > 0) {
                p.flashT--;
                if (p.flashT === 0 && p.strokeQueue && p.strokeQueue.length) {
                    p.flashT = p.strokeQueue.shift();
                }
            }
        },
        draw(ctx, p) {
            if ((p.flashT || 0) <= 0 || options.get('reducedMotion')) return;
            // R729: the light fades out towards the ground instead of washing the
            // whole picture, and the bolt ends at the skyline, behind the fight.
            // `indoors` (a hall with strobes) has the light but no bolt.
            const a = p.flashT / 10;
            if (!skyLight) {
                skyLight = ctx.createLinearGradient(0, 0, 0, 150);
                skyLight.addColorStop(0, 'rgba(221,230,255,0.34)');
                skyLight.addColorStop(0.5, 'rgba(221,230,255,0.16)');
                skyLight.addColorStop(1, 'rgba(221,230,255,0)');
            }
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            ctx.globalAlpha = a;
            ctx.fillStyle = skyLight;
            ctx.fillRect(0, 0, ctx.canvas.width, 150);
            const bolts = !p.indoors && p.bolt && sprites.images.get('sky_bolt');
            if (bolts) {
                const w = bolts.width / 3;
                ctx.globalAlpha = p.age <= 6 ? 0.95 : 0.5 * a;
                ctx.translate(Math.round(p.bolt.x), 0);
                if (p.bolt.flip) ctx.scale(-1, 1);
                ctx.drawImage(bolts, p.bolt.kind * w, 0, w, bolts.height, -w / 2, 0, w, bolts.height);
            }
            ctx.restore();
        },
    },

    // R384: water drip — sewer/pipeline stages. Releases a single droplet
    // from p.x/p.y that falls until it hits a surface (p.floorY) and splashes.
    drip: {
        tick(p) {
            p.t = (p.t || 0) + 1;
            p.cd = (p.cd ?? (40 + Math.random() * 60)) - 1;
            if (p.cd <= 0 && !p.dropY) {
                p.dropY = 0;
                p.dropV = 0;
                p.cd = 60 + Math.random() * 80;
            }
            if (p.dropY !== undefined && p.dropY !== null) {
                p.dropV += 0.20;
                p.dropY += p.dropV;
                const fallH = p.fallH || 40;
                if (p.dropY >= fallH) {
                    p.dropY = null;
                    p.splashT = 8;
                    audio.sfxFrom('waterDrip', p.x);
                    // tiny splash particles
                    for (let i = 0; i < 3; i++) {
                        particles.spawn?.(
                            p.x + (Math.random() - 0.5) * 4,
                            p.y + fallH,
                            (Math.random() - 0.5) * 0.6,
                            -0.6 - Math.random() * 0.3,
                            12 + (Math.random() * 6) | 0,
                            '#88aabb', 1, 0.02,
                        );
                    }
                }
            }
            if (p.splashT > 0) p.splashT--;
        },
        draw(ctx, p, camera) {
            const dx = Math.round(p.x - camera.viewX);
            const dy = Math.round(p.y - camera.viewY);
            if (p.dropY !== undefined && p.dropY !== null) {
                ctx.save();
                ctx.globalAlpha = 0.85;
                ctx.fillStyle = '#88aacc';
                ctx.fillRect(dx, dy + Math.round(p.dropY), 1, 2);
                ctx.fillStyle = '#aaccdd';
                ctx.fillRect(dx, dy + Math.round(p.dropY), 1, 1);
                ctx.restore();
            }
        },
    },

    // R384: fog drift — soft horizontal banks of grey-purple haze that
    // roll across the BG layer. Cheap perlin-ish: 3 banks at different
    // speeds, alpha-modulated by camera position.
    fogBank: {
        tick(p) {
            p.t = (p.t || 0) + 1;
            p.driftX = ((p.driftX || 0) + (p.speed || 0.15)) % 220;
        },
        draw(ctx, p, camera) {
            const baseY = Math.round(p.y - camera.viewY);
            // Banks repeat every 220px. Wrap scroll and drift into that span
            // together: without it the four of them are left behind after about
            // 600px, and wrapped one by one they blink at the edge of the screen.
            const baseX = Math.round((p.x - camera.viewX - (p.driftX || 0)) % 220);
            // R729: soft to the rim. They were ovals of one colour with a hard edge.
            const bank = softSpot(p.color || '#403850');
            ctx.save();
            ctx.globalAlpha = Math.min(1, (p.alpha || 0.22) * 2.6);
            for (let x = baseX % 220 - 110; x < 256; x += 220) if (x > -220) ctx.drawImage(bank, x, baseY - 24, 220, 48);
            ctx.restore();
        },
    },

    // R384: neon sign flicker — for cyberpunk / mainframe / office bg.
    // Painted-on-bg sign that briefly buzzes off. Uses a rect for the
    // sign body and a brighter inner rect for the bulb. Real painted
    // signs come from bg art; this just adds the live flicker overlay.
    neonSign: {
        tick(p) {
            p.t = (p.t || 0) + 1;
            p.cd = (p.cd || 0) - 1;
            if (p.cd <= 0 && Math.random() < 0.025) {
                p.failT = 6 + (Math.random() * 8) | 0;
                p.cd = 80 + Math.random() * 140;
            }
            if (p.failT > 0) p.failT--;
        },
        draw(ctx, p, camera) {
            const dx = Math.round(p.x - camera.viewX);
            const dy = Math.round(p.y - camera.viewY);
            const w = p.w || 14;
            const h = p.h || 4;
            const failed = (p.failT > 0) && ((p.failT & 1) === 0);
            const color = p.color || '#ff60a0';
            ctx.save();
            if (!failed) {
                ctx.fillStyle = color;
                ctx.fillRect(dx, dy, w, h);
                ctx.globalCompositeOperation = 'lighter';
                ctx.globalAlpha = 0.35;
                ctx.fillRect(dx - 2, dy - 1, w + 4, h + 2);
            } else {
                ctx.globalAlpha = 0.3;
                ctx.fillStyle = '#403020';
                ctx.fillRect(dx, dy, w, h);
            }
            ctx.restore();
        },
    },

    // R415: distant smoke column — rises from a fixed world point,
    // drifts horizontally in wind, fades as it rises. Sells DEPTH in
    // the bg by visibly anchoring distant fires to the horizon.
    smokeColumn: {
        tick(p) {
            p.t = (p.t || 0) + 1;
            // Spawn a smoke puff every 4 frames
            if ((p.t % 4) === 0) {
                if (!p._puffs) p._puffs = [];
                p._puffs.push({
                    dy: 0,
                    dx: (Math.random() - 0.5) * 2,
                    vy: -0.3 - Math.random() * 0.2,
                    vx: (p.wind || 0.15) + (Math.random() - 0.5) * 0.1,
                    life: 120,
                    size: 2 + (Math.random() * 3) | 0,
                });
            }
            if (p._puffs) {
                for (let i = p._puffs.length - 1; i >= 0; i--) {
                    const pf = p._puffs[i];
                    pf.dy += pf.vy;
                    pf.dx += pf.vx;
                    pf.life--;
                    pf.size += 0.04;   // smoke expands as it cools
                    if (pf.life <= 0) p._puffs.splice(i, 1);
                }
            }
        },
        draw(ctx, p, camera) {
            if (!p._puffs) return;
            const baseX = Math.round(p.x - camera.viewX);
            const baseY = Math.round(p.y - camera.viewY);
            const puff = softSpot(p.color || '#181820');
            ctx.save();
            for (const pf of p._puffs) {
                ctx.globalAlpha = Math.min(1, pf.life / 120 * 1.2) * 0.8;
                const s = Math.round(pf.size * 1.7);
                ctx.drawImage(puff, baseX + (pf.dx | 0) - s, baseY + (pf.dy | 0) - s, s * 2, s * 2);
            }
            ctx.restore();
        },
    },

    // R415: distant bird/drone silhouette — flies across the screen
    // on a slow cycle. Wings flap procedurally (sine alternation).
    // Decorative; never hits the player.
    distantBird: {
        tick(p) {
            p.t = (p.t || 0) + 1;
            // Initial spawn
            if (p._screenX === undefined) {
                p._screenX = -20;
                p._direction = (p.dir === 'left') ? -1 : 1;
                p._screenY = (p.y || 40) + (Math.random() - 0.5) * 12;
                p._speed = p.speed || 0.6;
            }
            p._screenX += p._speed * p._direction;
            // Loop around when off-screen far side
            if (p._direction > 0 && p._screenX > 280) {
                p._screenX = -20;
                p._screenY = (p.y || 40) + (Math.random() - 0.5) * 12;
            } else if (p._direction < 0 && p._screenX < -20) {
                p._screenX = 280;
                p._screenY = (p.y || 40) + (Math.random() - 0.5) * 12;
            }
        },
        draw(ctx, p) {
            // Screen-space — independent of camera
            if (p._screenX === undefined) return;
            const dx = Math.round(p._screenX);
            const dy = Math.round(p._screenY);
            const wingPhase = Math.sin(p.t * 0.25);
            const dir = p._direction;
            ctx.fillStyle = p.color || '#181820';
            // Body
            ctx.fillRect(dx, dy, 2, 1);
            // Wings — alternate up/down
            if (wingPhase > 0) {
                ctx.fillRect(dx - 2, dy - 1, 2, 1);
                ctx.fillRect(dx + 2, dy - 1, 2, 1);
            } else {
                ctx.fillRect(dx - 2, dy + 1, 2, 1);
                ctx.fillRect(dx + 2, dy + 1, 2, 1);
            }
            // Direction (head)
            ctx.fillRect(dx + (dir > 0 ? 2 : -1), dy, 1, 1);
        },
    },

    // R415: rain streaks for cloud/storm stages. Diagonal lines that
    // wrap around the screen — pure screen-space (no parallax).
    rain: {
        tick(p) {
            p.t = (p.t || 0) + 1;
            if (!p._drops) {
                p._drops = [];
                const count = p.count || 40;
                for (let i = 0; i < count; i++) {
                    p._drops.push({
                        x: Math.random() * 280,
                        y: Math.random() * 240,
                        vy: 4 + Math.random() * 2,
                        vx: p.wind || -0.8,
                        len: 4 + (Math.random() * 4) | 0,
                    });
                }
            }
            for (const d of p._drops) {
                d.x += d.vx;
                d.y += d.vy;
                if (d.y > 240) { d.y = -d.len; d.x = Math.random() * 280; }
                if (d.x < -4) d.x += 290;
                if (d.x > 286) d.x -= 290;
            }
        },
        draw(ctx, p) {
            if (!p._drops) return;
            ctx.save();
            ctx.globalAlpha = p.alpha || 0.45;
            ctx.strokeStyle = p.color || '#a0c8ff';
            ctx.lineWidth = 1;
            ctx.beginPath();
            for (const d of p._drops) {
                ctx.moveTo(d.x, d.y);
                ctx.lineTo(d.x + d.vx * 1.5, d.y + d.len);
            }
            ctx.stroke();
            ctx.restore();
        },
    },

    // R415: falling embers from above (companion to the existing
    // upward-drifting embers). For burning ceilings / falling debris.
    fallingEmbers: {
        tick(p) {
            p.t = (p.t || 0) + 1;
            const period = p.period || 8;
            if ((p.t % period) === 0) {
                const sx = p.x + (Math.random() - 0.5) * (p.spread || 80);
                particles.spawn?.(
                    sx, p.y,
                    (Math.random() - 0.5) * 0.4,
                    0.6 + Math.random() * 0.4,   // FALLS instead of rises
                    100 + (Math.random() * 40) | 0,
                    Math.random() < 0.5 ? '#ff5020' : '#ffaa50', 1, 0.01,
                );
            }
        },
        draw() {},
    },

    // Severed-cable spark — fixed point that emits an electric crack
    // every ~30 frames with a bright sparking flash. Server-room flavor.
    sparkCable: {
        tick(p) {
            p.t = (p.t || 0) + 1;
            if ((p.t % 28) === 0) {
                p.sparkT = 8;
                // Four in eighteen are heard, at uneven steps: all of them would tick like a clock.
                if ([0, 3, 8, 12].includes((p.t / 28 + (p.x >> 4)) % 18)) audio.sfxFrom('electricalSpark', p.x, 0.7);
                // 4-6 spark particles in a fan
                for (let i = 0; i < 5; i++) {
                    particles.spawn?.(
                        p.x, p.y,
                        (Math.random() - 0.5) * 2.2,
                        -0.6 - Math.random() * 1.4,
                        16 + (Math.random() * 6) | 0,
                        '#80c0ff', 1, 0.08,
                    );
                }
            }
            if (p.sparkT > 0) p.sparkT--;
        },
        draw(ctx, p, camera) {
            const dx = Math.round(p.x - camera.viewX);
            const dy = Math.round(p.y - camera.viewY);
            // Only the crackle: the paintings are full of cables, and the drawn
            // stub hung in the air, away from all of them.
            if (p.sparkT > 0) {
                ctx.save();
                ctx.globalCompositeOperation = 'lighter';
                ctx.globalAlpha = p.sparkT / 8;
                ctx.drawImage(sprites.glow(120, 200, 255, 9), dx - 9, dy - 9);
                ctx.fillStyle = '#fff';
                ctx.fillRect(dx, dy, 1, 1);
                ctx.restore();
            }
        },
    },
};

export class AmbientPropManager {
    constructor(propSpecs = []) {
        // Each spec is shallow-copied so we don't mutate stage data.
        this.props = propSpecs.map(s => {
            const p = Object.assign({}, s);
            // Default starting state per kind
            if (s.kind === 'dyingClippy') p.state = p.state || 'stagger';
            return p;
        });
    }
    // Fires burn on the ground and the fallen lie on it. The stage data has them
    // a tile or two too high.
    stand(level) {
        for (const p of this.props) {
            if (p.kind !== 'fire' && p.kind !== 'dyingClippy') continue;
            for (let y = p.y; y <= p.y + 48; y++) {
                const t = level.tileAt(p.x, y);
                if (t === TILE.SOLID || t === TILE.PLATFORM) { p.y = y; break; }
            }
        }
    }
    update() {
        for (const p of this.props) {
            const k = KINDS[p.kind];
            if (k && k.tick) k.tick(p);
        }
        // The fire nearest to the middle of the picture crackles. A loop has one place.
        this._t = (this._t || 0) + 1;
        const off = (p) => Math.abs(p.x - (this._viewX || 0) - 128);
        const fire = this._t % 8 === 0 && this.props.filter((p) => p.kind === 'fire').sort((a, b) => off(a) - off(b))[0];
        if (fire) audio.sfxFrom('fireLoop', fire.x);
    }
    // What is far away, right after the backdrop: behind platforms and fighters.
    // A mode that never calls this gets everything from draw(), as before.
    drawFar(ctx, camera) {
        for (const p of this.props) if (FAR.has(p.kind) && inView(p, camera)) KINDS[p.kind].draw(ctx, p, camera);
        this._farDrawn = true;
    }
    draw(ctx, camera) {
        this._viewX = camera.viewX;
        audio.look(camera.viewX);     // for sfxFrom(), in the corridors and the street too: they have pictures of their own
        for (const p of this.props) {
            const k = KINDS[p.kind];
            if (k && k.draw && !(this._farDrawn && FAR.has(p.kind)) && inView(p, camera)) k.draw(ctx, p, camera);
        }
        this._farDrawn = false;
    }
}
