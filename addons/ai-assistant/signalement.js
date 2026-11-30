'use strict';

/**
 * Signalement automatique des manques dans docs/manquant.md du wiki.
 *
 * - Commit sur la branche « signalements-claude » seulement : « main » n'est jamais poussée.
 * - Commandes Git de bas niveau avec un index temporaire : les fichiers, la branche courante
 *   et l'index du clone local ne sont pas touchés. Jamais de push forcé.
 * - Le wiki est public et rien n'est relu avant l'envoi : entrée courte, sans code, filtrée.
 * - Les accès au dépôt utilisent les identifiants Git de la machine qui héberge le serveur.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const wiki = require('./wiki');

const BRANCH = 'signalements-claude';
const FILE = 'docs/manquant.md';
const PAGE = `https://github.com/dylan-bialade/wiki-ibm/blob/${BRANCH}/${FILE}`;
const MAX_PER_DAY = 20;
const AUTHOR = { name: 'wiki-ibm-assistant', email: 'wiki@localhost' }; // aucune donnée personnelle

const HEADER = `# Informations manquantes signalées par Claude

Ajouts automatiques depuis le scanner, à vérifier : ils ne sont pas relus. Le propriétaire du wiki intègre
les informations à la main. Après traitement, **garder le titre** et passer le statut à « traité » : cela évite
qu'il soit signalé de nouveau.
`;

const STOP = new Set(('de des du la le les un une en et ou sur dans pour avec sans au aux est pas ne a par que qui ' +
  'information informations manque manquante manquant page fiche wiki documentation exemple ' +
  // Mots de tournure : ils ne disent pas de quel sujet il s'agit
  'mot cle non absent absente documente documentee decrit decrite explique expliquee operation instruction commande').split(' '));

const normalize = (s) => String(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const keywords = (s) => new Set(normalize(s).split(/[^a-z0-9%*@#$]+/)
  .filter((w) => w.length > 1 && !STOP.has(w)).map((w) => (w.length > 3 ? w.replace(/s$/, '') : w)));

const titlesOf = (markdown) => String(markdown).split('\n')
  .filter((l) => l.startsWith('## ')).map((l) => l.slice(3).trim());

/** Titre déjà signalé : mêmes mots-clés à 60 % au moins. Le jugement fin revient à Claude, qui lit la liste. */
function findDuplicate(title, titles) {
  const a = keywords(title);
  return titles.find((other) => {
    const b = keywords(other);
    if (normalize(other) === normalize(title)) return true;
    const common = [...a].filter((w) => b.has(w)).length;
    const total = new Set([...a, ...b]).size;
    return total > 0 && common / total >= 0.6;
  });
}

function validate(input, forbidden) {
  const line = (v, max) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max + 1);
  const titre = line(input.titre, 120);
  const description = line(input.description, 600);
  if (titre.length < 12 || titre.length > 120) throw new Error('Titre : 12 à 120 caractères, précis et compréhensible seul.');
  if (description.length < 40 || description.length > 600) throw new Error('Description : 40 à 600 caractères.');
  if (!wiki.FICHES.includes(input.fiche)) throw new Error('Fiche inconnue.');
  if (!['manque', 'erreur'].includes(input.type)) throw new Error('Type inconnu.');
  const text = `${titre}\n${description}`;
  // Ni code, ni balise, ni lien libre : seulement une phrase décrivant ce qui manque
  if (/[`<>]|\]\(|https?:\/\//i.test(text)) throw new Error('Pas de code, de balise ni de lien dans un signalement.');
  const problems = wiki.findProblems(text, forbidden);
  if (problems.length) throw new Error('Signalement bloqué (dépôt public). ' + problems.join(' '));
  return { titre, description, fiche: input.fiche, type: input.type };
}

function createReporter({ dir, enabled = true, now = () => new Date() } = {}) {
  const repo = dir || process.env.WIKI_DIR || path.join(os.homedir(), 'wiki-ibm');
  let queue = Promise.resolve();
  let day = '';
  let count = 0;

  const git = (args, { input, env } = {}) => new Promise((resolve, reject) => {
    const child = execFile('git', ['-C', repo, ...args], {
      encoding: 'utf8', timeout: 60000, maxBuffer: 1e7, windowsHide: true,
      // Aucune invite : sans droit d'accès, la commande échoue au lieu d'attendre
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', ...env }
    }, (err, stdout, stderr) => {
      if (err) reject(new Error(`git ${args[0]} : ${String(stderr || err.message).split('\n')[0].slice(0, 200)}`));
      else resolve(stdout);
    });
    child.stdin.end(input || '');
  });
  const tryGit = (args) => git(args).catch(() => null);

  const available = () => enabled && fs.existsSync(path.join(repo, '.git'));

  /** État distant à jour : liste connue (main et branche) et point de départ du prochain commit. */
  async function load() {
    if (!available()) throw new Error('Signalement indisponible : aucun clone du wiki (variable WIKI_DIR).');
    await git(['fetch', '--quiet', '--prune', 'origin']);
    const main = (await git(['rev-parse', 'origin/main'])).trim();
    const branch = ((await tryGit(['rev-parse', '--verify', '--quiet', `origin/${BRANCH}`])) || '').trim();
    const onMain = (await tryGit(['show', `${main}:${FILE}`])) || '';
    const onBranch = branch ? (await tryGit(['show', `${branch}:${FILE}`])) || '' : '';
    // Branche déjà fusionnée dans main : on repart de main
    const merged = branch && (await tryGit(['merge-base', '--is-ancestor', branch, main])) !== null;
    const useBranch = !!branch && !merged;
    return {
      main, branch, useBranch,
      content: useBranch ? onBranch : onMain,
      titles: [...new Set([...titlesOf(onMain), ...titlesOf(onBranch)])]
    };
  }

  async function commit(state, content, message) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'signalement-'));
    const env = {
      GIT_INDEX_FILE: path.join(tmp, 'index'),
      GIT_AUTHOR_NAME: AUTHOR.name, GIT_AUTHOR_EMAIL: AUTHOR.email,
      GIT_COMMITTER_NAME: AUTHOR.name, GIT_COMMITTER_EMAIL: AUTHOR.email
    };
    try {
      const parent = state.useBranch ? state.branch : state.main;
      await git(['read-tree', parent], { env });
      const blob = (await git(['hash-object', '-w', '--no-filters', '--stdin'], { input: content })).trim();
      await git(['update-index', '--add', '--cacheinfo', `100644,${blob},${FILE}`], { env });
      const tree = (await git(['write-tree'], { env })).trim();
      const parents = ['-p', parent];
      // L'ancienne branche, déjà fusionnée, reste un parent pour que le push reste une simple avance
      if (!state.useBranch && state.branch && state.branch !== parent) parents.push('-p', state.branch);
      const sha = (await git(['commit-tree', tree, ...parents, '-m', message], { env })).trim();
      await git(['push', '--quiet', 'origin', `${sha}:refs/heads/${BRANCH}`]);
      return sha;
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }

  async function add(input, forbidden, pages) {
    const entry = validate(input, forbidden);
    const today = now().toISOString().slice(0, 10);
    if (day !== today) { day = today; count = 0; }
    if (count >= MAX_PER_DAY) throw new Error(`Limite de ${MAX_PER_DAY} signalements par jour atteinte.`);
    const consulted = (pages || []).filter((p) => /^[\p{L}\p{N}_\-./#$@]+$/u.test(p)
      && !wiki.findProblems(p, forbidden).length).slice(0, 8);

    for (let attempt = 1; ; attempt++) {
      const state = await load();
      const duplicate = findDuplicate(entry.titre, state.titles);
      if (duplicate) return { ajoute: false, doublon: duplicate, url: PAGE };
      const block = [`## ${entry.titre}`, '',
        `- Statut : à traiter`, `- Type : ${entry.type}`, `- Fiche concernée : ${entry.fiche}`, `- Signalé le : ${today}`,
        `- Pages consultées : ${consulted.length ? [...new Set(consulted)].join(', ') : 'aucune'}`, '',
        entry.description, ''].join('\n');
      const content = (state.content.trim() ? state.content.replace(/\r\n/g, '\n').trimEnd() + '\n' : HEADER) + '\n' + block;
      try {
        const sha = await commit(state, content, `Manque signalé : ${entry.titre}`);
        count++;
        return { ajoute: true, titre: entry.titre, commit: sha.slice(0, 7), url: PAGE };
      } catch (err) {
        // Un autre signalement a été poussé entre-temps : on relit puis on recommence
        if (attempt >= 3 || !/git push/.test(err.message)) throw err;
      }
    }
  }

  // Les accès au dépôt se font l'un après l'autre
  const serial = (fn) => { const task = queue.then(fn); queue = task.catch(() => {}); return task; };

  return {
    available,
    list: () => serial(async () => (await load()).titles),
    report: (input, forbidden, pages) => serial(() => add(input, forbidden, pages))
  };
}

module.exports = { createReporter, findDuplicate, validate, BRANCH, FILE };
