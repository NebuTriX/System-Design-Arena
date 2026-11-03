import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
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
}: {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary';
  disabled?: boolean;
}) {
  const base = 'min-h-12 items-center justify-center rounded-xl px-5 active:opacity-80';
  const look = variant === 'primary' ? 'bg-accent' : 'border border-border bg-surface-2';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      className={`${base} ${look} ${disabled ? 'opacity-40' : ''}`}>
      <Text className="font-sans-semibold text-base text-text">{label}</Text>
    </Pressable>
  );
}

/** A selectable option. Selection shows a check mark as well as the accent border. */
export function Chip({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={onPress}
      className={`min-h-11 flex-row items-center gap-1.5 rounded-xl border px-4 active:opacity-80 ${
        selected ? 'border-accent bg-surface-2' : 'border-border bg-surface'
      }`}>
      {selected && <Text className="font-sans-semibold text-accent">✓</Text>}
      <Text className={`font-sans-medium text-sm ${selected ? 'text-text' : 'text-text-muted'}`}>{label}</Text>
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
