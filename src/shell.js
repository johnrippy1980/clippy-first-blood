// Native cabinet controls. Gameplay and menu actions still use the game state machine.
import { input } from './input.js';
import { actionPrompt, menuPrompt, deviceName } from './control_prompts.js';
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
    gameComplete: 'All paperwork filed', relicPick: 'Choose an upgrade', dailyBrief: 'Daily briefing',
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
    const key = action => actionPrompt(action);
    // Annotate the two fixed manual shortcuts once. Everything else already
    // has a data-key hook shared by the field guide and help dialog.
    const manualPause = dialog.querySelector('.manual-grid kbd:not([data-key])');
    if (manualPause) {
        manualPause.dataset.key = 'pause';
        manualPause.nextElementSibling.dataset.key = 'mute';
    }
    const syncKeys = () => {
        document.querySelectorAll('[data-key]').forEach(el => {
            el.textContent = key(el.dataset.key);
            el.setAttribute('aria-label', actionPrompt(el.dataset.key));
        });
        const fireHelp = dialog.querySelector('[data-key="shoot"]').closest('p');
        // Preserve the mapped key badge while updating device-specific prose.
        const fireKey = fireHelp.querySelector('kbd');
        fireHelp.replaceChildren(fireKey, document.createTextNode(input.activeDevice === 'gamepad'
            ? ' Hold to fire. Right stick aims.' : input.activeDevice === 'touch'
            ? ' Hold to fire. Use the arrows to aim.' : ' Hold to fire. Mouse aims; click fires.'));
        const notes = dialog.querySelectorAll('.controller-note p');
        notes[0].textContent = `Controller mapping: left stick / D-pad moves, ${actionPrompt('jump', {device:'gamepad'})} jumps, ${actionPrompt('shoot', {device:'gamepad'})} fires, ${actionPrompt('special', {device:'gamepad'})} uses special, ${actionPrompt('grenade', {device:'gamepad'})} throws grenades, ${actionPrompt('shield', {device:'gamepad'})} shields, ${actionPrompt('aimlock', {device:'gamepad'})} locks aim. Right stick aims. ${actionPrompt('pause', {device:'gamepad'})} pauses. Remap in Options → Controls.`;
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
            JSON.stringify(options.get('padBinds')),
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
        canvas.setAttribute('aria-label', `Clippy: First Blood game. ${actionPrompt('confirm')} confirms. ${actionPrompt('move')} moves, ${actionPrompt('jump')} jumps, ${actionPrompt('shoot')} fires. ${actionPrompt('pause')} pauses.`);
        canvas.style.cursor = active ? 'none' : 'pointer';
        if (active) {
            byId('hint').textContent = input.activeDevice === 'touch' ? (tagVisible
                ? 'Tap Tag to swap partners. Move + Fire together to aim.' : 'Move + Fire together to aim. Rotate for a wider grip.')
                : `${key('jump')} jump   ·   ${key('shoot')} fire   ·   ${key('shield')} shield   ·   ${key('pause')} pause`;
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
            beatPlay: 'Watch your spacing. Close in for melee, then dash out before the counterattack.',
            doomPlay: input.activeDevice === 'gamepad' ? 'Right stick turns. Find the keys, watch your ammo, and check every corner.'
                : input.activeDevice === 'touch' ? '↑ / ↓ move. ← / → turn. Tap Swap to change weapons. Find the keycards and watch your ammo.'
                : 'Click the screen for mouse look. Find the keys, watch your ammo, and check every corner.',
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
