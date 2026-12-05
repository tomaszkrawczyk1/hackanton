import React from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { C, DISPLAY, HARD, MONO, card } from './theme';

export const Hard: React.FC<{
  children: React.ReactNode;
  size?: number;
  style?: StyleProp<ViewStyle>;
}> = ({ children, size = HARD, style }) => (
  <View style={[styles.hard, { paddingRight: size, paddingBottom: size }, style]}>{children}</View>
);

export const Panel: React.FC<{
  children: React.ReactNode;
  tone?: 'paper' | 'yellow' | 'alarm' | 'fresh' | 'dark';
  style?: StyleProp<ViewStyle>;
  shadowSize?: number;
}> = ({ children, tone = 'paper', style, shadowSize = HARD }) => {
  const bg =
    tone === 'yellow' ? C.yellow : tone === 'alarm' ? C.alarm : tone === 'fresh' ? C.freshSoft : tone === 'dark' ? C.ink : C.surface;
  return (
    <Hard size={shadowSize} style={style}>
      <View style={[styles.panel, { backgroundColor: bg }]}>{children}</View>
    </Hard>
  );
};

export const Btn: React.FC<{
  label: string;
  onPress?: () => void;
  tone?: 'yellow' | 'paper' | 'alarm' | 'dark' | 'ghost';
  icon?: React.ReactNode;
  disabled?: boolean;
  compact?: boolean;
  full?: boolean;
  style?: StyleProp<ViewStyle>;
}> = ({ label, onPress, tone = 'paper', icon, disabled, compact, full, style }) => {
  const bg =
    tone === 'yellow' ? C.yellow : tone === 'alarm' ? C.alarm : tone === 'dark' ? C.ink : tone === 'ghost' ? 'transparent' : C.surface;
  const fg = tone === 'dark' ? C.surface : C.ink;
  return (
    <Hard size={compact ? 3 : 4} style={[full ? { alignSelf: 'stretch' } : undefined, style]}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: !!disabled }}
        disabled={disabled}
        onPress={onPress}
        style={({ pressed }) => [
          styles.btn,
          {
            backgroundColor: bg,
            minHeight: compact ? 44 : 52,
            paddingVertical: compact ? 8 : 12,
            paddingHorizontal: compact ? 10 : 14,
            borderWidth: compact ? 2 : 3,
            opacity: disabled ? 0.45 : 1,
            transform: pressed ? [{ translateX: 3 }, { translateY: 3 }] : undefined,
          },
          full && { alignSelf: 'stretch' },
        ]}
      >
        {icon}
        <Text style={[styles.btnText, { color: fg, fontSize: compact ? 11 : 13 }]} numberOfLines={2}>
          {label}
        </Text>
      </Pressable>
    </Hard>
  );
};

export const Chip: React.FC<{
  label: string;
  onPress?: () => void;
  active?: boolean;
}> = ({ label, onPress, active }) => (
  <Pressable
    onPress={onPress}
    accessibilityRole="button"
    style={({ pressed }) => [
      styles.chip,
      active && { backgroundColor: C.yellow },
      pressed && { opacity: 0.7 },
    ]}
  >
    <Text style={styles.chipText}>{label}</Text>
  </Pressable>
);

export const Dot: React.FC<{ tone?: 'fresh' | 'soon' | 'alarm' | 'neutral'; size?: number }> = ({ tone = 'fresh', size = 12 }) => {
  const bg = tone === 'fresh' ? C.fresh : tone === 'soon' ? C.yellow : tone === 'alarm' ? C.alarm : 'transparent';
  return <View style={{ width: size, height: size, backgroundColor: bg, borderWidth: 2, borderColor: C.ink }} />;
};

export const Label: React.FC<{ children: React.ReactNode; style?: StyleProp<import('react-native').TextStyle>; numberOfLines?: number }> = ({
  children,
  style,
  numberOfLines,
}) => <Text style={[styles.label, style]} numberOfLines={numberOfLines}>{children}</Text>;

export const Mono: React.FC<{ children: React.ReactNode; style?: StyleProp<import('react-native').TextStyle>; numberOfLines?: number }> = ({
  children,
  style,
  numberOfLines,
}) => <Text style={[styles.mono, style]} numberOfLines={numberOfLines}>{children}</Text>;

export const PanelHead: React.FC<{ title: string; right?: string }> = ({ title, right }) => (
  <View style={styles.panelHead}>
    <Text style={styles.panelTitle}>{title}</Text>
    {right ? <Mono style={{ color: C.inkMuted }}>{right}</Mono> : null}
  </View>
);

export const Hazard: React.FC<{ tone?: 'warning' | 'alarm' }> = ({ tone = 'warning' }) => {
  const bright = tone === 'alarm' ? C.alarm : C.yellow;
  return (
    <View style={styles.hazard} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {Array.from({ length: 30 }).map((_, index) => (
        <View
          key={index}
          style={{
            width: 14,
            height: 28,
            backgroundColor: index % 2 === 0 ? C.ink : bright,
            transform: [{ skewX: '-24deg' }],
            marginRight: 2,
          }}
        />
      ))}
    </View>
  );
};

export const Empty: React.FC<{ title: string; text: string }> = ({ title, text }) => (
  <Panel style={{ marginBottom: 14 }}>
    <View style={styles.empty}>
      <Text style={styles.emptyTitle}>{title}</Text>
      <Text style={styles.emptyText}>{text}</Text>
    </View>
  </Panel>
);

const styles = StyleSheet.create({
  hard: { backgroundColor: C.shadow },
  panel: {
    ...card,
    padding: 14,
  },
  btn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    borderColor: C.border,
  },
  btnText: {
    fontWeight: '800',
    letterSpacing: 0.5,
    textTransform: 'uppercase',
    textAlign: 'center',
    flexShrink: 1,
  },
  chip: {
    borderWidth: 2,
    borderColor: C.border,
    backgroundColor: C.surface,
    paddingHorizontal: 9,
    paddingVertical: 9,
    minHeight: 44,
    justifyContent: 'center',
  },
  chipText: { fontSize: 11, fontWeight: '800', color: C.ink, letterSpacing: 0.2 },
  label: {
    fontFamily: MONO,
    fontSize: 9,
    letterSpacing: 1.2,
    textTransform: 'uppercase',
    color: C.inkMuted,
    fontWeight: '700',
  },
  mono: { fontFamily: MONO, fontSize: 11, letterSpacing: 0.2, color: C.ink },
  panelHead: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    borderBottomWidth: 3,
    borderBottomColor: C.border,
    paddingBottom: 8,
    marginBottom: 12,
    gap: 8,
  },
  panelTitle: {
    fontFamily: DISPLAY,
    fontWeight: '900',
    fontSize: 16,
    letterSpacing: -0.3,
    textTransform: 'uppercase',
    color: C.ink,
    flexShrink: 1,
  },
  hazard: {
    flexDirection: 'row',
    height: 28,
    overflow: 'hidden',
    borderTopWidth: 2,
    borderBottomWidth: 2,
    borderColor: C.ink,
  },
  empty: { paddingVertical: 10 },
  emptyTitle: {
    fontFamily: DISPLAY,
    fontWeight: '900',
    fontSize: 20,
    letterSpacing: -0.5,
    textTransform: 'uppercase',
    color: C.ink,
  },
  emptyText: { fontSize: 13, lineHeight: 19, color: C.inkMuted, marginTop: 5 },
});
