import { colors as appColors } from "../ui/theme";
import { Text } from "../ui/AppText";
import React, { useEffect, useRef, useState } from "react";
import {
  Alert,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  TouchableWithoutFeedback,
  View,
} from "react-native";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";

export interface ImageSourceModalProps {
  visible: boolean;
  onClose: () => void;
  onImageSelected: (image: { uri: string; name?: string; type?: string; size?: number }) => void;
  title?: string;
  aspect?: [number, number];
  allowsEditing?: boolean;
}

export const ImageSourceModal: React.FC<ImageSourceModalProps> = ({
  visible,
  onClose,
  onImageSelected,
  title = "Add a Photo",
  aspect = [4, 3],
  allowsEditing = true,
}) => {
  const [webCameraOpen, setWebCameraOpen] = useState(false);
  const [webCameraError, setWebCameraError] = useState<string | null>(null);
  const videoRef = useRef<any>(null);
  const streamRef = useRef<any>(null);

  const stopWebCamera = () => {
    if (streamRef.current) {
      try {
        streamRef.current.getTracks().forEach((t: any) => t.stop());
      } catch {
        // ignore
      }
      streamRef.current = null;
    }
    setWebCameraOpen(false);
    setWebCameraError(null);
  };

  useEffect(() => {
    if (Platform.OS !== "web" || !webCameraOpen) return;
    let cancelled = false;
    (async () => {
      try {
        const nav: any = typeof navigator !== "undefined" ? navigator : null;
        if (!nav?.mediaDevices?.getUserMedia) {
          setWebCameraError("Camera is not available in this browser.");
          return;
        }
        const stream = await nav.mediaDevices.getUserMedia({
          video: { facingMode: "environment" },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t: any) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play?.().catch(() => {});
        }
      } catch {
        if (!cancelled) {
          setWebCameraError("Camera permission was denied or no camera was found.");
        }
      }
    })();
    return () => {
      cancelled = true;
      if (streamRef.current) {
        try {
          streamRef.current.getTracks().forEach((t: any) => t.stop());
        } catch {
          // ignore
        }
        streamRef.current = null;
      }
    };
  }, [webCameraOpen]);

  const handleCaptureWebPhoto = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
    stopWebCamera();
    onImageSelected({
      uri: dataUrl,
      name: `photo_${Date.now()}.jpg`,
      type: "image/jpeg",
    });
  };

  const handleCamera = async () => {
    onClose();
    if (Platform.OS === "web") {
      setWebCameraError(null);
      setWebCameraOpen(true);
      return;
    }
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (permission.status !== "granted") {
        Alert.alert(
          "Permission Required",
          "Camera access is needed to take pictures directly from the app."
        );
        return;
      }

      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ["images"],
        allowsEditing,
        aspect,
        quality: 0.8,
      });

      if (!result.canceled && result.assets && result.assets[0]) {
        const asset = result.assets[0];
        onImageSelected({
          uri: asset.uri,
          name: asset.fileName || `photo_${Date.now()}.jpg`,
          type: asset.mimeType || "image/jpeg",
          size: asset.fileSize,
        });
      }
    } catch {
      Alert.alert("Error", "Could not open camera. Please try again.");
    }
  };

  const handleGallery = async () => {
    onClose();
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (permission.status !== "granted") {
        Alert.alert(
          "Permission Required",
          "Photo library access is needed to select photos from your device."
        );
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing,
        aspect,
        quality: 0.8,
      });

      if (!result.canceled && result.assets && result.assets[0]) {
        const asset = result.assets[0];
        onImageSelected({
          uri: asset.uri,
          name: asset.fileName || `photo_${Date.now()}.jpg`,
          type: asset.mimeType || "image/jpeg",
          size: asset.fileSize,
        });
      }
    } catch {
      Alert.alert("Error", "Could not open photo gallery. Please try again.");
    }
  };

  return (
    <>
      <Modal
        visible={visible}
        transparent
        animationType="fade"
        onRequestClose={onClose}
      >
        <TouchableWithoutFeedback onPress={onClose}>
          <View style={styles.overlay}>
            <TouchableWithoutFeedback>
              <View style={styles.sheetContainer}>
                {/* Top drag handle indicator */}
                <View style={styles.handle} />

                <Text style={styles.title}>{title}</Text>
                <Text style={styles.subtitle}>Choose how you want to upload your photo</Text>

                <View style={styles.optionsContainer}>
                  {/* Option 1: Camera */}
                  <Pressable
                    style={({ pressed }) => [
                      styles.optionCard,
                      pressed && styles.optionCardPressed,
                    ]}
                    onPress={handleCamera}
                  >
                    <View style={[styles.iconBox, styles.cameraIconBox]}>
                      <MaterialCommunityIcons
                        name="camera"
                        size={28}
                        color={appColors.primary}
                      />
                    </View>
                    <View style={styles.optionTextContainer}>
                      <Text style={styles.optionTitle}>Take Photo</Text>
                      <Text style={styles.optionSubtitle}>Capture a new picture using camera</Text>
                    </View>
                    <MaterialCommunityIcons name="chevron-right" size={20} color={appColors.textMuted} />
                  </Pressable>

                  {/* Option 2: Gallery */}
                  <Pressable
                    style={({ pressed }) => [
                      styles.optionCard,
                      pressed && styles.optionCardPressed,
                    ]}
                    onPress={handleGallery}
                  >
                    <View style={[styles.iconBox, styles.galleryIconBox]}>
                      <MaterialCommunityIcons
                        name="image-multiple"
                        size={28}
                        color={appColors.icon}
                      />
                    </View>
                    <View style={styles.optionTextContainer}>
                      <Text style={styles.optionTitle}>Choose from Gallery</Text>
                      <Text style={styles.optionSubtitle}>Select an existing image from library</Text>
                    </View>
                    <MaterialCommunityIcons name="chevron-right" size={20} color={appColors.textMuted} />
                  </Pressable>
                </View>

                {/* Cancel Button */}
                <Pressable
                  style={({ pressed }) => [
                    styles.cancelButton,
                    pressed && styles.cancelButtonPressed,
                  ]}
                  onPress={onClose}
                >
                  <Text style={styles.cancelButtonText}>Cancel</Text>
                </Pressable>
              </View>
            </TouchableWithoutFeedback>
          </View>
        </TouchableWithoutFeedback>
      </Modal>

      {/* Live Webcam Capture Modal for Web */}
      {Platform.OS === "web" && webCameraOpen ? (
        <Modal visible transparent animationType="fade" onRequestClose={stopWebCamera}>
          <View style={styles.webCamOverlay}>
            <View style={styles.webCamCard}>
              <View style={styles.webCamHeader}>
                <Text style={styles.title}>Take Photo</Text>
                <Pressable onPress={stopWebCamera} hitSlop={8}>
                  <MaterialCommunityIcons name="close" size={22} color={appColors.text} />
                </Pressable>
              </View>

              {webCameraError ? (
                <Text style={styles.webCamError}>{webCameraError}</Text>
              ) : (
                <View style={styles.webCamVideoWrap}>
                  {React.createElement("video", {
                    ref: videoRef,
                    autoPlay: true,
                    playsInline: true,
                    muted: true,
                    style: { width: "100%", height: 300, objectFit: "cover", borderRadius: 12, backgroundColor: "#000" },
                  })}
                </View>
              )}

              <View style={styles.webCamActions}>
                <Pressable style={[styles.cancelButton, { flex: 1, marginTop: 0 }]} onPress={stopWebCamera}>
                  <Text style={styles.cancelButtonText}>Cancel</Text>
                </Pressable>
                {!webCameraError ? (
                  <Pressable style={styles.captureButton} onPress={handleCaptureWebPhoto}>
                    <MaterialCommunityIcons name="camera" size={18} color={appColors.white} style={{ marginRight: 6 }} />
                    <Text style={styles.captureButtonText}>Capture</Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
          </View>
        </Modal>
      ) : null}
    </>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: appColors.inkA45,
    justifyContent: "flex-end",
  },
  sheetContainer: {
    backgroundColor: appColors.white,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 34,
    shadowColor: appColors.text,
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.035,
    shadowRadius: 16,
    elevation: 20,
  },
  handle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: appColors.border,
    alignSelf: "center",
    marginBottom: 16,
  },
  title: {
    fontSize: 18,
    fontWeight: "800",
    color: appColors.text,
    textAlign: "center",
  },
  subtitle: {
    fontSize: 13,
    color: appColors.textSecondary,
    textAlign: "center",
    marginTop: 4,
    marginBottom: 20,
  },
  optionsContainer: {
    gap: 12,
  },
  optionCard: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: appColors.background,
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: appColors.border,
  },
  optionCardPressed: {
    backgroundColor: appColors.border,
    transform: [{ scale: 0.99 }],
  },
  iconBox: {
    width: 48,
    height: 48,

    justifyContent: "center",
    alignItems: "center",
    marginRight: 14,
  },
  cameraIconBox: {},
  galleryIconBox: {},
  optionTextContainer: {
    flex: 1,
  },
  optionTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: appColors.text,
  },
  optionSubtitle: {
    fontSize: 12,
    color: appColors.textSecondary,
    marginTop: 2,
  },
  cancelButton: {
    marginTop: 16,
    paddingVertical: 14,
    borderRadius: 14,
    backgroundColor: appColors.border,
    alignItems: "center",
    justifyContent: "center",
  },
  cancelButtonPressed: {
    backgroundColor: appColors.border,
  },
  cancelButtonText: {
    fontSize: 14,
    fontWeight: "700",
    color: appColors.textSecondary,
  },
  webCamOverlay: {
    flex: 1,
    backgroundColor: appColors.inkA45,
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  webCamCard: {
    width: "100%",
    maxWidth: 440,
    backgroundColor: appColors.white,
    borderRadius: 20,
    padding: 18,
    gap: 14,
  },
  webCamHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  webCamVideoWrap: {
    borderRadius: 12,
    overflow: "hidden",
    backgroundColor: "#000",
  },
  webCamError: {
    color: appColors.red700,
    fontSize: 13.5,
    textAlign: "center",
    paddingVertical: 20,
  },
  webCamActions: {
    flexDirection: "row",
    gap: 10,
  },
  captureButton: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 14,
    borderRadius: 14,
    backgroundColor: appColors.primary,
  },
  captureButtonText: {
    color: appColors.white,
    fontSize: 14,
    fontWeight: "800",
  },
});
