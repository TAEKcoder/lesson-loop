import test from 'node:test';
import assert from 'node:assert/strict';
import { getWeekStopMarkers, selectWeekStopMarker, moveWeekStopMarker, removeWeekStopMarker,
  reconcileWeekMarkers, validWeekMarkers } from './next/week-markers.js';
import { normalizeLibrary, validateBackup } from './next/library-model.js';
import { mergeMaterialRows } from './next/material-import-store.js';
import { effectiveLessonStop } from './next/playback-plan.js';

function libraryWith(week) {
  const track = {id:'song', title:'Practice', duration:70, weeks:[
    week, {start:3,end:19}, {start:15,end:35}, {start:35,end:null},
  ]};
  return {teachers:[{id:'teacher',name:'연우',tracks:[track]}]};
}

test('adding, reselecting, disabling and deleting markers affect only the requested selection', () => {
  const week = {start:1,end:8};
  assert.ok(selectWeekStopMarker(week,6.25));
  assert.ok(selectWeekStopMarker(week,2));
  assert.ok(selectWeekStopMarker(week,6.25));
  assert.deepEqual(week.stopMarkers,[2,6.25]);
  assert.equal(week.stopAt,6.25);
  const list = getWeekStopMarkers(week);
  list.splice(0);
  assert.equal(week.stopMarkers.length,2);
  const before = structuredClone(week);
  for (const seconds of [NaN,Infinity,'3',1,1.09,8.01]) assert.equal(selectWeekStopMarker(week,seconds),false);
  assert.equal(removeWeekStopMarker(week,7),false);
  assert.deepEqual(week,before);

  week.stopEnabled = false;
  reconcileWeekMarkers({weeks:[week]});
  assert.equal(week.stopAt,6.25);
  assert.equal(week.stopEnabled,false);
  selectWeekStopMarker(week,2);
  removeWeekStopMarker(week,6.25);
  assert.equal(week.stopEnabled,true);
  assert.equal(week.stopAt,2);
  selectWeekStopMarker(week,4);
  removeWeekStopMarker(week,4);
  assert.deepEqual(week.stopMarkers,[2]);
  assert.equal(week.stopEnabled,false);
  assert.equal(week.stopAt,undefined);
  assert.ok(validWeekMarkers(week));
});

test('backup restore migrates old disabled selections and preserves independent lists for overlapping weeks', () => {
  const library = libraryWith({start:0,end:10,stopAt:5,stopEnabled:false});
  const song = library.teachers[0].tracks[0];
  Object.assign(song.weeks[1],{stopMarkers:[11,5,5],stopAt:5,stopEnabled:true});
  const backup = {type:'lessonloop-backup',version:1,library,audio:[]};
  const original = structuredClone(backup);
  assert.equal(validateBackup(backup),backup);
  assert.deepEqual(backup,original);
  normalizeLibrary(library);
  assert.deepEqual(song.weeks[0].stopMarkers,[5]);
  assert.deepEqual(song.weeks[1].stopMarkers,[5,11]);
  assert.equal(effectiveLessonStop(song,0,70),null);
  assert.equal(effectiveLessonStop(song,1,70),5);
  removeWeekStopMarker(song.weeks[0],5);
  const next = normalizeLibrary(validateBackup(JSON.parse(JSON.stringify(backup))).library);
  assert.equal(next.teachers[0].tracks[0].weeks[0].stopAt,undefined);
  assert.deepEqual(next.teachers[0].tracks[0].weeks[1],song.weeks[1]);
  assert.deepEqual(next.teachers[0].tracks[0].weeks[2],{start:15,end:35});
});

test('changing the trim, source duration or week range prunes only out-of-range stops', () => {
  const first = {start:1,end:15,stopMarkers:[2,3,4,5,9,13],stopAt:13,stopEnabled:true};
  const second = {start:4,end:null,stopMarkers:[5,8,11],stopAt:8,stopEnabled:false};
  const library = libraryWith(first);
  const song = library.teachers[0].tracks[0];
  song.weeks[1] = second;
  song.trim = {start:3,end:12};
  song.duration = 9;
  reconcileWeekMarkers(song);
  assert.deepEqual(first.stopMarkers,[4,5,9]);
  assert.equal(first.stopAt,undefined);
  assert.equal(first.stopEnabled,false);
  assert.deepEqual(second.stopMarkers,[5,8]);
  assert.equal(second.stopAt,8);
  assert.equal(second.stopEnabled,false);

  const savedSecond = structuredClone(second);
  const row = {teacherId:'teacher',trackId:'song',title:'새 이름',weeks:[{start:4,end:8}]};
  mergeMaterialRows(library,[row],new Map(),{keepSavedRanges:true});
  assert.deepEqual(song.weeks[0].stopMarkers,[5]);
  assert.deepEqual(song.weeks[1],savedSecond);
});

test('new backup rejects invalid list entries and dangling selection; legacy backups remain readable', () => {
  const base = {start:3,end:7};
  for (const invalid of [
    {stopMarkers:false}, {stopMarkers:'4'}, {stopMarkers:null}, {stopMarkers:[null]},
    {stopMarkers:[3.099]}, {stopMarkers:[8]}, {stopMarkers:['4']}, {stopMarkers:[Infinity]},
    {stopAt:4,stopMarkers:[]}, {stopAt:4,stopMarkers:[5],stopEnabled:true},
    {stopEnabled:true,stopMarkers:[4]}, {stopEnabled:'true',stopMarkers:[4]},
  ]) {
    const week = {...base,...invalid};
    assert.equal(validWeekMarkers(week),false);
    assert.throws(() => validateBackup({type:'lessonloop-backup',version:1,library:libraryWith(week)}),/자동 정지/);
  }
  assert.ok(validWeekMarkers({...base,stopAt:4}));
  assert.ok(validWeekMarkers({...base,stopAt:null,stopEnabled:false}));
  assert.ok(validWeekMarkers({...base,stopMarkers:[3.1,7]}));
  assert.equal(effectiveLessonStop({weeks:[{...base,stopMarkers:[5],stopAt:4,stopEnabled:true}]},0,10),null);
});

test('moving a marker preserves its selection, disabled state and neighboring points', () => {
  const week = {start:2, end:7, stopAt:4.111, stopEnabled:false, stopMarkers:[3,4.111,6]};
  assert.ok(moveWeekStopMarker(week,4.111,6.755));
  assert.deepEqual(week.stopMarkers,[3,6,6.755]);
  assert.equal(week.stopAt,6.755);
  assert.equal(week.stopEnabled,false);
  week.stopEnabled = true;
  assert.ok(moveWeekStopMarker(week,3,5.125));
  assert.equal(week.stopAt,6.755);
  assert.equal(week.stopEnabled,true);
  const saved = structuredClone(week);
  for (const [from,to] of [[3,4],[6,5.125],[6,5.1251],[6,2.099],[6,7.001],[6,NaN]]) {
    assert.equal(moveWeekStopMarker(week,from,to),false);
    assert.deepEqual(week,saved);
  }
  assert.ok(moveWeekStopMarker(week,6.755,2.1));
  assert.ok(removeWeekStopMarker(week,2.1));
  reconcileWeekMarkers({weeks:[week]});
  assert.deepEqual(week.stopMarkers,[5.125,6]);
  assert.equal(week.stopAt,undefined);
  assert.equal(week.stopEnabled,false);
  const legacy = {start:0,end:8,stopAt:3.14,stopEnabled:true};
  assert.ok(moveWeekStopMarker(legacy,3.14,4));
  assert.deepEqual(getWeekStopMarkers(legacy),[4]);
  assert.equal(legacy.stopAt,4);
});
