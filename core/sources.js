'use strict';

/**
 * Membre source d'un objet (SOURCE_LIBRARY / SOURCE_FILE / SOURCE_MEMBER de OBJECT_STATISTICS) :
 * lit le type de source (RPGLE, CLLE, DSPF…) pour ouvrir le membre avec le bon langage.
 */

const { ibmiName } = require('./validate');

const SOURCE_TYPE_SQL = `
  SELECT TRIM(SOURCE_TYPE) AS SOURCE_TYPE
  FROM QSYS2.SYSPARTITIONSTAT
  WHERE SYSTEM_TABLE_SCHEMA = ? AND SYSTEM_TABLE_NAME = ? AND SYSTEM_TABLE_MEMBER = ?`;

/**
 * @returns {Promise<{ library, file, member, sourceType, path }>}
 *          path au format Code for IBM i : LIB/FICHIER/MEMBRE.TYPE
 */
async function resolveSourceMember(conn, { library, file, member, fallbackType }) {
  const lib = ibmiName(library, 'Bibliothèque source');
  const spf = ibmiName(file, 'Fichier source');
  const mbr = ibmiName(member, 'Membre source');
  let sourceType = '';
  try {
    const rows = await conn.query(SOURCE_TYPE_SQL, [lib, spf, mbr]);
    if (rows.length) sourceType = String(rows[0].SOURCE_TYPE || '').trim();
  } catch (_) {
    /* type inconnu : repli sur l'attribut de l'objet */
  }
  if (!sourceType && fallbackType && /^[A-Z0-9]{1,10}$/i.test(fallbackType)) sourceType = fallbackType;
  const ext = (sourceType || 'MBR').toUpperCase();
  return { library: lib, file: spf, member: mbr, sourceType, path: `${lib}/${spf}/${mbr}.${ext}` };
}

module.exports = { resolveSourceMember };
