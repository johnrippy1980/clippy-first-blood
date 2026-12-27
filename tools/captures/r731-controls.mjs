// R731: every stage names the controls it has, and only those.
//
//  - the pause screen, the line under the picture, the side guide and the touch buttons told of
//    grenades, shields, dashes and jumps in stages whose engine never reads those buttons
//  - on touch the pause screen said JUMP JUMP / FIRE FIRE
//  - HOLD THE LINE told keyboard players MOUSE AIM only, though the arrows aim too
//  - that WASD and Space work beside the arrows stood nowhere
//  - C POUNCE and V THROW over Clippy were those letters on every device and for both players;
//    and since R729 the first grenade stopped the picture for everybody who skips the READY card
//
// First asks the engines what they react to, then compares it with what the screens say.
// @probe-timeout 45000
import { chromium } from 'playwright';

const fails = [], errors = [];
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) fails.push(name);
};
const browser = await chromium.launch();
async function open(options) {
    const page = await (await browser.newContext(options)).newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/api/runs**', (r) => r.fulfill({ json: { ok: true, entries: [] } }));
    await page.route('**/src/pixelfont.js', async (route) => {
        const r = await route.fetch();
        const log = "\n if (globalThis.__text && ctx.canvas.id === 'screen' && s) globalThis.__text.push({ s: String(s).toUpperCase(), x, y, scale, align });";
        await route.fulfill({ response: r, body: (await r.text()).replace(/(export function drawText(?:Outlined)?\([^{]*\{)/g, `$1${log}`) });
    });
    await page.goto('http://localhost:8765/', { waitUntil: 'commit' });
    await page.waitForFunction(() => window.__game?.scene === 'title', null, { timeout: 30000 });
    await page.evaluate(async () => {
        const { input, input2 } = await import('/src/input.js');
        const g = window.__game;
        Object.assign(window, { g, input, input2 });
        window.requestAnimationFrame = () => 0;                 // from here on the test turns the crank
        await new Promise((r) => setTimeout(r, 60));
        window.tick = (n = 1) => { for (let i = 0; i < n; i++) { g.tick(); input.endFrame(); input2.endFrame(); } };
        window.use = (device, style = 'xbox') => {
            input.activeDevice = device; input.gamepadStyle = style; input.gamepadIndex = device === 'gamepad' ? 0 : null;
            if (device !== 'gamepad') input._lastNonPadDevice = device;
        };
        window.words = () => { window.__text = []; g.render(); const t = window.__text; window.__text = null; return t; };
        window.said = () => words().map((w) => w.s);
        // The page around the picture looks again. (Leaving fullscreen would pause the game.)
        Object.defineProperty(document, 'fullscreenElement', { get: () => document.body });
        window.shell = () => document.dispatchEvent(new Event('fullscreenchange'));
        window.text = (q) => (document.querySelector(q)?.innerText || '').replace(/\s+/g, ' ').trim();
        window.page = () => { shell(); return { hint: document.getElementById('hint').textContent.replace(/\s+/g, ' '), guide: text('.guide-controls'), tip: document.getElementById('context-tip').textContent }; };
        window.deck = () => { shell(); return [...document.querySelectorAll('#touch-overlay .act-btn')].filter((b) => b.offsetParent && b.dataset.act !== 'pause').map((b) => b.textContent.trim()).join(' '); };
        window.where = () => Object.fromEntries([...document.querySelectorAll('#touch-overlay [data-act]')].filter((b) => b.offsetParent).map((b) => { const r = b.getBoundingClientRect(); return [b.dataset.act, [r.left, r.top, r.width].map(Math.round).join()]; }));
        window.pause = () => {
            const from = g.scene; g._enterPauseFrom(from); g._pauseAnim = 99;
            // What is drawn after the last choice and before the footer
            const all = said(), out = all.slice(all.lastIndexOf('QUIT TO TITLE') + 1, -1);
            g.scene = from; return out;
        };
        window.enter = async (stage) => {
            g.scene = 'title'; g.transition = 0; g._startStage(stage);
            for (let i = 0; i < 1500 && !(/play$/i.test(g.scene) && !(g.transition > 0)); i++) {
                if (i % 20 === 0) input.pressed.add('shoot');
                tick();
                if (i % 60 === 59) await new Promise((r) => setTimeout(r, 20));
            }
            input.releaseAll(); return g.scene;
        };
        // Which buttons the stage's engine asks for while it is being played
        window.reads = (n = 60) => {
            const seen = new Set(), own = [];
            for (const f of ['isPressed', 'isHeld']) { own.push([f, input[f]]); const was = input[f]; input[f] = function (a) { if (new Error().stack.split('\n').some((l) => /turret_arena|beatem_up|fps_arena|doom_engine/.test(l))) seen.add(a); return was.call(this, a); }; }
            tick(n);
            for (const [f] of own) delete input[f];
            return ['jump', 'shoot', 'shield', 'grenade', 'special', 'cycle'].filter((a) => seen.has(a));
        };
    });
    return page;
}

// stage: scene, what its engine reads, and how it is told
const STAGES = {
    6: { scene: 'fpsPlay', reads: 'jump shoot', deck: 'Jump Fire', hint: 'Z jump · X fire · Esc pause', pause: 'Z JUMP / X FIRE',
        pad: 'A jump · X fire · Menu pause', guide: ['Move ← →', 'Jump Z', 'Hold to fire X', 'A and D move, Space jumps'], p2: 'WASD move, F jump, G fire' },
    7: { scene: 'beatPlay', reads: 'jump shoot grenade', deck: 'Jump Punch Throw', hint: 'Z jump · X punch · V throw · Esc pause', pause: 'Z JUMP / X PUNCH|V THROW',
        pad: 'A jump · X punch · Y throw · Menu pause', guide: ['Walk ← ↑ ↓ →', 'Jump Z', 'Punch X', 'Throw something V', 'WASD moves, Space jumps'], p2: 'WASD move, F jump, G punch' },
    20: { scene: 'beatPlay', reads: 'jump shoot', deck: 'Jump Fire', hint: 'Z jump · X fire · Esc pause', pause: 'Z JUMP / X FIRE',
        pad: 'A jump · X fire · Menu pause', guide: ['Walk ← ↑ ↓ →', 'Jump Z', 'Hold to fire X', 'WASD moves, Space jumps'], p2: 'WASD move, F jump, G fire' },
    23: { scene: 'doomPlay', reads: 'jump shoot shield cycle', deck: 'Use Fire Map Swap', hint: 'Z open doors · X fire · B map · Esc pause', pause: 'Z OPENS DOORS|B FOR THE MAP',
        pad: 'A open doors · X fire · LB map · Menu pause', guide: ['Walk / turn ← ↑ ↓ →', 'Open doors Z', 'Show the map B', 'Swap weapon Q', 'WASD walks, Space opens doors'], p2: 'G calls Bonzi' },
    25: { scene: 'turretPlay', reads: 'shoot grenade', deck: 'Fire Bomb', hint: 'Mouse / arrows aim · X fire · V bomb · Esc pause', pause: 'MOUSE / ARROWS AIM|X FIRE / V BOMB',
        pad: 'Right stick aim · X fire · Y bomb · Menu pause', guide: ['Aim ← ↑ ↓ →', 'Hold to fire X', 'Throw a bomb V'], p2: 'WASD aim, G fire, R bomb' },
    1: { scene: 'play', deck: 'Jump Fire Dash Bomb Shield Swap', hint: 'Z jump · X fire · B shield · Esc pause', pause: 'Z JUMP / X FIRE|V GRENADE / B SHIELD',
        pad: 'A jump · X fire · LB shield · Menu pause', guide: ['Move / aim ← ↑ ↓ →', 'Jump Z', 'Hold to fire X', 'Special / dash C', 'Grenade V', 'Hold shield B', 'Swap weapon Q', 'Playing with the mouse? WASD moves, Space jumps.'], p2: 'WASD move, F jump, G fire' },
};
const LABELS = { jump: /Jump|Open doors/, shoot: /fire|Punch/, shield: /shield|map/, grenade: /Grenade|Throw/, special: /dash/, cycle: /Swap/ };

const desk = await open({ viewport: { width: 1280, height: 720 } });
for (const [stage, w] of Object.entries(STAGES)) {
    const s = await desk.evaluate(async (stage) => {
        const out = { scene: await enter(stage) };
        if (g._doomEngine) g._doomEngine._introT = 0;
        if (g._turretArena) tick(120);                          // HOLD THE LINE first
        out.reads = out.scene === 'play' ? null : reads().join(' ');
        use('gamepad'); out.pad = page().hint; out.padPause = pause();
        use('keyboard'); out.key = page(); out.pause = pause().join('|');
        const at = g.scene; g.scene = 'pause'; g._pauseReturnScene = at; out.paused = page().guide; g.scene = at;
        shell(); const r = document.documentElement; out.over = r.scrollHeight - r.clientHeight;
        return out;
    }, Number(stage));
    const guided = Object.keys(LABELS).filter((a) => LABELS[a].test(s.key.guide)).join(' ');
    if (s.reads !== null) check(`stage ${stage}: the engine reads ${w.reads}`, s.scene === w.scene && s.reads === w.reads, s.reads);
    check(`stage ${stage}: the side guide lists what there is`, w.guide.every((t) => s.key.guide.includes(t)) && (s.reads === null || guided === w.reads) && s.paused === s.key.guide, s.key.guide);
    check(`stage ${stage}: so do the line under the picture`, s.key.hint === w.hint && s.pad === w.pad, `${s.key.hint} || ${s.pad}`);
    check(`stage ${stage}: and the pause screen`, s.pause === w.pause, s.pause);
    if (w.scene === 'beatPlay') check(`stage ${stage}: the tip does not speak of dashing`, !/dash/.test(s.key.tip), s.key.tip);
}

// ---- the gun of HOLD THE LINE, WASD, and the signs over Clippy ----
const more = await desk.evaluate(async () => {
    const { options } = await import('/src/options.js');
    const { rebindKey, resetKeyBindings } = await import('/src/input.js');
    const out = {};
    await enter(25); const e = g._turretArena; e._introT = 0;
    const line = () => said().filter((s) => /AIM/.test(s));
    use('keyboard'); out.turret = line(); out.wide = Math.max(...words().filter((w) => /AIM/.test(w.s)).map((w) => w.s.length * 6 * w.scale));
    const x = e.player.aimX; input.held.add('right'); tick(10); input.held.delete('right'); out.moved = e.player.aimX - x;
    use('gamepad'); out.turretPad = line(); use('touch'); out.turretTouch = line(); use('keyboard');

    await enter(1);
    const hand = () => { shell(); return [...document.querySelectorAll('.guide-controls p, .manual-grid p')].map((p) => (p.hidden ? '' : p.textContent)).filter((t) => /mouse\?/.test(t)); };
    out.both = hand();
    rebindKey('grenade', 'a'); out.noA = hand();
    rebindKey('shield', ' '); out.none = hand();
    resetKeyBindings(); out.back = hand().length;
    use('gamepad'); out.handPad = hand(); use('keyboard');
    g.coopMode = g.duoMode = true; out.handDuo = hand(); g.coopMode = g.duoMode = false;

    // Both signs, made to show: hidden in the grass beside somebody, and with an unthrown grenade.
    options.set('showReady', false);
    const signs = (p) => {
        Object.assign(p, { _nameTimer: 0, _idleBarkTimer: 0, grenades: 1, _everThrewGrenade: false, _coverNearby: () => false });
        const look = (o) => {
            Object.assign(p, o); window.__text = [];
            try { p.draw(document.getElementById('screen').getContext('2d'), g.camera, g.level); } catch (e) { return e.message; }
            return window.__text.map((w) => w.s).filter((s) => /POUNCE|THROW/.test(s)).join();
        };
        const t = [look({ grassHidden: true, _pounceTarget: {} }), look({ grassHidden: false, _pounceTarget: null })];
        window.__text = null; return t.join(' | ');
    };
    Object.assign(g.player, { grenades: 1, _everThrewGrenade: false });
    try { g.render(); out.grenade = 'drawn'; } catch (e) { out.grenade = e.message; }
    out.signs = {};
    for (const [n, d, s] of [['keyboard', 'keyboard'], ['pad', 'gamepad'], ['playstation', 'gamepad', 'playstation'], ['touch', 'touch']]) { use(d, s); out.signs[n] = signs(g.player); }
    use('keyboard'); rebindKey('special', 'k'); out.signs.rebound = signs(g.player); resetKeyBindings();
    window.__achievements.stats.bonziDefeated = true;
    g.coopMode = g.duoMode = true; await enter(1); tick(2);
    out.signs.one = signs(g.players[0]); out.signs.two = signs(g.players[1]);
    use('keyboard'); input.gamepadIndex = 0; out.signs.twoPad = signs(g.players[1]); input.gamepadIndex = null;
    out.p2 = {};
    for (const stage of [6, 7, 20, 23, 25, 1]) { await enter(stage); out.p2[stage] = page().hint.split('Player 2: ')[1]; }
    g.coopMode = g.duoMode = false;
    return out;
}).catch((e) => ({ broke: e.message, turret: [], signs: {}, p2: {}, both: [], noA: [], none: [], handPad: [], handDuo: [] }));
check('nothing broke on the way', !more.broke, more.broke);
check('HOLD THE LINE: keyboard players hear of the arrows too, and they do aim', more.turret[0] === 'MOUSE / ARROWS AIM  HOLD X FIRE  V BOMB' && more.wide <= 240 && more.moved > 10, `${more.turret} (${more.moved})`);
check('with the other devices it says what it said', more.turretPad?.[0]?.startsWith('R STICK AIM') && more.turretTouch?.[0]?.startsWith('ARROWS AIM'), `${more.turretPad} | ${more.turretTouch}`);
check('WASD and Space stand in the side guide and in the "?" guide', more.both.length === 2 && more.both.every((t) => t === 'Playing with the mouse? WASD moves, Space jumps.'), more.both.join(' | '));
check('only as far as they are still bound', more.noA.join() === Array(2).fill('Playing with the mouse? Space jumps.').join() && !more.none.length && more.back === 2, JSON.stringify([more.noA, more.none]));
check('not with a controller, and not in DUO', more.both.length && !more.handPad.length && !more.handDuo.length, JSON.stringify([more.handPad, more.handDuo]));
check('the first grenade does not stop the picture when the READY card is off', more.grenade === 'drawn', more.grenade);
const SIGNS = { keyboard: ['C', 'V'], pad: ['B', 'Y'], playstation: ['CIRCLE', 'TRI'], touch: ['DASH', 'BOMB'], rebound: ['K', 'V'], one: ['C', 'V'], two: ['H'], twoPad: ['B'] };      // player 2 is Bonzi, who throws none
for (const [who, [a, b]] of Object.entries(SIGNS)) check(`the signs over him name the right buttons (${who})`, more.signs[who] === `${a} TO POUNCE | ${b ? `${b} TO THROW` : ''}`, more.signs[who]);
for (const [stage, w] of Object.entries(STAGES)) check(`stage ${stage}: player 2 is told his part`, more.p2[stage] === w.p2, more.p2[stage]);
await desk.context().close();

// ---- phones ----
for (const [name, viewport] of [['upright', { width: 390, height: 844 }], ['sideways', { width: 844, height: 390 }]]) {
    const phone = await open({ viewport, isMobile: true, hasTouch: true });
    const got = await phone.evaluate(async (stages) => {
        const out = {};
        for (const stage of stages) { await enter(stage); use('touch'); out[stage] = { deck: deck(), where: where(), pause: pause().join('|'), hint: page().hint, up: getComputedStyle(document.querySelector('.dpad-up')).opacity }; }
        return out;
    }, name === 'upright' ? [1, 7, 20, 25, 6, 23] : [1, 7, 25]);
    for (const [stage, s] of Object.entries(got)) {
        const w = STAGES[stage];
        check(`phone ${name}, stage ${stage}: ${w.deck}`, s.deck === w.deck, s.deck);
        const moved = Object.keys(s.where).filter((a) => s.where[a] !== got[1].where[a]);
        check(`phone ${name}, stage ${stage}: every button where it always is`, !moved.length, moved.join());
        const pause = { 23: 'USE OPENS DOORS|MAP SHOWS THE WAY', 25: 'ARROWS AIM' }[stage] || '';
        check(`phone ${name}, stage ${stage}: the pause screen does not repeat the buttons`, s.pause === pause, s.pause);
        if (!['1', '23'].includes(stage)) check(`phone ${name}, stage ${stage}: the line below fits the stage`, !/together|shield/i.test(s.hint), s.hint);
    }
    if (got[6]) check('phone: up and down are dim where they do nothing, and only there', got[6].up < 0.5 && Object.entries(got).every(([n, s]) => n === '6' || s.up === '1'), Object.values(got).map((s) => s.up).join());
    await phone.context().close();
}

check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
console.log(fails.length ? `\nFAILED: ${fails.join('; ')}` : '\nall good');
process.exit(fails.length ? 1 : 0);
