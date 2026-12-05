import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useDomofon } from './DomofonContext';
import { api, type DemoLoginAccount } from './api';
import { COLORS, RADIUS } from './theme';

export const LoginScreen: React.FC = () => {
  const { login, loginDemo, mockMode, baseUrl } = useDomofon();
  const [name, setName] = useState('Tomek');
  const [password, setPassword] = useState('domownik');
  const [serverUrl, setServerUrl] = useState(baseUrl);
  const [useMock, setUseMock] = useState(mockMode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const [accounts, setAccounts] = useState<DemoLoginAccount[]>([]);

  useEffect(() => {
    let active = true;
    setAccounts([]);
    if (!useMock && serverUrl.trim()) {
      void api.demoAccounts(serverUrl.trim()).then(({ accounts }) => {
        if (active) setAccounts(accounts);
      }).catch(() => undefined);
    }
    return () => { active = false; };
  }, [serverUrl, useMock]);

  async function handleSubmit() {
    if (!name.trim()) {
      setError('Podaj swoje imię.');
      return;
    }
    await authenticate(() => login(name.trim(), password, useMock, serverUrl));
  }

  async function authenticate(action: () => Promise<void>) {
    setError('');
    setBusy(true);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nie udało się zalogować.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <View style={styles.brand}>
          <View style={styles.logoBox}>
            <Ionicons name="home-outline" size={32} color="#ffffff" />
          </View>
          <Text style={styles.title}>Domownik</Text>
          <Text style={styles.subtitle}>Domofon AI, obecność i wspólny czat</Text>
        </View>

        <View style={styles.card}>
          {!useMock && accounts.length > 0 && (
            <>
              <Text style={styles.label}>Wybierz domownika</Text>
              <View style={styles.accounts}>
                {accounts.map(({ id, name, role, color }) => (
                  <Pressable key={id} style={styles.account} accessibilityRole="button"
                    accessibilityLabel={`${name} · ${role}`} disabled={busy}
                    onPress={() => void authenticate(() => loginDemo(id, serverUrl))}>
                    <Text style={[styles.avatar, { backgroundColor: color }]}>{name[0]}</Text>
                    <Text style={styles.switchTitle}>{name}</Text>
                    <Text style={styles.switchSub}>{role}</Text>
                  </Pressable>
                ))}
              </View>
            </>
          )}
          <Text style={styles.label}>Imię domownika</Text>
          <TextInput
            style={styles.input}
            value={name}
            onChangeText={setName}
            placeholder="np. Tomek"
            placeholderTextColor={COLORS.inkSubtle}
            autoCapitalize="words"
          />

          <Text style={styles.label}>Hasło</Text>
          <TextInput
            style={styles.input}
            value={password}
            onChangeText={setPassword}
            placeholder="Hasło do domu"
            placeholderTextColor={COLORS.inkSubtle}
            secureTextEntry
          />

          <View style={styles.switchRow}>
            <View style={styles.switchInfo}>
              <Text style={styles.switchTitle}>Tryb demo (mock)</Text>
              <Text style={styles.switchSub}>Działa bez uruchomionego serwera Go</Text>
            </View>
            <Switch
              value={useMock}
              onValueChange={setUseMock}
              trackColor={{ false: COLORS.borderStrong, true: COLORS.accentSoft }}
              thumbColor={useMock ? COLORS.accent : '#f4f3f4'}
            />
          </View>

          {!useMock && (
            <>
              <Text style={styles.label}>Adres serwera Domownika</Text>
              <TextInput
                style={styles.input}
                value={serverUrl}
                onChangeText={setServerUrl}
                placeholder="http://127.0.0.1:8080"
                placeholderTextColor={COLORS.inkSubtle}
                autoCapitalize="none"
                autoCorrect={false}
              />
            </>
          )}

          {!!error && <Text style={styles.error}>{error}</Text>}

          <Pressable
            style={[styles.btn, busy && styles.btnDisabled]}
            onPress={handleSubmit}
            disabled={busy}
          >
            {busy ? (
              <ActivityIndicator color="#ffffff" />
            ) : (
              <Text style={styles.btnText}>Zaloguj się</Text>
            )}
          </Pressable>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: COLORS.bgApp },
  container: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: 20,
    gap: 24,
  },
  brand: {
    alignItems: 'center',
    gap: 8,
  },
  logoBox: {
    width: 64,
    height: 64,
    borderRadius: 18,
    backgroundColor: COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  title: {
    fontSize: 28,
    fontWeight: '800',
    color: COLORS.ink,
  },
  subtitle: {
    fontSize: 15,
    color: COLORS.inkMuted,
  },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 20,
    gap: 12,
  },
  accounts: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  account: {
    alignItems: 'center', minWidth: 68, padding: 8, gap: 2,
    borderWidth: 1, borderColor: COLORS.border, borderRadius: RADIUS.sm,
  },
  avatar: {
    width: 26, height: 26, lineHeight: 26, borderRadius: 13,
    textAlign: 'center', color: '#fff', fontWeight: '700', overflow: 'hidden',
  },
  label: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.inkMuted,
    marginTop: 4,
  },
  input: {
    backgroundColor: COLORS.surfaceTint,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 16,
    color: COLORS.ink,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
    marginTop: 4,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: COLORS.border,
  },
  switchInfo: { flex: 1, paddingRight: 12 },
  switchTitle: { fontSize: 15, fontWeight: '700', color: COLORS.ink },
  switchSub: { fontSize: 12, color: COLORS.inkMuted },
  error: {
    color: COLORS.urgent,
    fontSize: 14,
    fontWeight: '600',
  },
  btn: {
    marginTop: 8,
    backgroundColor: COLORS.accent,
    borderRadius: RADIUS.md,
    paddingVertical: 14,
    alignItems: 'center',
  },
  btnDisabled: { opacity: 0.6 },
  btnText: {
    color: '#ffffff',
    fontSize: 16,
    fontWeight: '700',
  },
});
