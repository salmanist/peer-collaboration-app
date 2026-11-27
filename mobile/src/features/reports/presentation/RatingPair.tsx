import { MaterialCommunityIcons } from "@expo/vector-icons";
import { StyleSheet, View } from "react-native";

import { Text } from "../../../core/ui/AppText";
import { colors } from "../../../core/ui/theme";
import type { RatingEntry } from "../data/reportsApi";

/** Both sides' ratings of one finished service, each with its role label ("Rating by tutor", "Rating by learner", ...). */
export function RatingPair({ ratings }: { ratings?: RatingEntry[] }) {
  if (!ratings || !ratings.length) return null;
  return (
    <View style={styles.wrap}>
      {ratings.map((r, i) => (
        <View key={`${r.label}-${r.who}-${i}`} style={styles.block}>
          <Text style={styles.label}>
            {r.label}
            {r.who ? ` · ${r.who}` : ""}
          </Text>
          <View style={styles.stars}>
            {[1, 2, 3, 4, 5].map((n) => (
              <MaterialCommunityIcons key={n} name={n <= r.rating ? "star" : "star-outline"} size={15} color={colors.gold} />
            ))}
            <Text style={styles.score}>{r.rating.toFixed(1)}</Text>
          </View>
          {r.comment ? <Text style={styles.comment}>"{r.comment}"</Text> : null}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 8, marginTop: 10 },
  block: { backgroundColor: colors.surfaceMuted, borderRadius: 10, padding: 10, gap: 3 },
  label: { fontSize: 12, fontWeight: "700", color: colors.textSecondary },
  stars: { flexDirection: "row", alignItems: "center", gap: 2 },
  score: { marginLeft: 6, fontSize: 12, fontWeight: "700", color: colors.text },
  comment: { fontSize: 13, color: colors.textSecondary, fontStyle: "italic" },
});
