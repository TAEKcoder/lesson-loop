import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('./dist/release-manager.js', import.meta.url), 'utf8');
const newest = {version:'1.4.0', url:'/releases/1.4.0/index.html', summary:'여러 주차를 이어서 재생합니다.'};
const flush = () => new Promise(resolve => setImmediate(resolve));

function element(tag) {
  return {tag, children:[], style:{}, attributes:{}, listeners:{}, textContent:'', open:false, removed:false,
    setAttribute(name, value) {this.attributes[name] = value;},
    addEventListener(type, listener) {this.listeners[type] = listener;},
    append(...nodes) {this.children.push(...nodes);},
    showModal() {this.open = true;},
    close() {this.open = false; this.listeners.close?.();},
    remove() {this.removed = true;},
    focus() {this.focused = true;},
    get text() {return [this.textContent, ...this.children.map(child => child.text)].join(' ');},
    find(label) {return this.children.flatMap(child => [child, ...child.children]).find(child => child.textContent === label);},
  };
}

function scenario({current = '1.3.0', player = true, dismissed = null, openDialog = false} = {}) {
  const events = [], session = new Map(dismissed ? [['lessonloop.updateDismissed', dismissed]] : []);
  const body = element('body');
  const button = {disabled:false, addEventListener() {}};
  const known = {'apply-update':button, 'update-status':{dataset:{}}, 'player-card':player ? {} : null};
  const sandbox = {URL, window:{},
    document:{documentElement:{dataset:{release:current}}, body, createElement:element,
      getElementById:id => known[id] || null, querySelector:() => openDialog ? {} : null},
    location:{origin:'https://lesson.test', pathname:`/releases/${current}/index.html`,
      replace:url => events.push(['replace', url]), assign:url => events.push(['assign', url])},
    localStorage:{getItem:() => null, setItem:(key, value) => events.push(['pin', value])},
    sessionStorage:{getItem:key => session.get(key) ?? null, setItem:(key, value) => session.set(key, value)},
    fetch:async () => ({ok:true, json:async () => newest}),
  };
  vm.runInNewContext(source, sandbox, {filename:'release-manager.js'});
  return {events, session, body, get dialog() {return body.children[0];}};
}

test('opening an outdated player shows what is new and waits for the click', async () => {
  const s = scenario();
  await flush();
  assert.equal(s.dialog.open, true);
  assert.match(s.dialog.text, /새 버전 1\.4\.0/);
  assert.match(s.dialog.text, /여러 주차를 이어서 재생합니다\./);
  assert.deepEqual(s.events, []);
  s.dialog.find('지금 업데이트').listeners.click();
  await flush();
  assert.deepEqual(s.events, [['pin', '/releases/1.4.0/index.html'], ['assign', '/releases/1.4.0/index.html']]);
});

test('later closes the announcement for this session without choosing a release', async () => {
  const s = scenario();
  await flush();
  const dialog = s.dialog;
  dialog.find('나중에').listeners.click();
  assert.equal(dialog.open, false);
  assert.equal(dialog.removed, true);
  assert.deepEqual(s.events, []);
  assert.equal(s.session.get('lessonloop.updateDismissed'), '1.4.0');
  const again = scenario({dismissed:'1.4.0'});
  await flush();
  assert.equal(again.dialog, undefined);
});

test('a current player, a page without the player, and an already open dialog stay undisturbed', async () => {
  for (const options of [{current:'1.4.0'}, {player:false}, {openDialog:true}]) {
    const s = scenario(options);
    await flush();
    assert.equal(s.dialog, undefined);
    assert.deepEqual(s.events, []);
  }
});
