// R734: what an independent check of R733 found.
//
// Bonzi: his bananas climbed over crates and small enemies and were purple, a special he was holding when
// he died went off in the next life, texts named a BOMB that no button is called, and a
// daily banner promised him a gun. For everybody: progress is never lost to an old tab, a
// second tab or a step back to an older version, the co-op trophies for the FULL campaign
// ask for the campaign, and the ending is there when it begins.
// @probe-timeout 60000
import { chromium } from 'playwright';

const fails = [], errors = [];
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) fails.push(name);
};
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1024, height: 768 } });
await context.route('**/api/runs**', (r) => r.fulfill({ json: { ok: true, entries: [] } }));
await context.route('**/src/pixelfont.js', async (route) => {
    const r = await route.fetch();
    const log = "\n if (globalThis.__text && s) globalThis.__text.push(String(s).toUpperCase());";
    await route.fulfill({ response: r, body: (await r.text()).replace(/(export function drawText(?:Outlined)?\([^{]*\{)/g, `$1${log}`) });
});
const open = async (page) => {
    page ||= await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('http://localhost:8765/', { waitUntil: 'commit' });
    await page.waitForFunction(() => window.__game?.scene === 'title', null, { timeout: 40000 });
    await page.evaluate(async () => {
        const [i, a, o, s, c, w] = await Promise.all(['input', 'achievements', 'options', 'sprites', 'control_prompts', 'weapon_guidance'].map((m) => import(`/src/${m}.js`)));
        const g = window.__game, input = i.input;
        Object.assign(window, { g, input, achievements: a.achievements, LIST: a.ACHIEVEMENT_LIST, options: o.options, sprites: s.sprites, prompts: c, weaponGuide: w.weaponGuide });
        const real = g.tick.bind(g); g.tick = () => {};
        const down = new Set(), held = input.isHeld.bind(input); input.isHeld = (k) => down.has(k) || held(k); window.down = down;
        window.tick = (n = 1, k = null) => { for (let x = 0; x < n; x++) { input.update(); if (k && !x) input.pressed.add(k); real(); input.endFrame(); i.input2.endFrame(); } };
        window.go = (scene) => { g.transition = 0; g.transitionTarget = null; g._menuReturnScene = 'mainMenu'; g.scene = scene; };
        window.said = (draw = () => g.render()) => { window.__text = []; draw(); const t = window.__text; window.__text = null; return t; };
        window.enter = (n, hero = 'bonzi', mode = null) => {
            options.set('hero', hero); g._restartRun(); g.coopMode = !!mode; g.duoMode = mode === 'duo'; g.sharedLives = mode ? 6 : 3; go('stageCard'); g._startStage(n);
            for (let x = 0; x < 1500 && !(/Play$|^play$/.test(g.scene) && !g.transition); x++) tick(1, x % 40 === 39 ? 'start' : null);
            return g.player;
        };
        window.menu = (action) => { go('mainMenu'); g.mainMenuIndex = g._mainMenuItems().findIndex((r) => r.action === action); tick(1, 'shoot'); };
    });
    return page;
};
const page = await open();
await page.evaluate(() => { achievements.stats.bonziDefeated = true; achievements.unlocked.add('clear_game'); g.unlockedStage = 13; });

// ---- his bananas go where he aims ----
const shots = await page.evaluate(() => {
    const clear = () => { g.enemies.enemies.length = 0; g.pickups.crates.length = 0; g.pickups.walls.length = 0; };
    // Does one shot reach a low enemy on the ground in front of him?
    const hits = (hero, mode, how) => [30, 60, 90, 120].filter((gap) => {
        let p = enter(1, hero, mode); if (mode) { g.activePlayerIdx = 1; g.player = g.players[1]; p = g.player; }
        clear(); p.godMode = true; p.facing = 1; tick(20); p.bullets.length = 0;
        const e = g.enemies.spawn(p.x + p.w + gap, p.y, 'stapler'); Object.assign(e, { y: p.y + p.h - e.h, hp: 1e6, maxHp: 1e6, activated: true, _grace: 0, update() {}, contactDmg: 0 });
        const aim = () => { if (how !== 'mouse') return; input.hasMouse = true; input.aimActive = true; input._pointerAimAt = performance.now(); input.mouseX = e.x + e.w / 2 - g.camera.viewX; input.mouseY = e.y + e.h / 2 - g.camera.viewY; };
        aim(); p.fireCooldown = 0; down.add('shoot'); tick(1, 'shoot'); down.delete('shoot'); for (let i = 0; i < 70 && e.hp === 1e6; i++) { aim(); tick(); }
        input.aimActive = false; input.hasMouse = false; g.coopMode = false;
        return e.hp < 1e6;
    }).join();
    return { alone: hits('bonzi'), mouse: hits('bonzi', null, 'mouse'), partner: hits('clippy', 'tag'), clippy: hits('clippy') };
});
check('a level shot reaches a stapler on the ground, near and far', shots.alone === '30,60,90,120' && shots.clippy === shots.alone, `Bonzi ${shots.alone || 'never'}, Clippy ${shots.clippy}`);
check('with the crosshair on it too, and as the partner', shots.mouse === '30,60,90,120' && shots.partner === shots.mouse, `mouse ${shots.mouse || 'never'}, TAG ${shots.partner || 'never'}`);

// ---- and they are yellow, in flight, stuck and when they burst; those of his copy are not ----
const colours = await page.evaluate(async () => {
    const names = ['flight', 'flight_2', 'flight_3', 'flight_4', 'stuck', 'pulse', 'detonate', 'burst_1', 'burst_2', 'burst_3'].map((n) => `banana_${n}`), green = [1, 2, 3, 4].map((n) => `r724_banana_green_flight_${n}`);
    await sprites.load([...names, ...green]); const c = document.createElement('canvas'), x = c.getContext('2d', { willReadFrequently: true });
    const count = (list) => { const n = { yellow: 0, purple: 0, green: 0, missing: 0 }; for (const k of list) { const img = sprites.images.get(k); if (!img) { n.missing++; continue; } c.width = img.width; c.height = img.height; x.drawImage(img, 0, 0); const d = x.getImageData(0, 0, c.width, c.height).data;
        for (let i = 0; i < d.length; i += 4) { const [r, g, b, a] = d.slice(i, i + 4); if (a < 128) continue; if (r > 150 && g > 90 && b < r * 0.75 && r >= g) n.yellow++; else if (b > g + 40 && r > g + 20) n.purple++; else if (g > r + 15 && g > b + 30) n.green++; } } return n; };
    const { WEAPON } = await import('/src/constants.js'), shots = (mode, hero) => { enter(26, hero, mode); const b = g.enemies.spawnBoss(300, 170, 'BONZI'), seen = new Set(); g.player.godMode = true; for (let i = 0; i < 2400 && !seen.size; i++) { b.hp = b.maxHp; tick(); for (const e of g.enemies.bullets) if (/banana/.test(e._bonziShot)) seen.add(e._bonziShot); } g.coopMode = false; return [...seen].join(); };
    return { his: count(names), copy: count(green), colour: WEAPON.BANANA.color, against: { bonzi: shots(null, 'bonzi'), clippy: shots(null, 'clippy'), tag: shots('tag', 'clippy') } };
});
check('his bananas are yellow', colours.his.yellow > 800 && !colours.his.purple && !colours.his.missing && colours.colour === '#ffd83a', JSON.stringify(colours.his));
check('those of his copy are green when a Bonzi is on our side', colours.copy.green > 60 && !colours.copy.yellow && colours.against.bonzi === 'banana_green' && colours.against.tag === 'banana_green' && colours.against.clippy === 'banana', JSON.stringify([colours.copy, colours.against]));

// ---- LOCK ON aims, and a banana sits the right way round on what it hit ----
const sits = await page.evaluate(() => {
    const out = {}, p = enter(1); p.godMode = true; g.enemies.enemies.length = 0; g.pickups.crates.length = 0; tick(20); p.facing = 1;
    out.lock = [16, 32, 48].map((up) => { p.bullets.length = 0; g.enemies.enemies.length = 0; const e = g.enemies.spawn(p.x + 80, p.y - up, 'folder'); Object.assign(e, { hp: 1e6, maxHp: 1e6, activated: true, _grace: 0, update() {}, contactDmg: 0 }); p._gazeCooldown = 0; p._gaze(); p.fireCooldown = 0; down.add('shoot'); tick(1, 'shoot'); down.delete('shoot'); for (let i = 0; i < 60 && e.hp === 1e6; i++) tick(); return e.hp < 1e6; }).join();
    p._gazeTimer = 0; p._gazeTarget = null; g.enemies.enemies.length = 0;
    // Shot flat at the ground, and slanted at a wall and a ceiling of stage 3: what is under its peel?
    const throwAt = (q, x, y, vx, vy) => { q.bullets.length = 0; q.bullets.push({ x, y, prevX: x, prevY: y, vx, vy, damage: 1.5, color: '#fff', weapon: 'BANANA', banana: true, life: 90, hits: new Set() }); for (let i = 0; i < 80 && !q.bullets[0]?.stuck; i++) q._updateBullets(g.level); return q.bullets[0]?._sits; };
    out.ground = throwAt(p, p.x + 30, p.y - 6, 3.2, 1.2);
    // Its target is killed by somebody else: it falls down.
    const e = g.enemies.spawn(p.x + 50, p.y - 30, 'cabinet'); Object.assign(e, { hp: 9, activated: true, _grace: 0, update() {}, contactDmg: 0, y: p.y - 40 }); p.bullets.length = 0; p.bullets.push({ x: e.x - 12, y: e.y + 6, prevX: e.x - 12, prevY: e.y + 6, vx: 3.4, vy: 0, damage: 1.5, color: '#fff', weapon: 'BANANA', banana: true, life: 90, hits: new Set() }); const b = p.bullets[0]; for (let i = 0; i < 30 && !b.stuck; i++) tick(); const from = b.y; e.alive = false; for (let i = 0; i < 40; i++) tick(); out.drops = b._stickTarget === null && b.y > from + 10 && g.level.isSolid(b.x, b.y + 5);
    const q = enter(3), L = g.level, free = (x, y) => !L.isSolid(x, y); let wall = null, roof = null; tick(5);
    for (let y = 40; y < 200; y += 4) for (let x = 40; x < L.width - 40; x += 4) { if (!free(x, y)) continue; if (!wall && [-8, 0, 8].every((d) => L.isSolid(x + 6, y + d)) && free(x - 24, y) && free(x, y + 14) && free(x, y - 14)) wall = [x, y]; if (!roof && [-10, 0, 10].every((d) => L.isSolid(x + d, y - 6)) && free(x, y + 24)) roof = [x, y]; }
    out.wall = throwAt(q, wall[0] - 12, wall[1] + 12, 2.4, -2.5); out.roof = throwAt(q, roof[0] - 13, roof[1] + 11, 2.6, -2.2);
    return out;
});
check('LOCK ON sends the banana to what it is on, 16 to 48 pixels above him', sits.lock === 'true,true,true', sits.lock);
check('a banana sits upright on the ground, sideways on a wall, upside down on a ceiling', sits.ground === 0 && sits.wall === 3 && sits.roof === 2, JSON.stringify(sits));
check('and falls when its target is gone', sits.drops === true);
const tagIn = await page.evaluate(() => { enter(1, 'clippy', 'tag'); g.enemies.enemies.length = 0; g.player.godMode = true; tick(10); g._beginTagSwap(); const b = g.players[1]; for (let i = 0; i < 200 && !b.bullets.length; i++) tick(); const at = []; for (let i = 0; i < 24; i += 6) { at.push(b.bullets.at(-1)?.x); tick(6); } g.coopMode = false; return at.every((x, i) => !i || Math.abs(x - at[i - 1]) > 8); });
check('the bananas he brings into TAG fly on while he lands', tagIn);

// ---- a special that was held does not wait for the next life ----
const held = await page.evaluate(() => {
    const out = {}, used = (p) => p._screamCooldown + p._popupCooldown + p._gazeCooldown;
    for (const [name, ticks] of [['scream', 6], ['popups', 40]]) {
        const p = enter(1); down.add('grenade'); tick(1, 'grenade'); tick(ticks); p.hp = 1; p.iFrames = 0; p.secondChanceUsed = true; p.hurt(9, 1);
        tick(10); down.delete('grenade'); for (let i = 0; i < 400 && g.player.hp <= 0; i++) tick(); tick(5); out[name] = [g.player.hp > 0, used(g.player)];
    }
    let p = enter(1); down.add('grenade'); tick(1, 'grenade'); tick(5); p.resetForStage(); down.delete('grenade'); tick(5); out.stage = used(p);
    // Let go while the game was paused.
    p = enter(1); down.add('grenade'); tick(1, 'grenade'); tick(5); g._enterPauseFrom('play'); down.delete('grenade'); tick(40); g.transition = 0; g.transitionTarget = null; g.scene = 'play'; tick(5); out.pause = used(g.player);
    // A quick press and a quick release count as ever.
    p = enter(1); down.add('grenade'); tick(1, 'grenade'); tick(4); down.delete('grenade'); tick(2); out.tap = p._screamCooldown > 600;
    // Swapped out in TAG with the key down, let go, and back again.
    enter(1, 'clippy', 'tag'); g._beginTagSwap(); for (let i = 0; i < 200; i++) tick(); const b = g.players[1]; down.add('grenade'); tick(1, 'grenade'); tick(5); g._beginTagSwap(); down.delete('grenade'); for (let i = 0; i < 200; i++) tick(); g._beginTagSwap(); tick(3); out.tag = [g.player === b, used(b)]; g.coopMode = false;
    return out;
});
check('a scream or popups held while he dies do not go off in the next life', String(held.scream) === 'true,0' && String(held.popups) === 'true,0', JSON.stringify(held));
check('nor in the next stage, after a pause, or when he comes back in TAG', held.stage === 0 && held.pause === 0 && held.tap && String(held.tag) === 'true,0', JSON.stringify([held.stage, held.pause, held.tap]));

// ---- words ----
const words = await page.evaluate(async () => {
    const out = {}, today = { id: 'roulette', name: 'ROULETTE', desc: 'RANDOM WEAPON EACH STAGE.', mods: { weaponRoulette: true } };
    options.set('showReady', false);
    enter(15); g.enemies.enemies.length = 0; g.player.grenades = 4; tick(40); out.plate = said().filter((t) => /TO THROW$/.test(t) && !/ZONE/.test(t)).join();
    const c = enter(15, 'clippy'); g.enemies.enemies.length = 0; c.grenades = 4; c._everThrewGrenade = false; tick(40); out.clippysPlate = said().filter((t) => /^\S+ TO THROW$/.test(t)).join();
    options.set('showReady', true);
    for (const hero of ['bonzi', 'clippy']) { options.set('hero', hero); g.dailyMode = true; g.dailyChallenge = today; go('story'); g.storyPage = 0; g.storyTimer = 100; out[`banner_${hero}`] = said(() => g._drawDailyStoryBanner()).join(' | '); g.dailyMode = false; g.dailyChallenge = null; }
    // On a phone.
    const device = input.activeDevice; input.activeDevice = 'touch'; options.set('hero', 'bonzi'); enter(1);
    go('ready'); g.storyTimer = 60; out.ready = said().filter((t) => /BOMB|SCREAM/.test(t)).join(' | ');
    out.tip = [weaponGuide('BANANA', { compact: true }).text, weaponGuide('BANANA').text].join(' | '); out.gun = weaponGuide('MG', { compact: true }).text;
    enter(15); const zone = []; for (let x = 60 * 16; x < 90 * 16; x += 48) { g.player.x = x; zone.push(...said()); } out.zone = [...new Set(zone)].filter((t) => /STUNS|BOMB|POPUP/.test(t)).join(' | ');
    document.getElementById('help-button').click(); const d = document.getElementById('controls-dialog'); out.dialog = d.innerText.replace(/\s+/g, ' ').match(/\S+ A scream that stuns/)?.[0]; d.close(); input.activeDevice = device;
    // The pause screen with a PlayStation controller, in a panel 184 pixels wide.
    input.activeDevice = 'gamepad'; const style = Object.getOwnPropertyDescriptor(input, 'gamepadStyle') || Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'gamepadStyle');
    Object.defineProperty(input, 'gamepadStyle', { get: () => 'playstation', configurable: true }); out.pad = prompts.pauseHelp('apePlay');
    Object.defineProperty(input, 'gamepadStyle', { get: () => 'xbox', configurable: true }); out.xbox = prompts.pauseHelp('apePlay'); if (style) Object.defineProperty(input, 'gamepadStyle', style); else delete input.gamepadStyle; input.activeDevice = device;
    return out;
});
check('nobody tells him to throw a grenade', !words.plate && /TO THROW/.test(words.clippysPlate), `him "${words.plate}", Clippy "${words.clippysPlate}"`);
check('on a ROULETTE day the banner promises him what he gets', /LAUNCHER AT LEVEL 3 EACH STAGE/.test(words.banner_bonzi) && /RANDOM WEAPON/.test(words.banner_clippy), `${words.banner_bonzi}; ${words.banner_clippy}`);
check('on a phone every text names the button as it is called', ![words.ready, words.tip, words.zone, words.dialog].some((t) => /BOMB/i.test(t)) && /SCREAM/.test(words.ready) && /SCREAM STUNS/i.test(words.tip) && /SCREAM STUNS/.test(words.zone) && /^Scream /.test(words.dialog), `${words.ready} || ${words.tip.slice(0, 120)} || ${words.zone} || ${words.dialog}`);
check('his keys stay inside the pause panel with every controller', [...words.pad, ...words.xbox].every((l) => l.length * 6 <= 184) && words.xbox.some((l) => /POPUPS/.test(l)), `${words.pad.join(' // ')} || ${words.xbox.join(' // ')}`);

// ---- boss practice says what he holds and whom he meets ----
const drill = await page.evaluate(() => {
    options.set('hero', 'bonzi'); g._restartRun(); menu('bossPractice'); const b = g.bossPractice; b.bossIndex = 9; b.weaponIndex = 2; const list = said().join(' | '); b.start(); tick(3); const fight = said().join(' | '); b.leave();
    return { list, fight };
});
check('boss practice shows the level he chose, and that P8 is a copy', /BANANA {2}L3/.test(drill.fight) && /COPY OF BONZI/.test(drill.list), drill.fight.match(/BANANA {2}L\d/)?.[0]);

// ---- CONTINUE before he has cleared anything is a run that counts ----
const begin = await page.evaluate(() => { achievements.stats.bonziStagesCleared.clear(); options.set('hero', 'bonzi'); g._restartRun(); const label = g._mainMenuItems()[0].label; menu('continue'); const r = [label, g.transitionTarget || g.scene, g._runWarped, g.runCheckpoints?.[0]?.key]; g._restartRun(); return r; });
check('CONTINUE: STAGE 01 as Bonzi is a new run that counts', begin.join() === 'CONTINUE: STAGE 01,story,false,bonzi', begin.join());

// ---- the best campaign, one for each ----
const best = await page.evaluate(() => {
    const run = (hero, time, letter) => { options.set('hero', hero); g._restartRun(); g._runWarped = false; g.player = { score: 1 }; g.totalTime = time; g._runRank = { letter }; const f = g._evalCampaignPB(); g._restartRun(); return `${f.time ? 'time ' : ''}${f.rank ? 'rank' : ''}`.trim() || '-'; };
    const out = [run('clippy', 80000, 'B'), run('bonzi', 90000, 'C'), run('bonzi', 70000, 'C'), run('clippy', 75000, 'B')], s = achievements.stats;
    menu('stats'); tick(2);
    return { out, kept: [s.bestCampaignTime, s.bestCampaignRank, s.bonziBestCampaignTime, s.bonziBestCampaignRank], row: said().find((t) => /\/BONZI \d\d:\d\d/.test(t)) };
});
check('the best campaign is kept for each hero', best.out.join() === 'time rank,time rank,time,time' && best.kept.join() === '75000,B,70000,C' && best.row === '20:50 B/BONZI 19:26 C', JSON.stringify(best));

// ---- the ending is fetched while the last stage is played, whoever it belongs to ----
const ahead = await page.evaluate(async () => {
    const out = {}, real = sprites.load;
    for (const [name, hero, mode, n] of [['alone', 'bonzi', null, 13], ['clippy', 'clippy', null, 13], ['tag', 'clippy', 'tag', 13], ['duo', 'clippy', 'duo', 22], ['p8', 'bonzi', null, 26]]) {
        const asked = new Set(); sprites.load = (names, ...r) => { for (const x of names) asked.add(x); return Promise.resolve(); };
        options.set('hero', hero); g._restartRun(); g.coopMode = !!mode; g.duoMode = mode === 'duo'; g.currentStage = n; g._aheadAsked = false; g._fetchAhead(); await 0;
        out[name] = ['ending', 'epi_comeback', 'ending_bonzi', 'card_recyclebin_2026'].filter((x) => asked.has(x)).join('+'); g.coopMode = g.duoMode = false;
    }
    sprites.load = real; return out;
});
check('co-op fetches the ending it shows, and so does each hero alone', /^ending\+epi_comeback/.test(ahead.tag) && /^ending\+epi_comeback/.test(ahead.duo) && /^ending\+epi_comeback/.test(ahead.clippy) && !/ending_bonzi/.test(ahead.tag + ahead.clippy) && /ending_bonzi/.test(ahead.alone) && /recyclebin/.test(ahead.p8), JSON.stringify(ahead));

// ---- credits ----
const credits = await page.evaluate(() => {
    const out = {}, seen = [], real = sprites.images.get.bind(sprites.images);
    const show = (hero) => { options.set('hero', hero); go('credits'); g.storyTimer = 65; g._creditsSkipped = true; seen.length = 0; sprites.images.get = (k) => { seen.push(k); return real(k); }; const t = said(); sprites.images.get = real; return [seen.find((k) => /^epi_/.test(k)), t.at(-1)]; };
    achievements.stats.life.stagePlays = {}; out.bonzi = show('bonzi'); out.clippy = show('clippy');
    for (const n of g._stageSelectList()) achievements.stats.life.stagePlays[n] = 1; out.known = show('clippy')[1];
    go('credits'); g._creditsSkipped = true; g.storyTimer = 5000; tick(2); out.after = [g.scene, g._creditsSkipped]; return out;
});
check('the credits end where they say, and begin slowly again', /TO CONTINUE$/.test(credits.bonzi[1]) && /FOR TITLE$/.test(credits.known) && credits.after[1] === false, JSON.stringify(credits));
check('and run over his own last picture', credits.bonzi[0] === 'epi_bonzi_beach' && credits.clippy[0] === 'epi_mac_siri');

// ---- DUO, ENDLESS: a relic does not give a heart to one who is down for good ----
const down = await page.evaluate(() => { enter(27, 'clippy', 'duo'); const [a, b] = g.players; a.hp = 0; b.hp = 2; g.runRelics = ['juggernaut']; g._applyRunRelics(); const r = [a.hp, a.maxHp, b.hp, b.maxHp]; g.runRelics = []; g.coopMode = g.duoMode = false; g._restartRun(); return r; });
check('JUGGERNAUT gives the living a heart, not the fallen', down.join() === '0,5,3,5', down.join());

// ---- the trophies for the FULL campaign in co-op ----
const trophy = await page.evaluate(() => {
    const s = achievements.stats, of = (id) => LIST.find((a) => a.id === id), was = [s.coopStagesCleared, s.duoStagesCleared], all = [1, 2, 3, 25, 4, 23, 5, 6, 7, 8, 9, 10, 11, 12, 13], out = {};
    const at = (tag, duo) => { s.coopStagesCleared = new Set(tag); s.duoStagesCleared = new Set(duo); return [of('coop_campaign').gate(s), of('duo_campaign').gate(s), of('coop_campaign').progress?.(s).join('/'), of('duo_campaign').progress?.(s).join('/')].join(); };
    out.last = at([13], [13]); out.most = at(all.slice(1), all.slice(1)); out.all = at(all, all.filter((n) => n !== 23)); [s.coopStagesCleared, s.duoStagesCleared] = was; return out;
});
check('the trophies for the full campaign ask for all of it', trophy.last === 'false,false,1/15,1/14' && /^false,false/.test(trophy.most) && trophy.all === 'true,true,15/15,14/14', JSON.stringify(trophy));

// ---- a new player who leaves in the secret stage finds the way back ----
const secret = await page.evaluate(() => {
    const s = achievements.stats, was = [g.unlockedStage, s.furthestStage, s.secretStageDiscovered]; options.set('hero', 'clippy'); s.secretStageDiscovered = false; s.furthestStage = 1; g.unlockedStage = 1; achievements.unlocked.delete('clear_game');
    g._restartRun(); g.unlockedStage = 1; enter(1, 'clippy'); g.unlockedStage = 1; g.stageStats.damageTaken = 0; g._onStageClear(); for (let i = 0; i < 2000 && g.currentStage !== 14; i++) tick(1, i % 20 === 19 ? 'shoot' : null);
    const at = g.currentStage; g._restartRun(); const out = [at, g._mainMenuItems()[0].label, s.furthestStage]; [g.unlockedStage, s.furthestStage, s.secretStageDiscovered] = was; achievements.unlocked.add('clear_game'); return out;
});
check('who leaves in the secret stage finds CONTINUE', secret.join() === '14,CONTINUE: STAGE 02,2', secret.join());

// ---- progress never goes backwards ----
const KEY = 'clippy_achievements';
await page.evaluate(() => {
    const s = achievements.stats; for (const n of [1, 2, 3]) s.bonziStagesCleared.add(n); Object.assign(s, { bonziBestTimeTrialTime: 1500, bestTimeTrialTime: 1200, furthestStage: 9, bestScore: 50000, dailyStreak: 4, dailyStreakBest: 6, lastDailyDay: '20261226', bestCampaignRank: 'B' });
    s.stageMedals = { 1: { noDamage: true, allKills: false, secret: false } }; achievements.unlocked.add('bonzi_campaign'); achievements._save();
});
const state = () => page.evaluate(() => { const s = achievements.stats; return [[...s.bonziStagesCleared].sort((a, b) => a - b).join('+'), s.bonziBestTimeTrialTime, s.bestTimeTrialTime, s.furthestStage, s.bestScore, `${s.dailyStreak} of ${s.dailyStreakBest}`, s.bestCampaignRank, `${+s.stageMedals[1]?.noDamage}${+s.stageMedals[1]?.allKills}`, achievements.unlocked.has('bonzi_campaign')].join(' '); });
const before = await state();
// A tab with R732, opened before all that, starts a stage: it knows nothing of Bonzi, is behind in most things, and has beaten one time.
await page.evaluate((KEY) => {
    const d = JSON.parse(localStorage.getItem(KEY)), s = d.stats; for (const k of Object.keys(s)) if (/^bonzi(?:Stages|Best)/.test(k)) delete s[k];
    d.unlocked = d.unlocked.filter((x) => x !== 'bonzi_campaign'); Object.assign(s, { furthestStage: 5, bestScore: 20000, bestTimeTrialTime: 1100, dailyStreak: 9, lastDailyDay: '20261220', bestCampaignRank: 'C', stageMedals: { 1: { noDamage: false, allKills: true, secret: false } } });
    localStorage.setItem(KEY, JSON.stringify(d));
}, KEY);
await open(page); const after = await state();
check('an old tab or a step back to R732 costs nothing', before === '1+2+3 1500 1200 9 50000 4 of 6 B 10 true' && after === '1+2+3 1500 1100 9 50000 4 of 6 B 11 true', `${before}  ->  ${after}`);
// Two tabs with this version: the second one was opened earlier and saves later.
const other = await open(); await page.evaluate(() => { achievements.stats.bonziStagesCleared.add(25); achievements.stats.furthestStage = 11; achievements._save(); });
await other.evaluate(() => { achievements.stats.bestScore = 60000; achievements._save(); }); await other.close(); await open(page); const two = await state();
check('two tabs add up', two === '1+2+3+25 1500 1100 11 60000 4 of 6 B 11 true', two);
await page.evaluate((KEY) => localStorage.setItem(KEY, '{"unlocked":["first'), KEY); await open(page); const mended = await state();
check('a damaged save is mended from the second copy', mended === two, mended);
// An older tab wins something while this one is open, and this one saves next.
const older = await page.evaluate((KEY) => { achievements._save(); const d = JSON.parse(localStorage.getItem(KEY)); d.stats.furthestStage = 13; d.stats.lifeCleared = [...d.stats.lifeCleared, 21]; d.unlocked = [...d.unlocked, 'combo_30']; localStorage.setItem(KEY, JSON.stringify(d)); achievements.countLifeDeath(); const n = JSON.parse(localStorage.getItem(KEY)); return [n.stats.furthestStage, n.stats.lifeCleared.includes(21), n.unlocked.includes('combo_30')].join(); }, KEY);
check('what an older tab has won in between is kept as well', older === '13,true,true', older);
// A daily cleared while the clock was half a year ahead, and a save from before R728, which knows only the stages it has played.
const clock = await page.evaluate((KEY) => { const s = achievements.stats, today = new Date(), key = `${today.getFullYear()}${String(today.getMonth() + 1).padStart(2, '0')}${String(today.getDate()).padStart(2, '0')}`; for (const k of [KEY, KEY + '_2']) { const d = JSON.parse(localStorage.getItem(k)); Object.assign(d.stats, { lastDailyDay: '29990101', dailyStreak: 1 }); localStorage.setItem(k, JSON.stringify(d)); } Object.assign(s, { lastDailyDay: key, dailyStreak: 7 }); achievements._save(); const n = JSON.parse(localStorage.getItem(KEY)).stats; return n.lastDailyDay === key && n.dailyStreak === 7; }, KEY);
check('a clock that was wrong does not stop the daily streak', clock);
await page.evaluate((KEY) => { const d = JSON.parse(localStorage.getItem(KEY + '_2')); d.stats.furthestStage = 3; localStorage.setItem(KEY + '_2', JSON.stringify(d)); const old = JSON.parse(JSON.stringify(d)); old.schemaVersion = 705; delete old.stats.furthestStage; old.stats.life = { stagePlays: { 1: 1, 2: 1, 8: 1 } }; localStorage.setItem(KEY, JSON.stringify(old)); }, KEY);
await open(page); const ancient = await page.evaluate(() => achievements.stats.furthestStage);
check('a save from before R728 keeps the stages it has played', ancient === 8, `stage ${ancient}`);
// Storage blocked: the ghosts of the session stay.
const ghosts = await page.evaluate(async () => { const { ghost } = await import('/src/ghost.js'), real = Storage.prototype.getItem, set = Storage.prototype.setItem; Storage.prototype.getItem = Storage.prototype.setItem = () => { throw new Error('blocked'); };
    const run = (n, time) => { ghost.startRecording(n); ghost.record(0, 1, 1, 1); return ghost.finishRecording(n, time); }, out = [run(91, 600), run(92, 700), run(91, 900), ghost.bestTime(91), ghost.bestTime(92)]; Storage.prototype.getItem = real; Storage.prototype.setItem = set; return out.join(); });
check('without storage the ghosts of the session stay', ghosts === 'true,true,false,600,700', ghosts);
check('no errors', !errors.length, errors.slice(0, 3).join(' | '));

await browser.close();
process.exit(fails.length ? 1 : 0);
