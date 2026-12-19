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
export async function exportRoster(root,s,cut,g,buffers){
  const {PDFDocument,PDFName}=window.PDFLib;
  const doc=await PDFDocument.create(), ctx=doc.context;
  const faces=await fonts(s,buffers);
  await document.fonts.ready;
  const origin=root.getBoundingClientRect(), groups=[], used=new Map();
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
    ops.push('Q');
    sheet.node.addContentStream(ctx.register(ctx.flateStream(ops.join('\n'))));
  }
  return doc.save();
}
