import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeMaterialDrafts } from './next/material-import-dialog.js';
import { parseLessonText } from './next/classify-materials.js';

const header='누리 화요일 7시\n마루 - Slow Dance\n';
const first=header+'1주차 0:00~0:10\n2주차 0:09~0:20';
const second=header+'3주차 0:18~0:28\n4주차 0:27~0:40';

test('partial and repeated screenshots of one class merge without duplicating the song',()=>{
  const drafts=[];
  mergeMaterialDrafts(drafts,parseLessonText(first));
  mergeMaterialDrafts(drafts,parseLessonText(second));
  mergeMaterialDrafts(drafts,parseLessonText(first+'\n'+second));
  assert.equal(drafts.length,1);
  assert.deepEqual(drafts[0].weeks.map(w=>[w.start,w.end]),[
    ['00:00','00:10'],['00:09','00:20'],['00:18','00:28'],['00:27','00:40']
  ]);
  assert.equal(drafts[0].conflicts.size,0);
});

test('conflicting weeks keep every candidate for review while complementary weeks are retained',()=>{
  const drafts=[];
  mergeMaterialDrafts(drafts,parseLessonText(first));
  mergeMaterialDrafts(drafts,parseLessonText(header+'2주차 0:13~0:23\n3주차 0:23~0:33'));
  mergeMaterialDrafts(drafts,parseLessonText(header+'2주차 0:13~0:23\n4주차 0:33~0:41'));
  assert.equal(drafts.length,1);
  assert.deepEqual(drafts[0].conflicts.get(1),[{start:'00:09',end:'00:20'},{start:'00:13',end:'00:23'}]);
  assert.deepEqual(drafts[0].weeks.map(w=>[w.start,w.end]),[
    ['00:00','00:10'],['',''],['00:23','00:33'],['00:33','00:41']
  ]);
  assert.equal(drafts[0].expanded,true);
});

test('different teachers or class schedules with the same title remain separate',()=>{
  const drafts=[];
  mergeMaterialDrafts(drafts,parseLessonText(first+'\n'+second.replace('누리','자람')+'\n'+second.replace('7시','8시')));
  assert.equal(drafts.length,3);
});
