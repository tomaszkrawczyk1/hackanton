import React, { useEffect, useMemo, useState } from 'react';
import {
  Modal,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../../api';
import { useDomofon } from '../../DomofonContext';
import type { DomofonRequest, DomofonVisit } from '../../types';
import { C, DISPLAY, MONO } from './theme';
import { Btn, Chip, Dot, Empty, Label, Mono, Panel, PanelHead } from './ui';

const timeOf = (sec: number): string =>
  new Date(sec * 1000).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' });

const stamp = (total: number): string =>
  `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;

function kindLabel(kind: DomofonRequest['kind']): string {
  if (kind === 'call') return 'DZWONEK / ROZMOWA';
  if (kind === 'open') return 'PROŚBA O WEJŚCIE';
  return 'PYTANIE Z DOMOFONU';
}

function kindIcon(kind: DomofonRequest['kind']): 'call' | 'lock-open' | 'help-circle' {
  if (kind === 'call') return 'call';
  if (kind === 'open') return 'lock-open';
  return 'help-circle';
}

export const DomofonScreen: React.FC = () => {
  const { domofon, appState, refreshAll, showToast } = useDomofon();
  const insets = useSafeAreaInsets();
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState('');
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [call, setCall] = useState<{ name: string; at: number } | null>(null);
  const [callSeconds, setCallSeconds] = useState(0);
  const [mic, setMic] = useState(true);
  const [speaker, setSpeaker] = useState(true);

  const pending = useMemo(() => (domofon?.requests ?? []).filter((request) => request.decision === ''), [domofon]);
  const visits = domofon?.visits ?? [];
  const activeVisit = visits.find((visit) => visit.ended === 0 && visit.opened === 0) ?? null;
  const expected = domofon?.expected_visitors ?? [];
  const history = visits.filter((visit) => visit.ended > 0 || visit.opened > 0).slice(0, 4);
  const homeCount = (appState?.users ?? []).filter((user) => user.status === 'home').length;

  useEffect(() => {
    if (!call) {
      setCallSeconds(0);
      return;
    }
    const id = setInterval(() => setCallSeconds((value) => value + 1), 1000);
    return () => clearInterval(id);
  }, [call]);

  async function refresh() {
    setRefreshing(true);
    await refreshAll();
    setRefreshing(false);
  }

  async function decide(request: DomofonRequest, decision: 'accept' | 'reject' | 'open' | 'reply', text?: string) {
    setBusy(`${request.id}-${decision}`);
    try {
      await api.decideRequest(request.id, decision, text);
      await refreshAll();
      if (decision === 'accept') {
        setCall({ name: request.text || 'Gość przy domofonie', at: request.created });
        setMic(true);
        setSpeaker(true);
      } else if (decision === 'open') {
        showToast('Drzwi otwarte zdalnie.');
      } else if (decision === 'reject') {
        showToast('Prośba odrzucona.');
      } else {
        showToast('Odpowiedź wysłana.');
      }
      setDrafts((prev) => ({ ...prev, [request.id]: '' }));
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Nie udało się wykonać akcji.', 'error');
    } finally {
      setBusy('');
    }
  }

  async function openDoor(visit: DomofonVisit) {
    setBusy(`open-${visit.id}`);
    try {
      await api.openVisitDoor(visit.id);
      await refreshAll();
      showToast('Drzwi otwarte zdalnie!');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Nie udało się otworzyć drzwi.', 'error');
    } finally {
      setBusy('');
    }
  }

  return (
    <View style={styles.root}>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: 28 + insets.bottom }]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={C.ink} />}
      >
        <View style={styles.topStrip}>
          <View style={styles.topStripLeft}>
            <Dot tone="fresh" />
            <Label style={{ color: C.ink }}>DOMOFON · KLATKA B</Label>
          </View>
          <Mono style={{ color: C.ink }}>W DOMU {homeCount}/{appState?.users.length ?? 0}</Mono>
        </View>

        {!domofon ? (
          <Panel style={{ marginBottom: 14 }}>
            <Label>ŁADUJĘ DOMOFON…</Label>
            <View style={styles.skeleton} />
            <View style={[styles.skeleton, { width: '62%' }]} />
          </Panel>
        ) : (
          <>
            {pending.length === 0 ? (
              <Empty title="Cisza w domofonie" text="Nikt nie dzwoni. Ostatnie wejścia i zapowiedziani goście są poniżej." />
            ) : (
              pending.map((request) => {
                const draft = drafts[request.id] ?? '';
                return (
                  <Panel key={request.id} tone={request.kind === 'call' ? 'yellow' : 'paper'} style={{ marginBottom: 14 }}>
                    <View style={styles.reqTop}>
                      <View style={styles.reqKind}>
                        <Ionicons name={kindIcon(request.kind)} size={16} color={C.ink} />
                        <Text style={styles.reqKindText}>{kindLabel(request.kind)}</Text>
                      </View>
                      <Mono>{timeOf(request.created)}</Mono>
                    </View>
                    <Text style={styles.reqName} numberOfLines={3}>
                      {request.text || 'Gość przy domofonie'}
                    </Text>
                    <View style={styles.reqMetaRow}>
                      <Dot tone="soon" size={10} />
                      <Mono style={{ color: C.inkMuted }}>OCZEKUJE NA DECYZJĘ</Mono>
                    </View>

                    {request.kind === 'question' ? (
                      <View style={{ marginTop: 10 }}>
                        <View style={styles.quickRow}>
                          {['Będę o 17:00', 'Zostaw u sąsiada', 'Zaraz schodzę'].map((text) => (
                            <Chip
                              key={text}
                              label={text}
                              onPress={() => void decide(request, 'reply', text)}
                            />
                          ))}
                        </View>
                        <View style={styles.replyRow}>
                          <TextInput
                            value={draft}
                            onChangeText={(text) => setDrafts((prev) => ({ ...prev, [request.id]: text }))}
                            placeholder="Odpowiedz gościowi…"
                            placeholderTextColor={C.inkSubtle}
                            style={styles.input}
                          />
                          <Btn
                            label="WYŚLIJ"
                            tone="yellow"
                            compact
                            disabled={!draft.trim() || busy !== ''}
                            onPress={() => void decide(request, 'reply', draft.trim())}
                          />
                        </View>
                      </View>
                    ) : (
                      <View style={styles.actions}>
                        <Btn
                          label={request.kind === 'open' ? 'OTWÓRZ DRZWI' : 'ODBIERZ'}
                          tone={request.kind === 'open' ? 'yellow' : 'dark'}
                          icon={<Ionicons name={request.kind === 'open' ? 'key' : 'call'} size={16} color={request.kind === 'open' ? C.ink : C.surface} />}
                          disabled={busy !== ''}
                          onPress={() => void decide(request, request.kind === 'open' ? 'open' : 'accept')}
                          style={{ flex: 1 }}
                        />
                        <Btn
                          label="ODRZUĆ"
                          tone="paper"
                          disabled={busy !== ''}
                          onPress={() => void decide(request, 'reject')}
                          style={{ flex: 1 }}
                        />
                      </View>
                    )}
                  </Panel>
                );
              })
            )}

            <Panel style={{ marginBottom: 14 }}>
              <PanelHead title="Zdalny zamek" right={activeVisit ? 'AKTYWNA WIZYTA' : 'BRAK WIZYTY'} />
              {activeVisit ? (
                <>
                  <Text style={styles.heroName} numberOfLines={2}>
                    {activeVisit.name || 'Gość'}
                  </Text>
                  <Mono style={{ color: C.inkMuted, marginBottom: 10 }}>
                    OD {timeOf(activeVisit.created)} · {activeVisit.mode === 'live' ? 'GŁOS' : 'TEKST'}
                  </Mono>
                  <Btn
                    label="OTWÓRZ DRZWI"
                    tone="yellow"
                    icon={<Ionicons name="lock-open" size={18} color={C.ink} />}
                    onPress={() => void openDoor(activeVisit)}
                    disabled={busy !== ''}
                    full
                  />
                </>
              ) : (
                <View style={styles.inlineEmpty}>
                  <Ionicons name="lock-closed" size={26} color={C.ink} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.inlineEmptyTitle}>ZAMEK ZAMKNIĘTY</Text>
                    <Text style={styles.inlineEmptyText}>Otwórz drzwi, gdy ktoś dzwoni lub trwa wizyta.</Text>
                  </View>
                </View>
              )}
            </Panel>

            <View style={styles.sectionRow}>
              <Text style={styles.sectionTitle}>OSTATNIE</Text>
              <Mono style={{ color: C.inkMuted }}>{history.length} WPISÓW</Mono>
            </View>
            {history.length === 0 ? (
              <Empty title="Brak historii" text="Pierwsza wizyta pojawi się tutaj po zakończeniu rozmowy." />
            ) : (
              history.map((visit) => (
                <View key={visit.id} style={styles.historyRow}>
                  <View style={styles.historyIcon}>
                    <Ionicons name={visit.opened > 0 ? 'lock-open' : 'close'} size={16} color={C.ink} />
                  </View>
                  <View style={styles.historyMain}>
                    <Text style={styles.historyName} numberOfLines={1}>{visit.name || 'Gość'}</Text>
                    <Mono style={{ color: C.inkMuted }}>
                      {timeOf(visit.created)} · {visit.opened > 0 ? 'DRZWI OTWARTE' : 'ZAKOŃCZONA'}
                    </Mono>
                  </View>
                  <View style={[styles.historyBadge, { backgroundColor: visit.opened > 0 ? C.freshSoft : C.surfaceTint }]}>
                    <Text style={styles.historyBadgeText}>{visit.opened > 0 ? 'W DOMU' : 'POZA'}</Text>
                  </View>
                </View>
              ))
            )}

            <View style={styles.sectionRow}>
              <Text style={styles.sectionTitle}>ZAPOWIEDZIANI</Text>
              <Mono style={{ color: C.inkMuted }}>DZIŚ</Mono>
            </View>
            {expected.length === 0 ? (
              <Empty title="Brak gości" text="Dodaj zapowiedzianą wizytę w aplikacji webowej albo poproś agenta." />
            ) : (
              expected.slice(0, 3).map((visitor) => (
                <View key={visitor.id} style={styles.expectedRow}>
                  <View style={styles.expectedTime}>
                    <Mono style={{ color: C.ink }}>{timeOf(visitor.start)}</Mono>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.expectedName} numberOfLines={1}>{visitor.name}</Text>
                    <Mono style={{ color: C.inkMuted }} numberOfLines={1}>{visitor.purpose}</Mono>
                  </View>
                  <Ionicons name="chevron-forward" size={18} color={C.ink} />
                </View>
              ))
            )}
          </>
        )}
      </ScrollView>

      <Modal visible={!!call} animationType="slide" onRequestClose={() => setCall(null)}>
        <View style={[styles.callRoot, { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 20 }]}>
          <View style={styles.callHead}>
            <View style={styles.callLive}>
              <Dot tone="fresh" />
              <Text style={styles.callLiveText}>NA ŻYWO</Text>
            </View>
            <Mono style={{ color: C.surface, fontSize: 18 }}>{stamp(callSeconds)}</Mono>
            <Text style={styles.callClose} onPress={() => setCall(null)} accessibilityRole="button">
              ×
            </Text>
          </View>

          <View style={styles.callBody}>
            <Label style={{ color: C.yellow }}>DZWONEK · {call ? timeOf(call.at) : ''}</Label>
            <Text style={styles.callName}>{call?.name ?? ''}</Text>
            <Text style={styles.callStatus}>POŁĄCZENIE Z DOMOFONEM</Text>

            <View style={styles.callWave}>
              {Array.from({ length: 18 }).map((_, index) => (
                <View
                  key={index}
                  style={[
                    styles.callBar,
                    { height: 18 + ((index * 13) % 62) },
                  ]}
                />
              ))}
            </View>

            <View style={styles.callControls}>
              <Btn
                label={mic ? 'MIKROFON' : 'WYCISZONY'}
                tone={mic ? 'paper' : 'alarm'}
                icon={<Ionicons name={mic ? 'mic' : 'mic-off'} size={20} color={C.ink} />}
                onPress={() => setMic((value) => !value)}
                style={{ flex: 1 }}
              />
              <Btn
                label={speaker ? 'GŁOŚNIK' : 'WYCISZONY'}
                tone={speaker ? 'paper' : 'alarm'}
                icon={<Ionicons name={speaker ? 'volume-high' : 'volume-mute'} size={20} color={C.ink} />}
                onPress={() => setSpeaker((value) => !value)}
                style={{ flex: 1 }}
              />
            </View>
            <Btn
              label="ZAKOŃCZ ROZMOWĘ"
              tone="alarm"
              icon={<Ionicons name="call" size={20} color={C.ink} />}
              onPress={() => {
                setCall(null);
                showToast('Rozmowa zakończona.');
              }}
              full
            />
            <Mono style={{ color: C.inkSubtle, textAlign: 'center', marginTop: 10 }}>
              DEMO · POŁĄCZENIE SYMULOWANE W APLIKACJI
            </Mono>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  content: { padding: 14, gap: 0 },
  topStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: 3,
    borderBottomColor: C.border,
    paddingBottom: 10,
    marginBottom: 14,
    gap: 8,
  },
  topStripLeft: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  skeleton: { height: 42, backgroundColor: C.surfaceTint, marginTop: 12, borderWidth: 2, borderColor: C.border },
  reqTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  reqKind: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  reqKindText: { fontFamily: MONO, fontSize: 9, letterSpacing: 0.7, fontWeight: '700', color: C.ink },
  reqName: {
    fontFamily: DISPLAY,
    fontSize: 30,
    lineHeight: 31,
    letterSpacing: -0.9,
    textTransform: 'uppercase',
    color: C.ink,
    marginTop: 10,
  },
  reqMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8 },
  actions: { flexDirection: 'row', gap: 8, marginTop: 12 },
  quickRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 8 },
  replyRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  input: {
    flex: 1,
    minHeight: 46,
    borderWidth: 3,
    borderColor: C.border,
    backgroundColor: C.surface,
    paddingHorizontal: 10,
    color: C.ink,
    fontSize: 14,
  },
  heroName: {
    fontFamily: DISPLAY,
    fontSize: 28,
    lineHeight: 30,
    letterSpacing: -0.8,
    textTransform: 'uppercase',
    color: C.ink,
  },
  inlineEmpty: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 },
  inlineEmptyTitle: { fontWeight: '900', fontSize: 14, color: C.ink, letterSpacing: 0.3 },
  inlineEmptyText: { fontSize: 12, color: C.inkMuted, marginTop: 2, lineHeight: 17 },
  sectionRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginTop: 18, marginBottom: 10, gap: 8 },
  sectionTitle: {
    fontFamily: DISPLAY,
    fontSize: 22,
    letterSpacing: -0.6,
    textTransform: 'uppercase',
    color: C.ink,
  },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: C.surface,
    borderWidth: 3,
    borderColor: C.border,
    padding: 10,
    marginBottom: 8,
  },
  historyIcon: {
    width: 34,
    height: 34,
    borderWidth: 2,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.surfaceTint,
  },
  historyMain: { flex: 1, minWidth: 0 },
  historyName: { fontWeight: '900', fontSize: 13, color: C.ink, textTransform: 'uppercase' },
  historyBadge: { borderWidth: 2, borderColor: C.border, paddingHorizontal: 6, paddingVertical: 3 },
  historyBadgeText: { fontFamily: MONO, fontSize: 8, fontWeight: '700', color: C.ink },
  expectedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderBottomWidth: 2,
    borderBottomColor: C.border,
    paddingVertical: 9,
  },
  expectedTime: {
    borderWidth: 2,
    borderColor: C.border,
    paddingHorizontal: 6,
    paddingVertical: 4,
    backgroundColor: C.yellow,
  },
  expectedName: { fontWeight: '900', fontSize: 13, color: C.ink, textTransform: 'uppercase' },
  callRoot: { flex: 1, backgroundColor: C.ink, paddingHorizontal: 16 },
  callHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  callLive: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: C.yellow, borderWidth: 2, borderColor: C.surface, paddingHorizontal: 8, paddingVertical: 4 },
  callLiveText: { fontFamily: MONO, fontSize: 10, fontWeight: '700', color: C.ink, letterSpacing: 0.8 },
  callClose: { color: C.surface, fontSize: 30, lineHeight: 30, marginLeft: 'auto', paddingHorizontal: 6 },
  callBody: { flex: 1, justifyContent: 'center', gap: 10 },
  callName: { fontFamily: DISPLAY, fontSize: 40, lineHeight: 40, letterSpacing: -1.2, textTransform: 'uppercase', color: C.surface },
  callStatus: { fontFamily: MONO, fontSize: 11, letterSpacing: 1, color: C.yellow },
  callWave: { flexDirection: 'row', alignItems: 'center', gap: 5, height: 100, marginVertical: 14 },
  callBar: { flex: 1, backgroundColor: C.yellow },
  callControls: { flexDirection: 'row', gap: 10, marginBottom: 6 },
});
