// Resizable timeline: a divider on the timeline's top edge (desktop and tablet only).
function connectPanelResize() {
  const timeline = document.getElementById('timelineSection');
  const workspace = document.querySelector('.workspace');
  if (!timeline || !workspace) return;
  const KEY = 'framecut.timelineHeight.v1';
  const MIN_TIMELINE = 180;
  const MIN_WORKSPACE = 180;
  const wide = window.matchMedia('(min-width:731px)');
  const root = document.documentElement;
  const bar = document.createElement('div');
  bar.className = 'panel-divider';
  bar.id = 'timelineDivider';
  bar.setAttribute('role', 'separator');
  bar.setAttribute('aria-orientation', 'horizontal');
  bar.setAttribute('aria-label', 'Resize timeline');
  bar.tabIndex = 0;
  bar.title = 'Drag to resize the timeline. Double-click to reset.';
  bar.innerHTML = '<span class="panel-grip" aria-hidden="true"></span>';
  timeline.insertBefore(bar, timeline.firstChild);

  let fraction = null;
  try {
    const saved = parseFloat(localStorage.getItem(KEY));
    if (saved > 0.05 && saved < 0.95) fraction = saved;
  } catch (error) { /* storage unavailable */ }

  const total = () => timeline.offsetHeight + workspace.offsetHeight;
  function limits() {
    const all = total();
    const min = MIN_TIMELINE;
    const max = Math.max(min, all - MIN_WORKSPACE);
    return { all, min, max };
  }
  function aria() {
    const { min, max } = limits();
    bar.setAttribute('aria-valuemin', String(Math.round(min)));
    bar.setAttribute('aria-valuemax', String(Math.round(max)));
    bar.setAttribute('aria-valuenow', String(Math.round(timeline.offsetHeight)));
  }
  function setHeight(px, persist) {
    const { all, min, max } = limits();
    const h = Math.min(max, Math.max(min, px));
    root.style.setProperty('--timeline-h', `${Math.round(h)}px`);
    root.classList.add('tl-sized');
    fraction = h / all;
    if (persist) {
      try { localStorage.setItem(KEY, fraction.toFixed(4)); } catch (error) { /* ignore */ }
    }
    aria();
  }
  function reset() {
    root.classList.remove('tl-sized');
    root.style.removeProperty('--timeline-h');
    fraction = null;
    try { localStorage.removeItem(KEY); } catch (error) { /* ignore */ }
    aria();
  }
  function apply() {
    if (!wide.matches) { root.classList.remove('tl-sized'); return; }
    if (fraction === null) { root.classList.remove('tl-sized'); aria(); return; }
    // Fraction of the height shared by workspace and timeline; measure it without our override.
    root.classList.remove('tl-sized');
    const all = total();
    setHeight(fraction * all, false);
  }

  let drag = null;
  let frame = 0;
  let pendingY = 0;
  bar.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !wide.matches) return;
    event.preventDefault();
    drag = { startY: event.clientY, startH: timeline.offsetHeight };
    bar.setPointerCapture(event.pointerId);
    bar.classList.add('dragging');
    document.body.classList.add('panel-resizing');
  });
  bar.addEventListener('pointermove', (event) => {
    if (!drag) return;
    pendingY = event.clientY;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (drag) setHeight(drag.startH - (pendingY - drag.startY), false);
    });
  });
  const end = (event) => {
    if (!drag) return;
    if (frame) { cancelAnimationFrame(frame); frame = 0; }
    setHeight(drag.startH - ((event.clientY ?? pendingY) - drag.startY), true);
    drag = null;
    bar.classList.remove('dragging');
    document.body.classList.remove('panel-resizing');
    if (bar.hasPointerCapture?.(event.pointerId)) bar.releasePointerCapture(event.pointerId);
  };
  bar.addEventListener('pointerup', end);
  bar.addEventListener('pointercancel', end);
  bar.addEventListener('dblclick', reset);
  bar.addEventListener('keydown', (event) => {
    const step = event.shiftKey ? 64 : 16;
    const current = timeline.offsetHeight;
    if (event.key === 'ArrowUp') setHeight(current + step, true);
    else if (event.key === 'ArrowDown') setHeight(current - step, true);
    else if (event.key === 'Home') setHeight(limits().min, true);
    else if (event.key === 'End') setHeight(limits().max, true);
    else if (event.key === 'Enter') reset();
    else return;
    event.preventDefault();
    event.stopPropagation();
  });
  window.addEventListener('resize', apply);
  wide.addEventListener?.('change', apply);
  apply();
}
