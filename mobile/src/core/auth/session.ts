import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { create } from "zustand";

// expo-secure-store has no web implementation (its web module is a stub) —
// fall back to localStorage there, same non-secure tradeoff every Expo app
// makes on web since browsers have no secure-enclave equivalent.
const storage = Platform.OS === "web"
  ? {
      getItemAsync: async (key: string) => localStorage.getItem(key),
      setItemAsync: async (key: string, value: string) => localStorage.setItem(key, value),
      deleteItemAsync: async (key: string) => localStorage.removeItem(key),
    }
  : SecureStore;

export type AccountRole = "student" | "admin";

export type Gender = "male" | "female" | "other" | "";

export interface AuthedUser {
  bio?: string;
  skills?: string[];
  id: number;
  email: string;
  full_name: string;
  department: string;
  enrollment_year: number | string | null;
  display_name?: string;
  roll_number?: string;
  roll_no?: string;
  phone_number?: string;
  gender: Gender;
  role: AccountRole;
  is_email_verified: boolean;
  created_at: string;
}

interface SessionState {
  user: AuthedUser | null;
  accessToken: string | null;
  refreshToken: string | null;
  isHydrated: boolean;
  signOutNotice: string | null; // why the app signed the user out; shown on the login screen
  hydrate: () => Promise<void>;
  setSession: (tokens: { access: string; refresh: string }, user: AuthedUser) => Promise<void>;
  setAccessToken: (access: string, refresh?: string) => Promise<void>;
  updateUser: (user: AuthedUser) => void;
  clearSession: () => Promise<void>;
}

const ACCESS_KEY = "auth_access_token";
const REFRESH_KEY = "auth_refresh_token";
const USER_KEY = "auth_user";

export const useSessionStore = create<SessionState>((set, get) => ({
  user: null,
  accessToken: null,
  refreshToken: null,
  isHydrated: false,
  signOutNotice: null,

  hydrate: async () => {
    const [access, refresh, rawUser] = await Promise.all([
      storage.getItemAsync(ACCESS_KEY),
      storage.getItemAsync(REFRESH_KEY),
      storage.getItemAsync(USER_KEY),
    ]);
    set({
      accessToken: access,
      refreshToken: refresh,
      user: rawUser ? JSON.parse(rawUser) : null,
      isHydrated: true,
    });
  },

  setSession: async (tokens, user) => {
    await Promise.all([
      storage.setItemAsync(ACCESS_KEY, tokens.access),
      storage.setItemAsync(REFRESH_KEY, tokens.refresh),
      storage.setItemAsync(USER_KEY, JSON.stringify(user ?? null)),
    ]);
    set({ accessToken: tokens.access, refreshToken: tokens.refresh, user, signOutNotice: null });
  },

  // The backend rotates refresh tokens, so a refresh response may carry a new one.
  setAccessToken: async (access, refresh) => {
    await storage.setItemAsync(ACCESS_KEY, access);
    if (refresh) await storage.setItemAsync(REFRESH_KEY, refresh);
    set(refresh ? { accessToken: access, refreshToken: refresh } : { accessToken: access });
  },

  updateUser: (user) => {
    storage.setItemAsync(USER_KEY, JSON.stringify(user));
    set({ user });
  },

  clearSession: async () => {
    await Promise.all([
      storage.deleteItemAsync(ACCESS_KEY),
      storage.deleteItemAsync(REFRESH_KEY),
      storage.deleteItemAsync(USER_KEY),
    ]);
    set({ user: null, accessToken: null, refreshToken: null });
  },
}));

// Non-hook accessor for the apiClient interceptor, which lives outside React.
export const getSessionSnapshot = () => useSessionStore.getState();
