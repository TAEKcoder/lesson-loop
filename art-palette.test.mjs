import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAlbumPalette, resetAlbumPalette } from './next/art-palette.js';
import { createAlbumCoverDisplay } from './next/album-cover-display.js';

function pageTarget() {
  const values=new Map(), attributes=new Map();
  const target={
    values,attributes,
    style:{setProperty:(key,value)=>values.set(key,value),removeProperty:key=>values.delete(key)},
    setAttribute:(key,value)=>attributes.set(key,value),removeAttribute:key=>attributes.delete(key),
    ownerDocument:{createElement(tag) {
      assert.equal(tag,'canvas');
      let drawn;
      return {getContext:()=>({
        drawImage(image,x,y,w,h) {
          assert.equal(x+y,0);assert.equal(w,h);assert.ok(w<=48 && w>=24);
          drawn=image;
        },
        getImageData() {
          if (drawn.unreadable) throw new Error('Canvas read blocked');
          return {data:new Uint8ClampedArray(drawn.pixels.flat())};
        }
      })};
    }}
  };
  return target;
}

const image=(pixels,extra={})=>({naturalWidth:1600,naturalHeight:1600,pixels,...extra});
const repeated=(color,count)=>Array.from({length:count},()=>color);
function channels(target,name) {
  return target.values.get('--album-'+name).match(/[\da-f]{2}/gu).map(channel=>parseInt(channel,16));
}
function luminance(channels) {
  return channels.reduce((sum,value,i)=>{
    const norm=value/255;
    return sum+[.2126,.7152,.0722][i]*(norm<=.04045?norm/12.92:((norm+.055)/1.055)**2.4);
  },0);
}
function contrast(a,b) {
  const lums=[luminance(a),luminance(b)].sort((a,b)=>b-a);
  return (lums[0]+.05)/(lums[1]+.05);
}

test('small sampler chooses a coherent colored accent over light margins, near-black ink and transparent pixels',()=>{
  const target=pageTarget();
  const cyan=[20,180,210,255];
  const colors=[...repeated([248,248,247,255],350),...repeated([6,6,6,255],250),
    ...repeated([240,0,0,0],600),...repeated(cyan,48),...repeated([247,50,20,255],6)];
  assert.equal(applyAlbumPalette(image(colors),target),true);
  assert.equal(target.attributes.has('data-album-palette'),true);
  const [r,g,b]=channels(target,'accent');
  assert.ok(b>g && g>r+35);
  const original=Object.fromEntries(target.values);
  applyAlbumPalette(image(colors.toReversed()),target);
  assert.deepEqual(Object.fromEntries(target.values),original);
  applyAlbumPalette(image(repeated([200,70,24,255],40)),target);
  const [r2,g2,b2]=channels(target,'accent');
  assert.ok(r2>g2 && g2>b2);
  assert.notEqual(target.values.get('--album-bg'),original['--album-bg']);
});

test('pure white, near-black and grayscale artwork make a neutral silver and charcoal palette',()=>{
  const target=pageTarget();
  for (const n of [0,255,132]) {
    assert.equal(applyAlbumPalette(image([[n,n,n,255]]),target),true);
    for (const name of ['accent','bg','rail','surface','text']) {
      const [r,g,b]=channels(target,name);
      assert.equal(r,g);assert.equal(g,b);
    }
  }
});

test('primary label, text, muted labels, waveform and borders remain legible for varied cover colors',()=>{
  const target=pageTarget();
  for (const r of [0,32,96,196,255]) for (const g of [0,37,170,255]) for (const b of [0,43,165,255]) {
    applyAlbumPalette(image([[r,g,b,255]]),target);
    for (const bg of ['bg','rail','panel','surface','hover','selected']) {
      assert.ok(contrast(channels(target,'text'),channels(target,bg))>=7);
      for (const name of ['muted','accent']) assert.ok(contrast(channels(target,name),channels(target,bg))>=4.5);
      for (const name of ['wave-active','wave-base','wave-selected','border']) {
        assert.ok(contrast(channels(target,name),channels(target,bg))>=3);
      }
    }
    assert.ok(contrast(channels(target,'accent'),channels(target,'on-accent'))>=7);
  }
});

test('unavailable, transparent and unreadable covers clear only the previous artwork theme',()=>{
  const target=pageTarget();
  target.style.setProperty('--unrelated','#abc');
  for (const unusable of [null,image([[10,20,30,0]]),image([],{naturalWidth:0}),image([],{unreadable:true})]) {
    assert.equal(applyAlbumPalette(image([[220,20,80,255]]),target),true);
    assert.equal(applyAlbumPalette(unusable,target),false);
    assert.deepEqual([...target.values],[['--unrelated','#abc']]);
    assert.equal(target.attributes.has('data-album-palette'),false);
  }
  resetAlbumPalette(target);
  assert.equal(target.values.size,1);
});

test('track changes carry colors, release old sleeves, and accept only the current artwork lookup', async t=>{
  const root=pageTarget(), reviews=[], revoked=[], reveals=[], discMoves=[], lookups=new Map();
  const pixels=new Map();
  let reduced=false;
  function element() {
    return {
      dataset:{}, style:pageTarget().style, classList:{add(){},remove(){}}, setAttribute(){},
      removeAttribute(key){delete this[key];},
      animate(){
        const effect={cancel(){this.canceled=true;}};
        reveals.push(effect);
        return effect;
      }
    };
  }
  const sleeve=element(), background=element(), button=element(), container=element(), card=element(), disc=element();
  disc.animate=frames=>{
    const step=Promise.withResolvers();
    const effect={finished:step.promise,finish:step.resolve,cancel:()=>step.reject(new Error('canceled')),to:frames.at(-1).translate};
    discMoves.push(effect);
    return effect;
  };
  button.querySelector=()=>({});
  container.closest=()=>card;
  card.querySelector=()=>background;
  container.querySelector=s=>s==='img'?sleeve:s==='.vinyl'?disc:button;
  function global(key,value) {
    const old=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{configurable:true,value});
    t.after(()=>{if(old)Object.defineProperty(globalThis,key,old);else delete globalThis[key];});
  }
  global('document',{documentElement:root,querySelector:()=>null});
  global('window',{matchMedia:()=>({get matches(){return reduced;}})});
  global('getComputedStyle',()=>({translate:'none'}));
  global('Image',class {
    naturalWidth=20;
    naturalHeight=20;
    get pixels(){return [pixels.get(this.src)];}
    async decode(){}
  });
  t.mock.method(URL,'createObjectURL',blob=>{
    const url='blob:test-'+pixels.size;
    pixels.set(url,blob.color);
    return url;
  });
  t.mock.method(URL,'revokeObjectURL',url=>revoked.push(url));
  const display=createAlbumCoverDisplay(container,async()=>null,(title,artist,{signal})=>{
    const lookup=Promise.withResolvers();
    lookups.set(title,{...lookup,signal});
    return lookup.promise;
  },null,review=>reviews.push(review?.id));
  const song=id=>({id,title:id,artist:'Artist',titleEdited:true,hasAudio:true});
  const tint=()=>root.values.get('--album-accent');
  const settle=()=>new Promise(resolve=>setImmediate(resolve));
  display.update(song('A'),{});
  lookups.get('A').resolve({color:[255,30,16,255]});
  await settle();
  const firstTint=tint(), firstSleeve=sleeve.src;
  assert.ok(firstTint && firstSleeve);
  display.beginTrackChange(song('B'));
  display.update(song('B'),null);
  assert.equal(tint(),firstTint);
  assert.equal(sleeve.src,undefined);assert.equal(background.src,undefined);
  assert.deepEqual(revoked,[]);assert.equal(discMoves.at(-1).to,'-40%');assert.equal(reviews.at(-1),undefined);
  display.update(song('B'),{});
  display.beginTrackChange(song('C'));
  assert.equal(lookups.get('B').signal.aborted,true);
  display.update(song('C'),{});
  lookups.get('B').resolve({color:[10,240,20,255]});
  await settle();
  assert.equal(tint(),firstTint);assert.equal(sleeve.src,undefined);assert.equal(reviews.at(-1),'C');
  lookups.get('C').resolve({color:[20,30,240,255]});
  await settle();
  assert.equal(sleeve.src,undefined);
  assert.equal(discMoves.length,1,'interrupted selection uses the insertion already underway');
  discMoves.at(-1).finish();
  await settle();
  assert.equal(discMoves.at(-1).to,'0px');
  assert.ok(revoked.includes(firstSleeve));
  assert.notEqual(tint(),firstTint);
  assert.equal(sleeve.alt,'C 앨범 커버');assert.equal(reveals.length,2);
  reduced=true;
  display.beginTrackChange(song('D'));
  assert.ok(reveals.every(x=>x.canceled));
  display.update(song('D'),{});
  lookups.get('D').resolve({color:[240,20,150,255]});
  await settle();
  assert.equal(sleeve.alt,'D 앨범 커버');assert.equal(reveals.length,2);assert.equal(discMoves.length,2);
  display.beginTrackChange(song('E'));
  display.update(song('E'),{});
  assert.ok(tint());
  lookups.get('E').resolve(null);
  await settle();
  assert.equal(tint(),undefined);assert.equal(sleeve.src,undefined);
  assert.equal(new Set(revoked).size,pixels.size);
});
