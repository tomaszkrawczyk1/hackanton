import React, { useEffect, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { api } from '../../src/api';
import { useDomofon } from '../../src/DomofonContext';
import { COLORS, RADIUS } from '../../src/theme';
import { resolveMobileVariant } from '../../src/variants/registry';
import type { ChatAction, ChatMessage, DomofonRequest } from '../../src/types';

const EXAMPLES = [
  'Przyjdzie kurier, paczkę zostaw u sąsiada spod 4',
  'O 16 przyjdą koleżanki Zosi — wpuść',
  'Mam jutro zajęcia do 16',
];

const QUICK_REPLIES = [
  'Będę o 17:00',
  'Zostaw u sąsiada spod 4',
  'Zaraz schodzę',
];

export default function ChatScreenEntry() {
  const Custom = resolveMobileVariant()?.ChatScreen;
  if (Custom) return <Custom />;
  return <ChatScreen />;
}

function ChatScreen() {
  const { domofon, lastAgentAnswer, refreshAll, showToast } = useDomofon();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [queuedEventId, setQueuedEventId] = useState<number | null>(null);
  const [applyingKey, setApplyingKey] = useState<string | null>(null);
  const [questionDrafts, setQuestionDrafts] = useState<Record<number, string>>({});
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const lastServerIdRef = useRef(0);
  const sessionIdRef = useRef(
    `chat-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );

  // Receive async agent.answer from WebSocket
  useEffect(() => {
    if (!lastAgentAnswer || lastAgentAnswer.session_id !== sessionIdRef.current) return;
    const msg = lastAgentAnswer.message;
    if (msg.id <= lastServerIdRef.current) return;
    lastServerIdRef.current = msg.id;
    setMessages((prev) => [
      ...prev,
      {
        id: `a-${msg.id}`,
        serverId: msg.id,
        eventId: msg.event_id,
        role: msg.role,
        content: msg.content,
        actions: msg.actions ?? [],
        appliedActions: {},
      },
    ]);
    setQueuedEventId(null);
    setSending(false);
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 100);
  }, [lastAgentAnswer]);

  // Poll /api/chat/history as fallback while queued
  useEffect(() => {
    if (queuedEventId === null) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await api.getChatHistory(sessionIdRef.current, lastServerIdRef.current);
        if (cancelled) return;
        const incoming = (res.messages ?? []).filter(
          (m) => m.role === 'assistant' && m.id > lastServerIdRef.current
        );
        if (incoming.length > 0) {
          lastServerIdRef.current = incoming[incoming.length - 1].id;
          setMessages((prev) => [
            ...prev,
            ...incoming.map((m) => ({
              id: `a-${m.id}`,
              serverId: m.id,
              eventId: m.event_id,
              role: m.role,
              content: m.content,
              actions: m.actions ?? [],
              appliedActions: {},
            })),
          ]);
          setQueuedEventId(null);
          setSending(false);
          setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 100);
        }
      } catch {
        // Keep polling on transient error
      }
    };
    const id = setInterval(poll, 1200);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [queuedEventId]);

  const pendingQuestions = (domofon?.requests ?? []).filter(
    (r) => r.kind === 'question' && r.decision === ''
  );

  async function sendText(text: string) {
    const clean = text.trim();
    if (!clean || sending) return;
    const userMsg: ChatMessage = { id: `u-${Date.now()}`, role: 'user', content: clean };
    const next = [...messages, userMsg];
    setMessages(next);
    setInput('');
    setSending(true);
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);

    try {
      const payload = next.slice(-10).map((m) => ({ role: m.role, content: m.content }));
      const res = await api.chat(payload, sessionIdRef.current, 'async');
      if (res.status === 'queued' || (res.event_id && !res.reply)) {
        setQueuedEventId(res.event_id ?? Date.now());
      } else if (res.reply) {
        const botMsg: ChatMessage = {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content: res.reply,
          actions: res.actions ?? [],
          appliedActions: {},
        };
        setMessages((prev) => [...prev, botMsg]);
        setSending(false);
        setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 100);
      } else {
        setSending(false);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Nie udało się wysłać wiadomości.', 'error');
      setSending(false);
    }
  }

  async function confirmAction(msgId: string, idx: number, action: ChatAction) {
    const key = `${msgId}-${idx}`;
    setApplyingKey(key);
    try {
      if (action.type === 'expected') {
        await api.addExpected({
          name: action.name,
          purpose: action.purpose,
          start: action.start,
          end: action.end,
          action: action.action,
          instructions: action.instructions,
        });
        showToast(`Dodano oczekiwanego gościa: ${action.name}`);
      } else if (action.type === 'schedule') {
        await api.addSchedule({
          weekday: action.weekday,
          start: action.start,
          end: action.end,
          title: action.title,
          status: action.status,
        });
        showToast(`Dodano slot tygodniowy: ${action.title}`);
      } else if (action.type === 'domofon_reply') {
        await api.decideRequest(action.id, 'reply', action.text);
        showToast('Odpowiedź wysłana do domofonu.');
      } else if (action.type === 'event') {
        await api.addEvent({
          title: action.title,
          start: action.start,
          end: action.end,
          source: 'chat',
          status: action.status,
        });
        showToast(`Dodano do kalendarza: ${action.title}`);
      } else if (action.type === 'cancel') {
        await api.deleteEvent(action.id);
        showToast(`Odwołano: ${action.title}`);
      }
      setMessages((prev) =>
        prev.map((m) =>
          m.id === msgId
            ? { ...m, appliedActions: { ...(m.appliedActions ?? {}), [idx]: 'done' } }
            : m
        )
      );
      await refreshAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Nie udało się zapisać.', 'error');
    } finally {
      setApplyingKey(null);
    }
  }

  async function replyToDomofonQuestion(req: DomofonRequest, text: string) {
    const clean = text.trim();
    if (!clean) return;
    try {
      await api.decideRequest(req.id, 'reply', clean);
      setQuestionDrafts((p) => ({ ...p, [req.id]: '' }));
      await refreshAll();
      showToast('Odpowiedź wysłana do rozmowy domofonu.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Nie udało się odpowiedzieć.', 'error');
    }
  }

  function describeAction(a: ChatAction): { title: string; detail: string; btn: string } {
    if (a.type === 'expected') {
      const act = a.action === 'open' ? 'Otwórz drzwi' : a.action === 'leave_package' ? 'Zostaw paczkę' : 'Wiadomość';
      return {
        title: `Oczekiwany gość: ${a.name}`,
        detail: `${act} · ${a.instructions}`,
        btn: 'Zapisz w domofonie',
      };
    }
    if (a.type === 'schedule') {
      return {
        title: `Plan tygodniowy: ${a.title}`,
        detail: `${a.start}–${a.end} (${a.status === 'home' ? 'w domu' : 'poza domem'})`,
        btn: 'Dodaj slot',
      };
    }
    if (a.type === 'domofon_reply') {
      return {
        title: 'Odpowiedź do domofonu',
        detail: a.text,
        btn: 'Wyślij do domofonu',
      };
    }
    if (a.type === 'event') {
      return {
        title: `Kalendarz: ${a.title}`,
        detail: `${a.start.replace('T', ' ')} – ${a.end.replace('T', ' ')}`,
        btn: 'Dodaj wpis',
      };
    }
    if (a.type === 'cancel') {
      return {
        title: `Odwołaj: ${a.title}`,
        detail: 'Usunie wydarzenie z kalendarza',
        btn: 'Potwierdź',
      };
    }
    return {
      title: `Zakupy: ${a.name}`,
      detail: 'Nowa pozycja',
      btn: 'Dodaj',
    };
  }

  return (
    <KeyboardAvoidingView
      style={styles.screen}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={90}
    >
      {/* Live incoming questions from Domofon */}
      {pendingQuestions.length > 0 && (
        <View style={styles.liveBanner}>
          {pendingQuestions.map((req) => {
            const draft = questionDrafts[req.id] ?? '';
            return (
              <View key={req.id} style={styles.liveCard}>
                <View style={styles.liveHead}>
                  <Ionicons name="notifications" size={15} color={COLORS.soon} />
                  <Text style={styles.liveTitle}>Pytanie z domofonu</Text>
                </View>
                <Text style={styles.liveText}>{req.text}</Text>
                <View style={styles.quickRow}>
                  {QUICK_REPLIES.map((q) => (
                    <Pressable
                      key={q}
                      style={styles.quickChip}
                      onPress={() => replyToDomofonQuestion(req, q)}
                    >
                      <Text style={styles.quickChipText}>{q}</Text>
                    </Pressable>
                  ))}
                </View>
                <View style={styles.liveInputRow}>
                  <TextInput
                    style={styles.liveInput}
                    value={draft}
                    onChangeText={(t) => setQuestionDrafts((p) => ({ ...p, [req.id]: t }))}
                    placeholder="Własna odpowiedź…"
                    placeholderTextColor={COLORS.inkSubtle}
                  />
                  <Pressable
                    style={[styles.sendSmallBtn, !draft.trim() && styles.btnDisabled]}
                    disabled={!draft.trim()}
                    onPress={() => replyToDomofonQuestion(req, draft)}
                  >
                    <Text style={styles.sendSmallText}>Wyślij</Text>
                  </Pressable>
                </View>
              </View>
            );
          })}
        </View>
      )}

      <ScrollView
        ref={scrollRef}
        style={styles.thread}
        contentContainerStyle={styles.threadContent}
        keyboardShouldPersistTaps="handled"
      >
        {messages.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyTitle}>Asystent Domownika</Text>
            <Text style={styles.emptySub}>
              Napisz zwykłym zdaniem o kurierze, gościach albo planie dnia. Każdą akcję zatwierdzasz kartą.
            </Text>
            <View style={styles.examplesCol}>
              {EXAMPLES.map((ex) => (
                <Pressable key={ex} style={styles.exampleChip} onPress={() => sendText(ex)}>
                  <Text style={styles.exampleText}>{ex}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        ) : (
          messages.map((msg) => (
            <View
              key={msg.id}
              style={[
                styles.bubble,
                msg.role === 'user' ? styles.bubbleUser : styles.bubbleBot,
              ]}
            >
              <Text style={[styles.bubbleText, msg.role === 'user' && styles.bubbleTextUser]}>
                {msg.content}
              </Text>
              {msg.actions && msg.actions.length > 0 && (
                <View style={styles.actionsWrap}>
                  {msg.actions.map((action, idx) => {
                    const info = describeAction(action);
                    const done = msg.appliedActions?.[idx] === 'done';
                    const key = `${msg.id}-${idx}`;
                    return (
                      <View key={idx} style={styles.actionCard}>
                        <Text style={styles.actionTitle}>{info.title}</Text>
                        <Text style={styles.actionDetail}>{info.detail}</Text>
                        {done ? (
                          <View style={styles.doneRow}>
                            <Ionicons name="checkmark-circle" size={16} color={COLORS.fresh} />
                            <Text style={styles.doneText}>Zapisano</Text>
                          </View>
                        ) : (
                          <Pressable
                            style={styles.confirmBtn}
                            disabled={applyingKey === key}
                            onPress={() => confirmAction(msg.id, idx, action)}
                          >
                            <Text style={styles.confirmBtnText}>
                              {applyingKey === key ? 'Zapisuję…' : info.btn}
                            </Text>
                          </Pressable>
                        )}
                      </View>
                    );
                  })}
                </View>
              )}
            </View>
          ))
        )}

        {sending && (
          <View style={[styles.bubble, styles.bubbleBot]}>
            <Text style={styles.bubbleText}>Piszę odpowiedź…</Text>
          </View>
        )}
      </ScrollView>

      <View style={styles.composer}>
        <TextInput
          style={styles.composerInput}
          value={input}
          onChangeText={setInput}
          placeholder="np. przyjdzie kurier, zostaw u sąsiada spod 4"
          placeholderTextColor={COLORS.inkSubtle}
          onSubmitEditing={() => sendText(input)}
          returnKeyType="send"
        />
        <Pressable
          style={[styles.sendBtn, (!input.trim() || sending) && styles.btnDisabled]}
          disabled={!input.trim() || sending}
          onPress={() => sendText(input)}
        >
          <Ionicons name="send" size={18} color="#ffffff" />
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: COLORS.bgApp },
  liveBanner: {
    padding: 12,
    paddingBottom: 4,
    gap: 8,
  },
  liveCard: {
    backgroundColor: COLORS.soonSoft,
    borderWidth: 1,
    borderColor: '#eab308',
    borderRadius: RADIUS.md,
    padding: 12,
    gap: 8,
  },
  liveHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  liveTitle: { fontSize: 13, fontWeight: '800', color: COLORS.soon },
  liveText: { fontSize: 14, fontWeight: '600', color: COLORS.ink },
  quickRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  quickChip: {
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  quickChipText: { fontSize: 12, fontWeight: '700', color: COLORS.accentStrong },
  liveInputRow: { flexDirection: 'row', gap: 8 },
  liveInput: {
    flex: 1,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 10,
    paddingVertical: 7,
    fontSize: 14,
    color: COLORS.ink,
  },
  sendSmallBtn: {
    backgroundColor: COLORS.accent,
    paddingHorizontal: 12,
    borderRadius: RADIUS.sm,
    justifyContent: 'center',
  },
  sendSmallText: { color: '#ffffff', fontWeight: '700', fontSize: 13 },
  thread: { flex: 1 },
  threadContent: { padding: 16, gap: 12 },
  emptyBox: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 18,
    gap: 10,
  },
  emptyTitle: { fontSize: 17, fontWeight: '800', color: COLORS.ink },
  emptySub: { fontSize: 14, color: COLORS.inkMuted, lineHeight: 20 },
  examplesCol: { gap: 8, marginTop: 4 },
  exampleChip: {
    backgroundColor: COLORS.surfaceTint,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    borderRadius: RADIUS.md,
    padding: 12,
  },
  exampleText: { fontSize: 14, fontWeight: '600', color: COLORS.accentStrong },
  bubble: {
    maxWidth: '88%',
    borderRadius: RADIUS.lg,
    padding: 13,
    gap: 10,
  },
  bubbleUser: {
    alignSelf: 'flex-end',
    backgroundColor: COLORS.accent,
  },
  bubbleBot: {
    alignSelf: 'flex-start',
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  bubbleText: { fontSize: 15, color: COLORS.ink, lineHeight: 21 },
  bubbleTextUser: { color: '#ffffff' },
  actionsWrap: { gap: 8 },
  actionCard: {
    backgroundColor: COLORS.surfaceTint,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    padding: 12,
    gap: 6,
  },
  actionTitle: { fontSize: 14, fontWeight: '800', color: COLORS.ink },
  actionDetail: { fontSize: 13, color: COLORS.inkMuted },
  confirmBtn: {
    marginTop: 4,
    backgroundColor: COLORS.accent,
    borderRadius: RADIUS.sm,
    paddingVertical: 9,
    alignItems: 'center',
  },
  confirmBtnText: { color: '#ffffff', fontSize: 13, fontWeight: '700' },
  doneRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 4 },
  doneText: { fontSize: 13, fontWeight: '700', color: COLORS.fresh },
  composer: {
    flexDirection: 'row',
    gap: 8,
    padding: 12,
    backgroundColor: COLORS.surface,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  composerInput: {
    flex: 1,
    backgroundColor: COLORS.surfaceTint,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    color: COLORS.ink,
  },
  sendBtn: {
    width: 44,
    height: 44,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnDisabled: { opacity: 0.45 },
});
