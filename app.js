
{
const $=s=>document.querySelector(s);
const DEF_PAL=[{k:'y',c:'#f3e35a',n:'theory'},{k:'g',c:'#8fe3b8',n:'finding'},{k:'b',c:'#8fc3ff',n:'method'},{k:'p',c:'#ff8fb8',n:'quote'},{k:'o',c:'#ffb36b',n:'question'}];
const pal=()=>{const s=(Store.settings||{}).colors||[];return DEF_PAL.map((d,i)=>({k:d.k,c:(s[i]&&s[i].c)||d.c,n:(s[i]&&s[i].n!=null)?s[i].n:d.n}))};
const col=k=>(pal().find(p=>p.k===k)||pal()[0]).c;
const cname=k=>(pal().find(p=>p.k===k)||{}).n||'';
const WIDTHS=[680,860,1100,1400];
let S={mode:'page',font:'serif',size:18,lh:'1.7',theme:'dark'};
try{Object.assign(S,JSON.parse(localStorage.getItem('jjread:s')||'{}'))}catch(e){}
let docs=[],hls=[],cur=null,pending=null,color='y',onlyNotes=false,catF=null,picked=new Set(),editing=null,token=0,routed=false,cached=new Set();

const el=(t,c,x)=>{const e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e};
const gid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,7);
const rd=n=>Math.round(n*1e4)/1e4;
const status=t=>{$('#status').textContent=t};
const ago=t=>{const d=(Date.now()-t)/864e5;return d<1?'today':d<2?'yesterday':Math.floor(d)+' days ago'};

if(window.pdfjsLib)pdfjsLib.GlobalWorkerOptions.workerSrc='vendor/pdf.worker.min.js';
else status('could not load the pdf engine — reload');

/* ---------- storage ---------- */
async function init(){
  Store.onStatus(status);
  let hk='';
  Store.subscribe(async()=>{docs=Store.docs;hls=Store.hls;cached=await Store.cachedIds();
    const k=hls.map(h=>h.id+':'+h.updated).join()+'|'+JSON.stringify((Store.settings||{}).colors||'');if(k!==hk){hk=k;refresh()}else renderLib();renderAcct();
    if(!routed){routed=true;route()}
    if(cur&&!docs.some(d=>d.id===cur.id))$('#back').onclick()});
  try{await Store.init()}catch(e){status('could not open storage on this device: '+e.message)}
  renderAcct();
}
const saveHl=h=>Store.saveHl(h).catch(e=>status('could not save: '+e.message));
const delHl=id=>Store.removeHl(id);
function refresh(){updPile();if(cur){cur.pages.forEach(p=>p.done&&paint(p));cur.secs.forEach(s=>s.paras&&markSec(s))}renderNotes();renderLib()}

/* ---------- citations (Harvard) ---------- */
const metaOf=d=>({authors:'',year:'',title:d.name||'',publisher:'',url:'',...(d.meta||{})});
function authorList(s){return (s||'').split(/;|\n/).map(x=>x.trim()).filter(Boolean)}
function fmtAuthors(s){const l=authorList(s);if(l.length<2)return l[0]||'';if(l.length>3)return l[0]+' et al.';return l.slice(0,-1).join(', ')+' and '+l[l.length-1]}
function harvard(d){const m=metaOf(d),a=fmtAuthors(m.authors),y='('+(m.year||'n.d.')+')';
  return {lead:a?a+' '+y+' ':'',title:m.title||d.name,tail:(a?'':' '+y)+'.'+(m.publisher?' '+m.publisher+'.':'')+(m.url?' Available at: '+m.url+'.':'')}}
const citeText=d=>{const c=harvard(d);return c.lead+c.title+c.tail};
function citeShort(d,page){const m=metaOf(d),l=authorList(m.authors);const sur=l.map(x=>x.split(',')[0].trim());
  const who=!sur.length?(m.title||d.name).split(/\s+/).slice(0,3).join(' '):sur.length>3?sur[0]+' et al.':sur.length>1?sur.slice(0,-1).join(', ')+' and '+sur[sur.length-1]:sur[0];
  return who+', '+(m.year||'n.d.')+(page?', p. '+page:'')}
// "David Huron; Jane Q. Smith" → "Huron, D.; Smith, J.Q."
function toHarvardNames(raw){return (raw||'').split(/;|\s+and\s+|&|\n/).map(x=>x.trim()).filter(Boolean).map(n=>{
  if(n.includes(','))return n;const p=n.split(/\s+/);if(p.length<2)return n;const last=p.pop();return last+', '+p.map(x=>x[0].toUpperCase()+'.').join('')}).join('; ')}
async function pdfMeta(pdf,fallback){
  try{const {info}=await pdf.getMetadata();const t=(info.Title||'').trim(),au=(info.Author||'').trim(),dt=(info.CreationDate||'').match(/(19|20)\d\d/);
    return {title:t&&t.length>2&&!/^untitled|\.(docx?|indd|pdf)$/i.test(t)?t:fallback,authors:toHarvardNames(au),year:dt?dt[0]:'',publisher:'',url:''}}
  catch(e){return {title:fallback,authors:'',year:'',publisher:'',url:''}}}

/* ---------- jotjot blocks: "> " lines paste in as grey quotes ---------- */
function jotBlock(h,d){const lines=h.text.replace(/\s+/g,' ').trim();
  return `> “${lines}”\n> — ${citeShort(d,h.page)}${cname(h.c)?' · '+cname(h.c):''}`+(h.note?'\n'+h.note.trim():'')}
function jotCopy(list,d){return list.map(h=>jotBlock(h,d)).join('\n\n')+'\n'} // full reference left out — use "cite" in the library for that
async function copyJot(list,d,label){try{await navigator.clipboard.writeText(jotCopy(list,d));
  toast((label||'copied')+' for jotjot',null,null,5000,{href:'https://jotjot.space',text:'open jotjot ↗'});return true}
  catch(e){toast('copy was blocked by the browser');return false}}

/* ---------- the jotjot pile: highlights waiting to be copied over ---------- */
const pileKey=id=>'jjread:pile:'+id;
function loadPile(id){try{return new Set(JSON.parse(localStorage.getItem(pileKey(id))||'[]'))}catch(e){return new Set()}}
function savePile(){if(!cur)return;try{localStorage.setItem(pileKey(cur.id),JSON.stringify([...picked]))}catch(e){}}
function updPile(){}
function togglePile(id,on){(on??!picked.has(id))?picked.add(id):picked.delete(id);savePile();updPile();renderNotes()}

/* ---------- undo toast ---------- */
let toastT=null,toastCommit=null;
function toast(msg,undo,commit,ms=6000,link){
  if(toastCommit){const c=toastCommit;toastCommit=null;c()}
  clearTimeout(toastT);const T=$('#toast');T.innerHTML='';T.append(el('span',null,msg));
  if(undo){const u=el('button',null,'undo');u.onclick=()=>{clearTimeout(toastT);toastCommit=null;T.hidden=true;undo()};T.append(u)}
  if(link){const a=el('a',null,link.text);a.href=link.href;a.target='_blank';a.rel='noopener';T.append(a)}
  T.hidden=false;toastCommit=commit||null;
  toastT=setTimeout(()=>{T.hidden=true;if(toastCommit){const c=toastCommit;toastCommit=null;c()}},ms)}

/* ---------- library ---------- */
const hiddenDocs=new Set();let editDoc=null;
function renderLib(){
  const L=$('#list');L.innerHTML='';
  const list=[...docs].filter(d=>!hiddenDocs.has(d.id)).sort((a,b)=>(b.opened||0)-(a.opened||0));
  $('#lcount').textContent=list.length?list.length+(list.length==1?' text':' texts'):'';
  if(!list.length){const e=el('div','empty');
    e.append(el('span',null,'nothing here yet.'),el('span','i1','+ add a pdf'),el('span','i2','it stays on this device'),el('span','i2','and syncs when you’re signed in.'));
    L.append(e);return}
  for(const d of list){
    const r=el('div','row'),c=harvard(d),cnt=hls.filter(h=>h.doc===d.id).length,on=cached.has(d.id);
    const n=el('div','nm');n.append(c.lead);n.append(el('i',null,c.title));n.append(c.tail);
    const m=el('div','meta'),act=(t,f,cls)=>{const b=el('button','act'+(cls?' '+cls:''),t);b.onclick=f;return b};
    m.append(el('span',null,`p.${d.last||1}/${d.pages}`),el('span',null,Math.round(100*(d.last||1)/d.pages)+'%'),
      el('span',null,cnt+' highlight'+(cnt==1?'':'s')),el('span','off'+(on?' on':''),on?'● offline':'○ cloud'),
      act('edit',()=>{editDoc=editDoc===d.id?null:d.id;renderLib()}),
      act('cite',async e=>{const b=e.target;try{await navigator.clipboard.writeText(citeText(d));b.textContent='copied'}catch(x){b.textContent='blocked'}setTimeout(()=>b.textContent='cite',1500)}),
      act('remove',()=>{hiddenDocs.add(d.id);renderLib();toast('removed “'+(metaOf(d).title||d.name).slice(0,40)+'”',()=>{hiddenDocs.delete(d.id);renderLib()},
        ()=>Store.removeDoc(d.id).catch(e=>status('could not remove: '+e.message)).finally(()=>hiddenDocs.delete(d.id)))},'rm'));
    n.onclick=()=>openDoc(d);r.append(n,m);
    if(editDoc===d.id)r.append(editForm(d));
    L.append(r);
  }
}
function editForm(d){
  const m=metaOf(d),f=el('form','ed'),fields=[['authors','authors','Huron, D.; Smith, J.'],['year','year','2006'],['title','title',''],['publisher','publisher / journal','Cambridge, MA: MIT Press'],['url','link or doi','https://…']];
  const ins={};
  for(const [k,lab,ph] of fields){const w=el('label','fl'),i=el(k==='title'?'textarea':'input');i.value=m[k]||'';i.placeholder=ph;if(k==='year')i.inputMode='numeric';
    if(k==='title')i.rows=2;w.append(el('span',null,lab),i);ins[k]=i;f.append(w)}
  f.append(el('p','fh','separate authors with ;  —  e.g. Huron, D.; Smith, J.'));
  const bt=el('div','fb'),sv=el('button','pri','save'),cn=el('button',null,'cancel');sv.type='submit';cn.type='button';cn.onclick=()=>{editDoc=null;renderLib()};
  bt.append(sv,cn);f.append(bt);
  f.onsubmit=e=>{e.preventDefault();const meta={};for(const k in ins)meta[k]=ins[k].value.trim();
    editDoc=null;Store.saveDoc({...d,meta,name:meta.title||d.name})};
  setTimeout(()=>ins.authors.focus(),0);return f;
}
async function addFile(f){
  if(!f||!/pdf$/i.test(f.type||f.name))return status('that’s not a pdf');
  if(f.size>50*1048576)return status('that pdf is over 50 MB — too big to sync');
  const buf=new Uint8Array(await f.arrayBuffer()),name=f.name.replace(/\.pdf$/i,'').replace(/[_]+/g,' ').trim();
  try{
    const pdf=await pdfjsLib.getDocument({data:buf.slice()}).promise;
    const meta=await pdfMeta(pdf,name);
    const id=gid(),d=await Store.addPdf(id,new Blob([buf],{type:'application/pdf'}),{name:meta.title||name,meta,pages:pdf.numPages,added:Date.now(),opened:Date.now(),last:1});
    openDoc(d,null,pdf);
  }catch(e){status('could not open that pdf: '+e.message)}
}
$('#file').onchange=e=>{addFile(e.target.files[0]);e.target.value=''};
const drop=$('#drop');
['dragover','dragenter'].forEach(t=>document.addEventListener(t,e=>{e.preventDefault();if($('#reader').hidden&&!$('#lib').hidden)drop.classList.add('on')}));
document.addEventListener('dragleave',e=>{if(!e.relatedTarget)drop.classList.remove('on')});
document.addEventListener('drop',e=>{e.preventDefault();drop.classList.remove('on')});
document.addEventListener('drop',e=>{const f=e.dataTransfer?.files?.[0];if(f)addFile(f)});

/* ---------- reader ---------- */
function show(reading){
  $('#lib').hidden=reading;$('#reader').hidden=!reading;
  ['#back','#pno','#nbtn','#abtn','#title'].forEach(s=>$(s).hidden=!reading);
  document.body.classList.toggle('reading',reading);$('#logo').hidden=reading;$('#status').hidden=reading;$('#hint').hidden=reading;
  $('#wbtn').hidden=!reading||S.mode==='text';
  if(!reading){$('#title').textContent='';closeNotes();hideBar();$('#set').hidden=true}
  renderAcct();
}
let io=null;
async function openDoc(d,data,pdf){
  const my=++token;closeReader();show(true);
  $('#title').textContent=metaOf(d).title||d.name;$('#pages').innerHTML='';$('#load').hidden=false;$('#load').textContent='loading…';
  history.replaceState(null,'','#r-'+d.id);
  try{if(!pdf){if(!data)data=new Uint8Array(await(await Store.getFile(d,t=>$('#load').textContent=t)).arrayBuffer());pdf=await pdfjsLib.getDocument({data}).promise}}
  catch(e){$('#load').textContent=e.message;return}
  if(my!==token)return;
  $('#load').hidden=true;
  cur={...d,pdf,pages:[],secs:[]};picked=loadPile(d.id);updPile();
  const v=(await pdf.getPage(1)).getViewport({scale:1});
  for(let n=1;n<=pdf.numPages;n++){
    const w=el('div','pg'),c=el('canvas'),hl=el('div','hl'),tl=el('div','textLayer');
    w.dataset.n=n;w.style.aspectRatio=v.width+'/'+v.height;w.append(c,hl,tl);$('#pages').append(w);
    cur.pages.push({n,w,c,hl,tl,done:false,busy:false});
  }
  buildFlow(my);
  io=new IntersectionObserver(es=>es.forEach(e=>{const p=cur?.pages[e.target.dataset.n-1];if(!p)return;
    if(e.isIntersecting)renderPage(p,my);else if(p.done)unload(p)}),{rootMargin:'1400px 0px'});
  cur.pages.forEach(p=>io.observe(p.w));
  {const x=docs.find(z=>z.id===d.id);if(x)Store.saveDoc({...x,opened:Date.now(),...(x.meta?{}:{meta:await pdfMeta(pdf,x.name)})})}
  const last=Math.min(d.last||1,pdf.numPages);
  applyMode();
  if(last>1)requestAnimationFrame(()=>goPage(last));else scrollTo(0,0);
  renderNotes();onScroll();
}
function unload(p){p.c.width=p.c.height=0;p.tl.innerHTML='';p.hl.innerHTML='';p.done=false}
async function renderPage(p,my){
  if(p.done||p.busy)return;p.busy=true;
  try{
    const page=await cur.pdf.getPage(p.n);if(my!==token)return;
    const v1=page.getViewport({scale:1});p.w.style.aspectRatio=v1.width+'/'+v1.height;
    const cssW=p.w.clientWidth,scale=cssW/v1.width,vp=page.getViewport({scale}),dpr=Math.min(devicePixelRatio||1,2.5);
    p.c.width=Math.floor(vp.width*dpr);p.c.height=Math.floor(vp.height*dpr);
    await page.render({canvasContext:p.c.getContext('2d'),viewport:vp,transform:dpr!==1?[dpr,0,0,dpr,0,0]:null}).promise;
    if(my!==token)return;
    p.tl.innerHTML='';p.tl.style.setProperty('--scale-factor',scale);
    await pdfjsLib.renderTextLayer({textContentSource:page.streamTextContent(),container:p.tl,viewport:vp,textDivs:[]}).promise;
    p.done=true;p.w0=cssW;paint(p);
  }catch(e){console.log(e)}finally{p.busy=false}
}
function closeReader(){if(io)io.disconnect();io=null;if(io2)io2.disconnect();io2=null;$('#flow').innerHTML='';if(cur)cur.pdf.destroy?.();cur=null}
$('#back').onclick=()=>{token++;closeReader();show(false);history.replaceState(null,'',location.pathname+location.search);renderLib()};
function route(){const m=location.hash.match(/^#r-([a-z0-9]+)$/);if(m){const d=docs.find(x=>x.id===m[1]);if(d&&(!cur||cur.id!==d.id))openDoc(d)}}
addEventListener('hashchange',route);

let rz;addEventListener('resize',()=>{clearTimeout(rz);rz=setTimeout(()=>{if(!cur)return;
  cur.pages.forEach(p=>{if(p.done&&Math.abs(p.w.clientWidth-p.w0)>20){unload(p);const r=p.w.getBoundingClientRect();if(r.bottom>-1400&&r.top<innerHeight+1400)renderPage(p,token)}})},250)});
let wi=1;try{wi=+localStorage.getItem('jjread:w')||1}catch(e){}
const setW=()=>{document.documentElement.style.setProperty('--pw',WIDTHS[wi]+'px');dispatchEvent(new Event('resize'))};setW();
$('#wbtn').onclick=()=>{wi=(wi+1)%WIDTHS.length;try{localStorage.setItem('jjread:w',wi)}catch(e){}setW()};

/* page indicator + remember place */
let sv,tick=false,lastSaved=0;
function onScroll(){if(!cur)return;const y=innerHeight*.4;let n=1;
  const els=S.mode==='text'?cur.secs.map(s=>s.el):cur.pages.map(p=>p.w);
  for(let i=0;i<els.length;i++){if(els[i].getBoundingClientRect().top<=y)n=i+1;else break}
  $('#pno').textContent=n+' / '+cur.pages.length;
  if(n!==cur.last){cur.last=n;clearTimeout(sv);sv=setTimeout(()=>{if(cur&&cur.last!==lastSaved){lastSaved=cur.last;const x=docs.find(z=>z.id===cur.id);if(x)Store.saveDoc({...x,last:cur.last})}},1500)}}
addEventListener('scroll',()=>{if(!tick){tick=true;requestAnimationFrame(()=>{tick=false;onScroll()})}},{passive:true});

/* ---------- text view ---------- */
let io2=null;
const FONTS={mono:'Menlo,"JetBrains Mono",ui-monospace,monospace',serif:'Literata,Georgia,serif',sans:'"Atkinson Hyperlegible",system-ui,sans-serif'};
function buildFlow(my){const F=$('#flow');F.innerHTML='';cur.secs=[];
  for(let n=1;n<=cur.pdf.numPages;n++){const s=el('section','sec'),body=el('div');s.dataset.n=n;body.append(el('div','ph','…'));
    s.append(el('div','pn','p.'+n),body);F.append(s);cur.secs.push({n,el:s,body,paras:null,busy:false})}
  io2=new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting){const s=cur?.secs[e.target.dataset.n-1];if(s)renderSec(s,my)}}),{rootMargin:'1600px 0px'});
  cur.secs.forEach(s=>io2.observe(s.el));
}
async function renderSec(s,my){if(s.paras||s.busy)return;s.busy=true;
  try{const page=await cur.pdf.getPage(s.n),tc=await page.getTextContent();if(my!==token)return;
    s.paras=toParas(tc.items);s.el.classList.add('done');markSec(s)}
  catch(e){s.body.textContent='could not read this page'}finally{s.busy=false}}
function toParas(items){
  const lines=[];let t='',y=null,h=0,x=0;
  for(const it of items){if(!('str' in it))continue;const iy=it.transform[5];
    if(y!==null&&t&&Math.abs(iy-y)>Math.max(2,(it.height||h)*.5)){lines.push({t,y,h,x});t=''}
    if(!t)x=it.transform[4];t+=it.str;y=iy;if(it.height)h=it.height;
    if(it.hasEOL&&t.trim()){lines.push({t,y,h,x});t='';y=null}}
  if(t)lines.push({t,y,h,x});
  const body=lines.filter(l=>l.t.trim().length>30),hs=body.map(l=>l.h).sort((a,b)=>a-b),bh=hs[hs.length>>1]||12;
  const margin=Math.min(...body.map(l=>l.x),Infinity);
  const ps=[];let p='',prev=null;
  for(const l of lines){const s=l.t.replace(/\s+/g,' ').trim();if(!s)continue;
    if(/^[\d*†‡]{1,3}$/.test(s)&&l.h<bh*.85)continue;
    const indent=isFinite(margin)&&l.x>margin+bh*.8&&l.x<margin+bh*4;
    if(prev&&p&&(Math.abs(prev.y-l.y)>bh*1.9||indent)){ps.push(p);p=''}
    p=!p?s:/[a-z]-$/i.test(p)?p.slice(0,-1)+s:p+' '+s;prev=l}
  if(p)ps.push(p);return ps;
}
function markSec(s){const B=s.body;B.innerHTML='';
  if(!s.paras.length){B.append(el('div','ph','no text on this page — it may be a scan or image. switch to pages view.'));return}
  const full=s.paras.join('\n'),map=[];let st='';const skip=/[\s\-\u00ad]/;
  for(let i=0;i<full.length;i++)if(!skip.test(full[i])){st+=full[i].toLowerCase();map.push(i)}
  const iv=[];
  for(const h of hls){if(h.doc!==cur.id)continue;
    const here=h.page===s.n||h.rects.some(r=>r.p===s.n),prevPg=h.page===s.n-1;if(!here&&!prevPg)continue;
    const q=h.text.replace(/[\s\-\u00ad]/g,'').toLowerCase();if(!q)continue;
    let k=here?st.indexOf(q):-1,len=q.length;
    if(k<0&&h.page===s.n)for(let m=q.length-1;m>=12;m--)if(st.endsWith(q.slice(0,m))){k=st.length-m;len=m;break}
    if(k<0&&prevPg)for(let m=q.length-1;m>=12;m--)if(st.startsWith(q.slice(q.length-m))){k=0;len=m;break}
    if(k<0)continue;iv.push({s:map[k],e:map[k+len-1]+1,h})}
  iv.sort((a,b)=>a.s-b.s);let off=0;
  for(const pt of s.paras){const P=el('p'),a=off,b=off+pt.length;let pos=a;
    for(const v of iv){if(v.e<=a||v.s>=b)continue;const vs=Math.max(v.s,pos),ve=Math.min(v.e,b);if(ve<=vs)continue;
      if(vs>pos)P.append(full.slice(pos,vs));const m=el('mark',null,full.slice(vs,ve));m.dataset.id=v.h.id;
      m.style.setProperty('--mk',col(v.h.c));if(v.h.note)m.classList.add('has');P.append(m);pos=ve}
    if(pos<b)P.append(full.slice(pos,b));B.append(P);off=b+1}
}
$('#flow').addEventListener('click',e=>{if(!getSelection().isCollapsed)return;const m=e.target.closest('mark');if(m)openEditor(m.dataset.id)});

/* settings */
function saveS(){try{localStorage.setItem('jjread:s',JSON.stringify(S))}catch(e){}}
function applyS(){const F=$('#flow');F.style.setProperty('--rf',FONTS[S.font]||FONTS.serif);F.style.setProperty('--rs',S.size+'px');F.style.setProperty('--rl',S.lh);F.dataset.t=S.theme;$('#sval').textContent=S.size;
  document.querySelectorAll('.seg[data-k]').forEach(g=>g.querySelectorAll('button').forEach(b=>b.classList.toggle('on',String(S[g.dataset.k])===b.dataset.v)));
  document.querySelectorAll('.set .tx').forEach(r=>r.hidden=S.mode!=='text')}
function applyMode(){$('#pages').hidden=S.mode==='text';$('#flow').hidden=S.mode!=='text';$('#wbtn').hidden=!cur||S.mode==='text';applyS();hideBar()}
function goPage(n){if(!cur)return;const t=S.mode==='text'?cur.secs[n-1]?.el:cur.pages[n-1]?.w;if(t)scrollTo(0,t.getBoundingClientRect().top+scrollY-70)}
const keep=f=>{const n=cur?.last||1;f();saveS();applyS();if(cur)requestAnimationFrame(()=>goPage(n))};
document.querySelectorAll('.seg[data-k]').forEach(g=>g.addEventListener('click',e=>{const b=e.target.closest('button[data-v]');if(!b)return;
  keep(()=>{S[g.dataset.k]=b.dataset.v;if(g.dataset.k==='mode')applyMode()})}));
$('#sdn').onclick=()=>keep(()=>S.size=Math.max(13,S.size-1));
$('#sup').onclick=()=>keep(()=>S.size=Math.min(30,S.size+1));
$('#abtn').onclick=()=>{$('#set').hidden=!$('#set').hidden};
document.addEventListener('click',e=>{if(!$('#set').hidden&&!e.target.closest('#set,#abtn'))$('#set').hidden=true});
applyS();

/* ---------- highlights ---------- */
function paint(p){
  p.hl.innerHTML='';
  for(const h of hls){if(h.doc!==cur.id)continue;let first=true;
    for(const r of h.rects){if(r.p!==p.n)continue;const s=el('span');
      s.style.cssText=`left:${r.x*100}%;top:${r.y*100}%;width:${r.w*100}%;height:${r.h*100}%;background:${col(h.c)}`;
      s.dataset.id=h.id;if(first&&h.note)s.classList.add('has');first=false;p.hl.append(s)}}
}
function collectRects(range){
  const out=[],cr=[...range.getClientRects()].filter(r=>r.width>1&&r.height>1);
  for(const p of cur.pages){if(!p.done)continue;const b=p.w.getBoundingClientRect();
    for(const r of cr){if(r.height>b.height*.08)continue;const cx=r.left+r.width/2,cy=r.top+r.height/2;
      if(cx<b.left||cx>b.right||cy<b.top||cy>b.bottom)continue;
      out.push({p:p.n,x:(r.left-b.left)/b.width,y:(r.top-b.top)/b.height,w:r.width/b.width,h:r.height/b.height})}}
  out.sort((a,b)=>a.p-b.p||a.y-b.y||a.x-b.x);
  const m=[];for(const r of out){const l=m[m.length-1];
    if(l&&l.p===r.p&&Math.abs(l.y-r.y)<Math.min(l.h,r.h)*.6&&r.x<=l.x+l.w+.012){const x2=Math.max(l.x+l.w,r.x+r.w),y2=Math.max(l.y+l.h,r.y+r.h);l.x=Math.min(l.x,r.x);l.y=Math.min(l.y,r.y);l.w=x2-l.x;l.h=y2-l.y}
    else m.push({...r})}
  return m.map(r=>({p:r.p,x:rd(r.x),y:rd(r.y),w:rd(r.w),h:rd(r.h)}));
}
function dots(box,sel,onpick){box.innerHTML='';for(const p of pal()){const d=el('button','dot'+(p.k===sel?' on':''));
  const sw=el('i');sw.style.background=p.c;d.append(sw,el('span',null,p.n||'·'));d.title=p.n;d.dataset.k=p.k;
  d.addEventListener('pointerdown',e=>e.preventDefault());d.onclick=()=>onpick(p.k);box.append(d)}}
function showBar(){dots($('#dots'),color,k=>{color=k;createHl(false)});$('#selbar').hidden=false}
function hideBar(){$('#selbar').hidden=true}
$('#selnote').addEventListener('pointerdown',e=>e.preventDefault());
$('#selnote').onclick=()=>createHl(true);
let hideT;
document.addEventListener('selectionchange',()=>{
  if(!cur)return;const s=getSelection();
  if(!s.rangeCount||s.isCollapsed){clearTimeout(hideT);hideT=setTimeout(()=>{if(getSelection().isCollapsed){hideBar();pending=null}},400);return}
  const r=s.getRangeAt(0),text=s.toString().replace(/\s+/g,' ').trim();if(!text)return;
  if(S.mode==='text'){
    if(!$('#flow').contains(r.commonAncestorContainer))return;
    const sec=(r.startContainer.nodeType===1?r.startContainer:r.startContainer.parentElement).closest('.sec');if(!sec)return;
    clearTimeout(hideT);pending={text,rects:[],page:+sec.dataset.n};showBar();return;
  }
  if(!$('#pages').contains(r.commonAncestorContainer))return;
  const rects=collectRects(r);if(!rects.length)return;
  clearTimeout(hideT);pending={text,rects,page:rects[0].p};showBar();
});
async function createHl(withNote,toJot){
  if(!pending||!cur)return;const p=pending;pending=null;
  const h={id:gid(),doc:cur.id,page:p.page,y:p.rects[0]?.y||0,rects:p.rects,text:p.text.slice(0,3000),c:color,note:'',t:Date.now()};
  getSelection().removeAllRanges();hideBar();await saveHl(h);
  if(withNote)openEditor(h.id);
}
$('#pages').addEventListener('click',e=>{
  if(!getSelection().isCollapsed)return;const w=e.target.closest('.pg');if(!w)return;
  const b=w.getBoundingClientRect(),x=(e.clientX-b.left)/b.width,y=(e.clientY-b.top)/b.height,n=+w.dataset.n;
  const hit=[...hls].reverse().find(h=>h.doc===cur.id&&h.rects.some(r=>r.p===n&&x>=r.x-.004&&x<=r.x+r.w+.004&&y>=r.y-.004&&y<=r.y+r.h+.004));
  if(hit)openEditor(hit.id);
});

/* ---------- editor sheet ---------- */
let eColor='y';
function openEditor(id){const h=hls.find(x=>x.id===id);if(!h)return;editing=id;eColor=h.c||'y';
  $('#epg').textContent='p.'+h.page+(cname(eColor)?' · '+cname(eColor):'');$('#equote').textContent=h.text;$('#equote').style.borderColor=col(eColor);
  $('#etext').value=h.note||'';
  dots($('#edots'),eColor,k=>{eColor=k;$('#equote').style.borderColor=col(k);$('#epg').textContent='p.'+h.page+(cname(k)?' · '+cname(k):'');[...$('#edots').children].forEach(d=>d.classList.toggle('on',d.dataset.k===k))});
  $('#sheet').hidden=false;if(matchMedia('(pointer:fine)').matches)$('#etext').focus()}
function closeEditor(save){const h=hls.find(x=>x.id===editing);$('#sheet').hidden=true;
  if(save&&h){const note=$('#etext').value.trim();if(note!==(h.note||'')||eColor!==h.c)saveHl({...h,note,c:eColor})}editing=null}
$('#esave').onclick=()=>closeEditor(true);
$('#sheet').addEventListener('click',e=>{if(e.target.id==='sheet')closeEditor(true)});
$('#edel').onclick=()=>{const h=hls.find(x=>x.id===editing);$('#sheet').hidden=true;editing=null;if(!h)return;
  delHl(h.id);toast('highlight removed',()=>saveHl({...h,deleted:false}))};
addEventListener('keydown',e=>{if(e.key==='Escape'){if(!$('#sheet').hidden)closeEditor(true);else closeNotes()}
  if((e.metaKey||e.ctrlKey)&&e.key==='Enter'&&!$('#sheet').hidden)closeEditor(true)});

/* ---------- notes drawer ---------- */
const mine=()=>cur?hls.filter(h=>h.doc===cur.id).sort((a,b)=>a.page-b.page||(a.y||0)-(b.y||0)):[];
function renderNotes(){
  const all=mine();$('#ncount').textContent=all.length;
  const F=$('#nfilt');F.innerHTML='';
  for(const p of pal()){const c=all.filter(h=>h.c===p.k).length;if(!c)continue;const b=el('button','chip'+(catF===p.k?' on':''));
    const sw=el('i');sw.style.background=p.c;b.append(sw,el('span',null,(p.n||'·')+' '+c));b.onclick=()=>{catF=catF===p.k?null:p.k;renderNotes()};F.append(b)}
  const L=$('#nlist');L.innerHTML='';let list=onlyNotes?all.filter(h=>h.note):all;if(catF)list=list.filter(h=>h.c===catF);
  if(!list.length){L.append(el('div','empty',onlyNotes?'no notes yet.':'select text on a page to highlight it.'));return}
  for(const id of [...picked])if(!all.some(h=>h.id===id))picked.delete(id);
  for(const h of list){const n=el('div','n'+(picked.has(h.id)?' picked':''));
    const tk=el('button','tick',picked.has(h.id)?'●':'○');tk.setAttribute('aria-label',picked.has(h.id)?'unpick':'pick to copy to jotjot');tk.title=tk.getAttribute('aria-label');
    tk.onclick=e=>{e.stopPropagation();togglePile(h.id)};
    const hd=el('div','pg-l');hd.append(tk,el('span',null,'p.'+h.page+(cname(h.c)?' · '+cname(h.c):'')));
    if(picked.has(h.id)){const np=mine().filter(x=>picked.has(x.id)).length,jb=el('button','jot',np>1?'> jot · '+np:'> jot');
      jb.title=np>1?'copy the '+np+' picked for jotjot':'copy for jotjot';
      jb.onclick=async e=>{e.stopPropagation();const d=docs.find(x=>x.id===cur.id)||cur,l=mine().filter(x=>picked.has(x.id));
        if(await copyJot(l,d,l.length>1?l.length+' copied':'copied')){picked.clear();savePile();renderNotes()}};hd.append(jb)}
    n.append(hd);
    const q=el('q',null,h.text);q.style.borderColor=col(h.c);n.append(q);
    if(h.note)n.append(el('div','tx',h.note));
    n.onclick=()=>{jump(h);if(innerWidth<1100)closeNotes()};
    n.ondblclick=()=>openEditor(h.id);L.append(n)}
  updCopy();
}
function updCopy(){updPile()}
function jump(h){
  if(S.mode==='text'){const s=cur.secs[h.page-1];if(!s)return;
    const go=()=>{const m=s.el.querySelector(`mark[data-id="${h.id}"]`)||s.el;scrollTo({top:m.getBoundingClientRect().top+scrollY-120,behavior:'smooth'});
      s.el.querySelectorAll(`mark[data-id="${h.id}"]`).forEach(x=>{x.classList.remove('flash');void x.offsetWidth;x.classList.add('flash')})};
    if(s.paras)go();else renderSec(s,token).then(go);return}
  const p=cur.pages[h.page-1];if(!p)return;
  const top=p.w.getBoundingClientRect().top+scrollY+(h.y||0)*p.w.clientHeight-110;scrollTo({top,behavior:'smooth'});
  setTimeout(()=>p.hl.querySelectorAll(`[data-id="${h.id}"]`).forEach(s=>{s.classList.remove('flash');void s.offsetWidth;s.classList.add('flash')}),700)}
function openNotes(){$('#drawer').classList.add('open');document.body.classList.add('notes-open')}
function closeNotes(){$('#drawer').classList.remove('open');document.body.classList.remove('notes-open')}
$('#nbtn').onclick=()=>$('#drawer').classList.contains('open')?closeNotes():openNotes();
$('#nclose').onclick=closeNotes;
$('#fnote').onclick=()=>{onlyNotes=!onlyNotes;$('#fnote').classList.toggle('on',onlyNotes);renderNotes()};
/* ---------- save .md (Obsidian-friendly: front matter, tags, grouped by colour) ---------- */
const yq=v=>'"'+String(v||'').replace(/\\/g,'\\\\').replace(/"/g,'\\"')+'"';
const tagOf=n=>(n||'').toLowerCase().trim().replace(/[^\p{L}\p{N}]+/gu,'-').replace(/^-|-$/g,'');
function mdExport(d,list){
  const m=metaOf(d),c=harvard(d),au=authorList(m.authors),tags=[...new Set(list.map(h=>tagOf(cname(h.c))).filter(Boolean))];
  let o='---\n'+`title: ${yq(m.title||d.name)}\n`+(au.length?'authors:\n'+au.map(a=>'  - '+yq(a)).join('\n')+'\n':'')+(m.year?`year: ${m.year}\n`:'')
    +(m.publisher?`publisher: ${yq(m.publisher)}\n`:'')+(m.url?`url: ${yq(m.url)}\n`:'')+`citation: ${yq(citeText(d))}\n`
    +'tags:\n  - reading\n'+tags.map(t=>'  - '+t).join('\n')+(tags.length?'\n':'')+`source: Jj. read\nsaved: ${(t=>t.getFullYear()+'-'+String(t.getMonth()+1).padStart(2,'0')+'-'+String(t.getDate()).padStart(2,'0'))(new Date())}\n---\n\n`;
  o+=`# ${citeShort(d).replace(/, n\.d\.$/,'')} — ${m.title||d.name}\n\n${c.lead}*${c.title}*${c.tail}\n`;
  const groups=pal().map(p=>({p,hs:list.filter(h=>h.c===p.k)})).filter(g=>g.hs.length);
  const other=list.filter(h=>!pal().some(p=>p.k===h.c));if(other.length)groups.push({p:{n:'other'},hs:other});
  for(const g of groups){o+=`\n## ${g.p.n||'highlights'}\n`;
    for(const h of g.hs){o+=`\n> ${h.text.replace(/\s+/g,' ').trim()}\n> — (${citeShort(d,h.page)})`+(tagOf(g.p.n)?` #${tagOf(g.p.n)}`:'')+'\n';
      if(h.note)o+='\n'+h.note.trim()+'\n'}}
  return o}
$('#copy').onclick=()=>{const d=docs.find(x=>x.id===cur.id)||cur,list=mine().filter(h=>!catF||h.c===catF);if(!list.length)return toast('no highlights to save yet');
  const m=metaOf(d),l=authorList(m.authors),who=l.length?l[0].split(',')[0].trim():'',
    fn=([who,m.year].filter(Boolean).join(' ')+(who||m.year?' - ':'')+(m.title||d.name)).replace(/[\\/:*?"<>|#^[\]]+/g,'').replace(/\s+/g,' ').trim().slice(0,90)+'.md';
  const url=URL.createObjectURL(new Blob([mdExport(d,list)],{type:'text/markdown'})),a=el('a');a.href=url;a.download=fn;document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),4000);toast('saved '+fn)};


renderLib();
/* ---------- account / sign-in screen ---------- */
let amode='in',recovering=false,skip=false,screen='landing';
try{skip=sessionStorage.getItem('jjread:skip')==='1'}catch(e){}
const amsg=t=>{$('#amsg').textContent=t||''};
function renderAcct(){
  const au=Store.auth,u=au.user;
  const needAuth=recovering||(au.enabled&&!u&&!skip&&navigator.onLine);
  const reading=!$('#reader').hidden;
  $('#landing').hidden=!needAuth||reading||recovering||screen!=='landing';
  $('#auth').hidden=!needAuth||reading||(!recovering&&screen==='landing');
  if(needAuth&&!reading&&screen==='landing'&&!recovering)startShelf();else stopShelf();
  if(!reading)$('#lib').hidden=needAuth;
  $('#out').hidden=!u||reading||needAuth;$('#out').title=u?u.email:'';
  $('#keep').hidden=!u||reading||needAuth;
  $('#addbtn').hidden=reading||needAuth;
  $('#sbtn').hidden=needAuth&&!reading;
  $('#pacct').textContent=u?'signed in as '+u.email:(au.enabled?'not signed in — saved on this device only':'saved on this device');
  $('.top').hidden=needAuth&&!reading;
  if(!needAuth)return;
  const pw=$('#apw');
  $('#apwrap').hidden=amode==='reset';pw.required=amode!=='reset';
  pw.autocomplete=amode==='in'?'current-password':'new-password';
  $('#ago').textContent=recovering?'set new password':amode==='in'?'sign in':amode==='up'?'create account':'send reset link';
  $('#aem').parentElement&&($('#aem').hidden=$('label[for=aem]').hidden=recovering);
  $('#aem').required=!recovering;
  $('#aswitch').hidden=$('#aforgot').hidden=$('#askip').hidden=$('#aback').hidden=recovering;
  $('#aswitch').textContent=amode==='in'?'create account':'back to sign in';
  $('#aforgot').hidden=recovering||amode!=='in';
}
$('#aform').onsubmit=async e=>{e.preventDefault();const go=$('#ago');go.disabled=true;amsg('');
  const em=$('#aem').value.trim(),pw=$('#apw').value;
  try{
    if(recovering){await Store.auth.newPassword(pw);recovering=false;amsg('')}
    else if(amode==='in')await Store.auth.signIn(em,pw);
    else if(amode==='up'){const c=await Store.auth.signUp(em,pw);amode='in';amsg(c?'check your email to confirm, then sign in':'')}
    else{await Store.auth.reset(em);amode='in';amsg('reset link sent — open it on this device')}
  }catch(x){amsg(x.message)}
  go.disabled=false;renderAcct()};
$('#aswitch').onclick=()=>{amode=amode==='in'?'up':'in';amsg('');renderAcct()};
$('#aforgot').onclick=()=>{amode='reset';amsg('');renderAcct()};
$('#aback').onclick=()=>{screen='landing';amsg('');renderAcct()};
$('#lin').onclick=()=>{screen='auth';amode='in';renderAcct();setTimeout(()=>$('#aem').focus(),0)};
$('#lup').onclick=()=>{screen='auth';amode='up';renderAcct();setTimeout(()=>$('#aem').focus(),0)};
$('#lskip').onclick=()=>$('#askip').onclick();
$('#askip').onclick=()=>{skip=true;try{sessionStorage.setItem('jjread:skip','1')}catch(e){}renderAcct();status('saved on this device · sign in to sync')};
$('#out').onclick=()=>{skip=false;screen='landing';try{sessionStorage.removeItem('jjread:skip')}catch(e){}Store.auth.signOut()};
$('#keep').onclick=async()=>{const k=$('#keep');k.disabled=true;try{const n=await Store.keepAllOffline(t=>k.textContent=t);k.textContent=n?'saved ✓':'all offline ✓'}catch(x){k.textContent='couldn’t finish';status(x.message)}setTimeout(()=>{k.textContent='offline';k.disabled=false},2500)};
Store.auth.onRecovery=()=>{recovering=true;amsg('choose a new password');renderAcct()};
addEventListener('online',renderAcct);addEventListener('offline',renderAcct);


/* ---------- settings panel ---------- */
let setT;
function renderSettings(){const B=$('#pcols');B.innerHTML='';
  pal().forEach(p=>{const r=el('div','pc'),c=el('input'),n=el('input');c.type='color';c.value=p.c;c.setAttribute('aria-label','colour');
    n.type='text';n.value=p.n;n.placeholder='name this colour';n.maxLength=24;
    const save=()=>{clearTimeout(setT);setT=setTimeout(()=>{const cols=[...B.children].map(x=>({c:x.children[0].value,n:x.children[1].value.trim()}));
      Store.saveSettings({...(Store.settings||{}),colors:cols})},350)};
    c.oninput=save;n.oninput=save;r.append(c,n);B.append(r)})}
$('#sbtn').onclick=()=>{if($('#panel').hidden){renderSettings();$('#panel').hidden=false}else $('#panel').hidden=true};
$('#pclose').onclick=()=>{$('#panel').hidden=true};
$('#preset').onclick=()=>{Store.saveSettings({...(Store.settings||{}),colors:DEF_PAL.map(p=>({c:p.c,n:p.n}))});setTimeout(renderSettings,0)};
addEventListener('keydown',e=>{if(e.key==='Escape')$('#panel').hidden=true});

/* ---------- landing: a typewriter bookshelf ---------- */
const WORDS=['read','notes','theory','method','margin','index','quote','jj','finding','ideas','draft','lens','field','essay','cite'];
let shelf=null,shelfT=null;
function buildShelf(cols){const H=11,books=[];let x=0;
  while(true){const w=3+((Math.random()*2.2)|0);if(x+w>cols)break;const word=WORDS[(Math.random()*WORDS.length)|0];
    const h=Math.min(H-1,Math.max(5,word.length+2+((Math.random()*3)|0)));books.push({x,w,h,word,lift:0,hi:false});x+=w+(Math.random()<.22?1:0)}
  if(books.length)books[1+((Math.random()*(books.length-2))|0)||0].hi=true;return {H,cols,books}}
function drawShelf(){if(!shelf)return;const {H,cols,books}=shelf,g=[],c=[];
  for(let r=0;r<=H;r++){g.push(Array(cols).fill(' '));c.push(Array(cols).fill(''))}
  for(const b of books){const bot=H-1-b.lift,top=bot-b.h+1,mid=b.x+((b.w-1)>>1);
    for(let r=top;r<=bot;r++)for(let i=0;i<b.w;i++){const e=i===0||i===b.w-1;let ch=' ';
      if(r===top)ch=i===0?'┌':i===b.w-1?'┐':'─';else if(r===bot&&b.lift)ch=i===0?'└':i===b.w-1?'┘':'─';else if(e)ch='│';
      else if(i===mid-b.x+(b.w>3?0:0)&&r-top-1<b.word.length&&r>top)ch=b.word[r-top-1];
      g[r][b.x+i]=ch;if(b.hi)c[r][b.x+i]='hi'}}
  for(let i=0;i<cols;i++){g[H][i]='═';c[H][i]='sb'}
  $('#shelf').innerHTML=g.map((row,r)=>{let out='',run='',cls=c[r][0];for(let i=0;i<cols;i++){if(c[r][i]!==cls){out+=cls?`<span class="${cls}">${run}</span>`:run;run='';cls=c[r][i]}run+=row[i]}
    return out+(cls?`<span class="${cls}">${run}</span>`:run)}).join('\n')}
function startShelf(){if(shelfT)return;const w=$('.land').clientWidth||innerWidth-40,pad=parseFloat(getComputedStyle($('.land')).paddingLeft)+18;
  const cols=Math.max(24,Math.min(64,Math.floor((w-pad)/7.85)));if(!shelf||shelf.cols!==cols)shelf=buildShelf(cols);drawShelf();
  if(matchMedia('(prefers-reduced-motion: reduce)').matches){shelfT=1;return}
  shelfT=setInterval(()=>{const b=shelf.books[(Math.random()*shelf.books.length)|0];if(!b)return;b.lift=1;drawShelf();setTimeout(()=>{b.lift=0;drawShelf()},1100)},2600)}
function stopShelf(){if(shelfT&&shelfT!==1)clearInterval(shelfT);shelfT=null}
let shR;addEventListener('resize',()=>{clearTimeout(shR);shR=setTimeout(()=>{if(!$('#landing').hidden){stopShelf();shelf=null;startShelf()}},300)});

/* ---------- install + offline ---------- */
if('serviceWorker' in navigator)addEventListener('load',()=>navigator.serviceWorker.register('sw.js').catch(()=>{}));
{const ios=/iphone|ipad|ipod/i.test(navigator.userAgent),standalone=matchMedia('(display-mode: standalone)').matches||navigator.standalone;
 $('#hint').textContent=standalone?'':ios?'←—— share → add to home screen, to read offline':'←—— install from the address bar, to read offline'}
init();
}
