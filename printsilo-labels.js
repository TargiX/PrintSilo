/**
 * PrintSilo: tags, collections, designers, parent models and licenses share one list (fork-only).
 *
 * Search and Add on top, then a row for every name: press it to see its models, rename it in
 * place, delete it at the end of the row. renderer.js and collections-ui.js still open the
 * windows and write their own rows; those are replaced here as soon as they appear.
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
  const toast = (text, type) => window.showToast && window.showToast(text, { type });
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();
  const models = (n) => (n ? `${n.toLocaleString()} model${n === 1 ? '' : 's'}` : 'No models');
  const reason = (err) => String(err.message || err).replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '');
  const confirm = async (title, text, yes) => (await window.electron.showMessage(title, text, [yes, 'Cancel'])) === yes;

  /* ---------- A name being typed in its row ---------- */
  /**
   * `save` answers false when the question it asked was declined. Both callbacks are told
   * whether the cursor has already moved elsewhere, so that nobody pulls it back.
   */
  function nameField({ value = '', placeholder, action, id, save, close }) {
    const row = make('div', 'ps-label is-edited');
    const input = Object.assign(make('input', 'ps-label-input'), { type: 'text', value, placeholder, spellcheck: false });
    if (id) input.id = id;
    input.setAttribute('aria-label', placeholder);
    const ok = button(action, 'ps-edit');
    row.append(input, ok);
    let busy = false;
    let done = false;
    const leave = (gone) => {
      if (done) return;
      done = true;
      close(gone);
    };
    const commit = async (gone) => {
      const name = input.value.trim();
      if (busy || done) return;
      if (!name || name === value) { leave(gone); return; }
      busy = true;
      try {
        if (await save(name, gone) !== false) { done = true; return; }
      } catch (err) {
        toast(reason(err), 'error');
      } finally {
        busy = false;
      }
      if (gone) leave(true);
      else input.focus();
    };
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== 'Escape') return;
      e.preventDefault(); // Escape would close the window as well
      e.stopPropagation();
      if (e.key === 'Enter') commit(false);
      else if (!busy) leave(false);
    });
    ok.addEventListener('pointerdown', (e) => e.preventDefault()); // the cursor stays in the field
    ok.addEventListener('click', () => commit(false));
    // Leaving the field saves a new name of something that exists, but never adds anything.
    // Switching to another application is not leaving.
    input.addEventListener('blur', () => {
      if (!document.hasFocus() || !input.isConnected) return;
      if (value) commit(true);
      else if (!input.value.trim()) leave(true);
    });
    return { row, start: () => { input.focus(); input.select(); } };
  }

  /* ---------- The list ---------- */
  /**
   * @param load    everything there is: [{ name, count, … }]
   * @param here    (item) belongs to the open tab
   * @param text    wording: search, empty, and for lists that can be added to: add, field
   * @param create  (name), rename (item, name), remove (item): change the library
   * @param show    (item) puts the filter on; the window is closed by then
   */
  function labels({ dialog, list, search, add, load, here = () => true, text, create, rename, remove, show, onCount }) {
    let items = null;
    let editing = null; // the row where a name is being typed; the list waits for it
    const say = (key) => (typeof text === 'function' ? text() : text)[key];
    const query = () => $(search).value.trim();
    const named = (name, but) => items.find((item) => item !== but && here(item) && same(item.name, name));

    const focusOn = (name, part) => {
      const row = [...list.children].find((el) => el.dataset.name === name);
      if (!row) return;
      row.scrollIntoView({ block: 'nearest' });
      row.querySelector(part).focus({ preventScroll: true });
    };

    function edit(item, row) {
      stop();
      const field = nameField({
        value: item.name, placeholder: 'Name', action: 'Save',
        save: async (name, gone) => {
          const saved = await rename(item, name, named(name, items.find((other) => other.name === item.name && here(other))));
          if (saved === false) return false;
          editing = null;
          await refresh();
          if (!gone) focusOn(saved, '.ps-edit');
          return true;
        },
        close: (gone) => { stop(); if (!gone) focusOn(item.name, '.ps-edit'); }
      });
      row.replaceWith(field.row);
      editing = field.row;
      field.start();
    }
    function addNew() {
      stop();
      const typed = query();
      const missing = typed && !list.querySelector('.ps-label');
      const field = nameField({
        placeholder: say('field'), action: 'Add', id: say('id'),
        save: async (name) => {
          const twin = named(name);
          if (twin) throw new Error(`“${twin.name}” is already in the list`);
          await create(name);
          editing = null;
          $(search).value = '';
          await refresh();
          focusOn(name, '.ps-edit');
          return true;
        },
        close: (gone) => { stop(); if (!gone) add.focus(); }
      });
      if (missing) field.row.querySelector('input').value = typed;
      list.querySelector('.ps-none')?.remove();
      list.prepend(field.row);
      list.scrollTop = 0;
      editing = field.row;
      field.start();
    }
    function stop() {
      editing = null;
      paint();
    }
    async function erase(item, row) {
      const next = (row.nextElementSibling || row.previousElementSibling)?.dataset.name;
      try {
        if (await remove(item) === false) return;
      } catch (err) {
        toast(reason(err), 'error');
        return;
      }
      toast(`Deleted “${item.name}”`, 'success');
      await refresh();
      if (next) focusOn(next, '.ps-trash');
    }

    function rowFor(item) {
      const row = make('div', 'ps-label');
      row.dataset.name = item.name;
      row.dataset.item = JSON.stringify(item);
      const open = button('', 'ps-label-open');
      open.append(make('span', 'ps-label-name', item.name), make('span', 'ps-label-count', models(item.count)));
      open.disabled = !item.count;
      open.title = item.count ? 'Show these models' : '';
      open.addEventListener('click', () => { dialog.close(); show(item); });
      const change = button('Rename', 'ps-edit');
      change.setAttribute('aria-label', `Rename ${item.name}`);
      change.addEventListener('click', () => edit(item, row));
      const drop = button('', 'ps-trash');
      drop.innerHTML = TRASH;
      drop.title = 'Delete';
      drop.setAttribute('aria-label', `Delete ${item.name}`);
      drop.addEventListener('click', () => erase(item, row));
      row.append(open, change, drop);
      return row;
    }
    function paint() {
      if (!items || editing) return;
      const wanted = query().toLowerCase();
      const found = items.filter((item) => here(item) && item.name.toLowerCase().includes(wanted));
      const top = list.scrollTop;
      // Rows that did not change are not touched: a press that began on one still counts.
      const old = new Map([...list.children].map((el) => [el.dataset.item, el]));
      const rows = found.length
        ? found.map((item) => old.get(JSON.stringify(item)) || rowFor(item))
        : [make('div', 'ps-none', wanted ? `Nothing here is called “${query()}”.` : say('empty'))];
      const keep = new Set(rows);
      [...list.childNodes].forEach((el) => { if (!keep.has(el)) el.remove(); });
      let at = list.firstChild;
      for (const row of rows) {
        if (row === at) at = at.nextSibling;
        else list.insertBefore(row, at);
      }
      list.scrollTop = top;
    }
    async function refresh() {
      items = (await load()).sort((a, b) => a.name.localeCompare(b.name));
      if (onCount) onCount(items);
      paint();
    }

    // What upstream wrote: ours in its place now, from memory, then with fresh numbers.
    const foreign = () => !list.children.length || [...list.children].some((el) => !el.matches('.ps-label, .ps-none'));
    new MutationObserver(() => {
      if (!foreign()) return;
      if (editing && !editing.isConnected) editing = null;
      if (items) paint();
      if (dialog.open) refresh().catch((err) => toast(reason(err), 'error'));
    }).observe(list, { childList: true });
    dialog.addEventListener('toggle', () => {
      if (!dialog.open) { editing = null; return; }
      $(search).value = '';
      refresh().catch((err) => toast(reason(err), 'error'));
    });

    // Upstream listens on these elements and draws its rows again: it does not hear them.
    const take = (type, handler) => dialog.addEventListener(type, (e) => { if (handler(e)) e.stopPropagation(); }, true);
    take('input', (e) => {
      if (e.target.id !== search) return false;
      editing = null;
      paint();
      return true;
    });
    take('click', (e) => {
      if (add && add.contains(e.target)) { addNew(); return true; }
      if (!e.target.closest(`.input-with-icon:has(#${search}) .icon-button`)) return false;
      $(search).value = '';
      editing = null;
      paint();
      $(search).focus();
      return true;
    });
    dialog.querySelector('form').addEventListener('submit', (e) => e.preventDefault()); // Enter in the search
  }

  /** The body of the window becomes: search and Add, an optional line, the list. */
  function layout({ dialog, title, search, hint, clear, add, addText, note, list }) {
    const body = dialog.querySelector('.ps-dlg-body');
    const head = dialog.querySelector('.ps-dlg-head h3');
    const count = make('span', 'ps-title-count');
    head.textContent = title;
    head.after(count);
    const box = $(search).closest('.input-with-icon');
    $(search).placeholder = hint;
    if (!clear) box.append(Object.assign(button('×', 'icon-button'), { title: 'Clear search' }));
    const tools = make('div', 'ps-tools');
    tools.append(box);
    if (add) {
      add.className = 'ps-primary';
      add.textContent = addText;
      add.title = '';
      tools.append(add);
    }
    body.replaceChildren(...[tools, note, list].filter(Boolean));
    dialog.classList.add('ps-labels');
    return count;
  }

  /* ---------- After a change: the selects in the sidebar and in the model's panel ---------- */
  /** Filling a select again loses its choice; a renamed one follows the new name. */
  async function refill(id, fill, from, to) {
    const select = $(id);
    if (!select) return;
    const was = select.value;
    await fill();
    const now = from !== undefined && was === from ? to || '' : was;
    if ([...select.options].some((option) => option.value === now)) select.value = now;
  }
  function renameChip(kind, from, to) {
    const chips = window.multiFilterChips?.[kind];
    if (!chips?.includes(from)) return;
    window.multiFilterChips[kind] = [...new Set(chips.map((name) => (name === from ? to : name)).filter(Boolean))];
    window.queryBuilderRenderMultiChips?.(kind);
  }
  /** Same as a press on that name on a model's card: one more filter. */
  async function filterBy(id, name) {
    $(id).value = name;
    await window.performCombinedSearch?.();
  }

  /* ---------- Tags ---------- */
  function tags() {
    const dialog = $('tag-manager-dialog');
    const list = $('tag-manager-list');
    const add = $('add-tag-manager-button');
    const count = layout({ dialog, title: 'Tags', search: 'tag-manager-search', hint: 'Search tags', clear: true, add, addText: 'Add tag', list });
    const changed = async (from, to) => {
      renameChip('tags', from, to);
      await refill('tag-filter', window.populateTagFilter, from, to);
    };
    // The cards and the panel are drawn again by upstream when this window closes.
    labels({
      dialog, list, add, search: 'tag-manager-search',
      text: { empty: 'No tags yet. Add one here or on a model.', field: 'Tag name', id: 'new-tag-manager-name' },
      load: async () => (await window.electron.getAllTags()).map((tag) => ({ id: tag.id, name: tag.name, count: tag.model_count || 0 })),
      onCount: (all) => { count.textContent = all.length || ''; },
      create: async (name) => { await window.electron.saveTag(name); await changed(); },
      async rename(tag, name, twin) {
        if (twin && !await confirm('Merge tags', `“${twin.name}” is already there. Give its name to everything tagged “${tag.name}”?`, 'Merge')) return false;
        const to = twin ? twin.name : name;
        await window.electron.renameTag(tag.id, to);
        await changed(tag.name, to);
        return to;
      },
      async remove(tag) {
        if (tag.count && !await confirm('Delete tag', `Delete “${tag.name}”? It is on ${models(tag.count)}. The models stay.`, 'Delete')) return false;
        await window.electron.deleteTag(tag.id);
        return changed(tag.name);
      },
      show: (tag) => filterBy('tag-filter', tag.name)
    });
    $('tag-button').title = 'Tags';
  }

  /* ---------- Collections ---------- */
  function collections() {
    const dialog = $('collections-manager-dialog');
    const list = $('collections-manager-list');
    const add = $('add-collection-manager-button');
    const picked = button('', 'ps-picked');
    picked.hidden = true;
    const count = layout({ dialog, title: 'Collections', search: 'collections-manager-search', hint: 'Search collections', add, addText: 'Add collection', note: picked, list });
    const ui = window.CollectionsUI;
    const load = async () => (await window.electron.listCollections() || []).map((c) => ({ id: c.id, name: c.name, count: Number(c.model_count) || 0 }));
    labels({
      dialog, list, add, search: 'collections-manager-search', load,
      text: { empty: 'No collections yet. Add one, then right-click models to put them in.', field: 'Collection name', id: 'new-collection-name' },
      onCount: (all) => { count.textContent = all.length || ''; },
      create: async (name) => { await window.electron.createCollection(name); await ui.refreshList(); },
      async rename(collection, name) {
        await window.electron.renameCollection(collection.id, name);
        await ui.refreshList();
        return name;
      },
      async remove(collection) {
        if (collection.count && !await confirm('Delete collection', `Delete “${collection.name}”? It holds ${models(collection.count)}. The models stay in the library.`, 'Delete')) return false;
        await window.electron.deleteCollection(collection.id);
        if (ui.getActiveCollectionId() === collection.id) await ui.clearCollectionFilter();
        return ui.refreshList();
      },
      show: (collection) => ui.applyCollectionFilter(collection.id)
    });

    // Models selected behind the window: one button instead of a select that was always there.
    const selected = async () => {
      const paths = [...(window.selectedModels || [])];
      const ids = paths.length ? await window.electron.resolveModelIdsByPaths(paths) : ui.selectedModelIds();
      return (ids || []).map(Number).filter((id) => id > 0);
    };
    dialog.addEventListener('toggle', async () => {
      if (!dialog.open) return;
      picked.hidden = true;
      const ids = await selected();
      picked.textContent = `Put ${ids.length === 1 ? 'the selected model' : `${ids.length} selected models`} in a collection`;
      picked.hidden = !ids.length;
    });
    picked.addEventListener('click', async () => {
      const ids = await selected();
      dialog.close();
      ui.promptAddToCollection(ids);
    });
    picker(load);
    ofModel(load);
  }

  /** The open model's collections: a chip takes it out, "Add" opens the picker. */
  function ofModel(load) {
    const host = $('model-collections-list');
    if (!host) return;
    const model = () => Number($('model-details').dataset.modelId);
    const reload = async () => {
      const id = model();
      const mine = id ? await window.electron.getCollectionsForModel(id) : [];
      if (id !== model()) return;
      const add = button('Add to a collection', 'ps-add-chip');
      add.addEventListener('click', () => window.CollectionsUI.promptAddToCollection([id]));
      host.replaceChildren(...(mine || []).map((collection) => {
        const chip = make('span', 'tag', '');
        const out = make('span', 'tag-remove', '×');
        out.title = 'Take out of this collection';
        out.addEventListener('click', async () => {
          await window.electron.removeModelsFromCollection(collection.id, [id]);
          await window.CollectionsUI.refreshList();
        });
        chip.append(make('span', 'tag-text', collection.name), out);
        return chip;
      }), add);
    };
    new MutationObserver(() => { if (!host.querySelector('.ps-add-chip')) reload(); }).observe(host, { childList: true });
    // collections-ui.js fills this select again after every change to a collection.
    new MutationObserver(() => { if (host.querySelector('.ps-add-chip')) reload(); }).observe($('collection-filter'), { childList: true });
  }

  /** "Add to collection": the same rows, and a new collection is named right here. */
  function picker(load) {
    const dialog = $('collections-picker-dialog');
    const list = $('collections-picker-list');
    const more = $('collections-picker-new');
    const summary = $('collections-picker-summary');
    const ui = window.CollectionsUI;
    more.textContent = 'New collection';
    dialog.classList.add('ps-labels');
    dialog.querySelector('form').addEventListener('submit', (e) => e.preventDefault());

    const tidy = () => list.querySelectorAll('.collections-picker-item:not(.ps-label-open)').forEach((item) => {
      const [, name, count] = item.textContent.match(/^([^]*) \((\d+)\)$/) || [null, item.textContent, 0];
      item.classList.add('ps-label-open');
      item.replaceChildren(make('span', 'ps-label-name', name), make('span', 'ps-label-count', models(Number(count))));
    });
    new MutationObserver(tidy).observe(list, { childList: true });

    let field = null;
    const drop = () => {
      field?.row.remove();
      field = null;
      more.hidden = false;
    };
    const ask = () => {
      if (field) { field.start(); return; }
      field = nameField({
        placeholder: 'Collection name', action: 'Add',
        save: async (name) => {
          const made = await window.electron.createCollection(name);
          const ids = window._collectionsPickerModelIds || [];
          if (ids.length) await window.electron.addModelsToCollection(made.id, ids);
          dialog.close();
          await ui.refreshList();
          toast(`Added to “${made.name}”`, 'success');
          return true;
        },
        close: (gone) => { drop(); if (!gone) more.focus(); }
      });
      list.prepend(field.row);
      more.hidden = true;
      field.start();
    };
    dialog.addEventListener('click', (e) => {
      if (!more.contains(e.target)) return;
      e.stopPropagation(); // upstream opens a separate window for the name
      ask();
    }, true);
    dialog.addEventListener('close', drop);

    const add = ui.promptAddToCollection;
    ui.promptAddToCollection = async (given) => {
      const ids = given?.length ? given.map(Number) : await ui.resolveSelectedModelIds();
      if (!ids.length || (await load()).length) {
        await add(ids);
      } else {
        window._collectionsPickerModelIds = ids;
        list.replaceChildren();
        dialog.showModal();
        ask();
      }
      summary.textContent = `${models(ids.length)} selected.`;
    };
  }

  /* ---------- Designers, parent models, licenses ---------- */
  const FIELDS = {
    designer: { tab: 'Designers', one: 'designer', filter: 'designer-select', chips: 'designer', fillFilter: 'populateDesignerDropdown', fill: 'populateModelDesignerDropdown', selects: ['model-designer', 'multi-designer'] },
    parentModel: { tab: 'Parent models', one: 'parent model', filter: 'parent-select', chips: 'parentModel', fillFilter: 'populateParentModelFilter', fill: 'populateParentModelDropdown', selects: ['model-parent', 'multi-parent'] },
    license: { tab: 'Licenses', one: 'license', filter: 'license-select', chips: 'license', fillFilter: 'populateLicenseFilter', fill: 'populateModelLicenseDropdown', selects: ['model-license', 'multi-license'] }
  };
  function fields() {
    const dialog = $('metadata-editor-dialog');
    const list = $('metadata-editor-list');
    layout({ dialog, title: 'Designers and licenses', search: 'metadata-editor-search', hint: 'Search', clear: true, list });
    const type = () => dialog.querySelector('.metadata-tab.active')?.dataset.type || 'designer';
    const tab = (key) => dialog.querySelector(`.metadata-tab[data-type="${key}"]`);
    for (const key of Object.keys(FIELDS)) tab(key).textContent = FIELDS[key].tab;
    let stale = false;

    const changed = async (key, from, to) => {
      const f = FIELDS[key];
      stale = true;
      renameChip(f.chips, from, to);
      await refill(f.filter, window[f.fillFilter], from, to);
      for (const id of f.selects) await refill(id, () => window[f.fill](null, id), from, to);
    };
    const redraw = () => {
      const grid = document.querySelector('.file-grid');
      if (stale && grid) grid.currentModels = null; // the cards still say the old name
      stale = false;
    };
    dialog.addEventListener('close', () => {
      if (!stale) return;
      redraw();
      window.performCombinedSearch?.();
    });

    labels({
      dialog, list, search: 'metadata-editor-search',
      text: () => ({ empty: `No ${FIELDS[type()].tab.toLowerCase()} yet. They come from the details of your models.` }),
      async load() {
        const all = (await window.electron.getAllMetadata()).map((m) => ({ type: m.type, name: m.name, count: m.model_count || 0 }));
        for (const key of Object.keys(FIELDS)) tab(key).dataset.count = all.filter((m) => m.type === key).length || '';
        return all;
      },
      here: (item) => item.type === type(),
      async rename(item, name, twin) {
        const { one } = FIELDS[item.type];
        if (twin && !await confirm(`Merge ${one}s`, `“${twin.name}” is already there. Move ${models(item.count)} from “${item.name}” to it?`, 'Merge')) return false;
        const to = twin ? twin.name : name;
        await window.electron.renameMetadata(item.type, item.name, to);
        await changed(item.type, item.name, to);
        return to;
      },
      async remove(item) {
        const { one } = FIELDS[item.type];
        if (!await confirm(`Delete ${one}`, `Delete “${item.name}”? ${models(item.count)} will have no ${one}. The models stay.`, 'Delete')) return false;
        await window.electron.deleteMetadata(item.type, item.name);
        return changed(item.type, item.name);
      },
      show(item) { redraw(); return filterBy(FIELDS[item.type].filter, item.name); }
    });
  }

  function init() {
    if (!window.PrintSiloDialogs || !$('tag-manager-dialog')?.classList.contains('ps-dlg')) return;
    [tags, collections, fields].forEach((part) => {
      try { part(); } catch (err) { console.error('Labels:', err); }
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
