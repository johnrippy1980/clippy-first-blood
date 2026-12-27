// R732: the corridor stages (6, 9, 19) and the mounted gun (25) sound like what is seen.
//
// One name used to stand for very different makers: the giant robot walked with Clippy's
// landing thump and threw with the click of his grenade, monitors died with a man's scream,
// every cleared room was announced by the roar of a boss, and a barrier that has to be jumped
// gave no warning. Hits and enemy fire came from the middle of the head at any distance.
//
// The stages are played through the game's own tick; what they ask the mixer for is written
// down with the tick, how loud and from which side.
// @probe-timeout 60000
import { chromium } from 'playwright';

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
const errors = [], fails = [];
page.on('pageerror', (e) => errors.push(e.message));
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`);
    if (!ok) fails.push(name);
};
await page.route('**/api/runs**', (route) => route.fulfill({ json: { ok: true, verified: true, entries: [] } }));
await page.goto('http://localhost:8765/?art=lazy', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__game?.scene === 'title', null, { timeout: 40000 });
await page.locator('#screen').click();
await page.evaluate(async () => {
    const { audio } = await import('/src/audio.js'), { input, input2 } = await import('/src/input.js');
    const { HOW, INSTEAD } = await import('/src/recorded.js'), { sprites } = await import('/src/sprites.js');
    const g = window.__game;
    window.requestAnimationFrame = () => 0;                  // the loop is ours now
    await new Promise((ok) => { setTimeout(ok, 60); });
    audio.unlock();
    let seed = 7;                                            // the same fight every time
    Math.random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    window.audio = audio; window.log = []; window.all = []; window.now = 0;
    const at = audio.sfxAt.bind(audio), plain = audio.sfx.bind(audio), from = audio.sfxFrom.bind(audio), prepare = audio.prepare.bind(audio);
    let inner = false, stage = 0, visit = 0, banks = new Set();
    const recipes = await (await fetch('/tools/sounds.json')).json(), recipe = (name) => recipes[HOW[name]?.like || name];
    // `level`: how loud it was cut and how far it is turned down, in dB
    const note = (name, gain, pan) => { const l = { name, gain, pan, level: recipe(name)?.loud + 20 * Math.log10(gain * (HOW[name]?.gain ?? 1)), at: now, stage, visit, banks }; log.push(l); all.push(l); };
    const quietly = (f) => { const was = inner; inner = true; try { return f(); } finally { inner = was; } };
    audio.sfx = (name, arg) => { if (!inner) note(name, 1, 0); return quietly(() => plain(name, arg)); };
    audio.sfxAt = (name, gain = 1, pan = 0, ...more) => { if (!inner) note(name, gain, pan); return quietly(() => at(name, gain, pan, ...more)); };
    audio.sfxFrom = (name, ...more) => { if (!inner) note(name, 1, 0); return quietly(() => from(name, ...more)); };
    audio.prepare = (...list) => { for (const b of list) if (b) banks.add(b); return prepare(...list); };
    // Arrive at a stage, in this room of it
    window.enter = (n, { room = 0, duo = false } = {}) => {
        g.coopMode = g.duoMode = duo; g.sharedLives = 3; banks = new Set(['common']); stage = n; visit++;
        g._startStage(n); g.transition = 0; g.transitionTarget = null; g.scene = n === 25 ? 'turretPlay' : 'fpsPlay';
        input.releaseAll(); input2.releaseAll();
        const e = g._fpsArena || g._turretArena;
        if (room) { e.segment = room; e.phase = 'fight'; e._loadSegment(room); }
        log.length = 0;
        return e;
    };
    // Play n ticks with these keys held, or until `on` says no. Returns what was heard.
    window.go = (n, keys = [], on = null) => {
        for (const k of keys) input.held.add(k);
        for (let i = 0; i < n && on?.(i) !== false; i++) { now++; g.tick(); input.endFrame(); }
        for (const k of keys) input.held.delete(k);
        return log.splice(0);
    };
    window.spare = (e, on = true) => { for (const p of e.players) p.iframes = on ? 1e9 : 0; };
    // A round, disk or syringe straight down on a player, dx pixels beside his middle
    window.shot = (e, p, dx = 0) => e.enemyBullets.push({ x: p.x + p.w / 2 + dx, y: p.y - 8, vx: 0, vy: 1.7, life: 240 });
    // Names that nothing plays, and those whose recording is not there in that stage
    const known = new Set([...(await (await fetch('/src/audio.js')).text()).matchAll(/^\s+case\s+'(\w+)'/gm)].map((m) => m[1]));
    window.wrong = () => ({
        unknown: [...new Set(all.filter((l) => !known.has(l.name) && !(l.name in INSTEAD)).map((l) => l.name))],
        absent: [...new Set(all.filter((l) => recipe(l.name) && !l.banks.has(recipe(l.name).bank)).map((l) => `${l.name} in stage ${l.stage}`))],
    });
    window.HOW = HOW;
    await sprites.load(['r729_crt_walk', 'r729_turret_gun', 'r729_turret_gun_bonzi']);
});
const list = (heard) => [...new Set(heard.map((l) => l.name))].join(', ');
const count = (heard, name) => heard.filter((l) => l.name === name).length;
const gains = (heard) => heard.map((l) => l.gain.toFixed(2)).join(' ');
// How far one sound stays below another, in dB, at its loudest
const below = (heard, name, gun) => Math.min(...heard.filter((l) => l.name === gun).map((l) => l.level)) - Math.max(...heard.filter((l) => l.name === name).map((l) => l.level));
const rising = (heard) => heard.every((l, i) => !i || l.gain >= heard[i - 1].gain);

// ---- a corridor, room by room: walls that shoot, men that run, the floor that bites ----
const office = await page.evaluate(() => {
    const r = {}, e = enter(6), p = e.player, side = [0, 1].map((i) => 128 + (e.turrets[i].originX - 128) * 0.45);
    spare(e); r.fax = go(200).filter((l) => l.name === 'faxRing');
    p.x = side[0] - 12; r.left = go(400, ['shoot'], () => e.turrets[0].alive);
    p.x = side[1] - 12; r.right = go(400, ['shoot'], () => e.turrets[1].alive);
    r.opens = go(80, [], () => e.segment === 0); r.room2 = e.segment;
    // The men: nobody shoots, they run all the way
    r.men = go(330, [], () => e.grunts.some((k) => k.alive));
    const man = (near) => { e.phase = 'fight'; e._loadSegment(1); log.length = 0; p.x = 116; go(near, []); return go(200, ['shoot'], () => e.grunts[1].alive); };
    r.far = man(50); r.near = man(240);
    return r;
});
check('his rifle rings on the machine on the wall, from its side', count(office.left, 'bulletMetal') >= 3 && office.left.filter((l) => /bulletMetal|bossHit|explode/.test(l.name)).every((l) => l.pan < -0.1 && l.gain < 0.95) && office.right.filter((l) => /bulletMetal|bossHit|explode/.test(l.name)).every((l) => l.pan > 0.1), list(office.left));
check('hits stay well below the shot', count(office.left, 'mg') >= 6 && below(office.left, 'bulletMetal', 'mg') >= 6 && below(office.near, 'hit', 'mg') >= 6, `${below(office.left, 'bulletMetal', 'mg').toFixed(1)} and ${below(office.near, 'hit', 'mg').toFixed(1)} dB`);
check('the fax machines ring left and right', office.fax.some((l) => l.pan < -0.1) && office.fax.some((l) => l.pan > 0.1) && office.fax.every((l) => l.gain < 0.95), office.fax.map((l) => l.pan.toFixed(2)).join(' '));
check('a cleared room opens a door, no boss roars', count(office.opens, 'roomOpen') === 1 && !count(office.opens, 'bossEntrance') && office.room2 === 1, list(office.opens));
const shouts = office.men.filter((l) => l.name === 'suitShout'), feet = office.men.filter((l) => l.name === 'stepCarpet');
check('each man shouts once as he starts, from his side', shouts.length === 3 && shouts[0].pan < -0.1 && shouts[2].pan > 0.1, shouts.map((l) => `${l.at - shouts[0].at}: ${l.pan.toFixed(2)}`).join(', '));
check('three men sound like three, on carpet', feet.length >= 40 && feet.every((l, i) => !i || l.at - feet[i - 1].at >= 2) && !count(office.men, 'step'), `${feet.length} steps`);
const disks = office.men.filter((l) => l.name === 'typewriter');
check('they throw their disks from where they run', disks.length >= 3 && disks.some((l) => l.pan < -0.05) && disks.some((l) => l.pan > 0.05) && disks.every((l) => l.gain <= 1), disks.map((l) => l.pan.toFixed(2)).join(' '));
check('and come nearer', Math.min(...feet.map((l) => l.gain)) < 0.3 && Math.max(...feet.map((l) => l.gain)) > 0.9, `${Math.min(...feet.map((l) => l.gain)).toFixed(2)} to ${Math.max(...feet.map((l) => l.gain)).toFixed(2)}`);
const dies = [office.far, office.near].map((h) => h.find((l) => l.name === 'enemyDie'));
check('one shot far away dies softer than one close by', dies[0]?.gain < 0.8 && dies[1]?.gain > dies[0]?.gain + 0.15, gains(dies.filter(Boolean)));

const floor = await page.evaluate(() => {
    const r = {}, e = enter(6, { room: 2 }), p = e.player;
    e.turrets.forEach((t) => { t.fireT = -1e9; });
    r.barrier = go(330);
    // In the last room he runs by himself, and on through the door
    const last = (n) => { const a = enter(n, { room: 3 }); const run = go(180); return { run, out: go(119), phase: a.phase }; };
    r.office = last(6); r.hall = last(9);
    // One heart left, then none, then no life either
    const d = enter(6), q = d.player; d.turrets.forEach((t) => { t.fireT = -1e9; });
    q.hp = 2; shot(d, q); r.rage = go(20); go(60); shot(d, q); r.glance = go(20);
    q.rageFrames = 0; q.iframes = 0; shot(d, q); r.death = go(20);
    q.lives = 0; q.hp = 1; q.iframes = 0; shot(d, q); r.last = go(20); r.over = window.__game.transitionTarget;
    const k = enter(9); spare(k); r.keynote = go(200, ['right']);
    const w = enter(6); w.turrets.forEach((t) => { t.fireT = -1e9; }); shot(w, w.player, -15); r.miss = go(60);
    return r;
});
const warn = floor.barrier.filter((l) => l.name === 'barrierCharge'), pulse = floor.barrier.filter((l) => l.name === 'electricalSpark'), shock = floor.barrier.filter((l) => l.name === 'electrocute');
check('the barrier warns 27 ticks before every pulse', pulse.length >= 2 && pulse.every((l, i) => l.at - warn[i]?.at === 27), pulse.map((l, i) => l.at - warn[i]?.at).join(', '));
const drowned = below([...office.left, ...floor.barrier], 'barrierCharge', 'mg');
check('and held fire does not drown the warning', drowned <= 6, `${drowned.toFixed(1)} dB below a shot`);
check('and its shock is electric, no thunderclap', shock.length >= 1 && shock[0].at === pulse[0].at && count(floor.barrier, 'playerHit') === shock.length && !count(floor.barrier, 'thunder'), list(floor.barrier));
const steps = (heard) => heard.filter((l) => /^step/.test(l.name)).length;
check('he is heard running to the last door and through it', steps(floor.office.run) >= 11 && steps(floor.office.out) >= 7 && steps(floor.hall.run) >= 11, `${steps(floor.office.run)} and ${steps(floor.office.out)} steps`);
check('the lift opens at the end of the office', count(floor.office.out, 'liftDoor') === 1 && !count(floor.hall.out, 'liftDoor'), list(floor.office.out));
const lamps = floor.keynote.filter((l) => l.name === 'projectorShot');
check('in the keynote projectors shoot, no fax rings, and he runs on carpet', lamps.some((l) => l.pan < -0.1) && lamps.some((l) => l.pan > 0.1) && !count(floor.keynote, 'faxRing') && count(floor.keynote, 'stepCarpet') >= 10, list(floor.keynote));
const crowd = [...floor.hall.run, ...floor.hall.out].filter((l) => l.name === 'crowdMurmur');
check('the crowd of the keynote swells', crowd.length > 15 && rising(crowd) && crowd.at(-1).gain > 2.5 * crowd[0].gain, `${crowd[0]?.gain.toFixed(1)} to ${crowd.at(-1)?.gain.toFixed(1)}`);
check('RAGE is his roar, not a blast', count(floor.rage, 'rageRoar') === 1 && count(floor.rage, 'powerup') === 1 && !floor.rage.some((l) => /explo/.test(l.name)), list(floor.rage));
check('and then rounds glance off him', count(floor.glance, 'ricochet') === 1 && !count(floor.glance, 'playerHit'), list(floor.glance));
check('a life lost is heard, the last one too', [floor.death, floor.last].every((h) => count(h, 'playerDeath') === 1 && count(h, 'bodyFall') === 1) && floor.over === 'gameOver', list(floor.last));
check('a near miss whistles past the ear it is nearer to', floor.miss.find((l) => l.name === 'whizz')?.pan < -0.4, String(floor.miss.find((l) => l.name === 'whizz')?.pan));

// ---- the lab: creatures that are no men, and an old man who is no machine ----
const lab = await page.evaluate(() => {
    const r = {}, e = enter(19), p = e.player; spare(e);
    r.wet = go(60, ['right']); r.duct = go(120);
    e.segment = 1; e._loadSegment(1); p.x = 116; r.creature = go(300, ['shoot'], () => e.grunts[1].alive); r.grate = go(40, ['left']);
    e.segment = 3; e.grunts = []; e._loadSegment(3); r.arrives = log.splice(0); r.quiet = audio._bossMix; r.arrives.push(...go(90));
    p.x = 116; for (const s of e.shields) s.hp = 1e6;
    r.safe = go(180, ['shoot']);
    for (const s of e.shields) s.hp = 1;
    r.orbs = go(600, ['shoot'], () => e.shields.some((s) => s.alive));
    r.open = go(170, ['shoot'], () => e.core.hp > 3);
    e.core.hp = 1e6; r.long = go(240, ['shoot']); e.core.hp = 1;
    r.end = go(60, ['shoot'], () => e.phase === 'boss'); r.end.push(...go(200)); r.loud = audio._bossMix;
    return r;
});
check('the tunnel is wet, the lab is steel', count(lab.wet, 'stepWet') >= 4 && !count(lab.wet, 'stepMetal') && count(lab.grate, 'stepMetal') >= 3 && !count(lab.grate, 'stepWet'), `${list(lab.wet)} | ${list(lab.grate)}`);
check('its turrets are guns', count(lab.duct, 'enemyTurret') >= 2 && !count(lab.duct, 'faxRing'), list(lab.duct));
check('its creatures neither shout nor die like men', count(lab.creature, 'enemySpot') >= 1 && count(lab.creature, 'cloneDie') === 1 && !lab.creature.some((l) => /suitShout|enemyDie/.test(l.name)), list(lab.creature));
check('the doctor laughs when he comes, the music steps back', count(lab.arrives, 'bossSpotted') === 1 && count(lab.arrives, 'doctorLaugh') === 1 && lab.quiet && !lab.loud, list(lab.arrives));
const rang = lab.safe.filter((l) => l.name === 'ricochet');
check('behind his orbs shots ring off him, four a second at most', rang.length >= 3 && rang.every((l, i) => !i || l.at - rang[i - 1].at >= 15) && !lab.safe.some((l) => /^hit$|doctorPain/.test(l.name)), `${rang.length} in 3 s`);
check('an orb breaks like glass', count(lab.orbs, 'orbBreak') === 3 && !count(lab.orbs, 'bossHit'), list(lab.orbs));
const cries = [...lab.open, ...lab.long].filter((l) => l.name === 'doctorPain');
check('then he cries out, though not at every hit', count(lab.long, 'hit') >= 15 && cries.length >= 3 && cries.every((l, i) => !i || l.at - cries[i - 1].at >= 60) && !count(lab.long, 'ricochet'), `${cries.length} cries, ${count(lab.long, 'hit')} hits`);
const tells = lab.long.filter((l) => l.name === 'bossChargeTell'), volleys = lab.long.filter((l) => l.name === 'enemyCore' && l.at > tells[0]?.at);
check('every volley of syringes is announced, and held fire does not drown it', volleys.length >= 3 && volleys.every((l, i) => l.at - tells[i].at === 20) && below(lab.long, 'bossChargeTell', 'mg') <= 6, `${volleys.map((l, i) => l.at - tells[i].at).join(', ')} ticks before, ${below(lab.long, 'bossChargeTell', 'mg').toFixed(1)} dB below a shot`);
const blasts = lab.end.filter((l) => l.name === 'explode'), won = lab.end.find((l) => l.name === 'bossDefeated');
check('he screams once, five blasts, then the victory', count(lab.end, 'bossDie') === 1 && blasts.length === 5 && won?.at > blasts[4].at, `${blasts.length} blasts, won ${won?.at - blasts[0]?.at} ticks after the first`);

// ---- two players: the ape has a voice of his own ----
const two = await page.evaluate(() => {
    const e = enter(6, { duo: true }), [, b] = e.players, r = {}; e.turrets.forEach((t) => { t.fireT = -1e9; });
    e.players[0].x = 12; b.x = 180; b.hp = 3; shot(e, b); r.hurt = go(20); b.iframes = 0; shot(e, b); r.rage = go(20);
    b.rageFrames = 0; b.iframes = 0; shot(e, b); r.down = go(20);
    return r;
});
check('Bonzi suffers, rages and falls as an ape', count(two.hurt, 'gorillaHurt') === 1 && count(two.rage, 'bonziTagIn') === 1 && count(two.down, 'gorillaDie') === 1 && two.down.find((l) => l.name === 'playerDeath')?.gain === 0.5 && !Object.values(two).flat().some((l) => /playerHit|rageRoar|bodyFall/.test(l.name)), [two.hurt, two.rage, two.down].map(list).join(' | '));

// ---- the mounted gun ----
const gun = await page.evaluate(async () => {
    const { input } = await import('/src/input.js'), r = {}, e = enter(25), p = e.player; spare(e);
    r.start = go(90);
    // At where he will be when the round has flown there
    const aim = (m) => { const t = m.t + 18 * m.speed; p.aimX = 128 + (24 + m.lane * 208 - 128) * t; p.aimY = 64 + 132 * t - 24 * (0.32 + 0.68 * t * t); };
    // One comes all the way, the next are shot far away and close by
    r.walk = go(400, [], () => !e.monsters.some((m) => m.t > 0.97));
    e.monsters.length = 0; e.waveSpawned = 9; p.heat = 0;
    const kill = (t) => { e.monsters.length = 0; e._spawnMonster({ hpMul: 1, speedMul: 1 }); const m = e.monsters[0]; m.t = t; m.lane = 0.9; m.hp = 3; e.waveIdx = 0; e.waveSpawned = 0; e.waveBreakT = 1e6; aim(m); return go(120, ['shoot'], () => { aim(m); return m.alive; }); };
    r.far = kill(0.1); r.near = kill(0.85);
    e.monsters.length = 0; p.heat = 0; go(60);
    r.hot = go(500, ['shoot'], () => !p.overheated); const from = now; input.pressed.add('shoot'); r.dead = go(1); r.cool = go(200, [], () => p.overheated); r.locked = now - from;
    return r;
});
check('the big gun is no rifle', count(gun.far, 'mgMounted') >= 3 && !gun.far.some((l) => /^mg$/.test(l.name)), list(gun.far));
check('it is made ready before the first wave', count(gun.start, 'mgReady') === 1, list(gun.start));
const walk = gun.walk.filter((l) => l.name === 'stepMetal');
check('monitors walk up the hall, louder and louder, humming', walk.length >= 6 && Math.max(...walk.map((l) => l.gain)) > 2.5 * walk[0].gain && count(gun.walk, 'crtHum') >= 1 && !count(gun.walk, 'enemyGrowl'), `${walk.length} steps, ${gains(walk.slice(0, 1))} to ${Math.max(...walk.map((l) => l.gain)).toFixed(2)}`);
const wrecks = [gun.far, gun.near].map((h) => h.find((l) => l.name === 'dieMonitor'));
check('they crack and break like glass and plastic, softer from afar', [gun.far, gun.near].every((h) => count(h, 'crtHit') >= 1 && !h.some((l) => /^hit$|enemyDie|bossHit/.test(l.name))) && wrecks[1]?.gain > wrecks[0]?.gain + 0.1 && wrecks[1]?.pan > 0.3, gains(wrecks.filter(Boolean)));
const brass = gun.hot.filter((l) => l.name === 'shellDrop');
check('brass falls, eight a second at most', brass.length >= 8 && brass.every((l, i) => !i || l.at - brass[i - 1].at >= 8), `${brass.length} cases, ${count(gun.hot, 'mgMounted')} shots`);
const ready = gun.cool.find((l) => l.name === 'mgReady');
check('an overheated gun hisses, and slams ready as it cools down', count(gun.hot, 'mgOverheat') === 1 && count(gun.cool, 'mgReady') === 1 && !count(gun.cool, 'select') && count(gun.dead, 'grenadeFail') === 1, `free after ${gun.locked} ticks, ready heard at ${ready?.at - gun.hot.at(-1).at}`);

const bomb = await page.evaluate(async () => {
    const { input } = await import('/src/input.js'), e = window.__game._turretArena, p = e.player, r = {};
    log.length = 0; p.grenades = 1; input.pressed.add('grenade'); r.thrown = go(40); input.pressed.add('grenade'); r.none = go(5);
    return r;
});
check('a grenade goes off, an empty hand clicks', count(bomb.thrown, 'grenadeThrow') === 1 && count(bomb.thrown, 'explode') === 1 && count(bomb.none, 'grenadeFail') === 1, `${list(bomb.thrown)} | ${list(bomb.none)}`);

// ---- CRTRON ----
const boss = await page.evaluate(async () => {
    const wait = (ms) => new Promise((ok) => { setTimeout(ok, ms); }), r = {}, e = enter(25), p = e.player;
    for (let i = 0; i < 200 && !audio.isRecorded('bsodCharge'); i++) await wait(50);
    e._introT = 0; e.waveIdx = 4; e.waveBreakT = 1; spare(e); r.comes = go(92); const v = e.voltron;
    v.attackCD = 1e9; r.stands = go(240);
    // What he throws: into the gun, on the sandbags, shot down
    const at = (x) => { e._throwAt = () => x; e.bossProjectiles.length = 0; v._throwingArmT = 0; e._voltronThrowMouse(); };
    spare(e, false); at(128); r.hits = go(120, [], () => e.bossProjectiles.length > 0); r.hits.push(...go(1));
    spare(e); at(30); r.misses = go(160, [], () => e.bossProjectiles.length > 0); r.misses.push(...go(1));
    at(60); r.downed = go(100, ['shoot'], () => { const o = e.bossProjectiles[0]; if (o) { p.aimX = o.x; p.aimY = o.y; } return !!o; }); r.downed.push(...go(1));
    // Held fire on him, and half of his health gone
    p.aimX = 128; p.aimY = 100; p.heat = 0; r.fire = go(120, ['shoot']); p.heat = 0; v.hp = Math.floor(v.maxHp / 2); r.half = go(2);
    // The blue wave: once in full, once broken off
    e.bullets.length = 0; go(60); v.attackIdx = 2; v.attackCD = 1; spare(e, false); r.wave = go(62); v.attackCD = 1e9; spare(e); go(30);
    v.attackIdx = 2; v.attackCD = 1; r.broken = go(1); v.attackCD = 1e9;
    for (let i = 0; i < 40 && !audio._voice.get('bsodCharge'); i++) await wait(25);
    await wait(120); r.whine = audio._voice.get('bsodCharge')?.level.gain.value;
    r.broken.push(...go(59, ['shoot'])); await wait(250); r.after = audio._voice.get('bsodCharge')?.level.gain.value; r.broken.push(...go(20));
    // The rig goes down, with a life left and without
    p.hp = 1; p.heat = 0; r.heart = go(110); spare(e, false); p.lives = 1; at(128); r.down = go(130, [], () => e._rigRepairT <= 0); r.repair = go(60);
    e.bossProjectiles.length = 0; v.hp = 1; spare(e); r.end = go(60, ['shoot'], () => v.hp > 0); r.end.push(...go(186)); r.phase = e.phase;
    const f = enter(25); f._introT = 0; f.player.lives = 0; f.player.hp = 1; f._bossProjectileHit({ x: 128, damage: 1 }); r.last = log.splice(0); r.over = window.__game.transitionTarget;
    return r;
});
const tread = boss.comes.filter((l) => l.name === 'crtronStep');
check('CRTRON is heard walking up the hall', count(boss.comes, 'bossEntrance') === 1 && tread.length >= 4 && rising(tread) && tread[0].gain < 0.5 && tread.at(-1).gain > 0.8, gains(tread));
check('with steps of his own', count(boss.stands, 'crtronStep') >= 3 && !boss.stands.some((l) => /^land$|metalCreak/.test(l.name)), list(boss.stands));
check('a monitor thrown into the gun: his arm, the crash, the grunt', count(boss.hits, 'crtronThrow') === 1 && count(boss.hits, 'rigHit') === 1 && count(boss.hits, 'playerHit') === 1 && !count(boss.hits, 'grenadeThrow') && Math.abs(boss.hits.find((l) => l.name === 'crtronThrow').pan) > 0.1, list(boss.hits));
check('on the sandbags it bursts, softer and off to the side', count(boss.misses, 'crtSmash') === 1 && boss.misses.find((l) => l.name === 'crtSmash').gain < 0.7 && boss.misses.find((l) => l.name === 'crtSmash').pan < -0.3, list(boss.misses));
check('shot down it bursts out loud', count(boss.downed, 'crtSmash') === 1 && boss.downed.find((l) => l.name === 'crtSmash').gain === 1, list(boss.downed));
const plastic = boss.fire.filter((l) => l.name === 'crtronHit');
check('held fire cracks on him, ten a second at most', plastic.length >= 8 && plastic.every((l, i) => !i || l.at - plastic[i - 1].at >= 6) && !boss.fire.some((l) => /bossHit|^hit$/.test(l.name)), `${plastic.length} in 2 s`);
check('his gun stands out above what it hits', below(gun.near, 'crtHit', 'mgMounted') >= 6 && below(boss.fire, 'crtronHit', 'mgMounted') >= 6, `${below(gun.near, 'crtHit', 'mgMounted').toFixed(1)} dB`);
check('at half his health he roars', count(boss.half, 'crtronRoar') === 1 && !count(boss.half, 'bossChargeTell'), list(boss.half));
const whine = boss.wave.find((l) => l.name === 'bsodCharge'), blast = boss.wave.find((l) => l.name === 'bsodBlast');
check('the blue wave charges for a second, then breaks', blast?.at - whine?.at === 59 || blast?.at - whine?.at === 60, `${blast?.at - whine?.at} ticks`);
check('broken off it dies away and never comes', count(boss.broken, 'bsodAbort') === 1 && !boss.broken.some((l) => /bsodBlast|comboBreak/.test(l.name)), list(boss.broken));
check('and the rising whine stops with it', boss.whine > 0.3 && boss.after < boss.whine / 20, `${boss.whine} to ${boss.after?.toFixed(3)}`);
const beats = boss.heart.filter((l) => l.name === 'heartbeat');
check('the last heart beats', beats.length === 2 && beats[1].at - beats[0].at === 50, `${beats.length}`);
const fell = boss.down.find((l) => l.name === 'rigDown'), again = boss.repair.find((l) => l.name === 'mgReady');
check('the gun breaks down and is made ready again', count(boss.down, 'playerDeath') === 1 && again?.at - fell?.at > 30 && count(boss.repair, 'respawn') === 1, `${again?.at - fell?.at} ticks later`);
check('the last life lost is heard here too', count(boss.last, 'playerDeath') === 1 && count(boss.last, 'rigDown') === 1 && boss.over === 'gameOver', list(boss.last));
const stamp = boss.end.find((l) => l.name === 'rankStamp'), death = boss.end.find((l) => l.name === 'crtron_death');
check('he dies once, is stamped, and the line is held', count(boss.end, 'crtron_death') === 1 && stamp?.at - death?.at > 90 && count(boss.end, 'bossDefeated') === 1 && !count(boss.end, 'secretFound') && boss.phase === 'clear', list(boss.end));

// ---- all of it together ----
const sum = await page.evaluate(() => {
    // Loops: the longest pause between two requests while a stage goes on, in seconds
    const gaps = {};
    for (const [name, how] of Object.entries(HOW)) {
        if (!how.loop) continue;
        for (const stage of [6, 9, 19, 25]) {
            const asked = all.filter((l) => l.stage === stage && l.name === name);
            const gap = Math.max(0, ...asked.slice(1).map((l, i) => (l.visit === asked[i].visit ? (l.at - asked[i].at) / 60 : 0)));
            if (asked.length > 1) gaps[`${name} ${stage}`] = [gap, how.hold];
        }
    }
    const second = {}; for (const l of all) { const k = Math.floor(l.at / 60); second[k] = (second[k] || 0) + 1; }
    return { ...wrong(), gaps, most: Math.max(...Object.values(second)), over: all.filter((l) => (l.gain > 1 && !['crowdMurmur', 'barrierCharge', 'electricalSpark', 'bossChargeTell'].includes(l.name)) || !(Math.abs(l.pan) <= 1)).map((l) => `${l.name} ${l.gain}/${l.pan}`), asked: all.length };
});
check('no name that does not exist', !sum.unknown.length && sum.asked > 1000, sum.unknown.join(', ') || `${sum.asked} requests`);
check('every recording lies in a package this stage has', !sum.absent.length, sum.absent.join(', '));
check('loops are asked for before they die away', Object.keys(sum.gaps).length >= 5 && Object.values(sum.gaps).every(([gap, hold]) => gap <= hold), Object.entries(sum.gaps).map(([n, [gap, hold]]) => `${n}: ${gap.toFixed(2)} of ${hold}`).join(', '));
check('nothing but the warnings and that crowd is pushed beyond the level it was cut to', !sum.over.length, sum.over.slice(0, 4).join(', '));
check('no wall of noise', sum.most <= 50, `${sum.most} requests in the busiest second`);
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
console.log(fails.length ? `\nFAILED: ${fails.join('; ')}` : '\nall good');
process.exit(fails.length ? 1 : 0);
