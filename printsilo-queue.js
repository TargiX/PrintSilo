/**
 * PrintSilo: the print queue board and the "Log a print" window (fork-only).
 *
 * The board is drawn here: cards with the model's picture and the next step for each column
 * (Queue, Start, Printed / Failed, Again). Statuses are still set by print-queue.js, and a
 * finished print goes through the upstream "Log a print" form, which print-history.js fills
 * and saves; here it only becomes shorter.
 */
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const native = HTMLDialogElement.prototype;
  const RECENT = 12;       // cards in Printed and Failed; the rest is one click away in the library
  const LAST_PRINTER = 'printsilo.lastPrinter';

  const COLUMNS = [
    { key: 'want', label: 'Want', next: [['Queue', 'queued']], remove: true },
    { key: 'queued', label: 'Queued', next: [['Start', 'printing']], remove: true },
    { key: 'printing', label: 'Printing', next: [['Printed', 'log:printed'], ['Failed', 'log:failed']], open: true },
    { key: 'printed', label: 'Printed', next: [['Again', 'queued']], done: true },
    { key: 'failed', label: 'Failed', next: [['Again', 'queued']], done: true }
  ];

  const make = (tag, className, text) => {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text) el.textContent = text;
    return el;
  };
  const button = (text, className, run) => {
    const el = Object.assign(make('button', className, text), { type: 'button' });
    el.addEventListener('click', run);
    return el;
  };
  const toast = (text, type) => window.showToast && window.showToast(text, { type });
  const plainError = (err) => String(err?.message || err).replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '');
  const day = (iso) => new Date(iso).toLocaleDateString([], { day: 'numeric', month: 'short' });

  /* ---------- Board ---------- */
  let board = null;
  let turn = 0;                   // the latest render wins
  const pictures = new Map();     // path -> data URL, or null when there is none

  async function loadPictures(models) {
    const missing = models.map((m) => m.filePath).filter((path) => path && !pictures.has(path));
    if (!missing.length) return;
    const found = await window.electron.getThumbnailsPrimaryBatch(missing).catch(() => null);
    missing.forEach((path) => {
      const picture = found && found.thumbs && found.thumbs[path];
      pictures.set(path, typeof picture === 'string' && /^(data:|blob:|https?:)/.test(picture) ? picture : null);
    });
  }

  async function render() {
    if (!board) return;
    const mine = ++turn;
    const data = await window.electron.getPrintQueue();
    const columns = COLUMNS.map((column) => {
      const all = (data.board && data.board[column.key]) || [];
      return { ...column, all, shown: column.done ? all.slice(0, RECENT) : all };
    });
    await loadPictures(columns.flatMap((c) => c.shown));
    if (mine !== turn) return;
    const scrolled = new Map([...board.querySelectorAll('.ps-q-cards')].map((el) => [el.dataset.status, el.scrollTop]));
    board.replaceChildren(...columns.map(columnView));
    board.querySelectorAll('.ps-q-cards').forEach((el) => { el.scrollTop = scrolled.get(el.dataset.status) || 0; });
    board.classList.toggle('is-empty', columns.every((c) => !c.all.length));
  }

  function columnView(column) {
    const el = make('section', 'ps-q-column');
    el.setAttribute('aria-label', column.label);
    const head = make('header');
    head.append(make('span', `ps-q-name is-${column.key}`, column.label), make('span', 'ps-q-number', column.all.length ? String(column.all.length) : ''));
    const cards = make('div', 'ps-q-cards');
    cards.dataset.status = column.key;
    cards.append(...column.shown.map((model) => cardView(model, column)));
    if (column.all.length > column.shown.length) {
      cards.append(button(`Show all ${column.all.length} in the library`, 'ps-q-all', () => showInLibrary(column.key)));
    }
    el.addEventListener('dragover', (e) => {
      if (!e.dataTransfer.types.includes('text/model-id')) return;
      e.preventDefault();
      el.classList.add('is-target');
    });
    el.addEventListener('dragleave', (e) => { if (!el.contains(e.relatedTarget)) el.classList.remove('is-target'); });
    el.addEventListener('drop', (e) => {
      e.preventDefault();
      el.classList.remove('is-target');
      const model = JSON.parse(e.dataTransfer.getData('text/ps-model') || 'null');
      if (model && model.from !== column.key) move(model, column.key);
    });
    el.append(head, cards);
    return el;
  }

  function cardView(model, column) {
    const card = make('article', `ps-q-card${column.open ? ' is-open' : ''}`);
    card.draggable = true;
    card.dataset.modelId = String(model.id);
    card.addEventListener('dragstart', (e) => {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/model-id', String(model.id));
      e.dataTransfer.setData('text/ps-model', JSON.stringify({ id: model.id, filePath: model.filePath, from: column.key }));
      card.classList.add('is-dragged');
    });
    card.addEventListener('dragend', () => card.classList.remove('is-dragged'));

    const name = String(model.fileName || model.filePath || `#${model.id}`);
    const face = button('', 'ps-q-face', () => { if (typeof window.openPreview === 'function') window.openPreview(model.filePath); });
    face.title = `${name}\nOpen the 3D preview`;
    const picture = pictures.get(model.filePath);
    const frame = make('span', 'ps-q-picture');
    if (picture) frame.append(Object.assign(make('img'), { src: picture, alt: '', draggable: false }));
    const words = make('span', 'ps-q-words');
    words.append(make('span', 'ps-q-title', name.replace(/\.[^.]+$/, '')));
    const logged = column.key === 'printed' && !Number(model.print_count);
    const note = column.key === 'printed' && !logged && model.last_printed_at
      ? `${day(model.last_printed_at)}${model.print_count > 1 ? `, ${model.print_count} prints` : ''}`
      : logged ? 'Not logged' : model.designer || '';
    if (note) words.append(make('span', 'ps-q-note', note));
    face.append(frame, words);

    const actions = make('div', 'ps-q-actions');
    if (logged) actions.append(button('Log', '', () => finish(model, 'printed')));
    column.next.forEach(([label, to]) => actions.append(button(label, '', () => (to.startsWith('log:') ? finish(model, to.slice(4)) : move(model, to)))));
    if (column.remove) {
      const out = button('×', 'ps-q-out', () => move(model, Number(model.print_count) ? 'printed' : 'unprinted'));
      out.title = 'Take off the board';
      out.setAttribute('aria-label', out.title);
      actions.append(out);
    }
    card.append(face, actions);
    return card;
  }

  async function changed(filePath) {
    await render();
    // The badge on the model's card and its open details show the same status.
    if (filePath && window.PrintHistory) await window.PrintHistory.refreshAfterChange([filePath]);
  }

  async function move(model, status) {
    try {
      await window.electron.movePrintQueueStatus(model.id, status);
    } catch (err) {
      toast(plainError(err), 'error');
    }
    await changed(model.filePath);
  }

  /** A finished print: the short form, with the result already chosen. */
  async function finish(model, outcome) {
    if (!window.PrintHistory) return;
    await window.PrintHistory.openLogDialog({ filePaths: [model.filePath] });
    choose(outcome);
  }

  function showInLibrary(status) {
    const filter = $('printed-select');
    if (!filter) return;
    $('print-queue-dialog').close();
    filter.value = status;
    filter.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function queue() {
    const dialog = $('print-queue-dialog');
    const old = $('print-queue-board');
    const exportButton = $('print-queue-export');
    if (!dialog || !old) return;
    board = make('div', 'ps-q-board');
    board.id = 'ps-queue-board';
    old.replaceWith(board); // print-queue-ui.js draws nothing without its element
    const none = make('p', 'ps-none ps-q-none', 'Nothing is waiting. Set the print status of a model to Want or Queued and it shows up here.');
    board.after(none);
    dialog.querySelector('.ps-dlg-body > .setting-description').textContent = 'Drag a card to another column, or point at it for the next step.';
    dialog.querySelector('.print-queue-toolbar').classList.add('ps-gone');
    exportButton.classList.add('ps-quiet');
    dialog.querySelector('.ps-dlg-head .modal-fullscreen-icon-btn').before(exportButton);
    dialog.showModal = async () => {
      await render().catch((err) => toast(plainError(err), 'error'));
      if (!dialog.open) native.showModal.call(dialog);
    };
    if (window.PrintQueueUI) window.PrintQueueUI.render = render;
    $('log-print-dialog').addEventListener('close', () => { if (dialog.open) render(); });
  }

  /* ---------- Log a print ---------- */
  let choose = () => {};

  function logWindow() {
    const dialog = $('log-print-dialog');
    const form = $('log-print-form');
    const outcome = $('log-print-outcome');
    const body = dialog.querySelector('.ps-dlg-body');
    const row = (id) => $(id).closest('.form-group');
    const label = (id, text) => { row(id).querySelector('label').textContent = text; };

    const which = body.querySelector(':scope > .setting-description');
    which.className = 'ps-log-models';

    const results = make('div', 'ps-choice');
    results.setAttribute('role', 'radiogroup');
    results.setAttribute('aria-label', 'Result');
    [...outcome.options].forEach((option) => {
      const item = make('label');
      const radio = Object.assign(make('input'), { type: 'radio', name: 'ps-log-outcome', value: option.value });
      radio.addEventListener('change', () => { outcome.value = option.value; });
      item.append(radio, make('span', '', option.textContent));
      results.append(item);
    });
    choose = (value) => {
      outcome.value = value;
      const radio = results.querySelector(`input[value="${value}"]`);
      if (radio) { radio.checked = true; radio.focus(); }
    };
    row('log-print-outcome').classList.add('ps-gone');

    label('log-print-printer-select', 'Printer');
    label('log-print-quantity', 'Copies');
    label('log-print-filament-select', 'Filament');
    label('log-print-part-select', 'Parts');
    label('log-print-when', 'Date and time');
    $('log-print-notes').placeholder = 'Layer height, what went wrong, who it was for';
    row('log-print-part-select').querySelector('.setting-description:not([id])').classList.add('ps-gone');

    const pair = make('div', 'ps-pair');
    pair.append(row('log-print-printer-select'), row('log-print-quantity'));
    const later = make('details', 'ps-set-more');
    later.append(make('summary', '', 'Printed earlier'), row('log-print-when'));
    body.append(which, results, row('log-print-filament-select'), pair, row('log-print-part-select'), row('log-print-notes'), later);

    dialog.showModal = () => {
      const files = JSON.parse(dialog.dataset.files || '[]').map((path) => String(path).split(/[\\/]|::/).pop());
      which.textContent = files.length > 3 ? `${files.slice(0, 3).join(', ')} and ${files.length - 3} more` : files.join(', ');
      // A list with nothing to pick from is not a question.
      ['log-print-filament-select', 'log-print-printer-select', 'log-print-part-select'].forEach((id) => {
        row(id).hidden = $(id).options.length < 2;
      });
      pair.classList.toggle('is-single', row('log-print-printer-select').hidden);
      const printer = $('log-print-printer-select');
      [...printer.options].forEach((option) => { option.textContent = option.textContent.replace(/^\[[^\]]+\] /, ''); }); // "[FDM] "
      if (printer.options[0]) printer.options[0].textContent = 'Not set';
      const last = printer.options.length === 2 ? printer.options[1].value : localStorage.getItem(LAST_PRINTER);
      if (last && [...printer.options].some((option) => option.value === last)) printer.value = last;
      later.open = false;
      native.showModal.call(dialog);
      choose(outcome.value || 'printed');
    };
    form.addEventListener('submit', () => {
      const printer = $('log-print-printer-select').value;
      if (printer) localStorage.setItem(LAST_PRINTER, printer);
    }, true);
  }

  function init() {
    if (!$('print-queue-dialog')?.classList.contains('ps-dlg') || $('ps-queue-board')) return;
    [logWindow, queue].forEach((part) => {
      try { part(); } catch (err) { console.error('Queue:', err); }
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
