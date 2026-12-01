import { colors as appColors, headerGrow } from "../../../core/ui/theme";
import { LoadingSkeleton } from "../../../core/components/LoadingSkeleton";
import { Text, TextInput } from "../../../core/ui/AppText";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Switch,
  View,
} from "react-native";
import * as DocumentPicker from "expo-document-picker";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { MaterialCommunityIcons } from "@expo/vector-icons";

import { fetchDepartments } from "../../../core/departments/departmentApi";
import { Skeleton } from "../../../core/components/Skeleton";
import { useDataStore } from "../../../core/store/DataStoreContext";
import {
  createTutorProfile,
  deleteMyTutorProfile,
  deleteTutorProofDocument,
  fetchAcademicCourses,
  fetchMyTutorProfile,
  fetchSkillTopics,
  updateTutorProfile,
} from "../data/tutoringApi";
import { useTutoringNotificationStore } from "../tutoringNotifications";
import {
  ACADEMIC_DEPARTMENTS,
  POPULAR_SKILLS,
  POPULAR_SUBJECTS,
  SKILL_CATEGORIES,
  type AcademicCourse,
  type ProfileType,
  type ProofFile,
  type SkillTopic,
  type TutorProfile,
} from "../tutoring";
import { useOneTimeNotice } from "../../../core/ui/useOneTimeNotice";
import { uploadErrorMessage } from "../../../core/network/errorMessage";
import { NotificationBellButton } from "../../../core/components/NotificationBellButton";
import { ProfilePhotoField } from "../../../core/components/ProfilePhoto";
import type { PickedImage } from "../../../core/network/imageUpload";

export function SetupTutorProfileScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { pollSummary } = useTutoringNotificationStore();
  const {
    academicCourses: cachedCourses,
    setAcademicCourses,
    skillTopics: cachedSkills,
    setSkillTopics,
    departments,
    setDepartments,
  } = useDataStore();

  const [existingProfile, setExistingProfile] = useState<TutorProfile | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  // Form State
  const [profileType, setProfileType] = useState<ProfileType>("both");
  const [headline, setHeadline] = useState("");
  const [bio, setBio] = useState("");
  const [selectedSubjects, setSelectedSubjects] = useState<string[]>([]);
  const [selectedSkills, setSelectedSkills] = useState<string[]>([]);
  const [availability, setAvailability] = useState("");
  const [isActive, setIsActive] = useState(true);
  const [proofFiles, setProofFiles] = useState<ProofFile[]>([]);
  const [proofLinks, setProofLinks] = useState<string[]>([""]);
  const [certError, setCertError] = useState<string | null>(null);
  const [photo, setPhoto] = useState<PickedImage | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Catalog State
  const [coursesList, setCoursesList] = useState<AcademicCourse[]>(() => cachedCourses || []);
  const [skillsList, setSkillsList] = useState<SkillTopic[]>(() => cachedSkills || []);
  const [isCatalogLoading, setIsCatalogLoading] = useState(() => !(cachedCourses && cachedSkills));

  // Course Modal State
  const [isCourseModalOpen, setIsCourseModalOpen] = useState(false);
  const [courseSearch, setCourseSearch] = useState("");
  const [selectedDeptId, setSelectedDeptId] = useState<number>(0);

  // Skill Modal State
  const [isSkillModalOpen, setIsSkillModalOpen] = useState(false);
  const [skillSearch, setSkillSearch] = useState("");
  const [skillCatFilter, setSkillCatFilter] = useState("All");

  const topOffset = insets.top > 0 ? insets.top : (Platform.OS === "android" ? (StatusBar.currentHeight || 0) : 0);

  const [isStopping, setIsStopping] = useState(false);

  const stopBeingTutor = async () => {
    setIsStopping(true);
    setErrorMsg(null);
    try {
      await deleteMyTutorProfile();
      await pollSummary();
      router.replace("/(app)/tutoring" as any);
    } catch (err: any) {
      setErrorMsg(err.response?.data?.detail ?? "Couldn't remove your tutor profile. Please try again.");
    } finally {
      setIsStopping(false);
    }
  };

  const isPending = existingProfile?.verification_status === "pending";
  // One-time notices: shown for 5 seconds the first time the tutor opens this screen after the event, then hidden.
  const approvedNoticeKey =
    existingProfile && existingProfile.verification_status === "approved" && !existingProfile.admin_suspended
      ? `tutor_approved_${existingProfile.id}_${existingProfile.reviewed_at ?? "legacy"}`
      : null;
  const liftedNoticeKey =
    existingProfile && !existingProfile.admin_suspended && existingProfile.suspension_lifted_at
      ? `tutor_unsuspended_${existingProfile.id}_${existingProfile.suspension_lifted_at}`
      : null;
  const showLiftedNotice = useOneTimeNotice(liftedNoticeKey);
  const showApprovedNotice = useOneTimeNotice(approvedNoticeKey);

  const confirmStopBeingTutor = () => {
    const title = isPending ? "Cancel your request?" : "Stop being a tutor?";
    const message = isPending
      ? "This withdraws your tutor application and removes it from the admin's review list. You can apply again later."
      : "This deletes your tutor profile and rating, cancels your upcoming sessions as a tutor and returns you to a normal student. You can become a tutor again later.";
    Alert.alert(title, message, [
      { text: isPending ? "Keep my request" : "Keep my profile", style: "cancel" },
      { text: isPending ? "Cancel request" : "Stop being a tutor", style: "destructive", onPress: () => void stopBeingTutor() },
    ]);
  };

  const showMessage = (title: string, message: string) => Alert.alert(title, message);

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/(app)/tutoring" as any);
    }
  };

  useEffect(() => {
    setIsCatalogLoading(true);
    const promises: [Promise<AcademicCourse[]>, Promise<SkillTopic[]>, Promise<any>] = [
      fetchAcademicCourses().catch(() => []),
      fetchSkillTopics().catch(() => []),
      (!departments || departments.length === 0) ? fetchDepartments().catch(() => []) : Promise.resolve(departments),
    ];
    Promise.all(promises).then(([courses, skills, depts]) => {
      if (courses && courses.length > 0) {
        setCoursesList(courses);
        setAcademicCourses(courses);
      }
      if (skills && skills.length > 0) {
        setSkillsList(skills);
        setSkillTopics(skills);
      }
      if (depts && depts.length > 0) {
        setDepartments(depts);
      }
      setIsCatalogLoading(false);
    });
  }, []);

  useEffect(() => {
    fetchMyTutorProfile()
      .then((profile) => {
        if (profile) {
          setExistingProfile(profile);
          setProfileType(profile.profile_type);
          setHeadline(profile.headline);
          setBio(profile.bio);
          setSelectedSubjects(profile.subjects || []);
          setSelectedSkills(profile.skills || []);
          setAvailability(profile.availability || "");
          setIsActive(profile.is_active);
          setProofLinks(profile.proof_links?.length ? profile.proof_links : [""]);
        }
      })
      .catch(() => {
        // No existing profile
      })
      .finally(() => setIsLoading(false));
  }, []);

  const departmentOptions = useMemo(() => {
    const rawList = departments && departments.length > 0 ? departments : ACADEMIC_DEPARTMENTS;
    return [
      { id: 0, label: "All" },
      ...rawList.map((d) => {
        const label = d.name.replace(/^(Department|Faculty) of\s+/i, "").trim();
        return {
          id: d.id,
          label,
        };
      }),
    ];
  }, [departments]);

  const filteredCourses = useMemo(() => {
    return coursesList.filter((c) => {
      const matchDept = selectedDeptId === 0 || c.department_id === selectedDeptId;
      const searchQ = courseSearch.toLowerCase().trim();
      const matchSearch =
        !searchQ ||
        c.code.toLowerCase().includes(searchQ) ||
        c.title.toLowerCase().includes(searchQ) ||
        (c.department && c.department.toLowerCase().includes(searchQ)) ||
        (c.department_short_name && c.department_short_name.toLowerCase().includes(searchQ)) ||
        (c.department_name && c.department_name.toLowerCase().includes(searchQ));
      return matchDept && matchSearch;
    });
  }, [coursesList, selectedDeptId, courseSearch]);

  const filteredSkills = useMemo(() => {
    return skillsList.filter((s) => {
      const matchCat =
        skillCatFilter === "All" ||
        s.category.toLowerCase().includes(skillCatFilter.toLowerCase());
      const matchSearch =
        !skillSearch.trim() ||
        s.name.toLowerCase().includes(skillSearch.toLowerCase().trim()) ||
        s.category.toLowerCase().includes(skillSearch.toLowerCase().trim());
      return matchCat && matchSearch;
    });
  }, [skillsList, skillCatFilter, skillSearch]);

  const handleToggleSubject = (sub: string) => {
    setSelectedSubjects((prev) =>
      prev.includes(sub) ? prev.filter((s) => s !== sub) : [...prev, sub],
    );
  };

  const handleToggleSkill = (skill: string) => {
    setSelectedSkills((prev) =>
      prev.includes(skill) ? prev.filter((s) => s !== skill) : [...prev, skill],
    );
  };

  const renderCourseItem = useCallback(
    ({ item: c }: { item: AcademicCourse }) => {
      const itemIdentifier = `${c.code}: ${c.title}`;
      const isSelected =
        selectedSubjects.includes(itemIdentifier) ||
        selectedSubjects.includes(c.title) ||
        selectedSubjects.includes(c.code);

      return (
        <Pressable
          key={c.id}
          style={[styles.modalItemRow, isSelected && styles.modalItemRowSelected]}
          onPress={() => handleToggleSubject(itemIdentifier)}
        >
          <View style={styles.modalItemLeft}>
            <View style={styles.codeBadge}>
              <Text style={styles.codeBadgeText}>{c.code}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.modalItemTitle, isSelected && styles.modalItemTitleSelected]}>
                {c.title}
              </Text>
            </View>
          </View>
          <View style={[styles.checkboxBox, isSelected && styles.checkboxBoxActive]}>
            {isSelected ? <MaterialCommunityIcons name="check" size={13} color={appColors.white} /> : null}
          </View>
        </Pressable>
      );
    },
    [selectedSubjects],
  );

  const renderSkillItem = useCallback(
    ({ item: s }: { item: SkillTopic }) => {
      const isSelected = selectedSkills.includes(s.name);
      return (
        <Pressable
          key={s.id}
          style={[styles.modalItemRow, isSelected && styles.modalSkillRowSelected]}
          onPress={() => handleToggleSkill(s.name)}
        >
          <View style={styles.modalItemLeft}>
            <View style={[styles.codeBadge, { backgroundColor: appColors.surfaceMuted }]}>
              <MaterialCommunityIcons name="lightbulb-on-outline" size={16} color={appColors.icon} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.modalItemTitle, isSelected && styles.modalSkillTitleSelected]}>
                {s.name}
              </Text>
              <Text style={styles.modalItemSub}>{s.category}</Text>
            </View>
          </View>
          <View style={[styles.checkboxBox, isSelected && styles.checkboxBoxActiveGold]}>
            {isSelected ? <MaterialCommunityIcons name="check" size={13} color={appColors.icon} /> : null}
          </View>
        </Pressable>
      );
    },
    [selectedSkills],
  );

  const normalizeLinkedInUrl = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return "";
    return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  };

  const isLinkedInUrl = (raw: string) => {
    try {
      const parsed = new URL(normalizeLinkedInUrl(raw));
      const host = parsed.hostname.toLowerCase();
      return (parsed.protocol === "https:" || parsed.protocol === "http:") && (host === "linkedin.com" || host.endsWith(".linkedin.com"));
    } catch {
      return false;
    }
  };

  const pickProofFiles = async () => {
    const result = await DocumentPicker.getDocumentAsync({
      multiple: true,
      type: ["application/pdf", "image/jpeg", "image/png"],
    });
    if (result.canceled) return;
    const problems: string[] = [];
    const picked: ProofFile[] = [];
    for (const a of result.assets) {
      if (!/\.(pdf|jpe?g|png)$/i.test(a.name)) problems.push(`${a.name}: only PDF, JPG or PNG files are allowed.`);
      else if (a.size != null && a.size > 25 * 1024 * 1024) problems.push(`${a.name}: larger than 25MB.`);
      else picked.push({ uri: a.uri, name: a.name, mimeType: a.mimeType, file: a.file });
    }
    const existingCount = existingProfile?.documents?.length ?? 0;
    const room = 5 - (existingCount + proofFiles.length);
    if (picked.length > room) {
      problems.push(
        room <= 0
          ? "You can attach at most 5 certificates. To share more, add a LinkedIn URL below."
          : `You can attach at most 5 certificates; ${picked.length - room} not added. To share more, add a LinkedIn URL below.`,
      );
    }
    const added = picked.slice(0, Math.max(room, 0));
    if (added.length > 0) {
      setCertError(null);
      setProofFiles((prev) => [...prev, ...added]);
    }
    if (problems.length) showMessage("Some files weren't added", problems.join(" "));
  };

  const removeSubmittedDocument = (id: number) => {
    Alert.alert("Remove this certificate?", "Removing a submitted file sends your profile back to the admin for approval.", [
      { text: "Keep it", style: "cancel" },
      {
        text: "Remove",
        style: "destructive",
        onPress: async () => {
          try {
            await deleteTutorProofDocument(id);
            setExistingProfile(await fetchMyTutorProfile());
          } catch (err: any) {
            showMessage("Couldn't remove the file", uploadErrorMessage(err, "Please try again."));
          }
        },
      },
    ]);
  };

  const handleSave = async () => {
    if (existingProfile?.verification_status === "rejected") {
      showMessage(
        "Cannot reapply",
        "You cannot reapply because your application was rejected by an administrator. Please visit Student Affairs for assistance.",
      );
      return;
    }
    if (!photo && !existingProfile?.photo) {
      setPhotoError("Please add a profile photo.");
      setErrorMsg("Please add a profile photo before saving your profile.");
      return;
    }
    if (!headline.trim()) {
      setErrorMsg("Please provide a headline (e.g. 'Senior CS student | DSA & OOP tutor').");
      return;
    }
    if (!bio.trim()) {
      setErrorMsg("Please write a short bio explaining your background.");
      return;
    }
    if (selectedSubjects.length === 0 && selectedSkills.length === 0) {
      setErrorMsg("Please select at least one subject or skill.");
      return;
    }

    const links = proofLinks.map((l) => normalizeLinkedInUrl(l)).filter(Boolean);
    const totalCerts = (existingProfile?.documents?.length ?? 0) + proofFiles.length;
    if (totalCerts < 1) {
      setCertError("Please attach at least one certificate file.");
      setErrorMsg("Please attach at least one certificate file before saving your profile.");
      return;
    }
    setCertError(null);
    const invalidLink = links.find((l) => !isLinkedInUrl(l));
    if (invalidLink) {
      setErrorMsg("Only LinkedIn URLs (linkedin.com) are allowed for proof links.");
      return;
    }

    setIsSaving(true);
    setErrorMsg(null);

    const payload = {
      proof_links: links,
      profile_type: profileType,
      headline: headline.trim(),
      bio: bio.trim(),
      subjects: selectedSubjects,
      skills: selectedSkills,
      availability: availability.trim(),
      is_free: true,
      hourly_fee: null,
      is_active: isActive,
    };

    try {
      if (existingProfile) {
        await updateTutorProfile(existingProfile.id, payload, proofFiles, photo);
        showMessage("Applied for tutor successfully", "Your profile was sent to the admin for approval again. You'll be notified of the decision.");
      } else {
        await createTutorProfile(payload, proofFiles, photo);
        showMessage("Applied for tutor successfully", "An admin will review your proof. You'll be notified once it is approved or rejected.");
      }
      await pollSummary();
      router.replace("/(app)/tutoring");
    } catch (err: any) {
      const msg = uploadErrorMessage(err, "Failed to save tutor profile. Please try again.");
      setErrorMsg(msg);
      showMessage("Couldn't submit your application", msg);
    } finally {
      setIsSaving(false);
    }
  };

  if (isLoading) {
    return (
      <View style={styles.container}>
        <View style={[styles.topNavBar, { paddingTop: topOffset > 0 ? topOffset + 2 : 8 }]}>
          <Pressable
            style={styles.navBackBtn}
            onPress={handleBack}
          >
            <MaterialCommunityIcons name="arrow-left" size={20} color={appColors.onHeader} />
          </Pressable>
          <Text style={styles.topNavTitle}>Tutor Profile</Text>
          <NotificationBellButton />
        </View>
        <ScrollView style={styles.scrollContainer} contentContainerStyle={[styles.contentContainer, { paddingBottom: 40 }]}>
          <Skeleton width={120} height={20} borderRadius={4} style={{ marginBottom: 8 }} />
          <Skeleton width="100%" height={44} borderRadius={10} style={{ marginBottom: 16 }} />
          <Skeleton width={100} height={20} borderRadius={4} style={{ marginBottom: 8 }} />
          <Skeleton width="100%" height={80} borderRadius={10} style={{ marginBottom: 16 }} />
          <Skeleton width={140} height={20} borderRadius={4} style={{ marginBottom: 8 }} />
          <Skeleton width="100%" height={50} borderRadius={10} style={{ marginBottom: 16 }} />
          <Skeleton width="100%" height={48} borderRadius={10} style={{ marginTop: 12 }} />
        </ScrollView>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {/* Top Navigation Bar with Back Button */}
      <View style={[styles.topNavBar, { paddingTop: topOffset > 0 ? topOffset + 2 : 8 }]}>
        <Pressable
          style={styles.navBackBtn}
          onPress={handleBack}
        >
          <MaterialCommunityIcons name="arrow-left" size={20} color={appColors.primary} />
        </Pressable>
        <Text style={styles.topNavTitle}>
          {existingProfile ? "Edit Tutor Profile" : "Register Tutor Profile"}
        </Text>
        <NotificationBellButton />
      </View>

      <ScrollView
        style={styles.scrollContainer}
        contentContainerStyle={[
          styles.contentContainer,
          { paddingBottom: Math.max(insets.bottom + 40, 60) },
        ]}
      >

        {existingProfile?.verification_status === "rejected" ? (
          <View style={styles.errorBanner}>
            <MaterialCommunityIcons name="close-circle-outline" size={18} color={appColors.red700} style={{ marginRight: 8 }} />
            <Text style={styles.errorText}>
              Application rejected: {existingProfile.rejection_reason || "No reason given."} You cannot reapply because your application was rejected. Please visit Student Affairs for assistance.
            </Text>
          </View>
        ) : existingProfile?.admin_suspended ? (
          <View style={styles.errorBanner}>
            <MaterialCommunityIcons name="account-cancel-outline" size={18} color={appColors.red700} style={{ marginRight: 8 }} />
            <Text style={styles.errorText}>
              Your tutor profile was disabled by an administrator: {existingProfile.suspension_reason || "No reason given."}{" "}
              {existingProfile.verification_status === "pending"
                ? "Your reapplication is pending admin review."
                : "You can update your profile and reapply for admin review."}
            </Text>
          </View>
        ) : existingProfile && existingProfile.is_approved === false ? (
          <View style={[styles.errorBanner, { backgroundColor: "#FEF3C7", borderColor: "#F59E0B" }]}>
            <MaterialCommunityIcons name="clock-outline" size={18} color="#B45309" style={{ marginRight: 8 }} />
            <Text style={[styles.errorText, { color: "#92400E" }]}>
              You have already applied for tutor. Your application is pending admin approval; your profile will appear in student search once it is approved.
            </Text>
          </View>
        ) : showLiftedNotice ? (
          <View style={[styles.errorBanner, { backgroundColor: "#ECFDF5", borderColor: "#10B981" }]}>
            <MaterialCommunityIcons name="account-check-outline" size={18} color="#047857" style={{ marginRight: 8 }} />
            <Text style={[styles.errorText, { color: "#065F46" }]}>
              Your tutor profile was re-enabled. It is visible to students again.
            </Text>
          </View>
        ) : showApprovedNotice ? (
          <View style={[styles.errorBanner, { backgroundColor: "#ECFDF5", borderColor: "#10B981" }]}>
            <MaterialCommunityIcons name="check-circle-outline" size={18} color="#047857" style={{ marginRight: 8 }} />
            <Text style={[styles.errorText, { color: "#065F46" }]}>
              You have already applied for tutor and are approved. If you edit your profile, it will be sent to the admin for approval again.
            </Text>
          </View>
        ) : null}

        {errorMsg ? (
          <View style={styles.errorBanner}>
            <MaterialCommunityIcons name="alert-circle-outline" size={16} color={appColors.red700} style={{ marginRight: 6 }} />
            <Text style={styles.errorText}>{errorMsg}</Text>
          </View>
        ) : null}

        {/* Profile Type */}
        <Text style={styles.sectionHeading}>What role would you like to take?</Text>
        <View style={styles.typeOptionsRow}>
          <Pressable
            style={[styles.typeOptionBtn, profileType === "tutor" && styles.typeOptionActive]}
            onPress={() => setProfileType("tutor")}
          >
            <MaterialCommunityIcons
              name="book-open-variant"
              size={24}
              color={profileType === "tutor" ? appColors.primary : appColors.textSecondary}
              style={{ marginBottom: 4 }}
            />
            <Text style={[styles.typeOptionTitle, profileType === "tutor" && styles.typeOptionTitleActive]}>
              Course Tutor
            </Text>
            <Text style={styles.typeOptionSub}>Subject & exam prep</Text>
          </Pressable>

          <Pressable
            style={[styles.typeOptionBtn, profileType === "mentor" && styles.typeOptionActive]}
            onPress={() => setProfileType("mentor")}
          >
            <MaterialCommunityIcons
              name="briefcase-outline"
              size={24}
              color={profileType === "mentor" ? appColors.primary : appColors.textSecondary}
              style={{ marginBottom: 4 }}
            />
            <Text style={[styles.typeOptionTitle, profileType === "mentor" && styles.typeOptionTitleActive]}>
              Skills Mentor
            </Text>
            <Text style={styles.typeOptionSub}>Career & technical skills</Text>
          </Pressable>

          <Pressable
            style={[styles.typeOptionBtn, profileType === "both" && styles.typeOptionActive]}
            onPress={() => setProfileType("both")}
          >
            <MaterialCommunityIcons
              name="star-outline"
              size={24}
              color={profileType === "both" ? appColors.primary : appColors.textSecondary}
              style={{ marginBottom: 4 }}
            />
            <Text style={[styles.typeOptionTitle, profileType === "both" && styles.typeOptionTitleActive]}>
              Both
            </Text>
            <Text style={styles.typeOptionSub}>Academics & skills</Text>
          </Pressable>
        </View>

        <ProfilePhotoField
          required
          picked={photo}
          currentUrl={existingProfile?.photo}
          name={existingProfile?.tutor_name}
          error={photoError}
          disabled={isSaving}
          onPick={(image) => {
            setPhoto(image);
            setPhotoError(null);
            setErrorMsg(null);
          }}
        />

        {/* Headline */}
        <View style={styles.formGroup}>
          <TextInput
            style={styles.textInput}
            value={headline}
            onChangeText={setHeadline}
            placeholder="Profile Headline (e.g. Senior CS student • DSA, OOP & C++ Tutor)"
            placeholderTextColor={appColors.textMuted}
            maxLength={100}
          />
        </View>

        {/* Bio */}
        <View style={styles.formGroup}>
          <TextInput
            style={[styles.textInput, styles.textArea]}
            value={bio}
            onChangeText={setBio}
            placeholder="About You & Teaching Approach (academic background, experience, approach...)"
            placeholderTextColor={appColors.textMuted}
            multiline
            numberOfLines={4}
            maxLength={600}
          />
        </View>

        {/* Academic Subjects */}
        {(profileType === "tutor" || profileType === "both") && (
          <View style={styles.formGroup}>
            <View style={styles.labelRow}>
              <Text style={styles.label}>Academic Courses You Can Tutor</Text>
              <View style={styles.badgeWrap}>
                <Text style={styles.badgeText}>{selectedSubjects.length} selected</Text>
              </View>
            </View>

            {/* Dropdown Selector Trigger */}
            <Pressable
              style={styles.dropdownTrigger}
              onPress={() => setIsCourseModalOpen(true)}
            >
              <View style={styles.dropdownTriggerLeft}>
                <View style={styles.dropdownIconCircle}>
                  <MaterialCommunityIcons name="book-open-page-variant" size={20} color={appColors.primary} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.dropdownTitle}>Choose from Course Catalog</Text>
                  <Text style={styles.dropdownSub}>
                    {selectedSubjects.length > 0
                      ? `${selectedSubjects.length} courses chosen across degrees`
                      : "Tap to select CS, Accounting, Biotech, Islamic Studies & more"}
                  </Text>
                </View>
              </View>
              <View style={styles.dropdownArrowBox}>
                <MaterialCommunityIcons name="chevron-down" size={18} color={appColors.primary} />
              </View>
            </Pressable>

          </View>
        )}

        {/* Skills & Mentorship Topics */}
        {(profileType === "mentor" || profileType === "both") && (
          <View style={styles.formGroup}>
            <View style={styles.labelRow}>
              <Text style={styles.label}>Technical Skills & Mentorship Topics</Text>
              <View style={[styles.badgeWrap, { backgroundColor: appColors.surfaceMuted }]}>
                <Text style={[styles.badgeText, { color: appColors.icon }]}>
                  {selectedSkills.length} selected
                </Text>
              </View>
            </View>

            {/* Dropdown Selector Trigger */}
            <Pressable
              style={styles.dropdownTrigger}
              onPress={() => setIsSkillModalOpen(true)}
            >
              <View style={styles.dropdownTriggerLeft}>
                <View style={[styles.dropdownIconCircle, { }]}>
                  <MaterialCommunityIcons name="lightbulb-outline" size={20} color={appColors.icon} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.dropdownTitle}>Choose from Skills Catalog</Text>
                  <Text style={styles.dropdownSub}>
                    {selectedSkills.length > 0
                      ? `${selectedSkills.length} skills chosen`
                      : "Tap to select Python, Excel, Communication, Lab skills & more"}
                  </Text>
                </View>
              </View>
              <View style={styles.dropdownArrowBox}>
                <MaterialCommunityIcons name="chevron-down" size={18} color={appColors.icon} />
              </View>
            </Pressable>

          </View>
        )}

        {/* Availability Schedule */}
        <View style={styles.formGroup}>
          <Text style={styles.label}>Availability & Times</Text>
          <TextInput
            style={styles.textInput}
            value={availability}
            onChangeText={setAvailability}
            placeholder="e.g. Mon-Thu after 2:00 PM (LGU Library or CS Labs)"
            placeholderTextColor={appColors.textMuted}
          />
        </View>

        {/* Proof of expertise (reviewed by an admin) */}
        <View style={styles.formGroup}>
          <Text style={styles.label}>Proof of expertise</Text>
          <Text style={styles.switchSub}>Certificates, transcript or degree (PDF/JPG/PNG, up to 5 files, 25MB each). To share more, add a LinkedIn URL only.</Text>
          {existingProfile?.documents?.map((d) => (
            <View key={d.id} style={{ flexDirection: "row", alignItems: "center", marginTop: 8 }}>
              <MaterialCommunityIcons name="file-check-outline" size={18} color={appColors.primary} style={{ marginRight: 6 }} />
              <Text style={[styles.switchSub, { flex: 1 }]} numberOfLines={1}>{d.title || "Document"} (submitted)</Text>
              <Pressable onPress={() => removeSubmittedDocument(d.id)} hitSlop={8}>
                <MaterialCommunityIcons name="close-circle" size={18} color={appColors.textMuted} />
              </Pressable>
            </View>
          ))}
          {proofFiles.map((f, i) => (
            <View key={`${f.name}-${i}`} style={{ flexDirection: "row", alignItems: "center", marginTop: 8 }}>
              <MaterialCommunityIcons name="file-outline" size={18} color={appColors.textSecondary} style={{ marginRight: 6 }} />
              <Text style={[styles.switchSub, { flex: 1 }]} numberOfLines={1}>{f.name}</Text>
              <Pressable onPress={() => setProofFiles((prev) => prev.filter((_, j) => j !== i))}>
                <MaterialCommunityIcons name="close-circle" size={18} color={appColors.textMuted} />
              </Pressable>
            </View>
          ))}
          <Pressable
            style={[
              styles.textInput,
              { marginTop: 10, flexDirection: "row", alignItems: "center" },
              certError ? { borderColor: appColors.danger, borderWidth: 1.5, backgroundColor: appColors.red50 } : null,
            ]}
            onPress={pickProofFiles}
          >
            <MaterialCommunityIcons
              name={certError ? "alert-circle-outline" : "paperclip"}
              size={18}
              color={certError ? appColors.danger : appColors.primary}
              style={{ marginRight: 8 }}
            />
            <Text style={{ color: certError ? appColors.danger : appColors.primary, fontWeight: "600" }}>
              {certError ? "Attach file (at least 1 certificate required)" : "Attach certificates"}
            </Text>
          </Pressable>
          {certError ? (
            <Text style={{ color: appColors.danger, fontSize: 12, fontWeight: "600", marginTop: 4 }}>
              {certError}
            </Text>
          ) : null}
          {proofLinks.map((link, i) => (
            <TextInput
              key={i}
              style={[styles.textInput, { marginTop: 8 }]}
              value={link}
              onChangeText={(v) => setProofLinks((prev) => prev.map((l, j) => (j === i ? v : l)))}
              placeholder="https://www.linkedin.com/in/... (LinkedIn URL only)"
              placeholderTextColor={appColors.textMuted}
              autoCapitalize="none"
              keyboardType="url"
            />
          ))}
          {proofLinks.length < 5 && (
            <Pressable onPress={() => setProofLinks((prev) => [...prev, ""])} style={{ marginTop: 8 }}>
              <Text style={{ color: appColors.primary, fontWeight: "600" }}>+ Add another link</Text>
            </Pressable>
          )}
        </View>

        {/* Profile Active Toggle */}
        <View style={styles.formGroup}>
          <View style={styles.switchRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.switchLabel}>Profile Visible on Discovery Feed</Text>
              <Text style={styles.switchSub}>Allow other LGU students to find and book you</Text>
            </View>
            <Switch
              value={existingProfile?.admin_suspended ? false : isActive}
              onValueChange={setIsActive}
              disabled={Boolean(existingProfile?.admin_suspended)}
              trackColor={{ false: appColors.border, true: appColors.primary }}
              thumbColor={isActive ? appColors.gold : appColors.neutral100}
            />
          </View>
        </View>

        {/* Save Button */}
        <Pressable
          style={[styles.saveButton, (isSaving || (isPending && !existingProfile?.admin_suspended)) && styles.saveButtonDisabled]}
          onPress={handleSave}
          disabled={isSaving || (isPending && !existingProfile?.admin_suspended)}
        >
          {isSaving ? (
            <ActivityIndicator color={appColors.text} />
          ) : (
            <Text style={styles.saveButtonText}>
              {existingProfile?.verification_status === "approved" ? "Save & Submit" : "Apply for Tutor"}
            </Text>
          )}
        </Pressable>

        {/* Only for existing tutors: leave the programme and go back to a plain student */}
        {existingProfile && existingProfile.verification_status !== "rejected" && (
          <Pressable
            style={[styles.stopTutorButton, isStopping && styles.saveButtonDisabled]}
            onPress={confirmStopBeingTutor}
            disabled={isStopping}
          >
            {isStopping ? (
              <ActivityIndicator color={appColors.danger} />
            ) : (
              <>
                <MaterialCommunityIcons name="account-remove-outline" size={18} color={appColors.danger} />
                <Text style={styles.stopTutorText}>{isPending ? "Cancel Request" : "Stop being a tutor"}</Text>
              </>
            )}
          </Pressable>
        )}
      </ScrollView>

      {/* Courses Catalog Modal */}
      <Modal
        visible={isCourseModalOpen}
        animationType="slide"
        transparent={false}
        onRequestClose={() => setIsCourseModalOpen(false)}
      >
        {isCourseModalOpen && (
          <View style={[styles.modalContainer, { paddingTop: topOffset }]}>
            {/* Modal Header */}
            <View style={styles.modalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.modalHeaderTitle}>Select University Courses</Text>
                <Text style={styles.modalHeaderSub}>All LGU degrees & departments</Text>
              </View>
              <Pressable
                style={styles.modalCloseBtn}
                onPress={() => setIsCourseModalOpen(false)}
              >
                <MaterialCommunityIcons name="close" size={20} color={appColors.text} />
              </Pressable>
            </View>

            {/* Search Bar */}
            <View style={styles.modalSearchBox}>
              <MaterialCommunityIcons name="magnify" size={18} color={appColors.textSecondary} style={styles.modalSearchIcon} />
              <TextInput
                style={styles.modalSearchInput}
                placeholder="Search course code or title (e.g. AF-101, OOP, Biotech)..."
                placeholderTextColor={appColors.textMuted}
                value={courseSearch}
                onChangeText={setCourseSearch}
              />
              {courseSearch ? (
                <Pressable onPress={() => setCourseSearch("")} hitSlop={8}>
                  <MaterialCommunityIcons name="close-circle" size={16} color={appColors.textMuted} />
                </Pressable>
              ) : null}
            </View>

            {/* Department Filter Pills */}
            <View style={styles.modalFilterScrollWrap}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.modalFilterRow}
              >
                {departmentOptions.map((opt) => {
                  const isActiveDept = selectedDeptId === opt.id;
                  return (
                    <Pressable
                      key={opt.id}
                      style={[styles.modalFilterPill, isActiveDept && styles.modalFilterPillActive]}
                      onPress={() => setSelectedDeptId(opt.id)}
                    >
                      <Text
                        style={[
                          styles.modalFilterPillText,
                          isActiveDept && styles.modalFilterPillTextActive,
                        ]}
                      >
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>

            {/* Course List (Virtualized FlatList for 60fps performance) */}
            <FlatList
              data={filteredCourses}
              keyExtractor={(item) => String(item.id)}
              renderItem={renderCourseItem}
              initialNumToRender={15}
              maxToRenderPerBatch={15}
              windowSize={7}
              contentContainerStyle={{ padding: 16 }}
              style={styles.modalListScroll}
              ListEmptyComponent={
                isCatalogLoading ? (
                  <View style={{ padding: 40, alignItems: "center" }}>
                    <LoadingSkeleton variant="list" />
                    <Text style={{ color: appColors.textSecondary, marginTop: 10 }}>Loading courses catalog...</Text>
                  </View>
                ) : (
                  <View style={{ padding: 40, alignItems: "center" }}>
                    <MaterialCommunityIcons name="magnify" size={36} color={appColors.textSecondary} />
                    <Text style={{ fontSize: 15, fontWeight: "700", color: appColors.text, marginTop: 10 }}>
                      No courses found
                    </Text>
                    <Text style={{ fontSize: 13, color: appColors.textSecondary, textAlign: "center", marginTop: 4 }}>
                      Try another keyword or select a different department.
                    </Text>
                  </View>
                )
              }
            />

            {/* Modal Footer */}
            <View style={[styles.modalFooter, { paddingBottom: Math.max(insets.bottom + 12, 16) }]}>
              <Text style={styles.modalFooterCount}>
                {selectedSubjects.length} course{selectedSubjects.length !== 1 ? "s" : ""} chosen
              </Text>
              <Pressable
                style={styles.modalDoneBtn}
                onPress={() => setIsCourseModalOpen(false)}
              >
                <Text style={styles.modalDoneBtnText}>Done Selecting</Text>
              </Pressable>
            </View>
          </View>
        )}
      </Modal>

      {/* Skills Catalog Modal */}
      <Modal
        visible={isSkillModalOpen}
        animationType="slide"
        transparent={false}
        onRequestClose={() => setIsSkillModalOpen(false)}
      >
        {isSkillModalOpen && (
          <View style={[styles.modalContainer, { paddingTop: topOffset }]}>
            {/* Modal Header */}
            <View style={styles.modalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.modalHeaderTitle}>Select Skills & Topics</Text>
                <Text style={styles.modalHeaderSub}>Categorized skills & mentorship areas</Text>
              </View>
              <Pressable
                style={styles.modalCloseBtn}
                onPress={() => setIsSkillModalOpen(false)}
              >
                <MaterialCommunityIcons name="close" size={20} color={appColors.text} />
              </Pressable>
            </View>

            {/* Search Bar */}
            <View style={styles.modalSearchBox}>
              <MaterialCommunityIcons name="magnify" size={18} color={appColors.textSecondary} style={styles.modalSearchIcon} />
              <TextInput
                style={styles.modalSearchInput}
                placeholder="Search skills (e.g. Python, Excel, Communication)..."
                placeholderTextColor={appColors.textMuted}
                value={skillSearch}
                onChangeText={setSkillSearch}
              />
              {skillSearch ? (
                <Pressable onPress={() => setSkillSearch("")} hitSlop={8}>
                  <MaterialCommunityIcons name="close-circle" size={16} color={appColors.textMuted} />
                </Pressable>
              ) : null}
            </View>

            {/* Category Filter Pills */}
            <View style={styles.modalFilterScrollWrap}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.modalFilterRow}
              >
                {SKILL_CATEGORIES.map((cat) => {
                  const isActiveCat = skillCatFilter === cat;
                  return (
                    <Pressable
                      key={cat}
                      style={[styles.modalFilterPill, isActiveCat && styles.modalFilterPillActiveGold]}
                      onPress={() => setSkillCatFilter(cat)}
                    >
                      <Text
                        style={[
                          styles.modalFilterPillText,
                          isActiveCat && styles.modalFilterPillTextActiveGold,
                        ]}
                      >
                        {cat}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>

            {/* Skill List (Virtualized FlatList for 60fps performance) */}
            <FlatList
              data={filteredSkills}
              keyExtractor={(item) => String(item.id)}
              renderItem={renderSkillItem}
              initialNumToRender={15}
              maxToRenderPerBatch={15}
              windowSize={7}
              contentContainerStyle={{ padding: 16 }}
              style={styles.modalListScroll}
              ListEmptyComponent={
                isCatalogLoading ? (
                  <View style={{ padding: 40, alignItems: "center" }}>
                    <LoadingSkeleton variant="list" />
                    <Text style={{ color: appColors.textSecondary, marginTop: 10 }}>Loading skills catalog...</Text>
                  </View>
                ) : (
                  <View style={{ padding: 40, alignItems: "center" }}>
                    <Text style={{ fontSize: 32 }}>💡</Text>
                    <Text style={{ fontSize: 15, fontWeight: "700", color: appColors.text, marginTop: 10 }}>
                      No skills found
                    </Text>
                    <Text style={{ fontSize: 13, color: appColors.textSecondary, textAlign: "center", marginTop: 4 }}>
                      Try another keyword or choose another category.
                    </Text>
                  </View>
                )
              }
            />

            {/* Modal Footer */}
            <View style={[styles.modalFooter, { paddingBottom: Math.max(insets.bottom + 12, 16) }]}>
              <Text style={styles.modalFooterCount}>
                {selectedSkills.length} skill{selectedSkills.length !== 1 ? "s" : ""} chosen
              </Text>
              <Pressable
                style={styles.modalDoneBtn}
                onPress={() => setIsSkillModalOpen(false)}
              >
                <Text style={styles.modalDoneBtnText}>Done Selecting</Text>
              </Pressable>
            </View>
          </View>
        )}
      </Modal>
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
    fontWeight: "800",
    color: appColors.onHeader,
  },
  scrollContainer: {
    flex: 1,
  },
  contentContainer: {
    padding: 16,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: appColors.background,
  },
  loadingText: {
    marginTop: 12,
    color: appColors.textSecondary,
    fontSize: 14,
    fontWeight: "600",
  },
  title: {
    fontSize: 22,
    fontWeight: "800",
    color: appColors.text,
    marginBottom: 4,
  },
  subtitle: {
    fontSize: 13,
    color: appColors.textSecondary,
    marginBottom: 20,
    lineHeight: 18,
  },
  errorBanner: {
    backgroundColor: appColors.dangerBg,
    borderRadius: 10,
    padding: 12,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: appColors.red300,
  },
  errorText: {
    color: appColors.danger,
    fontSize: 13,
    fontWeight: "600",
  },
  sectionHeading: {
    fontSize: 14,
    fontWeight: "700",
    color: appColors.text,
    marginBottom: 10,
  },
  typeOptionsRow: {
    flexDirection: "row",
    gap: 10,
    marginBottom: 20,
  },
  typeOptionBtn: {
    flex: 1,
    backgroundColor: appColors.white,
    borderRadius: 12,
    padding: 12,
    borderWidth: 1.5,
    borderColor: appColors.border,
    alignItems: "center",
  },
  typeOptionActive: {
    borderColor: appColors.primary,
    backgroundColor: appColors.surfaceMuted,
  },
  typeOptionEmoji: {
    fontSize: 22,
    marginBottom: 4,
  },
  typeOptionTitle: {
    fontSize: 13,
    fontWeight: "700",
    color: appColors.textSecondary,
  },
  typeOptionTitleActive: {
    color: appColors.primary,
  },
  typeOptionSub: {
    fontSize: 10,
    color: appColors.textMuted,
    marginTop: 2,
    textAlign: "center",
  },
  formGroup: {
    marginBottom: 18,
  },
  labelRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 6,
  },
  label: {
    fontSize: 13,
    fontWeight: "700",
    color: appColors.text,
  },
  badgeWrap: {
    backgroundColor: appColors.surfaceMuted,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 10,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: "700",
    color: appColors.primary,
  },
  textInput: {
    backgroundColor: appColors.white,
    borderWidth: 1,
    borderColor: appColors.border,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 14,
    color: appColors.text,
  },
  textArea: {
    minHeight: 90,
    textAlignVertical: "top",
  },
  dropdownTrigger: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: appColors.white,
    borderWidth: 1.5,
    borderColor: appColors.border,
    borderRadius: 14,
    padding: 12,
    shadowColor: appColors.black,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.035,
    shadowRadius: 2,
    elevation: 1,
    marginBottom: 10,
  },
  dropdownTriggerLeft: {
    flexDirection: "row",
    alignItems: "center",
    flex: 1,
    gap: 10,
  },
  dropdownIconCircle: {
    width: 36,
    height: 36,


    justifyContent: "center",
    alignItems: "center",
  },
  dropdownEmoji: {
    fontSize: 18,
  },
  dropdownTitle: {
    fontSize: 13,
    fontWeight: "700",
    color: appColors.text,
  },
  dropdownSub: {
    fontSize: 11,
    color: appColors.textSecondary,
    marginTop: 1,
  },
  dropdownArrowBox: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: appColors.border,
    justifyContent: "center",
    alignItems: "center",
  },
  dropdownArrowText: {
    fontSize: 15,
    fontWeight: "800",
    color: appColors.textSecondary,
  },
  selectedBox: {
    backgroundColor: appColors.white,
    borderWidth: 1,
    borderColor: appColors.border,
    borderRadius: 12,
    padding: 10,
    marginBottom: 10,
  },
  selectedBoxLabel: {
    fontSize: 11,
    fontWeight: "700",
    color: appColors.textSecondary,
    marginBottom: 6,
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  chipsWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  selectedChip: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: appColors.surfaceMuted,
    borderWidth: 1,
    borderColor: appColors.border,
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: 16,
    gap: 6,
  },
  selectedChipText: {
    fontSize: 12,
    fontWeight: "700",
    color: appColors.primary,
  },
  selectedSkillChip: {
    backgroundColor: appColors.surfaceMuted,
    borderColor: appColors.amber300,
  },
  selectedSkillChipText: {
    color: appColors.icon,
  },
  chipRemoveBtn: {
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: appColors.blackA06,
    justifyContent: "center",
    alignItems: "center",
  },
  chipRemoveText: {
    fontSize: 10,
    fontWeight: "800",
    color: appColors.primary,
  },
  customAddRow: {
    flexDirection: "row",
    gap: 8,
  },
  customInput: {
    flex: 1,
    backgroundColor: appColors.white,
    borderWidth: 1,
    borderColor: appColors.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 13,
    color: appColors.text,
  },
  addBtn: {
    backgroundColor: appColors.surfaceMuted,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
    justifyContent: "center",
    alignItems: "center",
    borderWidth: 1,
    borderColor: appColors.border,
  },
  addBtnText: {
    color: appColors.primary,
    fontSize: 13,
    fontWeight: "700",
  },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: appColors.white,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: appColors.border,
    marginBottom: 14,
  },
  switchLabel: {
    fontSize: 13,
    fontWeight: "700",
    color: appColors.text,
  },
  switchSub: {
    fontSize: 11,
    color: appColors.textSecondary,
    marginTop: 2,
  },
  feeInputWrap: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: appColors.white,
    borderWidth: 1,
    borderColor: appColors.border,
    borderRadius: 12,
    paddingHorizontal: 14,
    marginTop: 8,
  },
  feeCurrency: {
    fontSize: 14,
    fontWeight: "700",
    color: appColors.textSecondary,
    marginRight: 6,
  },
  feeInput: {
    flex: 1,
    paddingVertical: 10,
    fontSize: 16,
    fontWeight: "700",
    color: appColors.text,
  },
  feeUnit: {
    fontSize: 13,
    color: appColors.textSecondary,
  },
  saveButton: {
    backgroundColor: appColors.gold,
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: "center",
    marginTop: 10,
    shadowColor: appColors.primary,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.035,
    shadowRadius: 4,
    elevation: 3,
  },
  stopTutorButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: appColors.danger,
    marginTop: 12,
  },
  stopTutorText: { color: appColors.danger, fontSize: 15, fontWeight: "800" },
  saveButtonDisabled: {
    opacity: 0.4,
  },
  saveButtonText: {
    color: appColors.black,
    fontSize: 15,
    fontWeight: "800",
  },
  modalContainer: {
    flex: 1,
    backgroundColor: appColors.background,
  },
  modalHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: appColors.white,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: appColors.border,
  },
  modalHeaderTitle: {
    fontSize: 17,
    fontWeight: "800",
    color: appColors.text,
  },
  modalHeaderSub: {
    fontSize: 12,
    color: appColors.textSecondary,
    marginTop: 1,
  },
  modalCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: appColors.border,
    justifyContent: "center",
    alignItems: "center",
  },
  modalCloseBtnText: {
    fontSize: 15,
    fontWeight: "700",
    color: appColors.textSecondary,
  },
  modalSearchBox: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: appColors.white,
    borderWidth: 1,
    borderColor: appColors.border,
    borderRadius: 12,
    marginHorizontal: 16,
    marginTop: 12,
    paddingHorizontal: 12,
    height: 44,
  },
  modalSearchIcon: {
    fontSize: 16,
    marginRight: 8,
  },
  modalSearchInput: {
    flex: 1,
    fontSize: 13,
    color: appColors.text,
  },
  modalFilterScrollWrap: {
    marginVertical: 10,
  },
  modalFilterRow: {
    paddingHorizontal: 16,
    gap: 8,
  },
  modalFilterPill: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 20,
    backgroundColor: appColors.white,
    borderWidth: 1,
    borderColor: appColors.border,
  },
  modalFilterPillActive: {
    backgroundColor: appColors.primary,
    borderColor: appColors.primary,
  },
  modalFilterPillActiveGold: {
    backgroundColor: appColors.primary,
    borderColor: appColors.primary,
  },
  modalFilterPillText: {
    fontSize: 12,
    fontWeight: "600",
    color: appColors.textSecondary,
  },
  modalFilterPillTextActive: {
    color: appColors.white,
    fontWeight: "700",
  },
  modalFilterPillTextActiveGold: {
    color: appColors.white,
    fontWeight: "700",
  },
  modalListScroll: {
    flex: 1,
  },
  modalItemRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: appColors.white,
    padding: 12,
    borderRadius: 12,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: appColors.border,
  },
  modalItemRowSelected: {
    borderColor: appColors.primary,
    backgroundColor: appColors.surfaceMuted,
  },
  modalSkillRowSelected: {
    borderColor: appColors.icon,
    backgroundColor: appColors.amber50,
  },
  modalItemLeft: {
    flexDirection: "row",
    alignItems: "center",
    flex: 1,
    gap: 10,
  },
  codeBadge: {
    backgroundColor: appColors.surfaceMuted,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  codeBadgeText: {
    fontSize: 11,
    fontWeight: "800",
    color: appColors.primary,
  },
  modalItemTitle: {
    fontSize: 13,
    fontWeight: "700",
    color: appColors.text,
  },
  modalItemTitleSelected: {
    color: appColors.primary,
  },
  modalSkillTitleSelected: {
    color: appColors.icon,
  },
  modalItemSub: {
    fontSize: 11,
    color: appColors.textSecondary,
    marginTop: 2,
  },
  checkboxBox: {
    width: 24,
    height: 24,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: appColors.border,
    justifyContent: "center",
    alignItems: "center",
    marginLeft: 8,
  },
  checkboxBoxActive: {
    backgroundColor: appColors.primary,
    borderColor: appColors.primary,
  },
  checkboxBoxActiveGold: {
    backgroundColor: appColors.surfaceMuted,
    borderColor: appColors.icon,
  },
  checkboxTick: {
    color: appColors.white,
    fontSize: 13,
    fontWeight: "800",
  },
  checkboxTickGold: {
    color: appColors.white,
    fontSize: 13,
    fontWeight: "800",
  },
  modalFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: appColors.white,
    borderTopWidth: 1,
    borderTopColor: appColors.border,
    paddingHorizontal: 16,
    paddingTop: 12,
  },
  modalFooterCount: {
    fontSize: 13,
    fontWeight: "700",
    color: appColors.text,
  },
  modalDoneBtn: {
    backgroundColor: appColors.primary,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 10,
  },
  modalDoneBtnText: {
    color: appColors.white,
    fontSize: 13,
    fontWeight: "700",
  },
});
