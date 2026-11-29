import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { create } from "zustand";

import {
  acknowledgeNotification,
  adminCreateNotification,
  adminDeleteNotification,
  adminFetchNotifications,
  adminToggleNotificationHighlight,
  CampusNotificationItem,
  clearAllNotifications,
  clearNotification,
  CreateNotificationPayload,
  dismissNotificationPopup,
  fetchCampusNotifications,
} from "./data/notificationsApi";

// Toast rules: at most 3 on screen (rest wait in a queue); only fresh notifications toast on (re)load.
export const MAX_VISIBLE_TOASTS = 3;
const FRESH_TOAST_WINDOW_MS = 10 * 60 * 1000;

const unreadOf = (list: CampusNotificationItem[]) => list.filter((n) => !n.is_read).length;

const DISMISSED_POPUPS_KEY = "lgu_dismissed_notification_popups_v1";

function getBrowserStorage() {
  if (typeof window === "undefined") return null;
  return window.localStorage;
}

async function readDismissedPopupIds(): Promise<string[]> {
  try {
    if (Platform.OS === "web") {
      const storage = getBrowserStorage();
      const raw = storage?.getItem(DISMISSED_POPUPS_KEY);
      if (raw) return JSON.parse(raw);
    } else {
      const raw = await SecureStore.getItemAsync(DISMISSED_POPUPS_KEY);
      if (raw) return JSON.parse(raw);
    }
  } catch {}
  return [];
}

async function writeDismissedPopupIds(ids: string[]) {
  try {
    const serialized = JSON.stringify(ids);
    if (Platform.OS === "web") {
      getBrowserStorage()?.setItem(DISMISSED_POPUPS_KEY, serialized);
    } else {
      await SecureStore.setItemAsync(DISMISSED_POPUPS_KEY, serialized);
    }
  } catch {}
}

interface CampusNotificationState {
  // The bell panel: one list, shared with the toasts (a toast is just a transient view of a list item).
  notifications: CampusNotificationItem[];
  unseenCount: number;
  toasts: CampusNotificationItem[];
  toastQueue: CampusNotificationItem[];
  dismissedPopupIds: string[];
  isLoading: boolean;
  isCenterOpen: boolean;
  socketConnected: boolean;

  fetchNotifications: () => Promise<void>;
  receiveNotification: (item: CampusNotificationItem) => void;
  applyRemoteState: (action: string, ids: string[]) => void;
  setSocketConnected: (connected: boolean) => void;
  dismissToast: (notificationId: string) => Promise<void>;
  clearOne: (notificationId: string) => Promise<void>;
  clearAll: () => Promise<void>;
  acknowledge: (notificationId: string) => Promise<void>;
  openCenter: () => void;
  closeCenter: () => void;

  // Admin Actions
  adminBroadcasts: CampusNotificationItem[];
  fetchAdminBroadcasts: () => Promise<void>;
  createBroadcast: (payload: CreateNotificationPayload) => Promise<void>;
  deleteBroadcast: (id: string) => Promise<void>;
  toggleBroadcastHighlight: (id: string, isHighlight: boolean) => Promise<void>;
}

export const useCampusNotificationStore = create<CampusNotificationState>((set, get) => {
  /** Adds a toast if there is room, otherwise queues it. Each notification toasts at most once per session. */
  const enqueueToast = (item: CampusNotificationItem) => {
    const { toasts, toastQueue, dismissedPopupIds } = get();
    const isDup = (t: CampusNotificationItem) => t.id === item.id || (t.title === item.title && t.message === item.message);
    if (dismissedPopupIds.includes(item.id) || toasts.some(isDup) || toastQueue.some(isDup)) return;
    if (toasts.length < MAX_VISIBLE_TOASTS) set({ toasts: [...toasts, item] });
    else set({ toastQueue: [...toastQueue, item] });
  };

  const removeToast = (id: string) => {
    const { toasts, toastQueue } = get();
    const nextToasts = toasts.filter((t) => t.id !== id);
    const nextQueue = toastQueue.filter((t) => t.id !== id);
    while (nextToasts.length < MAX_VISIBLE_TOASTS && nextQueue.length > 0) nextToasts.push(nextQueue.shift()!);
    set({ toasts: nextToasts, toastQueue: nextQueue });
  };

  const rememberToasted = (ids: string[]) => {
    const merged = Array.from(new Set([...get().dismissedPopupIds, ...ids]));
    set({ dismissedPopupIds: merged });
    void writeDismissedPopupIds(merged);
  };

  return {
  notifications: [],
  unseenCount: 0,
  toasts: [],
  toastQueue: [],
  dismissedPopupIds: [],
  isLoading: false,
  isCenterOpen: false,
  socketConnected: false,

  adminBroadcasts: [],

  fetchNotifications: async () => {
    try {
      set({ isLoading: true });
      const localDismissed = await readDismissedPopupIds();
      const res = await fetchCampusNotifications();

      const dismissed = Array.from(
        new Set([...localDismissed, ...get().dismissedPopupIds, ...res.notifications.filter((n) => n.is_popup_dismissed).map((n) => n.id)])
      );
      set({ notifications: res.notifications, unseenCount: unreadOf(res.notifications), dismissedPopupIds: dismissed, isLoading: false });

      // Toast what the user has not been shown yet: fresh items, and critical notices whatever their age.
      const now = Date.now();
      res.notifications
        .filter((n) => !n.is_read && !dismissed.includes(n.id))
        .filter((n) => n.requires_ack || now - new Date(n.created_at).getTime() < FRESH_TOAST_WINDOW_MS)
        .reverse()
        .forEach(enqueueToast);
      // Drop toasts whose notification no longer exists (cleared on another device).
      const live = new Set(res.notifications.map((n) => n.id));
      const { toasts, toastQueue } = get();
      [...toasts, ...toastQueue].filter((t) => !live.has(t.id)).forEach((t) => removeToast(t.id));
    } catch {
      set({ isLoading: false });
    }
  },

  // Live arrival over the socket: the same record goes into the panel and becomes a toast.
  receiveNotification: (item) => {
    const list = get().notifications;
    if (!list.some((n) => n.id === item.id)) {
      const next = [item, ...list];
      set({ notifications: next, unseenCount: unreadOf(next) });
    }
    enqueueToast(item);
  },

  // State changes made on another device (or by another tab) arrive here.
  applyRemoteState: (action, ids) => {
    const list = get().notifications;
    if (action === "read") {
      const next = list.map((n) => (ids.includes(n.id) ? { ...n, is_read: true } : n));
      set({ notifications: next, unseenCount: unreadOf(next) });
    } else if (action === "all_read") {
      const next = list.map((n) => ({ ...n, is_read: true }));
      set({ notifications: next, unseenCount: 0 });
    } else if (action === "cleared" || action === "all_cleared") {
      const next = list.filter((n) => !ids.includes(n.id));
      set({ notifications: next, unseenCount: unreadOf(next) });
      ids.forEach(removeToast);
    }
  },

  setSocketConnected: (connected) => set({ socketConnected: connected }),

  // Closing a toast hides the toast only; the bell item stays (same record, separate state).
  dismissToast: async (notificationId: string) => {
    removeToast(notificationId);
    rememberToasted([notificationId]);
    try {
      await dismissNotificationPopup(notificationId);
    } catch {
      // Local dismissed list already prevents a repeat toast; the server flag is retried on the next dismissal.
    }
  },

  // Click on a panel item / toast: mark read and remove it from the active list immediately.
  clearOne: async (notificationId: string) => {
    const before = get().notifications;
    const item = before.find((n) => n.id === notificationId);
    if (!item || item.requires_ack) return;
    const next = before.filter((n) => n.id !== notificationId);
    set({ notifications: next, unseenCount: unreadOf(next) });
    removeToast(notificationId);
    rememberToasted([notificationId]);
    try {
      await clearNotification(notificationId);
    } catch {
      set({ notifications: before, unseenCount: unreadOf(before) }); // roll back, then resync with the server
      void get().fetchNotifications();
    }
  },

  clearAll: async () => {
    const before = get().notifications;
    const keep = before.filter((n) => n.requires_ack); // critical notices survive Clear all
    const removed = before.filter((n) => !n.requires_ack).map((n) => n.id);
    set({ notifications: keep, unseenCount: unreadOf(keep) });
    removed.forEach(removeToast);
    rememberToasted(removed);
    try {
      await clearAllNotifications();
    } catch {
      set({ notifications: before, unseenCount: unreadOf(before) });
      void get().fetchNotifications();
    }
  },

  acknowledge: async (notificationId: string) => {
    const before = get().notifications;
    const target = before.find((n) => n.id === notificationId);
    const matchingIds = target
      ? before.filter((n) => n.id === notificationId || (n.requires_ack && n.title === target.title && n.message === target.message)).map((n) => n.id)
      : [notificationId];
    const next = before.filter((n) => !matchingIds.includes(n.id));
    set({ notifications: next, unseenCount: unreadOf(next) });
    matchingIds.forEach((id) => removeToast(id));
    rememberToasted(matchingIds);
    try {
      await Promise.all(matchingIds.map((id) => acknowledgeNotification(id)));
    } catch {
      set({ notifications: before, unseenCount: unreadOf(before) });
      void get().fetchNotifications();
    }
  },

  openCenter: () => set({ isCenterOpen: true }),
  closeCenter: () => set({ isCenterOpen: false }),

  fetchAdminBroadcasts: async () => {
    try {
      const data = await adminFetchNotifications();
      set({ adminBroadcasts: data });
    } catch {}
  },

  createBroadcast: async (payload: CreateNotificationPayload) => {
    const created = await adminCreateNotification(payload);
    set((state) => ({
      adminBroadcasts: [created, ...state.adminBroadcasts],
    }));
    // Re-fetch notifications for current user
    void get().fetchNotifications();
  },

  deleteBroadcast: async (id: string) => {
    await adminDeleteNotification(id);
    set((state) => ({
      adminBroadcasts: state.adminBroadcasts.filter((item) => item.id !== id),
    }));
    void get().fetchNotifications();
  },

  toggleBroadcastHighlight: async (id: string, isHighlight: boolean) => {
    const updated = await adminToggleNotificationHighlight(id, isHighlight);
    set((state) => ({
      adminBroadcasts: state.adminBroadcasts.map((item) => (item.id === id ? { ...item, is_highlight: updated.is_highlight } : item)),
    }));
  },
  };
});
