// R731: relics work in the stages with their own engines too.
//
// The pause screen listed them as held and one was offered right before stages 6 and 7,
// but the corridors, the brawler, the first-person stages and the turret never read them.
// They count whole hearts, single points of damage and a few ticks between shots, so the
// test measures over many shots and hits whether the percentages really arrive.
//
// Stages are entered, restarted and continued the way a player does it; after that the
// test steps the game's own tick, so a busy machine cannot change the numbers.
// @probe-timeout 60000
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
await page.evaluate(async () => {
    const { input, input2 } = await import('/src/input.js');
    const g = window.__game;
    const tick = g.tick.bind(g);
    g.tick = () => {};                                      // only step() moves the game from here
    let down = {};
    for (const i of [input, input2]) {
        const held = i.isHeld.bind(i), axis = i.axis.bind(i);
        i.isHeld = (a) => !!down[a] || held(a);
        i.axis = () => (down.axis ? { ...down.axis } : axis());
    }
    window.step = (n = 1, press = null) => {
        for (let k = 0; k < n; k++) {
            input.update();
            if (press && k === 0) input.pressed.add(press);
            tick();
            input.endFrame();
        }
    };
    window.hold = (keys, n) => { down = keys; step(n); down = {}; };
    window.engine = () => g._turretArena || g._doomEngine || g._fpsArena || g._beatEmUp;
    window.toPlay = () => { for (let i = 0; i < 1500 && !(/Play$|^play$/.test(g.scene) && g.transition === 0); i++) step(1, i % 40 === 39 ? 'start' : null); return g.scene; };
    window.enter = (n, relics = []) => { g.transition = 0; g.runRelics = [...relics]; g.scene = 'stageCard'; g._startStage(n); toPlay(); return calm(); };
    // Nobody else in the room, and nothing that ends the fight.
    window.calm = () => {
        const e = engine();
        e._introT = 0;
        if (g._fpsArena) { e.phase = 'boss'; e.turrets = []; e.grunts = []; e.barriers = []; e.shields = []; e.core = null; e.enemyBullets = []; }
        else if (g._beatEmUp) { e.enemies = []; e._waveCleared = () => false; e._nextWaveAt = 0; e._meleeIntroBark = 0; e._meleeIntroShown = true; }
        else if (g._doomEngine) { e.entities = []; e.t = 600; }
        else { e._tickWave = () => {}; e._checkWaveClear = () => {}; e.monsters = []; }
        return e;
    };
    // Shots in 600 ticks of holding fire (fists: of pressing it every tick).
    window.shots = (n, relics) => {
        const e = enter(n, relics), what = e.meleeMode ? '_melee' : '_fire', real = e[what].bind(e);
        let count = 0;
        e[what] = (...a) => { count++; return real(...a); };
        for (let i = 0; i < 600; i++) {
            if (g._turretArena) { e.player.heat = 0; }
            if (e.meleeMode) step(1, 'shoot'); else hold({ shoot: true }, 1);
        }
        return count;
    };
    // Health lost by a tough enemy in 100 hits.
    window.dealt = (n, relics) => {
        const e = enter(n, relics), p = e.player;
        const foe = { alive: true, hp: 1000, maxHp: 1000, hitFlash: 0 };
        for (let i = 0; i < 100; i++) {
            if (g._fpsArena) {
                e.core = Object.assign(foe, { x: 128, y: 80, w: 30, h: 30 });
                e.shields = [{ alive: false }];             // his cover is gone
                e.bullets = [{ x: 128, y: 80, vx: 0, vy: 0, life: 9, _pIdx: 0 }];
                e._tickBullets();
            } else if (g._beatEmUp) {
                Object.assign(foe, { type: 'brawler', w: 36, h: 46, x: p.x + p.w / 2 + p.facing * 12 - 18, y: p.y + p.h / 2 - 23, attackCD: 99 });
                e.enemies = [foe];
                e.bullets = [{ x: foe.x + 5, y: foe.y + 5, vx: 0, vy: 0, life: 9, _pIdx: 0 }];
                e._tickBullets();
            } else if (g._doomEngine) {
                e.entities = [Object.assign(foe, { kind: 'clone', x: p.x, y: p.y })];
                e.bullets = [{ x: p.x, y: p.y, vx: 0, vy: 0, life: 9, dmg: 1 }];
                e._tickBullets();
            } else {
                e.voltron = Object.assign(foe, { x: 128, y: 160, scale: 0.9, targetScale: 0.9, phase: 1 });
                e.bullets = [{ x: 128, y: 100, t: 0.5, ax: 128, ay: 100, startX: 128, startY: 150, fromX: 128, fromY: 150, life: 9, _pIdx: 0 }];
                e._tickBullets();
            }
        }
        return 1000 - foe.hp;
    };
    // Hearts lost in 20 hits of one, and whether every count on the way was whole.
    window.taken = (n, relics) => {
        const e = enter(n, relics), p = e.player;
        p.hp = 1000;
        let whole = true;
        for (let i = 0; i < 20; i++) {
            p.iframes = 0; p.rageFrames = 0;
            if (g._turretArena) e._bossProjectileHit({ damage: 1 });
            else (e._damagePlayer || e._hitPlayer).call(e, 1, p);
            whole &&= Number.isInteger(p.hp);
        }
        return whole ? 1000 - p.hp : `not whole: ${p.hp}`;
    };
    // How far he (or his aim) gets in 20 ticks.
    window.walked = (n, relics) => {
        const e = enter(n, relics), p = e.player, turret = !!g._turretArena;
        if (g._doomEngine) {
            for (let y = 1; y < e.mapH - 1; y++) for (let x = 1; x < e.mapW - 6; x++) {
                if ([0, 1, 2, 3, 4, 5].every((k) => !e._solidAt(x + k + 0.5, y + 0.5))) { p.x = x + 0.5; p.y = y + 0.5; }
            }
            p.angle = 0;
        } else if (turret) p.aimX = 100; else p.x = (e.scroll || 0) + 60;
        const from = turret ? p.aimX : p.x;
        hold({ axis: g._doomEngine ? { x: 0, y: -1 } : { x: 1, y: 0 } }, 20);
        return (turret ? p.aimX : p.x) - from;
    };
});
const near = (a, b, off) => typeof a === 'number' && Math.abs(a - b) <= off;

// ---- what each relic does, engine by engine ----
const ENGINES = { 6: ['corridor', 100, 30], 7: ['brawler', 50, 32], 23: ['first person', 150, 1.2], 25: ['turret', 150, 48] };
for (const [n, [name, shots, walk]] of Object.entries(ENGINES)) {
    const m = await page.evaluate((s) => ({
        plain: [shots(s, []), dealt(s, []), taken(s, []), walked(s, [])],
        fast: shots(s, ['hairTrigger']), slow: shots(s, ['juggernaut']),
        hard: dealt(s, ['glassEdge']), soft: dealt(s, ['featherfoot']),
        hurt: taken(s, ['berserker']), quick: walked(s, ['featherfoot']), heavy: walked(s, ['hairTrigger']),
    }), +n);
    check(`${name}: without relics nothing changes`, m.plain[0] === shots && m.plain[1] === 100 && m.plain[2] === 20 && near(m.plain[3], walk, 0.001), m.plain.join(', '));
    check(`${name}: HAIR TRIGGER +25%, JUGGERNAUT -15% fire rate`, near(m.fast, shots / 0.8, 1) && near(m.slow, shots / 1.15, 1), `${shots} -> ${m.fast} / ${m.slow} shots`);
    check(`${name}: GLASS EDGE +30%, FEATHERFOOT -15% damage`, near(m.hard, 130, 1) && near(m.soft, 85, 1), `100 -> ${m.hard} / ${m.soft}`);
    check(`${name}: BERSERKER takes 25% more, in whole hearts`, near(m.hurt, 25, 1), `20 -> ${m.hurt}`);
    check(`${name}: FEATHERFOOT +35%, HAIR TRIGGER -15% speed`, near(m.quick, walk * 1.35, 0.01) && near(m.heavy, walk * 0.85, 0.01), `${walk} -> ${m.quick.toFixed(2)} / ${m.heavy.toFixed(2)}`);
}
const heat = await page.evaluate(() => [[], ['hairTrigger']].map((r) => {
    const e = enter(25, r); let n = 0; const real = e._fire.bind(e); e._fire = (p) => { n++; real(p); };
    let t = 0; while (!e.player.overheated && t < 900) { hold({ shoot: true }, 1); t++; } return [t, n];
}));
check('the turret does not overheat sooner for firing faster', near(heat[1][0], heat[0][0], 4) && heat[1][1] > heat[0][1] * 1.2, `ticks, shots: ${heat.join(' | ')}`);

// ---- hearts, on every one of these stages ----
const hearts = await page.evaluate(() => [6, 7, 9, 16, 19, 20, 22, 23, 25].map((n) => {
    const one = (r) => { const p = enter(n, r).player; return `${p.hp}/${p.maxHp}`; };
    return `${n}: ${one([])} ${one(['juggernaut'])} ${one(['glassEdge'])}`;
}));
check('one heart more or less on all nine stages', hearts.every((h) => / 6\/6 7\/7 5\/5$/.test(h)), hearts.join(', '));
const duo = await page.evaluate(() => {
    const g = window.__game;
    g.coopMode = g.duoMode = true;
    const r = [6, 7, 25].map((n) => enter(n, ['juggernaut', 'featherfoot']).players.map((p) => `${p.maxHp} ${p.relicSpeedMult} ${p.relicDmgMult}`));
    g.coopMode = g.duoMode = false; g.players = [null, null]; g.player = null;
    return r;
});
check('in duo both players get the same', duo.every(([a, b]) => a === b && a === '7 1.35 0.85'), JSON.stringify(duo));

// ---- in a run: chosen after stage 5, kept through RESTART STAGE and CONTINUE ----
const run = await page.evaluate(() => {
    const g = window.__game, r = {};
    const look = () => `stage ${g.currentStage}: ${engine()?.player.maxHp} hearts, rate ${engine()?.player.relicFireMult}`;
    g.runRelics = []; g.runCheckpoints = []; g._runWarped = false;
    g.scene = 'stageCard'; g._startStage(5); toPlay();
    g._onStageClear();
    for (let i = 0; i < 1500 && g.scene !== 'relicPick'; i++) step(1, i % 40 === 39 ? 'start' : null);
    r.offered = g.scene;
    for (let i = 0; i < 99 && !g._relicOffer.choices.some((c) => c.id === 'juggernaut'); i++) g._relicOffer = g._buildRelicOffer();
    while (g._relicOffer.choices[g._relicOffer.index].id !== 'juggernaut') step(1, 'right');
    step(1, 'shoot'); toPlay();
    r.entered = look();
    step(1, 'pause');
    for (let i = 0; i < 9 && g._pauseOptions()[g.pauseIndex] !== 'RESTART STAGE'; i++) step(1, 'down');
    for (let i = 0; i < 3 && g.scene === 'pause'; i++) step(1, 'shoot');
    toPlay(); r.restarted = look();
    const e = calm(); e.player.lives = 0; e.player.hp = 1; e.player.rageFrames = 0; e._damagePlayer(9, e.player);
    for (let i = 0; i < 300 && g.scene !== 'gameOver'; i++) step(1);
    r.over = g.scene; step(60);
    for (let i = 0; i < 4 && g._gameOverOptions()[g.gameOverIndex] !== 'CONTINUE'; i++) step(1, 'down');
    step(1, 'shoot'); toPlay(); r.continued = look();
    return r;
});
const want = 'stage 6: 7 hearts, rate 1.15';
check('a relic chosen after stage 5 works in stage 6', run.offered === 'relicPick' && run.entered === want, run.entered);
check('and after RESTART STAGE, once', run.restarted === want, run.restarted);
check('and after GAME OVER and CONTINUE', run.over === 'gameOver' && run.continued === want, `${run.over}, ${run.continued}`);
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
console.log(fails.length ? `\nFAILED: ${fails.join('; ')}` : '\nall good');
process.exit(fails.length ? 1 : 0);
