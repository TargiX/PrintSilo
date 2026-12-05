/**
 * PrintSilo fork-only UI behaviour. Loaded after the upstream scripts with one line in
 * index.html, so upstream files stay as close to Printventory as possible.
 */
(function () {
  'use strict';

  // Live search: results follow the text as you type (query-builder.js treats the
  // draft as a temporary clause); Enter still commits it as a query pill.
  function wireLiveSearch() {
    const input = document.getElementById('search-filter-input');
    if (!input || input.dataset.liveSearch === '1') return;
    input.dataset.liveSearch = '1';
    let timer = null;
    let lastValue = input.value.trim();
    input.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const value = input.value.trim();
        if (value === lastValue) return;
        lastValue = value;
        if (typeof window.performCombinedSearch === 'function') {
          window.performCombinedSearch();
        }
      }, 220);
    });
    // Enter clears the field after committing a pill; keep lastValue in sync.
    input.addEventListener('keypress', (e) => {
      if (e.key === 'Enter') setTimeout(() => { lastValue = input.value.trim(); }, 0);
    });
  }

  // Sidebar labels read as names, not form prompts: no trailing colon, no
  // "Select " / "Filter by " prefixes ("Select Designer:" -> "Designer").
  function tidyLabels() {
    document.querySelectorAll('.sidebar .form-group > label').forEach((label) => {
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
    let folded = false;
    let frame = 0;
    sidebar.addEventListener('scroll', () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        // Hysteresis so the fold does not flicker around the threshold.
        const next = folded ? sidebar.scrollTop > 4 : sidebar.scrollTop > 24;
        if (next !== folded) { folded = next; sidebar.classList.toggle('ps-head-folded', folded); }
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
    toggle.title = 'Select several models to edit them together (or Cmd-click cards)';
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
    button.innerHTML = '<svg class="tool-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="5" height="16" rx="1.5"/><rect x="10" y="4" width="5" height="11" rx="1.5"/><rect x="17" y="4" width="4" height="7" rx="1.5"/></svg><span>Queue</span>';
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

  function init() {
    selectButton();
    queueTool();
    trimSort();
    wireLiveSearch();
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
