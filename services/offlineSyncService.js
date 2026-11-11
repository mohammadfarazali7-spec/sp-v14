import AsyncStorage from "@react-native-async-storage/async-storage";
import { BACKEND_URL, STORAGE_KEYS } from "../constants/config";

const OFFLINE_QUEUE_KEY = STORAGE_KEYS.OFFLINE_QUEUE;

/**
 * 1. Offline Action Queue Mein Save Karo
 */
export const enqueueOfflineAction = async (actionPayload) => {
  try {
    const existingQueue = await AsyncStorage.getItem(OFFLINE_QUEUE_KEY);
    const queue = existingQueue ? JSON.parse(existingQueue) : [];

    queue.push({
      ...actionPayload,
      localId: Date.now().toString(),
      queuedAt: new Date().toISOString(),
    });

    await AsyncStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(queue));
    console.log("📦 SafePulse: Action saved to offline queue!");
  } catch (error) {
    console.error("Error saving offline action:", error);
  }
};

/**
 * 2. Queue Read Karo
 */
export const getOfflineQueue = async () => {
  try {
    const queue = await AsyncStorage.getItem(OFFLINE_QUEUE_KEY);
    return queue ? JSON.parse(queue) : [];
  } catch (error) {
    return [];
  }
};

/**
 * 3. Internet Wapas Aane Par Auto-Sync (Flush)
 */
export const flushOfflineQueue = async () => {
  try {
    const queue = await getOfflineQueue();
    if (queue.length === 0) return;

    console.log(
      `🚀 SafePulse: Flushing ${queue.length} pending offline actions...`,
    );

    const remainingQueue = [];

    for (const item of queue) {
      try {
        const response = await fetch(`${BACKEND_URL}${item.endpoint}`, {
          method: item.method || "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(item.payload),
        });

        const data = await response.json();
        if (data.success) {
          console.log(`✅ Synced queued action: ${item.type}`);
        } else {
          remainingQueue.push(item);
        }
      } catch (err) {
        console.error(
          "Sync retry failed for item, keeping in queue:",
          err.message,
        );
        remainingQueue.push(item);
      }
    }

    if (remainingQueue.length > 0) {
      await AsyncStorage.setItem(
        OFFLINE_QUEUE_KEY,
        JSON.stringify(remainingQueue),
      );
    } else {
      await AsyncStorage.removeItem(OFFLINE_QUEUE_KEY);
      console.log("🧹 Offline Queue Cleared!");
    }
  } catch (error) {
    console.error("Error flushing offline queue:", error);
  }
};
