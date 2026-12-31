import { useEffect, useState } from 'react';
import { autoSendBlockedReason } from '@/core';
import { useSettings } from './data';

/** Situação do envio automático agora (atualiza a cada 15 s). */
export function useAutoSendStatus() {
  const s = useSettings();
  const [st, setSt] = useState<{ reason: string | null; waOpen: boolean | null }>({ reason: null, waOpen: null });
  useEffect(() => {
    let alive = true;
    const load = async () => {
      const reason = await autoSendBlockedReason();
      let waOpen: boolean | null = null;
      if (typeof chrome !== 'undefined' && chrome.tabs?.query) waOpen = (await chrome.tabs.query({ url: 'https://web.whatsapp.com/*' })).length > 0;
      if (alive) setSt({ reason, waOpen });
    };
    load();
    const t = setInterval(load, 15_000);
    return () => { alive = false; clearInterval(t); };
  }, [s.autoSend, s.businessHours, s.quietHours, s.sending]);
  return { enabled: s.autoSend.enabled, ...st, settings: s };
}
