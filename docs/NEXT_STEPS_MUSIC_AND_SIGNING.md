# Music (done) and code signing (open)

## 1. Music

The remastered tracks replaced the old files in R644. Since R730 each track also plays at
its own level: `src/music_levels.js`, measured by `tools/music-levels.mjs`.

---

## 2. Code signing (so installers open with no warnings)

The CI pipeline (`.github/workflows/release.yml`) already builds Mac `.dmg` +
Windows `.exe` and auto-signs the Mac build the moment Apple secrets exist.
Today's v1.0.0 installers are UNSIGNED (Mac ad-hoc → Gatekeeper prompt; Windows
→ SmartScreen "unknown publisher"). Both still install + run fine.

### When John gets his Apple Developer account ($99/yr)
Add these as repo secrets (Settings → Secrets and variables → Actions), then
re-push a tag — the workflow flips to a signed + notarized build automatically,
no code changes:

| Secret | What it is |
| --- | --- |
| `CSC_LINK` | base64 of the *Developer ID Application* `.p12` (`base64 -i cert.p12 \| pbcopy`) |
| `CSC_KEY_PASSWORD` | the `.p12` export password |
| `APPLE_ID` | Apple Developer account email |
| `APPLE_APP_SPECIFIC_PASSWORD` | app-specific password (appleid.apple.com → Sign-In & Security) |
| `APPLE_TEAM_ID` | 10-char team id (Developer portal → Membership) |

Windows code signing is a SEPARATE paid cert (e.g. an OV/EV cert from a CA);
not wired yet. SmartScreen warnings fade as download reputation builds, so this
is lower priority than Mac.

### Cut a new release
Raise `version` in `package.json` and commit, then tag the same number:
`git tag v1.1.0 && git push origin v1.1.0` → CI builds and tests both, attaches to a
GitHub Release at github.com/johnrippy1980/clippy-first-blood/releases.
