import test from 'node:test';
import assert from 'node:assert/strict';
import { groupClassesByDay, compareClassSchedules } from './next/class-schedule.js';

function labels(entries) {
  return groupClassesByDay(entries.map(([name,schedule])=>({name,schedule})))
    .map(group=>[group.label,group.teachers.map(teacher=>teacher.name)]);
}

test('orders calendar days, then teachers by time with unspecified and unassigned schedules last',()=>{
  assert.deepEqual(labels([
    ['밤','화요일 저녁 8시'],['무요일','미정'],['오전','화요일 오전 10:30'],['아침','월요일 8시'],
    ['오후','화요일 오후 7시 반'],['요일만','화요일'],['새벽','화요일 오전 12시'],['정오','화요일 오후 12시']
  ]),[
    ['월요일',['아침']],['화요일',['새벽','오전','정오','오후','밤','요일만']],['요일 미정',['무요일']]
  ]);
});

test('displays one class in each listed day with the correct individual start times',()=>{
  assert.deepEqual(labels([
    ['두날','화요일 저녁 9시 / 목요일 오후 6시'],
    ['화목','화목반 오후 7시'],['월수','월·수·금 19시'],['중복','수요일 20:30, 수요일 17:00']
  ]),[['월요일',['월수']],['화요일',['화목','두날']],['수요일',['중복','월수']],
     ['목요일',['두날','화목']],['금요일',['월수']]]);
});

test('dates and ordinary words containing weekday syllables do not create bogus groups',()=>{
  for(const text of ['매월 20일','11월','12월 1일 오후 6시','11 월 24 일 오후 6시','보강 일정 협의','방학 수업','휴일 제외','매일 저녁 8시','']) {
    assert.deepEqual(labels([['가온',text]]),[['요일 미정',['가온']]],text);
  }
  assert.deepEqual(labels([['다온','11 월 24 일 (화) 오후 6시']]),[['화요일',['다온']]]);
});

test('handles common recurring shorthand without changing teacher records',()=>{
  const teacher=Object.freeze({name:'여름',schedule:'매주화목반 ２０시'});
  const roster=Object.freeze([teacher]);
  const groups=groupClassesByDay(roster);
  assert.deepEqual(groups.map(g=>g.label),['화요일','목요일']);
  assert.ok(groups.every(g=>g.teachers[0]===teacher));
  assert.deepEqual(groupClassesByDay([]),[]);
});

test('weekday ranges expand only across an explicit range separator',()=>{
  assert.deepEqual(labels([['봄','월~금 19시']]).map(([day])=>day),['월요일','화요일','수요일','목요일','금요일']);
  assert.deepEqual(labels([['여름','토요일 ~ 월요일 오후 7시']]).map(([day])=>day),['월요일','토요일','일요일']);
  assert.deepEqual(labels([['가을','월·금 18시']]).map(([day])=>day),['월요일','금요일']);
});


test('compares canonical weekday sets and source start times so same-name classes stay distinct',()=>{
  for(const [a,b] of [
    ['월·수·금 19:00','금요일 저녁 7시 / 월요일 오후 7시 / 수요일 19시'],
    ['화요일 오전 12시','화 00:00'],['목요일 8:30 PM','목 20시 30분'],
    ['월요일 8시','월욜 8:00'],['화요일 19:00 ~ 21:00','화 19:00'],
    ['화 오후 7시, 화 오후 9시','화 21:00 / 19:00']
  ]) assert.equal(compareClassSchedules(a,b),'same',a+' vs '+b);
  for(const [a,b] of [
    ['화 오후 7시','목 오후 7시'],['월수금 19시','금 오후 7시'],
    ['화요일 7시','화요일 8시'],['화 오전 7시','화 오후 7시'],
    ['목요일 오후 6시','목요일 18:15'],['화 19:00 / 목 20:00','화 20:00 / 목 19:00'],
    ['화 19:00 / 21:00','화 19:00']
  ]) assert.equal(compareClassSchedules(a,b),'different',a+' vs '+b);
});

test('returns unknown when an OCR input lacks time, a weekday or meridiem needed to identify the class',()=>{
  for(const [a,b] of [
    ['화요일 7시','화요일 19:00'],['목 12시','목 오후 12시'],['화요일','화요일 7시'],['',''],
    ['다음 주 협의','화 19시'],['시간 미정','시간 미정'],['화요일 미정 / 목요일 19시','화목 19시'],
    ['화요일 오전 19시','화요일 19시'],['화요일 19:80','화요일 19:00']
  ]) {
    assert.equal(compareClassSchedules(a,b),'unknown',a+' vs '+b);
    assert.equal(compareClassSchedules(b,a),'unknown',b+' vs '+a);
  }
});
