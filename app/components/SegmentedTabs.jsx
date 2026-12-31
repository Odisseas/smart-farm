import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../constants/colors';

export default function SegmentedTabs({ tabs, value, onChange, style }) {
  return (
    <View style={[styles.container, style]}>
      {tabs.map(tab => {
        const selected = value === tab.key;
        return (
          <Pressable
            key={tab.key}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            accessibilityLabel={tab.accessibilityLabel ?? tab.label}
            onPress={() => onChange(tab.key)}
            style={({ pressed }) => [
              styles.tab,
              selected && styles.activeTab,
              pressed && styles.pressed,
            ]}
          >
            <Text style={[styles.tabText, selected && styles.activeTabText]}>{tab.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    gap: 6,
    backgroundColor: Colors.background,
    padding: 4,
    borderRadius: 12,
    marginHorizontal: 18,
    marginBottom: 14,
  },
  tab: {
    flex: 1,
    minHeight: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 9,
    paddingHorizontal: 8,
  },
  activeTab: {
    backgroundColor: Colors.white,
    shadowColor: Colors.text,
    shadowOpacity: 0.08,
    shadowRadius: 3,
    elevation: 1,
  },
  tabText: { color: Colors.subtle, fontSize: 12, fontWeight: '700' },
  activeTabText: { color: Colors.primary, fontWeight: '800' },
  pressed: { opacity: 0.75 },
});
