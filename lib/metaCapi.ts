// Envio de eventos server-side para a Meta Conversions API (CAPI).
// Só no servidor: usa META_CAPI_ACCESS_TOKEN. Nunca importar em código de cliente.

import { createHash } from "node:crypto";
import { PIXEL_ID } from "./metaPixel";

export type CapiUser = {
  email?: string;
  phone?: string;
  name?: string;
  city?: string;
  state?: string;
  fbc?: string;
  fbp?: string;
  externalId?: string;
};

export type CapiEvent = {
  eventName: string;
  /** ID estável: a Meta descarta o duplicado se o CRM reenviar o mesmo webhook. */
  eventId: string;
  user: CapiUser;
  customData?: Record<string, unknown>;
};

const sha256 = (v: string) => createHash("sha256").update(v).digest("hex");

/** Normaliza (minúsculas, sem acento nem espaços nas pontas) e aplica SHA-256. */
const norm = (v: string) =>
  v
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .trim()
    .toLowerCase();

function hashed(v: string | undefined, extra?: (s: string) => string) {
  if (!v) return undefined;
  let s = norm(v);
  if (extra) s = extra(s);
  return s ? [sha256(s)] : undefined;
}

export function buildUserData(u: CapiUser) {
  const parts = (u.name ?? "").trim().split(/\s+/).filter(Boolean);
  const first = parts[0];
  const last = parts.length > 1 ? parts[parts.length - 1] : undefined;

  const phoneDigits = (u.phone ?? "").replace(/\D/g, "");
  // Telefone com DDI 55 (se o CRM mandou só DDD + número, acrescenta).
  const phone = phoneDigits
    ? phoneDigits.startsWith("55") && phoneDigits.length >= 12
      ? phoneDigits
      : `55${phoneDigits}`
    : "";

  const data: Record<string, unknown> = {
    em: hashed(u.email),
    ph: phone ? [sha256(phone)] : undefined,
    fn: hashed(first),
    ln: hashed(last),
    // Cidade sem espaços/pontuação; estado em 2 letras minúsculas.
    ct: hashed(u.city, (s) => s.replace(/[^a-z]/g, "")),
    st: hashed(u.state, (s) => s.replace(/[^a-z]/g, "").slice(0, 2)),
    country: [sha256("br")],
    // fbc, fbp e external_id seguem como vieram (a Meta não quer fbc/fbp com hash).
    fbc: u.fbc || undefined,
    fbp: u.fbp || undefined,
    external_id: u.externalId ? [u.externalId] : undefined,
  };
  for (const k of Object.keys(data)) if (data[k] === undefined) delete data[k];
  return data;
}

export async function sendCapiEvent(
  ev: CapiEvent,
): Promise<{ ok: boolean; status?: number; error?: string }> {
  const token = process.env.META_CAPI_ACCESS_TOKEN;
  if (!token) return { ok: false, error: "missing_access_token" };

  const body: Record<string, unknown> = {
    data: [
      {
        event_name: ev.eventName,
        event_time: Math.floor(Date.now() / 1000),
        event_id: ev.eventId,
        action_source: "system_generated",
        user_data: buildUserData(ev.user),
        custom_data: ev.customData ?? {},
      },
    ],
  };
  // Opcional: código de teste do Gerenciador de Eventos (não afeta a produção).
  if (process.env.META_CAPI_TEST_EVENT_CODE) {
    body.test_event_code = process.env.META_CAPI_TEST_EVENT_CODE;
  }

  // Não registrar a URL em logs: ela leva o token.
  const url = `https://graph.facebook.com/v21.0/${PIXEL_ID}/events?access_token=${encodeURIComponent(token)}`;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    return res.ok ? { ok: true, status: res.status } : { ok: false, status: res.status };
  } catch (err) {
    return { ok: false, error: (err as Error).name };
  }
}
