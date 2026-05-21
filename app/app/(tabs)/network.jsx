import { View, Text, StyleSheet, ScrollView, TouchableOpacity, RefreshControl, ActivityIndicator } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'expo-router';
import { Colors } from '../../constants/colors';
import { Icons } from '../../constants/icons';
import { getStations, getDeviceStatus } from '../../lib/api';
import TabIcon from '../../components/TabIcon';

function PumpStationCard({ station, onPress, isIrrigating }) {
  // Determine card style based on irrigation status
  const cardStyle = [
    styles.card,
    isIrrigating ? { borderColor: Colors.success, borderWidth: 2 } : { borderColor: Colors.offline, borderWidth: 2 },
  ];

  return (
    <TouchableOpacity style={cardStyle} onPress={onPress}>
      <View style={styles.cardHeader}>
        <Text style={styles.stationName}>{station.name}</Text>
        <View style={[styles.statusBadge, { backgroundColor: isIrrigating ? Colors.success + '20' : Colors.offline + '20' }]}>
          <Text style={[styles.statusText, { color: isIrrigating ? Colors.success : Colors.offline }]}>
            {isIrrigating ? 'Ποτίζει' : station.active ? 'Ενεργή' : 'Ανενεργή'}
          </Text>
        </View>
      </View>
      <View style={styles.cardDetails}>
        <View style={styles.detailText}>
          <TabIcon icon={Icons.bookmark} size={14} />
          <Text>{station.location_notes}</Text>
        </View>
        <Text style={styles.detailText}>⚡ {station.power_source}</Text>
      </View>
    </TouchableOpacity>
  );
}

export default function NetworkScreen() {
  const router = useRouter();
  const [stations, setStations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  async function loadData() {
    try {
      const data = await getStations();
      // Fetch device_status for each station to check relay_state
      const enrichedStations = await Promise.all(
        data.map(async (station) => {
          const status = await getDeviceStatus(station.id);
          const isIrrigating = status?.relay_state ?? false;
          return { ...station, isIrrigating };
        })
      );
      setStations(enrichedStations);
    } catch (error) {
      console.error("Failed to fetch pump stations:", error);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, []);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await loadData();
    setRefreshing(false);
  }, []);

  if (loading) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: Colors.background }}>
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={Colors.primary} />
          <Text style={styles.loadingText}>Φόρτωση αντλιών...</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: Colors.background }}>
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.primary} />
        }
      >
        {/* Header */}
        <View style={styles.header}>
          <Text style={styles.title}>Πομόνες & Δίκτυα</Text>
          <TouchableOpacity style={styles.addButton}>
            <Text style={styles.addButtonText}>+ Add Station</Text>
          </TouchableOpacity>
        </View>

        {/* Summary */}
        <View style={styles.summaryRow}>
          <View style={styles.summaryItem}>
            <Text style={styles.summaryValue}>{stations.length}</Text>
            <Text style={styles.summaryLabel}>Σύνολο</Text>
          </View>
          <View style={styles.summaryItem}>
            <Text style={[styles.summaryValue, { color: Colors.success }]}>
              {stations.filter(s => s.isIrrigating).length}
            </Text>
            <Text style={styles.summaryLabel}>Ποτίζουν</Text>
          </View>
          <View style={styles.summaryItem}>
            <Text style={[styles.summaryValue, { color: Colors.offline }]}>
              {stations.filter(s => !s.isIrrigating && s.active).length}
            </Text>
            <Text style={styles.summaryLabel}>Ενεργές</Text>
          </View>
          <View style={styles.summaryItem}>
            <Text style={[styles.summaryValue, { color: Colors.subtle }]}>
              {stations.filter(s => !s.active).length}
            </Text>
            <Text style={styles.summaryLabel}>Ανενεργές</Text>
          </View>
        </View>

        {/* Pump Station Cards */}
        {stations.map(station => (
          <PumpStationCard
            key={station.id}
            station={station}
            isIrrigating={station.isIrrigating}
            onPress={() => router.push(`/station/${station.id}`)}
          />
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  content: {
    padding: 16,
    paddingBottom: 32,
  },
  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
  },
  loadingText: {
    fontSize: 16,
    color: Colors.subtle,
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
  summaryRow: {
    flexDirection: 'row',
    backgroundColor: Colors.white,
    borderRadius: 14,
    padding: 16,
    marginBottom: 16,
    justifyContent: 'space-around',
    shadowColor: Colors.text,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 8,
    elevation: 2,
  },
  summaryItem: {
    alignItems: 'center',
  },
  summaryValue: {
    fontSize: 28,
    fontWeight: 'bold',
    color: Colors.text,
  },
  summaryLabel: {
    fontSize: 12,
    color: Colors.subtle,
    marginTop: 2,
  },
  card: {
    backgroundColor: Colors.white,
    borderRadius: 14,
    padding: 16,
    marginBottom: 12,
    shadowColor: Colors.text,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 8,
    elevation: 2,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  stationName: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.text,
  },
  statusBadge: {
    borderRadius: 20,
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  statusText: {
    fontSize: 12,
    fontWeight: '700',
  },
  cardDetails: {
    flexDirection: 'row',
    gap: 16,
  },
  detailText: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    fontSize: 12,
    color: Colors.text,
  },
});