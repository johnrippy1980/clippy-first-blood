// R732: what four reviewers found in the recorded effects before they went out. None of it was
// loud: a warning that broke off, a hum in the pause menu, a hero who landed twice. Each of these
// is a real situation in the running game, played again here.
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
    const { input } = await import('/src/input.js');
    const g = window.__game, T = 16, out = {};
    window.requestAnimationFrame = () => 0;
    while (!audio._banks.has('platform')) await new Promise((ok) => { setTimeout(ok, 60); });
    await audio.everything('common', 'platform', 'gorilla', 'corridor', 'brawler', 'world');
    audio.prepare = () => {};
    let now = 0, inside = false;
    const log = [], at = audio.sfxAt.bind(audio), plain = audio.sfx.bind(audio), hush = audio.hush.bind(audio);
    audio.sfxAt = (name, gain = 1, ...more) => { if (gain >= 0.02) log.push({ name, gain, t: now }); inside = true; try { at(name, gain, ...more); } finally { inside = false; } };
    audio.sfx = (name, arg) => { if (!inside) log.push({ name, gain: 1, t: now }); return plain(name, arg); };
    audio.hush = (name) => { log.push({ name: '-' + name, gain: 1, t: now }); hush(name); };
    const take = () => log.splice(0), of = (l, ...names) => l.filter((s) => names.includes(s.name));
    const tick = (n = 1, keys = [], each = null) => {
        for (const k of keys) { input.held.add(k); input.pressed.add(k); }
        for (let i = 0; i < n; i++) { if (g.player) g.player.iFrames = 60; each?.(i); g.tick(); now++; input.pressed.clear(); input.released.clear(); }
        for (const k of keys) input.held.delete(k);
        return take();
    };
    const stage = (n, scene = 'play') => { g._startStage(n); g.transition = 0; g.transitionTarget = null; g.scene = scene; g.miniBossSpawned = true; if (scene === 'play') { g.enemies.enemies.length = 0; g.enemies.bullets.length = 0; g.pickups.clear(); g.player.rageUsedThisStage = true; } take(); };
    const put = (x, y) => { Object.assign(g.player, { x, y: y - g.player.h, vx: 0, vy: 0 }); g.camera.snapTo(x, y); take(); };

    // ---- a ledge that gives way ----
    out.ledge = [];
    for (const n of [3, 8, 11]) {
        stage(n); const L = g.level, { TILE } = await import('/src/constants.js'); let spot = null;
        for (let y = 2; y < L.tiles.length && !spot; y++) for (let x = 2; x < L.tiles[0].length && !spot; x++) if (L.tiles[y][x] === TILE.BREAKABLE && !L.tiles[y - 1][x] && !L.tiles[y - 2][x]) spot = [x, y];
        if (!spot) { out.ledge.push(`${n}: no ledge`); continue; }
        put(spot[0] * T + 2, spot[1] * T - 1); const l = tick(60);
        out.ledge.push([n, of(l, 'ledgeCrack').length, of(l, '-ledgeCrack').filter((s) => s.t <= (of(l, 'ledgeFall')[0]?.t ?? 1e9)).length, (of(l, 'ledgeFall')[0]?.t ?? 0) - (of(l, 'ledgeCrack')[0]?.t ?? 0)]);
        if (n === 3) { stage(3); put(spot[0] * T + 2, spot[1] * T - 1); tick(8); put(spot[0] * T + 2, spot[1] * T - 60); g.player.vy = -4; out.leaves = of(tick(16), '-ledgeCrack').length; }
    }

    // ---- the arcs of stage 13: whoever stands in one has heard it strike ----
    stage(13); const L = g.level, cols = L._arcCols; let struck = 0, unheard = 0;
    if (cols.length) {
        const live = []; for (let i = 0; i < 480; i++) {
            const col = cols[Math.floor(i / 24) % cols.length]; put(col * T + 2, g.player.y + g.player.h);
            const l = tick(1); live.push(...of(l, 'arcZap').map((s) => s.t));
            if ((L.frame + L.arcOffsetForTile(col)) % 120 === 101) { struck++; if (!live.some((t) => now - t < 20)) unheard++; }
        }
    }
    out.arcs = [struck, unheard];

    // ---- the pause menu is silent ----
    out.pause = {};
    for (const [n, scene] of [[13, 'play'], [20, 'beatPlay'], [7, 'beatPlay'], [23, 'doomPlay']]) { stage(n, scene); tick(60); g._enterPauseFrom(scene); take(); out.pause[n] = [...new Set(tick(1500).map((s) => s.name))].filter((s) => s !== 'pauseEnter' && s !== 'mgTail').join(' '); g.scene = scene; }

    // ---- without its recording the hum of a lamp is not a buzz every third of a second ----
    stage(2); tick(30); const lamp = audio._takes.get('fluorescent'); audio._takes.delete('fluorescent'); out.buzz = of(tick(300), 'fluorescent').length; audio._takes.set('fluorescent', lamp); out.hum = of(tick(300), 'fluorescent').length;

    // ---- a summoner who is held up at the moment of his call ----
    stage(11); { const p = g.player, wire = g.enemies.spawn(p.x + 90, p.y, 'summoner'); wire.settle?.(g.level); wire._initialGrace = 0; wire.timer = 206; let folder = 0; const l = tick(60, [], (i) => { if (i === 2) wire._stunTimer = 6; wire.hp = 99; if (!folder && g.enemies.enemies.length > 1) folder = now; }); out.summon = [of(l, 'summonCast').length, folder > 0]; }

    // ---- two paper jets: the one that is shot does not take the other one's howl with it ----
    stage(13); { const p = g.player; const a = g.enemies.spawn(p.x + 40, p.y - 90, 'dive_bomber'), b = g.enemies.spawn(p.x - 40, p.y - 90, 'dive_bomber'); a.attackTimer = b.attackTimer = 0; a._heard('jetDive'); b._heard('jetDive'); take();
        const dive = (e) => { e._diveWindup = 0; e.behavior === 'dive_bomb' && e._tickDive?.(g.level, p); }; dive(a); dive(b); take();
        let first = null, second = null; tick(200, [], () => { for (const e of [a, b]) if (e._diveWindup > 0 || e._dived) { if (!first) first = e; else if (e !== first && !second) second = e; } if (second && !out.jets) { take(); first.hurt(99, 1, {}); const one = of(take(), '-jetDive').length; second.hurt(99, 1, {}); out.jets = [one, of(take(), '-jetDive').length]; } }); }

    // ---- the plasma gun put away while it charges ----
    stage(23, 'doomPlay'); { const e = g._doomEngine, p = e.player; e._introT = 0; e.entities.length = 0; for (const w of Object.values(p.weapons)) { w.owned = true; if (w.ammo !== Infinity) w.ammo = 9; } p.weaponIdx = 3; tick(12, ['shoot']); p.weaponIdx = 0; const l = tick(3); p.weaponIdx = 3; const back = tick(5); out.plasma = [of(l, '-bfgCharge').length, of(back, 'electricalSpark').length]; }

    // ---- tagged in from mid-air he lands once ----
    g._restartRun(); g.coopMode = true; stage(2); tick(20); g.player.vy = -5; g.player.onGround = false; g.player.y -= 30; tick(2); g.tagCooldownT = 0; g._beginTagSwap(); const swap = tick(95); out.tag = of(swap, 'gorillaLand', 'land').map((s) => s.t - swap[0].t); g.coopMode = false;
    out.next = (() => { g.player.onGround = true; tick(30); g.player.vy = -5; g.player.onGround = false; return of(tick(80), 'gorillaLand', 'land').length; })();
    return out;
});
check('a ledge cracks until it breaks, on every stage that has one', r.ledge.filter((l) => Array.isArray(l)).length >= 2 && r.ledge.every((l) => !Array.isArray(l) || (l[1] === 1 && l[2] === 0 && l[3] > 15)), JSON.stringify(r.ledge));
check('and falls silent when he leaves it in time', r.leaves >= 1, String(r.leaves));
check('nobody is struck by an arc he has not heard', r.arcs[0] >= 2 && r.arcs[1] === 0, `${r.arcs[1]} of ${r.arcs[0]}`);
check('the pause menu is silent', Object.values(r.pause).every((s) => !s), JSON.stringify(r.pause));
check('a lamp whose recording is missing does not buzz', r.buzz === 0 && r.hum >= 10, `${r.buzz}, with it ${r.hum}`);
check('a summoner is heard before his folder comes, held up or not', r.summon[0] === 1 && r.summon[1], JSON.stringify(r.summon));
check('a paper jet that is shot ends its own howl only', r.jets?.[0] === 0 && r.jets?.[1] === 1, JSON.stringify(r.jets));
check('the plasma gun stops whining when it is put away', r.plasma[0] === 1 && r.plasma[1] === 0, r.plasma.join(', '));
check('tagged in from the air he lands once, and after the next jump again', r.tag.length === 1 && r.tag[0] > 60 && r.next === 1, `${r.tag.join(', ')}; ${r.next}`);
check('no page errors', !errors.length, errors.slice(0, 3).join('; '));
await browser.close();
console.log(fails.length ? `\nFAILED: ${fails.join('; ')}` : '\nall good');
process.exit(fails.length ? 1 : 0);
