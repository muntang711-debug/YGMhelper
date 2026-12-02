import { HttpError } from './http.js';

// Comcigan's hour-obfuscated-v2 wrapper stores UTF-16 text in XOR hex blocks.
// Decode the data only: never evaluate code returned by the upstream server.
export function decodeComciganPage(html) {
  const marker=/\/\* hour-(?:ajax-)?obfuscated-v[12] \*\//;
  const fail=()=>new HttpError('COMCIGAN_ERROR','컴시간 데이터 형식을 확인하지 못했습니다.');
  for(let depth=0;marker.test(html);depth++) {
    if(depth>=8)throw fail();
    const match=html.match(/\/\* hour-(?:ajax-)?obfuscated-v[12] \*\/[\s\S]*?\}\)\((\[\[[\s\S]*?\]\]),\s*(\d{1,3})\s*\);/);
    if(!match||Number(match[2])>255)throw fail();
    let blocks;try{blocks=JSON.parse(match[1]);}catch{throw fail();}
    if(!Array.isArray(blocks)||blocks.length>10000)throw fail();
    const key=Number(match[2]);let output='';
    for(const block of blocks){
      if(!Array.isArray(block)||block.length!==2||![0,1].includes(block[0])||typeof block[1]!=='string')throw fail();
      const [literal,value]=block;
      if(literal)output+=value;
      else{if(value.length%4||!/^[0-9a-f]*$/i.test(value))throw fail();for(let offset=0;offset<value.length;offset+=4)output+=String.fromCharCode(parseInt(value.slice(offset,offset+4),16)^((key+offset/4*13)&255));}
      if(output.length>1024*1024)throw fail();
    }
    html=html.slice(0,match.index)+output+html.slice(match.index+match[0].length);
    if(html.length>4*1024*1024)throw fail();
  }
  return html;
}
export function comciganTransport(html) {
 const selector=html.match(/Math\.floor\([^;]*?\[0\]\/(\d+)\)\+(\d+)/);
 let key=html.match(/CryptoJS\.enc\.Hex\.parse\(['"]([a-f0-9]{64})['"]\)/i)?.[1];
 // Read only a fixed array permutation, never evaluate the key expression.
 const split=html.match(/CryptoJS\.enc\.Hex\.parse\(\(function\(a\)\{return ((?:a\[\d+\]\+)*a\[\d+\]);\}\)\(\[((?:['"][a-f0-9]+['"],?)+)\]\)\)/i);
 if(!key&&split){
  const pieces=Array.from(split[2].matchAll(/['"]([a-f0-9]+)['"]/gi),m=>m[1]);
  const order=Array.from(split[1].matchAll(/a\[(\d+)\]/g),m=>Number(m[1]));
  if(order.length<=64&&order.every(i=>i<pieces.length))key=order.map(i=>pieces[i]).join('');
 }
 if(key&&!/^[a-f0-9]{64}$/i.test(key))key=null;
 const packed=html.match(/url:\s*['"]\.\/(\d+)\?['"]\+encodeURIComponent\(btoa\(['"](\d+)l['"]/);
 const version=html.match(/function\s+QAjaxTimetable\b[\s\S]*?['"]_(enc[25])['"]/)?.[1]||'enc2';
 const encryptedSchoolSearch=/function\s+school_ra\([^)]*\)\s*\{[\s\S]*?url\s*:\s*['"][^'"]+['"]\s*\+\s*\w+\s*\+\s*['"]_enc2['"]/.test(html);
 const requestToken=html.match(/window\.__HourRequestToken\s*=\s*['"]([A-Za-z0-9_-]{32,256})['"]/)?.[1]||null;
 // 2026-12 layout: POST bodies, a numeric version tag and randomized function names.
 const searchCall=html.match(/var\s+[\w$]+\s*=\s*['"](\d+)l['"]\s*\+\s*encodeURIComponent\([\w$]+\)\s*;\s*return\s+\$\.ajax\(\{([\s\S]{0,600}?)\}\s*\)/);
 const searchUrl=searchCall?.[2].match(/url\s*:\s*['"]\.\/(\d+)['"]/)?.[1];
 const searchBody=searchCall?.[2].match(/data\s*:\s*(encodeURIComponent\(\s*)?btoa\(\s*[\w$]+\s*\+\s*['"]_(\w{1,16})['"]\s*\)/);
 const payloadTag=html.match(/data\s*:\s*btoa\(\s*[\w$]+\s*\+\s*['"]_['"]\s*\+\s*[\w$]+\s*\+\s*['"]_(\w{1,16})['"]\s*\)/)?.[1];
 const methodRef=searchCall?.[2].match(/method\s*:\s*(?:['"](GET|POST)['"]|([\w$]+))/);
 const method=methodRef?.[1]||(methodRef?.[2]&&html.match(new RegExp('(?:^|[\\s,;])'+methodRef[2].replace(/\$/g,'\\$')+"\\s*=\\s*['\"](GET|POST)['\"]"))?.[1])||'GET';
 const divisor=html.match(/var\s+([\w$]+)\s*=\s*(\d+)\s*;\s*var\s+[\w$]+\s*=\s*Math\.floor\([^;]*?\[0\]\s*\/\s*\1\s*\)\s*\+\s*(\d+)/);
 if(searchUrl&&searchBody&&payloadTag){
  return {schoolDivisor:divisor?Number(divisor[2]):selector?Number(selector[1]):null,schoolOffset:divisor?Number(divisor[3]):selector?Number(selector[2]):3,encryptionKey:key||null,schoolSearchSuffix:'_'+searchBody[2],packedSchoolSearch:!!searchBody[1],endpoint:searchUrl,searchPrefix:searchCall[1],payloadSuffix:'_'+payloadTag,requestMethod:method,requestToken,textKey:readTextKey(html)};
 }
 return {schoolDivisor:selector?Number(selector[1]):null,schoolOffset:selector?Number(selector[2]):3,encryptionKey:key||null,schoolSearchSuffix:packed?'_'+version:encryptedSchoolSearch?'_enc2':'',packedSchoolSearch:!!packed,endpoint:packed?.[1],searchPrefix:packed?.[2],payloadSuffix:key?'_'+version:'',requestMethod:'GET',requestToken,textKey:readTextKey(html)};
}
// Field names are either 자료NNN (older pages) or randomized identifiers. Find them by how the
// page uses them instead of by name, and return full response keys.
export function comciganFieldKeys(html){
 const id='([\\w$가-힣]+)', cell='\\[학년\\]\\[반\\]\\[요일\\]\\[교시\\]';
 const old=pattern=>{const n=html.match(pattern)?.[1];return n?'자료'+n:undefined;};
 const cells=new Map(Array.from(html.matchAll(new RegExp('([\\w$]+)\\s*=\\s*[\\w$]+\\(\\s*자료\\.'+id+cell+'\\s*\\)','g')),m=>[m[1],m[2]]));
 const split=html.match(/baSplit\(\s*([\w$]+)\s*,\s*([\w$]+)\s*,/);
 return {
  code0:html.match(/sc_data\('([0-9]+)_/)?.[1]||html.match(/[\w$]+\(\s*['"](\d+)_['"]\s*,\s*(?:storage\.sc|sc)\s*,/)?.[1],
  teacherKey:old(/Q성명\(자료\.자료(\d+)/)||html.match(new RegExp('성명\\s*=\\s*[\\w$]+\\(\\s*자료\\.'+id+'\\[th\\]'))?.[1],
  subjectKey:old(/자료\.자료(\d+)\[sb\]/)||html.match(new RegExp('과목명\\s*=\\s*[\\w$]+\\(\\s*자료\\.'+id+'\\[sb\\]'))?.[1],
  updateKey:old(/=H시간표\.자료(\d+)/)||html.match(new RegExp('수정일:\\s*[\'"]\\s*\\+\\s*[\\w$]+\\(\\s*[\\w$가-힣]+\\.'+id+'\\s*\\)'))?.[1],
  changedKey:old(/일일자료=Q자료\(자료\.자료(\d+)/)||(split&&cells.get(split[1])),
  originalKey:old(/원자료=Q자료\(자료\.자료(\d+)/)||(split&&cells.get(split[2])),
  locationKey:old(/var m3=자료\.자료(\d+)\[학년\]\[반\]\[요일\]\[교시\]/)||html.match(new RegExp('var m3\\s*=\\s*자료\\.'+id+cell))?.[1]
 };
}
function readTextKey(html){
 const textMatch=html.match(/function\s+[\w$]+\([^)]*\)\s*\{[^{}]{0,200}?String\.fromCharCode\(([\d,\s]+)\)[\s\S]{0,800}?TextDecoder\(['"]euc-kr['"]/);
 const textKey=textMatch?textMatch[1].split(',').map(x=>Number(x.trim())):null;
 if(textKey&&(textKey.length>64||textKey.some(x=>!Number.isInteger(x)||x<0||x>255)))throw new HttpError('COMCIGAN_ERROR','컴시간 문자열 형식을 확인하지 못했습니다.');
 return textKey;
}
export function decodeComciganText(value,key){
 if(!key||typeof value!=='string'||value==='')return value;
 try{if(value.length>4096)throw Error();const text=atob(value);if(btoa(text)!==value)throw Error();const bytes=Uint8Array.from(text,(c,i)=>c.charCodeAt(0)^key[i%key.length]);return new TextDecoder('euc-kr',{fatal:true}).decode(bytes);}catch{throw new HttpError('COMCIGAN_ERROR','컴시간 문자열을 해석하지 못했습니다.');}
}
export async function decodeComciganPayload(text, keyHex) {
 text=text.replace(/\0+$/g,'');
 // Older pages tag payloads enc1/enc2/enc5; newer pages use a numeric version tag with base64 parts.
 if(!/^(?:enc\d+|\d{1,16}):/.test(text))return text;
 const fail=()=>new HttpError('COMCIGAN_ERROR','컴시간 암호화 자료를 확인하지 못했습니다.');
 try {
  const parts=text.split(':');if(!/^(?:enc[125]|\d{1,16})$/.test(parts[0])||parts.length!==4||!/^[a-f0-9]{64}$/i.test(keyHex||''))throw fail();
  const bytes=value=>{
   if(parts[0]==='enc1'){if(value.length%2||!/^[a-f0-9]+$/i.test(value))throw fail();return Uint8Array.from(value.match(/../g),h=>parseInt(h,16));}
   const decoded=atob(value);if(btoa(decoded)!==value)throw fail();return Uint8Array.from(decoded,c=>c.charCodeAt(0));
  };
  const key=Uint8Array.from(keyHex.match(/../g),h=>parseInt(h,16)), iv=bytes(parts[1]),cipher=bytes(parts[2]),tag=bytes(parts[3]);
  if(iv.length!==16||!cipher.length||cipher.length%16||tag.length!==32)throw fail();
  const auth=await crypto.subtle.importKey('raw',await crypto.subtle.digest('SHA-256',key),{name:'HMAC',hash:'SHA-256'},false,['verify']);
  if(!await crypto.subtle.verify('HMAC',auth,tag,new TextEncoder().encode(parts.slice(0,3).join(':'))))throw fail();
  const aes=await crypto.subtle.importKey('raw',key,'AES-CBC',false,['decrypt']);
  return new TextDecoder('utf-8',{fatal:true}).decode(await crypto.subtle.decrypt({name:'AES-CBC',iv},aes,cipher)).replace(/\0+$/g,'');
 }catch{throw fail();}
}
