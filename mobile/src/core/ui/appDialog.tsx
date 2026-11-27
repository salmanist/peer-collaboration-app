import { MaterialCommunityIcons } from "@expo/vector-icons";
import { useEffect, useState } from "react";
import { Alert, Modal, Platform, Pressable, StyleSheet, View } from "react-native";

import { Text } from "./AppText";
import { colors } from "./theme";

export type DialogButton = { text: string; style?: "default" | "cancel" | "destructive"; onPress?: () => void };
type Dialog = { title: string; message?: string; buttons: DialogButton[] };

let current: Dialog | null = null;
const listeners = new Set<(d: Dialog | null) => void>();
const emit = (d: Dialog | null) => {
  current = d;
  listeners.forEach((l) => l(d));
};

/** In-app themed replacement for Alert.alert / window.alert / window.confirm. */
export function showDialog(title: string, message?: string, buttons?: DialogButton[]) {
  emit({ title, message, buttons: buttons?.length ? buttons : [{ text: "OK" }] });
}

// react-native-web's Alert.alert is a no-op, so route it to the themed dialog there.
if (Platform.OS === "web") {
  Alert.alert = (title: string, message?: string, buttons?: any[]) => showDialog(title, message, buttons);
}

function toneOf(d: Dialog) {
  if (d.buttons.some((b) => b.style === "destructive")) return { icon: "alert-circle-outline", color: colors.danger, bg: colors.dangerBg } as const;
  if (/fail|error|couldn|can't|cannot|unable|invalid|required|rejected|unavailable/i.test(d.title)) return { icon: "close-circle-outline", color: colors.danger, bg: colors.dangerBg } as const;
  if (/success|applied|saved|updated|deleted|submitted|sent|approved|created|done/i.test(d.title)) return { icon: "check-circle-outline", color: colors.success, bg: colors.successBg } as const;
  return { icon: "information-outline", color: colors.primary, bg: colors.primaryFixed } as const;
}

export function AppDialogHost() {
  const [dialog, setDialog] = useState<Dialog | null>(current);
  useEffect(() => {
    listeners.add(setDialog);
    return () => void listeners.delete(setDialog);
  }, []);
  if (!dialog) return null;

  const tone = toneOf(dialog);
  const close = (b?: DialogButton) => {
    emit(null);
    b?.onPress?.();
  };

  return (
    <Modal transparent animationType="fade" visible onRequestClose={() => close(dialog.buttons.find((b) => b.style === "cancel"))}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <View style={[styles.iconWrap, { backgroundColor: tone.bg }]}>
            <MaterialCommunityIcons name={tone.icon} size={28} color={tone.color} />
          </View>
          <Text style={styles.title}>{dialog.title}</Text>
          {dialog.message ? <Text style={styles.message}>{dialog.message}</Text> : null}
          <View style={styles.actions}>
            {dialog.buttons.map((b, i) => {
              const primary = b.style !== "cancel";
              const bg = b.style === "destructive" ? colors.danger : colors.primary;
              return (
                <Pressable
                  key={i}
                  onPress={() => close(b)}
                  style={[styles.btn, primary ? { backgroundColor: bg } : styles.btnGhost]}
                >
                  <Text style={[styles.btnText, { color: primary ? colors.white : colors.text }]}>{b.text}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(15,23,42,0.5)", alignItems: "center", justifyContent: "center", padding: 24 },
  card: { width: "100%", maxWidth: 360, backgroundColor: colors.surface, borderRadius: 20, padding: 22, alignItems: "center" },
  iconWrap: { width: 56, height: 56, borderRadius: 28, alignItems: "center", justifyContent: "center", marginBottom: 12 },
  title: { fontSize: 17, fontWeight: "800", color: colors.text, textAlign: "center" },
  message: { fontSize: 14, color: colors.textSecondary, textAlign: "center", marginTop: 8, lineHeight: 20 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 18, width: "100%" },
  btn: { flexGrow: 1, flexBasis: 120, paddingVertical: 12, borderRadius: 12, alignItems: "center" },
  btnGhost: { backgroundColor: colors.surfaceMuted },
  btnText: { fontSize: 14, fontWeight: "700" },
});
