import { Redirect, useLocalSearchParams } from 'expo-router';

export default function LegacyFieldHistoryRedirect() {
  const params = useLocalSearchParams();
  const id = Array.isArray(params.id) ? params.id[0] : params.id;
  return <Redirect href={{ pathname: '/irrigation-history', params: { fieldId: id } }} />;
}
