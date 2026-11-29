import { MaterialCommunityIcons } from "@expo/vector-icons";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Alert, Linking, Pressable, ScrollView, StyleSheet, View } from "react-native";

import { Text, TextInput } from "../../../core/ui/AppText";
import { apiClient } from "../../../core/network/apiClient";
import { errorMessage } from "../../../core/network/errorMessage";
import { colors } from "../../../core/ui/theme";

type ReportModule = "all" | "tutoring" | "printing" | "rides" | "lost_and_found" | "marketplace";

interface ReportItem {
  id: number;
  kind: "tutor" | "printer" | "driver" | "student" | "lost_and_found" | "marketplace";
  source?: string;
  reason: string;
  description: string;
  status: "pending" | "upheld" | "dismissed";
  admin_note: string;
  created_at: string;
  reporter_name: string;
  reporter_email: string;
  target_name: string;
  target_email: string;
  target_strikes: number;
  evidence: { id: number; title: string; url: string }[];
}

const MODULE_TABS: { key: ReportModule; label: string; icon: keyof typeof MaterialCommunityIcons.glyphMap }[] = [
  { key: "all", label: "All", icon: "view-grid-outline" },
  { key: "tutoring", label: "Peer Tutoring", icon: "school-outline" },
  { key: "printing", label: "Print Center", icon: "printer" },
  { key: "rides", label: "Ride Sharing", icon: "car-outline" },
  { key: "lost_and_found", label: "Lost & Found", icon: "map-marker-question-outline" },
  { key: "marketplace", label: "Marketplace", icon: "storefront-outline" },
];

const KIND_ICON: Record<ReportItem["kind"], keyof typeof MaterialCommunityIcons.glyphMap> = {
  tutor: "school-outline",
  printer: "printer",
  driver: "car-outline",
  student: "account-outline",
  lost_and_found: "map-marker-question-outline",
  marketplace: "storefront-outline",
};

const KIND_DISPLAY: Record<ReportItem["kind"], string> = {
  tutor: "Peer Tutoring",
  printer: "Print Center",
  driver: "Ride Sharing",
  student: "Student",
  lost_and_found: "Lost & Found",
  marketplace: "Marketplace",
};

/** Review queue: filter by status and module, uphold (warning; disabling on the 3rd) or dismiss each student report. */
export function AdminReportsPanel({ onChanged }: { onChanged?: () => void }) {
  const [filter, setFilter] = useState<"pending" | "all">("pending");
  const [moduleFilter, setModuleFilter] = useState<ReportModule>("all");
  const [items, setItems] = useState<ReportItem[]>([]);
  const [moduleCounts, setModuleCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [openId, setOpenId] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await apiClient.get<{ results: ReportItem[]; module_counts?: Record<string, number> }>(
        "/admin/reports/",
        { params: { status: filter, module: moduleFilter } },
      );
      setItems(data.results);
      if (data.module_counts) setModuleCounts(data.module_counts);
    } catch (err: any) {
      Alert.alert("Couldn't load reports", errorMessage(err?.response?.data, "Please try again."));
    } finally {
      setLoading(false);
    }
  }, [filter, moduleFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const decide = async (id: number, action: "uphold" | "dismiss") => {
    if (!note.trim()) {
      Alert.alert("Note required", "Add a short note explaining your decision; it is shared with the student(s) involved.");
      return;
    }
    setBusy(true);
    try {
      const { data } = await apiClient.patch<{ result: string }>("/admin/reports/", { id, action, note: note.trim() });
      setOpenId(null);
      setNote("");
      onChanged?.();
      await load();
      Alert.alert("Decision saved", action === "dismiss" ? "Report dismissed." : `Report upheld (${data.result}).`);
    } catch (err: any) {
      Alert.alert("Couldn't save the decision", errorMessage(err?.response?.data?.error ? { detail: err.response.data.error } : err?.response?.data, "Please try again."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View>
      {/* Status filter: Pending / All */}
      <View style={styles.filters}>
        {(["pending", "all"] as const).map((f) => (
          <Pressable key={f} style={[styles.filter, filter === f && styles.filterActive]} onPress={() => setFilter(f)}>
            <Text style={[styles.filterText, filter === f && { color: colors.white }]}>{f === "pending" ? "Pending" : "All"}</Text>
          </Pressable>
        ))}
      </View>

      {/* Module toggles */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.moduleRow}>
        {MODULE_TABS.map((m) => {
          const active = moduleFilter === m.key;
          const count = moduleCounts[m.key] ?? 0;
          return (
            <Pressable
              key={m.key}
              style={[styles.modulePill, active && styles.modulePillActive]}
              onPress={() => setModuleFilter(m.key)}
            >
              <MaterialCommunityIcons
                name={m.icon}
                size={15}
                color={active ? colors.white : colors.primary}
              />
              <Text style={[styles.modulePillText, active && { color: colors.white }]}>{m.label}</Text>
              {count > 0 ? (
                <View style={[styles.countBadge, filter === "pending" ? { backgroundColor: colors.danger } : active && styles.countBadgeActive]}>
                  <Text style={[styles.countBadgeText, filter === "pending" ? { color: colors.white } : active && { color: colors.primary }]}>{count}</Text>
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </ScrollView>

      {loading ? (
        <ActivityIndicator color={colors.primary} style={{ marginTop: 24 }} />
      ) : items.length === 0 ? (
        <Text style={styles.empty}>No reports in this module.</Text>
      ) : (
        items.map((r) => (
          <View key={r.id} style={styles.card}>
            <View style={styles.row}>
              <MaterialCommunityIcons name={KIND_ICON[r.kind] || "flag-outline"} size={20} color={colors.primary} />
              <View style={{ flex: 1 }}>
                <Text style={styles.title}>
                  {r.target_name} ({r.kind === "student" && r.source ? `Student, from ${r.source.replace("_", " ")}` : KIND_DISPLAY[r.kind] || r.kind})
                </Text>
                <Text style={styles.meta}>{r.target_email} | confirmed reports so far: {r.target_strikes}/3</Text>
              </View>
              <View style={[styles.badge, r.status === "upheld" ? styles.badgeRed : r.status === "dismissed" ? styles.badgeGrey : styles.badgeAmber]}>
                <Text style={styles.badgeText}>{r.status}</Text>
              </View>
            </View>

            <Text style={styles.reason}>{r.reason}</Text>
            <Text style={styles.desc}>{r.description}</Text>
            <Text style={styles.meta}>Reported by {r.reporter_name} ({r.reporter_email}) on {r.created_at.slice(0, 10)}</Text>

            {r.evidence.map((e) => (
              <Pressable key={e.id} style={styles.row} onPress={() => Linking.openURL(e.url)}>
                <MaterialCommunityIcons name="file-document-outline" size={16} color={colors.primary} />
                <Text style={styles.link} numberOfLines={1}>{e.title || "Proof"}</Text>
              </Pressable>
            ))}

            {r.status !== "pending" && r.admin_note ? <Text style={styles.meta}>Admin note: {r.admin_note}</Text> : null}

            {r.status === "pending" &&
              (openId === r.id ? (
                <View style={{ marginTop: 10, gap: 8 }}>
                  <TextInput
                    style={styles.input}
                    value={note}
                    onChangeText={setNote}
                    placeholder="Note for the student(s) (required)"
                    placeholderTextColor={colors.textMuted}
                    multiline
                  />
                  <View style={styles.row}>
                    <Pressable style={[styles.btn, { backgroundColor: colors.danger }]} disabled={busy} onPress={() => void decide(r.id, "uphold")}>
                      <Text style={styles.btnText}>{r.target_strikes >= 2 ? "Uphold & disable" : "Uphold & warn"}</Text>
                    </Pressable>
                    <Pressable style={[styles.btn, { backgroundColor: colors.primary }]} disabled={busy} onPress={() => void decide(r.id, "dismiss")}>
                      <Text style={styles.btnText}>Dismiss</Text>
                    </Pressable>
                    <Pressable style={[styles.btn, styles.btnGhost]} onPress={() => { setOpenId(null); setNote(""); }}>
                      <Text style={[styles.btnText, { color: colors.text }]}>Cancel</Text>
                    </Pressable>
                  </View>
                </View>
              ) : (
                <Pressable style={[styles.btn, { backgroundColor: colors.primary, marginTop: 10, alignSelf: "flex-start" }]} onPress={() => { setOpenId(r.id); setNote(""); }}>
                  <Text style={styles.btnText}>Review</Text>
                </Pressable>
              ))}
          </View>
        ))
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  filters: { flexDirection: "row", gap: 8, marginBottom: 10 },
  filter: { borderWidth: 1, borderColor: colors.border, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 7 },
  filterActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  filterText: { fontSize: 13, fontWeight: "700", color: colors.textSecondary },
  moduleRow: { flexDirection: "row", gap: 8, paddingBottom: 12 },
  modulePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  modulePillActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  modulePillText: { fontSize: 12.5, fontWeight: "700", color: colors.text },
  countBadge: {
    backgroundColor: colors.surfaceMuted,
    borderRadius: 10,
    minWidth: 20,
    height: 18,
    paddingHorizontal: 5,
    alignItems: "center",
    justifyContent: "center",
  },
  countBadgeActive: { backgroundColor: colors.white },
  countBadgeText: { fontSize: 11, fontWeight: "800", color: colors.primary },
  empty: { textAlign: "center", color: colors.textMuted, marginTop: 28 },
  card: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 14, padding: 14, marginBottom: 12, gap: 6 },
  row: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" },
  title: { fontSize: 15, fontWeight: "800", color: colors.text },
  meta: { fontSize: 12, color: colors.textMuted },
  reason: { fontSize: 13, fontWeight: "700", color: colors.red700, marginTop: 4 },
  desc: { fontSize: 14, color: colors.text, lineHeight: 20 },
  link: { fontSize: 13, color: colors.primary, fontWeight: "600", flex: 1 },
  badge: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  badgeAmber: { backgroundColor: "#FEF3C7" },
  badgeRed: { backgroundColor: colors.dangerBg },
  badgeGrey: { backgroundColor: colors.surfaceMuted },
  badgeText: { fontSize: 11, fontWeight: "800", color: colors.text, textTransform: "uppercase" },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: 10, padding: 10, color: colors.text, minHeight: 60 },
  btn: { borderRadius: 10, paddingHorizontal: 14, paddingVertical: 9 },
  btnGhost: { backgroundColor: colors.surfaceMuted },
  btnText: { color: colors.white, fontWeight: "800", fontSize: 13 },
});
