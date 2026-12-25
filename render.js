import colors from './vendor/mard.js';
import { newCanvas,rgb } from './convert.js';

export function tally({cells}){
  const counts={};
  for(const id of cells)if(id)counts[id]=(counts[id]||0)+1;
  return Object.entries(counts).sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]));
}

function ring(code,size){
  const tile=newCanvas(size,size), c=tile.getContext('2d');
  c.scale(size/100,size/100);
  const color=colors[code];
  const circle=(x,y,r,fill)=>{
    c.beginPath(); c.arc(x,y,r,0,Math.PI*2); c.fillStyle=fill; c.fill();
  };
  const grad=(x1,y1,x2,y2,pairs)=>{
    const g=c.createLinearGradient(x1,y1,x2,y2);
    pairs.forEach(([p,c])=>g.addColorStop(p,c));return g;
  };
  circle(50,51,48.7,color);
  circle(50,51,48.7,grad(32,0,68,100,[[0,'#ffffff80'],[.21,'#ffffff18'],[.68,'#1c121b06'],[.94,'#22132050'],[1,'#24152c65']]));
  circle(50,47,46.2,color);
  circle(50,47,46.2,grad(22,5,62,93,[[0,'#ffffff78'],[.14,'#ffffff19'],[.46,'#ffffff00'],[.8,'#54393808'],[1,'#25142820']]));
  circle(50,48,18.3,grad(45,29,52,68,[[0,'#20162548'],[.47,'#39233210'],[1,'#ffffffae']]));
  circle(50,48,15.4,color);
  circle(50,48,15.4,grad(46,33,52,65,[[0,'#160f1ebb'],[.5,'#160f1e62'],[1,'#ffffff25']]));
  circle(50,51,9.2,'#2a1f302b');
  return tile;
}

export function beads(grid,scale=Math.min(46,Math.floor(3300/Math.max(grid.w,grid.h)))){
  const canvas=newCanvas(grid.w*scale,grid.h*scale),ctx=canvas.getContext('2d'), cache=new Map();
  grid.cells.forEach((id,i)=>{
    if(!id)return;
    if(!cache.has(id))cache.set(id,ring(id,scale));
    ctx.drawImage(cache.get(id),i%grid.w*scale,Math.floor(i/grid.w)*scale);
  });
  return canvas;
}

function labelColor(id){
  const [r,g,b]=rgb(id);
  return r*.299+g*.587+b*.114>150?'#26232e':'#fff';
}

export function pixels(grid,step=1){
  const c=newCanvas(grid.w*step,grid.h*step),ctx=c.getContext('2d');
  grid.cells.forEach((id,i)=>{
    if(!id)return;
    ctx.fillStyle=colors[id];ctx.fillRect(i%grid.w*step,Math.floor(i/grid.w)*step,step,step);
  });
  return c;
}

export function chart(grid,step=32,numbered=true){
  const {w,h,cells}=grid, canvas=newCanvas(w*step,h*step),ctx=canvas.getContext('2d');
  ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.textAlign='center'; ctx.textBaseline='middle';ctx.font=`600 ${Math.round(step*.43)}px Arial`;
  cells.forEach((id,i)=>{
    if(!id)return;
    const x=i%w*step,y=Math.floor(i/w)*step;
    ctx.fillStyle=colors[id];ctx.fillRect(x,y,step,step);
    if(numbered){ctx.fillStyle=labelColor(id);ctx.fillText(id,x+step/2,y+step*.54,step*.94);}
  });
  for(let dir=0;dir<2;dir++){
    for(let i=0;i<=(dir?w:h);i++){
      ctx.fillStyle=i%5===0?'#3c375c80':'#3c375c33';const thick=i%5===0?2:1;
      if(dir)ctx.fillRect(i*step,0,thick,h*step);else ctx.fillRect(0,i*step,w*step,thick);
    }
  }
  return canvas;
}
export function sheet(grid,title){
  const step=Math.min(34,Math.floor(3800/Math.max(grid.w,grid.h))), items=tally(grid), total=items.reduce((s,[,n])=>s+n,0);
  const w=grid.w*step,h=grid.h*step, width=Math.max(730,w+140);
  const columns=Math.floor((width-80)/210), x=(width-w)/2, y=152;
  const result=newCanvas(width,h+300+Math.ceil(items.length/columns)*56),ctx=result.getContext('2d');
  ctx.fillStyle='white';ctx.fillRect(0,0,width,result.height);
  ctx.fillStyle='#242231';ctx.font='bold 34px "Microsoft YaHei", sans-serif';ctx.fillText(title,40,56,width-240);
  ctx.textAlign='right';ctx.fillStyle='#7149ed';ctx.font='bold 26px Arial';ctx.fillText('BeadLab',width-40,56);
  ctx.textAlign='left';ctx.fillStyle='#555363';ctx.font='21px "Microsoft YaHei", sans-serif';
  ctx.fillText(`${grid.w} × ${grid.h} 格     /     ${total} 颗     /     ${items.length} 色     /     MARD`,40,96);
  ctx.drawImage(chart(grid,step),x,y);ctx.strokeStyle='#555363';ctx.strokeRect(x,y,w,h);
  ctx.textAlign='center';ctx.textBaseline='middle';ctx.font='bold 15px Arial';
  for(let i=1;i<=grid.w;i++)for(const j of [y-18,y+h+20])ctx.fillText(i,x+(i-.5)*step,j);
  for(let i=1;i<=grid.h;i++)for(const j of [x-25,x+w+25])ctx.fillText(i,j,y+(i-.5)*step);
  ctx.textAlign='left';ctx.fillStyle='#242231';ctx.font='bold 24px "Microsoft YaHei", sans-serif';ctx.fillText('用豆清单',40,h+225);
  ctx.font='21px "Microsoft YaHei", sans-serif';
  items.forEach(([id,n],i)=>{
    const left=40+(i%columns)*(width-80)/columns,top=h+277+Math.floor(i/columns)*56;
    ctx.fillStyle=colors[id];ctx.fillRect(left,top-15,32,32);ctx.strokeStyle='#29223640';ctx.strokeRect(left,top-15,32,32);
    ctx.fillStyle='#242231';ctx.fillText(`${id}   ×   ${n}`,left+46,top+3);
  });
  return result;
}
