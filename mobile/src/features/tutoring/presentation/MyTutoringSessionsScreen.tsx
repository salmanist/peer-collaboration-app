import { cleanSampleText } from "../../../core/utils/cleanText";
import { colors as appColors, headerGrow } from "../../../core/ui/theme";
import { Text } from "../../../core/ui/AppText";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Linking,
  Platform,
  Pressable,
  RefreshControl,
  StatusBar,
  StyleSheet,
  View,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { MaterialCommunityIcons } from "@expo/vector-icons";

import { useSessionStore } from "../../../core/auth/session";
import { SkeletonList, TutoringSessionCardSkeleton } from "../../../core/components/Skeleton";
import { useDataStore } from "../../../core/store/DataStoreContext";
import {
  fetchMyTutorProfile,
  fetchTutoringSessions,
  updateTutoringSessionStatus,
} from "../data/tutoringApi";
import { useTutoringNotificationStore } from "../tutoringNotifications";
import { RateTutorModal } from "./RateTutorModal";
import { RateStudentModal, StudentRatingBadge } from "../../reports/presentation/RateStudentModal";
import { MeetingLinkModal } from "./MeetingLinkModal";
import { RatingPair } from "../../reports/presentation/RatingPair";
import type { TutoringSession } from "../tutoring";
import { NotificationBellButton } from "../../../core/components/NotificationBellButton";
import { confirmAction } from "../../../core/ui/confirmAction";

export function MyTutoringSessionsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const user = useSessionStore((state) => state.user);
  const { hasActiveTutorProfile, pollSummary } = useTutoringNotificationStore();
  const { tutoringSessions: cachedSessions, setTutoringSessions } = useDataStore();

  // A notification can deep-link to a tab, e.g. ?tab=tutor for a new request.
  const { tab } = useLocalSearchParams<{ tab?: string }>();
  const [activeTab, setActiveTab] = useState<"learner" | "tutor" | "history">(tab === "tutor" ? "tutor" : "learner");
  useEffect(() => {
    if (tab === "tutor" || tab === "history" || tab === "learner") setActiveTab(tab);
  }, [tab]);
  // The store cache can hold another account's sessions (same browser, different login): keep only mine.
  const ownCache = (list?: TutoringSession[] | null) =>
    (list || []).filter((s) => s.learner_id === user?.id && (s.status === "pending" || s.status === "accepted"));
  const [sessions, setSessions] = useState<TutoringSession[]>(() => (tab === "tutor" || tab === "history" ? [] : ownCache(cachedSessions)));
  const [isLoading, setIsLoading] = useState(() => !(cachedSessions && cachedSessions.length > 0));
  // An admin-disabled profile can only be re-enabled by an admin, so the empty state must not tell the tutor to re-enable it.
  const [isSuspended, setIsSuspended] = useState(false);
  const [suspensionReason, setSuspensionReason] = useState("");
  useEffect(() => {
    fetchMyTutorProfile().then((p) => { setIsSuspended(!!p?.admin_suspended); setSuspensionReason(p?.suspension_reason || ""); }).catch(() => {});
  }, [hasActiveTutorProfile]);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [ratingSession, setRatingSession] = useState<TutoringSession | null>(null);
  const [linkSession, setLinkSession] = useState<{ session: TutoringSession; thenStart: boolean } | null>(null);
  const [reviewLearnerSession, setReviewLearnerSession] = useState<TutoringSession | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 15000);
    return () => clearInterval(id);
  }, []);

  const topOffset = insets.top > 0 ? insets.top : (Platform.OS === "android" ? (StatusBar.currentHeight || 0) : 0);

  const tabRef = useRef(activeTab);
  tabRef.current = activeTab;

  const loadSessions = useCallback(
    async (refresh = false) => {
      if (refresh) setIsRefreshing(true);

      try {
        if (activeTab === "tutor" && !hasActiveTutorProfile) {
          setSessions([]);
          return;
        }

        const params: any = {};
        if (activeTab === "learner") {
          params.role = "learner";
        } else if (activeTab === "tutor") {
          params.role = "tutor";
        }

        const data = await fetchTutoringSessions(params);
        if (tabRef.current !== activeTab) return;
        let list = data.results || [];
        if (activeTab === "learner") {
          setTutoringSessions(list);
        }
        if (activeTab === "history") {
          list = list.filter((s) => s.status === "completed" || s.status === "cancelled" || s.status === "declined" || s.status === "expired");
          // Newest first.
          list = [...list].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
        } else {
          list = list.filter((s) => s.status === "pending" || s.status === "accepted");
        }
        setSessions(list);
      } catch (err) {
        console.error("Error loading sessions:", err);
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [activeTab, hasActiveTutorProfile, setTutoringSessions],
  );

  // Tab change only: show my cached bookings (or nothing) at once instead of the previous tab's rows.
  useEffect(() => {
    if (activeTab === "learner" && cachedSessions && cachedSessions.length > 0) {
      setSessions(ownCache(cachedSessions));
      setIsLoading(false);
    } else {
      setSessions([]);
      setIsLoading(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  // Fetch on tab change and again if the tutor profile status arrives later. Never clears the list.
  useEffect(() => {
    loadSessions();
  }, [loadSessions]);

  useEffect(() => {
    pollSummary();
  }, [pollSummary]);

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/(app)/tutoring");
    }
  };

  const handleStatusChange = async (
    sessionId: number,
    newStatus: "accepted" | "declined" | "cancelled" | "completed" | "started",
    sessionItem?: TutoringSession,
  ) => {
    try {
      const updated = await updateTutoringSessionStatus(sessionId, newStatus);
      await loadSessions(true);
      await pollSummary();

      if (newStatus === "completed") {
        const isUserLearner =
          sessionItem &&
          (sessionItem.learner_id === user?.id || sessionItem.learner_email === user?.email);
        const isLearnerRole = isUserLearner || activeTab === "learner";

        if (isLearnerRole && (!sessionItem || !sessionItem.review)) {
          // Trigger bottom sheet review popup immediately for student
          setRatingSession(updated || sessionItem || null);
        } else {
          // Tutor gets the same automatic review prompt for the learner
          setReviewLearnerSession(updated || sessionItem || null);
        }
      } else if (newStatus === "started") {
        Alert.alert("Session started", "The other participant has been notified. You can mark it completed when you finish.");
      } else {
        Alert.alert("Success", `Session marked as ${newStatus}.`);
      }
    } catch (err: any) {
      console.error("Error updating session:", err);
      // The server explains rule violations (too early to start, not started yet, already answered...).
      Alert.alert("Couldn't update the session", err?.response?.data?.detail || "Please try again.");
    }
  };

  const formatSessionTime = (isoString: string) => {
    try {
      const d = new Date(isoString);
      return d.toLocaleString("en-US", {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
        hour12: true,
      });
    } catch {
      return isoString;
    }
  };

  return (
    <View style={styles.container}>
      {/* Top Navigation Bar with Back Button */}
      <View style={[styles.topNavBar, { paddingTop: topOffset > 0 ? topOffset + 2 : 8 }]}>
        <Pressable
          style={styles.navBackBtn}
          onPress={handleBack}
        >
          <MaterialCommunityIcons name="arrow-left" size={20} color={appColors.onHeader} />
        </Pressable>
        <Text style={styles.topNavTitle}>My Tutoring Sessions</Text>
        <NotificationBellButton />
      </View>

      {/* Tabs */}
      <View style={styles.tabsRow}>
        <Pressable
          style={[styles.tabBtn, activeTab === "learner" && styles.tabBtnActive]}
          onPress={() => setActiveTab("learner")}
        >
          <View style={styles.tabContentRow}>
            <MaterialCommunityIcons
              name="book-open-outline"
              size={14}
              color={activeTab === "learner" ? appColors.gold : appColors.textSecondary}
              style={{ marginRight: 4 }}
            />
            <Text
              numberOfLines={1}
              style={[styles.tabBtnText, activeTab === "learner" && styles.tabBtnTextActive]}
            >
              Bookings
            </Text>
          </View>
        </Pressable>

        <Pressable
          style={[styles.tabBtn, activeTab === "tutor" && styles.tabBtnActive]}
          onPress={() => setActiveTab("tutor")}
        >
          <View style={styles.tabContentRow}>
            <MaterialCommunityIcons
              name="school-outline"
              size={14}
              color={activeTab === "tutor" ? appColors.gold : appColors.textSecondary}
              style={{ marginRight: 4 }}
            />
            <Text
              numberOfLines={1}
              style={[styles.tabBtnText, activeTab === "tutor" && styles.tabBtnTextActive]}
            >
              Requests
            </Text>
          </View>
        </Pressable>

        <Pressable
          style={[styles.tabBtn, activeTab === "history" && styles.tabBtnActive]}
          onPress={() => setActiveTab("history")}
        >
          <View style={styles.tabContentRow}>
            <MaterialCommunityIcons
              name="history"
              size={14}
              color={activeTab === "history" ? appColors.gold : appColors.textSecondary}
              style={{ marginRight: 4 }}
            />
            <Text
              numberOfLines={1}
              style={[styles.tabBtnText, activeTab === "history" && styles.tabBtnTextActive]}
            >
              History
            </Text>
          </View>
        </Pressable>
      </View>

      {/* Content List */}
      {isLoading ? (
        <SkeletonList
          count={4}
          renderItem={() => <TutoringSessionCardSkeleton />}
          contentContainerStyle={[
            styles.listContent,
            { paddingBottom: Math.max(insets.bottom + 40, 60) },
          ]}
        />
      ) : (
        <FlatList
          data={sessions}
          keyExtractor={(item) => String(item.id)}
          contentContainerStyle={[
            styles.listContent,
            { paddingBottom: Math.max(insets.bottom + 40, 60) },
          ]}
          refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={() => loadSessions(true)} />}
          ListEmptyComponent={
            <View style={styles.emptyContainer}>
              <View style={styles.emptyIconCircle}>
                <MaterialCommunityIcons
                  name={
                    activeTab === "learner"
                      ? "calendar-clock-outline"
                      : activeTab === "tutor"
                      ? "school-outline"
                      : "history"
                  }
                  size={40}
                  color={appColors.primary}
                />
              </View>
              <Text style={styles.emptyTitle}>
                {activeTab === "learner"
                  ? "No active bookings"
                  : activeTab === "tutor"
                  ? !hasActiveTutorProfile
                    ? isSuspended
                      ? "Profile not active"
                      : "Tutor Profile Disabled"
                    : "No incoming requests"
                  : "No completed sessions yet"}
              </Text>
              <Text style={styles.emptySubtitle}>
                {activeTab === "learner"
                  ? "Browse the tutor feed to find a peer tutor and book a session!"
                  : activeTab === "tutor"
                  ? !hasActiveTutorProfile
                    ? isSuspended
                      ? `Your tutor profile is not active.${suspensionReason ? ` Reason: ${suspensionReason}` : ""}`
                      : "You have disabled your tutor profile. Enable it in Profile Setup whenever you want to accept student requests."
                    : "Make sure your tutor profile is active so other students can request sessions."
                  : "Completed sessions and reviews will appear here."}
              </Text>
            </View>
          }
          renderItem={({ item }) => {
            const isUserLearner = item.learner_id === user?.id || item.learner_email === user?.email;
            const isUserTutor = item.tutor_id === user?.id || item.tutor_email === user?.email;
            const isLearner = isUserLearner || activeTab === "learner";

            return (
              <View style={styles.sessionCard}>
                <View style={styles.cardHeader}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.subjectTitle}>{item.subject_or_skill}</Text>

                    {/* Tutor & Learner Names */}
                    <View style={{ marginTop: 4, gap: 3 }}>
                      <View style={{ flexDirection: "row", alignItems: "center" }}>
                        <MaterialCommunityIcons name="school-outline" size={13} color={appColors.primary} style={{ marginRight: 4 }} />
                        <Text style={styles.partnerText}>
                          Tutor:{" "}
                          <Text style={{ fontWeight: "700", color: appColors.primary }}>{item.tutor_name || "Peer Tutor"}</Text>
                          {item.tutor_department ? ` (${item.tutor_department})` : ""}
                        </Text>
                      </View>
                      <View style={{ flexDirection: "row", alignItems: "center" }}>
                        <MaterialCommunityIcons name="account-outline" size={13} color={appColors.text} style={{ marginRight: 4 }} />
                        <Text style={styles.partnerText}>
                          Learner:{" "}
                          <Text style={{ fontWeight: "700", color: appColors.text }}>{item.learner_name || "Student"}</Text>
                          {item.learner_department ? ` (${item.learner_department})` : ""}
                        </Text>
                      </View>
                    </View>
                  </View>

                  <View
                    style={[
                      styles.statusBadge,
                      item.status === "pending"
                        ? styles.badgePending
                        : item.status === "accepted"
                        ? styles.badgeAccepted
                        : item.status === "completed"
                        ? styles.badgeCompleted
                        : styles.badgeDeclined,
                    ]}
                  >
                    <Text
                      style={[
                        styles.statusBadgeText,
                        item.status === "pending"
                          ? styles.statusTextPending
                          : item.status === "accepted"
                          ? styles.statusTextAccepted
                          : item.status === "completed"
                          ? styles.statusTextCompleted
                          : styles.statusTextDeclined,
                      ]}
                    >
                      {item.status === "accepted" && item.started_at ? "IN PROGRESS" : item.status.toUpperCase()}
                    </Text>
                  </View>
                </View>

                {/* Session Meta */}
                <View style={styles.metaRow}>
                  <Text style={styles.metaItem}>🗓️ {formatSessionTime(item.scheduled_at)}</Text>
                  <Text style={styles.metaItem}>⏱️ {item.duration_minutes} mins</Text>
                  <Text style={styles.metaItem}>
                    {item.meeting_mode === "on_campus" ? "🏫 On Campus" : "💻 Online"}
                  </Text>
                </View>

                {/* Location / Link */}
                <View style={styles.locationBox}>
                  <Text style={styles.locationLabel}>
                    {item.meeting_mode === "on_campus" ? "📍 Location:" : "🔗 Platform/Link:"}
                  </Text>
                  <Text style={styles.locationVal}>
                    {item.meeting_mode === "online" ? item.meeting_link || "No meeting link yet" : item.location_or_link}
                  </Text>
                  {item.meeting_mode === "online" && item.meeting_link ? (
                    <Pressable onPress={() => void Linking.openURL(item.meeting_link!)} hitSlop={6}>
                      <Text style={[styles.locationVal, { color: appColors.primary, fontWeight: "700" }]}>Join meeting</Text>
                    </Pressable>
                  ) : null}
                  {item.meeting_mode === "online" && item.status === "accepted" && !item.started_at ? (
                    <Pressable onPress={() => setLinkSession({ session: item, thenStart: false })} hitSlop={6}>
                      <Text style={[styles.locationVal, { color: appColors.primary, fontWeight: "700" }]}>
                        {item.meeting_link ? "Change link" : "Add meeting link"}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>

                {/* Notes */}
                {item.notes ? (
                  <View style={styles.notesBox}>
                    <Text style={styles.notesLabel}>Notes / Topics:</Text>
                    <Text style={styles.notesText}>{item.notes}</Text>
                  </View>
                ) : null}

                {/* How other providers rated this learner (tutor view of a request) */}
                {!isLearner && item.status === "pending" ? (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 8 }}>
                    <Text style={styles.partnerText}>Learner rating:</Text>
                    <StudentRatingBadge rating={item.learner_rating} />
                  </View>
                ) : null}

                {/* Both sides' ratings, labelled by role (tutor / learner) */}
                {item.status === "completed" ? <RatingPair ratings={item.ratings} /> : null}

                {/* Action Buttons */}
                <View style={styles.cardActions}>
                  {/* Chat button for accepted or completed sessions */}
                  {(item.status === "accepted" || item.status === "completed") && (
                    <Pressable
                      style={styles.chatBtn}
                      onPress={() => router.push(`/(app)/tutoring/chat/${item.id}`)}
                    >
                      <View style={{ flexDirection: "row", alignItems: "center" }}>
                        <MaterialCommunityIcons name="chat-outline" size={15} color={appColors.primary} style={{ marginRight: 4 }} />
                        <Text style={styles.chatBtnText}>Session Chat</Text>
                      </View>
                    </Pressable>
                  )}

                  {/* Tutor incoming request actions: Accept / Decline */}
                  {!isLearner && item.status === "pending" && (
                    <View style={styles.btnRow}>
                      <Pressable
                        style={styles.acceptBtn}
                        onPress={() => confirmAction("Accept Session?", "Are you sure you want to accept this tutoring session request?", () => handleStatusChange(item.id, "accepted"), "Accept")}
                      >
                        <View style={{ flexDirection: "row", alignItems: "center" }}>
                          <MaterialCommunityIcons name="check" size={14} color={appColors.white} style={{ marginRight: 3 }} />
                          <Text style={styles.acceptBtnText}>Accept</Text>
                        </View>
                      </Pressable>
                      <Pressable
                        style={styles.declineBtn}
                        onPress={() => confirmAction("Decline Session?", "Are you sure you want to decline this tutoring session request?", () => handleStatusChange(item.id, "declined"), "Decline", true)}
                      >
                        <View style={{ flexDirection: "row", alignItems: "center" }}>
                          <MaterialCommunityIcons name="close" size={14} color={appColors.danger} style={{ marginRight: 3 }} />
                          <Text style={styles.declineBtnText}>Decline</Text>
                        </View>
                      </Pressable>
                    </View>
                  )}

                  {/* Student can cancel until the tutor starts the session (pending or accepted) */}
                  {isLearner && (item.status === "pending" || (item.status === "accepted" && !item.started_at)) && (
                    <Pressable
                      style={styles.cancelBtn}
                      onPress={() => handleStatusChange(item.id, "cancelled")}
                    >
                      <Text style={styles.cancelBtnText}>Cancel Request</Text>
                    </Pressable>
                  )}

                  {/* Start session (tutor or learner): opens 15 minutes before the scheduled time */}
                  {item.status === "accepted" && !item.started_at && (() => {
                    const opensAt = new Date(item.scheduled_at).getTime() - 15 * 60 * 1000;
                    const canStart = Date.now() >= opensAt;
                    return (
                      <View style={{ alignItems: "flex-start", gap: 4 }}>
                        <Pressable
                          style={[styles.completeBtn, { backgroundColor: appColors.success, borderColor: appColors.success }, !canStart && { opacity: 0.45 }]}
                          disabled={!canStart}
                          onPress={() =>
                            item.meeting_mode === "online" && !item.meeting_link
                              ? setLinkSession({ session: item, thenStart: true })
                              : confirmAction("Start session?", "The other participant will be notified that the session has started.", () => handleStatusChange(item.id, "started", item), "Start")
                          }
                        >
                          <View style={{ flexDirection: "row", alignItems: "center" }}>
                            <MaterialCommunityIcons name="play-circle-outline" size={15} color={appColors.white} style={{ marginRight: 4 }} />
                            <Text style={[styles.completeBtnText, { color: appColors.white }]}>Start Session</Text>
                          </View>
                        </Pressable>
                        {!canStart ? (
                          <Text style={styles.metaItem}>You can start 15 minutes before {formatSessionTime(item.scheduled_at)}.</Text>
                        ) : null}
                      </View>
                    );
                  })()}

                  {/* Complete session button: only after half the session duration has elapsed */}
                  {item.status === "accepted" && item.started_at ? (() => {
                    const durationMins = item.duration_minutes || 60;
                    const halfMins = Math.floor(durationMins / 2);
                    const canEndAt = new Date(item.started_at).getTime() + (durationMins / 2) * 60 * 1000;
                    const canEnd = nowMs >= canEndAt;
                    const minsLeft = Math.max(1, Math.ceil((canEndAt - nowMs) / 60000));
                    return (
                      <View style={{ alignItems: "flex-start", gap: 4 }}>
                        <Pressable
                          style={[styles.completeBtn, !canEnd && { opacity: 0.45 }]}
                          disabled={!canEnd}
                          onPress={() => handleStatusChange(item.id, "completed", item)}
                        >
                          <View style={{ flexDirection: "row", alignItems: "center" }}>
                            <MaterialCommunityIcons name="check-circle-outline" size={15} color={appColors.white} style={{ marginRight: 4 }} />
                            <Text style={styles.completeBtnText}>Mark Completed</Text>
                          </View>
                        </Pressable>
                        {!canEnd ? (
                          <Text style={styles.metaItem}>
                            Can end after half time ({halfMins}m) ? {minsLeft}m left
                          </Text>
                        ) : null}
                      </View>
                    );
                  })() : null}

                  {/* Tutor reviews / reports the learner after a completed session */}
                  {!isLearner && item.status === "completed" && !item.ratings?.some((r) => r.label.toLowerCase().includes("tutor")) && (
                    <Pressable style={styles.rateBtn} onPress={() => setReviewLearnerSession(item)}>
                      <View style={{ flexDirection: "row", alignItems: "center" }}>
                        <MaterialCommunityIcons name="account-star-outline" size={15} color={appColors.icon} style={{ marginRight: 4 }} />
                        <Text style={styles.rateBtnText}>Rate Learner</Text>
                      </View>
                    </Pressable>
                  )}

                  {/* Rate tutor button for student if completed and not reviewed */}
                  {isLearner && item.status === "completed" && !item.review && (
                    <Pressable
                      style={styles.rateBtn}
                      onPress={() => setRatingSession(item)}
                    >
                      <View style={{ flexDirection: "row", alignItems: "center" }}>
                        <MaterialCommunityIcons name="star-outline" size={15} color={appColors.icon} style={{ marginRight: 4 }} />
                        <Text style={styles.rateBtnText}>Rate Tutor</Text>
                      </View>
                    </Pressable>
                  )}
                </View>
              </View>
            );
          }}
        />
      )}

      {linkSession && (
        <MeetingLinkModal
          session={linkSession.session}
          onClose={() => setLinkSession(null)}
          onSaved={(updated) => {
            const startNow = linkSession.thenStart;
            setLinkSession(null);
            void loadSessions(true);
            if (startNow) void handleStatusChange(updated.id, "started", updated);
          }}
        />
      )}

      {reviewLearnerSession && (
        <RateStudentModal
          visible
          onClose={() => {
            setReviewLearnerSession(null);
            void loadSessions(true);
          }}
          studentId={reviewLearnerSession.learner_id}
          studentName={reviewLearnerSession.learner_name}
          source="tutoring"
          sourceId={reviewLearnerSession.id}
          subject={reviewLearnerSession.subject_or_skill}
        />
      )}

      {/* Rating Modal */}
      {ratingSession && (
        <RateTutorModal
          visible={Boolean(ratingSession)}
          session={ratingSession}
          onClose={() => setRatingSession(null)}
          onSuccess={() => {
            setRatingSession(null);
            void loadSessions(true);
            void pollSummary();
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: appColors.background,
  },
  topNavBar: {
    borderTopWidth: headerGrow,
    borderTopColor: appColors.headerBg,
    backgroundColor: appColors.headerBg,
    paddingHorizontal: 20,
    paddingBottom: 8 + headerGrow,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  navBackBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: appColors.headerControlBg,
    borderWidth: 1,
    borderColor: appColors.headerControlBorder,
    alignItems: "center",
    justifyContent: "center",
  },
  topNavTitle: {
    fontSize: 17,
    fontWeight: "900",
    color: appColors.onHeader,
    letterSpacing: -0.3,
  },
  tabsRow: {
    flexDirection: "row",
    backgroundColor: appColors.white,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 6,
    borderBottomWidth: 1,
    borderBottomColor: appColors.border,
  },
  tabBtn: {
    flex: 1,
    height: 38,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: appColors.border,
    paddingHorizontal: 4,
  },
  tabBtnActive: {
    backgroundColor: appColors.primary,
  },
  tabContentRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },
  tabBtnText: {
    fontSize: 12,
    fontWeight: "700",
    color: appColors.textSecondary,
    textAlign: "center",
    includeFontPadding: false,
  },
  tabBtnTextActive: {
    color: appColors.gold,
    fontWeight: "800",
  },
  loadingContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: appColors.background,
  },
  loadingText: {
    marginTop: 10,
    fontSize: 14,
    color: appColors.textSecondary,
  },
  listContent: {
    padding: 16,
    gap: 14,
  },
  sessionCard: {
    backgroundColor: appColors.white,
    borderRadius: 16,
    padding: 18,
    borderWidth: 1,
    borderColor: appColors.border,
    shadowColor: appColors.text,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 8,
    elevation: 1,
  },
  cardHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    marginBottom: 12,
  },
  subjectTitle: {
    fontSize: 16,
    fontWeight: "900",
    color: appColors.text,
    letterSpacing: -0.2,
    marginBottom: 3,
  },
  partnerText: {
    fontSize: 12,
    color: appColors.textSecondary,
    fontWeight: "500",
  },
  statusBadge: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "flex-start",
  },
  badgePending: {
    backgroundColor: appColors.surfaceMuted,
  },
  badgeAccepted: {
    backgroundColor: appColors.surfaceMuted,
  },
  badgeCompleted: {
    backgroundColor: appColors.surfaceMuted,
  },
  badgeDeclined: {
    backgroundColor: appColors.dangerBg,
  },
  statusBadgeText: {
    fontSize: 10,
    fontWeight: "800",
    textAlign: "center",
    includeFontPadding: false,
  },
  statusTextPending: {
    color: appColors.icon,
  },
  statusTextAccepted: {
    color: appColors.primary,
  },
  statusTextCompleted: {
    color: appColors.primary,
  },
  statusTextDeclined: {
    color: appColors.red800,
  },
  metaRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
    backgroundColor: appColors.background,
    padding: 12,
    borderRadius: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: appColors.border,
  },
  metaItem: {
    fontSize: 11,
    color: appColors.textSecondary,
    fontWeight: "600",
  },
  locationBox: {
    flexDirection: "row",
    marginBottom: 8,
  },
  locationLabel: {
    fontSize: 12,
    fontWeight: "800",
    color: appColors.text,
    marginRight: 4,
  },
  locationVal: {
    fontSize: 12,
    color: appColors.textSecondary,
    flex: 1,
  },
  notesBox: {
    marginTop: 4,
    backgroundColor: appColors.background,
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: appColors.border,
  },
  notesLabel: {
    fontSize: 11,
    fontWeight: "700",
    color: appColors.textSecondary,
    marginBottom: 2,
  },
  notesText: {
    fontSize: 12,
    color: appColors.textSecondary,
    lineHeight: 16,
  },
  reviewSnippet: {
    marginTop: 8,
    paddingVertical: 9,
    paddingHorizontal: 12,
    backgroundColor: appColors.amber50,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: appColors.amber200,
  },
  reviewSnippetHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  reviewLeftGroup: {
    flexDirection: "row",
    alignItems: "center",
  },
  reviewStarsRow: {
    flexDirection: "row",
    alignItems: "center",
    marginRight: 6,
  },
  reviewScoreText: {
    fontSize: 13,
    fontWeight: "700",
    color: appColors.amber700,
  },
  reviewBadgeTag: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: appColors.warningBg,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: appColors.amber200,
  },
  reviewBadgeText: {
    fontSize: 11,
    fontWeight: "700",
    color: appColors.onSecondaryContainer,
    letterSpacing: 0.1,
  },
  reviewComment: {
    marginTop: 7,
    paddingTop: 7,
    borderTopWidth: 1,
    borderTopColor: appColors.amber200,
    fontSize: 12,
    fontStyle: "italic",
    color: appColors.amber900,
    lineHeight: 16,
  },
  cardActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
    marginTop: 12,
    alignItems: "center",
    borderTopWidth: 1,
    borderTopColor: appColors.border,
    paddingTop: 12,
  },
  chatBtn: {
    flex: 1,
    minWidth: 120,
    backgroundColor: appColors.primary,
    minHeight: 40,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  chatBtnText: {
    color: appColors.gold,
    fontSize: 13,
    fontWeight: "800",
  },
  btnRow: {
    flex: 1,
    flexDirection: "row",
    gap: 8,
  },
  acceptBtn: {
    flex: 1,
    backgroundColor: appColors.primary,
    minHeight: 40,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  acceptBtnText: {
    color: appColors.gold,
    fontSize: 13,
    fontWeight: "800",
  },
  declineBtn: {
    backgroundColor: appColors.dangerBg,
    minHeight: 40,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  declineBtnText: {
    color: appColors.red700,
    fontSize: 13,
    fontWeight: "700",
  },
  cancelBtn: {
    backgroundColor: appColors.border,
    minHeight: 40,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  cancelBtnText: {
    color: appColors.textSecondary,
    fontSize: 13,
    fontWeight: "700",
  },
  completeBtn: {
    backgroundColor: appColors.surfaceMuted,
    borderWidth: 1,
    borderColor: appColors.border,
    minHeight: 40,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  completeBtnText: {
    color: appColors.primary,
    fontSize: 13,
    fontWeight: "700",
  },
  rateBtn: {
    flex: 1,
    minWidth: 120,
    backgroundColor: appColors.gold,
    minHeight: 40,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  rateBtnText: {
    color: appColors.black,
    fontSize: 13,
    fontWeight: "800",
  },
  emptyContainer: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 60,
    paddingHorizontal: 20,
  },
  emptyIconCircle: {
    width: 72,
    height: 72,


    justifyContent: "center",
    alignItems: "center",
    marginBottom: 16,


  },
  emptyTitle: {
    fontSize: 17,
    fontWeight: "800",
    color: appColors.text,
  },
  emptySubtitle: {
    fontSize: 13,
    color: appColors.textSecondary,
    textAlign: "center",
    marginTop: 4,
    lineHeight: 18,
  },
});
