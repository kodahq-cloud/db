import React, { useState } from 'react';
import { Eye, EyeOff, Lock, Mail, User, X, ArrowLeft, Loader2 } from 'lucide-react';
import { authApi } from '../../services/authApi';
import { useAuthStore } from '../../stores/useAuthStore';
import { KodaDBLogo } from '../common/KodaDBLogo';

interface AuthModalProps {
  /** When true, renders as full-screen startup gate (no close button unless guest). */
  fullScreen?: boolean;
}

export const AuthModal: React.FC<AuthModalProps> = ({ fullScreen = false }) => {
  const isAuthModalOpen = useAuthStore((s) => s.isAuthModalOpen);
  const authModalView = useAuthStore((s) => s.authModalView);
  const authNotice = useAuthStore((s) => s.authNotice);
  const openAuthModal = useAuthStore((s) => s.openAuthModal);
  const closeAuthModal = useAuthStore((s) => s.closeAuthModal);
  const setUser = useAuthStore((s) => s.setUser);
  const syncKeyStatus = useAuthStore((s) => s.syncKeyStatus);
  const setSetupRecoveryCode = useAuthStore((s) => s.setSetupRecoveryCode);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otp, setOtp] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [loading, setLoading] = useState(false);
  const [oauthLoading, setOauthLoading] = useState<'google' | 'github' | null>(null);
  const [error, setError] = useState<string | null>(authNotice);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const [otpStep, setOtpStep] = useState<'none' | 'verify-account' | 'reset-password'>('none');

  if (!fullScreen && !isAuthModalOpen) return null;

  const extractErr = (err: unknown, fallback: string) => {
    if (err instanceof Error && err.message) return err.message;
    if (typeof err === 'string' && err) return err;
    return fallback;
  };

  const handleAuthSuccess = async (user: any, recoveryCode?: string) => {
    setError(null);
    setUser(user);
    if (recoveryCode) {
      setSetupRecoveryCode(recoveryCode);
    }
    await syncKeyStatus(user);
    closeAuthModal();
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) {
      setError('Please enter your email and password.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const resp = await authApi.login(email.trim(), password);
      await handleAuthSuccess(resp.user);
    } catch (err) {
      const msg = extractErr(err, 'Invalid email or password.');
      const lower = msg.toLowerCase();
      if (lower.includes('belum diverifikasi') || lower.includes('unverified') || lower.includes('otp')) {
        setOtpStep('verify-account');
        setInfoMsg('Please enter the verification code sent to your email.');
      } else {
        setError(msg);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !email.trim() || !password) {
      setError('Please fill in all fields.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const resp = await authApi.register(name.trim(), email.trim(), password);
      if (resp.recovery_code) {
        setSetupRecoveryCode(resp.recovery_code);
      }
      setOtpStep('verify-account');
      setInfoMsg('Account created! Enter the OTP sent to your email to verify.');
    } catch (err) {
      setError(extractErr(err, 'Failed to register account.'));
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOTP = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!otp.trim()) {
      setError('Please enter the verification code.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      await authApi.verifyOTP(email.trim(), otp.trim());
      setOtpStep('none');
      setOtp('');
      const resp = await authApi.login(email.trim(), password);
      await handleAuthSuccess(resp.user);
    } catch (err) {
      setError(extractErr(err, 'Invalid or expired OTP.'));
    } finally {
      setLoading(false);
    }
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) {
      setError('Please enter your email.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      await authApi.forgotPassword(email.trim());
      setOtpStep('reset-password');
      setInfoMsg('Reset code sent to your email.');
    } catch (err) {
      setError(extractErr(err, 'Failed to send reset code.'));
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!otp.trim() || !newPassword) {
      setError('Please enter the OTP and new password.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      await authApi.resetPassword(email.trim(), otp.trim(), newPassword);
      setOtpStep('none');
      setOtp('');
      setNewPassword('');
      setInfoMsg('Password reset successful. You can now sign in.');
      openAuthModal('login');
    } catch (err) {
      setError(extractErr(err, 'Failed to reset password.'));
    } finally {
      setLoading(false);
    }
  };

  const handleOAuth = async (provider: 'google' | 'github') => {
    setOauthLoading(provider);
    setError(null);
    try {
      const resp = await authApi.oauthLogin(provider);
      if (resp?.user) {
        await handleAuthSuccess(resp.user);
      }
    } catch (err) {
      setError(extractErr(err, `Failed to sign in with ${provider}.`));
    } finally {
      setOauthLoading(null);
    }
  };

  const wrapperClass = fullScreen
    ? 'fixed inset-0 z-50 flex items-center justify-center bg-[#0A0F1D] p-4'
    : 'fixed inset-0 z-60 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4';

  return (
    <div className={wrapperClass}>
      <div className="relative w-full max-w-md rounded-2xl border border-[#242E42] bg-[#111827] p-6 shadow-2xl text-zinc-100">
        {!fullScreen && (
          <button
            type="button"
            onClick={closeAuthModal}
            className="absolute right-4 top-4 rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white cursor-pointer"
            title="Close"
          >
            <X className="h-4 w-4" />
          </button>
        )}

        <div className="flex flex-col items-center text-center mb-5">
          <KodaDBLogo variant="full" size={32} />
          <p className="mt-2 text-xs text-zinc-400">
            One Koda account for <span className="text-emerald-400 font-medium">Koda API</span> &{' '}
            <span className="text-emerald-400 font-medium">Koda DB</span>
          </p>
        </div>

        {error && (
          <div className="mb-4 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            {error}
          </div>
        )}

        {infoMsg && (
          <div className="mb-4 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
            {infoMsg}
          </div>
        )}

        {otpStep === 'verify-account' ? (
          <form onSubmit={handleVerifyOTP} className="space-y-3">
            <h2 className="text-sm font-semibold text-white">Verify Your Email</h2>
            <p className="text-xs text-zinc-400">Enter the OTP code sent to {email}</p>
            <input
              type="text"
              value={otp}
              onChange={(e) => setOtp(e.target.value)}
              placeholder="Enter 6-digit OTP"
              className="w-full rounded-lg border border-[#242E42] bg-[#0A0F1D] px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
              autoFocus
            />
            <div className="flex items-center justify-between text-xs">
              <button
                type="button"
                onClick={() => authApi.resendOTP(email.trim()).then(() => setInfoMsg('OTP resent.'))}
                className="text-emerald-400 hover:underline cursor-pointer"
              >
                Resend OTP
              </button>
              <button
                type="button"
                onClick={() => setOtpStep('none')}
                className="text-zinc-400 hover:text-zinc-200 cursor-pointer"
              >
                Back
              </button>
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full flex items-center justify-center gap-2 rounded-lg bg-emerald-500 hover:bg-emerald-600 py-2 text-xs font-semibold text-[#0A0F1D] transition-colors cursor-pointer disabled:opacity-50"
            >
              {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Verify & Sign In
            </button>
          </form>
        ) : otpStep === 'reset-password' ? (
          <form onSubmit={handleResetPassword} className="space-y-3">
            <h2 className="text-sm font-semibold text-white">Reset Password</h2>
            <input
              type="text"
              value={otp}
              onChange={(e) => setOtp(e.target.value)}
              placeholder="OTP code"
              className="w-full rounded-lg border border-[#242E42] bg-[#0A0F1D] px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
            />
            <input
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="New password"
              className="w-full rounded-lg border border-[#242E42] bg-[#0A0F1D] px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={loading}
              className="w-full flex items-center justify-center gap-2 rounded-lg bg-emerald-500 hover:bg-emerald-600 py-2 text-xs font-semibold text-[#0A0F1D] transition-colors cursor-pointer disabled:opacity-50"
            >
              {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Reset Password
            </button>
          </form>
        ) : authModalView === 'register' ? (
          <form onSubmit={handleRegister} className="space-y-3">
            <div className="relative">
              <User className="absolute left-3 top-2.5 h-4 w-4 text-zinc-500" />
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Full name"
                className="w-full rounded-lg border border-[#242E42] bg-[#0A0F1D] pl-9 pr-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
              />
            </div>
            <div className="relative">
              <Mail className="absolute left-3 top-2.5 h-4 w-4 text-zinc-500" />
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email address"
                className="w-full rounded-lg border border-[#242E42] bg-[#0A0F1D] pl-9 pr-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
              />
            </div>
            <div className="relative">
              <Lock className="absolute left-3 top-2.5 h-4 w-4 text-zinc-500" />
              <input
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password"
                className="w-full rounded-lg border border-[#242E42] bg-[#0A0F1D] pl-9 pr-9 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-2.5 top-2.5 text-zinc-500 hover:text-zinc-300 cursor-pointer"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full flex items-center justify-center gap-2 rounded-lg bg-emerald-500 hover:bg-emerald-600 py-2.5 text-xs font-semibold text-[#0A0F1D] transition-colors cursor-pointer disabled:opacity-50"
            >
              {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Create Account
            </button>
            <div className="text-center text-xs text-zinc-400">
              Already have an account?{' '}
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  openAuthModal('login');
                }}
                className="text-emerald-400 hover:underline cursor-pointer"
              >
                Sign in
              </button>
            </div>
          </form>
        ) : authModalView === 'forgot-password' ? (
          <form onSubmit={handleForgotSubmit} className="space-y-3">
            <button
              type="button"
              onClick={() => openAuthModal('login')}
              className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-zinc-200 cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Sign In
            </button>
            <div className="relative">
              <Mail className="absolute left-3 top-2.5 h-4 w-4 text-zinc-500" />
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email address"
                className="w-full rounded-lg border border-[#242E42] bg-[#0A0F1D] pl-9 pr-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full flex items-center justify-center gap-2 rounded-lg bg-emerald-500 hover:bg-emerald-600 py-2.5 text-xs font-semibold text-[#0A0F1D] transition-colors cursor-pointer disabled:opacity-50"
            >
              {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Send Reset Code
            </button>
          </form>
        ) : (
          <div className="space-y-4">
            <form onSubmit={handleLogin} className="space-y-3">
              <div className="relative">
                <Mail className="absolute left-3 top-2.5 h-4 w-4 text-zinc-500" />
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Email address"
                  className="w-full rounded-lg border border-[#242E42] bg-[#0A0F1D] pl-9 pr-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
                  autoFocus
                />
              </div>
              <div className="relative">
                <Lock className="absolute left-3 top-2.5 h-4 w-4 text-zinc-500" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Password"
                  className="w-full rounded-lg border border-[#242E42] bg-[#0A0F1D] pl-9 pr-9 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-2.5 top-2.5 text-zinc-500 hover:text-zinc-300 cursor-pointer"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              <div className="flex items-center justify-end text-[11px]">
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    openAuthModal('forgot-password');
                  }}
                  className="text-zinc-400 hover:text-emerald-400 cursor-pointer"
                >
                  Forgot password?
                </button>
              </div>
              <div className="space-y-2">
                <button
                  type="submit"
                  disabled={loading || oauthLoading !== null}
                  className="w-full flex items-center justify-center gap-2 rounded-lg bg-emerald-500 hover:bg-emerald-600 py-2.5 text-xs font-semibold text-[#0A0F1D] transition-colors cursor-pointer disabled:opacity-50"
                >
                  {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    openAuthModal('register');
                  }}
                  disabled={loading || oauthLoading !== null}
                  className="w-full flex items-center justify-center rounded-lg border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 py-2.5 text-xs font-semibold text-emerald-400 transition-colors cursor-pointer disabled:opacity-50"
                >
                  Register
                </button>
              </div>
            </form>

            <div className="relative flex items-center py-1">
              <div className="grow border-t border-[#242E42]" />
              <span className="mx-3 shrink-0 text-[10px] uppercase tracking-wider text-zinc-500">
                Or continue with
              </span>
              <div className="grow border-t border-[#242E42]" />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => handleOAuth('google')}
                disabled={oauthLoading !== null || loading}
                className="flex items-center justify-center gap-2.5 rounded-xl border border-[#242E42] bg-[#1A2234] hover:bg-[#222c42] py-3 px-4 text-sm font-semibold text-zinc-100 transition-colors cursor-pointer disabled:opacity-50"
              >
                {oauthLoading === 'google' ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : (
                  <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                    />
                  </svg>
                )}
                Google
              </button>
              <button
                type="button"
                onClick={() => handleOAuth('github')}
                disabled={oauthLoading !== null || loading}
                className="flex items-center justify-center gap-2.5 rounded-xl border border-[#242E42] bg-[#1A2234] hover:bg-[#222c42] py-3 px-4 text-sm font-semibold text-zinc-100 transition-colors cursor-pointer disabled:opacity-50"
              >
                {oauthLoading === 'github' ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : (
                  <svg
                    className="h-5 w-5 shrink-0 fill-current text-zinc-100"
                    viewBox="0 0 24 24"
                    aria-hidden="true"
                  >
                    <path
                      fillRule="evenodd"
                      clipRule="evenodd"
                      d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"
                    />
                  </svg>
                )}
                GitHub
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
