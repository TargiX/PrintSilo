/**
 * PrintSilo fork-only UI behaviour. Loaded after the upstream scripts with one line in
 * index.html, so upstream files stay as close to Printventory as possible.
 */
(function () {
  'use strict';

  // Upstream search greys out the whole filter section and disables its controls while a
  // search runs. That suits a search started with Enter, not one that runs between
  // keystrokes: the section flickered and the field lost focus mid-word. Live searches
  // (and anything started while typing in the sidebar) leave the controls alone.
  let quietSearches = 0;
  function quietFilterControls() {
    const original = window.toggleFilterControls;
    if (typeof original !== 'function' || original.psQuiet) return;
    const quiet = function (enabled) {
      if (!enabled) {
        const active = document.activeElement;
        const typing = active && active.closest && active.closest('.sidebar') && active.matches('input, select, textarea');
        if (quietSearches > 0 || typing) return undefined;
      }
      return original.apply(this, arguments);
    };
    quiet.psQuiet = true;
    window.toggleFilterControls = quiet;
  }

  // Double-click a search pill to edit it: its text goes back into the search field and
  // the pill goes away; the draft in the field keeps the same results until Enter.
  function wireEditableSearchPills() {
    const box = document.getElementById('current-filter');
    if (!box || box.dataset.psPillEdit === '1') return;
    box.dataset.psPillEdit = '1';
    box.addEventListener('dblclick', (e) => {
      const pill = e.target.closest('.filter-pill-search-clause[data-filter-type="searchToken"]');
      if (!pill || e.target.closest('.filter-remove')) return;
      const index = Number(pill.dataset.tokenIndex);
      const token = Array.isArray(window.searchBoolTokens) ? window.searchBoolTokens[index] : null;
      const input = document.getElementById('search-filter-input');
      const remove = pill.querySelector('.filter-remove');
      if (!token || token.t !== 'clause' || !input || !remove) return;
      e.preventDefault();
      window.getSelection && window.getSelection().removeAllRanges();
      const draft = input.value.trim();
      input.value = draft ? `${draft} ${token.value}` : String(token.value);
      const clear = document.getElementById('clear-filter-search-button');
      if (clear) { clear.classList.remove('hidden'); clear.style.display = 'block'; }
      // Focus first: a search started while the field has focus leaves the controls enabled.
      input.focus();
      remove.click(); // removes the pill and searches once, with the text now in the field
      const end = input.value.length;
      input.setSelectionRange(end, end); // caret at the end, ready to edit
    });
  }

  // Live search: results follow the text as you type (query-builder.js treats the
  // draft as a temporary clause); Enter still commits it as a query pill.
  function wireLiveSearch() {
    const input = document.getElementById('search-filter-input');
    if (!input || input.dataset.liveSearch === '1') return;
    input.dataset.liveSearch = '1';
    // Search once typing pauses for a second, not between keystrokes; a single letter
    // matches half the library, so live search starts at two (clearing still searches).
    const LIVE_SEARCH_DELAY = 1000;
    const LIVE_SEARCH_MIN = 2;
    let timer = null;
    let lastValue = input.value.trim();
    // The clear button, "Show all" and Enter empty the field without an input event, and
    // the wall has changed since: typing the same word again must search again.
    input.addEventListener('beforeinput', () => { if (!input.value.trim()) lastValue = ''; });
    input.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const value = input.value.trim();
        if (value === lastValue) return;
        if (value.length > 0 && value.length < LIVE_SEARCH_MIN) return;
        lastValue = value;
        if (typeof window.performCombinedSearch === 'function') {
          quietSearches += 1;
          Promise.resolve()
            .then(() => window.performCombinedSearch())
            .catch(() => {})
            .finally(() => { quietSearches = Math.max(0, quietSearches - 1); });
        }
      }, LIVE_SEARCH_DELAY);
    });
    quietFilterControls();
    // Enter clears the field after committing a pill; keep lastValue in sync.
    input.addEventListener('keypress', (e) => {
      if (e.key !== 'Enter') return;
      clearTimeout(timer); // Enter searches now; drop the pending live search
      setTimeout(() => { lastValue = input.value.trim(); }, 0);
    });
  }

  // Sidebar labels read as names, not form prompts: no trailing colon, no
  // "Select " / "Filter by " prefixes ("Select Designer:" -> "Designer").
  function tidyLabels() {
    document.querySelectorAll('.sidebar .form-group > label, #multi-edit-panel .form-group > label').forEach((label) => {
      if (label.dataset.tidy === '1' || label.children.length) return;
      const text = label.textContent.trim()
        .replace(/:\s*$/, '')
        .replace(/^Select\s+/i, '')
        .replace(/^Filter by\s+/i, '');
      label.textContent = text.charAt(0).toUpperCase() + text.slice(1);
      label.dataset.tidy = '1';
    });
  }

  // Print status mixes lifecycle states and print history in one flat list;
  // group them so the overlapping-looking options explain themselves.
  function groupPrintStatusOptions() {
    const select = document.getElementById('printed-select');
    if (!select || select.dataset.grouped === '1') return;
    const groups = [
      ['Status', ['unprinted', 'want', 'queued', 'printing', 'printed', 'failed']],
      ['History', ['ever-printed', 'never-printed', 'not-printed']]
    ];
    const labels = {
      'ever-printed': 'Printed at least once',
      'never-printed': 'Never printed (no logs)',
      'not-printed': 'Anything but Printed'
    };
    const current = select.value;
    groups.forEach(([name, values]) => {
      const group = document.createElement('optgroup');
      group.label = name;
      values.forEach((value) => {
        const option = select.querySelector(`option[value="${value}"]`);
        if (!option) return;
        if (labels[value]) option.textContent = labels[value];
        group.appendChild(option);
      });
      if (group.children.length) select.appendChild(group);
    });
    select.value = current;
    select.dataset.grouped = '1';
  }

  // Model details read as a few named sections instead of one long mixed list.
  // Existing nodes are only moved (ids, classes and listeners stay as upstream made them).
  function organizeModelDetails() {
    const panel = document.getElementById('model-details');
    if (!panel || panel.dataset.sections === '1') return;
    const groupOf = (id) => document.getElementById(id)?.closest('.form-group') || null;
    const sections = [
      ['Organize', [groupOf('tag-select'), groupOf('filament-select'), groupOf('model-collections-list')]],
      ['Source', [groupOf('model-designer'), groupOf('model-parent'), groupOf('model-license'), groupOf('model-source')]],
      ['File', [groupOf('model-name'), groupOf('path-tree-container')]],
      ['Notes', [groupOf('model-notes')]],
      ['Printing', [groupOf('sliced-files-list'), panel.querySelector('.print-history-group')]]
    ];
    const anchor = document.getElementById('save-model-button');
    if (!anchor || anchor.parentElement !== panel) return;
    sections.forEach(([title, groups]) => {
      const present = groups.filter((g) => g && g.parentElement === panel);
      if (!present.length) return;
      const header = document.createElement('div');
      header.className = 'ps-details-section';
      header.textContent = title;
      // A header for a section whose fields are all mobile extras hides with them on phones.
      if (present.every((g) => g.classList.contains('mobile-detail-extra'))) header.classList.add('mobile-detail-extra');
      panel.insertBefore(header, anchor);
      present.forEach((g) => panel.insertBefore(g, anchor));
    });
    panel.dataset.sections = '1';
  }

  // The empty "Sliced versions" state repeated the right-click hint twice; keep one short line.
  function quietSlicedEmptyState() {
    const host = document.getElementById('sliced-files-list');
    if (!host || host.dataset.quiet === '1') return;
    host.dataset.quiet = '1';
    const apply = () => {
      const muted = host.querySelector(':scope > .feature-muted');
      if (muted && /Right-click/.test(muted.textContent)) muted.textContent = 'No G-code attached yet.';
    };
    new MutationObserver(apply).observe(host, { childList: true });
    apply();
  }

  // Group details: the container path was a read-only input cut off mid-path;
  // show it as a wrapping breadcrumb (the input stays for upstream code).
  function bundlePathBreadcrumb() {
    const input = document.getElementById('bundle-details-path');
    const title = document.getElementById('bundle-details-title');
    if (!input || !title || input.dataset.crumb === '1') return;
    input.dataset.crumb = '1';
    const crumb = document.createElement('div');
    crumb.className = 'ps-path-crumb';
    input.insertAdjacentElement('afterend', crumb);
    const render = () => {
      const value = String(input.value || '');
      crumb.textContent = '';
      crumb.title = value;
      value.split(/[\\/]+/).filter(Boolean).forEach((part, i) => {
        if (i) {
          const sep = document.createElement('span');
          sep.className = 'ps-path-sep';
          sep.textContent = ' / ';
          crumb.appendChild(sep);
        }
        crumb.appendChild(document.createTextNode(part));
      });
    };
    new MutationObserver(render).observe(title, { childList: true, characterData: true, subtree: true });
    render();
  }


  // Sidebar head: the tool tabs stay pinned while the sidebar scrolls; the brand row above
  // them folds away after the first few pixels and comes back at the top. Nodes are moved
  // (ids and listeners stay), into a wrapper that is a direct child of the scrolling sidebar
  // so position: sticky works.
  function stickySidebarHead() {
    const sidebar = document.querySelector('.sidebar');
    const chrome = sidebar && sidebar.querySelector(':scope > .sidebar-chrome');
    const brand = chrome && chrome.querySelector(':scope > .sidebar-brand');
    const tools = chrome && chrome.querySelector(':scope > .sidebar-tools');
    if (!brand || !tools || sidebar.querySelector(':scope > .ps-sidebar-head')) return;
    const head = document.createElement('div');
    head.className = 'ps-sidebar-head';
    const banner = document.getElementById('maintenance-banner');
    head.append(brand);
    if (banner && banner.parentElement === chrome) head.append(banner);
    head.append(tools);
    sidebar.insertBefore(head, chrome);
    // The head sticks with its top offset by the brand row's height, so the brand scrolls
    // away with the content and the tabs stay pinned. Nothing changes height while
    // scrolling (a collapsing brand row used to shift the scroll position near the top
    // and fold/unfold in a loop).
    const PIN_GAP = 12; // tabs rest this far below the sidebar's top edge
    let travel = 0;
    const syncBrandHeight = () => {
      // Distance from the head's top edge to the tabs, measured inside the head so it is
      // the same whether or not the head is currently stuck (offsetTop of a sticky
      // element is not). That is how far the head scrolls before the tabs pin.
      const next = Math.max(0, Math.round(tools.getBoundingClientRect().top - head.getBoundingClientRect().top) - PIN_GAP);
      if (next === travel) return;
      travel = next;
      head.style.setProperty('--ps-brand-h', `${travel}px`);
    };
    syncBrandHeight();
    // The brand row, fonts and the maintenance banner (also in the head) change the offset.
    if (typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver(syncBrandHeight);
      [head, brand].forEach((el) => observer.observe(el));
    }
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(syncBrandHeight);
    // The brand row fades as it scrolls under the edge (opacity only, no layout change).
    let frame = 0;
    sidebar.addEventListener('scroll', () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const t = travel ? Math.min(1, sidebar.scrollTop / travel) : 0;
        brand.style.opacity = String(1 - t);
      });
    }, { passive: true });
  }

  // Multi-Edit sat at the bottom of "More filters"; as "Select" it sits next to Scan folder
  // and Show all. Upstream keeps writing its own labels into the button; map them back.
  function selectButton() {
    const toggle = document.getElementById('edit-mode-toggle');
    const showAll = document.getElementById('view-library-button');
    if (!toggle || !showAll || toggle.dataset.moved === '1') return;
    toggle.dataset.moved = '1';
    const oldGroup = toggle.closest('.form-group');
    showAll.insertAdjacentElement('afterend', toggle);
    if (oldGroup && !oldGroup.children.length) oldGroup.hidden = true;
    toggle.title = 'Select several models to edit them together (or ' + (/Mac/.test(navigator.platform) ? 'Cmd' : 'Ctrl') + '-click cards)';
    const relabel = () => {
      const text = toggle.textContent;
      const want = /exit/i.test(text) ? 'Done' : /multi-edit/i.test(text) ? 'Select' : text;
      if (want !== text) toggle.textContent = want;
    };
    new MutationObserver(relabel).observe(toggle, { childList: true, characterData: true, subtree: true });
    relabel();
  }

  // Print Queue (the status board) was only reachable from the Tools menu; give it a tab.
  function queueTool() {
    const tools = document.querySelector('.sidebar-tools');
    if (!tools || document.getElementById('ps-queue-button')) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.id = 'ps-queue-button';
    button.className = 'icon-button';
    button.title = 'Print Queue';
    button.innerHTML = '<svg class="tool-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="4.5" width="14" height="16.5" rx="2"/><path d="M9 4.5V3h6v1.5"/><path d="M9 10h6M9 13.5h6M9 17h3.5"/></svg><span>Queue</span>';
    button.addEventListener('click', () => window.PrintQueueUI && window.PrintQueueUI.openBoard());
    tools.insertBefore(button, tools.firstChild);
  }

  // Sort By listed 24 options; keep one or two per field people actually sort by. Others are
  // hidden, not removed, so a saved or programmatic sort value still selects.
  const SORT_KEEP = new Set([
    'date-desc', 'date-asc', 'dateadded-desc', 'dateadded-asc', 'name-asc', 'name-desc',
    'size-desc', 'size-asc', 'designer-asc', 'printstatus-asc', 'lastprinted-desc', 'rating-desc'
  ]);
  function trimSort() {
    const select = document.getElementById('sort-select');
    if (!select || select.dataset.trimmed === '1') return;
    select.dataset.trimmed = '1';
    Array.from(select.options).forEach((option) => {
      if (!SORT_KEEP.has(option.value)) option.hidden = true;
    });
  }

  // Multi-edit fields save to every selected model the moment they change. Above this many
  // models, an overwrite of designer, license, parent or source asks first.
  const BULK_CONFIRM_AT = 50;
  const BULK_FIELDS = {
    designer: ['multi-designer', 'Designer'],
    license: ['multi-license', 'License'],
    parentModel: ['multi-parent', 'Parent model'],
    source: ['multi-source', 'Source']
  };
  function guardBulkEdits() {
    const original = window.autoSaveMultipleModels;
    if (typeof original !== 'function' || original.psGuarded) return;
    const guarded = async function (field, value, options) {
      const meta = BULK_FIELDS[field];
      const count = typeof selectedModels !== 'undefined' ? selectedModels.size : 0;
      if (meta && count > BULK_CONFIRM_AT) {
        const shown = value ? `"${value}"` : 'empty';
        if (!window.confirm(`Set ${meta[1]} to ${shown} on ${count} models?`)) {
          const field = document.getElementById(meta[0]);
          if (field) field.value = '';
          return false;
        }
      }
      return original.call(this, field, value, options);
    };
    guarded.psGuarded = true;
    window.autoSaveMultipleModels = guarded;
  }

  // Multi-edit head: the count with Done, then Select all and Clear, instead of three
  // stacked full-width buttons, plus one line saying edits save immediately.
  function compactMultiEditHead() {
    const panel = document.getElementById('multi-edit-panel');
    const count = panel && panel.querySelector(':scope > .selected-count');
    const done = document.getElementById('exit-multi-edit-button');
    const selectAll = document.getElementById('select-all-button');
    const clear = document.getElementById('clear-selection-button');
    if (!count || !done || !selectAll || !clear || panel.querySelector('.ps-multi-head')) return;
    const head = document.createElement('div');
    head.className = 'ps-multi-head';
    const actions = document.createElement('div');
    actions.className = 'ps-multi-actions';
    panel.insertBefore(head, done);
    head.append(count, done);
    actions.append(selectAll, clear);
    selectAll.textContent = 'Select all';
    clear.textContent = 'Clear';
    done.textContent = 'Done';
    const note = document.createElement('p');
    note.className = 'ps-multi-note';
    note.textContent = 'Changes save to all selected models at once.';
    const heading = panel.querySelector('h3 .mobile-details-heading');
    if (heading && /multi-edit/i.test(heading.textContent)) heading.textContent = 'Selection';
    head.after(note, actions);
    const wording = { 'multi-tag-remove-select': 'Remove a tag', 'multi-filament-remove-select': 'Remove a filament' };
    panel.querySelectorAll('label[for$="-remove-select"]').forEach((label) => { label.textContent = wording[label.htmlFor]; });
  }

  // "Maintenance: Workshop A1: Clean the plate (due 2026-12-28 12:28:54)" is a line for a
  // log. The job comes first, then the printer, the day and how many more there are; a press
  // opens the reminders. The number that stood on the logo said nothing once this was
  // dismissed, so it is not shown.
  function readableMaintenance() {
    const banner = document.getElementById('maintenance-banner');
    const badge = document.getElementById('maintenance-badge');
    if (!banner) return;
    const draw = (job, printer, due, count) => {
      const day = due && new Date(due.replace(' ', 'T'));
      const when = day && !Number.isNaN(day.getTime()) ? `due ${day.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}` : due && `due ${due}`;
      const open = Object.assign(document.createElement('button'), { type: 'button', className: 'ps-due', title: 'Open maintenance' });
      open.append(Object.assign(document.createElement('strong'), { textContent: job }), [printer, when, count > 1 && `${count - 1} more`].filter(Boolean).join(' · '));
      open.addEventListener('click', () => window.openPrinterManagement?.({ tab: 'maintenance' }));
      banner.firstElementChild.replaceWith(open);
      banner.lastElementChild.title = 'Hide until the next start';
    };
    new MutationObserver(() => {
      const text = banner.querySelector(':scope > span');
      const [, printer, job, due] = text?.textContent.match(/^Maintenance: ([^]*?): ([^]*?)(?: \(due ([^)]*)\))?$/) || [];
      if (printer) draw(job, printer, due, Number(badge?.textContent) || 1);
    }).observe(banner, { childList: true });
    // Upstream checks once, at the start: a job marked as done stayed here until the next one.
    document.getElementById('printer-management-dialog')?.addEventListener('close', async () => {
      if (banner.hidden || !banner.childElementCount) return;
      const now = await window.electron.getDueMaintenanceReminders?.().catch(() => null);
      if (!now) return;
      const all = [...now.due, ...now.printTriggers];
      if (all.length) draw(all[0].title, all[0].printer_nickname, all[0].due_date, all.length);
      else banner.hidden = true;
    });
  }

  // Print history: "🖨️ FDM Workshop A1 (A1)" reads as the printer's name.
  function plainPrintHistory() {
    const list = document.getElementById('print-history-list');
    if (!list) return;
    new MutationObserver(() => list.querySelectorAll('.print-history-printer:not(.ps-plain)').forEach((line) => {
      line.classList.add('ps-plain');
      line.querySelector('.print-history-printer-type')?.remove();
      line.textContent = line.textContent.replace(/^[^\p{L}\p{N}]+/u, '').trim();
    })).observe(list, { childList: true });
  }

  // Shift-click selects every card between the last clicked one and this one.
  function shiftRangeSelect() {
    const grid = document.querySelector('.file-grid');
    if (!grid || grid.dataset.psRange === '1') return;
    grid.dataset.psRange = '1';
    let anchor = null;
    grid.addEventListener('click', (e) => {
      const item = e.target.closest && e.target.closest('.file-item[data-filepath]:not(.parent-model-group)');
      if (!item || !grid.contains(item)) return;
      const path = item.getAttribute('data-filepath');
      if (!e.shiftKey || !anchor || anchor === path || typeof normalizePathForComparison !== 'function') {
        anchor = path;
        return;
      }
      const models = grid.currentModels || [];
      const a = normalizePathForComparison(anchor);
      const b = normalizePathForComparison(path);
      const from = models.findIndex((m) => normalizePathForComparison(m.filePath || '') === a);
      const to = models.findIndex((m) => normalizePathForComparison(m.filePath || '') === b);
      if (from < 0 || to < 0) { anchor = path; return; }
      e.preventDefault();
      e.stopImmediatePropagation();
      const paths = models.slice(Math.min(from, to), Math.max(from, to) + 1).map((m) => m.filePath).filter(Boolean);
      selectPaths(paths, anchor);
    }, true);
  }

  async function selectPaths(paths, seed) {
    if (!isMultiSelectMode && typeof enterMultiEditMode === 'function') await enterMultiEditMode(seed);
    paths.forEach((p) => addToSelectedModels(p));
    const wanted = new Set(paths.map((p) => normalizePathForComparison(p)));
    document.querySelectorAll('.file-grid .file-item[data-filepath]').forEach((el) => {
      if (wanted.has(normalizePathForComparison(el.getAttribute('data-filepath')))) el.classList.add('selected');
    });
    if (typeof showMultiEditPanel === 'function') await showMultiEditPanel();
    if (typeof updateSelectedCount === 'function') await updateSelectedCount();
  }

  // "7179 models in view · 7179 models total" says the same number twice; show the total
  // only when a filter narrows the view.
  function quietEqualCounts() {
    const view = document.getElementById('view-count');
    const total = document.getElementById('total-count');
    const stats = view && view.parentElement;
    if (!view || !total || !stats || stats.dataset.psCounts === '1') return;
    stats.dataset.psCounts = '1';
    const number = (el) => (el.textContent.match(/[\d,]+/) || [''])[0];
    const apply = () => stats.classList.toggle('ps-counts-same', number(view) !== '' && number(view) === number(total));
    const observer = new MutationObserver(apply);
    [view, total].forEach((el) => observer.observe(el, { childList: true, characterData: true, subtree: true }));
    apply();
  }

  /** Settings: the switch for anonymous usage counts (printsilo-analytics.js). */
  function analyticsSetting() {
    const dialog = document.getElementById('settings-dialog');
    const buttons = dialog && dialog.querySelector('.dialog-buttons');
    const invoke = window.electron && window.electron.invoke;
    if (!buttons || typeof invoke !== 'function' || document.getElementById('ps-usage-counts')) return;
    const group = document.createElement('div');
    group.className = 'form-group checkbox-container';
    group.style.cssText = 'align-items: flex-start; margin-top: 15px;';
    group.innerHTML = `
      <input type="checkbox" id="ps-usage-counts">
      <div>
        <label for="ps-usage-counts" style="font-weight: bold; margin-bottom: 4px; display: block;">Share anonymous usage counts</label>
        <div class="setting-description" style="margin-top: 0;">Sends a launch count, the app version and system version with a random ID, so we can see how many people use PrintSilo. Never file names, paths or anything from your library.</div>
      </div>`;
    buttons.parentNode.insertBefore(group, buttons);
    const box = group.querySelector('input');
    const load = async () => {
      try {
        const state = await window.electron.invoke('printsilo-analytics-get');
        box.checked = Boolean(state && state.enabled);
        box.disabled = Boolean(state && state.forcedOff);
      } catch (_) {
        group.hidden = true;
      }
    };
    load();
    const save = document.getElementById('save-settings');
    if (save) {
      save.addEventListener('click', () => {
        if (!box.disabled) window.electron.invoke('printsilo-analytics-set', box.checked).catch(() => {});
      });
    }
    dialog.addEventListener('close', load); // Cancel puts the switch back
  }

  function init() {
    guardBulkEdits();
    compactMultiEditHead();
    readableMaintenance();
    plainPrintHistory();
    shiftRangeSelect();
    quietEqualCounts();
    selectButton();
    queueTool();
    trimSort();
    wireLiveSearch();
    wireEditableSearchPills();
    analyticsSetting();
    tidyLabels();
    groupPrintStatusOptions();
    organizeModelDetails();
    quietSlicedEmptyState();
    bundlePathBreadcrumb();
    stickySidebarHead();
  }

  // MIT asks for no acceptance; the first-run "Terms of Service" modal only blocked the
  // first launch (Decline quit the app). Accept it the moment upstream opens it; CSS keeps
  // it from painting. Runs now, before upstream's DOMContentLoaded check opens it.
  (function skipLicenseGate() {
    const dialog = document.getElementById('terms-of-service-dialog');
    if (!dialog) return;
    new MutationObserver(() => {
      if (dialog.open) document.getElementById('accept-terms')?.click();
    }).observe(dialog, { attributes: true, attributeFilter: ['open'] });
  })();

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
  // search.js clones some filter controls during its own init; re-apply once it settles.
  window.addEventListener('load', () => setTimeout(init, 1500));
})();

/**
 * Quick 3D: a "3D" button on a card's thumbnail swaps the image for the live model, right
 * in the card. Drag to turn, scroll to zoom, right-drag to pan; Esc, x or another card
 * closes it. One WebGL renderer is shared and moved between cards, and it only draws
 * while a card is open. The full Preview window is one click away (the expand button).
 */
(function () {
  'use strict';
  if (typeof window.THREE === 'undefined') return;
  const THREE = window.THREE;
  const MESH_EXT = new Set(['stl', '3mf', 'obj', 'ply', 'step', 'stp', 'igs', 'iges', 'lys']);
  const ICON_3D = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 20 7.5v9L12 21l-8-4.5v-9L12 3Z"/><path d="M4 7.5 12 12l8-4.5M12 12v9"/></svg>';
  const ICON_EXPAND = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7"/></svg>';

  const ICON_CHAT = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M5 5h14a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 19 17h-7l-4.5 3.5V17H5a1.5 1.5 0 0 1-1.5-1.5v-9A1.5 1.5 0 0 1 5 5Z"/><path d="M8 10h8M8 13h5"/></svg>';

  // Copies the model file and opens ChatGPT (ask-chatgpt.js in the main process).
  async function askChatGPT(filePath) {
    if (!window.electron || typeof window.electron.invoke !== 'function') return;
    try {
      const result = await window.electron.invoke('printsilo-ask-chatgpt', filePath);
      const message = result && (result.ok ? result.message : result.error);
      if (message && typeof window.showToast === 'function') {
        window.showToast(message, { type: result.ok ? 'success' : 'error', duration: 6000 });
      }
    } catch (error) {
      console.error('[quick3d] Ask ChatGPT failed:', error);
    }
  }
  window.PrintSiloAskChatGPT = askChatGPT;

  let renderer = null;
  let scene = null;
  let camera = null;
  let controls = null;
  let model = null;
  let active = null; // { card, container, overlay, filePath, token }
  let frame = 0;
  let token = 0;

  const extOf = (filePath) => {
    const p = String(filePath || '');
    const name = p.includes('::') ? (p.split('::')[1] || '') : p;
    return name.split('.').pop().toLowerCase();
  };

  function ensureRenderer() {
    if (renderer) return;
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    if (THREE.sRGBEncoding) renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.domElement.className = 'ps-quick3d-canvas';
    scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xeef2ff, 0x24222c, 0.5));
    const key = new THREE.DirectionalLight(0xffffff, 0.75);
    key.position.set(1, -1.2, 1.6);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0xc8d6ff, 0.25);
    fill.position.set(-1.4, 1, 0.6);
    scene.add(fill);
    camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100000);
    camera.up.set(0, 0, 1); // print files are Z-up
    // Lights follow the camera so the side you look at is always lit.
    camera.add(key, fill);
    scene.add(camera);
  }

  function material() {
    return new THREE.MeshStandardMaterial({ color: 0x8f949f, metalness: 0.1, roughness: 0.6 });
  }

  function hasColors(object) {
    let colored = false;
    object.traverse((c) => {
      if (!c.isMesh) return;
      if (c.geometry && c.geometry.attributes && c.geometry.attributes.color) colored = true;
      const mats = Array.isArray(c.material) ? c.material : [c.material];
      // Filament colors from a 3MF project are real even when white; otherwise the
      // parser's #cccccc and loaders' white are defaults, not colors.
      if (mats.some((m) => m && (/^3mf-filament/.test(m.name || '') || m.map || m.vertexColors
        || (m.color && ![0xffffff, 0xcccccc].includes(m.color.getHex()))))) colored = true;
    });
    return colored;
  }

  async function loadObject(filePath, signal) {
    const ext = extOf(filePath);
    if (ext === 'stl') {
      const geometry = await window.loadPreviewStlGeometry(filePath, signal);
      return new THREE.Mesh(geometry, material());
    }
    if (ext === '3mf') {
      const id = `ps3d_${Date.now()}_${token}`;
      const cancel = () => window.electron.cancel3MFPreview?.(id);
      signal.addEventListener('abort', cancel, { once: true });
      try {
        const json = await window.readPreview3mf(filePath, id, signal);
        signal.throwIfAborted();
        if (!json) throw new Error('Could not read this 3MF');
        return window.createPreview3mfObject(json);
      } finally {
        signal.removeEventListener('abort', cancel);
      }
    }
    if (typeof window.loadModel !== 'function') throw new Error('3D loader is not available');
    const object = await window.loadModel(filePath, { signal, interactive: true });
    if (!object) throw new Error(`Could not read this ${ext.toUpperCase()}`);
    return object;
  }

  function disposeModel() {
    if (!model) return;
    scene.remove(model);
    model.traverse((c) => {
      if (c.geometry) c.geometry.dispose();
      const mats = Array.isArray(c.material) ? c.material : [c.material];
      mats.forEach((m) => m && m.dispose && m.dispose());
    });
    model = null;
  }

  function frameModel(object) {
    object.traverse((c) => {
      if (!c.isMesh) return;
      if (c.geometry && !c.geometry.attributes.normal) c.geometry.computeVertexNormals();
      const mats = Array.isArray(c.material) ? c.material : [c.material];
      mats.forEach((m) => { if (m) m.side = THREE.DoubleSide; });
    });
    if (!hasColors(object)) object.traverse((c) => { if (c.isMesh) c.material = material(); });
    const box = new THREE.Box3().setFromObject(object);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    object.position.sub(center);
    const radius = Math.max(size.length() / 2, 0.001);
    const distance = radius / Math.sin((camera.fov * Math.PI) / 360) * 1.05;
    camera.near = distance / 100;
    camera.far = distance * 100;
    // Same three-quarter view as the thumbnails: front-right, a little from above.
    camera.position.set(distance * 0.55, -distance * 0.7, distance * 0.45);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
  }

  function resize() {
    if (!active) return;
    const rect = active.container.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    requestDraw();
  }

  function requestDraw() {
    if (active && model && !frame) frame = requestAnimationFrame(loop);
  }

  function loop() {
    frame = 0;
    if (!active) return;
    // The grid re-renders cards on filter, sort and scroll; stop when ours is gone.
    if (!active.container.isConnected) { close(); return; }
    controls && controls.update();
    renderer.render(scene, camera);
    if (controls?.autoRotate) requestDraw();
  }

  function close() {
    if (!active) return;
    token += 1;
    active.controller.abort();
    active.observer.disconnect();
    cancelAnimationFrame(frame);
    frame = 0;
    if (controls) {
      controls.removeEventListener('change', requestDraw);
      controls.dispose();
      controls = null;
    }
    disposeModel();
    renderer.renderLists.dispose();
    active.overlay.remove();
    active.container.classList.remove('ps-quick3d-on');
    active = null;
  }

  async function open(card, container, filePath) {
    close();
    ensureRenderer();
    const myToken = ++token;
    const overlay = document.createElement('div');
    overlay.className = 'ps-quick3d';
    overlay.innerHTML =
      '<div class="ps-quick3d-status">Loading 3D…</div>' +
      '<div class="ps-quick3d-actions">' +
      `<button type="button" class="ps-quick3d-btn" data-act="chatgpt" title="Ask ChatGPT about this model">${ICON_CHAT}</button>` +
      `<button type="button" class="ps-quick3d-btn" data-act="full" title="Open in Preview">${ICON_EXPAND}</button>` +
      '<button type="button" class="ps-quick3d-btn" data-act="close" title="Close 3D (Esc)" aria-label="Close 3D">×</button>' +
      '</div>';
    // The card selects or opens details on click; keep the viewer's own input to itself.
    ['click', 'dblclick', 'mousedown', 'pointerdown', 'contextmenu', 'touchstart'].forEach((type) => {
      overlay.addEventListener(type, (e) => {
        e.stopPropagation();
        if (type === 'contextmenu') e.preventDefault();
      });
    });
    overlay.addEventListener('click', (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (act === 'close') close();
      if (act === 'full') { close(); window.openPreview && window.openPreview(filePath); }
      if (act === 'chatgpt') askChatGPT(filePath);
    });
    overlay.prepend(renderer.domElement);
    container.appendChild(overlay);
    container.classList.add('ps-quick3d-on');
    const controller = new AbortController();
    // Virtualization can recycle the card while its camera is at rest.
    const observer = new MutationObserver(() => {
      if (active?.overlay === overlay && (!overlay.isConnected || filePathOf(card) !== filePath)) close();
    });
    observer.observe(card.closest('.file-grid') || card, {
      childList: true, subtree: true, attributes: true, attributeFilter: ['data-filepath']
    });
    active = { card, container, overlay, filePath, controller, observer };
    resize();
    renderer.clear();

    try {
      const object = await loadObject(filePath, controller.signal);
      if (myToken !== token) return;
      model = object;
      scene.add(model);
      frameModel(model);
      controls = new THREE.OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.dampingFactor = 0.08;
      controls.screenSpacePanning = true;
      controls.autoRotate = true;
      controls.autoRotateSpeed = 1.6;
      controls.addEventListener('change', requestDraw);
      // A slow turn shows it is live; the first touch hands control to the mouse.
      const stopRotation = () => { if (controls) controls.autoRotate = false; };
      renderer.domElement.addEventListener('pointerdown', stopRotation, { once: true, signal: controller.signal });
      renderer.domElement.addEventListener('wheel', stopRotation, { once: true, passive: true, signal: controller.signal });
      overlay.querySelector('.ps-quick3d-status').remove();
      overlay.classList.add('is-ready');
      requestDraw();
    } catch (error) {
      if (myToken !== token) return;
      const status = overlay.querySelector('.ps-quick3d-status');
      if (status) status.textContent = (error && error.message) || 'Could not load 3D';
      overlay.classList.add('is-error');
    }
  }

  function filePathOf(card) {
    return card.getAttribute('data-filepath')
      || card.querySelector('[data-filepath]')?.getAttribute('data-filepath')
      || '';
  }

  // Add the button the first time the pointer reaches a card: the grid creates and
  // recycles cards often, so this stays cheap and needs no hook into upstream rendering.
  // The virtual grid reuses card nodes for other models, so remember which path the
  // button was made for. Multi-image cards (3MF plates) wrap the thumbnail in
  // .thumbnail-wrapper with prev/next strips; mount on the wrapper to cover those too.
  function addButton(card) {
    const filePath = filePathOf(card);
    if (card.dataset.ps3d === filePath) return;
    card.dataset.ps3d = filePath;
    card.querySelectorAll('.ps-quick3d-open').forEach((b) => b.remove());
    const container = card.querySelector(':scope > .thumbnail-wrapper')
      || card.querySelector(':scope > .thumbnail-container');
    if (!container || !MESH_EXT.has(extOf(filePath))) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'ps-quick3d-open';
    button.title = 'Turn it in 3D';
    button.innerHTML = `${ICON_3D}<span>3D</span>`;
    ['mousedown', 'pointerdown', 'dblclick'].forEach((type) => button.addEventListener(type, (e) => e.stopPropagation()));
    button.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      open(card, container, filePathOf(card) || filePath);
    });
    container.appendChild(button);
  }

  document.addEventListener('pointerover', (e) => {
    const card = e.target.closest && e.target.closest('.file-grid .file-item');
    if (card) addButton(card);
  }, { passive: true });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && active) { e.stopPropagation(); close(); }
  }, true);
  window.addEventListener('resize', resize);
  window.PrintSiloQuick3D = { open, close };
})();

/**
 * Slicer split button on Preview wall tiles, next to Preview:
 * [ Bambu Studio | v ]. The left half opens the model in the default slicer, the
 * chevron lists every configured slicer; the one picked becomes the default.
 * Before this, opening a model meant right-click > Open in Slicer > pick one.
 */
(() => {
  const STORE = 'printsilo.defaultSlicer';
  const ICON_CHEVRON = '<svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const ICON_PRINTER = '<svg class="ps-slicer-icon" viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path fill="currentColor" d="M4 1.5h8V5H4zM2.5 6h11A1.5 1.5 0 0 1 15 7.5V12h-2.5v2.5h-9V12H1V7.5A1.5 1.5 0 0 1 2.5 6zM5 10.5V13h6v-2.5z"/></svg>';
  const ICON_CHECK = '<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M2.5 6.2 5 8.6l4.5-5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  let slicers = null;
  let pending = null;
  let menu = null;

  function readStore() {
    try { return localStorage.getItem(STORE); } catch (_) { return null; }
  }
  function writeStore(value) {
    try { localStorage.setItem(STORE, value); } catch (_) { /* private mode */ }
  }

  async function loadSlicers(force) {
    if (slicers && !force) return slicers;
    if (pending) return pending;
    pending = (async () => {
      let list = [];
      try {
        if (typeof window.electron?.getSlicers === 'function') list = await window.electron.getSlicers();
      } catch (_) { list = []; }
      if (Array.isArray(list) && list.length === 1 && Array.isArray(list[0])) list = list[0];
      slicers = (Array.isArray(list) ? list : []).filter((s) => s && s.name && s.path);
      await Promise.all(slicers.map(loadIcon));
      pending = null;
      return slicers;
    })();
    return pending;
  }

  // The slicer's own icon, as the system shows it; the printer glyph where there is none.
  const icons = new Map(); // path -> data URL or null
  async function loadIcon({ path }) {
    if (!icons.has(path)) icons.set(path, await window.electron.invoke?.('printsilo-slicer-icon', path).catch(() => null));
  }
  const iconHtml = ({ path }) => (icons.get(path) ? `<img class="ps-slicer-icon is-own" src="${icons.get(path)}" alt="" draggable="false">` : ICON_PRINTER);

  function defaultSlicer(list) {
    const saved = readStore();
    return list.find((s) => String(s.id) === saved) || list[0] || null;
  }

  async function send(slicer, filePath) {
    const filePaths = [filePath];
    try {
      if (window._electronBridgeReady && window.PrintventorySlicerProtocol) {
        window.PrintventorySlicerProtocol.launchFromCommand({ slicerName: slicer.name, slicerPath: slicer.path, filePaths });
        return;
      }
      if (!window.electron?.openFileInSlicer) throw new Error('Open in slicer is not available in this mode.');
      await window.electron.openFileInSlicer({ filePaths, slicerId: slicer.id, slicerName: slicer.name });
    } catch (error) {
      alert(`Could not open in ${slicer.name}:\n${(error && error.message) || error}`);
    }
  }

  function closeMenu() {
    if (!menu) return;
    menu.remove();
    menu = null;
    document.querySelectorAll('.ps-slicer-split.is-open').forEach((el) => el.classList.remove('is-open'));
  }

  function refreshLabels() {
    const current = slicers && defaultSlicer(slicers);
    document.querySelectorAll('.ps-slicer-split').forEach((split) => {
      split.hidden = !current;
      const main = split.querySelector('.ps-slicer-main');
      if (current && main) {
        // "Bambu Studio" reads as "Bambu" on a tile; one-word names stay whole.
        main.innerHTML = iconHtml(current) + '<span class="ps-slicer-label"></span>';
        main.lastChild.textContent = current.name.split(/\s+/)[0] || current.name;
        main.title = `Open in ${current.name}`;
      }
    });
  }

  async function openMenu(split, filePath) {
    if (menu && split.classList.contains('is-open')) { closeMenu(); return; }
    closeMenu();
    const list = await loadSlicers(true);
    refreshLabels();
    const current = defaultSlicer(list);
    menu = document.createElement('div');
    menu.className = 'ps-slicer-menu';
    menu.setAttribute('role', 'menu');
    list.forEach((slicer) => {
      const item = document.createElement('button');
      item.type = 'button';
      item.setAttribute('role', 'menuitem');
      item.className = 'ps-slicer-menu-item';
      item.title = slicer.path;
      item.innerHTML = `<span class="ps-slicer-check">${slicer === current ? ICON_CHECK : ''}</span>${iconHtml(slicer)}<span></span>`;
      item.lastChild.textContent = slicer.name;
      item.addEventListener('click', (e) => {
        e.stopPropagation();
        writeStore(String(slicer.id));
        closeMenu();
        refreshLabels();
        send(slicer, filePath);
      });
      menu.appendChild(item);
    });
    const sep = document.createElement('div');
    sep.className = 'ps-slicer-menu-sep';
    menu.appendChild(sep);
    const settings = document.createElement('button');
    settings.type = 'button';
    settings.setAttribute('role', 'menuitem');
    settings.className = 'ps-slicer-menu-item is-quiet';
    settings.innerHTML = '<span class="ps-slicer-check"></span><span>Slicer settings…</span>';
    settings.addEventListener('click', (e) => {
      e.stopPropagation();
      closeMenu();
      if (typeof window.openSlicerSettings === 'function') window.openSlicerSettings();
      else window.electron?.send?.('open-slicer-settings');
    });
    menu.appendChild(settings);
    document.body.appendChild(menu);
    split.classList.add('is-open');
    const r = split.getBoundingClientRect();
    const w = menu.offsetWidth;
    const h = menu.offsetHeight;
    const left = Math.min(Math.max(8, r.right - w), window.innerWidth - w - 8);
    const below = r.bottom + 6;
    menu.style.left = `${left}px`;
    menu.style.top = `${below + h > window.innerHeight - 8 ? Math.max(8, r.top - h - 6) : below}px`;
  }

  function attach(card) {
    const actions = card.querySelector('.preview-tile-actions');
    if (!actions || !actions.querySelector('.preview-tile-open-btn')) return;
    const filePath = card.getAttribute('data-filepath') || card.querySelector('[data-filepath]')?.getAttribute('data-filepath') || '';
    if (card.dataset.psSlicer === filePath && actions.querySelector('.ps-slicer-split')) return;
    card.dataset.psSlicer = filePath;
    actions.querySelectorAll('.ps-slicer-split').forEach((el) => el.remove());
    if (!filePath || filePath.startsWith('url::') || card.classList.contains('parent-model-group')) return;
    const split = document.createElement('div');
    split.className = 'ps-slicer-split';
    split.hidden = true;
    split.innerHTML = '<button type="button" class="ps-slicer-main"></button><button type="button" class="ps-slicer-more" aria-label="Choose slicer" aria-haspopup="menu" title="Choose slicer">' + ICON_CHEVRON + '</button>';
    split.querySelectorAll('button').forEach((b) => ['mousedown', 'pointerdown', 'dblclick'].forEach((type) => b.addEventListener(type, (e) => e.stopPropagation())));
    split.querySelector('.ps-slicer-main').addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      closeMenu();
      const slicer = defaultSlicer(await loadSlicers());
      if (slicer) send(slicer, filePath);
    });
    split.querySelector('.ps-slicer-more').addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openMenu(split, filePath);
    });
    actions.appendChild(split);
    if (slicers) refreshLabels();
    else loadSlicers().then(refreshLabels);
  }

  document.addEventListener('pointerover', (e) => {
    const card = e.target.closest && e.target.closest('.file-grid.preview-wall .file-item');
    if (card) attach(card);
  }, { passive: true });
  document.addEventListener('click', (e) => {
    if (menu && !e.target.closest('.ps-slicer-menu') && !e.target.closest('.ps-slicer-split.is-open .ps-slicer-more')) closeMenu();
  }, true);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && menu) { e.stopPropagation(); closeMenu(); }
  }, true);
  window.addEventListener('scroll', closeMenu, true);
  window.addEventListener('resize', closeMenu);
  // Slicers added or removed in Settings show up the next time the window gets focus.
  window.addEventListener('focus', () => { slicers = null; });
  // The same icons in the 3D view: "Send to Slicer" lists the names only.
  const previewMenu = document.getElementById('preview-slicer-menu');
  if (previewMenu) {
    new MutationObserver(async () => {
      const list = await loadSlicers();
      for (const item of previewMenu.querySelectorAll('.preview-slicer-menu-item:not(:has(.ps-slicer-icon))')) {
        const slicer = list.find((one) => one.path === item.title);
        if (slicer) item.insertAdjacentHTML('afterbegin', iconHtml(slicer));
      }
    }).observe(previewMenu, { childList: true });
  }
  window.PrintSiloSlicer = { loadSlicers, closeMenu };
})();
