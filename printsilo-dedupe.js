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

  Object.assign(window.PrintSiloDedupe, resultsWindow());

  new MutationObserver((changes) => {
    for (const change of changes) for (const node of change.addedNodes) {
      if (node.nodeName === 'DIALOG' && node.querySelector('#hash-progress')) { last = null; samples = []; dress(node); }
    }
  }).observe(document.body, { childList: true });
  if (window.electron && window.electron.onHashGenerationProgress) window.electron.onHashGenerationProgress(onProgress);

  /**
   * The results window: title and totals, one action ("Select extra copies"), the list, and
   * a footer that says what will happen. Rarely used controls sit under Options. The
   * original controls are moved, not replaced, so renderer.js keeps working with them.
   */
  function resultsWindow() {
    const $ = (s) => document.querySelector(`#dedup-dialog ${s}`);
    const make = (tag, className, text) => {
      const el = document.createElement(tag);
      if (className) el.className = className;
      if (text) el.textContent = text;
      return el;
    };
    let sizes = null;      // path -> size, for the current list
    let sizesFor = null;

    function build() {
      const dialog = document.getElementById('dedup-dialog');
      if (!dialog || dialog.dataset.psBuilt) return;
      dialog.dataset.psBuilt = '1';
      const form = dialog.querySelector('form');
      const old = $('.dedup-header');
      const list = $('.duplicate-groups');

      const head = make('div', 'ps-dd-head');
      const titles = make('div', 'ps-dd-titles');
      titles.append(make('h3', '', 'Duplicates'), make('p', 'ps-dd-total'));
      const close = make('button', 'ps-dd-close', '×');
      close.type = 'button';
      close.setAttribute('aria-label', 'Close');
      close.addEventListener('click', () => dialog.close());

      const easy = $('#dedup-easy-button');
      easy.textContent = 'Select extra copies';
      easy.title = 'Keeps one copy of each model and selects the rest';
      const options = make('details', 'ps-dd-options');
      const panel = make('div', 'ps-dd-panel');
      options.append(make('summary', '', 'Options'), panel);

      const row = (title, ...nodes) => {
        const box = make('div', 'ps-dd-row');
        box.append(make('span', 'ps-dd-label', title), ...nodes.filter(Boolean));
        panel.append(box);
        return box;
      };
      const input = $('#dedup-preferred-directory-input');
      input.placeholder = 'Any folder';
      $('#dedup-preferred-clear').textContent = 'Clear';
      row('Keep the copy in', $('.dedup-preferred-row'));
      const scope = row('Look in', ...document.querySelectorAll('#dedup-dialog .dedup-scope-option'));
      scope.id = 'ps-dd-scope';
      const near = $('#near-dup-run');
      near.textContent = 'Find similar shapes';
      row('Similar shapes', $('#near-dup-threshold'), $('#near-dup-threshold-label'), near);
      const show = $('.dedup-show-ignored-label');
      const zip = $('#include-zip-container');
      show.lastChild.textContent = ' Show models marked as not duplicates';
      zip.querySelector('span').textContent = 'Include copies inside ZIPs';
      panel.append(show, zip);

      head.append(titles, options, easy, $('#dedup-fullscreen-toggle'), close);

      const footer = make('div', 'dialog-buttons ps-dd-footer');
      const clear = $('#dedup-clear-button');
      clear.textContent = 'Clear selection';
      footer.append(make('span', 'ps-dd-selected'), clear, $('#delete-selected'));

      // Everything renderer.js still looks up by id stays in the page, out of sight.
      const kept = make('div');
      kept.hidden = true;
      kept.append(old);
      form.prepend(head);
      form.append(footer, kept);
      list.removeAttribute('style');

      document.addEventListener('click', (e) => { if (options.open && !options.contains(e.target)) options.open = false; });
      dialog.addEventListener('close', () => { options.open = false; });
      // renderer.js swaps the delete button and resets its text; put ours back.
      new MutationObserver(() => {
        const button = $('#delete-selected');
        if (button && button.textContent === 'Delete Selected') selection(window._dedupVirtualState);
      }).observe(footer, { childList: true, subtree: true, characterData: true });
      selection(null);
    }

    function measure(state) {
      if (sizesFor === state.groups) return;
      sizesFor = state.groups;
      sizes = new Map();
      let extra = 0;
      let files = 0;
      for (const group of state.groups) {
        group.files.forEach((file, i) => {
          sizes.set(file.filePath, Number(file.size) || 0);
          if (i) { extra += Number(file.size) || 0; files += 1; }
        });
      }
      const freed = document.getElementById('dedup-space-saved-bytes')?.textContent || '';
      $('.ps-dd-total').textContent = `${plural(files, 'extra copy').replace('copys', 'copies')}, ${bytes(extra)}`
        + (/^0\b/.test(freed) || !freed ? '' : `. ${freed} freed so far`);
    }

    /** Called by renderer.js whenever the list or the selection changes. */
    function selection(state) {
      build();
      const total = $('.ps-dd-total');
      const button = $('#delete-selected');
      if (!total || !button) return;
      const groups = state && state.groups;
      if (groups && groups.length) measure(state); else { total.textContent = ''; sizesFor = null; }
      const paths = (state && state.selectedPaths) || new Set();
      let size = 0;
      for (const path of paths) size += (sizes && sizes.get(path)) || 0;
      $('.ps-dd-selected').textContent = paths.size ? `${number(paths.size)} selected, ${bytes(size)}` : '';
      button.textContent = paths.size ? `Move ${number(paths.size)} to Trash` : 'Move to Trash';
      button.disabled = !paths.size;
      $('#dedup-clear-button').hidden = !paths.size;
      $('#dedup-easy-button').hidden = !(groups && groups.length);
      const current = document.getElementById('dedup-scope-current');
      const scope = document.getElementById('ps-dd-scope');
      if (scope) scope.hidden = !current || current.disabled;
    }

    /** Text of the confirmation; the one thing worth warning about is a model with no copy left. */
    function confirmText(count) {
      const state = window._dedupVirtualState;
      const emptied = ((state && state.groups) || []).filter((g) => g.files.every((f) => state.selectedPaths.has(f.filePath))).length;
      const warning = emptied
        ? `Careful: every copy is selected for ${plural(emptied, 'model')}, so none will be left.`
        : 'One copy of each model stays.';
      return `Move ${plural(count, 'file')} to the Trash?\n${warning}\nOn a disk without a Trash, files are deleted for good.`;
    }

    const split = (filePath) => {
      const parts = String(filePath).split(/[\\/]+|::/).filter(Boolean);
      return { name: parts.pop() || filePath, folder: parts.slice(-3).join(' / ') };
    };

    /** One model: picture, name, and a line per copy with its folder. */
    function group(data, selected) {
      const el = make('div', `duplicate-group${data.ignored ? ' ignored-dedup-group' : ''}`);
      el.dataset.hash = data.hash || '';
      const preview = make('div', 'duplicate-preview');
      const files = make('div', 'duplicate-files');
      const names = data.files.map((f) => split(f.filePath));
      const sameName = names.every((n) => n.name === names[0].name);

      const head = make('div', 'duplicate-header');
      const title = make('span', 'ps-dd-name', names[0].name);
      title.title = names[0].name;
      const mark = make('button', 'ps-dd-mark', data.ignored ? 'Undo: count as duplicates' : 'Not a duplicate');
      mark.type = 'button';
      mark.addEventListener('click', () => {
        window._dedupActiveHash = data.hash || '';
        document.getElementById(data.ignored ? 'dedup-undo-not-duplicate' : 'dedup-not-duplicate').click();
      });
      head.append(title, make('span', 'ps-dd-meta', `${data.files.length} copies, ${formatSize(data.files[0].size)} each`), mark);
      files.append(head);

      const rows = data.files.map((file, i) => {
        const zipped = file.filePath.includes('::');
        const row = make('label', `duplicate-file${zipped ? ' zip-entry' : ''}`);
        const box = make('input');
        box.type = 'checkbox';
        box.setAttribute('data-filepath', file.filePath);
        box.disabled = zipped;
        box.checked = !zipped && selected.has(file.filePath);
        const path = make('span', 'duplicate-file-path', (sameName ? '' : `${names[i].name}  in  `) + names[i].folder);
        path.title = file.filePath;
        const state = make('span', 'ps-dd-state');
        row.append(box, path, state);
        box.addEventListener('change', () => {
          if (box.checked) selected.add(file.filePath); else selected.delete(file.filePath);
          paint();
          if (window._dedupVirtualState) selection(window._dedupVirtualState);
        });
        files.append(row);
        return { row, box, state, zipped };
      });
      function paint() {
        const any = rows.some((r) => r.box.checked);
        rows.forEach((r) => {
          r.row.classList.toggle('is-selected', r.box.checked);
          r.state.textContent = r.zipped ? 'In a ZIP, stays' : r.box.checked ? 'To Trash' : any ? 'Keep' : '';
        });
      }
      paint();
      el.append(preview, files);
      return { groupEl: el, preview, filePath: data.files[0] && data.files[0].filePath };
    }
    const formatSize = (n) => (Number(n) >= 1e6 ? bytes(Number(n)) : `${Math.max(1, Math.round((Number(n) || 0) / 1e3))} KB`);

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build); else build();
    return { group, selection, confirmText };
  }
})();
