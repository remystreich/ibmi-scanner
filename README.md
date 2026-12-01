# IBM i Reference Explorer

Documentation interactive d'une base de code IBM i : arbres Programmes ↔ Fichiers (DSPPGMREF),
métadonnées des objets (DSPOBJD), structure et clés des fichiers (DSPFFD / DSPFD), relations PF ↔ LF (DSPDBR).
La spécification complète est dans `claude.md`. Évolutions prévues : `docs/specs/` (par exemple l'interface multilingue).

Deux formes, même logique (`core/`) et même interface (`ui/index.html`) :

| | Extension VS Code | Application web locale |
|---|---|---|
| Connexion | Celle de **Code for IBM i** (aucun mot de passe saisi) | JDBC (node-jt400), formulaire de connexion |
| Prérequis | VS Code + Code for IBM i | Node.js 26 + JDK 11+ |
| Ouvrir le source d'un objet | Oui, dans l'éditeur (membres et IFS, programmes ILE par module) | Non (le source est affiché) |
| Thème | Suit VS Code (ou clair / sombre) | Suit le système (ou clair / sombre) |

## Extension VS Code

Installation depuis le fichier `.vsix` : dans VS Code, **Extensions** → menu `…` → **Install from VSIX…**,
puis choisissez `dist/ibmi-reference-explorer-<version>.vsix`.

Utilisation : connectez-vous à un système avec Code for IBM i, puis
* palette de commandes → **IBM i Reference Explorer : Ouvrir l'explorateur de références** ;
* ou clic droit sur une bibliothèque (navigateur d'objets, liste de bibliothèques) → **Explorer les références (DSPPGMREF)**.

Développement :

```bash
npm install                 # à la racine : installe core, web et vscode
npm test                    # tests de l'extension (faux VS Code + faux Code for IBM i, données simulées)
npm run vscode:harness      # panneau de l'extension dans un navigateur : http://127.0.0.1:3998
npm run test:web            # tests des modules de l'application web
npm run vscode:package      # construit dist/ibmi-reference-explorer-<version>.vsix
```

## Application web locale

Prérequis : Node.js 26 (voir `.node-version`, utilisé automatiquement par fnm) et un JDK 11+.

```bash
export JAVA_HOME=$(/usr/libexec/java_home)   # macOS ; nécessaire pour compiler le pont Java
npm install
cp .env.example .env                          # optionnel : valeurs par défaut du formulaire
```

```bash
npm start        # http://127.0.0.1:3000, connexion à un vrai IBM i
npm run mock     # même interface avec un jeu de données fictif, sans IBM i
```

En mode simulé, le mot de passe `bad` simule un refus de connexion et un hôte contenant
`unreachable` simule un hôte injoignable.

## Module « Liens wiki »

L'interface renvoie à la volée vers les pages du dépôt [wiki-ibm](https://github.com/dylan-bialade/wiki-ibm),
après un scan comme après l'import d'un JSON :

* le tiroir d'un objet affiche « Documentation (wiki) » selon son type réel (RPG, RPGLE, CLP, PF, PRTF…) ;
* les termes reconnus dans les descriptions et les libellés de champs deviennent cliquables.

Les types et les termes se règlent dans `web/addons/wiki-links/public/terms.json` (recharger la page ensuite).
Ils désignent les pages par des identifiants stables : le chemin actuel vient du registre `liens.json` du wiki,
lu sur GitHub au chargement de la page (aucune donnée du scan n'est envoyée). Hors-ligne, la copie
`web/addons/wiki-links/public/liens.json` est utilisée.

## Consultation du code (lecture seule)

L'onglet « Code » du tiroir affiche le membre source d'un objet, lu en direct sur l'IBM i (connexion requise ;
le JSON exporté ne contient aucun source, et rien n'est écrit sur le disque).

* Le membre est lu par un alias temporaire dans `QTEMP` ; aucune instruction n'écrit dans le source.
* Pour un programme ILE sans emplacement de source dans le scan, il est recherché dans
  `QSYS2.BOUND_MODULE_INFO` ; sinon, saisissez bibliothèque, fichier et membre.
* Un nom d'objet du scan ouvre cet objet, un mot-clé connu renvoie au wiki
  (`web/addons/source-viewer/public/keywords.json`), un autre mot surligne ses occurrences.
* Tests : `node --test web/addons/source-viewer/source-viewer.test.js`

## Assistant IA (bouton « Claude »)

Un chat ancré à droite du scanner. Claude consulte lui-même les données du site (recherche d'objets, détail,
appelants et références, objet affiché) et les pages du wiki ; chaque consultation s'affiche dans la discussion.

* **Clé API obligatoire** : à ajouter dans l'encart de la fenêtre « Connexion IBM i ». Elle est enregistrée **en clair**
  dans le fichier `.env` du site (ignoré par Git), sous `ANTHROPIC_API_KEY`. Une installation = une clé : toute
  personne qui ouvre ce site l'utilise, et en enregistrer une autre la remplace. L'usage est facturé par Anthropic.
* Ce qui part chez Anthropic : vos messages et les résultats des consultations (noms, descriptions, références).
  Le code ouvert n'est lu que si « Partager le code ouvert » est coché. Hôte, profil et propriétaires ne font partie
  d'aucun outil, mais un nom ou une description peut être confidentiel : vérifiez que vous avez le droit de les transmettre.
* Claude n'a aucun accès à l'IBM i : il ne lance ni scan, ni lecture de source.
* Le serveur n'écoute que sur `127.0.0.1` en HTTP : il n'est pas conçu pour être partagé sur un réseau.
* **Signalement automatique** : quand Claude constate qu'une information manque ou est fausse, il lit la liste des
  manques déjà signalés puis, si le sujet est nouveau, ajoute un intitulé et une courte description dans
  `docs/manquant.md`. Le commit va sur la branche `signalements-claude` ; `main` n'est jamais poussée.
  Lire le fichier : https://github.com/dylan-bialade/wiki-ibm/blob/signalements-claude/docs/manquant.md
  Après intégration, garder le titre et passer le statut à « traité ».
  - Ajout **sans relecture** dans un dépôt public. Code, liens, secrets, adresses et noms du scan (bibliothèques,
    objets, hôte, profil) sont bloqués, mais ce filtre ne détecte pas tout (nom d'entreprise, énoncé…).
  - Le serveur utilise un clone du wiki (`WIKI_DIR`, par défaut `wiki-ibm` dans le dossier utilisateur) et les
    identifiants Git de la machine : une clé API ne donne aucun droit sur GitHub. Sur un autre PC, il faut un droit
    d'écriture sur le wiki. Désactiver : `WIKI_SIGNALEMENT=0`. 20 ajouts par jour au maximum.
* Tests (fausse API, dépôt Git local jetable) : `node --test web/addons/ai-assistant/ai-assistant.test.js web/addons/ai-assistant/signalement.test.js`

## Données

* Les scans sont mis en cache (dossier `cache/` pour l'application web, stockage de l'extension dans VS Code),
  sans identifiants. Cochez « Forcer le rafraîchissement » pour relancer.
* « Exporter » enregistre le scan courant en JSON, réimportable hors-ligne avec « Importer un JSON ».
