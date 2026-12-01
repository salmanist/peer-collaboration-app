import { colors as appColors, headerGrow } from "../../../core/ui/theme";
import { LoadingSkeleton } from "../../../core/components/LoadingSkeleton";
import { Text, TextInput } from "../../../core/ui/AppText";
import { AdminModulePanel } from "./AdminModulePanel";
import { WarningChip } from "./WarningChip";
import { RatingPair } from "../../reports/presentation/RatingPair";
import { AdminReportsPanel } from "./AdminReportsPanel";
import { AdminAuditPanel } from "./AdminAuditPanel";
import { signOut } from "../../../core/auth/signOut";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  Linking,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StatusBar,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useSessionStore } from "../../../core/auth/session";
import { AdminOverviewSkeleton } from "../../../core/components/Skeleton";
import { ImageSourceModal } from "../../../core/components/ImageSourceModal";
import { NotificationBellButton } from "../../../core/components/NotificationBellButton";
import { ProfileAvatar } from "../../../core/components/ProfilePhoto";
import { PasswordInput } from "../../../core/components/PasswordInput";
import { confirmAction } from "../../../core/ui/confirmAction";
import { API_BASE_URL } from "../../../core/network/apiClient";
import {
  AdminCourseItem,
  AdminDepartmentItem,
  AdminListingItem,
  AdminLostFoundItem,
  AdminMetrics,
  AdminPendingSummary,
  AdminRequestItem,
  AdminReviewItem,
  AdminSessionItem,
  AdminSkillItem,
  AdminTutorItem,
  AdminUserItem,
  createAdminCatalogItem,
  deleteAdminCatalogItem,
  deleteAdminLostFoundItem,
  deleteAdminMarketplaceItem,
  deleteAdminTutoring,
  fetchAdminCatalog,
  fetchAdminLostFound,
  fetchAdminMarketplace,
  fetchAdminOverview,
  fetchAdminPendingSummary,
  fetchAdminTutoring,
  fetchAdminUsers,
  updateAdminCatalogItem,
  updateAdminLostFoundItem,
  updateAdminMarketplaceItem,
  updateAdminTutoring,
  changeAdminPassword,
  deleteAdminUser,
  updateAdminUser,
} from "../data/adminApi";
import { useCampusNotificationStore } from "../../notifications/useCampusNotificationStore";
import { CampusNotificationItem } from "../../notifications/data/notificationsApi";

type AdminTab = "overview" | "broadcasts" | "marketplace" | "lost_found" | "tutoring" | "catalog" | "users" | "printing" | "library" | "rides" | "reports" | "audit";

export function AdminCenterScreen() {
  const insets = useSafeAreaInsets();
  const user = useSessionStore((state) => state.user);
  const isHydrated = useSessionStore((state) => state.isHydrated);
  const updateUser = useSessionStore((state) => state.updateUser);
  const setAccessToken = useSessionStore((state) => state.setAccessToken);
  const handleSignOut = async () => {
    await signOut();
    router.replace("/(auth)/login");
  };

  const isAdmin = user?.role === "admin"; // UI only; every admin API call is authorised again by the server

  const [activeTab, setActiveTab] = useState<AdminTab>("overview");
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  // Data states
  const [metrics, setMetrics] = useState<AdminMetrics | null>(null);
  const [pendingSummary, setPendingSummary] = useState<AdminPendingSummary | null>(null);
  const [listings, setListings] = useState<AdminListingItem[]>([]);
  const [requests, setRequests] = useState<AdminRequestItem[]>([]);
  const [lostFoundItems, setLostFoundItems] = useState<AdminLostFoundItem[]>([]);
  const [tutors, setTutors] = useState<AdminTutorItem[]>([]);
  const [tutorFilter, setTutorFilter] = useState<"all" | "warned" | "disabled">("all");
  const isWarnedTutor = (t: AdminTutorItem) => (t.warnings ?? 0) > 0 || (t.pending_reports ?? 0) > 0;
  const [rejectingTutorId, setRejectingTutorId] = useState<number | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [suspendingTutorId, setSuspendingTutorId] = useState<number | null>(null);
  const [suspendReason, setSuspendReason] = useState("");
  const [sessions, setSessions] = useState<AdminSessionItem[]>([]);
  const [reviews, setReviews] = useState<AdminReviewItem[]>([]);
  const [users, setUsers] = useState<AdminUserItem[]>([]);

  // Catalog Data states (Courses, Skills, Departments)
  const [departments, setDepartments] = useState<AdminDepartmentItem[]>([]);
  const [courses, setCourses] = useState<AdminCourseItem[]>([]);
  const [skills, setSkills] = useState<AdminSkillItem[]>([]);

  // Sub-tabs
  const [tutoringSubTab, setTutoringSubTab] = useState<"tutors" | "sessions" | "reviews">("tutors");

  // Notification deep link (?tab=tutoring&sub=tutors): selected now, shown as soon as the password check passes.
  const { tab: linkTab, sub: linkSub } = useLocalSearchParams<{ tab?: string; sub?: string }>();
  useEffect(() => {
    const tabs: AdminTab[] = ["overview", "broadcasts", "marketplace", "lost_found", "tutoring", "catalog", "users", "printing", "library", "rides", "reports", "audit"];
    if (linkTab && (tabs as string[]).includes(linkTab)) setActiveTab(linkTab as AdminTab);
    if (linkSub === "tutors" || linkSub === "sessions" || linkSub === "reviews") setTutoringSubTab(linkSub);
  }, [linkTab, linkSub]);
  const [marketplaceSubTab, setMarketplaceSubTab] = useState<"listings" | "requests">("listings");
  const [catalogSubTab, setCatalogSubTab] = useState<"courses" | "skills" | "departments">("courses");

  // Modal State for Add / Edit
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<"add" | "edit">("add");
  const [modalTarget, setModalTarget] = useState<"course" | "skill" | "department">("course");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [formField1, setFormField1] = useState(""); // code / name
  const [formField2, setFormField2] = useState(""); // title / category / short_name
  const [formDeptId, setFormDeptId] = useState<number | null>(null);
  const [formDesc, setFormDesc] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  // User Password Edit Modal state
  const [passwordModalUser, setPasswordModalUser] = useState<AdminUserItem | null>(null);
  const [extendMenuUser, setExtendMenuUser] = useState<AdminUserItem | null>(null);
  const [newUserPassword, setNewUserPassword] = useState("");
  const [isSavingUserPassword, setIsSavingUserPassword] = useState(false);
  const [adminPwModalOpen, setAdminPwModalOpen] = useState(false);
  const [adminCurPw, setAdminCurPw] = useState("");
  const [adminNewPw, setAdminNewPw] = useState("");
  const [adminConfirmPw, setAdminConfirmPw] = useState("");
  const [isChangingAdminPw, setIsChangingAdminPw] = useState(false);

  // Broadcast Notification states
  const [bTitle, setBTitle] = useState("");
  const [bMessage, setBMessage] = useState("");
  const [bCategory, setBCategory] = useState<
    "general" | "enrollment" | "results" | "sessions" | "events" | "urgent"
  >("general");
  const [bPriority, setBPriority] = useState<"normal" | "high" | "urgent">("normal");
  const [bIsHighlight, setBIsHighlight] = useState(false);
  const [bImage, setBImage] = useState<{ uri: string; name?: string; type?: string } | null>(null);
  const [isImagePickerOpen, setIsImagePickerOpen] = useState(false);
  const [isPostingBroadcast, setIsPostingBroadcast] = useState(false);
  const [previewImageUri, setPreviewImageUri] = useState<string | null>(null);
  const [brokenImageUris, setBrokenImageUris] = useState<string[]>([]); // files that no longer exist in storage

  function getImageUrl(imagePath: string | null | undefined) {
    if (!imagePath) return null;
    if (imagePath.startsWith("http://") || imagePath.startsWith("https://")) {
      try {
        const url = new URL(imagePath);
        // Only re-point links that name this dev machine; signed cloud-storage URLs must be used exactly as given.
        if (!["localhost", "127.0.0.1", "0.0.0.0"].includes(url.hostname)) return imagePath;
        if (url.hostname === "localhost" || url.hostname === "127.0.0.1") {
          const backendUrl = new URL(API_BASE_URL);
          return `${backendUrl.protocol}//${backendUrl.host}${url.pathname}${url.search}`;
        }
        return imagePath;
      } catch {
        return imagePath;
      }
    }
    const host = API_BASE_URL.replace(/\/api\/?$/, "");
    return `${host}${imagePath.startsWith("/") ? "" : "/"}${imagePath}`;
  }

  const adminBroadcasts = useCampusNotificationStore((state) => state.adminBroadcasts);
  const fetchAdminBroadcasts = useCampusNotificationStore((state) => state.fetchAdminBroadcasts);
  const createBroadcast = useCampusNotificationStore((state) => state.createBroadcast);
  const deleteBroadcast = useCampusNotificationStore((state) => state.deleteBroadcast);
  const toggleBroadcastHighlight = useCampusNotificationStore((state) => state.toggleBroadcastHighlight);

  const loadData = useCallback(async (isPullToRefresh = false) => {
    if (!isAdmin) return;
    if (isPullToRefresh) setIsRefreshing(true);
    else setIsLoading(true);

    try {
      void fetchAdminBroadcasts();
      const [overviewRes, pendingRes, marketRes, lfRes, tutorRes, usersRes, catalogRes] = await Promise.allSettled([
        fetchAdminOverview(),
        fetchAdminPendingSummary(),
        fetchAdminMarketplace(),
        fetchAdminLostFound(),
        fetchAdminTutoring(),
        fetchAdminUsers(),
        fetchAdminCatalog(),
      ]);

      if (overviewRes.status === "fulfilled") setMetrics(overviewRes.value.metrics);
      if (pendingRes.status === "fulfilled") setPendingSummary(pendingRes.value);
      if (marketRes.status === "fulfilled") {
        setListings(marketRes.value.listings);
        setRequests(marketRes.value.requests);
      }
      if (lfRes.status === "fulfilled") setLostFoundItems(lfRes.value.items);
      if (tutorRes.status === "fulfilled") {
        setTutors(tutorRes.value.tutors);
        setSessions(tutorRes.value.sessions);
        setReviews(tutorRes.value.reviews);
      }
      if (usersRes.status === "fulfilled") setUsers(usersRes.value.users);
      if (catalogRes.status === "fulfilled") {
        setDepartments(catalogRes.value.departments);
        setCourses(catalogRes.value.courses);
        setSkills(catalogRes.value.skills);
      }
    } catch (err) {
      console.error("Failed to load admin data", err);
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    if (isAdmin) void loadData();
  }, [isAdmin, loadData]);

  // Keep pending approval badges live across all modules (Projects, Notes, Tutors, Printers, Drivers, Reports).
  useEffect(() => {
    if (!isAdmin) return;
    fetchAdminPendingSummary().then(setPendingSummary).catch(() => {});
    const timer = setInterval(() => {
      fetchAdminPendingSummary().then(setPendingSummary).catch(() => {});
    }, 15000);
    return () => clearInterval(timer);
  }, [isAdmin, activeTab]);

  const topOffset = Math.max(insets.top, Platform.OS === "android" ? (StatusBar.currentHeight || 28) : 20);

  // Still hydrating session
  if (!isHydrated) {
    return (
      <View style={[styles.container, { paddingTop: topOffset, paddingBottom: insets.bottom }]}>
        <View style={styles.loadingContainer}>
          <LoadingSkeleton variant="form" />
          <Text style={styles.loadingText}>Verifying session...</Text>
        </View>
      </View>
    );
  }

  // Access check guard
  if (!isAdmin) {
    return (
      <View style={[styles.container, { paddingBottom: insets.bottom }]}>
        <View style={[styles.topNav, { paddingTop: topOffset }]}>
          <Pressable style={styles.navBackBtn} accessibilityLabel="Sign out" onPress={() => void handleSignOut()}>
            <MaterialCommunityIcons name="logout" size={20} color={appColors.onHeader} />
          </Pressable>
          <Text style={styles.topNavTitle}>Access Denied</Text>
          <View style={styles.navSpacer} />
        </View>
        <View style={styles.accessDeniedCard}>
          <MaterialCommunityIcons name="shield-lock-outline" size={64} color={appColors.danger} />
          <Text style={styles.accessDeniedTitle}>Admin Privileges Required</Text>
          <Text style={styles.accessDeniedSub}>
            This portal is restricted to the platform administrator.
          </Text>
          <Pressable style={styles.backHomeBtn} onPress={() => void handleSignOut()}>
            <Text style={styles.backHomeBtnText}>Sign out</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  // Image the user uploaded with a listing / lost-and-found post; tap to view it full size.
  const renderUploadedImage = (path: string | null | undefined) => {
    const uri = getImageUrl(path);
    if (!uri || brokenImageUris.includes(uri)) return null;
    return (
      <Pressable style={styles.uploadedImageWrap} onPress={() => setPreviewImageUri(uri)} accessibilityLabel="View uploaded photo">
        <Image source={{ uri }} style={styles.uploadedImage} resizeMode="cover" onError={() => setBrokenImageUris((prev) => [...prev, uri])} />
        <View style={styles.uploadedImageHint}>
          <MaterialCommunityIcons name="magnify-plus-outline" size={14} color={appColors.white} />
        </View>
      </Pressable>
    );
  };

  // KPI cards jump to the matching Admin Center tab (and sub-tab, where there is one).
  const openTab = (tab: AdminTab, sub?: "tutors" | "sessions" | "reviews") => {
    setActiveTab(tab);
    setSearchQuery("");
    if (sub) setTutoringSubTab(sub);
  };

  // Action Handlers
  const handleUpdateListingStatus = async (id: number, status: string) => {
    try {
      await updateAdminMarketplaceItem("listing", id, { status });
      setListings((prev) => prev.map((l) => (l.id === id ? { ...l, status } : l)));
    } catch {
      Alert.alert("Error", "Failed to update listing status");
    }
  };

  const handleDeleteListing = (id: number) => {
    Alert.alert("Delete Listing", "Are you sure you want to permanently delete this listing?", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          try {
            await deleteAdminMarketplaceItem("listing", id);
            setListings((prev) => prev.filter((l) => l.id !== id));
          } catch {
            Alert.alert("Error", "Failed to delete listing");
          }
        },
      },
    ]);
  };

  const handleUpdateRequestStatus = async (id: number, status: string) => {
    try {
      await updateAdminMarketplaceItem("request", id, { status });
      setRequests((prev) => prev.map((r) => (r.id === id ? { ...r, status } : r)));
    } catch {
      Alert.alert("Error", "Failed to update request status");
    }
  };

  const handleDeleteRequest = (id: number) => {
    Alert.alert("Delete Request", "Are you sure you want to permanently delete this request?", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          try {
            await deleteAdminMarketplaceItem("request", id);
            setRequests((prev) => prev.filter((r) => r.id !== id));
          } catch {
            Alert.alert("Error", "Failed to delete request");
          }
        },
      },
    ]);
  };

  const handleUpdateSessionStatus = async (id: number, status: string) => {
    try {
      await updateAdminTutoring("session", id, { status });
      setSessions((prev) => prev.map((s) => (s.id === id ? { ...s, status } : s)));
    } catch {
      Alert.alert("Error", "Failed to update session status");
    }
  };

  const handleDeleteSession = (id: number) => {
    Alert.alert("Delete Session", "Are you sure you want to permanently delete this tutoring session request?", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          try {
            await deleteAdminTutoring("session", id);
            setSessions((prev) => prev.filter((s) => s.id !== id));
          } catch {
            Alert.alert("Error", "Failed to delete session");
          }
        },
      },
    ]);
  };

  const handleUpdateLostFoundStatus = async (id: number, status: string) => {
    try {
      await updateAdminLostFoundItem(id, { status });
      setLostFoundItems((prev) => prev.map((item) => (item.id === id ? { ...item, status } : item)));
    } catch {
      Alert.alert("Error", "Failed to update item status");
    }
  };

  const handleDeleteLostFoundItem = (id: number) => {
    Alert.alert("Delete Item", "Are you sure you want to permanently delete this notice?", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          try {
            await deleteAdminLostFoundItem(id);
            setLostFoundItems((prev) => prev.filter((item) => item.id !== id));
          } catch {
            Alert.alert("Error", "Failed to delete notice");
          }
        },
      },
    ]);
  };

  // Disable = hidden from students, upcoming sessions cancelled, tutor told why; only an admin can lift it.
  const handleTutorDisabling = (tutor: AdminTutorItem) => {
    if (!tutor.admin_suspended) {
      setSuspendingTutorId(tutor.id);
      setSuspendReason("");
      return;
    }
    confirmAction("Re-enable Tutor?", "The tutor profile becomes visible again and the tutor is notified.", async () => {
      try {
        await updateAdminTutoring("tutor", tutor.id, { decision: "unsuspend" });
        setTutors((prev) => prev.map((t) => (t.id === tutor.id ? { ...t, is_active: true, admin_suspended: false, suspension_reason: "" } : t)));
      } catch {
        Alert.alert("Error", "Failed to re-enable the tutor");
      }
    }, "Re-enable", false);
  };

  const confirmSuspendTutor = async (id: number) => {
    const reason = suspendReason.trim();
    if (!reason) {
      Alert.alert("Reason required", "Tell the tutor why the profile is being disabled.");
      return;
    }
    try {
      await updateAdminTutoring("tutor", id, { decision: "suspend", reason });
      setTutors((prev) => prev.map((t) => (t.id === id ? { ...t, is_active: false, admin_suspended: true, suspension_reason: reason } : t)));
      setSuspendingTutorId(null);
      setSuspendReason("");
    } catch (err: any) {
      Alert.alert("Error", err?.response?.data?.error || "Failed to disable the tutor");
    }
  };

  const decideTutor = async (id: number, decision: "approve" | "reject", reason = "") => {
    try {
      await updateAdminTutoring("tutor", id, { decision, reason });
      const approved = decision === "approve";
      setTutors((prev) =>
        prev.map((t) =>
          t.id === id
            ? { ...t, is_approved: approved, verification_status: approved ? "approved" : "rejected", rejection_reason: approved ? "" : reason }
            : t,
        ),
      );
      setRejectingTutorId(null);
      setRejectReason("");
      fetchAdminPendingSummary().then(setPendingSummary).catch(() => {});
    } catch {
      Alert.alert("Error", "Failed to save the decision");
    }
  };

  const handleApproveTutor = (id: number) => {
    confirmAction("Approve Tutor?", "The applicant will be notified and can start offering sessions.", () => decideTutor(id, "approve"), "Approve", false);
  };

  const handleRejectTutor = (id: number) => {
    if (!rejectReason.trim()) {
      Alert.alert("Reason required", "Please tell the applicant why they were rejected.");
      return;
    }
    void decideTutor(id, "reject", rejectReason.trim());
  };

  const handleDeleteReview = (id: number) => {
    Alert.alert("Delete Review", "Delete this review and recalculate tutor rating?", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          try {
            await deleteAdminTutoring("review", id);
            setReviews((prev) => prev.filter((r) => r.id !== id));
            void loadData();
          } catch {
            Alert.alert("Error", "Failed to delete review");
          }
        },
      },
    ]);
  };

  // Catalog Handlers (Courses, Skills, Departments)
  const handleOpenAddCatalogModal = (target: "course" | "skill" | "department") => {
    setModalTarget(target);
    setModalMode("add");
    setEditingId(null);
    setFormField1("");
    setFormField2("");
    setFormDeptId(departments[0]?.id || null);
    setFormDesc("");
    setIsModalOpen(true);
  };

  const handleOpenEditCatalogModal = (target: "course" | "skill" | "department", item: any) => {
    setModalTarget(target);
    setModalMode("edit");
    setEditingId(item.id);
    if (target === "course") {
      setFormField1(item.code);
      setFormField2(item.title);
      setFormDeptId(item.department_id);
      setFormDesc(item.description || "");
    } else if (target === "skill") {
      setFormField1(item.name);
      setFormField2(item.category);
    } else if (target === "department") {
      setFormField1(item.name);
      setFormField2(item.short_name || "");
    }
    setIsModalOpen(true);
  };

  const handleSaveCatalogItem = async () => {
    if (!formField1.trim()) {
      Alert.alert("Required", "Please fill in all required fields.");
      return;
    }

    setIsSubmitting(true);
    try {
      if (modalTarget === "department") {
        if (modalMode === "add") {
          const res = await createAdminCatalogItem("department", {
            name: formField1.trim(),
            short_name: formField2.trim(),
          });
          setDepartments((prev) => [...prev, { id: res.id, name: formField1.trim(), short_name: formField2.trim() }]);
        } else if (editingId) {
          await updateAdminCatalogItem("department", editingId, {
            name: formField1.trim(),
            short_name: formField2.trim(),
          });
          setDepartments((prev) =>
            prev.map((d) => (d.id === editingId ? { ...d, name: formField1.trim(), short_name: formField2.trim() } : d))
          );
        }
      } else if (modalTarget === "course") {
        if (!formField2.trim() || !formDeptId) {
          Alert.alert("Required", "Course code, title, and department are required.");
          setIsSubmitting(false);
          return;
        }
        if (modalMode === "add") {
          const res = await createAdminCatalogItem("course", {
            code: formField1.trim(),
            title: formField2.trim(),
            department_id: formDeptId,
            description: formDesc.trim(),
          });
          const dept = departments.find((d) => d.id === formDeptId);
          setCourses((prev) => [
            ...prev,
            {
              id: res.id,
              code: formField1.trim(),
              title: formField2.trim(),
              department_id: formDeptId,
              department_name: dept?.name || "",
              department_short_name: dept?.short_name || "",
              description: formDesc.trim(),
              is_active: true,
            },
          ]);
        } else if (editingId) {
          await updateAdminCatalogItem("course", editingId, {
            code: formField1.trim(),
            title: formField2.trim(),
            department_id: formDeptId,
            description: formDesc.trim(),
          });
          const dept = departments.find((d) => d.id === formDeptId);
          setCourses((prev) =>
            prev.map((c) =>
              c.id === editingId
                ? {
                    ...c,
                    code: formField1.trim(),
                    title: formField2.trim(),
                    department_id: formDeptId,
                    department_name: dept?.name || "",
                    department_short_name: dept?.short_name || "",
                    description: formDesc.trim(),
                  }
                : c
            )
          );
        }
      } else if (modalTarget === "skill") {
        if (!formField2.trim()) {
          Alert.alert("Required", "Skill name and category are required.");
          setIsSubmitting(false);
          return;
        }
        if (modalMode === "add") {
          const res = await createAdminCatalogItem("skill", {
            name: formField1.trim(),
            category: formField2.trim(),
          });
          setSkills((prev) => [...prev, { id: res.id, name: formField1.trim(), category: formField2.trim(), is_active: true }]);
        } else if (editingId) {
          await updateAdminCatalogItem("skill", editingId, {
            name: formField1.trim(),
            category: formField2.trim(),
          });
          setSkills((prev) =>
            prev.map((s) =>
              s.id === editingId ? { ...s, name: formField1.trim(), category: formField2.trim() } : s
            )
          );
        }
      }

      setIsModalOpen(false);
    } catch (err: any) {
      const msg = err?.response?.data?.error || "Failed to save item";
      Alert.alert("Error", msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteCatalogItem = (target: "course" | "skill" | "department", id: number) => {
    Alert.alert(`Delete ${target}`, `Are you sure you want to delete this ${target}?`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          try {
            await deleteAdminCatalogItem(target, id);
            if (target === "course") setCourses((prev) => prev.filter((c) => c.id !== id));
            if (target === "skill") setSkills((prev) => prev.filter((s) => s.id !== id));
            if (target === "department") setDepartments((prev) => prev.filter((d) => d.id !== id));
          } catch {
            Alert.alert("Error", `Failed to delete ${target}`);
          }
        },
      },
    ]);
  };

  const handleToggleCourseActive = async (id: number, current: boolean) => {
    try {
      await updateAdminCatalogItem("course", id, { is_active: !current });
      setCourses((prev) => prev.map((c) => (c.id === id ? { ...c, is_active: !current } : c)));
    } catch {
      Alert.alert("Error", "Failed to update course status");
    }
  };

  const handleToggleSkillActive = async (id: number, current: boolean) => {
    try {
      await updateAdminCatalogItem("skill", id, { is_active: !current });
      setSkills((prev) => prev.map((s) => (s.id === id ? { ...s, is_active: !current } : s)));
    } catch {
      Alert.alert("Error", "Failed to update skill status");
    }
  };

  const handleToggleUserActive = (id: number, currentActive: boolean) => {
    const label = currentActive ? "Deactivate" : "Activate";
    confirmAction(`${label} Account?`, `Are you sure you want to ${label.toLowerCase()} this user's account?`, async () => {
      try {
        await updateAdminUser(id, { is_active: !currentActive });
        setUsers((prev) => prev.map((u) => (u.id === id ? { ...u, is_active: !currentActive } : u)));
      } catch {
        Alert.alert("Error", "Failed to update user status");
      }
    }, label, currentActive);
  };

  const handleSaveUserPassword = async () => {
    if (!passwordModalUser) return;
    if (newUserPassword.length < 8) {
      Alert.alert("Invalid Password", "Password must be at least 8 characters long.");
      return;
    }
    confirmAction("Update Password?", `Are you sure you want to change the password for ${passwordModalUser.email}?`, async () => {
      setIsSavingUserPassword(true);
      try {
        await updateAdminUser(passwordModalUser.id, { new_password: newUserPassword });
        setPasswordModalUser(null);
        setNewUserPassword("");
        Alert.alert("Success", "Student password updated successfully.");
      } catch (err: any) {
        Alert.alert("Error", err?.response?.data?.error || "Failed to update password");
      } finally {
        setIsSavingUserPassword(false);
      }
    }, "Update");
  };

  const isUserAdmin = (u: AdminUserItem) => Boolean(u.is_admin || u.role === "admin" || u.is_staff);

  const showNotice = (title: string, msg: string) => {
    Alert.alert(title, msg);
  };

  const handleExtendStudentSemester = (u: AdminUserItem, kind: "semester" | "summer" = "semester") => {
    const isSummer = kind === "summer";
    const targetSem = isSummer
      ? `${u.next_summer_session || "summer"} (summer semester, until 31 August)`
      : u.next_extension_session || "next semester";
    // Only one extension is active at a time; the new one replaces the old.
    const replaces = u.active_until_session ? ` This replaces their current extension (${u.active_until_session}).` : "";
    confirmAction(
      "Extend Student Access?",
      `Extend ${u.full_name}'s student status through ${targetSem} (for covering an extra/failed subject) and keep their account active?${replaces}`,
      async () => {
        try {
          await updateAdminUser(u.id, isSummer ? { extend_summer: true } : { extend_semester: true });
          const res = await fetchAdminUsers();
          setUsers(res.users);
          showNotice("Access Extended", `${u.full_name} is now active through ${targetSem}.`);
        } catch (err: any) {
          showNotice("Error", err?.response?.data?.error || "Could not extend student access.");
        }
      },
      isSummer ? "Extend to summer" : `Extend to ${targetSem}`,
      false,
    );
  };

  const handleDeleteUser = (u: AdminUserItem) => {
    if (u.id !== user?.id && isUserAdmin(u)) {
      showNotice("Not Allowed", "You cannot delete another administrator's account.");
      return;
    }

    if (u.id === user?.id) {
      const otherAdminsCount = users.filter((item) => item.id !== u.id && isUserAdmin(item)).length;
      if (otherAdminsCount === 0) {
        showNotice("Cannot Delete Account", "You cannot delete your account because you are the only admin.");
        return;
      }
      confirmAction(
        "Delete Your Account?",
        "Are you sure you want to permanently delete your own admin account? You will be signed out immediately.",
        async () => {
          try {
            await deleteAdminUser(u.id);
            await signOut();
            router.replace("/(auth)/login");
          } catch (err: any) {
            showNotice("Error", err?.response?.data?.error || "Failed to delete your account");
          }
        },
        "Delete",
        true,
      );
      return;
    }

    confirmAction(
      "Delete Account?",
      `Are you sure you want to permanently delete ${u.full_name} (${u.email})? This action cannot be undone.`,
      async () => {
        try {
          await deleteAdminUser(u.id);
          setUsers((prev) => prev.filter((item) => item.id !== u.id));
          showNotice("Deleted", "User account deleted successfully.");
        } catch (err: any) {
          showNotice("Error", err?.response?.data?.error || "Failed to delete user account");
        }
      },
      "Delete",
      true,
    );
  };

  return (
    <View style={[styles.container, { paddingBottom: insets.bottom }]}>
      {/* Top Navigation Bar */}
      <View style={[styles.topNav, { paddingTop: topOffset }]}>
        <Pressable style={styles.navBackBtn} accessibilityLabel="Sign out" onPress={() => void handleSignOut()}>
          <MaterialCommunityIcons name="logout" size={20} color={appColors.primary} />
        </Pressable>
        <Text style={styles.topNavTitle}>Admin Center</Text>
        <NotificationBellButton />
      </View>

      {/* Main Tab Navigation Strip */}
      <View style={styles.tabStrip}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabScroll}>
          {[
            { key: "overview", label: "Overview", icon: "view-dashboard-outline" as const },
            { key: "broadcasts", label: "Broadcasts", icon: "bullhorn-outline" as const },
            { key: "marketplace", label: "Marketplace", icon: "storefront-outline" as const },
            { key: "lost_found", label: "Lost & Found", icon: "magnify" as const },
            { key: "tutoring", label: "Peer Tutoring", icon: "school-outline" as const, badge: pendingSummary?.tutoring || 0 },
            { key: "printing", label: "Print Center", icon: "printer" as const, badge: pendingSummary?.printing || 0 },
            { key: "library", label: "Digital Library", icon: "bookshelf" as const, badge: pendingSummary?.library || 0 },
            { key: "rides", label: "Ride Sharing", icon: "car-outline" as const, badge: pendingSummary?.rides || 0 },
            { key: "reports", label: "Reports", icon: "flag-outline" as const, badge: pendingSummary?.reports || 0 },
            { key: "audit", label: "Audit Log", icon: "clipboard-text-clock-outline" as const },
            { key: "catalog", label: "Academics", icon: "book-education-outline" as const },
            { key: "users", label: "Students", icon: "account-group-outline" as const },
          ].map((tab) => {
            const isSelected = activeTab === tab.key;
            return (
              <Pressable
                key={tab.key}
                style={[styles.tabButton, isSelected && styles.tabButtonActive]}
                onPress={() => {
                  setActiveTab(tab.key as AdminTab);
                  setSearchQuery("");
                }}
              >
                <MaterialCommunityIcons
                  name={tab.icon}
                  size={15}
                  color={isSelected ? appColors.gold : appColors.textSecondary}
                  style={{ marginRight: 5 }}
                />
                <Text style={[styles.tabButtonText, isSelected && styles.tabButtonTextActive]}>
                  {tab.label}
                </Text>
                {(tab as any).badge > 0 && (
                  <View style={{ backgroundColor: appColors.danger, borderRadius: 9, minWidth: 18, height: 18, paddingHorizontal: 5, marginLeft: 5, alignItems: "center", justifyContent: "center" }}>
                    <Text style={{ color: appColors.white, fontSize: 10, fontWeight: "800" }}>
                      {(tab as any).badge}
                    </Text>
                  </View>
                )}
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {/* Main Content Area */}
      {isLoading ? (
        <ScrollView style={styles.contentScroll} contentContainerStyle={{ paddingVertical: 10 }}>
          <AdminOverviewSkeleton />
        </ScrollView>
      ) : (
        <ScrollView
          style={styles.contentScroll}
          contentContainerStyle={styles.contentContainer}
          refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={() => void loadData(true)} />}
        >
          {/* TAB 1: OVERVIEW */}
          {(activeTab === "printing" || activeTab === "library" || activeTab === "rides") && (
            <AdminModulePanel
              key={activeTab}
              module={activeTab}
              refreshing={isRefreshing}
              pendingCounts={
                activeTab === "library"
                  ? { projects: pendingSummary?.library_projects || 0, notes: pendingSummary?.library_notes || 0 }
                  : activeTab === "printing"
                  ? { printers: pendingSummary?.printing_printers || 0 }
                  : { profiles: pendingSummary?.rides_profiles || 0 }
              }
              onMutate={() => {
                fetchAdminPendingSummary().then(setPendingSummary).catch(() => {});
              }}
            />
          )}
          {activeTab === "audit" && <AdminAuditPanel />}
          {activeTab === "reports" && (
            <AdminReportsPanel onChanged={() => { fetchAdminPendingSummary().then(setPendingSummary).catch(() => {}); }} />
          )}
          {activeTab === "overview" && metrics && (
            <View style={styles.tabSection}>
              <View style={styles.welcomeBanner}>
                <View style={{ flex: 1 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 4 }}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
                      <MaterialCommunityIcons name="shield-account" size={18} color={appColors.gold} />
                      <Text style={styles.welcomeTitle}>Welcome, {user?.full_name || "Admin"}</Text>
                    </View>
                    <Pressable
                      style={{ flexDirection: "row", alignItems: "center", gap: 5, backgroundColor: appColors.gold, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 }}
                      onPress={() => {
                        setAdminCurPw("");
                        setAdminNewPw("");
                        setAdminConfirmPw("");
                        setAdminPwModalOpen(true);
                      }}
                    >
                      <MaterialCommunityIcons name="key-change" size={14} color={appColors.text} />
                      <Text style={{ color: appColors.text, fontSize: 12, fontWeight: "800" }}>Change Password</Text>
                    </Pressable>
                  </View>
                  <Text style={styles.welcomeSub}>
                    Platform control center for Fello. Manage all listings, notices, sessions, and students.
                  </Text>
                </View>
              </View>

              {(pendingSummary?.total || 0) > 0 && (
                <View style={{ backgroundColor: appColors.white, borderRadius: 14, borderWidth: 1, borderColor: appColors.red200, padding: 14, marginBottom: 14 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
                    <Text style={{ fontSize: 14, fontWeight: "800", color: appColors.text }}>Pending Admin Approvals</Text>
                    <View style={{ backgroundColor: appColors.danger, borderRadius: 10, minWidth: 20, height: 20, paddingHorizontal: 6, alignItems: "center", justifyContent: "center" }}>
                      <Text style={{ color: appColors.white, fontSize: 11, fontWeight: "800" }}>{pendingSummary?.total}</Text>
                    </View>
                  </View>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                    {[
                      { label: "Projects", count: pendingSummary?.library_projects || 0, onPress: () => openTab("library") },
                      { label: "Notes", count: pendingSummary?.library_notes || 0, onPress: () => openTab("library") },
                      { label: "Tutors", count: pendingSummary?.tutoring_tutors || 0, onPress: () => openTab("tutoring", "tutors") },
                      { label: "Printers", count: pendingSummary?.printing_printers || 0, onPress: () => openTab("printing") },
                      { label: "Drivers", count: pendingSummary?.rides_profiles || 0, onPress: () => openTab("rides") },
                      { label: "Reports", count: pendingSummary?.reports || 0, onPress: () => openTab("reports") },
                    ]
                      .filter((item) => item.count > 0)
                      .map((item) => (
                        <Pressable
                          key={item.label}
                          onPress={item.onPress}
                          style={{ flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: appColors.surfaceMuted, borderWidth: 1, borderColor: appColors.border, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 }}
                        >
                          <Text style={{ fontSize: 12.5, fontWeight: "700", color: appColors.primary }}>{item.label}</Text>
                          <View style={{ backgroundColor: appColors.danger, borderRadius: 9, minWidth: 18, height: 18, paddingHorizontal: 5, alignItems: "center", justifyContent: "center" }}>
                            <Text style={{ color: appColors.white, fontSize: 10, fontWeight: "800" }}>{item.count}</Text>
                          </View>
                        </Pressable>
                      ))}
                  </View>
                </View>
              )}

              <Text style={styles.sectionHeaderTitle}>System Metrics & Platform Health</Text>
              <View style={styles.kpiGrid}>
                <Pressable style={styles.kpiCard} accessibilityRole="button" onPress={() => openTab("users")}>
                  <MaterialCommunityIcons name="account-group" size={24} color={appColors.primary} />
                  <Text style={styles.kpiValue}>{metrics.total_students}</Text>
                  <Text style={styles.kpiLabel}>Registered Students</Text>
                  <Text style={styles.kpiSub}>Roster: {metrics.total_roster}</Text>
                </Pressable>

                <Pressable style={styles.kpiCard} accessibilityRole="button" onPress={() => openTab("marketplace")}>
                  <MaterialCommunityIcons name="storefront" size={24} color={appColors.icon} />
                  <Text style={styles.kpiValue}>{metrics.active_listings}</Text>
                  <Text style={styles.kpiLabel}>Active Listings</Text>
                  <Text style={styles.kpiSub}>Total: {metrics.total_listings}</Text>
                </Pressable>

                <Pressable style={styles.kpiCard} accessibilityRole="button" onPress={() => openTab("lost_found")}>
                  <MaterialCommunityIcons name="map-marker-question" size={24} color={appColors.icon} />
                  <Text style={styles.kpiValue}>{metrics.open_lost_found}</Text>
                  <Text style={styles.kpiLabel}>Open Lost & Found</Text>
                  <Text style={styles.kpiSub}>Claims: {metrics.total_claims}</Text>
                </Pressable>

                <Pressable style={styles.kpiCard} accessibilityRole="button" onPress={() => openTab("tutoring", "tutors")}>
                  <MaterialCommunityIcons name="school" size={24} color={appColors.icon} />
                  <Text style={styles.kpiValue}>{metrics.active_tutors}</Text>
                  <Text style={styles.kpiLabel}>Active Tutors</Text>
                  <Text style={styles.kpiSub}>Total: {metrics.total_tutors}</Text>
                </Pressable>

                <Pressable style={styles.kpiCard} accessibilityRole="button" onPress={() => openTab("tutoring", "sessions")}>
                  <MaterialCommunityIcons name="calendar-check" size={24} color={appColors.icon} />
                  <Text style={styles.kpiValue}>{metrics.completed_sessions}</Text>
                  <Text style={styles.kpiLabel}>Completed Sessions</Text>
                  <Text style={styles.kpiSub}>Total: {metrics.total_sessions}</Text>
                </Pressable>

                <Pressable style={styles.kpiCard} accessibilityRole="button" onPress={() => openTab("tutoring", "reviews")}>
                  <MaterialCommunityIcons name="star" size={24} color={appColors.gold} />
                  <Text style={styles.kpiValue}>{metrics.avg_rating} ★</Text>
                  <Text style={styles.kpiLabel}>Average Rating</Text>
                  <Text style={styles.kpiSub}>Reviews: {metrics.total_reviews}</Text>
                </Pressable>
              </View>
            </View>
          )}

          {/* TAB 2: BROADCAST NOTIFICATIONS */}
          {activeTab === "broadcasts" && (
            <View style={styles.tabSection}>
              {/* Notification Composer Card */}
              <View style={styles.broadcastComposerCard}>
                <View style={styles.broadcastHeaderRow}>
                  <View style={styles.broadcastIconBadge}>
                    <MaterialCommunityIcons name="bullhorn-outline" size={20} color={appColors.primary} />
                  </View>
                  <View>
                    <Text style={styles.broadcastCardTitle}>Create Campus Broadcast</Text>
                    <Text style={styles.broadcastCardSub}>
                      Broadcast alerts to students with pop-ups & bell counters
                    </Text>
                  </View>
                </View>

                {/* Title */}
                <Text style={styles.inputLabel}>Notification Title *</Text>
                <TextInput
                  style={styles.textInput}
                  placeholder="e.g., Enrollment is Open / Results Announced / Urgent Alert..."
                  placeholderTextColor={appColors.textMuted}
                  value={bTitle}
                  onChangeText={setBTitle}
                />

                {/* Priority Picker */}
                <Text style={styles.inputLabel}>Priority</Text>
                <View style={styles.priorityPillsRow}>
                  {[
                    { id: "normal", label: "Normal" },
                    { id: "high", label: "High" },
                    { id: "urgent", label: "Urgent" },
                  ].map((pr) => {
                    const isPrSelected = bPriority === pr.id;
                    return (
                      <Pressable
                        key={pr.id}
                        style={[
                          styles.priorityPillBtn,
                          isPrSelected && styles.priorityPillBtnActive,
                        ]}
                        onPress={() => setBPriority(pr.id as any)}
                      >
                        <Text
                          style={[
                            styles.priorityPillBtnText,
                            isPrSelected && styles.priorityPillBtnTextActive,
                          ]}
                        >
                          {pr.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                {/* Campus Highlight Toggle */}
                <Text style={styles.inputLabel}>Campus Highlights</Text>
                <Pressable
                  onPress={() => setBIsHighlight((prev) => !prev)}
                  style={{
                    alignSelf: "flex-start",
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 6,
                    paddingHorizontal: 14,
                    paddingVertical: 8,
                    borderRadius: 10,
                    borderWidth: 1,
                    borderColor: bIsHighlight ? appColors.primary : appColors.border,
                    backgroundColor: bIsHighlight ? appColors.primary : appColors.surfaceMuted,
                    marginBottom: 12,
                  }}
                >
                  <MaterialCommunityIcons
                    name={bIsHighlight ? "star" : "star-outline"}
                    size={16}
                    color={bIsHighlight ? appColors.gold : appColors.textSecondary}
                  />
                  <Text
                    style={{
                      fontSize: 13,
                      fontWeight: "800",
                      color: bIsHighlight ? appColors.gold : appColors.textSecondary,
                    }}
                  >
                    {bIsHighlight ? "Campus Highlight" : "Make Campus Highlight"}
                  </Text>
                </Pressable>

                {/* Message Body */}
                <Text style={styles.inputLabel}>Message Content *</Text>
                <TextInput
                  style={[styles.textInput, styles.textArea]}
                  placeholder="Enter details for the campus notification announcement..."
                  placeholderTextColor={appColors.textMuted}
                  value={bMessage}
                  onChangeText={setBMessage}
                  multiline
                  numberOfLines={4}
                />

                {/* Event / Announcement Photo */}
                <Text style={styles.inputLabel}>Event / Announcement Photo (Optional)</Text>
                {bImage ? (
                  <View style={styles.broadcastImagePreviewWrap}>
                    <Image source={{ uri: bImage.uri }} style={styles.broadcastImagePreview} resizeMode="cover" />
                    <Pressable
                      style={styles.broadcastRemoveImageBtn}
                      onPress={() => setBImage(null)}
                    >
                      <MaterialCommunityIcons name="close-circle" size={16} color={appColors.red500} style={{ marginRight: 4 }} />
                      <Text style={styles.broadcastRemoveImageText}>Remove Photo</Text>
                    </Pressable>
                  </View>
                ) : (
                  <Pressable
                    style={styles.broadcastImagePickerBtn}
                    onPress={() => setIsImagePickerOpen(true)}
                  >
                    <MaterialCommunityIcons name="camera-plus-outline" size={20} color={appColors.primary} style={{ marginRight: 8 }} />
                    <Text style={styles.broadcastImagePickerBtnText}>Add Event Photo (Camera or Gallery)</Text>
                  </Pressable>
                )}

                {/* Send Button */}
                <Pressable
                  style={[
                    styles.broadcastSubmitBtn,
                    isPostingBroadcast && styles.broadcastSubmitBtnDisabled,
                  ]}
                  onPress={async () => {
                    if (!bTitle.trim() || !bMessage.trim()) {
                      Alert.alert("Required", "Please provide both a title and message.");
                      return;
                    }
                    try {
                      setIsPostingBroadcast(true);
                      await createBroadcast({
                        title: bTitle.trim(),
                        message: bMessage.trim(),
                        category: "events",
                        priority: bPriority,
                        image: bImage,
                        is_highlight: bIsHighlight,
                      });
                      setBTitle("");
                      setBMessage("");
                      setBImage(null);
                      setBPriority("normal");
                      setBIsHighlight(false);
                      Alert.alert("Success", "Campus notification published to students!");
                    } catch {
                      Alert.alert("Error", "Failed to broadcast notification.");
                    } finally {
                      setIsPostingBroadcast(false);
                    }
                  }}
                  disabled={isPostingBroadcast}
                >
                  {isPostingBroadcast ? (
                    <ActivityIndicator size="small" color={appColors.gold} />
                  ) : (
                    <>
                      <MaterialCommunityIcons name="send" size={16} color={appColors.gold} style={{ marginRight: 6 }} />
                      <Text style={styles.broadcastSubmitText}>Broadcast to Students</Text>
                    </>
                  )}
                </Pressable>
              </View>

              {/* Past Broadcasts List */}
              <Text style={[styles.sectionHeaderTitle, { marginTop: 20 }]}>
                Campus Broadcast History ({adminBroadcasts.length})
              </Text>

              {adminBroadcasts.length === 0 ? (
                <View style={styles.emptyStateCard}>
                  <Text style={styles.emptyStateText}>No broadcast notifications posted yet.</Text>
                </View>
              ) : (
                adminBroadcasts.map((item) => {
                  const formattedDate = new Date(item.created_at).toLocaleDateString("en-US", {
                    month: "short",
                    day: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  });

                  return (
                    <View key={item.id} style={styles.broadcastItemCard}>
                      <View style={styles.broadcastItemHeader}>
                        <View style={styles.noticeIconWrap}>
                          <MaterialCommunityIcons name="bell-ring-outline" size={12} color={appColors.primary} style={{ marginRight: 4 }} />
                          <Text style={styles.noticeTagText}>Notice</Text>
                        </View>
                        <Text style={styles.broadcastItemDate}>{formattedDate}</Text>
                      </View>

                      <Text style={styles.broadcastItemTitle}>{item.title}</Text>
                      <Text style={styles.broadcastItemMessage}>{item.message}</Text>

                      {item.image ? (
                        <View style={styles.broadcastCardImageWrap}>
                          <Image
                            source={{ uri: getImageUrl(item.image) || "" }}
                            style={styles.broadcastCardImage}
                            resizeMode="cover"
                          />
                        </View>
                      ) : null}

                      <View style={styles.broadcastItemFooter}>
                        <Text style={styles.broadcastAuthorText}>
                          By {item.created_by_name}
                        </Text>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                          <Pressable
                            onPress={() => void toggleBroadcastHighlight(item.id, !item.is_highlight)}
                            style={{
                              flexDirection: "row",
                              alignItems: "center",
                              gap: 5,
                              paddingHorizontal: 10,
                              paddingVertical: 5,
                              borderRadius: 8,
                              borderWidth: 1,
                              borderColor: item.is_highlight ? appColors.primary : appColors.border,
                              backgroundColor: item.is_highlight ? appColors.primary : appColors.surfaceMuted,
                            }}
                          >
                            <MaterialCommunityIcons
                              name={item.is_highlight ? "star" : "star-outline"}
                              size={14}
                              color={item.is_highlight ? appColors.gold : appColors.textSecondary}
                            />
                            <Text
                              style={{
                                fontSize: 11.5,
                                fontWeight: "800",
                                color: item.is_highlight ? appColors.gold : appColors.textSecondary,
                              }}
                            >
                              {item.is_highlight ? "Highlighted" : "Highlight"}
                            </Text>
                          </Pressable>
                          <Pressable
                          style={styles.broadcastDeleteBtn}
                          onPress={() => {
                            Alert.alert("Deactivate Notice", `Deactivate "${item.title}"?`, [
                              { text: "Cancel", style: "cancel" },
                              {
                                text: "Deactivate",
                                style: "destructive",
                                onPress: () => void deleteBroadcast(item.id),
                              },
                            ]);
                          }}
                        >
                          <MaterialCommunityIcons name="trash-can-outline" size={15} color={appColors.red500} />
                          <Text style={styles.broadcastDeleteBtnText}>Deactivate</Text>
                        </Pressable>
                        </View>
                      </View>
                    </View>
                  );
                })
              )}
            </View>
          )}

          {/* TAB 2: MARKETPLACE MODERATION */}
          {activeTab === "marketplace" && (
            <View style={styles.tabSection}>
              {/* Sub tabs */}
              <View style={styles.subTabRow}>
                <Pressable
                  style={[styles.subTabBtn, marketplaceSubTab === "listings" && styles.subTabBtnActive]}
                  onPress={() => setMarketplaceSubTab("listings")}
                >
                  <Text style={[styles.subTabBtnText, marketplaceSubTab === "listings" && styles.subTabBtnTextActive]}>
                    Listings ({listings.length})
                  </Text>
                </Pressable>
                <Pressable
                  style={[styles.subTabBtn, marketplaceSubTab === "requests" && styles.subTabBtnActive]}
                  onPress={() => setMarketplaceSubTab("requests")}
                >
                  <Text style={[styles.subTabBtnText, marketplaceSubTab === "requests" && styles.subTabBtnTextActive]}>
                    Requests ({requests.length})
                  </Text>
                </Pressable>
              </View>

              {/* Search Bar */}
              <View style={styles.searchBar}>
                <MaterialCommunityIcons name="magnify" size={18} color={appColors.textSecondary} style={{ marginRight: 6 }} />
                <TextInput
                  style={styles.searchInput}
                  placeholder="Search item, student name, roll number..."
                  placeholderTextColor={appColors.textMuted}
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                />
              </View>

              {marketplaceSubTab === "listings" ? (
                listings
                  .filter(
                    (item) =>
                      item.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
                      item.owner_name.toLowerCase().includes(searchQuery.toLowerCase()) ||
                      (item.owner_roll_no && item.owner_roll_no.includes(searchQuery))
                  )
                  .map((item) => (
                    <View key={item.id} style={styles.adminCard}>
                      <View style={styles.cardHeader}>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.cardTitle}>{item.title}</Text>
                          <Text style={styles.cardOwner}>
                            By: {item.owner_name} {item.owner_roll_no ? `(Roll #${item.owner_roll_no})` : ""} • {item.owner_email}
                          </Text>
                        </View>
                        <Pressable style={styles.cardDeleteBtn} onPress={() => handleDeleteListing(item.id)}>
                          <MaterialCommunityIcons name="trash-can-outline" size={16} color={appColors.danger} />
                        </Pressable>
                      </View>

                      {renderUploadedImage(item.image)}

                      <View style={styles.cardMetaRow}>
                        <View style={styles.cardMetaPill}>
                          <MaterialCommunityIcons name="tag-outline" size={12} color={appColors.primary} style={{ marginRight: 4 }} />
                          <Text style={styles.cardMetaText}>{item.category}</Text>
                        </View>
                        <View style={styles.cardMetaPill}>
                          <MaterialCommunityIcons name="cash" size={12} color={appColors.primary} style={{ marginRight: 4 }} />
                          <Text style={styles.cardMetaText}>{item.price ? `PKR ${item.price}` : "Free"}</Text>
                        </View>
                        <View style={styles.cardMetaPill}>
                          <MaterialCommunityIcons name="swap-horizontal" size={12} color={appColors.primary} style={{ marginRight: 4 }} />
                          <Text style={styles.cardMetaText}>{item.exchange_type}</Text>
                        </View>
                      </View>

                      <View style={styles.statusActionRow}>
                        <Text style={styles.statusActionLabel}>Status:</Text>
                        {["active", "reserved", "unavailable"].map((st) => (
                          <Pressable
                            key={st}
                            style={[styles.statusTogglePill, item.status === st && styles.statusTogglePillActive]}
                            onPress={() => void handleUpdateListingStatus(item.id, st)}
                          >
                            <Text style={[styles.statusToggleText, item.status === st && styles.statusToggleTextActive]}>
                              {st}
                            </Text>
                          </Pressable>
                        ))}
                      </View>
                    </View>
                  ))
              ) : (
                requests
                  .filter(
                    (req) =>
                      req.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
                      req.requester_name.toLowerCase().includes(searchQuery.toLowerCase()) ||
                      (req.requester_roll_no && req.requester_roll_no.includes(searchQuery))
                  )
                  .map((req) => (
                    <View key={req.id} style={styles.adminCard}>
                      <View style={styles.cardHeader}>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.cardTitle}>{req.title}</Text>
                          <Text style={styles.cardOwner}>
                            By: {req.requester_name} {req.requester_roll_no ? `(Roll #${req.requester_roll_no})` : ""} • {req.requester_email}
                          </Text>
                        </View>
                        <Pressable style={styles.cardDeleteBtn} onPress={() => handleDeleteRequest(req.id)}>
                          <MaterialCommunityIcons name="trash-can-outline" size={16} color={appColors.danger} />
                        </Pressable>
                      </View>
                      <Text style={styles.cardDesc}>{req.description}</Text>
                      {renderUploadedImage(req.image)}
                      <View style={styles.cardMetaRow}>
                        <View style={styles.cardMetaPill}>
                          <MaterialCommunityIcons name="tag-outline" size={12} color={appColors.primary} style={{ marginRight: 4 }} />
                          <Text style={styles.cardMetaText}>{req.category}</Text>
                        </View>
                        {req.course ? (
                          <View style={styles.cardMetaPill}>
                            <MaterialCommunityIcons name="book-open-variant" size={12} color={appColors.primary} style={{ marginRight: 4 }} />
                            <Text style={styles.cardMetaText}>{req.course}</Text>
                          </View>
                        ) : null}
                      </View>

                      <View style={styles.statusActionRow}>
                        <Text style={styles.statusActionLabel}>Status:</Text>
                        {["open", "fulfilled", "cancelled"].map((st) => (
                          <Pressable
                            key={st}
                            style={[styles.statusTogglePill, req.status === st && styles.statusTogglePillActive]}
                            onPress={() => void handleUpdateRequestStatus(req.id, st)}
                          >
                            <Text style={[styles.statusToggleText, req.status === st && styles.statusToggleTextActive]}>
                              {st}
                            </Text>
                          </Pressable>
                        ))}
                      </View>
                    </View>
                  ))
              )}
            </View>
          )}

          {/* TAB 3: LOST & FOUND MODERATION */}
          {activeTab === "lost_found" && (
            <View style={styles.tabSection}>
              <View style={styles.searchBar}>
                <MaterialCommunityIcons name="magnify" size={18} color={appColors.textSecondary} style={{ marginRight: 6 }} />
                <TextInput
                  style={styles.searchInput}
                  placeholder="Search notices, locations, student names..."
                  placeholderTextColor={appColors.textMuted}
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                />
              </View>

              {lostFoundItems
                .filter(
                  (item) =>
                    item.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
                    item.location.toLowerCase().includes(searchQuery.toLowerCase()) ||
                    item.posted_by_name.toLowerCase().includes(searchQuery.toLowerCase())
                )
                .map((item) => (
                  <View key={item.id} style={styles.adminCard}>
                    <View style={styles.cardHeader}>
                      <View style={{ flex: 1 }}>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 2 }}>
                          <Text
                            style={[
                              styles.typeBadge,
                              item.item_type === "lost" ? styles.typeBadgeLost : styles.typeBadgeFound,
                            ]}
                          >
                            {item.item_type.toUpperCase()}
                          </Text>
                          <Text style={styles.cardTitle}>{item.title}</Text>
                        </View>
                        <Text style={styles.cardOwner}>
                          Posted by: {item.posted_by_name} {item.posted_by_roll_no ? `(#${item.posted_by_roll_no})` : ""} • {item.posted_by_email}
                        </Text>
                      </View>
                      <Pressable style={styles.cardDeleteBtn} onPress={() => handleDeleteLostFoundItem(item.id)}>
                        <MaterialCommunityIcons name="trash-can-outline" size={16} color={appColors.danger} />
                      </Pressable>
                    </View>

                    {renderUploadedImage(item.primary_image)}

                    <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 6 }}>
                      <MaterialCommunityIcons name="map-marker-outline" size={15} color={appColors.primary} style={{ marginTop: 1 }} />
                      <Text style={styles.cardDesc}><Text style={{ fontWeight: "700" }}>{item.location}</Text> • {item.description}</Text>
                    </View>

                    <View style={styles.statusActionRow}>
                      <Text style={styles.statusActionLabel}>Status:</Text>
                      {["open", "claimed", "resolved", "cancelled"].map((st) => (
                        <Pressable
                          key={st}
                          style={[styles.statusTogglePill, item.status === st && styles.statusTogglePillActive]}
                          onPress={() => void handleUpdateLostFoundStatus(item.id, st)}
                        >
                          <Text style={[styles.statusToggleText, item.status === st && styles.statusToggleTextActive]}>
                            {st}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                  </View>
                ))}
            </View>
          )}

          {/* TAB 4: PEER TUTORING & REVIEWS */}
          {activeTab === "tutoring" && (
            <View style={styles.tabSection}>
              {/* Sub tabs */}
              <View style={styles.subTabRow}>
                {(["tutors", "sessions", "reviews"] as const).map((tab) => (
                  <Pressable
                    key={tab}
                    style={[styles.subTabBtn, tutoringSubTab === tab && styles.subTabBtnActive]}
                    onPress={() => setTutoringSubTab(tab)}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5 }}>
                      <Text style={[styles.subTabBtnText, tutoringSubTab === tab && styles.subTabBtnTextActive]}>
                        {tab.charAt(0).toUpperCase() + tab.slice(1)}
                      </Text>
                      {tab === "tutors" && (pendingSummary?.tutoring_tutors || 0) > 0 && (
                        <View style={{ backgroundColor: appColors.danger, borderRadius: 9, minWidth: 16, height: 16, paddingHorizontal: 4, alignItems: "center", justifyContent: "center" }}>
                          <Text style={{ color: appColors.white, fontSize: 10, fontWeight: "800" }}>
                            {pendingSummary?.tutoring_tutors}
                          </Text>
                        </View>
                      )}
                    </View>
                  </Pressable>
                ))}
              </View>

              {tutoringSubTab === "tutors" && (
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 6, marginBottom: 12 }}>
                  {(
                    [
                      ["all", "All", tutors.length],
                      ["warned", "With warnings", tutors.filter(isWarnedTutor).length],
                      ["disabled", "Disabled", tutors.filter((t) => t.admin_suspended).length],
                    ] as const
                  ).map(([key, label, count]) => (
                    <Pressable
                      key={key}
                      onPress={() => setTutorFilter(key)}
                      style={[
                        { flexGrow: 0, flexShrink: 0, flexBasis: "auto", alignItems: "center", justifyContent: "center", paddingVertical: 9, paddingHorizontal: 16, borderRadius: 999, borderWidth: 1, borderColor: appColors.border, backgroundColor: appColors.white },
                        tutorFilter === key && { backgroundColor: appColors.primary, borderColor: appColors.primary },
                      ]}
                    >
                      <Text numberOfLines={1} style={[styles.subTabBtnText, tutorFilter === key && styles.subTabBtnTextActive]}>
                        {label} ({count})
                      </Text>
                    </Pressable>
                  ))}
                </View>
              )}

              {tutoringSubTab === "tutors" &&
                tutors
                  .filter((t) => (tutorFilter === "warned" ? isWarnedTutor(t) : tutorFilter === "disabled" ? t.admin_suspended : true))
                  .map((tutor) => (
                  <View key={tutor.id} style={styles.adminCard}>
                    <View style={styles.cardHeader}>
                      <View style={{ marginRight: 10 }}>
                        <ProfileAvatar uri={tutor.photo} name={tutor.name} size={52} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.cardTitle}>{tutor.name}</Text>
                        <Text style={styles.cardOwner}>
                          {tutor.department || "LGU"} • {tutor.email} {tutor.roll_no ? `(Roll #${tutor.roll_no})` : ""}
                        </Text>
                        <WarningChip warnings={tutor.warnings} pending={tutor.pending_reports} />
                      </View>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                        {(!tutor.admin_suspended || tutor.verification_status !== "approved") ? (
                        <View style={[styles.toggleActiveBtn, styles.toggleActiveBtnOn]}>
                          <Text style={styles.toggleActiveBtnText}>
                            {tutor.verification_status === "approved" ? "Approved" : tutor.verification_status === "rejected" ? "Rejected" : "Pending"}
                          </Text>
                        </View>
                        ) : null}
                        {/* Disabling only applies to an approved tutor (or one that is already disabled) */}
                        {tutor.is_approved || (tutor.admin_suspended && tutor.verification_status === "approved") ? (
                        <Pressable
                          style={[styles.toggleActiveBtn, tutor.admin_suspended ? { backgroundColor: appColors.danger } : tutor.is_active ? styles.toggleActiveBtnOn : styles.toggleActiveBtnOff]}
                          onPress={() => handleTutorDisabling(tutor)}
                          accessibilityLabel={tutor.admin_suspended ? "Re-enable tutor" : "Disable tutor"}
                        >
                          <Text style={[styles.toggleActiveBtnText, tutor.admin_suspended && { color: appColors.white }]}>
                            {tutor.admin_suspended ? "Disabled - Re-enable" : tutor.is_active ? "Active - Disable" : "Inactive - Disable"}
                          </Text>
                        </Pressable>
                        ) : null}
                      </View>
                    </View>

                    {tutor.admin_suspended ? (
                      <View style={{ backgroundColor: appColors.red50, borderWidth: 1, borderColor: appColors.red300, borderRadius: 8, padding: 8, marginBottom: 8 }}>
                        <Text style={[styles.cardOwner, { color: appColors.red700, fontWeight: "700" }]}>
                          {tutor.verification_status === "pending"
                            ? "Previously disabled by admin - reapplied for approval"
                            : "Previously disabled by admin"}
                          {tutor.suspension_reason ? ` (Reason: ${tutor.suspension_reason})` : ""}
                        </Text>
                      </View>
                    ) : null}
                    {suspendingTutorId === tutor.id ? (
                      <View style={{ marginBottom: 10, gap: 8 }}>
                        <TextInput
                          style={{ borderWidth: 1, borderColor: appColors.border, borderRadius: 8, padding: 10, color: appColors.text }}
                          value={suspendReason}
                          onChangeText={setSuspendReason}
                          placeholder="Reason shown to the tutor (required)"
                          placeholderTextColor={appColors.textMuted}
                          multiline
                        />
                        <View style={{ flexDirection: "row", gap: 8 }}>
                          <Pressable style={[styles.toggleActiveBtn, { backgroundColor: appColors.danger }]} onPress={() => void confirmSuspendTutor(tutor.id)}>
                            <Text style={[styles.toggleActiveBtnText, { color: appColors.white }]}>Confirm disable</Text>
                          </Pressable>
                          <Pressable style={[styles.toggleActiveBtn, styles.toggleActiveBtnOn]} onPress={() => { setSuspendingTutorId(null); setSuspendReason(""); }}>
                            <Text style={styles.toggleActiveBtnText}>Cancel</Text>
                          </Pressable>
                        </View>
                      </View>
                    ) : null}

                    <View style={styles.cardMetaRow}>
                      <View style={styles.cardMetaPill}>
                        <MaterialCommunityIcons name="star" size={12} color={appColors.gold} style={{ marginRight: 4 }} />
                        <Text style={styles.cardMetaText}>{tutor.rating_avg} ({tutor.rating_count} reviews)</Text>
                      </View>
                      <View style={styles.cardMetaPill}>
                        <MaterialCommunityIcons name="school-outline" size={12} color={appColors.primary} style={{ marginRight: 4 }} />
                        <Text style={styles.cardMetaText}>Peer Tutor</Text>
                      </View>
                    </View>

                    {tutor.headline ? <Text style={styles.cardOwner}>{tutor.headline}</Text> : null}
                    {tutor.documents?.map((d) => (
                      <Pressable key={d.id} style={{ flexDirection: "row", alignItems: "center", marginTop: 8 }} onPress={() => Linking.openURL(d.url)}>
                        <MaterialCommunityIcons name="file-document-outline" size={16} color={appColors.primary} style={{ marginRight: 6 }} />
                        <Text style={[styles.cardOwner, { color: appColors.primary }]} numberOfLines={1}>{d.title || "Certificate"}</Text>
                      </Pressable>
                    ))}
                    {tutor.proof_links?.map((l) => (
                      <Pressable key={l} style={{ flexDirection: "row", alignItems: "center", marginTop: 8 }} onPress={() => Linking.openURL(l)}>
                        <MaterialCommunityIcons name="link-variant" size={16} color={appColors.primary} style={{ marginRight: 6 }} />
                        <Text style={[styles.cardOwner, { color: appColors.primary }]} numberOfLines={1}>{l}</Text>
                      </Pressable>
                    ))}
                    {tutor.verification_status === "rejected" && tutor.rejection_reason ? (
                      <Text style={[styles.cardOwner, { marginTop: 8 }]}>Rejected: {tutor.rejection_reason}</Text>
                    ) : null}

                    {tutor.verification_status !== "approved" && (
                      rejectingTutorId === tutor.id ? (
                        <View style={{ marginTop: 10, gap: 8 }}>
                          <TextInput
                            style={{ borderWidth: 1, borderColor: appColors.border, borderRadius: 8, padding: 10, color: appColors.text }}
                            value={rejectReason}
                            onChangeText={setRejectReason}
                            placeholder="Reason shown to the applicant"
                            placeholderTextColor={appColors.textMuted}
                            multiline
                          />
                          <View style={{ flexDirection: "row", gap: 8 }}>
                            <Pressable style={[styles.toggleActiveBtn, { backgroundColor: appColors.danger }]} onPress={() => handleRejectTutor(tutor.id)}>
                              <Text style={[styles.toggleActiveBtnText, { color: appColors.white }]}>Confirm reject</Text>
                            </Pressable>
                            <Pressable style={[styles.toggleActiveBtn, styles.toggleActiveBtnOn]} onPress={() => { setRejectingTutorId(null); setRejectReason(""); }}>
                              <Text style={styles.toggleActiveBtnText}>Cancel</Text>
                            </Pressable>
                          </View>
                        </View>
                      ) : (
                        <View style={{ flexDirection: "row", gap: 8, marginTop: 10 }}>
                          <Pressable style={[styles.toggleActiveBtn, { backgroundColor: appColors.primary }]} onPress={() => handleApproveTutor(tutor.id)}>
                            <Text style={[styles.toggleActiveBtnText, { color: appColors.white }]}>{tutor.admin_suspended ? "Re-enable" : "Approve"}</Text>
                          </Pressable>
                          {tutor.verification_status !== "rejected" && (
                            <Pressable style={[styles.toggleActiveBtn, { backgroundColor: appColors.danger }]} onPress={() => { setRejectingTutorId(tutor.id); setRejectReason(""); }}>
                              <Text style={[styles.toggleActiveBtnText, { color: appColors.white }]}>Reject</Text>
                            </Pressable>
                          )}
                        </View>
                      )
                    )}
                  </View>
                ))}

              {tutoringSubTab === "sessions" &&
                sessions.map((session) => (
                  <View key={session.id} style={styles.adminCard}>
                    <View style={styles.cardHeader}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.cardTitle}>{session.subject}</Text>
                        <Text style={styles.cardOwner}>
                          Tutor: {session.tutor_name} ↔ Learner: {session.learner_name}
                        </Text>
                      </View>
                      <Pressable style={styles.cardDeleteBtn} onPress={() => handleDeleteSession(session.id)}>
                        <MaterialCommunityIcons name="trash-can-outline" size={16} color={appColors.danger} />
                      </Pressable>
                    </View>

                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                      <MaterialCommunityIcons name="calendar-clock" size={14} color={appColors.primary} />
                      <Text style={styles.cardDesc}>
                        {new Date(session.scheduled_at).toLocaleDateString()} • {session.duration_minutes}m ({session.meeting_mode})
                      </Text>
                    </View>
                    {session.meeting_link ? (
                      <Pressable
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 6,
                          alignSelf: "flex-start",
                          backgroundColor: appColors.surfaceMuted,
                          borderWidth: 1,
                          borderColor: appColors.primary,
                          borderRadius: 8,
                          paddingHorizontal: 10,
                          paddingVertical: 6,
                          marginTop: 6,
                        }}
                        onPress={() => {
                          if (Platform.OS === "web" && typeof window !== "undefined") {
                            window.open(session.meeting_link!, "_blank", "noopener,noreferrer");
                          } else {
                            void Linking.openURL(session.meeting_link!);
                          }
                        }}
                      >
                        <MaterialCommunityIcons name="video-outline" size={15} color={appColors.primary} />
                        <Text style={{ color: appColors.primary, fontSize: 12, fontWeight: "700", flexShrink: 1 }} numberOfLines={1}>
                          Join Meeting: {session.meeting_link}
                        </Text>
                        <MaterialCommunityIcons name="open-in-new" size={13} color={appColors.primary} />
                      </Pressable>
                    ) : session.location_or_link ? (
                      <Text style={[styles.cardDesc, { marginTop: 4 }]}>
                        Location: {session.location_or_link}
                      </Text>
                    ) : null}
                    {session.status === "completed" ? <RatingPair ratings={session.ratings} /> : null}

                    <View style={styles.statusActionRow}>
                      <Text style={styles.statusActionLabel}>Status:</Text>
                      {["pending", "accepted", "completed", "cancelled", "expired"].map((st) => (
                        <Pressable
                          key={st}
                          style={[styles.statusTogglePill, session.status === st && styles.statusTogglePillActive]}
                          onPress={() => void handleUpdateSessionStatus(session.id, st)}
                        >
                          <Text style={[styles.statusToggleText, session.status === st && styles.statusToggleTextActive]}>
                            {st}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                  </View>
                ))}

              {tutoringSubTab === "reviews" &&
                reviews.map((rev) => (
                  <View key={rev.id} style={styles.adminCard}>
                    <View style={styles.cardHeader}>
                      <View style={{ flex: 1 }}>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                          <MaterialCommunityIcons name="star" size={16} color={appColors.gold} />
                          <Text style={styles.cardTitle}>{rev.rating} ★ Review for {rev.tutor_name}</Text>
                        </View>
                        <Text style={styles.cardOwner}>By: {rev.reviewer_name} ({rev.reviewer_email})</Text>
                      </View>
                      <Pressable style={styles.cardDeleteBtn} onPress={() => handleDeleteReview(rev.id)}>
                        <MaterialCommunityIcons name="trash-can-outline" size={16} color={appColors.danger} />
                      </Pressable>
                    </View>
                    {rev.comment ? <Text style={styles.cardDesc}>"{rev.comment}"</Text> : null}
                  </View>
                ))}
            </View>
          )}

          {/* TAB 5: ACADEMICS & CATALOG MANAGEMENT (Courses, Skills, Departments) */}
          {activeTab === "catalog" && (
            <View style={styles.tabSection}>
              {/* Sub tabs */}
              <View style={styles.subTabRow}>
                {(["courses", "skills", "departments"] as const).map((tab) => (
                  <Pressable
                    key={tab}
                    style={[styles.subTabBtn, catalogSubTab === tab && styles.subTabBtnActive]}
                    onPress={() => {
                      setCatalogSubTab(tab);
                      setSearchQuery("");
                    }}
                  >
                    <Text style={[styles.subTabBtnText, catalogSubTab === tab && styles.subTabBtnTextActive]}>
                      {tab === "courses" ? `Courses (${courses.length})` : tab === "skills" ? `Skills (${skills.length})` : `Departments (${departments.length})`}
                    </Text>
                  </Pressable>
                ))}
              </View>

              {/* Action Header with Search and "+ Add" button */}
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 6 }}>
                <View style={[styles.searchBar, { flex: 1, marginBottom: 0 }]}>
                  <MaterialCommunityIcons name="magnify" size={18} color={appColors.textSecondary} style={{ marginRight: 6 }} />
                  <TextInput
                    style={styles.searchInput}
                    placeholder={`Search ${catalogSubTab}...`}
                    placeholderTextColor={appColors.textMuted}
                    value={searchQuery}
                    onChangeText={setSearchQuery}
                  />
                </View>
                <Pressable
                  style={styles.addCatalogBtn}
                  onPress={() => {
                    if (catalogSubTab === "courses") handleOpenAddCatalogModal("course");
                    else if (catalogSubTab === "skills") handleOpenAddCatalogModal("skill");
                    else handleOpenAddCatalogModal("department");
                  }}
                >
                  <MaterialCommunityIcons name="plus" size={16} color={appColors.primary} style={{ marginRight: 4 }} />
                  <Text style={styles.addCatalogBtnText}>Add</Text>
                </Pressable>
              </View>

              {/* Sub-tab 1: Courses */}
              {catalogSubTab === "courses" &&
                courses
                  .filter(
                    (c) =>
                      c.code.toLowerCase().includes(searchQuery.toLowerCase()) ||
                      c.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
                      c.department_name.toLowerCase().includes(searchQuery.toLowerCase())
                  )
                  .map((c) => (
                    <View key={c.id} style={styles.adminCard}>
                      <View style={styles.cardHeader}>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.cardTitle}>[{c.code}] {c.title}</Text>
                          <Text style={styles.cardOwner}>{c.department_name} ({c.department_short_name || "LGU"})</Text>
                        </View>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                          <Pressable
                            style={styles.cardEditBtn}
                            onPress={() => handleOpenEditCatalogModal("course", c)}
                          >
                            <MaterialCommunityIcons name="pencil-outline" size={16} color={appColors.primary} />
                          </Pressable>
                          <Pressable
                            style={styles.cardDeleteBtn}
                            onPress={() => handleDeleteCatalogItem("course", c.id)}
                          >
                            <MaterialCommunityIcons name="trash-can-outline" size={16} color={appColors.danger} />
                          </Pressable>
                        </View>
                      </View>

                      {c.description ? <Text style={styles.cardDesc}>{c.description}</Text> : null}

                      <View style={styles.cardMetaRow}>
                        <Pressable
                          style={[styles.toggleActiveBtn, c.is_active ? styles.toggleActiveBtnOn : styles.toggleActiveBtnOff]}
                          onPress={() => void handleToggleCourseActive(c.id, c.is_active)}
                        >
                          <Text style={styles.toggleActiveBtnText}>{c.is_active ? "Active Course" : "Inactive"}</Text>
                        </Pressable>
                      </View>
                    </View>
                  ))}

              {/* Sub-tab 2: Skills */}
              {catalogSubTab === "skills" &&
                skills
                  .filter(
                    (s) =>
                      s.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
                      s.category.toLowerCase().includes(searchQuery.toLowerCase())
                  )
                  .map((s) => (
                    <View key={s.id} style={styles.adminCard}>
                      <View style={styles.cardHeader}>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.cardTitle}>{s.name}</Text>
                          <Text style={styles.cardOwner}>Category: {s.category}</Text>
                        </View>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                          <Pressable
                            style={styles.cardEditBtn}
                            onPress={() => handleOpenEditCatalogModal("skill", s)}
                          >
                            <MaterialCommunityIcons name="pencil-outline" size={16} color={appColors.primary} />
                          </Pressable>
                          <Pressable
                            style={styles.cardDeleteBtn}
                            onPress={() => handleDeleteCatalogItem("skill", s.id)}
                          >
                            <MaterialCommunityIcons name="trash-can-outline" size={16} color={appColors.danger} />
                          </Pressable>
                        </View>
                      </View>

                      <View style={styles.cardMetaRow}>
                        <Pressable
                          style={[styles.toggleActiveBtn, s.is_active ? styles.toggleActiveBtnOn : styles.toggleActiveBtnOff]}
                          onPress={() => void handleToggleSkillActive(s.id, s.is_active)}
                        >
                          <Text style={styles.toggleActiveBtnText}>{s.is_active ? "Active Skill" : "Inactive"}</Text>
                        </Pressable>
                      </View>
                    </View>
                  ))}

              {/* Sub-tab 3: Departments */}
              {catalogSubTab === "departments" &&
                departments
                  .filter(
                    (d) =>
                      d.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
                      d.short_name.toLowerCase().includes(searchQuery.toLowerCase())
                  )
                  .map((d) => (
                    <View key={d.id} style={styles.adminCard}>
                      <View style={styles.cardHeader}>
                        <View style={{ flex: 1 }}>
                          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                            <Text style={styles.cardTitle}>{d.name}</Text>
                            {d.short_name ? <Text style={styles.rollNoBadge}>{d.short_name}</Text> : null}
                          </View>
                        </View>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                          <Pressable
                            style={styles.cardEditBtn}
                            onPress={() => handleOpenEditCatalogModal("department", d)}
                          >
                            <MaterialCommunityIcons name="pencil-outline" size={16} color={appColors.primary} />
                          </Pressable>
                          <Pressable
                            style={styles.cardDeleteBtn}
                            onPress={() => handleDeleteCatalogItem("department", d.id)}
                          >
                            <MaterialCommunityIcons name="trash-can-outline" size={16} color={appColors.danger} />
                          </Pressable>
                        </View>
                      </View>
                    </View>
                  ))}
            </View>
          )}

          {/* TAB 6: STUDENTS & ROSTER */}
          {activeTab === "users" && (
            <View style={styles.tabSection}>
              <View style={styles.searchBar}>
                <MaterialCommunityIcons name="magnify" size={18} color={appColors.textSecondary} style={{ marginRight: 6 }} />
                <TextInput
                  style={styles.searchInput}
                  placeholder="Search students, roll numbers, departments..."
                  placeholderTextColor={appColors.textMuted}
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                />
              </View>

              {users
                .filter(
                  (u) =>
                    u.full_name.toLowerCase().includes(searchQuery.toLowerCase()) ||
                    u.email.toLowerCase().includes(searchQuery.toLowerCase()) ||
                    (u.roll_no && u.roll_no.includes(searchQuery))
                )
                .map((u) => (
                  <View key={u.id} style={styles.adminCard}>
                    <View style={styles.cardHeader}>
                      <View style={{ flex: 1 }}>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                          <Text style={styles.cardTitle}>{u.full_name}</Text>
                          {u.roll_no ? <Text style={styles.rollNoBadge}>#{u.roll_no}</Text> : null}
                          {u.role === "admin" ? <Text style={styles.adminRoleBadge}>ADMIN</Text> : null}
                        </View>
                        <Text style={styles.cardOwner}>{u.email} • {u.department || "LGU"}</Text>
                        {(u.enrollment_session || u.valid_until_session) ? (
                          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6, marginTop: 4 }}>
                            {u.is_alumni ? (
                              <View style={{ backgroundColor: appColors.red50, borderWidth: 1, borderColor: appColors.red300, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 }}>
                                <Text style={{ color: appColors.red700, fontSize: 11, fontWeight: "800" }}>
                                  ALUMNI (Expired {u.valid_until_session})
                                </Text>
                              </View>
                            ) : (
                              <Text style={{ color: appColors.textSecondary, fontSize: 11.5, fontWeight: "600" }}>
                                {u.degree_type || "BS (4 yr)"} • {u.enrollment_session} → {u.valid_until_session}
                                {u.active_until_session ? " (Extended)" : ""}
                              </Text>
                            )}
                          </View>
                        ) : null}
                      </View>
                      <Pressable
                        style={[styles.toggleActiveBtn, u.is_active ? styles.toggleActiveBtnOn : styles.toggleActiveBtnOff]}
                        onPress={() => handleToggleUserActive(u.id, u.is_active)}
                      >
                        <Text style={styles.toggleActiveBtnText}>
                          {u.is_active ? "Active" : "Inactive"}
                        </Text>
                      </Pressable>
                    </View>
                    <View style={{ flexDirection: "row", justifyContent: "flex-end", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
                      {!isUserAdmin(u) && (
                        <Pressable
                          style={[styles.toggleActiveBtn, { backgroundColor: u.is_alumni ? appColors.gold : appColors.surfaceMuted, borderWidth: 1, borderColor: appColors.border }]}
                          onPress={() => setExtendMenuUser(u)}
                          accessibilityRole="button"
                          accessibilityLabel={`Extend access for ${u.full_name}`}
                        >
                          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                            <Text style={[styles.toggleActiveBtnText, { color: appColors.text }]}>Extend access</Text>
                            <MaterialCommunityIcons name="chevron-down" size={16} color={appColors.text} />
                          </View>
                        </Pressable>
                      )}
                      <Pressable
                        style={[styles.toggleActiveBtn, { backgroundColor: appColors.primary }]}
                        onPress={() => {
                          setPasswordModalUser(u);
                          setNewUserPassword("");
                        }}
                      >
                        <Text style={[styles.toggleActiveBtnText, { color: appColors.white }]}>Edit Password</Text>
                      </Pressable>
                      {(!isUserAdmin(u) || u.id === user?.id) && (
                        <Pressable
                          style={[styles.toggleActiveBtn, { backgroundColor: appColors.danger }]}
                          onPress={() => handleDeleteUser(u)}
                        >
                          <Text style={[styles.toggleActiveBtnText, { color: appColors.white }]}>Delete Account</Text>
                        </Pressable>
                      )}
                    </View>
                  </View>
                ))}
            </View>
          )}
        </ScrollView>
      )}

      {/* Modal for Changing Admin Own Password (synced to admin_accounts table) */}
      <Modal visible={adminPwModalOpen} transparent animationType="fade" onRequestClose={() => setAdminPwModalOpen(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Change Admin Password</Text>
              <Pressable onPress={() => setAdminPwModalOpen(false)} style={styles.modalCloseBtn}>
                <MaterialCommunityIcons name="close" size={20} color={appColors.textSecondary} />
              </Pressable>
            </View>
            <View style={{ gap: 10, marginBottom: 14 }}>
              <PasswordInput
                value={adminCurPw}
                onChangeText={setAdminCurPw}
                placeholder="Current password"
              />
              <PasswordInput
                value={adminNewPw}
                onChangeText={setAdminNewPw}
                placeholder="New password (min 8 characters)"
              />
              <PasswordInput
                value={adminConfirmPw}
                onChangeText={setAdminConfirmPw}
                placeholder="Confirm new password"
              />
            </View>
            <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
              <Pressable
                style={[styles.toggleActiveBtn, styles.toggleActiveBtnOff]}
                onPress={() => setAdminPwModalOpen(false)}
                disabled={isChangingAdminPw}
              >
                <Text style={styles.toggleActiveBtnText}>Cancel</Text>
              </Pressable>
              <Pressable
                style={[styles.toggleActiveBtn, { backgroundColor: appColors.primary }]}
                disabled={isChangingAdminPw}
                onPress={async () => {
                  if (!adminCurPw || !adminNewPw) {
                    showNotice("Missing fields", "Please enter your current password and a new password.");
                    return;
                  }
                  if (adminNewPw.length < 8) {
                    showNotice("Too short", "New password must be at least 8 characters long.");
                    return;
                  }
                  if (adminNewPw !== adminConfirmPw) {
                    showNotice("Mismatch", "New password and confirmation do not match.");
                    return;
                  }
                  setIsChangingAdminPw(true);
                  try {
                    const res = await changeAdminPassword(adminCurPw, adminNewPw);
                    await setAccessToken(res.access, res.refresh);
                    setAdminPwModalOpen(false);
                    showNotice("Password Updated", "Your admin password has been updated and synced.");
                  } catch (err: any) {
                    showNotice("Error", err?.response?.data?.error || err?.response?.data?.detail || "Could not update password.");
                  } finally {
                    setIsChangingAdminPw(false);
                  }
                }}
              >
                {isChangingAdminPw ? (
                  <ActivityIndicator size="small" color={appColors.white} />
                ) : (
                  <Text style={[styles.toggleActiveBtnText, { color: appColors.white }]}>Save Password</Text>
                )}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* Dropdown for extending a student's access: next semester or summer (one extension at a time) */}
      <Modal visible={!!extendMenuUser} transparent animationType="fade" onRequestClose={() => setExtendMenuUser(null)}>
        <Pressable style={styles.modalOverlay} onPress={() => setExtendMenuUser(null)}>
          <Pressable style={styles.modalContent} onPress={() => undefined}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Extend access</Text>
              <Pressable onPress={() => setExtendMenuUser(null)} style={styles.modalCloseBtn}>
                <MaterialCommunityIcons name="close" size={20} color={appColors.textSecondary} />
              </Pressable>
            </View>
            {extendMenuUser ? (
              <View style={{ gap: 8 }}>
                {[
                  { kind: "semester" as const, icon: "calendar-arrow-right" as const, label: `Extend to ${extendMenuUser.next_extension_session || "next semester"}` },
                  { kind: "summer" as const, icon: "white-balance-sunny" as const, label: `Extend to summer semester (${extendMenuUser.next_summer_session || "summer"})` },
                ].map((option) => (
                  <Pressable
                    key={option.kind}
                    style={[styles.toggleActiveBtn, { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: appColors.surfaceMuted, borderWidth: 1, borderColor: appColors.border }]}
                    onPress={() => {
                      const target = extendMenuUser;
                      setExtendMenuUser(null);
                      handleExtendStudentSemester(target, option.kind);
                    }}
                  >
                    <MaterialCommunityIcons name={option.icon} size={18} color={appColors.primary} />
                    <Text style={[styles.toggleActiveBtnText, { color: appColors.text }]}>{option.label}</Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
          </Pressable>
        </Pressable>
      </Modal>

      {/* Modal for Editing Student Password */}
      <Modal visible={!!passwordModalUser} transparent animationType="fade" onRequestClose={() => setPasswordModalUser(null)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Reset Password</Text>
              <Pressable onPress={() => setPasswordModalUser(null)} style={styles.modalCloseBtn}>
                <MaterialCommunityIcons name="close" size={20} color={appColors.textSecondary} />
              </Pressable>
            </View>
            <View style={styles.modalForm}>
              <Text style={styles.cardOwner}>
                Setting new password for {passwordModalUser?.full_name} ({passwordModalUser?.email})
              </Text>
              <PasswordInput
                containerStyle={{ marginTop: 12 }}
                placeholder="New password (min 8 characters)"
                value={newUserPassword}
                onChangeText={setNewUserPassword}
              />
              <Pressable
                style={[styles.submitModalBtn, isSavingUserPassword && { opacity: 0.6 }, { marginTop: 16 }]}
                onPress={() => void handleSaveUserPassword()}
                disabled={isSavingUserPassword}
              >
                {isSavingUserPassword ? (
                  <ActivityIndicator color={appColors.white} size="small" />
                ) : (
                  <Text style={styles.submitModalBtnText}>Save Password</Text>
                )}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* Modal for Add / Edit Course, Skill, or Department */}
      <Modal visible={isModalOpen} transparent animationType="slide" onRequestClose={() => setIsModalOpen(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                {modalMode === "add" ? "Add New " : "Edit "}
                {modalTarget === "course" ? "Academic Course" : modalTarget === "skill" ? "Skill Topic" : "Department"}
              </Text>
              <Pressable onPress={() => setIsModalOpen(false)} style={styles.modalCloseBtn}>
                <MaterialCommunityIcons name="close" size={20} color={appColors.textSecondary} />
              </Pressable>
            </View>

            <ScrollView style={{ maxHeight: 380 }} keyboardShouldPersistTaps="handled">
              <View style={styles.modalForm}>
                <Text style={styles.formLabel}>
                  {modalTarget === "course" ? "Course Code (e.g. CS-201)" : modalTarget === "skill" ? "Skill Name (e.g. Python)" : "Department Name (e.g. Computer Science)"}
                </Text>
                <TextInput
                  style={styles.formInput}
                  value={formField1}
                  onChangeText={setFormField1}
                  placeholder="Enter name or code"
                  placeholderTextColor={appColors.textMuted}
                />

                <Text style={styles.formLabel}>
                  {modalTarget === "course" ? "Course Title (e.g. Data Structures)" : modalTarget === "skill" ? "Category (e.g. Programming & Tech)" : "Short Code (e.g. BSCS)"}
                </Text>
                <TextInput
                  style={styles.formInput}
                  value={formField2}
                  onChangeText={setFormField2}
                  placeholder="Enter title, category or code"
                  placeholderTextColor={appColors.textMuted}
                />

                {modalTarget === "course" && (
                  <>
                    <Text style={styles.formLabel}>Offering Department</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 10 }}>
                      <View style={{ flexDirection: "row", gap: 6 }}>
                        {departments.map((d) => (
                          <Pressable
                            key={d.id}
                            style={[styles.deptSelectPill, formDeptId === d.id && styles.deptSelectPillActive]}
                            onPress={() => setFormDeptId(d.id)}
                          >
                            <Text style={[styles.deptSelectText, formDeptId === d.id && styles.deptSelectTextActive]}>
                              {d.short_name || d.name}
                            </Text>
                          </Pressable>
                        ))}
                      </View>
                    </ScrollView>

                    <Text style={styles.formLabel}>Description (Optional)</Text>
                    <TextInput
                      style={[styles.formInput, { height: 64, textAlignVertical: "top" }]}
                      value={formDesc}
                      onChangeText={setFormDesc}
                      placeholder="Course overview or prerequisites..."
                      placeholderTextColor={appColors.textMuted}
                      multiline
                    />
                  </>
                )}
              </View>
            </ScrollView>

            <View style={styles.modalFooter}>
              <Pressable style={styles.modalCancelBtn} onPress={() => setIsModalOpen(false)}>
                <Text style={styles.modalCancelText}>Cancel</Text>
              </Pressable>
              <Pressable style={styles.modalSaveBtn} onPress={() => void handleSaveCatalogItem()} disabled={isSubmitting}>
                {isSubmitting ? (
                  <ActivityIndicator size="small" color={appColors.gold} />
                ) : (
                  <Text style={styles.modalSaveText}>Save Changes</Text>
                )}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={!!previewImageUri} transparent animationType="fade" onRequestClose={() => setPreviewImageUri(null)}>
        <Pressable style={styles.lightboxBackdrop} onPress={() => setPreviewImageUri(null)}>
          {previewImageUri ? <Image source={{ uri: previewImageUri }} style={styles.lightboxImage} resizeMode="contain" /> : null}
          <Pressable style={styles.lightboxClose} onPress={() => setPreviewImageUri(null)} accessibilityLabel="Close photo">
            <MaterialCommunityIcons name="close" size={22} color={appColors.white} />
          </Pressable>
        </Pressable>
      </Modal>

      <ImageSourceModal
        visible={isImagePickerOpen}
        onClose={() => setIsImagePickerOpen(false)}
        onImageSelected={(img) => setBImage(img)}
        title="Add Event Announcement Photo"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  uploadedImageWrap: { borderRadius: 10, overflow: "hidden", marginBottom: 10, backgroundColor: "#E5E7EB" },
  uploadedImage: { width: "100%", height: 170 },
  uploadedImageHint: { position: "absolute", right: 8, bottom: 8, backgroundColor: "rgba(0,0,0,0.55)", borderRadius: 12, padding: 5 },
  lightboxBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.92)", alignItems: "center", justifyContent: "center", padding: 16 },
  lightboxImage: { width: "100%", height: "85%" },
  lightboxClose: { position: "absolute", top: 40, right: 20, backgroundColor: "rgba(255,255,255,0.18)", borderRadius: 20, padding: 8 },
  container: {
    flex: 1,
    backgroundColor: appColors.background,
  },
  topNav: {
    borderTopWidth: headerGrow,
    borderTopColor: appColors.headerBg,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingVertical: 9,
    paddingBottom: 9 + headerGrow,
    backgroundColor: appColors.headerBg,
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
  navSpacer: {
    width: 36,
  },
  titleContainer: {
    alignItems: "center",
  },
  topNavTitle: {
    fontSize: 17,
    fontWeight: "800",
    color: appColors.onHeader,
  },
  adminBadge: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: appColors.surfaceMuted,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    marginTop: 2,
  },
  adminBadgeText: {
    fontSize: 10,
    fontWeight: "800",
    color: appColors.primary,
  },
  tabStrip: {
    backgroundColor: appColors.white,
    borderBottomWidth: 1,
    borderBottomColor: appColors.border,
  },
  tabScroll: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 8,
  },
  tabButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: appColors.border,
  },
  tabButtonActive: {
    backgroundColor: appColors.primary,
  },
  tabButtonText: {
    fontSize: 12,
    fontWeight: "700",
    color: appColors.textSecondary,
  },
  tabButtonTextActive: {
    color: appColors.gold,
  },
  contentScroll: {
    flex: 1,
  },
  contentContainer: {
    padding: 16,
    paddingBottom: 40,
  },
  tabSection: {
    gap: 12,
  },
  welcomeBanner: {
    backgroundColor: appColors.primary,
    padding: 16,
    borderRadius: 12,
    marginBottom: 8,
  },
  welcomeTitle: {
    fontSize: 16,
    fontWeight: "800",
    color: appColors.gold,
    marginBottom: 4,
  },
  welcomeSub: {
    fontSize: 12,
    color: appColors.white,
    lineHeight: 16,
    opacity: 0.9,
  },
  sectionHeaderTitle: {
    fontSize: 14,
    fontWeight: "800",
    color: appColors.text,
    marginBottom: 4,
  },
  kpiGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
  },
  kpiCard: {
    flexBasis: "48%",
    flexGrow: 1,
    backgroundColor: appColors.white,
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: appColors.border,
    shadowColor: appColors.primary,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.035,
    shadowRadius: 3,
    elevation: 1,
  },
  kpiValue: {
    fontSize: 20,
    fontWeight: "900",
    color: appColors.text,
    marginTop: 6,
  },
  kpiLabel: {
    fontSize: 12,
    fontWeight: "700",
    color: appColors.textSecondary,
    marginTop: 2,
  },
  kpiSub: {
    fontSize: 11,
    color: appColors.textMuted,
    marginTop: 2,
  },
  searchBar: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: appColors.white,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: appColors.border,
    paddingHorizontal: 12,
    height: 42,
    marginBottom: 6,
  },
  searchInput: {
    flex: 1,
    fontSize: 13,
    color: appColors.text,
  },
  subTabRow: {
    flexDirection: "row",
    backgroundColor: appColors.white,
    borderRadius: 8,
    padding: 3,
    borderWidth: 1,
    borderColor: appColors.border,
    marginBottom: 6,
  },
  subTabBtn: {
    flex: 1,
    paddingVertical: 7,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 6,
  },
  subTabBtnActive: {
    backgroundColor: appColors.primary,
  },
  subTabBtnText: {
    fontSize: 12,
    fontWeight: "700",
    color: appColors.textSecondary,
  },
  subTabBtnTextActive: {
    color: appColors.gold,
  },
  adminCard: {
    backgroundColor: appColors.white,
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: appColors.border,
    gap: 8,
  },
  cardHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
  },
  cardTitle: {
    fontSize: 14,
    fontWeight: "800",
    color: appColors.text,
  },
  cardOwner: {
    fontSize: 11,
    color: appColors.textSecondary,
    marginTop: 2,
  },
  cardDesc: {
    fontSize: 12,
    color: appColors.textSecondary,
    lineHeight: 16,
  },
  cardDeleteBtn: {
    padding: 6,
    backgroundColor: appColors.dangerBg,
    borderRadius: 6,
  },
  cardMetaRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  cardMetaPill: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: appColors.border,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  cardMetaText: {
    fontSize: 11,
    color: appColors.textSecondary,
    fontWeight: "700",
  },
  statusActionRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 6,
    borderTopWidth: 1,
    borderTopColor: appColors.border,
    paddingTop: 8,
  },
  statusActionLabel: {
    fontSize: 11,
    fontWeight: "700",
    color: appColors.textSecondary,
  },
  statusTogglePill: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    backgroundColor: appColors.border,
    borderWidth: 1,
    borderColor: appColors.border,
  },
  statusTogglePillActive: {
    backgroundColor: appColors.primary,
    borderColor: appColors.primary,
  },
  statusToggleText: {
    fontSize: 11,
    fontWeight: "700",
    color: appColors.textSecondary,
    textTransform: "capitalize",
  },
  statusToggleTextActive: {
    color: appColors.gold,
  },
  typeBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    fontSize: 9,
    fontWeight: "800",
  },
  typeBadgeLost: {
    backgroundColor: appColors.dangerBg,
    color: appColors.danger,
  },
  typeBadgeFound: {
    backgroundColor: appColors.surfaceMuted,
    color: appColors.icon,
  },
  rollNoBadge: {
    fontSize: 10,
    fontWeight: "800",
    backgroundColor: appColors.surfaceMuted,
    color: appColors.icon,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  adminRoleBadge: {
    fontSize: 9,
    fontWeight: "900",
    backgroundColor: appColors.primary,
    color: appColors.gold,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  toggleActiveBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
  },
  toggleActiveBtnOn: {
    backgroundColor: appColors.surfaceMuted,
  },
  toggleActiveBtnOff: {
    backgroundColor: appColors.dangerBg,
  },
  toggleActiveBtnText: {
    fontSize: 11,
    fontWeight: "800",
    color: appColors.primary,
  },
  loadingContainer: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
  },
  loadingText: {
    fontSize: 14,
    color: appColors.textSecondary,
    fontWeight: "600",
  },
  accessDeniedCard: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 30,
    gap: 12,
  },
  accessDeniedTitle: {
    fontSize: 18,
    fontWeight: "800",
    color: appColors.text,
    textAlign: "center",
  },
  accessDeniedSub: {
    fontSize: 13,
    color: appColors.textSecondary,
    textAlign: "center",
    lineHeight: 18,
  },
  backHomeBtn: {
    marginTop: 10,
    backgroundColor: appColors.primary,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 8,
  },
  backHomeBtnText: {
    color: appColors.gold,
    fontSize: 13,
    fontWeight: "800",
  },
  lockScrollContent: {
    flexGrow: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: 24,
  },
  lockCard: {
    width: "100%",
    maxWidth: 420,
    backgroundColor: appColors.white,
    borderRadius: 16,
    padding: 24,
    alignItems: "center",
    borderWidth: 1,
    borderColor: appColors.border,
    shadowColor: appColors.primary,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.035,
    shadowRadius: 10,
    elevation: 1,
  },
  lockIconCircle: {
    width: 72,
    height: 72,


    alignItems: "center",
    justifyContent: "center",
    marginBottom: 16,


  },
  lockTitle: {
    fontSize: 20,
    fontWeight: "900",
    color: appColors.text,
    textAlign: "center",
    marginBottom: 6,
  },
  lockSub: {
    fontSize: 13,
    color: appColors.textSecondary,
    textAlign: "center",
    lineHeight: 18,
    marginBottom: 18,
  },
  errorBanner: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: appColors.dangerBg,
    borderWidth: 1,
    borderColor: appColors.red300,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    width: "100%",
    marginBottom: 14,
  },
  errorBannerText: {
    fontSize: 12,
    fontWeight: "700",
    color: appColors.danger,
    flex: 1,
  },
  lockInputWrap: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: appColors.background,
    borderWidth: 1.5,
    borderColor: appColors.border,
    borderRadius: 10,
    paddingHorizontal: 14,
    height: 48,
    width: "100%",
    marginBottom: 16,
  },
  lockInput: {
    borderWidth: 0,
    backgroundColor: "transparent",
    ...(Platform.OS === "web" ? { outlineWidth: 0 } : {}),
    flex: 1,
    fontSize: 14,
    color: appColors.text,
  },
  verifyBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: appColors.primary,
    borderRadius: 10,
    height: 48,
    width: "100%",
    borderWidth: 1.5,
    borderColor: appColors.gold,
    marginBottom: 12,
  },
  verifyBtnText: {
    fontSize: 14,
    fontWeight: "800",
    color: appColors.gold,
  },
  addCatalogBtn: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: appColors.gold,
    paddingHorizontal: 12,
    height: 42,
    borderRadius: 10,
  },
  addCatalogBtnText: {
    fontSize: 13,
    fontWeight: "800",
    color: appColors.primary,
  },
  cardEditBtn: {
    padding: 6,
    backgroundColor: appColors.surfaceMuted,
    borderRadius: 6,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: appColors.inkA08,
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  modalContent: {
    width: "100%",
    maxWidth: 460,
    backgroundColor: appColors.white,
    borderRadius: 16,
    padding: 20,
    borderWidth: 1,
    borderColor: appColors.border,
    shadowColor: appColors.black,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.035,
    shadowRadius: 12,
    elevation: 8,
  },
  modalHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: appColors.border,
    paddingBottom: 10,
  },
  modalTitle: {
    fontSize: 16,
    fontWeight: "800",
    color: appColors.text,
  },
  modalCloseBtn: {
    padding: 4,
  },
  modalForm: {
    gap: 8,
  },
  formLabel: {
    fontSize: 12,
    fontWeight: "700",
    color: appColors.textSecondary,
    marginTop: 6,
  },
  formInput: {
    backgroundColor: appColors.background,
    borderWidth: 1,
    borderColor: appColors.border,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 13,
    color: appColors.text,
  },
  deptSelectPill: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
    backgroundColor: appColors.border,
    borderWidth: 1,
    borderColor: appColors.border,
  },
  deptSelectPillActive: {
    backgroundColor: appColors.primary,
    borderColor: appColors.primary,
  },
  deptSelectText: {
    fontSize: 11,
    fontWeight: "700",
    color: appColors.textSecondary,
  },
  deptSelectTextActive: {
    color: appColors.gold,
  },
  modalFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 10,
    marginTop: 16,
    borderTopWidth: 1,
    borderTopColor: appColors.border,
    paddingTop: 12,
  },
  modalCancelBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
  },
  modalCancelText: {
    fontSize: 13,
    fontWeight: "700",
    color: appColors.textSecondary,
  },
  modalSaveBtn: {
    backgroundColor: appColors.primary,
    paddingHorizontal: 18,
    paddingVertical: 9,
    borderRadius: 8,
    minWidth: 110,
    alignItems: "center",
    justifyContent: "center",
  },
  modalSaveText: {
    fontSize: 13,
    fontWeight: "800",
    color: appColors.gold,
  },

  // Broadcast Composer & Items
  broadcastComposerCard: {
    backgroundColor: appColors.white,
    borderRadius: 16,
    padding: 18,
    borderWidth: 1,
    borderColor: appColors.border,
    shadowColor: appColors.black,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 1,
  },
  broadcastHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginBottom: 16,
    borderBottomWidth: 1,
    borderBottomColor: appColors.border,
    paddingBottom: 12,
  },
  broadcastIconBadge: {
    width: 40,
    height: 40,


    alignItems: "center",
    justifyContent: "center",
  },
  broadcastCardTitle: {
    fontSize: 16,
    fontWeight: "800",
    color: appColors.text,
  },
  broadcastCardSub: {
    fontSize: 11,
    color: appColors.textSecondary,
    marginTop: 2,
  },
  categoryPillsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    marginBottom: 12,
  },
  categoryPillBtn: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: appColors.background,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: appColors.border,
  },
  categoryPillBtnActive: {
    backgroundColor: appColors.primary,
    borderColor: appColors.primary,
  },
  categoryPillBtnText: {
    fontSize: 11,
    fontWeight: "700",
    color: appColors.textSecondary,
  },
  categoryPillBtnTextActive: {
    color: appColors.gold,
    fontWeight: "800",
  },
  priorityPillsRow: {
    flexDirection: "row",
    gap: 8,
    marginBottom: 12,
  },
  priorityPillBtn: {
    flex: 1,
    alignItems: "center",
    paddingVertical: 7,
    backgroundColor: appColors.background,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: appColors.border,
  },
  priorityPillBtnActive: {
    backgroundColor: appColors.primary,
    borderColor: appColors.primary,
  },
  priorityPillBtnText: {
    fontSize: 12,
    fontWeight: "700",
    color: appColors.textSecondary,
  },
  priorityPillBtnTextActive: {
    color: appColors.gold,
    fontWeight: "800",
  },
  broadcastSubmitBtn: {
    backgroundColor: appColors.primary,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 12,
    borderRadius: 12,
    marginTop: 14,
  },
  broadcastSubmitBtnDisabled: {
    opacity: 0.6,
  },
  broadcastSubmitText: {
    fontSize: 14,
    fontWeight: "800",
    color: appColors.gold,
  },
  broadcastItemCard: {
    backgroundColor: appColors.white,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: appColors.border,
    marginBottom: 10,
  },
  broadcastItemHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 6,
  },
  noticeIconWrap: {
    flexDirection: "row",
    alignItems: "center",

    paddingHorizontal: 8,
    paddingVertical: 3,

  },
  noticeTagText: {
    fontSize: 10,
    fontWeight: "800",
    color: appColors.primary,
    textTransform: "uppercase",
    letterSpacing: 0.3,
  },
  broadcastItemDate: {
    fontSize: 11,
    color: appColors.textMuted,
    fontWeight: "500",
  },
  broadcastItemTitle: {
    fontSize: 14,
    fontWeight: "800",
    color: appColors.text,
    marginBottom: 4,
  },
  broadcastItemMessage: {
    fontSize: 12,
    color: appColors.textSecondary,
    lineHeight: 18,
    marginBottom: 10,
  },
  broadcastItemFooter: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    borderTopWidth: 1,
    borderTopColor: appColors.blackA05,
    paddingTop: 8,
  },
  broadcastAuthorText: {
    fontSize: 11,
    color: appColors.textSecondary,
    fontWeight: "600",
  },
  broadcastDeleteBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    backgroundColor: appColors.dangerBg,
  },
  broadcastDeleteBtnText: {
    fontSize: 11,
    fontWeight: "700",
    color: appColors.red500,
  },
  inputLabel: {
    fontSize: 12,
    fontWeight: "700",
    color: appColors.textSecondary,
    marginBottom: 6,
    marginTop: 10,
  },
  textInput: {
    backgroundColor: appColors.background,
    borderWidth: 1,
    borderColor: appColors.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13,
    color: appColors.text,
  },
  textArea: {
    minHeight: 80,
    textAlignVertical: "top",
  },
  emptyStateCard: {
    backgroundColor: appColors.white,
    borderRadius: 12,
    padding: 24,
    alignItems: "center",
    borderWidth: 1,
    borderColor: appColors.border,
  },
  emptyStateText: {
    fontSize: 13,
    color: appColors.textSecondary,
    fontWeight: "500",
  },
  broadcastImagePreviewWrap: {
    marginTop: 6,
    borderRadius: 12,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: appColors.border,
    backgroundColor: appColors.background,
  },
  broadcastImagePreview: {
    width: "100%",
    height: 140,
    backgroundColor: appColors.border,
  },
  broadcastRemoveImageBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 8,
    backgroundColor: appColors.red50,
    borderTopWidth: 1,
    borderTopColor: appColors.dangerBg,
  },
  broadcastRemoveImageText: {
    fontSize: 12,
    fontWeight: "700",
    color: appColors.red500,
  },
  broadcastImagePickerBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: appColors.surfaceMuted,
    borderWidth: 1.5,
    borderStyle: "dashed",
    borderColor: appColors.border,
    borderRadius: 12,
    paddingVertical: 14,
    marginTop: 6,
  },
  broadcastImagePickerBtnText: {
    fontSize: 13,
    fontWeight: "700",
    color: appColors.primary,
  },
  broadcastCardImageWrap: {
    borderRadius: 10,
    overflow: "hidden",
    marginTop: 8,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: appColors.border,
  },
  submitModalBtn: { backgroundColor: appColors.primary, borderRadius: 12, paddingVertical: 13, alignItems: "center", justifyContent: "center" },
  submitModalBtnText: { color: appColors.gold, fontSize: 14, fontWeight: "800" },
  broadcastCardImage: {
    width: "100%",
    height: 130,
    backgroundColor: appColors.border,
  },
});
