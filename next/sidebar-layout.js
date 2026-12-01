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
    const collapsed = choices[size()];
    const hideNavigation = collapsed && mobile.matches;
    // Keep the same warmup button and drop target available when the phone menu is closed.
    if (hideNavigation && warmup.parentElement === links) button.before(warmup);
    else if (!hideNavigation && warmup.parentElement !== links) links.prepend(warmup);
    if (hideNavigation && navigation.contains(doc.activeElement)) button.focus({ preventScroll: true });
    sidebar.classList.toggle('sidebar-collapsed', collapsed);
    navigation.inert = hideNavigation;
    const label = collapsed ? '수업 메뉴 펼치기' : '수업 메뉴 접기';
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
  button.addEventListener('click', () => setCollapsed(!choices[size()]));
  navigation.addEventListener('click', event => {
    if (mobile.matches && event.target.closest('[data-teacher]:enabled, #warmup-nav:enabled')) setCollapsed(true);
  });
  mobile.addEventListener('change', render);
  compact.addEventListener('change', render);
  render();
}
