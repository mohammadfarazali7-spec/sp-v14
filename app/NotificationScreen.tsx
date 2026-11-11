import React, { useState, useEffect } from 'react';
import { 
  StyleSheet, 
  Text, 
  View, 
  FlatList, 
  ActivityIndicator, 
  RefreshControl, 
  TouchableOpacity
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { BACKEND_URL, STORAGE_KEYS } from '../constants/config';

// TypeScript Interface for the Incident Data Structure
interface IncidentAlert {
  id: string;
  title: string;
  description: string;
  area: string;
  timestamp?: any;
}

export default function NotificationScreen() {
  const router = useRouter();
  const [alerts, setAlerts] = useState<IncidentAlert[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);

  // Fetch Notifications from Node.js Express Backend with Offline Fallback
  const fetchNotificationFeed = async () => {
    try {
      const response = await fetch(`${BACKEND_URL}/api/notifications/feed`);
      const json = await response.json();
      
      if (json.success && json.data) {
        setAlerts(json.data);
        // Cache feed locally for offline viewing
        await AsyncStorage.setItem(STORAGE_KEYS.CACHED_FEED, JSON.stringify(json.data));
      }
    } catch (error) {
      console.log("⚠️ Network offline! Loading cached broadcasts feed...", error);
      
      // Load offline cached data from AsyncStorage
      try {
        const cachedData = await AsyncStorage.getItem(STORAGE_KEYS.CACHED_FEED);
        if (cachedData) {
          setAlerts(JSON.parse(cachedData));
        }
      } catch (cacheErr) {
        console.error("Error reading cached feed:", cacheErr);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    fetchNotificationFeed();
  }, []);

  const onRefresh = () => {
    setRefreshing(true);
    fetchNotificationFeed();
  };

  // Render Loader while fetching data
  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color="#1e3a8a" />
        <Text style={styles.loadingText}>Loading SafePulse Feed...</Text>
      </View>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      {/* Custom Header Section */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backButton}>
          <Ionicons name="arrow-back" size={24} color="#1e3a8a" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Incident Broadcasts</Text>
        <View style={styles.headerSpacer} />
      </View>

      {/* Main Alerts List Feed */}
      {alerts.length === 0 ? (
        <View style={styles.center}>
          <Ionicons name="notifications-off-outline" size={50} color="#94a3b8" />
          <Text style={styles.noAlerts}>No active incidents reported in the community.</Text>
        </View>
      ) : (
        <FlatList
          data={alerts}
          keyExtractor={(item) => item.id.toString()}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={['#1e3a8a']} />
          }
          contentContainerStyle={styles.listContainer}
          renderItem={({ item }) => (
            <View style={styles.alertCard}>
              <View style={styles.badgeRow}>
                <View style={styles.titleWrapper}>
                  <Ionicons name="warning" size={18} color="#ef4444" />
                  <Text style={styles.alertTitle} numberOfLines={1}>
                    {item.title}
                  </Text>
                </View>
                <View style={styles.locationBadge}>
                  <Text style={styles.badgeText}>{item.area}</Text>
                </View>
              </View>
              <Text style={styles.alertDesc}>{item.description}</Text>
            </View>
          )}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { 
    flex: 1, 
    backgroundColor: '#f8fafc' 
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 15,
    paddingVertical: 15,
    backgroundColor: '#ffffff',
    borderBottomWidth: 1,
    borderColor: '#e2e8f0',
  },
  backButton: {
    padding: 4,
  },
  headerTitle: { 
    fontSize: 18, 
    fontWeight: 'bold', 
    color: '#1e3a8a' 
  },
  headerSpacer: {
    width: 24,
  },
  center: { 
    flex: 1, 
    justifyContent: 'center', 
    alignItems: 'center',
    paddingHorizontal: 30
  },
  loadingText: {
    marginTop: 10,
    color: '#64748b',
    fontSize: 14
  },
  noAlerts: { 
    fontSize: 15, 
    color: '#64748b',
    textAlign: 'center',
    marginTop: 10
  },
  listContainer: {
    padding: 15
  },
  alertCard: { 
    backgroundColor: '#ffffff', 
    padding: 15, 
    borderRadius: 10, 
    marginBottom: 12, 
    borderWidth: 1, 
    borderColor: '#e2e8f0',
    elevation: 2 
  },
  badgeRow: { 
    flexDirection: 'row', 
    justifyContent: 'space-between', 
    alignItems: 'center', 
    marginBottom: 8 
  },
  titleWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    gap: 6,
  },
  alertTitle: { 
    fontSize: 15, 
    fontWeight: 'bold', 
    color: '#ef4444',
    flex: 1
  },
  locationBadge: { 
    backgroundColor: '#1e3a8a', 
    paddingHorizontal: 8, 
    paddingVertical: 4, 
    borderRadius: 6 
  },
  badgeText: { 
    color: '#ffffff', 
    fontSize: 11, 
    fontWeight: 'bold' 
  },
  alertDesc: { 
    fontSize: 13, 
    color: '#334155', 
    lineHeight: 19 
  }
});