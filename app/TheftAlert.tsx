import * as Location from "expo-location";
import { useRouter } from "expo-router";
import { ref, update } from "firebase/database";
import {
  AlertTriangle,
  CheckCircle,
  Mail,
  MapPin,
  Mic,
  Phone,
} from "lucide-react-native";
import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  Vibration,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { auth, realTimeDb } from "../firebaseConfig";

// ─── CAMERA EXPO IMPORT ─────────────────────────────────────────────────────
import { CameraView } from "expo-camera";

// ─── EVIDENCE & OFFLINE SERVICES IMPORT ────────────────────────────────────
import { BACKEND_URL } from "../constants/config";
import { enqueueOfflineAction } from "../services/offlineSyncService";
import {
  captureTheftSnapshot,
  startVoiceActivatedRecording,
  stopActiveRecording,
} from "../services/theftEvidenceService";

const COUNTDOWN_TIME = 5;

export default function TheftAlert() {
  const router = useRouter();

  // States
  const [countdown, setCountdown] = useState(COUNTDOWN_TIME);
  const [isActivated, setIsActivated] = useState(false);
  const [loading, setLoading] = useState(false);
  const [isLiveOnMap, setIsLiveOnMap] = useState(false);
  const [isEnding, setIsEnding] = useState(false);
  const [isCameraReady, setIsCameraReady] = useState(false); // 👈 Camera hardware lock state
  const [evidenceStatus, setEvidenceStatus] = useState<string>(
    "Waiting for Voice...",
  );

  // Refs & Locks
  const isProcessingTrigger = useRef(false);
  const startTimeRef = useRef<number>(Date.now());
  const syncIntervalRef = useRef<any>(null);
  const liveTrackingSubRef = useRef<Location.LocationSubscription | null>(null);
  const cameraRef = useRef<any>(null);

  // 1. Fast & Reliable Wall-Clock Countdown
  useEffect(() => {
    if (isActivated) return;

    startTimeRef.current = Date.now();

    syncIntervalRef.current = setInterval(() => {
      const elapsed = Math.floor((Date.now() - startTimeRef.current) / 1000);
      const remaining = Math.max(0, COUNTDOWN_TIME - elapsed);

      setCountdown(remaining);

      if (remaining > 0) {
        Vibration.vibrate(100);
      } else {
        if (syncIntervalRef.current) clearInterval(syncIntervalRef.current);

        if (!isProcessingTrigger.current) {
          setIsActivated(true);
          triggerEmergencyFlow();
        }
      }
    }, 500);

    return () => {
      if (syncIntervalRef.current) clearInterval(syncIntervalRef.current);
      if (liveTrackingSubRef.current) liveTrackingSubRef.current.remove();
      stopActiveRecording();
    };
  }, [isActivated]);

  const openPoliceMap = () => {
    const query = "police station";
    const url = Platform.select({
      ios: `maps:0,0?q=${query}`,
      android: `geo:0,0?q=${query}`,
    });
    if (url) {
      Linking.canOpenURL(url).then((supported) => {
        if (supported) {
          Linking.openURL(url);
        } else {
          Alert.alert("Error", "Could not open Maps app");
        }
      });
    }
  };

  const callPolice = () => {
    Linking.openURL("tel:15");
  };

  const handleCancel = () => {
    if (syncIntervalRef.current) clearInterval(syncIntervalRef.current);
    if (liveTrackingSubRef.current) liveTrackingSubRef.current.remove();
    stopActiveRecording();
    Vibration.cancel();
    router.replace("/home");
  };

  const getFastLocation = async () => {
    try {
      let { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== "granted") return { lat: 24.8607, long: 67.0011 };

      let loc = await Promise.race([
        Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        }),
        new Promise((resolve) => setTimeout(() => resolve(null), 3000)),
      ]).catch(() => null);

      if (!loc) {
        loc = await Location.getLastKnownPositionAsync().catch(() => null);
      }

      if (loc && (loc as any).coords) {
        return {
          lat: (loc as any).coords.latitude,
          long: (loc as any).coords.longitude,
        };
      }
    } catch (e) {
      console.log("Location fetch error:", e);
    }
    return { lat: 24.8607, long: 67.0011 };
  };

  // Emergency API Trigger with Camera Safe Capture
  const triggerEmergencyFlow = async () => {
    if (isProcessingTrigger.current) return;

    isProcessingTrigger.current = true;
    setLoading(true);

    let coords = { lat: 24.8607, long: 67.0011 };

    try {
      const user = auth.currentUser;
      if (!user) {
        isProcessingTrigger.current = false;
        return;
      }

      coords = await getFastLocation();

      // 📸 1. Safe Camera Snapshot Capture
      let photoUri = null;
      if (isCameraReady) {
        photoUri = await captureTheftSnapshot(cameraRef);
      } else {
        // Agar hardware initialize ho raha ho toh 600ms wait karke try karein
        await new Promise((res) => setTimeout(res, 600));
        photoUri = await captureTheftSnapshot(cameraRef);
      }

      // Continuous GPS tracking
      try {
        if (liveTrackingSubRef.current) liveTrackingSubRef.current.remove();
        liveTrackingSubRef.current = await Location.watchPositionAsync(
          {
            accuracy: Location.Accuracy.High,
            distanceInterval: 3,
            timeInterval: 3000,
          },
          (liveLoc) => {
            const userLocRef = ref(realTimeDb, `liveLocations/${user.uid}`);
            update(userLocRef, {
              lat: liveLoc.coords.latitude,
              lng: liveLoc.coords.longitude,
              lastUpdated: Date.now(),
              status: "ACTIVE_THEFT_EMERGENCY",
            }).catch(console.log);
          },
        );
      } catch (watchErr) {
        console.log("Theft live tracking start error:", watchErr);
      }

      // Trigger Alert API
      const response = await fetch(`${BACKEND_URL}/api/sos/trigger`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: user.uid,
          type: "Theft / Snatching Alert",
          location: coords,
          status: "active",
          timestamp: new Date().toISOString(),
        }),
      });

      const data = await response.json();

      if (data.success) {
        setIsLiveOnMap(true);
        Vibration.vibrate([500, 200, 500]);
        console.log("✅ SOS Synced Successfully with ID:", data.alertId);

        // 🎙️ 2. Voice-Activated Recording Listener
        setEvidenceStatus("Listening for Voice...");
        startVoiceActivatedRecording(async (audioUri: any) => {
          setEvidenceStatus("Uploading Evidence...");

          const formData = new FormData();
          formData.append("userId", user.uid);
          formData.append("userEmail", user.email || "");

          if (photoUri) {
            formData.append("snapshot", {
              uri: photoUri,
              type: "image/jpeg",
              name: "theft_snap.jpg",
            } as any);
          }

          if (audioUri) {
            formData.append("audio", {
              uri: audioUri,
              type: "audio/m4a",
              name: "theft_voice.m4a",
            } as any);
          }

          try {
            await fetch(`${BACKEND_URL}/api/sos/upload-evidence`, {
              method: "POST",
              body: formData,
              headers: { "Content-Type": "multipart/form-data" },
            });
            setEvidenceStatus("Photo & Audio Dispatched to Email!");
          } catch (uploadErr) {
            console.log("❌ Evidence Upload Error:", uploadErr);
            setEvidenceStatus("Evidence Sync Failed");
          }
        });
      } else {
        throw new Error(data.message || "Failed to sync");
      }
    } catch (error) {
      console.log(
        "⚠️ SOS Trigger Network Error! Enqueueing Theft SOS locally...",
        error,
      );

      await enqueueOfflineAction({
        type: "THEFT_ALERT",
        endpoint: "/api/sos/trigger",
        method: "POST",
        payload: {
          userId: auth.currentUser?.uid,
          type: "Theft / Snatching Alert",
          location: coords,
          status: "active",
          timestamp: new Date().toISOString(),
        },
      });

      setIsLiveOnMap(true);
      Alert.alert(
        "Offline Mode Active 📦",
        "Internet connection off hone par Theft alert local queue mein save kar liya gaya hai.",
      );
    } finally {
      setLoading(false);
    }
  };

  const handleEndEmergency = async () => {
    setIsEnding(true);
    stopActiveRecording();

    if (liveTrackingSubRef.current) {
      liveTrackingSubRef.current.remove();
      liveTrackingSubRef.current = null;
    }

    try {
      const user = auth.currentUser;
      if (user) {
        await fetch(`${BACKEND_URL}/api/sos/end`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userId: user.uid }),
        });
      }
    } catch (error) {
      console.log("❌ End Emergency Error:", error);
    } finally {
      setIsEnding(false);
      isProcessingTrigger.current = false;
      router.replace("/home");
    }
  };

  // --- SCREEN 1: RED COUNTDOWN OVERLAY ---
  if (!isActivated) {
    return (
      <View style={styles.countdownContainer}>
        {/* Hidden Camera View with Hardware Ready Listener */}
        <CameraView
          style={styles.hiddenCamera}
          facing="front"
          ref={cameraRef}
          onCameraReady={() => setIsCameraReady(true)}
        />

        <Text style={styles.timerNumber}>{countdown}</Text>
        <Text style={styles.timerTitle}>Activating Emergency Alert</Text>
        <Text style={styles.timerSub}>Press cancel if this was a mistake</Text>
        <TouchableOpacity style={styles.cancelBtn} onPress={handleCancel}>
          <Text style={styles.cancelBtnText}>Cancel Alert</Text>
        </TouchableOpacity>
      </View>
    );
  }

  // --- SCREEN 2: ACTIVE STATUS ---
  return (
    <SafeAreaView style={styles.container}>
      {/* Hidden Camera View for active capture */}
      <CameraView
        style={styles.hiddenCamera}
        facing="front"
        ref={cameraRef}
        onCameraReady={() => setIsCameraReady(true)}
      />

      <ScrollView contentContainerStyle={styles.scrollContent}>
        <View style={styles.alertHeader}>
          <AlertTriangle size={60} color="#ef4444" />
          <Text style={styles.alertTitle}>Theft Alert ACTIVE</Text>
          <View style={styles.subTextContainer}>
            <Text
              style={[styles.alertSub, isLiveOnMap && { color: "#22c55e" }]}
            >
              {loading
                ? "Establishing Connection..."
                : isLiveOnMap
                  ? "● Live Broadcast on Security Map"
                  : "Syncing Data..."}
            </Text>
          </View>
        </View>

        <View style={styles.cardContainer}>
          <View style={styles.statusItem}>
            <View style={[styles.iconCircle, { backgroundColor: "#166534" }]}>
              <MapPin size={24} color="#fff" />
            </View>
            <View style={styles.statusTextContainer}>
              <Text style={styles.statusTitle}>GPS Location Shared</Text>
              <Text style={styles.statusSubText}>Live tracking active</Text>
            </View>
            {isLiveOnMap ? (
              <CheckCircle size={20} color="#22c55e" />
            ) : (
              <ActivityIndicator size="small" color="#94a3b8" />
            )}
          </View>

          <View style={styles.statusItem}>
            <View style={[styles.iconCircle, { backgroundColor: "#ea580c" }]}>
              <Mail size={24} color="#fff" />
            </View>
            <View style={styles.statusTextContainer}>
              <Text style={styles.statusTitle}>Contacts Notified</Text>
              <Text style={styles.statusSubText}>Email alerts dispatched</Text>
            </View>
            <CheckCircle size={20} color="#22c55e" />
          </View>

          {/* Evidence Vault Status Card */}
          <View style={styles.statusItem}>
            <View style={[styles.iconCircle, { backgroundColor: "#2563eb" }]}>
              <Mic size={24} color="#fff" />
            </View>
            <View style={styles.statusTextContainer}>
              <Text style={styles.statusTitle}>Evidence Vault</Text>
              <Text style={styles.statusSubText}>{evidenceStatus}</Text>
            </View>
            <ActivityIndicator size="small" color="#2563eb" />
          </View>
        </View>

        <TouchableOpacity
          style={[
            styles.callButton,
            { backgroundColor: "#3b82f6", marginBottom: 12 },
          ]}
          onPress={openPoliceMap}
        >
          <MapPin size={20} color="#fff" />
          <Text style={styles.buttonText}>Nearby Police Stations</Text>
        </TouchableOpacity>

        <TouchableOpacity style={styles.callButton} onPress={callPolice}>
          <Phone size={20} color="#fff" />
          <Text style={styles.buttonText}>Call Police (15)</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.endButton, isEnding && { opacity: 0.6 }]}
          onPress={handleEndEmergency}
          disabled={isEnding}
        >
          {isEnding ? (
            <ActivityIndicator color="#94a3b8" />
          ) : (
            <Text style={styles.endButtonText}>✕ End Emergency</Text>
          )}
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  hiddenCamera: {
    width: 100,
    height: 100,
    position: "absolute",
    bottom: 0,
    right: 0,
    opacity: 0.01, // Completely invisible to eyes, but Android keeps surface active
    zIndex: -1,
  },
  countdownContainer: {
    flex: 1,
    backgroundColor: "#ef4444",
    justifyContent: "center",
    alignItems: "center",
  },
  timerNumber: { fontSize: 120, fontWeight: "bold", color: "#fff" },
  timerTitle: {
    fontSize: 24,
    fontWeight: "bold",
    color: "#fff",
    marginTop: 20,
  },
  timerSub: { fontSize: 16, color: "rgba(255,255,255,0.8)", marginBottom: 40 },
  cancelBtn: {
    backgroundColor: "#fff",
    paddingVertical: 15,
    paddingHorizontal: 40,
    borderRadius: 12,
  },
  cancelBtnText: { color: "#ef4444", fontWeight: "bold", fontSize: 18 },
  container: { flex: 1, backgroundColor: "#0f172a" },
  scrollContent: { padding: 20, alignItems: "center" },
  alertHeader: { alignItems: "center", marginVertical: 30 },
  alertTitle: {
    color: "#fff",
    fontSize: 28,
    fontWeight: "bold",
    marginTop: 10,
  },
  subTextContainer: { height: 30, justifyContent: "center" },
  alertSub: { color: "#94a3b8", fontSize: 16 },
  cardContainer: { width: "100%", marginBottom: 30 },
  statusItem: {
    flexDirection: "row",
    backgroundColor: "rgba(255,255,255,0.05)",
    padding: 15,
    borderRadius: 16,
    alignItems: "center",
    marginBottom: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
  },
  iconCircle: {
    width: 50,
    height: 50,
    borderRadius: 25,
    justifyContent: "center",
    alignItems: "center",
  },
  statusTextContainer: { flex: 1, marginLeft: 15 },
  statusTitle: { color: "#fff", fontSize: 16, fontWeight: "bold" },
  statusSubText: { color: "#94a3b8", fontSize: 12 },
  callButton: {
    backgroundColor: "#166534",
    flexDirection: "row",
    width: "100%",
    padding: 18,
    borderRadius: 12,
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 15,
  },
  buttonText: {
    color: "#fff",
    fontWeight: "bold",
    fontSize: 16,
    marginLeft: 10,
  },
  endButton: {
    width: "100%",
    padding: 18,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#334155",
    alignItems: "center",
  },
  endButtonText: { color: "#94a3b8", fontWeight: "bold" },
});
