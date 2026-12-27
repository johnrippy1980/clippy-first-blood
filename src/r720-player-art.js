// Painted body + painted weapon attachments. Compose once per pose/elevation,
// then use the same cached sprite for drawing, silhouettes and muzzle geometry.
import { R720_LOCOMOTION_MANIFEST, R720_LOCOMOTION_DATA } from './r720-locomotion-data.js';
import { R720_MOVEMENT_MANIFEST, R720_MOVEMENT_DATA } from './r720-movement-data.js';
import { R722_MOVEMENT_MANIFEST, R722_MOVEMENT_DATA } from './r722-movement-data.js';
import { specialMovementPose } from './r722-movement-art.js';
import { R725_PLAYER_DATA, playerReactionFrame } from './r725-player-art.js';
import { STATE } from './constants.js';
import { options } from './options.js';

// The guns at both diagonals and the saw as it lies in the low poses are pictures
// of their own: turned by code, their pixels would break up.
const TURNED_GUNS = ['mg','shotgun','spread','laser','flame','homing','thunder'].flatMap(gun => [`weapon_${gun}_high`,`weapon_${gun}_low`])
    .concat('weapon_chainsaw_high','weapon_chainsaw_crouch','weapon_chainsaw_crawl');
// R730: he leans into the cut, and the chain runs (tools/process-r730-saw.py).
const SAW_PICTURES = { r730_clippy_legs_lunge: 'r730/player/clippy_legs_lunge.png', weapon_chainsaw_b: 'r730/player/weapon_chainsaw_b.png' };
export const R720_PLAYER_MANIFEST = { ...R720_LOCOMOTION_MANIFEST, ...R720_MOVEMENT_MANIFEST, ...R722_MOVEMENT_MANIFEST,
    ...Object.fromEntries(TURNED_GUNS.map(name => [name,`r729/player/${name}.png`])), ...SAW_PICTURES,
    r720_weapon_mg: 'r729/player/weapon_mg.png', r720_weapon_banana: 'r720/locomotion/banana_launcher.png' };
const bodies = { ...R720_LOCOMOTION_DATA, ...R720_MOVEMENT_DATA, ...R722_MOVEMENT_DATA, ...R725_PLAYER_DATA,
    r730_clippy_legs_lunge: { character:'clippy', pose:'legs_lunge', anchorX:24 } };
export const playerFrameData = new Map(Object.entries(bodies));

// Picture, trigger hand and barrel lip in it, then the hand in the turned pictures.
// tools/process-r729-hero.py cuts them and prints these numbers.
const weapons = {
    MG: ['r720_weapon_mg', [6,11], [24,5], {high:[10,20],low:[3,10]}],
    BANANA: ['r720_weapon_banana', [6,13.5], [28,9]],
    SHOTGUN: ['weapon_shotgun', [5,9], [29,4], {high:[5,22],low:[5,5]}],
    SPREAD: ['weapon_spread', [5,11], [25,7], {high:[8,22],low:[6,8]}],
    LASER: ['weapon_laser', [9,5], [30,4], {high:[9,18],low:[7,9]}],
    FLAME: ['weapon_flame', [6,11], [23,7], {high:[10,20],low:[4,10]}],
    HOMING: ['weapon_homing', [6,11], [29,8], {high:[9,21],low:[8,9]}],
    THUNDER: ['weapon_thunder', [5,10], [27,8], {high:[8,20],low:[7,8]}],
    // The saw's tip also ends its cutting band in a slide or backdash: it stays where R722 put it.
    CHAINSAW: ['weapon_chainsaw', [5,9], [38,8], {high:[6,25],crouch:[4,14],crawl:[5,20]}],
};
// The motor never stops while he holds it. Each entry is one moment of the saw in his fists:
// how far it has jumped, and whether the chain has moved on. 1-2 idling, 3-6 cutting air,
// 7-10 biting into something. sawMoment() walks through them.
const SAW = [null, [0,0,0],[0,1,1], [1,0,0],[2,-1,1],[0,1,0],[2,0,1], [2,1,1],[4,-1,0],[1,2,1],[3,0,0]];
const sawCuts = player => player._chainsawRevTimer>0 && player._chainsawAge>=3 && player.input.isHeld('shoot');
function sawMoment(player) {
    if(player.weapon!=='CHAINSAW' || options.get('reducedMotion')) return 0;
    const t=player._sawT||0;
    return !sawCuts(player) ? 1+(t>>2)%2 : player._chainsawHitTimer>0 ? 7+(t>>1)%4 : 3+(t>>1)%4;
}
const angleForBand = { up:-Math.PI/2, high:-Math.PI/4, forward:0, low:Math.PI/4, down:Math.PI/2 };

// `torsoKey` names one of Clippy's upper bodies: the base picture then holds only his
// legs and the ends of his bandana, so every step and jump can carry every aim.
const TORSO_BASE = 9;   // px between his soles and the lower edge of those pictures
const shown = {};       // the last pose put together for each of the two, and to have it again
const last = (sprites, who) => (sprites.images.loaded(shown[who]) ? shown[who] : null);

// Poses put together while a picture of the gun was missing, and which one that is. They
// have names of their own and go as soon as it arrives.
const makeshift = new Map();

// `saw`: which moment of the running motor. `lean`: how many pixels his head is ahead of his hips.
function compose(sprites, baseKey, weapon, band, pump = false, torsoKey = null, drop = 0, saw = 0, lean = 0) {
    let key = `${baseKey}${torsoKey?`+${torsoKey}${drop?'_low':''}`:''}__${weapon}_${band}${pump?'_pump':''}${saw?`_saw${saw}`:''}${lean?`_lean${lean}`:''}`;
    if (sprites.has(key)) return key;
    let lacks = makeshift.get(key);
    if (lacks && !sprites.has(lacks) && sprites.has(`${key}_without_${lacks}`)) return `${key}_without_${lacks}`;
    lacks = null;
    let meta = torsoKey ? { ...bodies[baseKey], ...bodies[torsoKey], pose:bodies[baseKey]?.pose } : bodies[baseKey];
    const body = sprites.images.get(baseKey), torso = torsoKey && sprites.images.get(torsoKey);
    if (!meta || !body || (torsoKey && !torso)) return null;
    const weaponSpec = weapons[weapon] || weapons.MG;
    if (!meta.hideWeapon && !sprites.has(weaponSpec[0])) {
        // His gun is not here: the machine gun in its place, or else empty hands.
        if (weapon !== 'MG') return compose(sprites,baseKey,'MG',band,false,torsoKey,drop,0,lean);
        meta = { ...meta, hideWeapon:true };
        lacks = weaponSpec[0];
    }
    const gun = sprites.images.get(weaponSpec[0]);
    if (!gun && !meta.hideWeapon) return null;
    // A pose is kept, so none is made with a part that cannot be drawn yet.
    const parts=[baseKey,torsoKey,weaponSpec[0],...Object.keys(weaponSpec[3]||{}).map(turned => `weapon_${weapon.toLowerCase()}_${turned}`)];
    if (parts.some(n => n && sprites.blank(n))) return last(sprites,meta.character);
    // A fully extended painted knife dash needs room behind the torso for the
    // trailing leg as well as ahead of it for the blade.
    const centerX=meta.bakedMelee ? 48 : 32;
    const width=meta.bakedMelee ? 128 : 96;
    const canvas = document.createElement('canvas'); canvas.width=width; canvas.height=128;
    // Both canvases are read again, here and for the light on his edge. On the graphics
    // chip every reading would have to wait for it.
    const ctx=canvas.getContext('2d',{willReadFrequently:true}); ctx.imageSmoothingEnabled=false;
    const bx=centerX-meta.anchorX;
    // Air tumbles rotate around a painted body center; grounding each curled
    // silhouette by its lowest pixel would make the character bob mid-flight.
    // `sink`: hanging from a ledge his fists, not his feet, meet the hit box.
    const by=Number.isFinite(meta.airAnchorY) ? 76-meta.airAnchorY : 96-body.height+(meta.sink||0);
    // Everything above the legs: the torso picture, or the whole body again.
    const top=torso||body, topY=torso ? 96-TORSO_BASE-torso.height+(meta.drop||0)+drop : by;
    // Leaning: every row above the hips moves ahead, the higher the further, and stays one row.
    const HIP=96-TORSO_BASE, ahead=y => lean && y<HIP ? Math.round(lean*(HIP-y)/30) : 0;
    const lay=(img,x,y)=>{
        if(!lean) return ctx.drawImage(img,x,y);
        for(let r=0;r<img.height;r++) ctx.drawImage(img,0,r,img.width,1,x+ahead(y+r),y+r,img.width,1);
    };
    const [jumpX,jumpY,moved]=SAW[saw]||[0,0,0];
    const gripY=meta.grip && Math.round(topY+meta.grip[1]);
    const grip=meta.grip && [Math.round(bx+meta.grip[0])+ahead(gripY)+jumpX,gripY+jumpY];
    let muzzle=null;
    const drawGun=(x,y,angle,slung=false,turned=null)=>{
        if(!gun) return;
        const own=turned ? `weapon_${weapon.toLowerCase()}_${turned}` : moved && sprites.has('weapon_chainsaw_b') ? 'weapon_chainsaw_b' : null, picture=own && sprites.images.get(own);
        if(own && !picture) lacks=own;      // turned by code instead, until its own picture is here
        // On his back it hangs by its middle; by the grip, a bare barrel stuck out over his head.
        const [gx,gy]=picture && turned ? weaponSpec[3][turned] : slung ? [gun.width>>1,gun.height>>1] : weaponSpec[1];
        ctx.save();ctx.translate(x,y);if(!picture||!turned)ctx.rotate(angle);
        if(slung && angle<-1.6)ctx.scale(1,-1);     // barrel behind him, still the right way up
        ctx.drawImage(picture||gun,-gx,-gy);
        ctx.restore();
        if(!slung){
            const dx=weaponSpec[2][0]-weaponSpec[1][0],dy=weaponSpec[2][1]-weaponSpec[1][1];
            muzzle=[x+dx*Math.cos(angle)-dy*Math.sin(angle),y+dx*Math.sin(angle)+dy*Math.cos(angle)];
        }
    };
    if(!grip && !meta.hideWeapon) {
        const stow=meta.stowGrip, kneeling=baseKey==='r720_clippy_ledge_pullup', y=stow ? by+stow[1] : kneeling ? 80 : 75+(meta.sink||0);
        let angle=meta.stowAngle??-Math.PI/2;
        // Bent low he is shorter than most guns: upright they stuck out over his head and into
        // the floor. There they lie across his back, as slanted as they have to.
        if(gun && meta.character==='clippy' && (kneeling || (stow && angle<-1.5 && !Number.isFinite(meta.airAnchorY)))){
            const top=by+(sprites.boundsOf(baseKey)?.y||0), room=Math.min(94-y,y-top-3)/(gun.width/2);
            if(room<1) angle=Math.asin(Math.max(.3,room))-Math.PI;
        }
        drawGun(stow ? bx+stow[0] : centerX-7,y,angle,true);
    }
    lay(body,bx,by);
    if(torso) lay(torso,bx,topY);
    if(grip){
        const angle=angleForBand[band]??meta.angle??0;
        if(weapon==='CHAINSAW' && baseKey.startsWith('r722_')){
            // New low/retreat poses hold the saw at their painted hands. The
            // moving cutting band reads this exact tip through player geometry.
            drawGun(grip[0],grip[1],0);
        }else if(weapon==='CHAINSAW' && band==='high'){
            drawGun(grip[0],grip[1],angleForBand.high,false,'high');
        }else if(weapon==='CHAINSAW'){
            // His hands hold it, and the blade lies on the cutting line of the R719
            // capsule: forty pixels in front of the torso, eighteen above the feet.
            const low=meta.pose.startsWith('crouch') ? 'crouch' : meta.pose.startsWith('crawl') ? 'crawl' : null;
            drawGun(grip[0],grip[1],low ? Math.atan2(96-18-grip[1],centerX+40-grip[0]) : 0,false,low);
        }else drawGun(grip[0]-(pump?2:0),grip[1]+(pump?1:0),angle,false,weaponSpec[3]?.[band] ? band : null);
        // His near arm and fist lie over the gun; in the r722 slides and backdashes, the fist at the grip.
        const front=meta.front || (meta.character==='clippy' ? [4,6,6,6,6,4].map((n,i) => [meta.grip[0]-1-n/2,meta.grip[1]-3+i,n]) : []);
        for(const [x,y,n] of front) ctx.drawImage(top,x,y,n,1,bx+x+ahead(topY+y),topY+y,n,1);
    }
    // Trim transparent staging space, retaining a measured feet offset when a
    // down-pointing barrel extends below the body. Effects keep natural bounds.
    let pixels;
    try { pixels=ctx.getImageData(0,0,width,128).data; } catch { return last(sprites,meta.character); }   // Safari, short of memory
    let l=width,t=128,r=-1,b=-1;
    for(let y=0;y<128;y++)for(let x=0;x<width;x++)if(pixels[(y*width+x)*4+3]>24){
        l=Math.min(l,x);t=Math.min(t,y);r=Math.max(r,x);b=Math.max(b,y);
    }
    if(lacks){ makeshift.set(key,lacks); key+=`_without_${lacks}`; }
    const trimmed=document.createElement('canvas'); trimmed.width=r-l+1;trimmed.height=b-t+1;
    trimmed.getContext('2d',{willReadFrequently:true}).drawImage(canvas,l,t,trimmed.width,trimmed.height,0,0,trimmed.width,trimmed.height);
    sprites.images.set(key,trimmed); sprites.dims.set(key,{w:trimmed.width,h:trimmed.height});
    sprites.anchorX.set(key,centerX-l-trimmed.width/2);
    playerFrameData.set(key,{...meta,anchorX:centerX-l,footOffset:b-95,
        airPivot:Number.isFinite(meta.airAnchorY) ? [centerX-l,76-t] : null,
        muzzle:muzzle && [muzzle[0]-l,muzzle[1]-t],
        grappleGrip:meta.grappleGrip && [bx+meta.grappleGrip[0]-l,by+meta.grappleGrip[1]-t],
        bladeTip:meta.bladeTip && [bx+meta.bladeTip[0]-l,by+meta.bladeTip[1]-t],baseKey,weapon,band});
    return (shown[meta.character] = key);
}

const TORSO_FOR_BAND = { up:'_up', high:'_high', low:'_low', down:'_low' };

// Clippy on the ground and in the air. With level arms he is one picture; for every
// other aim, legs by what his feet do and a torso by where he points the gun.
function clippyFrame(player, sprites, band, firing) {
    const weapon=player.weapon, shotgun=weapon==='SHOTGUN';
    const pump=shotgun && player.fireCooldown>0 && player.recoilTimer<=0;
    // The saw keeps to its cutting line; planted, he swings it up first and at the end.
    if(weapon==='CHAINSAW') band=player.state===STATE.IDLE && /[14]$/.test(player._chainsawFrame()||'') ? 'high' : 'forward';
    const saw=sawMoment(player), cuts=weapon==='CHAINSAW' && sawCuts(player);
    const whole=(key,aim=band)=>compose(sprites,key,weapon,aim,pump,null,0,saw);
    const joined=(legs,aim=band,drop=0,lean=0)=>compose(sprites,legs==='lunge' ? 'r730_clippy_legs_lunge' : `r720_clippy_legs_${legs}`,weapon,aim,pump,
        `r720_clippy_torso${TORSO_FOR_BAND[aim]||''}`,drop,saw,lean);
    switch(player.state){
        case STATE.JUMP: case STATE.FALL: case STATE.SPIN_JUMP: {
            const phase=player.vy < -1.5 ? 'rise' : player.vy > 1.5 ? 'fall' : 'apex';
            return firing && band!=='forward' ? joined(phase) : whole(`r720_clippy_jump_${phase}`,'forward');
        }
        case STATE.CLIMB: return firing ? joined('climb') : whole(`r720_clippy_climb_${Math.floor(player.animFrame)%4+1}`);
        case STATE.LEDGE_HANG: return whole(player._ledgeAnchor?.room<=16 ? 'r720_clippy_ledge_pullup' : 'r720_clippy_ledge_hang');
        case STATE.LEDGE_CLIMB: return whole(player._ledgeClimbT>=11 ? 'r720_clippy_landing' : 'r720_clippy_ledge_pullup');
        case STATE.RUN: {
            const step=Math.floor(player.animFrame)%6+1;
            if(cuts) return joined(`run_${step}`,band,0,3);       // bent over the saw as he charges
            return band==='forward' ? whole(`r729_clippy_run_${step}`) : joined(`run_${step}`);
        }
        case STATE.CROUCH: case STATE.COVER:
            // On one knee for as long as he keeps the shotgun going.
            return whole(shotgun && (player.fireCooldown>0 || player.recoilTimer>0) ? 'r720_clippy_crouch_brace' : 'r720_clippy_crouch');
        case STATE.PRONE: case STATE.CRAWL: case STATE.SLIDE: case STATE.ROLL:
            // Keep the gun parallel to the ground in the very low stance.
            return whole(`r720_clippy_crawl_${player.state===STATE.CRAWL ? Math.floor(player.animFrame)%2+1 : 1}`,'forward');
        case STATE.BACKDASH: return whole('r720_clippy_crouch_brace');
    }
    if(cuts && player.onGround) return joined('lunge',band,1,4) || whole('r720_clippy_idle');
    // Breathing: his chest sinks by a pixel, his feet stay where they are.
    const breathing=player.onGround && Math.abs(player.vx)<.1 && player.recoilTimer<=0
        && !(player.inWater && player.waterFeet) && Math.sin(performance.now()*.008)<=0;
    return band==='forward' && !breathing ? whole('r720_clippy_idle') : joined('idle',band,breathing ? 1 : 0);
}

// A piece of that pose has not arrived, or never will: the same legs with level arms, then
// whatever comes nearest. So he stays himself; the names the game tries after this are
// pictures of an older Clippy, which no stage loads.
const LOW = [STATE.CROUCH,STATE.COVER,STATE.PRONE,STATE.CRAWL,STATE.SLIDE,STATE.ROLL,STATE.LEDGE_CLIMB,STATE.DIE];
const AIRBORNE = [STATE.JUMP,STATE.FALL,STATE.SPIN_JUMP,STATE.GRAPPLE,STATE.POUNCE];
function nearestFrame(player, sprites, band) {
    const step=Math.floor(player.animFrame||0), run=[0,1,2,3,4,5].map(n => `run_${(step+n)%6+1}`), air=['apex','rise','fall'];
    const legs=player.state===STATE.RUN ? [...run,'idle',...air] : AIRBORNE.includes(player.state) ? [...air,'idle',...run] : ['idle',...run,...air];
    const upright=legs.flatMap(l => [[l==='idle' ? 'r720_clippy_idle' : l.startsWith('run') ? `r729_clippy_${l}` : `r720_clippy_jump_${l}`],
        [`r720_clippy_legs_${l}`,'r720_clippy_torso']]);
    const low=['crouch','crouch_brace','crawl_1','crawl_2'].map(pose => [`r720_clippy_${pose}`]);
    const struck=(player.state===STATE.HURT ? ['hurt_brace','hurt_recover','hurt_recoil'] : player.state===STATE.DIE ? ['death_settled','death_collapse'] : [])
        .map(pose => [`r725_clippy_${pose}`]);
    for(const [key,torso] of [...struck,...(LOW.includes(player.state) ? [...low,...upright] : [...upright,...low])]){
        const frame=compose(sprites,key,player.weapon,band,false,torso);
        if(frame) return frame;
    }
    return null;
}

// The ghost of a best run. Its recording only holds where he was, so the picture
// follows from how far he came since the sample before.
export function ghostArtFrame(sprites, x, dx, dy, low = false, who = 'clippy') {
    if (who==='bonzi') {        // three pictures to a walk, there and back
        const pace=[1,2,3,2][Math.floor(Math.abs(dx<0 ? 1e5-x : x)/8)%4];
        return compose(sprites,low ? 'r720_bonzi_crouch' : Math.abs(dy)>1 ? `r720_bonzi_jump_${dy<0 ? 'rise' : 'fall'}`
            : Math.abs(dx)>1 ? `r720_bonzi_walk_${pace}` : 'r720_bonzi_idle','BANANA','forward');
    }
    const step=Math.floor(Math.abs(dx<0 ? 1e5-x : x)/6)%6+1;    // six pixels a step, like a sprint
    return compose(sprites,low ? 'r720_clippy_crouch' : Math.abs(dy)>1 ? `r720_clippy_jump_${dy<0 ? 'rise' : 'fall'}`
        : Math.abs(dx)>1 ? `r729_clippy_run_${step}` : 'r720_clippy_idle','MG','forward');
}

export function playerArtFrame(player, sprites) {
    const reaction=playerReactionFrame(player,sprites,{reducedMotion:options.get('reducedMotion')});
    if(reaction) return compose(sprites,reaction,player.weapon,'rest');
    const char=player.character==='bonzi'?'bonzi':'clippy';
    if ([STATE.HURT,STATE.DIE,STATE.GRAPPLE,STATE.POUNCE].includes(player.state)) return char==='clippy' ? nearestFrame(player,sprites,'rest') : null;
    const firing=player.input.isHeld('shoot') || player.recoilTimer>0;
    const elevation=Math.atan2(player.aim.y,Math.abs(player.aim.x));
    let band=elevation < -1.2?'up':elevation < -.4?'high':elevation > 1.2?'down':elevation > .4?'low':'forward';
    const special=specialMovementPose(player,{firing,reducedMotion:options.get('reducedMotion')});
    if(special){
        const specialBand=player.state===STATE.SLIDE ? 'forward'
            : player.state===STATE.ROLL || player.state===STATE.DASH_ATTACK || special.startsWith('somersault_') ? 'rest' : band;
        const frame=compose(sprites,`r722_${char}_${special}`,player.weapon,specialBand,false,null,0,char==='clippy' ? sawMoment(player) : 0);
        if(frame) return frame;
    }
    if(char==='clippy'){
        const frame=clippyFrame(player,sprites,band,firing) || nearestFrame(player,sprites,band);
        if(frame) return frame;
    }
    let pose;
    switch(player.state){
        case STATE.JUMP: case STATE.FALL: case STATE.SPIN_JUMP:
            if(firing) pose=elevation<-.4?'air_fire_up':elevation>.4?'air_fire_down'
                :player.recoilTimer>0?'air_fire_recoil':'air_fire';
            else {pose=player._spinJumpVisual?'air_neutral':player.vy < -1.5?'jump_rise'
                :player.vy>1.5?'jump_fall':'jump_apex'; band='rest';}
            break;
        case STATE.CLIMB:
            pose=firing?'climb_fire':`climb_${Math.floor(player.animFrame)%4+1}`;
            break;
        case STATE.LEDGE_HANG: pose=player._ledgeAnchor?.room<=16?'ledge_pullup':'ledge_hang';break;
        case STATE.LEDGE_CLIMB: pose=player._ledgeClimbT>=11?'landing':'ledge_pullup';break;
        case STATE.RUN: pose=`walk_${[1,2,3,2][Math.floor(player.animFrame)%4]}`;break;
        case STATE.CROUCH: case STATE.COVER:
            pose=player.weapon==='SHOTGUN' && player.fireCooldown>0 && player.recoilTimer<=0?'crouch_brace':'crouch';break;
        case STATE.PRONE: case STATE.CRAWL: case STATE.SLIDE: case STATE.ROLL:
            pose=`crawl_${player.state===STATE.CRAWL?Math.floor(player.animFrame)%2+1:1}`;
            // Keep the gun parallel to the ground in the very low stance.
            band='forward';break;
        case STATE.BACKDASH: pose='crouch_brace';break;
        default: pose='idle';break;
    }
    const pump=player.weapon==='SHOTGUN' && player.fireCooldown>0 && player.recoilTimer<=0;
    return compose(sprites,`r720_${char}_${pose}`,player.weapon,band,pump);
}

export { compose };    // the brawls put the gun in his hands with it too
