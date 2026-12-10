// Pinned horizontal scrollbar: a proxy bar under the timeline stays visible whatever the vertical scroll.
// The native bar on #scroll is hidden; #scroll stays scrollable, so every scrollLeft writer keeps working.
function connectTimelineHScroll() {
  const scroll = document.getElementById('scroll');
  const lanes = document.getElementById('lanes');
  const bar = document.getElementById('timelineHScroll');
  if (!scroll || !lanes || !bar) return;
  const spacer = bar.firstElementChild;
  let syncing = false;
  function update() {
    const need = scroll.scrollWidth > scroll.clientWidth + 1;
    bar.hidden = !need;
    if (!need) return;
    spacer.style.width = scroll.scrollWidth + 'px';
    if (Math.abs(bar.scrollLeft - scroll.scrollLeft) > 1) bar.scrollLeft = scroll.scrollLeft;
  }
  function follow(from, to) {
    if (syncing) { syncing = false; return; }
    if (Math.abs(to.scrollLeft - from.scrollLeft) < 1) return;
    syncing = true;
    to.scrollLeft = from.scrollLeft;
    requestAnimationFrame(() => { syncing = false; });
  }
  scroll.addEventListener('scroll', () => follow(scroll, bar), { passive: true });
  bar.addEventListener('scroll', () => follow(bar, scroll), { passive: true });
  let queued = false;
  const queue = () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; update(); }); };
  if (window.ResizeObserver) { const ro = new ResizeObserver(queue); ro.observe(lanes); ro.observe(scroll); }
  window.addEventListener('resize', queue);
  new MutationObserver(queue).observe(lanes, { childList: true });
  queue();
}
