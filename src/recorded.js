// The recorded effects. They lie in packages, assets/sfx/<package>.bank, which
// tools/make-sounds.py cuts out of the originals after the list in tools/sounds.json; how
// loud each one is stands there too. This file says how the game plays them.
//
// Everything still works without them: an effect whose package has not arrived is computed
// in audio.js, as all of them were until R731.

// Which package a stage needs besides 'common' and 'world', by the engine that runs it.
export const PACKAGE = { platform: 'platform', fps: 'first', turret: 'turret', doom: 'corridor', beat: 'brawler' };

//   like    plays the takes of another effect
//   gain    1 = as loud as it was cut
//   pitch   1 = as it is, 0.8 = lower and slower
//   duck    the music steps back for a moment: [attack, depth, hold, release] in seconds
//   over    seconds in which a take dies away once the next one starts (fast guns)
//   rest    seconds during which it is not heard a second time (0.03 for all others)
//   after   [effect, pause, least]: played when `least` or more in a row are followed by a pause
//   step    pitch of each further one in a row (sfx's number)
//   loop    a sound that goes on, with its length in seconds. It runs for as long as the game
//           asks for it again within `hold` seconds, then dies away in `fade`. `first` is
//           played once when it starts, `alone` = seconds between two of them when computed.
const BLAST = [0.03, 0.55, 0.15, 0.35];
export const HOW = {
    // guns
    mg: { over: 0.05, after: ['mgTail', 0.2, 3] },
    mgMounted: { over: 0.035, after: ['mgTail', 0.16, 3] },
    spread: { over: 0.1 },
    laser: { over: 0.07 },
    rpgImpact: { over: 0.2 },
    shotgun: { over: 0.2 },
    rpgLaunch: { over: 0.15 },
    shoot: { like: 'enemyShoot', pitch: 1.15, gain: 0.8 },
    flame: { loop: 2.2, hold: 0.13, fade: 0.25, first: 'flameStart' },
    chainsaw: { loop: 2.2, hold: 0.18, fade: 0.18, first: 'chainsawRev' },
    chainsawIdle: { loop: 2.2, hold: 0.45, fade: 0.25 },
    sawBite: { loop: 2.2, hold: 0.18, fade: 0.15 },
    // blasts
    explode: { duck: BLAST },
    explosion: { like: 'explode', pitch: 1.14, gain: 0.9, duck: BLAST },
    bossExplode: { duck: [0.05, 0.3, 0.5, 0.5] },
    bossDie: { like: 'doctorDie', duck: [0.05, 0.4, 0.8, 0.5] },
    crtron_death: { duck: [0.05, 0.2, 1.4, 0.6] },
    carBomb: { duck: [0.05, 0.3, 1.2, 0.8] },
    mechCollapse: { duck: [0.05, 0.3, 1, 0.6] },
    chopperCrash: { duck: [0.05, 0.3, 1, 0.6] },
    dieCrystal: { duck: [0.05, 0.3, 0.8, 0.6] },
    mineChainPop: { step: 1.05 },
    thunderRoll: { rest: 4 },
    // the same thing, bigger or smaller
    dieTurret: { like: 'breakMachine', pitch: 0.88 },
    crtronHit: { like: 'crtHit', pitch: 0.75 },
    painBig: { like: 'painHuman', pitch: 0.82 },
    bruteAttack: { like: 'enemyAttack', pitch: 0.8 },
    kickMetal: { like: 'punchMetal', pitch: 0.85, gain: 1.15 },
    gorillaPunch: { like: 'punch', pitch: 0.8 },
    gorillaKick: { like: 'kick', pitch: 0.82 },
    gorillaWindup: { like: 'humanWindup', pitch: 0.7 },
    gorillaRage: { like: 'gorillaHurt', pitch: 0.84, gain: 1.2 },
    // the hero
    playerHit: { like: 'hurt' },
    die: { like: 'enemyDie' },
    stepWood: { like: 'step', pitch: 0.82 },
    pickup_mg: { like: 'gunCock' },
    pickup_bfg: { like: 'bfgCharge', pitch: 0.8 },
    grappleReel: { loop: 2, hold: 0.12, fade: 0.12 },
    // machines and places that go on
    chopper: { loop: 3.2, hold: 0.4, fade: 0.6 },
    droneHum: { loop: 2.2, hold: 0.25, fade: 0.4 },
    fireLoop: { loop: 3, hold: 0.4, fade: 0.8 },
    serverHum: { loop: 4, hold: 0.6, fade: 1 },
    fluorescent: { loop: 4, hold: 1.6, fade: 1, alone: 4 },
    exitBeam: { loop: 3, hold: 0.4, fade: 0.6 },
    crowdMurmur: { loop: 4, hold: 1.6, fade: 1.2 },
    stormRoom: { loop: 6, hold: 0.5, fade: 1 },
};

// Effects that exist only as recordings: what is computed as long as they are missing.
// '' = nothing.
export const INSTEAD = {
    // the hero
    mgTail: '', mgMounted: 'mg', shotgunPump: '', flameStart: '', chainsawRev: '', sawBite: 'crateHit', mgCharge: '',
    bulletMetal: 'bulletWall', bulletWood: 'bulletWall', ricochet: 'bossHit', grenadeBounce: '', shellDrop: '', bodyFall: '',
    stepWood: 'stepCarpet', rageRoar: 'explosion', gunCock: 'pounceStab', doorLocked: 'grenadeFail', crawl: '', ledgeGrab: 'land',
    shieldBreak: 'crateBreak', shieldHit: 'bossHit', shieldUp: '', weaponLost: '', parry: '', knifeHit: 'bossHit', coverIn: 'select',
    grappleFire: 'slide', grappleReel: '', rageEnd: '',
    // small enemies
    folderShoot: '', hitPaper: 'bossHit', hitCrystal: 'bossHit', breakMachine: 'explode', diePaper: 'explode', dieStapler: 'explode',
    dieCabinet: 'explode', dieWire: 'explode', dieTurret: 'explode', cabinetWindup: 'select', cabinetSlam: 'bossHit', staplerHop: '',
    mineDrop: 'select', sapperPanic: 'explosion', summonCast: 'respawn', jetDive: 'bossChargeTell', jetCrash: '', mortarLaunch: 'shoot',
    turretOverheat: '', shieldDrop: '', painHuman: '',
    // bosses
    boss_jobs_fire: '', boss_jobs_glitch: '', dieCopier: 'bossExplode', dieShredder: 'bossExplode', dieServer: 'bossExplode',
    dieChromeRobot: 'bossExplode', dieCrystal: 'bossExplode', doctorDie: 'bossDie', chopperCrash: 'bossExplode', gorillaDie: 'bossExplode',
    rageMachine: 'crateBreak', rageHuman: '', humanWindup: 'bossChargeTell', stomp: 'boss_ballmer_fire', sawField: 'boss_shredder_fire',
    inkRain: 'boss_copier_fire', vialBreak: '', bossRun: 'land', vanish: '', bombsDrop: '',
    // places
    gateSteel: '', gateCurtain: '', gateVine: '', gateLava: '', gateData: '', wallBreak: 'explode', ledgeCrack: '', ledgeFall: '',
    liftRide: '', arcZap: '', fireLoop: '', serverHum: '', thunderRoll: '', waveHorn: 'bossEntrance',
    // first-person rooms
    projectorShot: 'faxRing', roomOpen: 'bossEntrance', barrierCharge: '', electrocute: 'thunder', orbBreak: 'bossHit', liftDoor: '',
    suitShout: '', crowdMurmur: '',
    // the turret stage
    dieMonitor: 'enemyDie', crtHit: 'hit', crtSmash: 'hit', rigHit: 'hit', crtronStep: 'land', crtronThrow: 'grenadeThrow',
    bsodCharge: 'bossChargeTell', bsodBlast: 'thunder', bsodAbort: 'comboBreak', crtHum: 'enemyGrowl', mgReady: 'select',
    crtronRoar: 'bossChargeTell', rigDown: 'explode', crtronHit: 'hit',
    // the corridors
    cloneSpit: 'enemyShoot', cloneDie: 'enemyDie', cloneStep: 'stepMetal', barrelClang: 'hit', uziBurst: 'mg', minigunBurst: 'mg',
    uziRack: 'bossChargeTell', minigunSpin: 'bossChargeTell', doctorLaugh: '', doctorPain: '', doctorRage: 'enemyGrowl', doctorMutter: '',
    wheelchairRoll: 'metalCreak', wheelchairCrash: '', switchLever: 'powerup', sewerPlop: '', exitBeam: '', bulletPanel: 'bulletWall',
    bfgImpact: 'rpgImpact',
    // the street
    whiff: '', punchMetal: 'punch', chairSwing: 'boss_ballmer_fire', chairCrash: 'hit', rubbleHit: 'hit', droneHum: '',
    mechCollapse: 'bossExplode', mechStep: '', mechVolley: 'enemyShoot', waveShout: '', gunJam: 'comboBreak', gunDrop: 'attract',
    painBig: '', bruteAttack: '', kickMetal: 'kick', gorillaPunch: 'punch', gorillaKick: 'kick',
    // the gorilla
    popupPop: '', gorillaHurt: 'hurt', gorillaLand: 'land', gorillaStomp: 'explode', gorillaCharge: 'slide', gorillaChuckle: '',
    gorillaWindup: 'bossChargeTell', gorillaRage: 'crateBreak',
    // the story
    carBomb: 'explode', gameOver: '', chopperFlyover: '', labDescent: 'climbRung', rankStamp: '', stormRoom: '',
};

// Computed ones that are hardly heard: how much louder they are played.
export const WEAK = {
    step: 4, stepMetal: 4, stepWet: 4, stepCarpet: 4, stepGrass: 4, jump: 2, crateHit: 3, crateBreak: 3,
    chainsaw: 1.5, chainsawIdle: 1.2, hudWeaponCycle: 2.5, pickup_ammo: 2, grenadeThrow: 2, grenadeFail: 2,
};

// Encoders put up to 50 ms of silence in front of a sound, and every browser takes off a
// different part of it. A shot has to come at once, so this looks for its beginning.
export function startOf(buffer) {
    const wave = buffer.getChannelData(0), most = Math.min(wave.length, Math.floor(buffer.sampleRate * 0.06));
    let top = 0;
    for (let i = 0; i < wave.length; i += 7) top = Math.max(top, Math.abs(wave[i]));
    for (let i = 0; i < most; i++) if (Math.abs(wave[i]) > top * 0.04) return Math.max(0, i - 24) / buffer.sampleRate;
    return 0;
}
