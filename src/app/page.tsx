"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { QRCodeCanvas } from "qrcode.react";
import { Calendar, User, QrCode, CreditCard, ShieldCheck, MapPin, Sparkles, LogOut, BookmarkCheck, Ticket, Flame, AlertTriangle, Clock, ArrowRight } from "lucide-react";
import Link from "next/link";
import { useStudent } from "@/context/StudentContext";
import StudentBottomNav from "@/components/StudentBottomNav";
import TeacherPortalView from "@/components/TeacherPortalView";
import { isPromoSeptiembreBono, calculateBonoExpirationDate } from "@/lib/matriculaService";
import { getEndOfDayMadrid, calculateBonoDaysRemainingMadrid, isBonoExpiringSoonMadrid, getBonoStatusBadgeMadrid } from "@/lib/timezones";

export default function AppHome() {
  const router = useRouter();
  const { userRole, currentStudent, currentTeacher, isLoading, isAuthenticated, logout } = useStudent();

  useEffect(() => {
    if (typeof window !== "undefined") {
      const hasStudentSession = !!localStorage.getItem("df_student_session_id");
      const hasTeacherSession = !!localStorage.getItem("df_teacher_session_id");
      if (!isLoading && !isAuthenticated && !hasStudentSession && !hasTeacherSession) {
        router.push("/login");
      }
    }
  }, [isLoading, isAuthenticated, router]);

  // If logged in as Teacher, render the Teacher Portal
  if (userRole === "profesor" && isAuthenticated) {
    return <TeacherPortalView initialTab="mis_clases" />;
  }

  // Mientras carga la sesión inicial, nunca mostrar un QR genérico ni de demostración
  if (isLoading && !currentStudent) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen bg-[var(--color-bg)] p-6 text-center space-y-4 pb-28">
        <div className="w-12 h-12 border-4 border-[var(--color-primary)] border-t-transparent rounded-full animate-spin" />
        <p className="text-xs text-[var(--color-text-secondary)] font-medium">
          Verificando tu carnet digital personal...
        </p>
        <StudentBottomNav />
      </div>
    );
  }

  const personalQrValue = currentStudent?.nfc_token
    ? `DF-STUDENT-${currentStudent.nfc_token}`
    : currentStudent?.id
    ? `DF-${currentStudent.id}`
    : "";

  const personalDisplayId = currentStudent?.nfc_token
    ? String(currentStudent.nfc_token)
    : currentStudent?.id
    ? currentStudent.id.slice(0, 8).toUpperCase()
    : "";

  // Guard estricto: ningún alumno no autenticado o sin ficha válida puede ver jamás un QR
  if (!isAuthenticated || !currentStudent || !currentStudent.id || !personalQrValue) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen bg-[var(--color-bg)] p-6 text-center space-y-6 pb-28">
        <div className="w-20 h-20 rounded-3xl bg-[var(--color-primary)]/10 border border-[var(--color-primary)]/30 flex items-center justify-center text-[var(--color-primary)] shadow-2xl shadow-[var(--color-primary)]/20 animate-pulse">
          <QrCode size={38} />
        </div>
        <div className="space-y-2 max-w-xs">
          <h2 className="text-2xl font-bold text-white font-[family-name:var(--font-heading)]">Pase Digital de Alumno</h2>
          <p className="text-xs text-[var(--color-text-secondary)] leading-relaxed">
            Inicia sesión con el correo electrónico de tu matrícula para consultar tu carnet digital personal, saldo de bonos y horarios de clase.
          </p>
        </div>
        <Link
          href="/login"
          className="px-8 py-3.5 rounded-2xl bg-gradient-to-r from-[var(--color-secondary)] to-[var(--color-primary)] text-white font-bold text-sm shadow-xl shadow-[var(--color-primary)]/25 active:scale-95 transition-all cursor-pointer"
        >
          Iniciar Sesión
        </Link>
        <StudentBottomNav />
      </div>
    );
  }

  // Otherwise, render the Student Portal
  const plan = (currentStudent?.plan_activo || "").toLowerCase();
  const isRegularStudent =
    Boolean(currentStudent?.es_regular) ||
    plan.includes("regular") ||
    plan.includes("mensual") ||
    plan.includes("cuota");
  const isSinPlan = !isRegularStudent && (plan.includes("sin plan") || plan.includes("pendiente") || !currentStudent?.plan_activo);
  const hasRemainingClasses = typeof currentStudent?.clases_restantes === "number" && currentStudent.clases_restantes > 0;
  const isBono = !isRegularStudent && (plan.includes("bono") || plan.includes("suelta") || plan.includes("promo") || hasRemainingClasses);
  const hasHybridActiveBono = isRegularStudent && hasRemainingClasses;
  const displayPlanTitle = isRegularStudent
    ? (plan.includes("regular") || plan.includes("mensual") ? currentStudent.plan_activo : "Clases Regulares")
    : (currentStudent?.plan_activo || "Sin Plan Activo");

  // Cálculo oficial de caducidad del bono unificado con Mis Clases y Recepción (+1 mes exacto desde fecha de compra / creado_en)
  const classesCount = currentStudent?.clases_restantes ?? 0;

  // Cálculo canónico a partir del perfil real del alumno (sin depender de valores de localStorage ni fallbacks de 30d)
  let expirationDate: Date | null = null;
  if ((isBono || hasHybridActiveBono) && hasRemainingClasses) {
    const rawExp = calculateBonoExpirationDate(currentStudent);
    if (rawExp) {
      expirationDate = getEndOfDayMadrid(rawExp);
      // Sanar y sincronizar localStorage para purgar cualquier residuo o fallback corrupto
      if (typeof window !== "undefined" && currentStudent?.id) {
        const expISO = expirationDate.toISOString();
        const stored = localStorage.getItem(`df_bono_caducidad_${currentStudent.id}`);
        if (stored !== expISO) {
          localStorage.setItem(`df_bono_caducidad_${currentStudent.id}`, expISO);
        }
      }
    }
  }

  const bonoBadge = expirationDate ? getBonoStatusBadgeMadrid(expirationDate) : null;
  const daysLeft = bonoBadge ? bonoBadge.daysRemaining : null;
  const isExpiringSoon = bonoBadge ? (bonoBadge.isExpiringSoon && hasRemainingClasses) : false;
  const isExpired = bonoBadge ? (bonoBadge.isExpired && hasRemainingClasses) : false;
  const formattedExpiration = bonoBadge ? bonoBadge.formattedExpiration : null;

  return (
    <div className="flex flex-col flex-1 w-full bg-[var(--color-bg)] overflow-x-hidden">
      {/* Scrollable Content Container */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden pb-36">
        {/* Header Profile */}
        <header className="p-6 pt-6 flex justify-between items-center bg-[var(--color-bg-card)] border-b border-[var(--color-border)]">
          <div>
            <p className="text-[11px] text-[var(--color-text-secondary)] font-semibold uppercase tracking-wider">Bienvenida/o de nuevo</p>
            <h1 className="text-2xl font-[family-name:var(--font-heading)] text-[var(--color-text-title)] tracking-wide">
              {currentStudent?.nombre_completo || "Alumno Dance Factory"}
            </h1>
          </div>
          <div className="flex items-center gap-3">
            <button
              onClick={logout}
              title="Cerrar Sesión"
              className="p-2.5 rounded-xl bg-[var(--color-bg)] border border-[var(--color-border)] text-[var(--color-text-secondary)] hover:text-white hover:border-[var(--color-danger)] transition-all flex items-center justify-center cursor-pointer"
            >
              <LogOut size={18} />
            </button>
            <div className="w-11 h-11 rounded-full bg-gradient-to-br from-[var(--color-secondary)] to-[var(--color-primary)] flex items-center justify-center text-white overflow-hidden shadow-lg shadow-[var(--color-primary)]/20 font-semibold text-sm shrink-0">
              {currentStudent?.nombre_completo ? (
                currentStudent.nombre_completo.split(" ").slice(0, 2).map((n) => n[0]).join("")
              ) : (
                <User size={20} />
              )}
            </div>
          </div>
        </header>

        {/* Main Content */}
        <main className="p-6 space-y-6">

          {/* ALERTA URGENTE: Bono próximo a caducar (≤ 7 días) con clases pendientes */}
          {isExpiringSoon && (
            <div className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-amber-500/20 via-amber-500/10 to-transparent border-2 border-amber-500/60 p-4 shadow-xl shadow-amber-500/10 animate-in fade-in slide-in-from-top-2 duration-300">
              <div className="flex items-start gap-3.5">
                <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center shrink-0 text-amber-400 shadow-inner">
                  <AlertTriangle size={20} className="animate-pulse" />
                </div>
                <div className="flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-black tracking-wider uppercase px-2 py-0.5 rounded-full bg-amber-500 text-slate-950">
                      {daysLeft === 0 ? "¡CADUCA HOY!" : `¡CADUCA EN ${daysLeft} ${daysLeft === 1 ? "DÍA" : "DÍAS"}!`}
                    </span>
                  </div>
                  <h3 className="text-sm font-bold text-white mt-1">
                    Te quedan {classesCount} {classesCount === 1 ? "clase pendiente" : "clases pendientes"}
                  </h3>
                  <p className="text-xs text-amber-200/90 mt-1 leading-relaxed">
                    Tu bono caduca el <strong>{formattedExpiration}</strong>. ¡No pierdas tus clases y reserva tu plaza en Studio 2 antes de la fecha límite!
                  </p>
                  <Link
                    href="/clases?tab=openclass"
                    className="inline-flex items-center gap-1.5 mt-3 px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold transition-all shadow-md shadow-amber-500/25 active:scale-95 cursor-pointer"
                  >
                    <span>Reservar Open Class Ahora</span>
                    <ArrowRight size={14} />
                  </Link>
                </div>
              </div>
            </div>
          )}

          {/* ALERTA: Bono ya caducado con clases pendientes */}
          {isExpired && (
            <div className="rounded-2xl bg-red-500/10 border border-red-500/30 p-4 shadow-lg animate-in fade-in duration-300">
              <div className="flex items-start gap-3.5">
                <div className="w-10 h-10 rounded-xl bg-red-500/20 border border-red-500/40 flex items-center justify-center shrink-0 text-red-400">
                  <Clock size={20} />
                </div>
                <div className="flex-1">
                  <h3 className="text-sm font-bold text-white">Tu bono de clases ha caducado</h3>
                  <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                    La validez de tu bono finalizó el {formattedExpiration}. Puedes adquirir un nuevo bono para continuar disfrutando de las clases.
                  </p>
                  <Link
                    href="/clases?tab=bonos"
                    className="inline-flex items-center gap-1.5 mt-2.5 px-3 py-1.5 rounded-xl bg-[var(--color-primary)] hover:bg-[var(--color-primary-hover)] text-white text-xs font-bold transition-all shadow-md active:scale-95"
                  >
                    <span>Renovar Bono</span>
                    <ArrowRight size={14} />
                  </Link>
                </div>
              </div>
            </div>
          )}
          
          {/* Tarjeta de Estado del Alumno (Bono Activo & Clases Restantes) */}
          <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-[var(--color-bg-card)] via-[#11192e] to-[var(--color-bg-hover)] border border-[var(--color-primary)]/40 p-5 shadow-xl">
            <div className="absolute -top-10 -right-10 w-36 h-36 bg-[var(--color-primary)]/20 rounded-full blur-2xl pointer-events-none"></div>

            <div className="flex justify-between items-start mb-3">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-widest text-[var(--color-secondary)] bg-[var(--color-secondary)]/10 px-2.5 py-1 rounded-full border border-[var(--color-secondary)]/20">
                  ESTADO DE MATRÍCULA
                </span>
                <h2 className="text-xl font-bold font-[family-name:var(--font-heading)] text-white mt-1">
                  {displayPlanTitle}
                </h2>
              </div>
              <span className={"text-xs font-semibold px-2.5 py-1 rounded-full border " + (
                isSinPlan 
                  ? "bg-amber-500/10 text-amber-400 border-amber-500/20"
                  : "bg-emerald-500/10 text-emerald-400 border-emerald-500/20"
              )}>
                {currentStudent?.estado || "Activo"}
              </span>
            </div>

            {/* Contador de Clases o Tarifa Mensual */}
            <div className="flex items-center justify-between mt-4 pt-3 border-t border-[var(--color-border)]">
              <div>
                <p className="text-xs text-[var(--color-text-secondary)]">Disponibilidad Actual</p>
                <div className="flex flex-col gap-1 mt-0.5">
                  {isBono ? (
                    <div className="flex items-baseline gap-1">
                      <span className="text-3xl font-extrabold font-mono text-[var(--color-primary-hover)]">
                        {currentStudent?.clases_restantes ?? 0}
                      </span>
                      <span className="text-sm text-slate-300 font-medium">clases restantes</span>
                    </div>
                  ) : (
                    <>
                      <span className="text-base font-bold text-white">
                        Cuota Mensual Regular
                      </span>
                      {hasHybridActiveBono && (
                        <span className="text-xs font-semibold text-emerald-300">
                          + {currentStudent?.clases_restantes} {currentStudent?.clases_restantes === 1 ? "clase" : "clases"} disponibles en Bono Open Class
                        </span>
                      )}
                    </>
                  )}
                </div>
              </div>

              {(isBono || hasHybridActiveBono) && (
                <Link
                  href="/clases?tab=bonos"
                  className="px-3.5 py-2 rounded-xl bg-[var(--color-primary)] hover:bg-[var(--color-primary-hover)] text-white text-xs font-bold transition-all shadow-md shadow-[var(--color-primary)]/20 active:scale-95 cursor-pointer"
                >
                  Recargar
                </Link>
              )}
            </div>

            {/* Validez y Caducidad del Bono */}
            {(isBono || hasHybridActiveBono) && formattedExpiration && (
              <div className="flex items-center justify-between text-xs pt-3 mt-3 border-t border-white/10">
                <span className="text-[var(--color-text-secondary)] flex items-center gap-1.5">
                  <Clock size={13} className={isExpiringSoon ? "text-amber-400" : isExpired ? "text-red-400" : "text-slate-400"} />
                  Validez del bono:
                </span>
                <span className={`font-semibold ${isExpiringSoon ? "text-amber-400" : isExpired ? "text-red-400" : "text-slate-300"}`}>
                  {isExpired
                    ? `Caducado (${formattedExpiration})`
                    : daysLeft === 0
                    ? `Caduca HOY (${formattedExpiration})`
                    : daysLeft === 1
                    ? `Caduca MAÑANA (${formattedExpiration})`
                    : `Hasta ${formattedExpiration}${daysLeft !== null && daysLeft > 0 ? ` (en ${daysLeft}d)` : ""}`}
                </span>
              </div>
            )}
          </div>

          {/* QR Carnet Digital para Acceso */}
          <div className="bg-[var(--color-bg-card)] border border-[var(--color-border)] rounded-3xl p-6 shadow-2xl text-center space-y-4">
            <div className="flex items-center justify-center gap-2 text-[var(--color-text-secondary)] text-xs font-semibold uppercase tracking-wider">
              <QrCode size={16} className="text-[var(--color-primary)]" />
              <span>Pase Digital de Acceso a Salas</span>
            </div>

            {/* QR Container (Blindado contra modo oscuro forzado e inversión de Android/Samsung) */}
            <div 
              className="p-4 bg-white rounded-2xl inline-block shadow-xl shadow-black/40 border-4 border-[var(--color-primary)]/30 qr-container"
              style={{
                forcedColorAdjust: "none",
                WebkitPrintColorAdjust: "exact",
                colorScheme: "light",
                backgroundColor: "#ffffff",
                isolation: "isolate",
                filter: "none"
              }}
            >
              <QRCodeCanvas
                value={personalQrValue}
                size={180}
                level="H"
                bgColor="#ffffff"
                fgColor="#000000"
                includeMargin={false}
                style={{
                  display: "block",
                  borderRadius: "8px",
                  forcedColorAdjust: "none",
                  filter: "none"
                }}
              />
            </div>

            <div className="space-y-2 pt-1">
              <p className="text-lg font-extrabold text-white font-[family-name:var(--font-heading)] tracking-wide">
                {currentStudent.nombre_completo}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <span className="text-sm font-mono font-black text-white tracking-widest px-3 py-1 rounded-full bg-white/10 border border-white/20">
                  ID: {personalDisplayId}
                </span>
                <span className={`text-xs font-bold px-3 py-1 rounded-full border ${
                  isSinPlan
                    ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
                    : "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                }`}>
                  {currentStudent.plan_activo || "Sin Plan Activo"}
                </span>
              </div>
              {isSinPlan && (
                <div className="mt-2 p-3 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-left">
                  <p className="text-[11px] text-amber-200 leading-relaxed">
                    <strong>⚠️ Cuenta sin cuota vinculada:</strong> Si ya estás matriculada/o con otro correo (por ejemplo, el de tu madre o padre), muéstrale este código a recepción para vincularlo a tu ficha en 1 clic.
                  </p>
                </div>
              )}
              <p className="text-xs text-[var(--color-text-secondary)]">
                Acerca este código al lector de recepción o tableta de sala para registrar tu asistencia.
              </p>
            </div>
          </div>

          {/* Accesos Directos */}
          <div className="grid grid-cols-2 gap-3">
            <Link
              href="/clases?tab=openclass"
              className="p-4 rounded-2xl bg-[var(--color-bg-card)] border border-[var(--color-border)] hover:border-[var(--color-primary)] transition-all space-y-2 group shadow-md"
            >
              <div className="w-10 h-10 rounded-xl bg-[var(--color-primary)]/15 text-[var(--color-primary-hover)] flex items-center justify-center group-hover:scale-110 transition-transform">
                <Flame size={20} />
              </div>
              <div>
                <h4 className="text-sm font-bold text-white">Open Classes</h4>
                <p className="text-[11px] text-[var(--color-text-secondary)]">Reserva sesiones sueltas</p>
              </div>
            </Link>

            <Link
              href="/clases?tab=bonos"
              className="p-4 rounded-2xl bg-[var(--color-bg-card)] border border-[var(--color-border)] hover:border-[var(--color-secondary)] transition-all space-y-2 group shadow-md"
            >
              <div className="w-10 h-10 rounded-xl bg-[var(--color-secondary)]/15 text-[var(--color-secondary)] flex items-center justify-center group-hover:scale-110 transition-transform">
                <Ticket size={20} />
              </div>
              <div>
                <h4 className="text-sm font-bold text-white">Comprar Bonos</h4>
                <p className="text-[11px] text-[var(--color-text-secondary)]">Bonos 4, 8, 10 o Ilimitado</p>
              </div>
            </Link>
          </div>

        </main>
      </div>

      {/* Fixed Bottom Navigation */}
      <StudentBottomNav />
    </div>
  );
}
