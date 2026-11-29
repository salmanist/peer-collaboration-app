import { MaterialCommunityIcons } from "@expo/vector-icons";
import * as DocumentPicker from "expo-document-picker";
import { useEffect, useState } from "react";
import { ActivityIndicator, Alert, Modal, Pressable, ScrollView, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";

import { Text, TextInput } from "../../../core/ui/AppText";
import { uploadErrorMessage } from "../../../core/network/errorMessage";
import { colors } from "../../../core/ui/theme";
import { REPORT_REASONS, fetchReportEligibility, submitReport, type ReportFile, type ReportKind } from "../data/reportsApi";

const MAX_FILES = 5;
const MAX_BYTES = 25 * 1024 * 1024;

/**
 * "Report" link for another student's tutor / printer / driver / marketplace / lost & found interaction.
 * Only shown to students who actually used the service (or opened a live chat for the item), once per item/session.
 */
export function ReportProfileButton({
  kind,
  targetUserId,
  contextKey,
  label = "Report",
  style,
  showReason = false,
  showReportedBadge = false,
  assumeEligible = false,
}: {
  kind: ReportKind;
  targetUserId?: number | null;
  contextKey?: string;
  label?: string;
  showReason?: boolean;
  showReportedBadge?: boolean;
  assumeEligible?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const [eligible, setEligible] = useState(assumeEligible);
  const [alreadyReported, setAlreadyReported] = useState(false);
  const [why, setWhy] = useState("");
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<string>("");
  const [description, setDescription] = useState("");
  const [files, setFiles] = useState<ReportFile[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);

  useEffect(() => {
    if (!targetUserId) return;
    let alive = true;
    fetchReportEligibility(kind, targetUserId, contextKey)
      .then((r) => {
        if (alive) {
          setEligible(r.can_report);
          setAlreadyReported(Boolean(r.already_reported));
          setWhy(r.reason || "");
        }
      })
      .catch(() => alive && setEligible(false));
    return () => {
      alive = false;
    };
  }, [kind, targetUserId, contextKey]);

  if (!targetUserId) return null;
  if (!eligible) {
    if (showReportedBadge && alreadyReported) {
      return (
        <View style={[styles.trigger, style, styles.reportedPill]}>
          <MaterialCommunityIcons name="check-circle-outline" size={15} color={colors.textMuted} />
          <Text style={[styles.triggerText, styles.reportedText]}>Reported</Text>
        </View>
      );
    }
    // Only the rating forms ask for a visible reason; elsewhere an ineligible button stays hidden.
    if (!showReason || !why) return null;
    return (
      <View style={[styles.trigger, style]}>
        <MaterialCommunityIcons name="flag-outline" size={16} color={colors.textMuted} />
        <Text style={[styles.triggerText, { color: colors.textMuted }]}>{why}</Text>
      </View>
    );
  }

  const pickFiles = async () => {
    const result = await DocumentPicker.getDocumentAsync({ multiple: true, type: ["application/pdf", "image/jpeg", "image/png"] });
    if (result.canceled) return;
    const problems: string[] = [];
    const picked: ReportFile[] = [];
    for (const a of result.assets) {
      if (!/\.(pdf|jpe?g|png)$/i.test(a.name)) problems.push(`${a.name}: only PDF, JPG or PNG files are allowed.`);
      else if (a.size != null && a.size > MAX_BYTES) problems.push(`${a.name}: larger than 25MB.`);
      else picked.push({ uri: a.uri, name: a.name, mimeType: a.mimeType, file: a.file });
    }
    const room = MAX_FILES - files.length;
    if (picked.length > room) problems.push(`You can attach at most ${MAX_FILES} files; ${picked.length - room} not added.`);
    setFiles((prev) => [...prev, ...picked.slice(0, Math.max(room, 0))]);
    if (problems.length) Alert.alert("Some files weren't added", problems.join(" "));
  };

  const close = () => {
    setOpen(false);
    setError(null);
  };

  const submit = async () => {
    if (!reason) return setError("Choose a reason for the report.");
    if (description.trim().length < 20) return setError("Please describe what happened (at least 20 characters).");
    if (!files.length && kind !== "student") return setError("Attach at least one screenshot or document as proof.");
    setError(null);
    setIsSending(true);
    try {
      await submitReport({ kind, targetUserId, contextKey, reason, description: description.trim(), files });
      setEligible(false); // one report per item/session
      setAlreadyReported(true);
      close();
      setReason("");
      setDescription("");
      setFiles([]);
      Alert.alert("Report submitted", "An admin will review your proof. You'll be notified of the outcome.");
    } catch (err: any) {
      const msg = uploadErrorMessage(err, "Couldn't submit your report. Please try again.");
      setError(msg);
      Alert.alert("Couldn't submit your report", msg);
    } finally {
      setIsSending(false);
    }
  };

  return (
    <>
      <Pressable style={[styles.trigger, style]} onPress={() => setOpen(true)} hitSlop={8}>
        <MaterialCommunityIcons name="flag-outline" size={16} color={colors.danger} />
        <Text style={styles.triggerText}>{label}</Text>
      </Pressable>

      <Modal transparent animationType="fade" visible={open} onRequestClose={close}>
        <View style={styles.backdrop}>
          <View style={styles.sheet}>
            <View style={styles.header}>
              <Text style={styles.title}>{label && label !== "Report" ? label : kind === "student" ? "Report this student" : kind === "lost_and_found" ? "Report Lost & Found user" : kind === "marketplace" ? "Report Marketplace user" : "Report this profile"}</Text>
              <Pressable onPress={close} hitSlop={8}>
                <MaterialCommunityIcons name="close" size={22} color={colors.textMuted} />
              </Pressable>
            </View>

            <ScrollView contentContainerStyle={{ paddingBottom: 8 }}>
              <Text style={styles.hint}>
                {kind === "student"
                  ? "An admin reviews every report; the student is warned only when a report is confirmed, and their account is disabled after 3 confirmed reports. Proof is optional but helps. Your name is not shared with them."
                  : "Reports need proof. An admin reviews every report; the student is warned only when a report is confirmed, and their profile is disabled after 3 confirmed reports. Your name is not shared with them."}
              </Text>

              {error ? (
                <View style={styles.errorBox}>
                  <MaterialCommunityIcons name="alert-circle-outline" size={16} color={colors.red700} />
                  <Text style={styles.errorText}>{error}</Text>
                </View>
              ) : null}

              <Text style={styles.label}>Reason</Text>
              <View style={styles.chips}>
                {REPORT_REASONS.map((r) => (
                  <Pressable key={r.key} style={[styles.chip, reason === r.key && styles.chipActive]} onPress={() => setReason(r.key)}>
                    <Text style={[styles.chipText, reason === r.key && styles.chipTextActive]}>{r.label}</Text>
                  </Pressable>
                ))}
              </View>

              <Text style={styles.label}>What happened?</Text>
              <TextInput
                style={[styles.input, { minHeight: 90, textAlignVertical: "top" }]}
                value={description}
                onChangeText={setDescription}
                placeholder="Describe what happened, when, and why it was wrong (min 20 characters)"
                placeholderTextColor={colors.textMuted}
                multiline
                maxLength={2000}
              />

              <Text style={styles.label}>{kind === "student" ? "Proof (optional)" : "Proof (screenshots, chats, documents)"}</Text>
              {files.map((f, i) => (
                <View key={`${f.name}-${i}`} style={styles.fileRow}>
                  <MaterialCommunityIcons name="file-outline" size={18} color={colors.textSecondary} />
                  <Text style={styles.fileName} numberOfLines={1}>{f.name}</Text>
                  <Pressable onPress={() => setFiles((prev) => prev.filter((_, j) => j !== i))} hitSlop={8}>
                    <MaterialCommunityIcons name="close-circle" size={18} color={colors.textMuted} />
                  </Pressable>
                </View>
              ))}
              <Pressable style={styles.attach} onPress={pickFiles}>
                <MaterialCommunityIcons name="paperclip" size={18} color={colors.primary} />
                <Text style={styles.attachText}>Attach proof (PDF/JPG/PNG, up to 5 files, 25MB each)</Text>
              </Pressable>
            </ScrollView>

            <Pressable style={[styles.submit, isSending && { opacity: 0.6 }]} onPress={submit} disabled={isSending}>
              {isSending ? <ActivityIndicator color={colors.white} /> : <Text style={styles.submitText}>Submit report</Text>}
            </Pressable>
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  trigger: { flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 6, paddingHorizontal: 8 },
  triggerText: { color: colors.danger, fontSize: 13, fontWeight: "700" },
  reportedPill: { backgroundColor: colors.surfaceMuted, borderColor: colors.border },
  reportedText: { color: colors.textMuted },
  backdrop: { flex: 1, backgroundColor: "rgba(15,23,42,0.5)", alignItems: "center", justifyContent: "center", padding: 16 },
  sheet: { width: "100%", maxWidth: 480, maxHeight: "90%", backgroundColor: colors.surface, borderRadius: 20, padding: 18 },
  header: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 8 },
  title: { fontSize: 17, fontWeight: "800", color: colors.text },
  hint: { fontSize: 12.5, color: colors.textSecondary, lineHeight: 18, marginBottom: 10 },
  errorBox: { flexDirection: "row", gap: 6, alignItems: "center", backgroundColor: colors.dangerBg, borderRadius: 10, padding: 10, marginBottom: 10 },
  errorText: { color: colors.red700, fontSize: 13, flex: 1, fontWeight: "600" },
  label: { fontSize: 13, fontWeight: "700", color: colors.text, marginTop: 10, marginBottom: 6 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { borderWidth: 1, borderColor: colors.border, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 },
  chipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: 12.5, color: colors.textSecondary, fontWeight: "600" },
  chipTextActive: { color: colors.white },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 12, fontSize: 14, color: colors.text },
  fileRow: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 6 },
  fileName: { flex: 1, fontSize: 13, color: colors.textSecondary },
  attach: { flexDirection: "row", alignItems: "center", gap: 8, borderWidth: 1, borderColor: colors.border, borderStyle: "dashed", borderRadius: 12, padding: 12, marginTop: 4 },
  attachText: { color: colors.primary, fontWeight: "600", fontSize: 13, flex: 1 },
  submit: { backgroundColor: colors.danger, borderRadius: 12, paddingVertical: 13, alignItems: "center", marginTop: 12 },
  submitText: { color: colors.white, fontWeight: "800", fontSize: 15 },
});
