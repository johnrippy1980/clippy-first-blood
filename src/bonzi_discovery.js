// Shared copy for the canvas dossier and accessible cabinet hint.
export function bonziDiscovery({ cleared = false, recruited = false, seen = false,
    tagLabel = 'T', touch = false } = {}) {
    if (recruited) return {
        phase: 'recruited', title: 'BONZI RECRUITED', actionLabel: 'BACK TO MAIN MENU',
        lines: ['SELECT CO-OP IN THE MAIN MENU.', 'TAG: ONE PLAYER, TWO CHARACTERS.',
            touch ? 'TAP TAG TO SWAP ON PLATFORM STAGES.' : `${tagLabel} SWAPS CLIPPY AND BONZI.`,
            'DUO: TWO PLAYERS TOGETHER.', 'THEN SELECT START GAME.'],
        shellTitle: 'Bonzi is on your side.',
        shellText: touch
            ? 'Choose CO-OP: TAG, then Start Game. Tap Tag to swap Clippy and Bonzi during platform stages. DUO is for two players.'
            : `Choose CO-OP: TAG, then Start Game. ${tagLabel} swaps Clippy and Bonzi. DUO is for two players.`,
    };
    if (cleared) return {
        phase: 'available', title: 'BONZI IS WAITING', actionLabel: 'SHOW THE COMPETITION',
        lines: ['YOUR SHIFT IS OVER. HIS IS NOT.', 'STAGE SELECT: P8', 'THE COMPETITION',
            'BEAT BONZI TO RECRUIT HIM.', 'UNLOCK TAG AND TWO-PLAYER CO-OP.'],
        shellTitle: 'Bonzi is waiting.',
        shellText: 'The Competition is open: Stage Select → P8. Beat Bonzi to unlock him as your playable partner.',
    };
    return {
        phase: 'hidden', title: 'CAN YOU FIND BONZI?', actionLabel: 'BACK TO MAIN MENU',
        lines: [seen ? 'THAT PURPLE SHADOW WAS BONZI.' : 'A PURPLE RIVAL IS WATCHING.',
            'HE HAS A FEW WORDS FOR CLIPPY.', 'FINISH THE MAIN STORY FIRST.',
            'THEN CHECK HERE FOR HIS CHALLENGE.', 'BEAT HIM. RECRUIT A SECRET PARTNER.'],
        shellTitle: 'Can you find Bonzi?',
        shellText: seen
            ? 'Spotted the purple rival? Finish the main story, then open Find Bonzi in the main menu for his challenge.'
            : 'A secret playable partner is out there. Finish Clippy’s story, then check Find Bonzi in the main menu.',
    };
}
