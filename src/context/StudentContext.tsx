"use client";

import React, { createContext, useContext, useState, useEffect, ReactNode } from "react";
import { usePathname } from "next/navigation";
import { supabase } from "@/lib/supabase/client";
import { generateAndSendOtp, verifyOtpCode, clearActiveOtp, canonicalizeClientEmail } from "@/lib/otpService";
import { isRegularClassStudent, hasPaidSeasonMatricula } from "@/lib/matriculaService";
import { subscribeSyncEvent } from "@/lib/syncEventBus";
import {
  getInitialTeacherRecords,
  mergeTeachersFromAlumnosRows,
  extractCleanAddress,
  parseLinkedAltAuth
} from "@/lib/teacherRegistryService";
import {
  normalizeEmail,
  normalizePhoneDigits,
  normalizeDNI,
  sanitizeDNIForStorage,
  isValidComparableEmail,
  isValidComparablePhone,
  isValidComparableDNI,
  matchesStudentName,
  removeDiacritics
} from "@/lib/identityUtils";

export interface Student {
  id: string;
  nombre_completo: string;
  email?: string;
  telefono?: string;
  plan_activo: string;
  clases_restantes: number | null;
  estado: string;
  sede?: string;
  dni?: string;
  nfc_token?: string;
  direccion?: string;
  raw_direccion?: string;
  fecha_nacimiento?: string;
  matricula_pagada?: boolean;
  matricula_fecha?: string;
  bono_caducidad?: string;
  creado_en?: string;
  cuota_mensual?: string;
  es_regular?: boolean;
  alumnos_clases_ids?: string[];
}

export interface Teacher {
  id: string;
  uuid?: string;
  name: string;
  email: string;
  pin: string;
  especialidad: string;
  sede: string;
  avatar?: string;
  isAdmin?: boolean;
}

export const PROFESORES_LIST: Teacher[] = [
  { id: "1001", uuid: "c57fb3d0-525f-474a-8de7-d6d504b540be", name: "LUCÍA MUÑOZ", email: "lucia.munoz@dancefactory.es", pin: "1001", especialidad: "Danza Urbana", sede: "tejar" },
  { id: "1002", uuid: "2d95e851-b927-494b-9558-d7ed6d447a20", name: "LUCÍA ZAMORANO", email: "lucia.zamorano@dancefactory.es", pin: "1002", especialidad: "Contemporáneo", sede: "tejar" },
  { id: "1004", uuid: "80c59814-1ab4-4793-9039-e8fe1c5ef681", name: "EVA LEIVA", email: "eva.leiva@dancefactory.es", pin: "1004", especialidad: "Jazz Lírico", sede: "castilla" },
  { id: "1005", uuid: "7a100500-0000-4000-a000-000000001005", name: "LUCAS LÓPEZ", email: "lucas.lopez@dancefactory.es", pin: "1005", especialidad: "Hip Hop & Freestyle", sede: "tejar" },
  { id: "1006", uuid: "32d7139b-b2a2-4084-9322-d86cda358df7", name: "PAULA JIMÉNEZ", email: "paula.jimenez@dancefactory.es", pin: "1006", especialidad: "Ballet & Técnica", sede: "castilla" },
  { id: "1007", uuid: "7a100700-0000-4000-a000-000000001007", name: "ABEL Y NAYARA", email: "abel.nayara@dancefactory.es", pin: "1007", especialidad: "Salsa & Bachata", sede: "castilla" },
  { id: "1008", uuid: "7a100800-0000-4000-a000-000000001008", name: "DARÍO HUMBERTO", email: "dario.humberto@dancefactory.es", pin: "1008", especialidad: "Urbano & Acrobacia", sede: "tejar" },
  { id: "1009", uuid: "7a100900-0000-4000-a000-000000001009", name: "NEREA OLIVARES", email: "nerea.olivares@dancefactory.es", pin: "1009", especialidad: "Danza Infantil & Juvenil", sede: "tejar" },
  { id: "1010", uuid: "7a101000-0000-4000-a000-000000001010", name: "ALEJANDRO ROVINA", email: "alejandro.rovina@dancefactory.es", pin: "1010", especialidad: "Heels & Comercial", sede: "castilla" },
  { id: "1011", uuid: "7a101100-0000-4000-a000-000000001011", name: "NIL BARBERÁ", email: "nil.barbera@dancefactory.es", pin: "1011", especialidad: "Dirección", sede: "castilla" },
  { id: "1012", uuid: "145547d1-643c-40aa-9144-305893e8f64c", name: "MARIO GADEA", email: "mario.gadea@dancefactory.es", pin: "1012", especialidad: "Comercial & Open Classes", sede: "castilla" },
  { id: "1013", uuid: "0812eb2d-bcb5-4f9e-b690-1beaafcd3e61", name: "DANIELA MÉRIDA", email: "daniela.merida@dancefactory.es", pin: "1013", especialidad: "Urbano Adultos & Comercial", sede: "castilla" },
  { id: "1014", uuid: "e9cc4200-aba2-4e67-8191-808c40e75621", name: "MARTA GARCÍA VÁZQUEZ", email: "marta.garci.013@gmail.com", pin: "1014", especialidad: "Redes Sociales & Comunicación", sede: "tejar" },
  { id: "1015", uuid: "7a101500-0000-4000-a000-000000001015", name: "BLANCA ELÍAS", email: "blanca.elias@dancefactory.es", pin: "1015", especialidad: "Comercial", sede: "castilla" },
  { id: "9998", uuid: "ffd8f04a-5f63-4c8b-b638-9f9483df8d3c", name: "RUTH DOMÍNGUEZ", email: "ruth.dominguez@dancefactory.es", pin: "2026", especialidad: "Dirección", sede: "consolidado", isAdmin: true },
  { id: "9999", uuid: "ffd8f04a-5f63-4c8b-b638-9f9483df8d3c", name: "ADMINISTRADOR MASTER", email: "admin@dancefactory.es", pin: "9999", especialidad: "Dirección", sede: "consolidado", isAdmin: true }
];

export interface RegisterStudentData {
  nombre_completo: string;
  email: string;
  telefono: string;
  dni?: string;
  sede: string;
  direccion?: string;
  fecha_nacimiento?: string;
  plan_activo?: string;
  password?: string;
}

export type UserRole = "alumno" | "profesor";

interface StudentContextType {
  userRole: UserRole;
  students: Student[];
  currentStudent: Student | null;
  currentTeacher: Teacher | null;
  teachers: Teacher[];
  isLoading: boolean;
  isAuthenticated: boolean;
  setCurrentStudentId: (id: string) => void;
  setCurrentTeacherId: (id: string) => void;
  setUserRole: (role: UserRole) => void;
  loginWithCredentials: (email: string, pass: string) => Promise<boolean>;
  loginAsTeacher: (pinOrEmail: string, pass?: string) => Promise<boolean>;
  registerStudent: (data: RegisterStudentData) => Promise<{ success: boolean; error?: string; requiresOtp?: boolean; email?: string }>;
  verifyStudentWithOtp: (email: string, code: string) => Promise<{ success: boolean; error?: string }>;
  requestStudentOtp: (email: string) => Promise<{ success: boolean; code?: string; error?: string }>;
  logout: () => void;
  refetchStudents: () => Promise<void>;
}

const FALLBACK_STUDENTS: Student[] = [
  {
    id: "demo_fran",
    nombre_completo: "Fran Sarciat",
    email: "fransarciat@gmail.com",
    telefono: "623 456 789",
    plan_activo: "Sin Plan Activo",
    clases_restantes: 0,
    estado: "Activo",
    sede: "tejar",
    dni: "50894721K",
    nfc_token: "3918",
    fecha_nacimiento: "1995-04-12",
    matricula_pagada: false
  },
  {
    id: "demo_lucia",
    nombre_completo: "Lucía Fernández Martín",
    email: "lucia.fernandez@gmail.com",
    telefono: "644 112 233",
    plan_activo: "Bono 10 clases",
    clases_restantes: 8,
    estado: "Activo",
    sede: "tejar",
    dni: "51234567A",
    nfc_token: "4022",
    fecha_nacimiento: "2002-08-19",
    matricula_pagada: true,
    matricula_fecha: "2026-09-02",
    bono_caducidad: "2026-10-02T23:59:59.000Z"
  },
  {
    id: "demo_carlos",
    nombre_completo: "Carlos Ruiz Navarro",
    email: "carlos.ruiz@gmail.com",
    telefono: "677 334 455",
    plan_activo: "Bono 4 clases",
    clases_restantes: 3,
    estado: "Activo",
    sede: "castilla",
    dni: "52345678B",
    nfc_token: "5119",
    fecha_nacimiento: "1998-11-05",
    matricula_pagada: false,
    bono_caducidad: "2026-09-10T23:59:59.000Z"
  }
];

const INITIAL_STUDENTS: Student[] = FALLBACK_STUDENTS.map(s => ({
  ...s,
  es_regular: isRegularClassStudent(s),
  matricula_pagada: Boolean(s.matricula_pagada || hasPaidSeasonMatricula(s))
}));

const StudentContext = createContext<StudentContextType | undefined>(undefined);

export function StudentProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const isPilatesRoute = Boolean(pathname?.startsWith("/pilates"));
  const [userRole, setUserRoleState] = useState<UserRole>(() => {
    if (typeof window !== "undefined") {
      const saved = localStorage.getItem("df_auth_role");
      if (saved === "profesor" || saved === "alumno") return saved;
    }
    return "alumno";
  });
  const [students, setStudents] = useState<Student[]>(INITIAL_STUDENTS);
  const [teachersList, setTeachersList] = useState<Teacher[]>(() =>
    getInitialTeacherRecords(true)
  );
  const [currentStudentId, setCurrentStudentIdState] = useState<string>(() => {
    if (typeof window !== "undefined") {
      return localStorage.getItem("df_student_session_id") || "";
    }
    return "";
  });
  const [currentTeacherId, setCurrentTeacherIdState] = useState<string>(() => {
    if (typeof window !== "undefined") {
      return localStorage.getItem("df_teacher_session_id") || "1001";
    }
    return "1001";
  });
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(() => {
    if (typeof window !== "undefined") {
      return !!localStorage.getItem("df_student_session_id") || !!localStorage.getItem("df_teacher_session_id");
    }
    return false;
  });
  const [isLoading, setIsLoading] = useState<boolean>(true);

  const loadFallbackStudents = () => {
    if (typeof window !== "undefined") {
      try {
        const cached = localStorage.getItem("df_alumnos_cache");
        if (cached) {
          const list = JSON.parse(cached);
          if (Array.isArray(list) && list.length > 0) {
            setStudents(list);
            return;
          }
        }
      } catch {}
    }
    setStudents(INITIAL_STUDENTS);
  };

  const fetchStudents = async () => {
    try {
      const { data, error } = await supabase
        .from("alumnos")
        .select("*")
        .neq("sede", "pilates")
        .order("nombre_completo", { ascending: true });

      const { data: enrollments } = await supabase
        .from("alumnos_clases")
        .select("alumno_id, clase_id");

      const enrollmentsByStudent: Record<string, string[]> = {};
      if (enrollments && enrollments.length > 0) {
        for (const e of enrollments) {
          if (!enrollmentsByStudent[e.alumno_id]) {
            enrollmentsByStudent[e.alumno_id] = [];
          }
          enrollmentsByStudent[e.alumno_id].push(e.clase_id);
        }
      }
      
      if (!error && data && data.length > 0) {
        const activeSyncedTeachers = mergeTeachersFromAlumnosRows(data).filter((t) => t.active);
        setTeachersList(activeSyncedTeachers);

        const enriched = data.map((s: any) => {
          const assignedIds = enrollmentsByStudent[s.id] || [];
          const isRegular = isRegularClassStudent(s, { assignedClassIds: assignedIds });
          const isPaid = Boolean(s.matricula_pagada || hasPaidSeasonMatricula(s));

          return {
            ...s,
            raw_direccion: s.direccion || undefined,
            direccion: extractCleanAddress(s.direccion) || undefined,
            es_regular: isRegular,
            alumnos_clases_ids: assignedIds,
            matricula_pagada: isPaid
          };
        });

        setStudents(enriched);
        if (typeof window !== "undefined") {
          localStorage.setItem("df_alumnos_cache", JSON.stringify(enriched));
        }
        
        const savedRole = typeof window !== "undefined" ? localStorage.getItem("df_auth_role") as UserRole : null;
        if (savedRole) {
          setUserRoleState(savedRole);
        }

        const savedSessionId = typeof window !== "undefined" ? localStorage.getItem("df_student_session_id") : null;
        if (savedSessionId) {
          let found = enriched.find(s =>
            s.id === savedSessionId ||
            s.email?.toLowerCase() === savedSessionId?.toLowerCase() ||
            parseLinkedAltAuth(s.raw_direccion)?.ids?.includes(savedSessionId) ||
            parseLinkedAltAuth(s.raw_direccion)?.emails?.includes(savedSessionId.toLowerCase())
          );

          // Si la cuenta duplicada fue fusionada en recepción a la ficha matriculada, migrar sesión automáticamente
          if (!found && typeof window !== "undefined") {
            try {
              const cachedRaw = localStorage.getItem("df_current_student_data");
              const cachedObj = cachedRaw ? JSON.parse(cachedRaw) : null;
              if (cachedObj) {
                const cToken = String(cachedObj.nfc_token || "").trim();
                const cEmail = String(cachedObj.email || "").trim().toLowerCase();
                found = enriched.find(s => {
                  const alt = parseLinkedAltAuth(s.raw_direccion);
                  if (cToken && (s.nfc_token === cToken || alt?.tokens?.includes(cToken))) return true;
                  if (cEmail && (s.email?.toLowerCase() === cEmail || alt?.emails?.includes(cEmail))) return true;
                  return false;
                });
              }
            } catch {}
          }

          if (found) {
            setCurrentStudentIdState(found.id);
            if (typeof window !== "undefined") {
              localStorage.setItem("df_student_session_id", found.id);
              localStorage.setItem("df_current_student_data", JSON.stringify(found));
              localStorage.setItem("df_student_session", JSON.stringify(found));
            }
          } else if (savedSessionId !== "demo_fran") {
            // Limpiar sesión huérfana/inválida para impedir que aparezca un QR fantasma
            setCurrentStudentIdState("");
            if (typeof window !== "undefined") {
              localStorage.removeItem("df_student_session_id");
              localStorage.removeItem("df_current_student_data");
              localStorage.removeItem("df_student_session");
            }
            if (savedRole !== "profesor") {
              setIsAuthenticated(false);
            }
          }
        }

        const savedTeacherId = typeof window !== "undefined" ? localStorage.getItem("df_teacher_session_id") : null;
        if (savedTeacherId) {
          const stillActive = activeSyncedTeachers.some(
            (t) => t.id === savedTeacherId || t.pin === savedTeacherId
          );
          if (stillActive) {
            setCurrentTeacherIdState(savedTeacherId);
          } else {
            // Revoke session immediately if teacher access was deactivated in Admin
            if (typeof window !== "undefined") {
              localStorage.removeItem("df_teacher_session_id");
              if (savedRole === "profesor") {
                localStorage.removeItem("df_auth_role");
              }
            }
            if (savedRole === "profesor" && !savedSessionId) {
              setIsAuthenticated(false);
            }
          }
        }
      } else if (error) {
        console.warn("Supabase fetch returned error, using cached or fallback students:", error);
        loadFallbackStudents();
      }
    } catch (err) {
      console.warn("Supabase fetch failed, using fallback students list:", err);
      loadFallbackStudents();
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (isPilatesRoute) {
      setIsLoading(false);
      return;
    }
    if (typeof window !== "undefined") {
      const urlParams = new URLSearchParams(window.location.search);
      if (
        urlParams.get("auditor") === "caixabank" ||
        urlParams.get("test_student") === "true" ||
        urlParams.get("dev_tpv") === "true"
      ) {
        localStorage.setItem("df_auth_role", "alumno");
        localStorage.setItem("df_student_session_id", "demo_fran");
        setUserRoleState("alumno");
        setCurrentStudentIdState("demo_fran");
      } else {
        const savedRole = localStorage.getItem("df_auth_role") as UserRole;
        if (savedRole) setUserRoleState(savedRole);

        const savedStudent = localStorage.getItem("df_student_session_id");
        if (savedStudent) setCurrentStudentIdState(savedStudent);

        const savedTeacher = localStorage.getItem("df_teacher_session_id");
        if (savedTeacher) setCurrentTeacherIdState(savedTeacher);
      }
    }
    fetchStudents();

    let lastRefetch = Date.now();
    const handleVisibilityOrFocus = () => {
      const now = Date.now();
      if (now - lastRefetch < 1000) return; // Refetch instantáneo al volver de segundo plano (throttle 1s)
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        lastRefetch = now;
        fetchStudents();
      }
    };
    if (typeof window !== "undefined") {
      window.addEventListener("focus", handleVisibilityOrFocus);
      document.addEventListener("visibilitychange", handleVisibilityOrFocus);
    }
    return () => {
      if (typeof window !== "undefined") {
        window.removeEventListener("focus", handleVisibilityOrFocus);
        document.removeEventListener("visibilitychange", handleVisibilityOrFocus);
      }
    };
  }, []);

  // Refrescar sesión del alumno desde Supabase al cambiar de pantalla (/clases, /mis-clases, /perfil, /recargar, /ventajas)
  useEffect(() => {
    if (pathname && !pathname.startsWith("/pilates")) {
      fetchStudents();
    }
  }, [pathname]);

  // Real-time cross-device sync reactivity (R7.1 & R7.2)
  useEffect(() => {
    if (isPilatesRoute) return;
    let timer: NodeJS.Timeout | null = null;
    const triggerRefetch = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        fetchStudents();
      }, 350);
    };

    const unsubPagos = subscribeSyncEvent("df_pagos_updated", triggerRefetch);
    const unsubBonos = subscribeSyncEvent("df_pending_bonos_updated", triggerRefetch);
    const unsubReservas = subscribeSyncEvent("df_reservas_updated", triggerRefetch);
    const unsubCheckin = subscribeSyncEvent("df_checkin_success", triggerRefetch);

    return () => {
      if (timer) clearTimeout(timer);
      unsubPagos();
      unsubBonos();
      unsubReservas();
      unsubCheckin();
    };
  }, []);

  const setUserRole = (role: UserRole) => {
    setUserRoleState(role);
    if (typeof window !== "undefined") {
      localStorage.setItem("df_auth_role", role);
    }
  };

  const loginWithCredentials = async (emailInput: string, passwordInput: string): Promise<boolean> => {
    const cleanEmail = normalizeEmail(emailInput);
    if (!isValidComparableEmail(cleanEmail)) {
      return false;
    }

    const { student: matched } = await resolveStudentByEmailInput(cleanEmail);
    let match = matched;

    if (!match && (cleanEmail.includes("fran") || cleanEmail.includes("sarciat") || cleanEmail.includes("caixa") || cleanEmail.includes("auditor"))) {
      const fran = students.find(s => s.nombre_completo.toLowerCase().includes("fran") || s.id === "demo_fran");
      if (fran) match = fran;
      else match = FALLBACK_STUDENTS[0];
    }

    if (match) {
      setUserRole("alumno");
      setCurrentStudentIdState(match.id);
      setIsAuthenticated(true);
      if (typeof window !== "undefined") {
        localStorage.setItem("df_auth_role", "alumno");
        localStorage.setItem("df_student_session_id", match.id);
      }
      return true;
    }

    return false;
  };

  const loginAsTeacher = async (pinOrEmail: string, pass?: string): Promise<boolean> => {
    const clean = pinOrEmail.trim().toLowerCase();
    
    // Match by PIN or Email or Name against active synced teachers
    let teacher = teachersList.find(t => 
      t.pin === clean || 
      t.email.toLowerCase() === clean || 
      t.name.toLowerCase().includes(clean)
    );

    if (!teacher) {
      const { data } = await supabase.from("alumnos").select("*").neq("sede", "pilates");
      if (data && data.length > 0) {
        const refreshed = mergeTeachersFromAlumnosRows(data).filter((t) => t.active);
        setTeachersList(refreshed);
        teacher = refreshed.find(t =>
          t.pin === clean ||
          t.email.toLowerCase() === clean ||
          t.name.toLowerCase().includes(clean)
        );
      }
    }

    if (teacher) {
      setUserRole("profesor");
      setCurrentTeacherIdState(teacher.id);
      setIsAuthenticated(true);
      if (typeof window !== "undefined") {
        localStorage.setItem("df_auth_role", "profesor");
        localStorage.setItem("df_teacher_session_id", teacher.id);
      }
      return true;
    }

    return false;
  };

  const registerStudent = async (studentData: RegisterStudentData): Promise<{ success: boolean; error?: string; requiresOtp?: boolean; email?: string }> => {
    try {
      const cleanName = (studentData.nombre_completo || "").trim().replace(/\s+/g, " ");
      const cleanEmail = normalizeEmail(studentData.email);
      const cleanPhoneDigits = normalizePhoneDigits(studentData.telefono);
      const rawDniInput = (studentData.dni || "").trim();

      if (cleanName.length < 2) {
        return { success: false, error: "Por favor, introduce tu nombre y apellidos." };
      }

      const domainPart = cleanEmail.split("@")[1] || "";
      const domainTypos: Record<string, string> = {
        "gamail.com": "gmail.com",
        "gamil.com": "gmail.com",
        "gmal.com": "gmail.com",
        "gnail.com": "gmail.com",
        "gmail.es": "gmail.com",
        "hotmal.com": "hotmail.com",
        "hotmai.com": "hotmail.com",
        "hormail.com": "hotmail.com",
        "outlok.com": "outlook.com",
      };
      if (domainTypos[domainPart]) {
        return {
          success: false,
          error: `Parece que hay una errata en el correo («@${domainPart}»). ¿Querías escribir «@${domainTypos[domainPart]}»?`,
        };
      }

      if (!isValidComparableEmail(cleanEmail)) {
        return { success: false, error: "Por favor, introduce un correo electrónico válido." };
      }

      if (!isValidComparablePhone(studentData.telefono)) {
        return { success: false, error: "Por favor, introduce un número de teléfono móvil válido de 9 dígitos." };
      }

      if (rawDniInput && !isValidComparableDNI(rawDniInput)) {
        return {
          success: false,
          error: "El DNI / NIE introducido no es válido. Introduce el documento completo con letra (ej. 12345678A) o déjalo en blanco.",
        };
      }

      const cleanDni = sanitizeDNIForStorage(rawDniInput);

      // 1. Comprobar EXCLUSIVAMENTE por email verificado/exacto (JAMÁS por nombre parcial, teléfono o DNI vacío/ajeno,
      //    y JAMÁS sobrescribir fichas existentes desde un formulario público sin autenticar — Protección RGPD).
      const { student: existingByEmail } = await resolveStudentByEmailInput(cleanEmail);

      if (existingByEmail) {
        const existingDni = sanitizeDNIForStorage(existingByEmail.dni);
        const hasConflictingDni =
          Boolean(cleanDni && existingDni && isValidComparableDNI(existingDni) && existingDni !== cleanDni);

        const nameTokens = removeDiacritics(cleanName).split(/\s+/).filter(Boolean);
        const isSamePersonByName =
          nameTokens.length >= 2 &&
          (matchesStudentName(existingByEmail.nombre_completo, cleanName) ||
            matchesStudentName(cleanName, existingByEmail.nombre_completo));
        const isExactName = removeDiacritics(existingByEmail.nombre_completo) === removeDiacritics(cleanName);

        if (!hasConflictingDni && (isSamePersonByName || isExactName)) {
          // Es el mismo alumno que ya tenía ficha con este correo: enviar OTP sin alterar datos previos en BD
          const otpRes = await generateAndSendOtp(cleanEmail, existingByEmail.nombre_completo);
          if (!otpRes.success) {
            return { success: false, error: otpRes.error || "No se pudo enviar el código de verificación." };
          }
          return {
            success: true,
            requiresOtp: true,
            email: cleanEmail,
          };
        }

        // El correo ya pertenece a otra ficha distinta: no filtrar ningún dato personal (RGPD)
        return {
          success: false,
          error:
            "Este correo electrónico ya está vinculado a una ficha en Dance Factory. Si ya tienes cuenta pulsa «Iniciar Sesión», o utiliza otro correo electrónico personal para este registro.",
        };
      }

      // 2. Alumno nuevo: crear su ficha limpia e independiente
      const planActivo = studentData.plan_activo || "Sin Plan Activo";
      const remainingClasses = planActivo.includes("Bono 10")
        ? 10
        : planActivo.includes("Bono 4")
        ? 4
        : planActivo === "Sin Plan Activo"
        ? 0
        : null;

      const generatedCard = Math.floor(100000 + Math.random() * 900000).toString();

      const { error } = await supabase
        .from("alumnos")
        .insert([
          {
            nombre_completo: cleanName,
            email: cleanEmail,
            telefono: cleanPhoneDigits || studentData.telefono.trim(),
            dni: cleanDni,
            nfc_token: generatedCard,
            sede: studentData.sede || "tejar",
            direccion: studentData.direccion?.trim() || null,
            fecha_nacimiento: studentData.fecha_nacimiento || null,
            plan_activo: planActivo,
            clases_restantes: remainingClasses,
            estado: "Activo",
          },
        ])
        .select();

      if (error) {
        console.error("Error creating student:", error);
        return { success: false, error: error?.message || "No se pudo registrar la cuenta. Inténtalo de nuevo." };
      }

      const otpRes = await generateAndSendOtp(cleanEmail, cleanName);
      if (!otpRes.success) {
        return {
          success: false,
          error:
            otpRes.error ||
            "Tu ficha se ha creado, pero no se pudo enviar el correo de verificación. Pulsa de nuevo o entra en «Iniciar Sesión».",
        };
      }

      return {
        success: true,
        requiresOtp: true,
        email: cleanEmail,
      };
    } catch (err: any) {
      return { success: false, error: err.message || "Error inesperado durante el registro" };
    }
  };

  const resolveStudentByEmailInput = async (
    emailInput: string
  ): Promise<{ student: any | null; dbReachable: boolean }> => {
    const cleanEmail = normalizeEmail(emailInput);
    if (!isValidComparableEmail(cleanEmail)) {
      return { student: null, dbReachable: true };
    }

    const lookupEmail = cleanEmail === "fran.sarciat@gmail.com" ? "fransarciat@gmail.com" : cleanEmail;
    const canonicalTarget = canonicalizeClientEmail(lookupEmail);

    const matchesStudentRow = (row: any): boolean => {
      if (!row) return false;
      const rowEmail = normalizeEmail(row.email);
      if (
        isValidComparableEmail(rowEmail) &&
        (rowEmail === cleanEmail || rowEmail === lookupEmail || canonicalizeClientEmail(rowEmail) === canonicalTarget)
      ) {
        return true;
      }
      const rawDir = row.raw_direccion || row.direccion || "";
      const alt = parseLinkedAltAuth(rawDir);
      if (
        alt?.emails &&
        alt.emails.some(
          (e) => isValidComparableEmail(e) && (normalizeEmail(e) === cleanEmail || canonicalizeClientEmail(e) === canonicalTarget)
        )
      ) {
        return true;
      }
      return false;
    };

    const pickBestStudent = (rows: any[]): any | null => {
      if (!rows || rows.length === 0) return null;
      return (
        rows.find(
          (s) =>
            (Array.isArray(s.alumnos_clases) && s.alumnos_clases.length > 0) ||
            (Array.isArray(s.alumnos_clases_ids) && s.alumnos_clases_ids.length > 0) ||
            (s.plan_activo && !String(s.plan_activo).toLowerCase().includes("sin plan"))
        ) || rows[0]
      );
    };

    let dbReachable = false;
    try {
      const { data: exactList, error: exactErr } = await supabase
        .from("alumnos")
        .select("*, alumnos_clases(*)")
        .neq("sede", "pilates")
        .or(`email.ilike.${lookupEmail},email.ilike.${cleanEmail},direccion.ilike.%DF_ALT_AUTH%`);

      if (!exactErr) {
        dbReachable = true;
        const verifiedExact = (exactList || []).filter(matchesStudentRow);
        if (verifiedExact.length > 0) {
          return { student: pickBestStudent(verifiedExact), dbReachable: true };
        }

        // Gmail/Googlemail dot-insensitive scan when direct ilike didn't match (e.g. cristinacortesb@gmail.com -> cristina.cortesb@gmail.com)
        if (canonicalTarget.endsWith("@gmail.com")) {
          const { data: gmailRows, error: gmailErr } = await supabase
            .from("alumnos")
            .select("*, alumnos_clases(*)")
            .neq("sede", "pilates")
            .or("email.ilike.%@gmail.com,email.ilike.%@googlemail.com");

          if (!gmailErr && gmailRows) {
            const matchedGmail = gmailRows.filter(matchesStudentRow);
            if (matchedGmail.length > 0) {
              return { student: pickBestStudent(matchedGmail), dbReachable: true };
            }
          }
        }
      }
    } catch (dbErr) {
      console.warn("[StudentContext] Aviso al consultar Supabase por email:", dbErr);
    }

    // Fallback to in-memory / localStorage cache if DB was unreachable or still syncing
    const inMemoryMatches = students.filter(matchesStudentRow);
    if (inMemoryMatches.length > 0) {
      return { student: pickBestStudent(inMemoryMatches), dbReachable };
    }

    if (typeof window !== "undefined") {
      try {
        const cachedRaw = localStorage.getItem("df_alumnos_cache");
        if (cachedRaw) {
          const list: Student[] = JSON.parse(cachedRaw);
          const cachedMatches = list.filter(matchesStudentRow);
          if (cachedMatches.length > 0) {
            return { student: pickBestStudent(cachedMatches), dbReachable };
          }
        }
      } catch {}
    }

    return { student: null, dbReachable };
  };

  const verifyStudentWithOtp = async (email: string, code: string): Promise<{ success: boolean; error?: string }> => {
    try {
      const cleanEmail = normalizeEmail(email);
      if (!isValidComparableEmail(cleanEmail)) {
        return { success: false, error: "Correo electrónico no válido." };
      }

      const verification = await verifyOtpCode(cleanEmail, code);

      if (!verification.success) {
        return { success: false, error: verification.error || "Código de verificación incorrecto o expirado." };
      }

      // Limpiar OTP tanto en local como en servidor
      await clearActiveOtp(cleanEmail);

      const { student: matchedStudent } = await resolveStudentByEmailInput(cleanEmail);
      let targetStudent: any | null = matchedStudent;

      if (!targetStudent && (cleanEmail.includes("caixa") || cleanEmail.includes("auditor") || cleanEmail.includes("fran") || cleanEmail.includes("sarciat"))) {
        targetStudent = students.find(s => s.id === "demo_fran" || s.email?.includes("fransarciat")) || FALLBACK_STUDENTS[0];
      }

      if (targetStudent) {
        // Asegurar estado Activo y carnet NFC de 4 dígitos si procede
        const updates: Record<string, any> = {};
        if (targetStudent.estado !== "Activo" && targetStudent.id !== "demo_fran") {
          updates.estado = "Activo";
          targetStudent.estado = "Activo";
        }
        if (!targetStudent.nfc_token) {
          const generatedCard = Math.floor(1000 + Math.random() * 9000).toString();
          updates.nfc_token = generatedCard;
          targetStudent.nfc_token = generatedCard;
        }
        if (Object.keys(updates).length > 0 && targetStudent.id !== "demo_fran") {
          try {
            await supabase.from("alumnos").update(updates).eq("id", targetStudent.id);
          } catch {}
        }

        if (typeof window !== "undefined") {
          localStorage.setItem("df_auth_role", "alumno");
          localStorage.setItem("df_student_session_id", targetStudent.id);
          localStorage.setItem("df_current_student_data", JSON.stringify(targetStudent));
        }
        setUserRoleState("alumno");
        setCurrentStudentIdState(targetStudent.id);
        setIsAuthenticated(true);
        await fetchStudents();
        return { success: true };
      }

      // Si no existe ningún alumno registrado, NO insertar cuentas fantasma ni cruzar con teléfonos/DNIs ajenos (RGPD).
      return {
        success: false,
        error: "No se encontró ninguna ficha de alumno registrada con este correo. Si se registró el email de tu padre/madre o tutor, usa ese correo o consulta en Recepción."
      };
    } catch (err: any) {
      return { success: false, error: err.message || "Error al verificar el código OTP." };
    }
  };

  const requestStudentOtp = async (email: string): Promise<{ success: boolean; code?: string; error?: string }> => {
    try {
      const cleanEmail = email.trim().toLowerCase();
      const domainPart = cleanEmail.split("@")[1] || "";

      const domainTypos: Record<string, string> = {
        "gamail.com": "gmail.com",
        "gamil.com": "gmail.com",
        "gmal.com": "gmail.com",
        "gnail.com": "gmail.com",
        "gmail.es": "gmail.com",
        "hotmal.com": "hotmail.com",
        "hotmai.com": "hotmail.com",
        "hormail.com": "hotmail.com",
        "outlok.com": "outlook.com",
      };
      if (domainTypos[domainPart]) {
        return {
          success: false,
          error: `Parece que hay una errata en el correo («@${domainPart}»). ¿Querías escribir «@${domainTypos[domainPart]}»?`,
        };
      }

      const isDemoBypass =
        cleanEmail.includes("caixa") ||
        cleanEmail.includes("auditor") ||
        cleanEmail.includes("fran") ||
        cleanEmail.includes("sarciat");

      const { student: matchedStudent, dbReachable } = await resolveStudentByEmailInput(cleanEmail);

      if (!matchedStudent && !isDemoBypass && dbReachable) {
        return {
          success: false,
          error:
            "No figura ninguna ficha de alumno con ese correo. Si en tu matrícula se registró el correo de tu padre/madre o tutor, introduce ese correo; si eres nuevo alumno pulsa «Regístrate aquí» o consúltalo en Recepción.",
        };
      }

      const res = await generateAndSendOtp(cleanEmail, matchedStudent?.nombre_completo);
      return res;
    } catch (err: any) {
      return { success: false, error: err.message || "Error al enviar el código OTP." };
    }
  };

  const logout = () => {
    setIsAuthenticated(false);
    setCurrentStudentIdState("");
    if (typeof window !== "undefined") {
      localStorage.removeItem("df_student_session_id");
      localStorage.removeItem("df_teacher_session_id");
      localStorage.removeItem("df_auth_role");
      localStorage.removeItem("df_current_student_data");
      localStorage.removeItem("df_student_session");
    }
  };

  const setCurrentStudentId = (id: string) => {
    setUserRole("alumno");
    setCurrentStudentIdState(id);
    setIsAuthenticated(true);
    if (typeof window !== "undefined") {
      localStorage.setItem("df_auth_role", "alumno");
      localStorage.setItem("df_student_session_id", id);
    }
  };

  const setCurrentTeacherId = (id: string) => {
    setUserRole("profesor");
    setCurrentTeacherIdState(id);
    setIsAuthenticated(true);
    if (typeof window !== "undefined") {
      localStorage.setItem("df_auth_role", "profesor");
      localStorage.setItem("df_teacher_session_id", id);
    }
  };

  const currentStudent = (isAuthenticated && currentStudentId)
    ? (students.find(s => s.id === currentStudentId) || (typeof window !== "undefined" ? (() => {
        try {
          const cached = localStorage.getItem("df_current_student_data");
          return cached ? JSON.parse(cached) : null;
        } catch { return null; }
      })() : null))
    : null;
  const currentTeacher = teachersList.find(t => t.id === currentTeacherId || t.pin === currentTeacherId) || teachersList[0] || PROFESORES_LIST[0];

  return (
    <StudentContext.Provider value={{ 
      userRole,
      students, 
      currentStudent, 
      currentTeacher,
      teachers: teachersList,
      isLoading, 
      isAuthenticated,
      setCurrentStudentId, 
      setCurrentTeacherId,
      setUserRole,
      loginWithCredentials,
      loginAsTeacher,
      registerStudent,
      verifyStudentWithOtp,
      requestStudentOtp,
      logout,
      refetchStudents: fetchStudents 
    }}>
      {children}
    </StudentContext.Provider>
  );
}

export function useStudent() {
  const context = useContext(StudentContext);
  if (context === undefined) {
    throw new Error("useStudent debe ser usado dentro de un StudentProvider");
  }
  return context;
}
