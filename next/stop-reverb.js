// The room is excited only by samples from the current song. Native media stays on its original dry path.
const roomRate = 24000;
const seedSeconds = .16;
const decaySeconds = .67;
const wetLevel = .23;
const maxCompressed = 48 * 1024 * 1024;
const maxDecoded = 48 * 1024 * 1024;
const decodeRate = 16000;

const tag = (view,offset) => String.fromCharCode(...new Uint8Array(view.buffer,view.byteOffset+offset,4));
const readBytes = async (blob,start,length) => new DataView(await blob.slice(start,start+length).arrayBuffer());
const bounded = (value,lo,hi) => Math.max(lo,Math.min(hi,value));

async function readWaveLayout(blob) {
  if (!blob?.slice || blob.size < 44) return null;
  const header = await readBytes(blob,0,12);
  if (tag(header,0) !== 'RIFF' || tag(header,8) !== 'WAVE') return null;
  let format = null;
  // Skip tags and artwork by their declared lengths, including odd-byte padding.
  for (let at=12,count=0; at+8<=blob.size && count<128; count++) {
    const chunk = await readBytes(blob,at,48);
    const name = tag(chunk,0), length = chunk.getUint32(4,true);
    if (length > blob.size-at-8) return null;
    if (name === 'fmt ' && length >= 16) {
      let type = chunk.getUint16(8,true);
      if (type === 0xfffe && length >= 40 && chunk.byteLength >= 48 && chunk.getUint16(24,true)>=22)
        type = chunk.getUint32(32,true);
      const channels = chunk.getUint16(10,true), rate = chunk.getUint32(12,true);
      const frameBytes = chunk.getUint16(20,true), bits = chunk.getUint16(22,true);
      if (channels < 1 || channels > 8 || rate < 8000 || rate > 384000 || frameBytes !== channels*bits/8 ||
          !(type===1 && [8,16,24,32].includes(bits) || type===3 && [32,64].includes(bits))) return null;
      format = {channels,rate,frameBytes,bits,type};
    } else if (name === 'data' && format) {
      return {...format,offset:at+8,frames:Math.floor(length/format.frameBytes)};
    }
    at += 8+length+(length%2);
  }
  return null;
}

function sampleAt(view,at,format) {
  if (format.type===3) return format.bits===32 ? view.getFloat32(at,true) : view.getFloat64(at,true);
  switch (format.bits) {
    case 8: return (view.getUint8(at)-128)/128;
    case 16: return view.getInt16(at,true)/32768;
    case 24: return (view.getUint8(at) + (view.getUint8(at+1)<<8) + (view.getInt8(at+2)<<16))/8388608;
    case 32: return view.getInt32(at,true)/2147483648;
  }
}

// A damped four-delay feedback network with orthogonal mixing. No direct tap is present.
// Rendering a short history lets even a zero-duration stop start with already-developed reflections.
function roomResponse(input, side) {
  const lengths = (side ? [353,617,787,991] : [317,557,739,953]);
  const lines = lengths.map(length=>new Float32Array(length));
  const feedback = lengths.map(length=>Math.pow(.001,length/(roomRate*.58)));
  const head=[0,0,0,0], damped=[0,0,0,0], mix=[0,0,0,0];
  const frames = input.length + Math.ceil(roomRate*decaySeconds);
  const out = new Float32Array(frames);
  let low=0;
  for (let i=0;i<frames;i++) {
    low += .7*((input[i]||0)-low);
    for (let j=0;j<4;j++) damped[j] += .66*(lines[j][head[j]]-damped[j]);
    const [a,b,c,d] = damped;
    mix[0]=a+b+c+d; mix[1]=a-b+c-d; mix[2]=a+b-c-d; mix[3]=a-b-c+d;
    for (let j=0;j<4;j++) {
      lines[j][head[j]] = low*.5 + mix[j]*.5*feedback[j];
      if (++head[j] === lengths[j]) head[j]=0;
    }
    out[i]=(a+b-c+d)*.5;
  }
  return out;
}

async function makeWetBuffer(context, asset, sourceEnd, sourceStart, valid) {
  const {wave,decoded,blob} = asset;
  if (!wave && !decoded) return null;
  const rate = wave?.rate ?? decoded.sampleRate;
  const frameCount = wave?.frames ?? decoded.length;
  const channels = wave?.channels ?? decoded.numberOfChannels;
  // Keep source pitch on 0.8×: locate the cutoff at its slowed source timestamp,
  // then excite the room with original-pitch samples immediately preceding it.
  const last = Math.min(frameCount,Math.floor(sourceEnd*rate));
  const first = Math.max(0,Math.ceil(sourceStart*rate),last-Math.ceil(seedSeconds*rate));
  const frames = Math.floor((last-first)*roomRate/rate);
  if (frames < 2) return null;
  const view = wave && await readBytes(blob,wave.offset+first*wave.frameBytes,(last-first)*wave.frameBytes);
  if (!valid()) return null;
  const pcm = decoded && Array.from({length:channels},(_,i)=>decoded.getChannelData(i));
  const buffer = context.createBuffer(2,frames+Math.ceil(roomRate*decaySeconds),roomRate);
  for (let side=0;side<2;side++) {
    const seed = new Float32Array(frames);
    // Average same-side channels for multichannel sources; mono excites both sides of the room.
    for (let ch=channels===1?0:side;ch<channels;ch+=2) {
      const count = Math.ceil((channels-(channels===1?0:side))/2);
      const sample = i => wave ? sampleAt(view,i*wave.frameBytes+ch*wave.bits/8,wave) : pcm[ch][first+i];
      for (let i=0;i<frames;i++) {
        const n=i*rate/roomRate, index=Math.floor(n), a=sample(index);
        const value=a+(sample(Math.min(last-first-1,index+1))-a)*(n-index);
        if (Number.isFinite(value)) seed[i]+=bounded(value,-1,1)/count;
      }
    }
    for (let i=0;i<frames;i++) seed[i]*=Math.min(1,i/(.008*roomRate),(frames-i-1)/(.004*roomRate));
    buffer.getChannelData(side).set(roomResponse(seed,side));
  }
  return {buffer,history:frames/roomRate};
}

const newContext = () => new (globalThis.AudioContext || globalThis.webkitAudioContext)();
const decodeLocal = encoded => {
  const Offline = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  return new Offline(1,1,decodeRate).decodeAudioData(encoded);
};

export function createStopReverb({contextFactory=newContext,getContext=()=>null,decode=decodeLocal}={}) {
  let owned=null, asset=null, voice=null, generation=0, disposed=false, impulse=null;
  let decodeQueue=Promise.resolve();
  const context = () => getContext() || (owned ||= contextFactory());
  function cancel() {
    generation++;
    if (voice) {voice.close();voice=null;}
  }
  async function prepare(blob,{native=false,duration=0}={}) {
    if (disposed) return false;
    if (!blob || asset?.blob!==blob) {
      cancel(); asset=blob ? {blob,wave:null,decoded:null,decoding:null,header:readWaveLayout(blob).catch(()=>null)} : null;
    }
    const item=asset;
    if (!item) return false;
    item.wave=await item.header;
    if (asset!==item || disposed) return false;
    if (item.wave || item.decoded) return true;
    // Native dry playback never waits on this optional, low-rate wet backing.
    if (!native || !Number.isFinite(duration) || duration<=0 || duration>360 ||
        duration*decodeRate*2*4>maxDecoded || blob.size>maxCompressed) return false;
    if (!item.decoding) {
      // Native decoders cannot abort decodeAudioData. Limit an entire player to one
      // optional compressed decode at a time, including during rapid song switches.
      item.decoding=decodeQueue.then(async()=>{
        if (asset!==item) return false;
        const encoded=await blob.arrayBuffer();
        if (asset!==item) return false;
        const data=await decode(encoded);
        if (asset!==item || data.numberOfChannels<1 || data.numberOfChannels>8 ||
            !(data.length>0) || data.length*data.numberOfChannels*4>maxDecoded) return false;
        item.decoded=data; return true;
      }).catch(()=>false);
      decodeQueue=item.decoding;
    }
    return item.decoding;
  }
  function unlock() {
    if (disposed) return false;
    try {
      const ctx=context();
      if (ctx.state==='closed') return false;
      // Playback owns the shared context and awaits its resume before moving the playhead.
      if (ctx===owned && (ctx.state==='suspended' || ctx.state==='interrupted') && typeof ctx.startRendering!=='function') ctx.resume()?.catch?.(()=>{});
      return true;
    } catch {return false;}
  }
  async function start({position,rate=1,gain=1,fadeSeconds=0,sourceLimit=Infinity,sourceStart=0,sourceNode=null}={}) {
    cancel();
    if (disposed || !Number.isFinite(position) || !Number.isFinite(gain) || gain<=0 ||
        !Number.isFinite(rate) || rate<=0 || !Number.isFinite(fadeSeconds) || !Number.isFinite(sourceStart) ||
        !(sourceLimit>sourceStart) || !unlock()) return false;
    const id=generation, item=asset, ctx=context(), now=ctx.currentTime, wall=performance.now();
    const fade=bounded(fadeSeconds,0,Math.max(0,(sourceLimit-position)/rate));
    const offline=typeof ctx.startRendering==='function';
    const cutoff=now+fade, valid=()=>!disposed && generation===id && (offline || ctx.state==='running');
    const onStateChange=()=>{if (!offline && ctx.state!=='running' && id===generation) cancel();};
    const nodes=[];
    let source=null, send=null, external=null, level=null, cleanupTimer;
    function close() {
      clearTimeout(cleanupTimer);
      ctx.removeEventListener?.('statechange',onStateChange);
      if (external && send) {try {external.disconnect(send);} catch {}}
      if (source) {source.onended=null;try {source.stop();} catch {}}
      for (const node of nodes) {try {node.disconnect();} catch {}}
    }
    try {
      const live=sourceNode?.context===ctx && fade>=.06;
      if (!valid()) {
        // A denied/stalled resume is outside the dry transport. A late grant cannot replay this stop.
        return false;
      }
      if (live) {
        // The tapped source has already undergone the browser's pitch-preserving rate change.
        if (!impulse || impulse.ctx!==ctx) {
          const a=new Float32Array([1]);
          // A ConvolverNode requires an impulse at the device sample rate.
          const length=Math.ceil(decaySeconds*ctx.sampleRate), nativeIR=ctx.createBuffer(2,length,ctx.sampleRate);
          for (let ch=0;ch<2;ch++) {
            const reference=roomResponse(a,ch), output=nativeIR.getChannelData(ch);
            for (let i=0;i<length;i++) {
              const n=i*roomRate/ctx.sampleRate,index=Math.floor(n);
              const value=reference[index]+((reference[index+1]||0)-reference[index])*(n-index);
              output[i]=value*roomRate/ctx.sampleRate;
            }
          }
          impulse={ctx,buffer:nativeIR};
        }
        external=sourceNode; send=ctx.createGain();
        const reverb=ctx.createConvolver(); level=ctx.createGain();
        nodes.push(send,reverb,level); reverb.normalize=false;reverb.buffer=impulse.buffer;
        const onset=Math.max(now,cutoff-seedSeconds);
        send.gain.setValueAtTime(0,now);send.gain.setValueAtTime(0,onset);
        send.gain.linearRampToValueAtTime(1,onset+.008);send.gain.setValueAtTime(1,cutoff-.006);
        send.gain.linearRampToValueAtTime(0,cutoff);
        level.gain.value=Math.min(gain,2)*wetLevel;
        external.connect(send);send.connect(reverb);reverb.connect(level);level.connect(ctx.destination);
        const active={close};voice=active;
        if (!offline) ctx.addEventListener?.('statechange',onStateChange);
        cleanupTimer=setTimeout(()=>{if (voice===active) {voice=null;close();}},(fade+decaySeconds+.12)*1000);
        return true;
      }
      if (!item) return false;
      const wet=await makeWetBuffer(ctx,item,Math.min(sourceLimit,position+fade*rate),Math.max(0,sourceStart),valid);
      if (!wet || !valid()) return false;
      const target=cutoff-wet.history;
      const time=Math.max(ctx.currentTime,target), offset=Math.max(0,time-target);
      // Do not emit a delayed sample after a suspended tab resumes or after a slow disk read.
      if (performance.now()-wall>1000*(Math.max(0,fade-wet.history)+.14) || offset>=wet.buffer.duration) return false;
      source=ctx.createBufferSource(); level=ctx.createGain();nodes.push(source,level);
      source.buffer=wet.buffer;
      level.gain.setValueAtTime(0,time);level.gain.linearRampToValueAtTime(Math.min(gain,2)*wetLevel,time+.007);
      source.connect(level);level.connect(ctx.destination);
      const active={close};voice=active;
      if (!offline) ctx.addEventListener?.('statechange',onStateChange);
      source.onended=()=>{if (voice===active) {voice=null;close();}};
      source.start(time,offset);
      return true;
    } catch {
      close(); if (valid()) voice=null;
      return false;
    }
  }
  function dispose() {
    disposed=true; cancel();asset=null;impulse=null;
    if (owned) {try {owned.close()?.catch?.(()=>{});} catch {} owned=null;}
  }
  return {prepare,unlock,start,cancel,dispose};
}
