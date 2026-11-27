import * as SecureStore from "expo-secure-store";
import { useEffect, useState } from "react";
import { Platform } from "react-native";

const storage =
  Platform.OS === "web"
    ? {
        getItemAsync: async (key: string) => localStorage.getItem(key),
        setItemAsync: async (key: string, value: string) => localStorage.setItem(key, value),
      }
    : SecureStore;

// SecureStore keys may only contain letters, digits, ".", "-" and "_".
const storageKey = (key: string) => `seen_notice_${key.replace(/[^A-Za-z0-9._-]/g, "_")}`;

/**
 * True for `durationMs` the first time `key` is seen on this device, then false forever (until the key changes,
 * e.g. a new approval timestamp). A null key means "nothing to announce".
 */
export function useOneTimeNotice(key: string | null, durationMs = 5000): boolean {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!key) {
      setVisible(false);
      return;
    }
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    (async () => {
      try {
        if (await storage.getItemAsync(storageKey(key))) return; // already announced
        await storage.setItemAsync(storageKey(key), "1");
      } catch {
        // Storage unavailable: still show it once for this screen visit.
      }
      if (!alive) return;
      setVisible(true);
      timer = setTimeout(() => alive && setVisible(false), durationMs);
    })();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [key, durationMs]);

  return visible;
}
