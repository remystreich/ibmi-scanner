/**
 * Liens vers le wiki, ajoutés à la volée dans l'interface du scanner :
 *  - un bloc « Documentation (wiki) » dans le tiroir, selon le type réel de l'objet ;
 *  - les termes reconnus dans les descriptions deviennent cliquables.
 * Les pages et les termes se règlent dans terms.json.
 */
(async function () {
  'use strict';

  let config;
  try {
    const res = await fetch('/wiki-links/terms.json', { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    config = await res.json();
  } catch (err) {
    console.warn('Liens wiki désactivés : terms.json illisible.', err);
    return;
  }

  const wiki = await window.wikiMap;

  const TEXTS = '.drawer-text, .field-text, .tree-card-desc';
  const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const terms = [];
  for (const t of config.terms) {
    for (const word of t.words) {
      terms.push({ page: t.page, length: word.length,
        // Mot entier : « CL » n'est pas repéré dans « client »
        source: `(?<![\\p{L}\\p{N}_@#$-])${escapeRegExp(word)}(?![\\p{L}\\p{N}_@#$-])`,
        flags: t.caseSensitive ? 'u' : 'iu' });
    }
  }
  terms.sort((a, b) => b.length - a.length); // « SQL embarqué » avant « SQL »
  for (const t of terms) t.regex = new RegExp(t.source, t.flags + 'g');

  function makeLink(label, page) {
    const url = wiki.url(page);
    if (!url) return document.createTextNode(label); // identifiant inconnu : texte sans lien
    const a = document.createElement('a');
    a.className = 'wiki-link';
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.title = 'Documentation du wiki';
    a.textContent = label;
    // Sans cela, le clic replierait aussi la carte qui contient le lien
    a.addEventListener('click', (ev) => ev.stopPropagation());
    return a;
  }

  /** Le texte vient de l'IBM i : il n'est manipulé qu'en nœuds texte, jamais en HTML. */
  function linkTextNode(node) {
    const text = node.nodeValue;
    const found = [];
    for (const t of terms) {
      for (const m of text.matchAll(t.regex)) {
        const start = m.index;
        const end = start + m[0].length;
        if (!found.some((f) => start < f.end && end > f.start)) found.push({ start, end, page: t.page });
      }
    }
    if (!found.length) return;
    found.sort((a, b) => a.start - b.start);
    const parts = document.createDocumentFragment();
    let last = 0;
    for (const f of found) {
      parts.append(text.slice(last, f.start), makeLink(text.slice(f.start, f.end), f.page));
      last = f.end;
    }
    parts.append(text.slice(last));
    node.replaceWith(parts);
  }

  function linkTexts() {
    for (const el of document.querySelectorAll(TEXTS)) {
      if (el.dataset.wikiDone) continue;
      el.dataset.wikiDone = '1';
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const nodes = [];
      while (walker.nextNode()) if (!walker.currentNode.parentElement.closest('a')) nodes.push(walker.currentNode);
      nodes.forEach(linkTextNode);
    }
  }

  /** Clés d'un objet, de la plus précise à la plus générale. */
  function objectKeys(o) {
    const m = o.meta || {};
    const attr = String(m.objAttribute || '').toUpperCase();
    const sqlType = String(m.sqlObjectType || '').toUpperCase();
    const otype = String(m.objType || o.otype || '').toUpperCase();
    const keys = [attr, sqlType, otype];
    // Sans métadonnées, seule la catégorie des fichiers est fiable
    if (!attr && ['PF', 'LF', 'DSPF', 'PRTF'].includes(o.type)) keys.push(o.type);
    return keys.filter(Boolean);
  }

  function addDrawerBlock() {
    const head = document.getElementById('drawerHead');
    // « state » et « model » sont les variables globales de l'interface
    if (!state.drawer.open || !model || !head.firstElementChild || head.querySelector('.wiki-block')) return;
    const o = model.objects.get(state.drawer.name);
    if (!o) return;
    const links = new Map();
    for (const key of objectKeys(o)) {
      for (const link of config.types[key] || []) if (!links.has(link.page)) links.set(link.page, link.label);
    }
    if (!links.size) return;
    const block = document.createElement('div');
    block.className = 'wiki-block';
    block.append('Documentation (wiki) : ');
    for (const [page, label] of links) block.append(makeLink(label, page));
    head.append(block);
  }

  const style = document.createElement('style');
  style.textContent = `
    a.wiki-link { color: #1d4ed8; text-decoration: underline dotted; }
    .wiki-block { margin-top: 8px; font-size: 12px; display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
    .wiki-block a.wiki-link { background: #dbeafe; color: #1e3a8a; border-radius: 12px; padding: 2px 10px; text-decoration: none; }
    :root[data-theme="dark"] a.wiki-link { color: #93c5fd; }
    :root[data-theme="dark"] .wiki-block a.wiki-link { background: #1e3a8a; color: #dbeafe; }
  `;
  document.head.append(style);

  // L'interface reconstruit son contenu en permanence : on repasse après chaque changement
  const observer = new MutationObserver(update);
  function update() {
    observer.disconnect();
    try {
      addDrawerBlock();
      linkTexts();
    } finally {
      observer.observe(document.body, { childList: true, subtree: true });
    }
  }
  update();
})();
