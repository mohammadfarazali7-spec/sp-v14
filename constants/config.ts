// constants/config.ts

export const BACKEND_URL =
  process.env.EXPO_PUBLIC_BACKEND_URL || "http://192.168.100.211:3000";

export const STORAGE_KEYS = {
  CURRENT_USER_ID: "safepulse_current_user_id",
  SHAKE_ENABLED: "gesture_shake_enabled",
  VOLUME_ENABLED: "gesture_volume_enabled",
  EMERGENCY_START_TIME: "emergency_start_time",
  ACTIVE_PENDING_ID: "active_pending_id",
  CACHED_FEED: "@safepulse_cached_feed",
  OFFLINE_QUEUE: "@safepulse_offline_queue",
};
