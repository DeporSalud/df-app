import crypto from "crypto";
import { createClient } from "@supabase/supabase-js";
import { normalizeDNI, normalizePhoneDigits } from "@/lib/identityUtils";

/**
 * Secreto HMAC compartido entre `crm-app` (firma enlaces mágicos desde /admin/pilates)
 * y `student-app` (verifica enlaces mágicos `?k=` y emite tokens de sesión persistente).
 *
 * En producción configurar `PILATES_PASS_HMAC_SECRET` en ambos servicios (mismo valor).
 * Fallback seguro documentado alineado con el patrón cross-app de `OTP_HMAC_SECRET`.
 */
const PILATES_PASS_HMAC_SECRET =
  process.env.PILATES_PASS_HMAC_SECRET ||
  process.env.OTP_HMAC_SECRET ||
  "df-ezg-pilates-pass-hmac-v1-2026-4a8e9c1b7f2d";

const TOKEN_VERSION = 1;
const MAGIC_OR_SESSION_TTL_SECONDS = 365 * 24 * 60 * 60; // 1 año (enlaces WhatsApp y sesiones en móvil)

export interface PilatesPassTokenPayload {
  v: 1;
  sid: string;
  qr: string;
  iat: number;
  exp: number;
  purpose: "magic" | "session";
}

export interface PilatesPublicPass {
  id: string;
  nombre: string;
  codigo_qr: string;
  plan: string;
  estado: "Activo";
}

interface RawPilatesRow {
  id: string;
  nombre_completo: string | null;
  telefono: string | null;
  dni: string | null;
  nfc_token: string | null;
  plan_activo: string | null;
  estado: string | null;
  sede: string | null;
  direccion: string | null;
}

// ============================================================================
// 1. RATE LIMITING SERVER-SIDE (Anti fuerza bruta / enumeración)
// ============================================================================

interface RateLimitBucket {
  hits: number[];
}

const ipRateBuckets = new Map<string, RateLimitBucket>();
const phoneRateBuckets = new Map<string, RateLimitBucket>();

const RATE_WINDOW_MS = 15 * 60 * 1000; // 15 minutos
const MAX_LOOKUP_ATTEMPTS_PER_IP = 12;
const MAX_LOOKUP_ATTEMPTS_PER_PHONE = 6;
const MAX_VERIFY_ATTEMPTS_PER_IP = 30;

function pruneAndCheckBucket(
  store: Map<string, RateLimitBucket>,
  key: string,
  limit: number,
  recordHit: boolean
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const cutoff = now - RATE_WINDOW_MS;
  const entry = store.get(key) || { hits: [] };
  entry.hits = entry.hits.filter((ts) => ts > cutoff);

  if (entry.hits.length >= limit) {
    const oldest = entry.hits[0] || now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + RATE_WINDOW_MS - now) / 1000));
    store.set(key, entry);
    return { allowed: false, retryAfterSec };
  }

  if (recordHit) {
    entry.hits.push(now);
  }
  store.set(key, entry);

  // Limpieza oportunista de memoria si crece demasiado
  if (store.size > 4000) {
    for (const [k, v] of store.entries()) {
      if (v.hits.every((ts) => ts <= cutoff)) {
        store.delete(k);
      }
    }
  }

  return { allowed: true, retryAfterSec: 0 };
}

export function extractClientIp(headers: Headers): string {
  const xff = headers.get("x-forwarded-for");
  if (xff) {
    const first = xff.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  return "local";
}

export function checkLookupRateLimit(
  ip: string,
  normalizedPhone: string
): { allowed: boolean; retryAfterSec: number } {
  const ipCheck = pruneAndCheckBucket(ipRateBuckets, `lookup:${ip}`, MAX_LOOKUP_ATTEMPTS_PER_IP, false);
  if (!ipCheck.allowed) return ipCheck;
  if (normalizedPhone) {
    const phoneCheck = pruneAndCheckBucket(
      phoneRateBuckets,
      `phone:${normalizedPhone}`,
      MAX_LOOKUP_ATTEMPTS_PER_PHONE,
      false
    );
    if (!phoneCheck.allowed) return phoneCheck;
  }
  return { allowed: true, retryAfterSec: 0 };
}

export function recordFailedLookupAttempt(ip: string, normalizedPhone: string): void {
  pruneAndCheckBucket(ipRateBuckets, `lookup:${ip}`, MAX_LOOKUP_ATTEMPTS_PER_IP, true);
  if (normalizedPhone) {
    pruneAndCheckBucket(phoneRateBuckets, `phone:${normalizedPhone}`, MAX_LOOKUP_ATTEMPTS_PER_PHONE, true);
  }
}

export function checkVerifyRateLimit(ip: string): { allowed: boolean; retryAfterSec: number } {
  return pruneAndCheckBucket(ipRateBuckets, `verify:${ip}`, MAX_VERIFY_ATTEMPTS_PER_IP, true);
}

// ============================================================================
// 2. FIRMA Y VERIFICACIÓN HMAC-SHA256 STATELESS
// ============================================================================

function toBase64Url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function fromBase64Url(input: string): Buffer {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((input.length + 3) % 4);
  return Buffer.from(padded, "base64");
}

function computeHmacSignature(signingInput: string): string {
  return toBase64Url(
    crypto.createHmac("sha256", PILATES_PASS_HMAC_SECRET).update(signingInput).digest()
  );
}

export function signPilatesPassToken(params: {
  studentId: string;
  codigoQr: string;
  purpose: "magic" | "session";
  ttlSeconds?: number;
}): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const payload: PilatesPassTokenPayload = {
    v: TOKEN_VERSION,
    sid: String(params.studentId).trim(),
    qr: String(params.codigoQr).trim().toUpperCase(),
    iat: nowSec,
    exp: nowSec + (params.ttlSeconds ?? MAGIC_OR_SESSION_TTL_SECONDS),
    purpose: params.purpose,
  };
  const payloadB64 = toBase64Url(JSON.stringify(payload));
  const signingInput = `v1.${payloadB64}`;
  const sigB64 = computeHmacSignature(signingInput);
  return `${signingInput}.${sigB64}`;
}

export function verifyPilatesPassToken(
  token: string
): { valid: true; payload: PilatesPassTokenPayload } | { valid: false; reason: string } {
  if (!token || typeof token !== "string") {
    return { valid: false, reason: "MISSING_TOKEN" };
  }
  const trimmed = token.trim();
  const parts = trimmed.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") {
    return { valid: false, reason: "MALFORMED_TOKEN" };
  }

  const [, payloadB64, providedSig] = parts;
  if (!payloadB64 || !providedSig) {
    return { valid: false, reason: "MALFORMED_TOKEN" };
  }

  const expectedSig = computeHmacSignature(`v1.${payloadB64}`);
  const providedBuf = Buffer.from(providedSig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
    return { valid: false, reason: "INVALID_SIGNATURE" };
  }

  try {
    const parsed = JSON.parse(fromBase64Url(payloadB64).toString("utf8")) as PilatesPassTokenPayload;
    if (
      parsed.v !== 1 ||
      typeof parsed.sid !== "string" ||
      !parsed.sid ||
      typeof parsed.qr !== "string" ||
      !parsed.qr ||
      typeof parsed.exp !== "number"
    ) {
      return { valid: false, reason: "INVALID_PAYLOAD" };
    }
    const nowSec = Math.floor(Date.now() / 1000);
    if (nowSec > parsed.exp) {
      return { valid: false, reason: "EXPIRED_TOKEN" };
    }
    return { valid: true, payload: parsed };
  } catch {
    return { valid: false, reason: "CORRUPT_PAYLOAD" };
  }
}

// ============================================================================
// 3. CONSULTA READ-ONLY EN SUPABASE (`alumnos` con `sede = 'pilates'`)
// ============================================================================

function getReadOnlySupabaseClient() {
  const url =
    process.env.NEXT_PUBLIC_SUPABASE_URL || "https://wjnoawmefdurqqjwqdmi.supabase.co";
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    "";
  if (!key) {
    throw new Error("Supabase credentials missing on server");
  }
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function extractPhoneCandidates(rawPhone: string | null | undefined): string[] {
  if (!rawPhone) return [];
  const raw = String(rawPhone).replace(/\u00A0/g, " ");
  const out = new Set<string>();

  const primary = normalizePhoneDigits(raw);
  if (primary.length >= 9) {
    out.add(primary.slice(-9));
  }

  // Soporte para fichas con dos teléfonos en la misma celda (ej. "611111111 / 622222222")
  const chunks = raw.split(/[\/,;|\n]+/);
  for (const chunk of chunks) {
    const d = normalizePhoneDigits(chunk);
    if (d.length >= 9) {
      out.add(d.slice(-9));
    }
  }

  // Extraer bloques de 9 dígitos españoles (6xx, 7xx, 8xx, 9xx) aunque haya texto detrás
  const compact = raw.replace(/[\s\.\-\(\)]+/g, "");
  const matches = compact.match(/(?:\+?34|0034)?([6789]\d{8})/g) || [];
  for (const m of matches) {
    const digits = m.replace(/\D/g, "").slice(-9);
    if (digits.length === 9) out.add(digits);
  }

  return Array.from(out);
}

/**
 * Acepta de forma natural para personas mayores:
 * - Los últimos 4 dígitos numéricos del DNI (ej. DNI "12345678A" -> "5678" o "X12340891" -> "0891")
 * - Los últimos 4 caracteres alfanuméricos del DNI (ej. "678A" o "0891")
 * - 4 dígitos + letra final (ej. "5678A")
 * - El DNI/NIE completo normalizado (ej. "12345678A")
 */
export function matchesPilatesDniInput(
  storedDni: string | null | undefined,
  userInput: string
): boolean {
  const cleanStored = normalizeDNI(String(storedDni || "").replace(/\u00A0/g, ""));
  const cleanInput = normalizeDNI(String(userInput || "").replace(/\u00A0/g, ""));
  if (!cleanStored || cleanStored.length < 4 || !cleanInput || cleanInput.length < 4) {
    return false;
  }

  // 1. DNI/NIE completo
  if (cleanInput.length >= 7 && cleanInput === cleanStored) {
    return true;
  }

  const storedDigits = cleanStored.replace(/\D/g, "");
  const storedLast4Digits = storedDigits.length >= 4 ? storedDigits.slice(-4) : "";
  const storedLast4Alnum = cleanStored.slice(-4);

  // 2. Exactamente 4 caracteres (solo últimos 4 números O últimos 4 alfanuméricos)
  if (cleanInput.length === 4) {
    if (storedLast4Digits && cleanInput === storedLast4Digits) return true;
    if (cleanInput === storedLast4Alnum) return true;
  }

  // 3. 5 caracteres tipo "5678A" (4 últimos números + letra final)
  if (cleanInput.length === 5 && cleanStored.endsWith(cleanInput)) {
    return true;
  }

  // 4. Si el usuario escribió todos los números sin la letra (7 u 8 dígitos exactos)
  if (cleanInput.length >= 7 && /^\d+$/.test(cleanInput) && storedDigits && cleanInput === storedDigits) {
    return true;
  }

  return false;
}

function resolveCodigoQr(row: RawPilatesRow): string {
  const direct = String(row.nfc_token || "").trim().toUpperCase();
  if (direct) return direct;
  const dir = String(row.direccion || "");
  const metaPrefix = "DF_PILATES_META:";
  const idx = dir.indexOf(metaPrefix);
  if (idx !== -1) {
    try {
      const meta = JSON.parse(dir.slice(idx + metaPrefix.length));
      if (meta && typeof meta.codigo_qr === "string" && meta.codigo_qr.trim()) {
        return meta.codigo_qr.trim().toUpperCase();
      }
    } catch {
      // ignore malformed metadata
    }
  }
  return "";
}

function formatCleanPlanLabel(planActivo: string | null | undefined): string {
  const raw = String(planActivo || "").trim();
  if (!raw) return "Pilates · Acceso 24h";
  return raw.replace(/^Solo\s+Pilates\s*[·\-–:]\s*/i, "").trim() || "Pilates · Acceso 24h";
}

function isRowInactive(row: RawPilatesRow): boolean {
  return String(row.estado || "").trim().toLowerCase() === "baja";
}

function toPublicPass(row: RawPilatesRow): PilatesPublicPass | null {
  const qr = resolveCodigoQr(row);
  if (!qr) return null;
  return {
    id: row.id,
    nombre: String(row.nombre_completo || "").trim(),
    codigo_qr: qr,
    plan: formatCleanPlanLabel(row.plan_activo),
    estado: "Activo",
  };
}

async function fetchAllPilatesRowsReadOnly(): Promise<RawPilatesRow[]> {
  const supabase = getReadOnlySupabaseClient();
  const rows: RawPilatesRow[] = [];
  const pageSize = 1000;
  let offset = 0;

  while (offset < 5000) {
    const { data, error } = await supabase
      .from("alumnos")
      .select("id, nombre_completo, telefono, dni, nfc_token, plan_activo, estado, sede, direccion")
      .eq("sede", "pilates")
      .range(offset, offset + pageSize - 1);

    if (error) {
      throw new Error(`Supabase read error: ${error.message}`);
    }
    if (!Array.isArray(data) || data.length === 0) break;
    rows.push(...(data as RawPilatesRow[]));
    if (data.length < pageSize) break;
    offset += pageSize;
  }

  return rows;
}

export type PilatesLookupResult =
  | { ok: true; pass: PilatesPublicPass; sessionToken: string }
  | { ok: false; code: "NOT_FOUND" | "INACTIVE" | "AMBIGUOUS" };

export async function lookupPilatesStudentByPhoneAndDni(
  rawPhone: string,
  rawDniLast4: string
): Promise<PilatesLookupResult> {
  const cleanPhone = normalizePhoneDigits(rawPhone).slice(-9);
  if (cleanPhone.length !== 9) {
    return { ok: false, code: "NOT_FOUND" };
  }

  const allRows = await fetchAllPilatesRowsReadOnly();
  const matched = allRows.filter((row) => {
    const phones = extractPhoneCandidates(row.telefono);
    if (!phones.includes(cleanPhone)) return false;
    return matchesPilatesDniInput(row.dni, rawDniLast4);
  });

  if (matched.length === 0) {
    return { ok: false, code: "NOT_FOUND" };
  }

  const activeMatches = matched.filter((r) => !isRowInactive(r));
  if (activeMatches.length === 0) {
    return { ok: false, code: "INACTIVE" };
  }

  // Si hubiese un caso rarísimo de colisión entre dos fichas activas, tomar el primero con QR válido
  // o devolver AMBIGUOUS si ambos tienen distinto nombre y distinto QR.
  const validPasses = activeMatches
    .map((r) => toPublicPass(r))
    .filter((p): p is PilatesPublicPass => p !== null);

  if (validPasses.length === 0) {
    return { ok: false, code: "NOT_FOUND" };
  }

  if (validPasses.length > 1) {
    // Intentar desempate si el usuario metió DNI completo exacto
    const cleanInput = normalizeDNI(rawDniLast4);
    const exactFull = activeMatches.find((r) => normalizeDNI(r.dni) === cleanInput);
    const chosen = exactFull ? toPublicPass(exactFull) : null;
    if (!chosen) {
      return { ok: false, code: "AMBIGUOUS" };
    }
    const sessionToken = signPilatesPassToken({
      studentId: chosen.id,
      codigoQr: chosen.codigo_qr,
      purpose: "session",
    });
    return { ok: true, pass: chosen, sessionToken };
  }

  const pass = validPasses[0];
  const sessionToken = signPilatesPassToken({
    studentId: pass.id,
    codigoQr: pass.codigo_qr,
    purpose: "session",
  });

  return { ok: true, pass, sessionToken };
}

export type PilatesVerifyLinkResult =
  | { ok: true; pass: PilatesPublicPass; sessionToken: string }
  | { ok: false; code: "INVALID_TOKEN" | "EXPIRED_TOKEN" | "NOT_FOUND" | "INACTIVE" };

export async function resolvePilatesPassFromToken(token: string): Promise<PilatesVerifyLinkResult> {
  const verified = verifyPilatesPassToken(token);
  if (!verified.valid) {
    return {
      ok: false,
      code: verified.reason === "EXPIRED_TOKEN" ? "EXPIRED_TOKEN" : "INVALID_TOKEN",
    };
  }

  const { sid, qr } = verified.payload;
  const supabase = getReadOnlySupabaseClient();

  // 1. Buscar primero por ID exacto en sede = 'pilates' (consulta indexada O(1))
  let row: RawPilatesRow | null = null;
  if (sid) {
    const { data, error } = await supabase
      .from("alumnos")
      .select("id, nombre_completo, telefono, dni, nfc_token, plan_activo, estado, sede, direccion")
      .eq("sede", "pilates")
      .eq("id", sid)
      .limit(1)
      .maybeSingle();

    if (!error && data) {
      row = data as RawPilatesRow;
    }
  }

  // 2. Fallback por nfc_token (código QR) si el ID fue migrado/fusionado
  if (!row && qr) {
    const { data, error } = await supabase
      .from("alumnos")
      .select("id, nombre_completo, telefono, dni, nfc_token, plan_activo, estado, sede, direccion")
      .eq("sede", "pilates")
      .eq("nfc_token", qr)
      .limit(1)
      .maybeSingle();

    if (!error && data) {
      row = data as RawPilatesRow;
    }
  }

  if (!row) {
    return { ok: false, code: "NOT_FOUND" };
  }

  if (isRowInactive(row)) {
    return { ok: false, code: "INACTIVE" };
  }

  const pass = toPublicPass(row);
  if (!pass) {
    return { ok: false, code: "NOT_FOUND" };
  }

  const sessionToken = signPilatesPassToken({
    studentId: pass.id,
    codigoQr: pass.codigo_qr,
    purpose: "session",
  });

  return { ok: true, pass, sessionToken };
}
