import { NextRequest, NextResponse } from "next/server";
import { normalizeDNI, normalizePhoneDigits } from "@/lib/identityUtils";
import {
  checkLookupRateLimit,
  extractClientIp,
  lookupPilatesStudentByPhoneAndDni,
  recordFailedLookupAttempt,
} from "@/lib/pilatesPassServer";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate",
  Pragma: "no-cache",
};

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    const rawPhone = typeof body?.phone === "string" ? body.phone : "";
    const rawDniLast4 = typeof body?.dniLast4 === "string" ? body.dniLast4 : "";

    const cleanPhone = normalizePhoneDigits(rawPhone).slice(-9);
    const cleanDni = normalizeDNI(rawDniLast4);
    const ip = extractClientIp(req.headers);

    const limit = checkLookupRateLimit(ip, cleanPhone);
    if (!limit.allowed) {
      return NextResponse.json(
        {
          ok: false,
          code: "RATE_LIMITED",
          error:
            "Has hecho demasiados intentos seguidos. Espera unos minutos o pide tu enlace directo en recepción de ezg pilates.",
        },
        {
          status: 429,
          headers: {
            ...NO_STORE_HEADERS,
            "Retry-After": String(limit.retryAfterSec),
          },
        }
      );
    }

    if (cleanPhone.length !== 9) {
      return NextResponse.json(
        {
          ok: false,
          code: "INVALID_INPUT",
          error: "Escribe tu teléfono móvil completo (9 dígitos).",
        },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    if (cleanDni.length < 4 || cleanDni.length > 15) {
      return NextResponse.json(
        {
          ok: false,
          code: "INVALID_INPUT",
          error: "Escribe los últimos 4 números de tu DNI (o tu DNI completo).",
        },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const result = await lookupPilatesStudentByPhoneAndDni(cleanPhone, cleanDni);

    if (!result.ok) {
      recordFailedLookupAttempt(ip, cleanPhone);

      if (result.code === "INACTIVE") {
        return NextResponse.json(
          {
            ok: false,
            code: "INACTIVE",
            error:
              "Tu ficha figura actualmente inactiva. Consulta en recepción de ezg pilates para reactivar tu pase.",
          },
          { status: 403, headers: NO_STORE_HEADERS }
        );
      }

      if (result.code === "AMBIGUOUS") {
        return NextResponse.json(
          {
            ok: false,
            code: "AMBIGUOUS",
            error:
              "Hay más de una ficha con ese teléfono y terminación. Escribe tu DNI completo para abrir tu pase.",
          },
          { status: 409, headers: NO_STORE_HEADERS }
        );
      }

      return NextResponse.json(
        {
          ok: false,
          code: "NOT_FOUND",
          error:
            "No encontramos ninguna ficha con ese teléfono y DNI. Revisa los números o consulta en recepción de ezg pilates.",
        },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }

    return NextResponse.json(
      {
        ok: true,
        pass: result.pass,
        sessionToken: result.sessionToken,
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    console.error("[POST /api/pilates/lookup] Error:", err);
    return NextResponse.json(
      {
        ok: false,
        code: "SERVER_ERROR",
        error: "No pudimos comprobar tu ficha en este momento. Inténtalo de nuevo en unos segundos.",
      },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
