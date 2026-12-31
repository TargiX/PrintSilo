/**
 * PrintSilo: the line in the sidebar that says a new version is ready, and the switch in
 * Settings > General. The work is done in printsilo-update.js.
 *
 * A background download is silent: the line comes up when there is something to press, or
 * when the user has asked for the download.
 */
(() => {
  'use strict';
  const { invoke, on } = window.electron || {};
  if (typeof invoke !== 'function' || typeof on !== 'function') return;

  const make = (tag, className, text = '') => Object.assign(document.createElement(tag), { className, textContent: text });
  const bar = make('div', 'ps-update');
  bar.hidden = true;
  bar.setAttribute('role', 'status');
  const text = make('div', 'ps-update-text');
  const title = make('strong', '');
  const news = Object.assign(make('button', 'ps-update-news', 'What’s new'), { type: 'button' });
  const note = make('span', 'ps-update-note', 'PrintSilo will open again by itself.');
  const progress = make('progress', 'ps-update-progress');
  progress.max = 100;
  text.append(title, news, note, progress);
  const button = Object.assign(make('button', 'ps-update-go'), { type: 'button' });
  bar.append(text, button);

  const LINES = {
    ready: { title: (v) => `Version ${v} is ready`, button: 'Restart', go: 'printsilo-update-install' },
    available: { title: (v) => `Version ${v} is out`, button: 'Update', go: 'printsilo-update-download' },
    byhand: { title: (v) => `Version ${v} is out`, button: 'Download', go: 'printsilo-update-page' },
    downloading: { title: (v, p) => `Downloading ${v}: ${p}%` },
    installing: { title: (v) => `Updating to ${v}…` }
  };
  let line = null;

  // Above the tool tabs, wherever printsilo-ui.js has moved them.
  function place() {
    const tools = document.querySelector('.sidebar .sidebar-tools');
    if (tools && bar.nextElementSibling !== tools) tools.before(bar);
  }

  function draw(state) {
    line = state.status === 'downloading' && !state.asked ? null : LINES[state.status] || null;
    bar.hidden = !line;
    if (!line) return;
    place();
    title.textContent = line.title(state.version, state.percent);
    button.hidden = !line.button;
    button.disabled = false;
    button.textContent = line.button || '';
    news.hidden = !line.button || state.status === 'byhand'; // there the button leads to the same page
    note.hidden = state.status !== 'installing';
    progress.hidden = state.status !== 'downloading';
    progress.value = state.percent;
  }

  button.addEventListener('click', () => {
    if (!line || !line.go) return;
    if (line.go !== 'printsilo-update-page') button.disabled = true;
    invoke(line.go).catch(() => { button.disabled = false; });
  });
  news.addEventListener('click', () => invoke('printsilo-update-page').catch(() => {}));

  on('printsilo-update', (state) => {
    draw(state);
    // Asked from the menu: the line may have scrolled away.
    if (state.look && line) document.querySelector('.sidebar')?.scrollTo({ top: 0, behavior: 'smooth' });
    if (state.message) window.showToast?.(state.message, { duration: 6000 });
  });

  /* ---------- Settings > General ---------- */
  function setting(initialState) {
    const usage = document.getElementById('ps-usage-counts');
    const group = usage && usage.closest('.form-group');
    if (!group) return;
    const own = make('div', group.className);
    own.style.cssText = group.style.cssText;
    own.innerHTML = `
      <input type="checkbox" id="ps-auto-update">
      <div>
        <label for="ps-auto-update" style="font-weight: bold; margin-bottom: 4px; display: block;">Download updates automatically</label>
        <div class="setting-description" style="margin-top: 0;">A new version downloads in the background and is installed when you restart PrintSilo. When this is off, you are told about it and choose when to download.</div>
      </div>`;
    group.before(own);
    const box = own.querySelector('input');
    // Together with the heading that printsilo-settings.js puts above it.
    const show = (yes) => [own, own.previousElementSibling].forEach((el) => { if (el === own || el?.tagName === 'H4') el.hidden = !yes; });
    let available = false;
    const load = (state) => { available = state.can; box.checked = state.auto; show(available); };
    initialState.then(load).catch(() => show(false));
    document.getElementById('save-settings')?.addEventListener('click', () => {
      if (available) invoke('printsilo-update-auto', box.checked).catch(() => {});
    });
    document.getElementById('settings-dialog').addEventListener('close', () => {
      if (available) invoke('printsilo-update-state').then(load).catch(() => {}); // Cancel puts the switch back
    });
  }
  // After printsilo-ui.js, which arranges the sidebar and makes the switch this one follows.
  function init() {
    const initialState = invoke('printsilo-update-state');
    setting(initialState);
    place();
    initialState.then(draw).catch(() => {});
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
