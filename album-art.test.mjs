import assert from 'node:assert/strict';
import test from 'node:test';
import { readAlbumArt } from './next/track-identity.js';

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ2kAAAAASUVORK5CYII=','base64');
const back=Buffer.concat([png,Buffer.from([1])]);
const enc=s=>Buffer.from(s,'latin1');
const bytes=(...chunks)=>Buffer.concat(chunks);
function u32(n,little=false){const b=Buffer.alloc(4);if(little)b.writeUInt32LE(n);else b.writeUInt32BE(n);return b;}
const sync=n=>Buffer.from([n>>>21&127,n>>>14&127,n>>>7&127,n&127]);

function frame(version,data,flags=0) {
  return version===2?bytes(enc('PIC'),u32(data.length).subarray(1),data):
    bytes(enc('APIC'),version===4?sync(data.length):u32(data.length),Buffer.from([0,flags]),data);
}
function tag(version,...frames) {
  const body=bytes(...frames);
  return bytes(enc('ID3'),Buffer.from([version,0,0]),sync(body.length),body);
}
function picture(version,type,data,mime='image/png'){
  return bytes(Buffer.from([0]),version===2?enc(mime==='-->'?'-->':'PNG'):enc(mime+'\0'),Buffer.from([type]),enc('description\0'),data);
}
function flacPicture(type,image,mime='image/png'){
  return bytes(u32(type),u32(mime.length),enc(mime),u32(0),u32(1),u32(1),u32(32),u32(0),u32(image.length),image);
}
function flacBlock(type,data,last=false){return bytes(Buffer.from([type+(last?128:0)]),u32(data.length).subarray(1),data);}
const atom=(id,data)=>bytes(u32(data.length+8),enc(id),data);
function cover(data){return atom('covr',atom('data',bytes(u32(14),u32(0),data)));}
async function expectImage(file,expected=png){
  const image=await readAlbumArt(file);
  assert.ok(image instanceof Blob);assert.equal(image.type,'image/png');
  assert.deepEqual(Buffer.from(await image.arrayBuffer()),expected);
}

test('standalone Blob with ID3v2.2, v2.3 or v2.4 prefers the front cover, ignoring linked or non-image frames',async()=>{
  for(const version of [2,3,4]){
    const body=tag(version,
      frame(version,picture(version,3,png,'-->')),frame(version,picture(version,3,enc('<svg>external</svg>'))),
      frame(version,picture(version,4,back)),frame(version,picture(version,3,png)));
    await expectImage(new Blob([body]));
    assert.equal(await readAlbumArt(new Blob([tag(version,frame(version,picture(version,3,png,'-->')))])),null);
  }
});

test('ID3v2.4 UTF-16 description and grouping/data-length/unsync byte handling preserve picture bytes',async()=>{
  const payload=bytes(png,Buffer.from([0xff,0xe0]));
  const image=bytes(Buffer.from([1]),enc('image/png\0'),Buffer.from([3,0xff,0xfe]),Buffer.from('설명\0','utf16le'),payload);
  const raw=bytes(Buffer.from([2]),sync(image.length),image);
  const encoded=Buffer.from([...raw].flatMap((x,i)=>x===255&&raw[i+1]>=224?[255,0]:[x]));
  await expectImage(new Blob([tag(4,frame(4,encoded,0x43))]),payload);
});

test('native FLAC can return a fallback picture or a later front cover; ignores external URLs and malformed field lengths',async()=>{
  const file=data=>new Blob([enc('fLaC'),...data]);
  const linked=flacPicture(3,enc('https://invalid.example/test'),'-->');
  await expectImage(file([flacBlock(6,linked),flacBlock(6,flacPicture(4,back),true)]),back);
  await expectImage(file([flacBlock(6,flacPicture(4,back)),flacBlock(6,flacPicture(3,png),true)]));
  const invalid=flacPicture(3,png);invalid.writeUInt32BE(0xffffffff,4);
  assert.equal(await readAlbumArt(file([flacBlock(6,invalid,true)])),null);
});

test('M4A covr and RIFF / AIFF embedded ID3 pictures after large audio blocks are read by offsets',async()=>{
  const audio=Buffer.alloc(2*1024*1024);
  const payload=tag(3,frame(3,picture(3,3,png)));
  const chunk=(id,data,little)=>bytes(enc(id),u32(data.length,little),data,Buffer.alloc(data.length%2));
  const container=(magic,data,little)=>bytes(enc(magic),u32(data.length,little),data);
  for(const data of [
    bytes(atom('ftyp',enc('M4A ')),atom('mdat',audio),atom('moov',atom('udta',atom('meta',bytes(u32(0),atom('ilst',cover(png))))))),
    container('RIFF',bytes(enc('WAVE'),chunk('data',audio,true),chunk('id3 ',payload,true)),true),
    container('FORM',bytes(enc('AIFF'),chunk('SSND',audio,false),chunk('ID3 ',payload,false)),false)
  ]) {
    const blob=new Blob([data]);let read=0;
    await expectImage({size:blob.size,slice(a,b){read+=b-a;return blob.slice(a,b);}});
    assert.ok(read<16384,'audio chunk was skipped');
  }
});

test('Vorbis and Opus recover a spanning base64 METADATA_BLOCK_PICTURE comment even after a bad candidate',async()=>{
  function page(data,lacing,flags) {const h=Buffer.alloc(27);h.write('OggS');h[5]=flags;h[26]=lacing.length;return bytes(h,Buffer.from(lacing),data);}
  const list=[enc('METADATA_BLOCK_PICTURE=!!!'),enc('metadata_block_picture='+flacPicture(3,png).toString('base64'))];
  const comments=bytes(u32(240,true),Buffer.alloc(240,88),u32(list.length,true),...list.flatMap(x=>[u32(x.length,true),x]));
  for (const [head,type] of [[enc('OpusHead'),enc('OpusTags')],[enc('\x01vorbis'),enc('\x03vorbis')]]){
    const packet=bytes(type,comments),rest=packet.subarray(255);
    await expectImage(new Blob([page(head,[head.length],2),page(packet.subarray(0,255),[255],0),page(rest,[rest.length],1)]));
  }
});

test('oversized artwork is skipped without reading it and missing/truncated images return null',async()=>{
  const blob=new Blob([tag(3,frame(3,Buffer.alloc(9*1024*1024)),frame(3,picture(3,3,png)))]);
  let read=0;
  await expectImage({size:blob.size,slice(a,b){read+=b-a;return blob.slice(a,b);}});
  assert.ok(read<16384);
  for(const bad of [null,new Blob(),new Blob([enc('not audio data')]),new Blob([tag(3,frame(3,picture(3,3,enc('https://test.invalid/a.jpg'))))]),new Blob([enc('ID3\x03\x00\x00'),sync(2048),enc('APIC'),u32(4096),enc('\x00\x00')])])
    assert.equal(await readAlbumArt(bad),null);
});
