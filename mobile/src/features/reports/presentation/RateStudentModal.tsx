import { MaterialCommunityIcons } from "@expo/vector-icons";
import { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Text, TextInput } from "../../../core/ui/AppText";
import { colors as appColors } from "../../../core/ui/theme";
import {
  submitProviderReview,
  submitStudentReview,
  type StudentRating,
  type StudentReviewSource,
} from "../data/reportsApi";
import { ReportProfileButton } from "./ReportProfileButton";

const RATING_LABELS: Record<number, string> = {
  1: "Needs Improvement",
  2: "Fair Session",
  3: "Good & Helpful",
  4: "Very Good & Clear",
  5: "Excellent & Inspiring!",
};

/** Stars + count of how providers rated a student ("New student" when nobody has yet). */
export function StudentRatingBadge({ rating }: { rating?: StudentRating | null }) {
  if (!rating || !rating.count) return <Text style={styles.badgeText}>New student</Text>;
  return (
    <View style={styles.badge}>
      <MaterialCommunityIcons name="star" size={14} color={appColors.gold} />
      <Text style={styles.badgeText}>
        {rating.average.toFixed(1)} ({rating.count})
      </Text>
    </View>
  );
}

/** Provider-side / mutual rating bottom sheet matching the RateTutorModal design. */
export function RateStudentModal({
  visible,
  onClose,
  studentId,
  studentName,
  source,
  sourceId,
  asProvider = false,
  subject,
}: {
  visible: boolean;
  onClose: () => void;
  studentId: number;
  studentName: string;
  source: StudentReviewSource;
  sourceId: number;
  /** true: a passenger rating the driver. */
  asProvider?: boolean;
  /** Optional subject / badge label (e.g. course name for tutoring sessions). */
  subject?: string;
}) {
  const insets = useSafeAreaInsets();
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isTutoring = source === "tutoring";
  const isPrinting = source === "printing";
  const isRide = source === "ride" || source === "scheduled_ride" || source === "peer_lift";

  const roleNoun = isTutoring
    ? "Student"
    : isPrinting
    ? "Customer"
    : isRide
    ? asProvider
      ? "Driver"
      : "Passenger"
    : asProvider
    ? "Driver"
    : "Student";

  const sheetTitle = isTutoring
    ? "Rate & Review Session"
    : isPrinting
    ? "Rate & Review Print Order"
    : isRide
    ? "Rate & Review Ride"
    : "Rate & Review";

  const subtitlePrefix = isTutoring
    ? "How was your tutoring session with "
    : isPrinting
    ? "How was your print order with "
    : isRide
    ? "How was your ride with "
    : "How was your experience with ";

  const placeholder = isTutoring
    ? "Feedback for Student (Share what went well or how the student participated...)"
    : `Feedback for ${roleNoun} (Optional comment about the ${roleNoun.toLowerCase()}...)`;

  const reportLabel = `Report this ${roleNoun.toLowerCase()}`;

  const submit = async () => {
    setIsSending(true);
    setError(null);
    try {
      const send = asProvider ? submitProviderReview : submitStudentReview;
      await send({ targetUserId: studentId, source, sourceId, rating, comment: comment.trim() });
      Alert.alert("Thank you!", "Your review has been submitted.");
      onClose();
    } catch (err: any) {
      setError(err?.response?.data?.detail ?? "Couldn't submit your review. Please try again.");
    } finally {
      setIsSending(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.modalOverlay}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <Pressable style={styles.backdropTouch} onPress={onClose} />

        {/* Bottom Sheet Container (Matches RateTutorModal) */}
        <View
          style={[
            styles.sheetContainer,
            { paddingBottom: Math.max(insets.bottom + 16, 24) },
          ]}
        >
          {/* Grab Handle */}
          <View style={styles.handleWrap}>
            <View style={styles.grabHandle} />
          </View>

          {/* Header */}
          <View style={styles.headerRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.sheetTitle}>{sheetTitle}</Text>
              <Text style={styles.sheetSubtitle}>
                {subtitlePrefix}
                <Text style={{ fontWeight: "700", color: appColors.primary }}>
                  {studentName || `the ${roleNoun}`}
                </Text>
                ?
              </Text>
            </View>
            <Pressable onPress={onClose} style={styles.closeBtn} hitSlop={8}>
              <MaterialCommunityIcons name="close" size={20} color={appColors.text} />
            </Pressable>
          </View>

          {/* Subject Badge (Tutoring) */}
          {subject ? (
            <View style={styles.subjectBadge}>
              <MaterialCommunityIcons
                name="book-open-outline"
                size={13}
                color={appColors.primary}
                style={{ marginRight: 5 }}
              />
              <Text style={styles.subjectBadgeText}>{subject}</Text>
            </View>
          ) : null}

          {error ? (
            <View style={styles.errorBanner}>
              <MaterialCommunityIcons
                name="alert-circle-outline"
                size={16}
                color={appColors.red700}
                style={{ marginRight: 6 }}
              />
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}

          {/* 5-Star Interactive Rating */}
          <View style={styles.ratingSection}>
            <View style={styles.starsRow}>
              {[1, 2, 3, 4, 5].map((star) => (
                <Pressable
                  key={star}
                  onPress={() => setRating(star)}
                  style={styles.starTouch}
                  hitSlop={6}
                >
                  <MaterialCommunityIcons
                    name={star <= rating ? "star" : "star-outline"}
                    size={36}
                    color={appColors.gold}
                  />
                </Pressable>
              ))}
            </View>
            <Text style={styles.ratingLabel}>{RATING_LABELS[rating]}</Text>
          </View>

          {/* Review Input */}
          <TextInput
            style={[styles.commentInput, { marginTop: 14 }]}
            value={comment}
            onChangeText={setComment}
            placeholder={placeholder}
            placeholderTextColor={appColors.textMuted}
            multiline
            numberOfLines={3}
            maxLength={255}
          />

          {/* Submit Button */}
          <Pressable
            style={[styles.submitBtn, isSending && styles.submitBtnDisabled]}
            onPress={submit}
            disabled={isSending}
          >
            {isSending ? (
              <ActivityIndicator color={appColors.text} size="small" />
            ) : (
              <Text style={styles.submitBtnText}>Submit Rating & Review ⭐</Text>
            )}
          </Pressable>

          {/* Report button appears immediately in sync with the modal */}
          <ReportProfileButton
            kind={asProvider ? "driver" : "student"}
            targetUserId={studentId}
            label={reportLabel}
            showReason
            assumeEligible
            style={{ alignSelf: "center", marginTop: 4 }}
          />

          {/* Maybe Later Button */}
          <Pressable
            style={styles.maybeLaterBtn}
            onPress={onClose}
            disabled={isSending}
          >
            <Text style={styles.maybeLaterText}>Maybe Later</Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  badge: { flexDirection: "row", alignItems: "center", gap: 3 },
  badgeText: { fontSize: 12, color: appColors.textSecondary, fontWeight: "600" },
  modalOverlay: {
    flex: 1,
    backgroundColor: appColors.inkA08,
    justifyContent: "flex-end",
  },
  backdropTouch: {
    flex: 1,
  },
  sheetContainer: {
    backgroundColor: appColors.white,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingHorizontal: 20,
    paddingTop: 12,
    maxHeight: "85%",
    shadowColor: appColors.black,
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.035,
    shadowRadius: 16,
    elevation: 20,
  },
  handleWrap: {
    alignItems: "center",
    marginBottom: 12,
  },
  grabHandle: {
    width: 44,
    height: 5,
    borderRadius: 3,
    backgroundColor: appColors.border,
  },
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    marginBottom: 10,
  },
  sheetTitle: {
    fontSize: 20,
    fontWeight: "800",
    color: appColors.text,
    letterSpacing: -0.3,
  },
  sheetSubtitle: {
    fontSize: 13,
    color: appColors.textSecondary,
    marginTop: 3,
    lineHeight: 18,
  },
  closeBtn: {
    padding: 6,
    borderRadius: 16,
    backgroundColor: appColors.border,
    marginLeft: 10,
  },
  subjectBadge: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    backgroundColor: appColors.surfaceMuted,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: appColors.border,
    marginBottom: 14,
  },
  subjectBadgeText: {
    fontSize: 12,
    fontWeight: "700",
    color: appColors.primary,
  },
  errorBanner: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: appColors.red50,
    padding: 10,
    borderRadius: 8,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: appColors.red300,
  },
  errorText: {
    color: appColors.red700,
    fontSize: 13,
    flex: 1,
  },
  ratingSection: {
    alignItems: "center",
    backgroundColor: appColors.background,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: appColors.border,
    marginBottom: 14,
  },
  starsRow: {
    flexDirection: "row",
    justifyContent: "center",
    gap: 8,
    marginBottom: 6,
  },
  starTouch: {
    padding: 4,
  },
  ratingLabel: {
    fontSize: 14,
    fontWeight: "700",
    color: appColors.text,
  },
  commentInput: {
    backgroundColor: appColors.background,
    borderWidth: 1,
    borderColor: appColors.border,
    borderRadius: 12,
    padding: 12,
    fontSize: 13,
    color: appColors.text,
    height: 72,
    textAlignVertical: "top",
    marginBottom: 16,
  },
  submitBtn: {
    backgroundColor: appColors.gold,
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: "center",
    shadowColor: appColors.gold,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.035,
    shadowRadius: 6,
    elevation: 3,
  },
  submitBtnDisabled: {
    opacity: 0.6,
  },
  submitBtnText: {
    color: appColors.text,
    fontSize: 15,
    fontWeight: "800",
    letterSpacing: 0.2,
  },
  maybeLaterBtn: {
    paddingVertical: 10,
    alignItems: "center",
    marginTop: 8,
  },
  maybeLaterText: {
    color: appColors.textSecondary,
    fontSize: 13,
    fontWeight: "600",
  },
});
