import { MaterialCommunityIcons } from "@expo/vector-icons";
import { StyleSheet, View } from "react-native";

import { Text } from "../../../core/ui/AppText";
import { colors } from "../../../core/ui/theme";

/** "Warnings 2/3" (confirmed reports counting toward disabling) plus how many reports still await a decision. */
export function WarningChip({ warnings = 0, pending = 0 }: { warnings?: number; pending?: number }) {
  const hot = warnings >= 2;
  return (
    <View style={styles.row}>
      <View style={[styles.chip, hot && styles.chipHot]}>
        <MaterialCommunityIcons name="alert-outline" size={13} color={hot ? colors.red700 : colors.textSecondary} />
        <Text style={[styles.text, hot && { color: colors.red700 }]}>Warnings {warnings}/3</Text>
      </View>
      {pending > 0 ? <Text style={styles.pending}>{pending} report{pending > 1 ? "s" : ""} pending</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 4, flexWrap: "wrap" },
  chip: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: colors.surfaceMuted, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3 },
  chipHot: { backgroundColor: colors.dangerBg },
  text: { fontSize: 12, fontWeight: "700", color: colors.textSecondary },
  pending: { fontSize: 12, color: colors.danger, fontWeight: "600" },
});
