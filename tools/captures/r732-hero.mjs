// R732: whatever the hero does on a platform stage sounds like it.
//
// His shots hit walls and rockets vanished in them without a sound, the energy shield burst with
// the knock of a crate, changing the gun was a click of the menu, crates and enemies alike went up
// like bombs, and every floor but five was carpet. Now there are recordings for all of that.
//
// The stage runs by hand, tick by tick, with keys held as a player would. What the game asks the
// mixer for is written down: name, how loud, where from and in which tick. A real stage is entered
// once; the others are its floor plan with a flat stretch and a wall built into it.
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
await page.evaluate(() => { window.__game._startStage(3); });
for (let i = 0; i < 100 && !(await page.evaluate(() => window.__game.scene === 'play' && !window.__game.transition)); i++) { await page.keyboard.press('Enter'); await page.waitForTimeout(100); }

await page.evaluate(async () => {
    const load = (f) => import(`/src/${f}.js`);
    const { audio } = await load('audio'), { input } = await load('input'), { particles } = await load('particles');
    const { Level, STAGE_LOADERS } = await load('level'), { Player } = await load('player');
    const g = window.__game, T = 16;
    window.requestAnimationFrame = () => 0;
    await new Promise((ok) => { setTimeout(ok, 60); });
    Object.assign(window, { audio, input, particles, T, log: [], every: [], now: 0 });
    const from = audio.sfxFrom.bind(audio), at = audio.sfxAt.bind(audio), plain = audio.sfx.bind(audio);
    let place = null, inner = false;
    const SCENERY = /^(serverHum|fireLoop|electricalSpark|fluorescent|thunderRoll|waterDrip|windHowl|metalCreak|distantGunfire|owlHoot|batChitter|staplerHop)$/;     // r732-foes listens to these
    const write = (l) => { if (SCENERY.test(l.name)) return; l.t = now; log.push(l); every.push(l); };
    audio.sfxFrom = (name, x, ...a) => { place = x; try { from(name, x, ...a); } finally { place = null; } };
    audio.sfxAt = (name, gain = 1, pan = 0, ...a) => { write({ name, gain, pan, x: place }); inner = true; try { at(name, gain, pan, ...a); } finally { inner = false; } };
    audio.sfx = (name, arg) => { if (!inner) write({ name, gain: 1, pan: 0, x: null }); return plain(name, arg); };

    // Flat ground from the left edge, a wall in column 22, a ceiling over columns 2 to 8 and a
    // platform over columns 24 to 34 of the real stage.
    window.arena = (n) => {
        const data = STAGE_LOADERS[n](), h = data.height, set = (r, c, v) => { if (c < data.width) data.tiles[r][c] = v; };
        for (let c = 0; c < 40; c++) for (let r = 0; r < h; r++) set(r, c, r >= h - 2 ? 1 : 0);
        for (let r = h - 8; r < h - 2; r++) set(r, 22, 1);
        for (let c = 2; c < 9; c++) set(h - 9, c, 1);
        for (let c = 24; c < 35; c++) set(h - 5, c, 2);
        data.bossTrigger = data.miniBossTrigger = null;
        g.level = new Level(data);
        g.level._wallSolidCheck = (x, y) => g.pickups.isWallSolid(x, y);
        g.camera.setBounds(g.level.width, g.level.height);
        window.floor = (h - 2) * T;
    };
    window.step = (n = 1, ...keys) => {
        for (const k of keys) input._down(k);
        for (let i = 0; i < n; i++) { input.update(); g.tick(); input.endFrame(); now++; }
        for (const k of keys) input._up(k);
    };
    // He stands in a column of that stretch, alone, and all is quiet.
    window.fresh = (weapon = 'MG', col = 10, who = 'clippy') => {
        for (const k of [...input.held]) input._up(k);
        input.pressed.clear(); input.released.clear(); input.aimActive = false;
        for (const l of [g.enemies.enemies, g.enemies.bullets, g.pickups.crates, g.pickups.walls]) l.length = 0;
        if (g.player.character !== who) g.player = g.players[0] = new Player(0, 0, who);
        const p = g.player;
        p.resetForStage();
        Object.assign(p, { x: col * T, y: floor - p.h, facing: 1, hp: p.maxHp, lives: 3, weapon, weaponTimer: -1, weaponInventory: [...new Set(['MG', weapon])], rageUsedThisStage: true, inWater: false });
        g.camera.snapTo(p.x, p.y);
        step(45);
        g.slowMoFrames = 0; log.length = 0;
        return p;
    };
    window.foe = (gap, hp = 500) => {
        const p = g.player, e = g.enemies.spawn(0, 0, 'cabinet');
        Object.assign(e, { x: p.x + p.w + gap, y: floor - e.h, hp, maxHp: hp, activated: true, contactDmg: 0 });
        e.update = () => {};
        return e;
    };
    window.take = () => log.splice(0);
    window.of = (l, ...names) => l.filter((x) => names.includes(x.name));
    window.names = (l) => [...new Set(l.filter((x) => x.gain >= 0.02).map((x) => x.name))];
    window.gaps = (l) => l.slice(1).map((x, i) => x.t - l[i].t);
    arena(3);
});

// ---- guns ----
const guns = await page.evaluate(() => {
    const g = window.__game, r = {}; let p, l;
    fresh('MG', 17); step(60, 'shoot'); step(20); l = take();
    const walls = of(l, 'bulletMetal');
    r.burst = { shots: of(l, 'mg').length, hits: walls.length, least: Math.min(...gaps(walls)), at: walls.map((w) => Math.round(w.x)), loud: Math.max(...walls.map((w) => w.gain)), cases: of(l, 'shellDrop').length, caseGap: Math.min(...gaps(of(l, 'shellDrop'))) };
    fresh('SPREAD', 19); step(1, 'shoot'); step(45); l = take(); r.volley = { shot: of(l, 'spread').length, hits: of(l, 'bulletMetal').length, cases: of(l, 'shellDrop').map((c) => c.t - l[0].t) };
    fresh('SHOTGUN', 20); step(1, 'shoot'); step(45); l = take(); r.pump = { shot: of(l, 'shotgun').length, after: of(l, 'shotgunPump').map((c) => c.t - l[0].t), hits: of(l, 'bulletMetal').length };
    p = fresh('SHOTGUN', 20); p.rageFrames = 300; step(40, 'shoot'); l = take(); r.fast = { shots: of(l, 'shotgun').length, pumps: of(l, 'shotgunPump').length };
    // A rocket into the wall: a bang and a ball of fire there, and nothing it does harm to.
    p = fresh('HOMING', 17); const by = foe(400); step(1, 'shoot'); let fire = false;
    for (let i = 0; i < 50 && !of(log, 'rpgImpact').length; i++) step();
    fire = particles.bursts.some((b) => b.alive && b.prefix === 'fx_explosion' && Math.abs(b.x - 22 * T) < 8); step(30); l = take();
    r.rocket = { names: names(l), at: of(l, 'rpgImpact').map((x) => Math.round(x.x)), fire, harm: 500 - by.hp };
    fresh('HOMING', 3); step(1, 'shoot'); step(70); l = take(); r.spent = of(l, 'rpgImpact').map((x) => ({ t: x.t - l[0].t, gain: x.gain }));
    p = fresh('HOMING', 17); p.rageFrames = 300; step(60, 'shoot'); step(40); r.rockets = Math.min(...gaps(of(take(), 'rpgImpact')));
    fresh('FLAME', 19); step(60, 'shoot'); l = take(); r.flame = { n: of(l, 'flame').length, gap: Math.max(...gaps(of(l, 'flame'))), names: names(l) };
    // Lightning into a crate and into a block of the stage's own floor.
    p = fresh('THUNDER', 10); g.pickups.spawnCrate(p.x + 50, floor - 14, null); step(1, 'shoot'); step(5); r.crate = names(take());
    p = fresh('THUNDER', 10); g.pickups.spawnWall(p.x + 50, floor - 16, 16, 16, null, 'serverroom'); step(1, 'shoot'); step(30); r.block = names(take()); step(1, 'shoot'); step(5); r.blockFalls = names(take());
    // Held down on one knee it charges; a tap from there is an ordinary shot.
    fresh(); step(70, 'down', 'shoot'); step(3); l = take(); r.charge = l.map((x) => [x.name, x.t - now + 73]).filter(([n]) => !/^step/.test(n));
    fresh(); input._down('down'); step(10); step(5, 'shoot'); step(3); r.tap = names(take());
    p = fresh(); p.mgHeat = 99; step(1, 'shoot'); step(3); r.hot = names(take());
    p = fresh(); p.weaponInventory = ['MG', 'LASER']; step(1, 'cycle'); r.cycle = names(take());
    return r;
});
const has = (list, ...want) => want.every((w) => list.includes(w));
const none = (list, ...bad) => !bad.some((w) => list.includes(w));
check('shots into a wall are heard there, softer than the gun and not every one', guns.burst.shots >= 11 && guns.burst.hits >= 4 && guns.burst.hits <= guns.burst.shots * 0.7 && guns.burst.least >= 6 && guns.burst.at.every((x) => Math.abs(x - 352) < 8), JSON.stringify(guns.burst));
check('a volley of pellets is one hit on the wall', guns.volley.shot === 1 && guns.volley.hits === 1 && guns.pump.hits === 1, JSON.stringify(guns.volley));
check('its case rings on the floor when it gets there', guns.volley.cases.length === 1 && guns.volley.cases[0] > 15 && guns.volley.cases[0] < 34 && guns.burst.cases >= 3 && guns.burst.caseGap >= 12, `${guns.volley.cases[0]} ticks after the shot, in a burst every ${guns.burst.caseGap}`);
check('he is heard pumping when he is seen pumping, and not in RAGE', guns.pump.shot === 1 && guns.pump.after.length === 1 && guns.pump.after[0] === 6 && guns.fast.shots >= 4 && !guns.fast.pumps, JSON.stringify([guns.pump, guns.fast]));
check('a rocket bursts on the wall', has(guns.rocket.names, 'rpgLaunch') && guns.rocket.at.length === 1 && Math.abs(guns.rocket.at[0] - 352) < 8 && guns.rocket.fire && !guns.rocket.harm, JSON.stringify(guns.rocket));
check('and at the end of its flight', guns.spent.length === 1 && guns.spent[0].t > 50 && guns.rockets >= 10, JSON.stringify(guns.spent));
check('the flame roars on without a gap and without a sound at the wall', guns.flame.n >= 20 && guns.flame.gap <= 7 && none(guns.flame.names, 'bulletMetal', 'bulletWall'), JSON.stringify(guns.flame));
check('crates splinter and blocks crumble, neither goes up like a bomb', has(guns.crate, 'crateBreak') && has(guns.block, 'bulletMetal') && has(guns.blockFalls, 'wallBreak') && none([...guns.crate, ...guns.block, ...guns.blockFalls], 'explode', 'crateHit'), [guns.crate, guns.block, guns.blockFalls].join(' | '));
check('charging the gun is heard, that it is full, and the shot', JSON.stringify(guns.charge.map((c) => c[0])) === '["mgCharge","gunCock","mgCharged"]' && guns.charge[1][1] - guns.charge[0][1] === 35, JSON.stringify(guns.charge));
check('a tap from a crouch is only a shot', has(guns.tap, 'mg') && none(guns.tap, 'mgCharge', 'gunCock'), guns.tap.join(', '));
check('an overheated gun hisses, changing it rattles', has(guns.hot, 'mgOverheat') && none(guns.hot, 'mg') && JSON.stringify(guns.cycle) === '["hudWeaponCycle"]', [guns.hot, guns.cycle].join(' | '));

// ---- saw and blade ----
const blades = await page.evaluate(() => {
    const g = window.__game, r = {}; let p, l;
    fresh('CHAINSAW'); step(80); l = of(take(), 'chainsawIdle'); r.idle = Math.max(...gaps(l));
    step(60, 'shoot'); l = take(); r.air = { gap: Math.max(...gaps(of(l, 'chainsaw'))), names: names(l) };
    p = fresh('CHAINSAW'); foe(12); step(60, 'shoot'); l = take(); r.cut = { gap: Math.max(...gaps(of(l, 'sawBite'))), n: of(l, 'sawBite').length, names: names(l) };
    p = fresh('CHAINSAW'); g.pickups.spawnCrate(p.x + 24, floor - 14, null); step(20, 'shoot'); r.crate = names(take());
    fresh(); step(1, 'special'); step(25); r.lunge = names(take());
    fresh(); step(1, 'right'); step(4); step(1, 'right'); step(25); r.twice = names(take());
    fresh('MG', 4); step(20, 'right'); input._down('right'); step(2, 'down', 'jump'); r.slide = names(take()); input._up('right'); step(1, 'special'); step(20); r.pivot = names(take());
    fresh(); input._down('down'); step(3); step(1, 'special'); step(20); r.back = names(take());
    return r;
});
check('the saw idles, roars and grinds without a gap', blades.idle <= 27 && blades.air.gap <= 10 && blades.cut.gap <= 10 && blades.cut.n >= 5, JSON.stringify([blades.idle, blades.air.gap, blades.cut.gap]));
check('it grinds only in something hard', none(blades.air.names, 'sawBite', 'chainsawIdle') && none([...blades.cut.names, ...blades.crate], 'crateHit') && has(blades.crate, 'crateBreak') && none(blades.crate, 'sawBite', 'explode'), [blades.air.names, blades.cut.names, blades.crate].join(' | '));
check('a lunge with the knife is a blade, however he starts it', [blades.lunge, blades.twice, blades.pivot].every((l) => has(l, 'dashAttack') && none(l, 'slide')), [blades.lunge, blades.twice, blades.pivot].join(' | '));
check('sliding and hopping back have their own', has(blades.slide, 'slide') && has(blades.back, 'backdash') && none(blades.back, 'slide'), [blades.slide, blades.back].join(' | '));

// ---- feet, hands and body ----
const body = await page.evaluate(() => {
    const g = window.__game, r = {}; let p, l;
    const feet = (list) => list.filter((x) => /^step/.test(x.name));
    fresh('MG', 4); step(60, 'right'); l = feet(take()); r.run = { n: l.length, least: Math.min(...gaps(l)), names: names(l), gains: [...new Set(l.map((x) => x.gain))] };
    step(20); take(); step(30); r.stands = feet(take()).length;
    p = fresh('MG', 21); step(10, 'right'); take(); step(40, 'right'); r.wall = feet(take()).length;
    // Every step while a foot is down in the picture.
    p = fresh('MG', 4); input._down('right'); step(12); take(); r.sync = true; for (let i = 0; i < 40; i++) { const down = Math.floor(p.animFrame) % 3 === 1; step(); if (feet(take()).length && !down) r.sync = false; }
    fresh('MG', 4); input._down('down'); step(80, 'right'); l = take(); r.crawl = { n: of(l, 'crawl').length, feet: feet(l).length };
    fresh(); step(25, 'jump'); step(60); l = take(); r.jump = l.map((x) => [x.name, x.t, +x.gain.toFixed(2)]);
    p = fresh(); p.y -= 14; p.onGround = false; step(20); r.hop = of(take(), 'land').map((x) => +x.gain.toFixed(2));
    // Up to a ledge, and onto it.
    p = fresh('MG', 21); Object.assign(p, { x: 22 * T - p.w, y: (floor / T - 6) * T - 12, vy: 1, onGround: false }); input._down('right');
    for (let i = 0; i < 20 && p.state !== 'ledgehang'; i++) step();
    r.hang = names(take()); input._up('right'); step(1, 'jump'); step(30); r.climb = take().map((x) => [x.name, x.gain]);
    // A hook into the ceiling, and one into nothing.
    p = fresh('MG', 5); input._down('up'); step(8, 'jump'); take(); step(1, 'special'); step(40); l = take(); r.hook = { fire: of(l, 'grappleFire').map((x) => x.gain), reel: of(l, 'grappleReel').length, gap: Math.max(...gaps(of(l, 'grappleReel'))), names: names(l) };
    p = fresh('MG', 14); input._down('up'); step(8, 'jump'); take(); step(1, 'special'); step(3); l = take(); r.miss = { fire: of(l, 'grappleFire').map((x) => x.gain), names: names(l) };
    // Into a hiding place and out, and what is left of it when it is shot to pieces.
    p = fresh(); g.level.tiles[floor / T - 1][10] = 7; step(30, 'up'); l = take(); r.hide = l.map((x) => [x.name, x.gain]); step(2); r.leaves = take().map((x) => [x.name, x.gain]);
    input._down('up'); step(25); take(); p.coverHp = 0; step(1); r.broken = names(take()); g.level.tiles[floor / T - 1][10] = 0;
    // A grenade: thrown, bouncing lower and lower, going off where it lies.
    p = fresh(); p.grenades = 1; step(1, 'grenade'); step(70); l = take(); r.grenade = l.map((x) => [x.name, +x.gain.toFixed(2)]); r.where = of(l, 'explode')[0]?.x - p.x;
    p = fresh('MG', 20); p.grenades = 1; step(1, 'grenade'); step(25); r.offWall = of(take(), 'grenadeBounce').length;
    return r;
});
check('running he is heard on the grating, once for each foot', body.run.n >= 5 && body.run.n <= 8 && body.run.least >= 8 && JSON.stringify(body.run.names) === '["stepMetal"]' && body.run.gains.length === 2 && body.sync, JSON.stringify(body.run));
check('and not when he stands or runs against a wall', !body.stands && body.wall <= 1, `${body.stands}, ${body.wall}`);
check('crawling he scrapes over it instead', body.crawl.n >= 2 && body.crawl.n <= 4 && !body.crawl.feet, JSON.stringify(body.crawl));
const down = body.jump.filter((x) => x[0] !== 'jump');
check('he lands on what is there, softer from a step than from a jump', body.jump[0][0] === 'jump' && body.jump[0][2] === 1 && down.length === 2 && down[0][0] === 'land' && down[1][0] === 'stepMetal' && down[0][1] === down[1][1] && down[0][2] === 1 && body.hop.length === 1 && body.hop[0] < 0.8 && body.hop[0] > 0.3, JSON.stringify([body.jump, body.hop]));
check('his hands catch a ledge, pull him up, his boot steps on it', JSON.stringify(body.hang) === '["ledgeGrab"]' && JSON.stringify(body.climb.slice(0, 2)) === '[["ledgeGrab",0.5],["stepMetal",1]]', JSON.stringify([body.hang, body.climb]));
check('the hook is fired and reels him in; a miss is only the shot', body.hook.fire.join() === '1' && body.hook.reel > 5 && body.hook.gap <= 7 && body.miss.fire.join() === '0.5' && none([...body.miss.names, ...body.hook.names], 'select', 'slide') && none(body.miss.names, 'grappleReel'), JSON.stringify([body.hook, body.miss]));
check('he rustles into cover and out, and it breaks with a crack', JSON.stringify(body.hide) === '[["coverIn",1]]' && JSON.stringify(body.leaves) === '[["coverIn",0.6]]' && has(body.broken, 'crateBreak'), JSON.stringify([body.hide, body.leaves, body.broken]));
const bounces = body.grenade.filter((x) => x[0] === 'grenadeBounce').map((x) => x[1]);
check('a grenade bounces lower and lower and goes off where it is', body.grenade[0][0] === 'grenadeThrow' && bounces.length >= 2 && bounces[1] < bounces[0] && bounces.length < 5 && body.where > 40 && body.offWall >= 1, `${JSON.stringify(body.grenade)}, ${Math.round(body.where)} px away`);

// ---- being hit ----
const hits = await page.evaluate(() => {
    const r = {}; let p, l;
    p = fresh('SHOTGUN'); p.hurt(1, 1, p.x + 40, p.y); step(30); l = take(); r.lost = l.map((x) => [x.name, x.t - l[0].t]).filter(([n]) => !/^(land|step)/.test(n));
    p = fresh(); p.hurt(1, 1, p.x + 40, p.y); step(30); r.hit = names(take());
    p = fresh(); step(40, 'shield'); r.up = take().map((x) => x.name);
    p = fresh(); input._down('shield'); step(5); take(); p.hurt(1, 1, p.x + 40, p.y); r.held = names(take()); step(15); p.hurt(3, 1, p.x + 40, p.y); r.burst = names(take()); step(320); r.again = of(take(), 'shieldUp').map((x) => x.gain);
    p = fresh(); p.rageUsedThisStage = false; p.hp = 2; p.hurt(1, 1, p.x + 40, p.y); step(2); r.rage = names(take()); for (let i = 0; i < 200; i++) { p.hurt(1, 1, p.x + 40, p.y); step(); } r.bounce = of(take(), 'ricochet').length;
    p = fresh(); p.hp = 1; p.secondChanceUsed = false; p.hurt(9, 1, p.x + 40, p.y); r.close = names(take()); step(60);
    p = fresh(); p.hp = 1; p.secondChanceUsed = true; p.hurt(9, 1, p.x + 40, p.y); step(60); l = take(); r.dies = l.map((x) => [x.name, x.t - l[0].t]);
    p = fresh(); p.y = window.__game.level.height + 90; step(60); r.pit = names(take());
    p = fresh(); p.hp = 1; p.pickup('LIFE'); r.life = names(take()); p.pickup('GRENADE'); r.grenades = names(take()); p.pickup('LASER'); r.laser = names(take());
    return r;
});
check('hit, he cries out, and his gun falls after that', JSON.stringify(hits.lost.map((x) => x[0])) === '["hurt","weaponLost"]' && hits.lost[1][1] >= 8 && hits.lost[1][1] <= 9 && none(hits.hit, 'weaponLost'), JSON.stringify(hits.lost));
check('the shield comes up once, takes a hit, bursts and is back', hits.up.join() === 'shieldUp' && hits.held.join() === 'shieldHit' && hits.burst.join() === 'shieldBreak' && hits.again.includes(0.5), JSON.stringify([hits.up, hits.held, hits.burst, hits.again]));
check('with his last heart he roars, and what hits him then bounces off', hits.rage.join() === 'rageRoar' && hits.bounce >= 3 && hits.bounce <= 6, `${hits.rage}, ${hits.bounce} times in 110 ticks`);
check('saved at the last moment, his heart is heard', has(hits.close, 'heartbeat', 'hurt'), hits.close.join(', '));
const fall = hits.dies.filter((x) => x[0] === 'bodyFall');
check('he dies, and then his body comes down', has(hits.dies.map((x) => x[0]), 'hurt', 'playerDeath') && fall.length === 1 && fall[0][1] > 20 && fall[0][1] < 45 && has(hits.pit, 'playerDeath') && none(hits.pit, 'bodyFall'), JSON.stringify(hits.dies));
check('a first-aid box, grenades and a gun are picked up like what they are', has(hits.life, 'pickup_health') && has(hits.grenades, 'pickup_ammo') && has(hits.laser, 'pickup_laser'), [hits.life, hits.grenades, hits.laser].join(' | '));

// ---- Bonzi, the floors, the edge of the picture ----
const rest = await page.evaluate(async () => {
    const g = window.__game, r = {}; let p, l;
    const { GROUND, BODY_SOUND } = await import('/src/player.js'), { HOW, INSTEAD } = await import('/src/recorded.js');
    // Up a ladder, through tall grass and through a pool: of steel and in the jungle.
    const build = (what, from, to, up) => { for (let c = from; c <= to; c++) for (const y of up) g.level.tiles[floor / T - y][c] = what; };
    build(3, 10, 10, [1, 2, 3, 4, 5]); fresh(); step(45, 'up'); r.steel = names(take());
    arena(1); build(3, 10, 10, [1, 2, 3, 4, 5]); fresh(); step(45, 'up'); r.wood = names(take());
    arena(1); build(10, 2, 20, [1, 2]); fresh('MG', 4); step(60, 'right'); r.grass = names(take());
    arena(1); build(5, 12, 18, [0]); fresh('MG', 9); input._down('right'); step(24); r.dry = names(take()); step(56); l = take(); r.pool = l.map((x) => x.name); step(25, 'jump'); step(20); r.outOfIt = of(take(), 'splash').map((x) => x.gain);
    arena(3);
    fresh('BANANA', 4, 'bonzi'); step(60, 'right'); r.waddle = take().filter((x) => /^step/.test(x.name)).length;
    p = fresh('BANANA', 12, 'bonzi'); step(1, 'jump'); step(70); r.leap = names(take());
    p.hurt(1, 1, p.x + 40, p.y); r.ape = names(take()); step(40); take();
    p = fresh('BANANA', 4, 'bonzi'); step(20, 'right'); input._down('right'); step(1, 'down', 'jump'); r.charge = names(take()); input._up('right'); step(40);
    p = fresh('BANANA', 19, 'bonzi'); step(1, 'shoot'); step(30); r.stick = names(take()); step(1, 'shoot'); r.one = names(take());
    p = fresh('BANANA', 19, 'bonzi'); step(1, 'shoot'); step(30); p.bullets.push({ ...p.bullets[0], hits: new Set() }); take(); step(1, 'shoot'); r.two = names(take());
    p = fresh('BANANA', 12, 'bonzi'); p.hp = 1; p.secondChanceUsed = true; p.hurt(9, 1, p.x + 40, p.y); step(60); r.apeDies = names(take());
    // Every platform stage: his step, a shot into its floor, a case on it, his step on a platform.
    r.floors = {};
    for (const n of [1, 2, 3, 4, 5, 8, 10, 11, 12, 13, 14, 15, 17, 18, 21, 24, 26, 27]) {
        arena(n);
        p = fresh('MG', 4); step(30, 'right'); step(10); l = take(); const walk = names(l).filter((x) => /^step/.test(x)).join('+');
        input._down('aimlock'); input._down('down'); step(3); step(1, 'shoot'); step(45); l = names(take());
        p = fresh('MG', 26); p.y = floor - 3 * T - p.h; p.onGround = false; step(20); take(); step(25, 'right');
        r.floors[n] = [walk, l.filter((x) => /^bullet/.test(x)).join('+'), l.includes('shellDrop') ? 'rings' : 'soft', names(take()).filter((x) => /^step/.test(x)).join('+')].join(' ');
    }
    arena(3);
    // Rockets that burst beside the picture, further out and far away, on both sides.
    const beside = (dx) => { p = fresh('HOMING', 15); p.bullets.push({ x: g.camera.viewX + 128 + dx, y: 60, vx: 0, vy: 0, life: 1, homing: true, weapon: 'HOMING', color: '#fff', hits: new Set() }); step(); return of(take(), 'rpgImpact').map((x) => ({ gain: +x.gain.toFixed(2), pan: +x.pan.toFixed(2) }))[0]; };
    r.edge = [0, 128, 230, 420, -230].map(beside);
    // BOSS PRACTICE ticks him itself and nobody else tells the mixer where the picture is.
    audio.look(-5000); g.player.update(g.level, g.camera); r.view = audio._view.x === g.camera.viewX;
    const src = await (await fetch('/src/audio.js')).text(), known = new Set([...src.matchAll(/^\s+case\s+'(\w+)'/gm)].map((m) => m[1]).concat(Object.keys(INSTEAD), Object.keys(HOW), [...audio._takes.keys()]));
    const asked = new Set([...every.map((x) => x.name), ...Object.values(BODY_SOUND).flatMap(Object.values), ...Object.values(GROUND).flatMap(Object.values).filter((x) => typeof x === 'string')]);
    r.unknown = [...asked].filter((n) => !known.has(n)); r.asked = asked.size;
    r.loud = [...new Set(every.filter((x) => x.gain > 1).map((x) => x.name))];
    return r;
});
check('ladders are of steel or of wood', rest.steel.join() === 'climbRung' && rest.wood.join() === 'stepWood', [rest.steel, rest.wood].join(' | '));
check('in tall grass nobody hears him', !rest.grass.length, rest.grass.join(', '));
check('through a pool he splashes and wades, and climbs out of it', has(rest.dry, 'stepGrass') && rest.pool.filter((n) => n === 'splash').length === 1 && rest.pool.filter((n) => n === 'wade').length >= 2 && none(rest.pool.slice(rest.pool.indexOf('splash')), 'stepGrass', 'land') && rest.outOfIt.join() === '0.5', JSON.stringify([rest.dry, rest.pool, rest.outOfIt]));
check('Bonzi treads slowly', rest.waddle >= 3 && rest.waddle <= 5, `${rest.waddle} steps in a second`);
check('Bonzi leaps, lands, charges and cries like a gorilla', rest.leap.join() === 'backdash,gorillaLand,stepMetal' && rest.ape.join() === 'gorillaHurt' && has(rest.charge, 'gorillaCharge') && none(rest.charge, 'slide') && has(rest.apeDies, 'gorillaDie') && none(rest.apeDies, 'hurt', 'bodyFall'), [rest.leap, rest.ape, rest.charge, rest.apeDies].join(' | '));
check('one of his bananas goes off alone, two in a row', has(rest.stick, 'bananaFire', 'bananaStick') && has(rest.one, 'bananaDetonate') && none(rest.one, 'bananaDetonateChain') && has(rest.two, 'bananaDetonateChain'), [rest.stick, rest.one, rest.two].join(' | '));
const moss = 'stepGrass bulletWood soft stepWood', stone = 'step bulletWall rings step', steel = 'stepMetal bulletMetal rings stepMetal', boards = 'stepWood bulletWood rings stepMetal', carpet = 'stepCarpet bulletWood soft stepWood';
const floors = { 1: moss, 2: stone, 3: steel, 4: 'stepWet bulletMetal rings stepMetal', 5: carpet, 8: boards, 10: boards, 11: stone, 12: steel, 13: stone, 14: steel, 15: moss, 17: moss, 18: stone, 21: stone, 24: steel, 26: carpet, 27: steel };
const odd = Object.keys(floors).filter((n) => rest.floors[n] !== floors[n]);
check('every stage sounds like its floor', !odd.length, odd.length ? odd.map((n) => `${n}: ${rest.floors[n]}`).join('; ') : `${Object.keys(floors).length} stages`);
const [mid, rim, out, far, left] = rest.edge;
check('what happens beside the picture is softer and on its side, far away silent', mid.gain === 1 && Math.abs(mid.pan) < 0.05 && rim.gain === 0.75 && out.gain < 0.5 && out.gain > 0.1 && out.pan > 0.5 && left.pan < -0.5 && far.gain === 0, JSON.stringify(rest.edge));
check('the mixer knows where the picture is wherever he plays', rest.view);
check('no sound is louder than it was cut', !rest.loud.length, rest.loud.join(', '));
check('every sound that is asked for exists', !rest.unknown.length, rest.unknown.join(', ') || `${rest.asked} names`);
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
console.log(fails.length ? `\nFAILED: ${fails.join('; ')}` : '\nall good');
process.exit(fails.length ? 1 : 0);
