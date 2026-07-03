import { View, Text, StyleSheet, PanResponder } from 'react-native';
import { useRef, useState } from 'react';
import { Colors } from '../constants/colors';

const ITEM_HEIGHT = 40;
const VISIBLE_ITEMS = 3;

export default function WheelPicker({ items, selectedValue, onValueChange, width }) {
  const selectedIndex = items.findIndex(item => item.value === selectedValue);
  const startY = useRef(0);
  const startIndex = useRef(selectedIndex);

  const panResponder = PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderMove: (e) => {
    const dy = startY.current - e.nativeEvent.pageY;
    const indexDelta = Math.round(dy / (ITEM_HEIGHT * 1.2)); // ← slightly more resistance
    const newIndex = Math.max(0, Math.min(startIndex.current + indexDelta, items.length - 1));
    if (items[newIndex].value !== selectedValue) {
        onValueChange(items[newIndex].value);
    }
    },
    onPanResponderGrant: (e) => {
      startY.current = e.nativeEvent.pageY;
      startIndex.current = items.findIndex(item => item.value === selectedValue);
    },
    onPanResponderMove: (e) => {
      const dy = startY.current - e.nativeEvent.pageY;
      const indexDelta = Math.round(dy / ITEM_HEIGHT);
      const newIndex = Math.max(0, Math.min(startIndex.current + indexDelta, items.length - 1));
      if (items[newIndex].value !== selectedValue) {
        onValueChange(items[newIndex].value);
      }
    },
  });

  const visibleItems = [];
  for (let i = -2; i <= 2; i++) {
    const index = selectedIndex + i;
    const item = items[index];
    visibleItems.push({ item, offset: i });
  }

  return (
    <View style={[styles.container, { width }]} {...panResponder.panHandlers}>
      <View style={styles.selector} pointerEvents="none" />
      {visibleItems.map(({ item, offset }) => (
        <View
          key={offset}
          style={[styles.item, { top: (VISIBLE_ITEMS / 2 + offset) * ITEM_HEIGHT - ITEM_HEIGHT / 2 }]}
        >
          <Text style={[styles.itemText, offset === 0 && styles.selectedText]}>
            {item ? item.label : ''}
          </Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    height: ITEM_HEIGHT * VISIBLE_ITEMS,
    overflow: 'hidden',
    position: 'relative',
  },
  selector: {
    position: 'absolute',
    top: ITEM_HEIGHT * Math.floor(VISIBLE_ITEMS / 2),
    left: 8,
    right: 8,
    height: ITEM_HEIGHT,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: Colors.primary,
    zIndex: 1,
  },
  item: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: ITEM_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  itemText: {
    fontSize: 15,
    color: Colors.subtle+'90',
  },
  selectedText: {
    fontSize: 19,
    fontWeight: '700',
    color: Colors.accent,
  },
});