import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { sendCapiEvent } from "@/lib/metaCapi";

export const runtime = "nodejs";

/**
 * Webhook de retorno do CRM → Meta Conversions API.
 * O CRM chama este endpoint quando um lead muda de etapa; aqui a etapa vira um
 * evento offline na Meta. Proteção: CRM_WEBHOOK_SECRET no header
 * `x-webhook-secret` ou na query `?secret=`.
 */

const STAGES: Record<string, string> = {
  // Aprovação
  aprovado: "SubmitApplication",
  approved: "SubmitApplication",
  proposta_aprovada: "SubmitApplication",
  // Contrato pago / ganho
  pago: "Purchase",
  won: "Purchase",
  ganho: "Purchase",
  contrato_pago: "Purchase",
  liquidado: "Purchase",
  // Recusado / perdido
  recusado: "CRM_Rejected",
  lost: "CRM_Rejected",
  perdido: "CRM_Rejected",
};

const normStage = (v: string) =>
  v
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);

/** Primeiro valor de texto/número encontrado entre as chaves, nos objetos dados. */
function pick(sources: Record<string, unknown>[], keys: string[]): string {
  for (const s of sources) {
    for (const k of keys) {
      const v = s[k];
      if (typeof v === "string" && v.trim()) return v.trim();
      if (typeof v === "number" && Number.isFinite(v)) return String(v);
    }
  }
  return "";
}

/** "R$ 50.000,00", "50000.5" ou 50000 → número. */
function parseMoney(v: string): number | undefined {
  if (!v) return undefined;
  const s = v.replace(/[^\d.,-]/g, "");
  if (!s) return undefined;
  const n = s.includes(",")
    ? Number(s.replace(/\./g, "").replace(",", "."))
    : Number(s);
  return Number.isFinite(n) ? n : undefined;
}

function secretOk(req: Request) {
  const expected = process.env.CRM_WEBHOOK_SECRET;
  if (!expected) return false;
  const url = new URL(req.url);
  const given = req.headers.get("x-webhook-secret") ?? url.searchParams.get("secret") ?? "";
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(req: Request) {
  if (!process.env.CRM_WEBHOOK_SECRET) {
    console.error("[webhooks/crm] CRM_WEBHOOK_SECRET não configurada: endpoint desativado.");
    return NextResponse.json({ ok: false, error: "not_configured" }, { status: 503 });
  }
  if (!secretOk(req)) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  const root = isObj(body) ? body : {};
  const lead = isObj(root.lead) ? root.lead : isObj(root.contact) ? root.contact : {};
  const data = isObj(root.data) ? root.data : {};
  const tracking = isObj(root.tracking)
    ? root.tracking
    : isObj(lead.tracking)
      ? lead.tracking
      : {};
  const sources = [root, lead, data, tracking];

  // Etapa do funil (o CRM pode chamá-la de etapa, stage ou status).
  const stageRaw = pick(sources, [
    "etapa", "stage", "stage_name", "new_stage", "status", "etapa_atual",
  ]);
  const eventName = STAGES[normStage(stageRaw)];
  if (!eventName) {
    // Etapa que não gera evento: responde 200 para o CRM não ficar reenviando.
    return NextResponse.json({ ok: true, ignored: true, stage: stageRaw || null });
  }

  const leadId = pick(sources, ["lead_id", "leadId", "id", "protocolo", "event_id"]);
  const email = pick(sources, ["email", "e-mail"]);
  const phone = pick(sources, ["telefone", "phone", "celular", "whatsapp"]);
  const name = pick(sources, ["nome", "name", "full_name"]);

  const value = parseMoney(
    pick(sources, ["valorCredito", "valor_credito", "valor", "value", "amount"]),
  );

  const custom: Record<string, unknown> = {};
  if (eventName !== "CRM_Rejected") {
    if (value === undefined) {
      return NextResponse.json({ ok: false, error: "missing_value" }, { status: 422 });
    }
    custom.value = value;
    custom.currency = "BRL";
  }

  const result = await sendCapiEvent({
    eventName,
    // Estável por lead+evento: reenvio do mesmo webhook não duplica a conversão.
    eventId: `${eventName}-${leadId || email || phone || "sem-id"}`,
    user: {
      email,
      phone,
      name,
      city: pick(sources, ["cidade", "city"]),
      state: pick(sources, ["uf", "estado", "state"]),
      fbc: pick(sources, ["fbc"]),
      fbp: pick(sources, ["fbp"]),
      externalId: leadId || pick(sources, ["protocolo"]) || undefined,
    },
    customData: custom,
  });

  if (!result.ok) {
    console.error("[webhooks/crm] Meta CAPI falhou:", result.status ?? result.error);
    const notConfigured = result.error === "missing_access_token";
    return NextResponse.json(
      { ok: false, error: notConfigured ? "capi_not_configured" : "capi_error" },
      { status: notConfigured ? 503 : 502 },
    );
  }
  return NextResponse.json({ ok: true, event: eventName });
}
