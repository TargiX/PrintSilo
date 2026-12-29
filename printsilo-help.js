/**
 * PrintSilo: keyboard shortcuts, backup and two small windows (fork-only).
 *
 * The shortcuts are grouped by where they work, the backup window leads with one action,
 * and what used to ask through a system prompt asks in a window of the app.
 */
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const make = (tag, className, text) => {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text) el.textContent = text;
    return el;
  };

  /* ---------- Keyboard shortcuts ---------- */
  const GROUPS = [
    ['Anywhere', {
      'focus-search': 'Search or filter', 'command-palette': 'Find a command', settings: 'Settings', 'scan-directory': 'Scan a folder',
      'clear-filters': 'Clear the search', 'multi-edit': 'Select several models', 'select-all': 'Select everything in view', 'exit-multi-edit': 'Leave the selection',
      'print-roulette': 'Print Roulette', 'show-shortcuts': 'This list'
    }],
    ['On a model', {
      'grid-open': 'Open in 3D', 'grid-quicklook': 'Quick look', 'next-model': 'Next model', 'prev-model': 'Previous model',
      'grid-favorite': 'Favorite', 'grid-rating': 'Rate it', 'grid-delete': 'Remove it'
    }],
    ['In notes', { 'notes-bold': 'Bold', 'notes-italic': 'Italic' }]
  ];
  const MAC = /Mac|iPhone|iPad/.test(navigator.platform || '');
  const KEY = { Mod: MAC ? '⌘' : 'Ctrl', Shift: MAC ? '⇧' : 'Shift', ArrowDown: '↓', ArrowUp: '↑', Escape: 'Esc', '1-5': '1 – 5' };

  /** "ArrowDown / J" is a choice, "Mod+/" is one key with a slash on it. */
  function keys(text) {
    const box = make('span', 'shortcut-keys');
    text.split(/\s+\/\s+/).forEach((choice, i) => {
      if (i) box.append(make('span', 'ps-key-or', 'or'));
      choice.split('+').forEach((key) => box.append(make('kbd', '', KEY[key.trim()] || key.trim())));
    });
    return box;
  }
  function shortcuts() {
    const dialog = $('keyboard-shortcuts-dialog');
    const list = dialog?.querySelector('.keyboard-shortcuts-list');
    if (!list || !window.Shortcuts) return;
    dialog.querySelector('.keyboard-shortcuts-intro')?.remove();
    const draw = () => {
      const all = new Map(window.Shortcuts.getShortcuts().map((s) => [s.id, s]));
      if (!document.body.classList.contains('server-mode')) all.set('settings', { id: 'settings', keys: 'Mod+,' });
      const known = new Set(GROUPS.flatMap(([, names]) => Object.keys(names)));
      list.replaceChildren(...GROUPS.map(([title, names], i) => {
        const group = make('section', 'ps-keys');
        group.append(make('h4', '', title));
        const mine = Object.keys(names).map((id) => all.get(id)).filter(Boolean);
        if (!i) mine.push(...[...all.values()].filter((s) => !known.has(s.id))); // added by a later release
        group.append(...mine.map((s) => {
          const row = make('div', 'shortcut-row');
          row.dataset.shortcutId = s.id;
          row.append(make('span', 'shortcut-action', names[s.id] || s.action), keys(s.keys));
          return row;
        }));
        return group;
      }));
    };
    new MutationObserver(() => { if (!list.querySelector('.ps-keys')) draw(); }).observe(list, { childList: true });
    draw();
  }

  /* ---------- Backup ---------- */
  function backup() {
    const dialog = $('backup-restore-dialog');
    if (!dialog?.classList.contains('ps-dlg')) return;
    const body = dialog.querySelector('.ps-dlg-body');
    const button = (id, text, className) => Object.assign($(id), { textContent: text, className });
    const section = (title, text, ...content) => {
      const el = make('section', 'ps-backup');
      el.append(make('h4', '', title), ...(text ? [make('p', 'setting-description', text)] : []), ...content);
      return el;
    };
    const row = (...items) => {
      const el = make('div', 'ps-backup-row');
      el.append(...items);
      return el;
    };
    const field = (id, text) => {
      const group = $(id).closest('.form-group');
      group.querySelector('label').textContent = text;
      return group;
    };
    dialog.querySelector('.ps-dlg-head :is(h2, h3)').textContent = 'Backup';
    const often = field('scheduled-backup-frequency', 'How often');
    const time = field('scheduled-backup-time', 'At');
    const keep = field('scheduled-backup-keep', 'Copies to keep');
    const folder = field('scheduled-backup-folder', 'Folder');
    const status = $('scheduled-backup-status');
    const now = button('scheduled-backup-now', 'Back up now', '');
    const options = make('div', 'ps-backup-options');
    options.append(often, time, keep);
    body.replaceChildren(
      section('One file', 'Tags, notes, print history and settings. The model files themselves are not in it. Restoring replaces what is in the app now.',
        row(button('backup-button', 'Create a backup', 'ps-primary'), button('restore-button', 'Restore from a file', ''))),
      section('Automatic copies', '', options, folder, row(now, status)),
      section('Move to another library', 'Models and tags as a JSON file. Importing adds to what is already there.',
        row(button('export-library-button', 'Export', ''), button('import-library-button', 'Import', '')))
    );
    const select = $('scheduled-backup-frequency');
    // Off: only the choice is there. "On quit" has no hour.
    const show = () => {
      const off = select.value === 'off';
      [keep, folder, now, status].forEach((el) => el.classList.toggle('ps-gone', off));
      time.classList.toggle('ps-gone', off || select.value === 'quit');
    };
    select.addEventListener('change', show);
    dialog.addEventListener('toggle', () => {
      if (dialog.open) show();
    });
    // renderer.js fills the saved choice in after the window is open, and this line last.
    new MutationObserver(show).observe(status, { childList: true });
    show();
  }

  /* ---------- A question with one field, in place of prompt() ---------- */
  function ask({ title, label, value = '', action }) {
    return new Promise((resolve) => {
      const dialog = make('dialog', 'modal');
      dialog.id = 'ps-ask';
      const form = make('form');
      form.method = 'dialog';
      const group = make('div', 'form-group');
      const input = Object.assign(make('input'), { type: 'text', id: 'ps-ask-field', value, spellcheck: false });
      group.append(Object.assign(make('label', '', label), { htmlFor: input.id }), input);
      const foot = make('div', 'dialog-buttons');
      const ok = Object.assign(make('button', '', action), { type: 'submit' });
      const cancel = Object.assign(make('button', '', 'Cancel'), { type: 'button' });
      let answer = null;
      cancel.addEventListener('click', () => dialog.close());
      form.addEventListener('submit', () => { answer = input.value.trim() || null; });
      foot.append(ok, cancel);
      form.append(make('h3', '', title), group, foot);
      dialog.append(form);
      document.body.append(dialog);
      window.PrintSiloDialogs.frame(dialog);
      window.PrintSiloDialogs.keepKeys(dialog);
      dialog.addEventListener('close', () => { dialog.remove(); resolve(answer); });
      dialog.showModal();
      input.focus();
      input.select();
    });
  }

  /** "Link" in the notes toolbar called prompt(), which Electron does not have. */
  function notesLink() {
    let pass = false;
    document.addEventListener('click', async (e) => {
      const button = e.target.closest?.('.notes-toolbar [data-md="link"]');
      if (!button || pass) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const selection = window.getSelection();
      const range = selection.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
      const editor = button.closest('.notes-editor, dialog, .form-group')?.querySelector('[contenteditable="true"]');
      const address = await ask({ title: 'Add a link', label: 'Address', value: 'https://', action: 'Add' });
      if (!address || address === 'https://') return;
      editor?.focus();
      if (range) { selection.removeAllRanges(); selection.addRange(range); }
      const before = window.prompt;
      window.prompt = () => address;
      pass = true;
      try { button.click(); } finally { pass = false; window.prompt = before; }
    }, true);
  }

  function init() {
    if (!window.PrintSiloDialogs) return;
    [shortcuts, backup, notesLink].forEach((part) => {
      try { part(); } catch (err) { console.error('Help:', err); }
    });
    // An apology for a bug that is long gone, and the button that worked around it.
    $('new-tag-dialog')?.querySelectorAll('small, #refresh-tag-input').forEach((el) => el.classList.add('ps-gone'));
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
