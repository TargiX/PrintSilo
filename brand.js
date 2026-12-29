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

  function renameText(text) {
    if (typeof text !== 'string' || text.indexOf(UPSTREAM) === -1) return text;
    const kept = [];
    const masked = text.replace(KEEP, (m) => { kept.push(m); return `\u0000${kept.length - 1}\u0000`; });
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
  // donation or community entries.
  const MENU_LABELS = {
    'Support Printventory': 'PrintSilo on GitHub',
    GitHub: 'Based on Printventory by TechJeeper'
  };
  const MENU_DROP = new Set(['Discord', 'Patreon']);

  // Tools: everyday managers first, library chores next, setup and maintenance under
  // Advanced with Purge last and apart. Items a future upstream release adds land in
  // Advanced, so nothing disappears.
  const TOOLS_LAYOUT = [
    ['Print Queue', 'Collections', 'Tag Manager', 'Filament Manager', 'Printer Manager', 'Parts Manager'],
    ['De-Dup', 'Organize Library', 'Recently Removed', 'Print Roulette'],
    ['Backup/Restore']
  ];
  const ADVANCED_LAYOUT = [
    ['Clear New Flag', 'Generate Missing Thumbnails', 'Regenerate Thumbnails', 'Metadata Manager', 'Jobs Manager'],
    ['Browser Extension', 'MCP Server'],
    ['Purge Models']
  ];

  function arrangeTools(items) {
    const byLabel = new Map();
    const extra = [];
    items.forEach((item) => {
      if (!item || item.type === 'separator') return;
      if (typeof item.label === 'string' && !byLabel.has(item.label)) byLabel.set(item.label, item);
      else extra.push(item);
    });
    const take = (label) => { const item = byLabel.get(label); byLabel.delete(label); return item; };
    const groups = (layout) => layout.map((g) => g.map(take).filter(Boolean));
    const main = groups(TOOLS_LAYOUT);
    const advanced = groups(ADVANCED_LAYOUT);
    advanced.splice(advanced.length - 1, 0, [...byLabel.values(), ...extra]);
    const flat = (gs) => gs.filter((g) => g.length).reduce((out, g) => (out.length ? [...out, { type: 'separator' }, ...g] : g), []);
    const advancedItems = flat(advanced);
    const out = flat(main);
    if (advancedItems.length) out.push({ type: 'separator' }, { label: 'Advanced', submenu: advancedItems });
    return out;
  }

  function brandMenuTemplate(items) {
    if (!Array.isArray(items)) return items;
    const out = [];
    items.forEach((item) => {
      if (!item || typeof item !== 'object') { out.push(item); return; }
      if (MENU_DROP.has(item.label)) return;
      const next = { ...item };
      if (typeof next.label === 'string') next.label = MENU_LABELS[next.label] || renameText(next.label);
      if (Array.isArray(next.submenu)) next.submenu = brandMenuTemplate(next.submenu);
      if (next.label === 'Tools' && Array.isArray(next.submenu)) next.submenu = arrangeTools(next.submenu);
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
    const { Menu, shell, dialog } = electron || {};
    try {
      const build = Menu.buildFromTemplate.bind(Menu);
      Menu.buildFromTemplate = (template) => build(brandMenuTemplate(template));
    } catch (e) { console.error('[brand] menu hook failed:', e); }
    try {
      const open = shell.openExternal.bind(shell);
      shell.openExternal = (url, options) => open(mapUrl(url), options);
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
        if (p && !p.closest(SKIP) && rootNode.nodeValue.indexOf(UPSTREAM) !== -1) {
          rootNode.nodeValue = renameText(rootNode.nodeValue);
        }
        return;
      }
      if (rootNode.nodeType !== 1 || rootNode.closest(SKIP)) return;
      brandElement(rootNode);
      rootNode.querySelectorAll('.tos-copyright, #website-link, [title], [alt], [aria-label], [placeholder]').forEach((el) => {
        if (!el.closest(SKIP)) brandElement(el);
      });
      if (rootNode.textContent.indexOf(UPSTREAM) === -1) return;
      const walker = document.createTreeWalker(rootNode, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (n.nodeValue.indexOf(UPSTREAM) === -1) continue;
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

  return { ...BRAND, BRAND, releaseVersion, renameText, mapUrl, brandMenuTemplate, installMain, installRenderer };
});
