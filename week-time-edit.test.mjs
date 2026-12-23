import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {markWeekTimeEditable} from './next/week-attendance.js';

function fakeCard() {
  const span = () => ({title: ''});
  const children = [span(), {}, span()];
  const attrs = new Set();
  return {
    children,
    querySelector: selector => selector === '.week-times' ? {children} : null,
    toggleAttribute: (name, on) => { if (on) attrs.add(name); else attrs.delete(name); },
    attrs,
  };
}

test('a week card offers its start and end times for editing only while editing is possible', () => {
  const card = fakeCard();
  markWeekTimeEditable(card, true);
  assert.ok(card.attrs.has('data-time-editable'));
  assert.equal(card.children[0].title, '눌러서 시작 시간 수정');
  assert.equal(card.children[2].title, '눌러서 끝 시간 수정');
  markWeekTimeEditable(card, false);
  assert.ok(!card.attrs.has('data-time-editable'));
  assert.equal(card.children[0].title, '');
  assert.equal(card.children[2].title, '');
});

test('clicking a card time edits it in place instead of selecting the week', () => {
  const app = readFileSync(new URL('./next/app.js', import.meta.url), 'utf8');
  const handler = app.slice(app.indexOf("$('week-grid').onclick="), app.indexOf("async function saveManualCover"));
  const timeAt = handler.indexOf(".week-times > span"), selectAt = handler.indexOf('selectWeek(');
  assert.ok(timeAt > 0 && timeAt < selectAt, 'time clicks are handled before week selection');
  // Enter and leaving both cells save; Escape cancels; shortcuts stay out of the cells.
  assert.match(app, /if\(form\.contains\(event\.relatedTarget\)\)return;\n   void commit\(false\);/);
  assert.match(app, /event\.key==='Enter'[\s\S]{0,120}void commit\(true\);/);
  assert.match(app, /!event\.target\?\.closest\?\.\('\.week-time-cells'\)/);
  const css = readFileSync(new URL('./next/player-theme.css', import.meta.url), 'utf8');
  assert.match(css, /@media \(pointer:coarse\) \{ \.week-time-cells input\[type=text\] \{ font-size:16px !important; \} \}/);
});
