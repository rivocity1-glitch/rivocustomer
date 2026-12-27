import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { unregisterCustomerPushToken } from '../lib/pushNotifications';
import { supabase } from '../lib/supabase';

type RecoveryState = 'checking' | 'ready' | 'invalid' | 'success';

export default function ResetPasswordScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ recoveryError?: string }>();

  const [state, setState] = useState<RecoveryState>('checking');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let mounted = true;

    async function verifySession() {
      if (params.recoveryError === 'expired') {
        if (mounted) {
          setError('This password reset link is invalid or has expired. Please request a new link.');
          setState('invalid');
        }
        return;
      }

      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();

        if (!mounted) return;
        if (session?.user) {
          setState('ready');
        } else {
          setState('invalid');
        }
      } catch {
        if (mounted) setState('invalid');
      }
    }

    void verifySession();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!mounted) return;
      if ((event === 'PASSWORD_RECOVERY' || event === 'SIGNED_IN') && session?.user) {
        setError('');
        setState('ready');
      }
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, [params.recoveryError]);

  const handleSubmit = async () => {
    setError('');
    if (loading) return;

    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }

    if (password !== confirmPassword) {
      setError('Password and confirm password do not match.');
      return;
    }

    setLoading(true);
    try {
      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) {
        if (/same password/i.test(updateError.message)) {
          throw new Error('Please choose a new password different from your previous password.');
        }
        if (/session|jwt|expired|not authenticated/i.test(updateError.message)) {
          setState('invalid');
          throw new Error('This password reset link is invalid or has expired. Please request a new link.');
        }
        throw updateError;
      }

      setPassword('');
      setConfirmPassword('');
      try {
        await unregisterCustomerPushToken();
      } catch (pushError) {
        console.warn('Customer push-token cleanup failed:', pushError);
      }
      await supabase.auth.signOut();
      setState('success');
    } catch (err: any) {
      setError(err?.message || 'Unable to update your password. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={{ flex: 1 }}
      >
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.header}>
            <View style={styles.logoCircle}>
              <Text style={styles.logoText}>R</Text>
            </View>
            <Text style={styles.title}>Reset Password</Text>
            <Text style={styles.subtitle}>
              Create a new password for your RivoCity account.
            </Text>
          </View>

          <View style={styles.card}>
            {state === 'checking' ? (
              <View style={styles.centerState}>
                <ActivityIndicator size="large" color="#22CC71" />
                <Text style={styles.stateHint}>Verifying recovery link…</Text>
              </View>
            ) : state === 'success' ? (
              <View style={styles.centerState}>
                <Text style={styles.successTitle}>Password Updated</Text>
                <Text style={styles.stateBody}>
                  Your password has been updated successfully. You can now sign in with your new password.
                </Text>
                <TouchableOpacity
                  style={styles.primaryButton}
                  onPress={() => router.replace('/login')}
                >
                  <Text style={styles.primaryButtonText}>Go to Login</Text>
                </TouchableOpacity>
              </View>
            ) : state === 'invalid' ? (
              <View style={styles.centerState}>
                <Text style={styles.invalidTitle}>Link Invalid or Expired</Text>
                <Text style={styles.stateBody}>
                  {error || 'This password reset link is invalid or has expired. Please request a new link.'}
                </Text>
                <TouchableOpacity
                  style={styles.primaryButton}
                  onPress={() => router.replace('/forgot-password')}
                >
                  <Text style={styles.primaryButtonText}>Request New Reset Link</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.backLink}
                  onPress={() => router.replace('/login')}
                >
                  <Text style={styles.backLinkText}>Back to Login</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <View>
                {error ? (
                  <View style={styles.errorBox}>
                    <Text style={styles.errorText}>{error}</Text>
                  </View>
                ) : null}

                <Text style={styles.label}>New Password</Text>
                <View style={styles.inputRow}>
                  <TextInput
                    style={styles.inputField}
                    placeholder="Minimum 6 characters"
                    placeholderTextColor="#94A3B8"
                    value={password}
                    onChangeText={setPassword}
                    secureTextEntry={!showPassword}
                    autoCapitalize="none"
                    autoCorrect={false}
                    editable={!loading}
                  />
                  <TouchableOpacity
                    style={styles.toggleBtn}
                    onPress={() => setShowPassword((prev) => !prev)}
                  >
                    <Text style={styles.toggleText}>{showPassword ? 'Hide' : 'Show'}</Text>
                  </TouchableOpacity>
                </View>

                <Text style={styles.label}>Confirm Password</Text>
                <View style={styles.inputRow}>
                  <TextInput
                    style={styles.inputField}
                    placeholder="Enter it again"
                    placeholderTextColor="#94A3B8"
                    value={confirmPassword}
                    onChangeText={setConfirmPassword}
                    secureTextEntry={!showConfirmPassword}
                    autoCapitalize="none"
                    autoCorrect={false}
                    editable={!loading}
                  />
                  <TouchableOpacity
                    style={styles.toggleBtn}
                    onPress={() => setShowConfirmPassword((prev) => !prev)}
                  >
                    <Text style={styles.toggleText}>{showConfirmPassword ? 'Hide' : 'Show'}</Text>
                  </TouchableOpacity>
                </View>

                <Text style={styles.hint}>
                  Use at least 6 characters. Your new password works on both the Customer App and the RivoCity website.
                </Text>

                <TouchableOpacity
                  style={[styles.primaryButton, loading && styles.disabled]}
                  onPress={handleSubmit}
                  disabled={loading}
                  activeOpacity={0.85}
                >
                  {loading ? (
                    <ActivityIndicator color="#FFFFFF" />
                  ) : (
                    <Text style={styles.primaryButtonText}>Update Password</Text>
                  )}
                </TouchableOpacity>
              </View>
            )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F7F8FA' },
  scroll: { flexGrow: 1, justifyContent: 'center', padding: 20 },
  header: { alignItems: 'center', marginBottom: 24 },
  logoCircle: {
    width: 60,
    height: 60,
    borderRadius: 20,
    backgroundColor: '#22CC71',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  logoText: { color: '#FFFFFF', fontSize: 28, fontWeight: '900' },
  title: { fontSize: 24, fontWeight: '900', color: '#0D0D0D' },
  subtitle: { fontSize: 13, color: '#64748B', textAlign: 'center', marginTop: 6 },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    padding: 20,
    borderWidth: 1,
    borderColor: '#EAEFF3',
  },
  centerState: { alignItems: 'center', paddingVertical: 14 },
  stateHint: { marginTop: 12, fontSize: 13, color: '#64748B' },
  successTitle: { fontSize: 20, fontWeight: '900', color: '#15803D', marginBottom: 8 },
  invalidTitle: { fontSize: 20, fontWeight: '900', color: '#B91C1C', marginBottom: 8 },
  stateBody: { fontSize: 13, color: '#475569', textAlign: 'center', lineHeight: 20, marginBottom: 20 },
  label: {
    fontSize: 11,
    fontWeight: '900',
    color: '#0D0D0D',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    marginBottom: 6,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#EAEFF3',
    borderRadius: 14,
    backgroundColor: '#F7F8FA',
    marginBottom: 16,
  },
  inputField: {
    flex: 1,
    paddingHorizontal: 14,
    paddingVertical: 13,
    fontSize: 15,
    fontWeight: '600',
    color: '#0D0D0D',
  },
  toggleBtn: { paddingHorizontal: 14, paddingVertical: 10 },
  toggleText: { color: '#22CC71', fontSize: 12, fontWeight: '900' },
  hint: { fontSize: 12, color: '#64748B', lineHeight: 18, marginBottom: 18 },
  primaryButton: {
    width: '100%',
    backgroundColor: '#22CC71',
    borderRadius: 16,
    paddingVertical: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryButtonText: { color: '#FFFFFF', fontSize: 16, fontWeight: '800' },
  disabled: { opacity: 0.6 },
  errorBox: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 12,
    padding: 12,
    marginBottom: 14,
  },
  errorText: { color: '#B91C1C', fontSize: 13, fontWeight: '600' },
  backLink: { marginTop: 14, alignItems: 'center', paddingVertical: 6 },
  backLinkText: { color: '#22CC71', fontSize: 14, fontWeight: '800' },
});
