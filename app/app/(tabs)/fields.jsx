import { View, Text, StyleSheet } from 'react-native';

export default function FieldsScreen() {
  return (
    <View style={styles.container}>
      <Text style={styles.title}>Fields</Text>
      <Text style={styles.subtitle}>Your fields will appear here</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 24,
    fontWeight: 'bold',
  },
  subtitle: {
    fontSize: 16,
    color: '#888',
    marginTop: 8,
  },
});