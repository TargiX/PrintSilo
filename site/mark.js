// The PrintSilo mark, printed by its own nozzle: the plastic comes out blue and cools to white.
// Every <img data-mark> becomes this drawing. Without scripts or motion it stays the finished icon.
const NS = 'http://www.w3.org/2000/svg';
const HOT = 95; // length that is still blue
const el = (name, at = {}, inside = []) => {
  const e = document.createElementNS(NS, name);
  for (const k in at) e.setAttribute(k, at[k]);
  e.append(...inside);
  return e;
};
const ease = (u) => (u < 0.5 ? 4 * u ** 3 : 1 - (2 - 2 * u) ** 3 / 2);
let count = 0;

function mark(img) {
  const id = `mark-${count++}`;
  const line = { d: 'M482 357H658.5A54.75 54.75 0 0 0 658.5 247.5H544.5A55.75 55.75 0 0 1 544.5 136H735', fill: 'none', 'stroke-width': 66.5 };
  const cold = el('path', { ...line, stroke: '#EEECF2' });
  const hot = el('path', { ...line, stroke: '#8AB4FF' });
  const nozzle = el('g', {}, [
    el('path', { d: 'M-20.5-23h41v9L8 0H-8L-20.5-14z', fill: '#B9B6C4' }),
    el('path', { d: 'M-28.5-41h18.5v-12h20v12h18.5v18.5h-57z', fill: '#EEECF2' })
  ]);
  const svg = el('svg', { viewBox: '0 0 290 290', width: img.width, height: img.height, class: img.className, 'aria-hidden': 'true' }, [
    el('linearGradient', { id, x2: 0, y2: 1 }, [el('stop', { 'stop-color': '#3A3843' }), el('stop', { offset: 1, 'stop-color': '#1C1B21' })]),
    el('rect', { width: 290, height: 290, rx: 65, fill: `url(#${id})` }),
    el('g', { transform: 'translate(54 26.5) scale(.6254) translate(-456 -50)' }, [cold, hot, nozzle])
  ]);
  img.replaceWith(svg);
  const total = cold.getTotalLength();
  const show = (u) => {
    const d = total * u;
    const from = Math.max(0, d - HOT);
    cold.setAttribute('stroke-dasharray', `${from ? from + 1 : 0} ${total}`);
    hot.setAttribute('stroke-dasharray', `0 ${from} ${d - from} ${total}`);
    const p = cold.getPointAtLength(d);
    nozzle.setAttribute('transform', `translate(${p.x - 7 * u} ${p.y - 33})`);
  };
  show(1);
  let frame = 0;
  const print = (ms) => {
    if (frame || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const start = performance.now();
    const step = (now) => {
      const u = Math.min(1, (now - start) / ms);
      show(ease(u));
      frame = u < 1 ? requestAnimationFrame(step) : 0;
    };
    show(0);
    frame = requestAnimationFrame(step);
  };
  return { svg, print };
}

for (const img of document.querySelectorAll('img[data-mark]')) {
  const ms = Number(img.dataset.mark) || 1500;
  const { svg, print } = mark(img);
  const seen = new IntersectionObserver(([e]) => {
    if (!e.isIntersecting) return;
    seen.disconnect();
    print(ms);
  }, { threshold: 0.7 });
  seen.observe(svg);
  (svg.closest('a') || svg).addEventListener('pointerenter', () => print(ms));
}
