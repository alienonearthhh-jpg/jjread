
{
const $=s=>document.querySelector(s);
const COLORS={y:'#f3e35a',p:'#ff8fb8',g:'#8fe3b8',b:'#8fc3ff'};
const WIDTHS=[680,860,1100,1400];
let S={mode:'page',font:'serif',size:18,lh:'1.7',theme:'dark'};
try{Object.assign(S,JSON.parse(localStorage.getItem('jjread:s')||'{}'))}catch(e){}
let docs=[],hls=[],cur=null,pending=null,color='y',onlyNotes=false,editing=null,token=0,routed=false,cached=new Set();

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
    const k=hls.map(h=>h.id+':'+h.updated).join();if(k!==hk){hk=k;refresh()}else renderLib();renderAcct();
    if(!routed){routed=true;route()}
    if(cur&&!docs.some(d=>d.id===cur.id))$('#back').onclick()});
  try{await Store.init()}catch(e){status('could not open storage on this device: '+e.message)}
  renderAcct();
}
const saveHl=h=>Store.saveHl(h).catch(e=>status('could not save: '+e.message));
const delHl=id=>Store.removeHl(id);
function refresh(){if(cur){cur.pages.forEach(p=>p.done&&paint(p));cur.secs.forEach(s=>s.paras&&markSec(s))}renderNotes();renderLib()}

/* ---------- library ---------- */
function renderLib(){
  const L=$('#list');L.innerHTML='';
  const list=[...docs].sort((a,b)=>(b.opened||0)-(a.opened||0));
  if(!list.length){L.append(el('div','empty','no pdfs yet. add one — it stays on this device, and syncs to your other devices when you’re signed in.'));return}
  for(const d of list){
    const r=el('div','row'),n=el('div','nm',d.name),off=el('span','off'+(cached.has(d.id)?' on':''),cached.has(d.id)?'● offline':'○ cloud');n.append(off);const cnt=hls.filter(h=>h.doc===d.id).length;
    const m=el('div','meta',`p.${d.last||1} / ${d.pages} · ${cnt} highlight${cnt==1?'':'s'} · ${ago(d.opened||d.added)}`);
    const b=el('div','bar'),i=el('i');i.style.width=Math.round(100*(d.last||1)/d.pages)+'%';b.append(i);
    const x=el('button','del','remove');
    x.onclick=async()=>{if(!x.classList.contains('sure')){x.classList.add('sure');x.textContent='sure?';setTimeout(()=>{x.classList.remove('sure');x.textContent='remove'},3000);return}
      x.disabled=true;try{await Store.removeDoc(d.id)}catch(e){status('could not remove: '+e.message)}};
    n.onclick=()=>openDoc(d);
    r.append(n,x,m,b);L.append(r);
  }
}
async function addFile(f){
  if(!f||!/pdf$/i.test(f.type||f.name))return status('that’s not a pdf');
  if(f.size>50*1048576)return status('that pdf is over 50 MB — too big to sync');
  const buf=new Uint8Array(await f.arrayBuffer()),name=f.name.replace(/\.pdf$/i,'').replace(/[_]+/g,' ').trim();
  try{
    const pdf=await pdfjsLib.getDocument({data:buf.slice()}).promise;
    const id=gid(),d=await Store.addPdf(id,new Blob([buf],{type:'application/pdf'}),{name,pages:pdf.numPages,added:Date.now(),opened:Date.now(),last:1});
    openDoc(d,null,pdf);
  }catch(e){status('could not open that pdf: '+e.message)}
}
$('#file').onchange=e=>{addFile(e.target.files[0]);e.target.value=''};
const drop=$('#drop');
['dragover','dragenter'].forEach(t=>document.addEventListener(t,e=>{e.preventDefault();drop.classList.add('drag')}));
['dragleave','drop'].forEach(t=>document.addEventListener(t,e=>{e.preventDefault();drop.classList.remove('drag')}));
document.addEventListener('drop',e=>{const f=e.dataTransfer?.files?.[0];if(f)addFile(f)});

/* ---------- reader ---------- */
function show(reading){
  $('#lib').hidden=reading;$('#reader').hidden=!reading;
  ['#back','#pno','#nbtn','#abtn'].forEach(s=>$(s).hidden=!reading);
  $('#wbtn').hidden=!reading||S.mode==='text';
  if(!reading){$('#title').textContent='';closeNotes();hideBar();$('#set').hidden=true}
}
let io=null;
async function openDoc(d,data,pdf){
  const my=++token;closeReader();show(true);
  $('#title').textContent=d.name;$('#pages').innerHTML='';$('#load').hidden=false;$('#load').textContent='loading…';
  history.replaceState(null,'','#r-'+d.id);
  try{if(!pdf){if(!data)data=new Uint8Array(await(await Store.getFile(d,t=>$('#load').textContent=t)).arrayBuffer());pdf=await pdfjsLib.getDocument({data}).promise}}
  catch(e){$('#load').textContent=e.message;return}
  if(my!==token)return;
  $('#load').hidden=true;
  cur={...d,pdf,pages:[],secs:[]};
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
  {const x=docs.find(z=>z.id===d.id);if(x)Store.saveDoc({...x,opened:Date.now()})}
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
      m.style.setProperty('--mk',COLORS[v.h.c]||COLORS.y);if(v.h.note)m.classList.add('has');P.append(m);pos=ve}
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
      s.style.cssText=`left:${r.x*100}%;top:${r.y*100}%;width:${r.w*100}%;height:${r.h*100}%;background:${COLORS[h.c]||COLORS.y}`;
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
function dots(box,sel,onpick){box.innerHTML='';for(const k in COLORS){const d=el('button','dot'+(k===sel?' on':''));d.style.background=COLORS[k];d.setAttribute('aria-label','colour '+k);
  d.addEventListener('pointerdown',e=>e.preventDefault());d.onclick=()=>onpick(k);box.append(d)}}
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
async function createHl(withNote){
  if(!pending||!cur)return;const p=pending;pending=null;
  const h={id:gid(),doc:cur.id,page:p.page,y:p.rects[0]?.y||0,rects:p.rects,text:p.text.slice(0,3000),c:color,note:'',t:Date.now()};
  getSelection().removeAllRanges();hideBar();await saveHl(h);if(withNote)openEditor(h.id);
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
  $('#epg').textContent='p.'+h.page;$('#equote').textContent=h.text;$('#equote').style.borderColor=COLORS[eColor];
  $('#etext').value=h.note||'';
  dots($('#edots'),eColor,k=>{eColor=k;$('#equote').style.borderColor=COLORS[k];[...$('#edots').children].forEach((d,i)=>d.classList.toggle('on',Object.keys(COLORS)[i]===k))});
  const del=$('#edel');del.classList.remove('sure');del.textContent='delete';
  $('#sheet').hidden=false;if(matchMedia('(pointer:fine)').matches)$('#etext').focus()}
function closeEditor(save){const h=hls.find(x=>x.id===editing);$('#sheet').hidden=true;
  if(save&&h){const note=$('#etext').value.trim();if(note!==(h.note||'')||eColor!==h.c)saveHl({...h,note,c:eColor})}editing=null}
$('#esave').onclick=()=>closeEditor(true);
$('#sheet').addEventListener('click',e=>{if(e.target.id==='sheet')closeEditor(true)});
$('#edel').onclick=()=>{const b=$('#edel');if(!b.classList.contains('sure')){b.classList.add('sure');b.textContent='really delete?';return}
  const id=editing;$('#sheet').hidden=true;editing=null;delHl(id)};
addEventListener('keydown',e=>{if(e.key==='Escape'){if(!$('#sheet').hidden)closeEditor(true);else closeNotes()}
  if((e.metaKey||e.ctrlKey)&&e.key==='Enter'&&!$('#sheet').hidden)closeEditor(true)});

/* ---------- notes drawer ---------- */
const mine=()=>cur?hls.filter(h=>h.doc===cur.id).sort((a,b)=>a.page-b.page||(a.y||0)-(b.y||0)):[];
function renderNotes(){
  const all=mine();$('#ncount').textContent=all.length;
  const L=$('#nlist');L.innerHTML='';const list=onlyNotes?all.filter(h=>h.note):all;
  if(!list.length){L.append(el('div','empty',onlyNotes?'no notes yet.':'select text on a page to highlight it.'));return}
  for(const h of list){const n=el('div','n');n.append(el('div','pg-l','p.'+h.page));
    const q=el('q',null,h.text);q.style.borderColor=COLORS[h.c]||COLORS.y;n.append(q);
    if(h.note)n.append(el('div','tx',h.note));
    n.onclick=()=>{jump(h);if(innerWidth<1100)closeNotes()};
    n.ondblclick=()=>openEditor(h.id);L.append(n)}
}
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
$('#copy').onclick=async()=>{const md='# '+cur.name+'\n\n'+mine().map(h=>`> ${h.text} (p.${h.page})`+(h.note?'\n\n'+h.note:'')).join('\n\n---\n\n');
  const b=$('#copy');try{await navigator.clipboard.writeText(md);b.textContent='copied'}catch(e){b.textContent='blocked'}setTimeout(()=>b.textContent='copy .md',1600)};

renderLib();
/* ---------- account ---------- */
let acctMode='in',acctMsg='',recovering=false;
function renderAcct(){
  const A=$('#acct');A.innerHTML='';const au=Store.auth;
  if(!au.enabled){A.append(el('div','msg','sync isn’t set up yet — everything is saved on this device.'));return}
  if(recovering){
    const f=el('form'),p=el('input');p.type='password';p.placeholder='new password';p.autocomplete='new-password';p.minLength=6;p.required=true;
    const b=el('div','btns'),go=el('button','pri','set new password');go.type='submit';b.append(go);
    f.append(el('div',null,'choose a new password'),p,b,el('div','msg',acctMsg));
    f.onsubmit=async e=>{e.preventDefault();try{await au.newPassword(p.value);recovering=false;acctMsg='password updated';renderAcct()}catch(x){acctMsg=x.message;renderAcct()}};
    A.append(f);return}
  if(au.user){
    const w=el('div','who'),out=el('button',null,'sign out'),keep=el('button',null,'keep all offline');
    w.append(el('b',null,au.user.email),keep,out);A.append(w);
    keep.onclick=async()=>{keep.disabled=true;try{const n=await Store.keepAllOffline(t=>keep.textContent=t);keep.textContent=n?'all saved':'already saved'}catch(x){keep.textContent='couldn’t finish';status(x.message)}};
    out.onclick=()=>Store.auth.signOut();return}
  if(!navigator.onLine){A.append(el('div','msg','offline — reading still works. sign in when you’re back online to sync.'));return}
  const f=el('form'),em=el('input'),pw=el('input');
  em.type='email';em.placeholder='email';em.autocomplete='email';em.required=true;
  pw.type='password';pw.placeholder='password';pw.autocomplete=acctMode==='up'?'new-password':'current-password';pw.minLength=6;
  const b=el('div','btns'),go=el('button','pri',acctMode==='in'?'sign in':acctMode==='up'?'create account':'send reset link');go.type='submit';b.append(go);
  const sw=el('button','link',acctMode==='in'?'new here? create account':'back to sign in');sw.type='button';
  sw.onclick=()=>{acctMode=acctMode==='in'?'up':'in';acctMsg='';renderAcct()};b.append(sw);
  if(acctMode==='in'){const fg=el('button','link','forgot password');fg.type='button';fg.onclick=()=>{acctMode='reset';acctMsg='';renderAcct()};b.append(fg)}
  f.append(el('div',null,'sign in to sync across your devices'),em);if(acctMode!=='reset')f.append(pw);else pw.required=false;
  f.append(b,el('div','msg',acctMsg));
  f.onsubmit=async e=>{e.preventDefault();go.disabled=true;
    try{if(acctMode==='in'){await Store.auth.signIn(em.value.trim(),pw.value);acctMsg=''}
      else if(acctMode==='up'){const confirm=await Store.auth.signUp(em.value.trim(),pw.value);acctMsg=confirm?'check your email to confirm, then sign in':'';acctMode='in'}
      else{await Store.auth.reset(em.value.trim());acctMsg='reset link sent — open it on this device';acctMode='in'}}
    catch(x){acctMsg=x.message}
    renderAcct()};
  A.append(f);
}
Store.auth.onRecovery=()=>{recovering=true;acctMsg='';renderAcct()};
addEventListener('online',renderAcct);addEventListener('offline',renderAcct);

/* ---------- install + offline ---------- */
if('serviceWorker' in navigator)addEventListener('load',()=>navigator.serviceWorker.register('sw.js').catch(()=>{}));
{const ios=/iphone|ipad|ipod/i.test(navigator.userAgent),standalone=matchMedia('(display-mode: standalone)').matches||navigator.standalone;
 $('#hint').textContent=standalone?'':ios?'tip: in Safari tap Share → Add to Home Screen to use it like an app, offline too.':'tip: install it from your browser menu (Add to Home screen / Install app) to use it offline.'}
init();
}
