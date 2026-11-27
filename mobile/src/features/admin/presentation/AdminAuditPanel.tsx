import { MaterialCommunityIcons } from "@expo/vector-icons";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";

import { Text, TextInput } from "../../../core/ui/AppText";
import { apiClient } from "../../../core/network/apiClient";
import { errorMessage } from "../../../core/network/errorMessage";
import { colors } from "../../../core/ui/theme";

interface AuditEntry {
  id: number;
  action: string;
  actor_email: string;
  target: string;
  ip_address: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

interface Page {
  count: number;
  next: string | null;
  previous: string | null;
  results: AuditEntry[];
}

/** Read-only trail of sign-ins and privileged actions. There is deliberately no edit or delete control. */
export function AdminAuditPanel() {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [data, setData] = useState<Page | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(search.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await apiClient.get<Page>("/admin/audit-log/", { params: { page, action: query } });
      setData(res.data);
    } catch (err: any) {
      setError(errorMessage(err?.response?.data, "Couldn't load the audit log."));
    } finally {
      setLoading(false);
    }
  }, [page, query]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <View>
      <TextInput
        style={styles.input}
        value={search}
        onChangeText={setSearch}
        placeholder="Filter by action (e.g. admin_login, user_deleted)"
        placeholderTextColor={colors.textMuted}
        autoCapitalize="none"
      />
      <View style={styles.row}>
        <Text style={styles.meta}>{data?.count ?? 0} entries</Text>
        <Pressable onPress={() => void load()} hitSlop={8}>
          <Text style={styles.link}>Refresh</Text>
        </Pressable>
      </View>
      {error ? <Text style={styles.error}>{error}</Text> : null}

      {loading ? (
        <ActivityIndicator color={colors.primary} style={{ marginTop: 24 }} />
      ) : !data?.results.length ? (
        <Text style={styles.empty}>No entries.</Text>
      ) : (
        data.results.map((e) => (
          <View key={e.id} style={styles.card}>
            <View style={styles.row}>
              <MaterialCommunityIcons name="clipboard-text-clock-outline" size={18} color={colors.primary} />
              <Text style={styles.action}>{e.action}</Text>
            </View>
            <Text style={styles.meta}>
              {new Date(e.created_at).toLocaleString()} | {e.actor_email || "system"}
              {e.ip_address ? ` | ${e.ip_address}` : ""}
            </Text>
            {e.target ? <Text style={styles.meta}>Target: {e.target}</Text> : null}
            {Object.keys(e.metadata || {}).length ? (
              <Text style={styles.meta}>{Object.entries(e.metadata).map(([k, v]) => `${k}: ${String(v)}`).join(" | ")}</Text>
            ) : null}
          </View>
        ))
      )}

      {data ? (
        <View style={styles.pager}>
          <Pressable disabled={!data.previous || loading} onPress={() => setPage((p) => p - 1)} style={{ opacity: data.previous ? 1 : 0.4 }}>
            <Text style={styles.link}>Previous</Text>
          </Pressable>
          <Text style={styles.meta}>Page {page}</Text>
          <Pressable disabled={!data.next || loading} onPress={() => setPage((p) => p + 1)} style={{ opacity: data.next ? 1 : 0.4 }}>
            <Text style={styles.link}>Next</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: 10, padding: 10, color: colors.text, marginBottom: 10 },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 6 },
  card: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 12, marginBottom: 10, gap: 4 },
  action: { flex: 1, fontSize: 14, fontWeight: "800", color: colors.text },
  meta: { fontSize: 12, color: colors.textMuted, lineHeight: 17 },
  link: { fontSize: 13, color: colors.primary, fontWeight: "700" },
  error: { color: colors.red700, fontSize: 13, marginBottom: 8 },
  empty: { textAlign: "center", color: colors.textMuted, marginTop: 24 },
  pager: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 8, marginBottom: 16 },
});
