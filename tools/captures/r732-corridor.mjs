// R732: the first-person stages (23 BLOCK 11, 16 FLOOR 11) sound like what they show.
//
// Clones without a gun fired one, Dr. Spindler's two submachine guns were a single shot of the
// hero's own, a steel drum cried out in pain, a man died as an explosion, wooden doors hissed
// like steel ones, and every three seconds somebody jumped into water that is not there.
//
// The game is stepped by hand and played through its own code. What it asks the mixer for is
// written down: when, how loud, from which side, how muffled, and how far away it was.
// @probe-timeout 60000
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const fails = [];
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) fails.push(name);
};
await page.route('**/api/runs**', (route) => route.fulfill({ json: { ok: true, verified: true, entries: [] } }));
await page.goto('http://localhost:8765/?art=lazy', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__game?.scene === 'title', null, { timeout: 40000 });
await page.evaluate(async () => {
    const { audio } = await import('/src/audio.js');
    const { input } = await import('/src/input.js');
    const { sprites } = await import('/src/sprites.js');
    const { stageArt } = await import('/src/art.js');
    const { HOW } = await import('/src/recorded.js');
    await sprites.load([...stageArt(16), ...stageArt(23)]);
    const g = window.__game;
    let live = false, inner = false, place = null;
    g.isShellModalOpen = () => !live;                // the real loop stands still
    window.HOW = HOW; window.input = input; window.log = []; window.all = []; window.now = 0;
    const note = (name, gain = 1, pan = 0, dull = 0) => { const l = { at: now, t: g._doomEngine?.t, name, gain, pan, dull, ...place }; log.push(l); if (g.scene === 'doomPlay') all.push(l); };
    const at = audio.sfxAt.bind(audio), plain = audio.sfx.bind(audio);
    audio.sfxAt = (name, gain, pan, arg, dull) => { note(name, gain, pan, dull); inner = true; try { at(name, gain, pan, arg, dull); } finally { inner = false; } };
    audio.sfx = (name, arg) => { if (!inner) note(name); return plain(name, arg); };
    audio.sfxFrom = (name) => note(`sfxFrom ${name}`);
    window.tick = (n = 1, ...keys) => { for (let i = 0; i < n; i++) { for (const k of keys) input.held.add(k); now++; live = true; g.tick(); live = false; input.endFrame(); } for (const k of keys) input.held.delete(k); };
    window.press = (key) => { input.pressed.add(key); input.held.add(key); tick(); input.held.delete(key); };
    window.take = () => log.splice(0);
    window.names = () => [...new Set(take().map((l) => l.name))];
    // A stage after the opening turn with nobody in it but these, and the hero in the long
    // corridor of row 20, looking east. `ahead` puts something in front of him.
    window.stage = (n, foes = [], hero = {}) => {
        g.coopMode = g.duoMode = false; g._startStage(n); g.transition = 0; g.transitionTarget = null; g.scene = 'doomPlay';
        input.releaseAll(); input.pointerLocked = false; input.activeDevice = 'keyboard';
        const d = window.d = g._doomEngine, heard = d._heard.bind(d);
        d._introT = 0; d.t = 602; d._ambience = []; d._bossIntroFired = true;
        Object.assign(d.player, { x: 8.5, y: 20.5, angle: 0 }, hero);
        d.entities = foes;
        d._heard = (name, from, how) => { const p = d.player, far = Math.hypot(from.x - p.x, from.y - p.y); place = { far, walled: far > 1 && !d._hasLOS(p.x, p.y, from.x, from.y) }; try { heard(name, from, how); } finally { place = null; } };
        take();
        return d;
    };
    window.ahead = (k, o) => ({ alive: true, x: 8.5 + k, y: 20.5, ...o });
    window.clone = (k, o) => ahead(k, { kind: 'clone', hp: 4, maxHp: 4, fireCD: 1e9, hitFlash: 0, _alerted: true, _breathT: 1e9, ...o });
    window.doctor = (k, o) => ahead(k, { kind: 'boss', hp: 1000, maxHp: 1000, fireCD: 1e9, hitFlash: 0, _breathT: 1e9, ...o });
    window.arm = (i) => { const w = Object.values(d.player.weapons)[i]; w.owned = true; if (w.ammo !== Infinity) w.ammo = 50; d.player.weaponIdx = i; };
    window.when = (list, name) => list.filter((l) => l.name === name).map((l) => l.t);
    window.gaps = (times) => times.slice(1).map((t, i) => t - times[i]);
});
const has = (list, ...want) => want.every((w) => list.includes(w));
const free = (list, ...bad) => !bad.some((w) => list.includes(w));
const say = (list) => [...new Set(list)].join(', ');

// ---- clones ----
const clones = await page.evaluate(() => {
    const r = {};
    // Round the corner, before it has seen him
    stage(23); let hid = null;
    for (let y = 16; y < 25 && !hid; y++) for (let x = 5; x < 13 && !hid; x++) if (!d._solidAt(x + 0.5, y + 0.5) && Math.hypot(x - 8, y - 20) < 5 && !d._hasLOS(8.5, 20.5, x + 0.5, y + 0.5)) hid = { x: x + 0.5, y: y + 0.5 };
    d.entities = [{ kind: 'clone', alive: true, ...hid }]; tick(900); r.asleep = take().filter((l) => l.name !== 'fluorescent');
    // It sees him, comes and spits
    stage(23, [ahead(8, { kind: 'clone' })]); tick(1); r.sight = names(); tick(40); take();
    let shots = 0; const spit = d._enemyAttack.bind(d); d._enemyAttack = (...a) => { shots++; spit(...a); };
    d.player.maxHp = d.player.hp = 99; tick(300); const l = take(); r.comes = [...new Set(l.map((x) => x.name))]; r.shots = shots; r.spits = when(l, 'cloneSpit').length; r.steps = gaps(when(l, 'cloneStep'));
    const loud = (n) => { stage(n, [clone(3)]); tick(40); return take().find((x) => x.name === 'cloneStep'); }; r.stone = loud(23); r.carpet = loud(16);
    // Four seconds of machine gun into one that does not fall
    stage(23, [clone(3, { hp: 9999, maxHp: 9999 })]); tick(240, 'shoot'); const under = take(); r.cries = gaps(when(under, 'enemyPain')); r.hits = when(under, 'hit').length;
    stage(23, [clone(3)]); tick(40, 'shoot'); r.dies = take().map((x) => x.name);
    return r;
});
check('a sleeping clone is heard breathing round the corner, softly', clones.asleep.length >= 1 && clones.asleep.length <= 4 && clones.asleep.every((l) => l.name === 'enemyGrowl' && l.gain < 0.4 && l.dull > 0.5), `${clones.asleep.length} in 15 seconds, ${clones.asleep.map((l) => l.gain.toFixed(2)).join(' ')}`);
check('it snarls when it sees him', has(clones.sight, 'enemySpot'), say(clones.sight));
check('it walks on wire and spits, once for each shard: no shoe on a grating, no gun', has(clones.comes, 'cloneStep', 'cloneSpit') && free(clones.comes, 'stepMetal', 'enemyShoot', 'mg') && clones.shots >= 2 && clones.spits === clones.shots, `${clones.shots} shards, ${clones.spits} spits; ${say(clones.comes)}`);
check('its steps are a walk, softer on carpet', clones.steps.length > 4 && Math.min(...clones.steps) >= 20 && clones.carpet.gain < 0.8 * clones.stone.gain && clones.carpet.dull > clones.stone.dull + 0.2, `every ${Math.min(...clones.steps)} to ${Math.max(...clones.steps)} ticks, ${clones.stone.gain.toFixed(2)} on stone, ${clones.carpet.gain.toFixed(2)} on carpet`);
check('under fire it cries four times a second at most', clones.cries.length >= 5 && Math.min(...clones.cries) >= 15 && clones.hits > 30, `${clones.cries.length + 1} cries, ${clones.hits} hits in four seconds`);
check('and dies as what it is', clones.dies.filter((n) => n === 'cloneDie').length === 1 && free(clones.dies, 'enemyDie', 'die'), say(clones.dies));

// ---- Dr. Spindler ----
const doctors = await page.evaluate(() => [23, 16].map((n) => {
    const g = window.__game, r = { n }, safe = () => { d.player.maxHp = d.player.hp = 99; };
    // They meet: the card, then he laughs
    stage(n, [doctor(4)]); d._bossIntroFired = false; safe(); tick(1); r.card = g.scene; r.early = names().includes('doctorLaugh');
    for (let i = 0; i < 900 && g.scene === 'bossIntro'; i++) { if (i % 40 === 39) input.pressed.add('shoot'); tick(); } take(); tick(2); r.laugh = names().includes('doctorLaugh') && g.scene === 'doomPlay';
    // His guns: a warning before every burst
    stage(n, [doctor(5, { fireCD: 5 })]); safe(); tick(400); const guns = take(); r.guns = [...new Set(guns.map((l) => l.name))];
    const [warn, burst] = n === 23 ? ['uziRack', 'uziBurst'] : ['minigunSpin', 'minigunBurst'];
    r.warned = when(guns, burst).map((t, i) => t - when(guns, warn)[i]); r.left = when(guns, warn).length - r.warned.length;
    // Fifteen shots a second into him, past half his health
    stage(n, [doctor(4, { hp: 160, maxHp: 200 })]); safe(); tick(600, 'shoot'); const hurt = take(), voice = hurt.filter((l) => /^doctor/.test(l.name));
    r.said = voice.map((l) => l.name); r.rage = when(hurt, 'doctorRage'); r.talk = gaps(voice.map((l) => l.t)).filter((_, i) => voice[i + 1].name !== 'doctorRage'); r.after = voice.filter((l) => l.t > r.rage[0] && l.t < r.rage[0] + 60).length; r.struck = [...new Set(hurt.map((l) => l.name))];
    // Left alone he walks, or rolls, and chuckles
    stage(n, [doctor(8, { _breathT: 30 })]); safe(); tick(240); r.alone = names();
    // The rush in his second phase: after the burst, or nobody would hear it
    if (n === 16) { stage(n, [doctor(7, { hp: 40, maxHp: 100, fireCD: 1, _phase2Announced: true })]); safe(); const luck = Math.random; Math.random = () => 0.1; tick(60); Math.random = luck; const l = take(); r.rush = when(l, 'chairWhoosh')[0] - when(l, 'minigunBurst')[0]; }
    // The end
    stage(n, [doctor(3, { hp: 1, maxHp: 1 })]); safe(); tick(200, 'shoot'); const end = take(), of = (name) => end.filter((l) => l.name === name);
    r.dies = of('doctorDie').length; r.names = [...new Set(end.map((l) => l.name))]; r.fall = of(n === 23 ? 'bodyFall' : 'wheelchairCrash')[0]?.at - of('doctorDie')[0]?.at; r.fanfare = of('bossDefeated')[0]?.at - of('doctorDie')[0]?.at; r.boom = of('bossExplode')[0];
    return r;
}));
for (const r of doctors) {
    const [who, warn, burst, move] = r.n === 23 ? ['on foot', 'uziRack', 'uziBurst', 'step'] : ['in his wheelchair', 'minigunSpin', 'minigunBurst', 'wheelchairRoll'];
    check(`the doctor ${who} laughs when his card is gone`, r.card === 'bossIntro' && !r.early && r.laugh);
    check('his own guns fire, each burst a third of a second after their warning', has(r.guns, warn, burst) && free(r.guns, 'mg', 'boss_spindler_fire', 'bossChargeTell') && r.warned.length >= 4 && r.warned.every((t) => t >= 17 && t <= 21) && r.left <= 1, `${r.warned.join(' ')} ticks; ${say(r.guns)}`);
    check('he cries out like a man, now and then, and rages once', r.said.filter((s) => s === 'doctorPain').length >= 5 && r.rage.length === 1 && r.after === 0 && Math.min(...r.talk) >= 40 && free(r.struck, 'enemyPain', 'enemyGrowl'), `${r.said.length} words in ten seconds, never closer than ${Math.min(...r.talk)} ticks`);
    check(`${move === 'step' ? 'he walks' : 'his chair rolls'} and he chuckles`, has(r.alone, move, 'doctorMutter') && free(r.alone, 'metalCreak', 'enemyGrowl'), say(r.alone));
    check('he dies with a scream, then the fall, then the fanfare', r.dies === 1 && r.fall >= 24 && r.fall <= 50 && r.fanfare >= 60 && r.fanfare <= 90 && free(r.names, 'bossDie', 'enemyDie') && r.boom?.gain <= 0.5 && r.boom.dull >= 0.8, `fall after ${r.fall}, fanfare after ${r.fanfare} ticks; ${say(r.names)}`);
}
check('his rush is heard after the burst, not under it', doctors[1].rush >= 10 && doctors[1].rush <= 30, `${doctors[1].rush} ticks`);

// ---- what stands and hangs around ----
const things = await page.evaluate(() => {
    const r = {}, face = (n, x, y, angle) => stage(n, [], { x, y, angle });
    stage(23, [ahead(4, { kind: 'barrel', hp: 2 }), clone(5, { hp: 9, maxHp: 9 })]); arm(0);
    for (let i = 0; i < 40 && d.entities[0].alive; i++) tick(1, 'shoot'); d.bullets.length = 0; tick(30);
    const drum = take().filter((l) => /barrel|explode|hit|Pain|Impact/.test(l.name)); r.drum = drum.map((l) => l.name); r.survivor = when(drum, 'enemyPain')[0] - when(drum, 'explode')[0];
    stage(23, [ahead(16, { kind: 'barrel', hp: 1 }), clone(12, { hp: 1 })]); arm(0); tick(120, 'shoot');      // and at the far end, for the last check
    face(16, 6.6, 9.5, 0); press('jump'); r.wood = names();
    face(23, 23.6, 6.5, 0); press('jump'); r.locked = names(); tick(); take();
    d.keys.add('red'); press('jump'); r.steel = names();
    face(23, 4.5, 18.3, -Math.PI / 2); d.doorsOpened.add('4,19'); press('jump'); r.lever = names(); const t = d.t; tick(60); r.door = take().find((l) => l.name === 'doorOpen'); if (r.door) r.door.t -= t;
    r.items = {};
    for (const it of [{ kind: 'health' }, { kind: 'ammo', weapon: 'shotgun' }, { kind: 'weapon', weapon: 'shotgun' }, { kind: 'weapon', weapon: 'chainsaw' }, { kind: 'weapon', weapon: 'bfg' }]) { stage(16, [ahead(0.2, it)]); d.player.hp = 2; tick(); r.items[it.kind === 'weapon' ? it.weapon : it.kind] = names().filter((x) => /^pickup/.test(x)); }
    // The light at the end of the stage
    stage(23, [], { x: 27.5, y: 6.5 }); d._onBossKill({ x: 28.5, y: 8.5 }); d._hitStopFrames = d._slowMoFrames = 0; take();
    const beam = (x, y, angle) => { Object.assign(d.player, { x, y, angle }); tick(180); const l = take().filter((q) => q.name === 'exitBeam'); return { gain: Math.max(...l.map((q) => q.gain)), pan: l[0]?.pan, gap: Math.max(...gaps(l.map((q) => q.t))) }; };
    r.near = beam(28.2, 6.5, -Math.PI / 2); r.far = beam(27.5, 12.5, 0); r.leftOf = beam(27.6, 6.5, Math.PI / 2);
    Object.assign(d.player, { x: 29.5, y: 6.5 }); for (let i = 0; i < 300 && window.__game.scene === 'doomPlay'; i++) tick(); r.leave = take().map((l) => l.name); r.next = window.__game.scene;
    return r;
});
check('the drum clangs, then goes up once, and only the clone beside it cries', things.drum.join() === 'barrelClang,explode,enemyPain', things.drum.join(', '));
check('who outlives the blast is heard after it', things.survivor >= 10 && things.survivor <= 20, `${things.survivor} ticks`);
check('wood, steel and a locked door sound like that', things.wood.join() === 'doorOpen' && things.steel.join() === 'doorSlide' && things.locked.join() === 'doorLocked', [things.wood, things.steel, things.locked].join(' | '));
check('the lever clunks, and a door opens behind the walls to the right', things.lever.join() === 'switchLever' && things.door?.t >= 15 && things.door.pan > 0.3 && things.door.gain < 0.6 && things.door.dull > 0.5, JSON.stringify(things.door));
check('everything picked up has its sound', Object.values(things.items).every((l) => l.length === 1), JSON.stringify(things.items));
check('the exit hums where it stands, for as long as it is there', things.near.gain > 2 * things.far.gain && things.near.pan > 0.5 && things.leftOf.pan < -0.5 && things.near.gap / 60 < await page.evaluate(() => HOW.exitBeam.hold), `${things.near.gain.toFixed(2)} beside it, ${things.far.gain.toFixed(2)} from the other end`);
check('and stepping into it is one melody, played once', things.next === 'stageClear' && things.leave.filter((n) => n === 'powerup').length === 1 && !things.leave.includes('secretFound'), things.leave.filter((n) => n !== 'exitBeam').join(', '));

// ---- bullets: what is painted on the wall is what is heard ----
const walls = await page.evaluate(() => {
    const g = window.__game, rows = [];
    for (const n of [23, 16]) {
        stage(n); arm(0); const seen = new Set(), real = g.ctx.drawImage; let face = '';
        g.ctx.drawImage = function (img, ...a) { if (a[4] === 128 && a[2] === 1) face = (img.src || '').split('/').pop().split('.')[0]; return real.call(this, img, ...a); };
        for (let y = 1; y < d.mapH - 1; y++) for (let x = 1; x < d.mapW - 1; x++) {
            const side = d.map[y][x] && [[-1, 0, 0], [1, 0, Math.PI], [0, -1, Math.PI / 2], [0, 1, -Math.PI / 2]].find(([dx, dy]) => !d.map[y + dy][x + dx]);
            if (!side) continue;
            Object.assign(d.player, { x: x + side[0] + 0.5, y: y + side[1] + 0.5, angle: side[2] }); d._raycast();
            if (seen.has(face)) continue; seen.add(face);
            d.player.weapons.mg.cooldown = 0; d.bullets.length = 0; take(); tick(1, 'shoot'); tick(6);
            rows.push({ n, face, heard: take().filter((l) => /^bullet|Impact/.test(l.name)).map((l) => l.name).join() });
        }
        delete g.ctx.drawImage;
    }
    // A wall in front of him is in plain sight, from anywhere: nothing muffles it
    const far = [];
    for (const x of [2.3, 2.6, 3.3, 8.5]) { stage(23, [], { x, angle: Math.PI }); arm(0); tick(60, 'shoot'); far.push(...take().filter((l) => /^bullet/.test(l.name))); }
    // Five pellets, two shells
    stage(16, [], { x: 4.5, angle: Math.PI }); arm(1); tick(1, 'shoot'); tick(40); const pellets = take();
    // Shots of theirs that miss: near him, and at the far end of the corridor
    const miss = (x) => { stage(23); d.bullets.push({ x, y: 20.5, vx: 0, vy: 0.12, life: 80, fromEnemy: true, dmg: 1 }); tick(12); return take().filter((l) => /^bullet/.test(l.name)); };
    return { rows, far: far.map((l) => l.dull), pellets: pellets.map((l) => l.name), near: miss(10.5), off: miss(20.5) };
});
const MADE_OF = { doom_wall_2: 'bulletWood', doom_blast_door: 'bulletMetal', doom_switch_up: 'bulletMetal', doom_switch_down: 'bulletMetal', doom_wall_4: 'bulletWall', ...Object.fromEntries([3, 5, 7, 8, 9, 13].map((i) => [`doom_wall_${i}`, 'bulletMetal'])) };
const wrong = walls.rows.filter((w) => w.heard !== (MADE_OF[w.face] || (w.n === 16 ? 'bulletPanel' : 'bulletWall')));
check('every wall sounds like what is painted on it', walls.rows.length >= 18 && !wrong.length, wrong.length ? wrong.map((w) => `${w.face} in ${w.n}: ${w.heard}`).join('; ') : `${walls.rows.length} faces`);
check('a wall in plain sight is not muffled', walls.far.length > 8 && Math.max(...walls.far) < 0.3, `${walls.far.length} hits, ${Math.max(...walls.far).toFixed(2)}`);
check('a blast of the shotgun is one hit on the wall, and its shells land', walls.pellets.filter((n) => /^bullet/.test(n)).length === 1 && walls.pellets.filter((n) => n === 'shellDrop').length === 1 && walls.pellets[0] === 'shotgun', walls.pellets.join(', '));
check('their misses are heard only beside him, softly', walls.near.length === 1 && walls.near[0].gain < 0.4 && !walls.off.length, `${walls.near.map((l) => l.gain.toFixed(2))}`);

// ---- the hero and his other weapons ----
const hero = await page.evaluate(() => {
    const r = {}, only = (l, re) => l.filter((x) => re.test(x.name));
    // The saw: a loop has to be asked for again before it dies
    const longest = (l, name) => Math.max(...gaps(when(l, name))) / 60 / HOW[name].hold;
    stage(23); arm(2); tick(120); let l = take(); r.idle = longest(l, 'chainsawIdle');
    tick(120, 'shoot'); l = take(); r.air = [...new Set(only(l, /^saw|^chain|^hit/).map((x) => x.name))]; r.roar = longest(l, 'chainsaw'); const last = when(l, 'chainsaw').pop();
    tick(60); l = take(); r.back = when(l, 'chainsawIdle')[0] - last;
    stage(23, [clone(1.3, { hp: 9999, maxHp: 9999 })]); arm(2); tick(120, 'shoot'); l = take(); r.cut = [...new Set(only(l, /^saw|^chain|^hit|Pain/).map((x) => x.name))]; r.bite = longest(l, 'sawBite');
    stage(23); arm(0); tick(60, 'shoot'); r.mg = [...new Set(take().map((x) => x.name))];
    input.held.clear(); d.player.weapons.chainsaw.owned = true; d._pendingSwitch = 2; tick(14); r.swap = names();
    // The plasma cannon
    stage(16, [], { x: 4.5, angle: Math.PI }); arm(3); tick(31, 'shoot'); tick(30); l = only(take(), /^bfg|Impact/); r.bfg = l.map((x) => x.name); r.charge = l[1]?.t - l[0]?.t;
    stage(16, [clone(3, { hp: 99, maxHp: 99 })]); arm(3); tick(31, 'shoot'); tick(16); r.through = only(take(), /^bfgImpact|rpg/).map((x) => [x.name, x.gain]);
    stage(16); arm(3); tick(12, 'shoot'); take(); tick(50); r.cancel = names();
    stage(23); arm(1); d.player.weapons.shotgun.ammo = 0; press('shoot'); r.empty = names();
    // Hit, enraged, out of reach of any bullet, dead
    const bullet = (y = 0) => { d.player.iframes = 0; d.bullets.push({ x: d.player.x + 1, y: d.player.y + y, vx: -0.12, vy: 0, life: 40, fromEnemy: true, dmg: 1 }); };
    stage(23); d.player.hp = 2; bullet(); tick(40); l = take(); r.rage = l.map((x) => x.name); r.temper = when(l, 'rageRoar')[0] - when(l, 'hurt')[0];
    d.player.angle = Math.PI / 2; bullet(); tick(12); r.bounce = take().filter((x) => x.name === 'ricochet' || x.name === 'hurt');
    stage(23); bullet(0.45); tick(20); r.whizz = take().find((x) => x.name === 'whizz');
    const die = (lives) => { stage(23); d.player.lives = lives; d.player.rageUsedThisStage = true; d.player.hp = 1; bullet(); tick(12); return take().filter((x) => /Death|bodyFall/.test(x.name)).map((x) => [x.name, x.gain]); };
    r.life = die(2); r.over = die(0); r.to = window.__game.transitionTarget;
    const steps = (n) => { stage(n); tick(90, 'up'); return take().filter((x) => /^step/.test(x.name)); }; r.stone = steps(23); r.carpet = steps(16);
    return r;
});
check('the saw runs without a gap, idling and cutting', hero.idle < 0.9 && hero.roar < 0.9 && hero.bite < 0.9 && hero.back <= 11, `asked again after ${[hero.idle, hero.roar, hero.bite].map((x) => `${Math.round(x * 100)} %`).join(', ')} of the time it lasts`);
check('it bites when it meets something', hero.air.join() === 'chainsaw' && has(hero.cut, 'sawBite', 'enemyPain') && free(hero.cut, 'chainsaw', 'hit'), `air: ${say(hero.air)}; clone: ${say(hero.cut)}`);
check('and is silent when he holds another gun', free(hero.mg, 'chainsawIdle', 'chainsaw', 'sawBite') && has(hero.swap, 'hudWeaponCycle', 'chainsawRev'), say(hero.swap));
check('the plasma ball has an impact of its own, on walls and on whom it touches', hero.bfg.join() === 'bfgCharge,bfgFire,bfgImpact' && hero.charge >= 28 && hero.charge <= 31 && hero.through[0]?.[0] === 'bfgImpact' && hero.through[0][1] < 0.7, hero.bfg.join(', '));
check('let go too early it leaks away', has(hero.cancel, 'electricalSpark') && !hero.cancel.includes('bfgFire'), say(hero.cancel));
check('an empty gun clicks', hero.empty.includes('grenadeFail') && !hero.empty.includes('hudLowAmmo'), say(hero.empty));
check('he groans, then he roars: nothing explodes', hero.temper >= 8 && hero.temper <= 20 && free(hero.rage, 'explode', 'explosion'), say(hero.rage));
check('in RAGE shots bounce off him, from the side they come from', hero.bounce.length === 1 && hero.bounce[0].name === 'ricochet' && hero.bounce[0].pan < -0.4, JSON.stringify(hero.bounce));
check('a near miss passes on its side', hero.whizz?.pan > 0.3, JSON.stringify(hero.whizz));
check('the last life is heard as well as any other', hero.to === 'gameOver' && has(hero.over.flat(), 'playerDeath', 'bodyFall') && has(hero.life.flat(), 'playerDeath', 'bodyFall') && hero.over[1][1] > hero.life[1][1], JSON.stringify([hero.life, hero.over]));
check('he walks on wet stone and on carpet', has(hero.stone.map((l) => l.name), 'step', 'stepWet') && hero.carpet.length >= 5 && hero.carpet.every((l) => l.name === 'stepCarpet'), `${say(hero.stone.map((l) => l.name))} | ${say(hero.carpet.map((l) => l.name))}`);

// ---- the building ----
const rooms = await page.evaluate(() => [23, 16].map((n) => {
    const g = window.__game; stage(n); g._startStage(n); g.transition = 0; g.transitionTarget = null; g.scene = 'doomPlay'; const d = g._doomEngine; d.entities = []; take();
    tick(80); const turning = d._introT > 0, first = names(); d._introT = 0; tick(60 * 240); const l = take(), own = l.filter((x) => x.name !== 'fluorescent');
    return { turning, first, lamp: Math.max(...gaps(when(l, 'fluorescent'))) / 60 / HOW.fluorescent.hold, own, gaps: Object.fromEntries([...new Set(own.map((x) => x.name))].map((k) => [k, gaps(when(own, k))])) };
}));
const recipe = JSON.parse(readFileSync(new URL('../sounds.json', import.meta.url), 'utf8'));
const HOW = await page.evaluate(() => HOW), of = (name) => recipe[HOW[name]?.like || name];
const dB = (l) => (of(l.name)?.loud ?? recipe.mg.loud) - recipe.mg.loud + 20 * Math.log10(l.gain);       // against one shot of the machine gun
for (const [i, r] of rooms.entries()) {
    const wet = Object.keys(r.gaps).filter((n) => /water|Plop/.test(n)), varied = Object.values(r.gaps).filter((v) => v.length > 6).every((v) => Math.max(...v) - Math.min(...v) > 60), sides = r.own.map((l) => l.pan);
    check(i ? 'FLOOR 11 has lamps, wind and no water' : 'BLOCK 11 drips at moments of its own, and nobody jumps into water', wet.length === (i ? 0 : 2) && !('splash' in r.gaps) && varied && Object.keys(r.gaps).length === (i ? 4 : 6), Object.entries(r.gaps).map(([k, v]) => `${k} ${v.length + 1}`).join(', '));
    check('softly, from both sides, the lamps without a break, from the first moment', Math.max(...r.own.map(dB)) < -15 && Math.min(...sides) < -0.4 && Math.max(...sides) > 0.4 && r.lamp < 0.9 && r.turning && has(r.first, 'fluorescent') && r.first.length > 1, `loudest ${Math.max(...r.own.map(dB)).toFixed(0)} dB, ${(r.own.length / 4).toFixed(0)} a minute; ${say(r.first)}`);
}

// ---- a fight, and Bonzi ----
const fight = await page.evaluate(async () => {
    const r = {};
    stage(16, [clone(4, { hp: 30, maxHp: 30, fireCD: 20 }), clone(5, { hp: 30, maxHp: 30, fireCD: 50 }), clone(6, { y: 20.2, hp: 30, maxHp: 30, fireCD: 80 }), doctor(8, { hp: 300, maxHp: 300, fireCD: 30, _breathT: 60 })]);
    d.player.maxHp = d.player.hp = 99; tick(1200, 'shoot'); const l = take(), busy = {};
    for (const n of new Set(l.map((x) => x.name))) { const t = when(l, n); busy[n] = Math.max(...t.map((a) => t.filter((b) => b >= a && b < a + 60).length)); }
    r.busy = busy;
    stage(23, [clone(3, { y: 20.8, hp: 40, maxHp: 40 })]); window.__game.coopMode = true; d.partner.call(); tick(40); r.bonzi = take(); window.__game.coopMode = false;
    r.all = all; r.computed = [...(await (await fetch('/src/audio.js')).text()).matchAll(/^\s+case\s+'(\w+)'/gm)].map((m) => m[1]);
    return r;
});
const often = Object.entries(fight.busy).filter(([n, k]) => k > (/^(mg|hit|bullet)/.test(n) ? 20 : /Step|step/.test(n) ? 10 : 8));
check('in a fight nothing rattles that is no machine', !often.length, Object.entries(fight.busy).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([n, k]) => `${n} ${k}`).join(', ') + ' a second at most');
const bonzi = (n) => fight.bonzi.filter((l) => l.name === n);
check('Bonzi chuckles on the left, his three windows burst where they land', bonzi('gorillaChuckle')[0]?.pan < -0.4 && bonzi('popupStorm')[0]?.pan < -0.4 && bonzi('popupPop').length === 3 && !bonzi('dialUpScream').length, say(fight.bonzi.map((l) => l.name)));
// Everything asked for up to here
const asked = [...new Set(fight.all.map((l) => l.name))], packed = new Set(['common', 'corridor', 'world']), BONZI = ['gorillaChuckle', 'popupStorm', 'popupPop'];
const lost = asked.filter((n) => !(of(n) ? packed.has(of(n).bank) || BONZI.includes(n) : fight.computed.includes(n)));
check('every sound exists, in a package these stages load', asked.length > 60 && !lost.length, lost.length ? lost.join(', ') : `${asked.length} names`);
const pushed = [...new Set(fight.all.filter((l) => l.gain > 1.01 && of(l.name) && l.name !== 'uziRack').map((l) => `${l.name} ${l.gain.toFixed(1)}`))];
check('no recording is pushed above the level it was cut to', !pushed.length, pushed.join(', '));
const placed = fight.all.filter((l) => l.far !== undefined), shout = placed.filter((l) => l.far > 9 && dB(l) > -4), through = placed.filter((l) => l.walled && (l.dull < 0.5 || l.gain > 0.65));
check('nothing is loud from afar, and walls muffle', placed.length > 500 && placed.filter((l) => l.far > 11).length >= 2 && placed.some((l) => l.walled) && !shout.length && !through.length, [...shout, ...through].slice(0, 3).map((l) => `${l.name} at ${l.far.toFixed(1)}: ${l.gain.toFixed(2)}, ${l.dull.toFixed(2)}`).join('; ') || `${placed.length} sounds with a place`);
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
console.log(fails.length ? `\nFAILED: ${fails.join('; ')}` : '\nall good');
process.exit(fails.length ? 1 : 0);
