import AsyncStorage from "@react-native-async-storage/async-storage";
import { useKeepAwake } from "expo-keep-awake";
import * as Location from "expo-location";
import { Stack, usePathname, useRouter } from "expo-router";
import * as TaskManager from "expo-task-manager";
import { onAuthStateChanged } from "firebase/auth";
import React, { useEffect, useRef, useState } from "react";
import { Vibration } from "react-native";
import RNShake from "react-native-shake";
import { VolumeManager } from "react-native-volume-manager";

// ─── OFFLINE SYNC IMPORTS ───────────────────────────────────────────────────
import NetInfo from "@react-native-community/netinfo";
import { flushOfflineQueue } from "../services/offlineSyncService";

// Firebase RTDB tools for live tracking
import { ref, update } from "firebase/database";
import { auth, realTimeDb } from "../firebaseConfig";

// Centralized Configuration
import { BACKEND_URL, STORAGE_KEYS } from "../constants/config";

// --- BACKGROUND TASK CONFIGURATION ---
const BACKGROUND_TRACKING_TASK = "background-tracking-task";

TaskManager.defineTask(
  BACKGROUND_TRACKING_TASK,
  async ({ data, error }: any) => {
    if (error) {
      console.error("Background Task Error:", error);
      return;
    }
    if (data) {
      const { locations } = data;
      const location = locations && locations[0];

      // Headless background task mein auth.currentUser null hota hai, isliye AsyncStorage pehle check hoga
      let userId = await AsyncStorage.getItem(STORAGE_KEYS.CURRENT_USER_ID);
      if (!userId) {
        userId = auth.currentUser?.uid || null;
      }

      let userName =
        auth.currentUser?.displayName || auth.currentUser?.email || "Mo Faraz";

      if (userId && location) {
        const userLocRef = ref(realTimeDb, `liveLocations/${userId}`);
        update(userLocRef, {
          userName: userName,
          lat: location.coords.latitude,
          lng: location.coords.longitude,
          lastUpdated: Date.now(),
        }).catch((err) => console.log("RTDB Sync Error:", err));
      }
    }
  },
);

// --- APP LOGIC WRAPPER ---
function AppLogicWrapper({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();

  const isNavigating = useRef(false);
  const lastPress = useRef(0);
  const pressCount = useRef(0);

  const [shakeEnabled, setShakeEnabled] = useState(true);
  const [volumeEnabled, setVolumeEnabled] = useState(true);

  // Sync auth state with AsyncStorage for reliable headless background tasks
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (user) {
        await AsyncStorage.setItem(STORAGE_KEYS.CURRENT_USER_ID, user.uid);
      } else {
        await AsyncStorage.removeItem(STORAGE_KEYS.CURRENT_USER_ID);
      }
    });
    return () => unsubscribe();
  }, []);

  // ─── SECTION 0: GLOBAL OFFLINE QUEUE AUTO-FLUSHER ─────────────────────────
  useEffect(() => {
    const unsubscribeNetInfo = NetInfo.addEventListener((state) => {
      if (state.isConnected && state.isInternetReachable) {
        console.log(
          "🌐 SafePulse: Internet Restored! Triggering Offline Queue Sync...",
        );
        flushOfflineQueue();
      }
    });

    return () => unsubscribeNetInfo();
  }, []);

  useEffect(() => {
    const loadGestureSettings = async () => {
      try {
        const shake = await AsyncStorage.getItem(STORAGE_KEYS.SHAKE_ENABLED);
        const volume = await AsyncStorage.getItem(STORAGE_KEYS.VOLUME_ENABLED);
        setShakeEnabled(shake === null ? true : shake === "true");
        setVolumeEnabled(volume === null ? true : volume === "true");
      } catch (e) {
        console.log("Gesture settings load error:", e);
      }
    };
    loadGestureSettings();
  }, [pathname]);

  /** [SECTION 1: BACKGROUND LOCATION SHIELD - SEQUENTIAL PERMISSIONS] **/
  useEffect(() => {
    const startBackgroundShield = async () => {
      if (!auth.currentUser) return;

      try {
        // Step 1: Request Foreground permission first
        const { status: foreStatus } =
          await Location.requestForegroundPermissionsAsync();
        if (foreStatus !== "granted") {
          console.log(
            "Foreground location permission not granted, skipping background task",
          );
          return;
        }

        // Step 2: Request Background permission strictly after foreground is granted
        const { status: backStatus } =
          await Location.requestBackgroundPermissionsAsync();
        if (backStatus !== "granted") {
          console.log(
            "Background location permission not granted, skipping background task",
          );
          return;
        }

        try {
          const isRegistered = await TaskManager.isTaskRegisteredAsync(
            BACKGROUND_TRACKING_TASK,
          );
          if (isRegistered) {
            await Location.stopLocationUpdatesAsync(BACKGROUND_TRACKING_TASK);
          }
        } catch (stopErr) {
          console.log(
            "Task not running yet, skipping unregister sync:",
            stopErr,
          );
        }

        await Location.startLocationUpdatesAsync(BACKGROUND_TRACKING_TASK, {
          accuracy: Location.Accuracy.High,
          timeInterval: 5000,
          distanceInterval: 5,
          deferredUpdatesInterval: 5000,
          foregroundService: {
            notificationTitle: "SafePulse Shield Active",
            notificationBody: "Monitoring for emergencies in the background.",
            notificationColor: "#EF4444",
          },
        });
      } catch (err) {
        console.log("Location Task Error:", err);
      }
    };
    startBackgroundShield();
  }, [auth.currentUser]);

  /** [SECTION 2: SENSOR LOGIC & EMERGENCY ALERTS INTEGRATION] **/
  useEffect(() => {
    const disabledScreens = [
      "/",
      "/login",
      "/signup",
      "/index",
      "/personal-info",
    ];
    if (!auth.currentUser || disabledScreens.includes(pathname)) return;

    let shakeSubscription: any = null;

    if (shakeEnabled) {
      shakeSubscription = RNShake.addListener(() => {
        if (!isNavigating.current && pathname !== "/AccidentReport") {
          isNavigating.current = true;
          console.log("🔥 Native Shake SOS Triggered on SafePulse!");
          Vibration.vibrate(500);

          (async () => {
            try {
              const startTime = Date.now();
              await AsyncStorage.setItem(
                STORAGE_KEYS.EMERGENCY_START_TIME,
                startTime.toString(),
              );

              // Update Realtime Database Node with Emergency Flag for Admin Map
              const userId = auth.currentUser?.uid;
              if (userId) {
                const userLocRef = ref(realTimeDb, `liveLocations/${userId}`);
                await update(userLocRef, {
                  theftSOSTriggered: true,
                  status: "ACTIVE_ACCIDENT_EMERGENCY",
                  type: "Accident / Shake SOS",
                  lastUpdated: Date.now(),
                }).catch((err) =>
                  console.log("RTDB Emergency Update Error:", err),
                );
              }

              // Fallback fetch location fast
              const currentLocation = await Promise.race([
                Location.getCurrentPositionAsync({
                  accuracy: Location.Accuracy.Balanced,
                }),
                new Promise((resolve) => setTimeout(() => resolve(null), 3000)),
              ]).catch(() => null);

              const res = await fetch(`${BACKEND_URL}/api/accident/initiate`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  userId: auth.currentUser?.uid,
                  location: (currentLocation as any)?.coords || null,
                }),
              });
              const data = await res.json();

              if (data.success && data.pendingId) {
                await AsyncStorage.setItem(
                  STORAGE_KEYS.ACTIVE_PENDING_ID,
                  data.pendingId,
                );
              }
            } catch (err) {
              console.log("Error initiating accident on backend:", err);
            } finally {
              router.replace("/AccidentReport");
              setTimeout(() => {
                isNavigating.current = false;
              }, 10000);
            }
          })();
        }
      });
    }

    // --- VOLUME STABILIZER ---
    const volumeCheckInterval = setInterval(async () => {
      try {
        const current = await VolumeManager.getVolume();
        if (current.volume > 0.95) {
          await VolumeManager.setVolume(0.9, { type: "music", showUI: false });
        } else if (current.volume < 0.05) {
          await VolumeManager.setVolume(0.1, { type: "music", showUI: false });
        }
      } catch (e) {
        console.log("Volume Monitor Error:", e);
      }
    }, 1500);

    // --- THEFT SOS LISTENER ---
    let volSubscription: { remove: () => void } | null = null;
    volSubscription = VolumeManager.addVolumeListener((result) => {
      const now = Date.now();
      const alertScreens = ["/TheftAlert", "/AccidentReport", "/DisasterAlert"];
      if (isNavigating.current || alertScreens.includes(pathname)) return;

      if (result.volume >= 0.97) {
        VolumeManager.setVolume(0.85, { type: "music", showUI: false });
      } else if (result.volume <= 0.03) {
        VolumeManager.setVolume(0.15, { type: "music", showUI: false });
      }

      if (!volumeEnabled) return;

      if (now - lastPress.current < 2000) {
        pressCount.current += 1;
      } else {
        pressCount.current = 1;
      }
      lastPress.current = now;

      if (pressCount.current >= 4) {
        pressCount.current = 0;
        isNavigating.current = true;
        Vibration.vibrate([100, 200, 100, 200]);

        // Push Theft Alert Flag directly to Firebase RTDB for Admin Live Radar
        const userId = auth.currentUser?.uid;
        if (userId) {
          const userLocRef = ref(realTimeDb, `liveLocations/${userId}`);
          update(userLocRef, {
            theftSOSTriggered: true,
            status: "ACTIVE_THEFT_EMERGENCY",
            type: "Theft / Snatching Alert",
            lastUpdated: Date.now(),
          }).catch((err) => console.log("RTDB Theft Update Error:", err));
        }

        router.replace("/TheftAlert");
        setTimeout(() => {
          isNavigating.current = false;
        }, 10000);
      }
    });

    return () => {
      clearInterval(volumeCheckInterval);
      if (shakeSubscription) shakeSubscription.remove();
      if (volSubscription) volSubscription.remove();
    };
  }, [pathname, auth.currentUser, shakeEnabled, volumeEnabled]);

  return <>{children}</>;
}

export default function RootLayout() {
  useKeepAwake();

  return (
    <AppLogicWrapper>
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="index" />
        <Stack.Screen name="signup" />
        <Stack.Screen name="personal-info" />
        <Stack.Screen name="home" />
        <Stack.Screen name="TheftAlert" />
        <Stack.Screen name="AccidentReport" />
        <Stack.Screen name="DisasterAlert" />
        <Stack.Screen name="map" />
        <Stack.Screen name="TrustedContacts" />
        <Stack.Screen name="Profile" />
        <Stack.Screen name="Gesturesettings" />
        <Stack.Screen name="UpdateSecurity" />
        <Stack.Screen name="edit-profile" />
        <Stack.Screen name="NotificationScreen" />
      </Stack>
    </AppLogicWrapper>
  );
}
