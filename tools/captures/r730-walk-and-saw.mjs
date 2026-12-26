// R730: Clippy looks where he walks, and the chainsaw is alive.
//
// Reported by a player: "he doesn't seem to face the other way any longer when i have him go
// left, and instead he walks backwards". One click on the picture gave the mouse the say over
// where he looks, and it never gave it back. And: "the chainsaw doesn't seem to move, shake or
// make noise any longer". The redrawn Clippy held it as he stands, and its motor coughed
// four times a second under the music.
//
// Real mouse, real keys, real time.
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
const box = await page.locator('#screen').boundingBox();
const at = (fx, fy) => [box.x + box.width * fx, box.y + box.height * fy];
await page.mouse.click(...at(0.8, 0.5));                                  // the click that gives the game the keyboard
await page.evaluate(() => { window.__game._startStage(1); });
for (let i = 0; i < 80 && !(await page.evaluate(() => window.__game.scene === 'play' && !window.__game.transition)); i++) {
    await page.keyboard.press('Enter'); await page.waitForTimeout(200);
}
// Nobody else on the stage, and a stretch of flat ground around him.
await page.evaluate(() => {
    const g = window.__game, calm = () => { for (const l of [g.enemies.enemies, g.enemies.bullets]) if (l) l.length = 0; g.player.iFrames = 0; g.player.hp = g.player.maxHp; setTimeout(calm, 30); };
    calm();
});
const look = () => page.evaluate(() => { const p = window.__game.player; return { vx: +p.vx.toFixed(1), facing: p.facing, x: p.x }; });
const wait = (ms) => page.waitForTimeout(ms);

// A busy computer ticks slower, so wait for what he does rather than for so many milliseconds.
const until = (fn, arg) => page.waitForFunction(fn, arg, { timeout: 8000 }).then(() => true, () => false);
const walks = (dir) => until((d) => window.__game.player.vx * d > 1, dir);
const stands = () => until(() => { const p = window.__game.player; return p.state === 'idle' && Math.abs(p.vx) < 0.1; });
const looks = (dir) => until((d) => window.__game.player.facing === d, dir);
const back = async () => { await page.keyboard.down('ArrowRight'); await until(() => window.__game.player.x > 90); await page.keyboard.up('ArrowRight'); await stands(); };

await back();
await page.mouse.click(...at(0.85, 0.5)); await wait(900);
await page.keyboard.down('ArrowLeft'); await walks(-1); await wait(100);
let s = await look();
check('after a click on the right he still walks left looking left', s.vx < 0 && s.facing === -1, JSON.stringify(s));
for (let i = 0; i < 4; i++) { await page.mouse.move(at(0.85, 0.5)[0] + (i % 2), at(0.85, 0.5)[1]); await wait(40); }
s = await look();
check('a mouse that only trembles does not turn him', s.facing === -1, JSON.stringify(s));
await page.keyboard.up('ArrowLeft'); await back();
await page.keyboard.down('ArrowLeft'); await walks(-1);
await page.mouse.move(...at(0.7, 0.4)); await page.mouse.move(...at(0.9, 0.5)); await page.mouse.down();
check('shooting to the right with the mouse he walks back facing his target', await looks(1) && (await look()).vx < 0, JSON.stringify(await look()));
await wait(800); s = await look();
check('for as long as he keeps shooting', s.facing === 1, JSON.stringify(s));
await page.mouse.up(); await page.keyboard.up('ArrowLeft'); await back();
await page.keyboard.down('ArrowLeft'); await wait(700); await walks(-1); const left = await looks(-1); s = await look(); await page.keyboard.up('ArrowLeft');
check('and once he stops, the keys have him again', left && s.vx <= 0, JSON.stringify(s));
await back(); await page.keyboard.down('ArrowLeft'); await walks(-1); await page.keyboard.up('ArrowLeft'); await stands();
await page.mouse.move(...at(0.6, 0.4)); await page.mouse.move(...at(0.95, 0.5));
check('standing still he looks at a mouse that moves', await looks(1), JSON.stringify(await look()));

// The same with a controller: one touch of the right stick, then walking with the left one.
await page.evaluate(() => {
    window.__pad = { index: 0, id: 'Xbox', connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })), timestamp: 1 };
    navigator.getGamepads = () => [window.__pad];
    const e = new Event('gamepadconnected'); e.gamepad = window.__pad; window.dispatchEvent(e);
});
const stick = (axes) => page.evaluate((a) => { window.__pad.axes = a; window.__pad.timestamp++; }, axes);
await stick([0, 0, 1, 0]);
check('he looks where the right stick points', await looks(1) && await page.evaluate(async () => (await import('/src/input.js')).input.aimActive));
await stick([0, 0, 0, 0]); await wait(800); await stick([1, 0, 0, 0]); await until(() => window.__game.player.x > 90); await stick([-1, 0, 0, 0]); await walks(-1); s = await look();
check('and walks left looking left once it is let go', s.vx < 0 && s.facing === -1, JSON.stringify(s));
await stick([-1, 0, 1, 0]); await wait(200); s = await look();
check('held to the right it keeps his eyes there', s.facing === 1, JSON.stringify(s));
await stick([0, 0, 0, 0]); await page.evaluate(() => { navigator.getGamepads = () => [null]; const e = new Event('gamepaddisconnected'); e.gamepad = window.__pad; window.dispatchEvent(e); });
await wait(300);
for (let i = 0; i < 10 && await page.evaluate(() => window.__game.scene !== 'play'); i++) { await page.keyboard.press('Escape'); await wait(300); }     // losing the controller pauses
await back();

// ---- the first grenade, for those who skip the READY card ----
const carries = await page.evaluate(async () => {
    const { options } = await import('/src/options.js'), g = window.__game, p = g.player;
    options.set('showReady', false); p.grenades = 1; p._everThrewGrenade = false;
    await new Promise((ok) => { setTimeout(ok, 500); });
    const r = { scene: g.scene, crashed: /CRASH/.test(document.body.innerText) || !!g._crashed }; options.set('showReady', true); return r;
});
check('carrying the first grenade does not stop the game', carries.scene === 'play' && !carries.crashed && !errors.length, JSON.stringify(carries) + (errors[0] || ''));

// ---- the saw ----
const late = await page.evaluate(async () => {
    const { stageArt } = await import('/src/art.js'), { R720_PLAYER_MANIFEST } = await import('/src/r720-player-art.js');
    const listed = new Set(stageArt(1));
    return Object.keys(R720_PLAYER_MANIFEST).filter((n) => !/bonzi|banana/.test(n) && !listed.has(n));
});
check('every picture of him is fetched with the stage, none at the first cut', !late.length, late.join(', '));
await page.evaluate(async () => {
    const { audio } = await import('/src/audio.js');
    window.__heard = [];
    for (const f of ['sfx', 'sfxAt']) { const real = audio[f].bind(audio); audio[f] = (n, ...a) => { if (f === 'sfxAt' || !window.__inner) window.__heard.push([n, performance.now()]); window.__inner = f === 'sfxAt'; try { return real(n, ...a); } finally { window.__inner = false; } }; }
    window.__game.player.weapon = 'CHAINSAW';
    // His picture alone, taken from the frame the game draws him with.
    const { sprites } = await import('/src/sprites.js');
    window.shot = () => { const p = window.__game.player, f = p._frameForState(); const i = sprites.images.get(f), c = document.createElement('canvas'); c.width = i.width; c.height = i.height; c.getContext('2d').drawImage(i, 0, 0); return { f, u: c.toDataURL(), w: i.width }; };
});
const film = async (n) => { const r = []; for (let i = 0; i < n; i++) { r.push(await page.evaluate(() => window.shot())); await wait(40); } return r; };
const kinds = (r) => new Set(r.map((x) => x.u)).size;
const heard = async (ms) => { await page.evaluate(() => { window.__heard.length = 0; }); await wait(ms); return page.evaluate(() => window.__heard.map((h) => h[0])); };
await page.mouse.move(5, 5);
await page.waitForFunction(() => { const p = window.__game.player; return p.state === 'idle' && Math.abs(p.vx) < 0.1; }, null, { timeout: 8000 });
await wait(100);
const idle = await film(14), sputter = await heard(1500);
check('the motor runs: the saw trembles in his hands', kinds(idle) >= 2, `${kinds(idle)} pictures`);
check('and sputters without a gap', sputter.filter((n) => n === 'chainsawIdle').length >= 2, `${sputter.filter((n) => n === 'chainsawIdle').length} in 1.5 s`);
await page.keyboard.down('x'); await until(() => /lunge/.test(window.__game.player._frameForState())); await wait(60);
const cut = await film(16), roar = await heard(1500);
await page.keyboard.up('x');
check('he leans into the cut', cut.every((c) => /lunge/.test(c.f)) && cut[3].w > idle[3].w, `${idle[3].w} -> ${cut[3].w} px wide`);
check('the saw shakes and its chain runs', kinds(cut) >= 4, `${kinds(cut)} pictures`);
const n = roar.filter((x) => x === 'chainsaw').length;
check('it roars without a gap', n >= 8, `${n} bursts of 0.14 s in 1.5 s`);
check('it does not sputter at the same time', !roar.includes('chainsawIdle'));
await page.keyboard.down('ArrowRight'); await page.keyboard.down('x'); await walks(1); await until(() => window.__game.player.state === 'run'); await wait(80);
const run = await film(8); await page.keyboard.up('x'); await page.keyboard.up('ArrowRight');
check('running he bends over it as well', run.some((c) => /run_\d.*lean/.test(c.f)), [...new Set(run.map((c) => c.f.replace(/^.*legs_/, '')))].slice(0, 3).join(', '));
const calm = await page.evaluate(async () => { const { options } = await import('/src/options.js'); options.set('reducedMotion', true); return true; });
await page.waitForFunction(() => { const p = window.__game.player; return p.state === 'idle' && Math.abs(p.vx) < 0.1; }, null, { timeout: 8000 });     // he has come to a stop
await wait(100); const quiet = await film(10);
check('with reduced motion it holds still', calm && new Set(quiet.map((q) => q.f)).size <= 2 && quiet.every((q) => !/_saw/.test(q.f)));
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
console.log(fails.length ? `\nFAILED: ${fails.join('; ')}` : '\nall good');
process.exit(fails.length ? 1 : 0);
