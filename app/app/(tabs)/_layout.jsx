import { Tabs } from 'expo-router';
import { Image } from 'react-native';
import { Icons } from '../../constants/icons';
import { Colors } from '../../constants/colors';

export function TabIcon({ icon, color }) {
  return (
    <Image
      source={icon}
      style={{
        width: 24,
        height: 24,
        tintColor: color,
      }}
      resizeMode="contain"
    />
  );
}

export default function TabLayout() {
  return (
    <Tabs screenOptions={{
      tabBarActiveTintColor: Colors.primary,
      tabBarInactiveTintColor: '#858d90',
      tabBarStyle: {
        backgroundColor: Colors.white,
        borderTopColor: '#e9ecef',
        borderTopWidth: 1,
        height: 66,
        paddingTop: 5,
        paddingBottom: 5,
      },
      tabBarLabelStyle: {
        fontSize: 11,
        fontWeight: '600',
      },
      headerShown: false,
    }}>
      <Tabs.Screen
        name="index"
        options={{
          title: 'Αρχική',
          tabBarIcon: ({ color }) => <TabIcon icon={Icons.home} color={color} />,
        }}
      />
      <Tabs.Screen
        name="fields"
        options={{
          title: 'Χωράφια',
          tabBarIcon: ({ color }) => <TabIcon icon={Icons.fields} color={color} />,
        }}
      />
      <Tabs.Screen
        name="network"
        options={{
          title: 'Δίκτυο',
          tabBarIcon: ({ color }) => <TabIcon icon={Icons.network} color={color} />,
        }}
      />
      <Tabs.Screen
        name="account"
        options={{
          title: 'Λογαριασμός',
          tabBarIcon: ({ color }) => <TabIcon icon={Icons.account} color={color} />,
        }}
      />
    </Tabs>
  );
}