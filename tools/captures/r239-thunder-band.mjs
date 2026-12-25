// R239: verify THUNDER hits enemies in a perpendicular band (not just
// the dead-center ray). Park player, place a fake enemy 4-6px off-axis,
// fire THUNDER, assert enemy.hp decreased.
import { chromium } from 'playwright';
const browser = await chromium.launch();
const page = await browser.newContext({ viewport: { width: 1024, height: 768 } }).then(c => c.newPage());
const errs = [];
page.on('pageerror', e => errs.push(String(e)));
await page.goto('http://localhost:8765/?nocache=' + Date.now(), { waitUntil: 'networkidle' });
await page.waitForTimeout(2500);
await page.click('#screen');
await page.waitForTimeout(600);

const result = await page.evaluate(async () => {
    const g = window.__game;
    g._startStage(1);
    g.storyTimer = 999;
    g.scene = 'play';
    await new Promise(r => setTimeout(r, 200));
    g.scene = 'play';
    g.bossSpawned = true;

    // Park player at level start.
    g.player.x = 80;
    g.player.y = g.level.height - 48;
    g.player.facing = 1;
    g.player.weapon = 'THUNDER';
    g.player.weaponLevel = 1;
    g.player.aim = { x: 1, y: 0 };  // horizontal aim
    g.player.bullets = [];

    // Three enemies at growing distances below the line the shot does damage
    // along (R728: that is not the painted barrel). The band is 12px either side.
    // `gap` is the clear space between the line and the top of the enemy's art.
    const samples = [
        { name: 'on-axis',  gap: null },   // centred on the line
        { name: 'grazing',  gap: 8 },
        { name: 'off-band', gap: 16 },
    ];
    const out = [];
    for (const s of samples) {
        // Spawn a FRESH enemy per sample. Reusing one enemy across samples
        // poisons the test: the first THUNDER hit adds it to the shot's struck
        // Set and knocks it back, so later samples on the same enemy read
        // stale/inconsistent damage. Kill any prior enemy, spawn a new grunt.
        g.enemies.enemies.forEach(x => { x.alive = false; });
        g.enemies.spawn(g.player.x + 80, g.player.y, 'folder');
        const e = g.enemies.enemies[g.enemies.enemies.length - 1];
        if (!e) { out.push({ ...s, skipped: true }); continue; }
        e._grace = 0;
        e.activated = true;
        // Park enemy fairly far so it's clearly past any nearby walls
        e.x = g.player.x + 80;
        const line = g.player._damageOrigin(), box = e.hurtBox();
        e.y += s.gap == null ? line.y - (box.y + box.h / 2) : line.y + s.gap - box.y;
        e.vx = 0; e.vy = 0;
        e.hp = 10;
        e.alive = true;
        const hpBefore = e.hp;
        const mz = line, body = e.hurtBox();
        const eCxBefore = e.x + e.w / 2;
        const eCyBefore = body.y + body.h / 2;
        const perpDist = Math.abs(eCyBefore - mz.y);  // horizontal aim → perp is |dy|
        const axialDist = eCxBefore - mz.x;
        g.player.fireCooldown = 0;
        g.player.mgVentLock = 0;
        g.player.bullets = [];
        g.player._shoot();
        // Read damage SYNCHRONOUSLY — THUNDER is a hit-scan that applies
        // damage during _shoot(). A trailing wait let an async enemy-state
        // reset (or reference swap) restore hp before the read, masking the
        // hit and making the band test spuriously fail for off-axis samples.
        const hpAfter = e.hp;
        out.push({ ...s, hpBefore, hpAfter, dmg: hpBefore - hpAfter,
            mzY: Math.round(mz.y), mzX: Math.round(mz.x),
            eCy: Math.round(eCyBefore), perpDist: Math.round(perpDist),
            axialDist: Math.round(axialDist), eh: body.h, ew: body.w });
    }
    return out;
});
console.log(JSON.stringify(result, null, 2));
console.log('Errors:', errs.length, errs.slice(0, 3));
await browser.close();

// Verdict: on-axis must take damage. grazing should too (this is the new
// behavior). off-band should remain untouched.
const onAxis  = result.find(r => r.name === 'on-axis');
const grazing = result.find(r => r.name === 'grazing');
const offBand = result.find(r => r.name === 'off-band');
let ok = true;
if (!onAxis  || (onAxis.dmg || 0)  === 0) { console.log('FAIL: on-axis hit dealt no damage');  ok = false; }
if (!grazing || (grazing.dmg || 0) === 0) { console.log('FAIL: grazing hit dealt no damage (band test)'); ok = false; }
if ( offBand && (offBand.dmg || 0)  > 0)  { console.log('FAIL: off-band enemy took damage — band too wide'); ok = false; }
if (ok) console.log('✅ R239 PASS — THUNDER damage band working');
else process.exitCode = 1;
