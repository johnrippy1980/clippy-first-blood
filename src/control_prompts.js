// One source of truth for cabinet and canvas prompts. Labels describe the
// effective maps, including stolen bindings, rather than controller defaults.
import { input, keysForAction, padButtonsForAction } from './input.js';

const KEYS = { ' ': 'Space', ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Escape: 'Esc' };
const COMPACT_KEYS = { Backspace:'BKSP', CapsLock:'CAPS', Control:'CTRL', Meta:'META', PageUp:'PGUP', PageDown:'PGDN', Delete:'DEL', Insert:'INS' };
const ARROWS = { left: '←', right: '→', up: '↑', down: '↓' };
const PAD = {
    xbox: ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'View', 'Menu', 'LS', 'RS', '↑', '↓', '←', '→', 'Home'],
    playstation: ['Cross', 'Circle', 'Square', 'Triangle', 'L1', 'R1', 'L2', 'R2', 'Share', 'Options', 'L3', 'R3', '↑', '↓', '←', '→', 'PS'],
};
const SHORT_PS = ['CROSS', 'CIRCLE', 'SQUARE', 'TRI'];
const TOUCH = { ...ARROWS, jump: 'Jump', shoot: 'Fire', special: 'Dash', grenade: 'Bomb',
    shield: 'Shield', cycle: 'Swap', pause: '≡', start: 'Select', confirm: 'Select', back: 'Back',
    aimlock: '—', tag: 'Tag', move: 'Arrows', aim: 'Arrows', mute: 'Sound' };

export function padButtonPrompt(index, { compact = false } = {}) {
    if (compact && input.gamepadStyle === 'playstation' && index < 4) return SHORT_PS[index];
    return (PAD[input.gamepadStyle] || PAD.xbox)[index] || `B${index}`;
}

function actionLabel(action, { device = input.activeDevice, compact = false } = {}) {
    if (device === 'touch') return TOUCH[action] || '—';
    if (device === 'gamepad') {
        if (ARROWS[action]) return ARROWS[action];
        if (action === 'move') return compact ? 'L STICK' : 'Left stick / D-pad';
        if (action === 'aim') return compact ? 'R STICK' : 'Right stick';
        if (['pause', 'start', 'back'].includes(action)) return padButtonPrompt(9, { compact });
        if (action === 'mute') return 'Sound';
        // Fire confirms every menu. Jump also confirms many menus but is
        // Back in some, so it cannot serve as a universal confirm prompt.
        const buttons = padButtonsForAction(action === 'confirm' ? 'shoot' : action);
        if (buttons.length) return padButtonPrompt(buttons[0], { compact });
        // Start also emits pause, while Jump is Back in stage select.
        // When fire is unbound, only the fixed keyboard Enter shortcut is
        // a truthful confirm prompt across every menu.
        if (action === 'confirm') return 'Enter';
        return '—';
    }
    if (action === 'confirm' || action === 'start') return 'Enter';
    if (action === 'back' || action === 'pause') return 'Esc';
    if (action === 'move') return [actionPrompt('left', { device, compact }), actionPrompt('right', { device, compact })].join(' ');
    if (action === 'aim') return 'Mouse';
    const keys = keysForAction(action);
    const chosen = ARROWS[action] ? keys[0]
        : keys.find(key => key.length === 1 && key !== ' ') || keys[0];
    return chosen ? (KEYS[chosen] || chosen) : '—';
}

// The game canvas uses an ASCII-only bitmap font. DOM help keeps readable
// symbols, while canvas callers request compact labels safe for that font.
export function actionPrompt(action, settings = {}) {
    const label = actionLabel(action, settings);
    if (!settings.compact) return label;
    return (COMPACT_KEYS[label] || label).replace(/←/g, 'LEFT').replace(/→/g, 'RIGHT').replace(/↑/g, 'UP').replace(/↓/g, 'DOWN')
        .replace(/≡/g, 'PAUSE').replace(/—/g, '-').replace(/[^\x20-\x7e]/g, '?').toUpperCase();
}

export function menuPrompt({ compact = false, scene = null } = {}) {
    const touch = input.activeDevice === 'touch';
    // Scenes where "choose and confirm" would be wrong say what does work.
    if (!compact && scene === 'title') return touch ? 'Tap to start' : `${actionPrompt('confirm')} to start`;
    if (!compact && (scene === 'story' || scene === 'bonziDefeat')) {
        return touch ? 'Tap to continue · Back skips the story' : `${actionPrompt('confirm')} continues · ${actionPrompt('back')} skips the story`;
    }
    if (scene === 'options' && !touch) {
        const change = input.activeDevice === 'gamepad' ? 'D-PAD' : `${actionPrompt('left', { compact })}/${actionPrompt('right', { compact })}`;
        return compact ? `${change} CHANGE  ${actionPrompt('back', { compact })} BACK` : `${change} change a setting · ${actionPrompt('back')} back`;
    }
    if (touch) return compact ? 'TAP TO SELECT' : 'Tap a menu item · Select confirms · Back returns';
    if (compact) {
        const choose = input.activeDevice === 'gamepad' ? 'D-PAD'
            : `${actionPrompt('up', {compact:true}).slice(0,4)}/${actionPrompt('down', {compact:true}).slice(0,4)}`;
        return `${choose} ${actionPrompt('confirm', {compact:true})} OK ${actionPrompt('back', {compact:true})} BACK`;
    }
    const choose = input.activeDevice === 'gamepad' ? 'D-pad' : `${actionPrompt('up')} ${actionPrompt('down')}`;
    return `${choose} Choose · ${actionPrompt('confirm', { compact })} confirm · ${actionPrompt('back', { compact })} back`;
}

export function deviceName() {
    if (input.activeDevice === 'gamepad') return input.gamepadStyle === 'playstation' ? 'PlayStation controller active' : 'Controller active';
    if (input.activeDevice === 'touch') return 'Touch controls active';
    return 'Keyboard + mouse active';
}
