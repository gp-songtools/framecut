// Pinned time ruler: the ruler and the "Tracks" header cell stay at the top of the timeline while the tracks scroll.
// #scroll is itself a scroll container, so position:sticky cannot follow .timeline-inner; both cells are translated instead.
// Desktop: .timeline-inner scrolls (offset = scrollTop). At 730 px and below the page scrolls (offset = how far the
// timeline top is above the viewport top), so the ruler stays at the viewport top while the lanes are on screen.
function connectTimelineStickyRuler() {
  const inner = document.querySelector('.timeline-inner');
  const lanes = document.getElementById('lanes');
  const ruler = document.getElementById('ruler');
  const head = document.querySelector('.tracks-head');
  if (!inner || !lanes || !ruler || !head) return;
  const narrow = window.matchMedia('(max-width: 730px)');
  let last = -1;
  let queued = false;
  function update() {
    queued = false;
    const h = ruler.offsetHeight || 33;
    let y;
    if (narrow.matches) {
      const rect = inner.getBoundingClientRect();
      y = Math.min(Math.max(0, -rect.top), Math.max(0, rect.height - h));
    } else {
      y = Math.min(inner.scrollTop, Math.max(0, inner.scrollHeight - h));
    }
    y = Math.round(y);
    if (y === last) return;
    last = y;
    const value = y ? 'translateY(' + y + 'px)' : '';
    ruler.style.transform = value;
    head.style.transform = value;
    ruler.classList.toggle('pinned', y > 0);
    head.classList.toggle('pinned', y > 0);
    lanes.style.setProperty('--ruler-y', y + 'px');
  }
  const queue = () => { if (queued) return; queued = true; requestAnimationFrame(update); };
  inner.addEventListener('scroll', queue, { passive: true });
  window.addEventListener('scroll', queue, { passive: true });
  window.addEventListener('resize', queue);
  if (window.ResizeObserver) new ResizeObserver(queue).observe(inner);
  new MutationObserver(queue).observe(lanes, { childList: true });
  queue();
}
