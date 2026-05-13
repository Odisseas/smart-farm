import { View, Text, StyleSheet } from 'react-native';
import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';

export default function HomeScreen() {
  const [status, setStatus] = useState('Connecting...');

  useEffect(() => {
    async function testConnection() {
      const { data, error } = await supabase.from('fields').select('count');
      if (error) {
        setStatus('Error: ' + error.message);
      } else {
        setStatus('Supabase connected! ✅');
      }
    }
    testConnection();
  }, []);

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Home</Text>
      <Text style={styles.subtitle}>{status}</Text>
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