"use client";

import { useEffect } from "react";
import { captureTracking } from "@/lib/tracking";

/**
 * Captura UTMs, fbclid, gclid e cookies de atribuição assim que qualquer página
 * abre (os anúncios podem cair em / ou em /simular) e guarda na sessão
 * (sessionStorage: solo_attribution_data). Roda de novo após 1,5 s para pegar
 * cookies criados de forma assíncrona pelo Pixel e pelo Analytics.
 */
export default function TrackingProvider() {
  useEffect(() => {
    captureTracking();
    const id = window.setTimeout(captureTracking, 1500);
    return () => window.clearTimeout(id);
  }, []);
  return null;
}
