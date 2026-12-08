import type { CompanionActor } from '../companion/CompanionActor';

export interface CompanionQueueView {
  origin:string;
  waiting:boolean;
  remaining:string[];
  deadline?:string;
  lastResult?:string;
}

export interface InspectorSubject {
  id:string;
  name:string;
  actor:CompanionActor;
  queue:()=>CompanionQueueView;
}

type View='decision'|'tasks'|'traffic';
const names:Record<View,string>={decision:'决策依据',tasks:'待执行任务',traffic:'数据传输'};
type TraceRow = CompanionActor['trace']['entries'][number];
const time=new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false});

function element<K extends keyof HTMLElementTagNameMap>(tag:K,cls?:string,content?:string) {
  const node=document.createElement(tag);
  if(cls) node.className=cls;
  if(content!==undefined) node.textContent=content;
  return node;
}

const styles=`
:host{font:13px/1.55 system-ui,sans-serif;color:#f0f2e9;color-scheme:dark}
*{box-sizing:border-box}[hidden]{display:none!important}
.window{position:fixed;display:flex;flex-direction:column;width:min(350px,calc(100vw - 16px));max-height:min(63dvh,560px);min-width:0;
border:1px solid #637988;border-top:3px solid var(--accent);border-radius:8px;background:#15212bf9;
box-shadow:0 6px 24px #0007;overflow:hidden;pointer-events:auto}
.window:focus-within{border-color:var(--accent)}.window[data-view=decision]{--accent:#83c99f}
.window[data-view=tasks]{--accent:#edc781}.window[data-view=traffic]{--accent:#87b9dc;width:min(385px,calc(100vw - 16px))}
header{display:flex;align-items:center;justify-content:space-between;padding:6px 8px 6px 13px;background:#263542;
border-bottom:1px solid #3b505c;cursor:grab;touch-action:none;user-select:none}
header:active{cursor:grabbing}h2,h3,p{margin:0}h2{font-size:15px;letter-spacing:.04em}h3{font-size:12px;color:var(--accent);margin:12px 0 5px}
.subject{display:flex;align-items:center;gap:10px;padding:7px 12px;border-bottom:1px solid #354752;font-size:12px;color:#b7c9d1}.subject select{min-width:0;flex:1;padding:3px 6px;color:#f0f2e9}
button,select{font:inherit;color:inherit;background:#293a46;border:1px solid #58707d;border-radius:4px;cursor:pointer}
button:focus-visible,summary:focus-visible,select:focus-visible{outline:2px solid var(--accent);outline-offset:1px}
.close{width:30px;height:28px;font-size:19px;line-height:20px}.body{overflow:auto;overscroll-behavior:contain;padding:0 12px 12px}
dl{margin:9px 0 4px}dl>div{display:grid;grid-template-columns:5em minmax(0,1fr);gap:8px;padding:3px 0}
dt{color:#a6b8bd}dd{margin:0;overflow-wrap:anywhere}.empty{color:#acbabc;font-size:12px}.items{margin:4px 0;padding-left:1.65em}
.items li{margin:4px 0}.events{display:flex;flex-direction:column;gap:5px}
details{border-left:2px solid #537377;padding:3px 7px;background:#1d2c36;border-radius:2px}
details[data-lane=model]{border-color:#84b7d5}summary{cursor:pointer;list-style:none;overflow-wrap:anywhere}
summary::before{content:'› ';color:var(--accent)}details[open]>summary::before{content:'⌄ '}
.meta{display:block;color:#acbfc7;font:11px/1.4 ui-monospace,monospace;margin:2px 0 1px}
pre{margin:6px 0 2px;max-height:250px;overflow:auto;background:#101a22;padding:8px;border-radius:3px;white-space:pre-wrap;overflow-wrap:anywhere;
user-select:text;font:11.5px/1.5 ui-monospace,monospace;color:#e1eae6}
.filters{display:flex;align-items:center;gap:8px;justify-content:space-between;margin:10px 0}.filters select{padding:4px}.count{font-variant-numeric:tabular-nums;color:#b7c9d1}
@media(max-width:650px){.window{max-height:55dvh}}
`;

/** Nonmodal HUD. All labels and payloads derive from the current world's actor or its actual model transport. */
export class CompanionInspector {
  private readonly surface=element('div');
  private readonly panes=new Map<View,HTMLElement>();
  private readonly buttons=new Map<View,HTMLButtonElement>();
  private readonly bodies=new Map<View,HTMLElement>();
  private readonly lists=new Map<View,HTMLElement>();
  private readonly displayed=new Map<View,Map<number,HTMLDetailsElement>>();
  private readonly revisions=new Map<View,string>();
  private readonly positions=new Set<View>();
  private decisionRevision=-1;
  private subjects=new Map<string,InspectorSubject>();
  private chatId='';
  private selectors=new Map<View,HTMLSelectElement>();
  private renderedSubject=new Map<View,string>();
  private filter:'all'|'local'|'model'='all';
  private counter=element('span','count');
  private top=2;
  private readonly resize=()=>{for (const p of this.panes.values()) if(!p.hidden) this.place(p,p.offsetLeft,p.offsetTop);};

  constructor(root:ShadowRoot) {
    root.append(this.surface);
    const shadow=this.surface.attachShadow({mode:'open'});
    const css=element('style');css.textContent=styles;shadow.append(css);
    const dock=root.querySelector('.dock')!;
    for(const view of ['decision','tasks','traffic'] as const) {
      const button=element('button',undefined,names[view]);
      button.type='button';button.dataset.inspector=view;button.setAttribute('aria-expanded','false');
      button.addEventListener('click',()=>this.toggle(view));dock.append(button);this.buttons.set(view,button);
      const pane=element('section','window');pane.hidden=true;pane.dataset.view=view;pane.tabIndex=-1;
      pane.setAttribute('role','dialog');pane.setAttribute('aria-label',names[view]);shadow.append(pane);
      const header=element('header'), close=element('button','close','×');
      close.type='button';close.setAttribute('aria-label','关闭'+names[view]);
      close.onclick=()=>this.toggle(view,false);
      header.append(element('h2',undefined,names[view]),close);pane.append(header);
      const label=element('label','subject','观察对象');
      const selector=element('select');
      selector.dataset.subject=view;
      selector.setAttribute('aria-label',names[view]+'观察对象');
      selector.onchange=()=>this.refresh();
      label.append(selector);pane.append(label);this.selectors.set(view,selector);
      const body=element('div','body');pane.append(body);this.panes.set(view,pane);
      const info=element('div');this.bodies.set(view,info);body.append(info);
      if(view==='traffic') {
        const filters=element('div','filters'), select=element('select');
        select.setAttribute('aria-label','数据通道');
        for(const [value,label] of [['all','全部传输'],['local','队友 ↔ 本地引擎'],['model','本地引擎 ↔ 大模型']])
          select.add(new Option(label,value));
        select.onchange=()=>{this.filter=select.value as typeof this.filter;this.refresh();};
        filters.append(select,this.counter);info.append(filters);
      }
      if(view!=='tasks') {
        if(view==='decision') body.append(element('h3',undefined,'决策记录'));
        const list=element('div','events');body.append(list);this.lists.set(view,list);this.displayed.set(view,new Map());
      }
      pane.addEventListener('pointerdown',()=>{pane.style.zIndex=String(++this.top);});
      pane.addEventListener('keydown',e=>{
        if((e.target as HTMLElement).closest('select,summary,button,pre') || e.key==='Escape') e.stopPropagation();
        if(e.key==='Escape'){e.preventDefault();this.toggle(view,false);}
      });
      for(const evt of ['wheel','pointerdown','pointerup','mousedown','mouseup','click','contextmenu']) {
        pane.addEventListener(evt,e=>e.stopPropagation());
      }
      let drag:{x:number;y:number}|undefined;
      header.onpointerdown=e=>{
        if(e.button!==0 || (e.target as HTMLElement).closest('button')) return;
        drag={x:e.clientX-pane.offsetLeft,y:e.clientY-pane.offsetTop};
        header.setPointerCapture(e.pointerId);e.preventDefault();pane.focus({preventScroll:true});
      };
      header.onpointermove=e=>{if(drag) this.place(pane,e.clientX-drag.x,e.clientY-drag.y);};
      header.onlostpointercapture=()=>{drag=undefined;};
      header.onpointerup=e=>{if(header.hasPointerCapture(e.pointerId)) header.releasePointerCapture(e.pointerId);};
    }
    window.addEventListener('resize',this.resize);
  }

  setSubjects(subjects:readonly InspectorSubject[],chatId:string) {
    this.subjects=new Map(subjects.map(subject=>[subject.id,subject]));
    this.chatId=chatId;
    const name=this.subjects.get(chatId)?.name??'';
    for(const selector of this.selectors.values()) {
      const prior=selector.value;
      selector.replaceChildren(new Option('随对话 · '+name,''),...subjects.map(s=>new Option(s.name,s.id)));
      selector.value=this.subjects.has(prior)?prior:'';
    }
    this.refresh();
  }

  private subject(view:View) {
    const id=this.selectors.get(view)!.value || this.chatId;
    if(this.renderedSubject.get(view)!==id) {
      // Trace IDs start at 1 for each actor. Never reuse an expanded payload across actors.
      this.renderedSubject.set(view,id);
      this.revisions.delete(view);
      this.displayed.get(view)?.clear();
      this.lists.get(view)?.replaceChildren();
      const body=this.bodies.get(view)!.parentElement;
      if(body) body.scrollTop=0;
      if(view==='decision') this.decisionRevision=-1;
    }
    return this.subjects.get(id);
  }

  private place(p:HTMLElement,x:number,y:number) {
    p.style.left=Math.max(6,Math.min(x,innerWidth-p.offsetWidth-6))+'px';
    p.style.top=Math.max(6,Math.min(y,innerHeight-p.offsetHeight-6))+'px';
  }
  private toggle(view:View,show?:boolean) {
    const pane=this.panes.get(view)!,button=this.buttons.get(view)!;
    const open=show ?? pane.hidden;
    pane.hidden=!open;button.setAttribute('aria-expanded',String(open));
    if(!open){button.focus({preventScroll:true});return;}
    this.refresh();
    if(!this.positions.has(view)) {
      const i=['decision','tasks','traffic'].indexOf(view), cols=Math.max(1,Math.floor((innerWidth-16)/364));
      this.place(pane,12+(i%cols)*364,76+Math.floor(i/cols)*48);
      this.positions.add(view);
    } else this.place(pane,pane.offsetLeft,pane.offsetTop);
    pane.style.zIndex=String(++this.top);pane.focus({preventScroll:true});
  }
  private facts(pairs:Array<[string,string|undefined]>) {
    const dl=element('dl');
    for(const [key,val] of pairs) if(val) {
      const row=element('div');row.append(element('dt',undefined,key),element('dd',undefined,val));dl.append(row);
    }
    return dl;
  }
  private section(title:string,values:string[],empty:string) {
    const box=element('div');box.append(element('h3',undefined,title));
    if(!values.length){box.append(element('p','empty',empty));return box;}
    const list=element('ol','items');for(const val of values) list.append(element('li',undefined,val));box.append(list);
    return box;
  }
  private events(view:'decision'|'traffic',rows:readonly TraceRow[]) {
    const list=this.lists.get(view)!, displayed=this.displayed.get(view)!;
    const keep=new Set(rows.map(r=>r.id));
    for(const [id,node] of displayed) if(!keep.has(id)){node.remove();displayed.delete(id);}
    if(!rows.length) {
      if(!list.querySelector('p')) list.append(element('p','empty',view==='traffic'?'这个通道在本次世界会话中还没有传输。':'等待队友作出下一次决策。'));
      return;
    }
    list.querySelector('p')?.remove();
    let newer:ChildNode|null=null;
    for(let i=rows.length-1;i>=0;i--) {
      const r=rows[i];
      let node=displayed.get(r.id);
      if(!node) {
        const entry=element('details'), title=element('summary',undefined,r.title);
        const stamp=time.format(r.at)+ '　'+r.from+' → '+r.to+(r.requestId?'　'+r.requestId:'');
        title.append(element('span','meta',stamp));entry.dataset.lane=r.lane;entry.append(title);
        entry.addEventListener('toggle',()=>{if(entry.open && !entry.querySelector('pre')) entry.append(element('pre',undefined,r.payload));});
        displayed.set(r.id,entry);node=entry;
      }
      if(!node.parentNode || node.previousSibling!==newer) list.insertBefore(node,newer?newer.nextSibling:list.firstChild);
      newer=node;
    }
  }
  refresh() {
    const decision=this.panes.get('decision')!.hidden?undefined:this.subject('decision');
    if(decision) {
      const {actor}=decision, state=actor.inspection(), q=decision.queue(), trace=actor.trace;
      const advice=actor.recovery.intervention;
      const detail:Array<[string,string|undefined]>=[['目标',state.goal],['来源',q.origin],['当前动作',state.status],
        ['依据',advice?.reason??state.reason],['解困行动',advice && advice.source+' · '+advice.action]];
      const history=actor.recovery.history.slice(-4).reverse().map(r=>(r.ok?'已验证':'未奏效')+' · '+r.description+'。'+r.evidence);
      const key=JSON.stringify([detail,history]);
      if(this.revisions.get('decision')!==key){
        this.revisions.set('decision',key);const body=this.bodies.get('decision')!;
        body.replaceChildren(this.facts(detail));
        if(history.length)body.append(this.section('解困经验',history,''));
      }
      if(this.decisionRevision!==trace.revision) {
        this.decisionRevision=trace.revision;
        this.events('decision',trace.entries.filter(e=>e.lane==='decision').slice(-35));
      }
    }
    const tasks=this.panes.get('tasks')!.hidden?undefined:this.subject('tasks');
    if(tasks) {
      const {actor}=tasks, state=actor.inspection(), q=tasks.queue();
      const key=JSON.stringify([state,q,actor.recovery.waiting]);
      if(this.revisions.get('tasks')!==key){
        this.revisions.set('tasks',key);
        const detail:Array<[string,string|undefined]>=[['目标',state.goal],['当前动作',state.status],
          ['规划步骤',state.currentStep],['模型',actor.recovery.waiting?'遇阻，等待模型建议':q.waiting?'等待回复':undefined],['返程条件',q.deadline],
          ['上次结果',q.lastResult]];
        this.bodies.get('tasks')!.replaceChildren(this.facts(detail),
          this.section('当前目标的待办',state.requirements,'当前目标没有列出的前置条件。'),
          this.section('后续指令',q.remaining,'当前指令之后没有排队的指令。'));
      }
    }
    const traffic=this.panes.get('traffic')!.hidden?undefined:this.subject('traffic');
    if(traffic) {
      const trace=traffic.actor.trace;
      const key=trace.revision+'|'+this.filter;
      if(this.revisions.get('traffic')===key) return;
      this.revisions.set('traffic',key);
      const rows=trace.entries.filter(e=>e.lane!=='decision' && (this.filter==='all' || e.lane===this.filter));
      this.counter.textContent=rows.length+' 条';
      this.events('traffic',rows);
    }
  }
  dispose() {
    window.removeEventListener('resize',this.resize);this.surface.remove();
    for(const b of this.buttons.values()) b.remove();
    this.displayed.clear();
  }
}
