import { createHero } from './hero.js';

const $ = (q, r = document) => r.querySelector(q);
const $$ = (q, r = document) => [...r.querySelectorAll(q)];
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const root = document.documentElement;

// Filament swap: prints the dino again in another color. The page keeps the brand blue.
const THEMES = {
  green: { body: '#1FA98A', belly: '#FFE8C2', accent: '#FF5A36' },
  orange: { body: '#FF6F1F', belly: '#FFF0D2', accent: '#1B5FE0' },
  bone: { body: '#EEECF2', belly: '#FFFFFF', accent: '#8AB4FF' },
  graphite: { body: '#5A5864', belly: '#B9B6C4', accent: '#8AB4FF' }
};
let hero = null, theme = 'green';
function setTheme(name, again) {
  theme = name;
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
  // The header turns light on graphite and gets a bar of its own after the stage.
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

// Video plays only while on screen, and not at all with reduced motion.
const video = $('.tour video');
if (!reduced) new IntersectionObserver(([e]) => { if (e.isIntersecting) video.play().catch(() => {}); else video.pause(); }, { threshold: 0.2 }).observe(video);
