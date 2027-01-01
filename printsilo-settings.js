/**
 * PrintSilo: one Settings window instead of nine (fork-only).
 *
 * The upstream settings dialogs stay as they are: same ids, same code that fills and saves
 * them. They are placed side by side in one window with a list of sections on the left, and
 * their showModal() / close() lead here. Save stores every section that was changed, not only
 * the one on screen; Cancel, × and Escape drop all changes.
 */
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const native = HTMLDialogElement.prototype;
  const icon = (paths) => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;

  // load: upstream code that reads the stored values and then calls showModal().
  const SECTIONS = [
    { key: 'general', dialog: 'settings-dialog', save: 'save-settings', title: 'General',
      icon: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>' },
    { key: 'folders', dialog: 'stl-home-dialog', save: 'save-stl-home-button', title: 'Library folders',
      load: () => window.openSTLHomeDialog(),
      icon: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>' },
    { key: 'files', dialog: 'file-type-settings-dialog', save: 'save-file-type-settings', title: 'File types',
      load: () => window.loadAndShowFileTypeSettings(),
      icon: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>' },
    { key: 'slicers', dialog: 'slicer-dialog', save: 'save-slicer-settings', title: 'Slicers',
      load: () => window.openSlicerSettings(),
      icon: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 12.5l9 5 9-5"/><path d="M3 17l9 5 9-5" opacity=".6"/>' },
    { key: 'ai', dialog: 'ai-config-dialog', save: 'save-ai-config', title: 'AI tagging',
      load: () => window.loadAndShowAIConfig(),
      icon: '<path d="M12 4l1.7 4.8L18.5 10.5l-4.8 1.7L12 17l-1.7-4.8L5.5 10.5l4.8-1.7z"/><path d="M18.5 16v4M16.5 18h4"/>' },
    { key: 'extension', dialog: 'browser-extension-settings-dialog', save: 'save-browser-extension-settings', title: 'Browser extension', apart: true,
      load: () => window.openBrowserExtensionSettings(),
      icon: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.4 2.3 3.6 5.2 3.6 8.5s-1.2 6.2-3.6 8.5c-2.4-2.3-3.6-5.2-3.6-8.5S9.6 5.8 12 3.5z"/>' },
    { key: 'mcp', dialog: 'mcp-server-settings-dialog', save: 'save-mcp-server-settings', title: 'MCP server',
      load: () => window.openMcpServerSettings(),
      icon: '<rect x="4" y="4.5" width="16" height="6" rx="1.5"/><rect x="4" y="13.5" width="16" height="6" rx="1.5"/><path d="M7.5 7.5h.01M7.5 16.5h.01"/>' },
    { key: 'https', dialog: 'https-settings-dialog', save: 'save-https-settings', title: 'HTTPS',
      load: () => window.openHttpsSettings(),
      icon: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>' }
  ];

  // Shorter wording for what the upstream text says at length; '' removes a line.
  const TEXTS = {
    '#settings-dialog label[for="ui-theme"]': 'Accent color',
    '#settings-dialog .form-group:has(#ui-theme) .setting-description': '',
    '#settings-dialog .form-group:has(#path-display-mode) .setting-description': '',
    '#settings-dialog label[for="path-aliases-json"]': 'Path aliases (JSON)',
    '#settings-dialog .form-group:has(#path-aliases-json) .setting-description': 'Shows Docker or NAS paths as paths on this computer.',
    '#settings-dialog label[for="hide-print-status-badge"]': 'Hide print status on cards',
    '#settings-dialog .form-group:has(#hide-print-status-badge) .setting-description': '',
    '#settings-dialog label[for="inbox-folder-name"]': 'Inbox folder',
    '#settings-dialog .form-group:has(#inbox-folder-name) .setting-description': 'Uploaded files go to this folder inside the first library folder.',
    '#settings-dialog label[for="model-background-color"]': 'Background',
    '#settings-dialog .form-group:has(#model-background-color) .setting-description': '',
    '#settings-dialog .ps-dlg-body > p.setting-description': '',
    '#settings-dialog label[for="render-color"]': 'Model color',
    '#settings-dialog .form-group:has(#render-color) .setting-description': 'For STL and 3MF files that have no picture of their own.',
    '#settings-dialog label[for="render-lighting"]': 'Detailed lighting',
    '#settings-dialog .form-group:has(#render-lighting) .setting-description': 'Turn off if drawing previews is slow on this computer.',

    '#stl-home-dialog .warning-text': '',
    '#stl-home-dialog .ps-dlg-body > .setting-description': 'PrintSilo scans these folders every time it starts.',
    '#stl-home-directories-group > label': '',
    '#stl-home-directories-group > .setting-description': '',
    '#stl-home-directories-browse': 'Choose…',
    '#stl-home-exclude-browse': 'Choose…',
    '#stl-home-exclude-group > label': 'Folders to skip',
    '#stl-home-exclude-group > .setting-description': 'Skipped with everything inside. Folders that start with a dot are always skipped.',
    '#stl-home-dialog label[for="stl-home-path-metadata-enabled"]': 'Take designer and parent model from folder names',

    '#file-type-settings-dialog .warning-text': '',
    '#file-type-settings-dialog .settings-group:has(#enable-zip-archives) h4': '',
    '#file-type-settings-dialog label[for="enable-zip-archives"]': 'Look inside ZIP files',
    '#file-type-settings-dialog .settings-group:has(#enable-zip-archives) .setting-description': 'Each model in a ZIP is listed on its own. Scanning many large ZIPs takes longer.',
    '#file-type-settings-dialog .settings-group:has(#scan-additional-types-container) h4': 'More file types',
    '#file-type-settings-dialog .settings-group:has(#scan-additional-types-container) .setting-description:not(.file-type-thumb-legend)': 'STL and 3MF are always included.',
    '#file-type-settings-dialog .settings-group:has(#scan-exclude-folders) .setting-description': 'One folder name per line. Folders that start with a dot are always skipped.',
    '#file-type-settings-dialog label[for="scan-exclude-folders"]': '',
    '#file-type-settings-dialog .settings-group:has(#auto-tag-from-folder-on-scan) h4': 'Tags from folders',
    '#file-type-settings-dialog label[for="auto-tag-from-folder-on-scan"]': 'Tag new files with the names of their folders',
    '#file-type-settings-dialog .settings-group:has(#auto-tag-from-folder-on-scan) .setting-description': 'How many folders up is set in AI tagging, Folder levels. AI is not used.',
    '#file-type-settings-dialog .settings-group:has(#enable-3mf-designer) h4': 'Details from 3MF files',
    '#file-type-settings-dialog .settings-group:has(#enable-3mf-designer) .setting-description': 'Filled in when a file is added, if the 3MF has them.',
    '#file-type-settings-dialog label[for="enable-3mf-parent-model"]': 'Parent model',
    '#file-type-settings-dialog label[for="enable-3mf-license"]': 'License',

    '#add-slicer-button': 'Add slicer',

    '#ai-config-dialog .ps-dlg-body > .setting-description': 'Tags come from the AI service you choose here. The model must understand images.',
    '#ai-config-dialog label[for="ai-service-select"]': 'Service',
    '#ai-config-dialog label[for="ai-api-key"]': 'API key',
    '#ai-config-dialog label[for="ai-endpoint"]': 'Address',
    '#ai-config-dialog label[for="ai-model"]': 'Model',
    '#ai-config-dialog h4': 'Tags',
    '#ai-config-dialog label[for="ai-tag-max-tags"]': 'Tags per model, at most',
    '#ai-config-dialog .form-group:has(#ai-tag-max-tags) small': '',
    '#ai-config-dialog label[for="ai-tag-detail-level"]': 'Level of detail',
    '#ai-config-dialog .form-group:has(#ai-tag-detail-level) small': 'Low: "Toy". Medium: "Dragon". High: "Articulated dragon".',
    '#ai-config-dialog .form-group:has(#ai-tag-folder-levels) small': 'How many folder names above the file to send along. 0 sends none.',
    '#ai-config-dialog label[for="ai-tag-merge-strategy"]': 'If a model already has tags',
    '#ai-config-dialog .form-group:has(#ai-tag-merge-strategy) small': '',
    '#ai-config-dialog label[for="ai-tag-use-categories"]': 'Sort tags into type, style, complexity and material',
    '#ai-config-dialog .form-group:has(#ai-tag-use-categories) small': '',
    '#ai-config-dialog label[for="ai-tag-allow-retagging"]': 'Tag models again that AI has already tagged',
    '#ai-config-dialog .form-group:has(#ai-tag-allow-retagging) small': '',
    '#ai-config-dialog label[for="ai-tag-concurrency"]': 'Requests at the same time',
    '#ai-config-dialog .form-group:has(#ai-tag-concurrency) small': '',
    '#ai-config-dialog .form-group:has(#edit-ai-prompt) > label': 'Instructions for the AI',
    '#ai-config-dialog .form-group:has(#edit-ai-prompt) small': '',
    '#edit-ai-prompt': 'Edit',
    '#reset-ai-prompt': 'Reset',

    '#browser-extension-settings-dialog .ps-dlg-body > .setting-description:first-child': 'The Chrome extension saves models to an inbox folder. PrintSilo picks them up when it starts and every minute while it is open.',
    '#browser-extension-store-link': 'Get the extension in the Chrome Web Store',
    '#browser-extension-settings-dialog label[for="extension-inbox-directory"]': 'Inbox folder',
    '#browser-extension-settings-dialog label[for="extension-client-path-prefix"]': 'Download folder on this computer',
    '#browser-extension-settings-dialog .form-group:has(#extension-client-path-prefix) .setting-description': 'Where the browser saves files.',
    '#browser-extension-settings-dialog label[for="extension-container-path-prefix"]': 'The same folder inside the container',
    '#browser-extension-settings-dialog .form-group:has(#extension-container-path-prefix) .setting-description': '',
    '#browser-extension-settings-dialog label[for="extension-copy-to-nas-path"]': 'Copy new files to',
    '#browser-extension-settings-dialog .form-group:has(#extension-copy-to-nas-path) .setting-description': 'The library then uses the copy.',
    '#browser-extension-settings-dialog label[for="extension-upload-directory"]': 'Upload folder for old versions of the extension',
    '#browser-extension-settings-dialog .form-group:has(#extension-upload-directory) .setting-description': '',

    '#mcp-server-settings-dialog .warning-text': 'Experimental feature. Any program that can reach the address below can read and change the library.',
    '#mcp-server-settings-dialog .ps-dlg-body > .setting-description': 'Lets an AI agent on this computer (Claude, Cursor, VS Code) search the library and edit model details while PrintSilo is open.',
    '#mcp-server-settings-dialog label[for="enable-mcp-server"]': 'Turn on the MCP server',
    '#mcp-server-desktop-controls .form-group:has(#mcp-server-port) .setting-description': '',
    '#mcp-server-settings-dialog label[for="mcp-server-url"]': 'Address',
    '#mcp-server-settings-dialog label[for="mcp-server-config"]': 'Settings for the agent',
    '#copy-mcp-server-url': 'Copy',
    '#copy-mcp-server-config': 'Copy',
    '#mcp-server-settings-dialog .form-group:has(#mcp-server-config) > .setting-description:not([id])': '',

    '#https-settings-dialog .ps-dlg-body > .setting-description': 'Encrypts the connection for the browser extension and the MCP server. In server mode, for the web page too.',
    '#https-settings-desktop-note': '',
    '#https-settings-dialog label[for="tls-mode"]': 'Certificate',
    '#https-settings-fields > .setting-description:not([id]):last-child': ''
  };

  let shell = null;
  let current = null;
  let wanted = null;   // section whose values are being read after a click in the list
  let saving = false;
  let maxSize = null;  // stored value of the one Performance setting, shown in File types

  /* ---------- What changed ---------- */
  // Taken at the first click or key in a section, when its values have long been filled in.
  const state = (s) => [
    ...[...s.el.querySelectorAll('input, select, textarea')].map((f) => (f.type === 'checkbox' || f.type === 'radio' ? f.checked : f.value)),
    ...[...s.el.querySelectorAll('.stl-home-exclude-path')].map((el) => el.textContent)
  ].join('\u0000');
  const changed = (s) => s.before != null && state(s) !== s.before;
  function remember(e) {
    if (e.type === 'focusin' && !e.target.matches('input, select, textarea')) return;
    if (current && current.before == null && current.el.contains(e.target)) current.before = state(current);
  }
  const mark = () => SECTIONS.forEach((s) => s.nav && s.nav.classList.toggle('is-changed', changed(s)));

  // General is filled once at start, not on every opening, so Cancel has to put it back.
  let general = null;
  const generalFields = () => [...SECTIONS[0].el.querySelectorAll('input, select, textarea')];
  const keepGeneral = () => { general = generalFields().map((f) => [f, f.value, f.checked, f.disabled]); };
  function restoreGeneral() {
    if (!general) return;
    general.forEach(([f, value, checked, disabled]) => { f.value = value; f.checked = checked; f.disabled = disabled; });
    if (typeof window.applyThemeColors === 'function') window.applyThemeColors($('ui-theme').value); // custom accent is previewed live
  }

  /* ---------- Opening ---------- */
  function show(s) {
    const first = !shell.open;
    if (first) {
      keepGeneral();
      shell.showModal();
    }
    const focused = document.activeElement;
    if (!s.el.hasAttribute('open')) native.show.call(s.el);
    SECTIONS.forEach((o) => {
      if (!o.el) return;
      o.el.classList.toggle('is-current', o === s);
      if (o === s) o.nav.setAttribute('aria-current', 'page'); else o.nav.removeAttribute('aria-current');
    });
    s.nav.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (!first && shell.querySelector('nav').contains(focused)) focused.focus();
    else s.el.querySelector('.ps-dlg-body').focus();
    current = s;
    wanted = null;
    if (s.onShow) s.onShow();
  }

  async function go(s) {
    wanted = s;
    if (s.loaded || !s.load) { show(s); return; }
    try { await s.load(); } catch (err) { console.error('Settings:', err); }
    if (wanted === s) show(s);
  }

  /* ---------- Saving and closing ---------- */
  const run = (s) => new Promise((done) => { s.done = done; $(s.save).click(); });

  let cacheRequest = 0;
  async function refreshPreviewDisk(action) {
    const select = $('preview-disk-limit');
    if (!select) return;
    const status = $('preview-disk-usage');
    const id = ++cacheRequest;
    const button = $('preview-disk-clear');
    button.disabled = true;
    try {
      const info = await window.electron.previewDisk(action, Number(select.value));
      if (id !== cacheRequest) return;
      if (action !== 'clear') select.value = select.dataset.saved = String(info.limit / 1e9);
      select.disabled = false;
      status.textContent = ' ' + (info.used / 1e6).toFixed(1) + ' MB used';
    } catch (error) {
      status.textContent = ' ' + error.message;
      if (action === 'save') throw error;
    } finally {
      if (id === cacheRequest) button.disabled = false;
    }
  }
  function clearPreviewDisk() { return refreshPreviewDisk('clear'); }

  async function save() {
    const select = $('preview-disk-limit');
    if (select && !select.disabled && select.value !== select.dataset.saved) {
      try { await refreshPreviewDisk('save'); }
      catch (err) { window.alert(err.message); return; }
    }
    const others = SECTIONS.filter((s) => s !== current && changed(s) && !$(s.save).hidden);
    const queue = others.length && !changed(current) ? others : [current, ...others];
    saving = true;
    await new Promise((next) => setTimeout(next)); // a click() inside the click being handled is ignored
    // A section that cannot be saved says why and does not call close(): the rest waits there.
    for (const s of queue) {
      if (s !== current) show(s);
      if (s === PERFORMANCE.host && maxSize !== null && $('max-file-size').value !== maxSize) await run(PERFORMANCE);
      await run(s);
    }
    general = null; // saved, or never touched
    leave();
    if (typeof window.showToast === 'function') window.showToast('Settings saved', { type: 'success', duration: 2500 });
  }

  function leave() {
    if (shell.open) shell.close();
    tidyUp();
  }
  function tidyUp() {
    if (!current) return;
    restoreGeneral();
    general = null;
    current = null;
    wanted = null;
    saving = false;
    maxSize = null;
    cacheRequest++;
    if ($('preview-disk-limit')) $('preview-disk-limit').disabled = true;
    PERFORMANCE.done = null;
    SECTIONS.forEach((s) => {
      if (!s.el) return;
      s.loaded = false;
      s.before = null;
      s.done = null;
      s.nav.classList.remove('is-changed');
      if (s.el.hasAttribute('open')) native.close.call(s.el);
    });
  }

  // Upstream calls close() when a section is saved, and after actions such as "Issue
  // certificate"; those must not throw away what was changed elsewhere.
  function closed(s) {
    s.before = null;
    if (s.done) {
      const done = s.done;
      s.done = null;
      done();
    } else if (shell.open) {
      if (SECTIONS.some((o) => o.el && changed(o))) mark();
      else leave();
    }
  }

  function onClick(e) {
    const button = e.target.closest('button');
    if (!button || !current) return;
    if (button.matches('.ps-dlg-close, .ps-dlg-cancel')) {
      e.stopImmediatePropagation();
      e.preventDefault();
      leave();
    } else if (button.id === current.save && !current.done) {
      e.stopImmediatePropagation();
      e.preventDefault();
      save();
    }
  }

  /* ---------- Contents ---------- */
  function retitle(root) {
    for (const [selector, text] of Object.entries(TEXTS)) {
      root.querySelectorAll(selector).forEach((el) => {
        if (text) el.textContent = text;
        else {
          if (el.htmlFor && $(el.htmlFor)) $(el.htmlFor).setAttribute('aria-label', el.textContent.trim());
          el.classList.add('ps-set-gone');
        }
      });
    }
  }

  const heading = (text) => Object.assign(document.createElement('h4'), { textContent: text });
  function fold(title, nodes) {
    const box = document.createElement('details');
    box.className = 'ps-set-more';
    box.append(Object.assign(document.createElement('summary'), { textContent: title }), ...nodes.filter(Boolean));
    return box;
  }
  const row = (id) => $(id) && $(id).closest('.form-group');

  function arrange() {
    const body = (id) => $(id).querySelector('.ps-dlg-body');
    body('settings-dialog').append(...[
      row('ui-theme'), row('path-display-mode'), row('hide-print-status-badge'),
      heading('Model previews'), row('render-color'), row('model-background-color'), row('render-lighting'),
      row('ps-auto-update') && heading('Updates'), row('ps-auto-update'),
      row('ps-usage-counts') && heading('Privacy'), row('ps-usage-counts'),
      fold('Advanced', [row('path-aliases-json'), row('inbox-folder-name')])
    ].filter(Boolean));

    // Performance was a window with a single field.
    const size = row('max-file-size');
    const files = body('file-type-settings-dialog');
    const large = document.createElement('div');
    large.className = 'settings-group';
    size.querySelector('label').textContent = 'Skip files larger than, MB';
    size.querySelector('.setting-description').remove();
    large.append(heading('Large files'), size);
    if (window.electron?.previewDisk) {
      const cache = document.createElement('div');
      cache.className = 'setting-item';
      cache.innerHTML = `
        <label for="preview-disk-limit">Local preview cache</label>
        <select id="preview-disk-limit" disabled>
          <option value="0">Off</option><option value="1">1 GB</option>
          <option value="2" selected>2 GB (default)</option>
          <option value="5">5 GB</option><option value="10">10 GB</option>
        </select>
        <p class="setting-description">Grid snapshots, generated covers and STL and 3MF previews share this limit. Older entries are removed first. Turning this off clears the disk cache.</p>
        <button type="button" class="secondary-button" id="preview-disk-clear">Clear cache</button>
        <span id="preview-disk-usage" role="status"></span>`;
      large.append(heading('Storage'), cache);
      cache.querySelector('#preview-disk-clear')?.addEventListener('click', clearPreviewDisk);
    }
    files.querySelector('.settings-group:has(#scan-exclude-folders)').before(large);

    const ai = body('ai-config-dialog');
    ai.append(fold('Advanced', [row('ai-tag-concurrency'), row('edit-ai-prompt')]));

    const inbox = row('extension-inbox-directory');
    const hint = inbox.querySelector('.setting-description:not([id])');
    hint.setAttribute('data-brand-keep', ''); // the folder really is called that
    hint.textContent = 'Leave empty to use PrintventoryInbox in Downloads or Documents.';
    const docker = ['extension-client-path-prefix', 'extension-container-path-prefix', 'extension-copy-to-nas-path', 'extension-upload-directory'].map(row);
    const mapping = docker[0].previousElementSibling; // "Path mapping (optional, Docker/NAS)"
    if (mapping && mapping.matches('p')) mapping.remove();
    inbox.after(fold('Docker and NAS', docker));

    const legend = files.querySelector('.file-type-thumb-legend');
    if (legend) legend.lastChild.textContent = ' Shown with a picture, the others with a label';
    if ($('scan-stl-home-button')) $('scan-stl-home-button').textContent = 'Scan library folders';

    const tools = $('mcp-server-tools');
    const agent = tools.parentElement;
    agent.append(fold('What the agent can do', [tools]));
  }

  const PERFORMANCE = { save: 'save-performance-settings', host: SECTIONS[2] };

  function takeOver(el, s, showModal) {
    el.showModal = showModal;
    el.close = () => closed(s);
  }

  function build() {
    shell = document.createElement('dialog');
    shell.id = 'ps-settings';
    shell.className = 'modal ps-settings';
    shell.setAttribute('aria-labelledby', 'ps-settings-title');
    shell.innerHTML = '<nav aria-label="Settings sections"><h2 id="ps-settings-title">Settings</h2></nav><div class="ps-set-main"></div>';
    const nav = shell.querySelector('nav');
    const main = shell.querySelector('.ps-set-main');

    SECTIONS.forEach((s) => {
      s.el = $(s.dialog);
      s.before = null;
      s.nav = document.createElement('button');
      s.nav.type = 'button';
      s.nav.className = `ps-set-link${s.apart ? ' is-apart' : ''}`;
      s.nav.innerHTML = `${icon(s.icon)}<span></span>`;
      s.nav.querySelector('span').textContent = s.title;
      s.nav.addEventListener('click', () => go(s));
      nav.append(s.nav);
      s.el.querySelector('.ps-dlg-head :is(h2, h3)').textContent = s.title;
      main.append(s.el);
      takeOver(s.el, s, () => {
        s.loaded = true;
        if (!wanted || wanted === s || !shell.open) show(s);
      });
      // Upstream asks `dialog.open` to learn whether its window is on screen.
      Object.defineProperty(s.el, 'open', { configurable: true, get: () => shell.open && current === s });
    });
    document.body.append(shell);

    const performance = $('performance-settings-dialog');
    takeOver(performance, PERFORMANCE, async () => {
      await go(PERFORMANCE.host);
      $('max-file-size').focus();
    });
    PERFORMANCE.host.onShow = async () => {
      if (maxSize !== null) return;
      refreshPreviewDisk('status');
      const stored = await window.electron.getSetting('maxFileSizeMB').catch(() => null);
      maxSize = String(stored || '50');
      $('max-file-size').value = maxSize;
    };

    SECTIONS[1].onShow = () => { // set on every opening upstream
      ['stl-home-directories-input', 'stl-home-exclude-input'].forEach((id) => { $(id).placeholder = 'Paste a path or choose a folder'; });
    };
    SECTIONS[5].onShow = () => {
      const status = $('extension-inbox-last-status');
      status.textContent = status.textContent.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/, (iso) => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }));
    };

    arrange();
    retitle(shell);

    shell.addEventListener('click', onClick, true);
    ['pointerdown', 'keydown', 'focusin'].forEach((type) => shell.addEventListener(type, remember, true));
    ['input', 'change'].forEach((type) => shell.addEventListener(type, mark));
    shell.addEventListener('click', () => setTimeout(mark));
    shell.addEventListener('submit', (e) => e.preventDefault(), true); // a form must not close its section
    shell.addEventListener('close', () => { if (!shell.open) tidyUp(); });
    // The section inside is a dialog too, and Chromium may offer Escape to it first, where it
    // does nothing (seen when the window is opened from the menu bar).
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented || !shell.open) return;
      if ([...document.querySelectorAll('dialog:modal')].some((d) => d !== shell)) return;
      e.preventDefault();
      leave();
    });
    window.PrintSiloDialogs.keepKeys(shell);
  }

  /* ---------- Around the window ---------- */
  function quietSaving() {
    const toast = window.showToast;
    if (typeof toast === 'function') {
      window.showToast = (text, options) => (saving && options && options.type === 'success' && text !== 'Settings saved' ? undefined : toast(text, options));
    }
    const alert = window.alert;
    window.alert = (text) => { if (!(saving && /saved successfully/i.test(text))) alert.call(window, text); };
  }

  // The command palette's "Open Settings" already looks for a button with this id.
  function gear() {
    const brand = document.querySelector('.sidebar-brand');
    if (!brand || $('settings-button')) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.id = 'settings-button';
    button.className = 'icon-button';
    button.title = `Settings (${/Mac/.test(navigator.platform) ? '⌘' : 'Ctrl+'},)`;
    button.setAttribute('aria-label', 'Settings');
    button.innerHTML = icon('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>');
    button.addEventListener('click', () => go(SECTIONS[0]));
    brand.append(button);
  }

  // Server mode draws its own menu bar in the page: the same sections there, once.
  const dropdown = window.createMenuDropdown;
  if (typeof dropdown === 'function') {
    window.createMenuDropdown = (label, items) => {
      if (label === 'Settings') return dropdown(label, SECTIONS.map((s) => ({ label: s.title, action: () => go(s) })));
      if (label === 'Tools') return dropdown(label, items.filter((item) => !['Browser Extension', 'MCP Server'].includes(item.label)));
      if (label === 'Help') {
        // No Discord or Patreon in the fork, and no address to send logs to.
        return dropdown(label, items.filter((item) => !['Discord', 'Patreon', 'FAQ'].includes(item.label)).map((item) => (item.label !== 'Send Logs' ? item : {
          label: 'Report a Problem',
          action: () => window.electron.openExternal(window.PrintSiloBrand.reportUrl('PrintSilo in a browser'))
        })));
      }
      return dropdown(label, items);
    };
  }

  function init() {
    if (shell || !SECTIONS.every((s) => $(s.dialog) && $(s.dialog).classList.contains('ps-dlg'))) return;
    build();
    quietSaving();
    gear();
    window.PrintSiloSettings = { open: (key) => go(SECTIONS.find((s) => s.key === key) || SECTIONS[0]) };
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
