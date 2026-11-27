import { useEffect } from "react";
import { Platform } from "react-native";

import { useSessionStore } from "../../core/auth/session";
import { API_BASE_URL } from "../../core/network/apiClient";
import { useCampusNotificationStore } from "./useCampusNotificationStore";

/**
 * WebSocket origin. The dev Metro proxy only forwards HTTP (/api, /media), so in development the socket goes straight
 * to Django on :8000. EXPO_PUBLIC_WS_URL overrides everything (e.g. wss://api.example.com in production).
 */
function socketBase(): string {
  const override = process.env.EXPO_PUBLIC_WS_URL;
  if (override) return override.replace(/\/$/, "");
  if (API_BASE_URL.startsWith("http")) {
    const url = new URL(API_BASE_URL);
    const scheme = url.protocol === "https:" ? "wss" : "ws";
    const port = __DEV__ && url.port === "8081" ? "8000" : url.port;
    return `${scheme}://${url.hostname}${port ? `:${port}` : ""}`;
  }
  if (Platform.OS === "web" && typeof window !== "undefined") {
    const scheme = window.location.protocol === "https:" ? "wss" : "ws";
    const port = __DEV__ ? ":8000" : window.location.port ? `:${window.location.port}` : "";
    return `${scheme}://${window.location.hostname}${port}`;
  }
  return "";
}

/**
 * One live connection per signed-in app. New notifications and read/clear changes arrive instantly; if the socket is
 * down the existing polling in the app layout keeps working, and every (re)connect does a full catch-up fetch.
 */
export function useNotificationSocket() {
  const accessToken = useSessionStore((state) => state.accessToken);

  useEffect(() => {
    if (!accessToken) return;
    const base = socketBase();
    if (!base) return;

    const store = useCampusNotificationStore.getState();
    let active = true;
    let socket: WebSocket | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;

    const connect = () => {
      if (!active) return;
      try {
        socket = new WebSocket(`${base}/ws/notifications/?token=${encodeURIComponent(accessToken)}`);
      } catch {
        schedule();
        return;
      }
      socket.onopen = () => {
        attempt = 0;
        store.setSocketConnected(true);
        void store.fetchNotifications(); // catch up on anything missed while disconnected
      };
      socket.onmessage = (event) => {
        try {
          const payload = JSON.parse(String(event.data));
          if (payload.type === "notification" && payload.notification) store.receiveNotification(payload.notification);
          else if (payload.type === "state") store.applyRemoteState(payload.action, payload.ids ?? []);
        } catch {
          // Ignore malformed frames.
        }
      };
      socket.onerror = () => socket?.close();
      socket.onclose = () => {
        store.setSocketConnected(false);
        schedule();
      };
    };

    const schedule = () => {
      if (!active) return;
      attempt += 1;
      timer = setTimeout(connect, Math.min(30000, 1000 * 2 ** Math.min(attempt, 5)));
    };

    connect();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
      socket?.close();
      store.setSocketConnected(false);
    };
  }, [accessToken]);
}
