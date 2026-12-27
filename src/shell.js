// Native cabinet controls. Gameplay and menu actions still use the game state machine.
import { input } from './input.js';
import { actionPrompt, menuPrompt, deviceName, duoPrompt, duoTouch, controlScene, sceneControls, mouseHandHelp } from './control_prompts.js';
import { audio } from './audio.js';
import { options } from './options.js';
import { STAGES } from './constants.js';
import { RELEASE } from './version.js';
import { achievements } from './achievements.js';
import { bonziDiscovery } from './bonzi_discovery.js';
import { weaponGuide } from './weapon_guidance.js';

export const PAUSABLE_SCENES = new Set(['play', 'fpsPlay', 'beatPlay', 'doomPlay', 'turretPlay', 'bossIntro', 'bossPracticePlay']);
const SCENE_LABELS = {
    boot: 'Loading the arsenal…', title: 'Ready when you are', mainMenu: 'Choose your assignment',
    story: 'The exit interview', ready: 'Check your loadout', pause: 'On a well-earned break',
    options: 'Personal preferences', controls: 'Control assignments', stageIntro: 'Next assignment',
    stageClear: 'Assignment complete', stageCard: 'Moving up the ladder', gameOver: 'Employment interrupted',
    bossPractice: 'Boss practice / Choose your fight', bossPracticeResult: 'Boss practice / Results',
    gameComplete: 'All paperwork filed', postGame: 'Overtime / New stages are open', relicPick: 'Choose an upgrade', dailyBrief: 'Daily briefing',
    bonziHint: 'Personnel file / Secret recruit',
};
export function initShell(game, canvas) {
    const byId = id => document.getElementById(id);
    const pause = byId('pause-button'), sound = byId('sound-button'), full = byId('fullscreen-button');
    const dialog = byId('controls-dialog');
    if (!pause || !dialog) return;
    game.hasExternalControls = true;
    byId('release-label').textContent = RELEASE + ' / FREE PLAY';
    let previousSignature = '', helpFocus = null;
    const pulse = action => { input.pressed.add(action); };
    const focusGame = () => canvas.focus({ preventScroll: true });
    const duo = () => !!(game.coopMode && game.duoMode);
    const key = (action, scene = controlScene(game)) => actionPrompt(action, { scene });
    // Annotate the two fixed manual shortcuts once. Everything else already
    // has a data-key hook shared by the field guide and help dialog.
    const manualPause = dialog.querySelector('.manual-grid kbd:not([data-key])');
    if (manualPause) {
        manualPause.dataset.key = 'pause';
        manualPause.nextElementSibling.dataset.key = 'mute';
    }
    const syncKeys = () => {
        document.querySelectorAll('[data-key]').forEach(el => {
            el.textContent = key(el.dataset.key, el.dataset.view || (dialog.contains(el) ? (game.hero === 'bonzi' ? 'apePlay' : 'play') : controlScene(game)));
            el.setAttribute('aria-label', el.textContent);
        });
        for (const el of document.querySelectorAll('[data-mouse-hand]')) {
            el.textContent = mouseHandHelp(dialog.contains(el) ? 'play' : controlScene(game), duo());
            el.hidden = !el.textContent;
        }
        for (const el of dialog.querySelectorAll('[data-hero]')) el.hidden = el.dataset.hero !== game.hero;      // who plays alone
        for (const el of dialog.querySelectorAll('[data-duo]')) {
            const row = el.closest('tr'), action = el.dataset.duo;
            el.textContent = duoPrompt(Number(row.dataset.player), action, { pad: row.dataset.pad !== undefined, compact: action === 'move' });
        }
        const fireHelp = dialog.querySelector('[data-key="shoot"]').closest('p');
        // Preserve the mapped key badge while updating device-specific prose.
        const fireKey = fireHelp.querySelector('kbd');
        fireHelp.replaceChildren(fireKey, document.createTextNode(input.activeDevice === 'gamepad'
            ? ' Hold to fire. Right stick aims.' : input.activeDevice === 'touch'
            ? ' Hold to fire. Use the arrows to aim.' : ' Hold to fire. Mouse aims; click fires.'));
        const notes = dialog.querySelectorAll('.controller-note p');
        notes[0].textContent = `Controller mapping: left stick / D-pad moves, ${actionPrompt('jump', {device:'gamepad'})} jumps, ${actionPrompt('shoot', {device:'gamepad'})} fires, ${actionPrompt('special', {device:'gamepad'})} uses special, ${actionPrompt('grenade', {device:'gamepad'})} ${game.hero === 'bonzi' ? 'screams' : 'throws grenades'}, ${actionPrompt('shield', {device:'gamepad'})} shields, ${actionPrompt('aimlock', {device:'gamepad'})} locks aim. Right stick aims. ${actionPrompt('pause', {device:'gamepad'})} pauses. Remap in Options → Controls.`;
        // There is no dedicated aim-lock touch button; do not imply a missing
        // touch control exists just because the keyboard action is available.
        const aimHelp = dialog.querySelector('[data-key="aimlock"]')?.closest('p');
        if (aimHelp) {
            const up = aimHelp.querySelector('[data-key="up"]'), lock = aimHelp.querySelector('[data-key="aimlock"]');
            aimHelp.replaceChildren(up, document.createTextNode(' Hide behind cover. '), lock,
                document.createTextNode(input.activeDevice === 'touch' ? ' Aim lock requires a keyboard or controller.' : ' Lock your aim.'));
        }
    };
    const sync = () => {
        byId('touch-overlay').dataset.active = String(!!input.hasTouch && input.activeDevice === 'touch');
        const active = PAUSABLE_SCENES.has(game.scene);
        const practicing = !!game.bossPractice?.active || game.scene === 'bossPractice';
        // Tag input is consumed by platform play, and calls Bonzi in the first-person
        // stages. The other engines and DUO have different partner rules.
        const calls = game.scene === 'doomPlay';
        const tagVisible = (calls || game.scene === 'play' && !!game.players?.[0] && !!game.players?.[1])
            && game.coopMode && !game.duoMode && !!(achievements.stats.bonziDefeated || game._konamiUnlocked);
        const tagSeconds = Math.ceil((game.tagCooldownT || 0) / 60);
        const tagBusy = game._swapAnimT > 0;
        const panicTag = !calls && tagSeconds > 0 && game.players?.[game.activePlayerIdx]?.hp <= 1;
        const partnerDown = tagVisible && !calls && !!game._isDown?.(game.players[1 - game.activePlayerIdx]);
        const tagStatus = tagBusy ? 'SWAP' : partnerDown ? 'DOWN' : panicTag ? 'PANIC' : tagSeconds ? `${tagSeconds}s` : 'READY';
        const tagBlocked = tagBusy || partnerDown || (tagSeconds > 0 && !panicTag);
        const asleep = !audio.muted && !!audio.ctx && audio.ctx.state !== 'running';
        const sig = [game.scene, game.currentStage, audio.muted, asleep, !!document.fullscreenElement,
            practicing, game.level?.data?.exitKey, game.player?.hasExitKey,
            achievements.unlocked.has('clear_game'), achievements.stats.bonziDefeated, achievements.stats.bonziSightings,
            input.activeDevice, input.gamepadStyle, options.get('reducedMotion'), JSON.stringify(options.get('keyBinds')),
            JSON.stringify(options.get('padBinds')), duo(), input.gamepadIndex, duoTouch(), controlScene(game),
            byId('touch-overlay')?.dataset.active, tagVisible, tagStatus, tagBlocked,
            game.player?.weapon, game.player?.character].join('|');
        if (sig === previousSignature) return;
        previousSignature = sig;
        document.body.dataset.playing = String(active);
        pause.disabled = !active && game.scene !== 'pause';
        byId('pause-label').textContent = game.scene === 'pause' ? 'Resume' : 'Pause';
        pause.setAttribute('aria-label', game.scene === 'pause' ? 'Resume game' : 'Pause game');
        // Controller buttons do not count as a press that may start sound.
        sound.textContent = audio.muted ? 'Sound off' : asleep && input.activeDevice === 'gamepad' ? 'Click for sound' : 'Sound on';
        sound.setAttribute('aria-pressed', String(audio.muted));
        sound.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
        full.setAttribute('aria-pressed', String(!!document.fullscreenElement));
        full.querySelector('.fullscreen-label').textContent = document.fullscreenElement ? 'Exit full' : 'Fullscreen';
        const stage = STAGES[game.currentStage];
        byId('scene-label').textContent = game.scene === 'bossPracticePlay' ? 'BOSS PRACTICE / UNRANKED' : active && stage ? `${stage.displayId} / ${stage.name}` : (SCENE_LABELS[game.scene] || 'Between assignments');
        const touch = byId('touch-overlay')?.dataset.active === 'true';
        document.body.dataset.touch = String(touch);
        // Every stage shows the buttons it uses, under the names they have there. The others
        // go and leave their place empty, so that no thumb has to learn a new one.
        const scene = controlScene(game), controls = sceneControls(scene);
        const { jump, shoot, shield, grenade, special, cycle } = controls;
        for (const [action, words] of Object.entries({ jump, shoot, shield, grenade, special, cycle })) {
            const button = document.querySelector(`#touch-overlay [data-act="${action}"]`);
            const row = document.querySelector(`.field-guide [data-key="${action}"]`).closest('div');
            button.hidden = row.hidden = !words;
            if (words) { button.textContent = words[0]; row.querySelector('dt').textContent = words[1]; }
        }
        document.querySelector('.field-guide [data-key="left"]').closest('div').querySelector('dt').textContent = (controls.move || controls.aim)[1];
        for (const action of ['up', 'down']) {
            document.querySelector(`.field-guide [data-key="${action}"]`).hidden = !!controls.sideways;
            document.querySelector(`#touch-overlay [data-act="${action}"]`).dataset.idle = String(!!controls.sideways);
        }
        // The first things to know, in the order of the table; the arrows only where they aim.
        const known = Object.keys(controls).filter(a => a !== 'move' && a !== 'sideways').slice(0, 3);
        const tag = byId('touch-tag');
        if (tag) {
            tag.hidden = !tagVisible;
            tag.dataset.state = tagStatus === 'PANIC' ? 'panic' : tagBlocked ? 'wait' : 'ready';
            tag.setAttribute('aria-disabled', String(!tagVisible || tagBlocked));
            tag.querySelector('small').textContent = tagStatus;
            const partner = calls || game.activePlayerIdx === 0 ? 'Bonzi' : 'Clippy';
            tag.setAttribute('aria-label', tagBusy ? 'Swapping partners'
                : partnerDown ? `${partner} is down`
                : tagBlocked ? `${calls ? partner : 'Tag partner'} available in ${tagSeconds} seconds`
                : panicTag ? `Emergency tag to ${partner}` : `${calls ? 'Call' : 'Tag'} ${partner}`);
        }
        byId('device-label').textContent = deviceName();
        byId('progress-note').textContent = practicing ? 'Practice does not change your records.' : 'Progress saves on this device.';
        document.body.dataset.inputDevice = input.activeDevice;
        canvas.setAttribute('aria-label', `Clippy: First Blood game. ${actionPrompt('confirm')} confirms. ${controls.move ? `${key('move')}: ${controls.move[1]}. ` : ''}${known.map(a => `${key(a)}: ${controls[a][1]}. `).join('')}${key('pause')} pauses.`);
        canvas.style.cursor = active ? 'none' : 'pointer';
        if (active) {
            const two = duo();
            const gap = input.activeDevice === 'touch' ? ' ' : '   |   ';
            const second = !two ? '' : gap + 'Player 2: ' + (scene === 'doomPlay' ? `${duoPrompt(2, 'shoot', { compact: false })} calls Bonzi`
                // He has no mouse, so he aims with what others walk with.
                : ['move', ...known.filter(a => a !== 'aim').slice(0, 2)].map(a => `${duoPrompt(2, a, { compact: false })} ${(controls[a] || controls.aim)[2]}`).join(', '));
            byId('hint').textContent = (input.activeDevice === 'touch' ? (
                scene === 'doomPlay' ? `${tagVisible ? 'Tag calls Bonzi. ' : ''}Use opens doors. Map shows the way.`
                : scene === 'turretPlay' ? 'The arrows aim. Hold Fire, tap Bomb.'
                : scene === 'beatPlay' ? 'Punch up close. Throw at what flies.'
                : scene === 'beatGun' ? 'Hold Fire. Jump and fire to hit what flies.'
                : scene === 'fpsPlay' ? 'The arrows move you sideways. Hold Fire.'
                : tagVisible ? 'Tap Tag to swap partners. Move + Fire together to aim.' : 'Move + Fire together to aim. Rotate for a wider grip.')
                : (two && scene !== 'doomPlay' ? 'Player 1: ' : '') + [...known.map(a => `${key(a)} ${controls[a][2]}`), `${key('pause')} pause`].join('   ·   ')) + second;
        } else {
            byId('hint').textContent = menuPrompt({ scene: game.scene }) + (input.activeDevice === 'keyboard' && !['title', 'story', 'bonziDefeat'].includes(game.scene) ? ' · Click a menu item' : '');
        }
        const tips = {
            bossPractice: 'Choose a boss, weapon, and phase. Invulnerability gives you room to learn the patterns.',
            bossPracticeResult: 'Try a rematch or change your setup. Practice does not affect your campaign.',
            play: game.level?.data?.exitKey && !game._hasRequiredExitKey()
                ? `Find the gold exit key on the upper route before the boss. Follow the gold marker; hold ${key('up')} to climb ladders.`
                : weaponGuide(game.player?.weapon)?.text || 'Collect weapons to try new ways through the office.',
            bossPracticePlay: `${weaponGuide(game.player?.weapon)?.text || ''} ${key('pause')} pauses for an instant rematch or a different setup.`,
            fpsPlay: 'Keep moving along the rail. Clear the defenses to bring out the boss.',
            beatPlay: scene === 'beatPlay' ? `Watch your spacing. Close in to punch, then walk clear before the counterattack. Use ${key('grenade')} on what flies.`
                : 'Watch your spacing. Fire along the street, and jump and fire at what flies.',
            doomPlay: input.activeDevice === 'gamepad' ? `Right stick turns. ${key('jump')} opens doors, ${key('shield')} shows the map. Find the keys and watch your ammo.`
                : input.activeDevice === 'touch' ? '↑ / ↓ move. ← / → turn. Use opens doors, Map shows the way. Find the keycards and watch your ammo.'
                : `Click the screen for mouse look. ${key('jump')} opens doors, ${key('shield')} shows the map. Find the keys and watch your ammo.`,
            turretPlay: 'Fire in controlled bursts. Let the gun cool before it overheats.',
            pause: practicing ? 'Resume the fight, rematch instantly, or try a different setup.' : 'Take your time. Options has difficulty, reduced motion, and full control remapping.',
        };
        byId('context-tip').textContent = tips[game.scene] || 'New hire? Try Training in the main menu to get your bearings.';
        const bonzi = bonziDiscovery({ cleared: achievements.unlocked.has('clear_game'),
            recruited: achievements.stats.bonziDefeated, seen: achievements.stats.bonziSightings > 0,
            tagLabel: key('tag'), touch: input.activeDevice === 'touch' });
        byId('bonzi-clue-title').textContent = bonzi.shellTitle;
        byId('bonzi-clue-text').textContent = bonzi.shellText;
        byId('session-note').textContent = options.get('reducedMotion') ? 'Reduced motion enabled.' : 'Free play. No quarters required.';
        syncKeys();
    };
    pause.addEventListener('click', () => {
        if (PAUSABLE_SCENES.has(game.scene)) game._enterPauseFrom(game.scene);
        else if (game.scene === 'pause') pulse('pause');
        focusGame(); sync();
    });
    sound.addEventListener('click', () => { audio.init(); audio.toggleMute(); focusGame(); sync(); });
    function openHelp(event) {
        if (dialog.open) return;
        // Go back to the button only for someone who is using the page by
        // keyboard. After a mouse click or tap, focus on the button meant Enter
        // reopened the guide and every game key was ignored.
        const byKeyboard = event?.type === 'click' && event.detail === 0;
        helpFocus = byKeyboard ? document.activeElement : canvas;
        const wasPlaying = PAUSABLE_SCENES.has(game.scene);
        if (wasPlaying) game._enterPauseFrom(game.scene);
        input.releaseAll();
        if (document.pointerLockElement) document.exitPointerLock();
        byId('help-pause-note').textContent = wasPlaying || game.scene === 'pause'
            ? 'Your game is paused. Close this guide, then choose Resume when you’re ready.'
            : 'Close this guide to return to the game.';
        syncKeys(); dialog.showModal(); sync();
    }
    byId('help-button').addEventListener('click', openHelp);
    document.querySelectorAll('[data-menu-input]').forEach(button => {
        button.addEventListener('click', () => { pulse(button.dataset.menuInput); focusGame(); });
    });
    byId('close-help').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => { input.releaseAll(); (helpFocus || canvas).focus({ preventScroll: true }); });
    dialog.addEventListener('click', e => {
        const r = dialog.getBoundingClientRect();
        if (e.target === dialog && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) dialog.close();
    });
    document.addEventListener('keydown', e => {
        if (e.key !== '?' || e.repeat || dialog.open || /INPUT|TEXTAREA|SELECT/.test(e.target?.tagName)) return;
        if (Object.values(options.get('keyBinds') || {}).includes('?') || game._rebindAction) return;
        e.preventDefault(); openHelp();
    });
    full.hidden = !document.fullscreenEnabled;
    full.addEventListener('click', async () => {
        try {
            if (document.fullscreenElement) await document.exitFullscreen();
            else await document.documentElement.requestFullscreen();
            focusGame(); sync();
        } catch (_) { byId('shell-announcement').textContent = 'Fullscreen is unavailable in this browser window.'; }
    });
    document.addEventListener('fullscreenchange', sync);
    canvas.addEventListener('pointerdown', focusGame);
    input.menuPointerHandler = point => !dialog.open && game._handleMenuPointer(point);
    // A dialog must also block controller input; keyboard and pointer focus alone
    // cannot stop a held Start button from resuming the world behind a modal.
    game.isShellModalOpen = () => dialog.open;
    sync();
    return sync;
}
