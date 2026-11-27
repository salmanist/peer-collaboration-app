import { MaterialCommunityIcons } from "@expo/vector-icons";
import { useState } from "react";
import { ActivityIndicator, Modal, Pressable, StyleSheet, View } from "react-native";

import { Text, TextInput } from "../../../core/ui/AppText";
import { colors } from "../../../core/ui/theme";
import { setMeetingLink } from "../data/tutoringApi";
import type { TutoringSession } from "../tutoring";

// Same list as the server (apps/peer_tutoring/meeting_links.py); the server is the real check.
const HOSTS = ["meet.google.com", "discord.com", "discord.gg", "zoom.us"];
const isAllowed = (url: string) => {
  try {
    const u = new URL(url.trim());
    const h = u.hostname.toLowerCase();
    return u.protocol === "https:" && !u.username && (HOSTS.includes(h) || h.endsWith(".zoom.us") || h.endsWith(".discord.com"));
  } catch {
    return false;
  }
};

/** Tutor or learner submits the Google Meet / Zoom / Discord link an online session needs before it can start. */
export function MeetingLinkModal({
  session,
  onClose,
  onSaved,
}: {
  session: TutoringSession;
  onClose: () => void;
  onSaved: (updated: TutoringSession) => void;
}) {
  const [url, setUrl] = useState(session.meeting_link ?? "");
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const save = async () => {
    if (!isAllowed(url)) return setError("Use a Google Meet, Zoom or Discord link (https).");
    setIsSaving(true);
    setError(null);
    try {
      onSaved(await setMeetingLink(session.id, url.trim()));
    } catch (err: any) {
      setError(err?.response?.data?.detail ?? "Couldn't save the link. Please try again.");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Modal transparent animationType="fade" visible onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <Text style={styles.title}>Meeting link</Text>
            <Pressable onPress={onClose} hitSlop={8}>
              <MaterialCommunityIcons name="close" size={22} color={colors.textMuted} />
            </Pressable>
          </View>
          <Text style={styles.hint}>
            Paste a scheduled Google Meet, Zoom or Discord link. The session can start once a link is added; the other person is notified.
          </Text>
          {error ? <Text style={styles.error}>{error}</Text> : null}
          <TextInput
            style={styles.input}
            value={url}
            onChangeText={setUrl}
            placeholder="https://meet.google.com/abc-defg-hij"
            placeholderTextColor={colors.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
          />
          <Pressable style={[styles.save, isSaving && { opacity: 0.6 }]} onPress={save} disabled={isSaving}>
            {isSaving ? <ActivityIndicator color={colors.white} /> : <Text style={styles.saveText}>Save link</Text>}
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(15,23,42,0.5)", alignItems: "center", justifyContent: "center", padding: 16 },
  sheet: { width: "100%", maxWidth: 440, backgroundColor: colors.surface, borderRadius: 20, padding: 18 },
  header: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 8 },
  title: { fontSize: 17, fontWeight: "800", color: colors.text },
  hint: { fontSize: 13, color: colors.textSecondary, lineHeight: 18, marginBottom: 10 },
  error: { color: colors.red700, fontSize: 13, fontWeight: "600", marginBottom: 8 },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 12, fontSize: 14, color: colors.text },
  save: { backgroundColor: colors.primary, borderRadius: 12, paddingVertical: 13, alignItems: "center", marginTop: 12 },
  saveText: { color: colors.white, fontWeight: "800", fontSize: 15 },
});
