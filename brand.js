/**
 * PrintSilo brand layer. Upstream Printventory files keep their own wording and links;
 * this one file renames the product, redirects project links and rewrites the Help menu
 * at runtime, so merging new Printventory releases does not touch branding lines.
 *
 * Loaded in two places:
 *   main process:  require('./brand').installMain(require('electron'))
 *   page:          <script src="brand.js"></script> (installs itself)
 */
(function (root, factory) {
  const brand = factory();
  if (typeof module === 'object' && module.exports) module.exports = brand;
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    root.PrintSiloBrand = brand;
    brand.installRenderer();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const NAME = 'PrintSilo';
  const UPSTREAM = 'Printventory';
  const REPO = 'https://github.com/TargiX/PrintSilo';
  const UPSTREAM_REPO = 'https://github.com/TechJeeper/Printventory';

  const BRAND = {
    name: NAME,
    upstreamName: UPSTREAM,
    repo: REPO,
    repoLabel: 'github.com/TargiX/PrintSilo',
    upstreamRepo: UPSTREAM_REPO,
    releasesPage: `${REPO}/releases/latest`,
    releasesApi: { hostname: 'api.github.com', path: '/repos/TargiX/PrintSilo/releases/latest' },
    copyrightHtml: 'Copyright (c) 2026 Printventory (TechJeeper Designs)<br>Copyright (c) 2026 Ilya Moskovkin (PrintSilo)'
  };

  /**
   * Version of a GitHub release ("v3.0.17" -> "3.0.17"), or null when there is nothing to
   * install from it. Windows and Linux builds may lag behind the Mac ones, so there a release
   * counts only once it has a file for that system.
   */
  function releaseVersion(release, platform) {
    const tag = String((release && release.tag_name) || '').replace(/^v/i, '');
    if (!/^\d+\.\d+(\.\d+)?$/.test(tag)) return null;
    const wanted = { win32: /\.exe$/i, linux: /\.(AppImage|deb)$/i }[platform];
    if (wanted && !(release.assets || []).some((a) => wanted.test(a.name))) return null;
    return tag;
  }

  // Phrases that credit the original project keep its name.
  const KEEP = /(?:Based on|fork of|Built on) Printventory|Printventory (?:by|\(TechJeeper|project)/g;

  // Menu paths in upstream messages, as they are in the one Settings window.
  const MOVED = /Settings (?:>|→) (?:AI Config(?:uration)?|File Type(?!s)|Performance|Slicer Path|STL Home|Theme)|Tools → MCP Server(?: → HTTPS \/ SSL)?/g;
  const SECTION = { AI: 'AI tagging', File: 'File types', Performance: 'File types', Slicer: 'Slicers', STL: 'Library folders', Theme: 'General' };
  const newPlace = (path) => (path.startsWith('Tools')
    ? `Settings > ${path.endsWith('SSL') ? 'HTTPS' : 'MCP server'}`
    : `Settings > ${SECTION[path.split(/ (?:>|→) /)[1].split(' ')[0]]}`);
  const outdated = (text) => text.indexOf(UPSTREAM) !== -1 || text.search(MOVED) !== -1;

  function renameText(text) {
    if (typeof text !== 'string' || !outdated(text)) return text;
    const kept = [];
    const masked = text.replace(MOVED, newPlace).replace(KEEP, (m) => { kept.push(m); return `\u0000${kept.length - 1}\u0000`; });
    return masked
      .replace(/Printventory/g, NAME)
      .replace(/\u0000(\d+)\u0000/g, (_, i) => kept[Number(i)]);
  }

  // Project links of the original app that should point at the fork. The plain upstream
  // repository URL is left alone: it is the credit link.
  function mapUrl(url) {
    const s = String(url || '');
    if (/^https?:\/\/(www\.)?printventory\.com\/(public|beta)\.html/i.test(s)) return BRAND.releasesPage;
    if (/^https?:\/\/(www\.)?printventory\.com/i.test(s)) return REPO;
    if (/^https?:\/\/(www\.)?patreon\.com\/Printventory/i.test(s)) return REPO;
    if (/^https?:\/\/discord\.gg\//i.test(s)) return `${REPO}/issues`;
    if (s.startsWith(`${UPSTREAM_REPO}?`) || s.startsWith(`${UPSTREAM_REPO}#`)) return REPO + s.slice(UPSTREAM_REPO.length);
    if (s.startsWith(`${UPSTREAM_REPO}/blob/main/`)) return `${REPO}/blob/printsilo/` + s.slice(`${UPSTREAM_REPO}/blob/main/`.length);
    return s;
  }

  // Help menu: one link to the fork, one credit link to Printventory, no upstream
  // donation or community entries. The managers carry the names of their windows.
  const MENU_LABELS = {
    'Support Printventory': 'PrintSilo on GitHub',
    GitHub: 'Based on Printventory by TechJeeper',
    'Tag Manager': 'Tags',
    'Metadata Manager': 'Designers and Licenses',
    'Filament Manager': 'Filament',
    'Printer Manager': 'Printers',
    'Parts Manager': 'Parts',
    'Backup/Restore': 'Backup',
    'Server Mode Info': 'Server Mode Guide',
    // The fork has no address to send logs to: the window took a description and then failed.
    'Send Logs': 'Report a Problem'
  };
  // The FAQ link led to the page of the repository, one item above the same link.
  const MENU_DROP = new Set(['Discord', 'Patreon', 'FAQ']);

  // Tools: everyday managers first, library chores next, setup and maintenance under
  // Advanced with Purge last and apart. Items a future upstream release adds land in
  // Advanced, so nothing disappears.
  const TOOLS_LAYOUT = [
    ['Print Queue', 'Collections', 'Tags', 'Designers and Licenses', 'Filament', 'Printers', 'Parts'],
    ['De-Dup', 'Organize Library', 'Recently Removed', 'Print Roulette'],
    ['Library Stats', 'Backup']
  ];
  const ADVANCED_LAYOUT = [
    ['Clear New Flag', 'Generate Missing Thumbnails', 'Regenerate Thumbnails', 'Jobs Manager'],
    ['Debug Console'],
    ['Purge Models']
  ];
  const HELP_LAYOUT = [
    ['Quick Start Guide', 'Keyboard Shortcuts', 'Server Mode Guide'],
    ['Report a Problem', 'PrintSilo on GitHub'],
    ['Check for Updates…', 'Based on Printventory by TechJeeper', 'About']
  ];
  // Help held a manager's window and a developer's tool.
  const HELP_TO_TOOLS = new Set(['Library Stats', 'Debug Console']);
  // Both are sections of the Settings window (printsilo-settings.js).
  const IN_SETTINGS = new Set(['Browser Extension', 'MCP Server']);

  /** Items by their place in a layout; the ones it does not name are left over. */
  function sorter(items) {
    const byLabel = new Map();
    const extra = [];
    items.forEach((item) => {
      if (!item || item.type === 'separator' || IN_SETTINGS.has(item.label)) return;
      if (typeof item.label === 'string' && !byLabel.has(item.label)) byLabel.set(item.label, item);
      else extra.push(item);
    });
    const take = (label) => { const item = byLabel.get(label); byLabel.delete(label); return item; };
    return {
      groups: (layout) => layout.map((g) => g.map(take).filter(Boolean)),
      rest: () => [...byLabel.values(), ...extra],
      flat: (gs) => gs.filter((g) => g.length).reduce((out, g) => (out.length ? [...out, { type: 'separator' }, ...g] : g), [])
    };
  }
  function arrangeTools(items) {
    const { groups, rest, flat } = sorter(items);
    const main = groups(TOOLS_LAYOUT);
    const advanced = groups(ADVANCED_LAYOUT);
    advanced.splice(1, 0, rest());
    const advancedItems = flat(advanced);
    const out = flat(main);
    if (advancedItems.length) out.push({ type: 'separator' }, { label: 'Advanced', submenu: advancedItems });
    return out;
  }
  function arrangeHelp(items) {
    const { groups, rest, flat } = sorter(items);
    const main = groups(HELP_LAYOUT);
    main.splice(1, 0, rest());
    return flat(main);
  }
  function helpToTools(items) {
    const menu = (label) => items.find((item) => item && item.label === label && Array.isArray(item.submenu));
    const help = menu('Help');
    const tools = menu('Tools');
    if (!help || !tools) return items;
    const moves = (item) => Boolean(item) && HELP_TO_TOOLS.has(item.label);
    return items.map((item) => (item === help ? { ...help, submenu: help.submenu.filter((i) => !moves(i)) }
      : item === tools ? { ...tools, submenu: [...tools.submenu, ...help.submenu.filter(moves)] } : item));
  }

  // The Settings menu becomes one item with the usual shortcut, in the first menu (on a Mac
  // that is the one named after the app). It opens the window at General, once "Theme".
  function oneSettings(items) {
    const settings = items.find((item) => item && item.label === 'Settings' && Array.isArray(item.submenu));
    const file = items.find((item) => item && item.label === 'File' && Array.isArray(item.submenu));
    const theme = settings && settings.submenu.find((item) => item.label === 'Theme');
    if (!file || !theme) return items;
    const open = { label: 'Settings…', accelerator: 'CmdOrCtrl+,', click: theme.click };
    // On a Mac updates are looked for in the menu named after the app, elsewhere in Help.
    const mac = process.platform === 'darwin';
    const update = checkForUpdates ? [{ label: 'Check for Updates…', click: () => checkForUpdates() }] : [];
    return items.filter((item) => item !== settings).map((item) => {
      if (item === file) return { ...file, submenu: [...(mac ? update : []), open, { type: 'separator' }, ...file.submenu] };
      if (item && item.label === 'Help' && Array.isArray(item.submenu) && !mac) return { ...item, submenu: [...item.submenu, ...update] };
      return item;
    });
  }

  let checkForUpdates = null;
  /** A new issue on GitHub that already says which version and which system. */
  const reportUrl = (about) => `${REPO}/issues/new?body=${encodeURIComponent(`What happened:\n\n\nHow to repeat it:\n\n\n${about}`)}`;
  let report = () => {};

  function brandMenuTemplate(items) {
    if (!Array.isArray(items)) return items;
    items = helpToTools(oneSettings(items));
    const out = [];
    items.forEach((item) => {
      if (!item || typeof item !== 'object') { out.push(item); return; }
      if (MENU_DROP.has(item.label)) return;
      const next = { ...item };
      if (typeof next.label === 'string') next.label = MENU_LABELS[next.label] || renameText(next.label);
      if (Array.isArray(next.submenu)) next.submenu = brandMenuTemplate(next.submenu);
      if (item.label === 'Send Logs') next.click = () => report();
      if (next.label === 'Tools' && Array.isArray(next.submenu)) next.submenu = arrangeTools(next.submenu);
      if (next.label === 'Help' && Array.isArray(next.submenu)) next.submenu = arrangeHelp(next.submenu);
      out.push(next);
    });
    // Dropping entries can leave two separators in a row.
    return out.filter((item, i, arr) => !(item && item.type === 'separator' && arr[i - 1] && arr[i - 1].type === 'separator'));
  }

  function brandDialogOptions(options) {
    if (!options || typeof options !== 'object') return options;
    const next = { ...options };
    ['title', 'message', 'detail', 'checkboxLabel'].forEach((k) => { next[k] = renameText(next[k]); });
    if (Array.isArray(next.buttons)) next.buttons = next.buttons.map(renameText);
    return next;
  }

  function installMain(electron) {
    const { Menu, shell, dialog, app } = electron || {};
    report = () => {
      const system = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' }[process.platform] || process.platform;
      shell.openExternal(reportUrl(`${NAME} ${app.getVersion()}, ${system} ${process.getSystemVersion()} (${process.arch})`));
    };
    try {
      const build = Menu.buildFromTemplate.bind(Menu);
      Menu.buildFromTemplate = (template) => build(brandMenuTemplate(template));
    } catch (e) { console.error('[brand] menu hook failed:', e); }
    try {
      const open = shell.openExternal.bind(shell);
      // Tests press every button and say yes to every question: nothing of that goes to the browser.
      const quiet = process.env.PRINTVENTORY_SUPPRESS_DIALOGS === '1';
      shell.openExternal = (url, options) => (quiet ? Promise.resolve() : open(mapUrl(url), options));
    } catch (e) { console.error('[brand] openExternal hook failed:', e); }
    try {
      ['showMessageBox', 'showMessageBoxSync'].forEach((fn) => {
        const orig = dialog[fn].bind(dialog);
        dialog[fn] = (win, opts) => (opts === undefined
          ? orig(brandDialogOptions(win))
          : orig(win, brandDialogOptions(opts)));
      });
      const showError = dialog.showErrorBox.bind(dialog);
      dialog.showErrorBox = (title, content) => showError(renameText(title), renameText(content));
    } catch (e) { console.error('[brand] dialog hook failed:', e); }
  }

  function installRenderer() {
    // User content (model names, notes, file lists) is never renamed.
    const SKIP = '.file-grid, #model-notes-preview, .notes-preview, .bundle-contents-list, #path-tree-container, textarea, input, script, style, [data-brand-keep]';
    const ATTRS = ['title', 'alt', 'aria-label', 'placeholder'];

    const brandElement = (el) => {
      if (el.classList && el.classList.contains('tos-copyright')) {
        if (el.dataset.branded !== '1') { el.innerHTML = BRAND.copyrightHtml; el.dataset.branded = '1'; }
        return;
      }
      if (el.id === 'website-link' && el.textContent !== BRAND.repoLabel) el.textContent = BRAND.repoLabel;
      ATTRS.forEach((a) => {
        const v = el.getAttribute && el.getAttribute(a);
        if (v && v.indexOf(UPSTREAM) !== -1) el.setAttribute(a, renameText(v));
      });
    };

    const brandTree = (rootNode) => {
      if (!rootNode) return;
      if (rootNode.nodeType === 3) {
        const p = rootNode.parentElement;
        if (p && !p.closest(SKIP) && outdated(rootNode.nodeValue)) {
          rootNode.nodeValue = renameText(rootNode.nodeValue);
        }
        return;
      }
      if (rootNode.nodeType !== 1 || rootNode.closest(SKIP)) return;
      brandElement(rootNode);
      rootNode.querySelectorAll('.tos-copyright, #website-link, [title], [alt], [aria-label], [placeholder]').forEach((el) => {
        if (!el.closest(SKIP)) brandElement(el);
      });
      if (!outdated(rootNode.textContent)) return;
      const walker = document.createTreeWalker(rootNode, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (!outdated(n.nodeValue)) continue;
        const p = n.parentElement;
        if (p && p.closest(SKIP)) continue;
        n.nodeValue = renameText(n.nodeValue);
      }
    };

    ['alert', 'confirm', 'prompt'].forEach((fn) => {
      const orig = window[fn];
      if (typeof orig !== 'function') return;
      window[fn] = function (message, ...rest) { return orig.call(window, renameText(message), ...rest); };
    });

    const brandHead = () => {
      if (document.title.indexOf(UPSTREAM) !== -1) document.title = renameText(document.title);
      document.querySelectorAll('meta[name="apple-mobile-web-app-title"], meta[name="application-name"]').forEach((m) => {
        m.setAttribute('content', renameText(m.getAttribute('content') || ''));
      });
    };

    const start = () => {
      brandHead();
      brandTree(document.body);
      new MutationObserver((records) => {
        for (const r of records) {
          if (r.type === 'characterData') { brandTree(r.target); continue; }
          if (r.type === 'attributes') { if (r.target.closest && !r.target.closest(SKIP)) brandElement(r.target); continue; }
          r.addedNodes.forEach(brandTree);
        }
      }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
      const titleEl = document.querySelector('title');
      if (titleEl) new MutationObserver(brandHead).observe(titleEl, { childList: true, characterData: true, subtree: true });

      // About: the credit link opens the original project; the website link opens the fork
      // (also in server mode, where links open in the browser without the main-process map).
      document.addEventListener('click', (e) => {
        const link = e.target.closest && e.target.closest('#upstream-link, #website-link');
        if (!link) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        const url = link.id === 'upstream-link' ? UPSTREAM_REPO : REPO;
        if (window.electron && typeof window.electron.openExternal === 'function') window.electron.openExternal(url);
        else window.open(url, '_blank', 'noopener');
      }, true);
    };

    brandHead();
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
  }

  /** The menu item is there only in a copy that can look for updates (printsilo-update.js). */
  const setCheckForUpdates = (run) => { checkForUpdates = run; };

  return { ...BRAND, BRAND, setCheckForUpdates, releaseVersion, renameText, mapUrl, reportUrl, brandMenuTemplate, installMain, installRenderer };
});
