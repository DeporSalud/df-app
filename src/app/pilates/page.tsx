"use client";

import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import { QRCodeCanvas } from "qrcode.react";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  HelpCircle,
  Loader2,
  MapPin,
  MoreVertical,
  PlusSquare,
  RefreshCw,
  Share,
  Smartphone,
  X,
} from "lucide-react";

interface PilatesPassData {
  id: string;
  nombre: string;
  codigo_qr: string;
  plan: string;
  estado: "Activo";
}

interface StoredPilatesSession {
  pass: PilatesPassData;
  sessionToken: string;
  savedAt: string;
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

const STORAGE_KEY = "ezg_pilates_pass_v1";

function loadImageForCanvas(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new window.Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function cleanPhoneInput(raw: string): string {
  const cleaned = raw.trim().replace(/[\s\(\)\.\-]/g, "");
  if (cleaned.startsWith("+34")) return cleaned.slice(3).replace(/\D/g, "");
  if (cleaned.startsWith("0034")) return cleaned.slice(4).replace(/\D/g, "");
  const digits = cleaned.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("34")) return digits.slice(2);
  return digits;
}

function cleanDniInput(raw: string): string {
  return raw.trim().toUpperCase().replace(/[\s\-\.]/g, "");
}

function detectPlatform(): "ios" | "android" | "desktop" {
  if (typeof navigator === "undefined") return "desktop";
  const ua = navigator.userAgent || "";
  const isIOS =
    /iPad|iPhone|iPod/i.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (isIOS) return "ios";
  if (/Android/i.test(ua)) return "android";
  return "desktop";
}

function isRunningStandalone(): boolean {
  if (typeof window === "undefined") return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia?.("(display-mode: standalone)")?.matches === true ||
    nav.standalone === true
  );
}

export default function PilatesStudentPassPage() {
  const [pass, setPass] = useState<PilatesPassData | null>(null);
  const [isBootstrapping, setIsBootstrapping] = useState(true);

  // --- Form State (First-time Access) ---
  const [phone, setPhone] = useState("");
  const [dniLast4, setDniLast4] = useState("");
  const [phoneTouched, setPhoneTouched] = useState(false);
  const [dniTouched, setDniTouched] = useState(false);
  const [phoneError, setPhoneError] = useState("");
  const [dniError, setDniError] = useState("");
  const [formError, setFormError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  // --- Pass Actions & Feedback ---
  const [statusMessage, setStatusMessage] = useState("");
  const [isDownloadingPng, setIsDownloadingPng] = useState(false);
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalone, setIsStandalone] = useState(false);
  const [platform, setPlatform] = useState<"ios" | "android" | "desktop">("ios");

  // --- Refs & Accessible IDs ---
  const phoneInputRef = useRef<HTMLInputElement | null>(null);
  const dniInputRef = useRef<HTMLInputElement | null>(null);
  const qrCanvasWrapperRef = useRef<HTMLDivElement | null>(null);

  const installDialogRef = useRef<HTMLDialogElement | null>(null);
  const helpDialogRef = useRef<HTMLDialogElement | null>(null);
  const switchDialogRef = useRef<HTMLDialogElement | null>(null);

  const installTitleId = useId();
  const helpTitleId = useId();
  const switchTitleId = useId();

  const announceStatus = useCallback((msg: string) => {
    setStatusMessage(msg);
    window.setTimeout(() => {
      setStatusMessage((prev) => (prev === msg ? "" : prev));
    }, 4500);
  }, []);

  const persistPassSession = useCallback((nextPass: PilatesPassData, sessionToken: string) => {
    setPass(nextPass);
    try {
      const payload: StoredPilatesSession = {
        pass: nextPass,
        sessionToken,
        savedAt: new Date().toISOString(),
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Storage blocked in private browsing; keep in memory
    }
  }, []);

  const clearPassSession = useCallback(() => {
    setPass(null);
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
  }, []);

  // Update document title dynamically when pass loads
  useEffect(() => {
    if (pass) {
      document.title = `Pase QR ${pass.codigo_qr} · ezg pilates`;
    } else {
      document.title = "ezg pilates · Mi Pase QR";
    }
  }, [pass]);

  // PWA Install Prompt listener & platform detection
  useEffect(() => {
    setPlatform(detectPlatform());
    setIsStandalone(isRunningStandalone());

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setDeferredPrompt(null);
      setIsStandalone(true);
      announceStatus("ezg pilates instalada en tu pantalla de inicio");
    };

    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    window.addEventListener("appinstalled", handleAppInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
      window.removeEventListener("appinstalled", handleAppInstalled);
    };
  }, [announceStatus]);

  // Light-dismiss fallback for native <dialog> on Safari (Modern Web Guidance)
  useEffect(() => {
    const dialogs = [installDialogRef.current, helpDialogRef.current, switchDialogRef.current].filter(
      (d): d is HTMLDialogElement => Boolean(d)
    );
    if (dialogs.length === 0) return;

    const cleanups: Array<() => void> = [];
    for (const dialog of dialogs) {
      const isOutside = (e: PointerEvent) => {
        const rect = dialog.getBoundingClientRect();
        return (
          e.clientX < rect.left ||
          e.clientX > rect.right ||
          e.clientY < rect.top ||
          e.clientY > rect.bottom
        );
      };
      let pressedOutside = false;
      const onPointerDown = (e: PointerEvent) => {
        pressedOutside = isOutside(e);
      };
      const onPointerUp = (e: PointerEvent) => {
        if (pressedOutside && isOutside(e)) {
          dialog.close();
        }
        pressedOutside = false;
      };
      dialog.addEventListener("pointerdown", onPointerDown);
      dialog.addEventListener("pointerup", onPointerUp);
      cleanups.push(() => {
        dialog.removeEventListener("pointerdown", onPointerDown);
        dialog.removeEventListener("pointerup", onPointerUp);
      });
    }

    return () => cleanups.forEach((fn) => fn());
  }, []);

  // Bootstrap: 1) Check ?k=<magic_token> in URL, 2) Check saved localStorage session
  useEffect(() => {
    let cancelled = false;

    const bootstrap = async () => {
      try {
        const params = new URLSearchParams(window.location.search);
        const magicToken = params.get("k")?.trim();

        if (magicToken) {
          const res = await fetch("/api/pilates/verify-link", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token: magicToken }),
          });
          const data = await res.json().catch(() => null);

          // Limpiar el token de la barra de direcciones para no exponerlo en capturas o historial
          try {
            window.history.replaceState(null, "", "/pilates");
          } catch {
            // ignore
          }

          if (!cancelled) {
            if (res.ok && data?.ok && data.pass && data.sessionToken) {
              persistPassSession(data.pass, data.sessionToken);
              setFormError("");
              setIsBootstrapping(false);
              return;
            } else {
              setFormError(
                data?.error ||
                  "El enlace directo no es válido o ha caducado. Entra con tu teléfono y los últimos 4 números del DNI."
              );
            }
          }
        }

        // 2. Comprobar sesión guardada en el móvil
        let stored: StoredPilatesSession | null = null;
        try {
          const raw = localStorage.getItem(STORAGE_KEY);
          if (raw) {
            const parsed = JSON.parse(raw) as StoredPilatesSession;
            if (parsed?.pass?.codigo_qr && parsed?.sessionToken) {
              stored = parsed;
            }
          }
        } catch {
          stored = null;
        }

        if (stored && !cancelled) {
          // Mostrar inmediatamente el QR guardado (instantáneo incluso sin cobertura en puerta)
          setPass(stored.pass);
          setIsBootstrapping(false);

          // Revalidar en segundo plano sin molestar al alumno si está sin red
          try {
            const res = await fetch("/api/pilates/verify-link", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ token: stored.sessionToken }),
            });
            const data = await res.json().catch(() => null);
            if (!cancelled) {
              if (res.ok && data?.ok && data.pass && data.sessionToken) {
                persistPassSession(data.pass, data.sessionToken);
              } else if (res.status === 403 || res.status === 401) {
                // Ficha dada de baja o token revocado explícitamente por el servidor
                clearPassSession();
                setFormError(
                  data?.error ||
                    "Vuelve a introducir tu teléfono y últimos 4 números del DNI para actualizar tu pase."
                );
              }
            }
          } catch {
            // Sin conexión: mantener el pase guardado visible
          }
          return;
        }
      } finally {
        if (!cancelled) {
          setIsBootstrapping(false);
        }
      }
    };

    bootstrap();
    return () => {
      cancelled = true;
    };
  }, [clearPassSession, persistPassSession]);

  // --- Field Validation (on blur if touched, cleared on input) ---
  const validatePhone = (value: string): string => {
    const digits = cleanPhoneInput(value);
    if (!digits) return "Escribe tu número de teléfono móvil.";
    if (digits.length !== 9) return "El teléfono debe tener 9 dígitos (ejemplo: 612 345 678).";
    return "";
  };

  const validateDni = (value: string): string => {
    const clean = cleanDniInput(value);
    if (!clean) return "Escribe los últimos 4 números de tu DNI.";
    if (clean.length < 4) return "Faltan caracteres: escribe al menos los 4 últimos números del DNI.";
    return "";
  };

  const handlePhoneChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setPhone(val);
    if (formError) setFormError("");
    if (phoneError && !validatePhone(val)) {
      setPhoneError("");
    }
  };

  const handleDniChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setDniLast4(val);
    if (formError) setFormError("");
    if (dniError && !validateDni(val)) {
      setDniError("");
    }
  };

  const handleLookupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    setPhoneTouched(true);
    setDniTouched(true);
    setFormError("");

    const pErr = validatePhone(phone);
    const dErr = validateDni(dniLast4);
    setPhoneError(pErr);
    setDniError(dErr);

    if (pErr) {
      phoneInputRef.current?.focus();
      return;
    }
    if (dErr) {
      dniInputRef.current?.focus();
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch("/api/pilates/lookup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone: cleanPhoneInput(phone),
          dniLast4: cleanDniInput(dniLast4),
        }),
      });
      const data = await res.json().catch(() => null);

      if (res.ok && data?.ok && data.pass && data.sessionToken) {
        persistPassSession(data.pass, data.sessionToken);
        setPhone("");
        setDniLast4("");
        setPhoneTouched(false);
        setDniTouched(false);
        setPhoneError("");
        setDniError("");
        setFormError("");
      } else {
        setFormError(
          data?.error ||
            "No encontramos ninguna ficha con ese teléfono y DNI. Revisa los números o consulta en recepción de ezg pilates."
        );
      }
    } catch {
      setFormError(
        "No hay conexión con el servidor en este momento. Comprueba tu internet e inténtalo de nuevo."
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  // --- Action 1: Save Wallet-Style PNG Card to Photos ---
  const handleSavePassPng = async () => {
    if (!pass || !qrCanvasWrapperRef.current || isDownloadingPng) return;
    const qrCanvas = qrCanvasWrapperRef.current.querySelector("canvas");
    if (!qrCanvas) return;

    setIsDownloadingPng(true);
    try {
      const [ezgImg, deporImg] = await Promise.all([
        loadImageForCanvas("/logos/ezg-pilates.png"),
        loadImageForCanvas("/logos/deporsalud.png"),
      ]);

      const W = 720;
      const H = 1020;
      const card = document.createElement("canvas");
      card.width = W;
      card.height = H;
      const ctx = card.getContext("2d");
      if (!ctx) return;

      // Fondo blanco puro tipo tarjeta Apple Wallet (alto contraste garantizado)
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, W, H);

      // Barra superior sutil verde/teal corporativa
      ctx.fillStyle = "#0f766e";
      ctx.fillRect(0, 0, W, 14);

      // Logo ezg pilates GRANDE arriba
      if (ezgImg && ezgImg.naturalWidth > 0) {
        const maxW = 360;
        const maxH = 165;
        const ratio = Math.min(maxW / ezgImg.naturalWidth, maxH / ezgImg.naturalHeight);
        const drawW = ezgImg.naturalWidth * ratio;
        const drawH = ezgImg.naturalHeight * ratio;
        ctx.drawImage(ezgImg, (W - drawW) / 2, 42 + (maxH - drawH) / 2, drawW, drawH);
      } else {
        ctx.fillStyle = "#0f172a";
        ctx.font = "bold 40px -apple-system, BlinkMacSystemFont, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("ezg pilates", W / 2, 130);
      }

      // Etiqueta limpia superior
      ctx.fillStyle = "#0f766e";
      ctx.font = "700 18px -apple-system, BlinkMacSystemFont, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("PASE PERSONAL QR · ACCESO 24H", W / 2, 240);

      // Marco blanco nítido para el QR gigante
      ctx.fillStyle = "#ffffff";
      ctx.strokeStyle = "#cbd5e1";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(160, 266, 400, 400, 28);
      ctx.fill();
      ctx.stroke();

      // QR nítido sin suavizado borroso
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(qrCanvas, 190, 296, 340, 340);
      ctx.imageSmoothingEnabled = true;

      // Nombre del alumno (ajuste automático si es largo)
      ctx.fillStyle = "#111827";
      const displayName = pass.nombre.trim();
      const nameFontSize = displayName.length > 28 ? 28 : 34;
      ctx.font = `700 ${nameFontSize}px -apple-system, BlinkMacSystemFont, sans-serif`;
      ctx.fillText(displayName, W / 2, 728, W - 80);

      // Código PIL-XXXX grande y legible
      ctx.fillStyle = "#0f766e";
      ctx.font = "700 32px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.fillText(pass.codigo_qr, W / 2, 778);

      // Plan activo limpio
      ctx.fillStyle = "#475569";
      ctx.font = "500 20px -apple-system, BlinkMacSystemFont, sans-serif";
      ctx.fillText(pass.plan, W / 2, 822, W - 80);

      // Separador fino + Deporsalud PEQUEÑITO abajo
      ctx.strokeStyle = "#e2e8f0";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(180, 868);
      ctx.lineTo(W - 180, 868);
      ctx.stroke();

      if (deporImg && deporImg.naturalWidth > 0) {
        const maxW = 200;
        const maxH = 34;
        const ratio = Math.min(maxW / deporImg.naturalWidth, maxH / deporImg.naturalHeight);
        const drawW = deporImg.naturalWidth * ratio;
        const drawH = deporImg.naturalHeight * ratio;
        ctx.drawImage(deporImg, (W - drawW) / 2, 896 + (maxH - drawH) / 2, drawW, drawH);
      } else {
        ctx.fillStyle = "#64748b";
        ctx.font = "700 18px -apple-system, BlinkMacSystemFont, sans-serif";
        ctx.fillText("DEPORSALUD", W / 2, 920);
      }

      ctx.fillStyle = "#64748b";
      ctx.font = "500 15px -apple-system, BlinkMacSystemFont, sans-serif";
      ctx.fillText("Paseo Castilla, 26 · Plaza El Tejar, 13 · Alcorcón", W / 2, 968);

      const safeCode = pass.codigo_qr.replace(/[^A-Za-z0-9\-]/g, "");
      const fileName = `Pase_QR_ezg_pilates_${safeCode}.png`;

      const dataUrl = card.toDataURL("image/png");
      const link = document.createElement("a");
      link.href = dataUrl;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      announceStatus("Pase QR guardado en tus descargas / fotos");
    } finally {
      setIsDownloadingPng(false);
    }
  };

  // --- Action 2: Install on Home Screen ---
  const handleInstallClick = async () => {
    if (deferredPrompt) {
      try {
        await deferredPrompt.prompt();
        const choice = await deferredPrompt.userChoice;
        if (choice.outcome === "accepted") {
          setDeferredPrompt(null);
          announceStatus("Instalando ezg pilates en tu pantalla de inicio");
          return;
        }
      } catch {
        // Fallback to visual guide dialog
      }
    }
    installDialogRef.current?.showModal();
  };

  return (
    <div className="min-h-[100dvh] w-full flex flex-col items-center justify-between px-4 py-6 sm:py-10">
      {/* Cabecera de marca 100 % aislada: ezg pilates GRANDE + Deporsalud PEQUEÑITO */}
      <header className="w-full max-w-[430px] flex flex-col items-center">
        <div className="inline-flex flex-col items-center justify-center rounded-3xl bg-white border border-slate-200/90 shadow-xs px-7 py-4">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/logos/ezg-pilates.png"
            alt="ezg pilates"
            className="h-16 sm:h-[72px] w-auto max-w-[230px] object-contain"
          />
          <div className="w-28 h-px bg-slate-200/90 my-2" aria-hidden="true" />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/logos/deporsalud.png"
            alt="Deporsalud"
            className="h-3.5 w-auto max-w-[115px] object-contain opacity-95"
          />
        </div>
      </header>

      {/* Contenido Principal */}
      <main className="w-full max-w-[430px] my-6 flex-1 flex flex-col justify-center">
        {isBootstrapping ? (
          <section
            aria-label="Cargando tu Pase QR"
            className="rounded-3xl bg-white border border-slate-200/80 shadow-sm p-8 text-center space-y-4"
          >
            <div className="mx-auto w-12 h-12 rounded-2xl bg-teal-50 text-teal-700 flex items-center justify-center">
              <Loader2 className="w-6 h-6 animate-spin" aria-hidden="true" />
            </div>
            <p className="text-lg font-semibold text-slate-900">Abriendo tu Pase QR…</p>
            <p className="text-sm text-slate-600">Un momento, estamos preparando tu tarjeta.</p>
          </section>
        ) : pass ? (
          /* ============================================================== */
          /* PANTALLA 2: PASE QR GIGANTE ESTILO APPLE WALLET (2 TOQUES)     */
          /* ============================================================== */
          <div className="space-y-4">
            <section
              aria-labelledby="pilates-pass-student-name"
              className="rounded-[28px] bg-white border border-slate-200/90 shadow-[0_12px_36px_rgba(15,23,42,0.08)] overflow-hidden"
            >
              {/* Banda superior limpia corporativa */}
              <div className="h-2.5 w-full bg-teal-700" aria-hidden="true" />

              <div className="px-5 pt-6 pb-6 text-center space-y-5">
                <div className="space-y-1.5">
                  <p className="text-xs font-bold uppercase tracking-[0.14em] text-teal-700">
                    Pase Personal QR
                  </p>
                  <h1
                    id="pilates-pass-student-name"
                    className="pilates-heading text-[24px] sm:text-[26px] font-bold text-slate-900 leading-tight break-words"
                  >
                    {pass.nombre}
                  </h1>
                </div>

                {/* Código QR gigante con blindaje anti-inversión de color */}
                <div className="flex justify-center">
                  <div
                    ref={qrCanvasWrapperRef}
                    data-qr-container="true"
                    className="qr-container inline-flex items-center justify-center rounded-3xl bg-white p-4 border-2 border-slate-200 shadow-inner"
                  >
                    <QRCodeCanvas
                      value={pass.codigo_qr}
                      size={224}
                      level="H"
                      bgColor="#ffffff"
                      fgColor="#000000"
                      marginSize={2}
                      title={`Código QR de acceso ${pass.codigo_qr}`}
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <p className="font-mono text-2xl font-bold tracking-wide text-teal-800">
                    {pass.codigo_qr}
                  </p>
                  <p className="text-[15px] font-medium text-slate-600 leading-snug">
                    {pass.plan}
                  </p>
                </div>

                <div className="pt-3 border-t border-slate-100 flex flex-col items-center gap-1.5">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/logos/deporsalud.png"
                    alt="Deporsalud"
                    className="h-3 w-auto max-w-[100px] object-contain opacity-90"
                  />
                  <p className="text-xs text-slate-500">
                    Paseo Castilla, 26 · Plaza El Tejar, 13 · Alcorcón
                  </p>
                </div>
              </div>
            </section>

            {/* Región en vivo discreta para confirmaciones */}
            <div role="status" aria-live="polite" className="min-h-[24px] flex justify-center">
              {statusMessage && (
                <p className="inline-flex items-center gap-2 rounded-full bg-teal-50 border border-teal-200 px-4 py-1.5 text-sm font-semibold text-teal-900">
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-teal-700" aria-hidden="true" />
                  <span>{statusMessage}</span>
                </p>
              )}
            </div>

            {/* 2 Botones Grandes y Claros (mínimo 56px de alto) */}
            <div className="space-y-3">
              <button
                type="button"
                onClick={handleSavePassPng}
                disabled={isDownloadingPng}
                className="w-full min-h-[58px] rounded-2xl bg-teal-700 hover:bg-teal-800 active:scale-[0.99] text-white font-semibold text-[17px] px-5 py-3.5 shadow-sm flex items-center justify-center gap-3 transition cursor-pointer disabled:opacity-70 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
              >
                {isDownloadingPng ? (
                  <Loader2 className="w-5 h-5 animate-spin shrink-0" aria-hidden="true" />
                ) : (
                  <Download className="w-5 h-5 shrink-0" aria-hidden="true" />
                )}
                <span>Guardar Pase QR en Fotos</span>
              </button>

              {isStandalone ? (
                <div className="w-full min-h-[54px] rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 font-semibold text-[16px] px-5 py-3 flex items-center justify-center gap-2.5">
                  <CheckCircle2 className="w-5 h-5 shrink-0 text-emerald-700" aria-hidden="true" />
                  <span>Guardada en tu pantalla de inicio</span>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handleInstallClick}
                  className="w-full min-h-[58px] rounded-2xl bg-white hover:bg-slate-50 active:scale-[0.99] text-slate-900 border border-slate-300 font-semibold text-[17px] px-5 py-3.5 shadow-xs flex items-center justify-center gap-3 transition cursor-pointer focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
                >
                  <Smartphone className="w-5 h-5 shrink-0 text-teal-700" aria-hidden="true" />
                  <span>Instalar en pantalla de inicio</span>
                </button>
              )}
            </div>

            {/* Enlaces discretos de soporte y cambio de alumno */}
            <div className="pt-2 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-[15px]">
              <button
                type="button"
                onClick={() => helpDialogRef.current?.showModal()}
                className="min-h-[44px] inline-flex items-center gap-1.5 text-slate-600 hover:text-slate-900 underline underline-offset-4 cursor-pointer focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-teal-700 rounded-lg px-2"
              >
                <HelpCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>¿Necesitas ayuda?</span>
              </button>

              <button
                type="button"
                onClick={() => switchDialogRef.current?.showModal()}
                className="min-h-[44px] inline-flex items-center gap-1.5 text-slate-600 hover:text-slate-900 underline underline-offset-4 cursor-pointer focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-teal-700 rounded-lg px-2"
              >
                <RefreshCw className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Cambiar de alumno</span>
              </button>
            </div>
          </div>
        ) : (
          /* ============================================================== */
          /* PANTALLA 1: ACCESO EN 1 SOLA VEZ (TELÉFONO + 4 DÍGITOS DNI)   */
          /* ============================================================== */
          <section
            aria-labelledby="pilates-login-title"
            className="rounded-[28px] bg-white border border-slate-200/90 shadow-[0_12px_36px_rgba(15,23,42,0.07)] px-6 py-7 space-y-6"
          >
            <div className="text-center space-y-2">
              <h1
                id="pilates-login-title"
                className="pilates-heading text-[26px] font-bold text-slate-900 leading-tight"
              >
                Accede a tu Pase QR
              </h1>
              <p className="text-[16px] text-slate-600 leading-relaxed">
                Solo tendrás que introducir estos datos una vez. Quedará guardado en tu móvil.
              </p>
            </div>

            {formError && (
              <div
                role="alert"
                className="rounded-2xl bg-red-50 border border-red-200 px-4 py-3.5 flex items-start gap-3 text-left"
              >
                <AlertCircle className="w-5 h-5 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
                <p className="text-[15px] font-medium text-red-900 leading-snug">{formError}</p>
              </div>
            )}

            <form
              action="/api/pilates/lookup"
              method="POST"
              noValidate
              onSubmit={handleLookupSubmit}
              className="space-y-5"
            >
              {/* Campo 1: Teléfono móvil */}
              <div className="space-y-1.5">
                <label
                  htmlFor="pilates-phone"
                  className="block text-[17px] font-semibold text-slate-900"
                >
                  Teléfono móvil <span aria-hidden="true" className="text-teal-700">*</span>
                </label>
                <p id="pilates-phone-hint" className="text-[14px] text-slate-600">
                  Los 9 números de tu móvil (sin espacios).
                </p>
                <input
                  ref={phoneInputRef}
                  id="pilates-phone"
                  name="phone"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel-national"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  enterKeyHint="next"
                  required
                  value={phone}
                  onChange={handlePhoneChange}
                  onBlur={() => {
                    if (phone.trim()) {
                      setPhoneTouched(true);
                      setPhoneError(validatePhone(phone));
                    }
                  }}
                  aria-invalid={phoneTouched && Boolean(phoneError) ? "true" : undefined}
                  aria-describedby={
                    phoneTouched && phoneError
                      ? "pilates-phone-hint pilates-phone-error"
                      : "pilates-phone-hint"
                  }
                  placeholder="Ej. 612345678"
                  className={`w-full min-h-[56px] rounded-2xl bg-white px-4 py-3 text-[20px] font-medium text-slate-900 placeholder:text-slate-400 border-2 transition focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-teal-700 ${
                    phoneTouched && phoneError
                      ? "border-red-600 bg-red-50/30"
                      : "border-slate-300 focus:border-teal-700"
                  }`}
                />
                {phoneTouched && phoneError && (
                  <p
                    id="pilates-phone-error"
                    role="alert"
                    className="text-[14px] font-semibold text-red-700 pt-0.5"
                  >
                    {phoneError}
                  </p>
                )}
              </div>

              {/* Campo 2: Últimos 4 dígitos del DNI */}
              <div className="space-y-1.5">
                <label
                  htmlFor="pilates-dni"
                  className="block text-[17px] font-semibold text-slate-900"
                >
                  Últimos 4 dígitos del DNI{" "}
                  <span aria-hidden="true" className="text-teal-700">*</span>
                </label>
                <p id="pilates-dni-hint" className="text-[14px] text-slate-600">
                  Ejemplo: si tu DNI es 12345678A, escribe 5678.
                </p>
                <input
                  ref={dniInputRef}
                  id="pilates-dni"
                  name="dniLast4"
                  type="text"
                  inputMode="text"
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  enterKeyHint="done"
                  maxLength={12}
                  required
                  value={dniLast4}
                  onChange={handleDniChange}
                  onBlur={() => {
                    if (dniLast4.trim()) {
                      setDniTouched(true);
                      setDniError(validateDni(dniLast4));
                    }
                  }}
                  aria-invalid={dniTouched && Boolean(dniError) ? "true" : undefined}
                  aria-describedby={
                    dniTouched && dniError
                      ? "pilates-dni-hint pilates-dni-error"
                      : "pilates-dni-hint"
                  }
                  placeholder="Ej. 5678"
                  className={`w-full min-h-[56px] rounded-2xl bg-white px-4 py-3 text-[20px] font-medium tracking-wider uppercase text-slate-900 placeholder:normal-case placeholder:tracking-normal placeholder:text-slate-400 border-2 transition focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-teal-700 ${
                    dniTouched && dniError
                      ? "border-red-600 bg-red-50/30"
                      : "border-slate-300 focus:border-teal-700"
                  }`}
                />
                {dniTouched && dniError && (
                  <p
                    id="pilates-dni-error"
                    role="alert"
                    className="text-[14px] font-semibold text-red-700 pt-0.5"
                  >
                    {dniError}
                  </p>
                )}
              </div>

              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full min-h-[58px] rounded-2xl bg-teal-700 hover:bg-teal-800 active:scale-[0.99] text-white font-semibold text-[18px] px-5 py-3.5 shadow-sm flex items-center justify-center gap-2.5 transition cursor-pointer disabled:opacity-70 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-5 h-5 animate-spin shrink-0" aria-hidden="true" />
                    <span>Buscando tu ficha…</span>
                  </>
                ) : (
                  <span>Ver mi Pase QR</span>
                )}
              </button>
            </form>

            <div className="pt-1 text-center">
              <button
                type="button"
                onClick={() => helpDialogRef.current?.showModal()}
                className="min-h-[48px] inline-flex items-center justify-center gap-2 text-[15px] font-medium text-slate-600 hover:text-slate-900 underline underline-offset-4 cursor-pointer rounded-xl px-3 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
              >
                <HelpCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>No encuentro mi ficha</span>
              </button>
            </div>
          </section>
        )}
      </main>

      {/* Pie discreto y limpio */}
      <footer className="w-full max-w-[430px] text-center pt-2">
        <p className="text-xs text-slate-500">ezg pilates · Deporsalud · Alcorcón</p>
      </footer>

      {/* ================================================================== */}
      {/* DIALOG NATIVO 1: GUÍA VISUAL DE 2 PASOS PARA INSTALAR EN EL MÓVIL */}
      {/* ================================================================== */}
      <dialog
        ref={installDialogRef}
        aria-labelledby={installTitleId}
        className="m-auto w-[92vw] max-w-[400px] rounded-[28px] border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-slate-900/55 backdrop:backdrop-blur-xs"
      >
        <div className="p-6 space-y-5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/logos/ezg-pilates-icon-192.png"
                alt=""
                className="w-12 h-12 rounded-2xl border border-slate-200 shadow-xs shrink-0"
              />
              <div>
                <h2
                  id={installTitleId}
                  className="pilates-heading text-[19px] font-bold text-slate-900 leading-snug"
                >
                  Instalar en pantalla de inicio
                </h2>
                <p className="text-sm text-slate-600">Tendrás tu QR siempre a un toque</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => installDialogRef.current?.close()}
              aria-label="Cerrar instrucciones de instalación"
              className="min-w-[44px] min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 flex items-center justify-center shrink-0 cursor-pointer focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>

          {platform === "android" ? (
            <ol className="space-y-3.5 text-left">
              <li className="flex items-start gap-3.5 rounded-2xl bg-slate-50 border border-slate-200/80 p-3.5">
                <span className="w-8 h-8 rounded-full bg-teal-700 text-white font-bold text-base flex items-center justify-center shrink-0">
                  1
                </span>
                <div className="space-y-1">
                  <p className="text-[16px] font-semibold text-slate-900 flex items-center gap-1.5 flex-wrap">
                    <span>Pulsa el menú</span>
                    <span className="inline-flex items-center justify-center rounded-lg bg-white border border-slate-300 px-2 py-0.5 text-slate-800">
                      <MoreVertical className="w-4 h-4" aria-hidden="true" />
                    </span>
                    <span>arriba a la derecha</span>
                  </p>
                  <p className="text-sm text-slate-600">En la esquina superior de Chrome.</p>
                </div>
              </li>
              <li className="flex items-start gap-3.5 rounded-2xl bg-slate-50 border border-slate-200/80 p-3.5">
                <span className="w-8 h-8 rounded-full bg-teal-700 text-white font-bold text-base flex items-center justify-center shrink-0">
                  2
                </span>
                <div className="space-y-1">
                  <p className="text-[16px] font-semibold text-slate-900">
                    Toca «Añadir a pantalla de inicio»
                  </p>
                  <p className="text-sm text-slate-600">
                    O «Instalar aplicación» y confirma pulsando Instalar.
                  </p>
                </div>
              </li>
            </ol>
          ) : (
            <ol className="space-y-3.5 text-left">
              <li className="flex items-start gap-3.5 rounded-2xl bg-slate-50 border border-slate-200/80 p-3.5">
                <span className="w-8 h-8 rounded-full bg-teal-700 text-white font-bold text-base flex items-center justify-center shrink-0">
                  1
                </span>
                <div className="space-y-1">
                  <p className="text-[16px] font-semibold text-slate-900 flex items-center gap-1.5 flex-wrap">
                    <span>Pulsa Compartir</span>
                    <span className="inline-flex items-center justify-center rounded-lg bg-white border border-slate-300 px-2 py-0.5 text-teal-800">
                      <Share className="w-4 h-4" aria-hidden="true" />
                    </span>
                  </p>
                  <p className="text-sm text-slate-600">
                    Es el icono del cuadrado con flecha abajo en Safari.
                  </p>
                </div>
              </li>
              <li className="flex items-start gap-3.5 rounded-2xl bg-slate-50 border border-slate-200/80 p-3.5">
                <span className="w-8 h-8 rounded-full bg-teal-700 text-white font-bold text-base flex items-center justify-center shrink-0">
                  2
                </span>
                <div className="space-y-1">
                  <p className="text-[16px] font-semibold text-slate-900 leading-snug">
                    Toca «Añadir a pantalla de inicio»{" "}
                    <span className="inline-flex align-middle items-center justify-center rounded-md bg-white border border-slate-300 px-1.5 py-0.5 text-teal-800 ml-0.5">
                      <PlusSquare className="w-3.5 h-3.5" aria-hidden="true" />
                    </span>
                  </p>
                  <p className="text-sm text-slate-600">
                    Después pulsa «Añadir» arriba a la derecha.
                  </p>
                </div>
              </li>
            </ol>
          )}

          <button
            type="button"
            onClick={() => installDialogRef.current?.close()}
            className="w-full min-h-[52px] rounded-2xl bg-teal-700 hover:bg-teal-800 text-white font-semibold text-[16px] px-4 py-3 cursor-pointer focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
          >
            Entendido
          </button>
        </div>
      </dialog>

      {/* ================================================================== */}
      {/* DIALOG NATIVO 2: AYUDA / NO ENCUENTRO MI FICHA (RECEPCIÓN)        */}
      {/* ================================================================== */}
      <dialog
        ref={helpDialogRef}
        aria-labelledby={helpTitleId}
        className="m-auto w-[92vw] max-w-[400px] rounded-[28px] border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-slate-900/55 backdrop:backdrop-blur-xs"
      >
        <div className="p-6 space-y-5">
          <div className="flex items-start justify-between gap-3">
            <h2
              id={helpTitleId}
              className="pilates-heading text-[20px] font-bold text-slate-900 leading-snug"
            >
              Consulta en recepción de ezg pilates
            </h2>
            <button
              type="button"
              onClick={() => helpDialogRef.current?.close()}
              aria-label="Cerrar ventana de ayuda"
              className="min-w-[44px] min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 flex items-center justify-center shrink-0 cursor-pointer focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>

          <div className="space-y-3 text-[16px] text-slate-700 leading-relaxed">
            <p>
              Si no aparece tu ficha, has cambiado de móvil o acabas de darte de alta, acércate a
              recepción de <strong>ezg pilates</strong>.
            </p>
            <p>
              En 10 segundos comprobamos tus datos y te enviamos por WhatsApp tu enlace directo para
              abrir tu Pase QR sin escribir nada.
            </p>
          </div>

          <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 space-y-1.5 text-sm text-slate-700">
            <p className="font-semibold text-slate-900 flex items-center gap-2">
              <MapPin className="w-4 h-4 text-teal-700 shrink-0" aria-hidden="true" />
              <span>Centros ezg pilates · Deporsalud</span>
            </p>
            <p>Paseo Castilla, 26 · Alcorcón</p>
            <p>Plaza El Tejar, 13 · Alcorcón</p>
          </div>

          <button
            type="button"
            onClick={() => helpDialogRef.current?.close()}
            className="w-full min-h-[52px] rounded-2xl bg-teal-700 hover:bg-teal-800 text-white font-semibold text-[16px] px-4 py-3 cursor-pointer focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
          >
            Entendido
          </button>
        </div>
      </dialog>

      {/* ================================================================== */}
      {/* DIALOG NATIVO 3: CONFIRMACIÓN CAMBIAR DE ALUMNO                   */}
      {/* ================================================================== */}
      <dialog
        ref={switchDialogRef}
        aria-labelledby={switchTitleId}
        className="m-auto w-[92vw] max-w-[380px] rounded-[28px] border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-slate-900/55 backdrop:backdrop-blur-xs"
      >
        <div className="p-6 space-y-5">
          <div className="space-y-2">
            <h2
              id={switchTitleId}
              className="pilates-heading text-[20px] font-bold text-slate-900 leading-snug"
            >
              ¿Cambiar de alumno en este móvil?
            </h2>
            <p className="text-[15px] text-slate-600 leading-relaxed">
              Se cerrará el pase de <strong>{pass?.nombre}</strong> en este teléfono para entrar con
              otro alumno.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              autoFocus
              onClick={() => switchDialogRef.current?.close()}
              className="min-h-[52px] rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-900 font-semibold text-[16px] px-4 py-3 cursor-pointer focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => {
                switchDialogRef.current?.close();
                clearPassSession();
              }}
              className="min-h-[52px] rounded-2xl bg-teal-700 hover:bg-teal-800 text-white font-semibold text-[16px] px-4 py-3 cursor-pointer focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
            >
              Cambiar
            </button>
          </div>
        </div>
      </dialog>
    </div>
  );
}
