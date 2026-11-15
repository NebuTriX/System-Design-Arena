import { color } from '@arena/config';
import type { ReactNode } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

export function Screen({ children }: { children: ReactNode }) {
  return (
    <SafeAreaView className="flex-1 bg-bg" edges={['bottom', 'left', 'right']}>
      {children}
    </SafeAreaView>
  );
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <View className={`rounded-2xl border border-border bg-surface p-4 ${className}`}>{children}</View>;
}

export function Heading({ children }: { children: ReactNode }) {
  return <Text className="font-sans-semibold text-lg text-text">{children}</Text>;
}

export function Muted({ children }: { children: ReactNode }) {
  return <Text className="font-sans text-sm text-text-muted">{children}</Text>;
}

/** Geist Mono for every number. */
export function Num({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <Text className={`font-mono-medium text-text ${className}`}>{children}</Text>;
}

export function Button({
  label,
  onPress,
  variant = 'primary',
  disabled,
  compact,
}: {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary';
  disabled?: boolean;
  /** A smaller button for rows; still a 44-point touch target. */
  compact?: boolean;
}) {
  const base = compact
    ? 'min-h-11 items-center justify-center rounded-xl px-3 active:opacity-80'
    : 'min-h-12 items-center justify-center rounded-xl px-5 active:opacity-80';
  const look = variant === 'primary' ? 'bg-accent' : 'border border-border bg-surface-2';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      className={`${base} ${look} ${disabled ? 'opacity-40' : ''}`}>
      <Text className={`font-sans-semibold text-text ${compact ? 'text-sm' : 'text-base'}`}>{label}</Text>
    </Pressable>
  );
}

/** A labelled text input; `problem` shows under it with a ✕ so colour is not the only signal. */
export function Field({
  label,
  value,
  onChangeText,
  placeholder,
  problem,
  hint,
  onFocus,
  onBlur,
  onSubmitEditing,
  autoCapitalize = 'none',
}: {
  label: string;
  value: string;
  onChangeText: (s: string) => void;
  placeholder?: string;
  problem?: string;
  hint?: string;
  onFocus?: () => void;
  onBlur?: () => void;
  onSubmitEditing?: () => void;
  autoCapitalize?: 'none' | 'words';
}) {
  return (
    <View className="gap-1.5">
      <Text className="font-sans-medium text-sm text-text">{label}</Text>
      <TextInput
        accessibilityLabel={label}
        accessibilityHint={problem ?? hint}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={color('dark', 'text-muted')}
        autoCapitalize={autoCapitalize}
        autoCorrect={false}
        onFocus={onFocus}
        onBlur={onBlur}
        onSubmitEditing={onSubmitEditing}
        className={`min-h-12 rounded-xl border bg-surface-2 px-4 font-sans text-base text-text ${problem ? 'border-fail' : 'border-border'}`}
      />
      {problem ? (
        <Text accessibilityLiveRegion="polite" className="font-sans text-sm text-fail">
          ✕ {problem}
        </Text>
      ) : hint ? (
        <Muted>{hint}</Muted>
      ) : null}
    </View>
  );
}

/** A horizontal bar for a value out of a maximum. The numbers carry the meaning; colour is a hint. */
export function Meter({
  value,
  max,
  tone = 'accent',
  label,
}: {
  value: number;
  max: number;
  tone?: 'accent' | 'ok' | 'warn' | 'fail';
  label: string;
}) {
  const pct = max > 0 ? Math.min(Math.max(value / max, 0), 1) * 100 : 0;
  const fill = { accent: 'bg-accent', ok: 'bg-ok', warn: 'bg-warn', fail: 'bg-fail' }[tone];
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max, now: value }}
      className="h-2 overflow-hidden rounded-full bg-border">
      <View className={`h-2 rounded-full ${fill}`} style={{ width: `${pct}%` }} />
    </View>
  );
}

/** A selectable option. Selection shows a check mark as well as the accent border. */
export function Chip({
  label,
  selected,
  onPress,
  price,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  /** Budget units this option costs; omitted when free. */
  price?: number;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={price ? `${label}, costs ${price}` : label}
      accessibilityState={{ selected }}
      onPress={onPress}
      className={`min-h-11 flex-row items-center gap-1.5 rounded-xl border px-4 active:opacity-80 ${
        selected ? 'border-accent bg-surface-2' : 'border-border bg-surface'
      }`}>
      {selected && <Text className="font-sans-semibold text-accent">✓</Text>}
      <Text className={`font-sans-medium text-sm ${selected ? 'text-text' : 'text-text-muted'}`}>{label}</Text>
      {price ? <Text className="font-mono text-xs text-text-muted">{price}</Text> : null}
    </Pressable>
  );
}

export function Stepper({
  value,
  min,
  max,
  onChange,
  label,
}: {
  value: number;
  min: number;
  max: number;
  onChange: (n: number) => void;
  label: string;
}) {
  const step = 'h-11 w-11 items-center justify-center rounded-xl border border-border bg-surface-2 active:opacity-80';
  return (
    <View className="flex-row items-center gap-3">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Fewer ${label}`}
        disabled={value <= min}
        onPress={() => onChange(value - 1)}
        className={`${step} ${value <= min ? 'opacity-40' : ''}`}>
        <Text className="font-sans-semibold text-lg text-text">−</Text>
      </Pressable>
      <Num className="min-w-8 text-center text-lg">{value}</Num>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`More ${label}`}
        disabled={value >= max}
        onPress={() => onChange(value + 1)}
        className={`${step} ${value >= max ? 'opacity-40' : ''}`}>
        <Text className="font-sans-semibold text-lg text-text">+</Text>
      </Pressable>
    </View>
  );
}
