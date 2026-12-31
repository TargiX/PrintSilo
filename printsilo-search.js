/**
 * PrintSilo: one field for the search and the filters (fork-only).
 *
 * The filters that are on sit in the search field as pills. Typing offers tags, collections,
 * designers and the rest; picking one adds a pill, Enter searches for the text itself.
 * search.js and query-builder.js still hold the state and draw the pills: a pick only sets
 * the select of that filter in the sidebar, the same as choosing it there.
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

  // What can be picked: the selects under "More filters". `many`: its key in multiFilterChips.
  const KINDS = [
    { id: 'tag-filter', name: 'Tag', first: 6 },
    { id: 'collection-filter', name: 'Collection', first: 3 },
    { id: 'designer-select', name: 'Designer', many: 'designer', first: 3 },
    { id: 'parent-select', name: 'Parent model', many: 'parentModel' },
    { id: 'license-select', name: 'License', many: 'license' },
    { id: 'filament-filter', name: 'Filament' },
    { id: 'printed-select', name: 'Print status', only: ['unprinted', 'printed'] },
    { id: 'favorite-select', name: 'Favorite', only: ['favorited'] },
    { id: 'new-select', name: 'New' },
    { id: 'rating-select', name: 'Rating' },
    { id: 'filetype-select', name: 'File type' }
  ];
  // Filters that upstream applies without showing them anywhere.
  const number = (id) => ({ value: () => $(id)?.value, clear: () => { $(id).value = ''; $(id).dispatchEvent(new Event('change')); } });
  const SILENT = [
    { ...number('filter-size-gt'), text: (v) => `Over ${v >= 1e6 ? `${+(v / 1e6).toFixed(1)} MB` : `${Number(v).toLocaleString()} bytes`}` },
    { ...number('filter-date-within-days'), text: (v) => (v === '1' ? 'Added in the last day' : `Added in the last ${v} days`) },
    { ...number('filter-print-count-gt'), text: (v) => `Printed more than ${v}×` },
    { ...number('filter-rating-gte'), text: (v) => `Rating: ${v} or more` },
    { ...number('filter-last-printed-before'), text: (v) => `Last printed before ${new Date(`${v}T12:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}` },
    {
      value: () => $('collection-filter')?.value,
      text: () => `Collection: ${nameOf($('collection-filter').selectedOptions[0]).name}`,
      clear: () => window.CollectionsUI.clearCollectionFilter()
    },
    {
      value: () => window.dateAddedFilter,
      text: () => 'From the last scan',
      clear: () => { window.dateAddedFilter = null; window._lastDateAddedFilter = null; window.performCombinedSearch(); }
    }
  ];

  // The names beside the fields under "More filters": short enough for one line.
  const LABELS = {
    'sort-select': 'Sort by', 'collection-filter': 'Collection', 'tag-filter': 'Tag', 'designer-select': 'Designer',
    'printed-select': 'Print status', 'favorite-select': 'Favorite', 'rating-select': 'Rating', 'rating-min-select': 'Rating from',
    'new-select': 'New', 'filetype-select': 'File type', 'filament-filter': 'Filament', 'parent-select': 'Parent model', 'license-select': 'License',
    'filter-date-within-days': 'Added within', 'filter-print-count-gt': 'Printed over', 'filter-last-printed-before': 'Printed before'
  };

  /** "characters (10)" -> name and count. */
  function nameOf(option) {
    const [, name, count] = option.textContent.match(/^([^]*?)(?: \((\d+)\))?$/);
    return { name: name.trim(), count: count === undefined ? null : Number(count) };
  }

  /** The fields themselves: one name each, "Any" when nothing is chosen, units in the empty ones. */
  function filterFields() {
    const section = document.querySelector('.filter-section');
    for (const [id, name] of Object.entries(LABELS)) {
      const label = section.querySelector(`label[for="${id}"]`);
      if (label) { label.textContent = name; label.dataset.tidy = '1'; }
    }
    $('filter-date-within-days').placeholder = 'days';
    $('filter-print-count-gt').placeholder = 'times';
    const any = () => section.querySelectorAll('select:not(#sort-select, #folder-select)').forEach((select) => {
      const first = select.options[0];
      if (first && (first.value === '' || first.value === 'all') && first.textContent !== 'Any') first.textContent = 'Any';
    });
    any();
    new MutationObserver(any).observe(section, { childList: true, subtree: true }); // upstream fills them again
  }

  function init() {
    const panel = $('current-filter');
    const body = $('current-filter-body');
    const input = $('search-filter-input');
    const field = input?.closest('.search-models-field');
    if (!panel || !body || !field || field.querySelector('.ps-search')) return;

    filterFields();

    /* ---------- Layout ---------- */
    const line = input.closest('.input-with-icon');
    const box = make('div', 'ps-search');
    line.before(box);
    box.append(panel, line);
    const foot = make('div', 'ps-search-foot');
    const save = $('save-search-button');
    const clear = $('clear-all-filters-button');
    const logic = $('search-boolean-toolbar');
    save.textContent = 'Save';
    save.title = 'Save this search';
    clear.textContent = 'Clear';
    foot.append(logic, save, clear);
    logic.querySelector('.search-boolean-toolbar-label').textContent = 'Next one';
    const menu = make('div', 'ps-search-menu');
    menu.id = 'ps-search-menu';
    menu.setAttribute('role', 'listbox');
    menu.setAttribute('aria-label', 'Filters');
    menu.hidden = true;
    box.append(menu);
    box.after(foot);
    for (const [key, value] of Object.entries({ role: 'combobox', 'aria-expanded': 'false', 'aria-controls': menu.id, 'aria-autocomplete': 'list', spellcheck: 'false' })) input.setAttribute(key, value);

    const pills = () => [...body.querySelectorAll('.filter-pill')];
    const waiting = () => window.queryBuilderAwaitingSearchOperandSlot?.();
    const hint = () => {
      const day = $('filter-last-printed-before');
      day.toggleAttribute('data-empty', !day.value);
      const last = (window.searchBoolTokens || []).at(-1);
      input.placeholder = waiting() ? (last.t === 'not' ? 'Not this…' : 'Or this…') : pills().length ? 'Add a filter' : 'Search or filter';
    };

    /* ---------- What is on ---------- */
    const nothing = make('div', 'library-empty-state ps-empty ps-nothing');
    nothing.innerHTML = '<div><h2>Nothing found</h2><p>No models match your filters.</p><button type="button">Clear the search</button></div>';
    nothing.querySelector('button').addEventListener('click', () => clear.click());
    nothing.hidden = true;
    document.querySelector('.main-content main')?.append(nothing);

    // NOT belongs to the filter after it: one red pill, "NOT Designer: Anna". Its × takes
    // both away (removeSearchTokenAt does), a click on NOT keeps the filter and drops the NOT.
    const joinNots = () => {
      const isNot = (pill) => pill?.matches('.filter-pill-search-op') && window.searchBoolTokens?.[pill.dataset.tokenIndex]?.t === 'not';
      for (const not of pills().filter(isNot)) {
        not.classList.add('is-not');
        const next = not.nextElementSibling;
        // Two in a row, or a filter inverted by an old saved search, cancel out: left as they are.
        if (!next?.matches('.filter-pill-search-clause:not(.inverted)') || isNot(not.previousElementSibling)) continue;
        const word = make('span', 'pill-invert is-flip', 'NOT');
        word.setAttribute('role', 'button');
        word.title = 'Click to include it instead';
        const drop = not.querySelector('.filter-remove');
        word.addEventListener('click', () => drop.click());
        next.classList.add('inverted');
        next.prepend(word);
        not.remove();
      }
    };

    const draw = window.updateFilterIndicator;
    window.updateFilterIndicator = (count) => {
      draw(count);
      joinNots();
      body.querySelector('.filter-count, .no-results')?.remove(); // said by the brand row and by the grid
      const on = SILENT.filter((filter) => filter.value());
      if (on.length) {
        let row = body.querySelector('.filter-pills-container');
        if (!row) body.append(row = make('div', 'filter-pills-container'));
        for (const filter of on) {
          const pill = make('div', 'filter-pill', filter.text(filter.value()));
          const remove = make('span', 'filter-remove', '×');
          remove.addEventListener('click', filter.clear);
          pill.append(remove);
          row.append(pill);
        }
        panel.classList.add('visible');
        clear.hidden = false;
      }
      const together = body.querySelector('.filter-pill-tag-combine-hint');
      if (together?.textContent === '(all)') together.remove(); // side by side already says so
      const folder = body.querySelector('.filter-pill[data-filter-type="directory"]');
      if (folder) {
        folder.title = window.currentDirectoryFilter;
        folder.firstChild.nodeValue = `Folder: ${String(window.currentDirectoryFilter).split(/[/\\]/).filter(Boolean).pop() || '/'}`;
      }
      nothing.hidden = count > 0 || !window.libraryFiltersAreActive();
      hint();
    };
    // "Clear" left a collection and the number filters on, out of sight.
    const reset = window.clearAllLibraryFilters;
    window.clearAllLibraryFilters = () => {
      reset();
      document.querySelectorAll('#filter-stack input[id^="filter-"]').forEach((el) => { el.value = ''; });
      window._savedSearchNumeric = null;
      if (window.CollectionsUI?.getActiveCollectionId()) window.CollectionsUI.clearCollectionFilter();
    };

    /* ---------- Saving: the name is typed right here ---------- */
    const name = Object.assign(make('input', 'ps-search-name-field'), { type: 'text', placeholder: 'Name this search', spellcheck: false });
    name.setAttribute('aria-label', name.placeholder);
    const naming = (on) => {
      foot.classList.toggle('is-naming', on);
      save.title = on ? 'Save under this name' : 'Save this search';
      if (on) { name.value = ''; name.focus(); }
    };
    const store = async () => {
      if (!name.value.trim()) { naming(false); return; }
      try {
        await window.electron.saveSavedSearch({ name: name.value.trim(), state: window.SavedSearchesUI.currentState(), smart: true, pinned: false });
        await window.SavedSearchesUI.refresh();
        naming(false);
        window.showToast?.('Search saved', { type: 'success' });
      } catch (err) {
        window.showToast?.(err.message || 'Could not save', { type: 'error' });
        name.focus();
      }
    };
    save.before(name);
    save.addEventListener('pointerdown', (e) => e.preventDefault()); // the cursor stays in the name
    foot.addEventListener('click', (e) => {
      if (!save.contains(e.target)) return;
      e.stopPropagation(); // upstream opens a system window for the name
      if (foot.classList.contains('is-naming')) store(); else naming(true);
    }, true);
    name.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Enter') store(); else { naming(false); input.focus(); }
    });
    // The command palette saves through this one.
    if (window.SavedSearchesUI) {
      window.SavedSearchesUI.saveCurrent = () => {
        if (panel.classList.contains('visible')) naming(true);
        else window.showToast?.('Nothing to save yet: add a filter first', { type: 'info' });
      };
    }
    name.addEventListener('blur', () => { if (!name.value.trim() && document.hasFocus()) naming(false); });

    /* ---------- What can be added ---------- */
    let rows = [];
    let active = -1;

    function isOn(kind, value) {
      const chips = window.multiFilterChips || {};
      if (kind.id === 'tag-filter' && chips.tags?.includes(value)) return true;
      if (kind.id === 'filament-filter' && chips.filaments?.includes(value)) return true;
      if (kind.many && chips[kind.many]?.includes(value)) return true;
      if ($(kind.id).value === value) return true;
      const key = { 'tag-filter': 'tag', 'filament-filter': 'filament' }[kind.id] || kind.many;
      return Boolean(key) && (window.searchBoolTokens || []).some((t) => t.kind === key && (t.value === value || t.values?.includes(value)));
    }
    /** Names that start with the text come first, then words that do, then the rest. */
    function found(text) {
      const wanted = text.toLowerCase();
      const all = [];
      for (const kind of KINDS) {
        const select = $(kind.id);
        if (!select) continue;
        const options = [...select.options]
          .filter((o) => o.value && o.value !== 'all' && o.value !== '__none__' && !isOn(kind, o.value))
          .map((o) => ({ kind, value: o.value, ...nameOf(o) }));
        if (!wanted) {
          const some = kind.only ? options.filter((o) => kind.only.includes(o.value)) : options.filter((o) => o.count !== 0).sort((a, b) => b.count - a.count).slice(0, kind.first || 0);
          all.push(...some);
          continue;
        }
        for (const option of options) {
          const name = option.name.toLowerCase();
          const at = name.indexOf(wanted);
          if (at < 0) continue;
          option.rank = at === 0 ? 0 : /[\s\-_./(]/.test(name[at - 1]) ? 1 : 2;
          all.push(option);
        }
      }
      return wanted ? all.sort((a, b) => a.rank - b.rank || (b.count || 0) - (a.count || 0)).slice(0, 10) : all;
    }

    function mark(index) {
      active = index;
      [...menu.children].forEach((el, i) => el.setAttribute('aria-selected', String(i === index)));
      const el = menu.children[index];
      if (el) { input.setAttribute('aria-activedescendant', el.id); el.scrollIntoView({ block: 'nearest' }); }
      else input.removeAttribute('aria-activedescendant');
    }
    function show() {
      const text = input.value.trim();
      rows = found(text);
      if (text) rows.unshift({ text });
      menu.replaceChildren(...rows.map((row, i) => {
        const el = make('div', 'ps-search-option');
        el.id = `ps-search-option-${i}`;
        el.setAttribute('role', 'option');
        el.append(
          make('span', 'ps-search-name', row.text ? `Search for “${row.text}”` : row.name),
          make('span', 'ps-search-kind', row.text ? '↵' : row.count === null ? row.kind.name : `${row.kind.name} · ${row.count}`)
        );
        return el;
      }));
      menu.hidden = !rows.length;
      input.setAttribute('aria-expanded', String(!menu.hidden));
      menu.scrollTop = 0;
      const room = window.innerHeight - box.getBoundingClientRect().bottom - 18;
      menu.style.maxHeight = `${Math.max(150, Math.min(336, room))}px`;
      mark(text ? 0 : -1);
    }
    function hide() {
      menu.hidden = true;
      input.setAttribute('aria-expanded', 'false');
      mark(-1);
    }

    function pick(row) {
      if (row.text) {
        $('filter-search-button').click();
        input.focus();
        hide();
        return;
      }
      input.value = '';
      $('clear-filter-search-button').style.display = 'none';
      const { kind, value } = row;
      const select = $(kind.id);
      const chips = window.multiFilterChips?.[kind.many] || [];
      const before = kind.many ? (chips.length ? chips : [select.value].filter(Boolean)) : [];
      if (before.length && !waiting()) {
        // A second designer joins the first: a select holds only one.
        select.value = '';
        window.multiFilterChips[kind.many] = [...before, value];
        window.queryBuilderRenderMultiChips(kind.many);
        window.dateAddedFilter = null;
        window._lastDateAddedFilter = null;
        window.viewingEntireLibrary = false;
        window.resetFilterSelectionAndDetails?.();
        window.performCombinedSearch();
      } else {
        select.value = value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }
      show(); // stays open for the next one, without what was just added
    }

    input.addEventListener('input', show);
    input.addEventListener('blur', hide);
    input.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.length === 1 && !/[acvxz]/i.test(e.key)) hide(); // a shortcut of the app
      const open = !menu.hidden;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!open) { show(); return; }
        const step = e.key === 'ArrowDown' ? 1 : -1;
        mark((active + step + rows.length) % rows.length);
      } else if (e.key === 'Enter') {
        const row = open && rows[active];
        if (row && !row.text) { e.preventDefault(); pick(row); } else hide(); // search.js takes the text
      } else if (e.key === 'Escape' && open) {
        e.preventDefault(); // the first press closes the list, the second empties the field
        e.stopPropagation();
        hide();
      } else if (e.key === 'Backspace' && !input.value) {
        const last = pills().at(-1);
        if (last) { e.preventDefault(); last.querySelector('.filter-remove').click(); }
      }
    });
    // The whole box is the field: a press beside the text puts the cursor there.
    box.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button, .filter-remove, .is-flip')) return;
      const option = e.target.closest('.ps-search-option');
      if (e.target !== input) e.preventDefault(); // the cursor stays in the field
      if (option || e.target.closest('.ps-search-menu')) return;
      input.focus();
      show();
    });
    menu.addEventListener('click', (e) => {
      const option = e.target.closest('.ps-search-option');
      if (option) pick(rows[[...menu.children].indexOf(option)]);
    });
    menu.addEventListener('pointermove', (e) => {
      const option = e.target.closest('.ps-search-option');
      if (option && option.getAttribute('aria-selected') !== 'true') mark([...menu.children].indexOf(option));
    });
    hint();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
