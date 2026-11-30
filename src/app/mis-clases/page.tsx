"use client";

import { useState, useEffect, useRef } from "react";
import { 
  QrCode, 
  Calendar, 
  User, 
  Clock, 
  MapPin, 
  CheckCircle, 
  Info, 
  BookmarkCheck, 
  ArrowRight, 
  Sparkles, 
  Trash2, 
  AlertTriangle,
  Flame,
  CheckCircle2,
  CalendarDays,
  Lock,
  ShieldAlert
} from "lucide-react";
import Link from "next/link";
import { supabase } from "@/lib/supabase/client";
import { useRouter } from "next/navigation";
import { getTeacherForClassDate, isOpenClassCuadrante } from "@/lib/classScheduleUtils";
import { useStudent } from "@/context/StudentContext";
import AppModal, { ModalState } from "@/components/AppModal";
import { logActivity } from "@/lib/activityLogger";
import StudentBottomNav from "@/components/StudentBottomNav";
import TeacherPortalView from "@/components/TeacherPortalView";
import { 
  getReservasAlumno, 
  cancelarReservaOpenClass, 
  OpenClassReserva, 
  formatSedeName,
  normalizeClaseId,
  syncReservasFromSupabase,
  isReservaCancelable,
  deleteAlumnosClasesBySessionDate
} from "@/lib/openClassService";
import { publishSyncEvent } from "@/lib/syncEventBus";
import { 
  getEndOfDayMadrid, 
  calculateBonoDaysRemainingMadrid, 
  isBonoExpiringSoonMadrid, 
  getBonoStatusBadgeMadrid 
} from "@/lib/timezones";
import { calculateBonoExpirationDate } from "@/lib/matriculaService";

export default function MisClasesPage() {
  const { userRole } = useStudent();
  if (userRole === "profesor") {
    return <TeacherPortalView initialTab="mis_clases" />;
  }
  return <MisClasesStudentContent />;
}

function MisClasesStudentContent() {
  const router = useRouter();
  const { userRole, currentStudent, isLoading: isAuthLoading, isAuthenticated, refetchStudents } = useStudent();

  const [myRegularClasses, setMyRegularClasses] = useState<any[]>([]);
  const [openClassBookings, setOpenClassBookings] = useState<OpenClassReserva[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [modal, setModal] = useState<ModalState>({ isOpen: false, message: "" });
  const cancelMutexRef = useRef(false);

  useEffect(() => {
    if (!isAuthLoading && !isAuthenticated) {
      router.push("/login");
    }
  }, [isAuthLoading, isAuthenticated, router]);

  const loadAllBookings = async () => {
    if (!currentStudent?.id) return;
    setIsLoading(true);

    // 1. Fetch regular classes assigned in Supabase (excluding Open Class and Formaciones)
    const { data: assigned } = await supabase
      .from("alumnos_clases")
      .select("clase_id, clases_cuadrante (*)")
      .eq("alumno_id", currentStudent.id);

    if (assigned && assigned.length > 0) {
      const regularList = assigned
        .map((a: any) => a.clases_cuadrante)
        .filter(Boolean)
        .filter((c: any) => !isOpenClassCuadrante(c));
      setMyRegularClasses(regularList);
    } else {
      setMyRegularClasses([]);
    }

    // 2. Fetch Open Class calendar bookings
    await syncReservasFromSupabase();
    const bookings = getReservasAlumno(currentStudent.id);
    setOpenClassBookings(bookings);

    setIsLoading(false);
  };

  useEffect(() => {
    loadAllBookings();

    const handleUpdate = () => {
      if (currentStudent?.id) {
        setOpenClassBookings(getReservasAlumno(currentStudent.id));
      }
    };
    window.addEventListener("df_reservas_updated", handleUpdate);
    return () => window.removeEventListener("df_reservas_updated", handleUpdate);
  }, [currentStudent?.id]);

  const handleCancelarReservaOpenClass = (reserva: OpenClassReserva) => {
    const status = isReservaCancelable(reserva);
    if (!status.cancelable) {
      setModal({
        isOpen: true,
        title: "Cancelación No Permitida",
        message: status.motivo || "No es posible cancelar reservas con menos de 5 horas de antelación. Esta clase queda computada en tu bono.",
        type: "warning",
        confirmText: "Entendido"
      });
      return;
    }

    const isCortesiaSlot = Boolean(reserva.es_cortesia);
    setModal({
      isOpen: true,
      title: "¿Cancelar Reserva?",
      message: isCortesiaSlot
        ? `¿Estás seguro de que deseas cancelar tu reserva gratuita/recuperación para la sesión de "${reserva.nombre_clase}" del ${reserva.fecha_formateada}?\n\nSe liberará tu plaza en el aforo de la clase.`
        : `¿Estás seguro de que deseas cancelar tu reserva para la sesión de "${reserva.nombre_clase}" del ${reserva.fecha_formateada}?\n\nAl cancelar con al menos 5 horas de antelación, se reembolsará automáticamente 1 clase a tu saldo de bono.`,
      type: "warning",
      showCancel: true,
      confirmText: "Sí, Cancelar Reserva",
      onConfirm: () => executeCancelarReservaOpenClass(reserva)
    });
  };

  const executeCancelarReservaOpenClass = async (reserva: OpenClassReserva) => {
    if (!currentStudent?.id) return;
    if (cancelMutexRef.current) return;
    cancelMutexRef.current = true;

    try {
      // Strict 5-hour validation
      const status = isReservaCancelable(reserva);
      if (!status.cancelable) {
        setModal({
          isOpen: true,
          title: "Cancelación No Permitida",
          message: status.motivo || "No es posible cancelar reservas con menos de 5 horas de antelación.",
          type: "warning",
          confirmText: "Entendido"
        });
        return;
      }

      // 1. Delete specific session enrollment from alumnos_clases in Supabase FIRST and verify count > 0
      let deletedInDb = false;
      let wasCortesiaDb = Boolean(reserva.es_cortesia);
      if (reserva.clase_id && currentStudent.id && reserva.fecha_iso) {
        const delResult = await deleteAlumnosClasesBySessionDate(
          currentStudent.id,
          reserva.clase_id,
          reserva.fecha_iso
        );
        deletedInDb = Boolean(delResult.success && delResult.count > 0);
        if (delResult.wasCortesia) wasCortesiaDb = true;
      }

      // 2. Mark cancelled in local cache
      cancelarReservaOpenClass(reserva.id);

      if (!deletedInDb) {
        await loadAllBookings();
        return;
      }

      // 3. Refund 1 class to student's bono ONLY if Supabase confirmed row deletion (count > 0) AND it was NOT a 0€ courtesy slot
      const hasUnlimited = currentStudent.plan_activo?.toLowerCase().includes("ilimitad");
      if (!hasUnlimited && !wasCortesiaDb) {
        const { data: freshDbStudent } = await supabase
          .from("alumnos")
          .select("clases_restantes")
          .eq("id", currentStudent.id)
          .single();

        const actualDbBalance = typeof freshDbStudent?.clases_restantes === "number"
          ? freshDbStudent.clases_restantes
          : (typeof currentStudent.clases_restantes === "number" ? currentStudent.clases_restantes : 0);

        const updatedBalance = actualDbBalance + 1;
        await supabase.from("alumnos").update({ clases_restantes: updatedBalance }).eq("id", currentStudent.id);
        if (refetchStudents) await refetchStudents();
      }

      publishSyncEvent("df_reservas_updated");

      // Audit Log
      logActivity({
        origen: "alumno",
        tipo_evento: "reserva_bono",
        descripcion: wasCortesiaDb
          ? `Cancelación de reserva gratuita/recuperación de Open Class para el ${reserva.fecha_formateada}: "${reserva.nombre_clase}" (Plaza liberada)`
          : `Cancelación de reserva de Open Class para el ${reserva.fecha_formateada}: "${reserva.nombre_clase}" (Se reembolsa 1 clase al bono)`,
        usuario_afectado: currentStudent.nombre_completo,
        sede: formatSedeName(reserva.sede)
      });

      setModal({
        isOpen: true,
        title: "✓ Reserva Cancelada",
        message: wasCortesiaDb
          ? `Has cancelado tu reserva para la sesión de "${reserva.nombre_clase}" del ${reserva.fecha_formateada}.\n\nSe ha liberado tu plaza en el aforo.`
          : `Has cancelado tu reserva para la sesión de "${reserva.nombre_clase}" del ${reserva.fecha_formateada}.\n\nSe ha devuelto 1 clase a tu saldo de bono.`,
        type: "success",
        confirmText: "Entendido"
      });

      await loadAllBookings();
    } finally {
      cancelMutexRef.current = false;
    }
  };

  const totalClassesCount = myRegularClasses.length + openClassBookings.length;

  // Cálculo oficial de expiración de bono con corte 23:59:59 Madrid
  const hasRemainingBonoClasses = typeof currentStudent?.clases_restantes === "number" && currentStudent.clases_restantes > 0;
  let bonoExpirationDate: Date | null = null;
  if (hasRemainingBonoClasses) {
    const rawExp = calculateBonoExpirationDate(currentStudent);
    if (rawExp) {
      bonoExpirationDate = getEndOfDayMadrid(rawExp);
    }
  }
  const bonoBadge = bonoExpirationDate ? getBonoStatusBadgeMadrid(bonoExpirationDate) : null;

  if (isAuthLoading) return null;
  if (!isAuthenticated) return null;

  return (
    <div className="flex flex-col flex-1 w-full bg-[var(--color-bg)] overflow-x-hidden">
      {/* Scrollable Content Container */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden pb-36">
        {/* Header */}
        <header className="p-6 pt-6 flex justify-between items-center bg-[var(--color-bg-card)] border-b border-[var(--color-border)] sticky top-0 z-40">
          <div>
            <p className="text-[10px] text-[var(--color-secondary)] font-bold uppercase tracking-wider">Tus Clases & Reservas</p>
            <h1 className="text-2xl font-[family-name:var(--font-heading)] text-[var(--color-text-title)] tracking-wide">
              Mis Clases
            </h1>
          </div>
          <div className="w-9 h-9 rounded-xl bg-[var(--color-primary)]/15 border border-[var(--color-primary)]/30 text-[var(--color-primary)] flex items-center justify-center font-bold text-xs">
            <BookmarkCheck size={20} />
          </div>
        </header>

        {/* Main Content */}
        <main className="p-6 space-y-6">
          
          {isLoading ? (
            <div className="p-12 text-center text-xs text-[var(--color-text-secondary)]">
              Cargando tus clases inscritas...
            </div>
          ) : totalClassesCount === 0 ? (
            /* Estado Vacío */
            <div className="bg-[var(--color-bg-card)] border border-[var(--color-border)] rounded-3xl p-8 text-center space-y-5 shadow-xl my-4">
              <div className="w-16 h-16 rounded-2xl bg-[var(--color-primary)]/15 border border-[var(--color-primary)]/30 text-[var(--color-secondary)] mx-auto flex items-center justify-center shadow-lg">
                <Sparkles size={32} />
              </div>

              <div className="space-y-1">
                <h3 className="text-xl font-[family-name:var(--font-heading)] text-white tracking-wide">
                  Aún no tienes clases reservadas
                </h3>
                <p className="text-xs text-[var(--color-text-secondary)] leading-relaxed max-w-xs mx-auto">
                  Explora las sesiones de <strong>Open Class en el calendario</strong> o consulta tus cursos regulares para apuntarte.
                </p>
                {hasRemainingBonoClasses && bonoBadge && (
                  <div className="mt-2 p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/25 text-[11px] text-amber-300 font-medium">
                    🎟️ Tienes <strong>{currentStudent?.clases_restantes} clases en tu bono</strong> ({bonoBadge.statusLabel})
                  </div>
                )}
              </div>

              <div className="pt-2 flex flex-col gap-2.5">
                <Link
                  href="/clases?tab=openclass"
                  className="w-full py-3.5 px-4 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs transition-all shadow-lg shadow-amber-500/20 flex items-center justify-center gap-2"
                >
                  <Flame size={16} />
                  <span>Ver Calendario de Open Class</span>
                  <ArrowRight size={14} />
                </Link>

                <Link
                  href="/clases?tab=regulares"
                  className="w-full py-3 px-4 rounded-xl bg-[var(--color-bg)] hover:bg-[var(--color-bg-card)] border border-[var(--color-border)] text-white text-xs font-bold transition-all flex items-center justify-center gap-1.5"
                >
                  <span>Explorar Clases Regulares</span>
                </Link>
              </div>
            </div>
          ) : (
            <>
              {/* SECCIÓN 1: RESERVAS DE OPEN CLASS POR CALENDARIO */}
              {openClassBookings.length > 0 && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between border-b border-amber-500/20 pb-2">
                    <h2 className="text-xs font-extrabold text-amber-300 uppercase tracking-wider flex items-center gap-1.5">
                      <Flame size={14} className="text-amber-400" />
                      <span>Sesiones de Open Class en Calendario ({openClassBookings.length})</span>
                    </h2>
                    <div className="flex items-center gap-2">
                      {bonoBadge && (
                        <span className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full border ${
                          bonoBadge.isExpired
                            ? "bg-rose-500/15 text-rose-300 border-rose-500/30"
                            : bonoBadge.isExpiringSoon
                            ? "bg-amber-500/20 text-amber-300 border-amber-500/40"
                            : "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                        }`}>
                          {bonoBadge.statusLabel}
                        </span>
                      )}
                      <span className="text-[10px] text-amber-400 font-mono font-bold">
                        Saldo: {currentStudent?.clases_restantes || 0} clases
                      </span>
                    </div>
                  </div>

                  {bonoBadge?.isExpiringSoon && (
                    <div className="p-3 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center gap-2.5 text-xs text-amber-200 mb-1">
                      <AlertTriangle size={16} className="text-amber-400 shrink-0 animate-pulse" />
                      <p className="leading-relaxed text-[11px]">
                        <strong>¡Aviso de Expiración!</strong> Tu bono caduca {bonoBadge.daysRemaining === 0 ? "HOY" : `en ${bonoBadge.daysRemaining} días`} (a las 23:59:59 hora peninsular). ¡Aprovecha tus {currentStudent?.clases_restantes} clases pendientes!
                      </p>
                    </div>
                  )}

                  <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/25 flex items-start gap-2.5 text-xs text-amber-200/90 mb-1">
                    <ShieldAlert size={16} className="text-amber-400 shrink-0 mt-0.5" />
                    <p className="leading-relaxed text-[11px]">
                      <strong>Política de Cancelación Oficial:</strong> Las reservas solo pueden cancelarse con <strong>al menos 5 horas de antelación</strong> para recuperar la clase. Si faltan menos de 5 horas, la plaza queda bloqueada y la clase se computa de tu bono.
                    </p>
                  </div>

                  <div className="space-y-3">
                    {openClassBookings.map((reserva) => {
                      const { cancelable, horasRestantes } = isReservaCancelable(reserva);
                      const isPast = horasRestantes <= 0;

                      return (
                        <div 
                          key={reserva.id}
                          className="rounded-3xl border border-amber-500/40 bg-gradient-to-r from-amber-500/10 via-[var(--color-bg-card)] to-[var(--color-bg-card)] p-5 shadow-xl space-y-3"
                        >
                          <div className="flex justify-between items-start gap-2">
                            <div>
                              <div className="flex items-center gap-1.5 mb-1 flex-wrap">
                                <span className="text-[10px] font-bold uppercase tracking-wider text-amber-400 bg-amber-500/20 px-2.5 py-0.5 rounded-full border border-amber-500/30 flex items-center gap-1">
                                  <Flame size={11} />
                                  Open Class
                                </span>
                                <span className="text-[10px] font-bold text-emerald-400 bg-emerald-500/15 px-2.5 py-0.5 rounded-full border border-emerald-500/30">
                                  ✓ Plaza Confirmada
                                </span>
                                {reserva.es_cortesia && (
                                  <span className="text-[10px] font-bold text-cyan-300 bg-cyan-500/15 px-2.5 py-0.5 rounded-full border border-cyan-500/30">
                                    Recuperación / Cortesía (0 €)
                                  </span>
                                )}
                              </div>

                              <h3 className="text-lg font-[family-name:var(--font-heading)] text-white tracking-wide">
                                {reserva.nombre_clase}
                              </h3>
                              <p className="text-xs text-[var(--color-text-secondary)] mt-0.5">
                                Profesor/a: <strong className="text-white">{getTeacherForClassDate(reserva, reserva.fecha_iso)}</strong>
                              </p>
                            </div>

                            <div className="text-right shrink-0">
                              <div className="flex items-center gap-1 text-amber-400 font-mono font-bold text-sm bg-amber-500/15 px-2.5 py-1 rounded-xl border border-amber-500/30">
                                <Clock size={13} />
                                <span>{reserva.hora_inicio}h</span>
                              </div>
                            </div>
                          </div>

                          {/* Fecha y Sala */}
                          <div className="p-3 rounded-2xl bg-[var(--color-bg)] border border-[var(--color-border)] flex items-center justify-between text-xs">
                            <div className="flex items-center gap-2 text-white font-bold font-mono">
                              <CalendarDays size={15} className="text-amber-400" />
                              <span>📅 {reserva.fecha_formateada}</span>
                            </div>
                            <span className="text-[11px] text-slate-400 font-semibold">
                              {formatSedeName(reserva.sede)}
                            </span>
                          </div>

                          {/* Acción de Cancelación o Aviso de 5h */}
                          {cancelable ? (
                            <div className="flex justify-end pt-1">
                              <button
                                onClick={() => handleCancelarReservaOpenClass(reserva)}
                                className="text-[11px] font-bold text-rose-400 hover:text-rose-300 bg-rose-500/10 hover:bg-rose-500/20 px-3 py-1.5 rounded-xl border border-rose-500/20 transition-all flex items-center gap-1 cursor-pointer"
                              >
                                <Trash2 size={13} />
                                <span>{reserva.es_cortesia ? "Cancelar Reserva" : "Cancelar Reserva (Devolver 1 clase)"}</span>
                              </button>
                            </div>
                          ) : (
                            <div className="pt-2.5 border-t border-[var(--color-border)]/60 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                              <div className="flex items-center gap-1.5 text-amber-400 font-medium">
                                <Lock size={13} className="text-amber-400 shrink-0" />
                                <span className="text-[11px]">
                                  {isPast 
                                    ? "Sesión finalizada o en curso" 
                                    : "Plazo de cancelación cerrado (menos de 5h)"}
                                </span>
                              </div>
                              <span className="text-[10px] font-mono font-semibold text-slate-300 bg-slate-800/90 px-2.5 py-1 rounded-lg border border-slate-700 inline-flex items-center gap-1 self-start sm:self-auto">
                                <span>🔒</span>
                                <span>Clase computada</span>
                              </span>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* SECCIÓN 2: CURSOS REGULARES */}
              {myRegularClasses.length > 0 && (
                <div className="space-y-3 pt-2">
                  <div className="flex items-center justify-between border-b border-[var(--color-border)] pb-2">
                    <h2 className="text-xs font-extrabold text-white uppercase tracking-wider flex items-center gap-1.5">
                      <BookmarkCheck size={14} className="text-[var(--color-primary)]" />
                      <span>Tus Cursos Regulares Semanales ({myRegularClasses.length})</span>
                    </h2>
                  </div>

                  <div className="space-y-3">
                    {myRegularClasses.map((clase) => (
                      <div 
                        key={clase.id}
                        className="rounded-3xl border border-[var(--color-border)] bg-[var(--color-bg-card)] p-5 shadow-lg space-y-2"
                      >
                        <div className="flex justify-between items-start gap-2">
                          <div>
                            <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--color-primary)] bg-[var(--color-primary)]/10 px-2.5 py-0.5 rounded-full border border-[var(--color-primary)]/20 inline-block mb-1">
                              {clase.dia_semana}
                            </span>
                            <h3 className="text-lg font-[family-name:var(--font-heading)] text-white tracking-wide">
                              {clase.nombre_clase}
                            </h3>
                            <p className="text-xs text-[var(--color-text-secondary)] mt-0.5">
                              Profesor/a: <strong className="text-white">{getTeacherForClassDate(clase)}</strong>
                            </p>
                          </div>

                          <div className="text-right shrink-0">
                            <div className="flex items-center gap-1 text-[var(--color-primary)] font-mono font-bold text-sm bg-[var(--color-primary)]/10 px-2.5 py-1 rounded-xl border border-[var(--color-primary)]/20">
                              <Clock size={13} />
                              <span>{clase.hora_inicio}h</span>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center justify-between pt-2 border-t border-[var(--color-border)] text-xs text-slate-400">
                          <span>Sede: <strong className="text-white">{formatSedeName(clase.sede)}</strong></span>
                          <span className="text-emerald-400 font-semibold">✓ Matrícula Regular</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Botón rápido para reservar más Open Classes */}
              <div className="pt-3">
                <Link
                  href="/clases?tab=openclass"
                  className="w-full py-3.5 px-4 rounded-2xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs transition-all shadow-lg shadow-amber-500/20 flex items-center justify-center gap-2"
                >
                  <Flame size={16} />
                  <span>Reservar Otra Open Class en el Calendario</span>
                </Link>
              </div>
            </>
          )}

        </main>
      </div>

      {/* Universal Alert Modal */}
      <AppModal 
        modal={modal}
        onClose={() => setModal(prev => ({ ...prev, isOpen: false }))}
      />

      {/* Persistent Bottom Navigation */}
      <StudentBottomNav />
    </div>
  );
}
