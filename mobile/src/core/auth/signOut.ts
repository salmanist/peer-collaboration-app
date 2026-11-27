import { apiClient } from "../network/apiClient";
import { getSessionSnapshot } from "./session";

/** Revokes the refresh token on the server (best effort), then clears the local session. */
export async function signOut(): Promise<void> {
  const { refreshToken, clearSession } = getSessionSnapshot();
  if (refreshToken) {
    try {
      await apiClient.post("/auth/logout/", { refresh: refreshToken }, { timeout: 5000 });
    } catch {
      // Offline or already expired: the local sign-out must still happen.
    }
  }
  await clearSession();
}
