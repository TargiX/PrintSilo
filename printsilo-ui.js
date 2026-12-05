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

  function init() {
    wireLiveSearch();
    tidyLabels();
    groupPrintStatusOptions();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
  // search.js clones some filter controls during its own init; re-apply once it settles.
  window.addEventListener('load', () => setTimeout(init, 1500));
})();
