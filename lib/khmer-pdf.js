// Shape the complete run before line wrapping. One PDF character represents
// one HarfBuzz cluster, so the vowel signs retain their order on copy.
import createHarfBuzz from './hb.js';
import hbjs from './hbjs.js';
const file=new URL('../fonts/KhmerOSsiemreap.ttf',import.meta.url);
const [wasm,res]=await Promise.all([
  createHarfBuzz({locateFile:name=>new URL(name,import.meta.url).href}),fetch(file)
]);
if(!res.ok) throw Error('Khmer OS Siemreap unavailable');
const bytes=await res.arrayBuffer(), hb=hbjs(wasm);
const blob=hb.createBlob(bytes),face=hb.createFace(blob,0),font=hb.createFont(face);
const outlines=window.fontkit.create(new Uint8Array(bytes));
font.setScale(outlines.unitsPerEm,outlines.unitsPerEm);
export function shapeKhmer(text,register){
  const buffer=hb.createBuffer();
  try{
    buffer.addText(text); buffer.guessSegmentProperties(); hb.shape(font,buffer);
    const glyphs=buffer.json(),items=[];
    for(let i=0;i<glyphs.length;){
      const start=glyphs[i].cl, commands=[];
      let advanceWidth=0;
      do{
        const {g,ax,dx,dy}=glyphs[i++];
        if(!g) throw Object.assign(Error('Missing Khmer glyph'),{missingChar:text[start]});
        for(const {command,args} of outlines.getGlyph(g).path.commands){
          commands.push({command,args:args.map((v,j)=>v+(j%2?dy:dx+advanceWidth))});
        }
        advanceWidth+=ax;
      }while(i<glyphs.length && glyphs[i].cl===start);
      const char=text.slice(start,glyphs[i]?.cl??text.length);
      items.push(register(char,'km',outlines,{advanceWidth,path:{commands}}));
    }
    return items;
  }finally{buffer.destroy()}
}
