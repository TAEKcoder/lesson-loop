// What's new in a published release, shown once when an outdated player opens.
// Each highlight names an illustration below; release.json supplies the words.
const SCENE_SECONDS = 5.6;
const WEEKS = ['00:00–00:24', '00:24–00:45', '00:45–01:08', '01:08–01:30'];

const weekCards = lit => WEEKS.map((time, index) =>
  `<span class="ua-week${lit.includes(index) ? ' is-lit' : ''}" style="--i:${index}"><b>${index + 1}주차</b><i>${time}</i></span>`).join('');
const waveBars = () => Array.from({length:48}, (_, index) => {
  const height = 26 + Math.round(58 * Math.abs(Math.sin(index * .82) * Math.cos(index * .31 + .6)));
  return `<i style="height:${height}%"></i>`;
}).join('');

const SCENES = {
  // Tap week 3, tap week 4, and playback crosses both before returning to the first.
  'week-span': () => `<div class="ua-weeks">${weekCards([2, 3])}<span class="ua-tap"></span></div>
    <div class="ua-track"><span class="ua-span"></span><span class="ua-fill"></span><span class="ua-head"></span></div>
    <span class="ua-chip">3~4주차 이어 재생</span>`,
  // The old marker lifts away and the playhead continues past the week to the end of the song.
  'free-play': () => `<div class="ua-wave"><span class="ua-region"><b>3주차</b></span>
    <div class="ua-bars">${waveBars()}</div><div class="ua-bars is-played">${waveBars()}</div>
    <span class="ua-marker"></span><span class="ua-playhead"></span></div>
    <div class="ua-ends"><span>곡 시작</span><span class="ua-end">곡 끝까지</span></div>`,
  // The mini window gains an outline around every week.
  'week-cards': () => `<div class="ua-window"><span class="ua-dots"></span><div class="ua-weeks">${weekCards([2])}</div></div>`,
  // Tap the end time on a card, type 103, press Enter: the card now reads 01:03.
  'week-time': () => `<div class="ua-edit"><span class="ua-edit-card"><b>2주차</b>
    <span class="ua-times"><span>00:24</span><i>–</i><span class="ua-cell">${
      ['00:45', '1', '10', '103', '01:03'].map((value, index) => `<span class="ua-val ua-v${index}">${value}</span>`).join('')
    }<span class="ua-caret"></span><span class="ua-tap ua-edit-tap"></span></span></span><kbd class="ua-key">Enter</kbd></span></div>
    <span class="ua-chip">103 → 1분 3초로 저장</span>`,
  // The link download button fades away; teachers connect files they already have.
  'download-hidden': () => `<div class="ua-gone"><span class="ua-gone-button">＋ 링크로 MP3 다운로드</span><span class="ua-strike"></span></div>
    <span class="ua-chip">가진 음원 파일을 연결해 주세요</span>`,
};

const STYLE = `
#update-announcement { --ua-accent:#f0a8bd; --ua-ink:#f6f2f5; --ua-muted:#b9b1ba; --ua-line:rgb(255 255 255 / 12%);
  width:min(480px,calc(100% - 24px)); max-height:calc(100dvh - 24px); padding:0; overflow:auto; box-sizing:border-box;
  border:1px solid var(--ua-line); border-radius:20px; color:var(--ua-ink); background:#242227; font:inherit; word-break:keep-all; box-shadow:0 24px 64px #000a; }
#update-announcement:focus { outline:none; }
#update-announcement * { box-sizing:border-box; }
#update-announcement .ua-body { display:grid; gap:16px; padding:22px; }
#update-announcement header { display:flex; align-items:center; justify-content:space-between; gap:12px; }
#update-announcement h2 { margin:0; font-size:21px; line-height:1.3; font-weight:700; color:var(--ua-ink); }
#update-announcement .ua-version { flex:none; font-size:13px; font-variant-numeric:tabular-nums; color:var(--ua-muted); white-space:nowrap; }
#update-announcement .ua-version b { color:var(--ua-accent); font-weight:650; }
#update-announcement .ua-stage { position:relative; height:176px; overflow:hidden; border-radius:14px; background:#18161a; }
#update-announcement .ua-scene { position:absolute; inset:0; display:flex; flex-direction:column; justify-content:center; gap:14px; padding:18px; }
#update-announcement .ua-weeks { position:relative; display:grid; grid-template-columns:repeat(4,1fr); gap:6px; width:100%; }
#update-announcement .ua-week { display:grid; gap:3px; padding:9px 8px; border:1px solid var(--ua-line); border-radius:9px; background:rgb(255 255 255 / 4%); min-width:0; }
#update-announcement .ua-week b { font-size:13px; font-weight:650; }
#update-announcement .ua-week i { font-size:10px; font-style:normal; color:var(--ua-muted); font-variant-numeric:tabular-nums; white-space:nowrap; overflow:hidden; }
#update-announcement .ua-week.is-lit { border-color:rgb(240 168 189 / 70%); background:rgb(240 168 189 / 22%); }
#update-announcement .ua-tap { position:absolute; left:62.5%; top:50%; width:26px; height:26px; margin:-13px; border-radius:50%; background:rgb(255 255 255 / 55%); opacity:0; }
#update-announcement .ua-track { position:relative; height:6px; border-radius:3px; background:rgb(255 255 255 / 10%); }
#update-announcement .ua-track>span { position:absolute; top:0; height:100%; border-radius:3px; }
#update-announcement .ua-span { left:50%; width:50%; background:rgb(240 168 189 / 32%); }
#update-announcement .ua-fill { left:50%; width:50%; background:var(--ua-accent); transform:scaleX(0); transform-origin:left; }
#update-announcement .ua-track>.ua-head { left:50%; width:3px; height:18px; top:-6px; margin-left:-1px; background:#fff; }
#update-announcement .ua-chip { align-self:center; padding:5px 12px; border-radius:999px; font-size:13px; font-weight:650; color:#2a1a20; background:var(--ua-accent); }
#update-announcement .ua-wave { position:relative; height:88px; }
#update-announcement .ua-bars { position:absolute; inset:0; display:flex; align-items:center; gap:3px; }
#update-announcement .ua-bars i { flex:1; border-radius:2px; background:rgb(255 255 255 / 20%); }
#update-announcement .ua-bars.is-played { clip-path:inset(0 0 0 45%); }
#update-announcement .ua-bars.is-played i { background:var(--ua-accent); }
#update-announcement .ua-region { position:absolute; left:45%; width:20%; top:-8px; bottom:-8px; border-inline:1px dashed rgb(240 168 189 / 60%); background:rgb(240 168 189 / 10%); }
#update-announcement .ua-region b { position:absolute; left:6px; top:2px; font-size:11px; font-weight:650; color:#ffd8e1; }
#update-announcement .ua-marker { position:absolute; left:57%; top:-8px; bottom:-8px; width:2px; background:#ffd479; opacity:0; }
#update-announcement .ua-marker::before { content:""; position:absolute; left:-5px; top:-3px; width:12px; height:12px; border-radius:3px 3px 50% 50%; background:#ffd479; }
#update-announcement .ua-playhead { position:absolute; left:100%; top:-8px; bottom:-8px; width:2px; margin-left:-2px; background:#fff; }
#update-announcement .ua-ends { display:flex; justify-content:space-between; font-size:12px; color:var(--ua-muted); }
#update-announcement .ua-end { color:var(--ua-accent); font-weight:650; }
#update-announcement .ua-window { width:min(270px,100%); margin:auto; padding:10px; border:1px solid var(--ua-line); border-radius:12px; background:#2a272d; }
#update-announcement .ua-window .ua-weeks { grid-template-columns:1fr 1fr; }
#update-announcement .ua-window .ua-week { padding:7px 9px; }
#update-announcement .ua-dots { display:block; width:34px; height:6px; margin-bottom:9px; background:radial-gradient(circle 3px,rgb(255 255 255 / 30%) 98%,#0000) 0 0/12px 6px; }
#update-announcement .ua-edit { position:relative; display:flex; align-items:center; justify-content:center; gap:12px; }
#update-announcement .ua-edit-card { position:relative; display:grid; gap:6px; padding:12px 16px; border:1px solid rgb(240 168 189 / 70%); border-radius:12px; background:rgb(240 168 189 / 18%); }
#update-announcement .ua-edit-card b { font-size:14px; font-weight:650; }
#update-announcement .ua-times { display:flex; align-items:center; gap:6px; font-size:24px; font-weight:650; font-variant-numeric:tabular-nums; letter-spacing:-.03em; }
#update-announcement .ua-times i { font-style:normal; color:var(--ua-muted); }
#update-announcement .ua-cell { position:relative; display:grid; justify-items:start; min-width:3.4em; padding:0 4px; border:1px solid #0000; border-radius:6px; }
#update-announcement .ua-cell>.ua-val { grid-area:1/1; opacity:0; }
#update-announcement .ua-cell>.ua-v4 { opacity:1; }
#update-announcement .ua-caret { position:absolute; top:15%; bottom:15%; left:4px; width:2px; background:#fff; opacity:0; }
#update-announcement .ua-edit-tap { left:50%; top:62%; }
#update-announcement .ua-key { position:absolute; left:calc(100% + 12px); top:50%; margin-top:-15px; padding:4px 9px; border:1px solid var(--ua-line); border-bottom-width:3px; border-radius:7px; font:inherit; font-size:13px; font-weight:650; color:var(--ua-ink); background:#2f2c33; opacity:0; }
#update-announcement .ua-gone { position:relative; align-self:center; }
#update-announcement .ua-gone-button { display:block; padding:9px 16px; border:1px solid var(--ua-line); border-radius:999px; font-size:15px; font-weight:600; color:var(--ua-muted); background:rgb(255 255 255 / 6%); opacity:.35; }
#update-announcement .ua-strike { position:absolute; left:6%; right:6%; top:50%; height:2px; border-radius:1px; background:var(--ua-accent); }
#update-announcement ul { display:grid; gap:4px; margin:0; padding:0; list-style:none; }
#update-announcement .ua-item { display:grid; grid-template-columns:3px 1fr; gap:11px; width:100%; padding:9px 10px; border:0; border-radius:10px; font:inherit; text-align:left; color:var(--ua-ink); background:transparent; cursor:pointer; }
#update-announcement .ua-item::before { content:""; border-radius:2px; background:rgb(255 255 255 / 14%); }
#update-announcement .ua-item[aria-current=true] { background:rgb(255 255 255 / 6%); }
#update-announcement .ua-item[aria-current=true]::before { background:var(--ua-accent); }
#update-announcement div.ua-item { cursor:default; }
#update-announcement .ua-item strong { display:block; font-size:15px; font-weight:650; line-height:1.4; }
#update-announcement .ua-item span span { display:block; font-size:13px; line-height:1.45; color:var(--ua-muted); }
#update-announcement .ua-summary { margin:0; font-size:15px; line-height:1.6; }
#update-announcement footer { display:flex; align-items:center; justify-content:space-between; gap:12px; }
#update-announcement .ua-hint { margin:0; font-size:12px; line-height:1.45; color:var(--ua-muted); }
#update-announcement .ua-actions { display:flex; flex:none; gap:8px; }
#update-announcement .ua-actions button { min-height:42px; padding:0 17px; border-radius:999px; font:inherit; font-size:14px; white-space:nowrap; cursor:pointer; }
#update-announcement .ua-later { border:1px solid var(--ua-line); color:inherit; background:transparent; }
#update-announcement .ua-update { border:0; font-weight:700; color:#2a1a20; background:var(--ua-accent); }
#update-announcement button:focus-visible { outline:2px solid #fff; outline-offset:2px; }
@media (max-height:600px) and (min-width:500px) {
  #update-announcement { width:min(700px,calc(100% - 24px)); }
  #update-announcement .ua-body { grid-template-columns:minmax(0,1fr) minmax(0,1fr); gap:12px 14px; padding:16px; }
  #update-announcement :is(header,footer,.ua-summary) { grid-column:1/-1; }
  #update-announcement .ua-stage { height:100%; min-height:176px; }
  #update-announcement .ua-scene { padding:12px; }
  #update-announcement .ua-week { padding:8px 5px; }
  #update-announcement .ua-scene>.ua-weeks .ua-week i { display:none; }
}
@media (max-width:460px) {
  #update-announcement footer { flex-direction:column; align-items:stretch; }
  #update-announcement .ua-actions button { flex:1; }
  #update-announcement .ua-scene>.ua-weeks .ua-week i { display:none; }
}
@media (prefers-reduced-motion:no-preference) {
  #update-announcement .ua-scene { animation:ua-in .35s ease-out; }
  #update-announcement .ua-scene :is(.ua-week,.ua-tap,.ua-chip,.ua-fill,.ua-head,.ua-span,.is-played,.ua-marker,.ua-playhead,.ua-end) { animation-duration:${SCENE_SECONDS - .4}s; animation-timing-function:linear; animation-fill-mode:both; }
  #update-announcement [data-scene=week-span] .ua-week:nth-child(3) { animation-name:ua-light-3; }
  #update-announcement [data-scene=week-span] .ua-week:nth-child(4) { animation-name:ua-light-4; }
  #update-announcement .ua-tap { animation-name:ua-tap; }
  #update-announcement .ua-chip { animation-name:ua-chip; }
  #update-announcement .ua-span { animation-name:ua-chip; }
  #update-announcement .ua-fill { animation-name:ua-fill; }
  #update-announcement .ua-head { animation-name:ua-head; }
  #update-announcement .is-played { animation-name:ua-played; }
  #update-announcement .ua-playhead { animation-name:ua-playhead; }
  #update-announcement .ua-marker { animation-name:ua-marker; }
  #update-announcement .ua-end { animation-name:ua-end; }
  #update-announcement [data-scene=week-time] :is(.ua-cell,.ua-val,.ua-caret,.ua-key) { animation-duration:${SCENE_SECONDS - .4}s; animation-timing-function:linear; animation-fill-mode:both; }
  #update-announcement [data-scene=week-time] .ua-tap { animation-name:ua-edit-tap; }
  #update-announcement .ua-cell { animation-name:ua-cell; }
  #update-announcement .ua-v0 { animation-name:ua-v0; }
  #update-announcement .ua-v1 { animation-name:ua-v1; }
  #update-announcement .ua-v2 { animation-name:ua-v2; }
  #update-announcement .ua-v3 { animation-name:ua-v3; }
  #update-announcement .ua-v4 { animation-name:ua-v4; }
  #update-announcement .ua-caret { animation-name:ua-caret; }
  #update-announcement .ua-key { animation-name:ua-key; }
  #update-announcement [data-scene=week-time] .ua-chip { animation-name:ua-saved; }
  #update-announcement [data-scene=download-hidden] :is(.ua-gone-button,.ua-strike) { animation-duration:${SCENE_SECONDS - .4}s; animation-timing-function:linear; animation-fill-mode:both; }
  #update-announcement .ua-gone-button { animation-name:ua-gone; }
  #update-announcement .ua-strike { animation-name:ua-strike; }
  #update-announcement [data-scene=download-hidden] .ua-chip { animation-name:ua-saved; }
  #update-announcement [data-scene=week-cards] .ua-week:not(.is-lit) { animation:ua-outline .55s ease-out calc(.8s + var(--i) * .35s) both; }
}
@keyframes ua-in { from { opacity:0; } }
@keyframes ua-light-3 { 0%,13% { border-color:rgb(255 255 255 / 12%); background:rgb(255 255 255 / 4%); } 17%,100% { border-color:rgb(240 168 189 / 70%); background:rgb(240 168 189 / 22%); } }
@keyframes ua-light-4 { 0%,29% { border-color:rgb(255 255 255 / 12%); background:rgb(255 255 255 / 4%); } 33%,100% { border-color:rgb(240 168 189 / 70%); background:rgb(240 168 189 / 22%); } }
@keyframes ua-tap { 0% { opacity:0; left:50%; top:130%; transform:none; } 10% { opacity:1; left:62.5%; top:50%; transform:none; } 14% { transform:scale(.68); } 18% { left:62.5%; transform:none; } 26% { left:87.5%; transform:none; } 30% { transform:scale(.68); } 34% { opacity:1; left:87.5%; top:50%; transform:none; } 39%,100% { opacity:0; left:87.5%; top:50%; transform:none; } }
@keyframes ua-chip { 0%,34% { opacity:0; } 40%,100% { opacity:1; } }
@keyframes ua-fill { 0%,44% { transform:scaleX(0); opacity:1; } 88% { transform:scaleX(1); opacity:1; } 93% { transform:scaleX(1); opacity:0; } 94%,100% { transform:scaleX(0); opacity:0; } }
@keyframes ua-head { 0%,44% { left:50%; opacity:1; } 88% { left:100%; opacity:1; } 91% { left:100%; opacity:0; } 92% { left:50%; opacity:0; } 96%,100% { left:50%; opacity:1; } }
@keyframes ua-played { 0%,24% { clip-path:inset(0 55% 0 45%); } 92%,100% { clip-path:inset(0 0 0 45%); } }
@keyframes ua-playhead { 0%,24% { left:45%; } 92%,100% { left:100%; } }
@keyframes ua-marker { 0%,9% { opacity:1; transform:none; } 21%,100% { opacity:0; transform:translateY(-22px); } }
@keyframes ua-end { 0%,84% { color:#b9b1ba; } 92%,100% { color:#f0a8bd; } }
@keyframes ua-outline { from { border-color:#0000; background:#0000; } }
@keyframes ua-edit-tap { 0% { opacity:0; top:140%; transform:none; } 9% { opacity:1; top:62%; transform:none; } 13% { transform:scale(.68); } 17% { opacity:1; top:62%; transform:none; } 22%,100% { opacity:0; top:62%; transform:none; } }
@keyframes ua-cell { 0%,13% { border-color:#0000; background:#0000; } 15%,60% { border-color:#f0a8bd; background:#18161a; } 64%,100% { border-color:#0000; background:#0000; } }
@keyframes ua-v0 { 0%,15% { opacity:1; } 16%,100% { opacity:0; } }
@keyframes ua-v1 { 0%,23% { opacity:0; } 24%,32% { opacity:1; } 33%,100% { opacity:0; } }
@keyframes ua-v2 { 0%,32% { opacity:0; } 33%,41% { opacity:1; } 42%,100% { opacity:0; } }
@keyframes ua-v3 { 0%,41% { opacity:0; } 42%,60% { opacity:1; } 61%,100% { opacity:0; } }
@keyframes ua-v4 { 0%,60% { opacity:0; } 61%,100% { opacity:1; } }
@keyframes ua-caret { 0%,15% { opacity:0; left:4px; } 16%,23% { opacity:1; left:4px; } 24%,32% { opacity:1; left:calc(4px + .62em); } 33%,41% { opacity:1; left:calc(4px + 1.24em); } 42%,60% { opacity:1; left:calc(4px + 1.86em); } 61%,100% { opacity:0; } }
@keyframes ua-key { 0%,44% { opacity:0; transform:translateY(6px); } 49% { opacity:1; transform:none; } 53% { transform:translateY(2px); border-bottom-width:1px; } 57% { transform:none; border-bottom-width:3px; opacity:1; } 66%,100% { opacity:0; } }
@keyframes ua-gone { 0%,22% { opacity:1; color:#f6f2f5; } 40% { opacity:1; } 58%,100% { opacity:.35; color:#b9b1ba; } }
@keyframes ua-strike { 0%,22% { transform:scaleX(0); } 40%,100% { transform:scaleX(1); } }
@keyframes ua-saved { 0%,62% { opacity:0; } 68%,100% { opacity:1; } }
`;

export function readHighlights(value) {
  if (!Array.isArray(value)) return [];
  const words = text => typeof text === 'string' ? text.trim() : '';
  return value.map(item => ({scene:words(item?.scene), title:words(item?.title), text:words(item?.text)}))
    .filter(item => item.title).slice(0, 4);
}

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

export function showUpdateAnnouncement({release, currentVersion, onUpdate, onClose}) {
  const highlights = readHighlights(release.highlights);
  // Pictures appear only when every highlight has one, so the list and the stage always agree.
  const illustrated = highlights.length > 0 && highlights.every(item => Object.hasOwn(SCENES, item.scene));
  const dialog = node('dialog');
  dialog.id = 'update-announcement';
  dialog.setAttribute('aria-labelledby', 'update-announcement-title');
  dialog.tabIndex = -1;
  const body = node('div', 'ua-body'), header = node('header'), heading = node('h2', '', '새 버전이 나왔어요');
  heading.id = 'update-announcement-title';
  const versions = node('span', 'ua-version', `${currentVersion} → `);
  versions.append(node('b', '', release.version));
  header.append(heading, versions);
  body.append(header);

  let timer = 0;
  const items = [];
  const stage = node('div', 'ua-stage');
  stage.setAttribute('aria-hidden', 'true');
  function show(index) {
    clearTimeout(timer);
    const scene = node('div', 'ua-scene');
    scene.dataset.scene = highlights[index].scene;
    scene.innerHTML = SCENES[highlights[index].scene]();
    stage.replaceChildren(scene);
    items.forEach((item, position) => item.setAttribute('aria-current', String(position === index)));
  }
  // Play each picture once, then rest. Choosing an item replays it and ends the tour.
  function tour(index) {
    show(index);
    if (index + 1 < highlights.length) timer = setTimeout(() => tour(index + 1), SCENE_SECONDS * 1000);
  }
  if (illustrated) body.append(stage);
  if (highlights.length) {
    const list = node('ul');
    highlights.forEach((highlight, index) => {
      const row = node('li'), item = node(illustrated ? 'button' : 'div', 'ua-item'), copy = node('span');
      copy.append(node('strong', '', highlight.title));
      if (highlight.text) copy.append(node('span', '', highlight.text));
      item.append(copy);
      if (illustrated) {item.type = 'button'; item.addEventListener('click', () => show(index)); items.push(item);}
      row.append(item);
      list.append(row);
    });
    body.append(list);
  } else body.append(node('p', 'ua-summary', release.summary || '새 기능과 수정 사항이 포함되어 있습니다.'));

  const footer = node('footer'), actions = node('div', 'ua-actions');
  const later = node('button', 'ua-later', '나중에'), update = node('button', 'ua-update', '지금 업데이트');
  later.type = update.type = 'button';
  later.addEventListener('click', () => dialog.close());
  update.addEventListener('click', () => {dialog.close(); onUpdate();});
  actions.append(later, update);
  footer.append(node('p', 'ua-hint', '곡과 주차 설정은 그대로 유지돼요.'), actions);
  body.append(footer);
  dialog.append(node('style', '', STYLE), body);
  dialog.addEventListener('close', () => {clearTimeout(timer); onClose(); dialog.remove();});
  document.body.append(dialog);
  dialog.showModal();
  // Space plays and stops the class song. Resting focus on the dialog keeps that habit from pressing Update.
  dialog.focus();
  if (illustrated) {
    if (globalThis.matchMedia?.('(prefers-reduced-motion:reduce)').matches) show(0);
    else tour(0);
  }
  return dialog;
}

// While a newer release waits, the sidebar button turns into a filled pill. Small windows fold
// that button into the class menu, so a matching pill joins the top bar beside "수업 메뉴".
const MARK_STYLE = `
html .sidebar #apply-update[data-update-available] { color:#2a1a20 !important; background:#f0a8bd !important;
  border:1px solid #f0a8bd !important; font-weight:700 !important; }
html .sidebar #apply-update[data-update-available]:hover:not(:disabled) { background:#ffc1d1 !important; }
html .sidebar #apply-update[data-update-available] svg { color:currentColor !important; }
html .sidebar #update-status[data-state=available] { color:#ffc1d1 !important; font-weight:600; }
#update-pill { display:none; align-items:center; gap:6px; min-height:30px; padding:0 12px; border:0; border-radius:999px;
  font:inherit; font-size:13px; font-weight:700; white-space:nowrap; color:#2a1a20; background:#f0a8bd; cursor:pointer; }
#update-pill::before { content:""; width:7px; height:7px; border-radius:50%; background:#2a1a20; }
#update-pill:hover { background:#ffc1d1; }
#update-pill:focus-visible { outline:2px solid #fff; outline-offset:2px; }
/* The sidebar button sits inside the folded class menu; the pill stands in for it until the menu opens. */
.sidebar:has(.sidebar-navigation[inert]) #update-pill:not([hidden]) { display:inline-flex; }
@media (max-width:440px) {
  .sidebar:has(.sidebar-navigation[inert] ~ * #update-pill:not([hidden]), #update-pill:not([hidden])) .brand > :not(.brand-mark) { display:none; }
  #update-pill { padding:0 10px; }
}
/* A calm call to action: every few seconds a ring spreads, light sweeps across, the arrow turns once
   and the dot breathes. It rests while a song plays, and reduced motion keeps the button still. */
html .sidebar #apply-update[data-update-available], #update-pill { position:relative; overflow:hidden; isolation:isolate; }
html .sidebar #apply-update[data-update-available]::after, #update-pill::after {
  content:"" !important; position:absolute !important; inset:0 !important; width:auto !important; height:auto !important;
  border-radius:inherit !important; z-index:-1; pointer-events:none;
  background:linear-gradient(105deg,transparent 35%,rgb(255 255 255 / 55%) 50%,transparent 65%) !important;
  transform:translateX(-110%); }
@media (prefers-reduced-motion:no-preference) {
  html .sidebar #apply-update[data-update-available], #update-pill { animation:ll-update-ring 4s ease-out infinite; }
  html .sidebar #apply-update[data-update-available]::after, #update-pill::after { animation:ll-update-sweep 4s ease-in-out infinite; }
  html .sidebar #apply-update[data-update-available] svg { animation:ll-update-turn 4s ease-in-out infinite; }
  #update-pill::before { animation:ll-update-dot 4s ease-in-out infinite; }
  body:has(#player-card.is-playing) #apply-update[data-update-available],
  body:has(#player-card.is-playing) #apply-update[data-update-available]::after,
  body:has(#player-card.is-playing) #apply-update[data-update-available] svg,
  body:has(#player-card.is-playing) #update-pill,
  body:has(#player-card.is-playing) #update-pill::before,
  body:has(#player-card.is-playing) #update-pill::after { animation:none; }
}
@keyframes ll-update-ring {
  0% { box-shadow:0 0 0 0 rgb(240 168 189 / 70%); } 35% { box-shadow:0 0 0 12px rgb(240 168 189 / 0%); }
  100% { box-shadow:0 0 0 12px rgb(240 168 189 / 0%); } }
@keyframes ll-update-sweep { 0%,15% { transform:translateX(-110%); } 45%,100% { transform:translateX(110%); } }
@keyframes ll-update-turn { 0%,10% { transform:rotate(0); } 40%,100% { transform:rotate(-360deg); } }
@keyframes ll-update-dot { 0%,100% { transform:scale(1); opacity:1; } 20% { transform:scale(1.6); opacity:.65; } 40% { transform:scale(1); opacity:1; } }
`;

export function markUpdateAvailable({release, available, onUpdate}) {
  const button = document.getElementById('apply-update');
  if (!document.getElementById('update-mark-style')) {
    const style = node('style', '', MARK_STYLE);
    style.id = 'update-mark-style';
    document.head.append(style);
  }
  let pill = document.getElementById('update-pill');
  const menu = document.getElementById('toggle-sidebar');
  if (!pill && menu?.parentElement) {
    pill = node('button', '', '업데이트');
    pill.id = 'update-pill';
    pill.type = 'button';
    pill.addEventListener('click', onUpdate);
    menu.before(pill);
  }
  if (button) {
    if (available) button.dataset.updateAvailable = '';
    else delete button.dataset.updateAvailable;
    button.setAttribute('aria-label', available ? `새 버전 ${release.version}으로 업데이트` : '업데이트');
  }
  if (pill) {
    pill.hidden = !available;
    pill.title = `새 버전 ${release.version}으로 업데이트`;
    pill.setAttribute('aria-label', pill.title);
  }
}
