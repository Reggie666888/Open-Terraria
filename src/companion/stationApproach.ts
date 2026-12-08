import type {Footing} from './navigation';

const distance=(a:Footing,b:Footing)=>Math.abs(a.x-b.x)+Math.abs(a.y-b.y);
type Step={kind:'surface';direction:number}|{kind:'walk'|'shaft';point:Footing}|{kind:'ascend'|'survey'};

/** Rediscover an entrance to a previously seen underground station when no
 *  complete walking route was archived. Passages are supplied by local LOS. */
export class StationApproach {
  private target?:Footing;
  private best=Infinity;
  private progress=0;
  private phase:'surface'|'below'|'return'='below';
  private entry?:Footing;
  private rejected:Footing[]=[];
  private retreat:Footing[]=[];
  private retreatSince=0;
  private scout=0;
  private checked=0;
  private passage?:Footing;
  next(pos:Footing,goal:Footing,tick:number,outside:boolean,visible:boolean,
    look:(accept:(candidate:Footing)=>boolean)=>Footing|undefined,history:()=>Footing[]):Step|undefined {
    const d=distance(pos,goal);
    if(!this.target || distance(this.target,goal)>4){
      this.target={...goal};this.rejected=[];this.entry=undefined;this.passage=undefined;
      this.scout=0;this.checked=0;this.phase=outside?'surface':'below';this.best=d;this.progress=tick;
    }
    if(d<=6 || visible && d<=16)return;
    if(this.phase==='return'){
      const mouth=this.retreat[0]??this.entry;
      const emergedElsewhere=mouth && Math.abs(pos.x-mouth.x)>24 && pos.y<goal.y-24;
      if(outside && (!mouth || pos.y<=mouth.y+4 || emergedElsewhere)){
        this.phase='surface';this.entry=this.passage=undefined;this.scout=0;this.checked=0;
      }else{
        let i=this.retreat.findIndex(p=>distance(p,pos)<=3);
        if(i>=0 && i<this.retreat.length){this.retreat.length=i;this.retreatSince=tick;}
        if(this.retreat.length && tick-this.retreatSince<=450)
          return {kind:'walk',point:this.retreat[this.retreat.length-1]};
        return {kind:'ascend'};
      }
    }
    if(this.phase==='surface'){
      if(this.entry && pos.y>=this.entry.y+7){
        this.phase='below';this.best=d;this.progress=tick;this.passage=undefined;
      }else{
        const radius=this.rejected.length && !this.scout?14:64;
        if(tick>=this.checked){
          this.checked=tick+24;
          this.passage=look(p=>Math.abs(p.x-goal.x)<=radius && this.rejected.every(q=>Math.abs(q.x-p.x)>7));
        }
        if(this.passage && this.passage.y>pos.y){
          this.entry??={...pos,x:this.passage.x};
          return {kind:'shaft',point:this.passage};
        }
        if(this.entry && !outside){
          this.phase='below';this.best=d;this.progress=tick;
        }else{
          // Look directly above the station after a failed branch, then
          // widen the sweep to both banks. An off-axis visible shaft is valid.
          const column=()=>goal.x+(this.scout%2?1:-1)*Math.ceil(this.scout/2)*15;
          if(Math.abs(pos.x-column())<=3){this.scout++;if(this.scout>12)this.scout=1;}
          return {kind:'surface',direction:Math.sign(column()-pos.x)||1};
        }
      }
    }
    if(d<this.best-3){this.best=d;this.progress=tick;}
    if(tick-this.progress<540)return;
    if(tick-this.progress<1250)return {kind:'survey'};
    this.retreat=history();this.retreatSince=tick;
    const mouth=this.entry??this.retreat[0];
    if(mouth){this.rejected.push({...mouth});if(this.rejected.length>12)this.rejected.shift();}
    this.phase='return';this.passage=undefined;
    return {kind:'ascend'};
  }
}
