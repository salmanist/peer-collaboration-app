import { Platform } from "react-native";
import { apiClient } from "../../../core/network/apiClient";
import { appendImageToFormData, getMultipartHeaders, type PickedImage } from "../../../core/network/imageUpload";
import type {
  AcademicCourse,
  CollaborationRequest,
  CreateCollaborationPayload,
  CreateSessionReviewPayload,
  CreateTutoringSessionPayload,
  CreateTutorProfilePayload,
  PaginatedResponse,
  ProofFile,
  SessionReview,
  SessionStatus,
  SkillTopic,
  TutorProfile,
  TutoringChatMessage,
  TutoringNotificationSummary,
  TutoringSession,
} from "../tutoring";

export async function fetchAcademicCourses(params?: { department?: string; search?: string }) {
  const { data } = await apiClient.get<AcademicCourse[]>("/tutoring/catalog/courses/", { params });
  return data;
}

export async function fetchSkillTopics(params?: { category?: string; search?: string }) {
  const { data } = await apiClient.get<SkillTopic[]>("/tutoring/catalog/skills/", { params });
  return data;
}

export async function fetchTutors(params?: {
  profile_type?: string;
  is_free?: boolean;
  subject?: string;
  skill?: string;
  search?: string;
  page?: number;
}) {
  const { data } = await apiClient.get<PaginatedResponse<TutorProfile>>("/tutoring/tutors/", { params });
  return data;
}

export async function fetchTutor(id: number) {
  const { data } = await apiClient.get<TutorProfile>(`/tutoring/tutors/${id}/`);
  return data;
}

export async function fetchMyTutorProfile() {
  try {
    const { data } = await apiClient.get<TutorProfile>("/tutoring/tutors/me/");
    return data;
  } catch (err: any) {
    if (err?.response?.status === 404 || err?.response?.status === 400) {
      return null;
    }
    throw err;
  }
}

// Profile + proof is sent as multipart so certificates can be attached. List fields go as JSON strings.
async function buildTutorForm(payload: Partial<CreateTutorProfilePayload>, files: ProofFile[], photo?: PickedImage | null) {
  const form = new FormData();
  if (photo) await appendImageToFormData(form, "photo", photo);
  for (const [key, value] of Object.entries(payload)) {
    if (value === undefined || value === null) continue;
    form.append(key, Array.isArray(value) ? JSON.stringify(value) : String(value));
  }
  for (const f of files) {
    if (Platform.OS === "web" && f.file) {
      form.append("documents", f.file, f.name);
    } else {
      form.append("documents", { uri: f.uri, name: f.name, type: f.mimeType ?? "application/octet-stream" } as unknown as Blob);
    }
  }
  return form;
}

export async function createTutorProfile(payload: CreateTutorProfilePayload, files: ProofFile[] = [], photo?: PickedImage | null) {
  const { data } = await apiClient.post<TutorProfile>("/tutoring/tutors/", await buildTutorForm(payload, files, photo));
  return data;
}

export async function deleteTutorProofDocument(id: number) {
  await apiClient.delete(`/tutoring/tutors/documents/${id}/`);
}

// Stop being a tutor: deletes the profile on the server (upcoming sessions are cancelled there).
export async function deleteMyTutorProfile() {
  await apiClient.delete("/tutoring/tutors/me/");
}

export async function updateTutorProfile(id: number, payload: Partial<CreateTutorProfilePayload>, files: ProofFile[] = [], photo?: PickedImage | null) {
  const { data } = await apiClient.patch<TutorProfile>(`/tutoring/tutors/${id}/`, await buildTutorForm(payload, files, photo));
  return data;
}

export async function fetchTutoringSessions(params?: {
  role?: "tutor" | "learner";
  status?: SessionStatus;
  page?: number;
}) {
  const { data } = await apiClient.get<PaginatedResponse<TutoringSession>>("/tutoring/sessions/", { params });
  return data;
}

export async function fetchTutoringSession(id: number) {
  const { data } = await apiClient.get<TutoringSession>(`/tutoring/sessions/${id}/`);
  return data;
}

export async function createTutoringSession(payload: CreateTutoringSessionPayload) {
  const { data } = await apiClient.post<TutoringSession>("/tutoring/sessions/", payload);
  return data;
}

export async function updateTutoringSessionStatus(id: number, status: SessionStatus | "started") {
  const { data } = await apiClient.patch<TutoringSession>(`/tutoring/sessions/${id}/status/`, { status });
  return data;
}

export async function setMeetingLink(id: number, meetingLink: string) {
  const { data } = await apiClient.patch<TutoringSession>(`/tutoring/sessions/${id}/status/`, {
    status: "meeting_link",
    meeting_link: meetingLink,
  });
  return data;
}

export async function createSessionReview(payload: CreateSessionReviewPayload) {
  const { data } = await apiClient.post<SessionReview>("/tutoring/reviews/", payload);
  return data;
}

export async function fetchCollaborations(params?: {
  category?: string;
  status?: string;
  search?: string;
  page?: number;
}) {
  const { data } = await apiClient.get<PaginatedResponse<CollaborationRequest>>("/tutoring/collaborations/", { params });
  return data;
}

export async function createCollaboration(payload: CreateCollaborationPayload) {
  const { data } = await apiClient.post<CollaborationRequest>("/tutoring/collaborations/", payload);
  return data;
}

export async function updateCollaboration(id: number, payload: Partial<CreateCollaborationPayload & { status: "open" | "closed" }>) {
  const { data } = await apiClient.patch<CollaborationRequest>(`/tutoring/collaborations/${id}/`, payload);
  return data;
}

export async function deleteCollaboration(id: number) {
  await apiClient.delete(`/tutoring/collaborations/${id}/`);
}

export async function fetchSessionChatMessages(sessionId: number) {
  const { data } = await apiClient.get<PaginatedResponse<TutoringChatMessage>>(`/tutoring/sessions/${sessionId}/messages/`);
  return data;
}

export async function sendSessionChatMessage(
  sessionId: number,
  payload: { body?: string; image?: { uri: string; name?: string; type?: string } | null },
) {
  let requestData: any;
  let isFormData = false;

  if (payload.image) {
    const formData = new FormData();
    if (payload.body) formData.append("body", payload.body);
    await appendImageToFormData(formData, "image", payload.image);
    requestData = formData;
    isFormData = true;
  } else {
    requestData = { body: payload.body ?? "" };
  }

  const { data } = await apiClient.post<TutoringChatMessage>(
    `/tutoring/sessions/${sessionId}/messages/`,
    requestData,
    getMultipartHeaders(isFormData) ? { headers: getMultipartHeaders(isFormData) } : undefined,
  );
  return data;
}

export async function fetchTutoringNotificationSummary() {
  const { data } = await apiClient.get<TutoringNotificationSummary>("/tutoring/summary/");
  return data;
}
