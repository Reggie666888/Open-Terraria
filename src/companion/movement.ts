import type {Player} from '../entities/Player';

export interface JumpWork {
  landed:number;
  frames:number;
  phase:'ready'|'pressed'|'airborne';
  takeoffY?:number;
}

// The actor samples the preceding physics frame. Only the host updates velocity,
// position and onGround (Game.stepRemoteProxy, Player.cs:20384-20396).
export function restoreJump(work:JumpWork|undefined, quantity:number, savedY?:number):JumpWork {
  if(!work || !Number.isSafeInteger(work.landed) || work.landed<0 || work.landed>=quantity ||
      !Number.isSafeInteger(work.frames) || work.frames<0 || work.frames>300)
    return {landed:0,frames:0,phase:'ready'};
  const {landed,frames}=work;
  if(Number.isFinite(work.takeoffY) && (work.phase==='airborne' ||
      work.phase==='pressed' && savedY!==undefined && savedY<work.takeoffY!))
    return {landed,frames,phase:'airborne',takeoffY:work.takeoffY};
  return {landed,frames,phase:'ready'};
}

export function stepJump(body:Player, work:JumpWork, quantity:number):'running'|'done'|'blocked' {
  if(++work.frames>300)return 'blocked';
  // A head bump within half a tile of the standing height is a blocked launch.
  if(work.phase!=='ready' && body.hitHead && work.takeoffY!-body.y<8)return 'blocked';
  if(work.phase==='ready'){
    if(body.onGround){
      work.takeoffY=body.y;
      work.phase='pressed';
      body.inputJump=true;
    }
  }else if(work.phase==='pressed'){
    if(body.onGround || body.y>=work.takeoffY!)return 'blocked';
    work.phase='airborne';
  }else if(body.onGround){
    work.landed++;
    if(work.landed===quantity)return 'done';
    work.phase='ready';
    work.frames=0;
    delete work.takeoffY;
  }
  return 'running';
}
