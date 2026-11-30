'use strict';

// Essais sur un dépôt Git local jetable : le vrai wiki n'est jamais contacté.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { createReporter, findDuplicate, BRANCH, FILE } = require('./signalement');
const { advance } = require('.');

const run = (dir, ...args) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@localhost', ...args],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

function sandbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-test-'));
  const [remote, clone, other] = ['remote.git', 'clone', 'other'].map((n) => path.join(root, n));
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote]);
  execFileSync('git', ['clone', '-q', remote, clone], { stdio: 'ignore' });
  fs.writeFileSync(path.join(clone, 'README.md'), 'wiki\n');
  run(clone, 'add', '-A');
  run(clone, 'commit', '-q', '-m', 'debut');
  run(clone, 'push', '-q', 'origin', 'HEAD:main');
  execFileSync('git', ['clone', '-q', remote, other], { stdio: 'ignore' });
  return { root, remote, clone, other };
}

const entry = (titre) => ({ titre, fiche: '03-rpg-par-version', type: 'manque',
  description: 'La fiche ne décrit pas ce mot-clé ni ses valeurs possibles en RPG III.' });
const onBranch = (s) => run(s.remote, 'show', `${BRANCH}:${FILE}`);

test('ajout sur la branche réservée, sans toucher à main ni au clone', async () => {
  const s = sandbox();
  fs.writeFileSync(path.join(s.clone, 'brouillon.txt'), 'travail en cours');
  const main = run(s.remote, 'rev-parse', 'main');
  const before = run(s.clone, 'status', '--porcelain') + run(s.clone, 'rev-parse', 'HEAD');
  const result = await createReporter({ dir: s.clone }).report(entry('Mot-clé PRTCTL absent de la fiche impression'), [], ['llms.txt']);
  assert.strictEqual(result.ajoute, true);
  assert.ok(onBranch(s).includes('## Mot-clé PRTCTL absent de la fiche impression'));
  assert.ok(onBranch(s).includes('Statut : à traiter'));
  assert.strictEqual(run(s.remote, 'rev-parse', 'main'), main);
  assert.strictEqual(run(s.clone, 'status', '--porcelain') + run(s.clone, 'rev-parse', 'HEAD'), before);
  assert.strictEqual(run(s.remote, 'log', '-1', '--format=%an <%ae>', BRANCH), 'wiki-ibm-assistant <wiki@localhost>');
});

test('doublon refusé, y compris reformulé et depuis un autre PC ; un autre sujet est ajouté', async () => {
  const s = sandbox();
  await createReporter({ dir: s.clone }).report(entry('Mot-clé PRTCTL absent de la fiche impression'), [], []);
  const second = createReporter({ dir: s.other });
  const again = await second.report(entry('Fiche impression : le mot-clé PRTCTL est absent'), [], []);
  assert.strictEqual(again.ajoute, false);
  assert.strictEqual(run(s.remote, 'rev-list', '--count', BRANCH), '2');
  assert.ok((await second.report(entry('Opération XFOOT non expliquée pour les tableaux'), [], [])).ajoute);
  assert.strictEqual((await second.list()).length, 2);
});

test('signalements simultanés : les deux sont conservés', async () => {
  const s = sandbox();
  await Promise.all([
    createReporter({ dir: s.clone }).report(entry('Mot-clé PRTCTL absent de la fiche impression'), [], []),
    createReporter({ dir: s.other }).report(entry('Opération XFOOT non expliquée pour les tableaux'), [], [])
  ]);
  assert.strictEqual(onBranch(s).split('\n').filter((l) => l.startsWith('## ')).length, 2);
});

test('après fusion et traitement sur main : on repart de main sans perdre ni répéter', async () => {
  const s = sandbox();
  const reporter = createReporter({ dir: s.clone });
  await reporter.report(entry('Mot-clé PRTCTL absent de la fiche impression'), [], []);
  run(s.other, 'fetch', '-q');
  run(s.other, 'merge', '-q', '--no-ff', `origin/${BRANCH}`, '-m', 'fusion');
  const file = path.join(s.other, FILE);
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('à traiter', 'traité'));
  run(s.other, 'commit', '-qam', 'traite');
  run(s.other, 'push', '-q', 'origin', 'HEAD:main');
  assert.strictEqual((await reporter.report(entry('Mot-clé PRTCTL absent de la fiche impression'), [], [])).ajoute, false);
  assert.ok((await reporter.report(entry('Opération XFOOT non expliquée pour les tableaux'), [], [])).ajoute);
  assert.ok(onBranch(s).includes('Statut : traité'));
});

test('noms réels, code, secrets et liens : rien n\'est envoyé', async () => {
  const s = sandbox();
  const reporter = createReporter({ dir: s.clone });
  const bad = ['Le programme CLIENTPGM utilise une zone non décrite ici.', 'Le code `CHAIN CLE` n\'est pas expliqué dans cette fiche.',
    'Le serveur 10.1.2.3 renvoie un message absent de la fiche.', 'Voir https://exemple.test pour la description complète du sujet.'];
  for (const description of bad) {
    await assert.rejects(reporter.report({ ...entry('Opération absente de la fiche RPG'), description }, ['CLIENTPGM'], []));
  }
  assert.throws(() => run(s.remote, 'rev-parse', '--verify', BRANCH));
});

test('similitude : deux sujets différents ne sont pas confondus', () => {
  assert.strictEqual(findDuplicate('Mot-clé OFLIND non documenté', ['Mot-clé PRTCTL non documenté']), undefined);
});

test('Claude doit lire la liste avant de signaler', async () => {
  const calls = [];
  const reporter = { available: () => true, list: async () => [], report: async () => { calls.push('report'); return { ajoute: true, titre: 't' }; } };
  const replies = ['signaler_manque', 'lire_signalements', 'signaler_manque'].map((name) =>
    ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: name, name, input: entry('Titre de test suffisamment long') }] }));
  replies.push({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'fin' }] });
  const client = { beta: { messages: { create: async () => replies.shift() } } };
  const messages = [{ role: 'user', content: 'q' }];
  const state = { messages, turns: 0, reports: 0, listed: false, pages: [], steps: [] };
  await advance(client, state, { forbidden: [], reporter });
  assert.deepStrictEqual(calls, ['report']);
  assert.strictEqual(state.reports, 1);
  assert.strictEqual(messages[2].content[0].is_error, true);
});
