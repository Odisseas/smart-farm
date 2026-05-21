import { View, Text, StyleSheet, ScrollView, TouchableOpacity, RefreshControl, Image } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'expo-router';
import { Icons } from '../../constants/icons';
import { Colors } from '../../constants/colors';
import { getFields, getLatestReading, deriveFieldStatus } from '../../lib/api';
import TabIcon from '../../components/TabIcon';

const STATUS_CONFIG = {
  ok: { color: Colors.success, icon: <TabIcon icon={Icons.ok} size='20' /> },
  warning: { color: Colors.warning, icon: <TabIcon icon={Icons.warning} size='20' /> },
  danger: { color: Colors.danger, icon: '🚨' },
  offline: { color: Colors.offline, icon: <TabIcon icon={Icons.danger} size='20' /> },
};

const IRRIGATION_LABEL = {
  water_gun: 'Πύραυλος',
  arti_rain: 'Πολυμπέκ',
  drip: 'Σταγονίδια',
};

function FieldCard({ field, onPress }) {
  const config = STATUS_CONFIG[field.status];

  return (
    <TouchableOpacity style={styles.card} onPress={onPress}>
      <View style={styles.cardHeader}>
        <View style={styles.cardTitleBlock}>
          <Text style={styles.fieldName}>{field.name}</Text>
          <Text style={styles.cropType}>
            {field.crop_type} · {field.seed_variety}
          </Text>
        </View>
        <Text style={styles.statusIcon}>{config.icon}</Text>
      </View>

      <View style={styles.infoRow}>
        {field.irrigation_type && (
          <View style={styles.infoPill}>
            <TabIcon icon={Icons.water} size={14} style={styles.tabIcon} />
            <Text style={styles.infoPillText}>
              {IRRIGATION_LABEL[field.irrigation_type] ?? field.irrigation_type}
            </Text>
          </View>
        )}
        {field.area_stremma && (
          <View style={styles.infoPill}>
            <TabIcon icon={Icons.size} size={14} />
            <Text style={styles.infoPillText}>{field.area_stremma} στρ.</Text>
          </View>
        )}
        <View style={styles.infoPill}>
          <TabIcon icon={field.rented ? Icons.rent : Icons.own} size={14} />
          <Text style={styles.infoPillText}>
            {field.rented ? 'Ενοίκιο' : 'Ιδιοκτησία'}
          </Text>
        </View>
      </View>

      <View style={styles.cardFooter}>
        <Text style={[styles.statusMessage, { color: config.color }]}>
          {field.statusMessage}
        </Text>
        <Text style={styles.lastSeen}><TabIcon icon={Icons.clock} size={12} /> {field.lastSeen}</Text>
      </View>
    </TouchableOpacity>
  );
}

export default function FieldsScreen() {
  const router = useRouter();
  const [fields, setFields] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  async function loadData() {
    const rawFields = await getFields();

    const enriched = await Promise.all(
      rawFields.map(async (field) => {
        const stationId = field.pump_stations?.id;
        const reading = stationId ? await getLatestReading(stationId) : null;
        const { status, statusMessage } = deriveFieldStatus(reading);

        const lastSeen = reading
          ? new Date(reading.recorded_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
          : 'Never';

        return { ...field, reading, status, statusMessage, lastSeen };
      })
    );

    const sorted = enriched.sort((a, b) => {
      const order = { danger: 0, offline: 1, warning: 2, ok: 3 };
      return order[a.status] - order[b.status];
    });

    setFields(sorted);
    setLoading(false);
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
          <Text style={styles.loadingText}>Φόρτωση χωραφιών...</Text>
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
          <Text style={styles.title}>Χωράφια</Text>
          <TouchableOpacity style={styles.addButton}>
            <Text style={styles.addButtonText}>+ Add Field</Text>
          </TouchableOpacity>
        </View>

        {/* Summary */}
        <View style={styles.summaryRow}>
          <View style={styles.summaryItem}>
            <Text style={styles.summaryValue}>{fields.length}</Text>
            <Text style={styles.summaryLabel}>Σύνολο</Text>
          </View>
          <View style={styles.summaryItem}>
            <Text style={[styles.summaryValue, { color: Colors.danger }]}>
              {fields.filter(f => f.status === 'danger').length}
            </Text>
            <Text style={styles.summaryLabel}>Προβλήματα</Text>
          </View>
          <View style={styles.summaryItem}>
            <Text style={[styles.summaryValue, { color: Colors.warning }]}>
              {fields.filter(f => f.status === 'warning').length}
            </Text>
            <Text style={styles.summaryLabel}>Ειδοποιήσεις</Text>
          </View>
          <View style={styles.summaryItem}>
            <Text style={[styles.summaryValue, { color: Colors.success }]}>
              {fields.filter(f => f.status === 'ok').length}
            </Text>
            <Text style={styles.summaryLabel}>OK</Text>
          </View>
        </View>

        {/* Field Cards */}
        {fields.map(field => (
          <FieldCard
            key={field.id}
            field={field}
            onPress={() => router.push(`/field/${field.id}`)}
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
    alignItems: 'flex-start',
    marginBottom: 12,
  },
  cardTitleBlock: {
    flex: 1,
  },
  fieldName: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.text,
  },
  cropType: {
    fontSize: 13,
    color: Colors.subtle,
    marginTop: 2,
  },
  statusIcon: {
    fontSize: 20,
  },
  infoRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
    flexWrap: 'wrap',
  },
  tabIcon: {
    opacity: 0.1
  },
  infoPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: Colors.background,
    borderRadius: 20,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  infoPillText: {
    fontSize: 12,
    color: Colors.text,
    fontWeight: '500',
  },
  cardFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: Colors.background,
    paddingTop: 10,
  },
  statusMessage: {
    fontSize: 13,
    fontWeight: '600',
  },
  lastSeen: {
    fontSize: 11,
    color: Colors.subtle,
  },
});