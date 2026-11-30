import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';

const MB='https://musicbrainz.org/ws/2/recording/';
const CAA='https://coverartarchive.org/';
const first='aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa', group='bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb';
const other='cccccccc-cccc-4ccc-cccc-cccccccccccc', collection='dddddddd-dddd-4ddd-dddd-dddddddddddd';
const jpeg=new Uint8Array([255,216,255,224,0,1,2,3,4,255,217]);
const jpg=()=>new Response(jpeg,{headers:{'Content-Type':'image/jpeg'}});
const cd=n=>[{name:n,artist:{name:n}}];
const release=(id,groupId,date='2020-01-01',credits=cd('Test Band'))=>({id,date,status:'Official','artist-credit':credits,'release-group':{id:groupId,'primary-type':'Album'}});
const recording=(title,artist,releases)=>({title,'artist-credit':cd(artist),releases});
const json=(...recordings)=>Response.json({recordings});
let index=0;
const fresh=async()=> (await import('./next/online-cover.js?unit='+ ++index)).findOnlineCover;

function globalValue(t,key,value) {
 const descriptor=Object.getOwnPropertyDescriptor(globalThis,key);
 Object.defineProperty(globalThis,key,{value,configurable:true});
 t.after(()=>{if(descriptor) Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];});
}

test('empty, offline or already-canceled lookups send no artist or title', async t=>{
 const find=await fresh(), requests=t.mock.method(globalThis,'fetch',()=>{throw Error('unexpected');});
 assert.equal(await find('Track 01',''),null);
 assert.equal(await find('','Someone'),null);
 assert.equal(await find('Track','Someone',{signal:AbortSignal.abort()}),null);
 globalValue(t,'navigator',{onLine:false});
 assert.equal(await find('Track','Someone'),null);
 assert.equal(requests.mock.callCount(),0);
});

test('query uses quoted escaped artist/title and never uses arbitrary URLs from a recording', async t=>{
 const find=await fresh();const title='One "hit": (cut)?',artist='T & M';
 const fetched=[];
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  fetched.push([String(url),options]);
  if (String(url).startsWith(MB)) return json(recording(title,artist,[release('https://elsewhere.invalid/cover',group)]));
  return jpg();
 });
 const cover=await find(title,artist);
 assert.equal(cover.type,'image/jpeg');
 const query=new URL(fetched[0][0]);
 assert.equal(query.searchParams.get('query'),String.raw`recording:"One \"hit\"\: \(cut\)\?" AND artist:"T \& M"`);
 assert.deepEqual(fetched.slice(1).map(([url])=>url),[CAA+'release-group/'+group+'/front-250']);
 assert.ok(fetched.every(([,opts])=>opts.credentials==='omit' && opts.referrerPolicy==='no-referrer'));
});

test('matches only exact title and credited artist, ranks earliest official original, then tries next available art', async t=>{
 const find=await fresh(), requests=[];
 const r1=release(first,group,'2014-01-01');
 const later=release(other,null,'2020-01-01');
 const compilation=release(collection,group,'2000-01-01');compilation['release-group']['secondary-types']=['Compilation'];
 const live=recording('Track','Test Band',[release(collection,null,'1999-01-01')]);live.disambiguation='live at a festival';
 t.mock.method(globalThis,'fetch',url=>{
  url=String(url);requests.push(url);
  if (url.startsWith(MB)) return json(live,recording('Track (remix)','Test Band',[compilation]),recording('Track','Other Artist',[compilation]),
    recording('Track','Test Band',[compilation,later,r1,r1]));
  return url.includes(other)?jpg():new Response('missing',{status:404});
 });
 assert.equal((await find('Track','Test Band')).type,'image/jpeg');
 assert.deepEqual(requests.slice(1),[CAA+'release/'+first+'/front-250',CAA+'release-group/'+group+'/front-250',CAA+'release/'+other+'/front-250']);
});

test('recognizes exactly matching local-language performer aliases and combined credits', async t=>{
 const find=await fresh();
 const rec=recording('달','Bright Star',[release(first,null)]);
 rec['artist-credit'][0].artist.aliases=[{name:'새별'}];
 t.mock.method(globalThis,'fetch',url=>String(url).startsWith(MB)?json(rec):jpg());
 assert.ok(await find('달','새별'));
 const combo=await fresh();rec['artist-credit']=[
  {name:'A',artist:{name:'A'},joinphrase:' feat. '},{name:'B',artist:{name:'B'}}
 ];
 assert.ok(await combo('달','A & B'));
 const mismatch=await fresh();assert.equal(await mismatch('달','B'),null);
});

test('successful cover is cached across module loads; a different title never reuses it',async t=>{
 const cache=new Map();
 globalValue(t,'caches',{open:async()=>({
  put:(key,value)=>cache.set(key,value),delete:key=>cache.delete(key),
  match:key=>cache.get(key)?.clone(),keys:()=>[...cache.keys()]
 })});
 const urls=[];
 t.mock.method(globalThis,'fetch',url=>{
  urls.push(String(url));return String(url).startsWith(MB)?json(recording('First','Test Band',[release(first,null)])):jpg();
 });
 let find=await fresh();const one=await find('First','Test Band');
 find=await fresh();const two=await find('First','Test Band');
 assert.equal(two.size,one.size);assert.equal(urls.length,2);
 assert.equal(await find('Second','Test Band'),null);
 assert.equal(await find('Second','Test Band'),null);assert.equal(urls.length,3);
});

test('parallel subscribers share a request and one may leave without canceling another',async t=>{
 const find=await fresh();const requests=[];
 let resolveSearch;
 t.mock.method(globalThis,'fetch',url=>{requests.push(String(url));return String(url).startsWith(MB)?new Promise(resolve=>{resolveSearch=resolve;}):jpg();});
 const aborter=new AbortController();
 const one=find('Track','Test Band',{signal:aborter.signal}), two=find('Track','Test Band');
 while (!resolveSearch) await wait(1);
 aborter.abort();assert.equal(await one,null);
 resolveSearch(json(recording('Track','Test Band',[release(first,null)])));
 assert.equal((await two).type,'image/jpeg');assert.equal(requests.length,2);
});

test('canceling the last subscriber aborts underlying network and permits later retry',async t=>{
 const find=await fresh();let started=false,aborted=false;
 t.mock.method(globalThis,'fetch',(url,{signal})=>{started=true;return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>{
  aborted=true;reject(new Error('canceled'));
 }));});
 const caller=new AbortController(), cover=find('First','Test Band',{signal:caller.signal});
 while (!started) await wait(1);caller.abort();
 assert.equal(await cover,null);assert.ok(aborted);
});

test('search starts are at least one second apart; oversized and non-raster art is discarded',async t=>{
 const find=await fresh(),starts=[];
 t.mock.method(globalThis,'fetch',url=>{
  url=String(url);if(url.startsWith(MB)) {starts.push(Date.now());return json(...['One','Two'].map(title=>recording(title,'Test Band',[release(first,group)])));}
  return url.includes(first)?new Response(jpeg,{headers:{'Content-Length':String(10*1024*1024)}}):new Response('<svg/>',{headers:{'Content-Type':'image/svg+xml'}});
 });
 const [one,two]=await Promise.all([find('One','Test Band'),find('Two','Test Band')]);
 assert.equal(one,null);assert.equal(two,null);assert.ok(starts[1]-starts[0]>=995);
});

test('a transient busy search is retried once and long Retry-After is respected',async t=>{
 let calls=0;
 const find=await fresh();
 t.mock.method(globalThis,'fetch',url=>{
   if (!String(url).startsWith(MB)) return jpg();
   if (++calls===1) return new Response('',{status:503,headers:{'Retry-After':'1'}});
   return json(recording('Track','Test Band',[release(first,null)]));
 });
 assert.ok(await find('Track','Test Band'));assert.equal(calls,2);
 const otherFind=await fresh();t.mock.method(globalThis,'fetch',()=>{calls++;return new Response('',{status:429,headers:{'Retry-After':'300'}});});
 assert.equal(await otherFind('Track','Test Band'),null);assert.equal(calls,3);
});

const performerId='11111111-1111-4111-8111-111111111111';
const anotherPerformer='22222222-2222-4222-8222-222222222222';
function withPerformer(title,name,id=performerId) {
 const record=recording(title,name,[release(first,null,'2024-11-01',cd(name))]);
 record['artist-credit'][0].artist.id=id;
 return record;
}
test('an informative title-only filename sends only its song title and accepts one identifiable credited artist',async t=>{
 const title='별빛이 쏟아지는 작은 무대',find=await fresh(), urls=[];
 t.mock.method(globalThis,'fetch',url=>{
  urls.push(String(url));
  if(String(url).startsWith(MB))return Response.json({count:3,offset:0,recordings:[
   withPerformer(title,'별의 합주단'),withPerformer(title,'Starlit Band'),withPerformer(title+' (Live)','Else',anotherPerformer)]});
  return jpg();
 });
 assert.ok(await find(title,''));
 assert.equal(new URL(urls[0]).searchParams.get('query'),'recording:"'+title+'"');
 assert.equal(urls[1],CAA+'release/'+first+'/front-250');
});

test('a title-only search requires a complete page with a single unambiguous artist for every exact match',async t=>{
 const title='A Unique Rehearsal Title',one=withPerformer(title,'Band');
 const duet=withPerformer(title,'Band');duet['artist-credit'].push(...cd('Additional Artist'));
 const blank=withPerformer(title,'');
 const unknown=withPerformer(title,'[unknown]');
 const absent=recording(title,'Band',[release(first,null)]);
 const homonym=withPerformer(title,'Band',anotherPerformer);
 const cases=[
  {count:28,recordings:[one]}, {count:1,offset:2,recordings:[one]}, {recordings:[one]},
  {count:2,recordings:[one,duet]}, {count:2,recordings:[one,blank]}, {count:2,recordings:[one,absent]},
  {count:2,recordings:[one,homonym]}, {count:1,recordings:[unknown]},
  {count:1,recordings:[withPerformer(title+' acoustic','Band')]}
 ];
 for(const data of cases){
  const find=await fresh();let coverRequests=0;
  const mock=t.mock.method(globalThis,'fetch',url=>{if(!String(url).startsWith(MB))coverRequests++;return Response.json(data);});
  assert.equal(await find(title,''),null);assert.equal(coverRequests,0);
  mock.mock.restore();
 }
});

test('paths, short or generic uncredited titles and numbered exports stay private',async t=>{
 const find=await fresh();const requests=t.mock.method(globalThis,'fetch',()=>{throw new Error('unexpected network request');});
 for(const title of ['A','별','봄날','123','love','Track 002','제목 없음','준비운동곡','Audio_01','/Users/class/music','C:\\Music\\somefile','relative/artist/song',
   'party/file.mp3','file:///home/test','https://example.invalid/name','55555555-1111-4444-aaaa-555555555555']){
  assert.equal(await find(title,''),null,title);
 }
 assert.equal(await find('Track 003','Band'),null);
 assert.equal(await find('Downloads/private name','Band'),null);
 assert.equal(requests.mock.callCount(),0);
});

test('canceling a title-only search does not suppress a fresh request for that filename',async t=>{
 const find=await fresh(), title='The Last Rehearsal Light';
 let firstRequest,attempts=0;
 const started=new Promise(resolve=>{firstRequest=resolve;});
 t.mock.method(globalThis,'fetch',(url,{signal})=>{
   if (!String(url).startsWith(MB)) return jpg();
   if (++attempts===1) {firstRequest();return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(Error('aborted'))));}
   return Response.json({count:1,recordings:[withPerformer(title,'Night Stage')]});
 });
 const aborter=new AbortController(), canceled=find(title,'',{signal:aborter.signal});
 await started;aborter.abort();assert.equal(await canceled,null);
 assert.ok(await find(title,''));assert.equal(attempts,2);
});

test('manual refresh fetches again after a missed or cached cover, retaining a working cover when the service fails',async t=>{
  const find=await fresh(),title='Update this artwork',artist='Test Band';
  let available=false, searches=0, images=0;
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    if(String(url).startsWith(MB)){
      searches++;
      return available ? json(recording(title,artist,[release(first,group)])) : json();
    }
    images++;
    assert.equal(options.cache,'reload');
    return jpg();
  });
  assert.equal(await find(title,artist),null);
  available=true;
  assert.equal(await find(title,artist),null);
  const cover=await find(title,artist,{refresh:true});
  assert.equal(cover.type,'image/jpeg');
  assert.equal(await find(title,artist),cover);
  available=false;
  assert.equal(await find(title,artist,{refresh:true}),null);
  assert.equal(await find(title,artist),cover);
  assert.equal(searches,3);assert.equal(images,1);
});

test('matches the complete artist and title to the original recording and carries its credit through the cache',async t=>{
  const store=new Map(),requested=[];
  globalValue(t,'caches',{open:async()=>({
    put:(key,value)=>store.set(key,value),match:key=>store.get(key)?.clone(),
    delete:key=>store.delete(key),keys:()=>[...store.keys()]
  })});
  const artist='ALLDAY PROJECT',title='DO IT LIKE THIS';
  t.mock.method(globalThis,'fetch',async url=>{
    requested.push(String(url));
    if (!String(url).startsWith(MB)) return jpg();
    return json(recording('THIS',artist,[release(other,group)]),
      recording(title,'Someone Else',[release(collection,group)]),
      recording(title,artist,[release(first,group)]));
  });
  const module=await import('./next/online-cover.js?credit=1');
  const cover=await module.findOnlineCover('두잇라잇디스','올데이 프로젝트');
  const credit={title,artist,source:'MusicBrainz'};
  assert.deepEqual(module.getCoverCredit(cover),credit);
  assert.equal(new URL(requested[0]).searchParams.get('query'),'recording:"DO IT LIKE THIS" AND artist:"ALLDAY PROJECT"');
  assert.deepEqual(requested.slice(1),[CAA+'release/'+first+'/front-250']);
  const offline=await import('./next/online-cover.js?credit=2');
  globalValue(t,'navigator',{onLine:false});
  for(const [track,name] of [[title,artist],['두 잇 라이크 디스','올데이프로젝트']]){
    const cached=await offline.readCachedOnlineCover(track,name);
    assert.deepEqual(offline.getCoverCredit(cached),credit);
  }
  assert.equal(await offline.findOnlineCover('THIS',artist),null);
  assert.equal(await offline.findOnlineCover(title,'Another Artist'),null);
  assert.equal(requested.length,2);
});

test('a legacy cached image has no verified credit until the catalog confirms both fields',async t=>{
  const cache=new Map();
  const key='https://lesson-loop.invalid/cover/'+encodeURIComponent(JSON.stringify(['garden','the quartet']));
  cache.set(key,jpg());
  globalValue(t,'caches',{open:async()=>({
    put:(k,r)=>cache.set(k,r),match:k=>cache.get(k)?.clone(),delete:k=>cache.delete(k),keys:()=>[...cache.keys()]
  })});
  const api=await import('./next/online-cover.js?legacy=1');
  globalValue(t,'navigator',{onLine:false});
  const cached=await api.findOnlineCover('Garden','The Quartet');
  assert.ok(cached);assert.equal(api.getCoverCredit(cached),null);
  globalThis.navigator.onLine=true;
  const calls=t.mock.method(globalThis,'fetch',url=>String(url).startsWith(MB)
    ?json(recording('GARDEN','The Quartet',[release(first,group)])):jpg());
  const updated=await api.findOnlineCover('Garden','The Quartet');
  assert.deepEqual(api.getCoverCredit(updated),{title:'GARDEN',artist:'The Quartet',source:'MusicBrainz'});
  assert.equal(calls.mock.callCount(),2);
});

test('a title-only match supplies the discovered catalog artist separately from an artist-specific search',async t=>{
  const api=await import('./next/online-cover.js?title-only-credit=1'),title='All Quiet Tonight';
  t.mock.method(globalThis,'fetch',url=>String(url).startsWith(MB)
    ?Response.json({count:1,recordings:[withPerformer(title,'The Quartet')]}):jpg());
  const cover=await api.findOnlineCover(title,'');
  assert.deepEqual(api.getCoverCredit(cover),{title,artist:'The Quartet',source:'MusicBrainz'});
  assert.equal(await api.findOnlineCover(title,'Another Artist'),null);
});

test('artists sharing the same name and track title do not select an arbitrary cover',async t=>{
  const find=await fresh(),artist='Daylight',title='Stay';
  const calls=t.mock.method(globalThis,'fetch',()=>json(withPerformer(title,artist),withPerformer(title,artist,anotherPerformer)));
  assert.equal(await find(title,artist),null);assert.equal(calls.mock.callCount(),1);
});
