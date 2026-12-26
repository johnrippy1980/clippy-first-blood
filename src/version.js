// Single source of truth for the on-screen release stamp (bottom-right HUD).
// Bump this in every release commit — tools/validate-assets.mjs fails the
// test suite if it falls behind the newest R-tag in git history (the old
// hardcoded stamp in game.js drifted R477 -> R658 before anyone noticed).
export const RELEASE = 'R731';

// Browsers keep a picture for a day and may show it for a month after that (the
// cache header in vercel.json), while new code reaches players within a minute. So
// a picture that is repainted under its old file name needs a new address, or
// returning players see old art with new code. List it under the release that
// changed it; tools/validate-assets.mjs names the ones that are missing.
// A picture nothing uses any more stays in assets/ for one more release, because open tabs
// still ask for it, and goes with the next: node tools/validate-assets.mjs --unused lists them.
const REPAINTED = {
    r729: `
        scenes/card_chopper_horizon.webp scenes/card_stage2_breakroom.webp scenes/card_stage3_serverroom.webp
        scenes/card_stage4_boardroom.webp scenes/card_stage5_keynote.webp scenes/card_stage7_bossrush.webp
        scenes/card_stage8_cloud.webp scenes/scene_bonzi_teamup.webp sprites/bonzi_boss_plate.png
        sprites/bonzi_portrait.png sprites/doom_ammo.png sprites/doom_boss_spindler_uzis_fire.png
        sprites/doom_boss_spindler_wheelchair_fire.png sprites/doom_floor_concrete.png
        sprites/doom_health.png sprites/doom_key_blue.png sprites/doom_key_red.png sprites/doom_key_yellow.png
        sprites/doom_pickup_bfg.png sprites/doom_pickup_chainsaw.png sprites/doom_pickup_shotgun.png
        sprites/doom_weapon_bfg.png sprites/doom_weapon_bfg_fire.png sprites/doom_weapon_bfg_recover.png
        sprites/doom_weapon_chainsaw.png sprites/doom_weapon_chainsaw_fire.png
        sprites/doom_weapon_chainsaw_recover.png sprites/doom_weapon_mg.png sprites/doom_weapon_mg_fire.png
        sprites/doom_weapon_mg_recover.png sprites/doom_weapon_shotgun.png sprites/doom_weapon_shotgun_fire.png
        sprites/doom_weapon_shotgun_recover.png sprites/floppy_2.png sprites/keynote_drone.png
        sprites/keynote_turret.png sprites/lab_shield.png sprites/lab_turret.png sprites/office_drone.png
        sprites/office_turret.png sprites/r723/doom-spindler/wheelchair_idle.png sprites/r725/doom-defeats/uzis_1.png
        sprites/r725/doom-defeats/uzis_2.png sprites/r725/doom-defeats/uzis_3.png sprites/r725/doom-defeats/uzis_4.png
        sprites/r725/doom-defeats/wheelchair_1.png sprites/r725/doom-defeats/wheelchair_2.png
        sprites/r725/doom-defeats/wheelchair_3.png sprites/r725/doom-defeats/wheelchair_4.png`,
};
const repainted = new Map(Object.entries(REPAINTED).flatMap(([release, files]) =>
    files.trim().split(/\s+/).map((file) => [`assets/${file}`, release])));
export const addressOf = (file) => (repainted.has(file) ? `${file}?${repainted.get(file)}` : file);
