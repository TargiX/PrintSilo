/**
 * PrintSilo: one calm progress window for the duplicate search (fork-only).
 *
 * renderer.js still creates the dialog and drives <progress id="hash-progress">; this file
 * hides that markup and draws its own from the same events. The bar is the run itself, cut
 * into columns: a column grows where duplicates were found. The search can go on in the
 * background, with its percentage under the Dupes button.
 */
(() => {
  'use strict';
  const COLUMNS = 64;
  const RATE_WINDOW_MS = 60000;
  let last = null;       // latest progress payload
  let samples = [];      // [time, work], for the time estimate
  let hidden = null;     // the dialog while the search runs in the background

  const number = (n) => Number(n || 0).toLocaleString('en-US');
  const bytes = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round((n || 0) / 1e6))} MB`);
  const plural = (n, word) => `${number(n)} ${word}${n === 1 ? '' : 's'}`;
  const share = (p) => (p.workTotal ? p.work / p.workTotal : p.total ? p.processed / p.total : 0);

  function timeLeft(p) {
    const first = samples[0];
    const now = samples[samples.length - 1];
    if (!first || now[0] - first[0] < 4000 || now[1] <= first[1]) return 'Estimating time';
    const seconds = ((p.workTotal - p.work) * (now[0] - first[0])) / (now[1] - first[1]) / 1000;
    if (seconds < 60) return 'Less than a minute left';
    const minutes = Math.round(seconds / 60);
    if (minutes < 60) return `About ${minutes} min left`;
    const tens = Math.round((minutes % 60) / 10) * 10;
    const hours = Math.floor(minutes / 60) + (tens === 60 ? 1 : 0);
    return `About ${hours} h${tens && tens !== 60 ? ` ${tens} min` : ''} left`;
  }

  function dress(dialog) {
    if (dialog.dataset.psDedupe) return;
    dialog.dataset.psDedupe = '1';
    dialog.classList.add('ps-dedupe');
    const view = document.createElement('div');
    view.className = 'ps-dedupe-view';
    view.innerHTML = `
      <div class="ps-dedupe-top"><h3 id="ps-dedupe-title">Finding duplicates</h3><span class="ps-dedupe-eta"></span></div>
      <div class="ps-dedupe-percent"><b>0</b><i>%</i></div>
      <div class="ps-dedupe-bar" role="progressbar" aria-labelledby="ps-dedupe-title" aria-valuemin="0" aria-valuemax="100" title="Taller columns: more duplicates found there">${'<span></span>'.repeat(COLUMNS)}</div>
      <div class="ps-dedupe-facts"><span class="ps-dedupe-count"></span><span class="ps-dedupe-found"></span></div>`;
    dialog.prepend(view);
    dialog.setAttribute('aria-labelledby', 'ps-dedupe-title');

    const actions = dialog.querySelector('.hash-progress-actions');
    const stop = actions && actions.querySelector('.hash-progress-cancel');
    if (stop) stop.textContent = 'Stop';
    if (actions) {
      const background = document.createElement('button');
      background.type = 'button';
      background.className = 'ps-dedupe-background';
      background.textContent = 'Continue in background';
      background.addEventListener('click', () => sendToBackground(dialog));
      actions.appendChild(background);
    }
    // Escape puts the window away; it must not throw away a long search.
    dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      sendToBackground(dialog);
    }, true);
    if (last) draw(dialog, last);
  }

  function draw(dialog, p) {
    const $ = (s) => dialog.querySelector(s);
    const done = share(p);
    const percent = Math.min(100, Math.floor(done * 100));
    $('.ps-dedupe-percent b').textContent = percent;
    $('.ps-dedupe-eta').textContent = p.workTotal ? timeLeft(p) : '';
    $('.ps-dedupe-count').textContent = `${number(p.processed)} of ${plural(p.total, 'file')}`;
    $('.ps-dedupe-found').textContent = p.duplicates
      ? `${plural(p.duplicates, 'duplicate')}, ${bytes(p.duplicateBytes)}`
      : 'No duplicates yet';
    $('.ps-dedupe-found').classList.toggle('has-found', !!p.duplicates);
    const bar = $('.ps-dedupe-bar');
    bar.setAttribute('aria-valuenow', percent);
    const bins = p.bins || [];
    const top = Math.max(1, ...bins);
    const head = Math.min(COLUMNS - 1, Math.floor(done * COLUMNS));
    [...bar.children].forEach((column, i) => {
      const found = bins[i] || 0;
      column.className = i < head || done >= 1 ? 'is-done' : i === head ? 'is-head' : '';
      if (found) column.classList.add('has-found');
      column.style.setProperty('--h', found ? (0.3 + 0.7 * Math.sqrt(found / top)).toFixed(3) : '');
    });
  }

  const tool = () => document.getElementById('dup-button');
  function label(text) {
    const button = tool();
    const span = button && button.querySelector('span');
    if (!span) return;
    if (!span.dataset.label) span.dataset.label = span.textContent;
    span.textContent = text || span.dataset.label;
    button.classList.toggle('ps-dedupe-running', !!text);
  }

  function sendToBackground(dialog) {
    hidden = dialog;
    dialog.close();
    label(last ? `${Math.floor(share(last) * 100)}%` : '0%');
  }

  function onProgress(p) {
    if (!p || !p.total) return;
    const now = Date.now();
    if (!last || p.processed < last.processed || p.total !== last.total) samples = [];
    last = p;
    samples.push([now, p.work || 0]);
    while (samples.length > 2 && now - samples[0][0] > RATE_WINDOW_MS) samples.shift();
    if (hidden) label(`${Math.floor(share(p) * 100)}%`);
    else {
      const dialog = document.querySelector('dialog.ps-dedupe[open]');
      if (dialog) draw(dialog, p);
    }
  }

  // Hooks called from renderer.js.
  window.PrintSiloDedupe = {
    /** The Dupes button while a search runs in the background: bring its window back. */
    reopen() {
      if (!hidden || !hidden.isConnected) { hidden = null; label(''); return false; }
      const dialog = hidden;
      hidden = null;
      label('');
      if (last) draw(dialog, last);
      dialog.showModal();
      return true;
    },
    /** True when the finished search was in the background: say so quietly, open nothing. */
    finishedInBackground(dialog) {
      if (dialog !== hidden) return dialog.dataset.psBackground === '1';
      dialog.dataset.psBackground = '1';
      hidden = null;
      dialog.remove();
      label(last && last.duplicates ? `${number(last.duplicates)} found` : 'None');
      const button = tool();
      if (button) button.addEventListener('click', () => label(''), { once: true, capture: true });
      return true;
    }
  };

  new MutationObserver((changes) => {
    for (const change of changes) for (const node of change.addedNodes) {
      if (node.nodeName === 'DIALOG' && node.querySelector('#hash-progress')) { last = null; samples = []; dress(node); }
    }
  }).observe(document.body, { childList: true });
  if (window.electron && window.electron.onHashGenerationProgress) window.electron.onHashGenerationProgress(onProgress);
})();
