import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import { Platform, PermissionsAndroid, TurboModuleRegistry } from "react-native";
import type { RemoteMessage } from "@react-native-firebase/messaging";
import { supabase } from "./supabase";

const APP_ID = "customer" as const;
const FID_STORAGE_KEY = "@rivocity/fcm-fid/customer";
const REQUIRED_TURBO_MODULES = ["NativeRNFBTurboApp", "NativeRNFBTurboMessaging"] as const;

type FirebaseMessagingModule = typeof import("@react-native-firebase/messaging");

export type RivoNotificationPayload = {
  notificationId: string | null;
  title: string;
  body: string;
  type: string;
  referenceId: string | null;
  actionUrl: string | null;
};

export type FirebaseMessagingAvailability = {
  available: boolean;
  reason: string | null;
};

let cachedMessagingModule: FirebaseMessagingModule | null | undefined;
let unavailableReason: string | null = null;
let unavailableLogged = false;

let registrationSubscription: (() => void) | null = null;
let unregistrationSubscription: (() => void) | null = null;
let activeAuthUserId: string | null = null;
let registrationInFlight: Promise<string | null> | null = null;
let registeredForUserId: string | null = null;
let backgroundHandlerRegistered = false;

function reportFirebaseUnavailable(reason: string): void {
  unavailableReason = reason;
  if (!unavailableLogged) {
    unavailableLogged = true;
    console.error(`[FCM][Customer] ${reason}`);
  }
}

/**
 * Lazily resolves @react-native-firebase/messaging only after confirming that
 * the required TurboModules exist in the running native binary.
 *
 * This prevents RNFBNativeEventEmitter's top-level constructor from throwing
 * during module evaluation (which otherwise crashes _layout.tsx and breaks
 * Expo Router route loading) while keeping genuine registration failures
 * clearly observable in logs.
 */
function getFirebaseMessagingModule(): FirebaseMessagingModule | null {
  if (cachedMessagingModule !== undefined) {
    return cachedMessagingModule;
  }

  if (Platform.OS !== "android" && Platform.OS !== "ios") {
    cachedMessagingModule = null;
    unavailableReason = `Firebase Messaging native module is unsupported on platform "${Platform.OS}".`;
    return null;
  }

  const missingModules = REQUIRED_TURBO_MODULES.filter((name) => {
    try {
      return !TurboModuleRegistry.get(name);
    } catch {
      return true;
    }
  });

  if (missingModules.length > 0) {
    const executionEnv = Constants.executionEnvironment ?? "unknown";
    reportFirebaseUnavailable(
      `Missing native module(s): ${missingModules.join(", ")} (executionEnvironment=${executionEnv}). ` +
        `Ensure this app is running in a RivoCity Customer dev-client/release build with @react-native-firebase/app & messaging compiled in (not Expo Go), ` +
        `and that Metro is serving the Customer bundle on port 8081.`,
    );
    cachedMessagingModule = null;
    return null;
  }

  try {
    // Dynamic require avoids top-level evaluation of RNFBNativeEventEmitter when native modules are absent.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require("@react-native-firebase/messaging") as FirebaseMessagingModule;
    cachedMessagingModule = mod;
    unavailableReason = null;
    return mod;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    reportFirebaseUnavailable(
      `Failed to initialize @react-native-firebase/messaging: ${message}`,
    );
    cachedMessagingModule = null;
    return null;
  }
}

export function getFirebaseMessagingAvailability(): FirebaseMessagingAvailability {
  const mod = getFirebaseMessagingModule();
  return {
    available: mod !== null,
    reason: mod !== null ? null : unavailableReason,
  };
}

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

export function ensureCustomerBackgroundHandler(): void {
  if (backgroundHandlerRegistered) return;
  const messagingModule = getFirebaseMessagingModule();
  if (!messagingModule) return;

  try {
    messagingModule.setBackgroundMessageHandler(messagingModule.getMessaging(), async () => {
      // OS displays notification payloads automatically; data-only background
      // payloads are acknowledged here without crashing the headless task.
    });
    backgroundHandlerRegistered = true;
  } catch (error) {
    console.warn("[FCM][Customer] Background message handler registration failed:", error);
  }
}

export type CustomerNotificationListenerHandlers = {
  onForegroundMessage: (message: RemoteMessage) => void;
  onInitialNotification: (message: RemoteMessage) => void;
  onNotificationOpened: (message: RemoteMessage) => void;
};

/**
 * Registers background, foreground, initial, and notification-open listeners
 * only when the native Firebase Messaging TurboModules are registered.
 */
export function attachCustomerNotificationListeners(
  handlers: CustomerNotificationListenerHandlers,
): () => void {
  const messagingModule = getFirebaseMessagingModule();
  if (!messagingModule) {
    return () => {};
  }

  let unsubscribeMessage: (() => void) | undefined;
  let unsubscribeOpened: (() => void) | undefined;

  try {
    ensureCustomerBackgroundHandler();
    const messaging = messagingModule.getMessaging();
    unsubscribeOpened = messagingModule.onNotificationOpenedApp(
      messaging,
      handlers.onNotificationOpened,
    );
    messagingModule
      .getInitialNotification(messaging)
      .then((message) => {
        if (message) handlers.onInitialNotification(message);
      })
      .catch((error) => {
        console.warn("[FCM][Customer] Unable to read initial customer notification:", error);
      });
    unsubscribeMessage = messagingModule.onMessage(messaging, handlers.onForegroundMessage);
  } catch (error) {
    console.error("[FCM][Customer] Notification listener setup failed:", error);
  }

  return () => {
    unsubscribeMessage?.();
    unsubscribeOpened?.();
  };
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
    if (cleanupError) console.warn("[FCM][Customer] Previous FID cleanup failed:", cleanupError.message);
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
    console.warn("[FCM][Customer] FID cleanup failed:", error.message);
  }

  const stored = await AsyncStorage.getItem(FID_STORAGE_KEY);
  if (!fid || stored === fid) {
    await AsyncStorage.removeItem(FID_STORAGE_KEY);
  }
  registeredForUserId = null;
}

/** Request permission explicitly before starting FID-based FCM registration. */
async function requestNotificationPermission(
  messagingModule: FirebaseMessagingModule,
): Promise<boolean> {
  if (Platform.OS === "android") {
    if (Number(Platform.Version) < 33) return true;
    const result = await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
    );
    return result === PermissionsAndroid.RESULTS.GRANTED;
  }

  if (Platform.OS === "ios") {
    const status = await messagingModule.requestPermission(messagingModule.getMessaging());
    return (
      status === messagingModule.AuthorizationStatus.AUTHORIZED ||
      status === messagingModule.AuthorizationStatus.PROVISIONAL
    );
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

  const messagingModule = getFirebaseMessagingModule();
  if (!messagingModule) return null;

  registrationInFlight = (async () => {
    try {
      const permitted = await requestNotificationPermission(messagingModule);
      if (!permitted) {
        console.info("[FCM][Customer] Notification permission was not granted.");
        return null;
      }

      const messaging = messagingModule.getMessaging();
      if (activeAuthUserId !== authUserId) {
        registrationSubscription?.();
        unregistrationSubscription?.();
        activeAuthUserId = authUserId;
        registrationSubscription = messagingModule.onRegistered(messaging, (fid) => {
          persistFid(fid, authUserId).catch((error) => {
            console.warn("[FCM][Customer] FID persistence failed:", error);
          });
        });
        unregistrationSubscription = messagingModule.onUnregistered(messaging, (fid) => {
          removeFid(fid).catch((error) => {
            console.warn("[FCM][Customer] FID unregistration cleanup failed:", error);
          });
        });
      }

      await messagingModule.register(messaging);
      return await AsyncStorage.getItem(FID_STORAGE_KEY);
    } catch (error) {
      console.warn("[FCM][Customer] FID registration failed:", error);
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
      if (error) console.warn("[FCM][Customer] Remote FID removal failed:", error.message);
    }

    const messagingModule = getFirebaseMessagingModule();
    if (messagingModule) {
      try {
        await messagingModule.unregister(messagingModule.getMessaging());
      } catch (error) {
        console.warn("[FCM][Customer] Native unregister failed:", error);
      }
    }
  } finally {
    await AsyncStorage.removeItem(FID_STORAGE_KEY).catch(() => {});
    stopCustomerFcmTokenRefresh();
  }
}
