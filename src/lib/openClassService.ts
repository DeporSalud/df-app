import { supabase } from "@/lib/supabase/client";
import { getMadridHoursRemaining, getMadridDayRangeUTC, toMadridDate } from "@/lib/timezones";
import { publishSyncEvent } from "./syncEventBus";
import { logActivity } from "@/lib/activityLogger";
import {
  getTeacherForClassDate,
  isOpenClassCuadrante,
  getSuspendedDatesMap,
  isClassSuspendedOnDate,
  getClassSuspensionReason,
  withClassDateSuspension,
} from "@/lib/classScheduleUtils";
export function isTeacherProfile(student?: any, emailOrId?: string, userRole?: string): boolean {
  if (!student && !emailOrId && !userRole) return false;
  const plan = (student?.plan_activo || "").toLowerCase();
  const email = (student?.email || emailOrId || "").toLowerCase();
  const role = (student?.rol || userRole || "").toLowerCase();
  const dni = (student?.dni || "").toUpperCase();
  const nfc = String(student?.nfc_token || "").toUpperCase();
  const dir = String(student?.direccion || "");

  if (dir.includes("DF_TEACHER_META:")) return true;
  if (role === "profesor" || role === "docente" || role === "admin" || role === "administrador") return true;
  if (plan.includes("docente") || plan.includes("profesor") || plan.includes("profesora")) return true;
  if (email.endsWith("@dancefactory.es") && !email.startsWith("alumno")) return true;
  if (dni.startsWith("PROF-") || dni.startsWith("DOC-")) return true;
  if (nfc.startsWith("PROF-")) return true;
  return false;
}

export interface OpenClassReserva {
  id: string;
  alumno_id: string;
  alumno_nombre: string;
  clase_id: string;
  nombre_clase: string;
  profesor: string;
  sede: string;
  sala?: string;
  fecha_iso: string; // e.g. "2026-09-21"
  fecha_formateada: string; // e.g. "Lunes 21 de Septiembre"
  dia_semana: string; // e.g. "LUNES"
  hora_inicio: string; // e.g. "19:00"
  hora_fin: string; // e.g. "20:30"
  creado_en: string;
  estado: "Confirmada" | "Cancelada" | "Asistida";
  alumno_email?: string;
  alumno_telefono?: string;
  alumno_dni?: string;
  alumno_plan?: string;
  asistido?: boolean;
  es_cortesia?: boolean;
  motivo_cortesia?: string;
}

export function isCortesiaOpenClassTimestamp(asignadoEn?: string | null): boolean {
  return Boolean(asignadoEn && /\.777\d*(?:Z|[+-])/i.test(String(asignadoEn)));
}

export function buildOpenClassSessionTimestamp(
  sessionDateISO: string,
  horaInicio?: string | null,
  isCortesia: boolean = false
): string {
  const cleanDate = cleanDateISO(sessionDateISO) || getTodayISO();
  const cleanHour = String(horaInicio || "19:00").trim().slice(0, 5);
  const safeHour = /^\d{2}:\d{2}$/.test(cleanHour) ? cleanHour : "19:00";
  return `${cleanDate}T${safeHour}:00.${isCortesia ? "777" : "000"}Z`;
}

export interface CalendarDayItem {
  dateISO: string; // "2026-09-21"
  dayName: string; // "LUNES"
  dayShort: string; // "LUN"
  dayNumber: number; // 21
  monthName: string; // "Septiembre"
  monthShort: string; // "Sep"
  fullLabel: string; // "Lunes 21 Sep"
  isToday: boolean;
  isTomorrow: boolean;
  year?: number;
}

export const LEGACY_ID_MAP: Record<string, string> = {
  "oc_lunes_1": "71b12578-d254-4354-bb1c-e0ebfd0178aa",
  "oc_lunes_2": "1ee1eefb-7f1a-4423-ac6a-04030c5c0282",
  "oc_martes_1": "85165dff-e126-4d32-90d4-2212c2fbb244",
  "oc_miercoles_1": "1d7df61b-a65e-4f35-82b2-3d34242abb87",
  "oc_miercoles_2": "6a374f52-f6d8-447c-be48-e8fe3eca8faf",
  "oc_jueves_1": "39807014-ee30-4112-99cf-6b361c820834",
};

export const TEACHER_DB_ID_MAP: Record<string, string> = {
  "1001": "c57fb3d0-525f-474a-8de7-d6d504b540be", // Lucía Muñoz
  "LUCIA MUNOZ": "c57fb3d0-525f-474a-8de7-d6d504b540be",
  "LUCÍA MUÑOZ": "c57fb3d0-525f-474a-8de7-d6d504b540be",
  "1002": "2d95e851-b927-494b-9558-d7ed6d447a20", // Lucía Zamorano
  "LUCIA ZAMORANO": "2d95e851-b927-494b-9558-d7ed6d447a20",
  "LUCÍA ZAMORANO": "2d95e851-b927-494b-9558-d7ed6d447a20",
  "1004": "80c59814-1ab4-4793-9039-e8fe1c5ef681", // Eva Leiva
  "EVA LEIVA": "80c59814-1ab4-4793-9039-e8fe1c5ef681",
  "1005": "7a100500-0000-4000-a000-000000001005", // Lucas López
  "LUCAS LOPEZ": "7a100500-0000-4000-a000-000000001005",
  "LUCAS LÓPEZ": "7a100500-0000-4000-a000-000000001005",
  "1006": "32d7139b-b2a2-4084-9322-d86cda358df7", // Paula Jiménez
  "PAULA JIMENEZ": "32d7139b-b2a2-4084-9322-d86cda358df7",
  "PAULA JIMÉNEZ": "32d7139b-b2a2-4084-9322-d86cda358df7",
  "1007": "7a100700-0000-4000-a000-000000001007", // Abel y Nayara
  "1008": "7a100800-0000-4000-a000-000000001008", // Darío Humberto
  "1009": "7a100900-0000-4000-a000-000000001009", // Nerea Olivares
  "1010": "7a101000-0000-4000-a000-000000001010", // Alejandro Rovina
  "1011": "7a101100-0000-4000-a000-000000001011", // Nil Barberá
  "1012": "145547d1-643c-40aa-9144-305893e8f64c", // Mario Gadea
  "1013": "0812eb2d-bcb5-4f9e-b690-1beaafcd3e61", // Daniela Mérida
  "DANIELA MERIDA": "0812eb2d-bcb5-4f9e-b690-1beaafcd3e61",
  "DANIELA MÉRIDA": "0812eb2d-bcb5-4f9e-b690-1beaafcd3e61",
  "1014": "e9cc4200-aba2-4e67-8191-808c40e75621", // Marta García Vázquez
  "1015": "7a101500-0000-4000-a000-000000001015", // Blanca Elías
  "BLANCA ELIAS": "7a101500-0000-4000-a000-000000001015",
  "BLANCA ELÍAS": "7a101500-0000-4000-a000-000000001015",
  "2026": "ffd8f04a-5f63-4c8b-b638-9f9483df8d3c", // Ruth Domínguez
  "9998": "ffd8f04a-5f63-4c8b-b638-9f9483df8d3c",
  "9999": "ffd8f04a-5f63-4c8b-b638-9f9483df8d3c"
};

export function normalizeClaseId(id: string): string {
  if (!id) return "";
  return LEGACY_ID_MAP[id] || id;
}

export const DEFAULT_STUDIO2_OPEN_CLASSES = [
  {
    id: "71b12578-d254-4354-bb1c-e0ebfd0178aa", // Daniela Mérida
    nombre_clase: "OPEN CLASS COMERCIAL",
    profesor: "Daniela Mérida",
    dia_semana: "LUNES",
    hora_inicio: "19:00",
    hora_fin: "20:00",
    sede: "castilla",
    sala: "Sala 1",
    aforo_maximo: 20,
    tipo_clase: "Open Class"
  },
  {
    id: "1ee1eefb-7f1a-4423-ac6a-04030c5c0282", // Nil Barberá
    nombre_clase: "OPEN CLASS COMERCIAL",
    profesor: "Nil Barberá",
    dia_semana: "LUNES",
    hora_inicio: "20:00",
    hora_fin: "21:00",
    sede: "castilla",
    sala: "Sala 1",
    aforo_maximo: 20,
    tipo_clase: "Open Class"
  },
  {
    id: "85165dff-e126-4d32-90d4-2212c2fbb244", // Nerea Olivares
    nombre_clase: "OPEN CLASS HEELS",
    profesor: "Nerea Olivares",
    dia_semana: "MARTES",
    hora_inicio: "19:30",
    hora_fin: "20:45",
    sede: "castilla",
    sala: "Sala 1",
    aforo_maximo: 20,
    tipo_clase: "Open Class"
  },
  {
    id: "1d7df61b-a65e-4f35-82b2-3d34242abb87", // Alejandro Rovina
    nombre_clase: "OPEN CLASS URBAN",
    profesor: "Alejandro Rovina",
    dia_semana: "MIÉRCOLES",
    hora_inicio: "19:00",
    hora_fin: "20:00",
    sede: "castilla",
    sala: "Sala 1",
    aforo_maximo: 20,
    tipo_clase: "Open Class"
  },
  {
    id: "6a374f52-f6d8-447c-be48-e8fe3eca8faf", // Mario Gadea
    nombre_clase: "OPEN CLASS COMERCIAL",
    profesor: "Mario Gadea",
    dia_semana: "MIÉRCOLES",
    hora_inicio: "20:00",
    hora_fin: "21:00",
    sede: "castilla",
    sala: "Sala 1",
    aforo_maximo: 18,
    tipo_clase: "Open Class"
  },
  {
    id: "39807014-ee30-4112-99cf-6b361c820834", // Formación Rotativa
    nombre_clase: "FORMACIÓN ROTATIVA",
    profesor: "Formación Rotativa",
    dia_semana: "JUEVES",
    hora_inicio: "20:30",
    hora_fin: "21:45",
    sede: "castilla",
    sala: "Sala 1",
    aforo_maximo: 20,
    tipo_clase: "Open Class"
  }
];

const STORAGE_KEY = "df_openclass_reservas_v2";

/**
 * Strips time and leading/trailing whitespace from ISO dates, and standardizes formats (including DD/MM/YYYY)
 */
export function cleanDateISO(fechaISO: string | null | undefined): string {
  if (!fechaISO) return "";
  const raw = String(fechaISO).split("T")[0].split(" ")[0].trim();
  const normalized = raw.replace(/[\/\.]/g, "-");
  const parts = normalized.split("-").map(Number);
  if (parts.length === 3 && parts.every(n => !isNaN(n))) {
    if (parts[0] > 31 || /^\d{2}-\d{2}-\d{2}$/.test(normalized)) {
      // YYYY-MM-DD or YY-MM-DD
      const y = parts[0] < 100 ? 2000 + parts[0] : parts[0];
      const m = String(parts[1]).padStart(2, "0");
      const d = String(parts[2]).padStart(2, "0");
      return `${y}-${m}-${d}`;
    } else if (parts[2] > 31) {
      // DD-MM-YYYY
      const y = parts[2] < 100 ? 2000 + parts[2] : parts[2];
      const m = String(parts[1]).padStart(2, "0");
      const d = String(parts[0]).padStart(2, "0");
      return `${y}-${m}-${d}`;
    }
  }
  return raw;
}

/**
 * Creates a CalendarDayItem from a standard Date object
 */
export function createCalendarDayFromDate(d: Date): CalendarDayItem {
  const now = new Date();
  const dayOfWeek = d.getDay();
  const dayNamesEs = ["DOMINGO", "LUNES", "MARTES", "MIÉRCOLES", "JUEVES", "VIERNES", "SÁBADO"];
  const dayShortEs = ["DOM", "LUN", "MAR", "MIÉ", "JUE", "VIE", "SÁB"];
  const monthNamesEs = [
    "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
    "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"
  ];
  const monthShortEs = [
    "Ene", "Feb", "Mar", "Abr", "May", "Jun",
    "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"
  ];

  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const dateISO = `${year}-${month}-${day}`;
  const isToday = d.toDateString() === now.toDateString();
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  const isTomorrow = d.toDateString() === tomorrow.toDateString();

  return {
    dateISO,
    dayName: dayNamesEs[dayOfWeek],
    dayShort: dayShortEs[dayOfWeek],
    dayNumber: d.getDate(),
    monthName: monthNamesEs[d.getMonth()],
    monthShort: monthShortEs[d.getMonth()],
    fullLabel: isToday ? "Hoy" : isTomorrow ? "Mañana" : `${dayShortEs[dayOfWeek]} ${d.getDate()} ${monthShortEs[d.getMonth()]}`,
    isToday,
    isTomorrow,
    year
  };
}

/**
 * Creates a CalendarDayItem from a YYYY-MM-DD string or ISO timestamp
 */
export function createCalendarDayFromISO(dateISO: string): CalendarDayItem {
  if (!dateISO) return createCalendarDayFromDate(new Date());
  const cleanISO = cleanDateISO(dateISO);
  const parts = cleanISO.split("-").map(Number);
  const rawYear = parts[0] || new Date().getFullYear();
  const year = rawYear < 100 ? 2000 + rawYear : rawYear;
  const month = Math.max(0, Math.min(11, (parts[1] || 1) - 1));
  const maxDayInMonth = new Date(year, month + 1, 0).getDate();
  const day = Math.max(1, Math.min(maxDayInMonth, parts[2] || 1));
  const date = new Date(year, month, day);
  date.setFullYear(year);
  return createCalendarDayFromDate(date);
}

/**
 * Formats a calendar item or ISO date as "Lunes 21 de Septiembre"
 */
export function formatFullCalendarDate(calendarDay: CalendarDayItem | string | null | undefined): string {
  if (!calendarDay) return "";
  const isoFallback = (calendarDay as any)?.dateISO || (calendarDay as any)?.fecha_iso;
  const item = typeof calendarDay === "string" 
    ? createCalendarDayFromISO(calendarDay) 
    : (calendarDay as any) instanceof Date
    ? createCalendarDayFromDate(calendarDay as unknown as Date)
    : !(calendarDay as CalendarDayItem).dayName && isoFallback
    ? createCalendarDayFromISO(isoFallback)
    : calendarDay as CalendarDayItem;

  if (!item || !item.dayName) return "";
  const dayCap = item.dayName.charAt(0) + item.dayName.slice(1).toLowerCase();
  return `${dayCap} ${item.dayNumber} de ${item.monthName}`;
}

/**
 * Generates the upcoming calendar dates for booking (next daysCount days starting from today or startDate)
 */
export function getUpcomingCalendarDates(daysCount = 28, startDate?: Date): CalendarDayItem[] {
  const list: CalendarDayItem[] = [];
  const now = new Date();
  const start = startDate ? new Date(startDate) : new Date(now);

  for (let i = 0; i < daysCount; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);

    // Skip Sundays if studio is closed on Sunday
    const dayOfWeek = d.getDay();
    if (dayOfWeek === 0) continue;

    list.push(createCalendarDayFromDate(d));
  }

  return list;
}

export const DAY_NAME_TO_INDEX: Record<string, number> = {
  "DOMINGO": 0,
  "LUNES": 1,
  "MARTES": 2,
  "MIERCOLES": 3,
  "MIÉRCOLES": 3,
  "JUEVES": 4,
  "VIERNES": 5,
  "SABADO": 6,
  "SÁBADO": 6,
};

export function normalizeDay(day: string): string {
  return (day || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .trim();
}

/**
 * Calculates the next calendar date (YYYY-MM-DD) that falls on targetDayName, on or after baseDateStr
 */
export function getNextDateForDay(baseDateStr: string, targetDayName: string): string {
  const normTarget = normalizeDay(targetDayName);
  const targetIndex = DAY_NAME_TO_INDEX[normTarget] ?? 1; // Default to LUNES
  const cleanBase = cleanDateISO(baseDateStr) || "2026-09-14";
  const parts = cleanBase.split("-").map(Number);
  const y = parts[0] || 2026;
  const m = (parts[1] || 9) - 1;
  const d = parts[2] || 14;
  
  const dateObj = new Date(y, m, d);
  const currentDay = dateObj.getDay();
  const diff = (targetIndex - currentDay + 7) % 7;
  dateObj.setDate(dateObj.getDate() + diff);

  const resY = dateObj.getFullYear();
  const resM = String(dateObj.getMonth() + 1).padStart(2, "0");
  const resD = String(dateObj.getDate()).padStart(2, "0");
  return `${resY}-${resM}-${resD}`;
}

export function getTodayISO(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/**
 * Calculates the next upcoming session date (YYYY-MM-DD) on or after today for a given class
 */
export function getNextUpcomingSessionDate(clase: any, baseDateISO?: string): string {
  const todayISO = cleanDateISO(baseDateISO) || getTodayISO();
  const diaSemana = (typeof clase === "string" ? clase : clase?.dia_semana) || "LUNES";
  return getNextDateForDay(todayISO, diaSemana);
}

/**
 * Generates the upcoming weekly sessions for a specific class (e.g. all upcoming Mondays)
 */
export function getUpcomingSessionsForClass(clase: any, count = 12, startFromISO?: string): CalendarDayItem[] {
  const diaSemana = (typeof clase === "string" ? clase : clase?.dia_semana) || "LUNES";
  let effectiveStartISO = startFromISO;
  if (!effectiveStartISO) {
    const base = new Date();
    base.setDate(base.getDate() - 7);
    effectiveStartISO = `${base.getFullYear()}-${String(base.getMonth() + 1).padStart(2, "0")}-${String(base.getDate()).padStart(2, "0")}`;
  }
  const firstDateISO = getNextDateForDay(effectiveStartISO, diaSemana);
  const parts = cleanDateISO(firstDateISO).split("-").map(Number);
  const list: CalendarDayItem[] = [];
  
  for (let i = 0; i < count; i++) {
    const d = new Date(parts[0], parts[1] - 1, parts[2] + (i * 7));
    list.push(createCalendarDayFromDate(d));
  }
  return list;
}

export function normalizeSede(sede: string): "tejar" | "castilla" {
  const s = (sede || "").toLowerCase();
  if (s.includes("tejar") || s.includes("mostoles") || s.includes("móstoles") || s.includes("studio 1") || s.includes("el tejar")) {
    return "tejar";
  }
  return "castilla";
}

export function formatSedeName(sede: string): string {
  return normalizeSede(sede) === "tejar"
    ? "Studio 1 Plaza El Tejar"
    : "Studio 2 Paseo Castilla";
}

export function getSesionReservasCount(claseId: string, fechaISO: string): number {
  const cleanISO = cleanDateISO(fechaISO);
  if (!cleanISO || !claseId) return 0;
  const targetId = normalizeClaseId(claseId);
  const all = getOpenClassReservas();
  return all.filter(r => normalizeClaseId(r.clase_id) === targetId && r.fecha_iso === cleanISO && (r.estado === "Confirmada" || r.estado === "Asistida")).length;
}

export function getReservasCountForDate(fechaISO: string): number {
  const cleanISO = cleanDateISO(fechaISO);
  if (!cleanISO) return 0;
  const all = getOpenClassReservas();
  return all.filter(r => r.fecha_iso === cleanISO && (r.estado === "Confirmada" || r.estado === "Asistida")).length;
}

export function isSesionCompleta(clase: any, fechaISO: string, aforoMaximo?: number): boolean {
  if (!clase) return false;
  const cleanISO = cleanDateISO(fechaISO);
  if (!cleanISO) return false;
  const claseId = typeof clase === "string" ? clase : clase.id;
  if (!claseId) return false;
  const maxCapacity = aforoMaximo || (typeof clase === "object" && clase.aforo_maximo) || 20;
  const currentCount = getSesionReservasCount(claseId, cleanISO);
  return currentCount >= maxCapacity;
}

export function getOpenClassReservas(): OpenClassReserva[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: OpenClassReserva[] = JSON.parse(raw);
    return parsed.map(r => ({
      ...r,
      clase_id: normalizeClaseId(r.clase_id)
    }));
  } catch (e) {
    return [];
  }
}

export function saveOpenClassReservas(reservas: OpenClassReserva[], options?: { silentBroadcast?: boolean }): void {
  if (typeof window === "undefined") return;
  try {
    const serialized = JSON.stringify(reservas);
    const existing = localStorage.getItem(STORAGE_KEY);
    if (existing === serialized) {
      // Sin cambios: evitar escrituras innecesarias y bucles de re-renderizado
      return;
    }
    localStorage.setItem(STORAGE_KEY, serialized);
    window.dispatchEvent(new Event("df_reservas_updated"));
    if (!options?.silentBroadcast) {
      publishSyncEvent("df_reservas_updated");
    }
  } catch (e) {
    console.error("Error saving openclass reservas:", e);
  }
}

export function getReservasAlumno(alumnoId: string): OpenClassReserva[] {
  const all = getOpenClassReservas();
  return all
    .filter(r => r.alumno_id === alumnoId && (r.estado === "Confirmada" || r.estado === "Asistida"))
    .sort((a, b) => (a.fecha_iso || "").localeCompare(b.fecha_iso || ""));
}

export function isAlumnoReservadoEnSesion(alumnoId: string, claseId: string, fechaISO: string): boolean {
  const cleanISO = cleanDateISO(fechaISO);
  if (!cleanISO || !alumnoId || !claseId) return false;
  const targetId = normalizeClaseId(claseId);
  const all = getOpenClassReservas();
  return all.some(r => 
    r.alumno_id === alumnoId && 
    normalizeClaseId(r.clase_id) === targetId && 
    r.fecha_iso === cleanISO && 
    (r.estado === "Confirmada" || r.estado === "Asistida")
  );
}

export function crearReservaOpenClass(data: {
  alumno_id: string;
  alumno_nombre: string;
  clase: any;
  calendarDay: CalendarDayItem;
  alumno_email?: string;
  alumno_telefono?: string;
  alumno_dni?: string;
  alumno_plan?: string;
}): OpenClassReserva {
  const cleanISO = cleanDateISO(data.calendarDay.dateISO);
  if (!cleanISO) {
    throw new Error("Fecha de calendario inválida para reserva de Open Class.");
  }

  const classUUID = normalizeClaseId(data.clase.id);

  // Idempotency: Check if the student already holds a confirmed/attended reservation first
  const current = getOpenClassReservas();
  const existing = current.find(r => 
    r.alumno_id === data.alumno_id && 
    normalizeClaseId(r.clase_id) === classUUID && 
    r.fecha_iso === cleanISO && 
    (r.estado === "Confirmada" || r.estado === "Asistida")
  );
  if (existing) {
    return existing;
  }

  const maxCapacity = data.clase.aforo_maximo || 20;

  // Validación de suspensión por Administración y aforo
  const sessionStatus = getOpenClassSessionStatus(
    classUUID,
    cleanISO,
    data.clase.hora_inicio,
    maxCapacity,
    data.clase
  );

  if (!sessionStatus.puedeReservar) {
    throw new Error(sessionStatus.motivoBloqueo || "No es posible reservar esta clase (suspendida o aforo completo).");
  }

  if (isSesionCompleta(data.clase, cleanISO, maxCapacity)) {
    throw new Error(`Aforo completo para la clase ${data.clase.nombre_clase} en fecha ${cleanISO}`);
  }

  const dayCap = data.calendarDay.dayName.charAt(0) + data.calendarDay.dayName.slice(1).toLowerCase();
  const nueva: OpenClassReserva = {
    id: `res_sb_${data.alumno_id}_${classUUID}_${cleanISO}`,
    alumno_id: data.alumno_id,
    alumno_nombre: data.alumno_nombre,
    alumno_email: data.alumno_email,
    alumno_telefono: data.alumno_telefono,
    alumno_dni: data.alumno_dni,
    alumno_plan: data.alumno_plan,
    clase_id: classUUID,
    nombre_clase: data.clase.nombre_clase,
    profesor: getTeacherForClassDate(data.clase, cleanISO),
    sede: normalizeSede(data.clase.sede || "castilla"),
    sala: data.clase.sala || "Sala 1",
    fecha_iso: cleanISO,
    fecha_formateada: `${dayCap} ${data.calendarDay.dayNumber} de ${data.calendarDay.monthName}`,
    dia_semana: data.calendarDay.dayName,
    hora_inicio: data.clase.hora_inicio,
    hora_fin: data.clase.hora_fin,
    creado_en: new Date().toISOString(),
    estado: "Confirmada",
    asistido: false
  };

  const updated = [nueva, ...current];
  saveOpenClassReservas(updated);
  return nueva;
}

export function getReservasPorClaseYSesion(claseId: string, fechaISO: string): OpenClassReserva[] {
  const cleanISO = cleanDateISO(fechaISO);
  if (!cleanISO || !claseId) return [];
  const targetId = normalizeClaseId(claseId);
  const all = getOpenClassReservas();
  return all.filter(r => 
    normalizeClaseId(r.clase_id) === targetId && 
    cleanDateISO(r.fecha_iso) === cleanISO && 
    (r.estado === "Confirmada" || r.estado === "Asistida")
  );
}

/**
 * Calculates hours remaining until session start in Europe/Madrid.
 * Negative number if already started/past.
 */
export function getHorasRestantesParaSesion(fechaISO?: string, horaInicio?: string): number {
  const cleanISO = cleanDateISO(fechaISO || "");
  if (!cleanISO) return 0;
  return getMadridHoursRemaining(cleanISO, horaInicio || "19:00");
}

export const OPEN_CLASS_MIN_STUDENTS = 4;
export const OPEN_CLASS_CUTOFF_HOURS = 5;

export interface OpenClassSessionStatus {
  status: "abierta" | "confirmada" | "suspendida_aforo_minimo" | "finalizada";
  horasRestantes: number;
  reservasCount: number;
  minimoRequerido: number;
  puedeReservar: boolean;
  refundRequired?: boolean;
  motivoBloqueo?: string;
  badgeText: string;
  badgeColor: string;
}

const SUSPENDED_STORAGE_KEY = "df_suspended_sessions_v1";
const SUSPENDED_MAP_STORAGE_KEY = "df_suspended_sessions_map_v1";

// Caché en memoria sincronizada con Supabase (clases_cuadrante.profesor ||DF_FECHAS:{s:{...}})
let suspendedSessionsCache: Record<string, string> | null = null;

function readSuspendedSessionsFromStorage(): Record<string, string> {
  if (typeof window === "undefined") return {};
  const map: Record<string, string> = {};
  try {
    const rawMap = localStorage.getItem(SUSPENDED_MAP_STORAGE_KEY);
    if (rawMap) {
      const parsedMap = JSON.parse(rawMap);
      if (parsedMap && typeof parsedMap === "object" && !Array.isArray(parsedMap)) {
        for (const [k, v] of Object.entries(parsedMap)) {
          if (k) map[k] = String(v || "Suspendida por Administración");
        }
      }
    }
    const rawList = localStorage.getItem(SUSPENDED_STORAGE_KEY);
    if (rawList) {
      const parsedList = JSON.parse(rawList);
      if (Array.isArray(parsedList)) {
        for (const key of parsedList) {
          if (typeof key === "string" && key && !map[key]) {
            map[key] = "Suspendida por Administración";
          }
        }
      }
    }
  } catch {}
  return map;
}

function writeSuspendedSessionsToStorage(map: Record<string, string>): void {
  suspendedSessionsCache = { ...map };
  if (typeof window === "undefined") return;
  try {
    const keys = Object.keys(map).sort();
    localStorage.setItem(SUSPENDED_STORAGE_KEY, JSON.stringify(keys));
    localStorage.setItem(SUSPENDED_MAP_STORAGE_KEY, JSON.stringify(map));
  } catch {}
}

/**
 * Devuelve el mapa completo { "<claseId>_<YYYY-MM-DD>": "Motivo" } sincronizado desde Supabase.
 */
export function getSuspendedSessionsMap(): Record<string, string> {
  if (suspendedSessionsCache !== null) {
    return suspendedSessionsCache;
  }
  const map = readSuspendedSessionsFromStorage();
  suspendedSessionsCache = map;
  return map;
}

/**
 * Conjunto de sesiones suspendidas sincronizadas desde Supabase (espejo en caché local).
 */
export function getSuspendedSessions(): string[] {
  return Object.keys(getSuspendedSessionsMap());
}

/**
 * Hidrata la caché local y en memoria de sesiones suspendidas a partir de filas reales de `clases_cuadrante`.
 * - Con `replaceAll: true`, la nube (Supabase) es la única fuente de verdad (elimina cualquier residuo local antiguo).
 * - Sin `replaceAll`, reemplaza de forma autoritativa únicamente las claves pertenecientes a las clases recibidas.
 */
export function hydrateSuspendedSessionsFromClasses(
  clases: Array<{ id?: string; profesor?: string | null; raw_profesor?: string | null }>,
  options?: { replaceAll?: boolean }
): Record<string, string> {
  const nextMap: Record<string, string> = options?.replaceAll ? {} : { ...getSuspendedSessionsMap() };
  const touchedClassIds = new Set<string>();

  for (const c of clases || []) {
    if (!c?.id) continue;
    const normId = normalizeClaseId(c.id);
    if (!normId) continue;
    touchedClassIds.add(normId);
  }

  if (!options?.replaceAll && touchedClassIds.size > 0) {
    for (const existingKey of Object.keys(nextMap)) {
      const sepIdx = existingKey.lastIndexOf("_");
      if (sepIdx > 0) {
        const keyClassId = existingKey.slice(0, sepIdx);
        if (touchedClassIds.has(keyClassId)) {
          delete nextMap[existingKey];
        }
      }
    }
  }

  for (const c of clases || []) {
    if (!c?.id) continue;
    const normId = normalizeClaseId(c.id);
    if (!normId) continue;
    const suspDates = getSuspendedDatesMap(c);
    for (const [dateISO, reason] of Object.entries(suspDates)) {
      const cleanISO = cleanDateISO(dateISO);
      if (cleanISO) {
        nextMap[`${normId}_${cleanISO}`] = reason || "Suspendida por Administración";
      }
    }
  }

  writeSuspendedSessionsToStorage(nextMap);
  return nextMap;
}

/**
 * Sincroniza todas las sesiones suspendidas directamente desde Supabase (`clases_cuadrante`).
 * Garantiza persistencia 100 % cross-device, cross-origin (Admin <-> App Alumnos/Docentes) y post-recarga/re-login.
 */
export async function syncSuspendedSessionsFromSupabase(): Promise<Record<string, string>> {
  try {
    const { data, error } = await supabase
      .from("clases_cuadrante")
      .select("id, profesor");

    if (error || !Array.isArray(data)) {
      console.warn("[syncSuspendedSessionsFromSupabase] Error leyendo clases_cuadrante:", error);
      return getSuspendedSessionsMap();
    }

    return hydrateSuspendedSessionsFromClasses(data, { replaceAll: true });
  } catch (err) {
    console.warn("[syncSuspendedSessionsFromSupabase] Excepción:", err);
    return getSuspendedSessionsMap();
  }
}

/**
 * Consulta en vivo a Supabase si una sesión concreta está suspendida (defensa en tiempo real antes de confirmar reserva).
 */
export async function checkClassSessionSuspendedLive(
  claseId: string,
  fechaISO: string
): Promise<{ suspended: boolean; reason?: string; rawProfesor?: string }> {
  const normClassId = normalizeClaseId(claseId);
  const cleanISO = cleanDateISO(fechaISO);
  if (!normClassId || !cleanISO) {
    return { suspended: false };
  }

  try {
    const { data, error } = await supabase
      .from("clases_cuadrante")
      .select("id, profesor")
      .eq("id", normClassId)
      .maybeSingle();

    if (!error && data) {
      hydrateSuspendedSessionsFromClasses([data]);
      const suspended = isClassSuspendedOnDate(data.profesor, cleanISO);
      const reason = getClassSuspensionReason(data.profesor, cleanISO);
      return { suspended, reason, rawProfesor: data.profesor };
    }
  } catch (err) {
    console.warn("[checkClassSessionSuspendedLive] Error verificando en Supabase:", err);
  }

  const fallbackSuspended = isSesionSuspendida(normClassId, cleanISO);
  return {
    suspended: fallbackSuspended,
    reason: fallbackSuspended ? getSesionSuspensionReason(normClassId, cleanISO) : undefined,
  };
}

/**
 * Obtiene el motivo de suspensión de una sesión si está suspendida.
 */
export function getSesionSuspensionReason(
  claseId: string,
  fechaISO: string,
  claseOrRawProf?: any
): string | undefined {
  const cleanISO = cleanDateISO(fechaISO);
  if (!cleanISO) return undefined;
  if (claseOrRawProf) {
    const directReason = getClassSuspensionReason(claseOrRawProf, cleanISO);
    if (directReason) return directReason;
  }
  const sessionKey = `${normalizeClaseId(claseId)}_${cleanISO}`;
  return getSuspendedSessionsMap()[sessionKey];
}

/**
 * Comprueba si una sesión específica está suspendida manualmente por Administración
 * (priorizando los metadatos reales de `clases_cuadrante` y la caché sincronizada desde Supabase).
 */
export function isSesionSuspendida(
  claseId: string,
  fechaISO: string,
  claseOrRawProf?: any
): boolean {
  const cleanISO = cleanDateISO(fechaISO);
  if (!cleanISO) return false;
  if (claseOrRawProf && isClassSuspendedOnDate(claseOrRawProf, cleanISO)) {
    return true;
  }
  const sessionKey = `${normalizeClaseId(claseId)}_${cleanISO}`;
  const map = getSuspendedSessionsMap();
  return Boolean(map[sessionKey]);
}

/**
 * Helper canonical evaluator for Open Class cutoff rules.
 * NOTA: A petición de Administración (Lucía), la regla automática de corte a las 5h
 * fue eliminada para no suspender clases automáticamente. Las sesiones sólo se suspenden
 * cuando Administración lo ejecuta manualmente.
 */
export function evaluateOpenClassCutoff(
  hoursRemaining: number,
  studentCount: number,
  arg3: number = 20,
  arg4?: number,
  isSuspended?: boolean
) {
  const minStudents = typeof arg4 === "number" ? arg3 : OPEN_CLASS_MIN_STUDENTS;
  const maxCapacity = typeof arg4 === "number" ? arg4 : (typeof arg3 === "number" ? arg3 : 20);

  if (hoursRemaining <= 0) {
    return {
      status: "finalizada" as const,
      puedeReservar: false,
      refundRequired: false,
      badgeText: "Finalizada",
      reason: "La sesión ya ha comenzado o finalizado."
    };
  }

  if (isSuspended) {
    return {
      status: "suspendida_aforo_minimo" as const,
      puedeReservar: false,
      refundRequired: false,
      badgeText: "⚠️ Clase Suspendida",
      reason: "Clase suspendida por Administración."
    };
  }

  const isFull = studentCount >= maxCapacity;

  if (studentCount >= minStudents) {
    return {
      status: "confirmada" as const,
      puedeReservar: !isFull,
      refundRequired: false,
      badgeText: isFull ? "Aforo Completo" : `✓ Confirmada (${studentCount}/${maxCapacity})`,
      reason: isFull ? "Aforo completo" : "Abierta para reservas"
    };
  }

  return {
    status: "abierta" as const,
    puedeReservar: !isFull,
    refundRequired: false,
    badgeText: `${studentCount}/${minStudents} inscritos`,
    reason: isFull ? "Aforo completo" : "Abierta para reservas"
  };
}

/**
 * Regla de negocio oficial de Dance Factory:
 * Las sesiones permanecen ABIERTAS y activas (puedeReservar: true) hasta su inicio o completar aforo.
 * La suspensión de clases es manual y exclusiva de Administración.
 */
export function getOpenClassSessionStatus(
  claseId: string,
  fechaISO: string,
  horaInicio: string,
  aforoMaximo: number = 20,
  claseOrRawProf?: any
): OpenClassSessionStatus {
  const horasRestantes = getHorasRestantesParaSesion(fechaISO, horaInicio);
  const reservasCount = getSesionReservasCount(claseId, fechaISO);
  const isFull = reservasCount >= aforoMaximo;

  // SUSPENSIÓN MANUAL POR ADMINISTRACIÓN (prioridad máxima sobre estado abierto/finalizado futuro)
  if (isSesionSuspendida(claseId, fechaISO, claseOrRawProf)) {
    const reason = getSesionSuspensionReason(claseId, fechaISO, claseOrRawProf);
    return {
      status: "suspendida_aforo_minimo",
      horasRestantes,
      reservasCount,
      minimoRequerido: OPEN_CLASS_MIN_STUDENTS,
      puedeReservar: false,
      refundRequired: false,
      motivoBloqueo: reason
        ? `Clase cancelada por Administración (${reason}). No admite reservas.`
        : "Clase cancelada por Administración. No admite reservas.",
      badgeText: "⚠️ Suspendida por Administración",
      badgeColor: "bg-red-500/20 text-red-300 border border-red-500/40"
    };
  }

  if (horasRestantes <= 0) {
    return {
      status: "finalizada",
      horasRestantes,
      reservasCount,
      minimoRequerido: OPEN_CLASS_MIN_STUDENTS,
      puedeReservar: false,
      refundRequired: false,
      motivoBloqueo: "La sesión ya ha comenzado o finalizado.",
      badgeText: "Finalizada",
      badgeColor: "bg-slate-800 text-slate-400 border border-slate-700"
    };
  }

  const hasMin = reservasCount >= OPEN_CLASS_MIN_STUDENTS;
  return {
    status: hasMin ? "confirmada" : "abierta",
    horasRestantes,
    reservasCount,
    minimoRequerido: OPEN_CLASS_MIN_STUDENTS,
    puedeReservar: !isFull,
    refundRequired: false,
    motivoBloqueo: isFull ? "Aforo completo" : undefined,
    badgeText: isFull 
      ? "Aforo Completo" 
      : hasMin 
      ? `✓ Confirmada (${reservasCount}/${aforoMaximo})` 
      : `${reservasCount}/${OPEN_CLASS_MIN_STUDENTS} mín.`,
    badgeColor: isFull
      ? "bg-red-500/20 text-red-300 border border-red-500/30"
      : hasMin
      ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
      : "bg-amber-500/15 text-amber-300 border border-amber-500/30"
  };
}

/**
 * Safely deletes a specific Open Class reservation from alumnos_clases,
 * guaranteed to NEVER delete reservations for different dates or subsequent weeks.
 */
export async function deleteAlumnosClasesBySessionDate(
  alumnoId: string,
  claseId: string,
  sessionDateISO: string
): Promise<{ success: boolean; count: number; wasCortesia?: boolean; error?: any }> {
  if (!alumnoId || !claseId || !sessionDateISO) {
    return { success: false, count: 0, wasCortesia: false, error: "Missing required parameters (alumnoId, claseId, sessionDateISO)" };
  }

  const cleanISO = cleanDateISO(sessionDateISO);
  const normClassId = normalizeClaseId(claseId);
  if (!cleanISO || !normClassId) {
    return { success: false, count: 0, wasCortesia: false, error: "Invalid date or class UUID" };
  }

  // 1. Calculate the Madrid day boundaries in UTC (CET: UTC+1, CEST: UTC+2)
  const { startISO, endISO } = getMadridDayRangeUTC(cleanISO);

  // 2. Expand slightly to accommodate literal UTC strings (e.g. "2026-09-21T00:00:00.000Z")
  const literalStart = `${cleanISO}T00:00:00.000Z`;
  const literalEnd = `${cleanISO}T23:59:59.999Z`;
  const minBound = startISO < literalStart ? startISO : literalStart;
  const maxBound = endISO > literalEnd ? endISO : literalEnd;

  // 3. Perform strict scoped deletion returning deleted rows to detect 0€ courtesy slots
  const { data: deletedRows, error, count } = await supabase
    .from("alumnos_clases")
    .delete({ count: "exact" })
    .eq("alumno_id", alumnoId)
    .eq("clase_id", normClassId)
    .gte("asignado_en", minBound)
    .lte("asignado_en", maxBound)
    .select("id, asignado_en");

  if (error) {
    console.error(`[deleteAlumnosClasesBySessionDate] Error deleting for student ${alumnoId}:`, error);
    return { success: false, count: 0, wasCortesia: false, error };
  }

  // 4. Secondary fallback if count is 0: match string prefix if stored without timezone
  if (!count || count === 0) {
    const { data: fallbackRows, error: errFallback, count: countFallback } = await supabase
      .from("alumnos_clases")
      .delete({ count: "exact" })
      .eq("alumno_id", alumnoId)
      .eq("clase_id", normClassId)
      .gte("asignado_en", `${cleanISO}T00:00:00`)
      .lte("asignado_en", `${cleanISO}T23:59:59.999Z`)
      .select("id, asignado_en");

    if (!errFallback && countFallback && countFallback > 0) {
      const wasCortesiaFallback = Boolean(
        Array.isArray(fallbackRows) &&
        fallbackRows.length > 0 &&
        fallbackRows.every((r: any) => isCortesiaOpenClassTimestamp(r?.asignado_en))
      );
      return { success: true, count: countFallback, wasCortesia: wasCortesiaFallback };
    }
  }

  const wasCortesia = Boolean(
    Array.isArray(deletedRows) &&
    deletedRows.length > 0 &&
    deletedRows.every((r: any) => isCortesiaOpenClassTimestamp(r?.asignado_en))
  );

  return { success: true, count: count || 0, wasCortesia };
}

/**
 * Suspende manualmente una sesión por decisión de Administración (100 % persistente en Supabase):
 * 1. Persiste la fecha suspendida y su motivo en `clases_cuadrante.profesor` (`||DF_FECHAS:{"s":{...}}`) y verifica la escritura.
 * 2. Consulta directamente en Supabase `alumnos_clases` todas las reservas de esa fecha, las cancela y reembolsa atómicamente +1 clase (salvo ilimitados o cortesía 0 €).
 * 3. Sincroniza caché local y reservas desde Supabase.
 * 4. Difunde evento de sincronización multi-dispositivo (`df_reservas_updated`) vía `syncEventBus`.
 */
export async function suspenderSesionManualmente(
  claseId: string,
  fechaISO: string,
  motivo: string = "Suspendida por Administración",
  claseNombre?: string
): Promise<{
  success: boolean;
  count: number;
  alumnosReembolsados: string[];
  updatedProfesor?: string;
  message: string;
}> {
  const cleanISO = cleanDateISO(fechaISO);
  const normClassId = normalizeClaseId(claseId);
  if (!cleanISO || !normClassId) {
    return {
      success: false,
      count: 0,
      alumnosReembolsados: [],
      message: "Parámetros de clase o fecha inválidos.",
    };
  }

  const sessionKey = `${normClassId}_${cleanISO}`;
  const cleanMotivo = String(motivo || "Suspendida por Administración").trim() || "Suspendida por Administración";

  const { data: claseRow, error: fetchClaseErr } = await supabase
    .from("clases_cuadrante")
    .select("id, profesor, nombre_clase")
    .eq("id", normClassId)
    .maybeSingle();

  if (fetchClaseErr || !claseRow) {
    console.error("[suspenderSesionManualmente] Error cargando clase en Supabase:", fetchClaseErr);
    return {
      success: false,
      count: 0,
      alumnosReembolsados: [],
      message: "No se pudo localizar la clase en la base de datos de Supabase.",
    };
  }

  const nextProfesor = withClassDateSuspension(claseRow.profesor, cleanISO, true, cleanMotivo);
  const { data: updatedClase, error: updateClaseErr } = await supabase
    .from("clases_cuadrante")
    .update({ profesor: nextProfesor })
    .eq("id", normClassId)
    .select("id, profesor")
    .single();

  if (updateClaseErr || !updatedClase || !isClassSuspendedOnDate(updatedClase.profesor, cleanISO)) {
    console.error("[suspenderSesionManualmente] Error guardando suspensión en Supabase:", updateClaseErr);
    return {
      success: false,
      count: 0,
      alumnosReembolsados: [],
      message: `No se pudo guardar la suspensión en base de datos: ${updateClaseErr?.message || "verificación fallida"}.`,
    };
  }

  hydrateSuspendedSessionsFromClasses([updatedClase]);

  const { startISO, endISO } = getMadridDayRangeUTC(cleanISO);
  const literalStart = `${cleanISO}T00:00:00.000Z`;
  const literalEnd = `${cleanISO}T23:59:59.999Z`;
  const minBound = startISO < literalStart ? startISO : literalStart;
  const maxBound = endISO > literalEnd ? endISO : literalEnd;

  const reembolsados: string[] = [];
  const processedStudentIds = new Set<string>();

  try {
    const { data: dbBookings, error: dbBookingsErr } = await supabase
      .from("alumnos_clases")
      .select("id, alumno_id, asignado_en, alumnos(id, nombre_completo, clases_restantes, plan_activo)")
      .eq("clase_id", normClassId)
      .gte("asignado_en", minBound)
      .lte("asignado_en", maxBound);

    if (!dbBookingsErr && Array.isArray(dbBookings) && dbBookings.length > 0) {
      for (const row of dbBookings as any[]) {
        if (!row?.alumno_id || processedStudentIds.has(row.alumno_id)) continue;
        processedStudentIds.add(row.alumno_id);
        const st = Array.isArray(row.alumnos) ? row.alumnos[0] : row.alumnos;

        try {
          const delResult = await deleteAlumnosClasesBySessionDate(row.alumno_id, normClassId, cleanISO);
          if (delResult.success && delResult.count > 0) {
            reembolsados.push(st?.nombre_completo || row.alumno_id);

            const isRowCortesia = delResult.wasCortesia || isCortesiaOpenClassTimestamp(row.asignado_en);
            if (!isRowCortesia) {
              const { data: freshSt } = await supabase
                .from("alumnos")
                .select("id, clases_restantes, plan_activo")
                .eq("id", row.alumno_id)
                .maybeSingle();

              if (freshSt && typeof freshSt.clases_restantes === "number") {
                const planLower = (freshSt.plan_activo || "").toLowerCase();
                const isUnlimited = planLower.includes("ilimitad");
                if (!isUnlimited) {
                  await supabase
                    .from("alumnos")
                    .update({ clases_restantes: freshSt.clases_restantes + 1 })
                    .eq("id", freshSt.id);
                }
              }
            }
          }
        } catch (err) {
          console.error("[suspenderSesionManualmente] Error reembolsando alumno:", err);
        }
      }
    }
  } catch (bookingsErr) {
    console.error("[suspenderSesionManualmente] Error consultando reservas en Supabase:", bookingsErr);
  }

  if (typeof window !== "undefined") {
    const current = getOpenClassReservas();
    let updatedLocal = false;
    for (const r of current) {
      if (normalizeClaseId(r.clase_id) === normClassId && cleanDateISO(r.fecha_iso) === cleanISO && r.estado === "Confirmada") {
        r.estado = "Cancelada";
        r.asistido = false;
        updatedLocal = true;
      }
    }
    if (updatedLocal) {
      saveOpenClassReservas(current);
    }
  }

  try {
    await syncReservasFromSupabase();
  } catch {}

  try {
    await logActivity({
      origen: "recepcion",
      tipo_evento: "clase_suspendida",
      descripcion: `Clase suspendida manualmente por Administración: ${claseNombre || claseRow.nombre_clase || normClassId} para el ${cleanISO}. ${reembolsados.length} alumnos reembolsados. Motivo: ${cleanMotivo}`,
      usuario_afectado: "Administración Dance Factory",
      sede: "Dance Factory"
    });
  } catch (logErr) {
    console.warn("[suspenderSesionManualmente] Error registrando auditoría:", logErr);
  }

  if (typeof window !== "undefined") {
    try {
      window.dispatchEvent(new Event("df_reservas_updated"));
      publishSyncEvent("df_reservas_updated", {
        sessionKey,
        claseId: normClassId,
        fechaISO: cleanISO,
        action: "suspended",
        motivo: cleanMotivo
      });
    } catch {}
  }

  return {
    success: true,
    count: reembolsados.length,
    alumnosReembolsados: reembolsados,
    updatedProfesor: updatedClase.profesor,
    message:
      reembolsados.length > 0
        ? `Sesión suspendida y guardada en la nube. Se cancelaron ${reembolsados.length} reserva(s) y se reembolsaron sus bonos.`
        : `Sesión del ${cleanISO} suspendida y guardada en la nube. Ya está bloqueada para reservas en la app.`
  };
}

/**
 * Reactiva (reanuda) una sesión previamente suspendida por Administración (100 % persistente en Supabase).
 */
export async function reactivarSesionSuspendida(
  claseId: string,
  fechaISO: string,
  claseNombre?: string
): Promise<{ success: boolean; updatedProfesor?: string; message: string }> {
  const cleanISO = cleanDateISO(fechaISO);
  const normClassId = normalizeClaseId(claseId);
  if (!cleanISO || !normClassId) {
    return { success: false, message: "Parámetros de clase o fecha inválidos." };
  }

  const sessionKey = `${normClassId}_${cleanISO}`;

  const { data: claseRow, error: fetchClaseErr } = await supabase
    .from("clases_cuadrante")
    .select("id, profesor, nombre_clase")
    .eq("id", normClassId)
    .maybeSingle();

  if (fetchClaseErr || !claseRow) {
    console.error("[reactivarSesionSuspendida] Error cargando clase en Supabase:", fetchClaseErr);
    return {
      success: false,
      message: "No se pudo localizar la clase en la base de datos de Supabase.",
    };
  }

  const nextProfesor = withClassDateSuspension(claseRow.profesor, cleanISO, false);
  const { data: updatedClase, error: updateClaseErr } = await supabase
    .from("clases_cuadrante")
    .update({ profesor: nextProfesor })
    .eq("id", normClassId)
    .select("id, profesor")
    .single();

  if (updateClaseErr || !updatedClase || isClassSuspendedOnDate(updatedClase.profesor, cleanISO)) {
    console.error("[reactivarSesionSuspendida] Error guardando reactivación en Supabase:", updateClaseErr);
    return {
      success: false,
      message: `No se pudo reactivar la sesión en base de datos: ${updateClaseErr?.message || "verificación fallida"}.`,
    };
  }

  hydrateSuspendedSessionsFromClasses([updatedClase]);

  try {
    await logActivity({
      origen: "recepcion",
      tipo_evento: "clase_reactivada",
      descripcion: `Sesión reactivada manualmente por Administración: ${claseNombre || claseRow.nombre_clase || normClassId} para el ${cleanISO}.`,
      usuario_afectado: "Administración Dance Factory",
      sede: "Dance Factory"
    });
  } catch {}

  if (typeof window !== "undefined") {
    try {
      window.dispatchEvent(new Event("df_reservas_updated"));
      publishSyncEvent("df_reservas_updated", {
        sessionKey,
        claseId: normClassId,
        fechaISO: cleanISO,
        action: "reactivated"
      });
    } catch {}
  }

  return {
    success: true,
    updatedProfesor: updatedClase.profesor,
    message: "Sesión reanudada con éxito en la nube. Ya está abierta de nuevo para reservas."
  };
}

/**
 * Mantenido por retrocompatibilidad de interfaz.
 * Nota oficial: A petición de Lucía (Administración), la regla automática de corte a las 5 horas fue retirada.
 * Las suspensiones de clases son ahora 100% manuales ejecutadas por Administración.
 */
export async function verificarYSuspenderSesionesBajoAforo(): Promise<{ canceladasCount: number; alumnosReembolsados: string[] }> {
  return { canceladasCount: 0, alumnosReembolsados: [] };
}

/**
 * Checks if a reservation can be cancelled according to the strict 24-hour advance policy.
 */
export function isReservaCancelable(reserva: { fecha_iso?: string; hora_inicio?: string }): {
  cancelable: boolean;
  horasRestantes: number;
  motivo?: string;
} {
  const horasRestantes = getHorasRestantesParaSesion(reserva.fecha_iso, reserva.hora_inicio);
  
  if (horasRestantes <= 0) {
    return {
      cancelable: false,
      horasRestantes,
      motivo: "La sesión ya ha comenzado o se ha impartido. No es posible cancelarla."
    };
  }

  if (horasRestantes < OPEN_CLASS_CUTOFF_HOURS) {
    return {
      cancelable: false,
      horasRestantes,
      motivo: `Faltan menos de ${OPEN_CLASS_CUTOFF_HOURS} horas para el inicio de la clase. Según la normativa oficial, no es cancelable y la sesión se computa de tu bono.`
    };
  }

  return {
    cancelable: true,
    horasRestantes
  };
}

export function cancelarReservaOpenClass(reservaId: string, options?: { allowUnder24h?: boolean }): boolean {
  const current = getOpenClassReservas();
  const target = current.find(r => r.id === reservaId);
  if (!target || target.estado === "Cancelada") {
    return false;
  }

  // Reject cancellation if within 5 hours unless explicitly allowed (admin bypass)
  if (!options?.allowUnder24h) {
    const { cancelable, motivo } = isReservaCancelable(target);
    if (!cancelable) {
      console.warn("Cancelación bloqueada por normativa de 5h:", motivo);
      return false;
    }
  }

  const updated = current.map(r => r.id === reservaId ? { ...r, estado: "Cancelada" as const, asistido: false } : r);
  saveOpenClassReservas(updated);
  return true;
}

export function confirmarAsistenciaReservaOpenClass(reservaId: string): boolean {
  const current = getOpenClassReservas();
  let found = false;
  const updated = current.map(r => {
    if (r.id === reservaId) {
      found = true;
      return { ...r, asistido: true, estado: "Asistida" as const };
    }
    return r;
  });
  if (found) {
    saveOpenClassReservas(updated);
  }
  return found;
}

export function marcarAsistenciaPorAlumnoYSesion(alumnoId: string, claseId: string, fechaISO: string): boolean {
  const cleanISO = cleanDateISO(fechaISO);
  if (!cleanISO || !alumnoId || !claseId) return false;
  const targetId = normalizeClaseId(claseId);
  const current = getOpenClassReservas();
  let found = false;
  const updated = current.map(r => {
    if (
      r.alumno_id === alumnoId && 
      normalizeClaseId(r.clase_id) === targetId && 
      cleanDateISO(r.fecha_iso) === cleanISO && 
      (r.estado === "Confirmada" || r.estado === "Asistida")
    ) {
      found = true;
      return { ...r, asistido: true, estado: "Asistida" as const };
    }
    return r;
  });
  if (found) {
    saveOpenClassReservas(updated);
  }
  return found;
}

export function marcarAsistenciaPorAlumnoEnFecha(alumnoId: string, fechaISO: string): boolean {
  const cleanISO = cleanDateISO(fechaISO);
  if (!cleanISO || !alumnoId) return false;
  const current = getOpenClassReservas();
  let found = false;
  const updated = current.map(r => {
    if (r.alumno_id === alumnoId && cleanDateISO(r.fecha_iso) === cleanISO && (r.estado === "Confirmada" || r.estado === "Asistida")) {
      found = true;
      return { ...r, asistido: true, estado: "Asistida" as const };
    }
    return r;
  });
  if (found) {
    saveOpenClassReservas(updated);
  }
  return found;
}

/**
 * Synchronizes Open Class reservations from Supabase (alumnos_clases + asistencias) into localStorage
 */
export async function syncReservasFromSupabase(): Promise<OpenClassReserva[]> {
  if (typeof window === "undefined") return [];
  try {
    // Sincronizar en paralelo las sesiones suspendidas persistidas en clases_cuadrante
    const [acResp] = await Promise.all([
      supabase
        .from("alumnos_clases")
        .select(`
        alumno_id,
        clase_id,
        asignado_en,
        alumnos (
          id,
          nombre_completo,
          email,
          telefono,
          dni,
          plan_activo
        ),
        clases_cuadrante (
          id,
          nombre_clase,
          profesor,
          dia_semana,
          hora_inicio,
          hora_fin,
          sede,
          aforo_maximo
        )
      `),
      syncSuspendedSessionsFromSupabase(),
    ]);
    const { data: acData, error: acError } = acResp;

    if (acError || !acData) {
      console.warn("Could not fetch alumnos_clases for open classes sync:", acError);
      return getOpenClassReservas();
    }

    // Also fetch attendances to know who is already marked present
    const asistenciasMap = new Set<string>();
    try {
      const { data: asData } = await supabase
        .from("asistencias")
        .select("alumno_id, clase_id, fecha_hora");
      if (asData) {
        asData.forEach((a: any) => {
          const datePart = cleanDateISO(a.fecha_hora);
          const key = `${a.alumno_id}_${normalizeClaseId(a.clase_id)}_${datePart}`;
          asistenciasMap.add(key);
        });
      }
    } catch (e) {}

    const dbMappedReservas: OpenClassReserva[] = [];

    for (const row of acData) {
      let c = (row as any).clases_cuadrante;
      const a = (row as any).alumnos;
      if (!a) continue;

      const normClassId = normalizeClaseId(row.clase_id);
      if (!c) {
        c = DEFAULT_STUDIO2_OPEN_CLASSES.find(def => def.id === normClassId);
      }
      if (!c) continue;

      const isOC =
        isOpenClassCuadrante(c) ||
        DEFAULT_STUDIO2_OPEN_CLASSES.some(def => def.id === normClassId) ||
        Boolean(LEGACY_ID_MAP[row.clase_id]);

      if (!isOC) continue;

      const diaSemana = c.dia_semana || "LUNES";
      const rawDate = row.asignado_en ? cleanDateISO(row.asignado_en) : "";
      
      // Calculate session date
      let fechaISO = "";
      if (rawDate && /^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
        fechaISO = rawDate;
      } else if (rawDate) {
        const calDay = createCalendarDayFromISO(rawDate);
        if (normalizeDay(calDay.dayName) === normalizeDay(diaSemana)) {
          fechaISO = rawDate;
        } else {
          fechaISO = getNextDateForDay(rawDate, diaSemana);
        }
      } else {
        fechaISO = getNextDateForDay("2026-09-14", diaSemana);
      }

      const calItem = createCalendarDayFromISO(fechaISO);
      const dayCap = calItem.dayName.charAt(0) + calItem.dayName.slice(1).toLowerCase();
      const attendanceKey = `${row.alumno_id}_${normClassId}_${fechaISO}`;
      const isAttended = asistenciasMap.has(attendanceKey);
      const isCortesia = isCortesiaOpenClassTimestamp(row.asignado_en);
      const rawPlan = a.plan_activo || "Bono Open Class";

      dbMappedReservas.push({
        id: `res_sb_${row.alumno_id}_${normClassId}_${fechaISO}`,
        alumno_id: row.alumno_id,
        alumno_nombre: a.nombre_completo || "Alumno",
        alumno_email: a.email || "",
        alumno_telefono: a.telefono || "",
        alumno_dni: a.dni || "",
        alumno_plan: isCortesia ? "Cortesía / Recuperación (0 €)" : rawPlan,
        clase_id: normClassId,
        nombre_clase: c.nombre_clase || "OPEN CLASS",
        profesor: getTeacherForClassDate(c, fechaISO),
        sede: normalizeSede(c.sede || "castilla"),
        sala: c.sala || "Sala 1",
        fecha_iso: fechaISO,
        fecha_formateada: `${dayCap} ${calItem.dayNumber} de ${calItem.monthName}`,
        dia_semana: calItem.dayName,
        hora_inicio: c.hora_inicio || "19:00",
        hora_fin: c.hora_fin || "20:00",
        creado_en: row.asignado_en || new Date().toISOString(),
        estado: isAttended ? "Asistida" : "Confirmada",
        asistido: isAttended,
        es_cortesia: isCortesia
      });
    }

    // Authoritative sync: dbMappedReservas is the single source of truth for active reservations.
    // Never resurrect local 'Confirmada' reservations that no longer exist in Supabase alumnos_clases.
    const local = getOpenClassReservas();
    const merged: OpenClassReserva[] = [...dbMappedReservas];

    for (const l of local) {
      const normLocalClassId = normalizeClaseId(l.clase_id);
      const matchIndex = merged.findIndex(m => 
        m.alumno_id === l.alumno_id &&
        normalizeClaseId(m.clase_id) === normLocalClassId &&
        m.fecha_iso === l.fecha_iso
      );

      if (matchIndex >= 0) {
        if (l.asistido || l.estado === "Asistida") {
          merged[matchIndex].asistido = true;
          merged[matchIndex].estado = "Asistida";
        }
      } else if (l.estado === "Cancelada") {
        merged.push({
          ...l,
          clase_id: normLocalClassId
        });
      }
    }

    saveOpenClassReservas(merged, { silentBroadcast: true });
    return getOpenClassReservas();
  } catch (err) {
    console.error("Error in syncReservasFromSupabase:", err);
    return getOpenClassReservas();
  }
}

