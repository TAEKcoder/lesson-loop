// The rail stays usable on desktop. On a phone the disclosure hides the whole menu.
export function bindSidebarLayout(doc) {
  const sidebar = doc.querySelector('.sidebar');
  const button = doc.getElementById('toggle-sidebar');
  const navigation = doc.getElementById('sidebar-navigation');
  const win = doc.defaultView;
  const mobile = win.matchMedia('(max-width: 600px)');
  const preference = 'lesson-loop.sidebar-collapsed';
  let collapsed = false;
  try { collapsed = win.localStorage.getItem(preference) === 'true'; } catch {}

  function render() {
    const hideNavigation = collapsed && mobile.matches;
    if (hideNavigation && navigation.contains(doc.activeElement)) button.focus({ preventScroll: true });
    sidebar.classList.toggle('sidebar-collapsed', collapsed);
    navigation.inert = hideNavigation;
    const label = collapsed ? '메뉴 펼치기' : '메뉴 접기';
    button.setAttribute('aria-expanded', String(!collapsed));
    button.setAttribute('aria-label', label);
    button.title = label;
  }

  button.addEventListener('click', () => {
    sidebar.classList.add('sidebar-motion');
    collapsed = !collapsed;
    render();
    try { win.localStorage.setItem(preference, String(collapsed)); } catch {}
  });
  mobile.addEventListener('change', render);
  render();
}
