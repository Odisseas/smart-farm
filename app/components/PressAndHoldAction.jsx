import { useEffect, useRef } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../constants/colors';

const HOLD_DURATION_MS = 2000;

export default function PressAndHoldAction({ label, description, onComplete, disabled = false, variant = 'default' }) {
  const progress = useRef(new Animated.Value(0)).current;
  const animation = useRef(null);

  useEffect(() => () => {
    animation.current?.stop();
  }, []);

  const start = () => {
    if (disabled) return;
    progress.setValue(0);
    animation.current = Animated.timing(progress, {
      toValue: 1,
      duration: HOLD_DURATION_MS,
      useNativeDriver: false,
    });
    animation.current.start(({ finished }) => {
      if (finished) onComplete?.();
    });
  };

  const cancel = () => {
    animation.current?.stop();
    progress.stopAnimation();
    progress.setValue(0);
  };

  const fillWidth = progress.interpolate({
    inputRange: [0, 1],
    outputRange: ['0%', '100%'],
  });

  return (
    <View style={styles.container}>
      {description ? <Text style={styles.description}>{description}</Text> : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint="Κρατήστε πατημένο για δύο δευτερόλεπτα. Αφήστε για ακύρωση."
        disabled={disabled}
        onPressIn={start}
        onPressOut={cancel}
        style={({ pressed }) => [styles.button, variant === 'danger-solid' && styles.dangerSolidButton, pressed && styles.pressed, disabled && styles.disabled]}
      >
        <Animated.View pointerEvents="none" style={[styles.progress, variant === 'danger-solid' && styles.dangerSolidProgress, { width: fillWidth }]} />
        <Text style={[styles.label, variant === 'danger-solid' && styles.dangerSolidLabel]}>{label}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { marginTop: 4, marginBottom: 18 },
  description: { color: Colors.subtle, fontSize: 12, lineHeight: 18, marginBottom: 9 },
  button: { minHeight: 54, borderRadius: 12, borderWidth: 1, borderColor: '#d9a1a1', backgroundColor: '#fff5f5', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', paddingHorizontal: 12 },
  dangerSolidButton: { backgroundColor: Colors.danger, borderColor: Colors.danger, minHeight: 52, borderRadius: 12, paddingVertical: 15 },
  dangerSolidProgress: { backgroundColor: '#ffffff33' },
  progress: { position: 'absolute', top: 0, bottom: 0, left: 0, backgroundColor: '#f2cccc' },
  dangerSolidLabel: { color: Colors.white, fontSize: 14, letterSpacing: 0 },
  label: { color: '#9f2525', fontSize: 12, fontWeight: '900', letterSpacing: 0.4, textAlign: 'center' },
  pressed: { opacity: 0.9 },
  disabled: { opacity: 0.5 },
});
