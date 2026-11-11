import { Audio } from "expo-av";
import { Camera } from "expo-camera";

let recordingInstance = null;

/**
 * 📸 1. Camera Snapshot Capture Helper (ROBUST FIX)
 */
export const captureTheftSnapshot = async (cameraRef) => {
  try {
    // 1. Permission Check
    const { status } = await Camera.requestCameraPermissionsAsync();
    if (status !== "granted") {
      console.log("⚠️ SafePulse: Camera permission denied");
      return null;
    }

    if (cameraRef && cameraRef.current) {
      // 2. Hardware surface initialize hone ka 1.2 sec safe delay
      await new Promise((resolve) => setTimeout(resolve, 1200));

      const photo = await cameraRef.current.takePictureAsync({
        quality: 0.5,
        base64: false,
        skipProcessing: true,
      });

      console.log(
        "📸 SafePulse: Theft Snapshot Captured Successfully!",
        photo.uri,
      );
      return photo.uri;
    } else {
      console.log("⚠️ SafePulse: Camera reference is not ready yet");
    }
  } catch (error) {
    console.error(
      "❌ SafePulse: Camera Capture Error:",
      error.message || error,
    );
  }
  return null;
};

/**
 * 🎙️ 2. Voice-Activated Audio Recording (VAD - Voice Activity Detection)
 */
export const startVoiceActivatedRecording = async (onAudioRecorded) => {
  try {
    const { status } = await Audio.requestPermissionsAsync();
    if (status !== "granted") {
      console.log("⚠️ SafePulse: Microphone permission denied");
      return;
    }

    await Audio.setAudioModeAsync({
      allowsRecordingIOS: true,
      playsInSilentModeIOS: true,
    });

    const recording = new Audio.Recording();

    await recording.prepareToRecordAsync({
      ...Audio.RecordingOptionsPresets.HIGH_QUALITY,
      isMeteringEnabled: true,
    });

    let hasTriggeredVoice = false;

    recording.setOnRecordingStatusUpdate((status) => {
      if (
        status.isRecording &&
        status.metering !== undefined &&
        !hasTriggeredVoice
      ) {
        if (status.metering > -35) {
          hasTriggeredVoice = true;
          console.log(
            "🗣️ SafePulse: Speech/Voice Detected! Recording 15-second audio clip...",
          );

          setTimeout(async () => {
            try {
              await recording.stopAndUnloadAsync();
              const uri = recording.getURI();
              recordingInstance = null;
              console.log("🎙️ SafePulse: Voice Clip Ready at:", uri);

              if (uri && onAudioRecorded) {
                onAudioRecorded(uri);
              }
            } catch (stopErr) {
              console.error("Error stopping recording after timer:", stopErr);
            }
          }, 15000);
        }
      }
    });

    await recording.startAsync();
    recordingInstance = recording;
    console.log("👂 SafePulse: Listening for voice/speech activity...");
  } catch (err) {
    console.error("❌ SafePulse: Recording Init Error:", err);
  }
};

/**
 * 🛑 3. Stop Active Recording
 */
export const stopActiveRecording = async () => {
  try {
    if (recordingInstance) {
      await recordingInstance.stopAndUnloadAsync();
      recordingInstance = null;
      console.log("🛑 SafePulse: Voice recorder stopped");
    }
  } catch (err) {
    console.error("Error stopping recorder:", err);
  }
};
