import { useEffect, useState } from "react";
import { Image, Pressable, StyleSheet, View } from "react-native";
import { MaterialCommunityIcons } from "@expo/vector-icons";

import { resolveImageUrl, type PickedImage } from "../network/imageUpload";
import { Text } from "../ui/AppText";
import { colors as appColors } from "../ui/theme";
import { ImageSourceModal } from "./ImageSourceModal";

const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

/** Round profile picture; shows the person's initials when there is no photo or it fails to load. */
export function ProfileAvatar({ uri, name, size = 44 }: { uri?: string | null; name?: string | null; size?: number }) {
  const source = resolveImageUrl(uri);
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [source]);

  const initials = (name || "")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase())
    .join("");
  const round = { width: size, height: size, borderRadius: size / 2 };

  if (source && !broken) {
    return (
      <Image
        source={{ uri: source }}
        style={[styles.image, round]}
        resizeMode="cover"
        onError={() => setBroken(true)}
        accessibilityLabel={name ? `Photo of ${name}` : "Profile photo"}
      />
    );
  }
  return (
    <View style={[styles.fallback, round]}>
      {initials ? (
        <Text style={[styles.initials, { fontSize: size * 0.36 }]}>{initials}</Text>
      ) : (
        <MaterialCommunityIcons name="account" size={size * 0.55} color={appColors.primary} />
      )}
    </View>
  );
}

type FieldProps = {
  picked: PickedImage | null;
  currentUrl?: string | null;
  name?: string | null;
  onPick: (image: PickedImage) => void;
  onRemove?: () => void;
  required?: boolean;
  error?: string | null;
  disabled?: boolean;
};

export function ProfilePhotoField({ picked, currentUrl, name, onPick, onRemove, required, error, disabled }: FieldProps) {
  const [isPickerOpen, setPickerOpen] = useState(false);
  const [sizeError, setSizeError] = useState<string | null>(null);
  const uri = picked?.uri ?? currentUrl;
  const message = sizeError || error;
  const actionLabel = uri ? "Change photo" : "Add photo";

  const handleSelected = (image: PickedImage) => {
    if (image.size && image.size > MAX_PHOTO_BYTES) {
      setSizeError("The photo must be 5MB or smaller.");
      return;
    }
    setSizeError(null);
    onPick(image);
  };

  return (
    <View style={[styles.field, message ? styles.fieldError : null]}>
      <ProfileAvatar uri={uri} name={name} size={72} />
      <View style={styles.details}>
        <Text style={styles.title}>Profile photo {required ? "*" : "(optional)"}</Text>
        <Text style={styles.hint}>JPG, PNG or WebP, up to 5MB.</Text>
        <View style={styles.actions}>
          <Pressable style={styles.button} onPress={() => setPickerOpen(true)} disabled={disabled} accessibilityRole="button" accessibilityLabel={actionLabel}>
            <MaterialCommunityIcons name="camera-plus-outline" size={16} color={appColors.primary} />
            <Text style={styles.buttonText}>{actionLabel}</Text>
          </Pressable>
          {uri && onRemove ? (
            <Pressable style={styles.button} onPress={onRemove} disabled={disabled} accessibilityRole="button" accessibilityLabel="Remove photo">
              <MaterialCommunityIcons name="trash-can-outline" size={16} color={appColors.danger} />
              <Text style={[styles.buttonText, { color: appColors.danger }]}>Remove</Text>
            </Pressable>
          ) : null}
        </View>
        {message ? (
          <Text style={styles.error} accessibilityRole="alert">
            {message}
          </Text>
        ) : null}
      </View>
      <ImageSourceModal
        visible={isPickerOpen}
        onClose={() => setPickerOpen(false)}
        onImageSelected={handleSelected}
        title="Profile Photo"
        aspect={[1, 1]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  image: { backgroundColor: appColors.surfaceContainer },
  fallback: { backgroundColor: appColors.primaryFixed, alignItems: "center", justifyContent: "center" },
  initials: { color: appColors.primary, fontWeight: "800" },
  field: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    padding: 12,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: appColors.border,
    borderRadius: 12,
    backgroundColor: appColors.surface,
  },
  fieldError: { borderColor: appColors.danger, borderWidth: 1.5 },
  details: { flex: 1, gap: 4 },
  title: { fontSize: 14, fontWeight: "700", color: appColors.text },
  hint: { fontSize: 12, color: appColors.textMuted },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 4 },
  button: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: appColors.border,
    borderRadius: 8,
  },
  buttonText: { fontSize: 13, fontWeight: "600", color: appColors.primary },
  error: { fontSize: 12, color: appColors.danger },
});
