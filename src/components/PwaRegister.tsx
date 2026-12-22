"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

export default function PwaRegister() {
  const pathname = usePathname();

  useEffect(() => {
    if (typeof window === "undefined") return;

    const isPilates = Boolean(pathname?.startsWith("/pilates"));

    if (isPilates) {
      // Registrar Service Worker ligero y aislado para permitir instalación PWA en /pilates
      if ("serviceWorker" in navigator) {
        navigator.serviceWorker
          .register("/pilates/sw.js", { scope: "/pilates" })
          .catch(() => {});
      }
      return;
    }

    // Rutas Dance Factory: mantener limpieza de cachés antiguas sin tocar el SW de /pilates
    if ("caches" in window) {
      caches.keys().then((names) => {
        names.forEach((name) => {
          caches.delete(name);
        });
      });
    }

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.getRegistrations().then((registrations) => {
        for (const registration of registrations) {
          if (registration.scope.includes("/pilates")) continue;
          registration.unregister().catch(() => {});
        }
      });
    }
  }, [pathname]);

  return null;
}
