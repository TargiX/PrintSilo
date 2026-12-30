/**
 * PrintSilo: what a scan says about files that went missing, came back or moved, and the
 * list of those that are missing, in the "Recently Removed" window. See printsilo-missing.js.
 */
(() => {
  'use strict';
  const dialog = document.getElementById('recently-removed-dialog');
  if (!dialog || !window.electron?.invoke || !window.electron.onDbCleanup) return;

  /* ---------- After a scan ---------- */
  // Several folders are scanned one after another: one message for all of them.
  const sum = { missing: 0, back: 0, moved: 0 };
  let timer = 0;
  const files = (n) => `${n.toLocaleString()} ${n === 1 ? 'file' : 'files'}`;

  function say() {
    const { missing, back, moved } = sum;
    Object.assign(sum, { missing: 0, back: 0, moved: 0 });
    const found = [back && `${files(back)} found again`, moved && `${files(moved)} moved`].filter(Boolean).join(', ');
    if (found) window.showToast?.(`${found}. Tags and print history are in place.`, { type: 'success', duration: 7000 });
    if (missing) {
      window.showToast?.(`${files(missing)} not found and hidden. Tags and print history are kept for when ${missing === 1 ? 'it is' : 'they are'} back.`, {
        duration: 12000,
        action: { label: 'Show', onClick: () => window.FeaturePanels?.openRecentlyRemoved?.() }
      });
    }
  }
  window.electron.onDbCleanup((event, data) => {
    if (!data || data.message) return;
    for (const key of Object.keys(sum)) sum[key] += Number(data[key]) || 0;
    clearTimeout(timer);
    timer = setTimeout(say, 1200);
  });

  /* ---------- The list ---------- */
  const make = (tag, className, text = '') => Object.assign(document.createElement(tag), { className, textContent: text });
  const section = make('section', 'ps-missing');
  section.hidden = true;
  const title = make('h4', '');
  const list = make('div', 'ps-missing-list');
  const forget = make('button', 'ps-missing-forget', 'Delete for good…');
  forget.type = 'button';
  section.append(title, make('p', 'setting-description', 'Their tags, notes and print history are kept, and come back when a scan finds the files, also in another folder.'), list, forget);
  dialog.querySelector('#recently-removed-list').parentElement.prepend(section);

  const folder = (filePath) => String(filePath).split('::')[0].replace(/[\\/][^\\/]*$/, '');
  async function draw() {
    const { count, files: rows } = await window.electron.invoke('printsilo-missing-list').catch(() => ({ count: 0, files: [] }));
    section.hidden = !count;
    title.textContent = `Not found on the disk: ${count.toLocaleString()}`;
    list.replaceChildren(...rows.map((row) => {
      const line = make('div', 'ps-missing-row');
      line.title = row.filePath;
      line.append(make('span', '', row.fileName), make('span', 'ps-missing-folder', folder(row.filePath)));
      return line;
    }));
    if (count > rows.length) list.append(make('div', 'ps-missing-row ps-missing-folder', `and ${(count - rows.length).toLocaleString()} more`));
  }
  forget.addEventListener('click', async () => {
    const answer = await window.electron.showMessage('Delete for good', 'Tags, notes and print history of the missing files will be deleted. If the files come back, they will be new models.', ['Delete', 'Cancel']);
    if (answer !== 'Delete') return;
    await window.electron.invoke('printsilo-missing-forget');
    draw();
  });
  new MutationObserver(() => { if (dialog.open) draw(); }).observe(dialog, { attributes: true, attributeFilter: ['open'] });
})();
