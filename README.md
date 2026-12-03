# Mes Chaînes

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
