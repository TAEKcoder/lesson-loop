import test from 'node:test';
import assert from 'node:assert/strict';
import { readManualWeeks } from './next/material-import-dialog.js';

test('manual week entry accepts overlapping ranges and the end of the track', () => {
  const fields = [
    {start:'0:00',end:'0:18'}, {start:'0:13.125',end:'0:35'},
    {start:'52',end:''}, {start:'',end:''}
  ];
  assert.deepEqual(readManualWeeks(fields), [
    {start:0,end:18}, {start:13.125,end:35}, {start:52,end:null}, {start:0,end:null}
  ]);
});

test('saving another field preserves untouched source times including sub-millisecond precision', () => {
  const original = [{start:0.12345,end:1.98765}, {start:68,end:null}];
  assert.deepEqual(readManualWeeks([
    {start:'00:00.123',end:'00:01.988'}, {start:'01:08',end:''}
  ],original),original);
});

test('a partially entered or invalid interval identifies the week that needs attention', () => {
  for (const [range, field] of [
    [{start:'',end:'0:20'},'start'], [{start:'0:61',end:''},'start'],
    [{start:'0:10',end:'0:09'},'end'], [{start:'0:10',end:'later'},'end']
  ]) {
    assert.throws(() => readManualWeeks([{start:'0',end:''},range]), {message:/2주차/,weekField:field});
  }
});

test('weekly shortcuts treat three or more digits as minutes plus two seconds digits', () => {
  const rows = [['3','103'],['60','90'],['001','1234'],['000','']];
  assert.deepEqual(readManualWeeks(rows.map(([start,end]) => ({start,end}))), [
    {start:3,end:63}, {start:60,end:90}, {start:1,end:754}, {start:0,end:null}
  ]);
  for (const end of ['160','199','1269']) {
    assert.throws(() => readManualWeeks([{start:'3',end}]), /1주차/);
  }
});
