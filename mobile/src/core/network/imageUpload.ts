import { Platform } from "react-native";
import { API_BASE_URL } from "./apiClient";

export type PickedImage = { uri: string; name?: string; type?: string; size?: number };

export function getMultipartHeaders(isFormData: boolean): Record<string, string> | undefined {
  if (!isFormData) return undefined;
  if (Platform.OS === "web") return undefined;
  return { "Content-Type": "multipart/form-data" };
}

export function multipartConfig() {
  const headers = getMultipartHeaders(true);
  return headers ? { headers } : undefined;
}

export async function appendImageToFormData(formData: FormData, fieldName: string, imageObj: PickedImage) {
  if (Platform.OS === "web") {
    try {
      const response = await fetch(imageObj.uri);
      const blob = await response.blob();
      const filename = imageObj.name || `photo_${Date.now()}.jpg`;
      formData.append(fieldName, blob, filename);
    } catch {
      formData.append(fieldName, imageObj.uri);
    }
  } else {
    const uri = Platform.OS === "android" ? imageObj.uri : imageObj.uri.replace("file://", "");
    const uriParts = imageObj.uri.split(".");
    const fileType = uriParts[uriParts.length - 1] || "jpg";
    formData.append(fieldName, {
      uri,
      name: imageObj.name || `photo_${Date.now()}.${fileType}`,
      type: imageObj.type || `image/${fileType === "jpg" ? "jpeg" : fileType}`,
    } as any);
  }
}

/** Relative and localhost media links are pointed at the API host; signed cloud-storage links are used as given. */
export function resolveImageUrl(path: string | null | undefined) {
  if (!path) return null;
  const host = API_BASE_URL.replace(/\/api\/?$/, "");
  const local = path.match(/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/.*)$/);
  if (local) return `${host}${local[3]}`;
  if (/^(https?|data|blob|file|content):/.test(path)) return path;
  return `${host}${path.startsWith("/") ? "" : "/"}${path}`;
}
