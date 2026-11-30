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
  for (const range of [{start:'',end:'0:20'},{start:'0:61',end:''},{start:'0:10',end:'0:09'},{start:'0:10',end:'later'}]) {
    assert.throws(() => readManualWeeks([{start:'0',end:''},range]), /2주차/);
  }
});
