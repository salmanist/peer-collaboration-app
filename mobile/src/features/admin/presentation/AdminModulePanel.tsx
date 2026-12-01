import { ProfileAvatar } from "../../../core/components/ProfilePhoto";
import { WarningChip } from "./WarningChip";
import { RatingPair } from "../../reports/presentation/RatingPair";
import type { RatingEntry } from "../../reports/data/reportsApi";
import { colors as appColors } from "../../../core/ui/theme";
import { LoadingSkeleton } from "../../../core/components/LoadingSkeleton";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Linking, Modal, Platform, Pressable, StyleSheet, View } from "react-native";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { Text, TextInput } from "../../../core/ui/AppText";
import { apiClient } from "../../../core/network/apiClient";

export type ManagedModule = "library" | "printing" | "rides";
type RecordFile = { name: string; url: string };
type RecordItem = { warnings?: number; pending_reports?: number; ratings?: RatingEntry[]; id: number; photo?: string | null; title: string; description: string; owner_email: string; status: string; actions: string[]; files?: RecordFile[] };
type Result = { count: number; next: string | null; previous: string | null; results: RecordItem[] };
const sections = {
  library: [{ key: "projects", label: "Projects" }, { key: "notes", label: "Notes" }],
  printing: [{ key: "requests", label: "Print Requests" }, { key: "printers", label: "Printers" }, { key: "ratings", label: "Ratings" }],
  rides: [{ key: "history", label: "Ride History" }, { key: "profiles", label: "Driver Approvals" }],
};
const labels: Record<string, string> = { approve: "Approve", revoke: "Revoke approval", approved: "Approve", rejected: "Reject", pending: "Mark pending", cancel: "Cancel", decline: "Decline", delete: "Delete" };
const errorMessage = (err: any) => err?.response?.data?.detail || "Could not complete the request. Please try again.";

export function AdminModulePanel({ module, refreshing, pendingCounts, onMutate }: { module: ManagedModule; refreshing: boolean; pendingCounts?: Record<string, number>; onMutate?: () => void }) {
  const [kind, setKind] = useState(sections[module][0].key);
  const [group, setGroup] = useState<"scheduled" | "realtime">("scheduled");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Result | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<{ item: RecordItem; action: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const timer = setTimeout(() => { setQuery(search); setPage(1); }, 300);
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    apiClient.get<Result>(`/admin/modules/${module}/`, { params: { kind, page, search: query, ...(module === "rides" && kind === "history" ? { group } : {}) }, signal: controller.signal })
      .then(res => { if (!controller.signal.aborted) setData(res.data); })
      .catch(err => { if (!controller.signal.aborted) { setError(errorMessage(err)); setData(null); } })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [module, kind, group, page, query, refreshing, revision]);

  const act = useCallback(async () => {
    if (!pending || busy) return;
    setBusy(true);
    setError("");
    try {
      await apiClient.patch(`/admin/modules/${module}/`, { id: pending.item.id, action: pending.action }, { params: { kind } });
      setPending(null);
      onMutate?.();
      if (data?.results.length === 1 && page > 1) setPage(page - 1);
      else setRevision(value => value + 1);
    } catch (err) {
      setPending(null);
      setError(errorMessage(err));
    } finally { setBusy(false); }
  }, [pending, busy, module, kind, data, page]);

  return <View style={styles.section}>
    <View style={styles.row}>{sections[module].map(tab => {
      const badge = pendingCounts?.[tab.key] || 0;
      return <Pressable key={tab.key} style={[styles.tab, { flexDirection: "row", alignItems: "center", gap: 6 }, kind === tab.key && styles.selected]} onPress={() => { setKind(tab.key); setPage(1); setSearch(""); setQuery(""); onMutate?.(); }}>
        <Text style={{ color: kind === tab.key ? appColors.white : appColors.primary }}>{tab.label}</Text>
        {badge > 0 && <View style={{ backgroundColor: appColors.danger, borderRadius: 9, minWidth: 18, height: 18, paddingHorizontal: 5, alignItems: "center", justifyContent: "center" }}><Text style={{ color: appColors.white, fontSize: 10, fontWeight: "800" }}>{badge}</Text></View>}
      </Pressable>;
    })}</View>
    {module === "rides" && kind === "history" && <View style={styles.row}>{([["scheduled", "Scheduled Rides"], ["realtime", "Real-time Campus Lifts"]] as const).map(([key, label]) =>
      <Pressable key={key} style={[styles.tab, group === key && styles.selected]} onPress={() => { setGroup(key); setPage(1); }}>
        <Text style={{ color: group === key ? appColors.white : appColors.primary }}>{label}</Text>
      </Pressable>)}</View>}
    <TextInput accessibilityLabel="Search admin records" placeholder="Search by title, email, or record ID" value={search} onChangeText={setSearch} style={styles.input} />
    <View style={styles.row}><Text>{data?.count ?? 0} records</Text><Pressable onPress={() => { setRevision(v => v + 1); onMutate?.(); }}><Text style={styles.link}>Refresh</Text></Pressable></View>
    {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
    {loading ? <LoadingSkeleton variant="list" /> : data?.results.length === 0 ? <Text>No records found.</Text> : data?.results.map((item, i) => <View key={`${item.id}-${i}`} style={styles.card}>
      {item.photo !== undefined && <ProfileAvatar uri={item.photo} name={item.owner_email} size={52} />}
      <Text style={styles.title}>{item.title}</Text>
      <Text style={styles.meta}>#{item.id} · {item.owner_email}</Text>
      {!!item.description && <Text>{item.description}</Text>}
      {item.warnings !== undefined && <WarningChip warnings={item.warnings} pending={item.pending_reports} />}
      <RatingPair ratings={item.ratings} />
      {!!item.status && <Text style={styles.link}>Status: {item.status.replaceAll("_", " ")}</Text>}
      {!!item.files?.length && (
        <View style={styles.row}>
          {item.files.map((f, idx) => (
            <Pressable
              key={`${item.id}-file-${idx}`}
              style={styles.fileChip}
              onPress={() => {
                if (Platform.OS === "web" && typeof window !== "undefined") {
                  window.open(f.url, "_blank", "noopener,noreferrer");
                } else {
                  void Linking.openURL(f.url);
                }
              }}
            >
              <MaterialCommunityIcons name="file-document-outline" size={15} color={appColors.primary} />
              <Text style={styles.fileChipText} numberOfLines={1}>{f.name}</Text>
              <MaterialCommunityIcons name="open-in-new" size={13} color={appColors.primary} />
            </Pressable>
          ))}
        </View>
      )}
      <View style={styles.row}>{item.actions.map(action => <Pressable key={action} disabled={busy} style={styles.action} onPress={() => setPending({ item, action })}>
        <Text style={{ color: action === "delete" ? appColors.red700 : appColors.primary }}>{labels[action] || action}</Text>
      </Pressable>)}</View>
    </View>)}
    {!!data && <View style={styles.row}>
      <Pressable disabled={!data.previous || loading} onPress={() => setPage(v => v - 1)} style={{ opacity: data.previous ? 1 : 0.4 }}><Text>Previous</Text></Pressable>
      <Text>Page {page}</Text>
      <Pressable disabled={!data.next || loading} onPress={() => setPage(v => v + 1)} style={{ opacity: data.next ? 1 : 0.4 }}><Text>Next</Text></Pressable>
    </View>}
    <Modal visible={!!pending} transparent animationType="fade" onRequestClose={() => { if (!busy) setPending(null); }}>
      <View style={styles.overlay}><View style={styles.dialog}>
        <Text style={styles.title}>{labels[pending?.action || ""]} record?</Text>
        <Text>{pending?.item.title}</Text>
        <Text>{pending?.action === "delete" ? "This permanently removes the record and its related data." : "This changes the record for all participants."}</Text>
        <View style={styles.row}>
          <Pressable disabled={busy} onPress={() => setPending(null)} style={styles.action}><Text>Go back</Text></Pressable>
          <Pressable disabled={busy} onPress={() => void act()} style={[styles.tab, styles.selected]}>{busy ? <ActivityIndicator color={appColors.white} /> : <Text style={{ color: appColors.white }}>Confirm</Text>}</Pressable>
        </View>
      </View></View>
    </Modal>
  </View>;
}

const styles = StyleSheet.create({
  section: { gap: 14 }, row: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 12 },
  tab: { padding: 10, borderRadius: 8, backgroundColor: appColors.surfaceMuted }, selected: { backgroundColor: appColors.primary },
  input: { backgroundColor: appColors.white, padding: 12, borderWidth: 1, borderColor: appColors.border, borderRadius: 10, ...(Platform.OS === "web" ? { outlineWidth: 0 } : {}) },
  card: { backgroundColor: appColors.white, borderRadius: 12, borderWidth: 1, borderColor: appColors.border, padding: 16, gap: 10 },
  title: { fontSize: 16, fontWeight: "700", color: appColors.primary }, meta: { fontSize: 12, color: appColors.textSecondary },
  link: { color: appColors.primary, fontWeight: "600" }, error: { color: appColors.red700 }, action: { padding: 10, borderRadius: 8, backgroundColor: appColors.border },
  overlay: { flex: 1, justifyContent: "center", alignItems: "center", backgroundColor: appColors.blackA30, padding: 24 },
  dialog: { backgroundColor: appColors.white, borderRadius: 16, padding: 24, gap: 16, width: "100%", maxWidth: 440 },
  fileChip: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: appColors.surfaceMuted, borderWidth: 1, borderColor: appColors.border, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6, maxWidth: "100%" },
  fileChipText: { color: appColors.primary, fontSize: 12, fontWeight: "600", flexShrink: 1 },
});
