'use strict';

/**
 * Clé API Claude dans le fichier .env du site (ignoré par Git).
 * Seule la ligne ANTHROPIC_API_KEY est modifiée ; la clé n'est jamais renvoyée au navigateur.
 * Une installation du site = une clé : l'enregistrer remplace la précédente.
 */

const fs = require('fs');

const NAME = 'ANTHROPIC_API_KEY';
const LINE = /^\s*(?:export\s+)?ANTHROPIC_API_KEY\s*=/;
const FORMAT = /^sk-ant-[\w-]{20,300}$/; // interdit aussi tout saut de ligne injecté dans le .env

function createKeyStore({ file, env = process.env }) {
  const readLines = () => {
    try {
      return fs.readFileSync(file, 'utf8').split(/\r?\n/);
    } catch (err) {
      if (err.code === 'ENOENT') return [];
      throw err; // fichier illisible : on ne l'écrase pas
    }
  };

  function write(key) {
    const lines = readLines().filter((l) => !LINE.test(l));
    while (lines.length && lines[lines.length - 1] === '') lines.pop();
    if (key) lines.push(`${NAME}=${key}`);
    fs.writeFileSync(file, lines.length ? lines.join('\n') + '\n' : '', { mode: 0o600 });
  }

  return {
    get: () => String(env[NAME] || '').trim(),
    valid: (key) => FORMAT.test(key),
    save(key) {
      write(key);
      env[NAME] = key; // prise en compte sans redémarrer le serveur
    },
    remove() {
      write('');
      delete env[NAME];
    }
  };
}

module.exports = { createKeyStore };
