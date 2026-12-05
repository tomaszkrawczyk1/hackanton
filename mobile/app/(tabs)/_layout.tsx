import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Tabs } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useDomofon } from '../../src/DomofonContext';
import { COLORS } from '../../src/theme';
import { resolveMobileVariant } from '../../src/variants/registry';

export default function TabsLayout() {
  const { pendingCount, guardPendingCount, appState, mockMode, logout } = useDomofon();
  const insets = useSafeAreaInsets();
  const variant = resolveMobileVariant();
  const T = variant?.tokens ?? COLORS;
  const homeCount = (appState?.users ?? []).filter((u) => u.status === 'home').length;
  const totalUsers = appState?.users.length ?? 0;

  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: T.surface },
        headerTitleStyle: { color: T.ink, fontWeight: '800', fontSize: 18 },
        headerShadowVisible: false,
        tabBarStyle: {
          backgroundColor: T.surface,
          borderTopColor: T.border,
          height: 74 + insets.bottom,
          minHeight: 74 + insets.bottom,
          paddingBottom: Math.max(10, insets.bottom + 6),
          paddingTop: 8,
        },
        tabBarItemStyle: {
          minHeight: 56,
          paddingVertical: 2,
          justifyContent: 'center',
        },
        tabBarIconStyle: {
          marginBottom: 2,
        },
        tabBarActiveTintColor: T.accent,
        tabBarInactiveTintColor: T.inkSubtle,
        tabBarLabelStyle: {
          fontSize: 12,
          fontWeight: '700',
          lineHeight: 16,
          minHeight: 18,
          flexShrink: 0,
        },
        headerRight: () => (
          <View style={styles.headerRight}>
            {mockMode && (
              <View style={styles.mockPill}>
                <Text style={styles.mockPillText}>MOCK</Text>
              </View>
            )}
            <View style={styles.homePill}>
              <Text style={styles.homePillText}>
                W domu {homeCount}/{totalUsers}
              </Text>
            </View>
            <Pressable onPress={() => void logout()} style={styles.logoutBtn} hitSlop={8}>
              <Ionicons name="log-out-outline" size={20} color={COLORS.inkMuted} />
            </Pressable>
          </View>
        ),
      }}
    >
      <Tabs.Screen
        name="domofon"
        options={{
          title: 'Domofon',
          tabBarBadge: pendingCount > 0 ? pendingCount : undefined,
          tabBarBadgeStyle: { backgroundColor: COLORS.urgent, color: '#ffffff' },
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="notifications-outline" size={size} color={typeof color === 'string' ? color : COLORS.accent} />
          ),
        }}
      />
      <Tabs.Screen
        name="guard"
        options={{
          title: 'Strażnik',
          tabBarBadge: guardPendingCount > 0 ? guardPendingCount : undefined,
          tabBarBadgeStyle: { backgroundColor: COLORS.urgent, color: '#ffffff' },
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="shield-checkmark-outline" size={size} color={typeof color === 'string' ? color : COLORS.accent} />
          ),
        }}
      />
      <Tabs.Screen
        name="calendar"
        options={{
          title: 'Kalendarz',
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="calendar-outline" size={size} color={typeof color === 'string' ? color : COLORS.accent} />
          ),
        }}
      />
      <Tabs.Screen
        name="chat"
        options={{
          title: 'Czat',
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="chatbubble-ellipses-outline" size={size} color={typeof color === 'string' ? color : COLORS.accent} />
          ),
        }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginRight: 14,
  },
  mockPill: {
    backgroundColor: COLORS.soonSoft,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  mockPillText: {
    color: COLORS.soon,
    fontSize: 11,
    fontWeight: '800',
  },
  homePill: {
    backgroundColor: COLORS.accentSoft,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  homePillText: {
    color: COLORS.accentStrong,
    fontSize: 12,
    fontWeight: '700',
  },
  logoutBtn: {
    padding: 4,
  },
});
