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
| Langue (français / anglais) | Celle de VS Code | Celle du navigateur |

## Extension VS Code

Présentation pour le Marketplace : [`vscode/README.md`](vscode/README.md) (anglais),
[`vscode/README.fr.md`](vscode/README.fr.md) (français).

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
                            # (VSCODE_LANG=en npm run vscode:harness : VS Code simulé en anglais)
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

## Données

* Les scans sont mis en cache (dossier `cache/` pour l'application web, stockage de l'extension dans VS Code),
  sans identifiants. Cochez « Forcer le rafraîchissement » pour relancer.
* « Exporter » enregistre le scan courant en JSON, réimportable hors-ligne avec « Importer un JSON ».

## Licence

[MIT](LICENSE). Projet sans lien avec IBM ; IBM et IBM i sont des marques d'International Business Machines Corporation.
