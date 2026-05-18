import { Image } from 'react-native';

export default function TabIcon({ icon, size }) {
  return (
    <Image
      source={icon}
      style={{ width: size ?? 24, height: size ?? 24 }}
      resizeMode="contain"
    />
  );
}