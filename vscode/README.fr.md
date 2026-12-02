# IBM i Reference Explorer

Documentation interactive d'une base de code IBM i, directement dans VS Code, sur votre connexion
**[Code for IBM i](https://marketplace.visualstudio.com/items?itemName=halcyontechltd.code-for-ibmi)**.
Indiquez une liste de bibliothèques, lancez le scan et parcourez quels programmes utilisent quels fichiers, et inversement.

*[English version](README.md)*

![Arbre Programmes → Fichiers et tiroir d'inspection](../docs/images/programs-tree.png)

## Fonctionnalités

* Arbres **Programmes → Fichiers** et **Fichiers → Programmes** construits à partir de `DSPPGMREF`, avec
  l'usage de chaque fichier (lecture, écriture, mise à jour…), les programmes appelés et les programmes
  de service liés.
* **Priorité de la liste de bibliothèques** : les bibliothèques sont scannées dans l'ordre indiqué, comme
  une `*LIBL` ; un objet présent dans plusieurs bibliothèques est pris dans la première, les autres sont signalées.
* **Métadonnées exactes des objets** (`DSPOBJD` via `QSYS2.OBJECT_STATISTICS`) : attribut, propriétaire,
  taille, création, modification, dernière utilisation, membre source.
* **Relations base de données** (`DSPDBR`) : fichier physique ↔ logiques, vues et index.
* **Structure des fichiers** PF, LF, DSPF et PRTF (DDS ou SQL) : zones (`DSPFFD`) et clés
  (`DSPFD *ACCPTH`), par format. Copie d'un format en tableau, en liste de noms ou en `dcl-ds` RPG libre.
* **Ouverture du source** de n'importe quel objet : membre source, ou un source par module pour les
  programmes ILE (membre ou fichier de l'IFS).
* Filtres par bibliothèque, nom ou texte, type d'objet ; objets masqués ; compactage des utilitaires.
* Thèmes clair et sombre, français et anglais (selon la langue d'affichage de VS Code).
* Scans mis en cache localement ; export / import d'un scan en JSON.

## Utilisation

1. Connectez-vous à un système avec Code for IBM i.
2. Palette de commandes : **IBM i Reference Explorer : Ouvrir l'explorateur de références**,
   ou clic droit sur une ou plusieurs bibliothèques (navigateur d'objets ou liste de bibliothèques) :
   **Explorer les références (DSPPGMREF)**.
3. Indiquez les bibliothèques par ordre de priorité, puis **Scanner**.
4. Cliquez sur un nœud pour afficher ses propriétés, son source et, pour un fichier, sa structure.

## Prérequis

* Code for IBM i (installé automatiquement), connecté avec son job SQL actif.
* IBM i 7.3 ou ultérieur. Les liaisons de programmes de service et les sources des modules ILE utilisent
  `QSYS2.BOUND_SRVPGM_INFO` et `QSYS2.BOUND_MODULE_INFO` (7.4, ou 7.3 avec un groupe de PTF Db2 récent) :
  sans elles, un simple avertissement s'affiche.
* Droit `*USE` sur les bibliothèques et objets scannés.

## Ce qui s'exécute sur le système

Tout passe par le job SQL de Code for IBM i : aucun mot de passe demandé, aucune autre connexion.
L'extension ne fait que **lire** : les commandes CL (`DSPPGMREF`, `DSPDBR`, `DSPFFD`, `DSPFD`) passent
par `QSYS2.QCMDEXC` et écrivent leurs fichiers de sortie dans `QTEMP` ; les résultats sont lus par des
requêtes SQL paramétrées sur les services `QSYS2`. Rien n'est modifié hors de `QTEMP`.

Les scans sont mis en cache dans le stockage de l'extension, sur votre poste. Aucune télémétrie.

## Licence et marques

[MIT](../LICENSE). Ce projet n'est ni affilié à IBM, ni approuvé ou soutenu par IBM. IBM et IBM i sont
des marques d'International Business Machines Corporation.
