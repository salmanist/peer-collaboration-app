import { Platform } from "react-native";
import { apiClient } from "../../../core/network/apiClient";

export interface CampusNotificationItem {
  id: string;
  title: string;
  message: string;
  category: "general" | "enrollment" | "results" | "sessions" | "events" | "urgent" | "rides";
  priority: "normal" | "high" | "urgent";
  action_url?: string | null;
  image?: string | null;
  created_by?: string | null;
  created_by_name: string;
  created_at: string;
  is_active: boolean;
  is_popup_dismissed: boolean;
  is_read: boolean;
  // Critical notices stay until the user acknowledges them (no dismiss, not removed by Clear all).
  requires_ack?: boolean;
  // True for campus-wide broadcasts from the admins (not a private alert for this student).
  // True for campus-wide broadcasts from the admins (not a private alert for this student).
  is_broadcast?: boolean;
  is_highlight?: boolean;
}

export interface NotificationListResponse {
  notifications: CampusNotificationItem[];
  unseen_count: number;
  has_unseen_popup: boolean;
  latest_popup_notification: CampusNotificationItem | null;
}

export interface CreateNotificationPayload {
  title: string;
  message: string;
  category?: "general" | "enrollment" | "results" | "sessions" | "events" | "urgent";
  priority?: "normal" | "high" | "urgent";
  action_url?: string;
  image?: { uri: string; name?: string; type?: string } | null;
  is_highlight?: boolean;
}

export async function fetchCampusNotifications(): Promise<NotificationListResponse> {
  const res = await apiClient.get<NotificationListResponse>("/notifications/");
  return res.data;
}

export async function dismissNotificationPopup(notificationId: string): Promise<void> {
  await apiClient.post(`/notifications/${notificationId}/dismiss-popup/`);
}

export async function clearNotification(notificationId: string): Promise<void> {
  await apiClient.post(`/notifications/${notificationId}/clear/`);
}

export async function acknowledgeNotification(notificationId: string): Promise<void> {
  await apiClient.post(`/notifications/${notificationId}/acknowledge/`);
}

export async function clearAllNotifications(): Promise<void> {
  await apiClient.post("/notifications/clear-all/");
}

export async function markNotificationRead(notificationId: string): Promise<void> {
  await apiClient.post(`/notifications/${notificationId}/mark-read/`);
}

export async function markAllNotificationsRead(): Promise<void> {
  await apiClient.post("/notifications/mark-all-read/");
}

export async function adminFetchNotifications(): Promise<CampusNotificationItem[]> {
  const res = await apiClient.get<CampusNotificationItem[]>("/notifications/admin/");
  return res.data;
}

export async function adminCreateNotification(
  payload: CreateNotificationPayload
): Promise<CampusNotificationItem> {
  if (payload.image) {
    const formData = new FormData();
    formData.append("title", payload.title);
    formData.append("message", payload.message);
    if (payload.category) formData.append("category", payload.category);
    if (payload.priority) formData.append("priority", payload.priority);
    if (payload.action_url) formData.append("action_url", payload.action_url);
    if (payload.is_highlight !== undefined) formData.append("is_highlight", payload.is_highlight ? "true" : "false");

    const fileUri = payload.image.uri;
    const filename = payload.image.name || fileUri.split("/").pop() || "announcement.jpg";
    const mimeType = payload.image.type || "image/jpeg";

    if (Platform.OS === "web") {
      const resp = await fetch(fileUri);
      const blob = await resp.blob();
      const safeName = filename.includes(".") ? filename : `${filename}.png`;
      formData.append("image", blob, safeName);
    } else {
      formData.append("image", {
        uri: fileUri,
        name: filename,
        type: mimeType,
      } as any);
    }

    const res = await apiClient.post<CampusNotificationItem>("/notifications/admin/", formData);
    return res.data;
  }

  const res = await apiClient.post<CampusNotificationItem>("/notifications/admin/", payload);
  return res.data;
}

export async function adminDeleteNotification(notificationId: string): Promise<void> {
  await apiClient.delete(`/notifications/admin/${notificationId}/`);
}


export async function adminToggleNotificationHighlight(
  notificationId: string,
  isHighlight: boolean,
): Promise<CampusNotificationItem> {
  const res = await apiClient.patch<CampusNotificationItem>(`/notifications/admin/${notificationId}/`, {
    is_highlight: isHighlight,
  });
  return res.data;
}

export async function fetchCampusHighlights(): Promise<CampusNotificationItem[]> {
  const res = await apiClient.get<CampusNotificationItem[]>("/notifications/highlights/");
  return res.data;
}
