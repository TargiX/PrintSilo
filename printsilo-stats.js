/**
 * PrintSilo: Library Stats (fork-only).
 *
 * A line of figures, then bars and short lists. The upstream panels showed the same shares
 * twice, as a chart and as numbers, and one wide block for a single month. renderer.js still
 * fills its own fields; they stay in the page, out of sight.
 */
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const make = (tag, className, text) => {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined && text !== '') el.textContent = text;
    return el;
  };
  const number = (n) => Number(n || 0).toLocaleString();
  const many = (n, one, more = `${one}s`) => (Number(n) === 1 ? one : more);
  const size = (bytes) => window.formatFileSize(bytes || 0);

  const figures = (items) => {
    const row = make('div', 'ps-figures');
    row.append(...items.filter(Boolean).map(([value, label]) => {
      const item = make('div', 'ps-figure');
      item.append(value instanceof Element ? value : make('strong', '', value), make('span', '', label));
      return item;
    }));
    return row;
  };
  const block = (title, content, className = '') => {
    const section = make('section', `ps-stat ${className}`.trim());
    section.append(make('h4', '', title), content);
    return section;
  };
  /** Rows of a name, a bar and a value: { name, share: 0..1, value, extra, tip } */
  const bars = (rows, none) => {
    if (!rows.length) return make('p', 'ps-stat-none', none);
    const list = make('ul', 'ps-bars');
    list.append(...rows.map((row) => {
      const item = make('li');
      item.title = row.tip || '';
      const track = make('span', 'ps-bar');
      const fill = make('span');
      fill.style.width = `${Math.max(0, Math.min(1, row.share || 0)) * 100}%`;
      track.append(fill);
      item.append(make('span', 'ps-bar-name', row.name), track, make('span', 'ps-bar-value', row.value));
      if (row.extra !== undefined) item.append(make('span', 'ps-bar-extra', row.extra));
      return item;
    }));
    return list;
  };
  /** The top rows of a ranking, each measured against the first. */
  const ranking = (rows, none) => bars(rows.slice(0, 6).map((row) => ({ ...row, share: row.count / rows[0].count, value: number(row.count) })), none);

  /** The last twelve months, the empty ones too: a gap is part of the picture. */
  function months(rows) {
    const counts = new Map(rows.map((row) => [row.month, Number(row.count) || 0]));
    const now = new Date();
    const slots = Array.from({ length: 12 }, (_, i) => {
      const day = new Date(now.getFullYear(), now.getMonth() - 11 + i, 1);
      return { day, count: counts.get(`${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}`) || 0 };
    });
    const top = Math.max(...slots.map((slot) => slot.count));
    const chart = make('div', 'ps-months');
    chart.append(...slots.map(({ day, count }) => {
      const slot = make('div', 'ps-month');
      const text = `${day.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}: ${number(count)} ${many(count, 'print')}`;
      slot.dataset.tip = text;
      slot.setAttribute('role', 'img');
      slot.setAttribute('aria-label', text);
      const column = make('span', 'ps-month-bar');
      if (count && count === top) column.dataset.count = number(count);
      column.style.height = top ? `${(count / top) * 100}%` : '0';
      slot.append(column, make('span', 'ps-month-name', day.toLocaleDateString(undefined, { month: 'short' })));
      return slot;
    }));
    return chart;
  }

  async function library(panel, total) {
    const stats = await window.electron.getStats();
    const all = stats.totalModels || 0;
    total.textContent = number(all);
    const files = stats.fileTypes;
    const types = [
      { name: '3MF', count: files.threeMf, bytes: files.threeMfBytes },
      { name: 'STL', count: files.stl, bytes: files.stlBytes },
      { name: 'Other', count: files.other, bytes: files.otherBytes }
    ].filter((type) => type.count).sort((a, b) => b.count - a.count);
    const share = stats.percentages;
    const filled = [['Designer', share.withDesigner], ['Tags', share.withTags], ['Parent model', share.withParentModel], ['License', share.withLicense]]
      .map(([name, percent]) => ({ name, percent: Number(percent) || 0 })).sort((a, b) => b.percent - a.percent);
    const saved = stats.dedupSpaceSaved || {};
    const grid = make('div', 'ps-stats-grid');
    grid.append(
      block('File types', bars(types.map((type) => ({ name: type.name, share: type.count / all, value: number(type.count), extra: size(type.bytes), tip: `${type.name}: ${number(type.count)} of ${number(all)}` })), 'No models yet')),
      block('Filled in', bars(all ? filled.map((field) => ({ name: field.name, share: field.percent / 100, value: `${Math.round(field.percent)}%`, tip: `${number(Math.round((field.percent / 100) * all))} of ${number(all)} models` })) : [], 'No models yet'))
    );
    panel.replaceChildren(figures([
      [total, many(all, 'model')],
      [size(stats.totalBytes), 'on disk'],
      stats.archivedModels && [number(stats.archivedModels), 'inside ZIP files'],
      [number(stats.tags.total), stats.tags.mostUsed ? `${many(stats.tags.total, 'tag')}, most used: ${stats.tags.mostUsed.name}` : many(stats.tags.total, 'tag')],
      saved.bytes > 0 && [size(saved.bytes), `freed by removing ${number(saved.files)} ${many(saved.files, 'duplicate')}`]
    ]), grid);
  }

  async function prints(panel) {
    const stats = await window.electron.getPrintStats({});
    const { printed = 0, failed = 0, cancelled = 0 } = stats.successVsFailed || {};
    if (!printed && !failed && !cancelled) {
      panel.replaceChildren(make('p', 'ps-stat-none is-alone', 'No prints logged yet. Log one from a model’s panel or move it along the print queue.'));
      return;
    }
    const spend = Number(stats.librarySpend) || 0;
    const grid = make('div', 'ps-stats-grid');
    grid.append(
      block('Prints per month', months(stats.printsPerMonth || []), 'is-wide'),
      block('Most printed', ranking((stats.mostPrintedModels || []).map((m) => ({ name: m.fileName || 'Removed model', count: m.printCount, tip: m.filePath })), 'Nothing yet')),
      block('By printer', ranking((stats.printsPerPrinter || []).map((p) => ({ name: p.printerId == null ? 'No printer noted' : p.nickname, count: p.count })), 'Nothing yet')),
      block('By filament', ranking((stats.filamentUsageByMaterial || []).map((f) => ({ name: [f.material, f.vendor].filter(Boolean).join(' · '), count: f.quantity })), 'No filament noted')),
      ...((stats.partsConsumed || []).length ? [block('Parts used', ranking(stats.partsConsumed.map((p) => ({ name: p.name, count: p.quantity }))))] : [])
    );
    panel.replaceChildren(figures([
      [number(printed), 'printed'],
      [number(failed), 'failed'],
      cancelled && [number(cancelled), 'cancelled'],
      printed + failed > 0 && [`${Math.round((printed / (printed + failed)) * 100)}%`, 'came out well'],
      stats.wantNeverPrintedCount && [number(stats.wantNeverPrintedCount), 'wanted, not printed yet'],
      spend > 0 && [spend.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }), 'spent on filament, by your prices']
    ]), grid);
  }

  function init() {
    const dialog = $('stats-dialog');
    if (!dialog?.classList.contains('ps-dlg')) return;
    dialog.querySelector('.ps-dlg-head :is(h2, h3)').textContent = 'Library stats';
    $('print-queue-button')?.classList.add('ps-gone'); // the queue is a press away in the sidebar
    const foot = dialog.querySelector('.ps-dlg-foot');
    if (foot) foot.hidden = true;

    const total = $('stats-total-models'); // renderer.js writes this one as well
    const old = $('stats-library-panel').querySelector('.stats-grid');
    old.classList.add('ps-gone');
    const mine = make('div', 'ps-stats');
    mine.append(total);
    $('stats-library-panel').prepend(mine);
    const other = make('div', 'ps-stats');
    $('stats-print-panel').replaceChildren(other);
    const say = (panel) => (err) => {
      console.error('Stats:', err);
      panel.replaceChildren(make('p', 'ps-stat-none is-alone', 'Could not read the statistics.'));
    };
    dialog.addEventListener('toggle', () => {
      if (!dialog.open) return;
      library(mine, total).catch(say(mine));
      prints(other).catch(say(other));
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
