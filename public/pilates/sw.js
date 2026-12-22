// Service Worker dedicado exclusivamente a /pilates (ezg pilates · Deporsalud)
// Permite instalación PWA nativa (beforeinstallprompt) sin cachear chunks antiguos de Next.js.

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", () => {
  // Pass-through directo a red para garantizar frescura de datos y chunks
});
