// electron-builder afterPack hook: seal the macOS app with an ad-hoc signature
// when there is no Apple certificate to sign it with.
//
// Electron comes with a signature of its own, and packing the game into it
// breaks that. macOS calls a downloaded app with a broken signature "damaged"
// and offers no way to open it; with a whole one it only says that the
// developer is unknown, and the player can allow it.
//
// It runs before the regular signing (afterSign is meant for apps that were
// signed). With CSC_LINK or CSC_NAME set it does nothing, and a certificate from
// the keychain replaces what it did: signing and notarizing stay the same.

const { execFileSync } = require('node:child_process');
const { join } = require('node:path');

exports.default = async function adhocSign({ electronPlatformName, appOutDir, packager }) {
    if (electronPlatformName !== 'darwin' || process.platform !== 'darwin') return;
    if (process.env.CSC_LINK || process.env.CSC_NAME) return;

    const app = join(appOutDir, `${packager.appInfo.productFilename}.app`);
    const run = (...args) => execFileSync('codesign', [...args, app], { stdio: 'inherit' });
    run('--force', '--deep', '--sign', '-', '--options', 'runtime', '--entitlements', join(__dirname, 'entitlements.mac.plist'));
    run('--verify', '--deep', '--strict');
    console.log('[adhoc-sign] no certificate: sealed with an ad-hoc signature.');
};
