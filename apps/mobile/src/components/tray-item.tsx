// A part in the tray. Tap to add it after the selected part; press, hold and drag
// to drop it on a part in the diagram. Dragging is built on PanResponder so it
// behaves the same on phones and the web build. On a touch screen the drag starts
// after a short hold, so scrolling the page still works from the tray.
/* eslint-disable react-hooks/refs --
   PanResponder keeps its callbacks for the whole gesture, so they read mutable gesture
   state and the latest props through refs. Nothing here reads a ref to produce output. */
import type { ComponentKind } from '@arena/core';
import { color } from '@arena/config';
import { useMemo, useRef } from 'react';
import { PanResponder, Platform, Text, View } from 'react-native';

import { PartIcon } from '@/components/part-icon';
import { haptics } from '@/lib/haptics';

const HOLD_MS = 180;
const MOVE_PX = 8;

export interface DragPoint {
  x: number;
  y: number;
}

export function TrayItem({
  kind,
  label,
  price,
  onTap,
  onDrag,
  onDrop,
}: {
  kind: ComponentKind;
  label: string;
  price: number;
  onTap: () => void;
  /** Called while dragging, with the finger's window position, and with undefined when the drag ends. */
  onDrag: (kind: ComponentKind, point?: DragPoint) => void;
  /** Called when the finger lifts after a drag. */
  onDrop: (kind: ComponentKind, point: DragPoint) => void;
}) {
  const handlers = useRef({ onTap, onDrag, onDrop });
  handlers.current = { onTap, onDrag, onDrop };
  const state = useRef({ dragging: false, x0: 0, y0: 0, timer: undefined as ReturnType<typeof setTimeout> | undefined });

  const responder = useMemo(() => {
    const begin = (x: number, y: number) => {
      state.current.dragging = true;
      haptics.place();
      handlers.current.onDrag(kind, { x, y });
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      // Until a drag has started, a parent scroll view may take the gesture back.
      onPanResponderTerminationRequest: () => !state.current.dragging,
      onPanResponderGrant: (e) => {
        const { pageX, pageY } = e.nativeEvent;
        Object.assign(state.current, { dragging: false, x0: pageX, y0: pageY });
        // On a touch screen the drag begins after a hold, so a swipe still scrolls.
        if (Platform.OS !== 'web') state.current.timer = setTimeout(() => begin(pageX, pageY), HOLD_MS);
      },
      onPanResponderMove: (e) => {
        const { pageX, pageY } = e.nativeEvent;
        const s = state.current;
        if (!s.dragging && Platform.OS === 'web' && Math.hypot(pageX - s.x0, pageY - s.y0) > MOVE_PX) begin(pageX, pageY);
        if (s.dragging) handlers.current.onDrag(kind, { x: pageX, y: pageY });
      },
      onPanResponderRelease: (e) => {
        const { pageX, pageY } = e.nativeEvent;
        const s = state.current;
        clearTimeout(s.timer);
        if (s.dragging) {
          s.dragging = false;
          handlers.current.onDrop(kind, { x: pageX, y: pageY });
          handlers.current.onDrag(kind, undefined);
        } else if (Math.hypot(pageX - s.x0, pageY - s.y0) < MOVE_PX) {
          handlers.current.onTap();
        }
      },
      onPanResponderTerminate: () => {
        const s = state.current;
        clearTimeout(s.timer);
        if (s.dragging) handlers.current.onDrag(kind, undefined);
        s.dragging = false;
      },
    });
  }, [kind]);

  return (
    <View
      {...responder.panHandlers}
      accessibilityRole="button"
      accessibilityLabel={`${label}, costs ${price}. Tap to add after the selected part, or hold and drag onto a part.`}
      className="min-h-12 flex-row items-center gap-2 rounded-xl border border-border bg-surface px-3 active:opacity-80">
      <PartIcon kind={kind} size={20} color={color('dark', 'text')} />
      <Text className="font-sans-medium text-sm text-text">{label}</Text>
      <Text className="font-mono text-xs text-text-muted">{price}</Text>
    </View>
  );
}

/** What follows the finger while a part is dragged. */
export function DragGhost({ kind, label }: { kind: ComponentKind; label: string }) {
  return (
    <View className="flex-row items-center gap-2 rounded-xl border-2 border-accent bg-surface-2 px-3 py-2">
      <PartIcon kind={kind} size={20} color={color('dark', 'accent')} />
      <Text className="font-sans-semibold text-sm text-text">{label}</Text>
    </View>
  );
}
