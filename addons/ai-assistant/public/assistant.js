/**
 * Chat avec Claude, ancré à droite de l'interface.
 * Claude demande les données du scan par des outils exécutés ici : chaque consultation s'affiche
 * dans la discussion. Hôte, profil, propriétaires et mot de passe ne font partie d'aucun outil.
 * Les réponses sont insérées en texte, jamais en HTML.
 */
(function () {
  'use strict';

  const LIMIT = 100;
  const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  };
  const capped = (items) => ({ total: items.length, elements: items.slice(0, LIMIT), tronque: items.length > LIMIT });

  /* ---------- Outils : lecture du scan affiché ---------- */

  function requireScan() {
    if (!model || !dataset) throw new Error('Aucun scan chargé : l\'utilisateur doit scanner ou importer un JSON.');
  }

  const summary = (o) => ({ nom: o.name, type: o.badge, bibliotheque: o.library || '', description: o.text || '' });

  async function wikiLinksFor(o) {
    const wiki = await window.wikiMap;
    const types = (await (await fetch('/wiki-links/terms.json', { cache: 'no-store' })).json()).types;
    const m = o.meta || {};
    const links = new Map();
    for (const key of [m.objAttribute, m.sqlObjectType, m.objType || o.otype].filter(Boolean)) {
      for (const l of types[key.toUpperCase()] || []) if (wiki.url(l.page)) links.set(wiki.url(l.page), l.label);
    }
    return [...links].map(([url, label]) => ({ titre: label, url }));
  }

  let shareCode; // case à cocher, créée plus bas

  const tools = {
    chercher_objets({ texte = '', type = '' }) {
      requireScan();
      const q = String(texte).trim().toUpperCase();
      const t = String(type).trim().toUpperCase();
      const found = [...model.objects.values()].filter((o) => {
        const m = o.meta || {};
        return (!q || o.name.toUpperCase().includes(q) || String(o.text || '').toUpperCase().includes(q))
          && (!t || [o.type, o.badge, m.objAttribute, m.objType].some((v) => String(v || '').toUpperCase() === t));
      });
      return capped(found.map(summary));
    },
    async detail_objet({ nom }) {
      requireScan();
      const name = String(nom || '').trim().toUpperCase();
      const o = model.objects.get(name);
      if (!o) throw new Error('Objet absent du scan : ' + name);
      const m = o.meta || {};
      const program = model.pgms.get(name);
      return {
        ...summary(o),
        typeObjet: m.objType || o.otype || '', attribut: m.objAttribute || '', typeSql: m.sqlObjectType || '',
        source: m.sourceMember ? `${m.sourceLibrary}/${m.sourceFile}(${m.sourceMember})` : '',
        utilisePar: capped((model.reverse.get(name) || []).map((c) => ({ nom: c.from, usage: usageText(c.usages) }))),
        references: capped(program ? [...program.refs.values()].map((r) => ({ nom: r.target, usage: usageText([...r.usages]) })) : []),
        pagesWiki: await wikiLinksFor(o)
      };
    },
    contexte_affiche() {
      requireScan();
      return {
        bibliotheques: dataset.libraries || model.libraries || [],
        lignesDsppgmref: (dataset.pgmref || []).length,
        recherche: state.search.trim(),
        objetAffiche: (state.drawer.open ? state.drawer.name : state.selectedName) || '',
        ongletOuvert: state.drawer.open ? state.drawer.tab : ''
      };
    },
    lire_code_affiche() {
      if (!shareCode.checked) throw new Error('Partage du code non autorisé : l\'utilisateur doit cocher « Partager le code ouvert ».');
      const source = window.shownSource;
      if (!source || !document.querySelector('#drawerBody .src-table')) throw new Error('Aucun code ouvert dans l\'onglet Code.');
      const lines = source.lines.slice(0, 1500).map((l) => l.text).join('\n');
      return { source: `${source.library}/${source.file}(${source.member})`, lignes: source.lines.length, tronque: source.lines.length > 1500, code: lines };
    }
  };

  async function runTool(call) {
    try {
      if (!Object.prototype.hasOwnProperty.call(tools, call.name)) throw new Error('Outil inconnu.');
      return { id: call.id, content: JSON.stringify(await tools[call.name](call.input || {})) };
    } catch (err) {
      return { id: call.id, content: err.message, isError: true };
    }
  }

  /** Noms propres à ton environnement (bibliothèques, objets, machine, profil) : interdits dans un signalement. */
  function forbiddenWords() {
    if (!dataset) return [conn.host, conn.user].filter(Boolean);
    const system = /^(Q.*|SYS.*|\*.*)$/;
    const own = (lib) => lib && !system.test(lib);
    const objects = model ? [...model.objects.values()].filter((o) => own(o.library)).map((o) => o.name) : [];
    return [...new Set([...(dataset.libraries || []).filter(own), ...objects, dataset.host || '', conn.host || '', conn.user || ''])]
      .filter((w) => w.length >= 3).slice(0, 20000);
  }

  /* ---------- Affichage ---------- */

  const LABELS = {
    chercher_objets: (i) => `Recherche dans le scan : ${[i.texte, i.type].filter(Boolean).join(' · ') || 'tous les objets'}`,
    detail_objet: (i) => `Consulte l'objet ${i.nom}`,
    contexte_affiche: () => 'Regarde ce que tu affiches',
    lire_code_affiche: () => 'Demande le code ouvert',
    lire_page_wiki: (d) => 'Lit le wiki : ' + d,
    lire_signalements: (d) => 'Vérifie les manques déjà signalés (' + d + ')',
    signaler_manque: (d) => d
  };

  const link = (url, label) => el('a', { href: url, target: '_blank', rel: 'noopener noreferrer', textContent: label });

  /** Texte brut ; seuls les blocs de code et les adresses du dépôt du wiki sont mis en forme. */
  function render(text) {
    const box = el('div');
    String(text).split(/```[\w-]*\n?/).forEach((part, i) => {
      if (!part) return;
      if (i % 2) { box.append(el('pre', { textContent: part.replace(/\n$/, '') })); return; }
      const span = el('span');
      part.split(/(https:\/\/github\.com\/dylan-bialade\/wiki-ibm\/[^\s)\]>"'`]*[^\s)\]>"'`.,;:])/).forEach((piece, j) => {
        span.append(j % 2 ? link(piece, piece.replace(/^.*\/blob\/[^/]+\//, '')) : piece);
      });
      box.append(span);
    });
    return box;
  }

  const thread = el('div', { className: 'ai-thread' });
  const scrollDown = () => { thread.scrollTop = thread.scrollHeight; };
  const add = (node) => { thread.append(node); scrollDown(); return node; };
  const addMessage = (who, text) => add(el('div', { className: 'ai-message ai-' + who }, who === 'claude' ? render(text) : text));
  const addStep = (text, url) => {
    const node = el('div', { className: 'ai-step', textContent: '● ' + text });
    if (url) node.append(' ', link(url, 'Voir manquant.md'));
    return add(node);
  };

  const keyNotice = el('div', { className: 'ai-notice', hidden: true });
  const keyNoticeText = el('div');
  const keyOpen = el('button', { type: 'button', className: 'btn primary', textContent: 'Ajouter ma clé API' });
  keyNotice.append(keyNoticeText, keyOpen);

  const question = el('textarea', { className: 'ai-question', placeholder: 'Pose ta question sur le scan ou le wiki… (Entrée pour envoyer, Maj+Entrée : nouvelle ligne)', rows: 3 });
  question.setAttribute('aria-label', 'Question à Claude');
  shareCode = el('input', { type: 'checkbox' });
  const chip = el('span', { className: 'ai-chip' });
  const send = el('button', { type: 'button', className: 'btn primary', textContent: 'Envoyer' });
  const reset = el('button', { type: 'button', className: 'btn light', textContent: 'Nouvelle discussion' });
  const close = el('button', { type: 'button', className: 'btn light', textContent: 'Fermer' });

  const panel = el('aside', { id: 'aiPanel', hidden: true },
    el('div', { className: 'ai-head' }, el('strong', { textContent: 'Claude' }), el('div', { className: 'ai-row' }, reset, close)),
    el('div', { className: 'ai-warning', textContent: 'Tes messages et les données que Claude consulte (affichées ci-dessous au fil de la discussion) sont envoyés à Anthropic. Vérifie que tu en as le droit. Claude peut ajouter sans relecture un manque dans le fichier public docs/manquant.md du wiki.' }),
    keyNotice, thread,
    el('div', { className: 'ai-compose' }, question,
      el('div', { className: 'ai-row' }, chip, el('label', {}, shareCode, ' Partager le code ouvert'), send)));
  panel.setAttribute('aria-label', 'Chat avec Claude');
  document.body.append(panel);

  /* ---------- Discussion ---------- */

  let conversationId = '';
  let busy = false;
  let ready = false;

  async function call(path, body) {
    const res = await fetch(path, body === undefined ? undefined
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json();
    if (!res.ok) throw Object.assign(new Error(data.error || res.statusText), { code: data.code });
    return data;
  }

  function updateChip() {
    const name = state.drawer.open ? state.drawer.name : state.selectedName;
    chip.textContent = !model ? 'Aucun scan chargé' : name ? 'Objet affiché : ' + name : 'Scan chargé';
  }

  function setBusy(value) {
    busy = value;
    send.disabled = busy || !ready;
    reset.disabled = busy;
  }

  async function ask() {
    const text = question.value.trim();
    if (!text || busy || !ready) return;
    setBusy(true);
    question.value = '';
    addMessage('user', text);
    const waiting = addStep('Claude réfléchit…');
    const show = (step) => thread.insertBefore(step, waiting);
    try {
      let res = await call('/api/ai/chat', { conversationId, question: text, forbidden: forbiddenWords() });
      for (;;) {
        conversationId = res.conversationId;
        for (const s of res.steps) show(addStep(LABELS[s.outil](s.detail), s.url));
        if (res.done) break;
        const toolResults = [];
        for (const toolCall of res.toolCalls) {
          const result = await runTool(toolCall);
          show(addStep(LABELS[toolCall.name](toolCall.input) + (result.isError ? ' (refusé : ' + result.content + ')' : '')));
          toolResults.push(result);
        }
        scrollDown();
        res = await call('/api/ai/chat', { conversationId, toolResults, forbidden: forbiddenWords() });
      }
      waiting.remove();
      addMessage('claude', res.answer || '(réponse sans texte)');
    } catch (err) {
      waiting.remove();
      addMessage('error', err.message);
      question.value = text;
      if (err.code === 'AI_EXPIRED') conversationId = '';
      if (err.code === 'AI_NO_KEY' || err.code === 'AI_AUTH') refreshKeyState();
    } finally {
      setBusy(false);
      question.focus();
    }
  }

  send.addEventListener('click', ask);
  question.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); ask(); }
    ev.stopPropagation(); // les raccourcis de l'interface ne doivent pas réagir à la saisie
  });
  reset.addEventListener('click', () => { conversationId = ''; thread.replaceChildren(); question.focus(); });

  /* ---------- Clé API : encart de la fenêtre de connexion ---------- */

  const keyInput = el('input', { id: 'fApiKey', type: 'password', placeholder: 'sk-ant-…', autocomplete: 'new-password' });
  const keySave = el('button', { type: 'button', className: 'btn light', textContent: 'Enregistrer la clé' });
  const keyDrop = el('button', { type: 'button', className: 'btn light', textContent: 'Supprimer' });
  const keyState = el('div', { className: 'help', role: 'status' });
  const keyLabel = el('label', { textContent: 'Clé API Claude (nécessaire pour le chat)', htmlFor: 'fApiKey' });
  document.querySelector('#connForm .modal-body').append(el('div', { className: 'form-row ai-key' },
    keyLabel, el('div', { className: 'ai-row' }, keyInput, keySave, keyDrop), keyState,
    el('div', { className: 'help', textContent: 'Enregistrée en clair dans le fichier .env de ce site (ignoré par Git) et utilisée par toute personne qui ouvre ce site sur cette installation ; en enregistrer une autre la remplace. Usage facturé sur le compte Anthropic de la clé.' })));

  function showKeyState(s) {
    ready = s.installed && s.hasKey;
    keyState.textContent = s.hasKey ? 'Une clé est enregistrée dans le .env.' : 'Aucune clé enregistrée.';
    keyNotice.hidden = ready;
    keyNoticeText.textContent = !s.installed ? 'Le SDK Anthropic n\'est pas installé : lance « npm install ».' : 'Pour utiliser le chat, ajoute ta clé API Claude.';
    keyOpen.hidden = !s.installed;
    setBusy(busy);
  }

  async function refreshKeyState() {
    try { showKeyState(await call('/api/ai/status')); } catch (err) { keyState.textContent = err.message; }
  }

  async function saveKey(apiKey) {
    try {
      showKeyState(await call('/api/ai/key', { apiKey }));
      conversationId = '';
      thread.replaceChildren();
    } catch (err) {
      keyState.textContent = err.message;
    }
  }
  function submitKey() {
    const key = keyInput.value.trim();
    keyInput.value = '';
    if (key) saveKey(key);
  }
  keySave.addEventListener('click', submitKey);
  keyDrop.addEventListener('click', () => {
    keyInput.value = '';
    if (window.confirm('Supprimer la clé API du fichier .env ?')) saveKey('');
  });
  keyInput.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); submitKey(); } });
  document.getElementById('connForm').addEventListener('submit', submitKey); // « Scanner » enregistre aussi la clé saisie
  keyOpen.addEventListener('click', () => { openConnModal(); setTimeout(() => keyInput.focus(), 60); });
  new MutationObserver(() => {
    if (document.getElementById('connModal').classList.contains('show')) refreshKeyState();
    else keyInput.value = '';
  }).observe(document.getElementById('connModal'), { attributes: true, attributeFilter: ['class'] });

  /* ---------- Ouverture ---------- */

  let chipTimer = null;
  function toggle(show) {
    panel.hidden = !show;
    document.body.classList.toggle('ai-open', show);
    clearInterval(chipTimer);
    if (!show) return;
    updateChip();
    chipTimer = setInterval(updateChip, 500);
    refreshKeyState();
    question.focus();
  }
  const open = el('button', { type: 'button', className: 'btn', textContent: 'Claude', title: 'Discuter avec Claude sur le scan et le wiki' });
  open.addEventListener('click', () => toggle(panel.hidden));
  close.addEventListener('click', () => toggle(false));
  document.querySelector('.header-actions').append(open);
})();
