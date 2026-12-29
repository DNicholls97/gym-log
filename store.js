/* Storage for the standalone Gym Log. It stands in for window.claude, so the app code is the same as the Claude version.
   Without storage set up, everything stays on this phone. With it, each record is one small file in a private GitHub repository. */
(()=>{
const KINDS=['sessions','exercises','prefs','photos','body','notes','plan'],okPath=p=>new RegExp('^('+KINDS.join('|')+')/[\\w.-]{1,120}$').test(p);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b),cp=v=>JSON.parse(JSON.stringify(v));
let docs={},cfg=null,subs=[],chain=Promise.resolve(),lastSync=0,bad='';
try{cfg=JSON.parse(localStorage.getItem('gymstore.cfg'))}catch{}
const saveCfg=()=>{try{cfg?localStorage.setItem('gymstore.cfg',JSON.stringify(cfg)):localStorage.removeItem('gymstore.cfg')}catch{}};

/* on the phone */
const idb=new Promise((res,rej)=>{const r=indexedDB.open('gymlog',1);r.onupgradeneeded=()=>r.result.createObjectStore('kv');r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)});
const kv=async(mode,f)=>{const d=await idb;return new Promise((res,rej)=>{const t=d.transaction('kv',mode),q=f(t.objectStore('kv'));t.oncomplete=()=>res(q.result);t.onerror=t.onabort=()=>rej(t.error)})};
const keep=()=>kv('readwrite',s=>s.put(docs,'docs'));
const loaded=kv('readonly',s=>s.get('docs')).then(d=>{docs=d||{}},()=>{});
const emit=(kinds=KINDS,cached=false)=>subs.forEach(s=>kinds.includes(s.k)&&s.cb({metadata:{fromCache:cached},docs:Object.keys(docs).filter(p=>p.startsWith(s.k+'/')).map(p=>({id:p.slice(s.k.length+1),data:()=>docs[p].v}))}));

/* on GitHub */
const err=(code,status)=>Object.assign(new Error(code),{code,status});
async function api(path,o={},c=cfg){const ac=new AbortController(),t=setTimeout(()=>ac.abort(),12000);let r;
  try{r=await fetch('https://api.github.com/repos/'+c.repo+path,{method:o.method||'GET',cache:'no-store',signal:ac.signal,headers:{Authorization:'Bearer '+c.token,Accept:o.raw?'application/vnd.github.raw+json':'application/vnd.github+json'},body:o.body?JSON.stringify(o.body):undefined});
    const d=r.status===204?null:await r.json().catch(()=>null);if(r.ok)return d;
    if(r.status===401&&c===cfg){bad='Your key has expired or was removed. Make a new one and paste it below.';open_()}
    throw err('unavailable',r.status)}
  catch(e){throw e.code==='unavailable'?e:err('unavailable',0)}finally{clearTimeout(t)}}
const url=p=>'/contents/data/'+p+'.json';
const b64=s=>{const b=new TextEncoder().encode(s);let o='';for(let i=0;i<b.length;i+=8192)o+=String.fromCharCode(...b.subarray(i,i+8192));return btoa(o)};
const unb64=s=>JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g,'')),c=>c.charCodeAt(0))));
const run=f=>{const p=chain.then(f);chain=p.catch(()=>{});return p};
/* the file as it is now, straight from GitHub; null when there is none */
const now=p=>api(url(p)+'?ref='+encodeURIComponent(cfg.branch)).then(d=>({sha:d.sha,v:unb64(d.content)}),e=>{if(e.status===404)return null;throw e});
async function write(p,v){
  const had=docs[p];if(v===null?!had&&!cfg:had&&(had.sha||!cfg)&&same(had.v,v))return;
  if(cfg){let sha=had?.sha;for(let n=0;;n++){
      try{if(v===null){if(!sha)sha=(await now(p))?.sha;if(sha)await api(url(p),{method:'DELETE',body:{message:'Remove '+p,sha,branch:cfg.branch}})}
        else{const d=await api(url(p),{method:'PUT',body:{message:'Save '+p,content:b64(JSON.stringify(v,null,1)),branch:cfg.branch,...(sha?{sha}:{})}});sha=d.content.sha}break}
      catch(e){if(n>1||![404,409,422].includes(e.status))throw e;const c=await now(p);if(!c&&v===null)break;sha=c?.sha}}
    if(v===null)delete docs[p];else docs[p]={v,sha,t:Date.now()}}
  else if(v===null)delete docs[p];else docs[p]={v};
  await keep()}
async function sync(){if(!cfg)return;
  const d=await api('/git/trees/'+encodeURIComponent(cfg.branch)+'?recursive=1').catch(e=>{if(e.status===409||e.status===404)return{tree:[]};throw e});
  if(d.truncated)return;
  const far={};for(const f of d.tree){const p=f.path.match(/^data\/(.+)\.json$/)?.[1];if(f.type==='blob'&&p&&okPath(p))far[p]=f.sha}
  const ch=new Set(),recent=p=>Date.now()-(docs[p]?.t||0)<60000,want=Object.keys(far).filter(p=>docs[p]?.sha!==far[p]&&!recent(p));
  /* all files arrive before any are used, so a dropped signal never leaves half a log */
  const got={};for(let i=0;i<want.length;i+=8)await Promise.all(want.slice(i,i+8).map(async p=>{got[p]=await api('/git/blobs/'+far[p],{raw:1})}));
  for(const p in got){docs[p]={v:got[p],sha:far[p]};ch.add(p.split('/')[0])}
  for(const p in docs)if(docs[p].sha&&!far[p]&&!recent(p)){delete docs[p];ch.add(p.split('/')[0])}
  if(ch.size)await keep();lastSync=Date.now();return[...ch]}
const refresh=async()=>{if(!cfg)return;try{const k=await run(sync);if(k?.length)emit(k)}catch{}};
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&Date.now()-lastSync>10000)refresh()});addEventListener('online',refresh);setInterval(()=>{if(!document.hidden)refresh()},120000);

/* the same calls the Claude version makes */
const db={get local(){return!cfg},
  doc:p=>({set:v=>run(()=>write(p,cp(v))),delete:()=>run(()=>write(p,null)),get:()=>run(async()=>{const c=cfg?await now(p):docs[p];return{exists:!!c,data:()=>c?.v}})}),
  collection:k=>({limit(){return this},onSnapshot(cb){const s={k,cb};subs.push(s);emit([k],!!cfg);if(cfg&&subs.length===KINDS.length)run(sync).then(()=>emit(),()=>{});return()=>{subs=subs.filter(x=>x!==s)}}})};
window.claude={use:async n=>{if(n!=='db')return null;await loaded;return db}};

/* backup file */
const every=()=>{const o={};for(const p in docs)o[p]=docs[p].v;let q={};try{q=JSON.parse(localStorage.getItem('gymlog.queue'))||{}}catch{}for(const p in q)q[p]===null?delete o[p]:o[p]=q[p];return o};
async function backup(){const d=new Date(),n='gym-log-backup-'+d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')+'.json',f=new File([JSON.stringify({app:'gymlog',v:1,docs:every()})],n,{type:'application/json'});
  if(navigator.canShare?.({files:[f]})){try{await navigator.share({files:[f]});return'Backup ready.'}catch(e){return e.name==='AbortError'?'':'That didn\'t work. Try again.'}}
  const a=document.createElement('a');a.href=URL.createObjectURL(f);a.download=n;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000);return'Backup saved to your downloads.'}
async function restore(f){let d;try{d=JSON.parse(await f.text())}catch{}const L=d?.app==='gymlog'&&d.docs&&Object.entries(d.docs).filter(([p,v])=>okPath(p)&&v&&typeof v==='object');
  if(!L?.length)return'That isn\'t a Gym Log backup.';let n=0;
  try{for(const[p,v]of L){await run(()=>write(p,cp(v)));n++}}catch{emit();return n+' of '+L.length+' loaded, then the connection dropped. Load the same file again to finish.'}
  emit();return L.length+' records loaded.'}

/* setup screen */
const home=matchMedia('(display-mode: standalone)').matches||navigator.standalone===true,ios=/iPhone|iPad/.test(navigator.userAgent);let box=null,skip=home||!ios;
const $=i=>document.getElementById(i),done=()=>{try{localStorage.setItem('gymstore.seen','1')}catch{}};
const shut=()=>{done();bad='';box?.remove();box=null;document.getElementById('app').inert=false};
function open_(m=bad){if(!box){box=document.createElement('div');box.id='gst';box.setAttribute('role','dialog');box.setAttribute('aria-modal','true');box.setAttribute('aria-label','Storage and backup');document.body.append(box);$('app').inert=true}
  const n=Object.keys(every()).filter(p=>p.startsWith('sessions/')).length;
  box.innerHTML=skip?`<div class="gin"><h1>${cfg||n?'Storage and backup':'Set up Gym Log'}</h1><p id="gmsg" class="gm" role="status"></p>
   ${cfg?`<section><h2>Backed up to your GitHub</h2><p>Workouts save to your private storage, and Claude can read them there. This phone keeps a copy, so the app opens without signal.</p></section>`:''}
   <section><h2>${cfg?'Change the key':'Connect your private storage'}</h2><p>${cfg?'Paste a new key if the old one has expired.':'Saves every workout off your phone, somewhere only you can open.'}</p>
   <form id="gf"><label>Storage name<input id="grepo" placeholder="your-name/gym-log-data" autocapitalize="none" autocorrect="off" spellcheck="false" autocomplete="off"></label><label>Key<input id="gkey" type="password" placeholder="github_pat_…" autocomplete="off"></label><button class="go" id="gcon">${cfg?'Save':'Connect'}</button></form></section>
   <section><h2>Backup file</h2><p>${n} workout${n===1?'':'s'} on this phone.${cfg?'':' Without storage connected, a lost phone means a lost log, so save a backup now and then.'}</p><div class="g2"><button id="gsave">Save backup</button><label class="gb">Load backup<input type="file" id="gfile" accept=".json,application/json"></label></div></section>
   <button id="gx">${cfg||n?'Close':'Use without storage for now'}</button></div>`
  :`<div class="gin"><h1>Add Gym Log to your Home Screen</h1><ol><li>Tap Share in Safari. It may be behind the ••• button.</li><li>Tap Add to Home Screen.</li><li>Keep Open as Web App on, then tap Add.</li><li>Open Gym Log from its new icon and set it up there.</li></ol><p>The app and Safari keep separate data, so don't log workouts here.</p><button id="gskip">Carry on in Safari anyway</button></div>`;
  const say=t=>{const e=$('gmsg');if(e)e.textContent=t||''};say(m);
  if(!skip){$('gskip').onclick=()=>{skip=true;open_()};return}
  if(cfg)$('grepo').value=cfg.repo;$('gx').onclick=shut;
  $('gsave').onclick=async()=>say(await backup());
  $('gfile').onchange=async e=>{const f=e.target.files[0];if(!f)return;say('Loading…');const t=await restore(f);if(box)open_(t)};
  $('gf').onsubmit=async e=>{e.preventDefault();const b=$('gcon'),c={repo:$('grepo').value.trim().replace(/^https:\/\/github\.com\//,'').replace(/(\.git)?\/?$/,''),token:$('gkey').value.trim()};
    if(!/^[\w.-]+\/[\w.-]+$/.test(c.repo))return say('The storage name looks like your-name/gym-log-data.');if(!c.token)return say('Paste your key first.');
    b.disabled=true;say('Checking…');
    try{const r=await api('',{},c);if(!r.private)throw err('public');if(r.permissions&&!r.permissions.push)throw err('readonly');c.branch=r.default_branch||'main';
      await run(async()=>{const old=cfg;if(old?.repo!==c.repo)for(const p in docs)delete docs[p].sha;cfg=c;
        try{const mine={};for(const p in docs)if(!docs[p].sha)mine[p]=docs[p].v;await sync();
          /* anything logged before connecting goes up too; where both have a record, the stored one stays */
          for(const p in mine)if(!docs[p]?.sha)await write(p,mine[p])}catch(x){cfg=old;throw x}});
      saveCfg();bad='';emit();shut()}
    catch(x){b.disabled=false;say(x.code==='public'?'That storage is public, so anyone could read your health data. Make it private first.':x.code==='readonly'||x.status===403?'That key can\'t save. Give it Contents: Read and write.':x.status===401?'GitHub didn\'t accept that key. Copy it again.':x.status===404?'Not found. Check the name, and that the key covers it.':'No connection. Try again when you have signal.')}}}
document.addEventListener('click',e=>{if(e.target.closest('[data-gst]'))open_()});
addEventListener('DOMContentLoaded',()=>loaded.then(()=>{let seen;try{seen=localStorage.getItem('gymstore.seen')}catch{}if(!cfg&&!seen||!skip)open_()}));
navigator.storage?.persist?.().catch(()=>{});
if('serviceWorker'in navigator&&location.protocol!=='file:')navigator.serviceWorker.register('sw.js').catch(()=>{});
})();
