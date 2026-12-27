// R733: what Bonzi alone finds in crates, and what his relics are worth.
//
// He holds no gun but his own. In a stage alone more than half of what lies about was
// useless to him, and his bosses took almost twice as long. Every gun makes his launcher
// a level stronger now, and a box of grenades readies his three specials. Relics and the
// daily GLASS CANNON reach the blast too, which is half of what a banana does, and what
// he does is booked as his. In TAG he gets points for them, as before.
// @probe-timeout 60000
import { chromium } from 'playwright';

const fails = [], errors = [];
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) fails.push(name);
};
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1024, height: 768 } })).newPage();
page.on('pageerror', (e) => errors.push(e.message));
await page.route('**/api/runs**', (r) => r.fulfill({ json: { ok: true, entries: [] } }));
await page.goto('http://localhost:8765/', { waitUntil: 'commit' });
await page.waitForFunction(() => window.__game?.scene === 'title', null, { timeout: 40000 });
await page.evaluate(async () => {
    const { input, input2 } = await import('/src/input.js'), { achievements } = await import('/src/achievements.js'), { options } = await import('/src/options.js');
    const g = window.__game;
    Object.assign(window, { g, input, achievements, options });
    achievements.stats.bonziDefeated = true;
    const real = g.tick.bind(g); g.tick = () => {};
    let down = {};
    const held = input.isHeld.bind(input); input.isHeld = (a) => !!down[a] || held(a);
    window.step = (n = 1, a = null) => { for (let i = 0; i < n; i++) { input.update(); if (a && !i) input.pressed.add(a); real(); input.endFrame(); input2.endFrame(); } };
    window.hold = (keys, n) => { down = keys; step(n); down = {}; };
    window.enter = (n, hero = 'bonzi', tag = false) => {
        options.set('hero', hero); g._restartRun(); g.coopMode = tag; g.duoMode = false; g.transition = 0; g.transitionTarget = null; g.scene = 'stageCard'; g._startStage(n);
        for (let i = 0; i < 1500 && !(/Play$|^play$/.test(g.scene) && !g.transition); i++) step(1, i % 40 === 39 ? 'start' : null);
        g.enemies.enemies.length = 0; return g.player;
    };
    // A tough target that stands still, 60 pixels in front of him; how much it loses.
    window.target = (hp = 1e6) => {
        const p = g.player; g.enemies.enemies.length = 0;
        const e = g.enemies.spawn(p.x + 60, p.y - 4, 'folder'); Object.assign(e, { y: p.y - 10, w: 20, h: 32, hp, maxHp: hp, update() {}, touchDamage: 0, damage: 0 }); p.facing = 1; return e;
    };
});

// ---- crates ----
const crates = await page.evaluate(() => {
    const out = {}, p = enter(1), score = () => p.score;
    out.start = [p.weapon, p.weaponLevel];
    out.levels = ['LASER', 'SPREAD', 'HOMING'].map((w) => { const was = score(); p.pickup(w); return `${p.weapon} ${p.weaponLevel} +${score() - was}`; });
    p.iFrames = 0; p.hurt(1, -1); out.hit = [p.hp, p.maxHp, p.weapon, p.weaponLevel];
    p._screamCooldown = p._popupCooldown = p._gazeCooldown = 200; const was = score(), had = p.grenades; p.pickup('GRENADE');
    out.box = [p._screamCooldown, p._popupCooldown, p._gazeCooldown, score() - was, (p.grenades || 0) - (had || 0)];
    p.resetForStage(); out.next = [p.weapon, p.weaponLevel];
    // In TAG as it was.
    const t = enter(1, 'bonzi', true); g.activePlayerIdx = 1; g.player = g.players[1]; const b = g.players[1], s0 = b.score; b.pickup('LASER');
    out.tag = [t.character, b.character, b.weapon, b.weaponLevel, b.score - s0]; b._screamCooldown = 200; b.pickup('GRENADE'); out.tag.push(b._screamCooldown, b.grenades);
    g.coopMode = false;
    return out;
});
check('he starts with the launcher at level 1', String(crates.start) === 'BANANA,1', String(crates.start));
check('every gun he finds makes it stronger, up to level 3, then it is points', crates.levels.join(', ') === 'BANANA 2 +0, BANANA 3 +0, BANANA 3 +250', crates.levels.join(', '));
check('a hit does not cost him the level', crates.hit[0] < crates.hit[1] && crates.hit[2] === 'BANANA' && crates.hit[3] === 3, String(crates.hit));
check('a box of grenades readies his three specials', crates.box.slice(0, 3).every((c) => c === 0) && crates.box[3] > 0 && crates.box[4] === 0, String(crates.box));
check('the next stage begins at level 1, as with every gun', String(crates.next) === 'BANANA,1', String(crates.next));
check('in TAG a gun is 250 points for him and a grenade a grenade', crates.tag.slice(0, 5).join() === 'clippy,bonzi,BANANA,1,250' && crates.tag[5] > 0 && crates.tag[6] > 0, String(crates.tag));

// ---- what one banana does: the hit and the blast ----
const one = await page.evaluate(() => {
    // Throws one, lets it stick, sets it off. [hit, blast, ticks until he can fire again]
    const banana = (set = {}) => {
        const p = enter(1); Object.assign(p, set); const e = target(), full = e.hp, booked = () => p.dmgDealt.BANANA || 0, b0 = booked();
        for (let i = 0; i < 90 && !p.bullets.some((b) => b.stuck); i++) hold({ shoot: true }, i < 2 ? 1 : 0), step();
        const hit = full - e.hp; p.fireCooldown = 0; hold({ shoot: true }, 1); const wait = p.fireCooldown; step(2);
        return [hit, full - e.hp - hit, wait, booked() - b0].map((n) => Math.round(n * 100) / 100);
    };
    return { plain: banana(), glass: banana({ damageDealtMult: 2 }), edge: banana({ relicDmgMult: 1.3 }), light: banana({ relicDmgMult: 0.85 }), quick: banana({ relicFireMult: 0.8 }), slow: banana({ relicFireMult: 1.18 }) };
});
const times = (a, b, i) => (a[i] / b[i]).toFixed(2);
check('a banana hurts when it hits and again when it goes off', one.plain[0] > 0 && one.plain[1] > 0, String(one.plain));
check('GLASS CANNON doubles both', times(one.glass, one.plain, 0) === '2.00' && times(one.glass, one.plain, 1) === '2.00', `hit x${times(one.glass, one.plain, 0)}, blast x${times(one.glass, one.plain, 1)}`);
check('+30% and -15% damage reach the blast as well', times(one.edge, one.plain, 1) === '1.30' && times(one.light, one.plain, 1) === '0.85', `x${times(one.edge, one.plain, 1)}, x${times(one.light, one.plain, 1)}`);
check('a faster trigger is faster after a blast too, a slower one slower', one.quick[2] < one.plain[2] && one.slow[2] > one.plain[2], `${one.plain[2]} ticks, ${one.quick[2]}, ${one.slow[2]}`);
check('all of it is booked as his', Math.abs(one.plain[3] - one.plain[0] - one.plain[1]) < 0.02, `${one.plain[3]} of ${(one.plain[0] + one.plain[1]).toFixed(2)}`);

// ---- does it bring him level with Clippy? ----
const rate = await page.evaluate(() => {
    const per = (hero, level) => { const p = enter(1, hero); p.weaponLevel = level; const e = target(), full = e.hp; hold({ shoot: true }, 60); const from = e.hp; hold({ shoot: true }, 600); return Math.round((from - e.hp) / 10 * 10) / 10; };
    return { bonzi: [1, 2, 3].map((l) => per('bonzi', l)), clippy: per('clippy', 1) };
});
check('at level 3 his launcher does as much as the machine gun', rate.bonzi[0] < rate.bonzi[1] && rate.bonzi[1] < rate.bonzi[2] && rate.bonzi[2] > rate.clippy * 0.85 && rate.bonzi[2] < rate.clippy * 1.35, `${rate.bonzi.join(', ')} a second, Clippy ${rate.clippy}`);

// ---- JUGGERNAUT gives a heart, and it is a full one from the first stage on ----
const hearts = await page.evaluate(() => {
    const out = {};
    for (const hero of ['clippy', 'bonzi']) {
        enter(1, hero); g.runRelics = ['juggernaut']; const at = () => `${g.player.hp}/${g.player.maxHp}`, on = (n) => { g.transition = 0; g.scene = 'stageCard'; g._startStage(n); return at(); };
        out[hero] = [on(2), on(3)]; g.runRelics = ['juggernaut', 'glassEdge']; out[hero].push(on(4)); g.runRelics = [];
        // Drafted between two waves of ENDLESS, wounded: one heart more, not healed.
        const p = enter(1, hero); p.hp = 2; g.runRelics = ['juggernaut']; g._applyRunRelics(); out[hero].push(at()); g._applyRunRelics(); out[hero].push(at()); g.runRelics = [];
    }
    return out;
});
check('the heart of JUGGERNAUT is there from the first stage on', ['clippy', 'bonzi'].every((h) => hearts[h].join() === '5/5,5/5,4/4,3/5,3/5'), JSON.stringify(hearts));

// ---- what the player reads ----
const read = await page.evaluate(async () => {
    const out = {}, p = enter(1); p.pickup('LASER');
    const { weaponGuide } = await import('/src/weapon_guidance.js');
    out.guide = weaponGuide('BANANA').text; p.dmgDealt = { MG: 0, MELEE: 0 }; out.unfired = g._favoriteWeapon(); p.dmgDealt = { MG: 0, MELEE: 3, BANANA: 9 }; out.favourite = g._favoriteWeapon();
    options.set('hero', 'clippy'); out.coop = weaponGuide('BANANA').text;
    const c = enter(1, 'clippy'); c.dmgDealt = {}; out.clippy = g._favoriteWeapon();
    return out;
});
check('the advice says what guns are good for', /stronger/i.test(read.guide) && !/stronger/i.test(read.coop), read.guide);
check('FAVORITE is a weapon he has', read.unfired === 'BANANA' && read.favourite === 'BANANA' && read.clippy === 'MACHINE', `${read.unfired}, ${read.favourite}, ${read.clippy}`);

// ---- ROULETTE hands out guns; he starts at level 3 instead ----
const daily = await page.evaluate(() => {
    const day = (hero) => { enter(1, hero); g.dailyMode = true; g.dailyChallenge = { id: 'roulette', name: 'ROULETTE', desc: '', mods: { weaponRoulette: true } }; g.transition = 0; g.scene = 'stageCard'; g._startStage(2); const r = [g.player.weapon, g.player.weaponLevel]; g.dailyMode = false; g.dailyChallenge = null; return r; };
    return { bonzi: day('bonzi'), clippy: day('clippy') };
});
check('on a ROULETTE day he starts with the launcher at level 3, Clippy with a gun', String(daily.bonzi) === 'BANANA,3' && daily.clippy[0] !== 'MG' && daily.clippy[1] === 1, `${daily.bonzi}; ${daily.clippy}`);
check('no errors', !errors.length, errors.slice(0, 3).join(' | '));

await browser.close();
process.exit(fails.length ? 1 : 0);
