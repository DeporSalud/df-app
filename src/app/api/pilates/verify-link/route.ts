import { NextRequest, NextResponse } from "next/server";
import {
  checkVerifyRateLimit,
  extractClientIp,
  resolvePilatesPassFromToken,
} from "@/lib/pilatesPassServer";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate",
  Pragma: "no-cache",
};

export async function POST(req: NextRequest) {
  try {
    const ip = extractClientIp(req.headers);
    const limit = checkVerifyRateLimit(ip);
    if (!limit.allowed) {
      return NextResponse.json(
        {
          ok: false,
          code: "RATE_LIMITED",
          error: "Demasiadas solicitudes seguidas. Espera un momento e inténtalo de nuevo.",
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

    const body = await req.json().catch(() => null);
    const token = typeof body?.token === "string" ? body.token.trim() : "";

    if (!token || token.length > 1024) {
      return NextResponse.json(
        {
          ok: false,
          code: "INVALID_TOKEN",
          error: "El enlace de acceso no es válido. Entra con tu teléfono y los últimos 4 números de tu DNI.",
        },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const result = await resolvePilatesPassFromToken(token);

    if (!result.ok) {
      if (result.code === "INACTIVE") {
        return NextResponse.json(
          {
            ok: false,
            code: "INACTIVE",
            error:
              "Tu ficha aparece inactiva en este momento. Consulta en recepción de ezg pilates.",
          },
          { status: 403, headers: NO_STORE_HEADERS }
        );
      }

      if (result.code === "EXPIRED_TOKEN") {
        return NextResponse.json(
          {
            ok: false,
            code: "EXPIRED_TOKEN",
            error:
              "Este enlace ha caducado. Puedes acceder igualmente con tu teléfono y los últimos 4 números del DNI.",
          },
          { status: 401, headers: NO_STORE_HEADERS }
        );
      }

      return NextResponse.json(
        {
          ok: false,
          code: result.code,
          error:
            "El enlace no es válido o ya no está activo. Accede con tu teléfono y los últimos 4 números de tu DNI.",
        },
        { status: 401, headers: NO_STORE_HEADERS }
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
    console.error("[POST /api/pilates/verify-link] Error:", err);
    return NextResponse.json(
      {
        ok: false,
        code: "SERVER_ERROR",
        error: "No pudimos verificar tu pase ahora mismo. Inténtalo de nuevo en unos segundos.",
      },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
