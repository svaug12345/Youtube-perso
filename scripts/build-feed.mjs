// =============================================================================================
// Robot « Mes Chaînes » : lancé par GitHub Actions toutes les heures.
// Il lit channels.json, va chercher les dernières vidéos de chaque chaîne dans les flux RSS
// publics de YouTube (pas de clé, pas de quota), et écrit un seul fichier feed.json que
// l'appli web lit.
//
// Pourquoi ici et pas dans l'appli ? Un navigateur n'a pas le droit de lire youtube.com
// depuis baiji.fr (règle de sécurité « CORS »). Un serveur, lui, peut : on fait donc le
// travail sur les serveurs de GitHub, et l'appli n'a plus qu'à lire le résultat.
//
// Utilisation :  node scripts/build-feed.mjs <dossier de sortie>
// Aucune dépendance : Node 20 sait faire fetch() tout seul.
// =============================================================================================

import fs from "node:fs/promises";
import path from "node:path";

const OUT_DIR = process.argv[2] || "dist";
const CACHE_FILE = ".cache/chaines.json";      // mémorise @pseudo → identifiant (gardé d'une exécution à l'autre)
const FEED = "https://www.youtube.com/feeds/videos.xml?";

// On se présente comme un navigateur, et on dit « cookies déjà acceptés » pour éviter la page de consentement.
const HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
  "Accept-Language": "fr-FR,fr;q=0.9",
  "Cookie": "CONSENT=YES+1; SOCS=CAI",
};

/** Télécharge une page en texte ; null si erreur. Une seconde tentative car les flux RSS de YouTube ratent parfois au hasard. */
async function get(url) {
  for (let essai = 0; essai < 2; essai++) {
    try {
      const r = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(20000) });
      if (r.ok) return await r.text();
      if (r.status === 404) return null;          // inutile de réessayer : ça n'existe pas
    } catch { /* coupure réseau : on réessaie */ }
    await new Promise((ok) => setTimeout(ok, 1500));
  }
  return null;
}

/** Les flux et pages encodent certains caractères (&amp; → &…). */
const decode = (s) => s
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
  .replace(/&#39;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
  .replace(/&amp;/g, "&");

// ---------------------------------------------------------------------------------------------
// 1. Trouver l'identifiant d'une chaîne (UC + 22 caractères) à partir de son @pseudo
// ---------------------------------------------------------------------------------------------
async function resoudre(texte, cache) {
  texte = texte.trim();
  if (cache[texte]) return cache[texte];

  let id = texte.match(/UC[\w-]{22}/)?.[0];                    // déjà un identifiant ou un lien /channel/UC…
  let avatar = null;
  // On lit la page de la chaîne : elle donne l'identifiant (si on ne l'a pas) et l'avatar (og:image).
  const url = id ? `https://www.youtube.com/channel/${id}`
    : texte.startsWith("http") ? texte
    : `https://www.youtube.com/@${texte.replace(/^@/, "")}`;
  const html = await get(url);
  if (html) {
    id ??= [
      /<link rel="canonical" href="https:\/\/www\.youtube\.com\/channel\/(UC[\w-]{22})"/,
      /"externalId":"(UC[\w-]{22})"/,
      /<meta itemprop="identifier" content="(UC[\w-]{22})"/,
    ].map((re) => html.match(re)?.[1]).find(Boolean);
    avatar = html.match(/<meta property="og:image" content="([^"]+)"/)?.[1] ?? null;
  }
  if (!id) return null;
  const info = { id, avatar };
  cache[texte] = info;
  return info;
}

// ---------------------------------------------------------------------------------------------
// 2. Lire un flux RSS (format Atom) : une balise <entry> par vidéo
// ---------------------------------------------------------------------------------------------
function lireFlux(xml) {
  const titreChaine = decode(xml.match(/<title>([^<]*)<\/title>/)?.[1] ?? "");
  const videos = [];
  for (const bloc of xml.split("<entry>").slice(1)) {
    const champ = (re) => bloc.match(re)?.[1] ?? "";
    videos.push({
      id: champ(/<yt:videoId>([^<]+)<\/yt:videoId>/),
      titre: decode(champ(/<title>([^<]*)<\/title>/)),
      date: champ(/<published>([^<]+)<\/published>/),
      vues: +champ(/<media:statistics views="(\d+)"/) || 0,
      // La description est longue : on n'en garde que le début, pour l'aperçu.
      desc: decode(champ(/<media:description>([\s\S]*?)<\/media:description>/)).slice(0, 300),
    });
  }
  return { titreChaine, videos: videos.filter((v) => v.id) };
}

/**
 * Récupère les vidéos d'une chaîne, en séparant vidéos classiques et Shorts.
 * Astuce : YouTube tient pour chaque chaîne des listes de lecture cachées :
 *   UULF + identifiant (sans « UC ») = vidéos classiques seulement (ni Shorts, ni directs)
 *   UUSH + identifiant              = Shorts seulement
 * Si l'une n'existe pas (vieille chaîne, aucune vidéo de ce type), on fait sans.
 */
async function videosDe(id) {
  const base = id.slice(2);
  const [longues, shorts] = await Promise.all([
    get(`${FEED}playlist_id=UULF${base}`),
    get(`${FEED}playlist_id=UUSH${base}`),
  ]);
  let fil = longues ? lireFlux(longues) : null;
  const sh = shorts ? lireFlux(shorts) : { videos: [] };
  let titre = fil?.titreChaine;

  if (!fil) {
    // Plan B : le flux complet de la chaîne, dont on retire les Shorts connus.
    const tout = await get(`${FEED}channel_id=${id}`);
    if (!tout) return null;
    fil = lireFlux(tout);
    const idsShorts = new Set(sh.videos.map((v) => v.id));
    fil.videos = fil.videos.filter((v) => !idsShorts.has(v.id));
  }
  // Le titre des listes « UULF » est parfois « Videos » : on préfère celui du flux de la chaîne.
  if (!titre || /^(videos|vidéos|uploads.*)$/i.test(titre)) {
    const tout = await get(`${FEED}channel_id=${id}`);
    titre = tout ? lireFlux(tout).titreChaine : titre;
  }
  return { titre: titre || "Chaîne", videos: fil.videos, shorts: sh.videos };
}

/** Lance fn sur chaque élément, mais pas plus de `n` à la fois (pour ne pas bombarder YouTube). */
async function parPaquets(liste, n, fn) {
  const res = new Array(liste.length);
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < liste.length) { const k = i++; res[k] = await fn(liste[k], k); }
  }));
  return res;
}

// ---------------------------------------------------------------------------------------------
// 3. Programme principal
// ---------------------------------------------------------------------------------------------
const config = JSON.parse(await fs.readFile("channels.json", "utf8"));
let cache = {};
try { cache = JSON.parse(await fs.readFile(CACHE_FILE, "utf8")); } catch { /* première fois */ }

// Une seule liste de travail : chaînes suivies + chaînes en observation.
const aTraiter = [
  ...(config.chaines ?? []).map((c) => ({ texte: c.chaine, categorie: c.categorie || "Autres", observation: false })),
  ...(config.observation ?? []).map((t) => ({ texte: t, categorie: null, observation: true })),
];

const erreurs = [];
const chaines = [];
const videos = [];
const shorts = [];
const decouverte = [];

await parPaquets(aTraiter, 6, async (c) => {
  const info = await resoudre(c.texte, cache);
  if (!info) { erreurs.push(`${c.texte} : chaîne introuvable`); return; }
  const r = await videosDe(info.id);
  if (!r) { erreurs.push(`${c.texte} : flux RSS indisponible`); return; }

  // « source » = la chaîne telle qu'écrite dans channels.json (ex. « @Micode ») : l'appli s'en sert pour la retirer.
  const fiche = { id: info.id, source: c.texte, titre: r.titre, avatar: info.avatar, categorie: c.categorie, observation: c.observation };
  chaines.push(fiche);
  // Chaque vidéo garde l'identifiant de sa chaîne : l'appli retrouve nom, avatar et catégorie avec.
  const marquer = (v) => ({ ...v, ch: info.id });
  if (c.observation) {
    decouverte.push(...r.videos.slice(0, 8).map(marquer));       // quelques vidéos récentes par chaîne
  } else {
    videos.push(...r.videos.map(marquer));
    shorts.push(...r.shorts.map(marquer));
  }
  console.log(`✓ ${r.titre} : ${r.videos.length} vidéos, ${r.shorts.length} shorts`);
});

// ---------------------------------------------------------------------------------------------
// Durée des vidéos (affichée en bas à droite des miniatures, comme sur YouTube).
// Le flux RSS ne la donne pas : on lit la page de chaque NOUVELLE vidéo (champ "lengthSeconds")
// et on la mémorise dans .cache/durees.json pour ne jamais redemander la même.
// ---------------------------------------------------------------------------------------------
const DUREES_FILE = ".cache/durees.json";
let durees = {};
try { durees = JSON.parse(await fs.readFile(DUREES_FILE, "utf8")); } catch { /* première fois */ }
const aMesurer = [...videos, ...decouverte].filter((v) => !(v.id in durees)).slice(0, 150); // 150 max par passage
await parPaquets(aMesurer, 6, async (v) => {
  const html = await get(`https://www.youtube.com/watch?v=${v.id}`);
  const s = html?.match(/"lengthSeconds":"(\d+)"/)?.[1];
  if (s) durees[v.id] = +s;                    // sinon on réessaiera au prochain passage
});
for (const v of [...videos, ...decouverte]) if (durees[v.id]) v.duree = durees[v.id];
// On oublie les durées des vidéos sorties du fil, pour que le fichier ne grossisse pas sans fin.
const presents = new Set([...videos, ...decouverte].map((v) => v.id));
for (const id of Object.keys(durees)) if (!presents.has(id)) delete durees[id];
await fs.mkdir(path.dirname(DUREES_FILE), { recursive: true });
await fs.writeFile(DUREES_FILE, JSON.stringify(durees));
console.log(`Durées : ${aMesurer.length} nouvelles vidéos mesurées`);

// Plus récentes d'abord.
const parDate = (a, b) => b.date.localeCompare(a.date);
videos.sort(parDate);
shorts.sort(parDate);
decouverte.sort(parDate);

const sortie = {
  genere: new Date().toISOString(),
  themes: config.themes ?? [],
  chaines, videos, shorts, decouverte, erreurs,
};

await fs.mkdir(OUT_DIR, { recursive: true });
await fs.writeFile(path.join(OUT_DIR, "feed.json"), JSON.stringify(sortie));
await fs.mkdir(path.dirname(CACHE_FILE), { recursive: true });
await fs.writeFile(CACHE_FILE, JSON.stringify(cache, null, 1));

console.log(`\n${chaines.length} chaînes, ${videos.length} vidéos, ${shorts.length} shorts, ${decouverte.length} découvertes`);
if (erreurs.length) console.log("⚠️ Problèmes :\n  " + erreurs.join("\n  "));
