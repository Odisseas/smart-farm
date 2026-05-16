import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useState } from 'react';

import { Colors } from '../../constants/colors';

export default function NetworkScreen() {
  const [mode, setMode] = useState('now');

  return (
    
  <SafeAreaView style={{ flex: 1, backgroundColor: Colors.background }}>
    <View style={styles.container}>
      
      {/* Header */}
      <View style={styles.header}>
        <Text style={styles.title}>Δίκτυα</Text>
        <TouchableOpacity style={styles.addButton}>
          <Text style={styles.addButtonText}>+ Add Field</Text>
        </TouchableOpacity>
      </View>

      {/* Mode Toggle */}
      <View style={styles.modeRow}>
        <TouchableOpacity
          style={[
            styles.modeButton,
            mode === 'now' && styles.modeButtonActive
          ]}
          onPress={() => setMode('now')}
        >
          <Text
            style={[
              styles.modeButtonText,
              mode === 'now' && styles.modeButtonTextActive
            ]}
          >
            Πομόνες
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[
            styles.modeButton,
            mode === 'schedule' && styles.modeButtonActive
          ]}
          onPress={() => setMode('schedule')}
        >
          <Text
            style={[
              styles.modeButtonText,
              mode === 'schedule' && styles.modeButtonTextActive
            ]}
          >
            Δίκτυο
          </Text>
        </TouchableOpacity>
      </View>

    </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    padding: 24,
    backgroundColor: Colors.white,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
    marginTop: 8,
  },
  title: {
    fontSize: 24,
    fontWeight: 'bold',
    color: Colors.text,
  },
  addButton: {
    backgroundColor: Colors.primary,
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  addButtonText: {
    color: Colors.white,
    fontWeight: '700',
    fontSize: 14,
  },

  modeRow: {
    flexDirection: 'row',
    backgroundColor: Colors.background,
    borderRadius: 12,
    padding: 4,
  },

  modeButton: {
    flex: 1,
    padding: 10,
    borderRadius: 10,
    alignItems: 'center',
  },

  modeButtonActive: {
    backgroundColor: Colors.white,

    shadowColor: Colors.text,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 4,

    elevation: 2,
  },

  modeButtonText: {
    fontSize: 14,
    color: Colors.subtle,
    fontWeight: '600',
  },

  modeButtonTextActive: {
    color: Colors.primary,
  },
});