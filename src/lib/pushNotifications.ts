import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform, PermissionsAndroid } from "react-native";
import { supabase } from "./supabase";

const APP_ID = "customer" as const;
const FID_STORAGE_KEY = "@rivocity/fcm-fid/customer";

export type RivoNotificationPayload = {
  notificationId: string | null;
  title: string;
  body: string;
  type: string;
  referenceId: string | null;
  actionUrl: string | null;
};

let registrationSubscription: (() => void) | null = null;
let unregistrationSubscription: (() => void) | null = null;
let activeAuthUserId: string | null = null;
let registrationInFlight: Promise<string | null> | null = null;
let registeredForUserId: string | null = null;
let backgroundHandlerRegistered = false;

export function extractCustomerNotificationPayload(message: any): RivoNotificationPayload {
  const data = message?.data || {};
  const rawTitle = message?.notification?.title || data.title;
  const rawBody = message?.notification?.body || data.body;
  const rawActionUrl = typeof data.action_url === "string" ? data.action_url.trim() : "";

  return {
    notificationId: typeof data.notification_id === "string" && data.notification_id ? data.notification_id : null,
    title: typeof rawTitle === "string" && rawTitle.trim() ? rawTitle.trim() : "RivoCity",
    body: typeof rawBody === "string" && rawBody.trim() ? rawBody.trim() : "You have a new notification.",
    type: typeof data.type === "string" && data.type ? data.type : "general",
    referenceId: typeof data.reference_id === "string" && data.reference_id ? data.reference_id : null,
    actionUrl: isSafeActionUrl(rawActionUrl) ? rawActionUrl : null,
  };
}

export function isSafeActionUrl(actionUrl: string): boolean {
  if (!actionUrl) return false;
  if (actionUrl.startsWith("/") && !actionUrl.startsWith("//")) return true;
  return actionUrl.startsWith("https://") || actionUrl.startsWith("http://");
}

export async function ensureCustomerBackgroundHandler(): Promise<void> {
  if (backgroundHandlerRegistered) return;
  try {
    const messagingModule = await import("@react-native-firebase/messaging");
    messagingModule.setBackgroundMessageHandler(messagingModule.getMessaging(), async () => {
      // OS displays notification payloads automatically; data-only background
      // payloads are acknowledged here without crashing the headless task.
    });
    backgroundHandlerRegistered = true;
  } catch (error) {
    console.warn("[FCM] Background message handler registration failed; native Firebase may be absent from this build:", error);
  }
}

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
  registeredForUserId = authUserId;
}

async function removeFid(fid: string): Promise<void> {
  const { error } = await supabase.rpc("unregister_push_device_token", {
    p_app_id: APP_ID,
    p_token: fid,
  });
  if (error) {
    console.warn("[FCM] FID cleanup failed:", error.message);
  }

  const stored = await AsyncStorage.getItem(FID_STORAGE_KEY);
  if (!fid || stored === fid) {
    await AsyncStorage.removeItem(FID_STORAGE_KEY);
  }
  registeredForUserId = null;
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
    const messagingModule = await import("@react-native-firebase/messaging");
    const status = await messagingModule.requestPermission(messagingModule.getMessaging());
    return status === messagingModule.AuthorizationStatus.AUTHORIZED ||
      status === messagingModule.AuthorizationStatus.PROVISIONAL;
  }

  return false;
}

/**
 * Registers this native app instance using Firebase Installation ID (FID),
 * then saves each FID callback against the authenticated RivoCity account.
 */
export async function saveCustomerPushToken(authUserId: string): Promise<string | null> {
  if (!authUserId) return null;
  if (registeredForUserId === authUserId && activeAuthUserId === authUserId) {
    return await AsyncStorage.getItem(FID_STORAGE_KEY);
  }
  if (registrationInFlight) {
    return await registrationInFlight;
  }

  registrationInFlight = (async () => {
    try {
      const permitted = await requestNotificationPermission();
      if (!permitted) {
        console.info("[FCM] Notification permission was not granted.");
        return null;
      }

      const messagingModule = await import("@react-native-firebase/messaging");
      const messaging = messagingModule.getMessaging();
      if (activeAuthUserId !== authUserId) {
        registrationSubscription?.();
        unregistrationSubscription?.();
        activeAuthUserId = authUserId;
        registrationSubscription = messagingModule.onRegistered(messaging, (fid) => {
          persistFid(fid, authUserId).catch((error) => {
            console.warn("[FCM] FID persistence failed:", error);
          });
        });
        unregistrationSubscription = messagingModule.onUnregistered(messaging, (fid) => {
          removeFid(fid).catch((error) => {
            console.warn("[FCM] FID unregistration cleanup failed:", error);
          });
        });
      }

      await messagingModule.register(messaging);
      return await AsyncStorage.getItem(FID_STORAGE_KEY);
    } catch (error) {
      console.warn("[FCM] FID registration failed:", error);
      return null;
    } finally {
      registrationInFlight = null;
    }
  })();

  return await registrationInFlight;
}

/** Stop the JS registration listeners without unregistering the FCM installation. */
export function stopCustomerFcmTokenRefresh(): void {
  registrationSubscription?.();
  registrationSubscription = null;
  unregistrationSubscription?.();
  unregistrationSubscription = null;
  activeAuthUserId = null;
  registeredForUserId = null;
}

/** Remove this device FID from RivoCity and unregister it from FCM before logout. */
export async function unregisterCustomerPushToken(): Promise<void> {
  try {
    const fid = await AsyncStorage.getItem(FID_STORAGE_KEY);
    if (fid) {
      const { error } = await supabase.rpc("unregister_push_device_token", {
        p_app_id: APP_ID,
        p_token: fid,
      });
      if (error) console.warn("[FCM] Remote FID removal failed:", error.message);
    }

    try {
      const messagingModule = await import("@react-native-firebase/messaging");
      await messagingModule.unregister(messagingModule.getMessaging());
    } catch (error) {
      console.warn("[FCM] Native unregister failed:", error);
    }
  } finally {
    await AsyncStorage.removeItem(FID_STORAGE_KEY).catch(() => {});
    stopCustomerFcmTokenRefresh();
  }
}
