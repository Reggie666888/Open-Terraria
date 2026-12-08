export type TraceLane='decision'|'local'|'model';
export interface CompanionTraceEntry {
  readonly id:number; readonly lane:TraceLane; readonly from:string; readonly to:string;
  readonly title:string; readonly payload:string; readonly requestId?:string; readonly at:number;
}

const sensitive=/authorization|cookie|credential|password|passwd|secret|private.?key|api.?key|(?:access.?|refresh.?|session.?|auth.?)token|^token$|密钥|口令/i;
function clean(text:string,limit:number) {
  const safe=text.replace(/\bsk-[\w-]+/gi,'[已隐藏]')
    .replace(/\bBearer\s+[^\s"',;]+/gi,'Bearer [已隐藏]')
    .replace(/(["']?(?:authorization|api[_-]?key|access[_-]?token|refresh[_-]?token|secret|password|密钥)["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;&}]+)/gi,'$1[已隐藏]')
;
  return safe.length>limit ? safe.slice(0,limit)+' …（已截断）' : safe;
}
function safePayload(input:unknown,network:boolean):string {
  const seen=new WeakSet<object>();
  let remaining=network?1500:300;
  function visit(value:unknown,level:number):unknown {
    if (--remaining<0 || level>7) return '…';
    if (typeof value==='string') return clean(value,network?24000:3000);
    if (value==null || typeof value==='number' || typeof value==='boolean') return value ?? null;
    if (typeof value!=='object') return typeof value==='bigint'?String(value):undefined;
    if (seen.has(value)) return '[重复引用]';
    seen.add(value);
    const array=Array.isArray(value);
    const out:Record<string,unknown>=Object.create(null);
    for (const k of Object.keys(value).slice(0,48)) {
      if(remaining<=0) break;
      const d=Object.getOwnPropertyDescriptor(value,k);
      if (d && 'value' in d) out[clean(k,100)]=sensitive.test(k)?'[已隐藏]':visit(d.value,level+1);
    }
    return array?Object.values(out):out;
  }
  try {
    const result=JSON.stringify(visit(input,0) ?? null,null,2);
    return result.length<=(network?48000:12000)?result:JSON.stringify({摘要:result.slice(0,network?47000:11000)+'…（已截断）'},null,2);
  } catch {return '"无法读取此记录"';}
}

/** One bounded in-memory log per world actor. Never place it in a save file. */
export class CompanionTrace {
  private rows:CompanionTraceEntry[]=[];
  private sequence=0;
  private snapshot?:readonly CompanionTraceEntry[];
  get revision() {return this.sequence;}
  get entries():readonly CompanionTraceEntry[] {return this.snapshot??=Object.freeze(this.rows.slice());}
  write(lane:TraceLane,from:string,to:string,title:string,payload:unknown,requestId?:string,at=Date.now()) {
    const event={lane,from:clean(from,100),to:clean(to,100),title:clean(title,300),
      payload:safePayload(payload,lane==='model'),...(requestId?{requestId:clean(requestId,120)}:{})};
    const last=this.rows[this.rows.length-1];
    if(last && last.lane===lane && last.from===event.from && last.to===event.to &&
      last.title===event.title && last.payload===event.payload && last.requestId===event.requestId) return;
    if(this.rows.length>=240) this.rows.shift();
    this.snapshot=undefined;
    this.rows.push(Object.freeze({...event,id:++this.sequence,at:Number.isFinite(at)?at:Date.now()}));
  }
}
