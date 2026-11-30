import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAlbumPalette, resetAlbumPalette } from './next/art-palette.js';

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
