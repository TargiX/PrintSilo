/**
 * PrintSilo: the first minute (fork-only). Welcome window with the logo, a guide of four
 * pictures with a sentence each, the empty library, and the scan progress in the sidebar.
 * guide.js still runs the guide dialog; its pages are replaced here.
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

  const byId = (id) => document.getElementById(id);
  const scanIsOn = () => !byId('progress-section').classList.contains('hidden');

  /** Runs on every start and end of a scan (or of a background thumbnail job). */
  function onScanToggle(run) {
    let on = scanIsOn();
    new MutationObserver(() => {
      if (scanIsOn() === on) return;
      on = !on;
      run(on);
    }).observe(byId('progress-section'), { attributes: true, attributeFilter: ['class'] });
  }

  // The empty library. empty-state.js looks for a grid container this app does not have and
  // falls back to <body>, below the window; its button called functions that do not exist.
  // search.js still decides when the message shows.
  function emptyLibrary() {
    const box = window.ensureLibraryEmptyState && window.ensureLibraryEmptyState();
    const main = document.querySelector('.main-content main');
    if (!box || !main || box.classList.contains('ps-empty')) return;
    box.classList.add('ps-empty');
    box.innerHTML = '<div><h2></h2><p></p><button type="button" id="empty-scan-folder-btn"></button></div>';
    main.append(box);
    const [title, text, button] = box.firstElementChild.children;
    button.addEventListener('click', () => byId('scan-directory-button').click());
    let scanned = false;
    const paint = (scanning) => {
      button.hidden = scanning;
      if (scanning) {
        title.textContent = 'Reading your folder';
        text.textContent = 'Your models will show up here.';
      } else if (scanned) {
        title.textContent = 'No models in that folder';
        text.textContent = 'PrintSilo looks for STL and 3MF files. You can turn on more formats in Settings > File types.';
        button.textContent = 'Try another folder';
      } else {
        title.textContent = 'No models yet';
        text.textContent = 'Pick the folder with your STL and 3MF files. They stay where they are.';
        button.textContent = 'Scan a folder';
      }
    };
    onScanToggle((scanning) => {
      if (!scanning) {
        scanned = true;
        // A stopped scan keeps the models it already found but does not redraw the library.
        if (document.body.classList.contains('library-is-empty')) window.performCombinedSearch?.();
      }
      paint(scanning);
    });
    paint(scanIsOn());
  }

  // Scan progress: one line, one bar and a quiet Stop in place of two boxes and a red button.
  // renderer.js keeps writing to its own bars; they are hidden and read from here.
  function scanProgress() {
    const section = byId('progress-section');
    if (!section || section.querySelector('.ps-scan')) return;
    const view = document.createElement('div');
    view.className = 'ps-scan';
    view.innerHTML = `
      <div class="ps-scan-top"><span class="ps-scan-label" id="ps-scan-label" role="status"></span><button type="button">Stop</button></div>
      <div class="ps-scan-bar" role="progressbar" aria-labelledby="ps-scan-label" aria-valuemin="0" aria-valuemax="100"><span></span></div>
      <div class="ps-scan-count"></div>`;
    section.prepend(view);
    const [label, stop, bar, count] = ['.ps-scan-label', 'button', '.ps-scan-bar', '.ps-scan-count'].map((s) => view.querySelector(s));
    const number = (n) => Number(n).toLocaleString();
    let stopping = false;
    stop.addEventListener('click', () => {
      stopping = true;
      byId('stop-thumbnail-generation').click(); // looked up on click: renderer.js replaces the button
      paint();
    });

    /** What the two upstream bars say, as { label, count, percent } (percent null: not known yet). */
    const read = () => {
      const hidden = (id) => byId(id).classList.contains('hidden');
      const files = hidden('progress-container') ? '' : byId('progress-text').textContent;
      const models = hidden('render-progress-container') ? '' : byId('render-progress-text').textContent;
      const width = (id) => Math.min(100, parseFloat(byId(id).style.width) || 0);
      const of = (text) => {
        const m = text.match(/(\d+)\s*\/\s*(\d+)/);
        return m && Number(m[2]) ? `${number(m[1])} of ${number(m[2])}` : '';
      };
      if (/^Processing models/.test(models) && of(models)) return { label: 'Adding models', count: of(models), percent: width('render-progress-bar') };
      if (/^\d+ \/ \d+ files/.test(files) && of(files)) return { label: 'Adding models', count: of(files), percent: width('progress-bar') };
      if (/^(Gathering|Checking|Processing|0 \/ 0)/.test(files)) {
        const seen = Number((files.match(/^Checking files: (\d+)/) || [])[1]);
        return { label: 'Looking for models', count: seen ? `${number(seen)} ${seen === 1 ? 'file' : 'files'} checked` : '', percent: width('progress-bar') || null };
      }
      if (of(models)) return { label: 'Making previews', count: of(models), percent: width('render-progress-bar') };
      return { label: /background/i.test(models) ? 'Making previews' : 'Finishing', count: '', percent: width('render-progress-bar') || null };
    };

    function paint() {
      const now = read();
      const text = stopping ? 'Stopping…' : now.label;
      if (label.textContent !== text) label.textContent = text;
      count.textContent = now.count;
      stop.disabled = stopping;
      stop.hidden = byId('stop-thumbnail-generation').style.display === 'none';
      bar.classList.toggle('is-waiting', now.percent === null);
      bar.firstElementChild.style.width = now.percent === null ? '' : `${now.percent}%`;
      if (now.percent === null) bar.removeAttribute('aria-valuenow');
      else bar.setAttribute('aria-valuenow', Math.round(now.percent));
    }
    const watch = new MutationObserver(paint);
    ['progress-container', 'render-progress-container'].forEach((id) => {
      watch.observe(byId(id), { attributes: true, attributeFilter: ['class', 'style'], childList: true, characterData: true, subtree: true });
    });
    onScanToggle(() => { stopping = false; paint(); });
    paint();

    // Pressing Stop is not an error: upstream reports it as "Scan Error: Operation cancelled by user."
    const report = window.notifyScanDirectoryFailure;
    if (typeof report === 'function') {
      window.notifyScanDirectoryFailure = async (error, options) => {
        if (/^Operation cancelled by user/.test(String(error && error.message))) return;
        await report(error, options);
      };
    }
  }

  const start = () => { welcome(); guide(); emptyLibrary(); scanProgress(); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
