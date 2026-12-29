/**
 * PrintSilo: one frame for every window (fork-only).
 *
 * Title and close button on top, actions at the bottom, only the middle scrolls. The
 * upstream markup is moved into three parts, not replaced: ids, handlers and buttons stay
 * the same elements, so renderer.js and the managers keep working with them. Sizes and
 * spacing are in refined.css, "Window frame".
 */
(() => {
  'use strict';
  // These draw a frame of their own; CALM is the part of them that takes the first focus.
  const OWN_FRAME = '#dedup-dialog, #preview-dialog, #quickstart-guide, #about-dialog, #progress-dialog, #terms-of-service-dialog';
  const CALM = '#dedup-dialog .duplicate-groups, #about-dialog .about-content, #progress-dialog .progress-container';
  // One question, one field: the cursor starts in it. Everywhere else nothing is
  // highlighted until a key or a click asks for it.
  const FIELD_FIRST = ['new-designer-dialog', 'new-parent-dialog', 'new-tag-dialog', 'new-license-dialog',
    'searchable-list-dialog', 'send-logs-dialog', 'send-to-printer-dialog',
    'ai-prompt-edit-dialog', 'notes-modal-dialog', 'organize-folder-browser-dialog'];
  const FIELD = 'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="file"]), select, textarea:not([tabindex="-1"]), [contenteditable="true"]';
  // Long lists scroll by themselves, so the search field above them stays in view.
  const LIST = '#tag-manager-list, #filament-manager-list, #parts-stock-list, #metadata-editor-list, #collections-manager-list, #recently-removed-list, #jobs-manager-list, #find-similar-modal-list, #collections-picker-list, #thumbnails-grid, .searchable-list-container, #organize-folder-browser-list, #tag-preview-container';
  const TABS = '.printer-management-tabs, .stats-tabs, .metadata-tabs';
  // The answer to a button in the footer belongs next to it, not below the fold.
  const STATUS = '#ai-config-result, #send-logs-status, #log-print-status';
  // grid-keyboard.js listens on the whole page: without this, Delete, F, 1-5, Space and
  // Enter pressed in a window act on the model behind it.
  const GRID_KEYS = /^(Enter| |Delete|Backspace|Arrow(Up|Down|Left|Right)|[1-5fjk])$/i;

  const make = (tag, className) => {
    const el = document.createElement(tag);
    el.className = className;
    return el;
  };
  /** Opening a window focuses this instead of the first button, which would get a ring. */
  const quietStart = (el) => {
    el.tabIndex = -1;
    el.autofocus = true;
  };
  const says = (word) => (button) => button.textContent.trim() === word;

  // "Close", or a "Cancel" with nothing next to it, moves up and becomes the ×. A "Cancel"
  // beside an action stays, first in the row, and the × presses it.
  function closeButton(dialog, buttons) {
    const cancel = buttons.find(says('Cancel'));
    let close = buttons.find(says('Close')) || (buttons.length === 1 && cancel);
    if (!close) {
      if (cancel) cancel.classList.add('ps-dlg-cancel');
      close = make('button', '');
      close.type = 'button';
      close.addEventListener('click', () => (cancel ? cancel.click() : dialog.close()));
    }
    close.classList.add('ps-dlg-close');
    close.textContent = 'Close'; // for screen readers and tests; refined.css draws the ×
    close.title = 'Close';
    return close;
  }

  function frame(dialog) {
    const root = dialog.querySelector(':scope > form') || (dialog.children.length === 1 ? dialog.firstElementChild : dialog);
    const title = root.querySelector('h2, h3');
    if (!title || dialog.classList.contains('ps-dlg')) return;
    const parts = [...root.childNodes];
    const foot = [...root.children].filter((el) => el.matches('.dialog-buttons, .printer-dialog-footer')).pop();
    const tabs = root.querySelector(TABS);
    const status = root.querySelector(STATUS);

    const head = make('div', 'ps-dlg-head');
    const body = make('div', 'ps-dlg-body');
    const buttons = [...(foot || root).querySelectorAll(':scope > button')];
    title.textContent = title.textContent.replace(/^[^\p{L}\p{N}]+/u, ''); // 🧵 🖨️ 🔩
    head.append(title.closest('[class$="header-row"]') || title, closeButton(dialog, buttons));
    body.append(...parts.filter((node) => node !== foot && !head.contains(node)));
    root.append(...[head, tabs, body, status, foot].filter(Boolean));

    if (root !== dialog) root.classList.add('ps-dlg-root');
    if (foot) {
      foot.classList.add('ps-dlg-foot');
      foot.hidden = !foot.querySelector('button');
    }
    body.querySelectorAll('.form-group > label').forEach((label) => {
      if (!label.children.length) label.textContent = label.textContent.trim().replace(/:$/, '');
    });
    const list = body.querySelector(LIST);
    if (list) {
      list.classList.add('ps-dlg-list');
      for (let el = list.parentElement; el !== body; el = el.parentElement) el.classList.add('ps-dlg-fill');
    }

    if (!title.id) title.id = `${dialog.id}-title`;
    dialog.setAttribute('aria-labelledby', title.id);
    if (FIELD_FIRST.includes(dialog.id)) body.querySelectorAll(FIELD).forEach((el) => { el.autofocus = true; });
    else quietStart(body);
    dialog.addEventListener('toggle', () => { if (dialog.open) body.scrollTop = 0; });
    dialog.classList.add('ps-dlg');
  }

  const keepKeys = (dialog) => dialog.addEventListener('keydown', (e) => {
    if (GRID_KEYS.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) e.stopPropagation();
  });
  window.PrintSiloDialogs = { frame, keepKeys };

  function init() {
    document.querySelectorAll('dialog.modal').forEach((dialog) => {
      if (dialog.id !== 'preview-dialog') keepKeys(dialog); // 3D Preview has keys of its own
      if (!dialog.matches(OWN_FRAME)) frame(dialog);
    });
    document.querySelectorAll(CALM).forEach(quietStart);
    liftToasts();
  }

  /** Messages at the bottom right were dimmed by the backdrop of an open window. */
  function liftToasts() {
    const lift = (root) => {
      if (typeof root.showPopover !== 'function') return;
      root.popover = 'manual';
      const covered = document.querySelector('dialog:modal');
      if (covered && root.matches(':popover-open')) root.hidePopover();
      if (!root.matches(':popover-open')) root.showPopover();
    };
    new MutationObserver((changes) => changes.forEach((change) => change.addedNodes.forEach((node) => {
      if (node.id !== 'pv-toast-root') return;
      lift(node);
      new MutationObserver((c) => { if (c.some((x) => x.addedNodes.length)) lift(node); }).observe(node, { childList: true });
    }))).observe(document.body, { childList: true });
  }

  // Last in line: the other scripts add their rows to the windows first.
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
