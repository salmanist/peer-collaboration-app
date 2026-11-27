import AsyncStorage from "@react-native-async-storage/async-storage";

// Only the email is remembered so students need not retype it; the password is never stored.
const KEY = "fello:last-email";

export async function getRememberedEmail(): Promise<string> {
  try {
    return (await AsyncStorage.getItem(KEY)) ?? "";
  } catch {
    return ""; // storage unavailable: just show an empty field
  }
}

export async function rememberEmail(email: string) {
  try {
    await AsyncStorage.setItem(KEY, email.trim().toLowerCase());
  } catch {
    // ignore: remembering is a convenience only
  }
}
