// Journal receives bytes from a consenting writer, never a caller's filesystem path
// or a server-side URL fetch. Readers still get text only.
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { noLinkOnTheWay, UPLOADS_DIR } from './appdata.mjs';
import { decodeBase64Strict, writeFileAtomic } from './webutil.mjs';
import { sha256 } from './builtin-app-update.mjs';
import { sniffImage } from './meals.mjs';
import { plainHtml } from './assistant-append.mjs';

const maxBytes=4*1024*1024;
export const mediaFields={
  photoCaption:{type:'string',maxLength:80,description:'For a photo, provide a short factual caption in the language of the journal. Printed under the photo in its taped frame.'},
  photoBase64:{type:'string',maxLength:4*Math.ceil(maxBytes/3),description:'Optional user-supplied JPEG or PNG, up to 4 MiB. Read the actual file with code, rotate upright, strip metadata and send raw base64. Never guess bytes or send a path.'},
  links:{type:'string',maxLength:902,description:'Optional 1–3 HTTPS links, one per line, up to 300 characters each. Use for websites, videos or audio.'}
};
export const mediaHelp=' Include requested photos via photoBase64 with photoCaption and URLs via links. Use text for the entry or a short caption. If file bytes are unavailable, say so.';
const reject=()=>{throw Error('Invalid Journal attachment');};

// PANote sizes images in fractions of page width. Read dimensions before
// writing so a large or malformed header cannot allocate an unbounded canvas.
function dimensions(b,type){
  if(type==='png'&&b.length>=57&&b.readUInt32BE(8)===13&&b.toString('ascii',12,16)==='IHDR'&&
    b.subarray(-12).equals(Buffer.from('0000000049454e44ae426082','hex'))&&b.includes('IDAT'))
    return [b.readUInt32BE(16),b.readUInt32BE(20)];
  if(type==='jpeg'&&b.at(-2)===255&&b.at(-1)===217){
    let size;
    for(let i=2;i+4<b.length;){
      if(b[i++]!==255) break;
      while(b[i]===255) i++;
      const marker=b[i++],len=b.readUInt16BE(i);
      if(len<2||i+len>b.length-2) break;
      if([192,193,194].includes(marker)&&len>=11) size=[b.readUInt16BE(i+5),b.readUInt16BE(i+3)];
      if(marker===218&&size&&i+len<b.length-2) return size;
      i+=len;
    }
  }
  reject();
}

export function journalMedia({photoBase64,links,photoCaption,text}){
  if(photoCaption!==undefined&&(photoBase64===undefined||typeof photoCaption!=='string'||!photoCaption.trim()||photoCaption.length>80||/\p{Cc}/u.test(photoCaption))) reject();
  if(photoBase64===undefined&&links===undefined) return null;
  const urls=[];
  if(links!==undefined){
    if(typeof links!=='string'||links.length>mediaFields.links.maxLength) reject();
    for(const s of links.split('\n')){
      if(urls.length>=3||!/^https:\/\/[^\s\\<>"']+$/i.test(s)||/[\p{Cc}\p{Cf}]/u.test(s)) reject();
      const u=new URL(s);
      if(u.username||u.password||u.href.length>300) reject();
      urls.push(u.href);
    }
  }
  let bytes,image;
  if(photoBase64!==undefined){
    if(typeof photoBase64!=='string'||photoBase64.length>mediaFields.photoBase64.maxLength) reject();
    bytes=decodeBase64Strict(photoBase64);
    if(!bytes||bytes.length>maxBytes||bytes.toString('base64')!==photoBase64) reject();
    const type=sniffImage(bytes),[width,height]=dimensions(bytes,type);
    if(!width||!height||width*height>24000000||Math.max(width,height)>10000) reject();
    const ratio=height/width,w=Math.min(.86,(urls.length ? .62 : .94)/ratio);
    const line=text.trim().split(/[\r\n。！？]/,1)[0].trim()||text.trim();
    const caption=photoCaption?.trim()||(line.length<=40?line:Array.from(line).slice(0,24).join('')+'…');
    image={photoStyle:{frame:'instant',edge:'tape',caption},id:randomBytes(12).toString('hex'),path:UPLOADS_DIR+'/journal-'+randomBytes(16).toString('hex')+'.'+type,w,h:w*ratio,x:(1-w)/2,y:urls.length ? .54 : .21};
  }
  const html=urls.map(u=>{
    const label=u.length>58?u.slice(0,55)+'…':u;
    return '<a href="'+plainHtml(u)+'">'+plainHtml(label)+'</a>';
  }).join('<br>');
  return {bytes,image,html,key:sha256(JSON.stringify([urls,bytes&&sha256(bytes),...(photoCaption?[photoCaption]:[])]))};
}

// Keep long text on the normal pagination path. Give its attachments their
// own sheet, without shifting text or ink on any existing page.
export function withMedia(user,page,media,commit){
  if(!media) return commit([page]);
  const caption=page.pageHtml.length<=72&&!page.pageHtml.includes('<br>');
  const sheet=caption?page:{...page,id:page.id+'-media',pageHtml:''};
  delete sheet.assistantImport;
  sheet.pageHtml=[sheet.pageHtml,media.html].filter(Boolean).join('<br>');
  sheet.fitSheet=true;
  sheet.paper={template:'plain',bgColor:'#fcf8ee'};
  const pages=caption?[sheet]:[{...page,assistantImport:true,journalDesign:1},sheet];
  if(!media.image) return commit(pages);
  sheet.images=[media.image];
  const dest=path.join(user.workspace,media.image.path);
  if(!noLinkOnTheWay(user.workspace,dest)) reject();
  fs.mkdirSync(path.dirname(dest),{recursive:true});
  writeFileAtomic(dest,media.bytes);
  try{return commit(pages);}
  catch(e){fs.rmSync(dest,{force:true});throw e;}
}
