'use strict';

/**
 * Traductions : mêmes clés et mêmes paramètres en français et en anglais, aucune clé utilisée
 * sans traduction, aucun texte français resté en dur dans l'interface.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const i18n = require('@ibmi-explorer/core').i18n;

const ROOT = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const placeholders = (s) => (s.match(/\{\w+\}/g) || []).sort().join(' ');

test('dictionnaires : mêmes clés et mêmes paramètres dans chaque langue', () => {
  const { fr, en } = i18n.MESSAGES;
  assert.deepStrictEqual(Object.keys(fr).sort(), Object.keys(en).sort());
  for (const key of Object.keys(fr)) {
    assert.strictEqual(placeholders(fr[key]), placeholders(en[key]), `paramètres différents pour ${key}`);
  }
});

test('toutes les clés utilisées dans le code existent', () => {
  const sources = [
    'ui/index.html', 'core/validate.js', 'core/connection.js', 'core/scanner.js', 'core/inspector.js',
    'core/sources.js', 'web/server.js', 'web/ibmiClient.js', 'vscode/src/extension.js'
  ];
  const used = new Set();
  for (const file of sources) {
    const src = read(file);
    const patterns = [
      /\bt\(\s*'([\w.]+)'/g,                                   // t('clé')
      /data-i18n(?:-\w+)?="([\w.]+)"/g,                        // attributs de la page
      /\b(?:appError|message)\(\s*(?:'[A-Z_]+',\s*)?'([\w.]+)'/g, // erreurs et avertissements de core/
      /\{ key: '([\w.]+)'/g,                                   // paramètres traduits
      /\bibmiName\([^)]*'(label\.\w+)'/g,
      /\btoAppError\([^)]*'(ctx\.\w+)'/g
    ];
    for (const re of patterns) for (const m of src.matchAll(re)) used.add(m[1]);
  }
  assert.ok(used.size > 150, `${used.size} clés trouvées`);
  // « t('type.' + x) » : préfixe d'une famille de clés, qui doit exister
  const allKeys = Object.keys(i18n.MESSAGES.fr);
  const missing = [...used].filter(k => (k.endsWith('.') ? !allKeys.some(x => x.startsWith(k)) : !i18n.has(k)));
  assert.deepStrictEqual(missing, []);
});

test('interface : aucun texte français en dur (hors commentaires)', () => {
  let html = read('ui/index.html')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .split('\n').map(l => l.replace(/(^|\s)\/\/.*$/, '')).join('\n');
  const accented = html.split('\n').filter(l => /[àâçéèêëîïôûùüÿœÀÂÇÉÈÊ]/.test(l));
  assert.deepStrictEqual(accented, []);
});

test('traduction : paramètres, libellés imbriqués, repli', () => {
  assert.strictEqual(i18n.resolveLanguage('fr-CA'), 'fr');
  assert.strictEqual(i18n.resolveLanguage('pt-BR'), 'en');
  assert.strictEqual(i18n.translate('en', 'err.invalidName', { label: { key: 'label.file' }, value: 'A/B' }), 'Invalid IBM i file name: “A/B”');
  assert.strictEqual(i18n.translate('fr', 'warn.stepKnown', { lib: 'X', step: 'DSPPGMREF', reason: { key: 'cpf.CPF9810' }, id: 'CPF9810' }),
    'X — DSPPGMREF : bibliothèque introuvable (CPF9810)');
  // Ancien cache ou export : avertissement en chaîne, affiché tel quel
  assert.strictEqual(i18n.text('LIB — DSPPGMREF : ancien message'), 'LIB — DSPPGMREF : ancien message');
  assert.strictEqual(i18n.text({ key: 'cpf.CPF9810', params: {}, text: 'x' }, 'en'), 'library not found');
});
