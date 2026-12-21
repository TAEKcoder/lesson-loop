// Save a compact local copy so playing a song never needs to contact its image host.
const downloadLimit=8*1024*1024, savedLimit=160*1024, longestEdge=640;
const dataPrefix='data:image/jpeg;base64,';
const maxDataLength=dataPrefix.length+4*Math.ceil(savedLimit/3);
const invalidUrl='https://로 시작하는 이미지 주소를 입력해 주세요.';
const invalidImage='이미지 파일을 확인할 수 없어요. 앨범 페이지 대신 이미지 주소를 붙여 넣어 주세요.';

function coverUrl(value) {
  if (typeof value!=='string') return null;
  const text=value.trim();
  if (!/^https:\/\//iu.test(text) || /[\s\\\u0000-\u001f\u007f]/u.test(text) || text.length>8192) return null;
  try {
    const url=new URL(text);
    if (!url.hostname || url.username || url.password) return null;
    url.hash='';
    return url.href.length<=8192?url.href:null;
  } catch {return null;}
}

function binaryType(bytes) {
  if (bytes[0]===255 && bytes[1]===216 && bytes[2]===255) return 'image/jpeg';
  if (bytes[0]===137 && bytes[1]===80 && bytes[2]===78 && bytes[3]===71) return 'image/png';
  const tag=(start,length)=>String.fromCharCode(...bytes.slice(start,start+length));
  if (tag(0,6)==='GIF87a' || tag(0,6)==='GIF89a') return 'image/gif';
  if (tag(0,4)==='RIFF' && tag(8,4)==='WEBP') return 'image/webp';
  if (tag(4,4)==='ftyp' && ['avif','avis'].includes(tag(8,4))) return 'image/avif';
  return '';
}

async function downloadImage(url,signal) {
  let response;
  try {
    response=await fetch(url,{signal,mode:'cors',credentials:'omit',referrerPolicy:'no-referrer'});
  } catch(error) {
    if (signal.aborted) throw error;
    throw new Error('이미지를 가져오지 못했어요. 인터넷 연결과 이미지 주소를 확인해 주세요. 사이트에서 외부 저장을 제한할 수도 있어요.');
  }
  const tooLarge='8MB 이하의 커버 이미지를 선택해 주세요.';
  if (!response.ok || !response.body || (response.url && !coverUrl(response.url))) {
    await response.body?.cancel();throw new Error('이미지 주소를 열 수 없어요. 공개된 이미지 주소인지 확인해 주세요.');
  }
  if (Number(response.headers.get('Content-Length'))>downloadLimit) {
    await response.body.cancel();throw new Error(tooLarge);
  }
  const reader=response.body.getReader(),parts=[];
  let length=0;
  for (;;) {
    const {done,value}=await reader.read();
    if (done) break;
    length+=value.length;
    if (length>downloadLimit) {await reader.cancel();throw new Error(tooLarge);}
    parts.push(value);
  }
  const raw=new Blob(parts);
  const type=binaryType(new Uint8Array(await raw.slice(0,16).arrayBuffer()));
  if (!type) throw new Error(invalidImage);
  return raw.slice(0,raw.size,type);
}

async function prepareImage(blob,signal) {
  const picture=new Image(),src=URL.createObjectURL(blob);
  const cancel=()=>picture.removeAttribute('src');
  signal.addEventListener('abort',cancel,{once:true});
  try {
    picture.src=src;
    await picture.decode().catch(()=>{throw new Error(invalidImage);});
    if (signal.aborted) throw signal.reason;
    const w=picture.naturalWidth,h=picture.naturalHeight;
    if (!w || !h) throw new Error(invalidImage);
    if (blob.type==='image/jpeg' && Math.max(w,h)<=longestEdge && blob.size<=savedLimit) {
      const bytes=new Uint8Array(await blob.arrayBuffer());
      let binary='';
      for (let i=0;i<bytes.length;i+=8192) binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
      return dataPrefix+btoa(binary);
    }
    const canvas=document.createElement('canvas');
    for (const edge of [longestEdge,320]) {
      const scale=Math.min(1,edge/Math.max(w,h));
      canvas.width=Math.max(1,Math.round(w*scale));
      canvas.height=Math.max(1,Math.round(h*scale));
      const ctx=canvas.getContext('2d',{alpha:false});
      ctx.fillStyle='#ffffff';ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(picture,0,0,canvas.width,canvas.height);
      const data=canvas.toDataURL('image/jpeg',.88);
      if (validImageData(data)) return data;
    }
    throw new Error('이 이미지를 커버로 저장할 수 없어요. 더 작은 이미지를 선택해 주세요.');
  } finally {
    signal.removeEventListener('abort',cancel);
    picture.removeAttribute('src');URL.revokeObjectURL(src);
  }
}

function validImageData(data) {
  if (typeof data!=='string' || data.length>maxDataLength || !data.startsWith(dataPrefix+'/9j/')) return false;
  const body=data.slice(dataPrefix.length);
  const padding=body.endsWith('==')?2:body.endsWith('=')?1:0;
  return body.length%4===0 && body.length/4*3-padding<=savedLimit && /^[A-Za-z0-9+/]+={0,2}$/u.test(body);
}

export function validManualCover(record) {
  return Boolean(record && typeof record.stamp==='string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(record.stamp) &&
    typeof record.url==='string' && coverUrl(record.url)===record.url && validImageData(record.data));
}

export function manualCoverBlob(record) {
  if (!validManualCover(record)) return null;
  const binary=atob(record.data.slice(dataPrefix.length));
  const bytes=new Uint8Array(binary.length);
  for (let i=0;i<bytes.length;i++) bytes[i]=binary.charCodeAt(i);
  return new Blob([bytes],{type:'image/jpeg'});
}

export async function fetchManualCover(value,{signal}={}) {
  const url=coverUrl(value);
  if (!url) throw new Error(invalidUrl);
  const controller=new AbortController();
  const cancel=()=>controller.abort();
  if (signal?.aborted) cancel();
  signal?.addEventListener('abort',cancel,{once:true});
  const timeout=setTimeout(cancel,20000);
  try {
    if (controller.signal.aborted) throw controller.signal.reason;
    const image=await downloadImage(url,controller.signal);
    const data=await prepareImage(image,controller.signal);
    if (controller.signal.aborted) throw controller.signal.reason;
    return {url,data,stamp:crypto.randomUUID()};
  } catch(error) {
    if (signal?.aborted) throw new DOMException('커버 불러오기를 취소했습니다.','AbortError');
    if (controller.signal.aborted) throw new Error('커버를 가져오는 데 시간이 오래 걸려요. 잠시 후 다시 시도해 주세요.');
    throw error;
  } finally {
    clearTimeout(timeout);signal?.removeEventListener('abort',cancel);
  }
}
