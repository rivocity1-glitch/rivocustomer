import { Stack, useRouter, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, useRef, useState } from "react";
import { Alert, Linking, StyleSheet, View } from "react-native";
import { getMessaging, getInitialNotification, onMessage, onNotificationOpenedApp } from "@react-native-firebase/messaging";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import "../global.css";

import AnimatedSplash from "../../src/components/AnimatedSplash";
import FloatingFeedback from "../../src/components/FloatingFeedback";
import {
  ensureCustomerBackgroundHandler,
  extractCustomerNotificationPayload,
  isSafeActionUrl,
  saveCustomerPushToken,
  stopCustomerFcmTokenRefresh,
  unregisterCustomerPushToken,
} from "../lib/pushNotifications";
import { supabase } from "../lib/supabase";

export default function RootLayout() {
  const [showSplash, setShowSplash] = useState(true);
  const [session, setSession] = useState<any>(null);
  const [isAuthLoaded, setIsAuthLoaded] = useState(false);
  const [isCustomerVerified, setIsCustomerVerified] = useState(false);

  const router = useRouter();
  const segments = useSegments();
  const insets = useSafeAreaInsets();
  const pendingActionUrlRef = useRef<string | null>(null);
  const lastForegroundNotificationIdRef = useRef<string | null>(null);

  useEffect(() => {
    let mounted = true;

    const validateCustomerSession = async (
      currentSession: any,
      retryCount = 0
    ) => {
      if (!currentSession?.user) {
        if (!mounted) return;
        setSession(null);
        setIsCustomerVerified(false);
        setIsAuthLoaded(true);
        return;
      }

      try {
        const { data: customer, error: customerError } = await supabase
          .from("customers")
          .select("id")
          .eq("auth_user_id", currentSession.user.id)
          .maybeSingle();

        if (customerError) {
          console.error("Customer session validation error:", customerError);
          if (retryCount < 10) {
            setTimeout(() => {
              if (mounted) validateCustomerSession(currentSession, retryCount + 1);
            }, 500);
            return;
          }

          try { await unregisterCustomerPushToken(); } catch (pushCleanupError) { console.warn("Customer push-token cleanup failed:", pushCleanupError); }
          await supabase.auth.signOut();
          if (!mounted) return;
          setSession(null);
          setIsCustomerVerified(false);
          setIsAuthLoaded(true);
          return;
        }

        if (!customer) {
          if (retryCount < 10) {
            setTimeout(() => {
              if (mounted) validateCustomerSession(currentSession, retryCount + 1);
            }, 500);
            return;
          }

          console.warn("Authenticated user has no Rivo customer record.");
          try { await unregisterCustomerPushToken(); } catch (pushCleanupError) { console.warn("Customer push-token cleanup failed:", pushCleanupError); }
          await supabase.auth.signOut();
          if (!mounted) return;
          setSession(null);
          setIsCustomerVerified(false);
          setIsAuthLoaded(true);
          return;
        }

        if (!mounted) return;
        setSession(currentSession);
        setIsCustomerVerified(true);
        setIsAuthLoaded(true);
        saveCustomerPushToken(currentSession.user.id);
      } catch (error) {
        console.error("Customer session validation failed:", error);

        if (retryCount < 10) {
          setTimeout(() => {
            if (mounted) validateCustomerSession(currentSession, retryCount + 1);
          }, 500);
          return;
        }

        try { await unregisterCustomerPushToken(); } catch (pushCleanupError) { console.warn("Customer push-token cleanup failed:", pushCleanupError); }
        await supabase.auth.signOut();
        if (!mounted) return;
        setSession(null);
        setIsCustomerVerified(false);
        setIsAuthLoaded(true);
      }
    };

    supabase.auth.getSession().then(({ data: { session } }) => {
      validateCustomerSession(session);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, currentSession) => {
      if (
        event === "SIGNED_IN" ||
        event === "TOKEN_REFRESHED" ||
        event === "INITIAL_SESSION"
      ) {
        validateCustomerSession(currentSession);
      }

      if (event === "SIGNED_OUT") {
        stopCustomerFcmTokenRefresh();
        if (!mounted) return;
        setSession(null);
        setIsCustomerVerified(false);
        setIsAuthLoaded(true);
      }
    });

    return () => {
      mounted = false;
      stopCustomerFcmTokenRefresh();
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    let unsubscribeMessage: (() => void) | undefined;
    let unsubscribeOpened: (() => void) | undefined;

    const navigateToActionUrl = (actionUrl: string | null) => {
      if (!actionUrl || !isSafeActionUrl(actionUrl)) return;
      if (actionUrl.startsWith("/")) {
        router.push(actionUrl as any);
      } else {
        Linking.openURL(actionUrl).catch((error) => {
          console.warn("Unable to open notification target:", error);
        });
      }
    };

    const openNotificationTarget = (message: any) => {
      const payload = extractCustomerNotificationPayload(message);
      if (!payload.actionUrl) return;
      navigateToActionUrl(payload.actionUrl);
    };

    try {
      ensureCustomerBackgroundHandler();
      const messaging = getMessaging();
      unsubscribeOpened = onNotificationOpenedApp(messaging, openNotificationTarget);
      getInitialNotification(messaging).then((message) => {
        if (!message) return;
        const payload = extractCustomerNotificationPayload(message);
        if (payload.actionUrl) {
          pendingActionUrlRef.current = payload.actionUrl;
        }
      }).catch((error) => {
        console.warn("Unable to read initial customer notification:", error);
      });
      unsubscribeMessage = onMessage(messaging, (message) => {
        const payload = extractCustomerNotificationPayload(message);
        if (
          payload.notificationId &&
          lastForegroundNotificationIdRef.current === payload.notificationId
        ) {
          return;
        }
        lastForegroundNotificationIdRef.current = payload.notificationId;
        const buttons = payload.actionUrl
          ? [
              { text: "Open", onPress: () => navigateToActionUrl(payload.actionUrl) },
              { text: "Dismiss", style: "cancel" as const },
            ]
          : [{ text: "OK", style: "cancel" as const }];
        Alert.alert(payload.title, payload.body, buttons);
      });
    } catch (error) {
      console.warn("Customer FCM notification listeners are unavailable:", error);
    }

    return () => {
      unsubscribeMessage?.();
      unsubscribeOpened?.();
    };
  }, [router]);

  useEffect(() => {
    if (!isAuthLoaded || showSplash || !session || !isCustomerVerified) return;
    const pendingUrl = pendingActionUrlRef.current;
    if (!pendingUrl) return;
    pendingActionUrlRef.current = null;
    if (pendingUrl.startsWith("/")) {
      router.push(pendingUrl as any);
    } else if (isSafeActionUrl(pendingUrl)) {
      Linking.openURL(pendingUrl).catch((error) => {
        console.warn("Unable to open deferred notification target:", error);
      });
    }
  }, [isAuthLoaded, showSplash, session, isCustomerVerified, router]);

  useEffect(() => {
    if (!isAuthLoaded || showSplash) return;

    const inAuthGroup =
      segments[0] === "login" ||
      segments[0] === "register";

    if (!session || !isCustomerVerified) {
      if (!inAuthGroup) router.replace("/login");
      return;
    }

    if (session && isCustomerVerified && inAuthGroup) {
      router.replace("/");
    }
  }, [session, isCustomerVerified, isAuthLoaded, showSplash, segments]);

  if (showSplash) {
    return <AnimatedSplash onFinish={() => setShowSplash(false)} />;
  }

  const showFloatingFeedback =
    Boolean(session && isCustomerVerified) &&
    segments[0] !== "login" &&
    segments[0] !== "register" &&
    segments[0] !== "support-lite";

  return (
    <View style={styles.root}>
      <StatusBar style="dark" />

      <Stack screenOptions={{ headerShown: false }} />

      {showFloatingFeedback && (
        <View
          pointerEvents="box-none"
          style={[
            styles.floatingLayer,
            { paddingBottom: Math.max(insets.bottom, 12) + 96 },
          ]}
        >
          <FloatingFeedback />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  floatingLayer: {
    ...StyleSheet.absoluteFill,
    alignItems: "flex-end",
    justifyContent: "flex-end",
    paddingRight: 16,
    zIndex: 100,
  },
});