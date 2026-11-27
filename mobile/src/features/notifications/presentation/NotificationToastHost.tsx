import { MaterialCommunityIcons } from "@expo/vector-icons";
import { useEffect } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Text } from "../../../core/ui/AppText";
import { colors } from "../../../core/ui/theme";
import { navigateToNotification, resolveNotificationTarget } from "../notificationNavigation";
import type { CampusNotificationItem } from "../data/notificationsApi";
import { useCampusNotificationStore } from "../useCampusNotificationStore";

const AUTO_DISMISS_MS = 4000;

/** Top-of-screen toasts: max 3 at once (the store queues the rest), each auto-hides after 4 s unless it is critical. */
export default function NotificationToastHost() {
  const insets = useSafeAreaInsets();
  const toasts = useCampusNotificationStore((state) => state.toasts);

  if (toasts.length === 0) return null;
  return (
    <View pointerEvents="box-none" style={[styles.host, { top: Math.max(insets.top, 12) + 4 }]}>
      {toasts.map((toast) => (
        <Toast key={toast.id} item={toast} />
      ))}
    </View>
  );
}

function Toast({ item }: { item: CampusNotificationItem }) {
  const dismissToast = useCampusNotificationStore((state) => state.dismissToast);
  const clearOne = useCampusNotificationStore((state) => state.clearOne);
  const acknowledge = useCampusNotificationStore((state) => state.acknowledge);
  const target = resolveNotificationTarget(item);
  const critical = Boolean(item.requires_ack);

  useEffect(() => {
    if (critical) return; // critical notices stay until acknowledged
    const timer = setTimeout(() => void dismissToast(item.id), AUTO_DISMISS_MS);
    return () => clearTimeout(timer);
  }, [critical, item.id, dismissToast]);

  const open = () => {
    // Opening the module counts as seeing it: read + removed from the panel (critical ones need the explicit button).
    if (!critical) void clearOne(item.id);
    else void dismissToast(item.id);
    void navigateToNotification(target);
  };

  return (
    <Pressable
      onPress={open}
      accessibilityRole="alert"
      style={[styles.toast, critical && styles.toastCritical, { borderLeftColor: critical ? colors.danger : target.accentColor }]}
    >
      <View style={[styles.iconWrap, { backgroundColor: critical ? colors.dangerBg : target.badgeBg }]}>
        <MaterialCommunityIcons
          name={(critical ? "shield-alert-outline" : target.icon) as any}
          size={18}
          color={critical ? colors.danger : target.accentColor}
        />
      </View>
      <View style={styles.body}>
        <Text style={styles.title} numberOfLines={1}>
          {item.title}
        </Text>
        <Text style={styles.message} numberOfLines={2}>
          {item.message}
        </Text>
        {critical ? (
          <Pressable style={styles.ackBtn} onPress={() => void acknowledge(item.id)}>
            <Text style={styles.ackText}>I understand</Text>
          </Pressable>
        ) : null}
      </View>
      {!critical ? (
        <Pressable onPress={() => void dismissToast(item.id)} hitSlop={10} accessibilityLabel="Hide notification">
          <MaterialCommunityIcons name="close" size={16} color={colors.textMuted} />
        </Pressable>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  host: { position: "absolute", left: 12, right: 12, zIndex: 9999, alignItems: "center", gap: 8 },
  toast: {
    width: "100%",
    maxWidth: 480,
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    backgroundColor: colors.white,
    borderRadius: 14,
    borderLeftWidth: 4,
    padding: 12,
    ...(Platform.OS === "web"
      ? ({ boxShadow: "0 6px 18px rgba(15,23,42,0.18)" } as object)
      : { shadowColor: "#000", shadowOpacity: 0.18, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 8 }),
  },
  toastCritical: { backgroundColor: colors.dangerBg },
  iconWrap: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  body: { flex: 1, gap: 2 },
  title: { fontSize: 14, fontWeight: "800", color: colors.text },
  message: { fontSize: 12.5, color: colors.textSecondary, lineHeight: 17 },
  ackBtn: { alignSelf: "flex-start", marginTop: 8, backgroundColor: colors.danger, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 6 },
  ackText: { color: colors.white, fontSize: 12.5, fontWeight: "800" },
});
