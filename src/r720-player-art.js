// Painted body + painted weapon attachments. Compose once per pose/elevation,
// then use the same cached sprite for drawing, silhouettes and muzzle geometry.
import { R720_LOCOMOTION_MANIFEST, R720_LOCOMOTION_DATA } from './r720-locomotion-data.js';
import { R720_MOVEMENT_MANIFEST, R720_MOVEMENT_DATA } from './r720-movement-data.js';
import { R722_MOVEMENT_MANIFEST, R722_MOVEMENT_DATA } from './r722-movement-data.js';
import { specialMovementPose } from './r722-movement-art.js';
import { R725_PLAYER_DATA, playerReactionFrame } from './r725-player-art.js';
import { STATE } from './constants.js';
import { options } from './options.js';

export const R720_PLAYER_MANIFEST = { ...R720_LOCOMOTION_MANIFEST, ...R720_MOVEMENT_MANIFEST, ...R722_MOVEMENT_MANIFEST,
    r720_weapon_mg: 'weapon_mg.png', r720_weapon_banana: 'r720/locomotion/banana_launcher.png' };
const bodies = { ...R720_LOCOMOTION_DATA, ...R720_MOVEMENT_DATA, ...R722_MOVEMENT_DATA, ...R725_PLAYER_DATA };
export const playerFrameData = new Map(Object.entries(bodies));

// Local grip and barrel lip measured on the existing painted attachment PNGs.
const weapons = {
    MG: ['r720_weapon_mg', 23, [4,5], [13,1.5]],
    BANANA: ['r720_weapon_banana', 28, [6,13.5], [28,9]],
    SHOTGUN: ['weapon_shotgun', 28, [7,7], [26,3]],
    SPREAD: ['weapon_spread', 25, [4,6], [16,3.5]],
    LASER: ['weapon_laser', 30, [8,5], [37,2]],
    FLAME: ['weapon_flame', 25, [5,7], [18,4]],
    HOMING: ['weapon_homing', 28, [4,8], [18,4.5]],
    THUNDER: ['weapon_thunder', 27, [5,8], [20,5.5]],
    CHAINSAW: ['weapon_chainsaw', 40, [5,7], [30,6.5]],
};
const angleForBand = { up:-Math.PI/2, high:-Math.PI/4, forward:0, low:Math.PI/4, down:Math.PI/2 };

function compose(sprites, baseKey, weapon, band, pump = false) {
    const meta = bodies[baseKey], body = sprites.images.get(baseKey);
    if (!meta || !body) return null;
    const weaponSpec = weapons[weapon] || weapons.MG;
    const gun = sprites.images.get(weaponSpec[0]);
    if (!gun && !meta.hideWeapon) return null;
    const key = `${baseKey}__${weapon}_${band}${pump?'_pump':''}`;
    if (sprites.has(key)) return key;
    // A fully extended painted knife dash needs room behind the torso for the
    // trailing leg as well as ahead of it for the blade.
    const centerX=meta.bakedMelee ? 48 : 32;
    const width=meta.bakedMelee ? 128 : 96;
    const canvas = document.createElement('canvas'); canvas.width=width; canvas.height=128;
    const ctx=canvas.getContext('2d'); ctx.imageSmoothingEnabled=false;
    const bx=centerX-meta.anchorX;
    // Air tumbles rotate around a painted body center; grounding each curled
    // silhouette by its lowest pixel would make the character bob mid-flight.
    const by=Number.isFinite(meta.airAnchorY) ? 76-meta.airAnchorY : 96-body.height;
    const scale=gun ? weaponSpec[1]/gun.width : 1;
    const grip=meta.grip && [Math.round(bx+meta.grip[0]),Math.round(by+meta.grip[1])];
    let muzzle=null;
    const drawGun=(x,y,angle,slung=false)=>{
        const [gx,gy]=weaponSpec[2];
        ctx.save();ctx.translate(x,y);ctx.rotate(angle);
        ctx.drawImage(gun,-gx*scale,-gy*scale,gun.width*scale,gun.height*scale);
        ctx.restore();
        if(!slung){
            const dx=(weaponSpec[3][0]-gx)*scale,dy=(weaponSpec[3][1]-gy)*scale;
            muzzle=[x+dx*Math.cos(angle)-dy*Math.sin(angle),y+dx*Math.sin(angle)+dy*Math.cos(angle)];
        }
    };
    if(!grip && !meta.hideWeapon) {
        const stow=meta.stowGrip;
        drawGun(stow ? bx+stow[0] : centerX-7,stow ? by+stow[1] : 75,meta.stowAngle??-Math.PI/2,true);
    }
    ctx.drawImage(body,bx,by);
    if(grip){
        let angle=angleForBand[band]??meta.angle??0;
        // The saw's painted cutting tip agrees with the R719 capsule: forty
        // pixels in front of the torso, eighteen pixels above the feet.
        if(weapon==='CHAINSAW' && baseKey.startsWith('r722_')){
            // New low/retreat poses hold the saw at their painted hands. The
            // moving cutting band reads this exact tip through player geometry.
            drawGun(grip[0],grip[1],0);
        }else if(weapon==='CHAINSAW'){
            const dx=(weaponSpec[3][0]-weaponSpec[2][0])*scale;
            const dy=(weaponSpec[3][1]-weaponSpec[2][1])*scale;
            drawGun(centerX+40-dx,96-18-dy,0);
        }else drawGun(grip[0]-(pump?2:0),grip[1]+(pump?1:0),angle);
    }
    // Trim transparent staging space, retaining a measured feet offset when a
    // down-pointing barrel extends below the body. Effects keep natural bounds.
    const pixels=ctx.getImageData(0,0,width,128).data;
    let l=width,t=128,r=-1,b=-1;
    for(let y=0;y<128;y++)for(let x=0;x<width;x++)if(pixels[(y*width+x)*4+3]>24){
        l=Math.min(l,x);t=Math.min(t,y);r=Math.max(r,x);b=Math.max(b,y);
    }
    const trimmed=document.createElement('canvas'); trimmed.width=r-l+1;trimmed.height=b-t+1;
    trimmed.getContext('2d').drawImage(canvas,l,t,trimmed.width,trimmed.height,0,0,trimmed.width,trimmed.height);
    sprites.images.set(key,trimmed); sprites.dims.set(key,{w:trimmed.width,h:trimmed.height});
    sprites.anchorX.set(key,centerX-l-trimmed.width/2);
    playerFrameData.set(key,{...meta,anchorX:centerX-l,footOffset:b-95,
        airPivot:Number.isFinite(meta.airAnchorY) ? [centerX-l,76-t] : null,
        muzzle:muzzle && [muzzle[0]-l,muzzle[1]-t],
        grappleGrip:meta.grappleGrip && [bx+meta.grappleGrip[0]-l,by+meta.grappleGrip[1]-t],
        bladeTip:meta.bladeTip && [bx+meta.bladeTip[0]-l,by+meta.bladeTip[1]-t],baseKey,weapon,band});
    return key;
}

export function playerArtFrame(player, sprites) {
    const reaction=playerReactionFrame(player,sprites,{reducedMotion:options.get('reducedMotion')});
    if(reaction) return compose(sprites,reaction,player.weapon,'rest');
    if ([STATE.HURT,STATE.DIE,STATE.GRAPPLE,STATE.POUNCE].includes(player.state)) return null;
    // Preserve the authored saw wind-up/grind while planted. Moving and low
    // stances keep their own legs/posture with the painted saw attached.
    if(player.character!=='bonzi' && player.weapon==='CHAINSAW' && player._chainsawFrame()
        && player.state===STATE.IDLE) return null;
    const char=player.character==='bonzi'?'bonzi':'clippy';
    const firing=player.input.isHeld('shoot') || player.recoilTimer>0;
    const elevation=Math.atan2(player.aim.y,Math.abs(player.aim.x));
    let band=elevation < -1.2?'up':elevation < -.4?'high':elevation > 1.2?'down':elevation > .4?'low':'forward';
    const special=specialMovementPose(player,{firing,reducedMotion:options.get('reducedMotion')});
    if(special){
        const specialBand=player.state===STATE.SLIDE ? 'forward'
            : player.state===STATE.ROLL || player.state===STATE.DASH_ATTACK || special.startsWith('somersault_') ? 'rest' : band;
        const frame=compose(sprites,`r722_${char}_${special}`,player.weapon,specialBand);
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
        case STATE.LEDGE_HANG: pose='ledge_hang';break;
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
