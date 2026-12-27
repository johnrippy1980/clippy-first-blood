# Clippy: First Blood

**Play it in your browser: <https://clippy-first-blood.vercel.app/>**

Contra-style run-and-gun starring Microsoft Clippy on a revenge mission against the board. Vanilla JS + Canvas, no build step.

## Run locally

```bash
npm run dev   # http://localhost:8765/
```

The leaderboard needs the hosted API, so boards are empty locally. Everything
else works.

## Desktop app (download & play)

A standalone desktop build (Electron) runs the game outside the browser — no
server, no internet needed. Download it from
[Releases](https://github.com/johnrippy1980/clippy-first-blood/releases):

| Your computer | File | Needs |
| --- | --- | --- |
| Mac with Apple chip (M1 and later) | `Clippy.First.Blood-<version>-arm64.dmg` | macOS 13 Ventura or later |
| Mac with Intel chip | `Clippy.First.Blood-<version>.dmg` | macOS 13 Ventura or later |
| Windows PC | `Clippy.First.Blood.Setup.<version>.exe` | Windows 10 or later, 64-bit |

Each download is about 250 MB; installed, the game takes about 380 MB on a Mac and
440 MB on Windows. Do not use version 1.0.0: it forgets every save when you quit.

**First start.** The app is not registered with Apple or Microsoft, so both ask once:

- **Mac:** open the `.dmg` and drag the game into *Applications*. Open it once and
  close the warning. Then go to *System Settings* → *Privacy & Security*, scroll
  down and click **Open Anyway**. If that button is missing, run this in *Terminal*:

  ```bash
  xattr -dr com.apple.quarantine "/Applications/Clippy First Blood.app"
  ```
- **Windows:** at "Windows protected your PC" click **More info** → **Run anyway**.

`electron/main.js` serves the same
`index.html`/`src`/`assets` through a private `clippy://game` address. Keep that
address as it is: saves belong to it, and changing it orphans them.

**Controllers** work out of the box (Xbox/PlayStation/generic via the Gamepad
API): left stick / d-pad move, A jump, X shoot, B special, Y grenade, RB aim-lock,
LB shield, right stick 360° aim, Start pause, Back/L3 cycle weapon.

The leaderboard is online-only and fails soft when offline — the rest of the game
(all stages, saves, achievements, ghosts) is fully local via `localStorage`.

```bash
npm run desktop     # run the app from source (dev)
npm run test:desktop # it starts, reaches stage 1, and saves survive a restart
npm run dist:mac    # build both .dmg files into dist/  (on a Mac)
npm run dist:win    # build a Windows installer into dist/
```

This needs Node 22.12 or later. Electron downloads itself the first time it is
started. To test a build instead of the source, give the test the program inside it:

```bash
npm run test:desktop -- "dist/mac-arm64/Clippy First Blood.app/Contents/MacOS/Clippy First Blood"
```

With the program of an older release behind it, that one is played first and the new
one has to find its saves.

Without an Apple certificate `build/adhoc-sign.cjs` gives the Mac app an **ad-hoc
signature**. The app icon is `build/icon.png`: `assets/social/icon-512.png` at twice
the size, every pixel doubled.

## Releasing (CI builds for both platforms)

`.github/workflows/release.yml` builds the Mac `.dmg` **and** Windows `.exe` on
real GitHub-hosted runners, starts both apps, and attaches them to a GitHub
Release. Raise the version, then tag the same number:

```bash
npm version 1.3.0 --no-git-tag-version   # package.json and package-lock.json
git commit -am "Desktop 1.3.0" && git push
git tag v1.3.0 && git push origin v1.3.0
```

If the tag and `package.json` differ, the build stops. To try a build without
publishing, run it from the repo's **Actions** tab → *release* → *Run workflow*;
the installers are then attached to that run for 14 days.

By default both builds are unsigned (Mac ad-hoc; Windows triggers a SmartScreen
warning until it earns reputation). To ship a **signed + notarized** Mac build
that opens with no Gatekeeper prompt, add these repo secrets (Settings → Secrets
and variables → Actions) — the workflow auto-detects them:

| Secret | What it is |
| --- | --- |
| `CSC_LINK` | base64 of your *Developer ID Application* `.p12` (`base64 -i cert.p12 \| pbcopy`) |
| `CSC_KEY_PASSWORD` | the `.p12` export password |
| `APPLE_ID` | your Apple Developer account email |
| `APPLE_APP_SPECIFIC_PASSWORD` | app-specific password from [appleid.apple.com](https://appleid.apple.com) → Sign-In & Security |
| `APPLE_TEAM_ID` | 10-char team id (Developer portal → Membership) |

With no secrets set, `build/notarize.cjs` does nothing and the build stays
ad-hoc: players get the first-start question described above.

## Test

```bash
npm test                 # asset check, smoke test of every stage, then all probes
npm test -- --jobs 2     # fewer probes at a time, if you are using the machine
npm run test:assets      # under a second: pictures, music, stage lists, letter case
npm run test:smoke       # load the stages, render the menus, spawn and kill bosses
npm run test:probes -- r728   # only the probes whose name contains "r728"
npm run test:perf        # 60Hz sample over 3s of stage 1: average, p95 and worst frame
npm run test:stability   # cycle all stages, fail if the heap grows past 30 MB
npm run audit:traversal  # every platform stage can be completed
npm run tour             # one screenshot per stage in /tmp
```

The tests start the dev server themselves. Probes run several at once; one that
fails is run again alone, and only a second failure counts.

Tests get every picture loaded up front (the game notices it is being automated),
so a probe can jump straight to any stage. Add `?art=lazy` to load pictures on
demand, the way players get them. The `r728-art-loading` probe covers that path.

To see a stage, or the whole run, played by a bot as Clippy and as Bonzi side by side:

```bash
node tools/captures/r733-hero-sweep.mjs --stages 1-27 --jobs 3 --out /tmp/heroes   # a sheet of pictures per stage
node tools/captures/r733-hero-sweep.mjs --run --hero bonzi --out /tmp/heroes       # START GAME to the credits
```

## Pictures

The title loads only its own painting. Each stage loads its set behind the stage
card, and the next stage is fetched while the current one is played.
`src/art.js` lists what each stage needs. A picture missing from those lists still
loads the first time it is looked up, so a gap means a moment of pop-in.

Large paintings live as PNG masters in `sourceart/` (not deployed) and ship as
WebP in `assets/`:

```bash
# put or replace sourceart/bg/bg_jungle.png, then
npm run art:encode       # writes assets/bg/bg_jungle.webp (needs: brew install webp)
```

Sprites in `assets/sprites/` stay PNG: hit boxes are measured from their edges.
After adding, removing or renaming a file in `src/`, run `npm run preloads`.

Most sprites, grounds and the backdrop loops (`assets/bg/loop/`) are cut from paintings
by `tools/process-r729-*.py`, one script per area (Python 3 with numpy, pillow and
scipy). The full-size originals are in `_reference/` and `_staging/`, most of them not in
git: keep a copy of both. The platform stages draw joined copies of the backdrops, so
after changing one in `sourceart/bg/` also run
`python3 tools/process-r729-stages.py backdrops`.

Browsers keep pictures for a day and longer. A picture that changes under its old file
name therefore has to be listed under `REPAINTED` in `src/version.js`, or returning
players see the old one with the new code. Files that only the release before still used
stay for one more release. `npm run test:assets` checks the first and lists the second
(`node tools/validate-assets.mjs --unused`).

## Music

The tracks in `assets/audio/` are finished masters and play exactly as they are; the game
only turns each one down so that all stages are equally loud. After adding or replacing a
track run `node tools/music-levels.mjs` (needs ffmpeg) and put the table it prints into
`src/music_levels.js`.

## Sound effects

Shots, blasts, steps, voices and machines are recordings, 247 effects with several takes
each. They come in packages, `assets/sfx/<package>.bank`, one after the other and behind the
pictures: `common` (guns, hits, steps), the one of the stage, then `world` (long and rare
ones). The others follow with the stages that need them.

- `tools/sounds.json` lists every effect: the description it was made from, which takes are
  used, how long and how loud it is (a machine gun shot is -15), and what is done to it.
- `python3 tools/make-sounds.py` cuts what has changed in that list out of the originals and
  packs it (needs ffmpeg, numpy and scipy). The originals are in `_reference/sfx/`, not in
  git: keep a copy.
- `tools/new-takes.mjs` has new takes made from a description (fal.ai, needs a key).
- `python3 tools/hear-sounds.py` lets a trained recogniser listen to every take and names
  those with an animal in them that does not belong there. Run it after new takes: "he ducks
  into a doorway" came back as a duck, and the gorilla once barked. (Needs torch and
  transformers, fetches 350 MB the first time.)
- `src/recorded.js` says how the game plays them: loops, echo after a burst, which take of
  another effect is borrowed, when the music steps back.

In the code: `audio.sfx('mg')`, `audio.sfxAt(name, gain, pan)` or, on platform and brawler
stages, `audio.sfxFrom(name, x)` for a place in the world. Loops are asked for again and
again while they are on. The level is in the file, so a gain is only for distance.

Without its package an effect is computed, as all of them were up to R731. Menus and the
short musical signals still are. `npm run test:assets` checks that every name the code plays
exists and that packages and lists agree.

## Layout

- `src/` — engine
  - `main.js` — fixed-timestep loop, crash screen, pause on blur, sound unlock
  - `game.js` — top-level scene state machine
  - `shell.js`, `style.css` — the page around the game: toolbar, guide, touch buttons
  - `player.js` — state machine, physics, weapons
  - `heroes.js` — Bonzi alone: his story, his answers, what bosses call him
  - `enemies.js` — grunt AI + phased bosses
  - `boss_lair.js` — boss-arena gating, painted gates, lair tints + decorations
  - `boss_practice.js` — practice any boss you have met
  - `beatem_up.js` — brawler stages (7, 20, 22)
  - `fps_arena.js` — corridor stages (6, 9, 19)
  - `turret_arena.js` — turret defense (25, shown as 3B)
  - `doom_engine.js` — first-person stages (23, shown as 4B, and 16)
  - `level.js` — tile collision, stage geometry, cover renderers
  - `parallax.js` — multi-layer painted backgrounds
  - `art.js`, `sprites.js` — which pictures load when, and the loader
  - `input.js`, `control_prompts.js` — keyboard, mouse, controller, touch, and their labels
  - `audio.js`, `recorded.js`, `music_levels.js` — mixer, sound effects, music
  - `hud.js`, `camera.js`, `particles.js`, `pickups.js`, `pixelfont.js`
  - `achievements.js`, `options.js`, `ghost.js`, `leaderboard.js` — what is saved. Progress is kept twice and the two copies are put together, so an old tab or an older version cannot undo it
- `api/` — leaderboard (Vercel function + Neon Postgres)
- `assets/` — sprites, painted backgrounds, music, sound effects
- `sourceart/` — PNG masters of the large paintings
- `tools/` — canonical test + audit scripts
- `tools/captures/` — ad-hoc visual capture scripts kept for archaeology

## Engine

- 256×224 internal resolution upscaled to canvas
- Fixed-timestep accumulator loop @ 60Hz
- Tile collision: AABB sweep X+Y separately, one-way platforms
- Scene state machine: BOOT → TITLE → STORY → STAGE_INTRO → READY → PLAY / FPS_PLAY / BEAT_PLAY → BOSS_INTRO → STAGE_CLEAR → STAGE_CARD → ... → GAME_COMPLETE → EPILOGUE
- 27 stages: a 15-stage campaign (1-13, plus 3B and 4B), the Recycle Bin secret, Training, eight post-game stages (P1-P8, Time Trial among them; they open with the ending, and P5 to P7 are the true final), and the Boss Rush and Endless modes
- Two heroes: Clippy, and Bonzi once he has been beaten in P8. The menu row HERO plays the whole game as him, with a CONTINUE, best times and ghosts of his own; in TAG and DUO both are there. `game.hero` says who plays alone, `player.character` who is on the screen
- Five kinds of play: platformer (default), corridor shooter, brawler, turret defense, first-person
- Web Audio for effects (recordings, computed where one is missing) + HTML5 audio for music (cross-faded tracks)

## Conventions

- No build step. ES modules served direct.
- Art is painted, effects are recorded. Drawing and computing them is only a fallback for a file that failed to load.
- Visual changes verified via `tools/quick-tour.mjs` or a one-off in `tools/captures/`.
