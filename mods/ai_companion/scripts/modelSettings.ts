interface Profile {
  id:string;
  name:string;
  baseUrl:string;
  models:string[];
  availableModels?:string[];
  source:'saved'|'inherited';
}
interface Settings {
  profiles:Profile[];
  selection:{mode:'auto'|'manual';profileId?:string;model?:string};
}

async function request<T>(payload:object,signal?:AbortSignal):Promise<T> {
  const response=await fetch('/api/companion/models',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify(payload),cache:'no-store',signal});
  const result=await response.json().catch(()=>null);
  if(!response.ok || !result)throw Error(result?.error || '无法连接本地模型服务');
  return result as T;
}

export function createModelSettings(){
  const host=document.createElement('div');
  host.dataset.swUi='';
  host.id='sw-companion-models';
  const root=host.attachShadow({mode:'open'});
  root.innerHTML=`<style>
    :host{color-scheme:dark;font:14px/1.55 system-ui,sans-serif;color:#edf0f5}
    *,*::before,*::after{box-sizing:border-box}
    [hidden]{display:none!important}
    button,input,select,textarea{font:inherit;color:inherit}
    button,select{cursor:pointer}
    button{border:1px solid #506275;border-radius:6px;background:#283646;padding:6px 12px}
    button:hover{background:#344658}
    button:focus-visible,input:focus-visible,textarea:focus-visible,select:focus-visible{outline:2px solid #b6dfa6;outline-offset:2px}
    button:disabled{opacity:.5;cursor:default}
    .launcher{position:fixed;z-index:510;right:16px;top:14px;background:#1b2839ee;color:#e7edf3;box-shadow:0 2px 8px #0003}
    dialog{width:min(484px,calc(100vw - 26px));max-height:calc(100dvh - 34px);padding:0;background:#192432;color:#edf0f5;
      border:1px solid #64768a;border-radius:12px;box-shadow:0 18px 60px #07101e90;overflow:auto}
    dialog::backdrop{background:#060b16a8}
    header,section,footer{padding:16px 20px}
    header,.row,footer{display:flex;align-items:center;justify-content:space-between;gap:10px}
    header,section{border-bottom:1px solid #354353}
    h2,h3,p{margin:0} h2{font-size:20px;font-weight:650} h3{font-size:14px;font-weight:650}
    .close{font-size:21px;line-height:1;padding:5px 9px;border-color:transparent;background:transparent}
    .switch{display:flex;gap:2px;padding:3px;background:#111b28;border-radius:7px}
    .switch button{padding:4px 11px;font-size:13px;border:0;background:transparent;color:#aebcca}
    .switch button[aria-pressed=true]{background:#395241;color:#dff4da}
    .hint,small,.empty{font-size:12px;color:#b2bfcd}.hint{margin-top:8px}
    select,input,textarea{display:block;width:100%;min-width:0;background:#111c29;border:1px solid #526375;border-radius:5px;padding:7px 9px}
    select{margin-top:10px}.list{margin-top:10px}.item{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 0}
    .item+.item{border-top:1px solid #324252}.item div{min-width:0;overflow-wrap:anywhere}.item strong,.item small{display:block}
    .item strong{font-weight:600}.remove{border:0;background:transparent;color:#edb6aa;padding:5px 8px}
    label{display:block;font-size:13px;color:#cbd5e1}label input,label textarea{margin-top:3px;color:#f3f5f8}textarea{resize:vertical;min-height:54px}
    form{display:grid;gap:10px;margin-top:14px;padding-top:14px;border-top:1px solid #354353}
    .actions{display:flex;justify-content:flex-end;gap:6px}.primary{color:#e1f5df;background:#364f3f;border-color:#59745c}
    .discover{font-size:12px;padding:2px 7px}.catalog{display:flex;flex-wrap:wrap;gap:4px;max-height:96px;overflow:auto}
    .catalog button{font-size:12px;overflow-wrap:anywhere;padding:2px 6px}.catalog button[aria-pressed=true]{background:#395241}
    footer{align-items:center;min-height:54px;gap:12px}footer p{font-size:12px;color:#b9d5b0;overflow-wrap:anywhere}
    footer p[data-error=true]{color:#f3b3a6}footer button{flex-shrink:0;font-size:13px}
  </style>
  <button type="button" class="launcher">模型设置</button>
  <dialog aria-labelledby="model-title"><header><h2 id="model-title">模型设置</h2><button type="button" class="close" aria-label="关闭模型设置">×</button></header>
  <section><div class="row"><h3>模型选择</h3><div class="switch" role="group" aria-label="模型选择模式">
  <button type="button" data-mode="auto">自动</button><button type="button" data-mode="manual">手动</button></div></div>
  <p class="hint" data-policy></p><select aria-label="手动选择模型" data-choice hidden></select>
  <div class="row" style="margin-top:8px"><small data-catalog-status aria-live="polite"></small><button type="button" class="discover-existing" data-refresh>刷新模型列表</button></div></section>
  <section><div class="row"><h3>API Key</h3><button type="button" data-add>添加 API Key</button></div><div class="list"></div><button type="button" data-retry-config hidden>重新读取配置</button>
  <form hidden><label>名称（选填）<input name="name" maxlength="80" placeholder="例如：我的 OpenAI"></label>
  <label>接口地址<input name="baseUrl" type="url" required value="https://api.openai.com/v1" spellcheck="false"></label>
  <label>API Key<input name="apiKey" type="password" required autocomplete="off" spellcheck="false"></label>
  <div class="row"><label for="model-ids">模型 ID</label><button type="button" class="discover">获取模型列表</button></div>
  <textarea name="models" id="model-ids" rows="2" placeholder="输入模型 ID，多个用逗号分隔"></textarea><div class="catalog" hidden></div>
  <div class="actions"><button type="button" data-cancel>取消</button><button type="submit" class="primary">保存</button></div></form></section>
  <footer><p role="status" aria-live="polite"></p><button type="button" data-test>测试连接</button></footer></dialog>`;
  document.body.append(host);
  const get=<T extends HTMLElement>(s:string)=>root.querySelector<T>(s)!;
  const launcher=get<HTMLButtonElement>('.launcher'),dialog=get<HTMLDialogElement>('dialog'),form=get<HTMLFormElement>('form');
  const list=get('.list'),catalog=get('.catalog'),choice=get<HTMLSelectElement>('[data-choice]'),status=get('[role=status]');
  const add=get<HTMLButtonElement>('[data-add]'),test=get<HTMLButtonElement>('[data-test]');
  const name=get<HTMLInputElement>('[name=name]'),url=get<HTMLInputElement>('[name=baseUrl]'),key=get<HTMLInputElement>('[name=apiKey]');
  const models=get<HTMLTextAreaElement>('[name=models]');
  let state:Settings|undefined, busy=false, epoch=0,confirmDelete='';
  let configFailed=false;
  const retryConfig=get<HTMLButtonElement>('[data-retry-config]');
  let loadingCatalog=false;
  let catalogQueued=false;
  const refresh=get<HTMLButtonElement>('[data-refresh]'),catalogStatus=get('[data-catalog-status]');
  let probe:AbortController|undefined;

  function note(message='',error=false){status.textContent=message;status.dataset.error=String(error);}
  function resetForm(){form.reset();form.hidden=true;catalog.replaceChildren();catalog.hidden=true;}
  function selectedIds(){return [...new Set(models.value.split(/[\s,，;；]+/).map(s=>s.trim()).filter(Boolean))];}
  function render(){
    const entries=state?.profiles??[],manual=state?.selection.mode==='manual';
    for(const button of root.querySelectorAll<HTMLButtonElement>('[data-mode]')){
      const on=button.dataset.mode===(manual?'manual':'auto');
      button.setAttribute('aria-pressed',String(on));button.disabled=busy || !state || (!entries.length && !on);
    }
    choice.replaceChildren();
    for(const p of entries)for(const model of p.availableModels??p.models){
      const option=new Option(p.name+' · '+model,JSON.stringify([p.id,model]));
      option.selected=p.id===state?.selection.profileId && state?.selection.model===model;choice.add(option);
    }
    choice.hidden=!manual;choice.disabled=busy;
    get('[data-policy]').textContent=manual?'选择支持聊天补全的模型，队友将使用所选模型。':'队友优先使用可用模型，连接失败时尝试其他已配置模型。';
    list.replaceChildren();
    if(!entries.length){
      const line=document.createElement('p');line.className='empty';
      line.textContent=state?'还没有配置 API Key。':configFailed?'配置读取失败。':'正在读取配置…';
      list.append(line);
    }
    retryConfig.hidden=!configFailed || !!state;
    retryConfig.disabled=busy;
    for(const p of entries){
      const row=document.createElement('div'),detail=document.createElement('div'),title=document.createElement('strong'),sub=document.createElement('small');
      const remove=document.createElement('button');row.className='item';title.textContent=p.name;
      const count=p.availableModels?.length??0;
      sub.textContent=count>1?'可选模型 '+count+' 个':p.models.join('、');detail.append(title,sub);remove.type='button';remove.className='remove';
      remove.textContent=confirmDelete===p.id?'确认删除':'删除';remove.setAttribute('aria-label',remove.textContent+' '+p.name);remove.disabled=busy;
      remove.onclick=()=>{if(confirmDelete!==p.id){confirmDelete=p.id;render();return;}void mutate({action:'remove',id:p.id},'已移除 '+p.name);};
      row.append(detail,remove);list.append(row);
    }
    add.disabled=busy;test.disabled=busy || !entries.length;refresh.disabled=busy || loadingCatalog || !entries.length;
    for(const field of form.querySelectorAll<HTMLInputElement|HTMLButtonElement>('button,input,textarea'))field.disabled=busy;
  }
  async function run(work:(current:()=>boolean)=>Promise<void>){
    if(busy)return;
    const ticket=epoch;const current=()=>ticket===epoch;
    busy=true;render();note();
    try{await work(current);}
    catch(e){if(current())note(e instanceof Error?e.message:'无法连接本地模型服务',true);}
    finally{if(current()){busy=false;render();}}
  }
  async function mutate(payload:Record<string,unknown>,message:string){
    await run(async current=>{
      const result=await request<Settings>(payload);
      if(current()){state=result;confirmDelete='';resetForm();note(message);if(payload.action==='add')void loadCatalog(false);}
    });
  }
  async function loadCatalog(force:boolean){
    if(!state?.profiles.length)return;
    if(loadingCatalog){
      // An added key may not be part of the request already in flight.
      catalogQueued=true;
      return;
    }
    const ticket=epoch;
    loadingCatalog=true;refresh.disabled=true;catalogStatus.textContent='正在获取模型列表…';
    try{
      const result=await request<Settings & {warnings:string[]}>({action:'catalog',refresh:force});
      if(ticket!==epoch || !state)return;
      for(const p of state.profiles){
        const available=result.profiles.find(row=>row.id===p.id)?.availableModels;
        if(available)p.availableModels=available;
      }
      catalogStatus.textContent=result.warnings?.join(' ')||'';
    }catch(e){
      if(ticket===epoch)catalogStatus.textContent=e instanceof Error?e.message:'获取模型列表失败';
    }finally{
      if(ticket===epoch){
        loadingCatalog=false;
        render();
        if(catalogQueued){
          catalogQueued=false;
          void loadCatalog(false);
        }
      }
    }
  }
  refresh.onclick=()=>void loadCatalog(true);
  function readConfig(){
    configFailed=false;
    void run(async current=>{
      const timeout=AbortSignal.timeout(15000);
      try {
        const result=await request<Settings>({action:'list'},timeout);
        if(current()){state=result;void loadCatalog(false);}
      } catch(e) {
        if(current())configFailed=true;
        throw timeout.aborted?Error('读取配置超时，请重试。'):e;
      }
    });
  }
  retryConfig.onclick=readConfig;
  function open(){
    if(dialog.open)return;
    dialog.showModal();confirmDelete='';state=undefined;catalogStatus.textContent='';
    readConfig();
  }
  launcher.onclick=open;get('.close').onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>{epoch++;busy=false;loadingCatalog=false;catalogQueued=false;probe?.abort();probe=undefined;resetForm();note();});
  for(const event of ['keydown','keyup','pointerdown','pointerup','mousedown','mouseup','wheel','click']){
    host.addEventListener(event,e=>e.stopPropagation());
  }
  add.onclick=()=>{confirmDelete='';form.hidden=false;name.focus();};
  get('[data-cancel]').onclick=()=>{resetForm();note();};
  get('[data-mode=auto]').onclick=()=>void mutate({action:'select',mode:'auto'},'已启用自动选择');
  function manual(){
    if(!choice.value)return;
    const [profileId,model]=JSON.parse(choice.value);
    void mutate({action:'select',mode:'manual',profileId,model},'已选用 '+model);
  }
  get('[data-mode=manual]').onclick=manual;choice.onchange=manual;
  get('.discover').onclick=()=>{
    if(!url.reportValidity() || !key.reportValidity())return;
    void run(async current=>{
      note('正在获取模型列表…');
      const data=await request<{models:string[]}>({action:'discover',baseUrl:url.value.trim(),apiKey:key.value.trim()});
      if(!current())return;
      catalog.replaceChildren();catalog.hidden=false;
      for(const id of data.models){
        const button=document.createElement('button');button.type='button';button.textContent=id;
        button.setAttribute('aria-pressed',String(selectedIds().includes(id)));
        button.onclick=()=>{const ids=new Set(selectedIds());if(ids.has(id))ids.delete(id);else ids.add(id);models.value=[...ids].join(', ');button.setAttribute('aria-pressed',String(ids.has(id)));};
        catalog.append(button);
      }
      note(data.models.length?'点选要使用的聊天模型。':'没有返回模型，请手动输入模型 ID。');
    });
  };
  form.onsubmit=e=>{
    e.preventDefault();const ids=selectedIds();
    if(!ids.length){note('请输入模型 ID，或从列表中选择。',true);models.focus();return;}
    void mutate({action:'add',name:name.value.trim(),baseUrl:url.value.trim(),models:ids,apiKey:key.value.trim()},'API Key 已保存');
  };
  test.onclick=()=>void run(async current=>{
    probe=new AbortController();note('正在测试连接…');
    const res=await fetch('/api/companion/plan',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({mode:'test'}),signal:probe.signal});
    const result=await res.json();
    if(!res.ok){
      const advice:Record<string,string>={'401':'，请检查 API Key。','403':'，请检查模型访问权限。','404':'，请检查接口地址和模型 ID。','429':'，请检查额度或稍后再试。','503':'，模型服务暂不可用。'};
      const error=result.error || '连接测试失败';
      throw Error(error+(advice[/HTTP (\d{3})/.exec(error)?.[1]??'']??''));
    }
    if(current())note('已连通 '+result.model+' · '+(result.elapsedMs/1000).toFixed(1)+' 秒');
  });
  return {
    open,
    setInWorld(inWorld:boolean){launcher.hidden=inWorld;if(dialog.open)dialog.close();},
    dispose(){
      epoch++;
      probe?.abort();
      if(dialog.open)dialog.close();
      resetForm();
      host.remove();
    },
  };
}
