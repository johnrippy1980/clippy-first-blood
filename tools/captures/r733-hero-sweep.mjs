// R733: the same bot plays the game as Clippy and as Bonzi, and the two are compared: who
// is on the screen, whose voice is heard, where they get stuck, how hard they hit the boss
// and where the game goes on afterwards.
//
//   node tools/captures/r733-hero-sweep.mjs                    one stage of each kind (the test suite does this)
//   node tools/captures/r733-hero-sweep.mjs --stages 1-27 --jobs 3 --out <folder>
//   node tools/captures/r733-hero-sweep.mjs --run --hero bonzi --out <folder>      one run, START GAME to the credits
//
//   --hero both|clippy|bonzi   --stages 1-5,23   --port 8765   --jobs 2
//   --out <folder>             a sheet of pictures for each stage, and the whole report
//   --seconds 25               how long the bot plays before he dies and meets the boss (--run: 6)
//   --art lazy|all             lazy: pictures arrive as they do for players, by the lists of
//                              src/art.js. all: everything is there from the start, as in the probes
//   --known <file>             lines of an earlier fails.txt that are allowed to fail still
//   --pick menu|force          menu: with real presses on the row HERO. force: window.__hero, for a
//                              build of the game that has no such row
//
// In a stage the bot walks, jumps, fires, uses the grenade key, climbs, crouches, slides. Then the
// hero dies for real, loses his last life and takes CONTINUE, walks into the boss, sees the cards,
// fights with his own weapon for ten seconds, and the boss gets a last blow through the game's own
// damage code. It goes on until the next stage has begun, or the title is back.
//
// Keys go in as key events. The test holds the clock, so 25 seconds take about three, the press
// buffer still lasts six ticks, and the dice fall alike for both heroes.
// @probe-timeout 90000
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';

const argv = process.argv.slice(2);
const opt = (name, fallback) => { const i = argv.indexOf(`--${name}`); return i < 0 ? fallback : argv[i + 1]; };
const whole = argv.includes('--run'), heroes = opt('hero', 'both') === 'both' ? ['clippy', 'bonzi'] : [opt('hero')];
const stages = whole ? [0] : opt('stages', '1,6,7,16,25,26').split(',').flatMap((s) => { const [a, b = a] = s.split('-').map(Number); return Array.from({ length: b - a + 1 }, (_, i) => a + i); });
const set = { seconds: Number(opt('seconds', whole ? 6 : 25)), pick: opt('pick', 'menu'), row: opt('row', 'toggleHero') };
const url = new URL('http://localhost:8765/');
url.port = opt('port', url.port); url.searchParams.set('art', opt('art', 'lazy'));
const out = opt('out'), jobs = Number(opt('jobs', 2));
const known = opt('known') ? new Set((await readFile(opt('known'), 'utf8')).split('\n').filter(Boolean)) : new Set();
if (out) await mkdir(out, { recursive: true });

// ================================================================ in the page
async function install(set) {
    const g = window.__game, audio = window.__audio, ach = window.__achievements;
    const { input } = await import('/src/input.js');
    const { sprites } = await import('/src/sprites.js');
    const screen = document.getElementById('screen');
    const T = 16, PLAYING = /^(?:play|fpsPlay|beatPlay|doomPlay|turretPlay)$/;
    const nap = (ms = 0) => new Promise((ok) => { setTimeout(ok, ms); });

    // From here on the game's own loop finds nothing to do, and time is counted in ticks.
    const tick = g.tick.bind(g), render = g.render.bind(g), began = performance.now();
    let ticks = 0, run = null;
    g.tick = () => {}; g.render = () => {};
    performance.now = () => began + ticks * 1000 / 60;
    const dice = (s) => { Math.random = () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; };

    // ---- what was drawn, asked for, heard and said, by scene
    const note = (kind, name) => {
        if (!run?.log || (run.entered && g.currentStage !== run.stage)) return;      // the stage after is not his
        const by = run.log[kind][g.scene] ||= {};
        by[name] = (by[name] || 0) + 1;
    };
    const names = new WeakMap(), nameOf = (img) => {
        if (!names.has(img)) {
            for (const [n, i] of [...Map.prototype.entries.call(sprites.images), ...sprites._silhouettes]) if (!names.has(i)) names.set(i, n);
            if (!names.has(img)) names.set(img, null);
        }
        return names.get(img);
    };
    const paint = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = function (img, ...where) {
        if (run?.log && this.canvas === screen) { const n = nameOf(img); if (n) note('drawn', n); }
        return paint.call(this, img, ...where);
    };
    const miss = sprites._miss.bind(sprites);
    sprites._miss = (name) => { note(sprites._files.has(name) ? 'late' : 'unknown', name); miss(name); };
    for (const f of ['sfx', 'sfxAt', 'sfxFrom']) { const own = audio[f].bind(audio); audio[f] = (name, ...rest) => { note('heard', name); return own(name, ...rest); }; }
    window.__said = (s) => note('said', s);      // called by pixelfont.js, which is rewritten on its way in

    // ---- keys
    const KEYS = { left: 'ArrowLeft', right: 'ArrowRight', up: 'ArrowUp', down: 'ArrowDown', jump: 'z', shoot: 'x', special: 'c',
        grenade: 'v', shield: 'b', cycle: 'q', start: 'Enter', pause: 'Escape', aimlock: 'Shift' };
    const held = new Set(), NONE = new Set(), START = new Set(['start']), FIRE = new Set(['shoot']);
    const send = (a, down, repeat = false) => { const k = KEYS[a]; window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { key: k, code: k.length === 1 ? 'Key' + k.toUpperCase() : k, repeat, bubbles: true, cancelable: true })); };
    const hold = (want) => {
        for (const a in KEYS) {
            const w = want.has(a);
            if (w !== held.has(a)) { if (w) held.add(a); else held.delete(a); send(a, w); }
            else if (w && !input.held.has(a)) send(a, true, true);      // the game let go of it, the finger did not
        }
    };

    // ---- who is it?
    const engine = () => g._doomEngine || g._beatEmUp || g._fpsArena || g._turretArena || null;
    const me = () => { const e = engine(); return e ? e.player : g.player; };
    const kind = () => (g._turretArena ? 'turret' : g._fpsArena ? 'fps' : g._beatEmUp ? 'beat' : g._doomEngine ? 'doom' : 'platform');
    const who = () => {
        const e = engine(), o = { slot0: g.players?.[0]?.character ?? null, slot1: g.players?.[1]?.character ?? null, player: g.player?.character ?? null };
        if (e) o.engine = (e.players || [e.player]).map((p) => p.character ?? null).join('+');
        return o;
    };
    // Asked at every tick, not only at the moments somebody thought of.
    const wrong = () => {
        const w = who(), bad = [];
        if (PLAYING.test(g.scene) && w.engine !== undefined && w.engine !== run.hero) bad.push(`the engine's player is ${w.engine}`);
        if (g.scene === 'play' && w.player !== run.hero) bad.push(`the player is ${w.player}`);
        if (w.slot0 && w.slot0 !== run.hero) bad.push(`players[0] is ${w.slot0}`);
        if (w.slot1) bad.push(`players[1] is ${w.slot1}`);
        if (!engine() && g.player && g.players?.[0] && g.player !== g.players[0]) bad.push('player is not players[0]');
        return bad;
    };

    // ---- time
    const draw = () => { try { render(); } catch (e) { run.crash ||= `draw, ${g.scene}: ${e.stack}`; } };
    const step = (want = NONE, n = 1) => {
        for (let i = 0; i < n && !run.crash; i++) {
            hold(want); input.update();
            try { tick(); } catch (e) { run.crash = `tick, ${g.scene}: ${e.stack}`; }
            input.endFrame(); ticks++; run.ticks++;
            if (g.scene !== run.scene) { run.scene = g.scene; run.scenes.push(g.scene); }
            for (const w of wrong()) run.wrong[w] ||= `${run.phase}, ${g.scene}, stage ${g.currentStage}`;
            if (ticks % 2 === 0) draw();
        }
    };
    const shot = (label) => { if (run.shots.some((s) => s.label === label)) return; draw(); run.shots.push({ label, url: screen.toDataURL('image/png') }); };
    const arrived = async (ms = 8000) => {       // everything the lists asked for is here
        for (const real = Date.now(); Date.now() - real < ms && (sprites.busy || sprites._idleQueue.some((j) => !j.later) || (g._stageArt && !g._stageArtReady()));) await nap(5);
    };
    const playing = () => PLAYING.test(g.scene) && g.transition === 0;
    const sign = () => { step(NONE, 45); for (let i = 0; i < 4 && g._namePrompt; i++) { step(START); step(NONE, 4); } };      // SIGN YOUR SCORE
    const until = async (done, max, press = null, every = 30) => {
        for (let i = 0; i < max && !run.crash; i++) {
            if (done()) return true;
            if (g._namePrompt) sign();
            step(press && i % every === every - 1 ? press : NONE);
            if (i % 30 === 0) await nap();
        }
        return done();
    };

    // ---- the menus
    const MODES = { 15: 'training', 17: 'timeTrial', 24: 'bossRush', 27: 'endless' };
    const tap = (a, rest = 4) => { step(new Set([a])); step(NONE, rest); };
    const row = () => g._mainMenuItems()[g.mainMenuIndex];
    const toRow = (action) => { for (let i = 0; i < 40 && row().action !== action; i++) tap('down', 1); if (row().action !== action) throw new Error(`the main menu has no row "${action}"`); };
    const reset = (cleared) => {
        input.releaseAll(); held.clear(); g.transition = 0; g.transitionTarget = null; g._restartRun();
        ach.unlocked.add('clear_game'); Object.assign(ach.stats, { bonziDefeated: true, secretStageDiscovered: cleared });
        g.unlockedStage = 13; g._konamiUnlocked = cleared;
        window.__hero = run.hero;
    };
    const pickHero = async () => {
        await until(() => g.scene === 'title' && g.transition === 0, 400);
        tap('start');
        if (set.pick !== 'menu') return;
        toRow(set.row);
        for (let i = 0; i < 4 && !row().label.toUpperCase().includes(run.hero.toUpperCase()); i++) tap('start');
        run.menuRow = row().label; shot('menu');
    };
    const intoPlay = async () => { for (let i = 0; i < 400 && !playing() && !run.crash; i++) { await arrived(); step(NONE, 9); step(START); } await arrived(); };
    const enter = async (n) => {
        reset(true); dice(n * 7919);
        if (set.pick === 'menu') {
            await pickHero();
            if (MODES[n]) { toRow(MODES[n]); tap('start'); }
            else {
                toRow('stageSelect'); tap('start');
                for (let i = 0; i < 40 && g.stageSelectIndex !== g._stageSelectList().indexOf(n); i++) tap('right', 1);
                tap('start');
            }
        } else if (MODES[n]) g._startStage(n); else g._startFromSelect(n);
        await intoPlay();
        run.stage = n; run.entered = playing() && g.currentStage === n;
        if (!run.entered) run.crash ||= `never reached stage ${n}: scene ${g.scene}, stage ${g.currentStage}`;
    };

    // ---- the bot
    // Hearts are topped up, so that only falls and the planned deaths kill him. And while he only
    // plays, the stage must not end under him: a boss who is there from the start stays on his feet,
    // and so does the last room, the last wave.
    const nurse = () => {
        const p = me(), up = (q, share) => { q.hp = Math.max(q.hp, share); };
        if (p && p.hp > 0 && p.hp < 2) { p.hp = p.maxHp; if ('secondChanceUsed' in p) p.secondChanceUsed = false; }
        if (run.phase !== 'play') return;
        if (p && p.lives < 3) p.lives = 3;
        if (run.kind === 'platform') { const b = g.enemies.activeBoss(); if (b) up(b, b.maxHp * 0.3); }
        if (run.kind === 'fps' && g._fpsArena.segment >= 2) for (const q of g._fpsArena.turrets) if (q.alive) up(q, 2);
        const b = run.kind === 'beat' && g._beatEmUp;
        if (b && b.waveIdx >= b.data.waves.length - 1) for (const q of b.enemies) if (q.alive) up(q, q.maxHp * 0.3);
    };
    const pulse = (t, every, from, len = 2) => { const k = t % every; return k >= from && k < from + len; };
    const BOTS = {
        platform() {
            const m = { best: -1, still: 0, jump: 0 };
            return (t) => {
                const want = new Set(), p = g.player, L = g.level;
                if (!p || p.state === 'die') { m.best = -1; m.still = 0; m.jump = 0; return want; }
                const front = p.x + p.w, feet = p.y + p.h, boss = g.enemies.activeBoss();
                run.far = Math.max(run.far, p.x);
                if (boss && !(run.phase === 'play' && boss.kind === 'HELICOPTER')) return fight(t, p, boss, want);      // from the chopper he runs
                // In a room with nowhere to go he looks for a fight.
                const near = L.width < 45 * T && g.enemies.enemies.filter((e) => e.alive).sort((a, b) => Math.abs(a.x - p.x) - Math.abs(b.x - p.x))[0];
                if (near) return fight(t, p, near, want);
                // Six seconds without a new furthest point is stuck. At the end he starts over.
                if (p.x > m.best + 1) { m.best = p.x; m.still = 0; } else m.still++;
                const atEnd = front > L.width - 3 * T || (run.gate && p.x > run.gate);
                if (atEnd) run.lap ||= run.ticks - run.from;
                if (m.still >= (atEnd ? 60 : 360)) {
                    if (!atEnd) run.stuck.push(`${Math.round(p.x / T)},${Math.round(feet / T)} (${p.state})`);
                    const at = atEnd ? L.data.playerStart : g._findSafeSpawn(Math.min(L.width - 40, m.best + 56), feet - 30, p.w, 22);
                    Object.assign(p, { x: at.x, y: at.y, vx: 0, vy: 0 }); m.still = 0; m.best = p.x;
                }
                const solid = (x, y) => L.isSolid(x, y), tile = (x, y) => L.tileAt(x, y);
                const ground = (x) => { for (let y = feet; y < feet + 7 * T; y += 4) if (solid(x, y) || [2, 3].includes(tile(x, y))) return y - feet; return Infinity; };
                const wall = [3, 10, 19].some((up) => solid(front + 5, feet - up)), pit = ground(front + 9) === Infinity;
                const spikes = [5, 12, 19].some((dx) => L.isHazard(front + dx, feet - 4) || L.isHazard(front + dx, feet + 4) || tile(front + dx, feet - 4) === 4);
                const foe = g.enemies.enemies.some((e) => e.alive && e.x > p.x && e.x - p.x < 26 && Math.abs(e.y + e.h - feet) < 20);
                // Where jumping does not help: a run-up, then the nearest ladder.
                const back = (m.still > 70 && m.still < 105) || (m.still > 230 && m.still < 262);
                let ladder = null;
                if (m.still > 262) for (let dx = -8 * T; dx <= 8 * T && ladder == null; dx += T) for (let up = 4; up < 40; up += 12) if (tile(p.x + dx, feet - up) === 3) { ladder = (Math.floor((p.x + dx) / T) + 0.5) * T; break; }
                if (p.state === 'climb' || p.state === 'ledgehang') { want.add('up'); if (m.still > 330) want.add('right'); if (p.state === 'climb' && m.still % 60 > 52) { want.delete('up'); want.add('jump'); want.add('right'); } }
                else if (ladder != null) { const d = ladder - (p.x + p.w / 2); if (Math.abs(d) < 4) want.add('up'); else want.add(d > 0 ? 'right' : 'left'); }
                else want.add(back ? 'left' : 'right');
                if (m.jump > 0) { m.jump--; if (m.jump > 0) want.add('jump'); }
                else if (p.onGround && !back && (wall || pit || spikes || foe || pulse(t, 97, 60, 1))) { m.jump = 20; want.add('jump'); }
                else if (!p.onGround && p.vy > 0.6 && p.airJumpsLeft > 0 && !held.has('jump') && (wall || ground(p.x + p.w / 2 + 8) === Infinity || spikes)) { m.jump = 18; want.add('jump'); }
                const calm = p.onGround && !wall && !pit && !spikes && m.still < 40;
                if (t % 60 < 54) want.add('shoot');
                if (pulse(t, 170, 20) || pulse(t, 410, 200, 30)) want.add('grenade');           // tapped, then held
                if (pulse(t, 230, 50)) want.add('special');                                     // knife dash, in the air the grapple
                if (calm && pulse(t, 340, 200, 40)) { want.add('down'); if (t % 340 < 222) want.delete('right'); }      // crouches, crawls
                if (calm && pulse(t, 340, 252, 2)) { want.add('down'); want.add('jump'); }      // slides, Bonzi charges
                if (pulse(t, 450, 300, 30)) want.add('shield');
                if (pulse(t, 300, 10)) want.add('cycle');
                if (calm && pulse(t, 260, 120, 14)) { want.add('up'); want.delete('right'); }   // aims up, or hides in a doorway
                return want;
            };
        },
        fps() {
            return (t) => {      // to and fro on the rail, over the pulses of the barrier
                const want = new Set([t % 150 < 75 ? 'left' : 'right', 'shoot']);
                if (pulse(t, 55, 20, 3) || pulse(t, 55, 38, 3)) want.add('jump');
                if (pulse(t, 200, 90)) want.add('grenade');
                if (pulse(t, 260, 130)) want.add('special');
                if (pulse(t, 300, 100, 20)) { want.add('down'); want.delete('shoot'); }
                return want;
            };
        },
        beat() {
            return (t) => {
                const b = g._beatEmUp, p = b.player, want = new Set();
                const e = b.enemies.filter((q) => q.alive).sort((x, y) => Math.abs(x.x - p.x) - Math.abs(y.x - p.x))[0];
                run.far = Math.max(run.far, p.x);
                if (!e) want.add('right');
                else {
                    const dx = e.x + e.w / 2 - p.x - p.w / 2, dy = e.y + e.h - p.y - p.h;
                    if (Math.abs(dx) > (b.meleeMode ? 18 : 90) || t % 40 < 3) want.add(dx > 0 ? 'right' : 'left');     // to him, or at least his way
                    if (Math.abs(dy) > 5) want.add(dy > 0 ? 'down' : 'up');
                }
                if (b.meleeMode ? t % 14 < 4 : t % 50 < 44) want.add('shoot');
                if (pulse(t, 130, 70, 3)) want.add('jump');
                if (pulse(t, 240, 110)) want.add('grenade');
                if (pulse(t, 280, 200, 3)) want.add('special');
                return want;
            };
        },
        turret() {
            return (t) => {
                const a = g._turretArena, p = a.player, want = new Set(), foe = aimAt(a);
                if (foe) { if (Math.abs(foe.x - p.aimX) > 3) want.add(foe.x > p.aimX ? 'right' : 'left'); if (Math.abs(foe.y - p.aimY) > 3) want.add(foe.y > p.aimY ? 'down' : 'up'); }
                if (p.heat < 80 && t % 90 < 70) want.add('shoot');
                if (pulse(t, 260, 150)) want.add('grenade');
                if (pulse(t, 300, 30)) want.add('jump');
                return want;
            };
        },
        doom() {
            const m = { x: 0, y: 0, still: 0 };
            return (t) => {
                const d = g._doomEngine, p = d.player, want = new Set();
                m.still = Math.hypot(p.x - m.x, p.y - m.y) > 0.01 ? 0 : m.still + 1; m.x = p.x; m.y = p.y;
                const foe = d._foesInSight()[0];
                if (foe) {
                    const to = Math.atan2(foe.y - p.y, foe.x - p.x) - p.angle, off = Math.atan2(Math.sin(to), Math.cos(to));
                    if (Math.abs(off) > 0.06) want.add(off > 0 ? 'right' : 'left');
                    if (Math.abs(off) < 0.3) want.add('shoot');
                    if (Math.hypot(foe.x - p.x, foe.y - p.y) > 2.5) want.add('up');
                } else if (m.still > 6) { want.add(t % 200 < 100 ? 'right' : 'left'); if (t % 24 < 2) want.add('jump'); if (m.still > 40) want.add('up'); }
                else want.add('up');
                if (pulse(t, 330, 40)) want.add('cycle');
                if (pulse(t, 170, 20)) want.add('grenade');
                if (pulse(t, 500, 300) || pulse(t, 500, 330)) want.add('shield');      // the map, on and off
                if (pulse(t, 210, 100, 24)) { want.add('aimlock'); want.add('right'); }  // sidesteps
                return want;
            };
        },
    };
    // Aims like a hand on the mouse, keeps his distance and jumps.
    const fight = (t, p, boss, want) => {
        const bx = boss.x + boss.w / 2, dx = bx - p.x - p.w / 2;
        input.hasMouse = input.aimActive = true; input._pointerAimAt = performance.now();
        input.mouseX = bx - g.camera.viewX; input.mouseY = boss.y + boss.h * 0.45 - g.camera.viewY;
        if (Math.abs(dx) < 70) want.add(dx > 0 ? 'left' : 'right'); else if (Math.abs(dx) > 130) want.add(dx > 0 ? 'right' : 'left');
        if (pulse(t, 70, 10, 16)) want.add('jump');
        if (t % 60 < 54) want.add('shoot');
        if (pulse(t, 200, 40) || pulse(t, 420, 120, 30)) want.add('grenade');
        return want;
    };
    // Where the nearest monster, or CRTRON, stands on the screen (depthX and depthY in turret_arena.js).
    const aimAt = (a) => {
        const v = a.voltron;
        if (v && v.hp > 0) return { x: v.x, y: v.y - 60 * v.scale, foe: v };
        const m = a.monsters.filter((q) => q.alive).sort((x, y) => y.t - x.t)[0];
        if (!m) return null;
        return { x: 128 + (24 + m.lane * 208 - 128) * m.t, y: Math.max(40, Math.min(160, 64 + 132 * m.t - m.h * 0.75 * (0.32 + 0.68 * m.t * m.t))), foe: m };
    };
    const play = async (frames, look = []) => {
        const bot = BOTS[run.kind]();
        for (let t = 0; t < frames && !run.crash; t++) {
            if (/^(?:gameOver|title)$/.test(g.scene)) break;
            if (!playing()) { if (g._namePrompt) sign(); step(t % 25 === 24 ? START : NONE); continue; }      // a boss card, the relics of ENDLESS
            nurse(); step(bot(t));
            if (look.length && t >= look[0]) shot(`${Math.round(look.shift() / 60)}s`);
            if (t % 60 === 0) await nap();
        }
        hold(NONE);
    };

    // ---- dying
    const kill = () => {        // a real, last hit
        const p = me(), e = engine();
        if (run.kind === 'platform') {
            Object.assign(p, { secondChanceUsed: true, rageUsedThisStage: true, rageFrames: 0, iFrames: 0, shieldActive: false, shieldCharge: 0, hurtTimer: 0 });
            if (p.state === 'cover') p.state = 'idle';
            p.hurt(99, 1, p.x - 20, p.y);
            return p.state === 'die';
        }
        const lives = p.lives;
        Object.assign(p, { rageFrames: 0, rageUsedThisStage: true, iframes: 0 });
        if (run.kind === 'turret') { p.hp = 1; e._monsterReachedTurret({ lane: 0.5, t: 1 }); } else if (run.kind === 'beat') e._hitPlayer(99); else e._damagePlayer(99);
        return p.lives < lives || p.hp <= 0;
    };
    const death = async () => {
        run.phase = 'death';
        await until(() => run.kind !== 'platform' || g.player.onGround, 200);
        const p = me(), before = { lives: p.lives, ...who() }, had = kill();
        step(NONE, 26); shot('dies'); step(NONE, 110);
        await until(() => playing() && me()?.hp > 0, 300);
        const now = me(), half = g._checkpoint && run.kind === 'platform' ? Math.abs(now.x - g._checkpoint.x) < 24 : null;
        run.death = { had, alive: now?.hp > 0, before, after: { lives: now?.lives, ...who() }, weapon: now?.weapon, atCheckpoint: half };
        return now;
    };
    const gameOver = async () => {
        run.phase = 'last life';
        const p = me(), score = (g.player?.score || 0) + (engine() ? p.score : 0);
        p.lives = 0; kill();
        const over = await until(() => g.scene === 'gameOver' && g.transition === 0, 400);
        step(NONE, 70); if (over) shot('game over');
        run.phase = 'continue';
        const said = g._gameOverOptions?.()[g.gameOverIndex || 0];
        if (g._namePrompt) sign();
        step(START); step(NONE, 3);
        const now = me();
        run.over = { over, said, scene: g.scene, lives: now?.lives, weapon: now?.weapon, score: [score, (g.player?.score || 0) + (engine() ? now.score : 0)], ...who() };
        await until(playing, 600, START); await arrived();
    };

    // ---- the boss: his card, the answer to it, the fight, the last blow
    const cards = async () => {
        if (g.scene !== 'bossIntro') return;
        await until(() => (g._bossIntro?.age || 0) >= 95, 200); shot('boss card');
        await until(() => g._bossIntro?.phase === 'counter' || g.scene !== 'bossIntro', 200, START, 8);
        await until(() => (g._bossIntro?.age || 0) >= 48 || g.scene !== 'bossIntro', 100); if (g.scene === 'bossIntro') shot('answer');
        await until(playing, 200, START, 8);
    };
    // Ten seconds with his own weapon. `hp()` is what is left of the boss, or 0.
    const duel = async (bot, hp, on) => {
        run.phase = 'fight';
        let was = hp(), dealt = 0, t = 0;
        for (; t < 600 && on() && !run.crash; t++) {
            nurse(); step(bot(t));
            const now = Math.max(0, hp()); if (now < was) dealt += was - now; was = now;
            if (t === 200) shot('fight');
            if (t % 60 === 0) await nap();
        }
        run.fight = { dealt: Math.round(dealt * 10) / 10, seconds: Math.round(t / 6) / 10, won: t < 600 };
    };
    const strike = {
        async platform() {
            const data = g.level.data, p = g.player;
            if (g.trainingMode) {        // out by the door
                for (let x = g.level.width - 8; x > 0; x -= T) for (let y = 8; y < g.level.height; y += T) if (g.level.isExit(x, y)) { Object.assign(p, { x: x - p.w / 2, y: y + 8 - p.h, vx: 0, vy: 0 }); return until(() => g.scene === 'title', 200); }
            }
            if (!data.bossTrigger) return;
            if (!g.enemies.activeBoss()) {      // in an arena he may be there already
                g.enemies.enemies.length = 0; g.enemies.bullets.length = 0; g.miniBossSpawned = true; p.hasExitKey = true;
                for (const lift of g.level.liftCars()) { lift.y = lift.bottomY; lift.state = 'bottom'; }     // he rode it down
                const x = data.bossTrigger.x + 6, at = g._findSafeSpawn(x, g._bossFloorY(x + 6) - p.h - 1, p.w, p.h);
                Object.assign(p, { x: at.x, y: at.y, vx: 0, vy: 0 });
                await until(() => g.scene === 'bossIntro' || g.enemies.activeBoss(), 60);
                await cards();
                await until(() => g.enemies.activeBoss() || !playing(), 120);
            }
            await duel(BOTS.platform(), () => g.enemies.activeBoss()?.hp ?? 0, () => g.scene === 'play' && g.enemies.activeBoss());
            for (let i = 0; i < 1500 && g.scene === 'play' && !run.crash; i++) {      // one after the other in a boss rush
                const b = g.enemies.activeBoss();
                if (b && i % 30 === 0) { b._guardActive = false; b.hp = Math.min(b.hp, 1); b.hurt(9999, 1, {}); }
                nurse(); step(NONE); if (i % 60 === 0) await nap();
            }
        },
        // The game's own shots, fired from every place along the rail, at whoever has one hit left.
        async fps() {
            const a = g._fpsArena;
            for (let i = 0; i < 4000 && a.phase !== 'clear' && playing() && !run.crash; i++) {
                if (a.phase === 'boss' && !run.fight) {
                    for (const s of a.shields) if (s.alive) s.hp = 0.1;      // without the orbs, so that it is about the boss
                    await duel(BOTS.fps(), () => a.core?.hp ?? 0, () => a.phase === 'boss');
                    continue;
                }
                nurse();
                if (i % 12 === 0 && a.phase !== 'bossEntry') {
                    const p = a.player, x = p.x;
                    for (const q of [...a.turrets, ...a.grunts, ...a.shields, a.core]) if (q?.alive) q.hp = Math.min(q.hp, 0.5);
                    for (let at = 0; at <= 244; at += 4) { p.x = at; p.facing = 0; a._fire(p); }
                    p.x = x;
                }
                step(NONE); if (i % 60 === 0) await nap();
            }
        },
        async beat() {
            const a = g._beatEmUp;
            const shoot = (e) => { e.hp = 0.5; a._fire(a.player); Object.assign(a.bullets.at(-1), { x: e.x + e.w / 2, y: e.y + e.h / 2, vx: 0.01, vy: 0 }); };
            for (let i = 0; i < 9000 && a.phase !== 'clear' && playing() && !run.crash; i++) {
                const boss = a.enemies.find((e) => e.alive && e.isBoss);
                if (boss && !run.fight) {
                    for (const e of a.enemies) if (e.alive && e !== boss) shoot(e);
                    await duel(BOTS.beat(), () => boss.hp, () => boss.alive);
                }
                nurse();
                if (i % 20 === 0) for (const e of a.enemies) if (e.alive && e.x > a.scroll - 10 && e.x < a.scroll + 250) shoot(e);
                step(new Set(['right'])); if (i % 60 === 0) await nap();
            }
        },
        async turret() {
            const a = g._turretArena;
            for (let i = 0; i < 9000 && a.phase !== 'clear' && playing() && !run.crash; i++) {
                if (a.voltron && a.voltron.introT <= 0 && !run.fight) await duel(BOTS.turret(), () => a.voltron?.hp ?? 0, () => a.voltron?.hp > 0);
                nurse();
                const at = aimAt(a), p = a.player;
                if (at && i % 3 === 0 && !(a.voltron?.introT > 0)) { Object.assign(p, { heat: 0, overheated: false, aimX: at.x, aimY: at.y }); at.foe.hp = Math.min(at.foe.hp, 0.5); a._fire(p); }
                step(NONE); if (i % 60 === 0) await nap();
            }
        },
        async doom() {
            const d = g._doomEngine, p = d.player, boss = d.entities.find((e) => e.kind === 'boss');
            for (const e of d.entities) if (e.kind === 'clone') e.alive = false;
            const spot = [2.5, 3, 2, 3.5, 1.5, 4].flatMap((r) => Array.from({ length: 16 }, (_, i) => ({ x: boss.x + r * Math.cos(i * Math.PI / 8), y: boss.y + r * Math.sin(i * Math.PI / 8) })))
                .find((s) => [-0.3, 0.3].every((o) => !d._solidAt(s.x + o, s.y) && !d._solidAt(s.x, s.y + o)) && d._hasLOS(s.x, s.y, boss.x, boss.y));
            Object.assign(p, { x: spot.x, y: spot.y, angle: Math.atan2(boss.y - spot.y, boss.x - spot.x), iframes: 60 });
            d._introT = 0;
            await until(() => g.scene === 'bossIntro', 90);
            await cards();
            await duel(BOTS.doom(), () => (boss.alive ? boss.hp ?? 0 : 0), () => boss.alive && playing());
            for (let i = 0; i < 300 && boss.alive && !run.crash; i++) { boss.hp = Math.min(boss.hp, 0.5); d.bullets.push({ x: boss.x, y: boss.y, vx: 0, vy: 0, life: 3, dmg: 1 }); nurse(); step(NONE); }
            step(NONE, 150);
            if (d._exitTilePos) Object.assign(p, d._exitTilePos);
            await until(() => g.scene === 'stageClear', 400);
        },
    };

    // ---- a stage from its first tick to the first seconds of the next one
    const CALLED = { bonziDefeat: 'story', relicPick: 'relics', stageCard: 'card', gameComplete: 'ending', epilogue: 'epilogue' };
    const whole = async ({ dies, over, look = [] }) => {
        const n = run.stage = g.currentStage;
        Object.assign(run, { kind: kind(), phase: 'play', from: run.ticks, far: 0, lap: 0, fight: null, start: who(), entered: true });
        const trigger = run.kind === 'platform' && g.level.data.bossTrigger, wide = run.kind === 'platform' ? g.level.width : g._beatEmUp?.data.stageWidth || 0;
        run.gate = trigger && trigger.x > 20 * T ? trigger.x : 0;
        if (run.gate) trigger.x = 1e9;       // the boss waits his turn, the small ones do not
        await play(set.seconds * 60, look);
        run.reach = wide ? Math.round(run.far / wide * 100) : null;
        run.played = { deaths: g.totalDeaths, kills: me()?.kills, score: me()?.score };
        run.nan = Object.entries({ ...me(), ...(me()?.dmgDealt || {}) }).filter(([, v]) => typeof v === 'number' && Number.isNaN(v)).map(([k]) => k);
        if (dies && playing() && !g.trainingMode) { await death(); if (over) await gameOver(); }
        if (run.gate && g.level?.data.bossTrigger) g.level.data.bossTrigger.x = run.gate;
        if (playing()) { run.phase = 'boss'; await strike[run.kind](); }
        // What comes after the last blow.
        run.phase = 'won'; run.won = { scene: g.scene, score: g.player?.score, lives: g.player?.lives, cleared: g.runStats.stagesCleared.size, relics: [...(g.runRelics || [])], ...who() };
        let seen = null, blown = null;
        for (let i = 0; i < 5000 && !run.crash && n !== 27; i++) {
            const e = engine();
            if (g._namePrompt) { shot('initials'); sign(); }
            if (g.scene !== seen) { seen = g.scene; if (CALLED[seen]) { step(NONE, seen === 'gameComplete' ? 260 : 50); shot(CALLED[seen]); } }
            if ((playing() && g.currentStage !== n) || g.scene === 'title') break;
            if (seen === 'relicPick' && i % 40 === 30) step(new Set(['right']));
            if (seen === 'stageClear' && g.storyTimer < 205) { step(NONE); if (i % 30 === 0) await nap(); continue; }
            if (seen === 'stageClear' || (e?.phase === 'clear' && e.clearT > 80 && e !== blown)) { shot('clear'); blown = e; }
            step(i % 40 === 39 ? START : i % 40 === 19 ? FIRE : NONE);
            if (i % 30 === 0) { await nap(); if (seen === 'stageIntro') await arrived(); }
        }
        if (playing() && g.currentStage !== n) { await arrived(); step(NONE, 40); shot('next stage'); }
        run.next = { stage: g.currentStage, scene: g.scene, ...who() };
    };
    const begin = (hero) => { run = { hero, stage: 0, ticks: 0, phase: 'start', scene: null, scenes: [], wrong: {}, shots: [], stuck: [], log: { drawn: {}, late: {}, unknown: {}, heard: {}, said: {} } }; };
    const guarded = async (act) => {
        try { await act(); } catch (e) { run.crash ||= `the test, ${run.phase}, ${g.scene}: ${e.stack}`; }
        hold(NONE);
        const done = run; run = null;
        return done;
    };

    window.sweep = (hero, n) => { begin(hero); return guarded(async () => { await enter(n); if (run.entered) await whole({ dies: true, over: true, look: [240, 780] }); }); };

    // One run as somebody plays it who has finished the game once and beaten Bonzi, but never found
    // the secret stage: START GAME, the story, every stage in its order, one death at a checkpoint,
    // GAME OVER once in every kind of stage, the relics, the ending, the epilogue, the credits.
    window.campaign = (hero) => {
        begin(hero);
        return guarded(async () => {
            reset(false); dice(1997); run.trail = [];
            await pickHero(); toRow('start'); tap('start');
            await until(() => g.scene === 'story' && g.transition === 0, 200);
            for (let page = 1; page < 12 && g.scene === 'story'; page++) {
                const at = g.storyPage;
                step(NONE, 40); shot(`story ${page}`);
                for (let i = 0; i < 3 && g.scene === 'story' && g.storyPage === at; i++) tap('start');
            }
            await intoPlay();
            const OVER = [2, 25, 23, 6, 7];
            while (playing() && run.trail.length < 20 && !run.crash) {
                const n = g.currentStage, shots = run.shots.splice(0), dies = OVER.includes(n) || n === 5;
                if (n === 1) g.player.godMode = true;      // no damage in stage 1 opens the RECYCLE BIN
                await whole({ dies, over: OVER.includes(n), look: [150] });
                run.trail.push({ stage: n, kind: run.kind, start: run.start, death: dies ? run.death : null, over: OVER.includes(n) ? run.over : null, fight: run.fight, next: run.next, won: run.won });
                run.shots = [...shots, ...run.shots.map((s) => ({ ...s, label: `${n} ${s.label}` }))];
            }
        });
    };
}

// ================================================================ outside
const browser = await chromium.launch({ args: ['--disable-audio-output'] });
async function one(hero, stage) {
    const context = await browser.newContext({ viewport: { width: 1024, height: 768 } }), page = await context.newPage();
    const errors = [], http = [], warnings = [], posts = [], began = Date.now();
    page.on('pageerror', (e) => errors.push((e.stack || e.message).split('\n').slice(0, 2).join(' ')));
    page.on('console', (m) => {
        if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console: ' + m.text().slice(0, 300));
        if (m.type() === 'warning' && !/AudioContext|willReadFrequently|autoplay/i.test(m.text())) warnings.push(m.text().slice(0, 200));
    });
    page.on('response', (r) => { if (r.status() >= 400) http.push(`${r.status()} ${new URL(r.url()).pathname}`); });
    await page.route('**/api/**', (route) => { if (route.request().method() === 'POST') posts.push(route.request().postDataJSON()); return route.fulfill({ json: { ok: true, verified: true, rank: 1, total: 1, entries: [] } }); });
    await page.route('**/src/pixelfont.js', async (route) => {
        const r = await route.fetch(), note = "\n if (globalThis.__said && ctx.canvas.id === 'screen') globalThis.__said(String(s).toUpperCase());";
        await route.fulfill({ response: r, body: (await r.text()).replace(/(export function drawText(?:Outlined)?\([^{]*\{)/g, `$1${note}`) });
    });
    let run;
    try {
        await page.goto(url.href, { waitUntil: 'commit' });
        await page.waitForFunction(() => window.__game?.assetsReady && window.__game.scene === 'title', null, { timeout: 60000 });
        await page.evaluate(install, set);
        run = await page.evaluate(([h, n]) => (n ? window.sweep(h, n) : window.campaign(h)), [hero, stage]);
    } catch (e) { run = { hero, stage, crash: `the page: ${e.message.slice(0, 400)}`, scenes: [], wrong: {}, shots: [], stuck: [], log: { drawn: {}, late: {}, unknown: {}, heard: {}, said: {} } }; }
    await context.close();
    return Object.assign(run, { errors: [...new Set(errors)], http: [...new Set(http)], warnings: [...new Set(warnings)], posts, ms: Date.now() - began });
}

const results = {}, todo = stages.flatMap((n) => heroes.map((h) => [h, n]));
const brief = (f) => (f ? `, ${f.dealt} on the boss in ${f.seconds} s${f.won ? ', beaten' : ''}` : '');
await Promise.all(Array.from({ length: jobs }, async () => {
    while (todo.length) {
        const [hero, n] = todo.shift(), run = await one(hero, n), took = `[${(run.ms / 1000).toFixed(0)}s]${run.crash ? `\n   CRASH ${run.crash.split('\n').slice(0, 3).join(' ')}` : ''}`;
        (results[n] ||= {})[hero] = run;
        const as = (w) => w?.engine || w?.player;
        if (n) {
            console.log(`${String(n).padStart(2)} ${hero.padEnd(6)} ${(run.kind || '-').padEnd(8)}${run.reach ? ` reached ${run.reach}%${run.lap ? ` in ${(run.lap / 60).toFixed(1)} s` : ''},` : ''}${run.stuck.length ? ` STUCK at ${run.stuck.join(' ')},` : ''}`
                + `${run.played ? ` ${run.played.kills ?? '-'} kills, ${run.played.deaths} falls` : ''}${run.death ? `, back as ${as(run.death.after)}` : ''}${run.over ? `, continues as ${as(run.over)}` : ''}${brief(run.fight)}${run.next ? `, then ${run.next.scene} ${run.next.stage}` : ''}  ${took}`);
        } else {
            for (const s of run.trail || []) console.log(`${hero.padEnd(6)} ${String(s.stage).padStart(2)} ${s.kind.padEnd(8)} as ${as(s.start)}${s.death ? `, back as ${as(s.death.after)}${s.death.atCheckpoint ? ' at the checkpoint' : ''}` : ''}${s.over ? `, ${s.over.said} as ${as(s.over)}, score ${s.over.score.join(' -> ')}` : ''}${brief(s.fight)}; score ${s.won.score}, lives ${s.won.lives}, ${s.won.cleared} cleared, ${s.won.relics.length} relics, then ${s.next.scene} ${s.next.stage}`);
            console.log(`${hero}: ${[...new Set(run.scenes)].join(' ')}  ${took}`);
        }
    }
}));

// ---- the verdict
const PLAY = /Play$|^play$/, MADE = /__|@|\+|::/;      // MADE: joined, shrunk or tinted while the game runs, no files
const all = (run, kind, wanted = () => true) => { const o = new Set(); for (const [s, by] of Object.entries(run.log[kind])) if (wanted(s)) for (const n of Object.keys(by)) o.add(n); return [...o]; };
const inPlay = (s) => PLAY.test(s), between = (s) => !PLAY.test(s);
// Here a picture may arrive while it is shown, and on a busy computer it does. Everywhere
// else the loading screen has waited for it.
const AS_THEY_COME = /^(?:title|mainMenu|stageSelect|story|stageIntro|stageCard|epilogue|gameComplete|credits|postGame|bonziDefeat)$/;
const list = (a, n = 6) => a.slice(0, n).join(', ') + (a.length > n ? ` and ${a.length - n} more` : '');
// What shows Clippy or sounds like him, though its name may not say so.
const HIS_OWN = /bonzi|banana|popup|scream_ring|tear_|gaze/i, CLIPPY = /clippy|^doom_(?:face|weapon)_|^r729_turret_gun(?:$|::)|^(?:idle|run_\d)$/, HIS_VOICE = /^(?:hurt|jump|playerHit|rageRoar|rageEnd|bodyFall|clippyTagIn)$/;
const usual = new Set(stages.flatMap((n) => (results[n].clippy ? all(results[n].clippy, 'unknown') : [])));
const fails = [], notes = [];
for (const n of stages) for (const hero of heroes) {
    const run = results[n][hero], c = results[n].clippy, called = n ? `${n} ${hero}` : `run ${hero}`;
    const say = (what, detail = '', to = fails) => to.push(`${called}: ${what}${detail ? ` — ${detail}` : ''}`);
    if (run.crash) say('crash', run.crash.split('\n').slice(0, 2).join(' '));
    if (run.errors.length) say('errors', list(run.errors, 2));
    if (run.http.length) say('files not found', list(run.http));
    for (const [what, when] of Object.entries(run.wrong)) say(what, when);
    if (run.nan?.length) say('not a number', run.nan.join());
    if (run.death && !(run.death.had && run.death.alive)) say('the death went wrong', JSON.stringify(run.death));
    if (run.over && !(run.over.over && PLAY.test(run.over.scene))) say('CONTINUE went wrong', JSON.stringify(run.over));
    if (!n) {
        const { validateRun } = await import('../../api/_validate.js');
        const order = (run.trail || []).map((s) => s.stage).join(), post = run.posts.find((p) => p?.mode === 'any');
        if (!/^1,14,2,3,25,4,23,5,6,7,8,9,10,11,12,13(?:,16)?$/.test(order)) say('not every stage in its order', order);
        for (const s of ['story', 'stageIntro', 'ready', 'stageClear', 'relicPick', 'stageCard', 'bossIntro', 'gameOver', 'gameComplete', 'epilogue', 'credits', 'title']) if (!run.scenes.includes(s)) say('a scene never came', s);
        const verdict = post ? validateRun({ ...post, checkpoints: post.checkpoints.slice(0, 64) }) : {};
        if (!verdict.verified) say('the run is not accepted by the board', post ? verdict.reason : `posted: ${run.posts.map((p) => p?.mode).join() || 'nothing'}`);
    }
    if (hero !== 'bonzi') continue;
    const unknown = all(run, 'unknown').filter((x) => !usual.has(x) && !MADE.test(x)), about = unknown.filter((x) => HIS_OWN.test(x) || CLIPPY.test(x));
    if (about.length) say('asks for pictures that do not exist', list(about));
    if (c && unknown.length > about.length) say('asked for by chance, and need not be there', list(unknown.filter((x) => !about.includes(x))), notes);
    const late = all(run, 'late', (at) => !AS_THEY_COME.test(at)).filter((x) => !MADE.test(x) && !(c && all(c, 'late').includes(x))), own = late.filter((x) => HIS_OWN.test(x));
    if (own.length) say('pictures of his that the stage does not load', `${own.length}: ${list(own, 4)}`);
    if (late.length > own.length) say('and others, asked for instead', list(late.filter((x) => !own.includes(x)), 8));
    const slow = all(run, 'late', (at) => AS_THEY_COME.test(at) && at !== 'stageSelect').filter((x) => HIS_OWN.test(x));
    if (slow.length) say('came while they were shown', list(slow), notes);
    const drawn = all(run, 'drawn', inPlay).filter((x) => CLIPPY.test(x));
    if (drawn.length) say("Clippy's pictures while Bonzi plays", `${drawn.length}: ${list(drawn, 4)}`);
    const voice = all(run, 'heard', inPlay).filter((x) => HIS_VOICE.test(x) && !(x === 'bodyFall' && (run.log.heard.play?.[x] || run.log.heard.doomPlay?.[x])));      // there it is a boss who falls
    if (voice.length) say("Clippy's voice while Bonzi plays", voice.join(', '));
    if (c && run.stuck.length > c.stuck.length) say('stuck where Clippy is not', run.stuck.join(' '));
    if (c?.fight && run.fight) { const rate = (f) => f.dealt / Math.max(0.5, f.seconds); if (rate(run.fight) < rate(c.fight) * 0.5) say('hardly hurts the boss', `${rate(run.fight).toFixed(1)} a second, Clippy ${rate(c.fight).toFixed(1)}`); }
    if (c?.next && run.next && `${run.next.scene} ${run.next.stage}` !== `${c.next.scene} ${c.next.stage}`) say('goes on somewhere else', `${run.next.scene} ${run.next.stage}, Clippy ${c.next.scene} ${c.next.stage}`);
    const words = Object.entries(run.log.said).filter(([s]) => !/^(?:title|mainMenu)$/.test(s)).flatMap(([s, by]) => Object.keys(by).filter((t) => /CLIPPY|PAPERCLIP/.test(t)).filter((t, _, a) => !a.some((o) => o !== t && o.startsWith(t))).map((t) => `${s}: ${t}`));
    if (words.length) say('texts that name Clippy', words.join(' / '), notes);
    const shown = all(run, 'drawn', between).filter((x) => /clippy/.test(x));
    if (shown.length) say("Clippy's pictures between the stages", list(shown, 8), notes);
}
const fresh = fails.filter((f) => !known.has(f));
console.log(`\n${fresh.length ? fresh.map((f) => `FAIL ${f}`).join('\n') : 'PASS'}\n${notes.map((f) => `note ${f}`).join('\n')}`);
if (known.size) console.log(`${fails.length - fresh.length} known ones, and ${[...known].filter((k) => !fails.includes(k)).length} that are gone`);

// ---- a sheet of pictures per stage with a row for each hero; for a run, a page for each
if (out) {
const page = await browser.newPage(), ORDER = ['menu', '4s', '13s', 'dies', 'game over', 'boss card', 'answer', 'fight', 'clear', 'initials', 'story', 'relics', 'card', 'ending', 'epilogue', 'next stage'];
const sheet = async (file, cells, columns) => {
    const png = await page.evaluate(async ([cells, columns]) => {
        const W = 260, H = 236, c = document.createElement('canvas'), x = c.getContext('2d');
        c.width = columns * W; c.height = (Math.max(...cells.map((s) => s.y)) + 1) * H;
        x.fillStyle = '#222'; x.fillRect(0, 0, c.width, c.height); x.font = '10px monospace';
        for (const s of cells) { const img = new Image(); img.src = s.url; await img.decode(); x.drawImage(img, s.x * W, s.y * H + 12); x.fillStyle = '#fff'; x.fillText(s.label, s.x * W + 2, s.y * H + 9); }
        return c.toDataURL('image/png');
    }, [cells, columns]);
    await writeFile(join(out, file), Buffer.from(png.split(',')[1], 'base64'));
};
for (const n of stages) {
    if (!n) { for (const h of heroes) { const s = results[0][h].shots; if (s.length) await sheet(`run-${h}.png`, s.map((q, i) => ({ ...q, x: i % 8, y: i / 8 | 0 })), 8); } continue; }
    const labels = ORDER.filter((l) => heroes.some((h) => results[n][h].shots.some((s) => s.label === l)));
    const cells = heroes.flatMap((h, y) => results[n][h].shots.map((s) => ({ url: s.url, label: `${h}  ${s.label}`, x: labels.indexOf(s.label), y })));
    if (cells.length) await sheet(`stage-${String(n).padStart(2, '0')}.png`, cells, labels.length);
}
for (const n of stages) for (const h of heroes) results[n][h].shots = results[n][h].shots.map((s) => s.label);
await writeFile(join(out, 'report.json'), JSON.stringify({ set, results, fails, notes }, null, 1));
await writeFile(join(out, 'fails.txt'), fails.join('\n') + '\n');
console.log(`\n${out}: pictures, report.json, fails.txt`);
}
await browser.close();
process.exit(fresh.length ? 1 : 0);
