// R730: the first-person stages can be heard.
//
// "The first person stages need sounds for the gun fire, damage, explosions, items picked up,
// the enemies, the boss, the weapons, running, etc." Most of them existed, 7 to 25 dB below a
// music that ran into the limiter. Steps, hits on walls, the big gun, enemies on their feet and
// the boss's own voice did not exist, and everything came from the middle of the head.
//
// Each event is caused in the running engine; what the game asks the mixer for is written down
// with how loud and from which side. At the end the levels of effects and music are compared.
// @probe-timeout 90000
import { chromium } from 'playwright';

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
await page.goto('http://localhost:8765/', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__game?.scene === 'title', null, { timeout: 40000 });
await page.locator('#screen').click();
await page.evaluate(async () => {
    const { audio } = await import('/src/audio.js');
    const { input } = await import('/src/input.js');
    const g = window.__game;
    window.audio = audio; window.log = [];
    const at = audio.sfxAt.bind(audio), plain = audio.sfx.bind(audio);
    let inner = false;
    audio.sfxAt = (name, gain = 1, pan = 0, arg) => { log.push({ name, gain, pan }); inner = true; try { at(name, gain, pan, arg); } finally { inner = false; } };
    audio.sfx = (name, arg) => { if (!inner) log.push({ name, gain: 1, pan: 0 }); return plain(name, arg); };
    window.hold = () => { window.requestAnimationFrame = () => 0; };
    window.tick = (n = 1, keys = []) => { for (const k of keys) input.held.add(k); for (let i = 0; i < n; i++) { g.tick(); input.endFrame(); } for (const k of keys) input.held.delete(k); };
    window.take = () => log.splice(0);
    window.names = () => [...new Set(take().map((l) => l.name))];
});
const enter = async (stage, scene) => {
    await page.evaluate((n) => { window.__game._startStage(n); }, stage);
    for (let i = 0; i < 80 && !(await page.evaluate((s) => window.__game.scene === s && !window.__game.transition, scene)); i++) { await page.keyboard.press('Enter'); await page.waitForTimeout(150); }
};

// ---- BLOCK 11 ----
await enter(23, 'doomPlay');
const doom = await page.evaluate(async () => {
    hold(); await new Promise((ok) => { setTimeout(ok, 60); });
    const g = window.__game, e = g._doomEngine, p = e.player, r = {}; e._introT = 0;
    let spot = null;
    for (let y = 1; y < e.mapH - 1 && !spot; y++) for (let x = 1; x < e.mapW - 6 && !spot; x++) if ([0, 1, 2, 3, 4, 5].every((k) => !e._solidAt(x + k + 0.5, y + 0.5)) && e._solidAt(x - 0.5, y + 0.5)) spot = { x: x + 0.5, y: y + 0.5 };
    const put = (angle = 0, ...foes) => { Object.assign(p, spot, { angle, hp: p.maxHp, iframes: 0 }); e.bullets.length = 0; e.entities = foes; e.partner && (e.partner.t = null); take(); };
    const clone = (o) => ({ kind: 'clone', alive: true, x: spot.x + 3, y: spot.y, hp: 4, maxHp: 4, fireCD: 1e9, hitFlash: 0, _alerted: true, ...o });
    put(); tick(60, ['up']); r.steps = take().filter((l) => /^step/.test(l.name)).length;
    put(Math.PI); tick(40, ['up']); take(); tick(40, ['up']); r.wallSteps = take().filter((l) => /^step/.test(l.name)).length;
    put(Math.PI); tick(20, ['shoot']); r.wall = names();
    // Where they are
    const side = (dx, dy) => { put(0); take(); e._heard('enemyGrowl', { x: spot.x + dx, y: spot.y + dy }); return take()[0]; };
    r.ahead = side(3, 0); r.near = side(1, 0); r.far = side(5, 0);
    put(-Math.PI / 2); e._heard('enemyGrowl', { x: spot.x + 3, y: spot.y }); r.right = take()[0]; put(Math.PI / 2); e._heard('enemyGrowl', { x: spot.x + 3, y: spot.y }); r.left = take()[0];
    put(0); e._heard('enemyGrowl', { x: spot.x + 30, y: spot.y }); r.gone = take().length;
    // Clones
    put(0, clone({ x: spot.x + 5 })); tick(420); r.clone = names();
    put(0, clone({ fireCD: 1 })); tick(4); r.cloneShot = names();
    const c = clone(); put(0, c); e._strike(c, 1); r.cloneHit = names(); e._strike(c, 9); r.cloneDies = names();
    // The boss
    const boss = { kind: 'boss', alive: true, x: spot.x + 3, y: spot.y, hp: 100, maxHp: 100, fireCD: 1, hitFlash: 0 };
    put(0, boss); e._bossIntroFired = true; tick(40); r.bossShot = names(); e._strike(boss, 1); r.bossHit = names();
    // Barrels, things to pick up, doors
    const barrel = { kind: 'barrel', alive: true, x: spot.x + 4, y: spot.y, hp: 1 }; put(0, barrel); e._explodeBarrel(barrel); r.barrel = names();
    r.items = {};
    for (const it of [{ kind: 'health' }, { kind: 'ammo', weapon: 'shotgun' }, { kind: 'key', color: 'red' }, { kind: 'weapon', weapon: 'shotgun' }, { kind: 'weapon', weapon: 'chainsaw' }, { kind: 'weapon', weapon: 'bfg' }]) { p.hp = 1; take(); e._applyPickup({ alive: true, ...it }); r.items[it.weapon && it.kind === 'weapon' ? it.weapon : it.kind] = names(); }
    // Weapons
    const use = (i, n, keys = ['shoot']) => { put(0); p.weaponIdx = i; tick(n, keys); return take().map((l) => l.name); };
    r.shotgun = use(1, 3); r.saw = use(2, 60).filter((n) => n === 'chainsaw').length; tick(30); take(); tick(50); r.sawIdle = take().filter((l) => l.name === 'chainsawIdle').length;
    r.bfg = use(3, 40); p.weapons.shotgun.ammo = 0; put(0); p.weaponIdx = 1; (await import('/src/input.js')).input.pressed.add('shoot'); tick(1); r.empty = names();
    p.weaponIdx = 0; e._pendingSwitch = 2; tick(2); r.swap = names();
    put(0); e._damagePlayer(1); r.hurt = names();
    put(0); p.lives = 2; e._damagePlayer(99); r.death = names();
    // Every name exists in the mixer, or since R732 as a recording.
    const { INSTEAD } = await import('/src/recorded.js');
    const src = await (await fetch('/src/audio.js')).text(); const known = new Set([...src.matchAll(/^\s+case\s+'([a-zA-Z0-9_]+)'/gm)].map((m) => m[1]));
    const asked = (await Promise.all(['doom_engine', 'doom_partner', 'fps_arena', 'turret_arena', 'player'].map(async (f) => [...(await (await fetch(`/src/${f}.js`)).text()).matchAll(/(?:sfx|sfxAt|_heard)(?:\?\.)?\(\s*(?:[^'(),]*\?\s*)?'([a-zA-Z0-9_]+)'/g)].map((m) => m[1])))).flat();
    r.unknown = [...new Set(asked)].filter((n) => !known.has(n) && !(n in INSTEAD) && n !== 'pickup_' && n !== 'combo');
    return r;
});
const has = (list, ...want) => want.every((w) => list.includes(w));
check('running is heard, five steps a second', doom.steps >= 4 && doom.steps <= 6, `${doom.steps} steps in a second`);
check('but not against a wall', doom.wallSteps === 0, `${doom.wallSteps}`);
// The names since R732: tools/captures/r732-corridor.mjs looks at them one by one.
check('shots are heard, and where they hit the wall', has(doom.wall, 'mg') && doom.wall.some((n) => /^bullet/.test(n)), doom.wall.join(', '));
check('sounds come from the side they are on', doom.right.pan > 0.5 && doom.left.pan < -0.5 && Math.abs(doom.ahead.pan) < 0.1, `right ${doom.right.pan.toFixed(2)}, left ${doom.left.pan.toFixed(2)}`);
check('and are softer from afar', doom.near.gain > doom.ahead.gain && doom.ahead.gain > doom.far.gain && doom.gone === 0, [doom.near, doom.ahead, doom.far].map((x) => x.gain.toFixed(2)).join(' > '));
check('clones walk and growl', has(doom.clone, 'cloneStep', 'enemyGrowl'), doom.clone.join(', '));
check('they shoot, suffer and die with voices of their own', has(doom.cloneShot, 'cloneSpit') && has(doom.cloneHit, 'hit', 'enemyPain') && has(doom.cloneDies, 'cloneDie') && !doom.cloneDies.includes('hurt'), [doom.cloneShot, doom.cloneHit, doom.cloneDies].join(' | '));
check('so does the boss', has(doom.bossShot, 'uziRack', 'uziBurst') && has(doom.bossHit, 'hit', 'doctorPain'), [doom.bossShot, doom.bossHit].join(' | '));
check('barrels go up with a bang', has(doom.barrel, 'explode'), doom.barrel.join(', '));
check('everything picked up has its sound', Object.values(doom.items).every((l) => l.length), JSON.stringify(doom.items));
check('each weapon has its own', doom.shotgun.includes('shotgun') && doom.saw >= 9 && doom.sawIdle >= 2 && has(doom.bfg, 'bfgCharge', 'bfgFire'), `saw ${doom.saw} bursts a second, idling ${doom.sawIdle}, ${[...new Set(doom.bfg)].join(', ')}`);
check('an empty gun clicks, swapping is heard', has(doom.empty, 'grenadeFail') && has(doom.swap, 'hudWeaponCycle'), [doom.empty, doom.swap].join(' | '));
check('being hit and dying are heard', has(doom.hurt, 'hurt') && has(doom.death, 'playerDeath'), [doom.hurt, doom.death].join(' | '));
check('no stage asks for a sound that does not exist', !doom.unknown.length, doom.unknown.join(', '));

// ---- how loud against the music, in the real mixer ----
const mix = async () => page.evaluate(async () => {
    const meter = (node) => { const a = audio.ctx.createAnalyser(); a.fftSize = 2048; node.connect(a); return a; };
    const fx = meter(audio.sfxBus), mu = meter(audio._musicScene), b = new Float32Array(2048); let f = 0, m = 0, peak = 0;
    for (let i = 0; i < 40; i++) { await new Promise((ok) => { setTimeout(ok, 40); }); fx.getFloatTimeDomainData(b); for (const v of b) f += v * v; mu.getFloatTimeDomainData(b); for (const v of b) { m += v * v; peak = Math.max(peak, Math.abs(v)); } }
    return { fx: 10 * Math.log10(f / 40 / 2048), music: 10 * Math.log10(m / 40 / 2048 + 1e-9), peak };
});
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__game?.scene === 'title', null, { timeout: 40000 });
await page.locator('#screen').click();
await enter(23, 'doomPlay');
await page.evaluate(async () => { window.audio = (await import('/src/audio.js')).audio; });
await page.waitForTimeout(2200);
await page.keyboard.down('x'); await page.waitForTimeout(300);
const fight = await mix(); await page.keyboard.up('x');
check('gunfire stands above the music', fight.fx > fight.music - 3 && fight.music > -40, `shots ${fight.fx.toFixed(1)} dB, music ${fight.music.toFixed(1)} dB`);
check('and the music stays clear of the limiter', fight.peak < 0.8, `peak ${fight.peak.toFixed(2)}`);

// ---- the corridor and the gun ----
await page.evaluate(() => { window.log = []; const at = audio.sfxAt.bind(audio), plain = audio.sfx.bind(audio); audio.sfxAt = (...a) => { log.push({ name: a[0], gain: a[1], pan: a[2] }); return at(...a); }; audio.sfx = (...a) => { log.push({ name: a[0], gain: 1, pan: 0 }); return plain(...a); }; });
await enter(6, 'fpsPlay');
await page.waitForTimeout(1500); await page.evaluate(() => { log.length = 0; const g = window.__game; const safe = () => { const e = g._fpsArena || g._turretArena; if (e) for (const p of e.players) { p.hp = p.maxHp; p.iframes = 60; } setTimeout(safe, 30); }; safe(); });
await page.keyboard.down('ArrowRight'); await page.waitForTimeout(500); await page.keyboard.up('ArrowRight'); await page.keyboard.down('ArrowLeft'); await page.waitForTimeout(600); await page.keyboard.up('ArrowLeft');
await page.keyboard.press('z'); await page.waitForTimeout(900);
const corridor = await page.evaluate(() => log.splice(0).map((l) => l.name));
check('in the corridor his steps and landings are heard', corridor.filter((n) => /^step/.test(n)).length >= 3 && corridor.includes('land'), [...new Set(corridor)].join(', '));
await enter(25, 'turretPlay');
await page.evaluate(() => { log.length = 0; }); await page.waitForTimeout(9000);
const gun = await page.evaluate(() => log.splice(0));
const feet = gun.filter((l) => l.name === 'stepMetal');
const loud = feet.map((l) => l.gain);
check('at the gun they are heard coming, nearer and nearer', feet.length >= 6 && Math.max(...loud) > 1.5 * Math.min(...loud) && feet.some((l) => Math.abs(l.pan) > 0.1), `${feet.length} steps, ${Math.min(...loud).toFixed(1)} to ${Math.max(...loud).toFixed(1)}`);
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
console.log(fails.length ? `\nFAILED: ${fails.join('; ')}` : '\nall good');
process.exit(fails.length ? 1 : 0);
