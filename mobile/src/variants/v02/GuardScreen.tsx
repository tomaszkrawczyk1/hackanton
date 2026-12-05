import React, { useEffect, useMemo, useState } from 'react';
import {
  Modal,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../../api';
import { useDomofon } from '../../DomofonContext';
import type { GuardIncident } from '../../types';
import { C, DISPLAY, MONO } from './theme';
import { Btn, Dot, Label, Mono, Panel, PanelHead } from './ui';

const timeOf = (sec: number): string =>
  new Date(sec * 1000).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' });

function statusLabel(status: string): string {
  if (status === 'alarm') return 'ALARM';
  if (status === 'verify') return 'WERYFIKACJA';
  if (status === 'warning') return 'OSTRZEŻENIE';
  return 'WYCISZONY';
}

function incidentTone(status: string): 'paper' | 'yellow' | 'alarm' {
  if (status === 'alarm') return 'alarm';
  if (status === 'verify' || status === 'warning') return 'yellow';
  return 'paper';
}

export const GuardScreen: React.FC = () => {
  const { guardIncidents, appState, refreshAll, showToast } = useDomofon();
  const insets = useSafeAreaInsets();
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState('');
  const [waveOpen, setWaveOpen] = useState(false);
  const [waveProgress, setWaveProgress] = useState(0);
  const [dialOpen, setDialOpen] = useState(false);
  const [dialCalling, setDialCalling] = useState(false);

  const alarm = useMemo(() => guardIncidents.find((incident) => incident.status === 'alarm') ?? null, [guardIncidents]);
  const active = useMemo(
    () => guardIncidents.find((incident) => incident.status === 'verify' || incident.status === 'warning') ?? null,
    [guardIncidents]
  );
  const warning = !!active;
  const homeUsers = (appState?.users ?? []).filter((user) => user.status === 'home');

  useEffect(() => {
    if (!waveOpen) {
      setWaveProgress(0);
      return;
    }
    const started = Date.now();
    const id = setInterval(() => {
      setWaveProgress(Math.min(5, Math.floor((Date.now() - started) / 700)));
    }, 180);
    return () => clearInterval(id);
  }, [waveOpen]);

  async function refresh() {
    setRefreshing(true);
    await refreshAll();
    setRefreshing(false);
  }

  async function confirm(incident: GuardIncident | null) {
    if (!incident) {
      showToast('Brak aktywnego incydentu. Włącz kamerę w aplikacji webowej.', 'error');
      setWaveOpen(false);
      return;
    }
    setBusy(`confirm-${incident.id}`);
    try {
      await api.confirmGuardIncident(incident.id);
      await refreshAll();
      showToast('Potwierdzono „To ja” — alarm wyciszony.');
      setWaveOpen(false);
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Nie udało się potwierdzić.', 'error');
    } finally {
      setBusy('');
    }
  }

  const tone: 'paper' | 'alarm' | 'yellow' = alarm ? 'alarm' : warning ? 'yellow' : 'paper';

  return (
    <View style={styles.root}>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: 28 + insets.bottom }]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={C.ink} />}
      >
        <View style={styles.topStrip}>
          <View style={styles.topStripLeft}>
            <Dot tone={alarm ? 'alarm' : warning ? 'soon' : 'fresh'} />
            <Label style={{ color: C.ink }}>STRAŻNIK · DRZWI + WI-FI</Label>
          </View>
          <View style={[styles.statusPill, alarm ? { backgroundColor: C.alarm } : warning ? { backgroundColor: C.yellow } : undefined]}>
            <Text style={styles.statusPillText}>{alarm ? 'ALARM' : warning ? 'UWAGA' : 'CZUWA'}</Text>
          </View>
        </View>

        {!appState ? (
          <Panel style={{ marginBottom: 14 }}>
            <Label>ŁADUJĘ STRAŻNIKA…</Label>
            <View style={styles.skeleton} />
            <View style={[styles.skeleton, { width: '62%' }]} />
          </Panel>
        ) : null}

        <Panel tone={tone} style={{ marginBottom: 14 }}>
          <View style={styles.statusHead}>
            <View style={styles.statusIcon}>
              <Ionicons name={alarm ? 'warning' : warning ? 'hand-left' : 'shield-checkmark'} size={30} color={C.ink} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.statusTitle}>
                {alarm ? 'ALARM W DOMU' : active ? 'WYKRYTO OBECNOŚĆ' : 'DOM POD OCHRONĄ'}
              </Text>
              <Text style={styles.statusText}>
                {alarm
                  ? 'Nikt nie potwierdził wejścia. Sprawdź kamerę i podejmij decyzję.'
                  : active
                    ? active.reason || 'Kamera wykryła ruch w strefie ROI. Potwierdź tożsamość.'
                    : 'Drzwi zamknięte. Gdy ktoś wejdzie bez domownika w Wi-Fi, dostaniesz alert.'}
              </Text>
            </View>
          </View>

          {active?.deadline ? (
            <View style={styles.countRow}>
              <Mono style={{ color: C.ink }}>DO ALARMU</Mono>
              <Text style={styles.count}>
                {String(Math.max(0, Math.floor((active.deadline - Date.now() / 1000) / 60))).padStart(2, '0')}:
                {String(Math.max(0, Math.floor((active.deadline - Date.now() / 1000) % 60))).padStart(2, '0')}
              </Text>
            </View>
          ) : null}

          <View style={styles.statusActions}>
            <Btn
              label="POMACHAJ"
              tone="paper"
              icon={<Ionicons name="hand-left" size={18} color={C.ink} />}
              onPress={() => setWaveOpen(true)}
              style={{ flex: 1 }}
            />
            <Btn
              label="TO JA"
              tone="yellow"
              icon={<Ionicons name="checkmark" size={18} color={C.ink} />}
              disabled={busy !== ''}
              onPress={() => void confirm(alarm ?? active)}
              style={{ flex: 1 }}
            />
          </View>
          {alarm ? (
            <View style={{ marginTop: 8 }}>
              <Btn
                label="112 (DEMO)"
                tone="alarm"
                icon={<Ionicons name="call" size={18} color={C.ink} />}
                onPress={() => setDialOpen(true)}
                full
              />
            </View>
          ) : null}
        </Panel>

        <Panel tone="dark" style={{ marginBottom: 14 }}>
          <View style={styles.camHead}>
            <Label style={{ color: C.yellow }}>KAMERA 01 · ROI</Label>
            <Mono style={{ color: C.surface }}>{warning ? 'WERYFIKACJA' : 'PODGLĄD'}</Mono>
          </View>
          <View style={styles.camFrame}>
            <View style={styles.camGrid} />
            <View style={styles.camRoi}>
              <Text style={styles.camRoiText}>ROI</Text>
            </View>
            <View style={styles.camFoot}>
              <Mono style={{ color: C.yellow, fontSize: 9 }}>{warning ? 'WYKRYWAM RUCH…' : '12 kl./s · ONLINE'}</Mono>
            </View>
          </View>
          <View style={styles.camLegend}>
            <Ionicons name="videocam" size={16} color={C.yellow} />
            <Text style={styles.camLegendText}>Podgląd kamery uruchomisz w panelu webowym.</Text>
          </View>
        </Panel>

        <Panel style={{ marginBottom: 14 }}>
          <PanelHead title="Incydenty" right={`${guardIncidents.length}`} />
          {guardIncidents.length === 0 ? (
            <View style={styles.emptyInline}>
              <Ionicons name="checkmark-circle" size={28} color={C.fresh} />
              <View style={{ flex: 1 }}>
                <Text style={styles.emptyTitle}>BRAK INCYDENTÓW</Text>
                <Text style={styles.emptyText}>Ostatnie zdarzenia pojawią się tutaj automatycznie.</Text>
              </View>
            </View>
          ) : (
            guardIncidents.slice(0, 5).map((incident) => (
              <View key={incident.id} style={styles.incidentRow}>
                <View style={[styles.incidentBadge, { backgroundColor: incidentTone(incident.status) === 'alarm' ? C.alarm : incidentTone(incident.status) === 'yellow' ? C.yellow : C.surfaceTint }]}>
                  <Text style={styles.incidentBadgeText}>{statusLabel(incident.status)}</Text>
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.incidentTitle} numberOfLines={2}>
                    {incident.reason || `Incydent #${incident.id}`}
                  </Text>
                  <Mono style={{ color: C.inkMuted }}>
                    {timeOf(incident.opened_at)}{incident.deadline ? ` · DO ${timeOf(incident.deadline)}` : ''}
                  </Mono>
                </View>
                {incident.status !== 'cleared' ? (
                  <Btn
                    label="TO JA"
                    tone="yellow"
                    compact
                    disabled={busy !== ''}
                    onPress={() => void confirm(incident)}
                  />
                ) : null}
              </View>
            ))
          )}
        </Panel>

        <Panel>
          <PanelHead title="Kto jest w domu" right={`${homeUsers.length}/${appState?.users.length ?? 0}`} />
          {(appState?.users ?? []).map((user) => (
            <View key={user.id} style={styles.userRow}>
              <View style={styles.userAvatar}>
                <Text style={styles.userInitial}>{user.name.slice(0, 1).toUpperCase()}</Text>
              </View>
              <Text style={styles.userName} numberOfLines={1}>{user.name}</Text>
              <View style={styles.userState}>
                <Dot tone={user.status === 'home' ? 'fresh' : 'neutral'} size={9} />
                <Text style={styles.userStateText}>{user.status === 'home' ? 'W DOMU' : 'POZA'}</Text>
              </View>
            </View>
          ))}
        </Panel>
      </ScrollView>

      <Modal visible={waveOpen} animationType="slide" onRequestClose={() => setWaveOpen(false)}>
        <View style={[styles.waveRoot, { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 20 }]}>
          <View style={styles.waveHead}>
            <View style={styles.waveLive}>
              <Dot tone="soon" />
              <Text style={styles.waveLiveText}>WERYFIKACJA</Text>
            </View>
            <Text style={styles.callClose} onPress={() => setWaveOpen(false)} accessibilityRole="button">×</Text>
          </View>
          <View style={styles.waveBody}>
            <View style={styles.waveCamera}>
              <View style={styles.waveRoi}>
                <Ionicons name="hand-left" size={112} color={C.yellow} />
              </View>
              <Mono style={{ color: C.yellow, position: 'absolute', top: 10, left: 10 }}>KAMERA 01 · ROI</Mono>
              <Mono style={{ color: C.yellow, position: 'absolute', bottom: 10, left: 10 }}>
                {waveProgress >= 5 ? 'RUCH WYKRYTY · OK' : 'WYKRYWAM RUCH…'}
              </Mono>
            </View>
            <View style={styles.waveBars}>
              {[0, 1, 2, 3, 4].map((index) => (
                <View key={index} style={[styles.waveBar, index < waveProgress && { backgroundColor: C.yellow }]} />
              ))}
            </View>
            <Text style={styles.waveTitle}>POMACHAJ{'\n'}DO KAMERY</Text>
            <Text style={styles.waveText}>Zostań w kadrze 2 sekundy. Po ruchu w ROI potwierdzimy obecność.</Text>
            <Btn
              label="TO JA (FALLBACK)"
              tone="yellow"
              icon={<Ionicons name="checkmark" size={18} color={C.ink} />}
              disabled={busy !== ''}
              onPress={() => void confirm(alarm ?? active)}
              full
            />
            <Btn label="ANULUJ" tone="dark" onPress={() => setWaveOpen(false)} full />
            <Mono style={{ color: C.inkSubtle, textAlign: 'center', marginTop: 8 }}>
              DEMO: DETEKCJA RUCHU, NIE ROZPOZNAWANIE GESTÓW
            </Mono>
          </View>
        </View>
      </Modal>

      <Modal visible={dialOpen} animationType="fade" transparent onRequestClose={() => setDialOpen(false)}>
        <View style={styles.dialBackdrop}>
          <View style={styles.dialCard}>
            <View style={styles.dialHead}>
              <Text style={styles.dialTitle}>SYMULACJA 112</Text>
              <Text style={styles.callClose} onPress={() => setDialOpen(false)} accessibilityRole="button">×</Text>
            </View>
            <Text style={styles.dialNumber}>112</Text>
            <Text style={styles.dialText}>To tylko demonstracja. Aplikacja nie wykonuje prawdziwych połączeń alarmowych.</Text>
            <Mono style={{ color: C.inkMuted }}>{dialCalling ? 'SYMULOWANIE POŁĄCZENIA…' : 'GOTOWY DO SYMULACJI'}</Mono>
            <View style={{ marginTop: 14, gap: 8 }}>
              <Btn
                label={dialCalling ? 'ZAKOŃCZ SYMULACJĘ' : 'SYMULUJ POŁĄCZENIE'}
                tone={dialCalling ? 'paper' : 'alarm'}
                onPress={() => setDialCalling((value) => !value)}
                full
              />
              <Btn label="ZAMKNIJ" tone="dark" onPress={() => setDialOpen(false)} full />
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  content: { padding: 14 },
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
  topStripLeft: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 },
  statusPill: { borderWidth: 2, borderColor: C.border, backgroundColor: C.surface, paddingHorizontal: 8, paddingVertical: 3 },
  statusPillText: { fontFamily: MONO, fontSize: 9, fontWeight: '700', letterSpacing: 0.7, color: C.ink },
  skeleton: { height: 16, backgroundColor: C.surfaceTint, borderWidth: 2, borderColor: C.border, marginTop: 10 },
  statusHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  statusIcon: {
    width: 52,
    height: 52,
    borderWidth: 3,
    borderColor: C.ink,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.surface,
  },
  statusTitle: { fontFamily: DISPLAY, fontSize: 22, lineHeight: 22, letterSpacing: -0.6, textTransform: 'uppercase', color: C.ink },
  statusText: { fontSize: 12, lineHeight: 17, color: C.ink, marginTop: 4, opacity: 0.85 },
  countRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: 3,
    borderBottomWidth: 3,
    borderColor: C.ink,
    marginTop: 10,
    paddingVertical: 4,
  },
  count: { fontFamily: MONO, fontSize: 30, fontWeight: '700', color: C.ink },
  statusActions: { flexDirection: 'row', gap: 8, marginTop: 10 },
  camHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8, gap: 8 },
  camFrame: {
    aspectRatio: 16 / 9,
    borderWidth: 2,
    borderColor: C.yellow,
    backgroundColor: '#0b0b0a',
    overflow: 'hidden',
    justifyContent: 'center',
    alignItems: 'center',
  },
  camGrid: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    opacity: 0.4,
    backgroundColor: 'transparent',
  },
  camRoi: {
    width: '54%',
    height: '64%',
    borderWidth: 3,
    borderStyle: 'dashed',
    borderColor: C.yellow,
    justifyContent: 'center',
    alignItems: 'center',
  },
  camRoiText: { fontFamily: MONO, fontSize: 10, color: C.yellow, letterSpacing: 1 },
  camFoot: { position: 'absolute', bottom: 8, left: 8 },
  camLegend: { flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 8 },
  camLegendText: { color: C.surface, fontSize: 11, flexShrink: 1 },
  emptyInline: { flexDirection: 'row', gap: 10, alignItems: 'center', paddingVertical: 6 },
  emptyTitle: { fontFamily: DISPLAY, fontSize: 16, letterSpacing: -0.3, textTransform: 'uppercase', color: C.ink },
  emptyText: { fontSize: 12, lineHeight: 17, color: C.inkMuted, marginTop: 2 },
  incidentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderBottomWidth: 2,
    borderBottomColor: C.border,
    paddingVertical: 8,
  },
  incidentBadge: { borderWidth: 2, borderColor: C.ink, paddingHorizontal: 5, paddingVertical: 3 },
  incidentBadgeText: { fontFamily: MONO, fontSize: 7, fontWeight: '700', color: C.ink },
  incidentTitle: { fontWeight: '800', fontSize: 11, color: C.ink, lineHeight: 15 },
  userRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 7, borderBottomWidth: 2, borderBottomColor: C.border },
  userAvatar: { width: 30, height: 30, borderWidth: 2, borderColor: C.border, backgroundColor: C.yellow, alignItems: 'center', justifyContent: 'center' },
  userInitial: { fontFamily: DISPLAY, fontSize: 13, color: C.ink },
  userName: { flex: 1, fontWeight: '800', fontSize: 12, color: C.ink },
  userState: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  userStateText: { fontFamily: MONO, fontSize: 8, color: C.inkMuted, letterSpacing: 0.5 },
  waveRoot: { flex: 1, backgroundColor: C.ink, paddingHorizontal: 16 },
  waveHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  waveLive: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: C.yellow, borderWidth: 2, borderColor: C.surface, paddingHorizontal: 8, paddingVertical: 4 },
  waveLiveText: { fontFamily: MONO, fontSize: 10, fontWeight: '700', color: C.ink, letterSpacing: 0.8 },
  callClose: { color: C.surface, fontSize: 30, lineHeight: 30, marginLeft: 'auto', paddingHorizontal: 6 },
  waveBody: { flex: 1, justifyContent: 'center', gap: 10 },
  waveCamera: {
    height: 250,
    borderWidth: 3,
    borderColor: C.yellow,
    backgroundColor: '#0b0b0a',
    justifyContent: 'center',
    alignItems: 'center',
  },
  waveRoi: {
    width: 150,
    height: 190,
    borderWidth: 3,
    borderStyle: 'dashed',
    borderColor: C.yellow,
    justifyContent: 'center',
    alignItems: 'center',
  },
  waveBars: { flexDirection: 'row', gap: 6, marginTop: 4 },
  waveBar: { flex: 1, height: 10, borderWidth: 2, borderColor: C.yellow, backgroundColor: 'transparent' },
  waveTitle: { fontFamily: DISPLAY, fontSize: 40, lineHeight: 36, letterSpacing: -1.2, textTransform: 'uppercase', color: C.surface },
  waveText: { fontSize: 14, lineHeight: 20, color: C.surfaceTint },
  dialBackdrop: { flex: 1, backgroundColor: 'rgba(17,17,17,0.86)', alignItems: 'center', justifyContent: 'center', padding: 18 },
  dialCard: { width: '100%', borderWidth: 5, borderColor: C.border, backgroundColor: C.surface, padding: 18 },
  dialHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: 3, borderBottomColor: C.border, paddingBottom: 8 },
  dialTitle: { fontFamily: DISPLAY, fontSize: 20, letterSpacing: -0.4, textTransform: 'uppercase', color: C.ink },
  dialNumber: { fontFamily: MONO, fontSize: 86, fontWeight: '700', letterSpacing: -4, textAlign: 'center', color: C.ink, borderBottomWidth: 3, borderBottomColor: C.border, paddingVertical: 6 },
  dialText: { fontSize: 13, lineHeight: 19, color: C.inkMuted, marginTop: 10, marginBottom: 6 },
});
