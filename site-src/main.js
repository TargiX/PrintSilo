import { createHero } from './hero.js';

const $ = (q, r = document) => r.querySelector(q);
const $$ = (q, r = document) => [...r.querySelectorAll(q)];
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const root = document.documentElement;

// Filament swap: recolors the page and prints the dino again.
const THEMES = {
  marigold: { page: '#FFB81C', body: '#1FA98A', belly: '#FFE8C2', accent: '#FF5A36' },
  sky: { page: '#7CC4FF', body: '#FF5F9A', belly: '#FFF1F4', accent: '#4B35C9' },
  mint: { page: '#82E3B6', body: '#FF6F1F', belly: '#FFF0D2', accent: '#1B5FE0' },
  bubblegum: { page: '#FF9EC4', body: '#2A62FF', belly: '#E6F1FF', accent: '#FFC400' }
};
let hero = null, theme = 'marigold';
function setTheme(name, again) {
  theme = name;
  root.style.setProperty('--fil', THEMES[name].page);
  $('meta[name="theme-color"]').content = THEMES[name].page;
  $$('.spool').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.theme === name)));
  $$('.spool').forEach((b) => { b.tabIndex = b.dataset.theme === name ? 0 : -1; });
  if (hero) { hero.setTheme(THEMES[name]); if (again) hero.reprint(); }
}
$$('.spool').forEach((b, i, all) => {
  b.addEventListener('click', () => setTheme(b.dataset.theme, true));
  b.addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = all[(i + step + all.length) % all.length];
    next.focus(); setTheme(next.dataset.theme, true);
  });
});

// Stage: scroll lifts the printer off, then the real app window takes over.
const stage = $('.stage');
const ease = (v, a, b) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
function onScroll() {
  const s = Math.max(0, Math.min(1, -stage.getBoundingClientRect().top / Math.max(1, stage.offsetHeight - innerHeight)));
  stage.style.setProperty('--copy', 1 - ease(s, 0.03, 0.16));
  stage.style.setProperty('--dark', ease(s, 0.2, 0.44));
  stage.style.setProperty('--cap', ease(s, 0.4, 0.5) * (1 - ease(s, 0.6, 0.68)));
  stage.style.setProperty('--app', ease(s, 0.64, 0.82));
  stage.classList.toggle('is-past', s > 0.12);
  // The header belongs to the stage: it turns light on graphite and leaves with it.
  root.classList.toggle('on-dark', s > 0.42);
  root.classList.toggle('past-stage', stage.getBoundingClientRect().bottom < innerHeight * 0.92);
  if (hero) hero.setScroll(s);
}
addEventListener('scroll', onScroll, { passive: true });
addEventListener('resize', onScroll);

setTheme(theme);
const cta = $('.cta');
createHero({ canvas: $('#print'), modelUrl: 'dino.bin.gz', reduced, textEnd: () => cta.offsetTop + cta.offsetHeight }).then((h) => {
  hero = h; h.setTheme(THEMES[theme]); onScroll(); h.start();
  root.classList.add('has-3d');
  window.__hero = h;
  document.fonts.ready.then(h.resize); // the text may have moved
}).catch((e) => { console.warn('3D scene unavailable:', e.message); root.classList.add('no-3d'); });

// Search demo over the same kind of tiles the app shows.
const input = $('#q'), tiles = $$('.tile'), count = $('#count');
function filter() {
  const words = input.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  let n = 0;
  tiles.forEach((t) => { const hit = words.every((w) => t.dataset.k.includes(w)); t.classList.toggle('off', !hit); n += hit; });
  count.textContent = words.length ? (n ? `${n} of ${tiles.length} models` : 'Nothing here is called that. Try dino, vase or .stl') : `${tiles.length} models`;
  $$('.chip').forEach((c) => c.setAttribute('aria-pressed', String(c.dataset.q === input.value)));
}
input.addEventListener('input', filter);
$$('.chip').forEach((c) => c.addEventListener('click', () => { input.value = input.value === c.dataset.q ? '' : c.dataset.q; filter(); }));

// Video plays only while on screen, and not at all with reduced motion.
const video = $('.plates video');
if (!reduced) new IntersectionObserver(([e]) => { if (e.isIntersecting) video.play().catch(() => {}); else video.pause(); }, { threshold: 0.2 }).observe(video);
