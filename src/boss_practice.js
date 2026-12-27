// R714: isolated boss drills. This scene never enters campaign start/clear,
// telemetry, death, ghost, achievement or leaderboard code paths.
import { sprites } from './sprites.js';
import { practiceArt } from './art.js';
import { GAME, TILE, WEAPON, STAGES } from './constants.js';
import { Player } from './player.js';
import { Level } from './level.js';
import { EnemyManager, captureEnemyTransientState, restoreEnemyTransientState, resetEnemyTransientState } from './enemies.js';
import { PickupManager } from './pickups.js';
import { Camera } from './camera.js';
import { Parallax } from './parallax.js';
import { BOSS_LAIRS } from './boss_lair.js';
import { achievements } from './achievements.js';
import { options, difficultyMults } from './options.js';
import { input } from './input.js';
import { audio } from './audio.js';
import { PACKAGE } from './recorded.js';
import { drawBossBar } from './hud.js';
import { particles } from './particles.js';
import { drawText, drawTextOutlined } from './pixelfont.js';
import { incomingThreats, drawIncomingThreats } from './combat_cues.js';

export const PRACTICE_SCENES = Object.freeze({ MENU: 'bossPractice', PLAY: 'bossPracticePlay', RESULT: 'bossPracticeResult' });
export const BOSS_PRACTICE_CATALOG = Object.freeze([
    ['COPIER_3000', 'COPIER 3000', 1], ['SHREDDER', 'MEGA-SHREDDER', 2],
    ['CTRL_ALT_DEL', 'CTRL ALT DEL', 3], ['SPINDLER', 'DR. SPINDLER', 4],
    ['BALLMER', 'CEO BALLMER', 5], ['GATES', 'THE FOUNDER', 8],
    ['CLIPPY_2', 'CLIPPY 2.0', 11], ['ALGORITHM', 'THE ALGORITHM', 13],
    ['JOBS', 'STEVE JOBS', 18],
    // The Competition uses the corporate boardroom painting, not Bonzi's
    // close-up cinematic portrait. Keep the drill's arena consistent.
    ['BONZI', 'BONZI', 26, 'bg_boardroom'],
].map(([kind, name, stage, arenaBg]) => Object.freeze({ kind, name, stage, arenaBg })));
const ENCOUNTERS_KEY = 'clippy_boss_encounters_v1';
// What the WEAPON row offers: every gun, or Bonzi's launcher at its three levels.
const GUNS = Object.keys(WEAPON).filter(k => k !== 'BANANA').map(weapon => ({ weapon, level: 1 }));
const LAUNCHER = [1, 2, 3].map(level => ({ weapon: 'BANANA', level }));
const PHASES = ['FULL FIGHT', 'PHASE 1 ONLY', 'PHASE 2'];
const WORLD_KEYS = ['player', 'players', 'activePlayerIdx', 'level', 'camera', 'enemies', 'pickups',
    'parallax', 'boss', 'currentStage', 'coopMode', 'duoMode', 'dailyMode', 'endlessMode', 'trainingMode',
    'bossRushMode', 'timeTrialMode', '_ghostActive', '_runWarped', 'runStats', 'stageStats', 'stageTime',
    'totalTime', '_pauseReturnScene', 'slowMoFrames', 'slowMoTotal',
    '_flashFrames', '_flashTotal', '_flashColor', '_flashAlphaPeak'];
// Consume the transition press, preserving physical pad/keyboard ownership so
// a held fire button cannot synthesize a fresh confirm on the next poll.
const consumeEdges = () => { input.endFrame(); input.pressTimes.clear(); };
const confirm = () => input.isPressed('shoot') || input.isPressed('jump') || input.isPressed('start');
const cycle = (i, d, n) => (i + d + n) % n;

function arenaData(entry) {
    const width = 28, height = 14;
    const tiles = Array.from({ length: height }, (_, y) => Array.from({ length: width }, (_, x) =>
        y >= 12 || x === 0 || x === width - 1 ? TILE.SOLID : TILE.EMPTY));
    return { width, height, tiles, theme: STAGES[entry.stage].theme, enemySpawns: [], pickups: [],
        playerStart: { x: 80, y: 170 } };
}

export class BossPractice {
    constructor(game) {
        this.game = game;
        this.active = false;
        this.bossIndex = 0;
        this.weaponIndex = 0;
        this.phaseIndex = 0;
        this.invulnerable = false;
        this.menuIndex = 0;
        this.resultIndex = 0;
        this.pauseIndex = 0;
        this.waiting = false;   // START pressed, art still downloading
        this.waitT = 0;
        this.encounters = new Set();
        try {
            const stored = JSON.parse(localStorage.getItem(ENCOUNTERS_KEY) || '[]');
            if (Array.isArray(stored)) for (const kind of stored) {
                if (BOSS_PRACTICE_CATALOG.some(e => e.kind === kind)) this.encounters.add(kind);
            }
        } catch { /* Storage can be disabled or contain an older invalid value. */ }
    }

    get entry() { return BOSS_PRACTICE_CATALOG[this.bossIndex]; }
    get bossName() { return this.entry.kind === 'BONZI' && this.arms === LAUNCHER ? 'COPY OF BONZI' : this.entry.name; }
    get armName() { const { weapon, level } = this.arms[this.weaponIndex]; return weapon === 'BANANA' ? `BANANA LV ${level}` : weapon; }
    get arms() { return this.game._bonziOpen && options.get('hero') === 'bonzi' ? LAUNCHER : GUNS; }
    isUnlocked(entry = this.entry) {
        const g = this.game;
        return this.encounters.has(entry.kind) || achievements.stats.stagesCleared.has(entry.stage)
            || (entry.kind === 'BONZI' && (achievements.stats.bonziDefeated
                || achievements.unlocked.has('new_management')))
            || (entry.stage <= 13 && (entry.stage <= (g.unlockedStage || 1)
                || achievements.unlocked.has('clear_game'))) || !!g._konamiUnlocked;
    }
    noteEncounter(kind) {
        if (this.active || !BOSS_PRACTICE_CATALOG.some(e => e.kind === kind) || this.encounters.has(kind)) return;
        this.encounters.add(kind);
        try { localStorage.setItem(ENCOUNTERS_KEY, JSON.stringify([...this.encounters])); } catch { /* Optional unlock persistence. */ }
    }
    open() {
        if (this.active) this.leave();
        this.game.transition = 0;
        this.game.transitionTarget = null;
        this.game.scene = PRACTICE_SCENES.MENU;
        this.menuIndex = 0;
        this.weaponIndex = Math.min(this.weaponIndex, this.arms.length - 1);     // the other hero may have had more
        audio.prepare(PACKAGE.platform, 'gorilla', 'world');     // no stage start fetches them for a drill
        consumeEdges();
    }
    leave(destination = 'mainMenu') {
        if (this.snapshot) {
            Object.assign(this.game, this.snapshot);
            restoreEnemyTransientState(this.savedEnemies);
            Object.assign(particles, this.savedParticles);
        }
        this.snapshot = null;
        this.savedEnemies = null;
        this.savedParticles = null;
        this.active = false;
        this.game.transition = 0;
        this.game.transitionTarget = null;
        this.game.scene = destination;
        audio.setMusicIntensity?.('normal');
        audio.playTrack('title');
        consumeEdges();
    }
    get art() { return practiceArt(this.entry, this.entry.arenaBg || BOSS_LAIRS[this.entry.kind]?.arenaBg, this.arms === LAUNCHER); }
    start() {
        if (!this.isUnlocked()) { audio.sfx('select'); return false; }
        // Practice drops straight into the fight, so it has to wait here. The
        // limit keeps a dead connection from holding the menu forever.
        if (!sprites.settled(this.art) && this.waitT < 25 * 60) {
            if (!this.waiting) sprites.load(this.art);
            this.waiting = true;
            return false;
        }
        this.waiting = false;
        this.waitT = 0;
        const g = this.game, entry = this.entry;
        if (!this.active) {
            this.snapshot = Object.fromEntries(WORLD_KEYS.map(k => [k, g[k]]));
            this.savedEnemies = captureEnemyTransientState();
            this.savedParticles = { ...particles };
        }
        this.active = true;
        Object.assign(particles, new particles.constructor());
        resetEnemyTransientState();
        g.level = new Level(arenaData(entry));
        g.camera = new Camera();
        g.camera.setBounds(g.level.width, g.level.height);
        g.camera.shakeScale = options.get('reducedMotion') ? 0 : options.get('shakeScale');
        g.enemies = new EnemyManager();
        g.enemies.setStageDifficulty(entry.stage);
        g.enemies.difficultyHpMult = difficultyMults().enemyHp;
        g.pickups = new PickupManager();
        g.pickups.suppressDrops = true;
        g.parallax = new Parallax();
        g.parallax.setTheme(STAGES[entry.stage].theme);
        g.parallax.bgKeyOverride = entry.arenaBg || BOSS_LAIRS[entry.kind]?.arenaBg || null;
        g.parallax.setOwlRoosts([]);
        g.coopMode = g.duoMode = false;      // one hero, whoever is set in the main menu
        g.player = new Player(80, 170, g.hero);
        g.player.godMode = this.invulnerable;
        g.player.damageTakenMult = difficultyMults().taken;
        g.player.grenades = 3;
        g.player.onGround = true;
        this._equip();
        g.players = [g.player, null];
        g.activePlayerIdx = 0;
        for (const key of ['coopMode', 'duoMode', 'dailyMode', 'endlessMode', 'trainingMode',
            'bossRushMode', 'timeTrialMode', '_ghostActive']) g[key] = false;
        g._runWarped = true;
        g.runStats = {};
        g.stageStats = {};
        g.stageTime = 0;
        g.totalTime = 0;
        g.slowMoFrames = 0; g.slowMoTotal = 0; g._flashFrames = 0; g._flashTotal = 0;
        g.currentStage = entry.stage;
        g.boss = g.enemies.spawnBoss(240, entry.kind === 'ALGORITHM' ? 140 : 192, entry.kind);
        g.boss.attackTimer = 60;
        if (this.phaseIndex === 1) g.boss._noPhase2 = true;
        if (this.phaseIndex === 2) {
            g.boss.phase = 2;
            g.boss.hp = Math.ceil(g.boss.maxHp / 2);
        }
        this.startHp = g.boss.hp;
        this.damageTaken = 0;
        this.result = null;
        g.camera.snapTo(186, 112);
        g.transition = 0;
        g.transitionTarget = null;
        g.scene = PRACTICE_SCENES.PLAY;
        audio.playTrack('bossBattle');
        audio.setMusicIntensity?.('high');
        audio.look(g.camera.viewX);
        audio.sfxFrom('bossEntrance', g.boss.x + g.boss.w / 2, 0.7);
        consumeEdges();
        return true;
    }
    _equip() {
        const p = this.game.player, { weapon, level } = this.arms[this.weaponIndex];
        p.weapon = weapon;
        p.weaponLevel = level;
        p.weaponTimer = -1;
        p.weaponInventory = [weapon];
        p._gunFalls = 0;        // he gets it straight back
    }
    _change(dir) {
        if (this.menuIndex === 0) this.bossIndex = cycle(this.bossIndex, dir, BOSS_PRACTICE_CATALOG.length);
        if (this.menuIndex === 1) this.weaponIndex = cycle(this.weaponIndex, dir, this.arms.length);
        if (this.menuIndex === 2) this.phaseIndex = cycle(this.phaseIndex, dir, PHASES.length);
        if (this.menuIndex === 3) this.invulnerable = !this.invulnerable;
        audio.sfx('select');
    }
    tickMenu() {
        // Fetch the highlighted boss now; it is usually here before START.
        if (this._askedFor !== this.entry) {
            this._askedFor = this.entry;
            if (this.isUnlocked()) sprites.load(this.art);
        }
        if (this.waiting) {
            this.waitT++;
            if (input.isPressed('up') || input.isPressed('down')) this.menuIndex = this.menuIndex === 5 ? 4 : 5;
            if (input.isPressed('pause') || (this.menuIndex === 5 && confirm())) { this.waiting = false; this.waitT = 0; audio.sfx('select'); }
            else this.start();
            return;
        }
        if (input.isPressed('pause')) { audio.sfx('pause'); this.leave(); return; }
        if (input.isPressed('up')) this.menuIndex = cycle(this.menuIndex, -1, 6);
        if (input.isPressed('down')) this.menuIndex = cycle(this.menuIndex, 1, 6);
        this._clickOnMove();
        const dir = Number(input.isPressed('right')) - Number(input.isPressed('left'));
        if (dir && this.menuIndex < 4) this._change(dir);
        if (confirm()) {
            if (this.menuIndex < 4) this._change(1);
            else if (this.menuIndex === 4) this.start();
            else { audio.sfx('pause'); this.leave(); }
        }
    }
    _clickOnMove() { if (input.isPressed('up') || input.isPressed('down')) audio.sfx('select'); }
    tickPlay() {
        const g = this.game;
        if (input.isPressed('pause')) { this.pauseIndex = 0; g._enterPauseFrom(PRACTICE_SCENES.PLAY); return; }
        const hp = g.player.hp;
        g.stageTime++;
        g.level.update(g.player);
        g.player.update(g.level, g.camera);
        if ((g.player.hitPauseFrames || 0) > 0) g.player.hitPauseFrames--;
        else g.enemies.update(g.level, g.player);
        this.damageTaken += Math.max(0, hp - g.player.hp);
        // The selected drill weapon remains equipped after damage.
        if (g.player.hp > 0 && g.player.weapon !== this.arms[this.weaponIndex].weapon) this._equip();
        g.camera.followBossArena(g.player, g.boss);
        if (g.player.requestShake) { g.camera.shake(g.player.requestShake); g.player.requestShake = 0; }
        g.camera.update();
        audio.look(g.camera.viewX);
        g.parallax.update(g.player.x, g.player.y);
        if (g.player.hp <= 0 || g.player.isDead()) this.finish(false);
        else if (!g.boss.alive || g.boss.hp <= 0) this.finish(true);
    }
    finish(won) {
        this.result = { won, frames: this.game.stageTime, damageTaken: this.damageTaken,
            damageDealt: Math.max(0, this.startHp - Math.max(0, this.game.boss.hp)) };
        this.resultIndex = 0;
        this.game.scene = PRACTICE_SCENES.RESULT;
        consumeEdges();
        audio.setMusicIntensity?.('normal');
        audio.sfx(won ? 'bossDefeated' : 'select');
    }
    tickResult() {
        if (input.isPressed('pause')) { this.open(); return; }
        if (input.isPressed('up')) this.resultIndex = cycle(this.resultIndex, -1, 3);
        if (input.isPressed('down')) this.resultIndex = cycle(this.resultIndex, 1, 3);
        this._clickOnMove();
        if (confirm()) {
            if (this.resultIndex > 0) audio.sfx('menu');
            if (this.resultIndex === 0) this.start();
            else if (this.resultIndex === 1) this.open();
            else this.leave();
        }
    }
    tickPause() {
        const g = this.game;
        const resume = () => { g.scene = PRACTICE_SCENES.PLAY; audio.playTrack('bossBattle'); audio.sfx('pauseExit'); };
        if (input.isPressed('pause')) { resume(); return; }
        if (input.isPressed('up')) this.pauseIndex = cycle(this.pauseIndex, -1, 4);
        if (input.isPressed('down')) this.pauseIndex = cycle(this.pauseIndex, 1, 4);
        this._clickOnMove();
        if (confirm()) {
            if (this.pauseIndex > 1) audio.sfx('menu');
            if (this.pauseIndex === 0) resume();
            else if (this.pauseIndex === 1) this.start();
            else if (this.pauseIndex === 2) this.open();
            else this.leave();
        }
    }
    _panel(title) {
        const ctx = this.game.ctx;
        ctx.fillStyle = '#080d17'; ctx.fillRect(0, 0, GAME.W, GAME.H);
        ctx.strokeStyle = '#243c52'; ctx.strokeRect(7.5, 7.5, 241, 208);
        ctx.fillStyle = '#f0bc64'; ctx.fillRect(8, 8, 240, 2);
        drawTextOutlined(ctx, title, 128, 18, '#ffe0a0', '#030608', 2, 'center');
        drawText(ctx, 'UNRANKED / NO PROGRESS SAVED', 128, 38, '#86abc1', 1, 'center');
    }
    _row(scene, index, selected, y, label, value = null) {
        const g = this.game, ctx = g.ctx;
        if (selected) { ctx.fillStyle = '#26384a'; ctx.fillRect(15, y - 4, 226, 21); }
        drawText(ctx, selected ? '>' : ' ', 19, y + 2, '#ffe070', 1);
        drawText(ctx, label, 29, y + 2, selected ? '#ffffff' : '#9fb6c7', 1);
        if (value !== null) {
            drawText(ctx, value, 231, y + 2, selected ? '#ffe070' : '#d8e2ea', 1, 'right');
            g._menuTarget(scene, 15, y - 4, 226, 21, () => { this.menuIndex = index; }, x => x < 70 ? 'left' : 'right');
        } else g._menuTarget(scene, 15, y - 4, 226, 21, () => {
            if (scene === PRACTICE_SCENES.MENU) this.menuIndex = index;
            else if (scene === 'pause') this.pauseIndex = index;
            else this.resultIndex = index;
        });
    }
    drawMenu() {
        this._panel('BOSS PRACTICE');
        const ctx = this.game.ctx;
        drawText(ctx, `${BOSS_PRACTICE_CATALOG.length} PLATFORM BOSSES / SOLO`, 128, 53, '#7295a9', 1, 'center');
        // Boss has a dedicated full-width row; no label/name overlap at 256px.
        this._row(PRACTICE_SCENES.MENU, 0, this.menuIndex === 0, 68, 'BOSS', `< ${this.bossName} >`);
        drawText(ctx, this.isUnlocked() ? `${this.bossIndex + 1}/${BOSS_PRACTICE_CATALOG.length}  READY TO PRACTICE` : 'LOCKED / ENCOUNTER IN CAMPAIGN',
            128, 88, this.isUnlocked() ? '#78c6a0' : '#d4927e', 1, 'center');
        this._row(PRACTICE_SCENES.MENU, 1, this.menuIndex === 1, 106, 'WEAPON', this.armName);
        this._row(PRACTICE_SCENES.MENU, 2, this.menuIndex === 2, 130, 'PHASE', PHASES[this.phaseIndex]);
        this._row(PRACTICE_SCENES.MENU, 3, this.menuIndex === 3, 154, 'INVULNERABLE', this.invulnerable ? 'ON' : 'OFF');
        this._row(PRACTICE_SCENES.MENU, 4, this.menuIndex === 4, 178,
            this.waiting ? `LOADING ${Math.floor(sprites.progress(this.art) * 100)}%` : this.isUnlocked() ? 'START PRACTICE' : 'BOSS LOCKED');
        this._row(PRACTICE_SCENES.MENU, 5, this.menuIndex === 5, 201, 'BACK');
        // R729: who it is, standing between the labels and the settings.
        const key = { JOBS: 'enemy_jobs', BONZI: 'boss_bonzi_idle' }[this.entry.kind] || 'boss_' + this.entry.kind;
        const img = this.isUnlocked() && sprites.images.get(key);
        if (img) {
            const room = Math.min(56 / img.width, 96 / img.height), k = room >= 2 ? 2 : Math.min(1, room);
            const w = Math.round(img.width * k), h = Math.round(img.height * k);
            ctx.save();
            // Jobs holds his hand out into the settings, so he faces the other way.
            if (this.entry.kind === 'JOBS') { ctx.translate(284, 0); ctx.scale(-1, 1); }
            ctx.imageSmoothingEnabled = false;
            ctx.drawImage(k < 1 ? sprites.fitted(key, w, h) : img, 142 - (w >> 1), 198 - h, w, h);
            ctx.restore();
        }
    }
    drawPlay() {
        const g = this.game, ctx = g.ctx, p = g.player, boss = g.boss;
        g.parallax.drawBack(ctx, g.camera);
        g.level.draw(ctx, g.camera);
        g.enemies.draw(ctx, g.camera);
        p.draw(ctx, g.camera, g.level);
        particles.draw(ctx, g.camera);
        particles.drawFloats(ctx, g.camera, drawText, drawTextOutlined);
        g.parallax.drawFront(ctx, g.camera);
        drawIncomingThreats(ctx, incomingThreats(g.enemies.bullets, [p], g.camera, g.level, 35));
        ctx.fillStyle = '#07101ce8'; ctx.fillRect(0, 0, 256, 31);
        drawText(ctx, 'PRACTICE / UNRANKED', 7, 5, '#ffe070', 1);
        drawText(ctx, `${(g.stageTime / 60).toFixed(1)}s`, 249, 5, '#d0e9f5', 1, 'right');
        drawText(ctx, this.invulnerable ? 'HP: INVULNERABLE' : `HP ${Math.max(0, p.hp)}/${p.maxHp}`, 7, 18, '#81dca6', 1);
        drawText(ctx, `${p.weapon}  L${p.weaponLevel}`, 249, 18, '#d0e9f5', 1, 'right');
        drawBossBar(ctx, boss);
    }
    drawResult() {
        this._panel(this.result?.won ? 'DRILL COMPLETE' : 'TRY AGAIN');
        const ctx = this.game.ctx, r = this.result;
        drawText(ctx, this.bossName, 128, 66, '#e2edf5', 1, 'center');
        drawText(ctx, `${(r.frames / 60).toFixed(1)}s  /  ${r.damageTaken} DAMAGE TAKEN`, 128, 83, '#9fb6c7', 1, 'center');
        drawText(ctx, PHASES[this.phaseIndex] + (this.invulnerable ? ' / INVULN' : ''), 128, 100, '#81dca6', 1, 'center');
        ['REMATCH', 'CHANGE SETUP', 'MAIN MENU'].forEach((label, i) =>
            this._row(PRACTICE_SCENES.RESULT, i, this.resultIndex === i, 131 + i * 25, label));
        drawText(ctx, 'REMATCH STARTS IMMEDIATELY', 128, 203, '#7295a9', 1, 'center');
    }
    drawPause() {
        this._panel('PRACTICE PAUSED');
        drawText(this.game.ctx, this.bossName, 128, 65, '#e2edf5', 1, 'center');
        ['RESUME', 'REMATCH', 'CHANGE SETUP', 'MAIN MENU'].forEach((label, i) =>
            this._row('pause', i, this.pauseIndex === i, 93 + i * 25, label));
        drawText(this.game.ctx, 'NO PENALTY. TAKE YOUR TIME.', 128, 203, '#7295a9', 1, 'center');
    }
}
