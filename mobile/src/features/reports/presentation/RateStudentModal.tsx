import { MaterialCommunityIcons } from "@expo/vector-icons";
import { useState } from "react";
import { ActivityIndicator, Modal, Pressable, StyleSheet, View } from "react-native";

import { Text, TextInput } from "../../../core/ui/AppText";
import { colors } from "../../../core/ui/theme";
import { submitProviderReview, submitStudentReview, type StudentRating, type StudentReviewSource } from "../data/reportsApi";
import { ReportProfileButton } from "./ReportProfileButton";

/** Stars + count of how providers rated a student ("New student" when nobody has yet). */
export function StudentRatingBadge({ rating }: { rating?: StudentRating | null }) {
  if (!rating || !rating.count) return <Text style={styles.badgeText}>New student</Text>;
  return (
    <View style={styles.badge}>
      <MaterialCommunityIcons name="star" size={14} color={colors.gold} />
      <Text style={styles.badgeText}>
        {rating.average.toFixed(1)} ({rating.count})
      </Text>
    </View>
  );
}

/** Provider-side form shown after a finished service: rate the student and/or report them. */
export function RateStudentModal({
  visible,
  onClose,
  studentId,
  studentName,
  source,
  sourceId,
  asProvider = false,
}: {
  visible: boolean;
  onClose: () => void;
  studentId: number;
  studentName: string;
  source: StudentReviewSource;
  sourceId: number;
  /** true: a passenger rating the driver (no report button). */
  asProvider?: boolean;
}) {
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const submit = async () => {
    setIsSending(true);
    setError(null);
    try {
      const send = asProvider ? submitProviderReview : submitStudentReview;
      await send({ targetUserId: studentId, source, sourceId, rating, comment: comment.trim() });
      setDone(true);
    } catch (err: any) {
      setError(err?.response?.data?.detail ?? "Couldn't submit your review. Please try again.");
    } finally {
      setIsSending(false);
    }
  };

  return (
    <Modal transparent animationType="fade" visible={visible} onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <Text style={styles.title}>Rate {studentName}</Text>
            <Pressable onPress={onClose} hitSlop={8}>
              <MaterialCommunityIcons name="close" size={22} color={colors.textMuted} />
            </Pressable>
          </View>

          {done ? (
            <View style={styles.okBox}>
              <MaterialCommunityIcons name="check-circle-outline" size={18} color={colors.success} />
              <Text style={styles.okText}>Thanks, your review was saved.</Text>
            </View>
          ) : (
            <>
              {error ? <Text style={styles.errorText}>{error}</Text> : null}
              <View style={styles.stars}>
                {[1, 2, 3, 4, 5].map((n) => (
                  <Pressable key={n} onPress={() => setRating(n)} hitSlop={6}>
                    <MaterialCommunityIcons name={n <= rating ? "star" : "star-outline"} size={34} color={colors.gold} />
                  </Pressable>
                ))}
              </View>
              <TextInput
                style={styles.input}
                value={comment}
                onChangeText={setComment}
                placeholder={asProvider ? "Optional comment about the driver" : "Optional comment about the student"}
                placeholderTextColor={colors.textMuted}
                maxLength={255}
              />
              <Pressable style={[styles.submit, isSending && { opacity: 0.6 }]} onPress={submit} disabled={isSending}>
                {isSending ? <ActivityIndicator color={colors.white} /> : <Text style={styles.submitText}>Submit review</Text>}
              </Pressable>
            </>
          )}

          <ReportProfileButton
            kind={asProvider ? "driver" : "student"}
            targetUserId={studentId}
            label={asProvider ? "Report this driver" : "Report this student"}
            showReason
            style={{ alignSelf: "center", marginTop: 6 }}
          />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  badge: { flexDirection: "row", alignItems: "center", gap: 3 },
  badgeText: { fontSize: 12, color: colors.textSecondary, fontWeight: "600" },
  backdrop: { flex: 1, backgroundColor: "rgba(15,23,42,0.5)", alignItems: "center", justifyContent: "center", padding: 16 },
  sheet: { width: "100%", maxWidth: 440, backgroundColor: colors.surface, borderRadius: 20, padding: 18 },
  header: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 10 },
  title: { fontSize: 17, fontWeight: "800", color: colors.text, flex: 1 },
  stars: { flexDirection: "row", justifyContent: "center", gap: 6, marginVertical: 10 },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 12, fontSize: 14, color: colors.text },
  submit: { backgroundColor: colors.primary, borderRadius: 12, paddingVertical: 13, alignItems: "center", marginTop: 12 },
  submitText: { color: colors.white, fontWeight: "800", fontSize: 15 },
  errorText: { color: colors.red700, fontSize: 13, fontWeight: "600" },
  okBox: { flexDirection: "row", gap: 8, alignItems: "center", paddingVertical: 8 },
  okText: { color: colors.text, fontWeight: "600" },
});
