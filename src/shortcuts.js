// Keyboard shortcuts dialog (footer button or "?") and the timeline's "More" edit menu.
function connectShortcuts() {
  const dialog = $('shortcutsDialog');
  const open = () => {
    if (dialog.open || document.querySelector('dialog[open]')) return;
    dialog.showModal();
    dialog.scrollTop = 0;
    $('shortcutsClose').focus({ preventScroll: true });
  };
  $('shortcutsOpen').onclick = open;
  $('shortcutsClose').onclick = () => dialog.close();
  window.addEventListener('keydown', event => {
    if (event.key !== '?' || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.target.closest('input, textarea, select, [contenteditable=true]')) return;
    event.preventDefault();
    open();
  });
}

function connectEditMenu() {
  const menu = $('editMenu');
  const button = $('editMore');
  const items = () => [...menu.querySelectorAll('[role=menuitem]:not(:disabled)')];
  menu.addEventListener('toggle', event => {
    button.setAttribute('aria-expanded', String(event.newState === 'open'));
    if (event.newState !== 'open') return;
    const rect = button.getBoundingClientRect();
    menu.style.left = Math.max(8, Math.min(innerWidth - menu.offsetWidth - 8, rect.left)) + 'px';
    menu.style.top = Math.max(8, Math.min(innerHeight - menu.offsetHeight - 8, rect.bottom + 4)) + 'px';
    items()[0]?.focus({ preventScroll: true });
  });
  menu.addEventListener('click', event => {
    if (event.target.closest('[role=menuitem]')) menu.hidePopover();
  });
  menu.addEventListener('keydown', event => {
    const list = items();
    const at = list.indexOf(document.activeElement);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: list.length - 1 }[event.key];
    if (to === undefined || !list.length) return;
    event.preventDefault();
    list[(to + list.length) % list.length].focus();
  });
  // Esc closes through the popover; give the focus back to the button that opened it.
  menu.addEventListener('toggle', event => {
    if (event.newState === 'closed' && menu.contains(document.activeElement)) button.focus({ preventScroll: true });
  });
}
