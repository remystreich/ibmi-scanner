'use strict';

/**
 * Module complémentaire : consultation des sources en LECTURE SEULE.
 *
 * Le membre est lu au travers d'un alias créé dans QTEMP (propre au travail de la session),
 * puis supprimé. Seules les colonnes SRCSEQ et SRCDTA sont sélectionnées : un fichier de
 * données, qui n'a pas ces colonnes, ne peut pas être consulté. Aucune route n'écrit un
 * source, et rien n'est enregistré sur le disque.
 */

const path = require('path');
const express = require('express');
const { AppError, ibmiName, isIbmiName } = require('@ibmi-explorer/core');

const ALIAS = 'QTEMP.WSRCVIEW';
const MAX_LINES = 20000;

/** Les trois noms doivent être validés par ibmiName() avant l'appel : ils sont insérés dans le SQL. */
async function readMember(conn, { library, file, member }) {
  await conn.driver.update(`CREATE OR REPLACE ALIAS ${ALIAS} FOR "${library}"."${file}" ("${member}")`, []);
  try {
    const rows = await conn.query(
      `SELECT SRCSEQ, SRCDTA FROM ${ALIAS} ORDER BY SRCSEQ FETCH FIRST ${MAX_LINES + 1} ROWS ONLY`);
    return {
      lines: rows.slice(0, MAX_LINES).map((r) => ({
        seq: Number(r.SRCSEQ),
        text: String(r.SRCDTA == null ? '' : r.SRCDTA).replace(/\s+$/, '')
      })),
      truncated: rows.length > MAX_LINES
    };
  } finally {
    // L'alias disparaîtrait de toute façon avec le travail
    try { await conn.driver.update(`DROP ALIAS ${ALIAS}`, []); } catch (_) { /* ignorée */ }
  }
}

/** Programmes ILE : l'emplacement du source est porté par les modules, pas par le programme. */
async function findModuleSources(conn, { library, program }) {
  const rows = await conn.query(
    'SELECT * FROM QSYS2.BOUND_MODULE_INFO WHERE PROGRAM_LIBRARY = ? AND PROGRAM_NAME = ?',
    [library, program]);
  const clean = (v) => String(v == null ? '' : v).trim();
  const found = new Map();
  for (const r of rows) {
    const source = {
      library: clean(r.SOURCE_FILE_LIBRARY),
      file: clean(r.SOURCE_FILE),
      member: clean(r.SOURCE_FILE_MEMBER)
    };
    if (Object.values(source).every(isIbmiName)) found.set(Object.values(source).join('/'), source);
  }
  return Array.from(found.values());
}

function sourceViewer(app, client) {
  app.use('/source-viewer', express.static(path.join(__dirname, 'public')));

  const route = (fn) => (req, res, next) => Promise.resolve(fn(req.body || {}, res)).catch(next);

  app.post('/api/source', route(async (b, res) => {
    const target = {
      library: ibmiName(b.library, 'Bibliothèque du source'),
      file: ibmiName(b.file, 'Fichier source'),
      member: ibmiName(b.member, 'Membre')
    };
    const session = client.getSession(b.sessionId);
    if (client.MOCK) throw new AppError('BAD_REQUEST', 'Le mode simulé ne contient aucun source.');
    const result = await client.runExclusive(session, (conn) => readMember(conn, target));
    res.json({ ...target, ...result });
  }));

  app.post('/api/source/locate', route(async (b, res) => {
    const target = {
      library: ibmiName(b.library, 'Bibliothèque du programme'),
      program: ibmiName(b.program, 'Programme')
    };
    const session = client.getSession(b.sessionId);
    if (client.MOCK) return res.json({ sources: [] });
    const sources = await client.runExclusive(session, (conn) => findModuleSources(conn, target));
    return res.json({ sources });
  }));
}

module.exports = sourceViewer;
module.exports.readMember = readMember;
module.exports.findModuleSources = findModuleSources;
