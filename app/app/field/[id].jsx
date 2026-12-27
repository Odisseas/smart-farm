import { useLocalSearchParams } from 'expo-router';
import FarmReadScreen from '../../components/FarmReadScreen';

export default function FieldDetailScreen() {
  const { id } = useLocalSearchParams();
  return <FarmReadScreen mode="fields" recordId={Array.isArray(id) ? id[0] : id} />;
}
