/**
 * PrintSilo: the first minute (fork-only). Welcome window with the logo, and a guide of four
 * pictures with a sentence each. guide.js still runs the dialog; its pages are replaced here.
 */
(() => {
  'use strict';
  /* global guidePages */
  const pages = [
    { title: 'Add your folders', image: 'guide/ps-1-library.webp',
      content: '<p>Press <strong>Scan folder</strong> and pick where your models live. Your files stay where they are.</p>' },
    { title: 'Find a model', image: 'guide/ps-2-search.webp',
      content: '<p>Type part of a name. Press Enter to keep it as a filter and add another.</p>' },
    { title: 'See it on the bed', image: 'guide/ps-3-bed.webp',
      content: '<p>Point at a model and press <strong>Preview</strong>, or open it in your slicer with the button next to it.</p>' },
    { title: 'Remember what you printed', image: 'guide/ps-4-details.webp',
      content: '<p>Click a model to add tags and notes, or to log a print with its filament and result.</p>' }
  ];
  guidePages.splice(0, guidePages.length, ...pages.map((page) => ({ ...page, layout: 'image-top' })));

  function welcome() {
    const box = document.querySelector('#welcome-message .welcome-content');
    if (!box || box.querySelector('.ps-welcome-logo')) return;
    const logo = document.createElement('img');
    logo.className = 'ps-welcome-logo';
    logo.src = 'logo.png';
    logo.alt = '';
    box.prepend(logo);
    box.querySelector('h2').textContent = 'Welcome to PrintSilo';
    const line = document.createElement('p');
    line.textContent = 'All your STL and 3MF files in one place.';
    box.querySelector('h2').after(line);
    box.querySelector('button').textContent = 'Get started';
  }

  function guide() {
    const dialog = document.getElementById('quickstart-guide');
    if (!dialog || dialog.querySelector('.ps-guide-dots')) return;
    dialog.removeAttribute('style');
    dialog.setAttribute('aria-label', 'Quick start');
    const nav = dialog.querySelector('.guide-navigation');
    const dots = document.createElement('div');
    dots.className = 'ps-guide-dots';
    dots.setAttribute('aria-hidden', 'true');
    dots.innerHTML = '<span></span>'.repeat(pages.length);
    nav.prepend(dots);
    const close = document.getElementById('guide-close-button');
    close.textContent = '×';
    close.setAttribute('aria-label', 'Close');
    const next = document.getElementById('guide-next-button');
    const last = () => dots.lastElementChild.classList.contains('is-on');
    const empty = () => !document.querySelector('.file-grid .file-item');

    // The last button starts the first scan when the library is still empty.
    next.addEventListener('click', (e) => {
      if (!last() || !empty()) return;
      e.stopImmediatePropagation();
      dialog.close();
      document.getElementById('scan-directory-button')?.click();
    }, true);

    const paint = () => {
      const step = Number((document.getElementById('guide-progress-text').textContent.match(/\d+/) || [1])[0]) - 1;
      [...dots.children].forEach((dot, i) => dot.classList.toggle('is-on', i === step));
      const label = step === pages.length - 1 ? (empty() ? 'Scan a folder' : 'Done') : 'Next';
      if (next.textContent !== label) next.textContent = label;
      document.getElementById('guide-back-button').hidden = step === 0;
    };
    new MutationObserver(paint).observe(document.getElementById('guide-progress-text'), { childList: true });
    new MutationObserver(paint).observe(next, { childList: true });
    document.getElementById('guide-back-button').textContent = 'Back';
    paint();
  }

  const start = () => { welcome(); guide(); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
