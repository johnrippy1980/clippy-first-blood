// R732: the street stages and everything around the stages have sounds of their own.
//
// A missed punch jumped, a blow on a steel mech slapped flesh, drones and helicopters died with
// the wail of a man and hovered in silence, nobody had feet, and the car bomb of the story was a
// menu click. Recordings exist now. This checks that each event asks for the right one, at the
// moment the picture shows it, from its side of the picture, and not more often than it happens.
//
// Real situations are played through the game's own tick, stepped by hand. What the mixer is
// asked for is written down with the tick, how loud and from where.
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
await page.goto('http://localhost:8765/?art=lazy', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__game?.scene === 'title', null, { timeout: 40000 });
await page.locator('#screen').click();
await page.evaluate(async () => {
    const { audio } = await import('/src/audio.js'), { input } = await import('/src/input.js');
    const g = window.__game, tick = g.tick.bind(g), at = audio.sfxAt.bind(audio), plain = audio.sfx.bind(audio);
    g.tick = () => {};                                      // only step() moves the game from here
    window.audio = audio; window.log = []; window.T = 0; window.everything = new Set();
    let inner = false;
    const note = (n, g, p) => { everything.add(n); if (g >= 0.02) log.push({ n, g, p, t: T }); };
    audio.sfxAt = (n, gain = 1, pan = 0, ...rest) => { note(n, gain, pan); inner = true; try { at(n, gain, pan, ...rest); } finally { inner = false; } };
    audio.sfx = (n, arg) => { if (!inner) note(n, 1, 0); return plain(n, arg); };
    window.take = () => log.splice(0);
    // n ticks with some keys held, `press` in the first of them, drawn or not. Gives what was heard.
    window.step = (n = 1, { hold = [], press = null, draw = false } = {}) => {
        for (const k of hold) input.held.add(k);
        for (let i = 0; i < n; i++) {
            if (i === 0 && press) for (const k of [press].flat()) input.pressed.add(k);
            T++; tick(); input.endFrame();
            if (draw) g.render();
        }
        for (const k of hold) input.held.delete(k);
        return take();
    };
    window.go = (scene) => { g.transition = 0; g.transitionTarget = null; g.scene = scene; };
    window.enter = (n, scene) => { input.releaseAll(); g._startStage(n); go(scene); };
    // A street with only these people on it, hero in the middle, the picture `x` further on.
    window.street = (stage, x = 0, ...foes) => {
        enter(stage, 'beatPlay');
        const b = g._beatEmUp, p = b.player;
        b.enemies.length = 0; b.waveSpawned = false; b._shout = null; b._lightningCooldown = 1e9;
        for (const c of b.data.waveChokepoints || []) c._fired = true;
        for (const q of g._ambientProps.props) if (q.kind === 'lightning') q.cd = 1e9;
        b.scroll = x; p.x = x + 110; p.y = 130;
        const out = foes.map(({ dx, ...f }) => {
            b._spawnEnemy({ depth: 0.3, x: 0, ...f });
            const e = b.enemies.at(-1);
            e.x = p.x + p.w / 2 + dx - e.w / 2; e.y = e.baseY = p.y + p.h / 2 - e.h / 2;
            return e;
        });
        take();
        return [b, p, ...out];
    };
    window.shot = (b, p) => b.enemyBullets.push({ x: p.x + p.w * 0.45, y: p.y + 12, vx: 0, vy: 0, life: 9, damage: 1 });
});
const names = (l) => [...new Set(l.map((e) => e.n))];
const all = (l, n) => l.filter((e) => e.n === n);
const has = (l, ...want) => want.every((n) => l.some((e) => e.n === n));
const none = (l, ...bad) => bad.every((n) => !l.some((e) => e.n === n));
const show = (...lists) => lists.map((l) => names(l).join(' ')).join(' | ');
// How many ticks after `a` comes `b`?
const gap = (l, a, b) => (has(l, a, b) ? all(l, b)[0].t - all(l, a)[0].t : NaN);

const SUIT = { type: 'brawler', isBoss: true, name: 'BALLMER', hpMul: 2.4, wMul: 1.4, hMul: 1.4 };
const MECH = { type: 'brawler', isBoss: true, name: 'MECHA-GATES', hpMul: 4, wMul: 2.6, hMul: 2.6, isMechaPhase1: true };
const PILOT = { type: 'brawler', isBoss: true, name: 'EXPOSED', hpMul: 2.6, wMul: 1.4, hMul: 1.4, isMechaPhase2: true };

// ---- fists ----
const fists = await page.evaluate(([MECH]) => {
    const r = {}, still = (e, hp = 99) => Object.assign(e, { hp, maxHp: 99, speed: 0, attackCD: 1e9, _patternCD: 1e9 });
    // The first wave is placed while the card is still up; its shout waits for the street.
    enter(7, 'stageIntro'); r.card = step(5); go('beatPlay'); r.open = step(40);
    street(7); r.miss = step(3, { press: 'shoot' });
    const blows = (foe, n, stage = 7) => { const [, p, e] = street(stage, 0, foe); p.facing = 1; still(e); const l = []; for (let i = 0; i < n; i++) { l.push(...step(18, { press: 'shoot' })); e.x = p.x + p.w / 2 + foe.dx - e.w / 2; e._inRange = true; e.attackCD = 1e9; } return l; };
    r.man = blows({ type: 'scavenger', dx: 18 }, 6); r.drone = blows({ type: 'drone', dx: 18 }, 6); r.mech = blows({ ...MECH, dx: 30 }, 6, 22);
    return r;
}, [MECH]);
check('nothing is shouted while the card of the stage is up', none(fists.card, 'waveShout'), show(fists.card));
check('then the first wave shouts once, from its side', all(fists.open, 'waveShout').length === 1 && all(fists.open, 'waveShout')[0].p > 0.4, JSON.stringify(all(fists.open, 'waveShout')));
check('a missed punch is a rush of air, not a jump', has(fists.miss, 'whiff') && all(fists.miss, 'whiff').length === 1 && none(fists.miss, 'jump', 'punch'), show(fists.miss));
check('blows on a man smack, and he groans now and then', all(fists.man, 'punch').length === 4 && all(fists.man, 'kick').length === 2 && all(fists.man, 'painHuman').length >= 2 && all(fists.man, 'painHuman').length <= 3 && none(fists.man, 'punchMetal', 'whiff'), show(fists.man));
check('blows on machines ring, and nobody groans', [fists.drone, fists.mech].every((l) => all(l, 'punchMetal').length + all(l, 'kickMetal').length === 6 && all(l, 'kickMetal').length >= 1 && none(l, 'punch', 'kick', 'painHuman', 'painBig')), show(fists.drone, fists.mech));

// ---- how each of them ends ----
const ends = await page.evaluate(([SUIT, MECH, PILOT]) => {
    const r = {};
    for (const [k, stage, foe] of [['man', 7, { type: 'scavenger', dx: 18 }], ['drone', 7, { type: 'drone', dx: 18 }], ['chopper', 7, { type: 'helicopter', dx: 18 }],
        ['suit', 7, { ...SUIT, dx: 24 }], ['mech', 22, { ...MECH, dx: 30 }], ['pilot', 22, { ...PILOT, dx: 24 }]]) {
        const [, p, e] = street(stage, 0, foe); p.facing = 1; e.hp = 1; e.speed = 0; e.attackCD = 1e9; e._inRange = true; e._patternCD = 1e9;
        r[k] = step(40, { press: 'shoot' });
    }
    return r;
}, [SUIT, MECH, PILOT]);
check('men cry out, fly and hit the ground', has(ends.man, 'enemyDie') && gap(ends.man, 'enemyDie', 'land') >= 15 && gap(ends.man, 'enemyDie', 'land') <= 24 && has(ends.pilot, 'enemyDie', 'land'), `${show(ends.man, ends.pilot)}, down after ${gap(ends.man, 'enemyDie', 'land')} ticks`);
check('the man in the suit is only beaten and stumbles off', has(ends.suit, 'painHuman', 'bossRun') && gap(ends.suit, 'painHuman', 'bossRun') >= 13 && none(ends.suit, 'enemyDie', 'land'), show(ends.suit));
check('machines break, crash and collapse', has(ends.drone, 'breakMachine') && has(ends.chopper, 'chopperCrash') && has(ends.mech, 'mechCollapse') && [ends.drone, ends.chopper, ends.mech].every((l) => none(l, 'enemyDie', 'painHuman', 'land')), show(ends.drone, ends.chopper, ends.mech));

// ---- what they do to him ----
const blows = await page.evaluate(([SUIT, MECH, PILOT]) => {
    const r = {}, tough = (p) => { p.hp = p.maxHp = 99; };
    let [, p] = street(7, 0, { type: 'scavenger', dx: 24 }); tough(p); r.man = step(70);
    [, p] = street(7, 0, { ...SUIT, dx: 26 }); tough(p); r.suit = step(70);
    let m; [, p, m] = street(22, 300, { ...MECH, dx: 90 }); tough(p); r.walk = step(170, { draw: true }); r.steps = { gone: Math.round(410 + 14 + 90 - m.x - m.w / 2) };
    [, p, m] = street(22, 300, { ...MECH, dx: -90 }); tough(p); m.speed = 0; r.volley = step(200);
    [, p, m] = street(22, 300, { ...PILOT, dx: 90 }); tough(p); m.speed = 0; r.discs = step(120);
    let d; [, p, d] = street(20, 300, { type: 'drone', dx: 90 }); tough(p); d.speed = 0; r.drone = step(200);
    return r;
}, [SUIT, MECH, PILOT]);
check('a fist is heard on its way, eight ticks before it lands', gap(blows.man, 'enemyAttack', 'playerHit') === 8 && gap(blows.man, 'punch', 'playerHit') === 0, `${gap(blows.man, 'enemyAttack', 'playerHit')} ticks, ${show(blows.man)}`);
check('the burning chair as soon as it goes up', gap(blows.suit, 'chairSwing', 'playerHit') === 34 && gap(blows.suit, 'chairCrash', 'playerHit') === 0 && all(blows.suit, 'chairSwing').length === 1, `${gap(blows.suit, 'chairSwing', 'playerHit')} ticks, ${show(blows.suit)}`);
const feet = all(blows.walk, 'mechStep').map((e) => e.t);
check('the mech walks, one foot every 24 ticks', feet.length >= 5 && feet.length <= 8 && feet.every((t, i) => !i || t - feet[i - 1] === 24), `${feet.length} steps in ${blows.steps.gone} px`);
const volleys = all(blows.volley, 'mechVolley');
check('he charges, then fires five shots with one roar, from the left', volleys.length === 1 && gap(blows.volley, 'bossChargeTell', 'mechVolley') === 34 && volleys[0].p < -0.3 && none(blows.volley, 'enemyShoot'), JSON.stringify(volleys));
check('the pilot draws breath and throws his discs', gap(blows.discs, 'humanWindup', 'boss_gates_fire') === 34 && none(blows.discs, 'bossChargeTell', 'enemyShoot'), show(blows.discs));
const pops = all(blows.drone, 'enemyShoot');
check('a drone fires from its own side', pops.length >= 1 && pops.length <= 2 && pops.every((e) => e.p > 0.3), JSON.stringify(pops));

// ---- what hovers, what is far away, the storm ----
const air = await page.evaluate(() => {
    const r = {};
    let [b] = street(20, 600, { type: 'helicopter', dx: -40 }, { type: 'drone', dx: 60 }, { type: 'drone', dx: -90 }, { type: 'drone', dx: 80 });
    b.player.hp = b.player.maxHp = 99; r.hover = step(140); for (const e of b.enemies) { e.alive = false; } r.after = step(60);
    let e; [b, , e] = street(20, 600, { type: 'helicopter', dx: 420 }); e.speed = 0; r.far = step(60);
    [b] = street(20); b._lightningCooldown = 1; r.t0 = T; r.storm = step(120); b._lightningCooldown = 1; r.again = step(120); r.fire = [...r.storm, ...r.again].filter((l) => l.n === 'fireLoop').map((l) => l.t);
    street(7); r.indoors = step(60);
    return r;
});
const steady = (l, n, max) => { const t = all(l, n).map((e) => e.t); return t.length > 3 && t.every((x, i) => !i || (x - t[i - 1] <= max && x > t[i - 1])); };
check('a helicopter and three drones are two voices without a break', steady(air.hover, 'chopper', 14) && steady(air.hover, 'droneHum', 14) && none(air.after, 'chopper', 'droneHum'), `${all(air.hover, 'chopper').length} and ${all(air.hover, 'droneHum').length} calls in 140 ticks`);
check('two screens away nothing is heard of it', none(air.far, 'chopper', 'enemyShoot'), show(air.far));
check('thunder follows the flash, and one roll at a time', all(air.storm, 'thunderRoll').length === 1 && all(air.storm, 'thunderRoll')[0].t - air.t0 >= 18 && none(air.again, 'thunderRoll') && steady(air.storm, 'fireLoop', 14), `after ${all(air.storm, 'thunderRoll')[0]?.t - air.t0} ticks`);
check('no storm and no fire in the board room', none(air.indoors, 'thunderRoll', 'fireLoop'), show(air.indoors));

// ---- the hero ----
const hero = await page.evaluate(() => {
    const r = {}, walk = (stage) => { const [, p] = street(stage, 40); p.x = 60; return step(60, { hold: ['right'] }); };
    r.carpet = walk(7); r.street = walk(20);
    let [b, p] = street(7); p.x = 8; r.wall = step(60, { hold: ['left'] }); r.jump = step(60, { press: 'jump' });
    // Throws: at somebody, and past everybody
    let e; [b, p, e] = street(7, 0, { type: 'scavenger', dx: 112 }); e.speed = 0; p.facing = 1; r.chair = step(60, { press: 'grenade' });
    [b, p] = street(7); p.x = 20; p.facing = 1; r.chairMiss = step(80, { press: 'grenade' });
    [b, p, e] = street(22, 0, { type: 'drone', dx: 116 }); e.speed = 0; p.facing = 1; r.stone = step(60, { press: 'grenade' });
    // The gun of stage 20
    const fire = (foe) => { [b, p, e] = street(20, 0, foe); e.speed = 0; e.hp = e.maxHp = 40; e.attackCD = 1e9; e._inRange = true; p.facing = 1; return step(48, { hold: ['shoot'] }); };
    r.gunMan = fire({ type: 'brawler', dx: 60 }); r.gunDrone = fire({ type: 'drone', dx: 60 });
    // Hurt, RAGE, dead
    [b, p] = street(22, 200); shot(b, p); r.hurt = step(2);
    [b, p] = street(22, 200); p.hp = 2; shot(b, p); r.rage = step(2); p.iframes = 0; shot(b, p); r.shrug = step(2);
    [b, p] = street(22, 200); p.hp = 1; p.rageUsedThisStage = true; shot(b, p); r.dead = step(100);
    [b] = street(7); b._meleeIntroBark = 60; r.jam = step(70, { draw: true });
    return r;
});
check('his steps are heard, on carpet and on the street', all(hero.carpet, 'stepCarpet').length >= 4 && all(hero.carpet, 'stepCarpet').length <= 5 && all(hero.street, 'step').length >= 4, `${all(hero.carpet, 'stepCarpet').length} and ${all(hero.street, 'step').length} in a second`);
check('but not against the edge of the picture', none(hero.wall, 'step', 'stepCarpet'), show(hero.wall));
check('he jumps and lands', has(hero.jump, 'jump', 'land') && gap(hero.jump, 'jump', 'land') > 20 && hero.jump.length === 2, `${gap(hero.jump, 'jump', 'land')} ticks in the air`);
check('a chair flies and crashes into its man', gap(hero.chair, 'whiff', 'chairCrash') > 5 && all(hero.chair, 'chairCrash').length === 1 && has(hero.chair, 'painHuman') && none(hero.chair, 'crateBreak', 'hit'), show(hero.chair));
check('or onto the floor, softer', all(hero.chairMiss, 'chairCrash').length === 1 && all(hero.chairMiss, 'chairCrash')[0].g <= 0.6 && gap(hero.chairMiss, 'whiff', 'chairCrash') > 35, JSON.stringify(all(hero.chairMiss, 'chairCrash')));
check('a chunk of concrete breaks', has(hero.stone, 'grenadeThrow', 'rubbleHit') && none(hero.stone, 'hit', 'chairCrash'), show(hero.stone));
check('bullets thud into men and ping off machines', all(hero.gunMan, 'mg').length === 8 && has(hero.gunMan, 'hit') && none(hero.gunMan, 'bulletMetal') && all(hero.gunMan, 'painHuman').length <= 2 && has(hero.gunDrone, 'bulletMetal') && none(hero.gunDrone, 'hit', 'painHuman'), show(hero.gunMan, hero.gunDrone));
check('he is hurt, he rages, and then shots bounce off', has(hero.hurt, 'playerHit') && has(hero.rage, 'rageRoar') && none(hero.rage, 'explosion') && has(hero.shrug, 'ricochet') && none(hero.shrug, 'playerHit'), show(hero.hurt, hero.rage, hero.shrug));
check('he dies, his body falls, he is back', gap(hero.dead, 'playerDeath', 'bodyFall') === 28 && gap(hero.dead, 'playerDeath', 'respawn') === 72, `${gap(hero.dead, 'playerDeath', 'bodyFall')} and ${gap(hero.dead, 'playerDeath', 'respawn')} ticks later`);
check('the gun jams once', all(hero.jam, 'gunJam').length === 1 && none(hero.jam, 'comboBreak'), show(hero.jam));

// ---- the end of a street, and the cards ----
const after = await page.evaluate(([PILOT]) => {
    const g = window.__game, r = {}, last = (stage, foe) => {
        const [b, p, e] = street(stage, 0, foe); b.waveIdx = b.data.waves.length - 1; b.waveSpawned = true; e.hp = 1; e.speed = 0; e.attackCD = e._patternCD = 1e9; e._inRange = true; p.facing = 1;
        const l = step(8, { press: 'shoot', hold: stage === 20 ? ['shoot'] : [] }); return { l, clear: b.phase === 'clear' ? T - b.clearT : 0 };
    };
    r.final = last(22, { ...PILOT, dx: 24 }); r.final.l.push(...step(70)); r.finalCard = step(240); r.finalScene = g.scene;
    r.chase = last(20, { type: 'scavenger', dx: 40 }); r.chase.l.push(...step(90)); r.chaseCard = step(60); r.chaseScene = g.scene;
    r.cards = {};
    for (const key of ['card_ballmer_escapes', 'card_gates_escapes', 'card_chopper_horizon', 'card_chopper_crash', 'card_mecha_victory', 'card_doom_arc_intro', 'card_doom_arc_outro']) {
        enter(1, 'stageCard'); g._extraCards = [key]; g._pendingStage = 2; g.storyTimer = 0; take(); r.cards[key] = step(60);
    }
    return r;
}, [PILOT]);
const since = (o, n) => all(o.l, n)[0]?.t - o.clear;
check('the new gun drops, is picked up, and the fanfare comes with the title', since(after.final, 'gunDrop') === 14 && since(after.final, 'pickup_mg') === 48 && since(after.final, 'bossDefeated') === 60 && none(after.final.l, 'attract', 'mgCharged'), show(after.final.l));
check('a street without a boss is cleared as well', since(after.chase, 'stageClear') === 60 && none(after.chase.l, 'gunDrop', 'bossDefeated'), show(after.chase.l));
check('its card brings the helicopter', after.chaseScene === 'stageCard' && all(after.chaseCard, 'chopperFlyover').length === 1, `${after.chaseScene}: ${show(after.chaseCard)}`);
check('every painted card is heard once', Object.values(after.cards).every((l) => names(l).filter((n) => n !== 'fireLoop' && all(l, n).length === 1).length === 1), Object.values(after.cards).map((l) => names(l).join('+')).join(', '));
check('and the burning ones burn', steady(after.cards.card_mecha_victory, 'fireLoop', 14) && none(after.cards.card_gates_escapes, 'fireLoop'));

// ---- two fighters ----
const duo = await page.evaluate(([MECH]) => {
    const g = window.__game, r = {};
    g._restartRun(); g.coopMode = g.duoMode = true; g.sharedLives = 6;
    let [b, p] = street(22, 100); let ape = b.players[1]; Object.assign(ape, { x: 260, y: 130 });
    shot(b, ape); r.hurt = step(2); ape.airY = 6; ape.airVy = 2; r.land = step(8);
    ape.hp = 2; ape.iframes = 0; shot(b, ape); r.rage = step(2);
    [b, p] = street(22, 100); ape = b.players[1]; Object.assign(ape, { x: 260, y: 130, hp: 1, rageUsedThisStage: true }); shot(b, ape); r.dead = step(10);
    ape._duoDownT = 150; Object.assign(p, { x: ape.x, y: ape.y }); r.help = step(60);
    g.coopMode = g.duoMode = false; g._restartRun();
    return r;
}, [MECH]);
check('the gorilla has a voice and feet of his own', has(duo.hurt, 'gorillaHurt') && has(duo.land, 'gorillaLand') && has(duo.rage, 'bonziTagIn') && has(duo.dead, 'gorillaDie', 'playerDeath') && none([...duo.hurt, ...duo.rage, ...duo.dead], 'playerHit', 'rageRoar', 'bodyFall'), show(duo.hurt, duo.land, duo.rage, duo.dead));
check('helping him up is heard', all(duo.help, 'heartbeat').length >= 2 && all(duo.help, 'heartbeat').length <= 4 && has(duo.help, 'respawn'), show(duo.help));

// ---- the platform stages: arrivals, doors, the lab ----
const stages = await page.evaluate(async () => {
    const g = window.__game, r = {};
    const ready = (n) => { enter(n, 'play'); g.player.godMode = true; g.enemies.enemies.length = 0; take(); };
    const stand = (x) => { g.player.x = x; g.player.y = g._bossFloorY(x + 6) - g.player.h - 1; g.player.vx = g.player.vy = 0; g.camera.snapTo(x, g.player.y); };
    // A mini-boss, then the boss with his cards
    ready(1); stand(g.level.data.miniBossTrigger + 6); r.mini = step(3);
    ready(1); g.miniBossSpawned = true; stand(g.level.data.bossTrigger.x + 4); r.boss = step(1); r.villain = step(100); r.counter = step(90, { press: 'start' }); r.counter.push(...step(90, { press: 'start' })); r.fight = g.scene;
    // The exit, with the boss alive and without the key
    ready(1); g.miniBossSpawned = true; stand(200); g.level.isExit = () => true; r.exit = step(100);
    ready(8); g.miniBossSpawned = true; stand(200); g.level.isExit = () => true; r.key = step(130); r.keyed = !!g.level.data.exitKey;
    // Down into the laboratory, where a mini-boss waits
    ready(4); stand(50 * 16 + 2); r.lab = step(200);
    // Lightning under the open sky, and strobes in a hall
    const strike = (n) => { ready(n); g.bossSpawned = g.miniBossSpawned = true; g.enemies.spawnBoss(g.player.x + 2000, 0, 'COPIER_3000'); const p = g._ambientProps.props.find((q) => q.kind === 'lightning'); p.cd = 1; return step(80); };
    r.sky = strike(21); r.hall = strike(18);
    // The gorilla who watches
    ready(2); g.miniBossSpawned = true; g.player.godMode = false; Object.assign(g.bonziSightings, { _delay: 0, _count: 0, _visited: new Set() }); stand(100);
    for (let i = 0; i < 300 && !g.bonziSightings.active; i++) r.seen = step(1);
    r.seen.push(...step(50)); r.there = g.bonziSightings.active;
    return r;
});
check('a mini-boss arrives like half a boss, once', all(stages.mini, 'bossEntrance').length === 1 && all(stages.mini, 'bossEntrance')[0].g < 0.75 && all(stages.mini, 'bossEntrance')[0].g > 0.3 && all(stages.mini, 'bossEntrance')[0].p > 0, JSON.stringify(all(stages.mini, 'bossEntrance')));
check('the boss roars on his card and softer in the fight', all(stages.boss, 'bossSpotted').length === 1 && all(stages.villain, 'bossEntrance').length === 1 && all(stages.counter, 'bossEntrance').length === 1 && all(stages.counter, 'bossEntrance')[0].g <= 0.5 && stages.fight === 'play', JSON.stringify(all(stages.counter, 'bossEntrance')));
check('the hero cocks his gun on his own card', all(stages.counter, 'gunCock').length === 1 && none(stages.counter, 'pounceStab'), show(stages.counter));
check('a closed exit rattles, nobody cries out', all(stages.exit, 'doorLocked').length === 2 && none(stages.exit, 'hurt'), `${all(stages.exit, 'doorLocked').length} in 100 ticks`);
check('so does one that wants a key', stages.keyed && all(stages.key, 'doorLocked').length === 2, `${all(stages.key, 'doorLocked').length} in 130 ticks`);
check('down the stairs into the lab, and the mini-boss waits for the light', all(stages.lab, 'labDescent').length === 1 && gap(stages.lab, 'labDescent', 'bossEntrance') >= 88 && none(stages.lab, 'climbRung', 'respawn'), `${gap(stages.lab, 'labDescent', 'bossEntrance')} ticks later`);
check('thunder rolls after a bolt, not after strobes', all(stages.sky, 'thunderRoll').length === 1 && none(stages.hall, 'thunderRoll'), `sky ${all(stages.sky, 'thunderRoll').length}, hall ${all(stages.hall, 'thunderRoll').length}`);
const chuckle = all(stages.seen, 'gorillaChuckle'), thump = all(stages.seen, 'gorillaLand');
check('the gorilla on the ledge chuckles and lands, from his side', stages.there && chuckle.length === 1 && Math.abs(chuckle[0].p) > 0.1 && thump.length === 1 && thump[0].t - chuckle[0].t === 36, JSON.stringify([...chuckle, ...thump]));

// ---- story, results, modes ----
const story = await page.evaluate(async () => {
    const g = window.__game, r = {};
    const { achievements } = await import('/src/achievements.js');
    g._restartRun();
    const page = (from) => { g.storyPage = from; g.storyTimer = 999; g.scene = 'story'; take(); return step(2, { press: 'start' }); };
    r.pages = [0, 1, 2].map(page);
    enter(1, 'play'); g._fadeTo('gameOver'); r.over = step(90);
    const clear = (n, medals) => { enter(n, 'play'); g.bossSpawned = true; g._lastBossPos = { x: g.camera.viewX + 128, y: 100 }; g.stageStats.damageTaken = medals ? 0 : 5; take(); g._onStageClear(); if (medals) g.stageStats.medals = { noDamage: true, allKills: false, secret: true }; return take(); };
    r.beaten = [...clear(1, true), ...step(60)]; r.panel = step(150, { draw: true }); r.panelT = T - g.storyTimer + 95;
    r.fled = [...clear(5), ...step(60)];
    r.ape = clear(26); r.room = step(40); r.roomScene = g.scene; for (let i = 0; i < 2; i++) { g.storyTimer = 999; r.unlocked = step(2, { press: 'start' }); } g.storyTimer = 999; step(1, { press: 'start' }); r.peace = step(60); r.peaceScene = g.scene;
    // ENDLESS
    g._restartRun(); g.endlessMode = true; enter(27, 'play'); g._initEndless?.(); g.player.godMode = true; take(); r.waves = step(130);
    // Tagging in the gorilla, with his stomp
    g._restartRun(); g.coopMode = true; achievements.stats.coopStagesCleared = new Set(Array.from({ length: 15 }, (_, i) => i + 1)); enter(1, 'play'); g.player.godMode = true; step(5); g._beginTagSwap(); r.tag = [...take(), ...step(95)]; g.tagCooldownT = 0; g._beginTagSwap(); r.back = [...take(), ...step(95)]; g.coopMode = false; g._restartRun();
    // The last painting
    achievements.stats.bonziDefeated = true; enter(1, 'gameComplete'); g.storyTimer = 0; g._runWarped = true; take(); r.ending = step(260);
    return r;
});
check('the car bomb goes off on its page only', all(story.pages[1], 'carBomb').length === 1 && none([...story.pages[0], ...story.pages[2]], 'carBomb'), story.pages.map((l) => names(l).join('+')).join(', '));
check('GAME OVER falls once', all(story.over, 'gameOver').length === 1, show(story.over));
check('a beaten boss goes up in three blasts, not nine', all(story.beaten, 'explode').length === 3 && has(story.beaten, 'bossDefeated'), `${all(story.beaten, 'explode').length}`);
const stamp = all(story.panel, 'rankStamp'), chimes = all(story.panel, 'pickup');
check('the rank is stamped, each medal earned chimes', stamp.length === 1 && stamp[0].t - story.panelT === 82 && chimes.length === 3, `stamp at ${stamp[0]?.t - story.panelT}, chimes at ${chimes.map((e) => e.t - story.panelT).join(', ')}`);
check('the boss who gets away does not blow up (his running feet: r732-foes)', none(story.fled, 'land', 'explode', 'bossRun'), show(story.fled));
check('rain in the wrecked room, and no blast after the peace', story.roomScene === 'bonziDefeat' && steady(story.room, 'stormRoom', 14) && has(story.unlocked, 'secretFound') && story.peaceScene === 'stageClear' && none([...story.ape, ...story.peace], 'explode'), `${story.roomScene} -> ${story.peaceScene}: ${show(story.ape, story.unlocked, story.peace)}`);
check('a wave of ENDLESS starts with the horn', all(story.waves, 'waveHorn').length === 1 && none(story.waves, 'bossEntrance'), show(story.waves));
check('who is tagged in lands, and the gorilla stomps', has(story.tag, 'bonziTagIn', 'gorillaStomp', 'gorillaLand') && gap(story.tag.filter((e) => e.g > 0.5), 'bonziTagIn', 'gorillaLand') === 78 && has(story.back, 'clippyTagIn', 'land') && none([...story.tag, ...story.back], 'select'), show(story.tag, story.back));
check('he climbs into the last painting', all(story.ending, 'bonziTagIn').length === 1 && all(story.ending, 'bonziTagIn')[0].p < 0, show(story.ending));

// ---- boss practice ----
const drill = await page.evaluate(() => {
    const g = window.__game, d = g.bossPractice, r = {};
    g._restartRun(); g._konamiUnlocked = true; audio.look(9999); d.open(); take(); r.menu = step(1, { press: 'down' });
    d.waitT = 1e9; d.start(); r.start = take(); r.look = [audio._view.x, g.camera.viewX]; step(20); r.look2 = [audio._view.x, g.camera.viewX];
    r.pause = step(1, { press: 'pause' }); r.resume = step(1, { press: 'pause' });
    g.boss.hp = 0; g.boss.alive = false; r.won = step(1); d.leave('title');
    return r;
});
check('a drill begins with its boss, wherever the last stage ended', all(drill.start, 'bossEntrance').length === 1 && all(drill.start, 'bossEntrance')[0].g > 0.4 && drill.look[0] === drill.look[1] && drill.look2[0] === drill.look2[1], JSON.stringify([drill.look, drill.look2]));
check('its menus click and a win is a win', has(drill.menu, 'select') && has(drill.pause, 'pauseEnter') && has(drill.resume, 'pauseExit') && has(drill.won, 'bossDefeated'), show(drill.menu, drill.pause, drill.resume, drill.won));

// ---- every name exists, and nothing is pushed any more ----
const known = await page.evaluate(async () => {
    const { INSTEAD } = await import('/src/recorded.js'), read = async (f) => (await fetch(`/src/${f}.js`)).text();
    const exists = new Set([...(await read('audio')).matchAll(/^\s+case\s+'(\w+)'/gm)].map((m) => m[1]).concat(Object.keys(INSTEAD)));
    const written = [];
    for (const f of ['beatem_up', 'game', 'boss_practice', 'bonzi_sightings']) {
        for (const [, first] of (await read(f)).matchAll(/(?:\bsfx|\bsfxAt|\bsfxFrom|_heard)(?:\?\.)?\(([^,()]*(?:\([^()]*\)[^,()]*)*)/g)) {
            for (const [, n] of first.matchAll(/(?<!=== )'(\w+)'(?!\s*\+)/g)) written.push(n);
        }
    }
    return { played: [...everything].filter((n) => !exists.has(n)), written: [...new Set(written)].filter((n) => !exists.has(n)), counted: [everything.size, new Set(written).size] };
});
check('no sound that does not exist', !known.played.length && !known.written.length && known.counted[1] > 60, `${known.counted[0]} played, ${known.counted[1]} written, unknown: ${[...known.played, ...known.written].join(', ') || 'none'}`);
const heard = [fists, ends, blows, air, hero, after, duo, stages, story, drill].flatMap((o) => Object.values(o)).flatMap((v) => (Array.isArray(v) ? v : v?.l || [])).flat().filter((e) => e?.n);
const pushed = heard.filter((e) => e.g > 1);
check('nothing is played louder than it was cut', heard.length > 500 && !pushed.length, `${heard.length} calls${pushed.length ? `, ${names(pushed).join(', ')}` : ''}`);
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
console.log(fails.length ? `\nFAILED: ${fails.join('; ')}` : '\nall good');
process.exit(fails.length ? 1 : 0);
