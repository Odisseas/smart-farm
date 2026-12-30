import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../constants/colors';
import TabIcon from './TabIcon';

export default function ActionsPanel({ title = 'Ενέργειες', actions = [] }) {
  return <View style={styles.container}>
    <Text style={styles.title}>{title}</Text>
    {actions.map(action => <Pressable key={action.key ?? action.label} disabled={!action.onPress} onPress={action.onPress}
      style={({ pressed }) => [styles.button, { backgroundColor: action.backgroundColor ?? Colors.light }, pressed && action.onPress && styles.pressed]}>
      {action.icon ? <TabIcon icon={action.icon} size={20} /> : null}
      <Text style={styles.buttonText}>{action.label}</Text>
    </Pressable>)}
  </View>;
}
const styles = StyleSheet.create({
  container: { marginTop: 2, marginBottom: 18 },
  title: { color: Colors.text, fontSize: 16, fontWeight: '700', marginBottom: 12 },
  button: { flexDirection: 'row', gap: 10, justifyContent: 'center', borderRadius: 12, padding: 16, alignItems: 'center', marginBottom: 12 },
  buttonText: { color: Colors.white, fontWeight: '700', fontSize: 15 },
  pressed: { opacity: 0.76 },
});
