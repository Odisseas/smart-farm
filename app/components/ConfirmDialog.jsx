import { View, Text, StyleSheet, Modal, Pressable, Animated } from 'react-native';
import { useEffect, useRef } from 'react';
import { Colors } from '../constants/colors';
import TabIcon from './TabIcon';
import { Icons } from '../constants/icons';

export default function ConfirmDialog({ 
  visible, 
  title, 
  icon,
  message, 
  options, // array of { label, onPress, style: 'default' | 'destructive' | 'cancel', recommended }
  onClose 
}) {
  const scaleAnim = useRef(new Animated.Value(0.9)).current;
  const opacityAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (visible) {
      scaleAnim.setValue(0.9);
      opacityAnim.setValue(0);
      Animated.parallel([
        Animated.spring(scaleAnim, { toValue: 1, useNativeDriver: true, tension: 100, friction: 8 }),
        Animated.timing(opacityAnim, { toValue: 1, duration: 200, useNativeDriver: true }),
      ]).start();
    }
  }, [visible]);

  if (!visible) return null;
  return (
    <Modal transparent visible={visible} animationType="none" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Animated.View 
          style={[
            styles.dialog,
            { transform: [{ scale: scaleAnim }], opacity: opacityAnim }
          ]}
        >
          {/* Title */}
          <View style={styles.titleContainer}>
            <TabIcon icon={icon ? icon : Icons.attn } size={24} />
            <Text style={styles.title}>{title}</Text>
          </View>
          
          {/* Message */}
          {message && <Text style={styles.message}>{message}</Text>}

          {/* Options */}
          <View style={styles.options}>
            {options.map((option, index) => (
              <Pressable
                key={index}
                style={({ pressed }) => [
                  styles.option,
                  option.style === 'destructive' && styles.optionDestructive,
                  option.style === 'cancel' && styles.optionCancel,
                  option.recommended && styles.optionRecommended,
                  pressed && styles.optionPressed,
                  index < options.length - 1 && styles.optionBorder,
                ]}
                onPress={() => {
                  onClose();
                  option.onPress?.();
                }}
              >
                {option.icon ? <TabIcon icon={option.icon} size={24} /> : null}
                <Text style={[
                  styles.optionText,
                  option.style === 'destructive' && styles.optionTextDestructive,
                  option.style === 'cancel' && styles.optionTextCancel,
                  option.recommended && styles.optionTextRecommended,
                ]}>
                    {option.label}
                </Text>
                {option.recommended && (
                  <View style={styles.recommendedBadge}>
                    <Text style={styles.recommendedText}>προτεινόμενο</Text>
                  </View>
                )}
              </Pressable>
            ))}
          </View>
        </Animated.View>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 12,
  },
  dialog: {
    backgroundColor: Colors.white,
    borderRadius: 20,
    width: '100%',
    overflow: 'hidden',
    shadowColor: '#26262699',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.25,
    shadowRadius: 16,
    elevation: 20,
  },
  titleContainer: {
    gap: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginBlock: 25
  },
  title: {
    fontSize: 17,
    fontWeight: '700',
    color: Colors.text,
    textAlign: 'center'
  },
  message: {
    fontSize: 14,
    color: Colors.subtle,
    textAlign: 'center',
    paddingHorizontal: 20,
    paddingBottom: 16,
    lineHeight: 20,
  },
  options: {
    borderTopWidth: 1,
    borderTopColor: Colors.background,
  },
  option: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
    gap: 8,
  },
  optionBorder: {
    borderBottomWidth: 1,
    borderBottomColor: Colors.background,
  },
  optionDestructive: {
    backgroundColor: `${Colors.danger}08`,
  },
  optionCancel: {
    backgroundColor: Colors.background
  },
  optionRecommended: {
    backgroundColor: `${Colors.primary}08`,
  },
  optionPressed: {
    opacity: 0.7,
  },
  optionText: {
    fontSize: 16,
    color: Colors.primary,
    fontWeight: '600',
  },
  optionTextDestructive: {
    color: Colors.danger,
  },
  optionTextCancel: {
    color: Colors.danger,
    fontWeight: '600',
  },
  optionTextRecommended: {
    backgroundColor: Colors.accent+'55',
    color: Colors.primary,
    fontWeight: '700',
  },
  recommendedBadge: {
    backgroundColor: Colors.primary,
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  recommendedText: {
    color: Colors.white,
    fontSize: 10,
    fontWeight: '700',
  },
});