# Spécifications Techniques — IBM i Reference Explorer (application web + extension VS Code)

## 1. Objectif du projet

Outil **généraliste** de documentation d'une base de code IBM i, issu d'une démo statique, livré sous deux formes qui partagent la même logique (`core/`) et la même interface (`ui/index.html`) :

* une **application web locale** connectée à une partition IBM i via **Node.js et JDBC (`node-jt400`)** ;
* une **extension VS Code** qui réutilise la connexion de **Code for IBM i** (voir § 7) : ni mot de passe, ni Java, ni serveur.

L'outil doit permettre de :
1. Se connecter à une partition IBM i (sans dépendance ODBC côté OS).
2. Saisir une **liste de bibliothèques** à analyser, dans l'ordre de priorité (comme une `*LIBL`).
3. Exécuter `DSPPGMREF` sur ces bibliothèques vers un `OUTFILE` dans `QTEMP`, puis l'interroger en SQL pour générer les arbres interactifs (Programmes → Fichiers et Fichiers → Programmes).
4. Enrichir les objets avec leurs métadonnées exactes (`DSPOBJD` via `QSYS2.OBJECT_STATISTICS`), les liaisons de programmes de service (`QSYS2.BOUND_SRVPGM_INFO`) et les relations base de données PF ↔ LF (`DSPDBR`).
5. Afficher la description des champs et des clés (`DSPFFD` + `DSPFD *ACCPTH`) au clic sur un `PF`, `LF`, `DSPF` ou `PRTF`.

### Principe directeur : aucune spécificité de jeu de données

L'application ne doit contenir **aucune règle propre à une application cliente** (pas de domaines par préfixe de nom, pas de noms de programmes ou de bibliothèques en dur, pas d'heuristique sur des suffixes de noms comme `CL`, `L1`, `P`, `D`). Toute classification provient des métadonnées IBM i. Les seuls réglages « métier » sont saisis par l'utilisateur dans l'interface (liste d'objets masqués, seuil des utilitaires).

---

## 2. Stack technique et prérequis

* **Dépôt :** espaces de travail npm (`core`, `web`, `vscode`) ; `npm install` à la racine installe tout.
* **Runtime (application web) :** Node.js 26 LTS (`.node-version`) ; `node-jt400` 8.x, dont le module natif `java` est autorisé dans `allowScripts` du `package.json` racine (npm 11). `core/` reste compatible avec le Node embarqué de VS Code.
* **Java :** JDK 11+ avec `JAVA_HOME` défini **au moment du `npm install`** (le module natif `java` a besoin de `jni.h`). Sur macOS : `export JAVA_HOME=$(/usr/libexec/java_home)`.
* **Backend :** Express.js
* **Connecteur IBM i :** `node-jt400` (embarque `jt400.jar`)
* **Frontend :** HTML5 / CSS3 / Vanilla JS + SVG, sans framework
* **Sécurité locale :** serveur écoutant uniquement sur `127.0.0.1:3000`
* **Mode simulé :** `npm run mock` (`IBMI_MOCK=1`) remplace la connexion par un jeu de données fictif (`core/mockClient.js`) pour développer sans IBM i. `npm run vscode:harness` affiche le panneau de l'extension dans un navigateur avec un faux Code for IBM i branché sur ce même jeu de données ; `npm test` teste l'extension de la même façon.

### Structure du projet

```text
ibmi_analyser/
├── package.json               # Racine des espaces de travail, scripts start / mock / test / vscode:*
├── .env.example
├── core/                      # Logique commune (aucune dépendance)
│   ├── validate.js            # Validation des noms IBM i / hôte, AppError
│   ├── connection.js          # IbmiConnection (query, QCMDEXC), file d'attente, traduction des erreurs
│   ├── cache.js               # Cache disque des scans
│   ├── scanner.js             # DSPPGMREF + OBJECT_STATISTICS + BOUND_SRVPGM_INFO + DSPDBR
│   ├── inspector.js           # DSPFFD + DSPFD *ACCPTH (+ repli SYSCOLUMNS2)
│   ├── sources.js             # Source d'un objet : membre (SYSPARTITIONSTAT), modules ILE (BOUND_MODULE_INFO)
│   ├── i18n.js                # Traductions français / anglais (interface + messages), module UMD
│   └── mockClient.js          # Jeu de données simulé
├── ui/
│   └── index.html             # Interface commune (navigateur ou panneau VS Code)
├── web/
│   ├── server.js              # Express + routes API (127.0.0.1)
│   └── ibmiClient.js          # Connexion JDBC dédiée (node-jt400), sessions
├── vscode/
│   ├── src/extension.js       # Extension : adaptateur Code for IBM i, panneau, commandes
│   ├── build.js               # esbuild → dist/extension.js + copie de ui/ dans media/ et de LICENSE
│   ├── README.md, CHANGELOG.md # Page et historique du Marketplace (anglais) ; README.fr.md hors paquet
│   ├── images/icon.png        # Icône (PNG 256 px, rendu de icon.svg)
│   └── test/                  # Faux VS Code / Code for IBM i, tests, banc d'essai
├── docs/images/               # Captures d'écran du README (banc d'essai, données simulées)
├── LICENSE                    # MIT
├── cache/                     # Derniers scans de l'application web (ignoré par git)
└── dist/                      # .vsix produit par npm run vscode:package (ignoré par git)
```

---

## 3. Connexion JDBC et sessions

```javascript
const config = {
  host, user, password,
  'translate binary': 'true', // Critique : évite l'hexadécimal si CCSID 65535
  naming: 'sql',
  errors: 'full',
  prompt: 'false',
  secure: 'false'             // 'true' pour TLS (option du formulaire / IBMI_SECURE)
};
```

* `.env` fournit des valeurs par défaut (`IBMI_HOST`, `IBMI_USER`, `IBMI_PASSWORD`, `IBMI_LIBRARIES`, `IBMI_SECURE`). Le mot de passe `.env` n'est utilisé que si le formulaire laisse le champ vide **et** que l'hôte/profil correspondent à ceux du `.env`. Il n'est jamais renvoyé au navigateur.
* **Session serveur :** `POST /api/session` ouvre **une connexion dédiée** (un seul job `QZDASOINIT`, donc un seul `QTEMP`) et renvoie un `sessionId` aléatoire. Le mot de passe reste uniquement en mémoire du processus Node. Les opérations d'une même session sont **sérialisées** (verrou) pour que deux requêtes ne se partagent pas les fichiers de `QTEMP`. Expiration après 30 min d'inactivité (connexion fermée).
* Le front conserve `sessionId` et le mot de passe **en mémoire JS uniquement** ; si le serveur répond `SESSION_EXPIRED`, il rouvre une session et rejoue la requête.

### Règles de sécurité (obligatoires)

* **Validation stricte des noms IBM i** avant toute interpolation dans `QSYS2.QCMDEXC` : `.trim().toUpperCase()` puis `/^[A-Z@#$][A-Z0-9@#$_]{0,9}$/`. Toute entrée invalide → HTTP `400`.
* **Requêtes paramétrées** (`?`) pour toutes les requêtes SQL sur `QSYS2`.
* Jamais de mot de passe dans `localStorage`, dans le cache JSON ni dans les logs.
* Tout texte issu de l'IBM i est échappé avant insertion dans le DOM.

---

## 4. API REST

Toutes les erreurs : `{ "error": "<message lisible>", "code": "<CODE>", "key": "<clé>", "params": {…} }` (`key`/`params` : message traduisible, voir § 5 Langue) avec codes `BAD_REQUEST` (400), `AUTH_FAILED` (401), `SESSION_EXPIRED` (401), `HOST_UNREACHABLE` (502), `JAVA_MISSING` (500), `IBMI_ERROR` (500).

### 4.0. `GET /api/config` et `POST /api/session`, `POST /api/logout`

* `GET /api/config` → `{ mock, host, user, libraries, secure, hasEnvPassword }` (valeurs `.env`, sans mot de passe).
* `POST /api/session` `{ host, user, password, secure }` → `{ sessionId, host, user }`.
* `POST /api/logout` `{ sessionId }` → ferme la connexion.

### 4.1. `POST /api/scan`

```json
{ "sessionId": "…", "libraries": ["LIBPGM", "LIBPTF", "LIBDTA"], "forceRefresh": false }
```

1. **Cache :** clé = `host + libraries.join('_')` (assainie). Si `forceRefresh === false` et que `./cache/<clé>.json` existe, le renvoyer avec `cached: true`.
2. **DSPPGMREF** sur la connexion de la session :
   * `DLTF FILE(QTEMP/REFPGM)` (erreur ignorée).
   * Pour chaque bibliothèque : `DSPPGMREF PGM(<LIB>/*ALL) OUTPUT(*OUTFILE) OBJTYPE(*PGM *SRVPGM *QRYDFN) OUTFILE(QTEMP/REFPGM) OUTMBR(*FIRST *ADD)`. `*MODULE` et `*SQLPKG` sont exclus (homonymes des programmes, ils fusionneraient à tort). Une erreur sur une bibliothèque (vide `CPF3033`/`CPF3012`, inexistante `CPF9810`…) devient un **avertissement** et la boucle continue.
   * Lecture de `QTEMP.REFPGM` (colonnes de la spec d'origine + `WHSPKG`, type de programme : `P`=*PGM, `V`=*SRVPGM, `Q`=*QRYDFN ; si la colonne n'existe pas, relecture sans elle).
3. **Dédoublonnage par priorité :** un même programme présent dans plusieurs bibliothèques n'est conservé que depuis la **première bibliothèque de la liste** ; les autres sont signalées dans `objectsMeta[…].alsoIn`.
4. **DSPOBJD** — pour chaque bibliothèque :
   ```sql
   SELECT TRIM(OBJNAME) AS OBJNAME, TRIM(OBJTYPE) AS OBJTYPE, TRIM(OBJATTRIBUTE) AS OBJATTRIBUTE,
          TRIM(SQL_OBJECT_TYPE) AS SQL_OBJECT_TYPE, TRIM(OBJTEXT) AS OBJTEXT, OBJSIZE, TRIM(OBJOWNER) AS OBJOWNER,
          VARCHAR_FORMAT(OBJCREATED, 'YYYY-MM-DD HH24:MI:SS') AS OBJCREATED,
          VARCHAR_FORMAT(CHANGE_TIMESTAMP, 'YYYY-MM-DD HH24:MI:SS') AS CHANGE_TIMESTAMP,
          VARCHAR_FORMAT(LAST_USED_TIMESTAMP, 'YYYY-MM-DD HH24:MI:SS') AS LAST_USED_TIMESTAMP,
          DAYS_USED_COUNT, TRIM(SOURCE_FILE) AS SOURCE_FILE, TRIM(SOURCE_LIBRARY) AS SOURCE_LIBRARY,
          TRIM(SOURCE_MEMBER) AS SOURCE_MEMBER
   FROM TABLE(QSYS2.OBJECT_STATISTICS(?, '*PGM *SRVPGM *FILE *DTAARA *DTAQ *CMD *QRYDFN'))
   ```
   Indexation `objectsMeta[OBJNAME][OBJTYPE]` ; la première bibliothèque de la liste l'emporte, les suivantes vont dans `alsoIn`.
5. **Liaisons `*SRVPGM`** (non fatales) :
   ```sql
   SELECT TRIM(PROGRAM_LIBRARY) AS PGMLIB, TRIM(PROGRAM_NAME) AS PGMNAME, TRIM(OBJECT_TYPE) AS PGMTYPE,
          TRIM(BOUND_SERVICE_PROGRAM_LIBRARY) AS SRVLIB, TRIM(BOUND_SERVICE_PROGRAM) AS SRVNAME
   FROM QSYS2.BOUND_SRVPGM_INFO
   WHERE PROGRAM_LIBRARY = ? AND BOUND_SERVICE_PROGRAM_LIBRARY <> 'QSYS'
   ```
6. **Relations base de données** (non fatales) : `DLTF QTEMP/DBR`, puis pour chaque bibliothèque `DSPDBR FILE(<LIB>/*ALL) OUTPUT(*OUTFILE) OUTFILE(QTEMP/DBR) OUTMBR(*FIRST *ADD)`, puis `SELECT * FROM QTEMP.DBR` → `{ file, library, dependent, dependentLibrary, type }` (colonnes `WHRFI`, `WHRLI`, `WHREFI`, `WHRELI`, `WHTYPE`).
7. **Sauvegarde en cache** puis réponse.

**Réponse :**
```json
{
  "cached": false,
  "scannedAt": "2026-11-30T18:00:00.000Z",
  "host": "…",
  "libraries": ["LIBPGM", "LIBPTF", "LIBDTA"],
  "warnings": ["LIBPTF : aucun programme (CPF3033)"],
  "pgmref": [ /* lignes QTEMP.REFPGM dédoublonnées */ ],
  "bindings": [ { "library": "LIBPGM", "program": "ORD100", "srvLibrary": "LIBPGM", "srvpgm": "DATEUTIL" } ],
  "dbr": [ { "file": "CUSTMAS", "library": "LIBDTA", "dependent": "CUSTMASL1", "dependentLibrary": "LIBDTA", "type": "D" } ],
  "objectsMeta": {
    "CUSTMAS": {
      "*FILE": {
        "library": "LIBDTA", "objName": "CUSTMAS", "objType": "*FILE", "objAttribute": "PF",
        "sqlObjectType": "", "objText": "Fichier des clients", "objSize": 65536, "objOwner": "QPGMR",
        "objCreated": "2025-01-10 14:22:00", "changeTimestamp": "2026-02-01 09:15:00",
        "lastUsedTimestamp": "2026-11-30 10:00:00", "daysUsedCount": 42,
        "sourceFile": "QDDSSRC", "sourceLibrary": "LIBDTA", "sourceMember": "CUSTMAS",
        "alsoIn": []
      }
    }
  }
}
```

### 4.2. `POST /api/fields` — Structure d'un fichier

```json
{ "sessionId": "…", "library": "LIBDTA", "file": "CUSTMAS", "objAttribute": "PF", "libraries": ["…"] }
```

* **Résolution de bibliothèque :** essayer `library` (si c'est un nom valide, pas `*LIBL`), puis chaque bibliothèque de `libraries` dans l'ordre.
* **Champs — `DSPFFD`** (couvre PF, LF, DSPF, PRTF, tables/vues/index SQL, et fournit buffer, code d'édition, référence) : `DLTF QTEMP/FFD` ; `DSPFFD FILE(<LIB>/<FILE>) OUTPUT(*OUTFILE) OUTFILE(QTEMP/FFD)` ; `SELECT * FROM QTEMP.FFD`. Colonnes utilisées : `WHNAME` (format), `WHFLDE`, `WHALIS` (nom SQL), `WHFLDT` (type), `WHFLDB` (octets), `WHFLDD` (chiffres), `WHFLDP` (décimales), `WHIBO`/`WHFOBO` (position buffer), `WHFTXT`, `WHCHD1-3` (en-têtes), `WHECDE`, `WHNULL`, `WHVARL`, `WHCCSI`, `WHRFIL`, `WHRFLD`.
* **Repli** si `DSPFFD` échoue sur un fichier base de données : requête `QSYS2.SYSCOLUMNS2` paramétrée de la spec d'origine.
* **Clés — `DSPFD TYPE(*ACCPTH)`** (et non `SYSKEYS`/`SYSINDEXES`, qui ignorent les PF/LF DDS) : `DLTF QTEMP/ACCP` ; `DSPFD FILE(<LIB>/<FILE>) TYPE(*ACCPTH) OUTPUT(*OUTFILE) OUTFILE(QTEMP/ACCP)` ; `SELECT * FROM QTEMP.ACCP`. Colonnes : `APACCP` (K = indexé), `APUNIQ`, `APKEYN`, `APKEYF`, `APKSEQ`, `APBOLF` (format). Uniquement pour `PF`/`LF`.

**Réponse :**
```json
{
  "library": "LIBDTA", "file": "CUSTMAS",
  "accessPath": { "type": "K", "unique": true },
  "keys": [ { "keyPos": 1, "columnName": "CUSNO", "ordering": "A", "format": "CUSTMASR" } ],
  "fields": [
    { "format": "CUSTMASR", "position": 1, "systemName": "CUSNO", "sqlName": "CUSTOMER_NUMBER",
      "dataType": "PACKED", "length": 7, "scale": 0, "bufferPos": 1, "nullable": "N",
      "heading": "N° client", "text": "Numéro du client", "editCode": "Z", "refFile": "", "refField": "", "ccsid": null }
  ],
  "warnings": []
}
```

### 4.3. `POST /api/modules` — Source des programmes ILE

Pour un programme ou programme de service ILE, `OBJECT_STATISTICS` ne donne pas de source : elle est enregistrée **par module**. Lecture à la demande (ouverture du tiroir), jamais pendant le scan :

```sql
SELECT TRIM(BOUND_MODULE_LIBRARY) AS MODLIB, TRIM(BOUND_MODULE) AS MODNAME, TRIM(MODULE_ATTRIBUTE) AS MODATTR,
       TRIM(SOURCE_FILE_LIBRARY) AS SRCLIB, TRIM(SOURCE_FILE) AS SRCFILE, TRIM(SOURCE_FILE_MEMBER) AS SRCMBR,
       SOURCE_STREAM_FILE_PATH AS SRCSTMF,
       VARCHAR_FORMAT(SOURCE_CHANGE_TIMESTAMP, 'YYYY-MM-DD HH24:MI:SS') AS SRCCHG
FROM QSYS2.BOUND_MODULE_INFO
WHERE PROGRAM_LIBRARY = ? AND PROGRAM_NAME = ? AND OBJECT_TYPE = ?
```

* Entrée `{ sessionId, library, program, objectType }` (`*PGM` ou `*SRVPGM`, noms validés).
* Réponse `{ library, program, objectType, modules: [ { library, module, attribute, sourceLibrary, sourceFile, sourceMember, streamFile, sourceChanged } ], warning? }`.
* Les modules sans langage ni source (générés par le système) sont ignorés. Un chemin `/QSYS.LIB/…` est traité comme un membre (colonnes `SOURCE_FILE*`) ; tout autre chemin est un fichier de l'IFS (`streamFile`).
* Une erreur de la vue devient `warning` (non fatale).

---

## 5. Frontend (`ui/index.html`)

Reprise du design et du rendu SVG de la démo, **généralisée** :

* **Supprimé** : `RAW_DATA` en dur, domaines par préfixe, cas particulier `DVISAID`, heuristiques de noms/bibliothèques, avis de troncature à 200 lignes, titre propre au client.
* **Connexion IBM i** (bouton dans l'en-tête, modale ouverte automatiquement si aucune donnée) : hôte, profil, mot de passe, bibliothèques (ordre = priorité), TLS, « Forcer le rafraîchissement », bouton **Scanner** avec indicateur de progression et erreurs lisibles. Hôte, profil et bibliothèques (jamais le mot de passe) sont mémorisés dans `localStorage`.
* **Importer / Exporter un JSON** (mode hors-ligne) : l'import accepte la réponse complète de `/api/scan` ou un tableau brut de lignes DSPPGMREF (classification alors limitée).
* **Filtres** : vue Programmes / Fichiers, filtre par bibliothèque, recherche, types (légende), masquer `*FILE/*ALL/*VARIABLE`, déplier les sous-programmes, **compacter les utilitaires** appelés par ≥ N programmes (N réglable), **liste d'objets masqués** saisie par l'utilisateur (mémorisée en `localStorage`).
* **Sections (vue Programmes)** : « Points d'entrée » (programmes non appelés), « Programmes appelés et programmes de service » (repliées par défaut). **Vue Fichiers** : PF, LF, DSPF, PRTF, zones de données, programmes de service → appelants.
* **Thème clair / sombre** : bouton de l'en-tête (automatique → clair → sombre), mémorisé dans les préférences. « Automatique » suit le thème de VS Code (classes `vscode-dark` / `vscode-light` du panneau) ou `prefers-color-scheme` dans le navigateur. Toutes les couleurs (y compris celles des nœuds et des flèches SVG) sont des variables CSS redéfinies par `html[data-theme="dark"]`.
* **Langue (français / anglais)** : dans VS Code, celle de VS Code (`vscode.env.language`, transmise à la page par `window.IBMI_LANG`) ; dans le navigateur, `navigator.language`. Français si la langue commence par `fr`, anglais sinon. Tous les textes viennent du dictionnaire `core/i18n.js` (`t(clé, paramètres)` dans la page, attributs `data-i18n`, `data-i18n-title`, `data-i18n-placeholder`, `data-i18n-html`, `data-i18n-aria` pour le HTML statique, vide par défaut). Les erreurs et avertissements produits par `core/`, le serveur ou l'extension sont des messages `{ key, params, text }` (`text` : langue de l'hôte, pour les journaux et les exports) que la page retraduit ; une chaîne (ancien cache ou export) s'affiche telle quelle. Les données IBM i (textes d'objets, libellés de zones, messages CPF) ne sont jamais traduites. Ajouter une langue : un dictionnaire de plus dans `core/i18n.js` (les tests vérifient que les langues ont les mêmes clés et les mêmes paramètres).
* **Rendu paresseux** : le SVG d'une carte n'est construit que lorsqu'elle devient visible et dépliée (volumes de plusieurs milliers de programmes).

### Classification (métadonnées d'abord)

| Source | Catégorie |
|---|---|
| `OBJATTRIBUTE` `CLP`, `CLLE`, `CL` | `CL` |
| Autre attribut de `*PGM` / `*SRVPGM` / `*QRYDFN` (RPG, RPGLE, SQLRPGLE, CBL, CBLLE, C…) | `RPG` (« Programme ») |
| `*FILE` `PF` (table) | `PF` |
| `*FILE` `LF`, ou `PF` avec `SQL_OBJECT_TYPE` `VIEW`/`INDEX` | `LF` |
| `DSPF` / `PRTF` | `DSPF` / `PRTF` |
| `*DTAARA`, `*DTAQ` | `DTAARA` |
| Objet non trouvé dans les bibliothèques scannées | Repli neutre : `*DTAARA` → `DTAARA` ; `*FILE` utilisé en E/S écran (usage 3) → `DSPF` ; programme présent dans DSPPGMREF → `RPG` ; sinon `SYS` (« Système / non résolu ») |

Le badge d'un nœud affiche l'**attribut réel** (`SQLRPGLE`, `CBLLE`, `SRVPGM`…), la couleur suit la catégorie.

### Tiroir d'inspection (droite, ~480 px, redimensionnable, refermable)

Ouvert au clic sur un nœud (le clic garde aussi la mise en évidence). En-tête : nom, badge, bibliothèque réelle, texte, « existe aussi dans … ».
* **Propriétés (DSPOBJD)** : bibliothèque, type/attribut, propriétaire, taille (Ko/Mo), création, modification, dernière utilisation, jours d'utilisation ; bloc Source `LIB/FICHIER(MEMBRE)` (programmes ILE : un bloc par module lu via `/api/modules`, membre ou fichier IFS) ; relations base de données (PF de base / LF dépendants) ; listes cliquables **Utilisé par** et **Références**.
* **Structure (DSPFFD)** pour `PF`, `LF`, `DSPF`, `PRTF` : chargement paresseux de `/api/fields` avec cache mémoire, recherche, tableau `#`, `Clé` (🔑 + A/D), `Nom`, `Type` (`PACKED(9,2)`, `CHAR(30)`), `Pos.`, `Libellé`, groupé par format. Chaque format a des boutons **Copier** : tableau (TSV pour un tableur), noms des zones (liste SQL) et structure RPG libre `dcl-ds … qualified template` (types issus de DSPFFD, binaires en `bindec` comme une description externe). Dans VS Code, la copie passe par `/api/clipboard` (`vscode.env.clipboard`).

---

## 6. Critères d'acceptation

1. `npm install && npm start` démarre le serveur sur `http://127.0.0.1:3000` ; `npm run mock` fonctionne sans IBM i.
2. Un scan sur 2+ bibliothèques exécute `DSPPGMREF` sans erreur de `QTEMP` et affiche 100 % des lignes.
3. Les types (`PF`, `LF`, `DSPF`, `PRTF`, `CL`, programmes) reflètent les vrais attributs `DSPOBJD`.
4. Cliquer sur n'importe quel objet affiche ses métadonnées dans le tiroir.
5. Cliquer sur un `PF`/`LF` (y compris DDS) affiche ses champs **et ses clés**.
6. Une bibliothèque vide ou inexistante produit un avertissement, pas un échec du scan.
7. Les accents (CCSID 297/1147/65535) s'affichent sans corruption.
8. Aucune règle propre à un jeu de données n'est présente dans le code.
9. L'interface s'affiche en anglais quand VS Code (ou le navigateur) n'est pas en français, et en français sinon.

---

## 7. Extension VS Code (`vscode/`)

* **Dépendance :** `halcyontechltd.code-for-ibmi` (`extensionDependencies`). L'extension lit `exports.instance.getConnection()` et s'abonne aux événements `connected` / `disconnected`.
* **Exécution :** toutes les instructions passent par `connection.runSQL([sql], { bindings })`, c'est-à-dire le job SQL de Code for IBM i. Les commandes CL utilisent `CALL QSYS2.QCMDEXC('…')` **dans ce même job** : `DSPPGMREF` vers `QTEMP` puis la lecture SQL voient le même `QTEMP`. Les instructions sont passées en tableau pour que `runSQL` ne les découpe pas sur `;`. Une file d'attente sérialise les opérations (scan, structure).
* **Interface :** `ui/index.html` copié dans `media/` (avec `core/i18n.js` intégré à la page) et chargé dans un panneau webview avec une CSP à nonce (aucun gestionnaire `onclick` inline). La page détecte `acquireVsCodeApi` et remplace `fetch('/api/…')` par des messages `{ type: 'request', id, path, body }` ; l'extension répond `{ type: 'response', id, ok, data | error, code }` avec **le même contrat que l'API REST** (§ 4). Routes propres à l'extension : `/api/openSource`, `/api/saveFile` (boîte « Enregistrer sous », les webviews ne téléchargent pas), `/api/prefs` (préférences dans l'état global, jamais de mot de passe).
* **Événements extension → page :** `config` (connexion ou déconnexion Code for IBM i), `scanLibraries` (menu contextuel).
* **Langue :** celle de VS Code (voir § 5) pour la page, les notifications et les titres de commandes (`package.nls.json` en anglais, `package.nls.fr.json`).
* **Commandes :** « Ouvrir l'explorateur de références » (palette) ; « Explorer les références (DSPPGMREF) » au clic droit sur une ou plusieurs bibliothèques du navigateur d'objets ou de la liste de bibliothèques.
* **Ouvrir le source :** bouton du bloc Source du tiroir (un bouton par module pour les programmes ILE) ; le type du membre est lu dans `QSYS2.SYSPARTITIONSTAT` (repli : attribut de l'objet ou du module), puis `code-for-ibmi.openEditable` sur `LIB/FICHIER/MEMBRE.TYPE`. Source dans l'IFS : `/api/openSource { streamFile }` (chemin absolu validé, sans `..`) puis `openEditable` sur ce chemin.
* **Cache :** stockage global de l'extension (`globalStorageUri/cache`), même format que l'application web.
* **Construction :** `npm run vscode:build` (esbuild), `npm run vscode:package` → `dist/ibmi-reference-explorer-<version>.vsix`.
* **Publication (Marketplace, éditeur `remystreich`) :** licence MIT, `preview` tant que la version est en 0.x. Le README du Marketplace est en anglais et ses images pointent vers `raw.githubusercontent.com/…/main/docs/images/` : pousser sur `main` avant de publier. Chaque publication demande un nouveau numéro de version (`vscode/package.json` + entrée dans `vscode/CHANGELOG.md`). Les captures ne montrent que le jeu de données simulé.
