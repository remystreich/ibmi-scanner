# IBM i Reference Explorer pour VS Code

Documentation interactive d'une base de code IBM i, sur la connexion **Code for IBM i** :

* arbres **Programmes → Fichiers** et **Fichiers → Programmes** (DSPPGMREF), avec programmes de service liés ;
* métadonnées exactes des objets (DSPOBJD via `QSYS2.OBJECT_STATISTICS`) et relations PF ↔ LF (DSPDBR) ;
* champs et clés des PF, LF, DSPF et PRTF (DSPFFD + DSPFD `*ACCPTH`) ;
* **ouverture du membre source** d'un objet dans l'éditeur.

## Utilisation

1. Connectez-vous à un système avec Code for IBM i.
2. Palette de commandes : **IBM i Reference Explorer : Ouvrir l'explorateur de références**,
   ou clic droit sur une bibliothèque (navigateur d'objets ou liste de bibliothèques) :
   **Explorer les références (DSPPGMREF)**.
3. Indiquez les bibliothèques par ordre de priorité, puis **Scanner**.

Aucun mot de passe n'est demandé : tout passe par le job SQL de Code for IBM i
(les commandes CL via `QSYS2.QCMDEXC`, fichiers temporaires dans `QTEMP`).
Les scans sont mis en cache localement ; cochez « Forcer le rafraîchissement » pour relancer.
