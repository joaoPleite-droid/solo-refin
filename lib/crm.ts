import type { FormState, buildCrmPayload } from "./simular";
import { ATTRIBUTION_KEYS, type Tracking } from "./tracking";

export type LeadPayload = {
  /** Estado bruto do formulário (o servidor revalida a partir dele). */
  form: FormState;
  /** Dados já normalizados (dígitos, números, booleanos) no formato do CRM. */
  data: ReturnType<typeof buildCrmPayload>;
  /** UTMs, fbclid, _fbp, _fbc, event_id e protocolo. */
  tracking: Tracking;
};

/**
 * Envia o lead ao CRM. O envio passa por /api/lead, que revalida tudo no
 * servidor e encaminha ao CRM_WEBHOOK_URL (configure no .env.local).
 */
export async function submitLeadToCRM(
  payload: LeadPayload,
): Promise<{ ok: boolean; leadId?: string }> {
  try {
    // Atribuição em formato plano (na raiz) e também aninhada em `tracking`.
    const flat: Record<string, string> = {
      event_id: payload.tracking.event_id,
      protocolo: payload.tracking.protocolo,
    };
    for (const k of ATTRIBUTION_KEYS) flat[k] = payload.tracking[k];
    const res = await fetch("/api/lead", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...flat, ...payload }),
    });
    if (!res.ok) return { ok: false };
    let leadId: string | undefined;
    try {
      const j = (await res.json()) as { leadId?: unknown };
      if (typeof j.leadId === "string") leadId = j.leadId;
    } catch {
      /* sem corpo JSON: segue sem o ID */
    }
    return { ok: true, leadId };
  } catch {
    return { ok: false };
  }
}
