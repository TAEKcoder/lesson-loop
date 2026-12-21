// One pinned Tesseract browser worker per import. Workers only receive decoded
// pixels, and fetch their program and language models from this player.
function createScreenshotOcr(signal, report) {
  const inlineAssets = document.getElementById('lesson-ocr-assets');
  const bundled = inlineAssets ? JSON.parse(inlineAssets.textContent) : null;
  const bytes = name => Uint8Array.from(atob(bundled[name]), char => char.charCodeAt(0));
  const releasedModule = /\/releases\/[^/]+\/[^/]+$/.test(new URL(import.meta.url).pathname);
  const assets = new URL(releasedModule ? '../../assets/ocr-v1/' : '../dist/assets/ocr-v1/', import.meta.url);
  let workerUrl = new URL('worker.min.js', assets).href;
  if (bundled) {
    // Loading the core first defines TesseractCore without relying on file:// fetch.
    workerUrl = URL.createObjectURL(new Blob([
      bytes('tesseract-core-lstm.wasm.js'), '\n;\n', bytes('worker.min.js')
    ], {type:'text/javascript'}));
  }
  let worker;
  try {
    worker = new Worker(workerUrl);
  } catch (error) {
    if (bundled) URL.revokeObjectURL(workerUrl);
    throw error;
  }
  let pending = null;
  let failed = null;
  let nextId = 0;
  function fail(error) {
    failed = error;
    if (pending) pending.reject(error);
    pending = null;
  }
  function abort() { fail(new DOMException('가져오기를 취소했습니다.', 'AbortError')); }
  signal?.addEventListener('abort', abort);
  worker.onerror = event => fail(new Error(event.message || '문자 인식기가 응답하지 않습니다.'));
  worker.onmessageerror = () => fail(new Error('문자 인식 결과를 읽을 수 없습니다.'));
  worker.onmessage = ({data}) => {
    if (!pending || data.jobId !== pending.id) return;
    if (data.status === 'progress') {
      report(data.data.status, data.data.progress);
      return;
    }
    const job = pending;
    pending = null;
    if (data.status === 'resolve') job.resolve(data.data);
    else job.reject(new Error(String(data.data)));
  };
  // The pinned 7.0 worker's request/response interface allows cancellation even
  // before its language models finish loading. Jobs for a batch are sequential.
  function run(action, payload, transfer = []) {
    if (signal?.aborted) abort();
    if (failed) return Promise.reject(failed);
    return new Promise((resolve,reject) => {
      const id = String(++nextId);
      pending = {id,resolve,reject};
      worker.postMessage({workerId:'lesson-ocr',jobId:id,action,payload},transfer);
    });
  }
  return {
    async initialize() {
      await run('load', {options:{lstmOnly:true, corePath:new URL('tesseract-core-lstm.wasm.js',assets).href}});
      const languages = ['kor','eng'];
      const langs = bundled ? languages.map(code => ({code,data:bytes(code+'.traineddata.gz')})) : languages;
      await run('loadLanguage',{langs,options:{langPath:assets.href,lstmOnly:true,gzip:true,cacheMethod:'none'}});
      await run('initialize',{langs:languages.join('+'),oem:1,config:{}});
    },
    recognize(image, wide) {
      // Chat messages form one column. Wide desktop captures can contain
      // several windows, so let the recognizer segment those into blocks.
      return run('recognize',{image,options:{tessedit_pageseg_mode:wide?'3':'6',user_defined_dpi:'250'},output:{text:true}},[image.buffer]);
    },
    close() {
      signal?.removeEventListener('abort',abort);
      worker.terminate();
      if (bundled) URL.revokeObjectURL(workerUrl);
    }
  };
}

async function screenshotPixels(file, signal) {
  const image = new Image();
  const url = URL.createObjectURL(file);
  const canvas = document.createElement('canvas');
  try {
    image.src = url;
    await image.decode();
    signal?.throwIfAborted();
    const w = image.naturalWidth, h = image.naturalHeight;
    // Enlarge ordinary phone captures without creating an unbounded bitmap
    // for an unusually long chat or a full-resolution desktop screenshot.
    const scale = Math.min(2,Math.max(1,1400/w),8192/Math.max(w,h),Math.sqrt(8_000_000/(w*h)));
    canvas.width = Math.max(1,Math.round(w*scale));
    canvas.height = Math.max(1,Math.round(h*scale));
    const ctx = canvas.getContext('2d',{willReadFrequently:true});
    ctx.fillStyle = '#fff';
    ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(image,0,0,canvas.width,canvas.height);
    const bitmap = ctx.getImageData(0,0,canvas.width,canvas.height);
    const rgba = bitmap.data;
    let light = 0, samples = 0;
    for (let i=0; i<rgba.length; i+=4*197) {
      if (rgba[i]*.299+rgba[i+1]*.587+rgba[i+2]*.114 >= 120) light++;
      samples++;
    }
    const inverted = light < samples/2;
    for (let i=0; i<rgba.length; i+=4) {
      const gray = rgba[i]*.299+rgba[i+1]*.587+rgba[i+2]*.114;
      rgba[i] = rgba[i+1] = rgba[i+2] = inverted ? 255-gray : gray;
    }
    ctx.putImageData(bitmap,0,0);
    const png = await new Promise(resolve => canvas.toBlob(resolve,'image/png'));
    if (!png) throw new Error('이미지를 해석할 수 없습니다.');
    return {image:new Uint8Array(await png.arrayBuffer()),wide:w>h*1.9};
  } finally {
    URL.revokeObjectURL(url);
    canvas.width = canvas.height = 0;
  }
}

export async function recognizeLessonImages(files, {signal,onProgress} = {}) {
  const images = Array.from(files);
  signal?.throwIfAborted();
  if (!images.length) return [];
  let index = 0, ocr;
  const progress = (status,value) => onProgress?.({index,total:images.length,file:images[index],status,progress:value});
  const results = [];
  try {
    progress('한글 문자 인식기 준비 중',0);
    ocr = createScreenshotOcr(signal,(stage,fraction) => {
      if (stage === 'recognizing text') progress('이미지에서 글자 읽는 중',.15+.85*fraction);
    });
    await ocr.initialize();
    for (const file of images) {
      signal?.throwIfAborted();
      progress('이미지 읽는 중',0);
      try {
        const {image,wide} = await screenshotPixels(file,signal);
        signal?.throwIfAborted();
        progress('이미지에서 글자 읽는 중',.15);
        const result = await ocr.recognize(image,wide);
        const text = result.text.trim();
        results.push(text ? {file,text} : {file,text:'',error:'이미지에서 읽을 수 있는 글자가 없습니다.'});
      } catch (error) {
        if (signal?.aborted || error.name === 'AbortError') throw error;
        results.push({file,text:'',error:'이미지를 읽지 못했습니다. 다른 캡처를 선택하거나 내용을 입력해 주세요.'});
      }
      progress('이미지 읽기 완료',1);
      index++;
    }
  } catch (error) {
    signal?.throwIfAborted();
    if (error.name === 'AbortError') throw error;
    return images.map(file=>({file,text:'',error:'문자 인식기를 준비하지 못했습니다. 다시 시도하거나 내용을 입력해 주세요.'}));
  } finally {
    ocr?.close();
  }
  return results;
}
