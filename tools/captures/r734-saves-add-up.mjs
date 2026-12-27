// R734: progress never goes backwards.
//
// Thousands of random histories go through the game's own load and save: a second tab that
// was opened earlier saves later, a tab with R732 writes the save anew, the save is damaged
// or gone. Afterwards everything that was ever saved has to be there: stages, trophies,
// medals and best scores, the fastest times, the latest daily streak. No browser needed.
const store = new Map(); globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => { store.set(k, String(v)); }, removeItem: (k) => store.delete(k) };
globalThis.window = globalThis; globalThis.document ||= { addEventListener() {}, createElement: () => ({ getContext: () => null, canPlayType: () => '' }), documentElement: {} }; console.warn = () => {};
const url = new URL('../../src/achievements.js', import.meta.url).href, fresh = async (i) => (await import(`${url}?v=${i}`)).achievements;
const A = 'clippy_achievements', B = 'clippy_achievements_2'; let seed = 11; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648, int = (n) => Math.floor(rnd() * n), some = (l) => l.filter(() => rnd() < .4);
const base = await fresh('base'), C = base.constructor, make = () => new C();
const ids = (await import(`${url}?v=base`)).ACHIEVEMENT_LIST.map((a) => a.id), stages = Array.from({ length: 27 }, (_, i) => i + 1), days = ['', '20261220', '20261224', '20261226', '20261227'];
const play = (a) => { const s = a.stats; for (const x of some(ids).slice(0, 6)) a.unlocked.add(x); for (const k of ['lifeCleared', 'coopStagesCleared', 'duoStagesCleared', 'bonziStagesCleared']) for (const n of some(stages).slice(0, 5)) s[k].add(n);
    for (const k of ['bestScore', 'bestEndlessWave', 'relicsDrafted', 'tagsFound', 'coopSoloBossKills', 'bonziSightings', 'dailyStreakBest']) s[k] = Math.max(s[k] || 0, int(900)); s.furthestStage = Math.max(s.furthestStage, 1 + int(13));
    for (const k of ['bestBossRushTime', 'bestTimeTrialTime', 'bestCampaignTime', 'bonziBestBossRushTime', 'bonziBestTimeTrialTime', 'bonziBestCampaignTime']) if (rnd() < .4) { const t = 500 + int(9000); s[k] = s[k] ? Math.min(s[k], t) : t; }
    if (rnd() < .3) s.bonziDefeated = true; const n = 1 + int(13); s.stageMedals[n] = { noDamage: rnd() < .5 || !!s.stageMedals[n]?.noDamage, allKills: rnd() < .5 || !!s.stageMedals[n]?.allKills, secret: !!s.stageMedals[n]?.secret }; s.stageBestScores[n] = Math.max(s.stageBestScores[n] || 0, int(9999)); s.life.kills += int(40); s.life.stagePlays[n] = (s.life.stagePlays[n] || 0) + 1;
    const d = days[int(5)]; if (d > (s.lastDailyDay || '')) { s.lastDailyDay = d; s.dailyStreak = 1 + int(9); } };
const flat = (a) => { const s = a.stats; return { sets: { u: a.unlocked, l: s.lifeCleared, c: s.coopStagesCleared, d: s.duoStagesCleared, b: s.bonziStagesCleared }, up: { best: s.bestScore, wave: s.bestEndlessWave, furthest: s.furthestStage, streakBest: s.dailyStreakBest, kills: s.life.kills, tags: s.tagsFound, ...Object.fromEntries(Object.entries(s.stageBestScores).map(([k, v]) => ['p' + k, v])), ...Object.fromEntries(Object.entries(s.stageMedals).flatMap(([k, m]) => Object.entries(m).map(([x, v]) => [k + x, +v]))) }, down: { a: s.bestBossRushTime, b: s.bestTimeTrialTime, c: s.bestCampaignTime, d: s.bonziBestBossRushTime, e: s.bonziBestTimeTrialTime, f: s.bonziBestCampaignTime }, won: s.bonziDefeated }; };
const covers = (now, was) => { const lost = []; for (const k in was.sets) for (const x of was.sets[k]) if (!now.sets[k].has(x)) lost.push(`${k} ${x}`); for (const k in was.up) if ((now.up[k] ?? 0) < was.up[k]) lost.push(`${k} ${was.up[k]} -> ${now.up[k]}`); for (const k in was.down) if (was.down[k] && !(now.down[k] && now.down[k] <= was.down[k])) lost.push(`time ${k} ${was.down[k]} -> ${now.down[k]}`); if (was.won && !now.won) lost.push('bonziDefeated'); return lost; };
const oldTab = (raw) => { const d = JSON.parse(raw); for (const k of Object.keys(d.stats)) if (/^bonzi(?:Stages|Best)/.test(k)) delete d.stats[k]; d.unlocked = d.unlocked.filter((x) => x !== 'bonzi_campaign'); return JSON.stringify(d); };
let trials = 0, bad = 0, biggest = 0; const junk = ['', '{', 'null', '[]', '"x"', '{"stats":5}', '{"stats":null,"unlocked":5}', '{"unlocked":["first_blood"],"stats":{"stageMedals":"x","life":7,"bonziStagesCleared":{"a":1},"bestScore":"many"}}', '0'];
for (let t = 0; t < 4000; t++) {
    store.clear(); const one = make(); play(one); one._save(); const stale = make(), early = store.get(A), seen = [flat(one)];      // `stale`: a second tab, opened now
    for (let i = 0; i < 1 + int(3); i++) { play(one); one._save(); } seen.push(flat(one));
    const what = int(5);
    if (what === 0) { play(stale); stale._save(); seen.push(flat(stale)); } else if (what === 1) store.set(A, oldTab(early)); else if (what === 2) store.set(A, junk[int(junk.length)]); else if (what === 3) store.delete(A); else { store.set(A, oldTab(early)); one._save(); }
    const later = make(), now = flat(later); trials++; const lost = seen.flatMap((s) => covers(now, s)); if (lost.length) { if (!bad++) console.log('LOST', what, lost.slice(0, 5)); }
    if ((later.stats.lastDailyDay || '') < (one.stats.lastDailyDay || '')) { if (!bad++) console.log('STREAK', what, later.stats.lastDailyDay, one.stats.lastDailyDay); }
    later._save(); const once = store.get(A); make()._save(); if (store.get(A) !== once || store.get(B) !== once) { if (!bad++) console.log('NOT STABLE', what); } biggest = Math.max(biggest, once.length);
}
for (const j of junk) for (const k of junk) { store.clear(); store.set(A, j); store.set(B, k); try { const a = make(); play(a); const w = flat(a); a._save(); const l = covers(flat(make()), w); trials++; if (l.length && !bad++) console.log('JUNK', j, k, l.slice(0, 4)); } catch (e) { if (!bad++) console.log('THREW', j, k, e.message); } }
const s = make(); play(s); const t0 = performance.now(); for (let i = 0; i < 500; i++) s._save(); const ms = (performance.now() - t0) / 500;
const ok = !bad && trials > 4000 && biggest < 20000 && ms < 5;
console.log(`${ok ? 'PASS' : 'FAIL'} nothing is ever lost — ${trials} histories, ${bad} with a loss; largest save ${biggest} letters; one save takes ${ms.toFixed(3)} ms`);
process.exit(ok ? 0 : 1);
