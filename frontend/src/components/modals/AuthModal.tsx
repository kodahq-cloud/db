import React, { useState, useEffect } from 'react';
import { Eye, EyeOff, Lock, Mail, X, ArrowLeft, Loader2, LogIn, AlertCircle, Minus, Square, Copy, Maximize2 } from 'lucide-react';
import { Window, System } from '@wailsio/runtime';
import { authApi } from '../../services/authApi';
import { useAuthStore } from '../../stores/useAuthStore';
import { KodaDBLogo } from '../common/KodaDBLogo';

interface AuthModalProps {
  /** When true, renders as full-screen startup gate (no close button unless guest). */
  fullScreen?: boolean;
}

const GoogleLogo: React.FC<{ className?: string }> = ({ className = 'w-5 h-5 shrink-0' }) => (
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

const GitHubLogo: React.FC<{ className?: string }> = ({ className = 'w-5 h-5 shrink-0' }) => (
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
        await handleAuthSuccess(resp.user, resp.recovery_code);
      }
    } catch (err) {
      setError(extractErr(err, `Failed to sign in with ${provider}.`));
    } finally {
      setOauthLoading(null);
    }
  };

  const wrapperClass = fullScreen
    ? 'fixed inset-0 z-50 flex items-center justify-center bg-[var(--koda-surface-alt)] text-[var(--koda-text)] p-4'
    : 'fixed inset-0 z-60 flex items-center justify-center bg-black/75 backdrop-blur-xs text-[var(--koda-text)] p-4';

  const subtitleText =
    otpStep === 'verify-account'
      ? `Verify OTP sent to ${email}`
      : otpStep === 'reset-password'
      ? 'Set a new password for your account'
      : authModalView === 'forgot-password'
      ? 'Reset your account password'
      : 'Unified Database Management, Query & Studio Suite';

  const inputClass =
    'block w-full pl-9 pr-3 py-2 bg-[var(--koda-surface)] border border-[var(--koda-border)] rounded text-[var(--koda-text)] font-mono text-[13px] leading-5 placeholder:text-[var(--koda-text-muted)]/50 focus:ring-1 focus:ring-[var(--koda-accent)] focus:border-[var(--koda-accent)] focus:outline-none transition-colors';

  const regInputClass =
    'bg-[var(--koda-surface)] border border-[var(--koda-border)] rounded px-3 py-2 text-[13px] leading-5 text-[var(--koda-text)] focus:outline-none focus:border-[var(--koda-accent)] transition-colors placeholder:text-[var(--koda-text-muted)]/50';

  const isRegisterView = otpStep === 'none' && authModalView === 'register';

  const loginOAuthButtons = (
    <>
      <div className="relative my-4 flex items-center justify-center">
        <div className="border-t border-[var(--koda-border)]/60 w-full" />
        <span className="bg-[var(--koda-surface)] px-2 text-[11px] text-[var(--koda-text-muted)] uppercase tracking-wider font-medium">
          or
        </span>
        <div className="border-t border-[var(--koda-border)]/60 w-full" />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => handleOAuth('google')}
          disabled={oauthLoading !== null || loading}
          className="w-full bg-[var(--koda-surface)] hover:bg-[var(--koda-hover)] border border-[var(--koda-border)] hover:border-[var(--koda-accent)]/50 text-[var(--koda-text)] text-sm font-semibold py-3 px-4 rounded-xl flex items-center justify-center gap-2.5 transition-colors cursor-pointer disabled:opacity-50"
        >
          {oauthLoading === 'google' ? (
            <Loader2 className="h-4.5 w-4.5 animate-spin" />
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
          className="w-full bg-[var(--koda-surface)] hover:bg-[var(--koda-hover)] border border-[var(--koda-border)] hover:border-[var(--koda-accent)]/50 text-[var(--koda-text)] text-sm font-semibold py-3 px-4 rounded-xl flex items-center justify-center gap-2.5 transition-colors cursor-pointer disabled:opacity-50"
        >
          {oauthLoading === 'github' ? (
            <Loader2 className="h-4.5 w-4.5 animate-spin" />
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
          <header
            style={dragStyle}
            onDoubleClick={(e) => {
              if (e.target === e.currentTarget) handleToggleMaximize();
            }}
            className={`fixed top-0 left-0 right-0 z-20 flex h-10 items-center justify-between border-b border-[var(--koda-border)]/60 bg-[var(--koda-bg)]/85 backdrop-blur-sm select-none ${
              controlsOnLeft ? 'px-3' : 'pl-3 pr-0'
            }`}
          >
            <div className="flex items-center gap-3 shrink-0" style={noDragStyle}>
              {controlsOnLeft && (
                <>
                  <div className="group/traffic flex items-center gap-2 pr-0.5">
                    <button
                      type="button"
                      onClick={handleCloseWindow}
                      className="flex h-3 w-3 items-center justify-center rounded-full bg-[#ff5f57] hover:bg-[#ff5f57]/90 text-black/80 transition-opacity cursor-pointer"
                      title="Close"
                      aria-label="Close window"
                    >
                      <X className="h-2 w-2 stroke-[3] opacity-0 group-hover/traffic:opacity-100 transition-opacity" />
                    </button>
                    <button
                      type="button"
                      onClick={handleMinimize}
                      className="flex h-3 w-3 items-center justify-center rounded-full bg-[#febc2e] hover:bg-[#febc2e]/90 text-black/80 transition-opacity cursor-pointer"
                      title="Minimize"
                      aria-label="Minimize window"
                    >
                      <Minus className="h-2 w-2 stroke-[3] opacity-0 group-hover/traffic:opacity-100 transition-opacity" />
                    </button>
                    <button
                      type="button"
                      onClick={handleToggleMaximize}
                      className="flex h-3 w-3 items-center justify-center rounded-full bg-[#28c840] hover:bg-[#28c840]/90 text-black/80 transition-opacity cursor-pointer"
                      title={isMaximised ? 'Restore' : 'Zoom / Maximize'}
                      aria-label={isMaximised ? 'Restore window' : 'Maximize window'}
                    >
                      <Maximize2 className="h-1.5 w-1.5 stroke-[3] opacity-0 group-hover/traffic:opacity-100 transition-opacity" />
                    </button>
                  </div>
                  <div className="h-4 w-px bg-[var(--koda-elevated)]" />
                </>
              )}
              <KodaDBLogo variant="full" size={22} />
            </div>

            {!controlsOnLeft && (
              <div className="flex items-center h-full border-l border-[var(--koda-border)]" style={noDragStyle}>
                <button
                  type="button"
                  onClick={handleMinimize}
                  className="flex h-full w-11 items-center justify-center text-[var(--koda-text-muted)] hover:bg-white/[0.07] hover:text-[var(--koda-text)] transition-colors cursor-pointer"
                  title="Minimize"
                  aria-label="Minimize window"
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={handleToggleMaximize}
                  className="flex h-full w-11 items-center justify-center text-[var(--koda-text-muted)] hover:bg-white/[0.07] hover:text-[var(--koda-text)] transition-colors cursor-pointer"
                  title={isMaximised ? 'Restore' : 'Maximize'}
                  aria-label={isMaximised ? 'Restore window' : 'Maximize window'}
                >
                  {isMaximised ? (
                    <Copy className="h-3 w-3 rotate-90" />
                  ) : (
                    <Square className="h-3 w-3" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleCloseWindow}
                  className="flex h-full w-11 items-center justify-center text-[var(--koda-text-muted)] hover:bg-rose-600 hover:text-white transition-colors cursor-pointer"
                  title="Close"
                  aria-label="Close window"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}
          </header>
        </>
      )}

      {isRegisterView ? (
        /* Register card (exact layout match to koda-api Register.tsx, Koda DB emerald primary color) */
        <div className="relative z-10 w-full max-w-md bg-[var(--koda-surface)] border border-[var(--koda-border)] rounded-xl p-8 shadow-2xl shadow-black/50 flex flex-col gap-2 text-[var(--koda-text)]">
          {!fullScreen && (
            <button
              type="button"
              onClick={closeAuthModal}
              className="absolute right-4 top-4 rounded-lg p-1.5 text-[var(--koda-text-muted)] hover:bg-white/10 hover:text-[var(--koda-text)] cursor-pointer"
              title="Close"
            >
              <X className="h-4 w-4" />
            </button>
          )}

          <div className="flex flex-col items-center mb-6">
            <div className="w-16 h-16 mb-2 flex items-center justify-center rounded-2xl shadow-lg shadow-[var(--koda-accent)]/20">
              <KodaDBLogo variant="badge" size={64} />
            </div>
            <div className="text-[18px] leading-6 text-[var(--koda-text)] mb-1 font-semibold">
              Koda <span className="text-[var(--koda-accent)] font-bold">DB</span>
            </div>
            <p className="text-[12px] leading-4.5 text-[var(--koda-text-muted)]">Create your developer account</p>
          </div>

          {error && (
            <div className="p-3 bg-[var(--koda-danger)]/30 border border-[var(--koda-danger)]/30 rounded text-[var(--koda-danger)] text-[12px] leading-4.5 flex items-center gap-2">
              <AlertCircle className="h-4.5 w-4.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {infoMsg && (
            <div className="p-3 bg-[var(--koda-accent)]/10 border border-[var(--koda-accent)]/30 rounded text-[var(--koda-accent-hover)] text-[12px] leading-4.5">
              {infoMsg}
            </div>
          )}

          <form onSubmit={handleRegister} className="flex flex-col gap-4">
            {/* Full Name */}
            <div className="flex flex-col gap-1">
              <label className="text-[11px] leading-4 tracking-[0.02em] font-semibold text-[var(--koda-text)]" htmlFor="kdb-reg-name">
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
              <label className="text-[11px] leading-4 tracking-[0.02em] font-semibold text-[var(--koda-text)]" htmlFor="kdb-reg-email">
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
              <label className="text-[11px] leading-4 tracking-[0.02em] font-semibold text-[var(--koda-text)]" htmlFor="kdb-reg-pw">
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
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--koda-text-muted)] hover:text-[var(--koda-accent)] transition-colors focus:outline-none flex items-center justify-center p-1 cursor-pointer"
                >
                  {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading || oauthLoading !== null}
              className="w-full bg-[var(--koda-accent)] hover:bg-[var(--koda-accent-hover)] text-white text-[13px] leading-5 py-2.5 rounded transition-colors mt-2 flex items-center justify-center gap-2 shadow-sm font-semibold cursor-pointer disabled:opacity-50"
            >
              {loading ? <Loader2 className="h-4.5 w-4.5 animate-spin" /> : <span>Register</span>}
            </button>
          </form>

          <div className="relative my-3 flex items-center justify-center">
            <div className="border-t border-[var(--koda-border)]/60 w-full" />
            <span className="bg-[var(--koda-surface)] px-2 text-[11px] text-[var(--koda-text-muted)] uppercase tracking-wider font-medium">
              or
            </span>
            <div className="border-t border-[var(--koda-border)]/60 w-full" />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={loading || oauthLoading !== null}
              onClick={() => handleOAuth('google')}
              className="w-full bg-[var(--koda-surface)] hover:bg-[var(--koda-hover)] border border-[var(--koda-border)] hover:border-[var(--koda-accent)]/50 text-[var(--koda-text)] text-xs py-2 px-3 rounded flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
            >
              {oauthLoading === 'google' ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <>
                  <GoogleLogo className="w-4 h-4 shrink-0" />
                  <span className="font-semibold">Google</span>
                </>
              )}
            </button>
            <button
              type="button"
              disabled={loading || oauthLoading !== null}
              onClick={() => handleOAuth('github')}
              className="w-full bg-[var(--koda-surface)] hover:bg-[var(--koda-hover)] border border-[var(--koda-border)] hover:border-[var(--koda-accent)]/50 text-[var(--koda-text)] text-xs py-2 px-3 rounded flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
            >
              {oauthLoading === 'github' ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <>
                  <GitHubLogo className="w-4 h-4 shrink-0" />
                  <span className="font-semibold">GitHub</span>
                </>
              )}
            </button>
          </div>

          <div className="mt-6 text-center text-[12px] leading-4.5">
            <span className="text-[var(--koda-text-muted)]">Already have an account?</span>
            <button
              type="button"
              onClick={() => {
                setError(null);
                openAuthModal('login');
              }}
              className="text-[var(--koda-accent)] hover:underline ml-1 font-medium cursor-pointer"
            >
              Login
            </button>
          </div>
        </div>
      ) : (
        <main className="relative z-10 w-full max-w-100 px-3">
          {/* Brand Header outside card (exact match to koda-api Login.tsx, Koda DB emerald primary color) */}
          <div className="flex flex-col items-center text-center mb-8">
            <div className="w-20 h-20 mb-3 flex items-center justify-center rounded-2xl shadow-xl shadow-[var(--koda-accent)]/20">
              <KodaDBLogo variant="badge" size={80} />
            </div>
            <h1 className="text-[18px] leading-6 text-[var(--koda-text)] font-semibold">
              Koda <span className="text-[var(--koda-accent)] font-bold">DB</span>
            </h1>
            <p className="text-[12px] leading-4.5 text-[var(--koda-text-muted)] mt-1">{subtitleText}</p>
          </div>

          {/* Auth Card */}
          <div className="relative bg-[var(--koda-surface)] border border-[var(--koda-border)] rounded-xl p-6 shadow-2xl shadow-black/50 text-[var(--koda-text)]">
            {!fullScreen && (
              <button
                type="button"
                onClick={closeAuthModal}
                className="absolute right-4 top-4 rounded-lg p-1.5 text-[var(--koda-text-muted)] hover:bg-white/10 hover:text-[var(--koda-text)] cursor-pointer"
                title="Close"
              >
                <X className="h-4 w-4" />
              </button>
            )}

            {error && (
              <div className="mb-4 p-3 bg-[var(--koda-danger)]/30 border border-[var(--koda-danger)]/30 rounded text-[var(--koda-danger)] text-[12px] leading-4.5 flex items-center gap-2">
                <AlertCircle className="h-4.5 w-4.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {infoMsg && (
              <div className="mb-4 p-3 bg-[var(--koda-accent)]/10 border border-[var(--koda-accent)]/30 rounded text-[var(--koda-accent-hover)] text-[12px] leading-4.5">
                {infoMsg}
              </div>
            )}

            {otpStep === 'verify-account' ? (
              <form onSubmit={handleVerifyOTP} className="space-y-4">
                <div className="space-y-1">
                  <label className="block text-[11px] leading-4 tracking-[0.02em] font-semibold text-[var(--koda-text-muted)]" htmlFor="kdb-otp">
                    OTP Code
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                      <Lock className="h-4 w-4 text-[var(--koda-text-muted)]" />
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
                <div className="flex items-center justify-between text-[11px] font-semibold">
                  <button
                    type="button"
                    onClick={() => authApi.resendOTP(email.trim()).then(() => setInfoMsg('OTP resent.'))}
                    className="text-[var(--koda-accent)] hover:text-[var(--koda-accent-hover)] transition-colors cursor-pointer"
                  >
                    Resend OTP
                  </button>
                  <button
                    type="button"
                    onClick={() => setOtpStep('none')}
                    className="text-[var(--koda-text-muted)] hover:text-[var(--koda-text)] transition-colors cursor-pointer"
                  >
                    Back
                  </button>
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full bg-[var(--koda-accent)] hover:bg-[var(--koda-accent-hover)] text-white font-semibold text-[11px] leading-4 tracking-[0.02em] py-2.5 px-4 rounded flex items-center justify-center gap-2 transition-colors focus:outline-none focus:ring-2 focus:ring-[var(--koda-accent)] focus:ring-offset-2 focus:ring-offset-[var(--koda-surface)] shadow-sm cursor-pointer disabled:opacity-50"
                >
                  {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                  Verify &amp; Login
                </button>
              </form>
            ) : otpStep === 'reset-password' ? (
              <form onSubmit={handleResetPassword} className="space-y-4">
                <div className="space-y-1">
                  <label className="block text-[11px] leading-4 tracking-[0.02em] font-semibold text-[var(--koda-text-muted)]" htmlFor="kdb-reset-otp">
                    OTP Code
                  </label>
                  <input
                    id="kdb-reset-otp"
                    type="text"
                    value={otp}
                    onChange={(e) => setOtp(e.target.value)}
                    placeholder="OTP code"
                    className="block w-full px-3 py-2 bg-[var(--koda-surface)] border border-[var(--koda-border)] rounded text-[var(--koda-text)] font-mono text-[13px] leading-5 placeholder:text-[var(--koda-text-muted)]/50 focus:ring-1 focus:ring-[var(--koda-accent)] focus:border-[var(--koda-accent)] focus:outline-none transition-colors"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] leading-4 tracking-[0.02em] font-semibold text-[var(--koda-text-muted)]" htmlFor="kdb-new-pw">
                    New Password
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                      <Lock className="h-4 w-4 text-[var(--koda-text-muted)]" />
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
                  className="w-full bg-[var(--koda-accent)] hover:bg-[var(--koda-accent-hover)] text-white font-semibold text-[11px] leading-4 tracking-[0.02em] py-2.5 px-4 rounded flex items-center justify-center gap-2 transition-colors focus:outline-none focus:ring-2 focus:ring-[var(--koda-accent)] focus:ring-offset-2 focus:ring-offset-[var(--koda-surface)] shadow-sm cursor-pointer disabled:opacity-50"
                >
                  {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                  Reset Password
                </button>
              </form>
            ) : authModalView === 'forgot-password' ? (
              <form onSubmit={handleForgotSubmit} className="space-y-4">
                <button
                  type="button"
                  onClick={() => openAuthModal('login')}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--koda-text-muted)] hover:text-[var(--koda-text)] transition-colors cursor-pointer"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Back to Login
                </button>
                <div className="space-y-1">
                  <label className="block text-[11px] leading-4 tracking-[0.02em] font-semibold text-[var(--koda-text-muted)]" htmlFor="kdb-forgot-email">
                    Email
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                      <Mail className="h-4 w-4 text-[var(--koda-text-muted)]" />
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
                  className="w-full bg-[var(--koda-accent)] hover:bg-[var(--koda-accent-hover)] text-white font-semibold text-[11px] leading-4 tracking-[0.02em] py-2.5 px-4 rounded flex items-center justify-center gap-2 transition-colors focus:outline-none focus:ring-2 focus:ring-[var(--koda-accent)] focus:ring-offset-2 focus:ring-offset-[var(--koda-surface)] shadow-sm cursor-pointer disabled:opacity-50"
                >
                  {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                  Send Reset Code
                </button>
              </form>
            ) : (
              <>
                <form onSubmit={handleLogin} className="space-y-4">
                  {/* Email Field */}
                  <div className="space-y-1">
                    <label
                      className="block text-[11px] leading-4 tracking-[0.02em] font-semibold text-[var(--koda-text-muted)]"
                      htmlFor="kdb-email"
                    >
                      Email
                    </label>
                    <div className="relative">
                      <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                        <Mail className="h-4 w-4 text-[var(--koda-text-muted)]" />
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
                      className="block text-[11px] leading-4 tracking-[0.02em] font-semibold text-[var(--koda-text-muted)]"
                      htmlFor="kdb-password"
                    >
                      Password
                    </label>
                    <div className="relative">
                      <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                        <Lock className="h-4 w-4 text-[var(--koda-text-muted)]" />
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
                        className="absolute inset-y-0 right-0 pr-3 flex items-center text-[var(--koda-text-muted)] hover:text-[var(--koda-accent)] transition-colors cursor-pointer"
                      >
                        {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        openAuthModal('forgot-password');
                      }}
                      className="absolute top-0 right-0 text-[11px] leading-4 tracking-[0.02em] font-semibold text-[var(--koda-accent)] hover:text-[var(--koda-accent-hover)] transition-colors cursor-pointer"
                    >
                      Forgot?
                    </button>
                  </div>

                  {/* Submit Buttons */}
                  <div className="mt-6 space-y-2">
                    <button
                      type="submit"
                      disabled={loading || oauthLoading !== null}
                      className="w-full bg-[var(--koda-accent)] hover:bg-[var(--koda-accent-hover)] text-white font-semibold text-[11px] leading-4 tracking-[0.02em] py-2.5 px-4 rounded flex items-center justify-center gap-2 transition-colors focus:outline-none focus:ring-2 focus:ring-[var(--koda-accent)] focus:ring-offset-2 focus:ring-offset-[var(--koda-surface)] shadow-sm cursor-pointer disabled:opacity-50"
                    >
                      {loading ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <>
                          <span>Login</span>
                          <LogIn className="h-4 w-4" />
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
                      className="w-full border border-[var(--koda-accent)]/40 bg-[var(--koda-accent)]/10 hover:bg-[var(--koda-accent)]/20 text-[var(--koda-accent)] font-semibold text-[11px] leading-4 tracking-[0.02em] py-2.5 px-4 rounded flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50"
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
    </div>
  );
};
