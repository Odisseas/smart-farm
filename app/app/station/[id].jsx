import { useLocalSearchParams } from 'expo-router';
import FarmReadScreen from '../../components/FarmReadScreen';

export default function StationDetailScreen() {
  const { id } = useLocalSearchParams();
  return <FarmReadScreen mode="network" recordId={Array.isArray(id) ? id[0] : id} />;
}
