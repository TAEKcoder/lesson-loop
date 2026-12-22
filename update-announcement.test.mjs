import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { readHighlights } from './dist/update-announcement.js';

// Both managers import the same announcement module, which the Pages build copies beside them.
const moduleHome = fileURLToPath(new URL('./dist/release-manager.js', import.meta.url));
const managers = [
  {file:'./dist/release-manager.js', base:'/', dismissKey:'lessonloop.updateDismissed'},
  {file:'./github-pages/release-manager.js', base:'/lesson-loop/', dismissKey:'lessonloop.updateDismissed:/lesson-loop/'},
];
const highlights = [{scene:'week-span', title:'원하는 주차를 이어서 재생', text:'주차 카드를 누르세요'},
  {scene:'free-play', title:'자유 재생은 곡 끝까지', text:'중간에 멈추지 않아요'}];

async function settle(done) {
  for (let turn = 0; turn < 50 && !done(); turn++) await new Promise(resolve => setTimeout(resolve, 2));
}
function element(tag) {
  return {tag, children:[], style:{}, dataset:{}, attributes:{}, listeners:{}, textContent:'', innerHTML:'', open:false, removed:false,
    setAttribute(name, value) {this.attributes[name] = value;},
    addEventListener(type, listener) {this.listeners[type] = listener;},
    append(...nodes) {this.children.push(...nodes);},
    replaceChildren(...nodes) {this.children = nodes;},
    showModal() {this.open = true;},
    close() {this.open = false; this.listeners.close?.();},
    remove() {this.removed = true;},
    focus() {this.focused = true;},
    get all() {return [this, ...this.children.flatMap(child => child.all)];},
    get text() {return this.all.filter(node => node.tag !== 'style').map(node => node.textContent).join(' ');},
    find(label) {return this.all.find(node => node.textContent === label);},
    byClass(name) {return this.all.filter(node => node.className === name);},
  };
}

function scenario(t, manager, {current = '1.3.0', player = true, dismissed = null, openDialog = false, release = {}, live = null, playing = false} = {}) {
  const state = {playing, now:1e12, fetches:0}, listeners = {};
  const events = [], session = new Map(dismissed ? [[manager.dismissKey, dismissed]] : []);
  const newest = {version:'1.4.0', url:`${manager.base}releases/1.4.0/index.html`, summary:'여러 주차를 이어서 재생합니다.', highlights, ...release};
  const body = element('body'), head = element('head');
  const button = {disabled:false, dataset:{}, attributes:{}, addEventListener() {}, setAttribute(name, value) {this.attributes[name] = value;}};
  const menu = {parentElement:{}, before:node => {head.pill = node;}};
  const known = {'apply-update':button, 'update-status':{dataset:{}}, 'player-card':player ? {classList:{contains:() => state.playing}} : null, 'toggle-sidebar':menu};
  for (const id of ['update-mark-style', 'update-pill']) Object.defineProperty(known, id, {get:() => id === 'update-pill' ? head.pill : head.children.find(node => node.id === id)});
  const press = inside => listeners.click({target:{closest:() => ({closest:() => inside ? {} : null})}});
  const document = {head, addEventListener:(type, listener) => {listeners[type] = listener;}, documentElement:{dataset:{release:current}}, body, createElement:element, getElementById:id => known[id] || null,
    querySelector:selector => selector.startsWith('link') ? {} : openDialog || body.children.some(node => node.open) ? {} : null};
  globalThis.document = document;
  globalThis.matchMedia = () => ({matches:true});
  t.after(() => {delete globalThis.document; delete globalThis.matchMedia;});
  const sandbox = {URL, window:{}, document, setTimeout:done => setTimeout(done, 0), Date:{now:() => state.now},
    location:{origin:'https://lesson.test', pathname:`${manager.base}releases/${current}/index.html`,
      replace:url => events.push(['replace', url]), assign:url => events.push(['assign', url])},
    localStorage:{getItem:() => null, setItem:(key, value) => events.push(['pin', value])},
    sessionStorage:{getItem:key => session.get(key) ?? null, setItem:(key, value) => session.set(key, value)},
    fetch:async () => {state.fetches++; return {ok:true, json:async () => live?.() || newest};},
  };
  const source = fs.readFileSync(new URL(manager.file, import.meta.url), 'utf8')
    .replace(/\bimport\.meta\.url\b/g, JSON.stringify(`https://lesson.test${manager.base}release-manager.js`));
  vm.runInNewContext(source, sandbox, {filename:moduleHome, importModuleDynamically:vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER});
  return {events, session, state, press, newest, target:newest.url, button, head, get dialog() {return body.children.findLast(node => node.open) || body.children[0];}};
}

for (const manager of managers) {
  test(`${manager.file}: an outdated player shows illustrated highlights and waits for the click`, async t => {
    const s = scenario(t, manager);
    await settle(() => s.dialog?.open);
    assert.equal(s.dialog.open, true);
    assert.match(s.dialog.text, /1\.3\.0 → +1\.4\.0/);
    assert.match(s.dialog.text, /원하는 주차를 이어서 재생/);
    assert.equal(s.dialog.byClass('ua-scene')[0].dataset.scene, 'week-span');
    const items = s.dialog.byClass('ua-item');
    items[1].listeners.click();
    assert.equal(s.dialog.byClass('ua-scene')[0].dataset.scene, 'free-play');
    assert.deepEqual(items.map(item => item.attributes['aria-current']), ['false', 'true']);
    assert.deepEqual(s.events, []);
    s.dialog.find('지금 업데이트').listeners.click();
    await settle(() => s.events.length === 2);
    assert.deepEqual(s.events, [['pin', s.target], ['assign', s.target]]);
  });

  test(`${manager.file}: later closes the announcement for this session without choosing a release`, async t => {
    const s = scenario(t, manager);
    await settle(() => s.dialog?.open);
    const dialog = s.dialog;
    dialog.find('나중에').listeners.click();
    assert.equal(dialog.open, false);
    assert.equal(dialog.removed, true);
    assert.deepEqual(s.events, []);
    assert.equal(s.session.get(manager.dismissKey), `1.4.0|${s.state.now}`);
    const again = scenario(t, manager, {dismissed:`1.4.0|${s.state.now - 11 * 3600000}`});
    await settle(() => false);
    assert.equal(again.dialog, undefined);
  });

  test(`${manager.file}: a current player, a page without the player, and an open dialog stay undisturbed`, async t => {
    for (const options of [{current:'1.4.0'}, {player:false}, {openDialog:true}]) {
      const s = scenario(t, manager, options);
      await settle(() => false);
      assert.equal(s.dialog, undefined);
      assert.deepEqual(s.events, []);
    }
  });
}

for (const manager of managers) {
  test(`${manager.file}: a tab left open announces a later release when a teacher is pressed`, async t => {
    let published = false;
    const old = {version:'1.3.0', url:`${manager.base}releases/1.3.0/index.html`};
    const s = scenario(t, manager, {live:() => published ? null : old});
    await settle(() => false);
    assert.equal(s.dialog, undefined);
    published = true;
    s.press();
    await settle(() => false);
    assert.equal(s.state.fetches, 1, 'a press soon after the last check asks nothing');
    s.state.now += 6 * 60000;
    s.press(true);
    await settle(() => false);
    assert.equal(s.state.fetches, 1, 'player controls never check');
    s.press();
    await settle(() => s.dialog?.open);
    assert.equal(s.dialog.open, true);
    assert.equal(s.dialog.focused, true);
    assert.deepEqual(s.events, []);
    s.dialog.find('나중에').listeners.click();
    s.state.now += 11 * 3600000;
    s.press();
    await settle(() => false);
    assert.equal(s.dialog.open, false);
    s.state.now += 2 * 3600000;
    s.press();
    await settle(() => s.dialog.open);
    assert.equal(s.dialog.open, true);
  });

  test(`${manager.file}: nothing covers a playing song, and the fade after choosing a teacher is waited out`, async t => {
    const s = scenario(t, manager, {playing:true});
    await settle(() => false);
    assert.equal(s.dialog, undefined);
    s.press();
    await settle(() => false);
    assert.equal(s.dialog, undefined);
    s.press();
    s.state.playing = false;
    await settle(() => s.dialog?.open);
    assert.equal(s.dialog.open, true);
  });
}

test('an available release fills the sidebar button and adds a top-bar pill that updates on click', async t => {
  const s = scenario(t, managers[1]);
  await settle(() => s.head.pill);
  assert.equal(s.head.children.filter(node => node.id === 'update-mark-style').length, 1);
  assert.ok('updateAvailable' in s.button.dataset);
  assert.equal(s.button.attributes['aria-label'], '새 버전 1.4.0으로 업데이트');
  assert.equal(s.head.pill.hidden, false);
  s.dialog.find('나중에').listeners.click();
  s.head.pill.listeners.click();
  await settle(() => s.events.length === 2);
  assert.deepEqual(s.events, [['pin', s.target], ['assign', s.target]]);
  const current = scenario(t, managers[1], {current:'1.4.0'});
  await settle(() => current.head.pill);
  assert.equal('updateAvailable' in current.button.dataset, false);
  assert.equal(current.head.pill.hidden, true);
});

test('the Pages build names the announcement module by its contents', () => {
  const build = fs.readFileSync(new URL('./build-github-pages.py', import.meta.url), 'utf8');
  assert.match(build, /announcement_revision = hashlib\.sha256/);
  for (const manager of managers) {
    const source = fs.readFileSync(new URL(manager.file, import.meta.url), 'utf8');
    assert.equal(source.match(/update-announcement\.js\?v=dev'/g)?.length, 1);
    assert.doesNotMatch(source, /update-announcement\.js\?v=\$\{/);
  }
});

test('a release without usable highlights falls back to words', async t => {
  const plain = scenario(t, managers[0], {release:{highlights:undefined}});
  await settle(() => plain.dialog?.open);
  assert.match(plain.dialog.text, /여러 주차를 이어서 재생합니다\./);
  assert.equal(plain.dialog.byClass('ua-stage').length, 0);
  // An unknown picture keeps its words and drops the stage.
  const unknown = scenario(t, managers[0], {release:{highlights:[...highlights, {scene:'toString', title:'새 기능'}]}});
  await settle(() => unknown.dialog?.open);
  assert.equal(unknown.dialog.byClass('ua-stage').length, 0);
  assert.equal(unknown.dialog.byClass('ua-item').length, 3);
});

test('highlights accept only titled text entries, and the published ones all have a picture', () => {
  assert.deepEqual(readHighlights('x'), []);
  assert.deepEqual(readHighlights([null, {}, {title:3}, {title:' 제목 ', text:5}]), [{scene:'', title:'제목', text:''}]);
  const published = JSON.parse(fs.readFileSync(new URL('./dist/release.json', import.meta.url), 'utf8')).highlights;
  const source = fs.readFileSync(new URL('./dist/update-announcement.js', import.meta.url), 'utf8');
  for (const item of readHighlights(published)) assert.ok(source.includes(`'${item.scene}': () =>`), item.scene);
});
