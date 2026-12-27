import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../constants/colors';

export default function AuthCallbackScreen() {
  return (
    <View style={styles.container}>
      <ActivityIndicator size="large" color={Colors.primary} />
      <Text style={styles.title}>Finishing sign-in…</Text>
      <Text style={styles.subtitle}>Please wait while Smart Farm verifies your link.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 28,
    backgroundColor: Colors.background,
  },
  title: {
    marginTop: 18,
    color: Colors.text,
    fontSize: 20,
    fontWeight: '700',
  },
  subtitle: {
    marginTop: 8,
    color: Colors.subtle,
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 21,
  },
});
