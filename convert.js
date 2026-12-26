import { buildPaletteSync, utils, conversion } from './vendor/image-q.mjs';
import colors from './vendor/mard.js';

export const palettes = {
  full: Object.keys(colors),
  basic: 'A1 A4 A6 A7 A10 A17 B5 B7 B9 B11 B16 B17 B25 C2 C4 C6 C9 C12 C15 D2 D5 D8 D11 E2 E4 E7 E12 F2 F5 F7 F12 F14 F24 G1 G3 G5 G8 G11 G14 G17 H2 H1 H3 H4 H5 H6 H7 H12'.split(' '),
  gray: 'H2 H17 H1 H3 H4 H5 H6 H7'.split(' ')
};
export const rgb = code => colors[code].match(/\w\w/g).map(pair=>parseInt(pair,16));
const lab = (r,g,b) => Object.values(conversion.rgb2lab(r,g,b));
const refs = Object.fromEntries(palettes.full.map(code=>[code,lab(...rgb(code))]));
const distance = (a,b) => 1.5*(a[0]-b[0])**2+(a[1]-b[1])**2+(a[2]-b[2])**2;

export function dimensions(image,size){
  const scale=size/Math.max(image.width,image.height);
  return [Math.max(1,Math.round(image.width*scale)),Math.max(1,Math.round(image.height*scale))];
}
export function newCanvas(w,h){
  const canvas=document.createElement('canvas'); canvas.width=w; canvas.height=h;
  return canvas;
}

function nearest(point,options){
  let best=Infinity,match;
  for(const id of options){
    const cost=distance(point,refs[id]);
    if(cost<best){match=id;best=cost;}
  }
  return match;
}

function choosePalette(pixels,counts,limit,options){
  const ids=Object.keys(counts);
  if(ids.length<=limit) return ids;
  // Learn the dominant colors, then fit the discrete palette to the occupied cells.
  const source=utils.PointContainer.fromUint8Array(Uint8Array.from(pixels), pixels.length/4,1);
  const learned=buildPaletteSync([source],{paletteQuantization:'neuquant-float',colors:limit})
    .getPointContainer().getPointArray();
  const picks=new Set(learned.map(({r,g,b})=>nearest(lab(r,g,b),ids)));
  while(picks.size<limit){
    let best=-1, extra;
    for(const id of ids){
      if(picks.has(id)) continue;
      const cost=distance(refs[id],refs[nearest(refs[id],picks)])*counts[id];
      if(cost>best){best=cost; extra=id;}
    }
    picks.add(extra);
  }
  for(let pass=0;pass<3;pass++){
    const clusters=new Map([...picks].map(id=>[id,[0,0,0]]));
    const weights={};
    for(const id of ids){
      const key=nearest(refs[id],picks), sum=clusters.get(key);
      weights[key]=(weights[key]||0)+counts[id];
      refs[id].forEach((v,i)=>sum[i]+=v*counts[id]);
    }
    for(const [key,sum] of clusters){
      if(!weights[key])continue;
      const next=nearest(sum.map(v=>v/weights[key]),options);
      if(!picks.has(next)){picks.delete(key);picks.add(next);}
    }
  }
  return [...picks];
}

function photoPoints(image,rect,w,h,face){
  // Pool 4 x 4 subpixels ourselves, ignoring transparent background in edge cells.
  const ctx=newCanvas(w*4,h*4).getContext('2d');
  ctx.imageSmoothingQuality='high';
  ctx.drawImage(image,rect.x,rect.y,rect.width,rect.height,0,0,w*4,h*4);
  const data=ctx.getImageData(0,0,w*4,h*4).data,raw=[],weights=[];
  const faceWidth=face?.w*w/rect.width;
  const eyes=face?.eyes?.map(({x,y})=>({x:(x-rect.x)*w/rect.width,y:(y-rect.y)*h/rect.height}));
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    let alpha=0,r=0,g=0,b=0,dark=255,light=0;
    for(let j=0;j<4;j++)for(let k=0;k<4;k++){
      const idx=((4*y+j)*4*w+4*x+k)*4,a=data[idx+3]/255;
      alpha+=a;r+=a*data[idx];g+=a*data[idx+1];b+=a*data[idx+2];
      if(a>.6){const l=.299*data[idx]+.587*data[idx+1]+.114*data[idx+2];dark=Math.min(dark,l);light=Math.max(light,l);}
    }
    const px=rect.x+(x+.5)*rect.width/w,py=rect.y+(y+.5)*rect.height/h;
    const facial=face&&((px-face.x)/face.w)**2+((py-face.y)/face.h)**2<.39;
    weights.push(facial?3.2:1);
    if(alpha<7.2){raw.push(null);continue;}
    // Keep the brighter side of high-contrast facial features after downsampling.
    const mean=(.299*r+.587*g+.114*b)/alpha;
    let bias=facial&&light-dark>55?Math.min(24,(light-mean)*.23):0;
    const eye=eyes?.some(p=>Math.abs(p.x-x-.5)<Math.max(.5,faceWidth*.15)&&Math.abs(p.y-y-.5)<Math.max(.5,faceWidth*.10));
    if(eye&&faceWidth<20&&light-dark>48)bias=Math.max(-48,(dark-mean)*.54);
    raw.push([r/alpha+bias,g/alpha+bias,b/alpha+bias]);
  }
  // Resolve a narrow eye against its surroundings using only the local light range.
  for(const eye of eyes||[]){
    if(faceWidth<4||faceWidth>52)continue;
    const x=Math.floor(eye.x),y=Math.floor(eye.y);
    if(x<1||x>=w-1||y<1||y>=h-1)continue;
    const luminance=q=>q[0]*.299+q[1]*.587+q[2]*.114;
    const i=y*w+x;
    const samples=[i-1,i,i+1,i-w,i+w].map(j=>raw[j]).filter(Boolean);
    if(!raw[i]||samples.length<5)continue;
    const values=samples.map(luminance),lo=Math.min(...values),hi=Math.max(...values);
    if(hi-lo<24)continue;
    const contrast=faceWidth<18?1:.6;
    const center=values[1];
    if(center>hi-8&&faceWidth>18)continue;
    const offset=Math.min(0,(lo-center)*.75-22)*contrast;
    raw[i]=raw[i].map(v=>Math.max(0,v+offset));weights[i]=7;
    for(const j of [i-1,i+1]){
      const l=luminance(raw[j]);
      if(l>lo+10)raw[j]=raw[j].map(v=>v+Math.min(36,(hi-l)*.45+12)*contrast);
    }
  }
  const points=raw.map((p,i)=>{
    if(!p)return null;
    const sum=[0,0,0];let count=0;
    for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
      if(i%w+dx<0||i%w+dx>=w||(!dx&&!dy))continue;
      const q=raw[i+dy*w+dx];if(!q)continue;
      for(let k=0;k<3;k++)sum[k]+=q[k];count++;
    }
    const luma=p[0]*.299+p[1]*.587+p[2]*.114;
    const surround=count?(.299*sum[0]+.587*sum[1]+.114*sum[2])/count:luma;
    const facial=weights[i]>1,detail=luma-surround,cap=facial?23:16;
    const delta=Math.max(-cap,Math.min(cap,detail*(facial?.48:.35)));
    const lift=facial?Math.max(0,13*Math.sin(luma*Math.PI/255)):0;
    return lab(...p.map(v=>Math.min(255,Math.max(0,Math.round(v+lift+delta+(v-luma)*(facial?-.06:.08))))));
  });
  return {points,weights};
}

function photoPalette(points,weights,limit,options){
  const groups=new Map();
  points.forEach((p,i)=>{
    if(!p)return;
    const key=Math.round(p[0]/4)*10000+Math.round(p[1]/5)*100+Math.round(p[2]/5);
    if(!groups.has(key))groups.set(key,{mean:[0,0,0],count:0});
    const bin=groups.get(key),weight=weights[i];
    bin.count+=weight;
    for(let k=0;k<3;k++)bin.mean[k]+=p[k]*weight;
  });
  if(!groups.size)return [];
  const samples=[],importance=[];
  for(const {mean,count} of groups.values()){
    const point=mean.map(v=>v/count);samples.push(point);
    const chroma=Math.hypot(point[1],point[2]);
    importance.push(count**.8*(1+Math.min(1.5,chroma/40))*(point[0]>90?2:1));
  }
  // Optimize directly over the available bead colors; each new color must reduce
  // the error of something already on the board. Flat backgrounds saturate early.
  const cost=options.map(id=>Float32Array.from(samples,(p,i)=>distance(p,refs[id])*importance[i]));
  const best=new Float64Array(samples.length).fill(Infinity),selected=[];
  const extremes=samples.filter(p=>p[0]>90&&Math.hypot(p[1],p[2])<16);
  if(limit>=6&&extremes.length){
    const highlight=nearest(extremes.reduce((a,b)=>a[0]>b[0]?a:b),options);
    const idx=options.indexOf(highlight);selected.push(highlight);best.set(cost[idx]);cost[idx]=null;
  }
  for(let step=selected.length;step<limit;step++){
    let bestLoss=Infinity,index=-1;
    for(let j=0;j<cost.length;j++){
      const row=cost[j];if(!row)continue;
      let loss=0;
      for(let i=0;i<best.length;i++)loss+=Math.min(row[i],best[i]);
      if(loss<bestLoss){bestLoss=loss;index=j;}
    }
    if(index<0)break;
    const row=cost[index];let changed=false;
    for(let i=0;i<best.length;i++)if(row[i]<best[i]){best[i]=row[i];changed=true;}
    if(!changed)break;
    selected.push(options[index]);cost[index]=null;
  }
  return selected;
}

export function convert(image,settings){
  const {size,limit,palette,smooth}=settings;
  const rect=settings.rect||{x:0,y:0,width:image.width,height:image.height};
  const [w,h]=dimensions(rect,size);
  if(settings.photo){
    const {points,weights}=photoPoints(image,rect,w,h,settings.face);
    const selected=photoPalette(points,weights,limit,palettes[palette]);
    const cells=points.map(p=>p?nearest(p,selected):null);
    if(settings.cut&&smooth)removeSpecks(cells,w,h);
    return finish(w,h,cells,smooth,weights);
  }
  const ctx=newCanvas(w,h).getContext('2d');
  ctx.imageSmoothingQuality='high';ctx.drawImage(image,rect.x,rect.y,rect.width,rect.height,0,0,w,h);
  const data=ctx.getImageData(0,0,w,h).data;
  const refsForSet=palettes[palette],pixels=[],counts={},points=[],initial=[];
  for(let i=0;i<data.length;i+=4){
    if(data[i+3]<100){points.push(null);initial.push(null);continue;}
    const r=data[i],g=data[i+1],b=data[i+2];
    const point=lab(r,g,b), id=nearest(point,refsForSet);
    points.push(point);initial.push(id);counts[id]=(counts[id]||0)+1;
    pixels.push(r,g,b,255);
  }
  const selected=choosePalette(pixels,counts,limit,refsForSet);
  const cells=Object.keys(counts).length<=limit?initial:points.map(point=>point?nearest(point,selected):null);
  return finish(w,h,cells,smooth);
}

function removeSpecks(cells,w,h){
  const visited=new Uint8Array(cells.length),groups=[];
  let largest=0;
  for(let start=0;start<cells.length;start++){
    if(visited[start]||!cells[start])continue;
    const queue=[start];visited[start]=1;
    for(let k=0;k<queue.length;k++){
      const i=queue[k];
      for(const j of [i-w,i+w,i%w?i-1:-1,i%w<w-1?i+1:-1]){
        if(!cells[j]||visited[j])continue;
        visited[j]=1;queue.push(j);
      }
    }
    groups.push(queue);largest=Math.max(largest,queue.length);
  }
  const threshold=Math.min(w*h*.003,largest*.005);
  for(const group of groups)if(group.length<=threshold)for(const i of group)cells[i]=null;
}

function finish(w,h,cells,smooth,weights){
  if(!smooth)return {w,h,cells};
  // Only absorb isolated low-contrast pixels. Preserve tiny highlights and dark linework.
  const cleaned=cells.map((id,i)=>{
    if(!id||weights?.[i]>1||i%w===0||i%w===w-1||i<w||i>=w*(h-1))return id;
    const around={};
    for(const off of [-w-1,-w,1-w,-1,1,w-1,w,w+1]){
      const n=cells[i+off];if(n)around[n]=(around[n]||0)+1;
    }
    if(around[id])return id;
    return Object.keys(around).find(k=>around[k]>=5&&distance(refs[id],refs[k])<550)||id;
  });
  return {w,h,cells:cleaned};
}

let runtime;
const models=new Map();
async function loadModel(file){
  if(!window.ort)await (runtime??=new Promise((resolve,reject)=>{
    const script=document.createElement('script');
    script.src='./vendor/ort.wasm.min.js';script.onload=resolve;script.onerror=()=>{runtime=null;reject(new Error('MODEL_LOAD'))};document.head.append(script);
  }));
  ort.env.wasm.numThreads=1;
  ort.env.wasm.wasmPaths=new URL('./vendor/',location.href).href;
  if(!models.has(file))models.set(file,ort.InferenceSession.create('./vendor/'+file,{executionProviders:['wasm']})
    .catch(error=>{models.delete(file);throw error}));
  return models.get(file);
}

// U²-Net's fused mask can miss clothing even when intermediate scales agree.
// Grow only from confident foreground, without accepting isolated background.
function subjectAlpha(result,names,n){
  const main=result[names[0]].data;
  let low=1,high=0;
  for(const v of main){low=Math.min(low,v);high=Math.max(high,v);}
  if(high-low<.02)throw new Error('NO_SUBJECT');
  const alpha=new Uint8ClampedArray(n*n);
  const [detail,mid,coarse]=names.slice(2,5).map(name=>result[name].data);
  const valid=coarse&&[detail,mid,coarse].every(map=>map.length===main.length);
  const pending=new Uint8Array(n*n),queue=new Int32Array(n*n);
  let end=0;
  for(let i=0;i<main.length;i++){
    const p=(main[i]-low)/(high-low);
    alpha[i]=255*(p-.25)*2;
    if(!valid)continue;
    if(p>=.5){
      queue[end++]=i;
      alpha[i]=Math.max(alpha[i],255*(p-.16)*3);
    }else if(p>=.128){
      // Require some primary evidence even when the coarse map is strong.
      const support=.2*detail[i]+.5*mid[i]+.3*coarse[i];
      const score=Math.max(p,Math.min(2.5*p,.38*p+.62*support));
      if(score>=.32)pending[i]=Math.min(255,Math.round(255*(score-.16)*3));
    }
  }
  function attach(i){
    if(!pending[i])return;
    alpha[i]=pending[i];pending[i]=0;queue[end++]=i;
  }
  for(let i=0;i<end;i++){
    const k=queue[i];
    if(k%n)attach(k-1);
    if(k%n<n-1)attach(k+1);
    if(k>=n)attach(k-n);
    if(k+n<main.length)attach(k+n);
  }
  return alpha;
}

export async function isolate(image){
  const net=await loadModel('u2netp.onnx'), n=320, area=n*n;
  const mask=newCanvas(n,n),ctx=mask.getContext('2d');
  ctx.fillStyle='#fff';ctx.fillRect(0,0,n,n);ctx.drawImage(image,0,0,n,n);
  const frame=ctx.getImageData(0,0,n,n), input=new Float32Array(area*3);
  const mean=[.485,.456,.406],dev=[.229,.224,.225];
  for(let i=0;i<area;i++)for(let c=0;c<3;c++) input[c*area+i]=(frame.data[i*4+c]/255-mean[c])/dev[c];
  const result=await net.run({[net.inputNames[0]]:new ort.Tensor('float32',input,[1,3,n,n])});
  const alpha=subjectAlpha(result,net.outputNames,n);
  for(let i=0;i<area;i++)frame.data[4*i+3]=alpha[i];
  ctx.putImageData(frame,0,0);
  const out=newCanvas(image.width,image.height),dest=out.getContext('2d');
  dest.drawImage(image,0,0);dest.globalCompositeOperation='destination-in';dest.drawImage(mask,0,0,out.width,out.height);
  return out;
}

export async function detectFace(image){
  const net=await loadModel('bead-yunet.onnx'), n=640, area=n*n;
  const ctx=newCanvas(n,n).getContext('2d'), scale=n/Math.max(image.width,image.height);
  ctx.drawImage(image,0,0,image.width*scale,image.height*scale);
  const src=ctx.getImageData(0,0,n,n).data,input=new Float32Array(3*area);
  for(let i=0;i<area;i++)for(let j=0;j<3;j++)input[area*j+i]=src[4*i+2-j];
  const output=await net.run({input:new ort.Tensor('float32',input,[1,3,n,n])});
  let best=null,rank=0;
  // YuNet predicts center offsets and log sizes for each of three feature maps.
  for(const stride of [8,16,32]){
    const cls=output['cls_'+stride].data,obj=output['obj_'+stride].data,box=output['bbox_'+stride].data;
    const cols=n/stride, k=stride/scale;
    for(let i=0;i<cls.length;i++){
      const confidence=Math.sqrt(Math.max(0,cls[i])*Math.max(0,obj[i]));
      if(confidence<.72)continue;
      const x=(i%cols+box[i*4])*k,y=(Math.floor(i/cols)+box[i*4+1])*k;
      const w=Math.exp(box[i*4+2])*k,h=Math.exp(box[i*4+3])*k;
      const score=confidence**3*Math.sqrt(w*h);
      if(score>rank&&x>0&&y>0&&x<image.width&&y<image.height){
        const landmarks=output['kps_'+stride].data;
        const eyes=[0,2].map(offset=>({x:(i%cols+landmarks[i*10+offset])*k,
          y:(Math.floor(i/cols)+landmarks[i*10+offset+1])*k}));
        rank=score;best={x,y,w,h,eyes};
      }
    }
  }
  return best;
}

export function faceRect(image,face){
  const side=Math.min(image.width,image.height,Math.max(face.w*3.3,face.h*2.85));
  return {x:Math.round(Math.max(0,Math.min(image.width-side,face.x-side*.5))),
    y:Math.round(Math.max(0,Math.min(image.height-side,face.y-side*.34))),width:Math.round(side),height:Math.round(side)};
}

export function subjectRect(mask){
  const [w,h]=dimensions(mask,480),ctx=newCanvas(w,h).getContext('2d');
  ctx.drawImage(mask,0,0,w,h);
  const pixels=ctx.getImageData(0,0,w,h).data;
  let x0=w,x1=-1,y0=h,y1=-1;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(pixels[4*(y*w+x)+3]>115){
    x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);
  }
  if(x1<0||(x1-x0+1)*(y1-y0+1)<w*h*.01)throw new Error('NO_SUBJECT');
  const pad=Math.max(2,Math.round(Math.max(x1-x0,y1-y0)*.025));
  const x=Math.max(0,Math.floor((x0-pad)*mask.width/w)),y=Math.max(0,Math.floor((y0-pad)*mask.height/h));
  return {x,y,width:Math.min(mask.width,Math.ceil((x1+1+pad)*mask.width/w))-x,
    height:Math.min(mask.height,Math.ceil((y1+1+pad)*mask.height/h))-y};
}

export function isPhoto(image){
  if(Math.max(image.width,image.height)<160)return false;
  const [w,h]=dimensions(image,96),ctx=newCanvas(w,h).getContext('2d');
  ctx.imageSmoothingEnabled=false;ctx.drawImage(image,0,0,w,h);
  const data=ctx.getImageData(0,0,w,h).data, bins=new Set();
  let transitions=0,visible=0;
  for(let i=4;i<data.length;i+=4){
    if(data[i+3]<128)continue;
    visible++;bins.add((data[i]>>3)*1024+(data[i+1]>>3)*32+(data[i+2]>>3));
    const diff=Math.abs(data[i]-data[i-4])+Math.abs(data[i+1]-data[i-3])+Math.abs(data[i+2]-data[i-2]);
    if(diff>2&&diff<75)transitions++;
  }
  return bins.size>120&&transitions>visible*.26;
}
