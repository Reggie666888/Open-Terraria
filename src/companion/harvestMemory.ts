import type {Footing} from './navigation';

export interface HarvestSite extends Footing {item:string;quantity:number}
type Outcome=Footing & {ok:boolean};
type WorkSite=Footing & {progress:boolean;source:'mining-pickup'|'recovery-trial';quantity?:number};

/** World-local, in receipt order. Keys remain valid if a mod changes numeric IDs. */
export class HarvestMemory {
  readonly sites:HarvestSite[]=[];
  constructor(rows:unknown,private width:number,private height:number){
    if(!Array.isArray(rows))return;
    for(const row of rows.slice(-96))if(row && typeof row.item==='string' && row.item.length>0 && row.item.length<=256 &&
      this.valid(row,row.quantity))this.record(row.item,row,row.quantity);
  }
  private valid(p:Footing,n:number){
    return Number.isSafeInteger(n) && n>0 && Number.isSafeInteger(p.x) && Number.isSafeInteger(p.y) &&
      p.x>=0 && p.y>=0 && p.x<this.width && p.y<this.height;
  }
  recent(item:string){return this.sites.filter(p=>p.item===item);}
  record(item:string,p:Footing,n:number){
    if(!this.valid(p,n))return;
    const existing=this.sites.findIndex(s=>s.item===item && Math.abs(p.x-s.x)+Math.abs(p.y-s.y)<=8);
    const site=existing<0?{item,x:p.x,y:p.y,quantity:0}:this.sites.splice(existing,1)[0];
    site.quantity=Math.min(Number.MAX_SAFE_INTEGER,site.quantity+n);
    this.sites.push(site);
    if(this.recent(item).length>8)this.sites.splice(this.sites.findIndex(s=>s.item===item),1);
    if(this.sites.length>96)this.sites.shift();
  }
  observations(item:string,outcomes:readonly Outcome[]):WorkSite[] {
    const yields=this.recent(item).map(({x,y,quantity}):WorkSite=>({x,y,quantity,progress:true,source:'mining-pickup'}));
    const misses:WorkSite[]=[];
    for(const {x,y,ok} of [...outcomes].reverse()){
      if(ok || !this.valid({x,y},1) || misses.some(s=>Math.abs(s.x-x)+Math.abs(s.y-y)<=8))continue;
      misses.unshift({x,y,progress:false,source:'recovery-trial'});
      if(misses.length===6)break;
    }
    const takeYields=Math.min(yields.length,Math.max(3,6-misses.length));
    return [...yields.slice(yields.length-takeYields),...misses.slice(Math.max(0,misses.length-(6-takeYields)))];
  }
}
