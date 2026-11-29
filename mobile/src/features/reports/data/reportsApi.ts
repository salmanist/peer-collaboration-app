import { Platform } from "react-native";

import { apiClient } from "../../../core/network/apiClient";

export type ReportKind = "tutor" | "printer" | "driver" | "student" | "lost_and_found" | "marketplace";

export type StudentReviewSource = "tutoring" | "printing" | "ride" | "scheduled_ride" | "peer_lift";

// How providers rated a student (shown on request cards).
export interface StudentRating {
  average: number;
  count: number;
}

// One side's rating of a finished service, already labelled for its role ("Rating by tutor", "Rating by learner", ...).
export interface RatingEntry {
  label: string;
  rating: number;
  comment: string;
  who: string;
}

export async function submitProviderReview(payload: {
  targetUserId: number;
  source: StudentReviewSource;
  sourceId: number;
  rating: number;
  comment: string;
}) {
  await apiClient.post("/reports/provider-reviews/", {
    target_user_id: payload.targetUserId,
    source: payload.source,
    source_id: payload.sourceId,
    rating: payload.rating,
    comment: payload.comment,
  });
}

export async function submitStudentReview(payload: {
  targetUserId: number;
  source: StudentReviewSource;
  sourceId: number;
  rating: number;
  comment: string;
}) {
  const { data } = await apiClient.post<{ rating: StudentRating }>("/reports/student-reviews/", {
    target_user_id: payload.targetUserId,
    source: payload.source,
    source_id: payload.sourceId,
    rating: payload.rating,
    comment: payload.comment,
  });
  return data;
}

export const REPORT_REASONS = [
  { key: "misconduct", label: "Misconduct" },
  { key: "false_information", label: "False information about the service" },
  { key: "no_show", label: "Did not show up / deliver" },
  { key: "unsafe", label: "Unsafe behaviour" },
  { key: "overcharging", label: "Asked for money / overcharged" },
  { key: "other", label: "Other" },
] as const;

export interface ReportFile {
  uri: string;
  name: string;
  mimeType?: string | null;
  file?: File; // web needs the real File
}

export async function fetchReportEligibility(kind: ReportKind, targetUserId: number, contextKey?: string) {
  const { data } = await apiClient.get<{ can_report: boolean; reason: string; already_reported?: boolean }>("/reports/eligibility/", {
    params: { kind, target_user_id: targetUserId, ...(contextKey ? { context_key: contextKey } : {}) },
  });
  return data;
}

export async function submitReport(payload: {
  kind: ReportKind;
  targetUserId: number;
  contextKey?: string;
  reason: string;
  description: string;
  files: ReportFile[];
}) {
  const form = new FormData();
  form.append("kind", payload.kind);
  form.append("target_user_id", String(payload.targetUserId));
  if (payload.contextKey) form.append("context_key", payload.contextKey);
  form.append("reason", payload.reason);
  form.append("description", payload.description);
  for (const f of payload.files) {
    if (Platform.OS === "web" && f.file) {
      form.append("documents", f.file, f.name);
    } else {
      form.append("documents", { uri: f.uri, name: f.name, type: f.mimeType ?? "application/octet-stream" } as unknown as Blob);
    }
  }
  const { data } = await apiClient.post<{ id: number; status: string }>("/reports/", form);
  return data;
}
