// R731: what the reviewers found before the release.
//  - somebody still tapping fire took a relic for the whole run before he could read one
//  - a banana that went off after the last life was gone won a stage that ended in GAME OVER
//  - RIDE OR DIE said it counts boss fights won in co-op, and skipped most of them
//  - a run begun with CONTINUE ended without a word that it is not ranked
//  - HOLD THE LINE could be won by holding the trigger and never aiming
//  - GAME OVER called 3B "stage 25" and forgot the combo of BLOCK 11; the card between two
//    stages asked for X on a phone; the pause screen of BLOCK 11 hid the relics
//
// The loop is held and ticked by hand; the keys go through the game's own input.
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
await page.route('**/src/pixelfont.js', async (route) => {
    const r = await route.fetch();
    const log = "\n if (globalThis.__text && ctx.canvas.id === 'screen') globalThis.__text.push(String(s).toUpperCase());";
    await route.fulfill({ response: r, body: (await r.text()).replace(/(export function drawText(?:Outlined)?\([^{]*\{)/g, `$1${log}`) });
});
await page.goto('http://localhost:8765/', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__game?.scene === 'title', null, { timeout: 40000 });
const r = await page.evaluate(async () => {
    const { input } = await import('/src/input.js');
    const { achievements } = await import('/src/achievements.js');
    const { STAGES } = await import('/src/constants.js');
    const g = window.__game, out = {};
    window.requestAnimationFrame = () => 0; await new Promise((ok) => { setTimeout(ok, 50); });
    const tick = (n = 1, press = null) => { for (let i = 0; i < n; i++) { if (press && i === 0) { input.pressed.add(press); input.held.add(press); } g.tick(); input.endFrame(); if (press && i === 0) input.held.delete(press); } };
    const read = () => { window.__text = []; g.render(); const t = window.__text; window.__text = null; return t; };
    const open = () => { for (let i = 0; i < 20; i++) { tick(); g.render(); } };      // the panel unfolds as it is drawn
    const arrive = (scene, max = 900) => { for (let i = 0; i < max && !(g.scene === scene && !g.transition); i++) tick(1, i % 25 === 0 ? 'start' : null); return g.scene; };
    achievements.stats.bonziDefeated = true;

    // Relics: fire six times a second, then a calm press
    g._startStage(1); arrive('play');
    const draft = () => { g._relicOffer = { choices: g._relicOffer?.choices || [{ id: 'juggernaut', name: 'JUGGERNAUT', desc: '+1 MAX HP / -15% FIRE RATE' }, { id: 'berserker', name: 'BERSERKER', desc: '+45% DAMAGE / +25% DAMAGE TAKEN' }], index: 0 }; g.runRelics = []; g.scene = 'relicPick'; };
    draft(); for (let i = 0; i < 12; i++) tick(10, 'shoot'); out.hammered = [g.scene, g.runRelics.length];
    tick(40); tick(1, 'shoot'); out.calm = g.runRelics.length;
    draft(); tick(3, 'start'); out.enter = g.runRelics.length;

    // GAME OVER while the last banana is still ticking
    g._startStage(1); arrive('play'); g.runStats.stagesCleared.delete(1); g._stageCredited = false;
    g.bossSpawned = true; g.boss = null; g.transitionTarget = 'gameOver'; g.transition = 20;
    g._tickPlayHandleStageClear(); out.credited = g.runStats.stagesCleared.has(1) || g.scene === 'stageClear'; g.transition = 0; g.transitionTarget = null;

    // RIDE OR DIE in TAG
    out.ride = {};
    for (const n of [1, 5, 7, 8, 9, 23, 25]) {
        g.coopMode = true; g.duoMode = false; g._startStage(n); tick(2); g._stageCredited = false;
        const before = achievements.stats.coopSoloBossKills | 0; g._creditStageClear(); out.ride[STAGES[n].displayId] = (achievements.stats.coopSoloBossKills | 0) - before;
    }
    g.coopMode = false; g._startStage(1); tick(2); g._stageCredited = false; const alone = achievements.stats.coopSoloBossKills | 0; g._creditStageClear(); out.rideAlone = (achievements.stats.coopSoloBossKills | 0) - alone;

    // The end of a continued run
    const said = []; const push = g._pushUnlockToast.bind(g); g._pushUnlockToast = (a, b) => { said.push(`${a} / ${b}`); push(a, b); };
    g._startFromSelect(5); arrive('play'); g.scene = 'gameComplete'; g.storyTimer = 0; tick(3); out.notice = said.filter((t) => /NOT RANKED/.test(t));

    // HOLD THE LINE, alone and with two
    const gun = (duo) => { g.coopMode = duo; g.duoMode = duo; g.sharedLives = 6; g._startStage(25); tick(2); const e = g._turretArena, p = e.player; p.hp = 2; e._startWaveBreak(); const wave = p.hp; p.hp = 0; e._onRigDown(); return [wave, p.hp, p.maxHp]; };
    out.gunAlone = gun(false); out.gunDuo = gun(true); g.coopMode = g.duoMode = false;

    // Words
    g._startStage(23); arrive('doomPlay'); g.runRelics = ['juggernaut', 'berserker']; g._doomEngine.maxCombo = 7;
    g._enterPauseFrom('doomPlay'); open(); out.pause = read(); g.scene = 'gameOver'; g.storyTimer = 0; g._gameOverT = 0; tick(120); out.over = read(); g.runRelics = [];
    g._startStage(18); arrive('play'); g._enterPauseFrom('play'); open(); out.long = read().filter((t) => /REALITY DISTORTION/.test(t));
    return out;
});
check('hammering fire takes no relic', r.hammered[0] === 'relicPick' && r.hammered[1] === 0, JSON.stringify(r.hammered));
check('a calm press does, and Enter at once', r.calm === 1 && r.enter === 1, `${r.calm}, ${r.enter}`);
check('nothing is credited once GAME OVER is on its way', !r.credited);
check('RIDE OR DIE counts every boss stage won in co-op', Object.values(r.ride).every((n) => n === 1) && r.rideAlone === 0, JSON.stringify(r.ride));
check('a continued run is told it is not ranked', r.notice.length === 1 && /STARTED AT/.test(r.notice[0]), r.notice.join());
check('alone the gun is only patched up by a life', r.gunAlone[0] === 2 && r.gunAlone[1] === Math.ceil(r.gunAlone[2] / 2), JSON.stringify(r.gunAlone));
check('with two it stays as it was', r.gunDuo[0] >= 3 && r.gunDuo[1] === r.gunDuo[2], JSON.stringify(r.gunDuo));
check('the pause screen of BLOCK 11 names the relics', r.pause.includes('RELICS HELD') && r.pause.some((t) => /JUGGERNAUT/.test(t)), r.pause.filter((t) => /RELIC|JUGG/.test(t)).join(' | '));
check('GAME OVER says 4B and his combo there', r.over.includes('4B') && r.over.includes('7'), r.over.slice(0, 14).join(' | '));
check('long stage names stay inside the panel', r.long.some((t) => t.length <= 29), r.long.join());
check('no page errors', !errors.length, errors.slice(0, 2).join('; '));
await browser.close();
console.log(fails.length ? `\nFAILED: ${fails.join('; ')}` : '\nall good');
process.exit(fails.length ? 1 : 0);
