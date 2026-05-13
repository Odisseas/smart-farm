import { SafeAreaView } from 'react-native-safe-area-context';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity } from 'react-native';
import { useRouter } from 'expo-router';
import { Colors } from '../../constants/colors';

const DUMMY_FIELDS = [
  {
    id: '1',
    name: 'Αναδασμός',
    crop: 'Βαμβάκι',
    seed: 'Gossypium hirsutum',
    irrigation: 'water_gun',
    area: 42,
    status: 'danger',
    statusMessage: 'Χαμηλή πίεση!',
    rented: false,
    owner: 'Odysseas',
    lastSeen: '2 min ago',
  },
  {
    id: '2',
    name: 'Πηγαδάκι',
    crop: 'Σιτάρι',
    seed: 'Triticum aestivum',
    irrigation: 'drip',
    area: 28,
    status: 'warning',
    statusMessage: 'High wind speed',
    rented: true,
    owner: 'Odysseas',
    lastSeen: '3 min ago',
  },
  {
    id: '3',
    name: 'South Olive Grove',
    crop: 'Olives',
    seed: 'Koroneiki',
    irrigation: 'drip',
    area: 65,
    status: 'ok',
    statusMessage: 'All systems normal',
    rented: false,
    owner: 'Odysseas',
    lastSeen: '4 min ago',
  },
];

const STATUS_CONFIG = {
  ok: { color: Colors.success, icon: '✅' },
  warning: { color: Colors.warning, icon: '⚠️' },
  danger: { color: Colors.danger, icon: '🚨' },
  offline: { color: Colors.offline, icon: '📵' },
};

const IRRIGATION_LABEL = {
  water_gun: '🔫 Water Gun',
  drip: '💧 Drip',
};

function FieldCard({ field }) {
  const router = useRouter();
  const config = STATUS_CONFIG[field.status];

  return (
    <TouchableOpacity 
      style={styles.card}      
      onPress={() => router.push(`/field/${field.id}`)}
    >
      {/* Header */}
      <View style={styles.cardHeader}>
        <View style={styles.cardTitleBlock}>
          <Text style={styles.fieldName}>{field.name}</Text>
          <Text style={styles.cropType}>{field.crop} · {field.seed}</Text>
        </View>
        <Text style={styles.statusIcon}>{config.icon}</Text>
      </View>

      {/* Info Row */}
      <View style={styles.infoRow}>
        <View style={styles.infoPill}>
          <Text style={styles.infoPillText}>
            {IRRIGATION_LABEL[field.irrigation]}
          </Text>
        </View>
        <View style={styles.infoPill}>
          <Text style={styles.infoPillText}>📐 {field.area} στρ.</Text>
        </View>
        <View style={styles.infoPill}>
          <Text style={styles.infoPillText}>
            {field.rented ? '🤝 Rented' : '🏠 Owned'}
          </Text>
        </View>
      </View>

      {/* Footer */}
      <View style={styles.cardFooter}>
        <Text style={[styles.statusMessage, { color: config.color }]}>
          {field.statusMessage}
        </Text>
        <Text style={styles.lastSeen}>🕐 {field.lastSeen}</Text>
      </View>
    </TouchableOpacity>
  );
}

export default function FieldsScreen() {
  const sorted = [...DUMMY_FIELDS].sort((a, b) => {
    const order = { danger: 0, offline: 1, warning: 2, ok: 3 };
    return order[a.status] - order[b.status];
  });

  return (
    
  <SafeAreaView style={{ flex: 1, backgroundColor: Colors.background }}>
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>

      {/* Header */}
      <View style={styles.header}>
        <Text style={styles.title}>Your Fields</Text>
        <TouchableOpacity style={styles.addButton}>
          <Text style={styles.addButtonText}>+ Add Field</Text>
        </TouchableOpacity>
      </View>

      {/* Summary */}
      <View style={styles.summaryRow}>
        <View style={styles.summaryItem}>
          <Text style={styles.summaryValue}>{DUMMY_FIELDS.length}</Text>
          <Text style={styles.summaryLabel}>Total</Text>
        </View>
        <View style={styles.summaryItem}>
          <Text style={[styles.summaryValue, { color: Colors.danger }]}>
            {DUMMY_FIELDS.filter(f => f.status === 'danger').length}
          </Text>
          <Text style={styles.summaryLabel}>Alerts</Text>
        </View>
        <View style={styles.summaryItem}>
          <Text style={[styles.summaryValue, { color: Colors.warning }]}>
            {DUMMY_FIELDS.filter(f => f.status === 'warning').length}
          </Text>
          <Text style={styles.summaryLabel}>Warnings</Text>
        </View>
        <View style={styles.summaryItem}>
          <Text style={[styles.summaryValue, { color: Colors.success }]}>
            {DUMMY_FIELDS.filter(f => f.status === 'ok').length}
          </Text>
          <Text style={styles.summaryLabel}>OK</Text>
        </View>
      </View>

      {/* Field Cards */}
      {sorted.map(field => (
        <FieldCard key={field.id} field={field} />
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
  infoPill: {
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