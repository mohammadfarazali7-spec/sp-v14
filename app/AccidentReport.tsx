import * as Location from 'expo-location';
import { useRouter } from 'expo-router';
import { CheckCircle, Clock, Mail, Map as MapIcon, Phone, ShieldAlert, XCircle, Navigation } from 'lucide-react-native';
import React, { useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, Text, TouchableOpacity, Vibration, View, Linking, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ref, update } from "firebase/database";
import { auth, realTimeDb } from "../firebaseConfig";

// ─── OFFLINE SYNC IMPORT ─────────────────────────────────────────────────────
import { enqueueOfflineAction } from '../services/offlineSyncService';
import { BACKEND_URL, STORAGE_KEYS } from '../constants/config';

// --- CONFIGURATION ---
const COUNTDOWN_TIME = 10;

export default function AccidentReport() {
  const router = useRouter();
  const [location, setLocation] = useState<any>(null);
  const [isCheckingState, setIsCheckingState] = useState(true);
  const [isCountingDown, setIsCountingDown] = useState(true);
  const [timer, setTimer] = useState(COUNTDOWN_TIME);
  const [alertDispatched, setAlertDispatched] = useState(false);
  const [isEnding, setIsEnding] = useState(false);

  const syncIntervalRef = useRef<any>(null);
  const locationRef = useRef<any>(null);
  const dispatchTriggeredRef = useRef<boolean>(false);
  const liveTrackingSubRef = useRef<Location.LocationSubscription | null>(null);

  // 1. Get Location & Permissions Fast
  useEffect(() => {
    let isMounted = true;
    (async () => {
      let { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert("Permission Denied", "Location access is required for emergency services.");
        return;
      }
      
      // Fast location lookup with fallback
      let loc = await Promise.race([
        Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
        new Promise((resolve) => setTimeout(() => resolve(null), 3000))
      ]).catch(() => null);

      if (!loc) {
        loc = await Location.getLastKnownPositionAsync().catch(() => null);
      }

      if (isMounted && loc) {
        const coords = (loc as any).coords || loc;
        setLocation(coords);
        locationRef.current = coords;
      }
    })();

    return () => { isMounted = false; };
  }, []);

  // 2. Dispatch Confirmation Call to Server (Offline-Resilient)
  const triggerBackendDispatch = async () => {
    if (dispatchTriggeredRef.current) return;
    dispatchTriggeredRef.current = true;

    const pendingId = await AsyncStorage.getItem(STORAGE_KEYS.ACTIVE_PENDING_ID);
    const coords = locationRef.current || location;
    const payload = {
      userId: auth.currentUser?.uid,
      location: coords ? { lat: coords.latitude, long: coords.longitude } : { lat: 0, long: 0 },
      type: "Road Accident Alert",
      pendingId: pendingId || null,
    };

    // Continuous high-frequency tracking for emergency response
    try {
      if (liveTrackingSubRef.current) liveTrackingSubRef.current.remove();
      liveTrackingSubRef.current = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.High, distanceInterval: 3, timeInterval: 3000 },
        (liveLoc) => {
          const user = auth.currentUser;
          if (user) {
            const userLocRef = ref(realTimeDb, `liveLocations/${user.uid}`);
            update(userLocRef, {
              lat: liveLoc.coords.latitude,
              lng: liveLoc.coords.longitude,
              lastUpdated: Date.now(),
              status: "ACTIVE_ACCIDENT_EMERGENCY"
            }).catch(console.log);
          }
        }
      );
    } catch (watchErr) {
      console.log("Accident live tracking start error:", watchErr);
    }

    try {
      await fetch(`${BACKEND_URL}/api/sos/trigger`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      console.log("✅ Road Accident alert payload explicitly synced with server.");
      setAlertDispatched(true);
    } catch (err) {
      console.log("⚠️ Network down! Queuing Road Accident Alert locally...", err);
      
      // Offline Local Queue Enqueue
      await enqueueOfflineAction({
        type: 'ACCIDENT_ALERT',
        endpoint: '/api/sos/trigger',
        method: 'POST',
        payload: payload
      });

      setAlertDispatched(true);
    }
  };

  // 3. Wall-Clock Synchronized Countdown
  useEffect(() => {
    let isMounted = true;

    const syncCountdown = async () => {
      const storedStart = await AsyncStorage.getItem(STORAGE_KEYS.EMERGENCY_START_TIME);
      const now = Date.now();
      const startTime = storedStart ? parseInt(storedStart, 10) : now;
      const elapsed = Math.floor((now - startTime) / 1000);
      const remaining = Math.max(0, COUNTDOWN_TIME - elapsed);

      if (!isMounted) return;

      // If 10s already passed on server while locked/backgrounded
      if (remaining === 0) {
        setIsCountingDown(false);
        setIsCheckingState(false);
        triggerBackendDispatch();
        return;
      }

      setTimer(remaining);
      setIsCheckingState(false);

      syncIntervalRef.current = setInterval(() => {
        const curElapsed = Math.floor((Date.now() - startTime) / 1000);
        const curRemaining = Math.max(0, COUNTDOWN_TIME - curElapsed);

        setTimer(curRemaining);

        if (curRemaining > 0) {
          Vibration.vibrate(100);
        } else {
          if (syncIntervalRef.current) clearInterval(syncIntervalRef.current);
          setIsCountingDown(false);
          Vibration.vibrate([0, 500, 200, 500]);
          triggerBackendDispatch();
        }
      }, 500);
    };

    syncCountdown();

    return () => {
      isMounted = false;
      if (syncIntervalRef.current) clearInterval(syncIntervalRef.current);
      if (liveTrackingSubRef.current) liveTrackingSubRef.current.remove();
    };
  }, []);

  // Directly dial a number
  const makeEmergencyCall = (number: string) => {
    Linking.openURL(`tel:${number}`).catch(() =>
      Alert.alert("Error", "Unable to open dialer")
    );
  };

  // Open Google Maps to find nearby hospitals
  const openNearbyHospitals = () => {
    const query = "hospitals and ambulances";
    const url = Platform.select({
      ios: `maps:0,0?q=${query}`,
      android: `geo:0,0?q=${query}`
    });
    if (url) Linking.openURL(url);
  };

  // 4. Cancel Logic (Cancels Server-Side Timer)
  const cancelAlert = async () => {
    if (syncIntervalRef.current) clearInterval(syncIntervalRef.current);
    if (liveTrackingSubRef.current) {
      liveTrackingSubRef.current.remove();
      liveTrackingSubRef.current = null;
    }
    Vibration.cancel();

    try {
      const pendingId = await AsyncStorage.getItem(STORAGE_KEYS.ACTIVE_PENDING_ID);
      if (pendingId) {
        await fetch(`${BACKEND_URL}/api/accident/cancel`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pendingId }),
        });
      }
    } catch (err) {
      console.log("Error cancelling server timer:", err);
    } finally {
      await AsyncStorage.multiRemove([STORAGE_KEYS.ACTIVE_PENDING_ID, STORAGE_KEYS.EMERGENCY_START_TIME]);
      console.log("SafePulse: Accident Cancelled. Navigating home directly...");
      router.replace("/home");
    }
  };

  // 5. End Emergency Logic
  const handleEndEmergency = async () => {
    setIsEnding(true);
    Vibration.cancel();
    if (liveTrackingSubRef.current) {
      liveTrackingSubRef.current.remove();
      liveTrackingSubRef.current = null;
    }

    try {
      if (auth.currentUser) {
        await fetch(`${BACKEND_URL}/api/sos/end`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userId: auth.currentUser.uid }),
        });
      }
    } catch (e) {
      console.log("End Error:", e);
    } finally {
      await AsyncStorage.multiRemove([STORAGE_KEYS.ACTIVE_PENDING_ID, STORAGE_KEYS.EMERGENCY_START_TIME]);
      setIsEnding(false);
      setTimeout(() => {
        router.replace("/home");
      }, 100);
    }
  };

  if (isCheckingState) {
    return <View style={styles.container} />;
  }

  return (
    <View style={styles.container}>
      {isCountingDown ? (
        <View style={styles.overlay}>
          <Clock size={80} color="#fff" />
          <Text style={styles.timerTitle}>IMPACT DETECTED!</Text>
          <Text style={styles.timerSub}>Notifying Emergency Services in...</Text>
          <Text style={styles.timerValue}>{timer}</Text>
          <TouchableOpacity
            activeOpacity={0.7}
            style={styles.cancelBtn}
            onPress={cancelAlert}
          >
            <XCircle size={24} color="#ef4444" />
            <Text style={styles.cancelText}>I AM SAFE (CANCEL)</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <View style={styles.activeContainer}>
          <ShieldAlert size={80} color="#ef4444" style={{ marginBottom: 20 }} />
          <Text style={styles.mainTitle}>Accident Alert ACTIVE</Text>
          <Text style={styles.subTitle}>
            {alertDispatched ? "Emergency services have been notified." : "Establishing Connection..."}
          </Text>

          <View style={styles.statusCard}>
            <View style={[styles.iconCircle, { backgroundColor: '#166534' }]}>
              <MapIcon size={24} color="#fff" />
            </View>
            <View style={{ flex: 1, marginLeft: 15 }}>
              <Text style={styles.cardTitle}>GPS Location Shared</Text>
              <Text style={styles.cardSub}>Live tracking active</Text>
            </View>
            <CheckCircle size={24} color="#22c55e" />
          </View>

          <View style={styles.statusCard}>
            <View style={[styles.iconCircle, { backgroundColor: '#c2410c' }]}>
              <Mail size={24} color="#fff" />
            </View>
            <View style={{ flex: 1, marginLeft: 15 }}>
              <Text style={styles.cardTitle}>Medical Services Notified</Text>
              <Text style={styles.cardSub}>Hospital & Twilio alerts dispatched</Text>
            </View>
            {alertDispatched && <CheckCircle size={24} color="#22c55e" />}
          </View>

          <View style={{ width: '100%', marginTop: 10 }}>
            <TouchableOpacity
              style={[styles.callBtn, { backgroundColor: '#334155', marginBottom: 10 }]}
              onPress={openNearbyHospitals}
            >
              <Navigation size={22} color="#fff" />
              <Text style={styles.callBtnText}>Nearby Hospitals</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.callBtn, { backgroundColor: '#b91c1c' }]}
              onPress={() => makeEmergencyCall('1122')}
            >
              <Phone size={24} color="#fff" />
              <Text style={styles.callBtnText}>Call Ambulance (1122)</Text>
            </TouchableOpacity>
          </View>

          <TouchableOpacity
            style={styles.endBtn}
            onPress={handleEndEmergency}
            disabled={isEnding}
          >
            <XCircle size={20} color="#94a3b8" />
            <Text style={styles.endBtnText}>{isEnding ? "Ending..." : "End Emergency"}</Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0f172a' },
  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(153, 27, 27, 0.98)',
    zIndex: 1000,
    justifyContent: 'center',
    alignItems: 'center',
  },
  timerTitle: { color: '#fff', fontSize: 28, fontWeight: 'bold' },
  timerSub: { color: '#fff', fontSize: 16, opacity: 0.8, marginTop: 5 },
  timerValue: { color: '#fff', fontSize: 120, fontWeight: '900', marginVertical: 20 },
  cancelBtn: {
    flexDirection: 'row',
    backgroundColor: '#fff',
    paddingHorizontal: 30,
    paddingVertical: 18,
    borderRadius: 50,
    alignItems: 'center',
    elevation: 10,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 4.65,
  },
  cancelText: { color: '#ef4444', fontWeight: 'bold', fontSize: 16, marginLeft: 10 },
  activeContainer: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 20 },
  mainTitle: { color: '#fff', fontSize: 28, fontWeight: 'bold' },
  subTitle: { color: '#94a3b8', fontSize: 16, marginTop: 10, marginBottom: 30, textAlign: 'center' },
  statusCard: {
    flexDirection: 'row',
    backgroundColor: '#1e293b',
    padding: 20,
    borderRadius: 15,
    alignItems: 'center',
    marginBottom: 15,
    width: '100%',
  },
  iconCircle: { width: 45, height: 45, borderRadius: 22.5, justifyContent: 'center', alignItems: 'center' },
  cardTitle: { color: '#fff', fontSize: 16, fontWeight: 'bold' },
  cardSub: { color: '#64748b', fontSize: 13 },
 callBtn: {
    flexDirection: 'row',
    width: '100%',
    padding: 18,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
  },
  callBtnText: { color: '#fff', fontSize: 18, fontWeight: 'bold', marginLeft: 10 },
  endBtn: {
    flexDirection: 'row',
    marginTop: 30,
    padding: 10,
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 8,
    width: '100%',
    justifyContent: 'center',
    alignItems: 'center',
  },
  endBtnText: { color: '#94a3b8', marginLeft: 8 },
});