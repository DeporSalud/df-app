import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  userScalable: true,
  themeColor: "#ffffff",
  colorScheme: "light",
};

export const metadata: Metadata = {
  title: "ezg pilates · Mi Pase QR",
  description:
    "Pase personal QR de ezg pilates (Deporsalud). Accede en segundos con tu móvil sin correo ni contraseñas.",
  manifest: "/pilates-manifest.json",
  robots: {
    index: false,
    follow: false,
  },
  icons: {
    icon: [
      { url: "/logos/ezg-pilates-icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/logos/ezg-pilates-icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [
      { url: "/logos/ezg-pilates-apple-touch-180.png", sizes: "180x180", type: "image/png" },
    ],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "ezg pilates",
  },
};

export default function PilatesPassLayout({ children }: { children: ReactNode }) {
  return (
    <div className="pilates-shell min-h-[100dvh] w-full bg-[#f5f5f7] text-[#111827] antialiased selection:bg-teal-600 selection:text-white">
      {children}
    </div>
  );
}
