import React, { useMemo, useState } from 'react';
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

const WEEKDAYS = [
  { id: 1, label: 'Poniedziałek', short: 'Pon' },
  { id: 2, label: 'Wtorek', short: 'Wt' },
  { id: 3, label: 'Środa', short: 'Śr' },
  { id: 4, label: 'Czwartek', short: 'Czw' },
  { id: 5, label: 'Piątek', short: 'Pt' },
  { id: 6, label: 'Sobota', short: 'Sob' },
  { id: 7, label: 'Niedziela', short: 'Ndz' },
];

function fmtTime(sec: number): string {
  return new Date(sec * 1000).toLocaleTimeString('pl-PL', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function fmtDateTime(sec: number): string {
  return new Date(sec * 1000).toLocaleString('pl-PL', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function CalendarScreenEntry() {
  const Custom = resolveMobileVariant()?.CalendarScreen;
  if (Custom) return <Custom />;
  return <CalendarScreen />;
}

function CalendarScreen() {
  const { appState, domofon, refreshAll, showToast } = useDomofon();
  const [refreshing, setRefreshing] = useState(false);
  const [eventModal, setEventModal] = useState(false);
  const [schedModal, setSchedModal] = useState(false);

  // Add event form
  const [evTitle, setEvTitle] = useState('');
  const [evStart, setEvStart] = useState('09:00');
  const [evEnd, setEvEnd] = useState('16:00');
  const [evStatus, setEvStatus] = useState<'away' | 'home'>('away');

  // Add fixed schedule form
  const [scWeekday, setScWeekday] = useState(1);
  const [scTitle, setScTitle] = useState('');
  const [scStart, setScStart] = useState('08:30');
  const [scEnd, setScEnd] = useState('16:30');
  const [scStatus, setScStatus] = useState<'away' | 'home'>('away');

  const users = appState?.users ?? [];
  const meId = appState?.me.id ?? 1;
  const meUser = users.find((u) => u.id === meId);
  const currentManual: '' | 'home' | 'away' = meUser?.manual ? meUser.status : '';
  const usersById = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);

  const schedulesByDay = useMemo(() => {
    const map = new Map<number, typeof domofon extends null ? never : NonNullable<typeof domofon>['fixed_schedules']>();
    for (const d of WEEKDAYS) map.set(d.id, []);
    for (const s of domofon?.fixed_schedules ?? []) {
      map.get(s.weekday)?.push(s);
    }
    return map;
  }, [domofon?.fixed_schedules]);

  async function onRefresh() {
    setRefreshing(true);
    await refreshAll();
    setRefreshing(false);
  }

  async function setPresence(val: '' | 'home' | 'away') {
    try {
      await api.patchPresence(val);
      await refreshAll();
      showToast(
        val === ''
          ? 'Obecność według kalendarza.'
          : val === 'home'
            ? 'Oznaczono: w domu.'
            : 'Oznaczono: poza domem.'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Błąd zmiany statusu.', 'error');
    }
  }

  async function handleAddEvent() {
    if (!evTitle.trim()) {
      showToast('Podaj nazwę wpisu.', 'error');
      return;
    }
    const today = appState?.today ?? new Date().toISOString().slice(0, 10);
    try {
      await api.addEvent({
        title: evTitle.trim(),
        start: `${today}T${evStart}`,
        end: `${today}T${evEnd}`,
        source: 'manual',
        status: evStatus,
      });
      setEvTitle('');
      setEventModal(false);
      await refreshAll();
      showToast('Dodano wpis do kalendarza.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Nie udało się zapisać wpisu.', 'error');
    }
  }

  async function handleAddSchedule() {
    if (!scTitle.trim()) {
      showToast('Podaj nazwę stałego planu.', 'error');
      return;
    }
    try {
      await api.addSchedule({
        weekday: scWeekday,
        start: scStart,
        end: scEnd,
        title: scTitle.trim(),
        status: scStatus,
      });
      setScTitle('');
      setSchedModal(false);
      await refreshAll();
      showToast('Dodano slot do planu tygodniowego.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Nie udało się dodać slotu.', 'error');
    }
  }

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={COLORS.accent} />}
    >
      {/* Who is home right now */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Kto teraz w domu</Text>
        <View style={styles.card}>
          {users.map((u, idx) => {
            const isHome = u.status === 'home';
            return (
              <View key={u.id} style={[styles.userRow, idx > 0 && styles.rowDivider]}>
                <View style={[styles.avatar, { backgroundColor: u.color }]}>
                  <Text style={styles.avatarText}>{u.name.slice(0, 1).toUpperCase()}</Text>
                </View>
                <View style={styles.flex1}>
                  <Text style={styles.userName}>
                    {u.name} {u.id === meId ? '(Ty)' : ''}
                  </Text>
                  <Text style={styles.userSub}>
                    {isHome
                      ? u.manual
                        ? 'W domu · ustawione ręcznie'
                        : 'W domu'
                      : u.until
                        ? `Wróci ok. ${fmtTime(u.until)}`
                        : 'Poza domem'}
                  </Text>
                </View>
                <View style={[styles.badge, isHome ? styles.badgeHome : styles.badgeAway]}>
                  <Text style={[styles.badgeText, isHome ? { color: COLORS.fresh } : { color: COLORS.soon }]}>
                    {isHome ? 'W domu' : 'Poza domem'}
                  </Text>
                </View>
              </View>
            );
          })}
        </View>
      </View>

      {/* My status override */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Twój status obecności</Text>
        <View style={styles.segRow}>
          {[
            { val: '' as const, label: 'Wg planu' },
            { val: 'home' as const, label: 'W domu' },
            { val: 'away' as const, label: 'Poza domem' },
          ].map((opt) => (
            <Pressable
              key={opt.label}
              style={[styles.segBtn, currentManual === opt.val && styles.segBtnActive]}
              onPress={() => setPresence(opt.val)}
            >
              <Text style={[styles.segText, currentManual === opt.val && styles.segTextActive]}>
                {opt.label}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>

      {/* Calendar events */}
      <View style={styles.section}>
        <View style={styles.rowBetween}>
          <Text style={styles.sectionTitle}>Wydarzenia i wyjścia</Text>
          <Pressable style={styles.addSmallBtn} onPress={() => setEventModal(true)}>
            <Ionicons name="add" size={16} color="#ffffff" />
            <Text style={styles.addSmallText}>Dodaj</Text>
          </Pressable>
        </View>
        <View style={styles.card}>
          {(appState?.events ?? []).length === 0 ? (
            <Text style={styles.emptyText}>Brak zaplanowanych wydarzeń.</Text>
          ) : (
            (appState?.events ?? []).map((ev, idx) => {
              const owner = usersById.get(ev.user_id);
              const isHome = ev.status === 'home';
              return (
                <View key={ev.id} style={[styles.eventRow, idx > 0 && styles.rowDivider]}>
                  <View style={[styles.eventBar, { backgroundColor: owner?.color ?? COLORS.accent }]} />
                  <View style={styles.flex1}>
                    <Text style={styles.userName}>{ev.title}</Text>
                    <Text style={styles.userSub}>
                      {fmtDateTime(ev.start)} – {fmtTime(ev.end)} · {owner?.name ?? 'Domownik'} ·{' '}
                      {isHome ? 'w domu' : 'poza domem'}
                    </Text>
                  </View>
                  {ev.user_id === meId && (
                    <Pressable
                      onPress={async () => {
                        await api.deleteEvent(ev.id);
                        await refreshAll();
                        showToast('Usunięto wydarzenie.');
                      }}
                      hitSlop={8}
                    >
                      <Ionicons name="trash-outline" size={18} color={COLORS.inkMuted} />
                    </Pressable>
                  )}
                </View>
              );
            })
          )}
        </View>
      </View>

      {/* Fixed weekly recurring schedules */}
      <View style={styles.section}>
        <View style={styles.rowBetween}>
          <View>
            <Text style={styles.sectionTitle}>Sztywne plany cykliczne</Text>
            <Text style={styles.sectionSub}>Plan lekcji i godziny pracy powtarzane co tydzień</Text>
          </View>
          <Pressable style={styles.addSmallBtn} onPress={() => setSchedModal(true)}>
            <Ionicons name="add" size={16} color="#ffffff" />
            <Text style={styles.addSmallText}>Slot</Text>
          </Pressable>
        </View>

        <View style={styles.weekList}>
          {WEEKDAYS.map((day) => {
            const slots = schedulesByDay.get(day.id) ?? [];
            return (
              <View key={day.id} style={styles.dayCard}>
                <Text style={styles.dayTitle}>{day.label}</Text>
                {slots.length === 0 ? (
                  <Text style={styles.dayEmpty}>Brak stałych bloków</Text>
                ) : (
                  slots.map((slot) => {
                    const owner = usersById.get(slot.user_id);
                    const isHome = slot.status === 'home';
                    return (
                      <View key={slot.id} style={styles.slotRow}>
                        <View style={[styles.slotDot, { backgroundColor: owner?.color ?? COLORS.accent }]} />
                        <View style={styles.flex1}>
                          <Text style={styles.slotTitle}>
                            {slot.start}–{slot.end} · {slot.title}
                          </Text>
                          <Text style={styles.slotMeta}>
                            {owner?.name ?? 'Domownik'} · {isHome ? 'w domu' : 'poza domem'}
                          </Text>
                        </View>
                        {slot.user_id === meId && (
                          <Pressable
                            onPress={async () => {
                              await api.deleteSchedule(slot.id);
                              await refreshAll();
                              showToast('Usunięto slot z planu.');
                            }}
                            hitSlop={8}
                          >
                            <Ionicons name="trash-outline" size={17} color={COLORS.inkMuted} />
                          </Pressable>
                        )}
                      </View>
                    );
                  })
                )}
              </View>
            );
          })}
        </View>
      </View>

      {/* Modal: Add Event */}
      <Modal visible={eventModal} animationType="slide" transparent>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.rowBetween}>
              <Text style={styles.modalTitle}>Nowy wpis na dziś</Text>
              <Pressable onPress={() => setEventModal(false)}>
                <Ionicons name="close" size={24} color={COLORS.inkMuted} />
              </Pressable>
            </View>
            <Text style={styles.label}>Nazwa</Text>
            <TextInput
              style={styles.input}
              value={evTitle}
              onChangeText={setEvTitle}
              placeholder="np. Zajęcia, Praca zdalna"
              placeholderTextColor={COLORS.inkSubtle}
            />
            <View style={styles.row2}>
              <View style={styles.flex1}>
                <Text style={styles.label}>Od (HH:MM)</Text>
                <TextInput style={styles.input} value={evStart} onChangeText={setEvStart} />
              </View>
              <View style={styles.flex1}>
                <Text style={styles.label}>Do (HH:MM)</Text>
                <TextInput style={styles.input} value={evEnd} onChangeText={setEvEnd} />
              </View>
            </View>
            <Text style={styles.label}>Obecność</Text>
            <View style={styles.segRow}>
              <Pressable
                style={[styles.segBtn, evStatus === 'away' && styles.segBtnActive]}
                onPress={() => setEvStatus('away')}
              >
                <Text style={[styles.segText, evStatus === 'away' && styles.segTextActive]}>Poza domem</Text>
              </Pressable>
              <Pressable
                style={[styles.segBtn, evStatus === 'home' && styles.segBtnActive]}
                onPress={() => setEvStatus('home')}
              >
                <Text style={[styles.segText, evStatus === 'home' && styles.segTextActive]}>W domu</Text>
              </Pressable>
            </View>
            <Pressable style={styles.modalSubmit} onPress={handleAddEvent}>
              <Text style={styles.btnPrimaryText}>Zapisz wpis</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      {/* Modal: Add Fixed Schedule */}
      <Modal visible={schedModal} animationType="slide" transparent>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.rowBetween}>
              <Text style={styles.modalTitle}>Nowy slot tygodniowy</Text>
              <Pressable onPress={() => setSchedModal(false)}>
                <Ionicons name="close" size={24} color={COLORS.inkMuted} />
              </Pressable>
            </View>
            <Text style={styles.label}>Dzień tygodnia</Text>
            <View style={styles.dayChips}>
              {WEEKDAYS.map((d) => (
                <Pressable
                  key={d.id}
                  style={[styles.dayChip, scWeekday === d.id && styles.dayChipActive]}
                  onPress={() => setScWeekday(d.id)}
                >
                  <Text style={[styles.dayChipText, scWeekday === d.id && styles.segTextActive]}>{d.short}</Text>
                </Pressable>
              ))}
            </View>
            <Text style={styles.label}>Nazwa (np. Praca, Szkoła)</Text>
            <TextInput
              style={styles.input}
              value={scTitle}
              onChangeText={setScTitle}
              placeholder="np. Praca w biurze"
              placeholderTextColor={COLORS.inkSubtle}
            />
            <View style={styles.row2}>
              <View style={styles.flex1}>
                <Text style={styles.label}>Od (HH:MM)</Text>
                <TextInput style={styles.input} value={scStart} onChangeText={setScStart} />
              </View>
              <View style={styles.flex1}>
                <Text style={styles.label}>Do (HH:MM)</Text>
                <TextInput style={styles.input} value={scEnd} onChangeText={setScEnd} />
              </View>
            </View>
            <Text style={styles.label}>Status w tym czasie</Text>
            <View style={styles.segRow}>
              <Pressable
                style={[styles.segBtn, scStatus === 'away' && styles.segBtnActive]}
                onPress={() => setScStatus('away')}
              >
                <Text style={[styles.segText, scStatus === 'away' && styles.segTextActive]}>Poza domem</Text>
              </Pressable>
              <Pressable
                style={[styles.segBtn, scStatus === 'home' && styles.segBtnActive]}
                onPress={() => setScStatus('home')}
              >
                <Text style={[styles.segText, scStatus === 'home' && styles.segTextActive]}>W domu</Text>
              </Pressable>
            </View>
            <Pressable style={styles.modalSubmit} onPress={handleAddSchedule}>
              <Text style={styles.btnPrimaryText}>Dodaj do planu tygodniowego</Text>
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
  section: { gap: 10 },
  sectionTitle: { fontSize: 16, fontWeight: '800', color: COLORS.ink },
  sectionSub: { fontSize: 12, color: COLORS.inkMuted },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  flex1: { flex: 1 },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 14,
    gap: 10,
  },
  userRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  rowDivider: { borderTopWidth: 1, borderTopColor: COLORS.border, paddingTop: 10 },
  avatar: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: '#ffffff', fontWeight: '800', fontSize: 15 },
  userName: { fontSize: 15, fontWeight: '700', color: COLORS.ink },
  userSub: { fontSize: 12, color: COLORS.inkMuted, marginTop: 1 },
  badge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  badgeHome: { backgroundColor: COLORS.freshSoft },
  badgeAway: { backgroundColor: COLORS.soonSoft },
  badgeText: { fontSize: 12, fontWeight: '700' },
  segRow: { flexDirection: 'row', gap: 8 },
  segBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    backgroundColor: COLORS.surface,
    alignItems: 'center',
  },
  segBtnActive: { backgroundColor: COLORS.accent, borderColor: COLORS.accent },
  segText: { fontSize: 13, fontWeight: '700', color: COLORS.inkMuted },
  segTextActive: { color: '#ffffff' },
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
  emptyText: { color: COLORS.inkMuted, fontSize: 14 },
  eventRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  eventBar: { width: 4, height: 32, borderRadius: 2 },
  weekList: { gap: 8 },
  dayCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 12,
    gap: 8,
  },
  dayTitle: { fontSize: 14, fontWeight: '800', color: COLORS.ink },
  dayEmpty: { fontSize: 12, color: COLORS.inkSubtle },
  slotRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  slotDot: { width: 8, height: 8, borderRadius: 4 },
  slotTitle: { fontSize: 13, fontWeight: '700', color: COLORS.ink },
  slotMeta: { fontSize: 12, color: COLORS.inkMuted },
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
  row2: { flexDirection: 'row', gap: 10 },
  dayChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  dayChip: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
  },
  dayChipActive: { backgroundColor: COLORS.accent, borderColor: COLORS.accent },
  dayChipText: { fontSize: 12, fontWeight: '700', color: COLORS.inkMuted },
  modalSubmit: {
    marginTop: 10,
    backgroundColor: COLORS.accent,
    paddingVertical: 13,
    borderRadius: RADIUS.md,
    alignItems: 'center',
  },
  btnPrimaryText: { color: '#ffffff', fontWeight: '700', fontSize: 14 },
});
