import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, domofonEventsWsUrl } from '../api';
import type { ChatAction, ChatHistoryMessage, ChatMessage } from '../types';
import { CheckIcon } from '../components/Icons';

interface ChatViewProps {
  active: boolean;
  onRefresh: () => Promise<void>;
  onToast: (msg: string, tone?: 'info' | 'error') => void;
}

const EXAMPLES = [
  'Mam jutro zajęcia do 16',
  'Dopisz mleko owsiane do zakupów',
  'Co kończy się dziś w lodówce?',
];

export const ChatView: React.FC<ChatViewProps> = ({ active, onRefresh, onToast }) => {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [applyingKey, setApplyingKey] = useState<string | null>(null);
  const [pendingEventId, setPendingEventId] = useState<number | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const lastServerIdRef = useRef<number>(0);
  const sessionIdRef = useRef(
    `web-chat-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, sending, active]);

  const appendAssistantHistoryMessage = useCallback((msg: ChatHistoryMessage) => {
    if (msg.id > lastServerIdRef.current) {
      lastServerIdRef.current = msg.id;
    }
    if (msg.role !== 'assistant') return;
    setMessages((prev) => {
      if (prev.some((m) => m.id === `srv-${msg.id}` || (msg.event_id && m.id === `evt-${msg.event_id}`))) {
        return prev;
      }
      const nextId = msg.event_id ? `evt-${msg.event_id}` : `srv-${msg.id}`;
      return [
        ...prev,
        {
          id: nextId,
          role: 'assistant',
          content: msg.content,
          actions: [],
          appliedActions: {},
        },
      ];
    });
    setPendingEventId((cur) => (cur && msg.event_id === cur ? null : cur));
    setSending(false);
  }, []);

  useEffect(() => {
    let ws: WebSocket | null = null;
    try {
      ws = new WebSocket(domofonEventsWsUrl());
      ws.onmessage = (ev) => {
        try {
          const data = JSON.parse(ev.data) as {
            type?: string;
            session_id?: string;
            event_id?: number;
            message?: ChatHistoryMessage;
          };
          if (
            data.type === 'agent.answer' &&
            data.session_id === sessionIdRef.current &&
            data.message
          ) {
            appendAssistantHistoryMessage({
              ...data.message,
              event_id: data.event_id ?? data.message.event_id,
            });
          }
        } catch {
          // ignore malformed WS frames
        }
      };
    } catch {
      // polling fallback handles async responses
    }
    return () => ws?.close();
  }, [appendAssistantHistoryMessage]);

  useEffect(() => {
    if (pendingEventId === null) return;
    const timer = window.setInterval(async () => {
      try {
        const res = await api.getChatHistory(sessionIdRef.current, lastServerIdRef.current);
        for (const msg of res.messages ?? []) {
          appendAssistantHistoryMessage(msg);
        }
        if (res.status === 'idle' && (res.messages?.length ?? 0) === 0) {
          setSending(false);
        }
      } catch {
        // retry on next tick
      }
    }, 1500);
    return () => window.clearInterval(timer);
  }, [pendingEventId, appendAssistantHistoryMessage]);

  async function sendText(text: string) {
    const clean = text.trim();
    if (!clean || sending) return;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: clean,
    };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInput('');
    setSending(true);

    try {
      const payload = nextHistory.slice(-10).map((m) => ({ role: m.role, content: m.content }));
      const res = await api.chat(payload, sessionIdRef.current, 'async');
      if (res.status === 'queued' && res.event_id) {
        setPendingEventId(res.event_id);
        return;
      }
      if (typeof res.reply === 'string') {
        const botMsg: ChatMessage = {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content: res.reply,
          actions: res.actions ?? [],
          appliedActions: {},
        };
        setMessages((prev) => [...prev, botMsg]);
      }
      setSending(false);
    } catch (err) {
      onToast(err instanceof ApiError ? err.message : 'Nie udało się wysłać wiadomości.', 'error');
      setSending(false);
    }
  }

  async function confirmAction(msgId: string, actionIdx: number, action: ChatAction) {
    const key = `${msgId}-${actionIdx}`;
    setApplyingKey(key);
    try {
      if (action.type === 'event') {
        await api.addEvent({
          title: action.title,
          start: action.start,
          end: action.end,
          source: 'chat',
        });
        onToast(`Dodano „${action.title}” do kalendarza.`);
      } else if (action.type === 'cancel') {
        await api.deleteEvent(action.id);
        onToast(`Odwołano „${action.title}”.`);
      } else if (action.type === 'shopping') {
        await api.addShopping([{ name: action.name, price: 0, reason: 'z czatu' }]);
        onToast(`Dodano „${action.name}” do zakupów.`);
      }
      setMessages((prev) =>
        prev.map((m) =>
          m.id === msgId
            ? { ...m, appliedActions: { ...(m.appliedActions ?? {}), [actionIdx]: 'done' } }
            : m
        )
      );
      await onRefresh();
    } catch (err) {
      onToast(err instanceof ApiError ? err.message : 'Nie udało się wykonać akcji.', 'error');
    } finally {
      setApplyingKey(null);
    }
  }

  function describeAction(a: ChatAction): { label: string; detail: string; button: string } {
    if (a.type === 'event') {
      return {
        label: `Wpis w kalendarzu: ${a.title}`,
        detail: `${a.start.replace('T', ' ')} – ${a.end.replace('T', ' ')}`,
        button: 'Dodaj do kalendarza',
      };
    }
    if (a.type === 'cancel') {
      return {
        label: `Usuń wpis: ${a.title}`,
        detail: 'Zniknie ze wspólnego planu',
        button: 'Potwierdź usunięcie',
      };
    }
    return {
      label: `Lista zakupów: ${a.name}`,
      detail: 'Nowa pozycja na liście',
      button: 'Dodaj do zakupów',
    };
  }

  return (
    <div className="view-chat">
      <div className="page-head">
        <h1 className="page-title">Czat</h1>
        <p className="page-sub">Napisz zwykłym zdaniem — zaproponuję wpis lub zakupy</p>
      </div>

      <div className="chat-thread">
        {messages.length === 0 ? (
          <div className="chat-empty">
            <p className="empty-title">W czym pomóc w domu?</p>
            <p className="empty-desc">
              Możesz wpisać nieobecność, odwołać wydarzenie albo dopisać coś do zakupów. Każdą zmianę potwierdzasz przyciskiem.
            </p>
            <div className="chip-row">
              {EXAMPLES.map((ex) => (
                <button
                  key={ex}
                  type="button"
                  className="chip"
                  onClick={() => sendText(ex)}
                >
                  {ex}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => (
            <div key={msg.id} className={`chat-bubble chat-bubble--${msg.role}`}>
              <p className="chat-text">{msg.content}</p>
              {msg.actions && msg.actions.length > 0 && (
                <div className="chat-actions">
                  {msg.actions.map((action, idx) => {
                    const info = describeAction(action);
                    const done = msg.appliedActions?.[idx] === 'done';
                    const key = `${msg.id}-${idx}`;
                    return (
                      <div key={idx} className="action-proposal">
                        <div>
                          <div className="action-title">{info.label}</div>
                          <div className="action-detail">{info.detail}</div>
                        </div>
                        {done ? (
                          <span className="action-done">
                            <CheckIcon size={14} />
                            <span>Wykonano</span>
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="btn btn--primary btn--sm"
                            disabled={applyingKey === key}
                            onClick={() => confirmAction(msg.id, idx, action)}
                          >
                            {applyingKey === key ? 'Zapisuję…' : info.button}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ))
        )}

        {sending && (
          <div className="chat-bubble chat-bubble--assistant chat-bubble--typing">
            <p className="chat-text">Piszę odpowiedź…</p>
          </div>
        )}
        <div ref={endRef} />
      </div>

      <form
        className="chat-composer"
        onSubmit={(e) => {
          e.preventDefault();
          sendText(input);
        }}
      >
        <input
          type="text"
          placeholder="np. mam jutro zajęcia do 16"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          enterKeyHint="send"
          disabled={sending}
        />
        <button type="submit" className="btn btn--primary" disabled={sending || !input.trim()}>
          Wyślij
        </button>
      </form>
    </div>
  );
};
