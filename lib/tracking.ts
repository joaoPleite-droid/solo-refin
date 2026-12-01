// Captura de atribuição (Meta Ads) no navegador.

export type Tracking = {
  utm_source: string;
  utm_medium: string;
  utm_campaign: string;
  utm_content: string;
  utm_term: string;
  utm_id: string;
  fbclid: string;
  fbp: string;
  fbc: string;
  /** Google Ads: identificadores de clique e cookie de conversão. */
  gclid: string;
  gbraid: string;
  wbraid: string;
  gclsrc: string;
  _gcl_aw: string;
  /** Google Analytics 4: client id (_ga) e cookie de sessão (_ga_<ID>). */
  _ga: string;
  _ga_session: string;
  /** Mesmo ID para o Pixel (navegador) e a API de Conversões (servidor): deduplica o evento. */
  event_id: string;
  page_url: string;
  referrer: string;
  /** Preenchido no envio final: #SOLO-AAAA-XXXXX. */
  protocolo: string;
};

declare global {
  interface Window {
    fbq?: (...args: unknown[]) => void;
  }
}

const KEYS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
  "utm_id",
  "fbclid",
  "gclid",
  "gbraid",
  "wbraid",
  "gclsrc",
] as const;

/** Campos de atribuição enviados ao CRM (planos e dentro de `tracking`). */
export const ATTRIBUTION_KEYS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
  "utm_id",
  "fbclid",
  "fbp",
  "fbc",
  "gclid",
  "gbraid",
  "wbraid",
  "gclsrc",
  "_gcl_aw",
  "_ga",
  "_ga_session",
] as const;

const STORE = "solo_attribution_data";
const EVENT_ID = "solo_event_id_v1";

function readCookie(name: string) {
  const m = document.cookie.match(
    new RegExp("(?:^|; )" + name.replace(/[.$?*|{}()[\]\\/+^]/g, "\\$&") + "=([^;]*)"),
  );
  return m ? decodeURIComponent(m[1]) : "";
}

function safeStorage() {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function uuid() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return "ev-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
}

/**
 * Lê UTMs/fbclid da URL (e guarda na sessão: o primeiro contato vence, mesmo
 * que o usuário navegue), mais os cookies _fbp/_fbc e um event_id por sessão.
 */
export function captureTracking(): Tracking {
  const store = safeStorage();
  let saved: Partial<Tracking> = {};
  try {
    saved = JSON.parse(store?.getItem(STORE) ?? "{}");
  } catch {
    saved = {};
  }

  const params = new URLSearchParams(window.location.search);
  const t: Record<string, string> = {};
  for (const k of KEYS) t[k] = params.get(k) || (saved[k] ?? "");

  // Meta: o cookie vence; sem ele, monta o _fbc oficial a partir do fbclid,
  // preservando o carimbo de tempo do primeiro clique; senão, usa o da sessão.
  const fbp = readCookie("_fbp") || (saved.fbp ?? "");
  let fbc = readCookie("_fbc");
  if (!fbc) {
    const urlFbclid = params.get("fbclid");
    if (urlFbclid) {
      fbc =
        saved.fbc && saved.fbc.endsWith(`.${urlFbclid}`)
          ? saved.fbc
          : `fb.1.${Date.now()}.${urlFbclid}`;
    } else {
      fbc = saved.fbc ?? "";
    }
  }

  // Google Ads: gclid da URL ou, se faltar, a última parte do cookie _gcl_aw
  // (formato GCL.<timestamp>.<gclid>).
  const gclAw = readCookie("_gcl_aw") || (saved._gcl_aw ?? "");
  const gclidFromCookie = gclAw ? (gclAw.split(".").pop() ?? "") : "";
  const gclid = params.get("gclid") || gclidFromCookie || (saved.gclid ?? "");

  // GA4: client id (_ga) e o cookie de sessão, que se chama _ga_<ID do fluxo>.
  const ga = readCookie("_ga") || (saved._ga ?? "");
  let gaSession = "";
  for (const part of document.cookie.split("; ")) {
    const eq = part.indexOf("=");
    const name = eq === -1 ? part : part.slice(0, eq);
    if (name.startsWith("_ga_")) {
      try {
        gaSession = decodeURIComponent(part.slice(eq + 1));
      } catch {
        gaSession = part.slice(eq + 1);
      }
      break;
    }
  }
  gaSession = gaSession || (saved._ga_session ?? "");

  let eventId = store?.getItem(EVENT_ID) ?? "";
  if (!eventId) {
    eventId = uuid();
    try {
      store?.setItem(EVENT_ID, eventId);
    } catch {
      /* sem storage: segue só com o ID em memória */
    }
  }

  const out: Tracking = {
    utm_source: t.utm_source,
    utm_medium: t.utm_medium,
    utm_campaign: t.utm_campaign,
    utm_content: t.utm_content,
    utm_term: t.utm_term,
    utm_id: t.utm_id,
    fbclid: t.fbclid,
    fbp,
    fbc,
    gclid,
    gbraid: t.gbraid,
    wbraid: t.wbraid,
    gclsrc: t.gclsrc,
    _gcl_aw: gclAw,
    _ga: ga,
    _ga_session: gaSession,
    event_id: eventId,
    page_url: window.location.href,
    referrer: document.referrer,
    protocolo: "",
  };

  try {
    store?.setItem(STORE, JSON.stringify(out));
  } catch {
    /* ignora */
  }
  return out;
}

/** Protocolo exibido no comprovante: SOLO-2026-A7K2P (a exibição acrescenta o "#"). */
export function makeProtocol() {
  const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint32Array(5);
  crypto.getRandomValues(bytes);
  let s = "";
  for (const n of bytes) s += A[n % A.length];
  return `SOLO-${new Date().getFullYear()}-${s}`;
}
