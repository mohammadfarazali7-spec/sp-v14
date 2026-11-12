import { Ionicons } from "@expo/vector-icons";
import * as Location from "expo-location";
import { useRouter } from "expo-router";
import { collection, onSnapshot, query } from "firebase/firestore";
import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";
import { db } from "../firebaseConfig";

// --- CATEGORY COLOR CONFIGURATIONS ---
const CATEGORIES: any = {
  All: { color: "#2563EB", bg: "rgba(37, 99, 235, 0.2)" },
  Theft: { color: "#FB8C00", bg: "rgba(251, 140, 0, 0.3)" }, // Orange
  Accident: { color: "#EF4444", bg: "rgba(239, 68, 68, 0.4)" }, // Red
  Fire: { color: "#7C3AED", bg: "rgba(124, 58, 237, 0.3)" }, // Purple
};

function IncidentMap() {
  const webViewRef = useRef<WebView>(null);
  const router = useRouter();

  const [location, setLocation] = useState<{
    latitude: number;
    longitude: number;
  } | null>(null);
  const [incidents, setIncidents] = useState<any[]>([]);
  const [activeFilter, setActiveFilter] = useState<string>("All");
  const [loading, setLoading] = useState<boolean>(true);

  // 1. LOCATION LISTENER & WATCH WITH DYNAMIC MAP AUTO-PAN
  useEffect(() => {
    let locationSubscription: Location.LocationSubscription;

    (async () => {
      try {
        let { status } = await Location.requestForegroundPermissionsAsync();
        if (status !== "granted") {
          setLoading(false);
          return;
        }

        let initialPos = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        });

        const userCoords = {
          latitude: initialPos.coords.latitude,
          longitude: initialPos.coords.longitude,
        };

        setLocation(userCoords);
        setLoading(false);

        locationSubscription = await Location.watchPositionAsync(
          {
            accuracy: Location.Accuracy.High,
            timeInterval: 4000,
            distanceInterval: 5,
          },
          (currentPos) => {
            const updatedCoords = {
              latitude: currentPos.coords.latitude,
              longitude: currentPos.coords.longitude,
            };
            setLocation(updatedCoords);

            // Dynamically pan OpenStreetMap as the user moves
            if (webViewRef.current) {
              const script = `
                if (typeof updateUserLocation === 'function') {
                  updateUserLocation(${updatedCoords.latitude}, ${updatedCoords.longitude});
                }
                true;
              `;
              webViewRef.current.injectJavaScript(script);
            }
          },
        );
      } catch (err) {
        setLoading(false);
      }
    })();

    // 2. FIRESTORE INCIDENTS REALTIME SNAPSHOT (Last 24 Hours Only)
    const parseIncidentTimestamp = (ts: any): number => {
      if (!ts) return 0;
      if (typeof ts.toMillis === "function") return ts.toMillis();
      if (typeof ts.toDate === "function") return ts.toDate().getTime();
      if (typeof ts === "number") return ts;
      if (typeof ts === "string") {
        const parsed = new Date(ts).getTime();
        return isNaN(parsed) ? 0 : parsed;
      }
      if (ts.seconds) return ts.seconds * 1000;
      return 0;
    };

    const q = query(collection(db, "incidents"));

    const unsubscribeSnapshot = onSnapshot(
      q,
      (snapshot) => {
        const twentyFourHoursAgoMs = Date.now() - 24 * 60 * 60 * 1000;

        const data = snapshot.docs
          .map((doc) => {
            const docData = doc.data();
            const lat = Number(
              docData.latitude ??
                docData.location?.lat ??
                docData.location?.latitude ??
                0,
            );
            const lng = Number(
              docData.longitude ??
                docData.location?.long ??
                docData.location?.lng ??
                docData.location?.longitude ??
                0,
            );
            const timestampMs = parseIncidentTimestamp(
              docData.timestamp || docData.createdAt,
            );

            return {
              id: doc.id,
              ...docData,
              latitude: lat,
              longitude: lng,
              timestampMs,
            };
          })
          .filter((item) => {
            return (
              item.latitude !== 0 &&
              item.longitude !== 0 &&
              item.timestampMs >= twentyFourHoursAgoMs
            );
          });

        data.sort((a, b) => b.timestampMs - a.timestampMs);
        setIncidents(data);
      },
      (err) => {
        console.log("Map incidents snapshot error:", err);
      },
    );

    return () => {
      if (unsubscribeSnapshot) unsubscribeSnapshot();
      if (locationSubscription) locationSubscription.remove();
    };
  }, []);

  const filteredData = incidents.filter(
    (i) =>
      activeFilter === "All" ||
      i.type?.toLowerCase().includes(activeFilter.toLowerCase()),
  );

  const goToMyLocation = () => {
    if (location && webViewRef.current) {
      const script = `if (window.map) { window.map.setView([${location.latitude}, ${location.longitude}], 15); } true;`;
      webViewRef.current.injectJavaScript(script);
    }
  };

  // 3. GENERATE OPENSTREETMAP LEAFLET HTML TEMPLATE WITH HAZARD MARKERS & LIVE USER PIN
  const generateLeafletHtml = () => {
    const centerLat = location ? location.latitude : 24.8607;
    const centerLng = location ? location.longitude : 67.0011;

    const markersJson = JSON.stringify(
      filteredData.map((inc) => {
        const type = (inc.type || "").toLowerCase();
        let color = CATEGORIES.All.color;
        let bg = CATEGORIES.All.bg;
        let radius = 200;

        if (type.includes("theft")) {
          color = CATEGORIES.Theft.color;
          bg = CATEGORIES.Theft.bg;
          radius = 350;
        } else if (type.includes("accident")) {
          color = CATEGORIES.Accident.color;
          bg = CATEGORIES.Accident.bg;
          radius = 200;
        } else if (type.includes("fire")) {
          color = CATEGORIES.Fire.color;
          bg = CATEGORIES.Fire.bg;
          radius = 250;
        }

        return {
          id: inc.id,
          lat: inc.latitude,
          lng: inc.longitude,
          title: inc.type || "Hazard Alert",
          description: inc.description || "Incident reported in last 24h",
          color,
          bg,
          radius,
        };
      }),
    );

    return `
      <!DOCTYPE html>
      <html>
        <head>
          <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
          <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
          <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
          <style>
            html, body, #map { height: 100%; margin: 0; padding: 0; background-color: #f8fafc; }
            .pulsing-marker {
              width: 18px;
              height: 18px;
              border-radius: 50%;
              border: 2px solid #ffffff;
              box-shadow: 0 0 10px rgba(0,0,0,0.3);
              animation: pulse 1.5s infinite;
            }
            @keyframes pulse {
              0% { transform: scale(0.95); box-shadow: 0 0 0 0 rgba(239, 68, 68, 0.7); }
              70% { transform: scale(1.3); box-shadow: 0 0 0 10px rgba(239, 68, 68, 0); }
              100% { transform: scale(0.95); box-shadow: 0 0 0 0 rgba(239, 68, 68, 0); }
            }
          </style>
        </head>
        <body>
          <div id="map"></div>
          <script>
            var map = L.map('map', { zoomControl: false }).setView([${centerLat}, ${centerLng}], 15);
            window.map = map;

            L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
              attribution: '&copy; OpenStreetMap'
            }).addTo(map);

            var userMarker = null;
            var userCircle = null;

            // Live function to auto-update and auto-pan user pin on move
            window.updateUserLocation = function(lat, lng) {
              if (userMarker) {
                userMarker.setLatLng([lat, lng]);
                userCircle.setLatLng([lat, lng]);
              } else {
                userCircle = L.circle([lat, lng], { radius: 100, color: '#2563EB', fillColor: 'rgba(37, 99, 235, 0.2)', fillOpacity: 0.5 }).addTo(map);
                userMarker = L.marker([lat, lng]).addTo(map).bindPopup("<b>My Current Location</b>");
              }
              map.panTo([lat, lng]);
            };

            ${
              location
                ? `updateUserLocation(${location.latitude}, ${location.longitude});`
                : ""
            }

            // Hazard Markers Stream
            var incidentsList = ${markersJson};
            incidentsList.forEach(function(item) {
              L.circle([item.lat, item.lng], {
                color: item.color,
                fillColor: item.bg,
                fillOpacity: 0.5,
                radius: item.radius
              }).addTo(map);

              var customIcon = L.divIcon({
                className: 'custom-pin',
                html: '<div class="pulsing-marker" style="background-color: ' + item.color + ';"></div>',
                iconSize: [18, 18],
                iconAnchor: [9, 9]
              });

              L.marker([item.lat, item.lng], { icon: customIcon }).addTo(map)
                .bindPopup("<b>" + item.title + "</b><br/>" + item.description);
            });
          </script>
        </body>
      </html>
    `;
  };

  if (loading) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color="#2563EB" />
        <Text style={styles.loadingText}>
          SafePulse: Scanning for hazards...
        </Text>
      </View>
    );
  }

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.container} edges={["top"]}>
        {/* Header Bar */}
        <View style={styles.header}>
          <TouchableOpacity
            style={styles.backButton}
            onPress={() => router.back()}
          >
            <Ionicons name="arrow-back" size={24} color="#111827" />
          </TouchableOpacity>
          <View>
            <Text style={styles.headerTitle}>Hazard Mapping</Text>
            <Text style={styles.headerSub}>
              Emergency response active (Last 24h)
            </Text>
          </View>
        </View>

        {/* Category Filters Bar */}
        <View style={{ height: 60 }}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.filterContainer}
          >
            {Object.keys(CATEGORIES).map((item) => (
              <TouchableOpacity
                key={item}
                onPress={() => setActiveFilter(item)}
                style={[
                  styles.filterBtn,
                  activeFilter === item && {
                    backgroundColor: CATEGORIES[item].color,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.filterText,
                    activeFilter === item && { color: "white" },
                  ]}
                >
                  {item}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>

        {/* OpenStreetMap WebView Container */}
        <View style={styles.mapContainer}>
          <WebView
            ref={webViewRef}
            originWhitelist={["*"]}
            source={{ html: generateLeafletHtml() }}
            style={styles.map}
          />

          <TouchableOpacity
            style={styles.myLocationFab}
            onPress={goToMyLocation}
          >
            <Ionicons name="locate" size={26} color="#2563EB" />
          </TouchableOpacity>
        </View>

        {/* Bottom Navigation */}
        <View style={styles.bottomNav}>
          <TouchableOpacity
            style={styles.navItem}
            onPress={() => router.replace("/home")}
          >
            <Ionicons name="home-outline" size={24} color="#6B7280" />
            <Text style={styles.navText}>Home</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.navItem}>
            <Ionicons name="map" size={24} color="#2563EB" />
            <Text style={[styles.navText, { color: "#2563EB" }]}>Map</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.navItem}
            onPress={() => router.push("/TrustedContacts")}
          >
            <Ionicons name="people-outline" size={24} color="#6B7280" />
            <Text style={styles.navText}>Contacts</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.navItem}
            onPress={() => router.push("/Profile")}
          >
            <Ionicons name="person-outline" size={24} color="#6B7280" />
            <Text style={styles.navText}>Profile</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#fff" },
  loadingContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "#F9FAFB",
  },
  loadingText: { marginTop: 15, fontWeight: "700", color: "#1F2937" },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 20,
    paddingVertical: 12,
    backgroundColor: "white",
    elevation: 4,
  },
  backButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "#f3f4f6",
    justifyContent: "center",
    alignItems: "center",
    marginRight: 15,
  },
  headerTitle: { fontSize: 22, fontWeight: "900", color: "#EF4444" },
  headerSub: { fontSize: 12, color: "#6B7280" },
  filterContainer: {
    paddingHorizontal: 20,
    alignItems: "center",
    paddingBottom: 10,
  },
  filterBtn: {
    paddingHorizontal: 18,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: "#F3F4F6",
    marginRight: 10,
  },
  filterText: { fontWeight: "700", color: "#4B5563", fontSize: 13 },
  mapContainer: { flex: 1 },
  map: { width: "100%", height: "100%" },
  myLocationFab: {
    position: "absolute",
    bottom: 20,
    right: 20,
    backgroundColor: "white",
    width: 56,
    height: 56,
    borderRadius: 28,
    justifyContent: "center",
    alignItems: "center",
    elevation: 8,
  },
  bottomNav: {
    flexDirection: "row",
    height: Platform.OS === "ios" ? 90 : 70,
    backgroundColor: "white",
    borderTopWidth: 1,
    borderTopColor: "#F3F4F6",
    justifyContent: "space-around",
    alignItems: "center",
    paddingBottom: Platform.OS === "ios" ? 20 : 0,
  },
  navItem: { flex: 1, alignItems: "center", justifyContent: "center" },
  navText: { fontSize: 10, marginTop: 4, color: "#6B7280", fontWeight: "700" },
});

// Explicit Default Export for Expo Router
export default IncidentMap;
