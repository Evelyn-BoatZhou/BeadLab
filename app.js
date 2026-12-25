import icons from './vendor/icons.js';
import colors from './vendor/mard.js';
import { convert, dimensions, isolate, newCanvas, palettes, isPhoto, detectFace, faceRect, subjectRect } from './convert.js';
import { tally, beads, chart, sheet, pixels } from './render.js';

const $=id=>document.getElementById(id);
const all=selector=>document.querySelectorAll(selector);
const clamp=(n,min,max)=>Math.max(min,Math.min(n,max));
const samples=[['berry','草莓奶喵'],['sailing','夏日航船'],['tulip','微笑郁金香']];
const defaults={size:48,limit:16,palette:'full',cut:false,smooth:true,photo:false,frame:'full',rect:null};
const svgNS='http://www.w3.org/2000/svg';
function icon(name){
  const svg=document.createElementNS(svgNS,'svg');
  for(const [k,v] of Object.entries({viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-width':1.9,'stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':true}))svg.setAttribute(k,v);
  for(const [tag,attrs] of icons[name]){
    const el=document.createElementNS(svgNS,tag);
    for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);
    svg.append(el);
  }
  return svg;
}
all('[data-icon]').forEach(el=>{
  el.prepend(icon(el.dataset.icon));
  if(el.title&&!el.textContent)el.setAttribute('aria-label',el.title);
});
function element(tag,text,cls){const el=document.createElement(tag);if(text)el.textContent=text;if(cls)el.className=cls;return el;}
function button(text,action,cls){const btn=element('button',text,cls);btn.onclick=action;return btn;}
let toastTimer;
function message(text){
  clearTimeout(toastTimer);$('toast').textContent=text;$('toast').hidden=false;
  toastTimer=setTimeout(()=>$('toast').hidden=true,2800);
}
function modal(title,wide=false){
  $('modalTitle').textContent=title;$('body').replaceChildren();$('dialog').classList.toggle('wide',wide);
  if(!$('dialog').open)$('dialog').showModal();
  return $('body');
}
function closeModal(){$('dialog').close();}
$('close').onclick=closeModal;
$('dialog').onclick=e=>{if(e.target===$('dialog')&&!e.target.matches(':hover'))closeModal()};

let source,original,cutout,grid,settings={...defaults},name,projectId,dirty=false;
let initialSettings=defaults;
let view='bead',tool='move',ink='F2',zoom=1,shiftX=0,shiftY=0;
let history=[],future=[],sliding=false,job=0;
const viewport=$('viewport'),art=$('art'), ctx=art.getContext('2d');
function snapshot(){return {settings:{...settings},grid:{...grid,cells:grid.cells.slice()}};}
function remember(){
  history.push(snapshot());if(history.length>50)history.shift();future=[];dirty=true;
  updateHistory();
}
function updateHistory(){
  $('undo').disabled=!history.length;$('redo').disabled=!future.length;
}
function restore(from,to){
  if(!from.length)return;
  startJob();sliding=false;
  to.push(snapshot());({settings,grid}=from.pop());
  dirty=true;syncSettings();updateHistory();refresh();
}
$('undo').onclick=()=>restore(history,future);$('redo').onclick=()=>restore(future,history);
function syncSettings(){
  $('size').value=settings.size;$('colors').max=Math.min(48,palettes[settings.palette].length);
  $('colors').value=settings.limit;$('palette').value=settings.palette;
  $('cut').checked=settings.cut;$('smooth').checked=settings.smooth;
  $('sizeText').textContent=[grid.w,grid.h].join(' × ');
  $('presets').hidden=!settings.photo||settings.palette==='gray';
  for(const el of all('[data-size]')){
    const active=+el.dataset.size===settings.size&&+el.dataset.limit===settings.limit;
    el.classList.toggle('active',active);el.setAttribute('aria-pressed',String(active));
  }
  for(const btn of all('[data-frame]')){
    btn.classList.toggle('active',btn.dataset.frame===settings.frame);
    btn.setAttribute('aria-pressed',String(btn.dataset.frame===settings.frame));
  }
  $('colorText').textContent=settings.limit+' 色';
  for(const el of [$('colors'),$('size')])el.style.setProperty('--pos',(el.value-el.min)/(el.max-el.min)*100+'%');
}
function swatch(id){const s=element('i',null,'swatch');s.style.background=colors[id];return s;}
function inventory(){
  const counts=tally(grid),n=counts.reduce((s,[,num])=>s+num,0);
  $('dims').textContent=`${grid.w} × ${grid.h} 格`;$('amount').textContent=n.toLocaleString()+' 颗';
  $('total').textContent=`${counts.length} 色 · ${n.toLocaleString()} 颗`;
  $('list').replaceChildren(...counts.map(([id,num])=>{
    const btn=button('',()=>selectInk(id),'material');btn.dataset.code=id;
    btn.title=`选用 ${id} · ${colors[id]}`;
    const info=element('span',id);info.append(element('small',num+' 颗'));
    btn.append(swatch(id),info);return btn;
  }));
  if(!n)$('list').append(element('span','暂无用豆'));
  syncTools();
}
function refresh(){paint();inventory();}
let box,frame;
function layout(){
  if(!grid||!art.width)return;
  const width=viewport.clientWidth,height=viewport.clientHeight;
  const mobile=matchMedia('(max-width:760px)').matches;
  const boundsW=width-(mobile?32:Math.min(184,width*.27));
  const boundsH=height-(mobile?172:194);
  const scale=Math.min(boundsW/art.width,Math.max(160,boundsH)/art.height, (mobile?540:780)/Math.max(art.width,art.height))*zoom;
  const w=scale*art.width,h=scale*art.height;
  shiftX=clamp(shiftX,-(width+w)/2+45,(width+w)/2-45);
  shiftY=clamp(shiftY,-(height+h)/2+120,(height+h)/2-120);
  box={w,h,x:(width-w)/2+shiftX,y:(height-h)/2+shiftY-(mobile?23:0)};
  Object.assign(art.style,{width:w+'px',height:h+'px',left:box.x+'px',top:box.y+'px'});
  $('pct').textContent=Math.round(zoom*100)+'%';$('in').disabled=zoom>=8;$('out').disabled=zoom<=.4;
}
function paint(){
  if(!grid)return;
  const img=view==='original'?original:view==='pixel'?pixels(grid):view==='chart'?chart(grid,Math.min(32,Math.floor(3200/Math.max(grid.w,grid.h)))):beads(grid);
  art.classList.toggle('pixel',view==='pixel');
  art.width=img.width;art.height=img.height;ctx.drawImage(img,0,0);layout();
}
function requestPaint(){if(!frame)frame=requestAnimationFrame(()=>{frame=0;paint()})}
new ResizeObserver(layout).observe(viewport);
function scaleBy(factor,x,y){
  const old=zoom;zoom=clamp(zoom*factor,.4,8);
  if(x!=null){shiftX+=(x-box.x-box.w/2)*(1-zoom/old);shiftY+=(y-box.y-box.h/2)*(1-zoom/old);}
  else{shiftX*=zoom/old;shiftY*=zoom/old;}
  layout();
}
function fit(){zoom=1;shiftX=shiftY=0;layout();}
$('in').onclick=()=>scaleBy(1.25);$('out').onclick=()=>scaleBy(.8);$('fit').onclick=$('pct').onclick=fit;
viewport.onwheel=e=>{
  if(!box)return;e.preventDefault();scaleBy(e.deltaY>0?.9:1/.9,e.offsetX,e.offsetY);
};
function focusMode(){
  const expanded=document.body.classList.toggle('focus');
  $('fullscreen').replaceChildren(icon(expanded?'Minimize':'Maximize'));
  $('fullscreen').title=expanded?'退出专注模式':'专注模式';$('fullscreen').setAttribute('aria-label',$('fullscreen').title);
}
$('fullscreen').onclick=focusMode;
function syncTools(){
  for(const el of all('[data-tool],[data-view],[data-code]')){
    const chosen=el.dataset.tool===tool||el.dataset.view===view;
    el.classList.toggle('active',chosen);el.classList.toggle('chosen',tool==='draw'&&el.dataset.code===ink);
    el.setAttribute('aria-pressed',String(chosen||el.classList.contains('chosen')));
  }
  $('ink').firstElementChild.style.background=colors[ink];$('ink').title='画笔颜色 '+ink;
  viewport.classList.toggle('edit',tool!=='move');
}
function mode(next){
  view=next;if(view==='original')tool='move';syncTools();paint();
}
function setTool(next){tool=next;if(tool!=='move'&&view==='original')mode('bead');syncTools();}
function selectInk(id){ink=id;setTool('draw');}
all('[data-tool]').forEach(el=>el.onclick=()=>setTool(el.dataset.tool));
all('[data-view]').forEach(el=>el.onclick=()=>mode(el.dataset.view));
$('ink').onclick=()=>{
  const panel=modal('画笔色卡 · MARD',true), set=element('div',null,'colors');
  for(const id of palettes[settings.palette]){
    const btn=button(id,()=>{selectInk(id);closeModal()},id===ink?'active':'');btn.prepend(swatch(id));btn.title=colors[id];set.append(btn);
  }
  panel.append(set);
};
function readImage(blob){
  return new Promise((resolve,reject)=>{
    const image=new Image(),url=URL.createObjectURL(blob);
    image.onload=()=>{URL.revokeObjectURL(url);resolve(image)};
    image.onerror=()=>{URL.revokeObjectURL(url);reject(new Error('decode'))};image.src=url;
  });
}
let waitTimer;
const skip=button('跳过',()=>stopWaiting(false));
$('loading').append(skip);
function finishWaiting(){
  clearTimeout(waitTimer);$('loading').hidden=true;
}
function startJob(){finishWaiting();return ++job;}
function stopWaiting(timedOut=false){
  if($('loading').hidden)return;
  startJob();syncSettings();
  if(timedOut)message('AI 加载较慢，已保留当前图纸，可稍后重试');
}
function busy(text){
  $('loading').querySelector('span').textContent=text;$('loading').hidden=false;
  clearTimeout(waitTimer);waitTimer=setTimeout(()=>stopWaiting(true),45000);
}
async function enhancePhoto(ticket,image,prefs){
  busy('图纸已生成，AI 正在分析…');
  try{
    // Let the full-frame preview paint before starting the optional AI work.
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    if(ticket!==job)return;
    const face=await detectFace(image);if(ticket!==job||!face)return;
    busy('图纸已生成，AI 正在提取人像…');
    const mask=await isolate(image);if(ticket!==job)return;
    const alpha=mask.getContext('2d').getImageData(Math.floor(face.x),Math.floor(face.y),1,1).data[3];
    const next={...prefs,face};
    if(alpha>120)Object.assign(next,{frame:'subject',cut:true,rect:subjectRect(mask),size:120,limit:28});
    const pattern=convert(next.cut?mask:image,next);
    if(!pattern.cells.some(Boolean))return;
    cutout=mask;grid=pattern;settings=next;initialSettings={...next};
    syncSettings();refresh();
  }catch{
    if(ticket===job)message('AI 暂不可用，已保留原构图图纸');
  }finally{if(ticket===job)finishWaiting();}
}
async function openImage(blob,fileName,saved){
  const ticket=startJob();
  try{
    if(!blob.size||blob.size>32*1024*1024){message('请选择不超过 32 MB 的图片');return;}
    const image=await readImage(blob);if(ticket!==job)return;
    const [w,h]=dimensions(image,Math.min(2400,Math.max(image.width,image.height)));
    const normalized=newCanvas(w,h);normalized.getContext('2d').drawImage(image,0,0,w,h);
    const prefs={...defaults,...saved?.settings};
    if(!saved&&isPhoto(normalized))Object.assign(prefs,{size:104,limit:24,photo:true});
    const pattern=saved?.grid||convert(normalized,prefs);
    original=normalized;source=blob;cutout=null;settings=prefs;grid=pattern;
    initialSettings=saved?.initialSettings||(!saved?{...prefs}:{...defaults,photo:prefs.photo,face:prefs.face});
    projectId=saved?.id;name=saved?.name||fileName.replace(/\.[^.]*$/,'').slice(0,40)||'未命名作品';
    $('title').textContent=name;$('filename').textContent=fileName;$('filename').title=fileName;
    $('resolution').textContent=`${image.width} × ${image.height} px`;
    const thumb=newCanvas(...dimensions(normalized,140));thumb.getContext('2d').drawImage(normalized,0,0,thumb.width,thumb.height);
    $('thumb').src=thumb.toDataURL();
    history=[];future=[];sliding=false;dirty=false;tool='move';view=prefs.photo?'pixel':'bead';ink=palettes[prefs.palette].includes('F2')?'F2':'H7';
    updateHistory();syncSettings();fit();refresh();closeModal();$('startup')?.remove();
    if(prefs.photo&&!saved)enhancePhoto(ticket,normalized,prefs);
  }catch(error){if(ticket===job){console.error(error);message('无法读取这张图片，请换用 PNG、JPEG 或 WebP 格式');}}
}
async function sample([id,title]){
  const ticket=startJob();
  try{
    const res=await fetch('./'+id+'.png');if(!res.ok)throw new Error('SAMPLE_LOAD');
    const blob=await res.blob();if(ticket===job)await openImage(blob,title+'.png');
  }catch{if(ticket===job){
    if($('startup'))$('startup').textContent='示例加载失败，请直接上传图片';
    else message('示例加载失败，仍可上传自己的图片');
  }}
}
function importFile(file){
  if(!file)return;
  if(!/^image\/(jpeg|png|webp|gif|bmp|avif)$/i.test(file.type)){message('请选择 PNG、JPG、WebP、GIF、BMP 或 AVIF 图片');return;}
  replaceProject(()=>openImage(file,file.name));
}
$('upload').onclick=$('thumb').onclick=()=>$('file').click();
$('file').onchange=e=>{importFile(e.target.files[0]);e.target.value=''};
document.ondragover=e=>{e.preventDefault();if(!$('dialog').open)$('drop').hidden=false;};
document.ondragleave=e=>{if(!e.relatedTarget)$('drop').hidden=true;};
document.ondrop=e=>{e.preventDefault();$('drop').hidden=true;if(!$('dialog').open)importFile(e.dataTransfer.files[0]);};
document.onpaste=e=>{if(!$('dialog').open&&e.clipboardData.files.length)importFile(e.clipboardData.files[0]);};

async function change(next,group=false){
  if(!original)return;
  const ticket=startJob();
  next.limit=Math.min(next.limit,palettes[next.palette].length);
  try{
    if(next.frame==='portrait'&&!next.face){
      busy('正在定位人脸…');
      next.face=await detectFace(original);if(ticket!==job)return;
      if(!next.face){syncSettings();message('没有找到清晰的人脸，可试试 AI 主体');return;}
    }
    if((next.cut||next.frame==='subject'&&!next.rect)&&!cutout){
      busy('正在提取主体…');
      const result=await isolate(original);if(ticket!==job)return;
      cutout=result;
    }
    if(next.frame==='portrait')next.rect=faceRect(original,next.face);
    if(next.frame==='subject'&&!next.rect)next.rect=subjectRect(cutout);
    const pattern=convert(next.cut?cutout:original,next);
    if(next.cut&&!pattern.cells.some(Boolean))throw new Error('NO_SUBJECT');
    if(!sliding)remember();sliding=group;
    if(next.frame!==settings.frame)fit();
    grid=pattern;settings=next;
    if(!palettes[next.palette].includes(ink))ink='H7';
    if(view==='original')view='bead';
    syncSettings();refresh();
  }catch(error){
    if(ticket!==job)return;
    console.error(error);syncSettings();message(error.message==='NO_SUBJECT'?'未识别到明显主体，已保留原图':'转换失败，请重试');
  }finally{if(ticket===job)finishWaiting();}
}
for(const [id,key] of [['size','size'],['colors','limit']]){
  $(id).oninput=e=>change({...settings,[key]:+e.target.value},true);
  $(id).onchange=()=>sliding=false;
}
for(const id of ['palette','smooth','cut'])$(id).onchange=e=>change({...settings,[id]:id==='palette'?e.target.value:e.target.checked});
all('[data-frame]').forEach(btn=>btn.onclick=()=>{
  const frame=btn.dataset.frame;
  if(frame===settings.frame){stopWaiting();return;}
  change({...settings,frame,rect:null,cut:frame==='subject'||(frame==='portrait'&&settings.cut),photo:settings.photo||frame==='portrait'});
});
all('[data-size]').forEach(btn=>btn.onclick=()=>{
  if(btn.classList.contains('active'))return;
  change({...settings,size:+btn.dataset.size,limit:+btn.dataset.limit});
});
$('reset').onclick=()=>{fit();change({...initialSettings})};
sample(samples[0]);
const fingers=new Map();let stroke=false,lastCell=null,pinch=0;
function position(e){
  const bounds=viewport.getBoundingClientRect();return {x:e.clientX-bounds.left,y:e.clientY-bounds.top};
}
function cellAt({x,y}){
  if(!box||x<box.x||x>=box.x+box.w||y<box.y||y>=box.y+box.h)return null;
  const col=Math.floor((x-box.x)*grid.w/box.w),row=Math.floor((y-box.y)*grid.h/box.h);
  return {col,row,i:row*grid.w+col};
}
function drawTo(cell){
  if(!cell){lastCell=null;return;}
  const from=lastCell||cell, dx=cell.col-from.col,dy=cell.row-from.row;
  const steps=Math.max(1,Math.abs(dx),Math.abs(dy)),id=tool==='erase'?null:ink;
  for(let step=0;step<=steps;step++){
    const i=Math.round(from.row+step*dy/steps)*grid.w+Math.round(from.col+step*dx/steps);
    if(grid.cells[i]===id)continue;
    if(!stroke){stopWaiting();remember();stroke=true;}
    grid.cells[i]=id;
  }
  lastCell=cell;if(stroke)requestPaint();
}
function span(){const [a,b]=fingers.values();return Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))}
viewport.onpointerdown=e=>{
  if(!grid||e.button!==0)return;
  viewport.setPointerCapture(e.pointerId);$('hover').hidden=true;
  const point=position(e),cell=cellAt(point);fingers.set(e.pointerId,point);
  if(fingers.size>1){pinch=span();return;}
  if(tool==='pick'){
    if(cell&&grid.cells[cell.i])selectInk(grid.cells[cell.i]);
    fingers.delete(e.pointerId);return;
  }
  if(tool!=='move')drawTo(cell);
};
viewport.onpointermove=e=>{
  const point=position(e),prev=fingers.get(e.pointerId),cell=cellAt(point);
  if(!prev){
    const tip=$('hover');tip.hidden=!cell||view==='original'||(view==='bead'&&tool==='move')||e.pointerType!=='mouse';
    if(!tip.hidden){
      tip.textContent=`${cell.col+1}, ${cell.row+1} · ${grid.cells[cell.i]||'空'}`;
      tip.style.left=Math.min(viewport.clientWidth-115,point.x+14)+'px';tip.style.top=Math.max(4,point.y-36)+'px';
    }
    return;
  }
  fingers.set(e.pointerId,point);
  if(fingers.size>1){
    const [a,b]=fingers.values(),next=span();scaleBy(next/pinch,(a.x+b.x)/2,(a.y+b.y)/2);pinch=next;
  }else if(tool==='move'){
    shiftX+=point.x-prev.x;shiftY+=point.y-prev.y;layout();
  }else if(!pinch)drawTo(cell);
};
viewport.onpointerleave=()=>$('hover').hidden=true;
viewport.onpointerup=viewport.onpointercancel=viewport.onlostpointercapture=e=>{
  fingers.delete(e.pointerId);
  if(!fingers.size){if(stroke)inventory();stroke=false;pinch=0;lastCell=null;}
};
document.onkeydown=e=>{
  if($('dialog').open)return;
  if(e.key==='Escape'&&document.body.classList.contains('focus'))focusMode();
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){
    e.preventDefault();$(e.shiftKey?'redo':'undo').click();
  }
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){e.preventDefault();$('save').click();}
};
function storeProject(action,value){
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open('BeadLab',1);req.onerror=()=>reject(req.error);
    req.onupgradeneeded=()=>req.result.createObjectStore('projects',{keyPath:'id'});
    req.onsuccess=()=>{
      const db=req.result,tx=db.transaction('projects',action.startsWith('get')?'readonly':'readwrite');
      const store=tx.objectStore('projects'),request=action==='getAll'?store.getAll():store[action](value);
      tx.oncomplete=()=>{db.close();resolve(request.result)};
      tx.onabort=()=>{db.close();reject(tx.error)};
    };
  });
}
function confirmation(title,text,ok,action){
  const panel=modal(title),buttons=element('div',null,'form');
  buttons.append(button('取消',closeModal,'outline'),button(ok,()=>{closeModal();action()},'primary'));
  panel.append(element('p',text),buttons);
}
function replaceProject(action){
  if(dirty)confirmation('切换作品','当前作品有未保存的修改，继续后会丢失这些修改。','继续切换',action);
  else action();
}
function naming(save){
  if(!grid)return;
  if(save)stopWaiting();
  const panel=modal(save?'保存作品':'重命名作品'),form=element('form'),field=element('input',null,'field');
  field.setAttribute('aria-label','作品名称');field.maxLength=40;field.value=name;field.required=true;
  const buttons=element('div',null,'form'),submit=element('button',save?'保存':'确定','primary');
  const cancel=button('取消',closeModal,'outline');cancel.type='button';buttons.append(cancel,submit);form.append(field,buttons);panel.append(form);field.select();
  form.onsubmit=async e=>{
    e.preventDefault();const next=field.value.trim();if(!next){field.focus();return;}
    if(save){
      submit.disabled=true;
      try{
        // LAN HTTP pages may not expose randomUUID, but can still generate local IDs.
        const id=projectId||crypto.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,'0')).join('');
        const thumb=beads(grid,Math.max(2,Math.ceil(200/Math.max(grid.w,grid.h)))).toDataURL();
        await storeProject('put',{id,updated:Date.now(),name:next,thumb,source,initialSettings,fileName:$('filename').textContent,...snapshot()});
        projectId=id;dirty=false;message('已保存到本机的「我的作品」');
      }catch{submit.disabled=false;field.setCustomValidity('本机存储不可用或已满，请先导出图纸');field.reportValidity();field.oninput=()=>field.setCustomValidity('');return;}
    }else if(next!==name)dirty=true;
    name=next;$('title').textContent=next;closeModal();
  };
}
$('save').onclick=()=>naming(true);$('rename').onclick=()=>naming(false);
function gallery(entries,saved){
  const panel=modal(saved?'我的作品':'灵感图库',true),list=element('div',null,'gallery');
  if(!entries.length){panel.append(element('p','这台设备上还没有保存的作品','empty'));return;}
  entries.forEach(item=>{
    const card=element('article'),image=element('img');
    image.src=saved?item.thumb:item[0]+'.png';image.alt='';
    const title=saved?item.name:item[1];
    const choose=button('',()=>replaceProject(()=>saved?openImage(item.source,item.fileName,item):sample(item)),'sample');
    choose.append(image,element('span',title));choose.title=title;card.append(choose);
    if(saved){
      const del=button('',()=>confirmation('删除作品',`确定删除「${title}」吗？`,'删除',async()=>{
        try{await storeProject('delete',item.id);if(item.id===projectId){projectId=null;dirty=true;}$('projects').click();}
        catch{message('删除失败，请重试');}
      }),'icon trash');
      del.append(icon('Trash2'));del.title='删除作品';del.setAttribute('aria-label','删除作品');card.append(del);
    }
    list.append(card);
  });
  panel.append(list);
}
$('examples').onclick=()=>gallery(samples,false);
$('projects').onclick=async()=>{
  try{const entries=await storeProject('getAll');gallery(entries.sort((a,b)=>b.updated-a.updated),true);}
  catch{message('无法读取本机作品');}
};
$('studio').onclick=()=>{mode('bead');fit();};
function download(blob,fileName){
  if(!blob){message('导出失败，请降低图纸尺寸后再试');return;}
  const url=URL.createObjectURL(blob),a=element('a');a.href=url;
  a.download=fileName.replace(/[\\/:*?"<>|]/g,'_');document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}
$('export').onclick=()=>{
  if(!grid||!grid.cells.some(Boolean)){message('画布中还没有拼豆');return;}
  stopWaiting();
  const panel=modal('导出作品'),list=element('div',null,'options');
  const choices=[['Grid3x3','色号图纸','PNG',()=>sheet(grid,name)],['FileImage','拼豆效果图','PNG',()=>beads(grid)],['Grid2x2','纯色像素图','PNG',()=>pixels(grid,Math.floor(2400/Math.max(grid.w,grid.h)))],['FileSpreadsheet','用豆清单','CSV']];
  for(const [glyph,label,ext,render] of choices){
    const opt=button('',()=>{
      const fileName=`${name}-${label}.${ext.toLowerCase()}`;
      if(render)render().toBlob(blob=>download(blob,fileName),'image/png');
      else{
        const lines=tally(grid).map(([id,n])=>`MARD,${id},${colors[id]},${n}`);
        const csv=['\ufeff品牌,色号,参考颜色,颗数',...lines].join('\r\n');
        download(new Blob([csv],{type:'text/csv;charset=utf-8'}),fileName);
      }
      closeModal();
    });
    opt.append(icon(glyph),element('span',label),element('small',ext));list.append(opt);
  }
  panel.append(list);
};
