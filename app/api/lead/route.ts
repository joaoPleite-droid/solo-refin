import { NextResponse } from "next/server";
import { allErrors, coerceForm } from "@/lib/simular";
import { buildLeadWebhookPayload } from "@/lib/crmWebhook";

export const runtime = "nodejs";

const TRACKING_KEYS = [
  "utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "utm_id",
  "fbclid", "fbp", "fbc", "gclid", "gbraid", "wbraid", "gclsrc",
  "_gcl_aw", "_ga", "_ga_session",
  "event_id", "page_url", "referrer", "protocolo",
] as const;

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }

  const raw = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;

  // Revalida tudo no servidor: campos, formatos e regras de elegibilidade.
  const form = coerceForm(raw.form);
  const errors = allErrors(form);
  if (errors.length) {
    return NextResponse.json(
      { ok: false, error: "invalid_fields", fields: errors },
      { status: 400 },
    );
  }

  const t = (raw.tracking && typeof raw.tracking === "object" ? raw.tracking : {}) as Record<string, unknown>;
  const tracking: Record<string, string> = {};
  for (const k of TRACKING_KEYS) {
    tracking[k] = typeof t[k] === "string" ? (t[k] as string).slice(0, 500) : "";
  }

  // Protocolo com formato inválido é descartado.
  if (!/^SOLO-\d{4}-[A-Z0-9]{3,8}$/.test(tracking.protocolo)) tracking.protocolo = "";

  const meta = {
    ip: req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
    userAgent: req.headers.get("user-agent"),
  };

  const payload = buildLeadWebhookPayload(form, tracking, meta);

  const webhook = process.env.CRM_WEBHOOK_URL;

  // Sem webhook configurado: não trava a experiência do cliente.
  if (!webhook) {
    console.warn("[api/lead] CRM_WEBHOOK_URL não configurada: lead não encaminhado.");
    return NextResponse.json({ ok: true, forwarded: false });
  }

  const headers: Record<string, string> = { "Content-Type": "application/json" };
  // Token opcional do Lead Webhook (gerado em Configurações → Webhooks no CRM).
  // Sem ele configurado, o CRM aceita a requisição do mesmo jeito.
  if (process.env.CRM_WEBHOOK_TOKEN) {
    headers["Authorization"] = `Bearer ${process.env.CRM_WEBHOOK_TOKEN}`;
  }

  try {
    const res = await fetch(webhook, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      console.error("[api/lead] CRM respondeu", res.status);
      return NextResponse.json({ ok: false, error: "crm_error" }, { status: 502 });
    }

    // O CRM envia o Lead à Meta com o ID "lead_<id do lead no CRM>". Se a
    // resposta trouxer esse ID, devolvemos ao navegador para o Pixel usar o
    // mesmo event_id e a Meta contar um só Lead (deduplicação).
    let leadId = "";
    let crmKeys = "";
    try {
      const j = (await res.json()) as unknown;
      const o = (j && typeof j === "object" ? j : {}) as Record<string, unknown>;
      const nested = (v: unknown) =>
        v && typeof v === "object" ? (v as Record<string, unknown>) : {};
      crmKeys = Object.keys(o).join(",");
      const cand = [
        o.lead_id, o.leadId, o.id,
        nested(o.lead).id, nested(o.data).id, nested(o.data).lead_id,
      ].find((v) => typeof v === "string" && /^[0-9a-f-]{20,40}$/i.test(v));
      if (typeof cand === "string") leadId = cand;
    } catch {
      /* resposta sem JSON: segue sem o ID */
    }
    console.log(
      `[api/lead] CRM ok. lead_id na resposta: ${leadId ? "sim" : "nao"} (chaves: ${crmKeys || "-"})`,
    );
    return NextResponse.json({ ok: true, forwarded: true, leadId: leadId || undefined });
  } catch (err) {
    console.error("[api/lead] falha ao chamar o CRM:", (err as Error).name);
    return NextResponse.json({ ok: false, error: "crm_unreachable" }, { status: 502 });
  }
}
