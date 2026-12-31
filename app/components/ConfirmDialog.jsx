import { useEffect, useRef } from 'react';
import { Animated, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../constants/colors';
import TabIcon from './TabIcon';
import { Icons } from '../constants/icons';

export default function ConfirmDialog({ visible, title, icon, message, options = [], onClose }) {
  const scale = useRef(new Animated.Value(0.94)).current;
  const opacity = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!visible) return;
    scale.setValue(0.94);
    opacity.setValue(0);
    Animated.parallel([
      Animated.spring(scale, { toValue: 1, useNativeDriver: true, tension: 110, friction: 9 }),
      Animated.timing(opacity, { toValue: 1, duration: 180, useNativeDriver: true }),
    ]).start();
  }, [visible, opacity, scale]);

  return (
    <Modal transparent visible={visible} animationType="none" statusBarTranslucent onRequestClose={onClose}>
      <View style={styles.root}>
        <Pressable accessibilityRole="button" accessibilityLabel="Κλείσιμο διαλόγου" style={StyleSheet.absoluteFill} onPress={onClose}>
          <View style={styles.backdrop} />
        </Pressable>
        <Animated.View style={[styles.dialog, { opacity, transform: [{ scale }] }]}>
          <View style={styles.heading}>
            <View style={styles.iconWrap}><TabIcon icon={icon || Icons.attn} size={25} /></View>
            <Text style={styles.title}>{title}</Text>
          </View>
          {message ? <Text style={styles.message}>{message}</Text> : null}
          <View style={styles.actions}>
            {options.map((option, index) => (
              <Pressable key={option.key || option.label + '-' + index} accessibilityRole="button"
                style={({ pressed }) => [styles.action, option.style === 'destructive' && styles.destructive,
                  option.style === 'cancel' && styles.cancel, (option.style === 'recommended' || option.recommended) && styles.recommended,
                  pressed && styles.pressed]}
                onPress={() => { onClose(); option.onPress?.(); }}>
                <Text style={[styles.actionText, option.style === 'destructive' && styles.destructiveText,
                  option.style === 'cancel' && styles.cancelText, (option.style === 'recommended' || option.recommended) && styles.recommendedText]}>
                  {option.icon ? <TabIcon icon={option.icon} size={20} /> : null}
                  {option.label}
                </Text>
              </Pressable>
            ))}
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 22 },
  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(12, 24, 18, 0.56)' },
  dialog: { width: '100%', maxWidth: 420, backgroundColor: Colors.white, borderRadius: 22, overflow: 'hidden', paddingTop: 22, elevation: 22, shadowColor: '#000', shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.2, shadowRadius: 18 },
  heading: { alignItems: 'center', paddingHorizontal: 22, gap: 10 },
  iconWrap: { width: 46, height: 46, borderRadius: 23, backgroundColor: Colors.background, alignItems: 'center', justifyContent: 'center' },
  title: { color: Colors.text, fontSize: 17, fontWeight: '800', textAlign: 'center' },
  message: { color: Colors.subtle, fontSize: 13, lineHeight: 19, textAlign: 'center', paddingHorizontal: 24, paddingTop: 9, paddingBottom: 20 },
  actions: { borderTopWidth: 1, borderTopColor: Colors.background },
  action: { minHeight: 52, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 18, paddingVertical: 13 },
  destructive: { backgroundColor: '#D94B4B0D' },
  cancel: { backgroundColor: Colors.background },
  recommended: { backgroundColor: Colors.primary + '0D' },
  actionText: { color: Colors.primary, fontSize: 14, fontWeight: '700', textAlign: 'center' },
  destructiveText: { color: Colors.danger },
  cancelText: { color: Colors.subtle },
  recommendedText: { color: Colors.primary, fontWeight: '800' },
  pressed: { opacity: 0.65 },
});
