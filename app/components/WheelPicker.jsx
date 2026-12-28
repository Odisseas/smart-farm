import { useMemo, useRef } from 'react';
import { PanResponder, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../constants/colors';

const ITEM_HEIGHT = 40;
const VISIBLE_ITEMS = 3;

export default function WheelPicker({ items, selectedValue, onValueChange, width }) {
  const foundIndex = items.findIndex(item => item.value === selectedValue);
  const selectedIndex = foundIndex >= 0 ? foundIndex : 0;
  const startIndex = useRef(selectedIndex);
  const itemsRef = useRef(items);
  const selectedValueRef = useRef(selectedValue);
  const onValueChangeRef = useRef(onValueChange);
  itemsRef.current = items;
  selectedValueRef.current = selectedValue;
  onValueChangeRef.current = onValueChange;

  const panResponder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => false,
    onMoveShouldSetPanResponderCapture: (_, gesture) => (
      Math.abs(gesture.dy) > 4 && Math.abs(gesture.dy) > Math.abs(gesture.dx)
    ),
    onMoveShouldSetPanResponder: (_, gesture) => (
      Math.abs(gesture.dy) > 4 && Math.abs(gesture.dy) > Math.abs(gesture.dx)
    ),
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => {
      const currentItems = itemsRef.current;
      const currentIndex = currentItems.findIndex(item => item.value === selectedValueRef.current);
      startIndex.current = currentIndex >= 0 ? currentIndex : 0;
    },
    onPanResponderMove: (_, gesture) => {
      const indexDelta = Math.round(-gesture.dy / ITEM_HEIGHT);
      const currentItems = itemsRef.current;
      const nextIndex = Math.max(0, Math.min(startIndex.current + indexDelta, currentItems.length - 1));
      const nextValue = currentItems[nextIndex]?.value;
      if (nextValue !== undefined && nextValue !== selectedValueRef.current) onValueChangeRef.current(nextValue);
    },
  }), []);

  const visibleItems = [];
  for (let offset = -2; offset <= 2; offset += 1) {
    visibleItems.push({ item: items[selectedIndex + offset], offset });
  }

  return (
    <View style={[styles.container, width ? { width } : null]} {...panResponder.panHandlers}>
      <View style={styles.selector} pointerEvents="none" />
      {visibleItems.map(({ item, offset }) => (
        <View
          key={offset}
          style={[styles.item, { top: (VISIBLE_ITEMS / 2 + offset) * ITEM_HEIGHT - ITEM_HEIGHT / 2 }]}
          pointerEvents="none"
        >
          <Text style={[styles.itemText, offset === 0 && styles.selectedText]}>
            {item?.label ?? ''}
          </Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, height: ITEM_HEIGHT * VISIBLE_ITEMS, overflow: 'hidden', position: 'relative' },
  selector: {
    position: 'absolute', top: ITEM_HEIGHT * Math.floor(VISIBLE_ITEMS / 2),
    left: 8, right: 8, height: ITEM_HEIGHT, borderTopWidth: 1, borderBottomWidth: 1,
    borderColor: Colors.primary, zIndex: 1,
  },
  item: { position: 'absolute', left: 0, right: 0, height: ITEM_HEIGHT, alignItems: 'center', justifyContent: 'center' },
  itemText: { fontSize: 15, color: Colors.subtle + '90' },
  selectedText: { fontSize: 19, fontWeight: '700', color: Colors.accent },
});
