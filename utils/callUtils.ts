// utils/callUtils.ts
import { Alert, Linking } from "react-native";

/**
 * Initiates an emergency call by opening the native phone dialer with pre-filled number
 */
export const initiateEmergencyCall = async (phoneNumber: string) => {
  const url = `tel:${phoneNumber}`;

  try {
    const supported = await Linking.canOpenURL(url);

    if (supported) {
      await Linking.openURL(url);
    } else {
      Alert.alert("Error", "Your device does not support phone calls.");
    }
  } catch (error) {
    console.error("Dialer error:", error);
    Alert.alert("Error", "Unable to open dialer.");
  }
};

