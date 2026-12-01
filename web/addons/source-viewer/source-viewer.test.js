'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { readMember, findModuleSources } = require('.');

const fakeConnection = (rows, fail) => {
  const sql = [];
  return {
    sql,
    driver: { update: async (s) => { sql.push(s); } },
    query: async (s) => { sql.push(s); if (fail) throw new Error('SQL0204'); return rows; }
  };
};
const target = { library: 'LIB', file: 'QRPGSRC', member: 'PGM1' };

test('lecture : alias dans QTEMP, sélection seule, puis suppression de l\'alias', async () => {
  const conn = fakeConnection([{ SRCSEQ: '1.00', SRCDTA: '     H   ' }]);
  const result = await readMember(conn, target);
  assert.deepStrictEqual(result, { lines: [{ seq: 1, text: '     H' }], truncated: false });
  assert.deepStrictEqual(conn.sql.map((s) => s.split(' ')[0]), ['CREATE', 'SELECT', 'DROP']);
  assert.ok(conn.sql.every((s) => s.includes('QTEMP.WSRCVIEW')));
});

test('l\'alias est supprimé même si la lecture échoue', async () => {
  const conn = fakeConnection([], true);
  await assert.rejects(readMember(conn, target), /SQL0204/);
  assert.ok(conn.sql.at(-1).startsWith('DROP ALIAS'));
});

test('modules : sources en double et noms incomplets écartés', async () => {
  const row = { SOURCE_FILE_LIBRARY: 'LIB ', SOURCE_FILE: 'QRPGLESRC', SOURCE_FILE_MEMBER: 'M1' };
  const conn = fakeConnection([row, row, { SOURCE_FILE: null }]);
  assert.deepStrictEqual(await findModuleSources(conn, { library: 'LIB', program: 'P' }),
    [{ library: 'LIB', file: 'QRPGLESRC', member: 'M1' }]);
});
