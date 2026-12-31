import { Stack, useRouter, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, useRef, useState } from "react";
import { Ionicons } from "@expo/vector-icons";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import "../global.css";

import AnimatedSplash from "../../src/components/AnimatedSplash";
import FloatingFeedback from "../../src/components/FloatingFeedback";
import {
  attachCustomerNotificationListeners,
  extractCustomerNotificationPayload,
  isSafeActionUrl,
  saveCustomerPushToken,
  stopCustomerFcmTokenRefresh,
  unregisterCustomerPushToken,
} from "../lib/pushNotifications";
import { supabase } from "../lib/supabase";

function parseAuthParams(url: string): Record<string, string> {
  const hash = url.includes("#") ? url.split("#")[1] : "";
  const query = url.includes("?") ? url.split("?")[1].split("#")[0] : "";
  const raw = [query, hash].filter(Boolean).join("&");
  const params: Record<string, string> = {};
  raw.split("&").forEach((part) => {
    if (!part) return;
    const [rawKey, ...rawValue] = part.split("=");
    if (!rawKey) return;
    params[decodeURIComponent(rawKey)] = decodeURIComponent(
      rawValue.join("=").replace(/\+/g, " ")
    );
  });
  return params;
}

export default function RootLayout() {
  const [showSplash, setShowSplash] = useState(true);
  const [session, setSession] = useState<any>(null);
  const [isAuthLoaded, setIsAuthLoaded] = useState(false);
  const [isCustomerVerified, setIsCustomerVerified] = useState(false);
  const isRecoveringPasswordRef = useRef(false);

  const router = useRouter();
  const segments = useSegments();
  const insets = useSafeAreaInsets();
  const pendingActionUrlRef = useRef<string | null>(null);
  const lastForegroundNotificationIdRef = useRef<string | null>(null);
  const bannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [foregroundBanner, setForegroundBanner] = useState<{ title: string; body: string; actionUrl: string | null } | null>(null);

  useEffect(() => {
    let mounted = true;

    const handleRecoveryDeepLink = async (url: string | null) => {
      if (!url || !url.includes("reset-password")) return;
      const params = parseAuthParams(url);

      if (params.error) {
        isRecoveringPasswordRef.current = true;
        router.replace("/reset-password?recoveryError=expired" as any);
        return;
      }

      if (params.code) {
        isRecoveringPasswordRef.current = true;
        const { data, error: exchangeError } = await supabase.auth.exchangeCodeForSession(params.code);
        if (exchangeError || !data.session) {
          router.replace("/reset-password?recoveryError=expired" as any);
          return;
        }
        if (mounted) {
          setSession(data.session);
          setIsAuthLoaded(true);
          router.replace("/reset-password" as any);
        }
        return;
      }

      if (params.access_token && params.refresh_token) {
        isRecoveringPasswordRef.current = true;
        const { data, error: sessionError } = await supabase.auth.setSession({
          access_token: params.access_token,
          refresh_token: params.refresh_token,
        });
        if (sessionError || !data.session) {
          router.replace("/reset-password?recoveryError=expired" as any);
          return;
        }
        if (mounted) {
          setSession(data.session);
          setIsAuthLoaded(true);
          router.replace("/reset-password" as any);
        }
        return;
      }

      isRecoveringPasswordRef.current = true;
      router.replace("/reset-password?recoveryError=expired" as any);
    };

    Linking.getInitialURL()
      .then(handleRecoveryDeepLink)
      .catch((error) => console.warn("Initial customer auth deep link error:", error));

    const linkSubscription = Linking.addEventListener("url", ({ url }) => {
      handleRecoveryDeepLink(url).catch((error) =>
        console.warn("Customer auth deep link error:", error)
      );
    });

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
      if (event === "PASSWORD_RECOVERY") {
        isRecoveringPasswordRef.current = true;
        if (!mounted) return;
        setSession(currentSession);
        setIsAuthLoaded(true);
        router.replace("/reset-password" as any);
        return;
      }

      if (
        event === "SIGNED_IN" ||
        event === "TOKEN_REFRESHED" ||
        event === "INITIAL_SESSION"
      ) {
        if (isRecoveringPasswordRef.current) {
          if (!mounted) return;
          setSession(currentSession);
          setIsAuthLoaded(true);
          return;
        }
        validateCustomerSession(currentSession);
      }

      if (event === "SIGNED_OUT") {
        isRecoveringPasswordRef.current = false;
        stopCustomerFcmTokenRefresh();
        if (!mounted) return;
        setSession(null);
        setIsCustomerVerified(false);
        setIsAuthLoaded(true);
      }
    });

    return () => {
      mounted = false;
      linkSubscription.remove();
      stopCustomerFcmTokenRefresh();
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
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

    return attachCustomerNotificationListeners({
      onNotificationOpened: openNotificationTarget,
      onInitialNotification: (message) => {
        const payload = extractCustomerNotificationPayload(message);
        if (payload.actionUrl) {
          pendingActionUrlRef.current = payload.actionUrl;
        }
      },
      onForegroundMessage: (message) => {
        const payload = extractCustomerNotificationPayload(message);
        if (
          payload.notificationId &&
          lastForegroundNotificationIdRef.current === payload.notificationId
        ) {
          return;
        }
        lastForegroundNotificationIdRef.current = payload.notificationId;
        // Show a non-blocking banner instead of an intrusive Open/Dismiss alert dialog.
        if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
        setForegroundBanner({
          title: payload.title,
          body: payload.body,
          actionUrl: payload.actionUrl,
        });
        bannerTimerRef.current = setTimeout(() => {
          setForegroundBanner(null);
          bannerTimerRef.current = null;
        }, 4500);
      },
    });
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

    const inResetPassword = segments[0] === "reset-password";
    const inAuthGroup =
      segments[0] === "login" ||
      segments[0] === "register" ||
      segments[0] === "forgot-password" ||
      inResetPassword;

    if (inResetPassword) {
      return;
    }

    if (!session || !isCustomerVerified) {
      if (!inAuthGroup) router.replace("/login");
      return;
    }

    if (session && isCustomerVerified && inAuthGroup && !isRecoveringPasswordRef.current) {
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
    segments[0] !== "forgot-password" &&
    segments[0] !== "reset-password" &&
    segments[0] !== "support-lite";

  return (
    <View style={styles.root}>
      <StatusBar style="dark" />

      <Stack screenOptions={{ headerShown: false }} />

      {foregroundBanner && (
        <Pressable
          onPress={() => {
            const target = foregroundBanner.actionUrl;
            setForegroundBanner(null);
            if (bannerTimerRef.current) {
              clearTimeout(bannerTimerRef.current);
              bannerTimerRef.current = null;
            }
            if (target && isSafeActionUrl(target)) {
              if (target.startsWith("/")) router.push(target as any);
              else Linking.openURL(target).catch(() => {});
            }
          }}
          style={[styles.notificationBanner, { top: 6 }]}
        >
          <View style={styles.notificationBannerIcon}>
            <Ionicons name="notifications-outline" size={18} color="#0D0D0D" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.notificationBannerTitle} numberOfLines={1}>{foregroundBanner.title}</Text>
            <Text style={styles.notificationBannerBody} numberOfLines={2}>{foregroundBanner.body}</Text>
          </View>
          <Pressable
            hitSlop={10}
            accessibilityLabel="Dismiss notification"
            onPress={(e) => {
              e.stopPropagation();
              setForegroundBanner(null);
              if (bannerTimerRef.current) {
                clearTimeout(bannerTimerRef.current);
                bannerTimerRef.current = null;
              }
            }}
          >
            <Ionicons name="close" size={18} color="#94A3B8" />
          </Pressable>
        </Pressable>
      )}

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
    paddingTop: insets.top,
  },
  floatingLayer: {
    ...StyleSheet.absoluteFill,
    alignItems: "flex-end",
    justifyContent: "flex-end",
    paddingRight: 16,
    zIndex: 100,
  },
  notificationBanner: {
    position: "absolute",
    left: 14,
    right: 14,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: "#0D0D0D",
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderWidth: 1,
    borderColor: "#2ECC71",
    shadowColor: "#000000",
    shadowOpacity: 0.25,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 14,
    zIndex: 200,
  },
  notificationBannerIcon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: "#2ECC71",
    alignItems: "center",
    justifyContent: "center",
  },
  notificationBannerTitle: { color: "#FFFFFF", fontSize: 13, fontWeight: "800" },
  notificationBannerBody: { color: "#CBD5E1", fontSize: 12, marginTop: 1, lineHeight: 16 },
});