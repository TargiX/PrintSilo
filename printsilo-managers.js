/**
 * PrintSilo: filament, parts and printers follow one pattern (fork-only).
 *
 * One row with the search and the Add button, a plain list under it, and every form in a
 * window of its own over the list. The upstream fields and buttons are moved, not replaced:
 * filament.js, parts-stock.js and printer-management.js still fill, save and delete.
 */
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const TRASH = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>';

  const make = (tag, className, text) => {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text) el.textContent = text;
    return el;
  };
  const button = (text, className) => Object.assign(make('button', className, text), { type: 'button' });
  const gone = (...els) => els.forEach((el) => el && el.classList.add('ps-gone'));
  const toast = (text, type) => window.showToast && window.showToast(text, { type });
  const seen = (el) => el.getClientRects().length > 0;

  // Label wording, by the id of the field; a "*" for required stays.
  const LABELS = {
    'new-filament-name': 'Name', 'new-filament-vendor': 'Brand', 'new-filament-diameter': 'Diameter, mm',
    'new-filament-spool-weight': 'Full spool, g', 'new-filament-remaining': 'Left on the spool, g', 'new-filament-low-stock': 'Warn when less than, g',
    'spoolman-url': 'Address', 'spoolman-api-token': 'Token, if it needs one',
    'parts-stock-name': 'Name', 'parts-stock-quantity': 'In stock', 'parts-stock-low': 'Warn at', 'parts-stock-notes': 'Notes',
    'printer-form-nickname': 'Name', 'printer-form-type': 'Type', 'printer-form-firmware': 'Firmware', 'printer-form-web-url': 'Web address',
    'printer-form-prusa-user': 'PrusaLink user name', 'printer-form-prusa-password': 'PrusaLink password',
    'printer-form-host': 'IP address', 'printer-form-serial': 'Serial number', 'printer-form-access-code': 'Access code', 'printer-form-notes': 'Notes',
    'reminder-form-title': 'What to do', 'reminder-form-due-date': 'When', 'reminder-form-interval': 'Repeat', 'reminder-form-notes': 'Notes',
    'log-form-title': 'What was done', 'log-form-description': 'Details'
  };
  function relabel(root) {
    root.querySelectorAll('label[for]').forEach((label) => {
      const text = LABELS[label.htmlFor];
      if (text && label.firstChild) label.firstChild.nodeValue = label.children.length ? `${text} ` : text;
    });
  }

  /* ---------- Forms in a window of their own ---------- */
  /**
   * @param owner  the manager window; the new one lives inside it, so its #id styles still apply
   * @param form   the upstream <form>, or nothing when its fields had none of their own
   * @param inner  the fields; with `follow`, upstream shows and hides them and the window obeys
   */
  function sheet({ owner, id, title, form, inner, status, buttons = [], follow, dismiss, onOpen }) {
    const dialog = make('dialog', 'modal');
    dialog.id = id;
    const root = form || make('form');
    const foot = make('div', 'dialog-buttons');
    foot.append(...buttons);
    root.replaceChildren(title, inner, ...[status, buttons.length && foot].filter(Boolean));
    if (!form) root.addEventListener('submit', (e) => e.preventDefault());
    dialog.append(root);
    owner.append(dialog);
    window.PrintSiloDialogs.frame(dialog);
    window.PrintSiloDialogs.keepKeys(dialog);
    relabel(dialog);

    const open = () => {
      if (dialog.open) return;
      dialog.showModal();
      if (onOpen) onOpen();
      const fields = [...dialog.querySelectorAll('input:not([type="color"]):not([type="checkbox"]), textarea')].filter((f) => seen(f) && !f.disabled);
      const field = (dialog.dataset.edit ? null : fields.find((f) => !f.value)) || fields[0];
      if (field) field.focus();
    };
    if (follow) {
      new MutationObserver(() => { if (inner.hidden) dialog.close(); else open(); })
        .observe(inner, { attributes: true, attributeFilter: ['hidden'] });
      dialog.addEventListener('close', () => { if (!inner.hidden) dismiss(); });
    }
    owner.addEventListener('close', () => { if (dialog.open) dialog.close(); });
    return { dialog, open, close: () => dialog.close() };
  }

  /** What upstream wrote under the form is out of sight once the window is closed. */
  function loudErrors(status, dialog) {
    new MutationObserver(() => {
      if (status.classList.contains('error') && status.textContent && !dialog.open) toast(status.textContent, 'error');
    }).observe(status, { childList: true });
  }

  /** Upstream rewrites these texts on every opening; keep ours. */
  function keepText(el, wording) {
    const apply = () => {
      const text = typeof wording === 'function' ? wording(el.textContent) : wording;
      if (el.textContent !== text) el.textContent = text;
    };
    apply();
    new MutationObserver(apply).observe(el, { childList: true, characterData: true, subtree: true });
  }

  function toolbar(...parts) {
    const bar = make('div', 'ps-tools');
    bar.append(...parts.filter(Boolean));
    return bar;
  }
  function trash(row, selector) {
    const remove = row.querySelector(selector);
    if (!remove) return;
    remove.innerHTML = TRASH;
    remove.classList.add('ps-trash');
  }
  const eachRow = (list, tidy) => {
    const run = () => [...list.children].forEach(tidy);
    new MutationObserver(run).observe(list, { childList: true });
    run();
  };
  /** "🧵 No filaments yet. Add one above…": the picture goes, and so does "above". */
  function emptyNote(el, text) {
    el.replaceChildren(text);
    el.classList.add('ps-none');
  }
  const title = (dialog, text, count) => {
    const head = dialog.querySelector('.ps-dlg-head :is(h2, h3)');
    head.textContent = text;
    if (count) { count.className = 'ps-title-count'; head.after(count); }
  };

  /* ---------- Filament ---------- */
  function filament() {
    const owner = $('filament-manager-dialog');
    const list = $('filament-manager-list');
    const add = $('filament-toggle-add-btn');
    const inner = $('filament-form-body');
    const primary = $('add-filament-manager-button');
    const cancel = $('cancel-filament-manager-button');
    const status = $('filament-manager-status');
    const search = $('filament-manager-search');
    const EXTRA = { price: 'price_per_kg', 'spool-weight': 'spool_weight_g', remaining: 'remaining_weight_g', 'low-stock': 'low_stock_g' };
    let known = new Map();
    let editing = null;

    title(owner, 'Filament', $('filament-count-badge'));
    gone(owner.querySelector('.filament-manager-header'), $('filament-form-section'), owner.querySelector('.filament-list-section > .filament-section-header'));
    owner.querySelector('.filament-list-section').prepend(toolbar(search.closest('.input-with-icon'), add));
    search.placeholder = 'Search filament';
    keepText(add, 'Add filament');

    const heading = make('h3', '', 'Add filament');
    $('filament-form-label').remove();
    heading.id = 'filament-form-label';
    inner.replaceChildren(inner.querySelector('.filament-add-grid'));
    primary.type = 'submit';
    const form = sheet({
      owner, id: 'ps-filament-form', title: heading, inner, status, buttons: [primary, cancel], follow: true, dismiss: () => cancel.click(),
      onOpen() {
        const f = editing || {};
        form.dialog.toggleAttribute('data-edit', Boolean(editing));
        if (editing) form.dialog.dataset.edit = '1';
        heading.textContent = editing ? 'Edit filament' : 'Add filament';
        primary.textContent = editing ? 'Save' : 'Add';
        for (const [key, column] of Object.entries(EXTRA)) $(`new-filament-${key}`).value = f[column] ?? '';
        if (!editing) return;
        $('new-filament-name').value = f.name || '';
        $('new-filament-vendor').value = f.vendor || '';
        $('new-filament-material').value = f.material || '';
        $('new-filament-diameter').value = f.diameter ?? '1.75';
        $('new-filament-color').value = String(f.color_hex || '').replace('#', '');
        $('new-filament-color').dispatchEvent(new Event('input')); // moves the colour picker
      }
    });
    form.dialog.addEventListener('close', () => { editing = null; });
    loudErrors(status, form.dialog);

    // Upstream can only add. The stored filament takes the same call with an id.
    primary.addEventListener('click', async (e) => {
      if (!editing) return;
      e.stopImmediatePropagation();
      const value = (key) => $(`new-filament-${key}`).value.trim();
      const say = (text) => { status.textContent = text; status.classList.add('error'); };
      if (!value('name')) { say('Name is required.'); return; }
      const next = { ...editing, name: value('name'), vendor: value('vendor'), material: value('material'), color_hex: value('color'), diameter: value('diameter') };
      for (const [key, column] of Object.entries(EXTRA)) next[column] = value(key);
      try {
        await window.electron.saveFilament(next);
        cancel.click();
        search.dispatchEvent(new Event('input'));
      } catch (err) {
        say(String(err.message || err).replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, ''));
      }
    }, true);

    const spool = $('spoolman-setup-panel');
    const spoolToggle = $('spoolman-setup-toggle');
    const spoolButtons = [$('spoolman-sync-button'), $('spoolman-test-button')];
    const spoolStatus = $('spoolman-setup-status');
    spool.replaceChildren(spool.querySelector('.spoolman-grid'));
    spoolButtons[0].textContent = 'Sync now';
    spoolButtons[1].textContent = 'Test connection';
    sheet({ owner, id: 'ps-spoolman', title: make('h3', '', 'Spoolman'), inner: spool, status: spoolStatus, buttons: spoolButtons, follow: true, dismiss: () => spoolToggle.click() });
    keepText(spoolToggle, 'Spoolman');

    function tidy(row) {
      if (row.classList.contains('filament-manager-empty')) {
        emptyNote(row, search.value.trim() ? 'No filament matches.' : 'No filament yet. Add a spool or connect Spoolman.');
        return;
      }
      const f = known.get(row.dataset.filamentId);
      trash(row, '.filament-remove');
      const count = row.querySelector('.filament-count');
      if (count) count.hidden = /^0 /.test(count.textContent);
      gone(row.querySelector('.filament-source-badge.manual'));
      if (!f) return;
      row.querySelector('.filament-manager-item-name').textContent = f.name;
      row.querySelector('.filament-manager-item-meta').textContent = [f.vendor, f.material, f.diameter && `${f.diameter} mm`].filter(Boolean).join(' · ');
      row.querySelector('.ps-left')?.remove(); // the first pass may have shown the value before an edit
      if (f.remaining_weight_g != null) {
        const low = f.low_stock_g != null && f.remaining_weight_g <= f.low_stock_g;
        const left = make('span', `ps-left${low ? ' is-low' : ''}`, `${Math.round(f.remaining_weight_g).toLocaleString()} g left`);
        row.querySelector('.filament-manager-item-body').after(left);
      }
      if (f.source !== 'spoolman' && !row.querySelector('.ps-edit')) {
        const edit = button('Edit', 'ps-edit');
        edit.addEventListener('click', () => { editing = known.get(row.dataset.filamentId); add.click(); });
        row.querySelector('.filament-remove').before(edit);
      }
    }
    const refresh = async () => {
      [...list.children].forEach(tidy);
      const all = await window.electron.getAllFilaments().catch(() => []);
      known = new Map((all || []).map((f) => [String(f.id), f]));
      [...list.children].forEach(tidy);
    };
    new MutationObserver(refresh).observe(list, { childList: true });
  }

  /* ---------- Parts ---------- */
  function parts() {
    const owner = $('parts-stock-dialog');
    const add = $('parts-stock-toggle-add-btn');
    const inner = $('parts-stock-form-body');
    const primary = $('parts-stock-add');
    const cancel = $('parts-stock-cancel-edit');
    const status = $('parts-stock-status');
    const search = $('parts-stock-search');
    const categories = $('parts-stock-categories');

    title(owner, 'Parts', $('parts-stock-count-badge'));
    owner.querySelector('.parts-stock-header .setting-description').textContent = 'Parts you pick when logging a print are taken from stock.';
    gone($('parts-stock-form-section'), owner.querySelector('.parts-stock-list-section > .parts-stock-section-header'));
    owner.querySelector('.parts-stock-list-section').prepend(toolbar(search.closest('.input-with-icon'), add));
    search.placeholder = 'Search parts';
    keepText(add, 'Add part');

    const heading = make('h3', '', 'Add part');
    $('parts-stock-form-label').remove();
    heading.id = 'parts-stock-form-label';
    inner.replaceChildren(inner.querySelector('.parts-stock-add-grid'), categories);
    const form = sheet({ owner, id: 'ps-part-form', title: heading, inner, status, buttons: [primary, cancel], follow: true, dismiss: () => cancel.click(),
      onOpen() { if (heading.textContent === 'Edit part') form.dialog.dataset.edit = '1'; else delete form.dialog.dataset.edit; } });
    keepText(heading, (text) => (text === 'Add a part' ? 'Add part' : text));
    keepText(cancel, 'Cancel');
    // parts-stock.js saves on the submit of the form the fields used to be in.
    form.dialog.querySelector('form').addEventListener('submit', () => $('parts-stock-form').dispatchEvent(new Event('submit', { cancelable: true })));
    loudErrors(status, form.dialog);

    eachRow($('parts-stock-list'), (row) => {
      if (row.classList.contains('parts-stock-empty')) {
        emptyNote(row, search.value.trim() ? 'No part matches.' : 'No parts yet. Add screws, bearings, inserts and anything else a print uses up.');
        return;
      }
      trash(row, '.parts-stock-remove');
      const low = row.querySelector('.parts-stock-low-badge');
      if (low) low.textContent = 'Low stock';
    });
  }

  /* ---------- Printers ---------- */
  function printers() {
    const owner = $('printer-management-dialog');
    const add = $('printer-toggle-add-btn');
    const find = $('printer-auto-detect-btn');
    const inner = $('printer-form-body');
    const cancel = $('printer-form-cancel');
    const form = $('printer-form');
    const primary = $('printer-form-submit');
    const status = $('printer-form-status');
    const search = $('printer-search-input');

    title(owner, 'Printers');
    gone(owner.querySelector('.printer-management-header'), $('printer-form-section'), owner.querySelector('.printer-list-section > .printer-section-header'));
    $('printer-tab-printers').querySelector('span').textContent = 'Printers';
    $('printer-tab-maintenance').querySelector('span').textContent = 'Maintenance';
    owner.querySelector('.printer-list-section').prepend(toolbar(search.closest('.input-with-icon'), $('printer-type-filter'), find, add));
    gone(owner.querySelector('.printer-search-filter-row'));
    search.placeholder = 'Search printers';
    find.textContent = 'Find on network';
    keepText(add, 'Add printer');

    const heading = make('h3', '', 'Add printer');
    $('printer-form-title').remove();
    heading.id = 'printer-form-title';
    const test = $('printer-form-test-connection');
    test.textContent = 'Test connection';
    $('printer-form-test-url').textContent = 'Open';
    inner.replaceChildren(form.querySelector('.printer-add-grid'));
    const panel = $('printer-detect-panel');
    const sheetForm = sheet({
      owner, id: 'ps-printer-form', title: heading, form, inner, status, buttons: [primary, test, cancel], follow: true, dismiss: () => cancel.click(),
      onOpen() {
        if (/^Edit/.test(heading.textContent)) sheetForm.dialog.dataset.edit = '1'; else delete sheetForm.dialog.dataset.edit;
        if (!panel.hidden) find.click(); // came from the list of found printers
      }
    });
    keepText(heading, (text) => (text === 'Onboard a Printer' ? 'Add printer' : text.replace(/^Edit Printer: /, 'Edit ')));
    keepText(primary, (text) => ({ 'Add Printer': 'Add', 'Save Changes': 'Save' }[text] || text));
    keepText(cancel, 'Cancel');

    sheet({ owner, id: 'ps-printer-find', title: make('h3', '', 'Find printers on the network'), inner: panel, follow: true, dismiss: () => find.click() });

    const filter = $('printer-type-filter');
    eachRow($('printer-cards-list'), (card) => {
      if (card.classList.contains('printer-empty-state')) {
        emptyNote(card, search.value.trim() || filter.value ? 'No printer matches.' : 'No printers yet. Add one or look for it on the network.');
        return;
      }
      const model = card.querySelector('.printer-card-model');
      if (model) model.textContent = model.textContent.replace(/^\((.*)\)$/, '$1');
      card.querySelectorAll('.printer-badge:not(.printer-status-badge)').forEach(plain);
      card.querySelectorAll('.printer-action-btn').forEach(plain);
      const web = card.querySelector('[data-action="open-web"]');
      if (web) web.textContent = 'Open';
      trash(card, '[data-action="delete"]');
    });

    maintenance(owner);
  }

  // Pictures upstream puts in front of its own words; names and notes are left alone.
  function plain(el) {
    const text = el.textContent.replace(/[\p{Extended_Pictographic}\uFE0F✓]/gu, '').trim();
    if (el.textContent !== text) el.textContent = text;
  }

  function maintenance(owner) {
    const view = $('printer-view-maintenance');
    const [reminders, history] = view.querySelectorAll('.printer-section-title');
    reminders.textContent = 'Reminders';
    history.textContent = 'History';

    const log = button('Log work');
    const remind = button('Add reminder', 'ps-primary');
    const which = $('maintenance-printer-select');
    which.setAttribute('aria-label', 'Printer');
    eachRow(which, (option) => { option.textContent = option.textContent.replace(/^\[[^\]]+\] /, ''); }); // "[FDM] "
    const bar = toolbar(which, log, remind);
    view.querySelector('.maintenance-active-printer-row').replaceWith(bar);
    view.append(make('p', 'ps-none ps-no-printers', 'Add a printer first.'));

    const own = (opener, form, status, id, text, action) => {
      const submit = form.querySelector('button[type="submit"]');
      const inner = status.parentElement; // the column of fields
      submit.parentElement.remove();
      submit.removeAttribute('style');
      submit.textContent = action;
      const cancel = button('Cancel');
      const box = sheet({ owner, id, title: make('h3', '', text), form, inner, status, buttons: [submit, cancel] });
      cancel.addEventListener('click', box.close);
      opener.addEventListener('click', box.open);
      new MutationObserver(() => {
        if (status.textContent && status.classList.contains('success') && box.dialog.open) box.close();
      }).observe(status, { childList: true });
    };
    own(remind, $('reminder-form'), $('reminder-form-status'), 'ps-reminder-form', 'Add reminder', 'Add');
    own(log, $('log-maintenance-form'), $('log-form-status'), 'ps-log-form', 'Log work', 'Save');

    const list = $('maintenance-reminders-list');
    [list, $('maintenance-logs-list')].forEach((el) => {
      el.removeAttribute('style');
      eachRow(el, (row) => {
        if (!row.matches('.reminder-item, .log-item')) {
          emptyNote(row, el === list ? 'No reminders for this printer.' : 'Nothing logged yet.');
          return;
        }
        row.querySelectorAll('.reminder-meta span, .log-meta span, .reminder-done-btn').forEach(plain);
        trash(row, '[data-action^="delete"]');
      });
    });
    // "Done" asks for a note with prompt(), which Electron does not have: the button did
    // nothing. Take the reminder's own note; upstream then logs the work and sets the next date.
    list.addEventListener('click', (e) => {
      if (!e.target.closest('[data-action="done"]')) return;
      const ask = window.prompt;
      window.prompt = (text, value) => value || '';
      setTimeout(() => { window.prompt = ask; });
    }, true);
  }

  function init() {
    if (!window.PrintSiloDialogs || !$('filament-manager-dialog')?.classList.contains('ps-dlg')) return;
    [filament, parts, printers].forEach((part) => {
      try { part(); } catch (err) { console.error('Managers:', err); }
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
