# IBM i Reference Explorer

Documentation interactive d'une base de code IBM i : arbres Programmes ↔ Fichiers (DSPPGMREF),
métadonnées des objets (DSPOBJD), structure et clés des fichiers (DSPFFD / DSPFD), relations PF ↔ LF (DSPDBR).
La spécification complète est dans `claude.md`.

## Installation

Prérequis : Node.js 26 (voir `.node-version`, utilisé automatiquement par fnm) et un JDK 11+.

```bash
export JAVA_HOME=$(/usr/libexec/java_home)   # macOS ; nécessaire pour compiler le pont Java
npm install
cp .env.example .env                          # optionnel : valeurs par défaut du formulaire
```

## Lancement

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

Les types et les termes se règlent dans `addons/wiki-links/public/terms.json` (recharger la page ensuite).
Ils désignent les pages par des identifiants stables : le chemin actuel vient du registre `liens.json` du wiki,
lu sur GitHub au chargement de la page (aucune donnée du scan n'est envoyée). Hors-ligne, la copie
`addons/wiki-links/public/liens.json` est utilisée.

## Thème sombre

Le bouton « Thème sombre / Thème clair » de l'en-tête bascule l'affichage. Sans choix, le thème suit le réglage
du système. Les couleurs sont dans `public/theme-dark.css`.

## Données

* Les scans sont mis en cache dans `cache/` (sans identifiants). Cochez « Forcer le rafraîchissement » pour relancer.
* « Exporter » enregistre le scan courant en JSON, réimportable hors-ligne avec « Importer un JSON ».
