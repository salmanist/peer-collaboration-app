/** Flatten nested API validation errors without coercing objects into text. */
export function errorMessage(data: unknown, fallback: string): string {
  const messages: string[] = [];
  function collect(value: unknown, path: string) {
    if (typeof value === "string" && value.trim()) {
      messages.push(path ? `${path}: ${value}` : value);
    } else if (Array.isArray(value)) {
      value.forEach(item => collect(item, path));
    } else if (value && typeof value === "object") {
      Object.entries(value).forEach(([key, item]) => {
        const label = ["detail", "non_field_errors", "message"].includes(key) ? "" : key.replaceAll("_", " ");
        collect(item, [path, label].filter(Boolean).join(" "));
      });
    }
  }
  collect(data, "");
  return [...new Set(messages)].join("\n") || fallback;
}

/** Plain-language message for a failed upload (network, size, auth, server or validation problems). */
export function uploadErrorMessage(err: any, fallback = "The upload failed. Please try again."): string {
  if (!err?.response) {
    if (err?.code === "ECONNABORTED" || /timeout/i.test(err?.message ?? "")) {
      return "The upload timed out. Check your connection or try smaller files.";
    }
    return "Couldn't reach the server. Check your internet connection and try again.";
  }
  const { status, data } = err.response;
  if (status === 413) return "The files are too large to upload. Try smaller files.";
  if (status === 401) return "Your session expired. Please log in again.";
  if (status === 403) return "You don't have permission to do this.";
  if (status === 415) return "That file type isn't supported.";
  if (status >= 500) return "The server had a problem saving your files. Please try again in a moment.";
  return errorMessage(data, fallback);
}
