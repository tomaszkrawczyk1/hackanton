import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Image,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Location from 'expo-location';
import { api, getAuthHeaders, guardIncidentClipUrl } from '../../src/api';
import { useDomofon } from '../../src/DomofonContext';
import {
  DEFAULT_HOME_RADIUS_M,
  evaluatePositionAgainstZone,
  MAX_CREDIBLE_ACCURACY_M,
  startNativeGeofencing,
  stopNativeGeofencing,
} from '../../src/geofence';
import {
  getStoredGeofenceOptIn,
  getStoredHomeZone,
  setStoredGeofenceOptIn,
  setStoredHomeZone,
  type HomeZone,
} from '../../src/storage';
import { COLORS, RADIUS } from '../../src/theme';
import { resolveMobileVariant } from '../../src/variants/registry';
import type { GuardCameraConfig, GuardIncident } from '../../src/types';

function formatUnix(sec: number): string {
  if (!sec) return '—';
  return new Date(sec * 1000).toLocaleTimeString('pl-PL', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function clamp01(v: number): number {
  return Math.max(0.05, Math.min(1, Math.round(v * 20) / 20));
}

export default function GuardScreenEntry() {
  const Custom = resolveMobileVariant()?.GuardScreen;
  if (Custom) return <Custom />;
  return <GuardScreen />;
}

function GuardScreen() {
  const { guardIncidents, guardCamera, mockMode, refreshAll, showToast } = useDomofon();
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [clipIncident, setClipIncident] = useState<GuardIncident | null>(null);
  const [dialerOpen, setDialerOpen] = useState(false);
  const [dialerStep, setDialerStep] = useState<'ready' | 'calling'>('ready');

  // ROI config state
  const [camCfg, setCamCfg] = useState<GuardCameraConfig>({
    roi: { x: 0.15, y: 0.2, width: 0.7, height: 0.6 },
    enabled: true,
  });
  const [camDirty, setCamDirty] = useState(false);

  // Geofence GPS opt-in & local home zone state
  const [homeZone, setHomeZone] = useState<HomeZone | null>(null);
  const [gpsOptIn, setGpsOptIn] = useState(false);
  const [gpsStatus, setGpsStatus] = useState<string>('Wyłączony (opt-in)');
  const [lastInside, setLastInside] = useState<boolean | null>(null);
  const webWatchIdRef = useRef<number | null>(null);
  const lastSentInsideRef = useRef<boolean | null>(null);

  useEffect(() => {
    if (guardCamera && !camDirty) {
      setCamCfg(guardCamera);
    }
  }, [guardCamera, camDirty]);

  async function onRefresh() {
    setRefreshing(true);
    await refreshAll();
    setRefreshing(false);
  }

  async function handleConfirmMe(id: number) {
    setBusyId(`confirm-${id}`);
    try {
      await api.confirmGuardIncident(id);
      await refreshAll();
      showToast('Potwierdzono („To ja”) — alarm wyciszony.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Nie udało się potwierdzić.', 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function handleSaveCamera() {
    setBusyId('save-cam');
    try {
      await api.putGuardCamera(camCfg);
      setCamDirty(false);
      await refreshAll();
      showToast('Zapisano ustawienia kamery i ROI.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Nie udało się zapisać ROI.', 'error');
    } finally {
      setBusyId(null);
    }
  }

  const evaluateAndReportGps = useCallback(
    async (
      zone: HomeZone,
      coords: { latitude: number; longitude: number; accuracy?: number | null },
      timestampMs?: number,
      onlyOnTransition = false
    ) => {
      const evalRes = evaluatePositionAgainstZone(zone, coords, timestampMs);
      if (!evalRes.valid) {
        setGpsStatus(evalRes.reason ?? 'Pozycja GPS odrzucona (niska dokładność / nieaktualna).');
        return;
      }
      if (onlyOnTransition && lastSentInsideRef.current === evalRes.inside) {
        setGpsStatus(
          `${Platform.OS === 'web' ? 'Web foreground' : 'GPS'}: ${evalRes.inside ? 'w strefie' : 'poza strefą'} (${Math.round(evalRes.distanceM)} m, ±${Math.round(evalRes.accuracy)} m)`
        );
        return;
      }
      try {
        await api.postGuardPresence({
          inside: evalRes.inside,
          observed_at: evalRes.observedAt,
          accuracy: evalRes.accuracy,
          source: 'gps',
        });
        lastSentInsideRef.current = evalRes.inside;
        setLastInside(evalRes.inside);
        setGpsStatus(
          `${Platform.OS === 'web' ? 'Web foreground' : 'GPS'}: ${evalRes.inside ? 'w strefie' : 'poza strefą'} (${Math.round(evalRes.distanceM)} m, ±${Math.round(evalRes.accuracy)} m)`
        );
        await refreshAll();
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Błąd wysyłki obecności GPS.', 'error');
      }
    },
    [refreshAll, showToast]
  );

  const stopWebWatch = useCallback(() => {
    if (Platform.OS === 'web' && webWatchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.clearWatch(webWatchIdRef.current);
      webWatchIdRef.current = null;
    }
  }, []);

  const startWebWatch = useCallback(
    (zone: HomeZone) => {
      stopWebWatch();
      if (typeof navigator === 'undefined' || !navigator.geolocation) {
        setGpsStatus('Brak geolokalizacji w przeglądarce — użyj przycisków demo.');
        return;
      }
      setGpsStatus('Aktywny (web foreground fallback — bez działania w tle)');
      webWatchIdRef.current = navigator.geolocation.watchPosition(
        (pos) => {
          void evaluateAndReportGps(zone, pos.coords, pos.timestamp, true);
        },
        () => {
          setGpsStatus('Odmowa lub błąd GPS w przeglądarce.');
        },
        { enableHighAccuracy: true, maximumAge: 15000, timeout: 15000 }
      );
    },
    [evaluateAndReportGps, stopWebWatch]
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [zone, optIn] = await Promise.all([getStoredHomeZone(), getStoredGeofenceOptIn()]);
      if (cancelled) return;
      setHomeZone(zone);
      setGpsOptIn(optIn && zone !== null);
      if (optIn && zone) {
        if (Platform.OS === 'web') {
          startWebWatch(zone);
        } else {
          const res = await startNativeGeofencing(zone);
          if (!cancelled) {
            setGpsStatus(res.ok ? `Geofence w tle aktywny (promień ${zone.radius} m)` : (res.error ?? 'Błąd geofence'));
          }
        }
      }
    })();
    return () => {
      cancelled = true;
      stopWebWatch();
    };
  }, [startWebWatch, stopWebWatch]);

  async function handleSetHomeZoneHere() {
    setBusyId('set-home');
    try {
      let lat: number;
      let lon: number;
      let acc: number | null;

      if (Platform.OS === 'web') {
        if (!navigator.geolocation) {
          showToast('Brak geolokalizacji w przeglądarce.', 'error');
          return;
        }
        const pos = await new Promise<GeolocationPosition>((resolve, reject) =>
          navigator.geolocation.getCurrentPosition(resolve, reject, {
            enableHighAccuracy: true,
            maximumAge: 0,
            timeout: 15000,
          })
        );
        lat = pos.coords.latitude;
        lon = pos.coords.longitude;
        acc = pos.coords.accuracy;
      } else {
        const fg = await Location.requestForegroundPermissionsAsync();
        if (fg.status !== 'granted') {
          showToast('Przyznaj uprawnienia lokalizacji, aby zapisać strefę domu.', 'error');
          return;
        }
        const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
        lat = loc.coords.latitude;
        lon = loc.coords.longitude;
        acc = loc.coords.accuracy;
      }

      if (acc === null || !Number.isFinite(acc) || acc <= 0 || acc > MAX_CREDIBLE_ACCURACY_M) {
        showToast(
          `Zbyt niska dokładność GPS (±${acc ? Math.round(acc) : '?'} m > ${MAX_CREDIBLE_ACCURACY_M} m). Spróbuj ponownie.`,
          'error'
        );
        return;
      }

      const nextZone: HomeZone = {
        latitude: lat,
        longitude: lon,
        radius: DEFAULT_HOME_RADIUS_M,
        updatedAt: Math.floor(Date.now() / 1000),
      };
      await setStoredHomeZone(nextZone);
      setHomeZone(nextZone);
      lastSentInsideRef.current = null;
      showToast(`Zapisano strefę domu lokalnie (promień ${nextZone.radius} m, ±${Math.round(acc)} m).`);

      if (gpsOptIn) {
        if (Platform.OS === 'web') {
          startWebWatch(nextZone);
        } else {
          await startNativeGeofencing(nextZone);
          setGpsStatus(`Geofence w tle aktywny (promień ${nextZone.radius} m)`);
        }
      }
    } catch {
      showToast('Nie udało się pobrać pozycji GPS do ustawienia strefy.', 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function sendDemoPresence(inside: boolean, accuracy = 12) {
    setBusyId(`gps-${inside}`);
    try {
      await api.postGuardPresence({
        inside,
        observed_at: Math.floor(Date.now() / 1000),
        accuracy,
        source: 'gps-demo',
      });
      setLastInside(inside);
      setGpsStatus(
        `Demo (gps-demo): ${inside ? 'w strefie domu' : 'poza domem'} (±${Math.round(accuracy)} m)`
      );
      await refreshAll();
      showToast(inside ? 'DEMO: w domu' : 'DEMO: poza domem');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Błąd wysyłki obecności demo.', 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function toggleGpsOptIn(next: boolean) {
    if (!next) {
      setGpsOptIn(false);
      await setStoredGeofenceOptIn(false);
      stopWebWatch();
      await stopNativeGeofencing();
      setGpsStatus('Wyłączony (opt-in)');
      return;
    }

    if (!homeZone) {
      setGpsOptIn(false);
      await setStoredGeofenceOptIn(false);
      setGpsStatus('Najpierw kliknij „Ustaw strefę domu tutaj”.');
      showToast('Najpierw ustaw lokalną strefę domu.', 'error');
      return;
    }

    setGpsOptIn(true);
    await setStoredGeofenceOptIn(true);

    if (Platform.OS === 'web') {
      startWebWatch(homeZone);
      return;
    }

    try {
      const res = await startNativeGeofencing(homeZone);
      if (!res.ok) {
        setGpsOptIn(false);
        await setStoredGeofenceOptIn(false);
        setGpsStatus(res.error ?? 'Brak uprawnień geofence.');
        showToast(res.error ?? 'Przyznaj uprawnienia lokalizacji w tle.', 'error');
        return;
      }
      setGpsStatus(`Geofence w tle aktywny (promień ${homeZone.radius} m)`);
      const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      await evaluateAndReportGps(homeZone, loc.coords, loc.timestamp, false);
    } catch {
      setGpsStatus('Nie udało się uruchomić natywnego geofence.');
    }
  }

  function updateRoi(patch: Partial<GuardCameraConfig['roi']>) {
    setCamDirty(true);
    setCamCfg((prev) => {
      const x = clamp01(patch.x ?? prev.roi.x);
      const y = clamp01(patch.y ?? prev.roi.y);
      const width = Math.min(1 - x, clamp01(patch.width ?? prev.roi.width));
      const height = Math.min(1 - y, clamp01(patch.height ?? prev.roi.height));
      return { ...prev, roi: { x, y, width, height } };
    });
  }

  const activeIncidents = guardIncidents.filter((i) => i.status !== 'cleared');
  const pastIncidents = guardIncidents.filter((i) => i.status === 'cleared');

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={COLORS.accent} />}
    >
      {/* Active Incidents */}
      <View style={styles.section}>
        <View style={styles.rowBetween}>
          <Text style={styles.sectionTitle}>Incydenty Strażnika ({activeIncidents.length})</Text>
          <Pressable
            style={styles.dialerChip}
            onPress={() => {
              setDialerStep('ready');
              setDialerOpen(true);
            }}
          >
            <Ionicons name="call" size={14} color={COLORS.urgent} />
            <Text style={styles.dialerChipText}>112 (DEMO)</Text>
          </Pressable>
        </View>

        {activeIncidents.length === 0 ? (
          <View style={styles.okCard}>
            <Ionicons name="shield-checkmark" size={22} color={COLORS.fresh} />
            <View style={styles.flex1}>
              <Text style={styles.okTitle}>Wszystko spokojnie</Text>
              <Text style={styles.okSub}>Brak aktywnych alertów naruszenia.</Text>
            </View>
          </View>
        ) : (
          activeIncidents.map((inc) => {
            const isAlarm = inc.status === 'alarm';
            return (
              <View
                key={inc.id}
                style={[styles.incCard, isAlarm ? styles.incCardAlarm : styles.incCardWarn]}
              >
                <View style={styles.rowBetween}>
                  <View style={styles.badgeRow}>
                    <Ionicons
                      name={isAlarm ? 'warning' : 'eye-outline'}
                      size={16}
                      color={isAlarm ? COLORS.urgent : COLORS.soon}
                    />
                    <Text style={[styles.incBadge, { color: isAlarm ? COLORS.urgent : COLORS.soon }]}>
                      {isAlarm ? 'ALARM' : inc.status === 'verify' ? 'WERYFIKACJA' : 'OSTRZEŻENIE'}
                    </Text>
                  </View>
                  <Text style={styles.mutedTime}>Od {formatUnix(inc.opened_at)}</Text>
                </View>

                <Text style={styles.incReason}>{inc.reason || 'Wykryto aktywność w domu.'}</Text>
                {inc.deadline > 0 && (
                  <Text style={styles.incMeta}>Termin potwierdzenia: {formatUnix(inc.deadline)}</Text>
                )}

                <View style={styles.btnRow}>
                  <Pressable
                    style={[styles.btnFresh, busyId !== null && styles.btnDisabled]}
                    disabled={busyId !== null}
                    onPress={() => handleConfirmMe(inc.id)}
                  >
                    <Ionicons name="checkmark-circle-outline" size={16} color="#ffffff" />
                    <Text style={styles.btnText}>To ja</Text>
                  </Pressable>

                  {inc.has_clip && (
                    <Pressable style={styles.btnSecondary} onPress={() => setClipIncident(inc)}>
                      <Ionicons name="videocam-outline" size={16} color={COLORS.accentStrong} />
                      <Text style={styles.btnSecText}>Klip</Text>
                    </Pressable>
                  )}

                  <Pressable
                    style={styles.btnDanger}
                    onPress={() => {
                      setDialerStep('ready');
                      setDialerOpen(true);
                    }}
                  >
                    <Ionicons name="call" size={15} color="#ffffff" />
                    <Text style={styles.btnText}>112</Text>
                  </Pressable>
                </View>
              </View>
            );
          })
        )}
      </View>

      {/* Geofence GPS (Opt-in) */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Geofence GPS (opt-in)</Text>
        <View style={styles.card}>
          <View style={styles.rowBetween}>
            <View style={styles.flex1}>
              <Text style={styles.itemTitle}>Automatyczna obecność GPS</Text>
              <Text style={styles.itemSub}>{gpsStatus}</Text>
            </View>
            <Switch
              value={gpsOptIn}
              onValueChange={(v) => void toggleGpsOptIn(v)}
              trackColor={{ false: COLORS.borderStrong, true: COLORS.accentSoft }}
              thumbColor={gpsOptIn ? COLORS.accent : '#f4f3f4'}
            />
          </View>

          <View style={styles.zoneBox}>
            <View style={styles.flex1}>
              <Text style={styles.zoneTitle}>
                {homeZone
                  ? `Strefa domu zapisana lokalnie (promień ${homeZone.radius} m)`
                  : 'Strefa domu nieustawiona'}
              </Text>
              <Text style={styles.itemSub}>
                {homeZone
                  ? `Zaktualizowano: ${formatUnix(homeZone.updatedAt)} · współrzędne pozostają wyłącznie na urządzeniu`
                  : 'Zapisz lokalnie punkt odniesienia, zanim włączysz geofence.'}
              </Text>
            </View>
            <Pressable
              style={[styles.btnSecondarySm, busyId !== null && styles.btnDisabled]}
              disabled={busyId !== null}
              onPress={() => void handleSetHomeZoneHere()}
            >
              <Text style={styles.btnSecText}>Ustaw strefę domu tutaj</Text>
            </Pressable>
          </View>

          <View style={styles.btnRow}>
            <Pressable
              style={[
                styles.geoBtn,
                lastInside === true && styles.geoBtnActive,
                busyId !== null && styles.btnDisabled,
              ]}
              disabled={busyId !== null}
              onPress={() => void sendDemoPresence(true, 10)}
            >
              <Text style={[styles.geoBtnText, lastInside === true && styles.geoBtnTextActive]}>
                Symuluj: W domu (DEMO)
              </Text>
            </Pressable>
            <Pressable
              style={[
                styles.geoBtn,
                lastInside === false && styles.geoBtnActive,
                busyId !== null && styles.btnDisabled,
              ]}
              disabled={busyId !== null}
              onPress={() => void sendDemoPresence(false, 18)}
            >
              <Text style={[styles.geoBtnText, lastInside === false && styles.geoBtnTextActive]}>
                Symuluj: Poza domem (DEMO)
              </Text>
            </Pressable>
          </View>
        </View>
      </View>

      {/* Camera ROI */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Kamera i strefa ROI</Text>
        <View style={styles.card}>
          <View style={styles.rowBetween}>
            <View style={styles.flex1}>
              <Text style={styles.itemTitle}>Detekcja ruchu w strefie</Text>
              <Text style={styles.itemSub}>Wartości znormalizowane 0..1</Text>
            </View>
            <Switch
              value={camCfg.enabled}
              onValueChange={(v) => {
                setCamDirty(true);
                setCamCfg((p) => ({ ...p, enabled: v }));
              }}
              trackColor={{ false: COLORS.borderStrong, true: COLORS.accentSoft }}
              thumbColor={camCfg.enabled ? COLORS.accent : '#f4f3f4'}
            />
          </View>

          {/* Visual ROI preview box */}
          <View style={styles.roiPreview}>
            <View
              style={[
                styles.roiRect,
                {
                  left: `${camCfg.roi.x * 100}%`,
                  top: `${camCfg.roi.y * 100}%`,
                  width: `${camCfg.roi.width * 100}%`,
                  height: `${camCfg.roi.height * 100}%`,
                },
              ]}
            >
              <Text style={styles.roiRectLabel}>ROI</Text>
            </View>
          </View>

          <View style={styles.presetRow}>
            {[
              { label: 'Cały kadr', roi: { x: 0.05, y: 0.05, width: 0.9, height: 0.9 } },
              { label: 'Drzwi (środek)', roi: { x: 0.2, y: 0.15, width: 0.6, height: 0.7 } },
              { label: 'Prawa', roi: { x: 0.45, y: 0.1, width: 0.5, height: 0.8 } },
            ].map((p) => (
              <Pressable
                key={p.label}
                style={styles.presetChip}
                onPress={() => {
                  setCamDirty(true);
                  setCamCfg((prev) => ({ ...prev, roi: p.roi }));
                }}
              >
                <Text style={styles.presetText}>{p.label}</Text>
              </Pressable>
            ))}
          </View>

          <View style={styles.roiGrid}>
            {[
              { key: 'x' as const, label: 'X', val: camCfg.roi.x },
              { key: 'y' as const, label: 'Y', val: camCfg.roi.y },
              { key: 'width' as const, label: 'Szer.', val: camCfg.roi.width },
              { key: 'height' as const, label: 'Wys.', val: camCfg.roi.height },
            ].map((item) => (
              <View key={item.key} style={styles.roiControl}>
                <Text style={styles.roiCtrlLabel}>
                  {item.label}: {item.val.toFixed(2)}
                </Text>
                <View style={styles.roiSteppers}>
                  <Pressable
                    style={styles.stepBtn}
                    onPress={() => updateRoi({ [item.key]: item.val - 0.05 })}
                  >
                    <Text style={styles.stepBtnText}>-</Text>
                  </Pressable>
                  <Pressable
                    style={styles.stepBtn}
                    onPress={() => updateRoi({ [item.key]: item.val + 0.05 })}
                  >
                    <Text style={styles.stepBtnText}>+</Text>
                  </Pressable>
                </View>
              </View>
            ))}
          </View>

          <Pressable
            style={[styles.saveBtn, !camDirty && styles.btnDisabled]}
            disabled={!camDirty || busyId !== null}
            onPress={handleSaveCamera}
          >
            <Text style={styles.btnText}>Zapisz ROI kamery</Text>
          </Pressable>
        </View>
      </View>

      {/* Past Incidents */}
      {pastIncidents.length > 0 && (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Poprzednie incydenty</Text>
          <View style={styles.card}>
            {pastIncidents.map((inc, idx) => (
              <View key={inc.id} style={[styles.pastRow, idx > 0 && styles.rowDivider]}>
                <View style={styles.flex1}>
                  <Text style={styles.itemTitle}>{inc.reason || `Incydent #${inc.id}`}</Text>
                  <Text style={styles.itemSub}>
                    {formatUnix(inc.opened_at)} · Wyciszony
                  </Text>
                </View>
                {inc.has_clip && (
                  <Pressable style={styles.btnSecondarySm} onPress={() => setClipIncident(inc)}>
                    <Text style={styles.btnSecText}>Klip</Text>
                  </Pressable>
                )}
              </View>
            ))}
          </View>
        </View>
      )}

      {/* Clip Preview Modal */}
      <Modal visible={clipIncident !== null} animationType="fade" transparent>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.rowBetween}>
              <Text style={styles.modalTitle}>Podgląd klipu #{clipIncident?.id}</Text>
              <Pressable onPress={() => setClipIncident(null)}>
                <Ionicons name="close" size={24} color={COLORS.inkMuted} />
              </Pressable>
            </View>
            {clipIncident && (
              mockMode ? (
                <View style={styles.mockClipBox}>
                  <Ionicons name="videocam" size={40} color={COLORS.accentSoft} />
                  <Text style={styles.mockClipTitle}>Klatka z kamery wejściowej (DEMO)</Text>
                  <Text style={styles.mockClipSub}>{clipIncident.reason}</Text>
                </View>
              ) : (
                <Image
                  source={{
                    uri: guardIncidentClipUrl(clipIncident.id),
                    headers: getAuthHeaders(),
                  }}
                  style={styles.clipImage}
                  resizeMode="contain"
                />
              )
            )}
            <Pressable style={styles.saveBtn} onPress={() => setClipIncident(null)}>
              <Text style={styles.btnText}>Zamknij</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      {/* Simulated 112 Dialer Modal (Demo Only) */}
      <Modal visible={dialerOpen} animationType="slide" transparent>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.rowBetween}>
              <Text style={styles.modalTitle}>Symulator połączenia 112</Text>
              <Pressable onPress={() => setDialerOpen(false)}>
                <Ionicons name="close" size={24} color={COLORS.inkMuted} />
              </Pressable>
            </View>
            <View style={styles.demoNotice}>
              <Text style={styles.demoNoticeText}>
                TRYB DEMO: Ręczny dialer 112 jest wyłącznie symulacją — aplikacja nie wykonuje realnego połączenia alarmowego.
              </Text>
            </View>
            {dialerStep === 'ready' ? (
              <Pressable style={styles.btnDangerFull} onPress={() => setDialerStep('calling')}>
                <Ionicons name="call" size={18} color="#ffffff" />
                <Text style={styles.btnText}>Symuluj połączenie z 112</Text>
              </Pressable>
            ) : (
              <View style={styles.callingBox}>
                <Text style={styles.callingTitle}>Łączenie z 112 (SYMULACJA)…</Text>
                <Text style={styles.callingSub}>Przekazywanie lokalizacji domu i statusu alarmu.</Text>
                <Pressable style={styles.saveBtn} onPress={() => setDialerOpen(false)}>
                  <Text style={styles.btnText}>Rozłącz symulację</Text>
                </Pressable>
              </View>
            )}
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
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  flex1: { flex: 1 },
  dialerChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: COLORS.urgentSoft,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  dialerChipText: { color: COLORS.urgent, fontWeight: '800', fontSize: 12 },
  okCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: COLORS.freshSoft,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: '#a7f3d0',
    padding: 16,
  },
  okTitle: { fontSize: 15, fontWeight: '800', color: COLORS.ink },
  okSub: { fontSize: 13, color: COLORS.inkMuted },
  incCard: {
    borderRadius: RADIUS.lg,
    borderWidth: 1.5,
    padding: 14,
    gap: 8,
  },
  incCardWarn: { backgroundColor: COLORS.soonSoft, borderColor: '#f59e0b' },
  incCardAlarm: { backgroundColor: COLORS.urgentSoft, borderColor: COLORS.urgent },
  badgeRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  incBadge: { fontSize: 12, fontWeight: '800' },
  mutedTime: { fontSize: 12, color: COLORS.inkMuted, fontWeight: '600' },
  incReason: { fontSize: 15, fontWeight: '700', color: COLORS.ink },
  incMeta: { fontSize: 12, color: COLORS.inkMuted },
  btnRow: { flexDirection: 'row', gap: 8, marginTop: 4 },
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
  btnSecondary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: RADIUS.sm,
  },
  btnSecondarySm: {
    backgroundColor: COLORS.surfaceTint,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RADIUS.sm,
  },
  btnDanger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: COLORS.urgent,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: RADIUS.sm,
  },
  btnDangerFull: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: COLORS.urgent,
    paddingVertical: 13,
    borderRadius: RADIUS.md,
  },
  btnText: { color: '#ffffff', fontWeight: '700', fontSize: 14 },
  btnSecText: { color: COLORS.accentStrong, fontWeight: '700', fontSize: 13 },
  btnDisabled: { opacity: 0.45 },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 14,
    gap: 12,
  },
  itemTitle: { fontSize: 15, fontWeight: '700', color: COLORS.ink },
  itemSub: { fontSize: 12, color: COLORS.inkMuted, marginTop: 2 },
  geoBtn: {
    flex: 1,
    paddingVertical: 9,
    paddingHorizontal: 8,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    backgroundColor: COLORS.surfaceTint,
    alignItems: 'center',
  },
  geoBtnActive: { backgroundColor: COLORS.accent, borderColor: COLORS.accent },
  geoBtnText: { fontSize: 12, fontWeight: '700', color: COLORS.ink },
  geoBtnTextActive: { color: '#ffffff' },
  roiPreview: {
    height: 150,
    borderRadius: RADIUS.md,
    backgroundColor: '#0f2230',
    position: 'relative',
    overflow: 'hidden',
  },
  roiRect: {
    position: 'absolute',
    borderWidth: 2,
    borderColor: '#38bdf8',
    backgroundColor: 'rgba(14, 116, 144, 0.25)',
    alignItems: 'flex-start',
    justifyContent: 'flex-start',
    padding: 4,
  },
  roiRectLabel: {
    color: '#e0f2fe',
    fontSize: 11,
    fontWeight: '800',
    backgroundColor: 'rgba(14, 116, 144, 0.85)',
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
  },
  presetRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  presetChip: {
    backgroundColor: COLORS.accentSoft,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
  },
  presetText: { fontSize: 12, fontWeight: '700', color: COLORS.accentStrong },
  roiGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  roiControl: {
    width: '48%',
    backgroundColor: COLORS.surfaceTint,
    borderRadius: RADIUS.sm,
    padding: 8,
    gap: 6,
  },
  roiCtrlLabel: { fontSize: 12, fontWeight: '700', color: COLORS.ink },
  roiSteppers: { flexDirection: 'row', gap: 8 },
  stepBtn: {
    flex: 1,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    borderRadius: 6,
    paddingVertical: 4,
    alignItems: 'center',
  },
  stepBtnText: { fontSize: 16, fontWeight: '800', color: COLORS.accentStrong },
  saveBtn: {
    backgroundColor: COLORS.accent,
    paddingVertical: 12,
    borderRadius: RADIUS.md,
    alignItems: 'center',
  },
  pastRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  rowDivider: { borderTopWidth: 1, borderTopColor: COLORS.border, paddingTop: 10 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(17, 34, 48, 0.55)',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    padding: 18,
    gap: 14,
  },
  modalTitle: { fontSize: 17, fontWeight: '800', color: COLORS.ink },
  clipImage: { width: '100%', height: 220, borderRadius: RADIUS.md, backgroundColor: '#0f2230' },
  mockClipBox: {
    height: 190,
    borderRadius: RADIUS.md,
    backgroundColor: '#0f2230',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
    gap: 8,
  },
  mockClipTitle: { color: '#ffffff', fontWeight: '800', fontSize: 15 },
  mockClipSub: { color: '#9cb8ca', fontSize: 12, textAlign: 'center' },
  demoNotice: {
    backgroundColor: COLORS.soonSoft,
    borderRadius: RADIUS.md,
    padding: 12,
    borderWidth: 1,
    borderColor: '#f59e0b',
  },
  demoNoticeText: { fontSize: 13, color: COLORS.ink, fontWeight: '600', lineHeight: 18 },
  callingBox: { alignItems: 'center', gap: 10, paddingVertical: 8 },
  callingTitle: { fontSize: 17, fontWeight: '800', color: COLORS.urgent },
  callingSub: { fontSize: 13, color: COLORS.inkMuted, textAlign: 'center' },
  zoneBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.bgApp,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  zoneTitle: { fontSize: 13, fontWeight: '700', color: COLORS.ink },
});
