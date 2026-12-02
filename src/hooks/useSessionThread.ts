import { useCallback, useEffect, useRef, useState } from 'react';

import type { MessageView, SessionDetail, SessionSummary } from '@/domain/types';
import { normalizeError } from '@/lib/errors';
import { appService } from '@/services/app-service';
import { useApp } from '@/store';

export function useSessionThread(sessionId: string) {
  const [detail, setDetail] = useState<SessionDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const toast = useApp((state) => state.toast);
  const refreshLibrary = useApp((state) => state.refreshLibrary);
  const mountedRef = useRef(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const next = await appService.getSession(sessionId);
      if (mountedRef.current) setDetail(next);
    } catch (err) {
      if (mountedRef.current) setError(normalizeError(err).message);
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [sessionId]);

  useEffect(() => {
    mountedRef.current = true;
    void load();
    return () => {
      mountedRef.current = false;
    };
  }, [load]);

  const send = useCallback(
    async (text: string): Promise<boolean> => {
      const trimmed = text.trim();
      if (!trimmed || sending) return false;
      setSending(true);
      try {
        await appService.sendSessionMessage({
          sessionId,
          content: trimmed,
          consent: (preview) => useApp.getState().requestCloudConsent(preview),
          callbacks: {
            onTurnCreated: ({ userMessage, assistantMessage }) => {
              if (!mountedRef.current) return;
              setDetail((current) => {
                if (!current || current.session.id !== sessionId) return current;
                return {
                  ...current,
                  messages: [...current.messages, userMessage, assistantMessage],
                };
              });
            },
            onDelta: (assistantMessageId, accumulated) => {
              if (!mountedRef.current) return;
              setDetail((current) => {
                if (!current || current.session.id !== sessionId) return current;
                return {
                  ...current,
                  messages: current.messages.map((m) =>
                    m.id === assistantMessageId ? { ...m, content: accumulated } : m,
                  ),
                };
              });
            },
            onFinished: (finalMsg: MessageView) => {
              if (!mountedRef.current) return;
              setDetail((current) => {
                if (!current || current.session.id !== sessionId) return current;
                return {
                  ...current,
                  messages: current.messages.map((m) =>
                    m.id === finalMsg.id ? finalMsg : m,
                  ),
                };
              });
            },
          },
        });
        await refreshLibrary();
        return true;
      } catch (err) {
        const normalized = normalizeError(err);
        if (normalized.code !== 'cloud_consent_required') {
          toast('error', '发送未完成', normalized.message);
        }
        return false;
      } finally {
        if (mountedRef.current) setSending(false);
      }
    },
    [refreshLibrary, sending, sessionId, toast],
  );

  const abort = useCallback(() => {
    appService.abortRequest(`session:${sessionId}`);
  }, [sessionId]);

  const patchSession = useCallback((session: SessionSummary) => {
    setDetail((current) => (current ? { ...current, session } : current));
  }, []);

  return { detail, loading, error, sending, send, abort, refresh: load, patchSession };
}
