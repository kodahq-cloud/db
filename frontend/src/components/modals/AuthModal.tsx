import React, { useState, useEffect, useRef } from 'react';
import { LuEye as Eye, LuEyeOff as EyeOff, LuLock as Lock, LuMail as Mail, LuX as X, LuArrowLeft as ArrowLeft, LuLoaderCircle as Loader2, LuLogIn as LogIn, LuCircleAlert as AlertCircle, LuCircleCheck as CheckCircle2, LuShieldCheck as ShieldCheck, LuSend as Send, LuMinus as Minus, LuSquare as Square, LuCopy as Copy, LuMaximize2 as Maximize2 } from 'react-icons/lu';
import { Window, System } from '@wailsio/runtime';
import { authApi } from '../../services/authApi';
import { useAuthStore } from '../../stores/useAuthStore';
import { KodaDBLogo } from '../common/KodaDBLogo';
import { RecoveryCodeModal } from './RecoveryCodeModal';

interface AuthModalProps {
  /** When true, renders as full-screen startup gate (no close button unless guest). */
  fullScreen?: boolean;
}

const GoogleLogo: React.FC<{ className?: string }> = ({ className = 'size-5 shrink-0' }) => (
  <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
    <path
      fill="#4285F4"
      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
    />
    <path
      fill="#34A853"
      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z"
    />
    <path
      fill="#FBBC05"
      d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z"
    />
    <path
      fill="#EA4335"
      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z"
    />
  </svg>
);

const GitHubLogo: React.FC<{ className?: string }> = ({ className = 'size-5 shrink-0' }) => (
  <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0 0 24 12c0-6.63-5.37-12-12-12z"
    />
  </svg>
);

const dragStyle = { '--wails-draggable': 'drag' } as React.CSSProperties;
const noDragStyle = { '--wails-draggable': 'no-drag' } as React.CSSProperties;

function detectControlsOnLeft(): boolean {
  try {
    if (System.IsMac() || System.IsLinux()) return true;
    if (System.IsWindows()) return false;
  } catch {}
  if (typeof navigator !== 'undefined') {
    const ua = `${navigator.userAgent || ''} ${navigator.platform || ''}`;
    if (/Mac|Linux|X11/i.test(ua) && !/Win/i.test(ua)) return true;
  }
  return false;
}

export const AuthModal: React.FC<AuthModalProps> = ({ fullScreen = false }) => {
  const [isMaximised, setIsMaximised] = useState(false);
  const [controlsOnLeft] = useState(() => detectControlsOnLeft());

  useEffect(() => {
    if (!fullScreen) return;
    let mounted = true;
    const syncMax = async () => {
      try {
        const max = await Window.IsMaximised();
        if (mounted) setIsMaximised(Boolean(max));
      } catch {}
    };
    syncMax();
    window.addEventListener('resize', syncMax);
    return () => {
      mounted = false;
      window.removeEventListener('resize', syncMax);
    };
  }, [fullScreen]);

  const handleMinimize = async () => {
    try {
      await Window.Minimise();
    } catch {}
  };

  const handleToggleMaximize = async () => {
    try {
      await Window.ToggleMaximise();
      const max = await Window.IsMaximised();
      setIsMaximised(Boolean(max));
    } catch {}
  };

  const handleCloseWindow = async () => {
    try {
      await Window.Close();
    } catch {}
  };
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
  const [pendingRecoveryCode, setPendingRecoveryCode] = useState<string | null>(null);
  const [forgotStep, setForgotStep] = useState<1 | 2 | 3>(1);
  const [forgotDigits, setForgotDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [confirmPassword, setConfirmPassword] = useState('');
  const [forgotCooldown, setForgotCooldown] = useState(0);
  const [forgotResending, setForgotResending] = useState(false);
  const forgotInputsRef = useRef<(HTMLInputElement | null)[]>([]);

  useEffect(() => {
    if (forgotCooldown <= 0) return;
    const timer = setTimeout(() => setForgotCooldown((c) => c - 1), 1000);
    return () => clearTimeout(timer);
  }, [forgotCooldown]);

  const formatCooldown = (seconds: number) => {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return m > 0 ? `${m}m ${s > 0 ? `${s}s` : ''}`.trim() : `${s}s`;
  };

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
    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const resp = await authApi.register(name.trim(), email.trim(), password);
      if (resp.recovery_code) {
        setPendingRecoveryCode(resp.recovery_code);
        return;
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
      setError('Please enter your account email.');
      return;
    }
    setLoading(true);
    setError(null);
    setInfoMsg(null);
    try {
      await authApi.forgotPassword(email.trim());
      setInfoMsg('Reset code has been sent to your email.');
      setForgotCooldown(180);
      setForgotStep(2);
      setTimeout(() => forgotInputsRef.current[0]?.focus(), 150);
    } catch (err) {
      setError(extractErr(err, 'Failed to send recovery OTP.'));
    } finally {
      setLoading(false);
    }
  };

  const handleForgotResend = async () => {
    if (forgotCooldown > 0 || forgotResending) return;
    setForgotResending(true);
    setError(null);
    try {
      await authApi.forgotPassword(email.trim());
      setInfoMsg('New reset code has been sent to your email.');
      setForgotCooldown(180);
    } catch (err) {
      setError(extractErr(err, 'Failed to resend recovery OTP.'));
    } finally {
      setForgotResending(false);
    }
  };

  const handleForgotDigitChange = (index: number, value: string) => {
    if (!/^\d*$/.test(value)) return;
    const next = [...forgotDigits];
    next[index] = value.slice(-1);
    setForgotDigits(next);
    if (value && index < 5) forgotInputsRef.current[index + 1]?.focus();
  };

  const handleForgotDigitKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !forgotDigits[index] && index > 0) {
      forgotInputsRef.current[index - 1]?.focus();
    }
  };

  const handleForgotDigitPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const paste = e.clipboardData.getData('text').trim();
    if (/^\d{6}$/.test(paste)) {
      setForgotDigits(paste.split(''));
      forgotInputsRef.current[5]?.focus();
    }
  };

  const handleForgotVerifyOTP = (e: React.FormEvent) => {
    e.preventDefault();
    const code = forgotDigits.join('');
    if (code.length !== 6) {
      setError('Please enter all 6 digits of the OTP code.');
      return;
    }
    setOtp(code);
    setError(null);
    setInfoMsg('Code accepted. Now choose your new password.');
    setForgotStep(3);
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPassword || !confirmPassword) {
      setError('Please fill in both password fields.');
      return;
    }
    if (newPassword.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      await authApi.resetPassword(email.trim(), forgotDigits.join('') || otp.trim(), newPassword);
      setInfoMsg('Password has been successfully updated! Redirecting to login...');
      setTimeout(() => {
        setOtpStep('none');
        setForgotStep(1);
        setForgotDigits(['', '', '', '', '', '']);
        setOtp('');
        setNewPassword('');
        setConfirmPassword('');
        openAuthModal('login');
      }, 1500);
    } catch (err) {
      setError(extractErr(err, 'Failed to reset password. The code might have expired.'));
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
        await handleAuthSuccess(resp.user, resp.recovery_code);
      }
    } catch (err) {
      setError(extractErr(err, `Failed to sign in with ${provider}.`));
    } finally {
      setOauthLoading(null);
    }
  };

  const wrapperClass = fullScreen
    ? 'fixed inset-0 z-50 flex items-center justify-center bg-surface-alt text-foreground p-4'
    : 'fixed inset-0 z-60 flex items-center justify-center bg-black/75 backdrop-blur-xs text-foreground p-4';

  const subtitleText =
    otpStep === 'verify-account'
      ? `Verify OTP sent to ${email}`
      : otpStep === 'reset-password'
      ? 'Set a new password for your account'
      : authModalView === 'forgot-password'
      ? 'Reset your account password'
      : 'Unified Database Management, Query & Studio Suite';

  const inputClass =
    'block w-full pl-9 pr-3 py-2 bg-surface border border-border rounded text-foreground font-mono text-ui leading-5 placeholder:text-muted-foreground/50 focus:ring-1 focus:ring-ring focus:border-primary focus:outline-hidden transition-colors';

  const regInputClass =
    'bg-surface border border-border rounded px-3 py-2 text-ui leading-5 text-foreground focus:outline-hidden focus:border-primary transition-colors placeholder:text-muted-foreground/50';

  const isRegisterView = otpStep === 'none' && authModalView === 'register';
  const isForgotView = otpStep === 'none' && authModalView === 'forgot-password';

  const loginOAuthButtons = (
    <>
      <div className="relative my-4 flex items-center justify-center">
        <div className="border-t border-border/60 w-full" />
        <span className="bg-surface px-2 text-label text-muted-foreground uppercase tracking-wider font-medium">
          or
        </span>
        <div className="border-t border-border/60 w-full" />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => handleOAuth('google')}
          disabled={oauthLoading !== null || loading}
          className="w-full bg-surface hover:bg-hover border border-border hover:border-primary/50 text-foreground text-sm font-semibold py-3 px-4 rounded-xl flex items-center justify-center gap-2.5 transition-colors cursor-pointer disabled:opacity-50"
        >
          {oauthLoading === 'google' ? (
            <Loader2 className="size-4.5 animate-spin" />
          ) : (
            <>
              <GoogleLogo />
              <span>Google</span>
            </>
          )}
        </button>
        <button
          type="button"
          onClick={() => handleOAuth('github')}
          disabled={oauthLoading !== null || loading}
          className="w-full bg-surface hover:bg-hover border border-border hover:border-primary/50 text-foreground text-sm font-semibold py-3 px-4 rounded-xl flex items-center justify-center gap-2.5 transition-colors cursor-pointer disabled:opacity-50"
        >
          {oauthLoading === 'github' ? (
            <Loader2 className="size-4.5 animate-spin" />
          ) : (
            <>
              <GitHubLogo />
              <span>GitHub</span>
            </>
          )}
        </button>
      </div>
    </>
  );

  return (
    <div className={wrapperClass}>
      {fullScreen && (
        <>
          <div
            className="fixed inset-0 z-0 pointer-events-none opacity-30"
            style={{
              background:
                'radial-gradient(ellipse at center, color-mix(in srgb, var(--koda-accent) 15%, transparent) 0%, var(--koda-bg) 70%)',
            }}
          />
          <div
            style={dragStyle}
            onDoubleClick={(e) => {
              if (e.target === e.currentTarget) handleToggleMaximize();
            }}
            className={`fixed top-0 left-0 right-0 z-20 flex h-10 items-center justify-between select-none ${
              controlsOnLeft ? 'px-3' : 'pl-3 pr-0'
            }`}
          >
            <div className="flex items-center h-full" style={noDragStyle}>
              {controlsOnLeft && (
                <div className="group/traffic flex items-center gap-2 pr-0.5">
                  <button
                    type="button"
                    onClick={handleCloseWindow}
                    className="flex size-3 items-center justify-center rounded-full bg-window-close hover:bg-window-close/90 text-black/80 transition-opacity cursor-pointer"
                    title="Close"
                    aria-label="Close window"
                  >
                    <X className="size-2 stroke-[3] opacity-0 group-hover/traffic:opacity-100 transition-opacity" />
                  </button>
                  <button
                    type="button"
                    onClick={handleMinimize}
                    className="flex size-3 items-center justify-center rounded-full bg-window-min hover:bg-window-min/90 text-black/80 transition-opacity cursor-pointer"
                    title="Minimize"
                    aria-label="Minimize window"
                  >
                    <Minus className="size-2 stroke-[3] opacity-0 group-hover/traffic:opacity-100 transition-opacity" />
                  </button>
                  <button
                    type="button"
                    onClick={handleToggleMaximize}
                    className="flex size-3 items-center justify-center rounded-full bg-window-max hover:bg-window-max/90 text-black/80 transition-opacity cursor-pointer"
                    title={isMaximised ? 'Restore' : 'Zoom / Maximize'}
                    aria-label={isMaximised ? 'Restore window' : 'Maximize window'}
                  >
                    <Maximize2 className="size-1.5 stroke-[3] opacity-0 group-hover/traffic:opacity-100 transition-opacity" />
                  </button>
                </div>
              )}
            </div>

            {!controlsOnLeft && (
              <div className="flex items-center h-full border-l border-border" style={noDragStyle}>
                <button
                  type="button"
                  onClick={handleMinimize}
                  className="flex h-full w-11 items-center justify-center text-muted-foreground hover:bg-white/[0.07] hover:text-foreground transition-colors cursor-pointer"
                  title="Minimize"
                  aria-label="Minimize window"
                >
                  <Minus className="size-3.5" />
                </button>
                <button
                  type="button"
                  onClick={handleToggleMaximize}
                  className="flex h-full w-11 items-center justify-center text-muted-foreground hover:bg-white/[0.07] hover:text-foreground transition-colors cursor-pointer"
                  title={isMaximised ? 'Restore' : 'Maximize'}
                  aria-label={isMaximised ? 'Restore window' : 'Maximize window'}
                >
                  {isMaximised ? (
                    <Copy className="size-3 rotate-90" />
                  ) : (
                    <Square className="size-3" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleCloseWindow}
                  className="flex h-full w-11 items-center justify-center text-muted-foreground hover:bg-accent-rose-strong hover:text-white transition-colors cursor-pointer"
                  title="Close"
                  aria-label="Close window"
                >
                  <X className="size-4" />
                </button>
              </div>
            )}
          </div>
        </>
      )}

      {isRegisterView ? (
        /* Register card (exact layout match to koda-api Register.tsx, Koda DB emerald primary color) */
        <div className="relative z-10 w-full max-w-md bg-surface border border-border rounded-xl p-8 shadow-2xl shadow-black/50 flex flex-col gap-2 text-foreground">
          {!fullScreen && (
            <button
              type="button"
              onClick={closeAuthModal}
              className="absolute right-4 top-4 rounded-lg p-1.5 text-muted-foreground hover:bg-white/10 hover:text-foreground cursor-pointer"
              title="Close"
            >
              <X className="size-4" />
            </button>
          )}

          <div className="flex flex-col items-center mb-6">
            <div className="size-16 mb-2 flex items-center justify-center rounded-2xl shadow-lg shadow-[var(--koda-accent)]/20">
              <KodaDBLogo variant="badge" size={64} />
            </div>
            <div className="text-lg leading-6 text-foreground mb-1 font-semibold">
              Koda <span className="text-primary font-bold">DB</span>
            </div>
            <p className="text-xs leading-4.5 text-muted-foreground">Create your developer account</p>
          </div>

          {error && (
            <div className="p-3 bg-destructive/30 border border-destructive/30 rounded text-destructive text-xs leading-4.5 flex items-center gap-2">
              <AlertCircle className="size-4.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {infoMsg && (
            <div className="p-3 bg-primary/10 border border-primary/30 rounded text-primary-hover text-xs leading-4.5">
              {infoMsg}
            </div>
          )}

          <form onSubmit={handleRegister} className="flex flex-col gap-4">
            {/* Full Name */}
            <div className="flex flex-col gap-1">
              <label className="text-label leading-4 tracking-[0.02em] font-semibold text-foreground" htmlFor="kdb-reg-name">
                Full Name
              </label>
              <input
                id="kdb-reg-name"
                name="name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="John Doe"
                className={regInputClass}
              />
            </div>

            {/* Email Address */}
            <div className="flex flex-col gap-1">
              <label className="text-label leading-4 tracking-[0.02em] font-semibold text-foreground" htmlFor="kdb-reg-email">
                Email Address
              </label>
              <input
                id="kdb-reg-email"
                name="email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="developer@example.com"
                className={regInputClass}
              />
            </div>

            {/* Password */}
            <div className="flex flex-col gap-1">
              <label className="text-label leading-4 tracking-[0.02em] font-semibold text-foreground" htmlFor="kdb-reg-pw">
                Password
              </label>
              <div className="relative w-full">
                <input
                  id="kdb-reg-pw"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className={`${regInputClass} w-full pr-10`}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-primary transition-colors focus:outline-hidden flex items-center justify-center p-1 cursor-pointer"
                >
                  {showPassword ? <EyeOff className="size-5" /> : <Eye className="size-5" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading || oauthLoading !== null}
              className="w-full bg-primary hover:bg-primary-hover text-white text-ui leading-5 py-2.5 rounded transition-colors mt-2 flex items-center justify-center gap-2 shadow-sm font-semibold cursor-pointer disabled:opacity-50"
            >
              {loading ? <Loader2 className="size-4.5 animate-spin" /> : <span>Register</span>}
            </button>
          </form>

          <div className="relative my-3 flex items-center justify-center">
            <div className="border-t border-border/60 w-full" />
            <span className="bg-surface px-2 text-label text-muted-foreground uppercase tracking-wider font-medium">
              or
            </span>
            <div className="border-t border-border/60 w-full" />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={loading || oauthLoading !== null}
              onClick={() => handleOAuth('google')}
              className="w-full bg-surface hover:bg-hover border border-border hover:border-primary/50 text-foreground text-xs py-2 px-3 rounded flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
            >
              {oauthLoading === 'google' ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <>
                  <GoogleLogo className="size-4 shrink-0" />
                  <span className="font-semibold">Google</span>
                </>
              )}
            </button>
            <button
              type="button"
              disabled={loading || oauthLoading !== null}
              onClick={() => handleOAuth('github')}
              className="w-full bg-surface hover:bg-hover border border-border hover:border-primary/50 text-foreground text-xs py-2 px-3 rounded flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
            >
              {oauthLoading === 'github' ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <>
                  <GitHubLogo className="size-4 shrink-0" />
                  <span className="font-semibold">GitHub</span>
                </>
              )}
            </button>
          </div>

          <div className="mt-6 text-center text-xs leading-4.5">
            <span className="text-muted-foreground">Already have an account?</span>
            <button
              type="button"
              onClick={() => {
                setError(null);
                openAuthModal('login');
              }}
              className="text-primary hover:underline ml-1 font-medium cursor-pointer"
            >
              Login
            </button>
          </div>
        </div>
      ) : isForgotView ? (
        <main className="relative z-10 w-full max-w-[480px] bg-surface rounded-xl border border-border shadow-2xl shadow-black/50 p-7 flex flex-col gap-5 text-foreground">
          {!fullScreen && (
            <button
              type="button"
              onClick={closeAuthModal}
              className="absolute right-4 top-4 rounded-lg p-1.5 text-muted-foreground hover:bg-white/10 hover:text-foreground cursor-pointer"
              title="Close"
            >
              <X className="size-4" />
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setError(null);
              setInfoMsg(null);
              setForgotStep(1);
              openAuthModal('login');
            }}
            className="inline-flex items-center gap-1 self-start text-label font-semibold text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
          >
            <ArrowLeft className="size-3.5" />
            <span>Back to Login</span>
          </button>

          <div className="flex flex-col items-center gap-2.5 text-center">
            <div className="size-14 flex items-center justify-center rounded-2xl shadow-lg shadow-[var(--koda-accent)]/20">
              <KodaDBLogo variant="badge" size={56} />
            </div>
            <div>
              <h1 className="text-lg leading-6 text-foreground mb-0.5 font-semibold">
                Recover your access
              </h1>
              <p className="text-xs leading-4.5 text-muted-foreground">
                Follow the steps below to reset your Koda DB password.
              </p>
            </div>
          </div>

          {error && (
            <div className="p-3 bg-destructive/30 border border-destructive/30 rounded text-destructive text-xs leading-4.5 flex items-center gap-2">
              <AlertCircle className="size-4.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {infoMsg && (
            <div className="p-3 bg-primary/10 border border-primary/30 rounded text-primary-hover text-xs leading-4.5 flex items-center gap-2">
              <CheckCircle2 className="size-4.5 shrink-0" />
              <span>{infoMsg}</span>
            </div>
          )}

          {forgotStep === 1 && (
            <form onSubmit={handleForgotSubmit} className="flex flex-col gap-5">
              <fieldset className="flex flex-col gap-3">
                <div className="flex items-center gap-2 mb-1">
                  <span className="flex items-center justify-center size-5 rounded-full bg-primary/20 text-primary text-2xs font-bold">
                    1
                  </span>
                  <legend className="text-label text-foreground uppercase tracking-wider font-semibold">
                    Account Identity
                  </legend>
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <div className="relative flex-1">
                    <Mail className="size-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
                    <input
                      id="kdb-forgot-email"
                      type="email"
                      required
                      autoFocus
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="developer@company.com"
                      className="w-full h-10 bg-surface border border-border rounded-lg pl-9 pr-3 py-2 text-foreground font-mono text-ui leading-5 focus:outline-hidden focus:border-primary focus:ring-1 focus:ring-ring transition-colors placeholder:text-muted-foreground/50"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={loading}
                    className="h-10 px-4 bg-primary hover:bg-primary-hover text-white rounded-lg text-label font-semibold transition-colors whitespace-nowrap flex items-center justify-center gap-2 shadow-sm cursor-pointer disabled:opacity-50"
                  >
                    {loading ? <Loader2 className="size-4 animate-spin" /> : (<><span>Send OTP</span><Send className="size-3.5" /></>)}
                  </button>
                </div>
              </fieldset>
            </form>
          )}

          {forgotStep === 2 && (
            <form onSubmit={handleForgotVerifyOTP} className="flex flex-col gap-5">
              <fieldset className="flex flex-col gap-3">
                <div className="flex items-center justify-between mb-1">
                  <div className="flex items-center gap-2">
                    <span className="flex items-center justify-center size-5 rounded-full bg-primary/20 text-primary text-2xs font-bold">
                      2
                    </span>
                    <legend className="text-label text-foreground uppercase tracking-wider font-semibold">
                      Verification Code
                    </legend>
                  </div>
                  <button
                    type="button"
                    onClick={() => { setError(null); setForgotStep(1); }}
                    className="text-primary text-label font-semibold hover:underline cursor-pointer"
                  >
                    Change Email
                  </button>
                </div>
                <p className="text-xs text-muted-foreground">
                  Enter the 6-digit code sent to <span className="text-foreground font-mono">{email}</span>
                </p>
                <div className="flex justify-between gap-2 mb-2" onPaste={handleForgotDigitPaste}>
                  {forgotDigits.map((digit, i) => (
                    <input
                      key={i}
                      ref={(el) => { forgotInputsRef.current[i] = el; }}
                      type="text"
                      maxLength={1}
                      value={digit}
                      onChange={(e) => handleForgotDigitChange(i, e.target.value)}
                      onKeyDown={(e) => handleForgotDigitKeyDown(i, e)}
                      className="size-12 text-center font-mono text-lg bg-surface border border-border rounded-lg text-foreground focus:outline-hidden focus:border-primary focus:ring-1 focus:ring-ring transition-colors"
                    />
                  ))}
                </div>
                <button
                  type="submit"
                  disabled={forgotDigits.join('').length !== 6}
                  className="w-full h-10 bg-primary hover:bg-primary-hover text-white rounded-lg text-label font-semibold transition-colors flex items-center justify-center gap-2 shadow-sm cursor-pointer disabled:opacity-50"
                >
                  <span>Verify Code</span>
                  <CheckCircle2 className="size-4" />
                </button>
                <div className="text-center text-xs text-muted-foreground mt-1 flex items-center justify-center gap-1">
                  <span>Didn&apos;t receive the code?</span>
                  <button
                    type="button"
                    onClick={handleForgotResend}
                    disabled={forgotCooldown > 0 || forgotResending}
                    className="text-primary hover:underline font-medium disabled:text-muted-foreground/50 disabled:no-underline ml-1 cursor-pointer"
                  >
                    {forgotCooldown > 0 ? `Resend in ${formatCooldown(forgotCooldown)}` : 'Resend Code'}
                  </button>
                </div>
              </fieldset>
            </form>
          )}

          {forgotStep === 3 && (
            <form onSubmit={handleResetPassword} className="flex flex-col gap-4">
              <fieldset className="flex flex-col gap-3">
                <div className="flex items-center gap-2 mb-0.5">
                  <span className="flex items-center justify-center size-5 rounded-full bg-primary/20 text-primary text-2xs font-bold">
                    3
                  </span>
                  <legend className="text-label text-foreground uppercase tracking-wider font-semibold">
                    Set New Password
                  </legend>
                </div>
                <div className="p-2.5 bg-primary/10 border border-primary/30 rounded-lg text-primary text-xs flex items-center gap-2">
                  <ShieldCheck className="size-4.5 shrink-0" />
                  <span>Your encryption key is protected by your Recovery Code and will remain intact.</span>
                </div>
                <div className="relative">
                  <Lock className="size-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoFocus
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="New password (min 6 chars)"
                    className="w-full h-10 bg-surface border border-border rounded-lg pl-9 pr-9 py-2 text-foreground font-mono text-ui leading-5 focus:outline-hidden focus:border-primary focus:ring-1 focus:ring-ring transition-colors placeholder:text-muted-foreground/50"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-primary transition-colors cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                  </button>
                </div>
                <div className="relative">
                  <Lock className="size-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Confirm new password"
                    className="w-full h-10 bg-surface border border-border rounded-lg pl-9 pr-3 py-2 text-foreground font-mono text-ui leading-5 focus:outline-hidden focus:border-primary focus:ring-1 focus:ring-ring transition-colors placeholder:text-muted-foreground/50"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full h-10 bg-primary hover:bg-primary-hover text-white rounded-lg text-label font-semibold transition-colors flex items-center justify-center gap-2 shadow-sm mt-1 cursor-pointer disabled:opacity-50"
                >
                  {loading ? <Loader2 className="size-4 animate-spin" /> : <span>Update Password</span>}
                </button>
              </fieldset>
            </form>
          )}
        </main>
      ) : (
        <main className="relative z-10 w-full max-w-100 px-3">
          {/* Brand Header outside card (exact match to koda-api Login.tsx, Koda DB emerald primary color) */}
          <div className="flex flex-col items-center text-center mb-8">
            <div className="size-20 mb-3 flex items-center justify-center rounded-2xl shadow-xl shadow-[var(--koda-accent)]/20">
              <KodaDBLogo variant="badge" size={80} />
            </div>
            <h1 className="text-lg leading-6 text-foreground font-semibold">
              Koda <span className="text-primary font-bold">DB</span>
            </h1>
            <p className="text-xs leading-4.5 text-muted-foreground mt-1">{subtitleText}</p>
          </div>

          {/* Auth Card */}
          <div className="relative bg-surface border border-border rounded-xl p-6 shadow-2xl shadow-black/50 text-foreground">
            {!fullScreen && (
              <button
                type="button"
                onClick={closeAuthModal}
                className="absolute right-4 top-4 rounded-lg p-1.5 text-muted-foreground hover:bg-white/10 hover:text-foreground cursor-pointer"
                title="Close"
              >
                <X className="size-4" />
              </button>
            )}

            {error && (
              <div className="mb-4 p-3 bg-destructive/30 border border-destructive/30 rounded text-destructive text-xs leading-4.5 flex items-center gap-2">
                <AlertCircle className="size-4.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {infoMsg && (
              <div className="mb-4 p-3 bg-primary/10 border border-primary/30 rounded text-primary-hover text-xs leading-4.5">
                {infoMsg}
              </div>
            )}

            {otpStep === 'verify-account' ? (
              <form onSubmit={handleVerifyOTP} className="space-y-4">
                <div className="space-y-1">
                  <label className="block text-label leading-4 tracking-[0.02em] font-semibold text-muted-foreground" htmlFor="kdb-otp">
                    OTP Code
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                      <Lock className="size-4 text-muted-foreground" />
                    </div>
                    <input
                      id="kdb-otp"
                      type="text"
                      value={otp}
                      onChange={(e) => setOtp(e.target.value)}
                      placeholder="Enter 6-digit OTP"
                      className={inputClass}
                      autoFocus
                    />
                  </div>
                </div>
                <div className="flex items-center justify-between text-label font-semibold">
                  <button
                    type="button"
                    onClick={() => authApi.resendOTP(email.trim()).then(() => setInfoMsg('OTP resent.'))}
                    className="text-primary hover:text-primary-hover transition-colors cursor-pointer"
                  >
                    Resend OTP
                  </button>
                  <button
                    type="button"
                    onClick={() => setOtpStep('none')}
                    className="text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                  >
                    Back
                  </button>
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full bg-primary hover:bg-primary-hover text-white font-semibold text-label leading-4 tracking-[0.02em] py-2.5 px-4 rounded flex items-center justify-center gap-2 transition-colors focus:outline-hidden focus-visible:ring-2 focus:ring-ring focus-visible:ring-offset-2 focus:ring-offset-[var(--koda-surface)] shadow-sm cursor-pointer disabled:opacity-50"
                >
                  {loading && <Loader2 className="size-4 animate-spin" />}
                  Verify &amp; Login
                </button>
              </form>
            ) : otpStep === 'reset-password' ? (
              <form onSubmit={handleResetPassword} className="space-y-4">
                <div className="space-y-1">
                  <label className="block text-label leading-4 tracking-[0.02em] font-semibold text-muted-foreground" htmlFor="kdb-reset-otp">
                    OTP Code
                  </label>
                  <input
                    id="kdb-reset-otp"
                    type="text"
                    value={otp}
                    onChange={(e) => setOtp(e.target.value)}
                    placeholder="OTP code"
                    className="block w-full px-3 py-2 bg-surface border border-border rounded text-foreground font-mono text-ui leading-5 placeholder:text-muted-foreground/50 focus:ring-1 focus:ring-ring focus:border-primary focus:outline-hidden transition-colors"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-label leading-4 tracking-[0.02em] font-semibold text-muted-foreground" htmlFor="kdb-new-pw">
                    New Password
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                      <Lock className="size-4 text-muted-foreground" />
                    </div>
                    <input
                      id="kdb-new-pw"
                      type="password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="••••••••"
                      className={inputClass}
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full bg-primary hover:bg-primary-hover text-white font-semibold text-label leading-4 tracking-[0.02em] py-2.5 px-4 rounded flex items-center justify-center gap-2 transition-colors focus:outline-hidden focus-visible:ring-2 focus:ring-ring focus-visible:ring-offset-2 focus:ring-offset-[var(--koda-surface)] shadow-sm cursor-pointer disabled:opacity-50"
                >
                  {loading && <Loader2 className="size-4 animate-spin" />}
                  Reset Password
                </button>
              </form>
            ) : authModalView === 'forgot-password' ? (
              <form onSubmit={handleForgotSubmit} className="space-y-4">
                <button
                  type="button"
                  onClick={() => openAuthModal('login')}
                  className="inline-flex items-center gap-1 text-label font-semibold text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                >
                  <ArrowLeft className="size-3.5" />
                  Back to Login
                </button>
                <div className="space-y-1">
                  <label className="block text-label leading-4 tracking-[0.02em] font-semibold text-muted-foreground" htmlFor="kdb-forgot-email">
                    Email
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                      <Mail className="size-4 text-muted-foreground" />
                    </div>
                    <input
                      id="kdb-forgot-email"
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="developer@company.com"
                      className={inputClass}
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full bg-primary hover:bg-primary-hover text-white font-semibold text-label leading-4 tracking-[0.02em] py-2.5 px-4 rounded flex items-center justify-center gap-2 transition-colors focus:outline-hidden focus-visible:ring-2 focus:ring-ring focus-visible:ring-offset-2 focus:ring-offset-[var(--koda-surface)] shadow-sm cursor-pointer disabled:opacity-50"
                >
                  {loading && <Loader2 className="size-4 animate-spin" />}
                  Send Reset Code
                </button>
              </form>
            ) : (
              <>
                <form onSubmit={handleLogin} className="space-y-4">
                  {/* Email Field */}
                  <div className="space-y-1">
                    <label
                      className="block text-label leading-4 tracking-[0.02em] font-semibold text-muted-foreground"
                      htmlFor="kdb-email"
                    >
                      Email
                    </label>
                    <div className="relative">
                      <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                        <Mail className="size-4 text-muted-foreground" />
                      </div>
                      <input
                        id="kdb-email"
                        name="email"
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="developer@company.com"
                        className={inputClass}
                        autoFocus
                      />
                    </div>
                  </div>

                  {/* Password Field */}
                  <div className="relative flex flex-col gap-1">
                    <label
                      className="block text-label leading-4 tracking-[0.02em] font-semibold text-muted-foreground"
                      htmlFor="kdb-password"
                    >
                      Password
                    </label>
                    <div className="relative">
                      <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                        <Lock className="size-4 text-muted-foreground" />
                      </div>
                      <input
                        id="kdb-password"
                        name="password"
                        type={showPassword ? 'text' : 'password'}
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="••••••••"
                        className={`${inputClass} pr-9`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        className="absolute inset-y-0 right-0 pr-3 flex items-center text-muted-foreground hover:text-primary transition-colors cursor-pointer"
                      >
                        {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setInfoMsg(null);
                        setForgotStep(1);
                        setForgotDigits(['', '', '', '', '', '']);
                        setNewPassword('');
                        setConfirmPassword('');
                        openAuthModal('forgot-password');
                      }}
                      className="absolute top-0 right-0 text-label leading-4 tracking-[0.02em] font-semibold text-primary hover:text-primary-hover transition-colors cursor-pointer"
                    >
                      Forgot?
                    </button>
                  </div>

                  {/* Submit Buttons */}
                  <div className="mt-6 space-y-2">
                    <button
                      type="submit"
                      disabled={loading || oauthLoading !== null}
                      className="w-full bg-primary hover:bg-primary-hover text-white font-semibold text-label leading-4 tracking-[0.02em] py-2.5 px-4 rounded flex items-center justify-center gap-2 transition-colors focus:outline-hidden focus-visible:ring-2 focus:ring-ring focus-visible:ring-offset-2 focus:ring-offset-[var(--koda-surface)] shadow-sm cursor-pointer disabled:opacity-50"
                    >
                      {loading ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : (
                        <>
                          <span>Login</span>
                          <LogIn className="size-4" />
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        openAuthModal('register');
                      }}
                      disabled={loading || oauthLoading !== null}
                      className="w-full border border-primary/40 bg-primary/10 hover:bg-primary/20 text-primary font-semibold text-label leading-4 tracking-[0.02em] py-2.5 px-4 rounded flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50"
                    >
                      Register
                    </button>
                  </div>
                </form>

                {loginOAuthButtons}
              </>
            )}
          </div>
        </main>
      )}

      {pendingRecoveryCode && (
        <RecoveryCodeModal
          isOpen={true}
          email={email.trim()}
          recoveryCode={pendingRecoveryCode}
          onContinue={() => {
            setPendingRecoveryCode(null);
            setOtpStep('verify-account');
            setInfoMsg('Account created! Enter the OTP sent to your email to verify.');
          }}
        />
      )}
    </div>
  );
};
