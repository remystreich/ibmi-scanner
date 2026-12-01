/**
 * Onglet « Code » du tiroir : source en lecture seule, avec correspondances :
 *  - un nom d'objet du scan ouvre cet objet ;
 *  - un mot-clé connu renvoie vers le wiki ;
 *  - un clic sur un autre identifiant surligne toutes ses occurrences.
 * Le texte vient de l'IBM i : il n'est inséré qu'en nœuds texte, jamais en HTML.
 */
(function () {
  'use strict';

  const cache = new Map();   // sources lus, en mémoire de la page uniquement
  const chosen = new Map();  // dernier emplacement affiché pour chaque objet
  const modules = new Map(); // sources des modules ILE déjà recherchés
  let keywords = {};
  let wiki = null;
  let ticket = 0;

  const ready = fetch('/source-viewer/keywords.json', { cache: 'no-store' })
    .then((r) => r.json())
    .then(async (c) => {
      wiki = await window.wikiMap;
      for (const group of c.keywords) if (wiki.url(group.page)) for (const w of group.words) keywords[w] = group.page;
    })
    .catch((err) => console.warn('Mots-clés du wiki indisponibles.', err));

  // Identifiants IBM i, y compris les mots composés du full free (DCL-F, END-PROC, CTL-OPT)
  const TOKEN = /(?:DCL|END|CTL)-[A-Za-z]+|[A-Za-z@#$_À-ÿ][A-Za-z0-9@#$_À-ÿ]*/gi;

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  };

  function codeLine(text, currentName) {
    const cell = el('td', 'src-text');
    let last = 0;
    for (const m of text.matchAll(TOKEN)) {
      const word = m[0];
      const upper = word.toUpperCase();
      cell.append(text.slice(last, m.index));
      let node;
      if (upper !== currentName && model.objects.has(upper)) {
        node = el('button', 'src-token src-object', word);
        node.type = 'button';
        node.dataset.goto = upper; // navigation déjà gérée par le tiroir
        const o = model.objects.get(upper);
        node.title = `Ouvrir ${upper} (${o.badge})${o.text ? ' : ' + o.text : ''}`;
      } else if (Object.prototype.hasOwnProperty.call(keywords, upper)) {
        node = el('a', 'src-token src-keyword', word);
        node.href = wiki.url(keywords[upper]);
        node.target = '_blank';
        node.rel = 'noopener noreferrer';
        node.title = 'Documentation du wiki';
      } else {
        node = el('span', 'src-token', word);
      }
      node.dataset.word = upper;
      cell.append(node);
      last = m.index + word.length;
    }
    cell.append(text.slice(last));
    return cell;
  }

  function showSource(zone, source, currentName) {
    window.shownSource = source; // lu par le panneau IA, si l'utilisateur coche « Inclure le code affiché »
    const title = el('div', 'muted', `${source.library}/${source.file}(${source.member}) · ${source.lines.length} lignes · lecture seule`);
    const tools = el('div', 'fields-toolbar');
    const search = el('input');
    search.type = 'text';
    search.placeholder = 'Chercher dans le code (Entrée : occurrence suivante)';
    search.setAttribute('aria-label', 'Chercher dans le code');
    const count = el('span', 'muted');
    tools.append(search, count);

    const table = el('table', 'src-table');
    const tbody = table.createTBody();
    for (const line of source.lines) {
      const tr = tbody.insertRow();
      tr.append(el('td', 'src-seq', line.seq.toFixed(2)), codeLine(line.text, currentName));
    }
    const wrap = el('div', 'src-wrap');
    wrap.append(table);

    let hits = [];
    let index = -1;
    search.addEventListener('input', () => {
      const q = search.value.trim().toUpperCase();
      hits = [];
      index = -1;
      Array.from(tbody.rows).forEach((tr, i) => {
        const hit = !!q && source.lines[i].text.toUpperCase().includes(q);
        tr.classList.toggle('src-hit', hit);
        if (hit) hits.push(tr);
      });
      count.textContent = q ? `${hits.length} ligne(s)` : '';
    });
    search.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter' || !hits.length) return;
      index = (index + (ev.shiftKey ? hits.length - 1 : 1)) % hits.length;
      hits[index].scrollIntoView({ block: 'center' });
      count.textContent = `${index + 1} / ${hits.length}`;
    });
    tbody.addEventListener('click', (ev) => {
      const token = ev.target.closest('span.src-token');
      if (!token) return;
      const word = token.dataset.word;
      const off = token.classList.contains('src-same');
      for (const n of tbody.querySelectorAll('.src-token')) n.classList.toggle('src-same', !off && n.dataset.word === word);
    });

    zone.replaceChildren(title, tools,
      ...(source.truncated ? [el('div', 'warn-line', 'Source tronqué à 20 000 lignes.')] : []),
      el('div', 'src-help', 'Bleu : objet du scan (clic pour l\'ouvrir). Souligné : page du wiki. Autre mot : clic pour surligner ses occurrences.'),
      wrap);
  }

  window.renderCodeTab = async function (body, o) {
    const mine = ++ticket;
    const current = () => mine === ticket && state.drawer.open && state.drawer.name === o.name && state.drawer.tab === 'code';
    await ready;
    if (!current()) return;

    const meta = o.meta || {};
    const key = `${meta.library || o.library || ''}/${o.name}/${meta.objType || o.otype || ''}`;
    const start = chosen.get(key)
      || { library: meta.sourceLibrary || '', file: meta.sourceFile || '', member: meta.sourceMember || '' };

    const form = el('form', 'src-form');
    const inputs = {};
    for (const [name, label] of [['library', 'Bibliothèque'], ['file', 'Fichier source'], ['member', 'Membre']]) {
      const wrapper = el('label', null, label);
      const input = el('input');
      input.type = 'text';
      input.maxLength = 10;
      input.required = true;
      input.value = start[name] || (name === 'member' ? o.name : '');
      inputs[name] = input;
      wrapper.append(input);
      form.append(wrapper);
    }
    const submit = el('button', 'btn primary', 'Afficher');
    const wide = el('button', 'btn light', 'Élargir');
    wide.type = 'button';
    wide.addEventListener('click', () => {
      const root = document.documentElement.style;
      const narrow = wide.textContent === 'Rétrécir';
      root.setProperty('--drawer-w', narrow ? '480px' : Math.floor(window.innerWidth * 0.75) + 'px');
      wide.textContent = narrow ? 'Élargir' : 'Rétrécir';
    });
    form.append(submit, wide);

    const choices = el('div', 'link-list');
    const zone = el('div');
    body.replaceChildren(form, choices, zone);

    const message = (text, className = 'muted') => zone.replaceChildren(el('div', className, text));
    const failure = (err) => {
      message(err.message, 'err-line');
      if (err.code === 'NO_CREDENTIALS') {
        const connect = el('button', 'btn primary', 'Se connecter');
        connect.addEventListener('click', openConnModal);
        zone.append(connect);
      }
    };
    const offline = !conn.sessionId && !conn.password && !serverConfig.mock;

    async function load(target) {
      const wanted = {};
      for (const k of ['library', 'file', 'member']) wanted[k] = String(target[k]).trim().toUpperCase();
      const id = `${(dataset && dataset.host) || ''}/${wanted.library}/${wanted.file}/${wanted.member}`;
      const request = ++ticket;
      const stillWanted = () => request === ticket && body.contains(zone);
      if (cache.has(id)) { chosen.set(key, wanted); showSource(zone, cache.get(id), o.name); return; }
      message('Lecture du source…');
      try {
        const source = await apiWithSession('/api/source', { ...wanted });
        cache.set(id, source);
        chosen.set(key, wanted);
        if (stillWanted()) showSource(zone, source, o.name);
      } catch (err) {
        if (stillWanted()) failure(err);
      }
    }

    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      load({ library: inputs.library.value, file: inputs.file.value, member: inputs.member.value });
    });

    if (offline) {
      failure(Object.assign(new Error('Le code est lu en direct sur l\'IBM i : connectez-vous (le JSON ne le contient pas).'), { code: 'NO_CREDENTIALS' }));
      return;
    }
    if (start.library && start.file && start.member) { load(start); return; }

    const objType = meta.objType || o.otype;
    if ((objType !== '*PGM' && objType !== '*SRVPGM') || !meta.library) {
      message('Le scan n\'indique pas où est ce source : saisissez son emplacement ci-dessus.');
      return;
    }
    message('Recherche du source dans les modules du programme…');
    try {
      let sources = modules.get(key);
      if (!sources) {
        sources = (await apiWithSession('/api/source/locate', { library: meta.library, program: o.name })).sources;
        modules.set(key, sources);
      }
      if (!current()) return;
      if (!sources.length) { message('Aucun fichier source trouvé : saisissez son emplacement ci-dessus.'); return; }
      const pick = (s) => {
        for (const k of Object.keys(inputs)) inputs[k].value = s[k];
        load(s);
      };
      if (sources.length > 1) {
        for (const s of sources) {
          const button = el('button', 'btn light', `${s.file}(${s.member})`);
          button.type = 'button';
          button.addEventListener('click', () => pick(s));
          choices.append(button);
        }
      }
      pick(sources[0]);
    } catch (err) {
      if (current()) failure(err);
    }
  };
})();
