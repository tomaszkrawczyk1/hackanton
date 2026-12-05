import React, { useState } from 'react';
import {
  Modal,
  Pressable,
  RefreshControl,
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
import type { DomofonExpectedAction, DomofonRequest, DomofonVisit } from '../../src/types';

function formatUnixTime(sec: number): string {
  return new Date(sec * 1000).toLocaleTimeString('pl-PL', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatUnixDayTime(sec: number): string {
  return new Date(sec * 1000).toLocaleString('pl-PL', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatExpectedWindow(startSec: number, endSec: number): string {
  const startDay = new Date(startSec * 1000).toLocaleDateString('pl-PL');
  const endDay = new Date(endSec * 1000).toLocaleDateString('pl-PL');
  if (startDay === endDay) {
    return `${formatUnixTime(startSec)}–${formatUnixTime(endSec)}`;
  }
  return `${formatUnixDayTime(startSec)} – ${formatUnixDayTime(endSec)}`;
}

function actionLabel(action: DomofonExpectedAction): string {
  if (action === 'open') return 'Otwórz drzwi';
  if (action === 'leave_package') return 'Zostaw paczkę';
  return 'Wiadomość';
}

export default function DomofonScreenEntry() {
  const Custom = resolveMobileVariant()?.DomofonScreen;
  if (Custom) return <Custom />;
  return <DomofonScreen />;
}

function DomofonScreen() {
  const { domofon, appState, refreshAll, showToast } = useDomofon();
  const [refreshing, setRefreshing] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [replyDrafts, setReplyDrafts] = useState<Record<number, string>>({});
  const [expandedVisitId, setExpandedVisitId] = useState<number | null>(null);
  const [addOpen, setAddOpen] = useState(false);

  // Add expected visitor form
  const [expName, setExpName] = useState('');
  const [expPurpose, setExpPurpose] = useState('');
  const [expAction, setExpAction] = useState<DomofonExpectedAction>('open');
  const [expInstr, setExpInstr] = useState('');

  const pendingRequests = (domofon?.requests ?? []).filter((r) => r.decision === '');
  const visits = domofon?.visits ?? [];
  const activeVisit = visits.find((v) => v.ended === 0 && v.opened === 0);
  const expected = domofon?.expected_visitors ?? [];
  const meId = appState?.me.id ?? 1;

  async function onRefresh() {
    setRefreshing(true);
    await refreshAll();
    setRefreshing(false);
  }

  async function handleRequestDecision(
    req: DomofonRequest,
    decision: 'reply' | 'accept' | 'reject' | 'open',
    text?: string
  ) {
    setBusyKey(`req-${req.id}-${decision}`);
    try {
      await api.decideRequest(req.id, decision, text);
      await refreshAll();
      if (decision === 'open') showToast('Drzwi otwarte zdalnie.');
      else if (decision === 'accept') showToast('Połączenie odebrane.');
      else if (decision === 'reject') showToast('Prośba odrzucona.');
      else showToast('Odpowiedź wysłana do domofonu.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Błąd wykonania akcji.', 'error');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleRemoteOpen(visit: DomofonVisit) {
    setBusyKey(`open-${visit.id}`);
    try {
      await api.openVisitDoor(visit.id);
      await refreshAll();
      showToast('Drzwi otwarte zdalnie!');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Nie udało się otworzyć drzwi.', 'error');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleDeleteExpected(id: number) {
    setBusyKey(`del-exp-${id}`);
    try {
      await api.deleteExpected(id);
      await refreshAll();
      showToast('Usunięto oczekiwanego gościa.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Nie udało się usunąć.', 'error');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleAddExpected() {
    if (!expName.trim()) {
      showToast('Podaj nazwę gościa lub firmy.', 'error');
      return;
    }
    const today = appState?.today ?? new Date().toISOString().slice(0, 10);
    setBusyKey('add-exp');
    try {
      await api.addExpected({
        name: expName.trim(),
        purpose: expPurpose.trim() || 'Zapowiedziana wizyta',
        start: `${today}T08:00`,
        end: `${today}T21:00`,
        action: expAction,
        instructions: expInstr.trim() || actionLabel(expAction),
      });
      setExpName('');
      setExpPurpose('');
      setExpInstr('');
      setAddOpen(false);
      await refreshAll();
      showToast('Dodano oczekiwanego gościa.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Nie udało się zapisać.', 'error');
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={COLORS.accent} />}
    >
      {/* Quick Remote Door Open */}
      <View style={styles.heroCard}>
        <View style={styles.heroInfo}>
          <Text style={styles.heroTitle}>Zdalny zamek klatki</Text>
          <Text style={styles.heroSub}>
            {activeVisit
              ? `Aktywna wizyta: ${activeVisit.name} (${formatUnixTime(activeVisit.created)})`
              : 'Brak aktywnej wizyty przy domofonie'}
          </Text>
        </View>
        <Pressable
          style={[styles.openDoorBtn, (!activeVisit || busyKey !== null) && styles.btnDisabled]}
          disabled={!activeVisit || busyKey !== null}
          onPress={() => activeVisit && handleRemoteOpen(activeVisit)}
        >
          <Ionicons name="key-outline" size={18} color="#ffffff" />
          <Text style={styles.openDoorText}>Otwórz drzwi</Text>
        </Pressable>
      </View>

      {/* Pending Requests */}
      {pendingRequests.length > 0 && (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Na żywo z domofonu ({pendingRequests.length})</Text>
          {pendingRequests.map((req) => {
            const draft = replyDrafts[req.id] ?? '';
            const isCall = req.kind === 'call';
            const isOpen = req.kind === 'open';
            const canAnswerCall = !isCall || req.member_id === null || req.member_id === meId;

            return (
              <View
                key={req.id}
                style={[styles.requestCard, isCall && styles.requestCardUrgent]}
              >
                <View style={styles.rowBetween}>
                  <View style={styles.reqBadge}>
                    <Ionicons
                      name={isCall ? 'call-outline' : isOpen ? 'lock-open-outline' : 'help-circle-outline'}
                      size={14}
                      color={isCall ? COLORS.urgent : COLORS.accentStrong}
                    />
                    <Text style={[styles.reqBadgeText, isCall && { color: COLORS.urgent }]}>
                      {isCall ? 'Prośba o rozmowę' : isOpen ? 'Prośba o wejście' : 'Pytanie z domofonu'}
                    </Text>
                  </View>
                  <Text style={styles.mutedTime}>{formatUnixTime(req.created)}</Text>
                </View>

                <Text style={styles.reqText}>{req.text}</Text>

                {isCall && (
                  <View style={styles.actionRow}>
                    <Pressable
                      style={[styles.btnFresh, !canAnswerCall && styles.btnDisabled]}
                      disabled={!canAnswerCall || busyKey !== null}
                      onPress={() => handleRequestDecision(req, 'accept', draft.trim() || undefined)}
                    >
                      <Ionicons name="call" size={15} color="#ffffff" />
                      <Text style={styles.btnPrimaryText}>Odbierz</Text>
                    </Pressable>
                    <Pressable
                      style={[styles.btnDanger, !canAnswerCall && styles.btnDisabled]}
                      disabled={!canAnswerCall || busyKey !== null}
                      onPress={() => handleRequestDecision(req, 'reject', draft.trim() || undefined)}
                    >
                      <Text style={styles.btnPrimaryText}>Odrzuć</Text>
                    </Pressable>
                  </View>
                )}

                {isOpen && (
                  <View style={styles.actionRow}>
                    <Pressable
                      style={styles.btnFresh}
                      disabled={busyKey !== null}
                      onPress={() => handleRequestDecision(req, 'open')}
                    >
                      <Ionicons name="key" size={15} color="#ffffff" />
                      <Text style={styles.btnPrimaryText}>Otwórz drzwi</Text>
                    </Pressable>
                    <Pressable
                      style={styles.btnDanger}
                      disabled={busyKey !== null}
                      onPress={() => handleRequestDecision(req, 'reject')}
                    >
                      <Text style={styles.btnPrimaryText}>Odmów</Text>
                    </Pressable>
                  </View>
                )}

                {req.kind === 'question' && (
                  <View style={styles.replyBox}>
                    <View style={styles.quickRow}>
                      {['Będę o 17:00', 'Zostaw u sąsiada spod 4', 'Zaraz schodzę'].map((q) => (
                        <Pressable
                          key={q}
                          style={styles.chip}
                          onPress={() => handleRequestDecision(req, 'reply', q)}
                        >
                          <Text style={styles.chipText}>{q}</Text>
                        </Pressable>
                      ))}
                    </View>
                    <View style={styles.inputRow}>
                      <TextInput
                        style={styles.inputFlex}
                        value={draft}
                        onChangeText={(t) => setReplyDrafts((p) => ({ ...p, [req.id]: t }))}
                        placeholder="Wpisz odpowiedź dla gościa…"
                        placeholderTextColor={COLORS.inkSubtle}
                      />
                      <Pressable
                        style={[styles.btnPrimary, !draft.trim() && styles.btnDisabled]}
                        disabled={!draft.trim() || busyKey !== null}
                        onPress={() => {
                          void handleRequestDecision(req, 'reply', draft.trim());
                          setReplyDrafts((p) => ({ ...p, [req.id]: '' }));
                        }}
                      >
                        <Text style={styles.btnPrimaryText}>Wyślij</Text>
                      </Pressable>
                    </View>
                  </View>
                )}
              </View>
            );
          })}
        </View>
      )}

      {/* Expected Visitors */}
      <View style={styles.section}>
        <View style={styles.rowBetween}>
          <Text style={styles.sectionTitle}>Oczekiwani goście</Text>
          <Pressable style={styles.addSmallBtn} onPress={() => setAddOpen(true)}>
            <Ionicons name="add" size={16} color="#ffffff" />
            <Text style={styles.addSmallText}>Dodaj</Text>
          </Pressable>
        </View>

        {expected.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyText}>Brak zapowiedzianych gości na dziś.</Text>
          </View>
        ) : (
          <View style={styles.cardList}>
            {expected.map((exp) => (
              <View key={exp.id} style={styles.itemCard}>
                <View style={styles.itemMain}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.itemTitle}>{exp.name}</Text>
                    <View style={styles.badgeAccent}>
                      <Text style={styles.badgeAccentText}>{actionLabel(exp.action)}</Text>
                    </View>
                  </View>
                  <Text style={styles.itemSub}>
                    {exp.purpose} · {formatExpectedWindow(exp.start, exp.end)}
                  </Text>
                  {!!exp.instructions && <Text style={styles.itemInstr}>{exp.instructions}</Text>}
                </View>
                <Pressable
                  style={styles.trashBtn}
                  onPress={() => handleDeleteExpected(exp.id)}
                  hitSlop={8}
                >
                  <Ionicons name="trash-outline" size={18} color={COLORS.inkMuted} />
                </Pressable>
              </View>
            ))}
          </View>
        )}
      </View>

      {/* Visits History & Transcripts */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Historia wizyt</Text>
        {visits.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyText}>Jeszcze nikt nie dzwonił domofonem.</Text>
          </View>
        ) : (
          <View style={styles.cardList}>
            {visits.map((v) => {
              const expanded = expandedVisitId === v.id || v.ended === 0;
              const opened = v.opened > 0;
              return (
                <View key={v.id} style={styles.visitCard}>
                  <Pressable
                    style={styles.rowBetween}
                    onPress={() => setExpandedVisitId(expandedVisitId === v.id ? null : v.id)}
                  >
                    <View style={{ flex: 1, paddingRight: 8 }}>
                      <Text style={styles.itemTitle}>{v.name || `Wizyta #${v.id}`}</Text>
                      <Text style={styles.itemSub}>
                        {v.purpose || 'Domofon'} · {formatUnixTime(v.created)} · {v.mode === 'live' ? 'Głos' : 'Tekst'}
                      </Text>
                    </View>
                    <View style={[styles.statusBadge, opened ? styles.badgeFresh : styles.badgeNeutral]}>
                      <Text style={[styles.statusBadgeText, opened ? { color: COLORS.fresh } : { color: COLORS.inkMuted }]}>
                        {opened ? 'Otwarte' : v.ended === 0 ? 'W trakcie' : 'Zakończona'}
                      </Text>
                    </View>
                  </Pressable>

                  {expanded && v.transcript.length > 0 && (
                    <View style={styles.transcriptBox}>
                      {v.transcript.map((line, i) => (
                        <View key={i} style={styles.transcriptRow}>
                          <Text style={styles.transcriptRole}>
                            {line.role === 'visitor'
                              ? 'Gość'
                              : line.role === 'assistant'
                                ? 'AI'
                                : line.role === 'member'
                                  ? 'Domownik'
                                  : 'System'}
                          </Text>
                          <Text style={styles.transcriptText}>{line.text}</Text>
                        </View>
                      ))}
                    </View>
                  )}
                </View>
              );
            })}
          </View>
        )}
      </View>

      {/* Add Expected Modal */}
      <Modal visible={addOpen} animationType="slide" transparent>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.rowBetween}>
              <Text style={styles.modalTitle}>Nowy oczekiwany gość</Text>
              <Pressable onPress={() => setAddOpen(false)}>
                <Ionicons name="close" size={24} color={COLORS.inkMuted} />
              </Pressable>
            </View>

            <Text style={styles.label}>Kto przyjdzie?</Text>
            <TextInput
              style={styles.input}
              value={expName}
              onChangeText={setExpName}
              placeholder="np. InPost, Koleżanki Zosi"
              placeholderTextColor={COLORS.inkSubtle}
            />

            <Text style={styles.label}>Cel wizyty</Text>
            <TextInput
              style={styles.input}
              value={expPurpose}
              onChangeText={setExpPurpose}
              placeholder="np. Paczka, Nauka"
              placeholderTextColor={COLORS.inkSubtle}
            />

            <Text style={styles.label}>Co ma zrobić Domofon AI?</Text>
            <View style={styles.segRow}>
              {(['open', 'leave_package', 'message'] as DomofonExpectedAction[]).map((act) => (
                <Pressable
                  key={act}
                  style={[styles.segBtn, expAction === act && styles.segBtnActive]}
                  onPress={() => setExpAction(act)}
                >
                  <Text style={[styles.segText, expAction === act && styles.segTextActive]}>
                    {actionLabel(act)}
                  </Text>
                </Pressable>
              ))}
            </View>

            <Text style={styles.label}>Instrukcja</Text>
            <TextInput
              style={styles.input}
              value={expInstr}
              onChangeText={setExpInstr}
              placeholder="np. Zostaw u sąsiada spod 4"
              placeholderTextColor={COLORS.inkSubtle}
            />

            <Pressable style={styles.modalSubmit} onPress={handleAddExpected}>
              <Text style={styles.btnPrimaryText}>Zapisz w domofonie</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: COLORS.bgApp },
  content: { padding: 16, gap: 20, paddingBottom: 40 },
  heroCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  heroInfo: { flex: 1 },
  heroTitle: { fontSize: 16, fontWeight: '800', color: COLORS.ink },
  heroSub: { fontSize: 13, color: COLORS.inkMuted, marginTop: 2 },
  openDoorBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: COLORS.fresh,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: RADIUS.md,
  },
  openDoorText: { color: '#ffffff', fontWeight: '800', fontSize: 14 },
  section: { gap: 10 },
  sectionTitle: { fontSize: 16, fontWeight: '800', color: COLORS.ink },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  requestCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1.5,
    borderColor: COLORS.accent,
    padding: 14,
    gap: 10,
  },
  requestCardUrgent: {
    borderColor: COLORS.urgent,
    backgroundColor: COLORS.urgentSoft,
  },
  reqBadge: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  reqBadgeText: { fontSize: 12, fontWeight: '800', color: COLORS.accentStrong },
  mutedTime: { fontSize: 12, color: COLORS.inkSubtle, fontWeight: '600' },
  reqText: { fontSize: 15, color: COLORS.ink, fontWeight: '600', lineHeight: 21 },
  actionRow: { flexDirection: 'row', gap: 10 },
  btnFresh: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: COLORS.fresh,
    paddingVertical: 10,
    borderRadius: RADIUS.sm,
  },
  btnDanger: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.urgent,
    paddingVertical: 10,
    borderRadius: RADIUS.sm,
  },
  btnPrimary: {
    backgroundColor: COLORS.accent,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: RADIUS.sm,
    justifyContent: 'center',
  },
  btnPrimaryText: { color: '#ffffff', fontWeight: '700', fontSize: 14 },
  btnDisabled: { opacity: 0.45 },
  replyBox: { gap: 8 },
  quickRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: {
    backgroundColor: COLORS.accentSoft,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
  },
  chipText: { fontSize: 12, fontWeight: '700', color: COLORS.accentStrong },
  inputRow: { flexDirection: 'row', gap: 8 },
  inputFlex: {
    flex: 1,
    backgroundColor: COLORS.surfaceTint,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 14,
    color: COLORS.ink,
  },
  addSmallBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: COLORS.accent,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
  },
  addSmallText: { color: '#ffffff', fontSize: 13, fontWeight: '700' },
  emptyCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 16,
  },
  emptyText: { color: COLORS.inkMuted, fontSize: 14 },
  cardList: { gap: 10 },
  itemCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  itemMain: { flex: 1, gap: 4 },
  itemTitle: { fontSize: 15, fontWeight: '800', color: COLORS.ink },
  itemSub: { fontSize: 13, color: COLORS.inkMuted },
  itemInstr: { fontSize: 13, color: COLORS.accentStrong, fontWeight: '600' },
  badgeAccent: {
    backgroundColor: COLORS.accentSoft,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  badgeAccentText: { fontSize: 11, fontWeight: '700', color: COLORS.accentStrong },
  trashBtn: { padding: 6 },
  visitCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 14,
    gap: 10,
  },
  statusBadge: { paddingHorizontal: 9, paddingVertical: 4, borderRadius: 999 },
  badgeFresh: { backgroundColor: COLORS.freshSoft },
  badgeNeutral: { backgroundColor: COLORS.surfaceTint },
  statusBadgeText: { fontSize: 12, fontWeight: '700' },
  transcriptBox: {
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    paddingTop: 10,
    gap: 8,
  },
  transcriptRow: { flexDirection: 'row', gap: 8 },
  transcriptRole: { width: 64, fontSize: 12, fontWeight: '800', color: COLORS.accentStrong },
  transcriptText: { flex: 1, fontSize: 13, color: COLORS.ink, lineHeight: 18 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(17, 34, 48, 0.45)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: COLORS.surface,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    padding: 20,
    gap: 10,
  },
  modalTitle: { fontSize: 18, fontWeight: '800', color: COLORS.ink },
  label: { fontSize: 13, fontWeight: '700', color: COLORS.inkMuted, marginTop: 4 },
  input: {
    backgroundColor: COLORS.surfaceTint,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    color: COLORS.ink,
  },
  segRow: { flexDirection: 'row', gap: 6 },
  segBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    alignItems: 'center',
  },
  segBtnActive: { backgroundColor: COLORS.accent, borderColor: COLORS.accent },
  segText: { fontSize: 12, fontWeight: '700', color: COLORS.inkMuted },
  segTextActive: { color: '#ffffff' },
  modalSubmit: {
    marginTop: 10,
    backgroundColor: COLORS.accent,
    paddingVertical: 13,
    borderRadius: RADIUS.md,
    alignItems: 'center',
  },
});
