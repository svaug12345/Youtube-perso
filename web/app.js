// =============================================================================================
// Mes Chaînes — appli web
// Tout se passe dans le navigateur (Brave) : pas de serveur à nous.
//  - feed.json  : préparé toutes les heures par le robot GitHub (scripts/build-feed.mjs)
//  - localStorage : ce qui est propre à ce téléphone (vues, reprise, Plus tard, clé API, réglages)
//  - API YouTube : seulement pour les recherches (Découvrir, loupe), si une clé est réglée
//
// Nouveautés v2.1.0 (« façon YouTube ») : durée sur les miniatures, barre rouge de progression,
// mini-lecteur en bas de l'écran, reprise là où on s'était arrêté, recherche, tirer pour rafraîchir.
// Nouveautés v2.2.0 : s'abonner / se désabonner depuis l'appli (via un jeton GitHub), vues et durées
// partout (API YouTube), recherches Découvrir plus pertinentes, robot relancé depuis l'appli.
// Nouveautés v2.3.0 : plein écran en paysage, le son continue quand on change d'appli, commentaires.
// =============================================================================================

const VERSION = "2.3.1";
const DEPOT = "https://github.com/svaug12345/Youtube-perso";
const EDITER_CHAINES = `${DEPOT}/edit/main/channels.json`;   // ouvre l'éditeur GitHub de la liste
const PAR_PAGE = 40;                                          // vidéos affichées avant « Voir plus »

// ---------------------------------------------------------------------------------------------
// Petite mémoire locale. Chaque lecture/écriture est protégée par try/catch : en navigation
// privée ou si le stockage est plein, l'appli continue de marcher (elle oublie juste).
// ---------------------------------------------------------------------------------------------
const memoire = {
  lire(cle, defaut) {
    try { const v = localStorage.getItem("mc." + cle); return v === null ? defaut : JSON.parse(v); }
    catch { return defaut; }
  },
  ecrire(cle, valeur) {
    try { localStorage.setItem("mc." + cle, JSON.stringify(valeur)); } catch { /* tant pis */ }
  },
};

// L'état de l'appli : tout ce qu'il faut pour redessiner l'écran.
const etat = {
  donnees: null,                                   // contenu de feed.json
  chaines: new Map(),                              // identifiant de chaîne → { titre, avatar, categorie }
  onglet: memoire.lire("onglet", "fil"),
  filtre: "Tout",                                  // catégorie choisie dans le Fil, ou "ch:UC…" pour une chaîne
  sourceShorts: "miennes",                         // « miennes » ou « decouverte »
  limite: PAR_PAGE,
  vues: new Set(memoire.lire("vues", [])),         // vidéos regardées jusqu'au bout (ou marquées vues)
  positions: memoire.lire("positions", {}),        // reprise : id → { t: secondes, d: durée }
  plusTard: memoire.lire("plusTard", []),          // vidéos complètes (pour les afficher sans feed.json)
  masquerVues: memoire.lire("masquerVues", false),
  cle: memoire.lire("cle", ""),                    // clé API YouTube (facultative)
  jeton: memoire.lire("jeton", ""),                // jeton GitHub (facultatif) : abonnements + relance du robot
  themes: memoire.lire("themes", null),            // null = utiliser ceux de channels.json
  bloquees: new Set(memoire.lire("bloquees", [])), // chaînes refusées (👎) dans Découvrir
  recherches: null,                                // résultats de recherche Découvrir (vidéos)
  recherchesShorts: null,                          // idem pour les Shorts
  recherche: null,                                 // texte tapé dans la loupe (null = pas de recherche)
  rechercheYT: null,                               // résultats YouTube de la loupe
};

const $ = (sel) => document.querySelector(sel);
const contenu = $("#contenu");

// ---------------------------------------------------------------------------------------------
// Outils d'affichage
// ---------------------------------------------------------------------------------------------

/** Évite qu'un titre contenant « < » casse la page (ou injecte du code). */
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** « il y a 3 heures », « il y a 2 jours »… */
const rtf = new Intl.RelativeTimeFormat("fr", { numeric: "auto" });
function ilYa(iso) {
  const s = (new Date(iso) - Date.now()) / 1000;
  for (const [unite, duree] of [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600], ["minute", 60]]) {
    if (Math.abs(s) >= duree) return rtf.format(Math.round(s / duree), unite);
  }
  return "à l'instant";
}

/** 1234567 → « 1,2 M vues » */
const nf = new Intl.NumberFormat("fr", { notation: "compact", maximumFractionDigits: 1 });
const vues = (n) => (n ? `${nf.format(n)} vues` : "");

/** 754 → « 12:34 », 3723 → « 1:02:03 » */
function formatDuree(s) {
  if (!s) return "";
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = Math.floor(s % 60);
  const deux = (n) => String(n).padStart(2, "0");
  return h ? `${h}:${deux(m)}:${deux(sec)}` : `${m}:${deux(sec)}`;
}

/** Miniature YouTube. hqdefault est en 4:3 avec des bandes : object-fit: cover les coupe. */
const miniature = (id) => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;

/** Nom et avatar de la chaîne d'une vidéo (du feed, ou fournis par la recherche API). */
const chaineDe = (v) => etat.chaines.get(v.ch) ?? { titre: v.chTitre ?? "", avatar: null, categorie: null };

/** Part regardée d'une vidéo (0 à 1), pour la barre rouge. */
function avancement(v) {
  if (etat.vues.has(v.id)) return 1;
  const p = etat.positions[v.id];
  return p && p.d ? Math.min(1, p.t / p.d) : 0;
}

function toast(texte) {
  const t = $("#toast");
  t.textContent = texte;
  t.hidden = false;
  clearTimeout(toast.minuteur);
  toast.minuteur = setTimeout(() => (t.hidden = true), 2600);
}

const ICONES = {
  plus: '<svg viewBox="0 0 24 24"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></svg>',
  horloge: '<svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 10.4 3.2 3.2-1.4 1.4L11 13.2V6h2z"/></svg>',
  oeil: '<svg viewBox="0 0 24 24"><path d="M12 5C6 5 2 12 2 12s4 7 10 7 10-7 10-7-4-7-10-7zm0 11a4 4 0 1 1 0-8 4 4 0 0 1 0 8z"/></svg>',
  liste: '<svg viewBox="0 0 24 24"><path d="M4 5h16v2H4zm0 6h16v2H4zm0 6h10v2H4z"/></svg>',
  partager: '<svg viewBox="0 0 24 24"><path d="M18 16a3 3 0 0 0-2.2 1l-7-4a3 3 0 0 0 0-2l7-4A3 3 0 1 0 15 5l-7 4a3 3 0 1 0 0 6l7 4a3 3 0 1 0 3-3z"/></svg>',
  externe: '<svg viewBox="0 0 24 24"><path d="M14 3h7v7h-2V6.4l-9.3 9.3-1.4-1.4L17.6 5H14zM5 5h6v2H5v12h12v-6h2v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z"/></svg>',
  pouceHaut: '<svg viewBox="0 0 24 24"><path d="M2 21h4V9H2zm20-11a2 2 0 0 0-2-2h-6.3l1-4.6v-.3a1.5 1.5 0 0 0-.4-1L13.2 1 7.6 6.6A2 2 0 0 0 7 8v11a2 2 0 0 0 2 2h9a2 2 0 0 0 1.8-1.2l3-7.1.2-.7z"/></svg>',
  cloche: '<svg viewBox="0 0 24 24"><path d="M12 22a2 2 0 0 0 2-2h-4a2 2 0 0 0 2 2zm6-6V11a6 6 0 0 0-5-5.9V4a1 1 0 0 0-2 0v1.1A6 6 0 0 0 6 11v5l-2 2v1h16v-1z"/></svg>',
  moins: '<svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm5 11H7v-2h10z"/></svg>',
  pleinEcran: '<svg viewBox="0 0 24 24"><path d="M5 5h5v2H7v3H5zm9 0h5v5h-2V7h-3zM5 14h2v3h3v2H5zm12 0h2v5h-5v-2h3z"/></svg>',
  pouceBas: '<svg viewBox="0 0 24 24"><path d="M22 3h-4v12h4zM2 14a2 2 0 0 0 2 2h6.3l-1 4.6v.3c0 .4.2.8.4 1l1.1 1.1 5.6-5.6A2 2 0 0 0 17 16V5a2 2 0 0 0-2-2H6a2 2 0 0 0-1.8 1.2l-3 7.1L1 12z"/></svg>',
  haut: '<svg viewBox="0 0 24 24"><path d="m12 8-6 6 1.4 1.4 4.6-4.6 4.6 4.6L18 14z"/></svg>',
  bas: '<svg viewBox="0 0 24 24"><path d="m12 16 6-6-1.4-1.4-4.6 4.6-4.6-4.6L6 10z"/></svg>',
  lecture: '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>',
  pause: '<svg viewBox="0 0 24 24"><path d="M6 5h4v14H6zm8 0h4v14h-4z"/></svg>',
  loupe: '<svg viewBox="0 0 24 24"><path d="M10 3a7 7 0 0 1 5.6 11.2l5.1 5.1-1.4 1.4-5.1-5.1A7 7 0 1 1 10 3zm0 2a5 5 0 1 0 0 10 5 5 0 0 0 0-10z"/></svg>',
};

// ---------------------------------------------------------------------------------------------
// Chargement de feed.json (préparé par le robot GitHub)
// ---------------------------------------------------------------------------------------------
async function charger() {
  try {
    // ?t=… : on contourne le cache du navigateur pour avoir la toute dernière version.
    const r = await fetch(`feed.json?t=${Date.now()}`);
    if (!r.ok) throw new Error(r.status);
    etat.donnees = await r.json();
  } catch {
    // Pas de réseau : le « service worker » (sw.js) a peut-être gardé une copie.
    try { etat.donnees = await (await fetch("feed.json")).json(); } catch { etat.donnees = etat.donnees ?? null; }
  }
  etat.chaines = new Map((etat.donnees?.chaines ?? []).map((c) => [c.id, c]));
  const maj = etat.donnees?.genere;
  $("#maj").textContent = maj ? `màj ${ilYa(maj)}` : "";
  afficher();
  // Vues et durées manquantes : on les demande à l'API YouTube (1 unité de quota pour 50 vidéos).
  const d = etat.donnees;
  if (d && await enrichir([...d.videos, ...(d.decouverte ?? []), ...etat.plusTard])) afficher();
  // Fil vieux de plus de 90 min et jeton GitHub réglé : on relance le robot nous-mêmes (une fois).
  if (maj && etat.jeton && !relanceAuto && Date.now() - new Date(maj) > 90 * 60000) {
    relanceAuto = true;
    demanderMiseAJour(false);
  }
}
let relanceAuto = false;

// ---------------------------------------------------------------------------------------------
// Dessin d'une vidéo (format paysage) et d'un Short (format portrait)
// ---------------------------------------------------------------------------------------------
function carteVideo(v, { pouces = false } = {}) {
  completer(v);                                    // vues et durée venues de l'API, si on les a
  const c = chaineDe(v);
  const part = avancement(v);
  const infos = [c.titre, vues(v.vues), v.date && ilYa(v.date)].filter(Boolean).join(" · ");
  return `
    <article class="video" data-id="${esc(v.id)}">
      <button class="vignette" data-action="lire" aria-label="Lire ${esc(v.titre)}">
        <img loading="lazy" src="${miniature(v.id)}" alt="">
        ${v.duree ? `<span class="duree">${formatDuree(v.duree)}</span>` : ""}
        ${part > 0 ? `<span class="progression"><i style="width:${Math.max(4, part * 100)}%"></i></span>` : ""}
      </button>
      <div class="ligne">
        ${c.avatar ? `<img class="avatar" loading="lazy" src="${esc(c.avatar)}" alt="">` : '<span class="avatar"></span>'}
        <div class="textes" data-action="lire">
          <h3>${esc(v.titre)}</h3>
          <div class="meta">${esc(infos)}</div>
        </div>
        <button class="plus" data-action="menu" aria-label="Plus d'actions">${ICONES.plus}</button>
      </div>
      ${pouces ? `<div class="pouces">
        <button data-action="pouce-haut">${ICONES.pouceHaut} Suivre la chaîne</button>
        <button data-action="pouce-bas">${ICONES.pouceBas} Pas pour moi</button>
      </div>` : ""}
    </article>`;
}

function carteShort(v) {
  return `
    <button class="short" data-id="${esc(v.id)}" data-action="lire">
      <img loading="lazy" src="${miniature(v.id)}" alt="">
      <span class="legende">${esc(v.titre)}<small>${esc(chaineDe(v).titre)}</small></span>
    </button>`;
}

/** Le bouton « Voir plus » en bas des longues listes. */
const voirPlus = (total) => total > etat.limite
  ? `<div style="text-align:center"><button class="bouton secondaire" data-action="voir-plus">Voir plus (${total - etat.limite})</button></div>` : "";

// La liste affichée est gardée ici pour retrouver une vidéo à partir de son identifiant.
let listeAffichee = [];

// ---------------------------------------------------------------------------------------------
// Les quatre onglets (+ l'écran de recherche)
// ---------------------------------------------------------------------------------------------
function afficher() {
  document.querySelectorAll("#onglets button").forEach((b) => b.classList.toggle("actif", b.dataset.onglet === etat.onglet && etat.recherche === null));
  $("#filtres").innerHTML = "";
  if (etat.recherche !== null) return afficherRecherche();
  if (!etat.donnees && etat.onglet !== "plustard") {
    contenu.innerHTML = `<div class="vide"><strong>Pas encore de vidéos</strong>
      Le robot GitHub n'a pas encore préparé ton fil, ou tu n'as pas de réseau.
      <br><button class="bouton" data-action="recharger">Réessayer</button></div>`;
    return;
  }
  ({ fil: afficherFil, decouvrir: afficherDecouvrir, shorts: afficherShorts, plustard: afficherPlusTard })[etat.onglet]();
}

// ----- Accueil : les vidéos de mes chaînes, sans Shorts -----
function afficherFil() {
  const tout = etat.donnees.videos;
  const categories = [...new Set(etat.donnees.chaines.filter((c) => !c.observation).map((c) => c.categorie))].sort();

  // Pastilles : Tout, chaque catégorie, (la chaîne choisie), et l'interrupteur « Non vues »
  let pastilles = ["Tout", ...categories].map((cat) =>
    `<button class="pastille ${etat.filtre === cat ? "actif" : ""}" data-filtre="${esc(cat)}">${esc(cat)}</button>`).join("");
  if (etat.filtre.startsWith("ch:")) {
    pastilles = `<button class="pastille actif" data-filtre="Tout">✕ ${esc(chaineDe({ ch: etat.filtre.slice(3) }).titre)}</button>` + pastilles;
  }
  pastilles += `<button class="pastille ${etat.masquerVues ? "actif" : ""}" data-action="basculer-vues">Non vues</button>`;
  $("#filtres").innerHTML = pastilles;

  let liste = tout.filter((v) => {
    if (etat.filtre.startsWith("ch:")) return v.ch === etat.filtre.slice(3);
    return etat.filtre === "Tout" || chaineDe(v).categorie === etat.filtre;
  });
  if (etat.masquerVues) liste = liste.filter((v) => !etat.vues.has(v.id));

  listeAffichee = liste;
  if (!liste.length) {
    contenu.innerHTML = etat.donnees.chaines.length
      ? `<div class="vide"><strong>Tout est vu 👌</strong>Rien de nouveau ici pour l'instant.</div>`
      : `<div class="vide"><strong>Aucune chaîne</strong>Ajoute tes chaînes dans channels.json.<br>
         <a class="bouton" href="${EDITER_CHAINES}" target="_blank" rel="noopener">Modifier mes chaînes</a></div>`;
    return;
  }
  contenu.innerHTML = `<div class="grille">${liste.slice(0, etat.limite).map((v) => carteVideo(v)).join("")}</div>${voirPlus(liste.length)}`;
}

// ----- Découvrir : chaînes en observation + recherches sur mes thèmes -----
function themes() {
  return (etat.themes ?? etat.donnees?.themes ?? []).map((t) => t.trim()).filter(Boolean);
}

/** Les vidéos proposées ne doivent venir ni de mes chaînes (déjà dans le fil), ni de chaînes refusées. */
function filtrerDecouverte(liste) {
  const suivies = new Set((etat.donnees?.chaines ?? []).filter((c) => !c.observation).map((c) => c.id));
  const dejaVu = new Set();
  return liste.filter((v) => {
    if (suivies.has(v.ch) || etat.bloquees.has(v.ch) || dejaVu.has(v.id)) return false;
    dejaVu.add(v.id);
    return true;
  });
}

/** Mélange stable sur la journée : l'ordre change chaque jour mais pas à chaque ouverture. */
function melangeDuJour(liste) {
  let graine = Number(new Date().toISOString().slice(0, 10).replace(/-/g, ""));
  const hasard = () => ((graine = (graine * 9301 + 49297) % 233280) / 233280);
  return liste.map((v) => [hasard(), v]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
}

function afficherDecouvrir() {
  const observation = melangeDuJour(filtrerDecouverte(etat.donnees.decouverte ?? [])).slice(0, 12);
  let html = "";

  // 1) Recherches sur mes thèmes (API YouTube)
  html += `<div class="section"><h2>Sur tes thèmes</h2><span>${esc(themes().join(" · "))}</span></div>`;
  if (!etat.cle) {
    html += `<div class="encart"><strong>Ajoute une clé API YouTube</strong> pour voir ici des vidéos récentes
      sur tes thèmes, venues de chaînes que tu ne connais pas encore.
      <br><button class="bouton" data-action="reglages">Régler la clé</button></div>`;
  } else if (etat.recherches === null) {
    html += `<div class="vide">Recherche en cours…</div>`;
    lancerRecherches("video");
  } else if (etat.recherches.erreur) {
    html += `<div class="encart">${esc(etat.recherches.erreur)}</div>`;
  } else {
    const r = filtrerDecouverte(etat.recherches.videos);
    html += r.length ? `<div class="grille">${r.slice(0, 18).map((v) => carteVideo(v, { pouces: true })).join("")}</div>`
      : `<div class="vide">Rien de nouveau sur tes thèmes aujourd'hui.</div>`;
  }

  // 2) Chaînes « en observation »
  html += `<div class="section"><h2>Chaînes en observation</h2><span>change chaque jour</span></div>`;
  html += observation.length ? `<div class="grille">${observation.map((v) => carteVideo(v, { pouces: true })).join("")}</div>`
    : `<div class="vide">Ajoute des chaînes dans « observation » de channels.json pour en voir ici.</div>`;

  listeAffichee = [...filtrerDecouverte(etat.recherches?.videos ?? []), ...observation];
  contenu.innerHTML = html;
}

// ----- Shorts : ceux de mes chaînes, ou des Shorts de découverte -----
function afficherShorts() {
  $("#filtres").innerHTML = `
    <button class="pastille ${etat.sourceShorts === "miennes" ? "actif" : ""}" data-source="miennes">Mes chaînes</button>
    <button class="pastille ${etat.sourceShorts === "decouverte" ? "actif" : ""}" data-source="decouverte">Découverte</button>`;

  let liste;
  if (etat.sourceShorts === "miennes") {
    liste = etat.donnees.shorts;
  } else if (!etat.cle) {
    contenu.innerHTML = `<div class="encart"><strong>Clé API nécessaire</strong> pour chercher des Shorts sur tes thèmes.
      <br><button class="bouton" data-action="reglages">Régler la clé</button></div>`;
    listeAffichee = [];
    return;
  } else if (etat.recherchesShorts === null) {
    contenu.innerHTML = `<div class="vide">Recherche en cours…</div>`;
    lancerRecherches("short");
    return;
  } else if (etat.recherchesShorts.erreur) {
    contenu.innerHTML = `<div class="encart">${esc(etat.recherchesShorts.erreur)}</div>`;
    return;
  } else {
    liste = filtrerDecouverte(etat.recherchesShorts.videos);
  }
  listeAffichee = liste;
  contenu.innerHTML = liste.length
    ? `<div class="grille-shorts">${liste.slice(0, etat.limite).map(carteShort).join("")}</div>${voirPlus(liste.length)}`
    : `<div class="vide"><strong>Aucun Short</strong>Tes chaînes n'en ont pas publié récemment.</div>`;
}

// ----- Plus tard (+ « Reprendre » : les vidéos commencées) -----
function afficherPlusTard() {
  // Vidéos commencées mais pas finies, retrouvées dans le fil ou dans Plus tard
  const connues = new Map([...(etat.donnees?.videos ?? []), ...(etat.donnees?.decouverte ?? []), ...etat.plusTard].map((v) => [v.id, v]));
  const enCours = Object.keys(etat.positions).map((id) => connues.get(id)).filter((v) => v && !etat.vues.has(v.id));
  let html = "";
  if (enCours.length) {
    html += `<div class="section"><h2>Reprendre</h2></div><div class="grille">${enCours.map((v) => carteVideo(v)).join("")}</div>`;
  }
  html += `<div class="section"><h2>À regarder plus tard</h2></div>`;
  html += etat.plusTard.length
    ? `<div class="grille">${etat.plusTard.map((v) => carteVideo(v)).join("")}</div>`
    : `<div class="vide">Touche ⋮ sur une vidéo puis « À regarder plus tard ».</div>`;
  listeAffichee = [...enCours, ...etat.plusTard];
  contenu.innerHTML = html;
}

// ----- Recherche (loupe) : d'abord dans mes vidéos, puis sur YouTube si une clé est réglée -----
function afficherRecherche() {
  const q = etat.recherche.trim().toLowerCase();
  if (!q) { contenu.innerHTML = `<div class="vide">Tape un mot : titre de vidéo ou nom de chaîne.</div>`; listeAffichee = []; return; }
  const toutes = new Map();
  for (const v of [...(etat.donnees?.videos ?? []), ...(etat.donnees?.decouverte ?? []), ...etat.plusTard]) toutes.set(v.id, v);
  const mots = q.split(/\s+/);
  const trouvees = [...toutes.values()].filter((v) => {
    const texte = `${v.titre} ${chaineDe(v).titre}`.toLowerCase();
    return mots.every((m) => texte.includes(m));
  });
  let html = `<div class="section"><h2>Dans mes vidéos</h2><span>${trouvees.length} résultat(s)</span></div>`;
  html += trouvees.length ? `<div class="grille">${trouvees.slice(0, 30).map((v) => carteVideo(v)).join("")}</div>` : `<div class="vide">Rien dans ton fil.</div>`;
  html += `<div class="section"><h2>Sur YouTube</h2></div>`;
  const yt = etat.rechercheYT?.q === q ? etat.rechercheYT : null;
  if (!etat.cle) html += `<div class="encart">Avec une clé API YouTube (réglages), tu pourras aussi chercher sur tout YouTube.</div>`;
  else if (!yt) html += `<div style="text-align:center"><button class="bouton" data-action="chercher-yt">${ICONES.loupe} Chercher « ${esc(etat.recherche)} » sur YouTube</button></div>`;
  else if (yt.erreur) html += `<div class="encart">${esc(yt.erreur)}</div>`;
  else if (yt.enCours) html += `<div class="vide">Recherche en cours…</div>`;
  else html += `<div class="grille">${yt.videos.map((v) => carteVideo(v)).join("")}</div>`;
  listeAffichee = [...trouvees, ...(yt?.videos ?? [])];
  contenu.innerHTML = html;
}

// ---------------------------------------------------------------------------------------------
// Recherches avec l'API YouTube
// Chaque recherche coûte 100 « unités » sur un quota gratuit de 10 000 par jour.
// On garde donc les résultats 12 h en mémoire pour ne pas refaire les mêmes recherches.
// ---------------------------------------------------------------------------------------------
const DOUZE_HEURES = 12 * 3600 * 1000;

async function rechercherAPI(q, type) {
  const cleCache = `rech.${type}.${q}`;
  const enCache = memoire.lire(cleCache, null);
  if (enCache && Date.now() - enCache.t < DOUZE_HEURES) return enCache.videos;

  const p = new URLSearchParams({ part: "snippet", type: "video", maxResults: "25", key: etat.cle,
    relevanceLanguage: "fr", regionCode: "FR", safeSearch: "moderate" });
  if (type === "short") { p.set("q", `${q} #shorts`); p.set("videoDuration", "short"); }
  else if (type === "video") {
    p.set("q", q);
    // 2 derniers mois, toutes durées : le tri par vues et le filtre anti-Shorts se font après (voir trier()).
    p.set("publishedAfter", new Date(Date.now() - 60 * 86400000).toISOString());
  } else p.set("q", q);                                                // « libre » : la loupe
  const r = await fetch(`https://www.googleapis.com/youtube/v3/search?${p}`);
  const json = await r.json();
  if (!r.ok) {
    const raison = json?.error?.errors?.[0]?.reason;
    throw new Error(raison === "quotaExceeded" ? "Quota du jour atteint : de nouvelles suggestions demain."
      : raison === "keyInvalid" || r.status === 400 ? "La clé API ne marche pas : vérifie-la dans les réglages."
      : `YouTube refuse la recherche (${json?.error?.message ?? r.status}).`);
  }
  const videos = json.items.map((it) => ({
    id: it.id.videoId, titre: decodeHtml(it.snippet.title), date: it.snippet.publishedAt,
    ch: it.snippet.channelId, chTitre: decodeHtml(it.snippet.channelTitle),
    desc: decodeHtml(it.snippet.description),
  }));
  memoire.ecrire(cleCache, { t: Date.now(), videos });
  return videos;
}

/**
 * Garde les résultats intéressants d'une recherche :
 *  - vidéos : au moins 3 min (pas de Shorts) et 1 000 vues, les plus vues d'abord
 *    (la popularité récente est un bon filtre contre les vidéos bâclées) ;
 *  - Shorts : 3 min maximum, les plus vus d'abord.
 */
function trier(liste, type) {
  const avecInfos = liste.map(completer);
  const garde = type === "short"
    ? avecInfos.filter((v) => !v.duree || v.duree <= 180)
    : avecInfos.filter((v) => (!v.duree || v.duree >= 180) && (!v.vues || v.vues >= 1000));
  return garde.sort((a, b) => (b.vues ?? 0) - (a.vues ?? 0));
}

// ---------------------------------------------------------------------------------------------
// Vues et durées via l'API YouTube (videos.list : 1 unité pour 50 vidéos).
// Gardées 6 h dans le téléphone pour ne pas redemander sans cesse.
// ---------------------------------------------------------------------------------------------
const infosVideos = memoire.lire("infosVideos", {});        // id → { v: vues, d: durée (s), t: date }
const SIX_HEURES = 6 * 3600 * 1000;

/** « PT1H2M3S » (format ISO 8601 de l'API) → 3723 secondes */
function dureeISO(iso) {
  const m = /PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(iso ?? "") ?? [];
  return (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0);
}

/** Ajoute à une vidéo les vues et la durée connues (sans écraser ce que le robot a déjà mis). */
function completer(v) {
  const i = infosVideos[v.id];
  if (i) { if (!v.vues) v.vues = i.v; if (!v.duree) v.duree = i.d; }
  return v;
}

/** Va chercher les infos manquantes. Renvoie true si quelque chose de nouveau est arrivé. */
async function enrichir(liste) {
  if (!etat.cle) return false;
  const ids = [...new Set(liste.filter((v) => {
    const i = infosVideos[v.id];
    return !i || Date.now() - i.t > SIX_HEURES;
  }).map((v) => v.id))].slice(0, 250);
  let nouveau = false;
  for (let i = 0; i < ids.length; i += 50) {
    const p = new URLSearchParams({ part: "statistics,contentDetails", id: ids.slice(i, i + 50).join(","), key: etat.cle });
    try {
      const r = await fetch(`https://www.googleapis.com/youtube/v3/videos?${p}`);
      if (!r.ok) break;
      for (const it of (await r.json()).items ?? []) {
        infosVideos[it.id] = { v: +it.statistics?.viewCount || 0, d: dureeISO(it.contentDetails?.duration), t: Date.now() };
        nouveau = true;
      }
    } catch { break; }
  }
  if (nouveau) {
    // On ne garde que les 1 500 vidéos les plus récemment mises à jour.
    const ids = Object.keys(infosVideos);
    if (ids.length > 1500) ids.sort((a, b) => infosVideos[a].t - infosVideos[b].t).slice(0, ids.length - 1500).forEach((id) => delete infosVideos[id]);
    memoire.ecrire("infosVideos", infosVideos);
  }
  return nouveau;
}

/** L'API renvoie des titres avec « &#39; » au lieu de « ' » : le navigateur sait les décoder. */
function decodeHtml(s) { const t = document.createElement("textarea"); t.innerHTML = s ?? ""; return t.value; }

let rechercheEnCours = { video: false, short: false };
async function lancerRecherches(type) {
  if (rechercheEnCours[type]) return;
  rechercheEnCours[type] = true;
  const cible = type === "short" ? "recherchesShorts" : "recherches";
  try {
    const bruts = await Promise.all(themes().map((t) => rechercherAPI(t, type)));
    await enrichir(bruts.flat());                     // vues + durées de tous les résultats (≈ 2 unités)
    const resultats = bruts.map((r) => trier(r, type));
    // On entrelace les thèmes (1er de chaque thème, puis 2e…) pour varier.
    const melange = [];
    for (let i = 0; i < 25; i++) for (const r of resultats) if (r[i]) melange.push(r[i]);
    etat[cible] = { videos: melange };
  } catch (e) {
    etat[cible] = { erreur: e.message, videos: [] };
  }
  rechercheEnCours[type] = false;
  afficher();
}

async function chercherSurYouTube() {
  const q = etat.recherche.trim().toLowerCase();
  etat.rechercheYT = { q, enCours: true, videos: [] };
  afficher();
  try {
    const videos = await rechercherAPI(q, "libre");
    await enrichir(videos);                            // pour afficher vues et durées
    etat.rechercheYT = { q, videos: videos.map(completer) };
  }
  catch (e) { etat.rechercheYT = { q, erreur: e.message, videos: [] }; }
  if (etat.recherche !== null) afficher();
}

function ouvrirRecherche() {
  $("#entete").hidden = true;
  $("#barre-recherche").hidden = false;
  etat.recherche = "";
  history.pushState({ recherche: true }, "");
  afficher();
  $("#champ-recherche").value = "";
  $("#champ-recherche").focus();
}
function fermerRecherche() {
  $("#entete").hidden = false;
  $("#barre-recherche").hidden = true;
  etat.recherche = null;
  afficher();
}
let minuteurFrappe;
$("#champ-recherche").addEventListener("input", (e) => {
  clearTimeout(minuteurFrappe);
  minuteurFrappe = setTimeout(() => { etat.recherche = e.target.value; afficher(); }, 200);  // on attend la fin de la frappe
});
$("#champ-recherche").addEventListener("keydown", (e) => {
  if (e.key === "Enter") { etat.recherche = e.target.value; e.target.blur(); if (etat.cle) chercherSurYouTube(); else afficher(); }
});

// ---------------------------------------------------------------------------------------------
// Lecteur : on utilise l'« API iframe » de YouTube, qui permet de piloter le lecteur depuis
// notre code (pause, position…). C'est ce qui rend possibles la reprise et le mini-lecteur.
// Le lecteur vient de youtube-nocookie.com, et comme l'appli tourne dans Brave, les boucliers
// de Brave s'y appliquent aussi.
// ---------------------------------------------------------------------------------------------
let lecture = { liste: [], index: 0 };
let joueur = null;              // l'objet « YT.Player »
let modeLecteur = "ferme";      // « ferme », « plein » ou « reduit »

/** Charge une seule fois le script de l'API YouTube. Renvoie une promesse. */
let promesseAPI = null;
function chargerAPI() {
  promesseAPI ??= new Promise((ok, ko) => {
    window.onYouTubeIframeAPIReady = () => ok(window.YT);
    const s = document.createElement("script");
    s.src = "https://www.youtube.com/iframe_api";
    s.onerror = () => { promesseAPI = null; ko(new Error("API YouTube indisponible")); };
    document.head.appendChild(s);
    setTimeout(() => ko(new Error("API YouTube trop lente")), 8000);
  });
  return promesseAPI;
}

function lire(v, liste = [v]) {
  lecture = { liste, index: Math.max(0, liste.findIndex((x) => x.id === v.id)) };
  if (modeLecteur !== "plein") history.pushState({ lecteur: true }, "");   // Retour d'Android = réduire
  passerEn("plein");
  demarrer();
}

/** Lance la vidéo courante, en reprenant là où on s'était arrêté. */
async function demarrer() {
  const v = lecture.liste[lecture.index];
  const depart = Math.floor(etat.positions[v.id]?.t ?? 0);
  afficherInfos(v);
  try {
    const YT = await chargerAPI();
    if (joueur?.loadVideoById) { joueur.loadVideoById({ videoId: v.id, startSeconds: depart }); return; }
    $("#lecteur-cadre").innerHTML = '<div id="yt"></div>';
    joueur = new YT.Player("yt", {
      host: "https://www.youtube-nocookie.com",
      videoId: v.id,
      playerVars: { autoplay: 1, start: depart, rel: 0, playsinline: 1, modestbranding: 1 },
      events: { onStateChange: (e) => { majBoutonLecture(); relancerSiArriere(e.data); } },
    });
  } catch {
    // Plan B (API bloquée ou hors ligne) : simple lecteur intégré, sans reprise ni mini-lecteur pilotable.
    joueur = null;
    const p = new URLSearchParams({ autoplay: "1", rel: "0", playsinline: "1", start: String(depart) });
    $("#lecteur-cadre").innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(v.id)}?${p}"
      allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen
      referrerpolicy="strict-origin-when-cross-origin"></iframe>`;
  }
}

/** Titre, chaîne, boutons et description sous la vidéo (et dans le mini-lecteur). */
function afficherInfos(v) {
  const c = chaineDe(v);
  const estShort = etat.onglet === "shorts" && etat.recherche === null;
  const dansPlusTard = etat.plusTard.some((x) => x.id === v.id);
  $("#lecteur").classList.toggle("vertical", estShort);
  $("#mini-titre").textContent = v.titre;
  $("#mini-chaine").textContent = c.titre;
  $("#lecteur-infos").innerHTML = `
    <h2>${esc(v.titre)}</h2>
    <div class="meta">${esc([vues(v.vues), v.date && ilYa(v.date)].filter(Boolean).join(" · "))}</div>
    <div class="chaine-ligne">${c.avatar ? `<img class="avatar" src="${esc(c.avatar)}" alt="">` : '<span class="avatar"></span>'}${esc(c.titre)}</div>
    <div class="actions">
      ${estShort ? `<button class="bouton secondaire" data-action="precedent">${ICONES.haut} Précédent</button>
                    <button class="bouton secondaire" data-action="suivant">${ICONES.bas} Suivant</button>` : ""}
      <button class="bouton secondaire" data-action="plus-tard">${ICONES.horloge} ${dansPlusTard ? "Retirer" : "Plus tard"}</button>
      <button class="bouton secondaire" data-action="partager">${ICONES.partager} Partager</button>
      ${!estShort ? `<button class="bouton secondaire" data-action="plein-ecran">${ICONES.pleinEcran} Plein écran</button>` : ""}
      <a class="bouton secondaire" href="https://www.youtube.com/watch?v=${encodeURIComponent(v.id)}" target="_blank" rel="noopener">${ICONES.externe} YouTube</a>
    </div>
    ${!estShort && v.desc ? `<div class="desc">${esc(v.desc)}</div>` : ""}
    ${!estShort ? `<div id="commentaires" class="commentaires"></div>` : ""}`;
  if (!estShort) chargerCommentaires(v.id);
  majMediaSession(v);
}

/** Bascule entre plein écran, mini-lecteur et fermé. */
function passerEn(mode) {
  modeLecteur = mode;
  const l = $("#lecteur");
  l.hidden = mode === "ferme";
  l.classList.toggle("reduit", mode === "reduit");
  document.body.style.overflow = mode === "plein" ? "hidden" : "";
  document.body.classList.toggle("avec-mini", mode === "reduit");
  if (mode === "ferme") {
    enregistrerPosition();
    try { joueur?.destroy?.(); } catch {}
    joueur = null;
    $("#lecteur-cadre").innerHTML = "";
  }
  if (mode === "reduit") majBoutonLecture();
  if (mode !== "plein") afficher();            // pour mettre à jour les barres rouges
}

function majBoutonLecture() {
  // 1 = en lecture ; sans API (plan B) on affiche « pause » par défaut
  const enLecture = joueur?.getPlayerState ? joueur.getPlayerState() === 1 : true;
  $("#mini-lecture").innerHTML = enLecture ? ICONES.pause : ICONES.lecture;
  // Fin de la vidéo (état 0) : marquée vue ; pour les Shorts, on enchaîne sur le suivant.
  if (joueur?.getPlayerState?.() === 0) {
    const v = lecture.liste[lecture.index];
    marquerVue(v.id, true);
    if (etat.onglet === "shorts" && lecture.index < lecture.liste.length - 1) changerShort(1);
  }
}

/** Toutes les 5 s : on note où on en est (pour reprendre plus tard), et on avance la mini-barre. */
function enregistrerPosition() {
  if (!joueur?.getCurrentTime) return;
  const v = lecture.liste[lecture.index];
  const t = joueur.getCurrentTime(), d = joueur.getDuration();
  if (!v || !d) return;
  $("#mini-barre").style.width = `${(t / d) * 100}%`;
  if (d - t < 20) {                                  // moins de 20 s de la fin : vue en entier
    delete etat.positions[v.id];
    marquerVue(v.id, true);
  } else if (t > 10) {
    etat.positions[v.id] = { t: Math.floor(t), d: Math.floor(d) };
    etat.vues.delete(v.id);
  }
  // On garde les 100 dernières positions seulement.
  const ids = Object.keys(etat.positions);
  if (ids.length > 100) for (const id of ids.slice(0, ids.length - 100)) delete etat.positions[id];
  memoire.ecrire("positions", etat.positions);
}
setInterval(enregistrerPosition, 5000);
addEventListener("pagehide", enregistrerPosition);     // l'appli passe en arrière-plan

// Boutons du lecteur et du mini-lecteur
$("#lecteur-reduire").addEventListener("click", () => history.back());   // = bouton Retour
$("#mini-agrandir").addEventListener("click", () => { history.pushState({ lecteur: true }, ""); passerEn("plein"); });
$("#mini-fermer").addEventListener("click", () => passerEn("ferme"));
$("#mini-lecture").addEventListener("click", () => {
  if (!joueur?.getPlayerState) return;
  joueur.getPlayerState() === 1 ? joueur.pauseVideo() : joueur.playVideo();
  setTimeout(majBoutonLecture, 200);
});

// Glisser vers le bas sur le lecteur plein écran = le réduire ; Shorts : haut/bas = suivant/précédent
let departY = null;
$("#lecteur").addEventListener("touchstart", (e) => (departY = e.touches[0].clientY), { passive: true });
$("#lecteur").addEventListener("touchend", (e) => {
  if (departY === null || modeLecteur !== "plein") return;
  const dy = e.changedTouches[0].clientY - departY;
  departY = null;
  if (etat.onglet === "shorts" && Math.abs(dy) > 70) return changerShort(dy < 0 ? 1 : -1);
  if (dy > 120 && $("#lecteur").scrollTop === 0) history.back();
});
// ---------------------------------------------------------------------------------------------
// Plein écran en paysage.
// Le bouton plein écran du lecteur YouTube, ou le nôtre, met la vidéo en plein écran ; on demande
// alors au téléphone de pivoter en paysage (« screen.orientation.lock »), et de revenir en
// portrait à la sortie. Android ne l'autorise qu'en plein écran : c'est justement le cas.
// ---------------------------------------------------------------------------------------------
async function pleinEcran() {
  try { await $("#lecteur-cadre").requestFullscreen({ navigationUI: "hide" }); } catch { toast("Plein écran refusé par le navigateur"); }
}
document.addEventListener("fullscreenchange", () => {
  if (document.fullscreenElement) screen.orientation?.lock?.("landscape").catch(() => {});
  else screen.orientation?.unlock?.();
});

// ---------------------------------------------------------------------------------------------
// Son en arrière-plan : quand on passe sur une autre appli, Android met la page en pause.
// Si la vidéo jouait, on la relance aussitôt (avec l'option « lecture en arrière-plan » de Brave,
// le son continue alors). On affiche aussi la vidéo dans la notification (lecture / pause).
// ---------------------------------------------------------------------------------------------
let jouaitAvantSortie = false;
document.addEventListener("visibilitychange", () => {
  if (!joueur?.getPlayerState) return;
  if (document.visibilityState === "hidden") {
    jouaitAvantSortie = joueur.getPlayerState() === 1 || joueur.getPlayerState() === 3;   // 3 = chargement
    if (jouaitAvantSortie) for (const t of [300, 1200, 3000]) setTimeout(() => relancerSiArriere(2), t);
  } else jouaitAvantSortie = false;
});
/** Appelé à chaque changement d'état du lecteur : 2 = pause. */
function relancerSiArriere(etatLecteur) {
  if (etatLecteur === 2 && jouaitAvantSortie && document.visibilityState === "hidden") joueur?.playVideo?.();
}

function majMediaSession(v) {
  if (!("mediaSession" in navigator)) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: v.titre, artist: chaineDe(v).titre,
      artwork: [{ src: miniature(v.id), sizes: "480x360", type: "image/jpeg" }],
    });
    navigator.mediaSession.setActionHandler("play", () => { jouaitAvantSortie = true; joueur?.playVideo?.(); });
    navigator.mediaSession.setActionHandler("pause", () => { jouaitAvantSortie = false; joueur?.pauseVideo?.(); });
    navigator.mediaSession.setActionHandler("nexttrack", lecture.liste.length > 1 ? () => changerShort(1) : null);
    navigator.mediaSession.setActionHandler("previoustrack", lecture.liste.length > 1 ? () => changerShort(-1) : null);
  } catch { /* pas grave */ }
}

// ---------------------------------------------------------------------------------------------
// Commentaires (API YouTube, commentThreads : 1 unité par page de 20 commentaires).
// ---------------------------------------------------------------------------------------------
let pageCommentaires = null;
async function chargerCommentaires(id, suite = false) {
  const zone = $("#commentaires");
  if (!zone) return;
  if (!etat.cle) { zone.innerHTML = `<p class="meta">Ajoute une clé API YouTube dans les réglages pour voir les commentaires.</p>`; return; }
  if (!suite) { zone.innerHTML = `<h3>Commentaires</h3><p class="meta">Chargement…</p>`; pageCommentaires = null; }
  const p = new URLSearchParams({ part: "snippet", videoId: id, maxResults: "20", order: "relevance", textFormat: "plainText", key: etat.cle });
  if (suite && pageCommentaires) p.set("pageToken", pageCommentaires);
  try {
    const r = await fetch(`https://www.googleapis.com/youtube/v3/commentThreads?${p}`);
    const json = await r.json();
    if (lecture.liste[lecture.index]?.id !== id) return;            // on a changé de vidéo entre-temps
    if (!r.ok) {
      const raison = json?.error?.errors?.[0]?.reason;
      zone.innerHTML = `<h3>Commentaires</h3><p class="meta">${raison === "commentsDisabled" ? "Les commentaires sont désactivés sur cette vidéo." : "Commentaires indisponibles pour le moment."}</p>`;
      return;
    }
    pageCommentaires = json.nextPageToken ?? null;
    const html = (json.items ?? []).map((it) => {
      const c = it.snippet.topLevelComment.snippet;
      const rep = it.snippet.totalReplyCount;
      return `<div class="commentaire">
        <img class="avatar petit" loading="lazy" src="${esc(c.authorProfileImageUrl)}" alt="">
        <div><div class="meta">${esc(c.authorDisplayName)} · ${ilYa(c.publishedAt)}</div>
          <p>${esc(c.textOriginal ?? c.textDisplay)}</p>
          <div class="meta">👍 ${c.likeCount ? nf.format(c.likeCount) : ""}${rep ? ` · ${rep} réponse${rep > 1 ? "s" : ""}` : ""}</div></div>
      </div>`;
    }).join("");
    if (!suite) zone.innerHTML = `<h3>Commentaires</h3>`;
    zone.querySelector(".plus-commentaires")?.remove();
    zone.insertAdjacentHTML("beforeend", html || `<p class="meta">Aucun commentaire.</p>`);
    if (pageCommentaires) zone.insertAdjacentHTML("beforeend", `<button class="bouton secondaire plus-commentaires" data-action="plus-commentaires">Plus de commentaires</button>`);
  } catch { zone.innerHTML = `<h3>Commentaires</h3><p class="meta">Pas de réseau.</p>`; }
}

function changerShort(sens) {
  const i = lecture.index + sens;
  if (i < 0 || i >= lecture.liste.length) return toast(sens > 0 ? "C'était le dernier" : "C'est le premier");
  enregistrerPosition();
  lecture.index = i;
  demarrer();
}

// ---------------------------------------------------------------------------------------------
// Vues et « Plus tard »
// ---------------------------------------------------------------------------------------------
function marquerVue(id, vue) {
  vue ? etat.vues.add(id) : etat.vues.delete(id);
  if (vue) delete etat.positions[id];
  // On ne garde que les 3000 dernières pour ne pas remplir le téléphone.
  memoire.ecrire("vues", [...etat.vues].slice(-3000));
  memoire.ecrire("positions", etat.positions);
}

function basculerPlusTard(v) {
  const i = etat.plusTard.findIndex((x) => x.id === v.id);
  if (i >= 0) { etat.plusTard.splice(i, 1); toast("Retiré de Plus tard"); }
  else {
    // On copie aussi le nom de la chaîne : la vidéo restera lisible même si elle sort du fil.
    etat.plusTard.unshift({ ...v, chTitre: chaineDe(v).titre });
    toast("Ajouté à Plus tard");
  }
  memoire.ecrire("plusTard", etat.plusTard);
}

async function partager(v) {
  const url = `https://youtu.be/${v.id}`;
  try { await navigator.share({ title: v.titre, url }); }
  catch { try { await navigator.clipboard.writeText(url); toast("Lien copié"); } catch {} }
}

// ---------------------------------------------------------------------------------------------
// Feuille du bas : menu ⋮ d'une vidéo, et réglages
// ---------------------------------------------------------------------------------------------
function ouvrirFeuille(html) {
  $("#feuille").innerHTML = `<div class="poignee"></div>${html}`;
  $("#feuille").hidden = $("#voile").hidden = false;
  history.pushState({ feuille: true }, "");
}
function fermerFeuille() { $("#feuille").hidden = $("#voile").hidden = true; }

let videoDuMenu = null;
function menuVideo(v) {
  videoDuMenu = v;
  const vue = etat.vues.has(v.id);
  const dansPlusTard = etat.plusTard.some((x) => x.id === v.id);
  const connue = etat.chaines.has(v.ch);
  const abonne = estAbonne(v.ch);
  ouvrirFeuille(`
    <h2>${esc(v.titre)}</h2>
    <button class="choix" data-menu="${abonne ? "desabonner" : "abonner"}">${abonne ? ICONES.moins : ICONES.cloche} ${abonne ? "Se désabonner de" : "S'abonner à"} ${esc(chaineDe(v).titre)}</button>
    <button class="choix" data-menu="plus-tard">${ICONES.horloge} ${dansPlusTard ? "Retirer de Plus tard" : "À regarder plus tard"}</button>
    <button class="choix" data-menu="vue">${ICONES.oeil} ${vue ? "Marquer comme non vue" : "Marquer comme vue"}</button>
    ${connue ? `<button class="choix" data-menu="chaine">${ICONES.liste} Toutes les vidéos de ${esc(chaineDe(v).titre)}</button>` : ""}
    <button class="choix" data-menu="partager">${ICONES.partager} Partager</button>
    <button class="choix" data-menu="youtube">${ICONES.externe} Ouvrir sur YouTube</button>`);
}

function reglages() {
  const erreurs = etat.donnees?.erreurs ?? [];
  ouvrirFeuille(`
    <div class="reglages">
      <h2>Réglages</h2>
      <label>Mes chaînes (${mesChaines().length})</label>
      ${etat.jeton ? `
        <div class="liste-chaines">${mesChaines().map((c) => `
          <div class="chaine-reglage">
            ${c.avatar ? `<img class="avatar" src="${esc(c.avatar)}" alt="">` : '<span class="avatar"></span>'}
            <span><b>${esc(c.titre)}</b><small>${esc(c.categorie)}</small></span>
            <button class="pastille" data-action="retirer-chaine" data-ch="${esc(c.id)}">Retirer</button>
          </div>`).join("")}
        </div>
        <div class="ajout-chaine">
          <input id="r-nouvelle" placeholder="@pseudo ou lien de la chaîne" autocomplete="off">
          <button class="bouton" data-action="ajouter-chaine">Ajouter</button>
        </div>
        <p>Astuce : touche ⋮ sous n'importe quelle vidéo puis « S'abonner ».</p>`
      : `<p>Pour t'abonner directement depuis l'appli, règle un <b>jeton GitHub</b> plus bas.
           En attendant, la liste se modifie dans le fichier channels.json.</p>
         <a class="bouton secondaire" href="${EDITER_CHAINES}" target="_blank" rel="noopener">Modifier channels.json</a>`}
      ${erreurs.length ? `<p class="erreurs">⚠️ ${erreurs.map(esc).join("<br>⚠️ ")}</p>` : ""}

      <div class="interrupteur">Masquer les vidéos vues <input type="checkbox" id="r-vues" ${etat.masquerVues ? "checked" : ""}></div>

      <label for="r-cle">Clé API YouTube (Découvrir et recherche)</label>
      <input id="r-cle" type="password" autocomplete="off" placeholder="AIza…" value="${esc(etat.cle)}">
      <p>Gardée seulement sur ce téléphone. À créer sur console.cloud.google.com (API « YouTube Data API v3 »),
         et à limiter au site baiji.fr pour qu'elle ne serve à personne d'autre.</p>

      <label for="r-jeton">Jeton GitHub (abonnements depuis l'appli)</label>
      <input id="r-jeton" type="password" autocomplete="off" placeholder="github_pat_…" value="${esc(etat.jeton)}">
      <p>Gardé seulement sur ce téléphone. Jeton « fine-grained » limité au dépôt Youtube-perso,
         avec les droits Contents et Actions en lecture/écriture. Il sert à enregistrer tes abonnements
         et à relancer le robot quand tu tires la liste vers le bas.</p>

      <label for="r-themes">Thèmes de Découvrir (un par ligne)</label>
      <textarea id="r-themes">${esc(themes().join("\n"))}</textarea>

      <button class="bouton" data-action="enregistrer-reglages" style="width:100%">Enregistrer</button>
      <button class="bouton secondaire" data-action="tout-vu" style="width:100%">Tout marquer comme vu</button>
      <p class="version">Mes Chaînes v${VERSION} · fil préparé ${etat.donnees?.genere ? ilYa(etat.donnees.genere) : "jamais"}</p>
    </div>`);
}

function enregistrerReglages() {
  etat.cle = $("#r-cle").value.trim();
  etat.jeton = $("#r-jeton").value.trim();
  memoire.ecrire("jeton", etat.jeton);
  const t = $("#r-themes").value.split("\n").map((x) => x.trim()).filter(Boolean);
  etat.themes = t;
  etat.masquerVues = $("#r-vues").checked;
  memoire.ecrire("cle", etat.cle);
  memoire.ecrire("themes", t);
  memoire.ecrire("masquerVues", etat.masquerVues);
  etat.recherches = etat.recherchesShorts = null;    // relancer les recherches avec les nouveaux réglages
  history.back();
  toast("Réglages enregistrés");
}

// ---------------------------------------------------------------------------------------------
// Abonnements depuis l'appli.
// La liste des chaînes vit dans channels.json, sur GitHub. Avec un jeton GitHub, l'appli peut
// modifier ce fichier elle-même (API « contents ») ; la modification relance le robot, qui
// prépare le nouveau fil en 1 à 2 minutes.
// ---------------------------------------------------------------------------------------------
const API_GH = "https://api.github.com/repos/svaug12345/Youtube-perso";

/** Appel à l'API GitHub avec le jeton ; message d'erreur clair si ça coince. */
async function gh(chemin, options = {}) {
  const r = await fetch(API_GH + chemin, {
    ...options,
    headers: { Authorization: `Bearer ${etat.jeton}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
  });
  if (!r.ok) {
    const t = await r.json().catch(() => ({}));
    throw new Error(r.status === 401 ? "Jeton GitHub refusé : vérifie-le dans les réglages."
      : r.status === 403 || r.status === 404 ? "Le jeton GitHub n'a pas les droits nécessaires (Contents et Actions en écriture sur Youtube-perso)."
      : r.status === 409 ? "channels.json a changé entre-temps : réessaie."
      : `GitHub : ${t.message ?? r.status}`);
  }
  return r.status === 204 ? null : r.json();
}

// GitHub transporte le fichier en base64 ; ces deux fonctions gèrent aussi les accents (UTF-8).
const versBase64 = (texte) => { let b = ""; for (const o of new TextEncoder().encode(texte)) b += String.fromCharCode(o); return btoa(b); };
const depuisBase64 = (b64) => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\s/g, "")), (c) => c.charCodeAt(0)));

/** Lit channels.json, le modifie avec la fonction donnée, et l'enregistre (un « commit »). */
async function modifierChaines(modif, message) {
  const f = await gh("/contents/channels.json?ref=main");
  const config = JSON.parse(depuisBase64(f.content));
  config.chaines ??= [];
  modif(config);
  await gh("/contents/channels.json", {
    method: "PUT",
    body: JSON.stringify({ message, content: versBase64(JSON.stringify(config, null, 2) + "\n"), sha: f.sha, branch: "main" }),
  });
}

// Abonnements faits ou défaits pendant que le robot prépare le nouveau fil
const enAttente = { ajouts: new Set(), retraits: new Set() };

/** Mes chaînes suivies (hors « observation »), d'après le dernier fil. */
const mesChaines = () => (etat.donnees?.chaines ?? []).filter((c) => !c.observation && !enAttente.retraits.has(c.id));

function estAbonne(ch) {
  if (enAttente.ajouts.has(ch)) return true;
  if (enAttente.retraits.has(ch)) return false;
  return mesChaines().some((c) => c.id === ch);
}

let chaineAChoisir = null;
/** Étape 1 de l'abonnement : choisir la catégorie (pastilles des catégories existantes, ou une nouvelle). */
function choisirCategorie(v) {
  if (!etat.jeton) {
    // Pas de jeton : ancienne méthode, on copie la ligne et on ouvre l'éditeur GitHub.
    const ligne = `{ "chaine": "${v.ch}", "categorie": "Découvertes" },`;
    navigator.clipboard?.writeText(ligne).catch(() => {});
    toast("Règle un jeton GitHub pour t'abonner en un geste. Ligne copiée pour channels.json.");
    setTimeout(() => window.open(EDITER_CHAINES, "_blank", "noopener"), 1200);
    return;
  }
  chaineAChoisir = { id: v.ch, titre: chaineDe(v).titre || v.chTitre || "cette chaîne" };
  const categories = [...new Set(mesChaines().map((c) => c.categorie))].sort();
  ouvrirFeuille(`
    <div class="reglages">
      <h2>S'abonner à ${esc(chaineAChoisir.titre)}</h2>
      <p>Dans quelle catégorie de ton fil ?</p>
      <div class="categories">${categories.map((c) => `<button class="pastille" data-action="choisir-categorie" data-cat="${esc(c)}">${esc(c)}</button>`).join("")}</div>
      <label for="r-categorie">Ou une nouvelle catégorie</label>
      <div class="ajout-chaine">
        <input id="r-categorie" placeholder="ex. Photo, Bricolage…" autocomplete="off">
        <button class="bouton" data-action="choisir-categorie">OK</button>
      </div>
    </div>`);
}

/** Étape 2 : on écrit l'abonnement dans channels.json. */
async function sAbonner(categorie) {
  const c = chaineAChoisir;
  if (!c || !categorie) return toast("Choisis une catégorie");
  history.back();
  toast(`Abonnement à ${c.titre}…`);
  try {
    await modifierChaines((cfg) => {
      cfg.chaines = cfg.chaines.filter((e) => e.chaine !== c.id);
      cfg.chaines.push({ chaine: c.id, categorie });
      cfg.observation = (cfg.observation ?? []).filter((x) => x !== c.id);   // elle quitte « observation »
    }, `Mes Chaînes : abonnement à ${c.titre}`);
    enAttente.ajouts.add(c.id); enAttente.retraits.delete(c.id);
    toast(`Abonné à ${c.titre} ✓ Ses vidéos arrivent dans ton fil d'ici 2 minutes`);
    attendreNouveauFil();
  } catch (e) { toast(e.message); }
}

/** Se désabonner : on retire la chaîne de channels.json, et ses vidéos disparaissent tout de suite. */
async function seDesabonner(ch) {
  const fiche = etat.chaines.get(ch);
  const titre = fiche?.titre ?? "cette chaîne";
  toast(`Désabonnement de ${titre}…`);
  try {
    await modifierChaines((cfg) => {
      // La chaîne peut être notée par son @pseudo (« source ») ou par son identifiant UC…
      cfg.chaines = cfg.chaines.filter((e) => e.chaine !== ch && e.chaine !== fiche?.source);
    }, `Mes Chaînes : désabonnement de ${titre}`);
    enAttente.retraits.add(ch); enAttente.ajouts.delete(ch);
    if (etat.donnees) {
      etat.donnees.videos = etat.donnees.videos.filter((v) => v.ch !== ch);
      etat.donnees.shorts = etat.donnees.shorts.filter((v) => v.ch !== ch);
    }
    toast(`Désabonné de ${titre}`);
    afficher();
  } catch (e) { toast(e.message); }
}

/** Ajout depuis les réglages : @pseudo ou lien. Le robot trouve lui-même l'identifiant. */
async function ajouterChaine() {
  const texte = $("#r-nouvelle").value.trim();
  if (!texte) return toast("Tape le @pseudo ou colle le lien de la chaîne");
  const propre = texte.match(/@[\w.-]+/)?.[0] ?? texte.match(/UC[\w-]{22}/)?.[0] ?? texte;
  history.back();
  try {
    await modifierChaines((cfg) => { cfg.chaines.push({ chaine: propre, categorie: "Autres" }); }, `Mes Chaînes : abonnement à ${propre}`);
    toast(`${propre} ajoutée (catégorie « Autres ») ✓ Fil mis à jour d'ici 2 minutes`);
    attendreNouveauFil();
  } catch (e) { toast(e.message); }
}

/** Relance le robot GitHub (bouton « Run workflow », mais depuis l'appli). */
async function demanderMiseAJour(avecMessage = true) {
  try {
    await gh("/actions/workflows/site.yml/dispatches", { method: "POST", body: JSON.stringify({ ref: "main" }) });
    if (avecMessage) toast("Robot relancé : nouvelles vidéos d'ici 1 à 2 minutes");
    attendreNouveauFil();
  } catch (e) { if (avecMessage) toast(e.message); }
}

/** Regarde toutes les 20 s si le robot a publié un nouveau fil (pendant 4 min au plus). */
let attente = null;
function attendreNouveauFil() {
  const avant = etat.donnees?.genere;
  let essais = 0;
  clearInterval(attente);
  attente = setInterval(async () => {
    if (++essais > 12) return clearInterval(attente);
    try {
      const d = await (await fetch(`feed.json?t=${Date.now()}`)).json();
      if (d.genere !== avant) {
        clearInterval(attente);
        enAttente.ajouts.clear(); enAttente.retraits.clear();
        await charger();
        toast("Fil mis à jour ✓");
      }
    } catch { /* on réessaiera */ }
  }, 20000);
}

// 👎 : on ne veut plus voir cette chaîne dans Découvrir.
function refuserChaine(v) {
  etat.bloquees.add(v.ch);
  memoire.ecrire("bloquees", [...etat.bloquees]);
  toast(`${chaineDe(v).titre || "Chaîne"} : on ne te la proposera plus`);
  afficher();
}

// ---------------------------------------------------------------------------------------------
// Un seul écouteur de clics pour toute la page : il regarde l'attribut data-… du bouton touché.
// ---------------------------------------------------------------------------------------------
const trouver = (id) => listeAffichee.find((v) => v.id === id) ?? lecture.liste.find((v) => v.id === id);

document.addEventListener("click", async (e) => {
  const el = e.target.closest("[data-action], [data-onglet], [data-filtre], [data-source], [data-menu]");
  if (!el) return;
  const carte = el.closest("[data-id]");
  const v = carte && trouver(carte.dataset.id);

  if (el.dataset.onglet) {
    if (etat.recherche !== null) { history.back(); }
    etat.onglet = el.dataset.onglet; etat.limite = PAR_PAGE;
    memoire.ecrire("onglet", etat.onglet);
    afficher(); scrollTo(0, 0); return;
  }
  if (el.dataset.filtre) { etat.filtre = el.dataset.filtre; etat.limite = PAR_PAGE; afficher(); scrollTo(0, 0); return; }
  if (el.dataset.source) { etat.sourceShorts = el.dataset.source; etat.limite = PAR_PAGE; afficher(); return; }

  if (el.dataset.menu) {
    const m = el.dataset.menu, w = videoDuMenu;
    history.back();                                   // ferme la feuille
    if (m === "plus-tard") basculerPlusTard(w);
    if (m === "vue") marquerVue(w.id, !etat.vues.has(w.id));
    if (m === "chaine") { etat.onglet = "fil"; etat.filtre = "ch:" + w.ch; scrollTo(0, 0); }
    if (m === "youtube") window.open(`https://www.youtube.com/watch?v=${w.id}`, "_blank", "noopener");
    if (m === "partager") partager(w);
    if (m === "desabonner") seDesabonner(w.ch);
    // La feuille se ferme de façon asynchrone : on attend un peu avant d'ouvrir celle des catégories.
    if (m === "abonner") return setTimeout(() => choisirCategorie(w), 150);
    setTimeout(afficher, 50);
    return;
  }

  switch (el.dataset.action) {
    case "lire": if (v) lire(v, listeAffichee); break;
    case "menu": if (v) menuVideo(v); break;
    case "pouce-haut": if (v) choisirCategorie(v); break;
    case "choisir-categorie": sAbonner(el.dataset.cat ?? $("#r-categorie")?.value.trim()); break;
    case "retirer-chaine": history.back(); seDesabonner(el.dataset.ch); break;
    case "ajouter-chaine": ajouterChaine(); break;
    case "pouce-bas": if (v) refuserChaine(v); break;
    case "voir-plus": etat.limite += PAR_PAGE; afficher(); break;
    case "basculer-vues": etat.masquerVues = !etat.masquerVues; memoire.ecrire("masquerVues", etat.masquerVues); afficher(); break;
    case "recharger": charger(); break;
    case "reglages": reglages(); break;
    case "enregistrer-reglages": enregistrerReglages(); break;
    case "chercher-yt": chercherSurYouTube(); break;
    case "tout-vu":
      (etat.donnees?.videos ?? []).forEach((x) => etat.vues.add(x.id));
      marquerVue("", false); history.back(); toast("Tout est marqué comme vu"); afficher(); break;
    case "plus-tard": basculerPlusTard(lecture.liste[lecture.index]); afficherInfos(lecture.liste[lecture.index]); break;
    case "partager": partager(lecture.liste[lecture.index]); break;
    case "suivant": changerShort(1); break;
    case "plein-ecran": pleinEcran(); break;
    case "plus-commentaires": chargerCommentaires(lecture.liste[lecture.index].id, true); break;
    case "precedent": changerShort(-1); break;
  }
});

$("#btn-reglages").addEventListener("click", reglages);
$("#btn-recherche").addEventListener("click", ouvrirRecherche);
$("#recherche-retour").addEventListener("click", () => history.back());
$("#voile").addEventListener("click", () => history.back());

// Bouton Retour d'Android (ou du navigateur) : ferme d'abord ce qui est ouvert, dans l'ordre.
addEventListener("popstate", () => {
  if (!$("#feuille").hidden) return fermerFeuille();
  if (modeLecteur === "plein") return passerEn("reduit");      // comme YouTube : la vidéo continue en bas
  if (etat.recherche !== null) return fermerRecherche();
});

// ---------------------------------------------------------------------------------------------
// « Tirer pour rafraîchir » : en haut de la liste, tirer vers le bas recharge le fil.
// ---------------------------------------------------------------------------------------------
const roue = $("#rafraichir");
let tirage = null;
addEventListener("touchstart", (e) => {
  if (scrollY === 0 && modeLecteur !== "plein" && $("#feuille").hidden) tirage = e.touches[0].clientY;
}, { passive: true });
addEventListener("touchmove", (e) => {
  if (tirage === null) return;
  const dy = Math.max(0, e.touches[0].clientY - tirage);
  roue.style.transform = `translateY(${Math.min(dy * 0.5, 70) - 50}px) rotate(${dy * 2}deg)`;
}, { passive: true });
addEventListener("touchend", async (e) => {
  if (tirage === null) return;
  const dy = e.changedTouches[0].clientY - tirage;
  tirage = null;
  if (dy > 110) {
    roue.style.transform = "translateY(20px)";
    roue.classList.add("tourne");
    await charger();
    const age = Date.now() - new Date(etat.donnees?.genere ?? 0);
    if (etat.jeton && age > 10 * 60000) demanderMiseAJour();     // fil un peu vieux : on relance le robot
    else toast("Fil à jour");
  }
  roue.classList.remove("tourne");
  roue.style.transform = "";
});

// Quand on revient sur l'appli après un moment, on recharge le fil (le robot a pu passer).
let derniereCharge = Date.now();
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && Date.now() - derniereCharge > 10 * 60000) {
    derniereCharge = Date.now(); charger();
  }
});

// Le « service worker » permet l'installation comme appli et l'ouverture sans réseau.
// Mise à jour de l'appli : on vérifie s'il y a une nouvelle version au démarrage et à chaque retour
// sur l'appli ; quand le nouveau service worker prend la main, on recharge la page une fois.
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then((reg) => {
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") reg.update().catch(() => {}); });
  }).catch(() => {});
  let dejaRecharge = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (dejaRecharge || modeLecteur === "plein") return;     // on ne coupe pas une vidéo en cours
    dejaRecharge = true;
    location.reload();
  });
}

charger();
