# Mes Chaînes

## 🌐 Version web (v2.3.0) — **baiji.fr/Youtube-perso/**
Une appli web installée depuis **Brave** : les vidéos se lisent directement dedans, avec le blocage des pubs de Brave.

- **Fil** : les vidéos de mes chaînes, **sans Shorts**, par catégorie, badge « VU », filtre « Non vues »
- **Découvrir** : des vidéos de chaînes « en observation » (change chaque jour) + des recherches sur mes thèmes
  (avec une clé API YouTube) ; 👍 pour suivre la chaîne, 👎 pour ne plus la voir
- **Shorts** : ceux de mes chaînes, rangés à part, ou des Shorts de découverte ; glisser pour passer au suivant
- **Plus tard** : ma liste à regarder plus tard, et « Reprendre » les vidéos commencées
- **v2.3** : plein écran en paysage, le son continue quand on change d'appli (option « lecture en arrière-plan » de Brave),
  commentaires sous la vidéo (clé API)
- **Abonnements depuis l'appli (v2.2)** : ⋮ → « S'abonner » / « Se désabonner », liste des chaînes dans les réglages
  (nécessite un jeton GitHub fine-grained : Contents + Actions en écriture sur ce dépôt). Tirer pour rafraîchir relance le robot.
- **Vues et durées partout (v2.2)** : demandées à l'API YouTube avec la clé ; recherches Découvrir triées par vues, sans Shorts
- **Façon YouTube (v2.1)** : durée sur les miniatures, barre rouge de progression, mini-lecteur en bas
  (bouton Retour = réduire), reprise là où on s'était arrêté, loupe de recherche, tirer pour rafraîchir

### Comment ça marche
- `channels.json` : **ma liste de chaînes** (à modifier depuis l'appli GitHub), les chaînes en observation et les thèmes.
- `scripts/build-feed.mjs` : le robot. Toutes les heures (GitHub Actions, `site.yml`), il lit les flux RSS
  de YouTube (sans clé) et fabrique `feed.json`. Astuce : la liste cachée `UULF…` d'une chaîne ne contient
  que les vidéos classiques, `UUSH…` que les Shorts.
- `web/` : l'appli (HTML/CSS/JS sans dépendance). Vues, Plus tard et clé API restent sur le téléphone.

### Mise en place (une seule fois)
1. Settings → Pages → Source : **GitHub Actions**.
2. Actions → « Site web » → **Run workflow**.
3. Sur le téléphone : ouvrir baiji.fr/Youtube-perso/ dans Brave → menu ⋮ → **Installer l'appli**.
4. Facultatif, pour Découvrir : créer une clé « YouTube Data API v3 » sur console.cloud.google.com,
   la limiter au site `baiji.fr/*`, puis la coller dans les réglages de l'appli.

---

## 📱 Version Android (v1.0.0)

Mon YouTube à moi, pour Android : les dernières vidéos **des seules chaînes que j'ai choisies**,
rangées par catégories, sans algorithme, sans Shorts, et **ouvertes dans Brave (donc sans pub)**.

## Principe
- Chaque chaîne YouTube publie un flux RSS public avec ses 15 dernières vidéos : l'appli les lit
  toutes en parallèle et les trie de la plus récente à la plus ancienne. Pas de compte Google, pas de clé d'API.
- Toucher une vidéo l'ouvre dans **Brave**, qui bloque les pubs YouTube.
  L'appli elle-même ne bloque rien : elle ne casse donc pas quand YouTube change quelque chose.

## Fonctions (v1.0.0)
- Ajouter une chaîne : bouton **+** (`@pseudo`, lien de chaîne ou lien de vidéo),
  ou **Partager** une vidéo depuis l'appli YouTube / Brave → « Ajouter à Mes Chaînes »
- **Catégories** = onglets (Tout, Photo, Électronique…, Plus tard), ordre réglable
- **Masquer les Shorts** (et les directs), **masquer les vidéos vues**
- Badge « VU » sur les vidéos déjà ouvertes, « Tout marquer comme vu »
- Appui long sur une vidéo : à regarder plus tard, vue / non vue, toutes les vidéos de la chaîne, partager
- Tirer vers le bas pour actualiser (automatique toutes les 30 min à l'ouverture)
- Couleurs de la charte SV (thème sombre, icône teal)

## Installation
GitHub Actions compile l'APK à chaque push : onglet **Releases** → `MesChaines-vX.Y.Z.apk`.

## Astuces Brave
- Lecture en arrière-plan : Brave → Paramètres → Médias → « Lecture en arrière-plan YouTube ».
- Si Brave renvoie les vidéos vers l'appli YouTube : Brave → Paramètres → désactiver « Ouvrir les liens dans les applis ».
