import React from 'react';
import '../src/geofence';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { Slot } from 'expo-router';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { DomofonProvider, useDomofon } from '../src/DomofonContext';
import { LoginScreen } from '../src/LoginScreen';
import { COLORS, RADIUS } from '../src/theme';

function RootGate() {
  const { ready, loggedIn, toast } = useDomofon();

  if (!ready) {
    return (
      <View style={styles.boot}>
        <ActivityIndicator size="large" color={COLORS.accent} />
        <Text style={styles.bootText}>Ładowanie Domownika…</Text>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      {loggedIn ? <Slot /> : <LoginScreen />}
      {toast && (
        <View
          style={[
            styles.toast,
            toast.tone === 'error' ? styles.toastError : styles.toastInfo,
          ]}
        >
          <Text style={styles.toastText}>{toast.msg}</Text>
        </View>
      )}
    </View>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <DomofonProvider>
        <StatusBar style="dark" />
        <RootGate />
      </DomofonProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: COLORS.bgApp },
  boot: {
    flex: 1,
    backgroundColor: COLORS.bgApp,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  bootText: { color: COLORS.inkMuted, fontSize: 15, fontWeight: '600' },
  toast: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 84,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: RADIUS.md,
    shadowColor: '#000',
    shadowOpacity: 0.16,
    shadowRadius: 8,
    elevation: 4,
  },
  toastInfo: { backgroundColor: COLORS.ink },
  toastError: { backgroundColor: COLORS.urgent },
  toastText: { color: '#ffffff', fontSize: 14, fontWeight: '600', textAlign: 'center' },
});
