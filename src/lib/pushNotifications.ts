import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform, PermissionsAndroid } from "react-native";
import {
  AuthorizationStatus,
  getMessaging,
  getToken,
  onTokenRefresh,
  requestPermission,
} from "@react-native-firebase/messaging";
import { supabase } from "./supabase";

const APP_ID = "customer" as const;
const TOKEN_STORAGE_KEY = "@rivocity/fcm-token/customer";

let refreshSubscription: (() => void) | null = null;
let activeAuthUserId: string | null = null;

async function persistToken(token: string, authUserId: string): Promise<void> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.user?.id || session.user.id !== authUserId) {
    throw new Error("The active session changed before the push token could be saved.");
  }

  const previousToken = await AsyncStorage.getItem(TOKEN_STORAGE_KEY);
  if (previousToken && previousToken !== token) {
    const { error: unregisterError } = await supabase.rpc("unregister_push_device_token", {
      p_app_id: APP_ID,
      p_token: previousToken,
    });
    if (unregisterError) {
      console.warn("[FCM] Previous token cleanup failed:", unregisterError.message);
    }
  }

  const { error } = await supabase.rpc("register_push_device_token", {
    p_app_id: APP_ID,
    p_platform: Platform.OS,
    p_token: token,
    p_device_id: null,
  });

  if (error) throw error;
  await AsyncStorage.setItem(TOKEN_STORAGE_KEY, token);
}

async function requestNotificationPermission(): Promise<boolean> {
  if (Platform.OS === "android") {
    if (Number(Platform.Version) < 33) return true;
    const result = await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
    );
    return result === PermissionsAndroid.RESULTS.GRANTED;
  }

  if (Platform.OS === "ios") {
    const status = await requestPermission(getMessaging());
    return status === AuthorizationStatus.AUTHORIZED ||
      status === AuthorizationStatus.PROVISIONAL;
  }

  return false;
}

/**
 * Registers this app's native FCM token with the authenticated RivoCity account.
 * Returns null when permission is denied or native Firebase is unavailable.
 */
export async function saveCustomerPushToken(authUserId: string): Promise<string | null> {
  if (!authUserId) return null;

  try {
    const permitted = await requestNotificationPermission();
    if (!permitted) {
      console.info("[FCM] Notification permission was not granted.");
      return null;
    }

    const messaging = getMessaging();
    const token = await getToken(messaging);
    if (!token) return null;

    await persistToken(token, authUserId);

    if (activeAuthUserId !== authUserId) {
      refreshSubscription?.();
      activeAuthUserId = authUserId;
      refreshSubscription = onTokenRefresh(messaging, (nextToken) => {
        persistToken(nextToken, authUserId).catch((error) => {
          console.warn("[FCM] Token refresh persistence failed:", error);
        });
      });
    }

    return token;
  } catch (error) {
    console.warn("[FCM] Registration failed:", error);
    return null;
  }
}

/**
 * Best-effort local listener cleanup. Token ownership is transferred safely
 * by register_push_device_token when another authenticated account signs in.
 */
export function stopCustomerFcmTokenRefresh(): void {
  refreshSubscription?.();
  refreshSubscription = null;
  activeAuthUserId = null;
}

/** Remove this device token while the current Supabase session is still valid. */
export async function unregisterCustomerPushToken(): Promise<void> {
  const token = await AsyncStorage.getItem(TOKEN_STORAGE_KEY);
  if (!token) return;

  const { error } = await supabase.rpc("unregister_push_device_token", {
    p_app_id: APP_ID,
    p_token: token,
  });
  if (error) throw error;
  await AsyncStorage.removeItem(TOKEN_STORAGE_KEY);
  stopCustomerFcmTokenRefresh();
}
