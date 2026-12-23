// The rail stays usable on desktop. On a phone the disclosure hides the whole menu.
export function bindSidebarLayout(doc) {
  const sidebar = doc.querySelector('.sidebar');
  const button = doc.getElementById('toggle-sidebar');
  const navigation = doc.getElementById('sidebar-navigation');
  const warmup = doc.getElementById('warmup-nav');
  const links = warmup.parentElement;
  const win = doc.defaultView;
  const mobile = win.matchMedia('(max-width: 600px)');
  const compact = win.matchMedia('(max-width: 1000px)');
  const stripSize = win.matchMedia('(max-width:1100px), (max-height:500px) and (max-width:1440px)');
  const shell = sidebar.closest('.app-shell');
  const stripTeacher = doc.getElementById('strip-teacher');
  const returnButton = doc.getElementById('compact-return-lesson');
  let session = null;
  let teacherName = '';
  let menuOpen = false;
  const useStrip = () => Boolean(session && stripSize.matches);
  const preference = 'lesson-loop.sidebar-collapsed';
  function readPreference(key, fallback) {
    try {
      const saved = win.localStorage.getItem(key);
      return saved === null ? fallback : saved === 'true';
    } catch { return fallback; }
  }
  const choices = {
    wide: readPreference(preference, false),
    compact: readPreference(preference + '.compact', true)
  };
  const size = () => compact.matches ? 'compact' : 'wide';

  function render() {
    const strip = useStrip();
    const collapsed = strip ? !menuOpen : choices[size()];
    const hideNavigation = collapsed && (strip || mobile.matches);
    shell.classList.toggle('compact-session', strip);
    shell.classList.toggle('compact-warmup', strip && session === 'warmup');
    if (strip) {
      if (button.nextElementSibling !== warmup) button.after(warmup);
    } else if (hideNavigation) {
      if (button.previousElementSibling !== warmup) button.before(warmup);
    } else if (warmup.parentElement !== links) links.prepend(warmup);
    if (hideNavigation && navigation.contains(doc.activeElement)) button.focus({ preventScroll: true });
    sidebar.classList.toggle('sidebar-collapsed', !strip && collapsed);
    navigation.inert = hideNavigation;
    const action = collapsed ? '수업 메뉴 펼치기' : '수업 메뉴 접기';
    const label = strip && teacherName ? teacherName + ' 선생님 · ' + action : action;
    button.setAttribute('aria-expanded', String(!collapsed));
    button.setAttribute('aria-label', label);
    button.title = label;
  }

  function setCollapsed(collapsed) {
    sidebar.classList.add('sidebar-motion');
    choices[size()] = collapsed;
    render();
    try { win.localStorage.setItem(compact.matches ? preference + '.compact' : preference, String(collapsed)); } catch {}
  }
  function closeStripMenu(){
    if(!menuOpen)return;
    menuOpen=false;
    render();
  }
  button.addEventListener('click', () => {
    if (useStrip()) {menuOpen=!menuOpen;render();}
    else setCollapsed(!choices[size()]);
  });
  navigation.addEventListener('click', event => {
    if (useStrip() && event.target.closest('button:enabled')) closeStripMenu();
    else if (mobile.matches && event.target.closest('[data-teacher]:enabled, #warmup-nav:enabled')) setCollapsed(true);
  });
  doc.addEventListener('pointerdown', event => {
    if (menuOpen && !navigation.contains(event.target) && !button.contains(event.target)) closeStripMenu();
  });
  doc.addEventListener('keydown', event => {
    if(menuOpen && event.key==='Escape'){
      event.preventDefault();closeStripMenu();button.focus({preventScroll:true});
    }
  });
  mobile.addEventListener('change', render);
  compact.addEventListener('change', render);
  stripSize.addEventListener('change', () => {menuOpen=false;render();});
  render();
  return {
    setSession(mode,name){
      if(session===mode && teacherName===name)return;
      menuOpen=false;session=mode;teacherName=name;
      stripTeacher.textContent=name ? name+' 수업' : '수업 메뉴';
      returnButton.textContent=name?name+' 수업으로':'수업 선택';
      returnButton.title=name?name+' 선생님 수업으로 돌아가기':'수업할 선생님 선택';
      returnButton.setAttribute('aria-label',returnButton.textContent);
      render();
    }
  };
}
