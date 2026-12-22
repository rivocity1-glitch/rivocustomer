import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform, PermissionsAndroid } from "react-native";
import {
  AuthorizationStatus,
  getMessaging,
  onRegistered,
  register,
  requestPermission,
  unregister,
} from "@react-native-firebase/messaging";
import { supabase } from "./supabase";

const APP_ID = "customer" as const;
const FID_STORAGE_KEY = "@rivocity/fcm-fid/customer";

let registrationSubscription: (() => void) | null = null;
let activeAuthUserId: string | null = null;

async function persistFid(fid: string, authUserId: string): Promise<void> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.user?.id || session.user.id !== authUserId) {
    throw new Error("The active session changed before the Firebase Installation ID could be saved.");
  }

  const previousFid = await AsyncStorage.getItem(FID_STORAGE_KEY);
  if (previousFid && previousFid !== fid) {
    const { error: cleanupError } = await supabase.rpc("unregister_push_device_token", {
      p_app_id: APP_ID,
      p_token: previousFid,
    });
    if (cleanupError) console.warn("[FCM] Previous FID cleanup failed:", cleanupError.message);
  }

  const { error } = await supabase.rpc("register_push_device_token", {
    p_app_id: APP_ID,
    p_platform: Platform.OS,
    p_token: fid,
    p_identifier_type: "fid",
    p_device_id: null,
  });
  if (error) throw error;

  await AsyncStorage.setItem(FID_STORAGE_KEY, fid);
}

/** Request permission explicitly before starting FID-based FCM registration. */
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
 * Registers this native app instance using Firebase Installation ID (FID),
 * then saves each FID callback against the authenticated RivoCity account.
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
    if (activeAuthUserId !== authUserId) {
      registrationSubscription?.();
      activeAuthUserId = authUserId;
      registrationSubscription = onRegistered(messaging, (fid) => {
        persistFid(fid, authUserId).catch((error) => {
          console.warn("[FCM] FID persistence failed:", error);
        });
      });
    }

    await register(messaging);
    return await AsyncStorage.getItem(FID_STORAGE_KEY);
  } catch (error) {
    console.warn("[FCM] FID registration failed:", error);
    return null;
  }
}

/** Stop the JS registration listener without unregistering the FCM installation. */
export function stopCustomerFcmTokenRefresh(): void {
  registrationSubscription?.();
  registrationSubscription = null;
  activeAuthUserId = null;
}

/** Remove this device FID from RivoCity and unregister it from FCM before logout. */
export async function unregisterCustomerPushToken(): Promise<void> {
  const fid = await AsyncStorage.getItem(FID_STORAGE_KEY);
  if (fid) {
    const { error } = await supabase.rpc("unregister_push_device_token", {
      p_app_id: APP_ID,
      p_token: fid,
    });
    if (error) throw error;
    await AsyncStorage.removeItem(FID_STORAGE_KEY);
  }

  await unregister(getMessaging());
  stopCustomerFcmTokenRefresh();
}
