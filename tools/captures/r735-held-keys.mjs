// R735: what is held down stays down, and is no new press.
//
// DUO divides keys and controller between two players, and every pause, card and menu gives
// them back to one. On the way everything was forgotten that was still down. So the next tick
// saw new presses: START ended the pause it had just begun, player 2's held fire chose in the
// menu (with the stick up: QUIT TO TITLE), and player 1 stood still after the pause with his
// key pressed. A key repeats as well while it is held; that is no press either.
// Real key events throughout, the second one of a key that is down being a repeat, and a
// controller as the browser shows it.
// @probe-timeout 60000
import { chromium } from 'playwright';

const fails = [], errors = [];
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) fails.push(name);
};
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1024, height: 768 } })).newPage(), keys = page.keyboard;
page.on('pageerror', (e) => errors.push(e.message));
await page.route('**/api/runs**', (r) => r.fulfill({ json: { ok: true, entries: [] } }));
await page.addInitScript(() => {
    window.pad = { index: 0, id: 'Xbox 360 Controller', connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
    navigator.getGamepads = () => (window.padOn ? [window.pad, null, null, null] : [null, null, null, null]);
});
await page.goto('http://localhost:8765/', { waitUntil: 'commit' });
await page.waitForFunction(() => window.__game?.scene === 'title', null, { timeout: 40000 });
await page.evaluate(async () => {
    const [i, o] = await Promise.all(['input', 'options'].map((m) => import(`/src/${m}.js`)));
    const g = window.__game; Object.assign(window, { g, input: i.input, input2: i.input2, options: o.options, keysFor: i.keysForAction });
    window.requestAnimationFrame = () => 0;      // the page's own loop would eat the key presses
    window.PAD = { jump: 0, shoot: 2, start: 9, up: 12, down: 13, right: 15 };
    window.hold = (...names) => { for (const [n, b] of Object.entries(PAD)) pad.buttons[b].pressed = names.includes(n); };
    window.tick = (n = 1) => { const seen = [g.scene]; for (let x = 0; x < n; x++) { if (/play$/i.test(g.scene)) calm(); input.update(); g.tick(); input.endFrame(); if (seen.at(-1) !== g.scene) seen.push(g.scene); } return seen.join('>'); };
    const calm = () => { if (!g._stageEngine() && g.enemies) { g.enemies.enemies.length = 0; g.enemies.bullets.length = 0; } for (const p of [...g.players, ...(g._stageEngine()?.players || [g._stageEngine()?.player])]) if (p) Object.assign(p, { hp: p.maxHp, iFrames: 99, iframes: 99 }); };
    window.enter = (n, duo = true) => { hold(); input.releaseAll(); input2.releaseAll(); g._restartRun(); g.coopMode = g.duoMode = duo; g.sharedLives = 6; g.transition = 0; g.transitionTarget = null; g.scene = 'stageCard'; g._startStage(n);
        for (let x = 0; x < 2500 && !(/play$/i.test(g.scene) && !g.transition); x++) { if (x % 30 === 29) input.pressed.add('start'); tick(); } tick(10); };
    window.row = () => g.scene + (g.scene === 'pause' ? `[${g._pauseOptions()[g.pauseIndex]}${g._pauseArmed ? ' ARMED' : ''}]` : '');
});
const tick = (n) => page.evaluate((k) => tick(k), n), row = () => page.evaluate(() => row());
const esc = async () => { await keys.down('Escape'); await tick(5); await keys.up('Escape'); await tick(3); };

// ---- player 2 on the controller holds something while the pause begins ----
await page.evaluate(() => { window.padOn = true; });
const held = {};
for (const [stage, sets] of [[1, [['shoot'], ['jump'], ['right', 'shoot'], ['up', 'shoot'], ['down', 'shoot']]], [25, [['up', 'shoot']]], [23, [['up', 'shoot']]], [6, [['shoot']]], [7, [['shoot']]]]) {
    await page.evaluate((n) => enter(n), stage);
    for (const set of sets) {
        await page.evaluate((s) => { hold(...s); tick(20); }, set); await esc(); await tick(60); const p1 = await row();
        await page.evaluate(() => { hold(); tick(20); }); await esc(); const back = await row();
        await page.evaluate((s) => { hold(...s); tick(20); hold(...s, 'start'); tick(7); hold(...s); tick(60); }, set); const p2 = await row();
        await page.evaluate(() => { hold(); tick(20); }); await esc();
        held[`${stage} ${set.join('+')}`] = [p1, p2].every((r) => r === 'pause[RESUME]') && !/pause/.test(back) ? 'ok' : `${p1} ${back} ${p2}`;
    }
}
check('whoever asks for the pause, what player 2 holds does not choose in it', Object.values(held).every((v) => v === 'ok'), JSON.stringify(held));

await page.evaluate(() => { enter(1); hold('up'); tick(10); }); await keys.down('Escape');
const hammer = await page.evaluate(() => { const at = []; for (let k = 0; k < 9; k++) { hold('up', 'shoot'); tick(5); hold('up'); tick(5); at.push(row()); } return [...new Set(at)].join(); }); await keys.up('Escape');
const after = await page.evaluate(() => { hold(); tick(20); hold('shoot'); const s = tick(4); hold(); return s; });
check('nor do his shots, six a second; once he has let go, they do', hammer === 'pause[RESUME]' && after === 'pause>play', `${hammer}, then ${after}`);
await page.evaluate(() => enter(1)); await keys.down('Escape'); const both = await page.evaluate(() => { tick(4); hold('start'); tick(6); hold(); tick(20); return row(); }); await keys.up('Escape');
check('if both ask for the pause, it stays one', both === 'pause[RESUME]', both);

// Player 1 is not kept from the menu by what the other one does.
const own = {};
for (const [name, press] of [['a click', async () => { const [x, y] = await page.evaluate(() => { for (let k = 0; k < 40; k++) g.render(); const t = g._menuTargets.find((q) => { q.select?.(); return g._pauseOptions()[g.pauseIndex] === 'RESUME'; }), c = document.getElementById('screen').getBoundingClientRect(); return [c.left + (t.x + t.w / 2) * c.width / 256, c.top + (t.y + t.h / 2) * c.height / 224]; }); await page.mouse.click(x, y); }], ['X', () => keys.press('KeyX')], ['Enter', () => keys.press('Enter')], ['START', () => page.evaluate(() => { hold('shoot', 'start'); })]]) {
    await page.evaluate(() => { enter(1); hold('shoot'); tick(20); }); await esc(); await tick(12); const before = await row(); await press(); await tick(3); own[name] = [before, await row()].join('>'); await page.evaluate(() => hold());
}
check('player 1 can choose while player 2 holds fire: by click, X, Enter; and START resumes', Object.values(own).every((v) => v === 'pause[RESUME]>play'), JSON.stringify(own));
await page.evaluate(() => { enter(1); hold('start'); }); const mine = []; for (let k = 0; k < 9; k++) { await keys.down('KeyX'); await tick(5); await keys.up('KeyX'); await tick(5); mine.push(await row()); if (!k) await page.evaluate(() => hold()); }
await tick(14); await keys.press('KeyX'); await tick(3); const done = await row();
check('and if player 2 asks for the pause, the shots of player 1 do not choose either', mine.every((r) => r === 'pause[RESUME]') && done === 'play', `${[...new Set(mine)]}, then ${done}`);

// ---- and after it, each goes on with what he holds ----
const goOn = {};
for (const [name, own, on] of [['player 1', ['ArrowRight', 'KeyX'], 0], ['player 2 on the keyboard', ['KeyD', 'KeyG'], 1], ['player 2 on the controller', null, 1], ['alone', ['ArrowRight', 'KeyX'], 0]]) {
    await page.evaluate(([duo, usePad]) => { window.padOn = usePad; enter(1, duo); const [a, b] = g.players; if (b) { a.x = b.x = 90; } }, [name !== 'alone', !own]);
    if (own) for (const k of own) await keys.down(k); else await page.evaluate(() => hold('right', 'shoot'));
    await tick(12); await esc(); const paused = await row(); await tick(20); await keys.down('Escape'); await tick(2);
    goOn[name] = await page.evaluate((i) => { const p = (g.players[i] || g.player), x = p.x; let shots = 0; const push = p.bullets.push; p.bullets.push = function (...b) { shots += b.length; return push.apply(this, b); }; tick(40); delete p.bullets.push; return [row(), Math.round(p.x - x), shots]; }, on);
    await keys.up('Escape'); if (own) for (const k of own) await keys.up(k); await page.evaluate(() => hold()); goOn[name].unshift(paused);
    await tick(5); goOn[name].push(await page.evaluate(() => [...input.held, ...input2.held].join('+') || 'nothing held'));
}
check('after the pause each walks and fires on, and stops when he lets go', Object.values(goOn).every(([p, s, way, shots, left]) => p === 'pause[RESUME]' && s === 'play' && way > 40 && shots > 0 && left === 'nothing held'), JSON.stringify(goOn));

// ---- alone: a key that is held when the window loses the focus ----
await page.evaluate(() => { window.padOn = false; enter(1, false); }); await keys.down('KeyX'); await tick(10);
await page.evaluate(() => { window.dispatchEvent(new Event('blur')); tick(3); }); const away = await row();
for (let k = 0; k < 6; k++) { await keys.down('KeyX'); await tick(4); } const still = await row(); await keys.up('KeyX'); await tick(3); await keys.down('KeyX'); await tick(3); const fresh = await row(); await keys.up('KeyX');
check('the pause after a change of window waits for a new press', away === 'pause[RESUME]' && still === away && fresh === 'play', `${away} ${still} ${fresh}`);

const lost = {};
for (const set of [['shoot'], ['jump'], ['up', 'shoot'], ['start']]) { lost[set.join('+')] = await page.evaluate((s) => { window.padOn = true; enter(1, false); hold(...s.filter((a) => a !== 'start')); tick(20); hold(...s); window.dispatchEvent(new Event('blur')); tick(30); const r = [row()]; hold(); tick(5); hold('shoot'); tick(3); hold(); r.push(row()); window.padOn = false; tick(3); return r.join('>'); }, set); }
check('with a controller too', Object.values(lost).every((v) => v === 'pause[RESUME]>play'), JSON.stringify(lost));
await page.evaluate(() => { enter(1, false); g.scene = 'mainMenu'; tick(3); }); await keys.down('Meta'); await page.evaluate(() => { for (const t of [window]) t.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', code: 'KeyA', metaKey: true, bubbles: true })); }); await keys.up('Meta');
const cmd = await page.evaluate(() => { const out = []; for (const duo of [false, true]) { g._restartRun(); g.coopMode = g.duoMode = duo; g.sharedLives = 6; g.transition = 0; g.transitionTarget = null; g.scene = 'stageCard'; g._startStage(1); for (let x = 0; x < 2500 && !(g.scene === 'play' && !g.transition); x++) { if (x % 30 === 29) input.pressed.add('start'); tick(); } for (const p of g.players) if (p) p.x = 200; tick(40); out.push(...g.players.filter(Boolean).map((p) => Math.round(p.x))); } return out.join(); });
check('Cmd+A in a menu does not walk anybody to the left afterwards', cmd === '200,200,200', cmd);

// ---- both go on after GAME OVER and CONTINUE ----
await page.evaluate(() => { enter(1); for (const p of g.players) p.x = 90; }); for (const k of ['ArrowRight', 'KeyD', 'KeyG']) await keys.down(k); await tick(5);
await page.evaluate(() => { g.sharedLives = 0; g._fadeTo('gameOver'); }); await tick(120); const over = await row(); await keys.press('Enter'); await tick(3);
const goes = await page.evaluate(() => { const at = g.players.map((p) => p.x); tick(40); return [row(), ...g.players.map((p, i) => Math.round(p.x - at[i]))]; }); for (const k of ['ArrowRight', 'KeyD', 'KeyG']) await keys.up(k);
check('after GAME OVER and CONTINUE both walk on with the keys they hold', over === 'gameOver' && goes[0] === 'play' && goes[1] > 40 && goes[2] > 40, `${over} ${goes}`);

// ---- CONTROLS: the key that picked the row is not the answer ----
await page.evaluate(() => { options.set('keyBinds', {}); g._restartRun(); g.scene = 'controls'; g.controlsIndex = 0; tick(3); });
for (let k = 0; k < 4; k++) { await keys.down('ArrowDown'); await tick(2); await keys.up('ArrowDown'); await tick(2); }
await keys.down('KeyX'); await tick(30); for (let k = 0; k < 4; k++) { await keys.down('KeyX'); await tick(3); } await keys.up('KeyX'); await tick(5);
const asks = await page.evaluate(() => [g._rebindAction, keysFor('jump').join(''), keysFor('shoot').join('')].join());
await keys.down('KeyK'); await tick(3); await keys.up('KeyK'); await tick(3);
const bound = await page.evaluate(() => { const r = [g._rebindAction, keysFor('jump').join(''), keysFor('shoot').join('')].join(); options.set('keyBinds', {}); return r; });
check('CONTROLS: X that picked a row and is still held is not bound to it', asks === 'jump, Z,X' && bound === ',K,X', `${asks} | ${bound}`);
// The same with a button of the controller, and once bound it does not pick the row again.
const button = await page.evaluate(() => { window.padOn = true; options.set('padBinds', {}); g.scene = 'controls'; g.controlsIndex = 4; hold(); tick(5); const asked = []; hold('shoot'); tick(40); asked.push(!!g._rebindAction); hold(); tick(5); pad.buttons[3].pressed = true; tick(40); asked.push(!!g._rebindAction, JSON.stringify(options.get('padBinds'))); hold(); pad.buttons[3].pressed = false; tick(5); options.set('padBinds', {}); window.padOn = false; tick(3); return asked.join(); });
check('CONTROLS: the same with the controller', button === 'true,false,{"jump":3}', button);
// ---- CONTROLS: player 1 has put jump and fire on keys that are player 2's in DUO ----
await page.evaluate(async () => { const { rebindKey } = await import('/src/input.js'); rebindKey('jump', 'f'); rebindKey('shoot', 'g'); enter(1); });
const clash = {}; for (const k of ['KeyF', 'KeyG', 'KeyZ', 'KeyX']) { await page.evaluate(() => { tick(60); window.y0 = g.players.map((p) => p.y); window.n = [0, 0]; g.players.forEach((p, i) => { const push = Array.prototype.push; p.bullets.push = function (...b) { window.n[i] += b.length; return push.apply(this, b); }; }); }); await keys.down(k); await tick(12); await keys.up(k); clash[k] = await page.evaluate(() => { const r = g.players.map((p, i) => (y0[i] - p.y > 10 ? 'jumps' : n[i] ? 'fires' : '-')).join('/'); g.players.forEach((p) => { delete p.bullets.push; }); return r; }); }
clash.card = await page.evaluate(async () => { const { resetKeyBindings } = await import('/src/input.js'), r = ['jump', 'shoot'].map((a) => keysFor(a, { player: 1 }).join('')).join(); resetKeyBindings(); return r; });
check('CONTROLS: player 1 on player 2\'s keys keeps the usual ones in DUO', JSON.stringify(clash) === '{"KeyF":"-/jumps","KeyG":"-/fires","KeyZ":"jumps/-","KeyX":"fires/-","card":" Z,X"}', JSON.stringify(clash));
check('no errors', !errors.length, errors.slice(0, 3).join(' | '));

await browser.close();
process.exit(fails.length ? 1 : 0);
