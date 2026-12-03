// =============================================================================================
// Service worker : un petit programme que le navigateur garde en arrière-plan.
// Il rend le site installable comme une appli, et permet de l'ouvrir même sans réseau
// (on retrouve alors le dernier fil chargé).
// ⚠️ Changer VERSION à chaque mise à jour pour que les téléphones récupèrent les nouveaux fichiers.
// =============================================================================================
const VERSION = "mc-2.3.1";
const COQUILLE = ["./", "index.html", "style.css", "app.js", "manifest.webmanifest", "icon.svg", "icon-192.png", "icon-512.png"];

// Installation : on met de côté les fichiers de l'appli.
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(COQUILLE)).then(() => self.skipWaiting()));
});

// Activation : on supprime les anciennes versions.
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((cles) => Promise.all(cles.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Chaque requête : « réseau d'abord » (pour avoir les nouveautés), sinon la copie gardée.
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;   // YouTube, Google : on ne touche pas
  const cle = url.pathname.endsWith("feed.json") ? new Request("feed.json") : e.request;  // ignore le ?t=…
  e.respondWith(
    // « no-cache » : on redemande toujours au serveur si le fichier a changé (sinon le navigateur
    // peut resservir une ancienne version pendant 10 min, et l'appli ne se met pas à jour).
    fetch(e.request, { cache: "no-cache" })
      .then((r) => { if (r.ok) { const copie = r.clone(); caches.open(VERSION).then((c) => c.put(cle, copie)); } return r; })
      .catch(() => caches.match(cle).then((r) => r || caches.match("index.html")))
  );
});
