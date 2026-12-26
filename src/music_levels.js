// How loud each music file is, and how far to turn it down so that every stage plays at
// the same volume.
//
// The tracks are finished masters. They arrive between -5.5 and -10 LUFS, so without this
// one stage would be almost twice as loud as the next. Turning down is all that happens to
// them: nothing is boosted, compressed or cut off.
//
// After adding or replacing a track run `node tools/music-levels.mjs`, which measures the
// files and prints this table. `npm run test:assets` fails when a track has no line here.
export const MASTER_LUFS = {
    '1.26x': -10.1, 'arena': -8.5, 'backstage': -6.5,
    'bonus-2': -5.8, 'conduit': -8.4, 'direct': -7.7,
    'disbelief': -6.8, 'dont-go': -6.9, 'dream': -7.2,
    'dreams-fade': -6.6, 'evolution': -8.3, 'gears': -7.6,
    'hope': -7.6, 'indirect': -7.2, 'metro': -8.6,
    'never-the-same': -7.3, 'night-drive': -7.4, 'no': -8.4,
    'no-pity': -7.4, 'no-remorse': -7.4, 'payback': -6.6,
    'resolution': -7.6, 'revenge': -8.2, 'steel-tongues': -7.7,
    'sweat': -6.6, 'the-light-bleeds-through': -7.4, 'the-path': -9.2,
    'time-is-a-flat-circle': -7.3, 'what-was-it-for': -8.4, 'youve-been-loving': -5.5,
};

// The level they are all brought to, as heard in menus and stories. Louder, and the peaks
// of the quieter masters would reach the limiter at the end of the mixer. While there is
// fighting the mixer takes it down further (audio.js _sceneLevel).
export const MUSIC_LUFS = -9;

export function trackGain(path) {
    const name = String(path).split('/').pop().replace(/\.mp3.*$/, '');
    return Math.min(1, 10 ** ((MUSIC_LUFS - (MASTER_LUFS[name] ?? -7.5)) / 20));
}
