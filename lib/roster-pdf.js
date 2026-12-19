// Physical dimensions use points throughout. Embed only used outlines as Type 3
// glyphs, with ToUnicode for search and copy (including supplementary CJK).
const PT=72/25.4, PX=72/96;
const round=n=>Number(n.toFixed(4));
const hex=n=>n.toString(16).padStart(2,'0');
const unicode=c=>c.split('').map(u=>u.charCodeAt(0).toString(16).padStart(4,'0')).join('');
const cache=new WeakMap();
function parse(bytes){
  if(!cache.has(bytes)) cache.set(bytes,window.fontkit.create(new Uint8Array(bytes)));
  return cache.get(bytes);
}
async function fetchFont(file){
  const r=await fetch(new URL('../fonts/'+file,import.meta.url));
  if(!r.ok) throw Error(file);
  return parse(await r.arrayBuffer());
}
let defaults;
async function fonts(s,buffers){
  const selected=family=>buffers[family.replace(/^["']|["']$/g,'')];
  const zh=selected(s.fontZh), vi=selected(s.fontVi);
  if(!defaults) defaults=Promise.all(['latin','vietnamese','latin-ext'].map(
    part=>fetchFont('arimo-'+part+'-400-normal.woff'))).catch(e=>{defaults=null;throw e});
  const latin=await defaults;
  const fallback=buffers['楷書']?parse(buffers['楷書']):await fetchFont('kaishu.woff2');
  return {zh:[zh&&parse(zh),fallback,...latin].filter(Boolean),
          vi:[vi&&parse(vi),...latin,fallback].filter(Boolean)};
}
function outline(glyph,scale,width){
  const ops=[width+' 0 d0'];
  let x=0,y=0;
  const emit=(op,...args)=>ops.push(args.map(n=>round(n*scale)).join(' ')+' '+op);
  for(const {command,args} of glyph.path.commands){
    const [a,b,c,d]=args;
    if(command==='moveTo') emit('m',a,b);
    else if(command==='lineTo') emit('l',a,b);
    else if(command==='quadraticCurveTo')
      emit('c',(x+2*a)/3,(y+2*b)/3,(c+2*a)/3,(d+2*b)/3,c,d);
    else if(command==='bezierCurveTo') emit('c',...args);
    else if(command==='closePath') ops.push('h');
    else throw Error(command);
    if(args.length){ x=args[args.length-2]; y=args[args.length-1]; }
  }
  return ops.join('\n')+'\nf';
}
function embed(ctx,chars){
  const procs={}, widths=[], names=[], mapping=[];
  chars.forEach(({glyph,scale,width,char},i)=>{
    const key='g'+(i+1);
    names.push(key); widths.push(width);
    procs[key]=ctx.register(ctx.flateStream(outline(glyph,scale,width)));
    mapping.push('<'+hex(i+1)+'> <'+unicode(char)+'>');
  });
  const cmap=['/CIDInit /ProcSet findresource begin','12 dict begin','begincmap',
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
    '/CMapName /Roster def','/CMapType 2 def','1 begincodespacerange','<00> <FF>',
    'endcodespacerange',mapping.length+' beginbfchar',...mapping,'endbfchar',
    'endcmap','CMapName currentdict /CMap defineresource pop','end','end'].join('\n');
  return ctx.register(ctx.obj({Type:'Font',Subtype:'Type3',FontBBox:[-2000,-2000,3000,3000],
    FontMatrix:[.001,0,0,.001,0,0],CharProcs:procs,Resources:{},
    Encoding:{Type:'Encoding',Differences:[1,...names]},FirstChar:1,LastChar:chars.length,
    Widths:widths,ToUnicode:ctx.register(ctx.flateStream(cmap))}));
}
function glyphSet(faces){
  const groups=[], used=new Map();
  function encode(char,kind){
    const key=kind+char;
    if(used.has(key)) return used.get(key);
    const face=faces[kind].find(f=>f.hasGlyphForCodePoint(char.codePointAt(0)));
    if(!face) throw Object.assign(Error('Missing glyph'),{missingChar:char});
    const glyph=face.glyphForCodePoint(char.codePointAt(0)), scale=1000/face.unitsPerEm;
    if(!glyph.path.commands.length && char.trim()) throw Object.assign(Error('Empty glyph'),{missingChar:char});
    if(used.size%100===0) groups.push([]);
    const group=groups[groups.length-1];
    const item={char,glyph,scale,width:round(glyph.advanceWidth*scale),
      name:'R'+groups.length,code:hex(group.length+1),mid:(face.ascent+face.descent)*scale/2000};
    group.push(item); used.set(key,item); return item;
  }
  return {groups,encode};
}
function writeText(ops,matrix,glyphs){
  ops.push('BT',matrix.map(round).join(' ')+' Tm');
  let font='',codes='';
  for(const ch of glyphs){
    if(font!==ch.name){
      if(codes) ops.push('<'+codes+'> Tj');
      font=ch.name; codes=''; ops.push('/'+font+' 1 Tf');
    }
    codes+=ch.code;
  }
  ops.push('<'+codes+'> Tj','ET');
}
export async function exportRoster(root,s,cut,g,buffers){
  const {PDFDocument,PDFName}=window.PDFLib;
  const doc=await PDFDocument.create(), ctx=doc.context;
  const faces=await fonts(s,buffers);
  await document.fonts.ready;
  const origin=root.getBoundingClientRect();
  const {groups,encode}=glyphSet(faces);
  const runs=[];
  for(const span of root.querySelectorAll('.cell:not(.ph) span.ch,.cell:not(.ph) span.line')){
    const text=span.textContent.normalize('NFC');
    if(!text.trim()) continue;
    const vertical=span.classList.contains('line');
    const glyphs=Array.from(text,c=>encode(c,vertical?'vi':'zh'));
    const rect=span.getBoundingClientRect(), style=getComputedStyle(span);
    const x=(rect.left-origin.left+rect.width/2)*PX, y=(rect.top-origin.top+rect.height/2)*PX;
    const fs=parseFloat(style.fontSize)*PX;
    const width=glyphs.reduce((v,ch)=>v+ch.width,0)/1000;
    const sx=vertical?rect.height*PX/width:Math.min(fs,rect.width*PX/width);
    const sy=(vertical?rect.width:rect.height)*PX;
    runs.push({glyphs,x,y,vertical,sx,sy,len:width*sx});
  }
  const refs=groups.map(chars=>embed(ctx,chars));
  const W=(s.splitPrint?s.sheetW:s.pw)*PT,H=(s.splitPrint?s.sheetH:s.ph)*PT;
  for(const [start,mm] of s.splitPrint?[[cut,s.pw-cut],[0,cut]]:[[0,s.pw]]){
    const sheet=doc.addPage([W,H]);
    refs.forEach((ref,i)=>sheet.node.setFontDictionary(PDFName.of('R'+(i+1)),ref));
    const w=mm*PT,h=s.ph*PT, left=(W-w)/2,bottom=(H-h)/2, ox=left-start*PT, top=bottom+h;
    const ops=['q', [left,bottom,w,h].map(round).join(' ')+' re W n'];
    function line(x,y,X,Y){ ops.push(round(x)+' '+round(y)+' m '+round(X)+' '+round(Y)+' l S'); }
    if(s.printGuides && s.foldLines){
      ops.push('1 .44 .12 RG 0.8 w');
      for(let i=0;i<=5;i++){const x=ox+i*s.pw*PT/5;line(x,bottom,x,top);}
      line(left,top,left+w,top); line(left,bottom,left+w,bottom);
    }
    if(s.printGuides && s.guides){
      ops.push('.46 .62 .85 RG 0.55 w [3 2] 0 d');
      for(const x of [g.rLeftX,g.hRightX]) line(ox+x*PT,bottom,ox+x*PT,top);
      for(const y of [g.cTop,g.cBot]) line(left,top-y*PT,left+w,top-y*PT);
    }
    if(s.splitPrint) ops.push('.68 .76 .87 RG 0.65 w [3 2] 0 d',
      [left+.33,bottom+.33,w-.66,h-.66].map(round).join(' ')+' re S');
    ops.push([ox+g.rLeftX*PT,top-g.cBot*PT,(g.hRightX-g.rLeftX)*PT,(g.cBot-g.cTop)*PT].map(round).join(' ')+' re W n','0 g');
    for(const {glyphs,x,y,vertical,sx,sy,len} of runs){
      const cx=ox+x, cy=top-y;
      if(cx<left || cx>=left+w || cx<ox+g.rLeftX*PT || cx>=ox+g.hRightX*PT) continue;
      const mid=glyphs[0].mid*sy;
      const matrix=vertical?[0,-sx,sy,0,cx-mid,cy+len/2]:[sx,0,0,sy,cx-len/2,cy-mid];
      writeText(ops,matrix,glyphs);
    }
    ops.push('Q');
    sheet.node.addContentStream(ctx.register(ctx.flateStream(ops.join('\n'))));
  }
  return doc.save();
}

// The print SVG contains translated groups, rounded rectangles, circles and
// centred text. Read its final geometry, including the compressed stage.
let boldLatin;
export async function exportMap(root,buffers){
  const svg=root.querySelector('svg');
  if(!svg) throw Error('Missing seating plan');
  const {PDFDocument,PDFName}=window.PDFLib;
  const doc=await PDFDocument.create(),ctx=doc.context;
  const W=210*PT,H=297*PT,margin=6*PT,sheet=doc.addPage([W,H]);
  if(!boldLatin) boldLatin=Promise.all(['latin','vietnamese','latin-ext'].map(
    part=>fetchFont('arimo-'+part+'-700-normal.woff'))).catch(e=>{boldLatin=null;throw e});
  const faces=await fonts({fontZh:'',fontVi:''},buffers);
  faces.bold=[...await boldLatin,...faces.zh];
  const {groups,encode}=glyphSet(faces);
  await document.fonts.ready;
  const origin=root.getBoundingClientRect(),ops=[];
  const scale=Math.min(PX,(W-2*margin)/origin.width,(H-2*margin)/origin.height);
  const x0=(W-origin.width*scale)/2;
  const X=x=>x0+(x-origin.left)*scale, Y=y=>H-margin-(y-origin.top)*scale;
  const op=(cmd,...args)=>ops.push(args.map(round).join(' ')+' '+cmd);
  function color(value,stroke=false){
    const rgb=value.match(/[\d.]+/g);
    if(!rgb || rgb.length<3) throw Error('Invalid map colour: '+value);
    op(stroke?'RG':'rg',...rgb.slice(0,3).map(n=>Number(n)/255));
  }
  // Four cubic arcs also describe circular seat markers when w=h=2r.
  function shape(x,y,w,h,r,fill,stroke='none',sw=0){
    r=Math.min(r,w/2,h/2);
    if(fill!=='none') color(fill);
    if(stroke!=='none'){ color(stroke,true); op('w',sw); }
    if(!r) op('re',x,y,w,h);
    else{
      const a=x+w,b=y+h,k=r*(1-0.55228475);
      op('m',x+r,y); op('l',a-r,y); op('c',a-k,y,a,y+k,a,y+r);
      op('l',a,b-r); op('c',a,b-k,a-k,b,a-r,b);
      op('l',x+r,b); op('c',x+k,b,x,b-k,x,b-r);
      op('l',x,y+r); op('c',x,y+k,x+k,y,x+r,y); ops.push('h');
    }
    ops.push(stroke==='none'?'f':fill==='none'?'S':'B');
  }
  function label(text,style,cx,baseline,fs,maxWidth,fill,fit=false){
    if(!text.trim() || maxWidth<=0) return;
    const kind=Number(style.fontWeight)>=600?'bold':'vi';
    const glyphs=Array.from(text.normalize('NFC'),ch=>encode(ch,kind));
    const width=glyphs.reduce((n,g)=>n+g.width,0)/1000;
    if(!width) return;
    const sx=fit?maxWidth/width:Math.min(fs,maxWidth/width);
    color(fill);
    writeText(ops,[sx,0,0,fs,cx-width*sx/2,baseline],glyphs);
  }
  for(const el of root.querySelectorAll('.printlegend .li > *')){
    const rect=el.getBoundingClientRect(),style=getComputedStyle(el);
    const w=rect.width*scale,h=rect.height*scale;
    if(el.localName==='i') shape(X(rect.left),Y(rect.bottom),w,h,w/2,style.backgroundColor);
    else{
      const fs=parseFloat(style.fontSize)*scale;
      label(el.textContent,style,X(rect.left)+w/2,Y(rect.top)-h/2-fs*.34,fs,w,style.color);
    }
  }
  const bounds=svg.getBoundingClientRect();
  ops.push('q');
  op('re',X(bounds.left),Y(bounds.bottom),bounds.width*scale,bounds.height*scale);
  ops.push('W n');
  for(const el of svg.querySelectorAll('rect,circle,text')){
    const style=getComputedStyle(el),m=el.getScreenCTM();
    if(!m || !el.getClientRects().length || style.visibility==='hidden') continue;
    const unit=m.a*scale;
    if(el.localName==='text'){
      const x=el.x.baseVal.getItem(0).value,y=el.y.baseVal.getItem(0).value;
      const pt=new DOMPoint(x,y).matrixTransform(m);
      const target=el.hasAttribute('textLength')?el.textLength.baseVal.value:0;
      const seat=el.closest('.seat');
      const limit=seat?seat.querySelector('.bg').width.baseVal.value-4:Infinity;
      label(el.textContent,style,X(pt.x),Y(pt.y),parseFloat(style.fontSize)*unit,
        Math.min(target||limit,limit)*unit,style.fill,!!target);
    }else{
      const r=el.getBoundingClientRect();
      const radius=el.localName==='circle'?el.r.baseVal.value:el.rx.baseVal.value;
      shape(X(r.left),Y(r.bottom),r.width*scale,r.height*scale,radius*unit,
        style.fill,style.stroke,parseFloat(style.strokeWidth)*unit);
    }
  }
  ops.push('Q');
  groups.forEach((chars,i)=>sheet.node.setFontDictionary(PDFName.of('R'+(i+1)),embed(ctx,chars)));
  sheet.node.addContentStream(ctx.register(ctx.flateStream(ops.join('\n'))));
  return doc.save();
}
