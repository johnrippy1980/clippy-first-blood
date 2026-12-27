// R732: enemies, bosses, crates and the scenery of the platform stages sound like what they are.
//
// They used to share a handful of sounds. A hit was one thud, whether it struck paper, steel, a
// man or a crystal; every death was one blast, and so was a broken crate; a cabinet about to ram
// him and a mine laid at his feet were menu clicks; and most of the rest was silent: the folder's
// shot, the bombs of the helicopter, a ledge giving way, the electric arcs. All of it came from
// the middle of the head, as loud from off screen as from next to him.
//
// The real game loop runs, only the clock is held. Every request to the mixer is written down
// with its tick, how loud it is and from which side.
// @probe-timeout 60000
import { chromium } from 'playwright';

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const fails = [];
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`);
    if (!ok) fails.push(name);
};
await page.route('**/api/runs**', (route) => route.fulfill({ json: { ok: true, verified: true, entries: [] } }));
await page.goto('http://localhost:8765/', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__game?.scene === 'title', null, { timeout: 40000 });
await page.locator('#screen').click();

const r = await page.evaluate(async () => {
    const { audio } = await import('/src/audio.js');
    const { HOW, INSTEAD } = await import('/src/recorded.js');
    const { input } = await import('/src/input.js');
    const { STAGES } = await import('/src/constants.js');
    const { BossLair, BOSS_LAIRS } = await import('/src/boss_lair.js');
    const g = window.__game, T = 16, out = {};
    window.requestAnimationFrame = () => 0;
    while (!audio._banks.has('platform')) await new Promise((ok) => { setTimeout(ok, 60); });     // the title fetches this one
    await audio.everything('common', 'platform', 'gorilla');
    const packages = []; audio.prepare = (...banks) => { packages.push(banks.join()); };       // and it all stays unpacked: time stands still here

    // ---- what is asked for ----
    let now = 0, inside = false, his = false;        // his: asked for by Clippy himself
    const log = [], everything = new Set(), at = audio.sfxAt.bind(audio), plain = audio.sfx.bind(audio);
    const note = (name, gain, pan, arg) => { if (gain < 0.02) return; everything.add(name); log.push({ name, gain, pan, arg, his, t: now }); };
    audio.sfxAt = (name, gain = 1, pan = 0, ...more) => { note(name, gain, pan, more[0]); inside = true; try { at(name, gain, pan, ...more); } finally { inside = false; } };
    audio.sfx = (name, arg) => { if (!inside) note(name, 1, 0, arg); return plain(name, arg); };
    const take = () => log.splice(0);
    const names = (l = take()) => [...new Set(l.map((s) => s.name))].join(' ');
    const count = (l, name) => l.filter((s) => s.name === name).length;
    const first = (l, name) => l.find((s) => s.name === name);

    // ---- the game ----
    const tick = (n = 1, keys = [], each = null) => {
        for (const k of keys) { input.held.add(k); input.pressed.add(k); }
        for (let i = 0; i < n; i++) {
            if (!each?.hurts) g.player.iFrames = 60;
            g.tick(); now++;
            input.pressed.clear(); input.released.clear();
            each?.(i);
        }
        for (const k of keys) input.held.delete(k);
        return take();
    };
    const stage = (n) => {
        g._startStage(n); g.transition = 0; g.transitionTarget = null; g.scene = 'play'; g.miniBossSpawned = true;
        g.enemies.enemies.length = 0; g.enemies.bullets.length = 0; g.pickups.clear();
        g.player.rageUsedThisStage = true; g.slowMoFrames = 0;
        return g.player;
    };
    const put = (x, y) => { Object.assign(g.player, { x, y: y - g.player.h, vx: 0, vy: 0 }); g.camera.snapTo(x, y); audio.look(g.camera.viewX); take(); };
    const FLOOR = 12 * T, X = 400;
    // An empty, level hall in the clothes of stage n, and Clippy in the middle of it.
    const hall = (n = 1) => {
        const p = stage(n), L = g.level;
        L.tiles.forEach((row, y) => row.fill(y >= 12 ? 1 : 0));
        L._arcCols = []; L.data.bossTrigger = null; g.enemies.bossEscapes = false;
        g._ambientProps.props.length = 0; g.parallax.setOwlRoosts([]);
        p.x = X; p.y = FLOOR - p.h; p.vx = p.vy = 0; p.facing = 1; p.onGround = true;
        g.camera.snapTo(p.x, p.y); tick(2);
        return p;
    };
    const foe = (type, dx, up = 0) => { const e = g.enemies.spawn(X + dx, FLOOR - up, type); e.activated = true; e._grace = 0; return e; };
    const boss = (kind, dx = 90, up = kind === 'ALGORITHM' ? 60 : 0) => { const b = g.enemies.spawnBoss(X + dx, FLOOR - up, kind); b.attackTimer = 1e6; return b; };
    const tough = (e) => { e.hp = e.maxHp = 1e6; return e; };
    const wield = (weapon) => Object.assign(g.player, { weapon, weaponInventory: [weapon], weaponTimer: -1, weaponLevel: 1, fireCooldown: 0 });

    // ---- 1. what they are made of ----
    out.made = {};
    for (const kind of ['folder', 'dive_bomber', 'stapler', 'cabinet', 'shielder', 'holepunch', 'summoner', 'turret', 'mortar', 'sapper',
        'COPIER_3000', 'SHREDDER', 'CTRL_ALT_DEL', 'CLIPPY_2', 'HELICOPTER', 'ALGORITHM', 'SPINDLER', 'BALLMER', 'GATES', 'JOBS', 'BONZI']) {
        hall(); const e = /[A-Z]/.test(kind) ? boss(kind) : foe(kind, 60);
        take(); e.hurt(0.01); const hit = names(); e.timer += 10; e.hurt(1e9);
        out.made[kind] = `${hit} / ${names()}`;
    }
    hall(); packages.length = 0; boss('COPIER_3000'); boss('BONZI'); out.packages = packages.join(' ');
    hall(); g.enemies.bossEscapes = true; const runner = boss('BALLMER'); take(); runner.hurt(1e9); out.beaten = names(); out.runs = tick(14).map((s) => s.name);

    // ---- 2. the weapons on them ----
    const shoot = (weapon, target, n, each) => { wield(weapon); const hp = target.hp, l = tick(n, ['shoot'], each); return { l, hurt: hp - target.hp }; };
    const still = (type, dx) => { const e = tough(foe(type, dx)); e.owlPause = 1e6; return e; };
    hall(); let s = shoot('FLAME', still('mortar', 36), 90); out.flame = { hits: count(s.l, 'bossHit'), burns: count(s.l, 'fireLoop'), hurt: s.hurt };
    hall(); let e = still('mortar', 24); s = shoot('CHAINSAW', e, 90, () => g.render()); out.saw = { hits: count(s.l, 'bossHit'), hurt: s.hurt };
    tick(20, [], () => g.render()); s = shoot('MG', e, 60, () => g.render()); out.afterSaw = [count(s.l, 'bossHit')];
    hall(); e = tough(boss('COPIER_3000', 40)); e._movement = 'static'; s = shoot('CHAINSAW', e, 60, () => g.render()); out.saw.boss = count(s.l, 'bossHit');
    tick(20, [], () => g.render()); s = shoot('MG', e, 60, () => g.render()); out.afterSaw.push(count(s.l, 'bossHit'));
    hall(); e = tough(boss('GATES', 40)); e._movement = 'static'; s = shoot('FLAME', e, 200); out.flame.man = [count(s.l, 'hit'), count(s.l, 'painHuman')];
    hall(); const man = tough(boss('BALLMER')); man._movement = 'static'; s = shoot('MG', man, 300);
    out.gun = { hits: count(s.l, 'hit'), cries: s.l.filter((x) => x.name === 'painHuman').map((x) => x.t) };
    hall(); s = shoot('SHOTGUN', still('mortar', 40), 12); out.pellets = { hits: count(s.l, 'bossHit'), hurt: s.hurt };

    // ---- 3. what does nothing, and the knife ----
    hall(); e = tough(foe('shielder', 70)); s = shoot('MG', e, 60); out.plate = { rings: count(s.l, 'ricochet'), hits: count(s.l, 'bossHit'), hurt: s.hurt };
    s = shoot('FLAME', e, 30); out.plateFire = count(s.l, 'ricochet');
    hall(); e = foe('shielder', 70); out.drops = count(tick(600), 'shieldDrop');
    hall(); const mini = tough(boss('SHREDDER')); mini.isMini = true; mini._movement = 'static'; mini._guardCycle = 130;
    s = shoot('MG', mini, 55); const up = first(s.l, 'gateData')?.t, rings = s.l.filter((x) => x.name === 'ricochet').map((x) => x.t - up);
    out.guard = { up: count(s.l, 'gateData'), rings };
    hall(); e = tough(foe('cabinet', 34)); e.owlPause = 1e6; e._stunTimer = 200; out.knife = names(tick(14, ['special']));
    hall(); e = foe('holepunch', 60, 60); e._aimX = X; e._aimY = FLOOR; e.subTimer = 1; tick(1); const Shot = g.enemies.bullets[0].constructor;
    const throwAt = (x, y, vx, vy = 0, more = {}) => { const b = Object.assign(new Shot(x, y, vx, vy), { _art: 'round' }, more); g.enemies.bullets.push(b); return b; };
    hall(); throwAt(X + 36, FLOOR - 12, -2); out.parry = names(tick(10, ['special']).filter((x) => /parry|hurt|whizz/.test(x.name)));

    // ---- 4. what they do ----
    const does = (type, dx, up2, n, set = {}, each = null) => { hall(); const f = Object.assign(foe(type, dx, up2), set); take(); return { f, l: tick(n, [], each) }; };
    let d = does('folder', 100, 40, 130); out.folder = [count(d.l, 'folderShoot'), g.enemies.bullets.length];
    d = does('stapler', 110, 0, 130); out.stapler = d.l.filter((x) => x.name === 'staplerHop').map((x) => x.gain);
    d = does('holepunch', 90, 60, 170); out.holepunch = count(d.l, 'shoot');
    d = does('turret', 90, 0, 210); out.turret = [count(d.l, 'enemyShoot'), count(d.l, 'turretOverheat'), count(d.l, 'shoot')];
    d = does('mortar', 90, 0, 160, { timer: 149 }); out.mortar = d.l.filter((x) => /mortarLaunch|explosion|shoot/.test(x.name)).map((x) => x.name).join(' ');
    d = does('summoner', 90, 20, 60, { timer: 200 }, () => { if (g.enemies.enemies.length === 2 && !out.child) out.child = now; }); out.summon = [names(d.l), out.child - first(d.l, 'summonCast')?.t];
    d = does('dive_bomber', 70, 120, 200, {}, () => { const j = g.enemies.enemies[0]; if (j?._dived && !out.dive) out.dive = now; }); out.jet = [d.l.filter((x) => /jet|Charge|explo/.test(x.name)).map((x) => x.name).join(' '), out.dive - first(d.l, 'jetDive')?.t];
    d = does('sapper', 90, 0, 60, { timer: 139 }); out.mine = [names(d.l), first(d.l, 'hudLowAmmo')?.t - first(d.l, 'mineDrop')?.t];
    d.f.hp = d.f.maxHp / 2; g.enemies.bullets.length = 0; out.panic = names(tick(3));
    // It winds up, runs past him and into a wall.
    hall(); for (let y = 6; y < 12; y++) g.level.tiles[y][(X >> 4) - 2] = 1;
    e = foe('cabinet', 80); let ram = tick(90); out.ram = { order: names(ram), runs: first(ram, 'stepMetal')?.t - first(ram, 'cabinetWindup')?.t, steps: count(ram, 'stepMetal'), slams: count(ram, 'cabinetSlam') };
    // Four mines side by side: one is stepped on, the others follow it.
    hall(); for (let i = 0; i < 4; i++) throwAt(X + 6 + i * 12, FLOOR - 2, 0, 0, { _art: undefined, _mine: true, _mineArm: 0, _mineSettled: true, _mineTrigger: 18, _mineChainR: 28, life: 600 });
    d = tick(30); out.chain = d.filter((x) => /explosion|mineChainPop/.test(x.name)).map((x) => [x.name, x.t - d[0].t, x.arg ?? '-'].join(':'));

    // ---- 5. where shots end ----
    out.lands = {};
    for (const [what, more] of Object.entries({ missile: { _art: 'missile' }, vial: { _spindlerShot: 'vial' }, banana: { _bonziShot: 'banana' }, round: {}, paper: { _art: 'paper' }, shard: { _art: 'shard' }, ink: { _art: 'ink' } })) {
        hall(); throwAt(X + 60, FLOOR - 8, 0, 3, more); out.lands[what] = tick(8).filter((x) => !/Hum/.test(x.name)).map((x) => `${x.name} ${x.gain.toFixed(1)}`).join(', ') || '-';
    }
    hall(); for (let i = 0; i < 40; i++) throwAt(X + 30 + i, FLOOR - 4 - i * 2, 0, 2); out.hail = count(tick(60), 'bulletWall');
    hall(); throwAt(X + 60, g.player.y - 1, -4); out.passes = count(tick(40), 'whizz');
    hall(); const p5 = g.player; throwAt(X + 60, FLOOR - 12, -4); out.strikes = names(tick(24, [], Object.assign(() => { p5.iFrames = 0; }, { hurts: true })).filter((x) => /whizz|hurt/i.test(x.name)));

    // ---- 6. the bosses ----
    out.attacks = {}; out.warned = {}; out.rage = {};
    for (const kind of ['COPIER_3000', 'SHREDDER', 'CTRL_ALT_DEL', 'CLIPPY_2', 'HELICOPTER', 'ALGORITHM', 'SPINDLER', 'BALLMER', 'GATES', 'JOBS', 'BONZI']) {
        hall(); const b = tough(boss(kind, kind === 'HELICOPTER' ? 0 : 90)); b.phase = 2; b._movement = 'static'; out.attacks[kind] = []; out.warned[kind] = new Set();
        for (let v = 0; v < 4; v++) {
            g.enemies.bullets.length = 0; b.attackIndex = v; b.attackTimer = 31;
            const l = tick(50, [], () => { if (b.attackTimer > 46) b.attackTimer = 1e6; });       // one attack and no more
            const warn = l.find((x) => /Tell$|Windup$/.test(x.name))?.name;
            out.warned[kind].add(warn);
            out.attacks[kind].push(l.filter((x) => x.name !== warn && /^boss_|Rain|Field|stomp|Drop|chopperGun|Launch|banana|Storm|Scream/.test(x.name) && !/Stick/.test(x.name)).map((x) => x.name).join('+'));
        }
        out.warned[kind] = [...out.warned[kind]].join(' ');
        hall(); const c = boss(kind); c.hp = c.maxHp * 0.49; out.rage[kind] = names(tick(1).filter((x) => !/fireLoop|chopper$/.test(x.name)));
    }
    hall(); const jumper = tough(boss('BALLMER')); const lands = tick(200).filter((x) => x.name === 'stomp'); out.hop = [lands.length, Math.max(...lands.map((x) => x.gain))]; jumper.alive = false;
    // The helicopter: its rotor never stops, and what it drops goes off.
    hall(); const chopper = tough(boss('HELICOPTER', -60, 60)); d = tick(120); const rotor = d.filter((x) => x.name === 'chopper');
    out.rotor = { n: rotor.length, gap: Math.max(...rotor.slice(1).map((x, i) => x.t - rotor[i].t)), pan: rotor[rotor.length - 1].pan };
    chopper.attackIndex = 0; chopper.attackTimer = 31; d = tick(110, [], (i) => { if (i === 30) chopper.attackTimer = 1e6; });
    out.bombs = [first(d, 'explosion')?.t - first(d, 'bombsDrop')?.t, count(d, 'explosion')];

    // ---- 7. crates and walls ----
    const burst = (what, n) => { const l = []; for (let i = 0; i < n; i++) { g.player.bullets.push({ x: what.x + 7, y: what.y + 7, vx: 0, vy: 0, damage: 1, weapon: 'MG', life: 9, color: '#fff', hits: new Set() }); l.push(...tick(2)); } return l.map((x) => x.name).filter((x) => !/Hum|fluor|bat|metalC/.test(x)).join(' '); };
    hall(); g.pickups.spawnCrate(X + 50, FLOOR - 14, null); out.crate = burst(g.pickups.crates[0], 3);
    out.walls = {}; for (const n of [1, 2, 3, 5]) { hall(n); g.pickups.spawnWall(X + 50, FLOOR - 16, 16, 16, null, STAGES[n].theme); out.walls[STAGES[n].theme] = burst(g.pickups.walls[0], 6); }

    // ---- 8. the ground ----
    stage(3); put(54 * T + 2, 10 * T);
    d = tick(40).filter((x) => /^ledge/.test(x.name)); out.ledge = [names(d), count(d, 'ledgeCrack'), count(d, 'ledgeFall'), d[1]?.t - d[0]?.t];
    stage(13); put(99 * T + 2, 6 * T); out.lift = count(tick(120), 'liftRide');
    const arcs = (col, off) => {
        const p = stage(11); g._ambientProps.props.length = 0; put(col * T, 13 * T); if (off) g.level.disableArcs();
        const live = []; let was = false;
        const l = tick(240, [], () => { p.x = col * T; p.vx = 0; const is = g.level.isHazard(70 * T + 8, 13 * T + 8); if (is && !was) live.push(now - 1); was = is; });
        return { warn: l.filter((x) => x.name === 'electricalSpark').map((x) => x.t), zap: l.filter((x) => x.name === 'arcZap').map((x) => x.t), gain: first(l, 'arcZap')?.gain, live };
    };
    out.arcs = arcs(68); out.arcsFar = arcs(30); out.arcsOff = arcs(68, true); out.arcsMid = arcs(62);

    // ---- 9. the gates ----
    out.gates = {};
    for (const [kind, spec] of Object.entries(BOSS_LAIRS)) {
        const lair = new BossLair(kind, X - 60, 0, 640, 216); hall(); lair._viewX = g.camera.viewX; take();
        for (let i = 0; i < 80; i++) { now++; lair.update(); }
        const shut = take(); lair.triggerExit(); const opens = take();
        (out.gates[spec.gateStyle] ||= new Set()).add(`${shut.map((x) => x.name).join(' ')} ${shut[0] && opens[0]?.name === shut[0].name && opens[0].gain < shut[0].gain ? 'and softer back' : names(opens)}`);
    }
    for (const k of Object.keys(out.gates)) out.gates[k] = [...out.gates[k]].join(' | ');
    // In the game itself: the steel door of stage 2 falls two pictures behind him, the curtain of
    // stage 10 at his back. And a real boss of stage 5, beaten: he runs into the results.
    const meet = (n) => {
        const p = stage(n); g.bossSpawned = false; p.hasExitKey = true; const x = g.level.data.bossTrigger.x + 8; put(x, g._bossFloorY(x)); tick(2);
        if (g._bossIntro) g._finishBossIntro();
        const l = tick(70, [], () => g.render()); return l.filter((x) => /^gate|^bossE/.test(x.name));
    };
    out.farGate = meet(2); out.nearGate = meet(10);
    meet(5); g.boss.hurt(1e9); d = tick(40); out.away = [g.scene, d.filter((x) => /bossRun|explode|painHuman|enemyDie/.test(x.name)).map((x) => x.name).join(' ')];
    // Whoever draws the fight says where the picture is: the practice arena has a camera of its own.
    g.enemies.draw(g.ctx, { viewX: 77, viewY: 0 }, g.level); out.practice = [audio._view.x]; g._ambientProps.draw(g.ctx, { viewX: 33, viewY: 0 }); out.practice.push(audio._view.x);

    // ---- 10. the scenery ----
    const prop = (spec, n, each) => { hall(); g._ambientProps.props.push({ ...spec }); g.render(); take(); return tick(n, [], each).filter((x) => !/batChitter|owl/.test(x.name)); };
    d = prop({ kind: 'sparkCable', x: X + 40, y: 60 }, 28 * 18); out.sparks = d.filter((x) => x.name === 'electricalSpark').map((x) => x.t); out.sparksFar = prop({ kind: 'sparkCable', x: X + 420, y: 60 }, 28 * 18).length;
    d = prop({ kind: 'drip', x: X + 40, y: 60, fallH: 60 }, 400); out.drips = count(d, 'waterDrip');
    d = prop({ kind: 'fire', x: X + 40, y: FLOOR }, 100); out.fire = Math.max(...d.filter((x) => x.name === 'fireLoop').map((x, i, l) => (i ? x.t - l[i - 1].t : 0))); out.fireFar = prop({ kind: 'fire', x: X + 420, y: FLOOR }, 100).length;
    // Two of them: the nearer one is heard, whatever their order.
    hall(); g._ambientProps.props.push({ kind: 'fire', x: X - 40, y: FLOOR }, { kind: 'fire', x: X + 200, y: FLOOR }); g.render(); out.fires = Math.sign(tick(20).filter((x) => x.name === 'fireLoop')[0].pan);
    d = prop({ kind: 'dyingClippy', x: X + 40, y: FLOOR, state: 'stagger' }, 120); out.falls = count(d, 'bodyFall');
    const storm = (indoors) => { let struck = 0; const l = prop({ kind: 'lightning', x: 0, y: 0, cd: 2, indoors }, 70, () => { const q = g._ambientProps.props[0]; if (q.bolt && !struck) struck = now - 1; }); return l.filter((x) => x.name === 'thunderRoll').map((x) => x.t - struck); };
    out.thunder = storm(false); out.strobes = storm(true);
    out.tone = {}; for (const n of [2, 3, 4, 5, 8, 13, 18]) { hall(n); d = tick(1000).filter((x) => /Hum|fluor|wind|Creak/.test(x.name)); const h = d.filter((x) => HOW[x.name]?.loop); out.tone[n] = { names: names(d), gap: h.length > 2 ? Math.max(...h.slice(1).map((x, i) => x.t - h[i].t)) / 60 - HOW[h[0].name].hold : 0 }; }

    // ---- 11. from where ----
    const from = (dx) => { hall(); const f = foe('holepunch', dx, 60); f.timer = 47; f._aimX = X; f._aimY = FLOOR; f.subTimer = 2; const h = tick(3).find((x) => x.name === 'shoot'); return h ? [h.gain, h.pan] : null; };
    out.from = { right: from(50), left: from(-60), edge: from(150), off: from(200), gone: from(330) };
    hall(); for (const dx of [40, -170]) Object.assign(foe('holepunch', dx, 60), { subTimer: 2, _aimX: X, _aimY: FLOOR }); d = tick(3).filter((x) => x.name === 'shoot'); out.together = [d.length, Math.sign(d[0]?.pan)];

    // ---- 12. a whole stretch of real stages, running and shooting ----
    out.busy = {};
    for (const n of [2, 8, 13]) {
        g._startStage(n); g.transition = 0; g.transitionTarget = null; g.scene = 'play'; g.level.data.bossTrigger = null; take(); wield('MG');
        const { player } = g, act = player.update; player.update = function (...a) { his = true; try { return act.apply(this, a); } finally { his = false; } };
        const mine = tick(1500, ['right', 'shoot'], (i) => { if (i % 45 === 0) input.pressed.add('jump'); }).filter((x) => !x.his && !HOW[x.name]?.loop);
        delete player.update;
        const most = {}; for (const x of mine) { const w = mine.filter((y) => y.name === x.name && y.t >= x.t && y.t < x.t + 60).length; most[x.name] = Math.max(most[x.name] || 0, w); }
        const [name, w] = Object.entries(most).sort((a, b) => b[1] - a[1])[0] || ['-', 0];
        out.busy[n] = { sounds: mine.length, kinds: Object.keys(most).length, most: `${name} ${w}`, w };
    }

    // Every name exists, and those that are recorded lie in the packages of these stages.
    const source = await (await fetch('/src/audio.js')).text(), computed = new Set([...source.matchAll(/^\s+case\s+'(\w+)'/gm)].map((m) => m[1]));
    out.unknown = [...everything].filter((n) => !computed.has(n) && !(n in INSTEAD));
    out.missing = [...everything].filter((n) => !computed.has(n) && !audio.isRecorded(n));
    out.unplayed = [...everything].filter((n) => audio.isRecorded(n) && !HOW[n]?.loop && !audio._voice.has(n));
    out.all = everything.size;
    return out;
});

const want = {
    folder: 'hitPaper / diePaper', dive_bomber: 'hitPaper / diePaper', stapler: 'bossHit / dieStapler', cabinet: 'bossHit / dieCabinet',
    shielder: 'bossHit / dieCabinet', holepunch: 'bossHit / breakMachine', summoner: 'bossHit / dieWire', turret: 'bossHit / dieTurret',
    mortar: 'bossHit / dieTurret', sapper: 'bossHit / dieTurret hudLowAmmo', COPIER_3000: 'bossHit / explode dieCopier',
    SHREDDER: 'bossHit / explode dieShredder', CTRL_ALT_DEL: 'bossHit / explode dieServer', CLIPPY_2: 'bossHit / explode dieChromeRobot',
    HELICOPTER: 'bossHit / explode chopperCrash', ALGORITHM: 'hitCrystal / dieCrystal', SPINDLER: 'hit painHuman / bossDie',
    BALLMER: 'hit painHuman / enemyDie vanish', GATES: 'hit painHuman / enemyDie vanish', JOBS: 'hit painHuman / enemyDie vanish', BONZI: 'hit gorillaHurt / gorillaDie',
};
const wrong = (got, right) => Object.keys(right).filter((k) => got[k] !== right[k]).map((k) => `${k}: ${got[k]}`).join('; ');
check('a hit and an end sound like what they are made of', !wrong(r.made, want), wrong(r.made, want) || `${Object.keys(want).length} kinds`);
check('the gorilla brings his voice along, in practice too', r.packages === 'platform,gorilla,world', r.packages);
check('a boss who gets away groans and runs, nothing blows up', r.beaten === 'painHuman' && r.runs.filter((n) => n === 'bossRun').length === 1 && !r.runs.includes('explode'), `${r.beaten}, then ${r.runs.join(' ')}`);
check('the flamethrower does not drum on them, they burn, and a man cries out', r.flame.hurt > 5 && r.flame.hits === 0 && r.flame.burns > 8 && r.flame.man[0] === 0 && r.flame.man[1] >= 2 && r.flame.man[1] <= 4, JSON.stringify(r.flame));
check('nor does the saw, and shots are heard again after it', r.saw.hurt > 50 && r.saw.hits <= 1 && r.saw.boss <= 1 && r.afterSaw.every((n) => n >= 5), `${JSON.stringify(r.saw)}, after it ${r.afterSaw.join(' and ')} hits a second`);
const gaps = r.gun.cries.slice(1).map((t, i) => t - r.gun.cries[i]);
check('a man under fire is hit ten times a second and cries out now and then', r.gun.hits >= 35 && r.gun.hits <= 60 && r.gun.cries.length >= 2 && r.gun.cries.length <= 5 && Math.min(...gaps) > 60, `${r.gun.hits} hits in 5 s, cries ${gaps.join(', ')} ticks apart`);
check('all the pellets of a shotgun are one or two hits', r.pellets.hurt > 9 && r.pellets.hits >= 1 && r.pellets.hits <= 2, JSON.stringify(r.pellets));
check('shots at a raised shield ring off, not like a hit', r.plate.hurt === 0 && r.plate.hits === 0 && r.plate.rings >= 4 && r.plate.rings <= 12 && r.plateFire === 0, `${JSON.stringify(r.plate)}, fire ${r.plateFire}`);
check('the shield is heard coming down', r.drops === 2, `${r.drops} in 10 s`);
check('a mini-boss is heard raising his guard before he throws shots back', r.guard.up === 1 && r.guard.rings.length >= 1 && r.guard.rings.every((t) => t >= 12 && t <= 37), JSON.stringify(r.guard));
check('the knife cuts, and knocks a shot back', /knifeHit/.test(r.knife) && !/bossHit/.test(r.knife) && r.parry === 'parry', `${r.knife} | ${r.parry}`);

check('a folder is heard for each shot it fires', r.folder[0] >= 1 && r.folder[0] <= 3 && r.folder[0] >= r.folder[1], r.folder.join(' shots heard, still flying '));
check('a stapler hops, and leaps louder', r.stapler.length >= 3 && Math.max(...r.stapler) > 1.3 * Math.min(...r.stapler), r.stapler.map((g) => g.toFixed(2)).join(' '));
check('a hole punch fires one shot, a turret two and then hisses', r.holepunch === 2 && r.turret.join() === '2,1,0', `${r.holepunch} in 2.8 s, ${r.turret.join(', ')}`);
check('the mortar thumps, its shell bursts', r.mortar === 'mortarLaunch explosion', r.mortar);
check('the wire creature calls half a second before its folder comes', /summonCast/.test(r.summon[0]) && !/respawn/.test(r.summon[0]) && r.summon[1] >= 28 && r.summon[1] <= 32, r.summon.join(', '));
check('a paper jet howls before it dives, and crumples on the floor', r.jet[0] === 'jetDive jetCrash' && r.jet[1] >= 15 && r.jet[1] <= 20, r.jet.join(', '));
check('a mine clunks down and beeps when it is live', /mineDrop/.test(r.mine[0]) && !/select/.test(r.mine[0]) && Math.abs(r.mine[1] - 40) <= 2, r.mine.join(', '));
check('in panic the mine-layer shrieks, and nothing explodes', /sapperPanic/.test(r.panic) && !/explosion|mineDrop|select/.test(r.panic), r.panic);
check('a cabinet rattles, runs and crashes', /cabinetWindup stepMetal cabinetSlam/.test(r.ram.order) && r.ram.runs >= 20 && r.ram.runs <= 30 && r.ram.steps >= 3 && r.ram.steps <= 7 && r.ram.slams === 1, JSON.stringify(r.ram));
const pops = r.chain.slice(1).map((c) => c.split(':'));
check('the mines of a chain go off one after the other, higher and higher', r.chain[0]?.startsWith('explosion') && pops.length === 3 && pops.every(([n, t, k], i) => n === 'mineChainPop' && +k === i && (!i || t - pops[i - 1][1] >= 2)), r.chain.join(' '));

check('bombs burst, glass breaks, rounds only tick', /^explosion 0\.[45]/.test(r.lands.missile) && /^vialBreak/.test(r.lands.vial) && /^bananaStick/.test(r.lands.banana) && /^bulletWall 0\.[34]/.test(r.lands.round) && /^hitPaper 0\.[23]/.test(r.lands.paper) && /^hitCrystal 0\.[34]/.test(r.lands.shard) && r.lands.ink === '-', JSON.stringify(r.lands));
check('a hail of them does not become a drum roll', r.hail >= 2 && r.hail <= 7, `${r.hail} in a second`);
check('a shot that just misses is heard once, one that strikes is not a miss', r.passes === 1 && /hurt|playerHit/i.test(r.strikes) && !/whizz/.test(r.strikes), `${r.passes}, ${r.strikes}`);

const attacks = {
    COPIER_3000: ['boss_copier_fire', 'inkRain', 'boss_copier_fire', 'boss_copier_fire'], SHREDDER: ['boss_shredder_fire', 'boss_shredder_fire', 'boss_shredder_fire', 'sawField'],
    CTRL_ALT_DEL: Array(4).fill('boss_bsod_fire'), CLIPPY_2: Array(4).fill('boss_clippy2_fire'), HELICOPTER: ['bombsDrop', 'chopperGun', 'rpgLaunch', 'chopperGun'],
    ALGORITHM: Array(4).fill('boss_algorithm_fire'), SPINDLER: Array(4).fill('boss_spindler_fire'), BALLMER: ['boss_ballmer_fire', 'stomp', 'boss_ballmer_fire', 'boss_ballmer_fire'],
    GATES: Array(4).fill('boss_gates_fire'), JOBS: ['boss_jobs_fire', 'boss_jobs_fire', 'boss_jobs_glitch', 'boss_jobs_glitch'], BONZI: ['bananaFire', 'popupStorm', 'dialUpScream', 'bananaFire'],
};
const offAttack = Object.keys(attacks).filter((k) => r.attacks[k].join() !== attacks[k].join());
check('each boss attack has its sound, once a volley', !offAttack.length, offAttack.map((k) => `${k}: ${r.attacks[k].join(', ')}`).join('; ') || `${Object.keys(attacks).length} bosses, 4 attacks each`);
const alive = ['SPINDLER', 'BALLMER', 'GATES', 'JOBS', 'BONZI'];
check('machines whine before an attack, the living draw breath', Object.entries(r.warned).every(([k, w]) => w === (k === 'BONZI' ? 'gorillaWindup' : alive.includes(k) ? 'humanWindup' : 'bossChargeTell')), JSON.stringify(r.warned));
check('and so they rage', Object.entries(r.rage).every(([k, w]) => w === ({ BONZI: 'gorillaRage', ALGORITHM: 'shieldBreak' }[k] || (alive.includes(k) ? 'rageHuman' : 'rageMachine'))), JSON.stringify(r.rage));
check('the heavy man is heard landing, softer than his stamp', r.hop[0] >= 1 && r.hop[0] <= 3 && r.hop[1] < 0.45, r.hop.join(' landings, at most '));
check('the rotor runs without a gap, from where he hangs', r.rotor.n >= 15 && r.rotor.gap <= 8 && Math.abs(r.rotor.pan) > 0.05, JSON.stringify(r.rotor));
check('his bombs whistle first and then go off, all in one or two blasts', r.bombs[0] > 40 && r.bombs[0] < 75 && r.bombs[1] >= 1 && r.bombs[1] <= 3, r.bombs.join(' ticks later, blasts '));

check('a crate knocks and splinters', r.crate === 'crateHit crateHit crateBreak', r.crate);
const walls = { jungle: 'bulletWood', breakroom: 'bulletWall', serverroom: 'bulletMetal', boardroom: 'bulletWood' };
check('a wall sounds like what it is built of, then crumbles', Object.entries(walls).every(([k, w]) => r.walls[k] === `${`${w} `.repeat(5)}wallBreak`), JSON.stringify(r.walls));
check('a ledge cracks once and then falls', r.ledge[0] === 'ledgeCrack ledgeFall' && r.ledge[1] === 1 && r.ledge[3] >= 8 && r.ledge[3] <= 31, r.ledge.join(', '));
check('the lift is heard, once', r.lift === 1, `${r.lift}`);
const { arcs } = r;
check('an arc crackles, a third of a second later it strikes, to the tick it hurts', arcs.warn.length === 2 && arcs.zap.length === 2 && arcs.zap.every((t, i) => t === arcs.live[i] && arcs.warn.some((w) => t - w === 20 || w - t === 100)), JSON.stringify(arcs));
check('louder from near, not at all from afar or switched off', arcs.gain > r.arcsMid.gain + 0.2 && !r.arcsFar.zap.length && !r.arcsOff.zap.length && !r.arcsOff.warn.length, `${arcs.gain?.toFixed(2)} at 2 tiles, ${r.arcsMid.gain?.toFixed(2)} at 8`);
const gates = { metalDoor: 'gateSteel', serverDoor: 'gateSteel', labDoor: 'gateSteel', curtainDrop: 'gateCurtain', vine: 'gateVine', lavaWall: 'gateLava', dataWall: 'gateData' };
check('each gate shuts with its own sound, once, and opens more softly', Object.entries(gates).every(([k, n]) => r.gates[k] === `${n} and softer back`), JSON.stringify(r.gates));
const gate = (l) => l.filter((x) => /^gate/.test(x.name));
check('in the game it falls behind him: softly if out of sight, louder at his back', gate(r.farGate).length === 1 && gate(r.farGate)[0].name === 'gateSteel' && gate(r.farGate)[0].gain > 0.2 && gate(r.farGate)[0].gain < 0.5 && gate(r.farGate)[0].pan < -0.5
    && gate(r.nearGate).length === 1 && gate(r.nearGate)[0].name === 'gateCurtain' && gate(r.nearGate)[0].gain > 0.6, [...gate(r.farGate), ...gate(r.nearGate)].map((x) => `${x.name} ${x.gain.toFixed(2)} from ${x.pan.toFixed(2)}`).join(', '));
check('the boss of stage 5 runs on into the results, unexploded', r.away[0] === 'stageClear' && r.away[1] === 'painHuman bossRun', r.away.join(': '));
check('the ear is where the picture is, in practice and in the corridors too', r.practice.join() === '77,33', r.practice.join(', '));

const steps = r.sparks.slice(1).map((t, i) => t - r.sparks[i]);
check('a torn cable crackles now and then, unevenly, and only near', r.sparks.length === 4 && new Set(steps).size > 1 && r.sparksFar === 0, `${steps.join(', ')} ticks apart`);
check('drops, fires and a falling comrade are heard near him only', r.drips >= 2 && r.drips <= 7 && r.fire === 8 && r.fireFar === 0 && r.fires === -1 && r.falls === 1, `drops ${r.drips}, fire every ${r.fire} ticks, of two the nearer one, falls ${r.falls}`);
check('thunder follows the bolt, and there is none in a hall', r.thunder.length === 1 && r.thunder[0] >= 17 && r.thunder[0] <= 56 && !r.strobes.length, `${r.thunder[0]} ticks later`);
check('each place has its own air, without a gap', Object.values(r.tone).every((t) => t.names && t.gap <= 0) && r.tone[3].names === 'serverHum' && r.tone[2].names === 'fluorescent' && /metalCreak/.test(r.tone[4].names) && /windHowl/.test(r.tone[13].names), JSON.stringify(Object.fromEntries(Object.entries(r.tone).map(([k, t]) => [k, t.names]))));

const { right, left, edge, off, gone } = r.from;
check('they are heard from their side', right[1] > 0.1 && left[1] < -0.1, `right ${right[1].toFixed(2)}, left ${left[1].toFixed(2)}`);
check('softer at the edge, much softer off screen, then not at all', right[0] > edge[0] && edge[0] > off[0] && off[0] < 0.55 && !gone, [right, edge, off].map((x) => x[0].toFixed(2)).join(' > '));
check('of two that fire together the nearer one is heard', r.together.join() === '1,1', r.together.join(', side '));
check('running through a stage nothing rattles', Object.values(r.busy).every((b) => b.kinds >= 6 && b.w <= 16), Object.entries(r.busy).map(([n, b]) => `stage ${n}: ${b.sounds} sounds of ${b.kinds} kinds in 25 s, most often ${b.most} a second`).join('; '));
check('every sound that was asked for exists', !r.unknown.length && !r.missing.length, [...r.unknown, ...r.missing].join(', ') || `${r.all} of them`);
check('and the recorded ones were played from their recordings', !r.unplayed.length, r.unplayed.join(', '));
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
console.log(fails.length ? `\nFAILED: ${fails.join('; ')}` : '\nall good');
process.exit(fails.length ? 1 : 0);
