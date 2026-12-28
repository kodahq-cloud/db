import React, { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { authApi, type KodaUser, type OAuthIdentity } from '../../services/authApi';
import { RecoveryCodeModal } from './RecoveryCodeModal';

interface AccountSecurityPanelProps {
  user?: KodaUser | null;
  onUserUpdated?: (user: KodaUser) => void;
}

const GoogleLogo: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
    <path
      fill="#EA4335"
      d="M12 10.2v3.9h5.4c-.2 1.3-1.6 3.9-5.4 3.9-3.2 0-5.9-2.7-5.9-6s2.7-6 5.9-6c1.8 0 3.1.8 3.8 1.5l2.6-2.5C16.8 3.5 14.6 2.6 12 2.6 6.8 2.6 2.6 6.8 2.6 12s4.2 9.4 9.4 9.4c5.4 0 9-3.8 9-9.1 0-.6-.1-1.1-.2-1.6H12z"
    />
    <path
      fill="#34A853"
      d="M3.7 7.6l3.2 2.3C7.7 7.9 9.7 6.5 12 6.5c1.8 0 3.1.8 3.8 1.5l2.6-2.5C16.8 3.5 14.6 2.6 12 2.6 8.3 2.6 5.1 4.7 3.7 7.6z"
    />
    <path
      fill="#FBBC05"
      d="M12 21.4c2.6 0 4.8-.9 6.4-2.4l-3-2.4c-.8.6-1.9 1-3.4 1-2.6 0-4.8-1.7-5.6-4.1l-3.2 2.5c1.5 3 4.6 5.4 8.8 5.4z"
    />
    <path
      fill="#4285F4"
      d="M21 12.3c0-.6-.1-1.1-.2-1.6H12v3.9h5.4c-.3 1.3-1 2.4-2 3.1l3 2.4c1.8-1.6 2.6-4.1 2.6-7.8z"
    />
  </svg>
);

const GitHubLogo: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"
    />
  </svg>
);

export const AccountSecurityPanel: React.FC<AccountSecurityPanelProps> = ({
  user,
  onUserUpdated,
}) => {
  const [identities, setIdentities] = useState<OAuthIdentity[]>([]);
  const [hasPassword, setHasPassword] = useState<boolean>(Boolean(user?.has_password));
  const [loadingLinks, setLoadingLinks] = useState(false);
  const [linkBusy, setLinkBusy] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);

  const [showSetPassword, setShowSetPassword] = useState(false);
  const [newPwd, setNewPwd] = useState('');
  const [pwdBusy, setPwdBusy] = useState(false);
  const [pwdMsg, setPwdMsg] = useState<string | null>(null);

  const [showVerifyPrompt, setShowVerifyPrompt] = useState(false);
  const [verifyPwd, setVerifyPwd] = useState('');
  const [revealedCode, setRevealedCode] = useState<string | null>(null);
  const [rotatedCode, setRotatedCode] = useState<string | null>(null);
  const [rcBusy, setRcBusy] = useState(false);
  const [rcError, setRcError] = useState<string | null>(null);

  const loadIdentities = useCallback(async () => {
    setLoadingLinks(true);
    try {
      const res = await authApi.listLinkedIdentities();
      setIdentities(res?.identities || []);
      setHasPassword(Boolean(res?.has_password));
    } catch {
      // Ignore if offline
    } finally {
      setLoadingLinks(false);
    }
  }, []);

  useEffect(() => {
    if (user && !user.is_guest) {
      loadIdentities();
    }
  }, [user?.id, user?.is_guest, loadIdentities]);

  if (!user || user.is_guest) return null;

  const googleIdentity = identities.find((i) => i.provider === 'google');
  const githubIdentity = identities.find((i) => i.provider === 'github');

  const handleLink = async (provider: 'google' | 'github') => {
    setLinkBusy(provider);
    setLinkError(null);
    try {
      await authApi.linkOAuthIdentity(provider);
      await loadIdentities();
    } catch (err: any) {
      setLinkError(err?.message || `Failed to connect ${provider}.`);
    } finally {
      setLinkBusy(null);
    }
  };

  const handleUnlink = async (provider: 'google' | 'github') => {
    setLinkBusy(provider);
    setLinkError(null);
    try {
      await authApi.unlinkOAuthIdentity(provider);
      await loadIdentities();
    } catch (err: any) {
      setLinkError(err?.message || `Failed to disconnect ${provider}.`);
    } finally {
      setLinkBusy(null);
    }
  };

  const handleSetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPwd.length < 6) {
      setLinkError('Password must be at least 6 characters.');
      return;
    }
    setPwdBusy(true);
    setLinkError(null);
    try {
      await authApi.setPassword(newPwd);
      setHasPassword(true);
      setShowSetPassword(false);
      setNewPwd('');
      setPwdMsg('Password set successfully. You can now also sign in with email & password.');
      if (onUserUpdated) {
        onUserUpdated({ ...user, has_password: true });
      }
    } catch (err: any) {
      setLinkError(err?.message || 'Failed to set password.');
    } finally {
      setPwdBusy(false);
    }
  };

  const handleViewWithPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setRcBusy(true);
    setRcError(null);
    try {
      const code = await authApi.viewRecoveryCode(verifyPwd);
      setRevealedCode(code);
      setShowVerifyPrompt(false);
      setVerifyPwd('');
    } catch (err: any) {
      setRcError(err?.message || 'Incorrect password or recovery code unavailable.');
    } finally {
      setRcBusy(false);
    }
  };

  const handleViewWithOAuth = async (provider: 'google' | 'github') => {
    setRcBusy(true);
    setRcError(null);
    try {
      const code = await authApi.viewRecoveryCodeViaOAuth(provider);
      setRevealedCode(code);
      setShowVerifyPrompt(false);
    } catch (err: any) {
      setRcError(err?.message || 'OAuth verification failed.');
    } finally {
      setRcBusy(false);
    }
  };

  const handleRotateCode = async () => {
    setRcBusy(true);
    setRcError(null);
    try {
      const code = await authApi.rotateRecoveryCode();
      setRotatedCode(code);
      setRevealedCode(null);
    } catch (err: any) {
      setRcError(err?.message || 'Failed to rotate recovery code.');
    } finally {
      setRcBusy(false);
    }
  };

  return (
    <>
      {/* Connected Login Methods */}
      <div className="p-4 rounded-xl bg-[var(--koda-surface)] border border-[var(--koda-border-strong)] space-y-3.5">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-xs font-semibold text-[var(--koda-text)] uppercase tracking-wider">
              Connected Login Methods
            </h3>
            <p className="text-[11px] text-[var(--koda-text-muted)] mt-0.5">
              Sign in to this account using any connected method.
            </p>
          </div>
          {loadingLinks && <Loader2 className="h-4 w-4 text-[var(--koda-text-muted)] animate-spin" />}
        </div>

        {linkError && (
          <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/25 text-rose-300 text-xs">
            {linkError}
          </div>
        )}
        {pwdMsg && (
          <div className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 text-xs">
            {pwdMsg}
          </div>
        )}

        <div className="space-y-2.5">
          {/* Email & Password */}
          <div className="flex items-center justify-between p-3 rounded-lg bg-[var(--koda-bg)] border border-[var(--koda-border-strong)]">
            <div>
              <div className="text-xs font-semibold text-[var(--koda-text)]">Email &amp; Password</div>
              <div className="text-[11px] text-[var(--koda-text-muted)]">
                {hasPassword ? 'Password login is active' : 'No password set (OAuth-only)'}
              </div>
            </div>
            {!hasPassword ? (
              <button
                type="button"
                onClick={() => setShowSetPassword(!showSetPassword)}
                className="px-3 py-1.5 rounded-lg bg-[var(--koda-accent)]/15 text-[var(--koda-accent-hover)] border border-[var(--koda-accent)]/30 text-xs font-medium hover:bg-[var(--koda-accent)]/25 cursor-pointer"
              >
                Set Password
              </button>
            ) : (
              <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/25 text-[10px] font-semibold">
                Connected
              </span>
            )}
          </div>

          {showSetPassword && !hasPassword && (
            <form
              onSubmit={handleSetPassword}
              className="p-3 rounded-lg bg-[var(--koda-bg)] border border-[var(--koda-border-strong)] flex gap-2"
            >
              <input
                type="password"
                value={newPwd}
                onChange={(e) => setNewPwd(e.target.value)}
                placeholder="New password (min 6 chars)"
                className="flex-1 px-3 py-1.5 rounded-lg bg-[#1b1d24] border border-[var(--koda-border-strong)] text-xs text-[var(--koda-text)] outline-none focus:border-[var(--koda-accent)]"
              />
              <button
                type="submit"
                disabled={pwdBusy}
                className="px-3 py-1.5 rounded-lg bg-[var(--koda-accent)] hover:bg-[var(--koda-accent-hover)] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {pwdBusy ? 'Saving...' : 'Save'}
              </button>
            </form>
          )}

          {/* Google */}
          <div className="flex items-center justify-between p-3 rounded-lg bg-[var(--koda-bg)] border border-[var(--koda-border-strong)]">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-[var(--koda-surface)] flex items-center justify-center border border-[var(--koda-border-strong)] shrink-0">
                <GoogleLogo className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[var(--koda-text)]">Google</div>
                <div className="text-[11px] text-[var(--koda-text-muted)] truncate">
                  {googleIdentity ? googleIdentity.provider_email || 'Connected' : 'Not connected'}
                </div>
              </div>
            </div>
            {googleIdentity ? (
              <button
                type="button"
                disabled={linkBusy !== null}
                onClick={() => handleUnlink('google')}
                className="px-3 py-1.5 rounded-lg border border-[var(--koda-border-strong)] text-xs text-[var(--koda-text)] hover:text-rose-300 hover:border-rose-500/40 cursor-pointer shrink-0 disabled:opacity-50"
              >
                {linkBusy === 'google' ? '...' : 'Disconnect'}
              </button>
            ) : (
              <button
                type="button"
                disabled={linkBusy !== null}
                onClick={() => handleLink('google')}
                className="px-3 py-1.5 rounded-lg bg-[var(--koda-accent)] hover:bg-[var(--koda-accent-hover)] text-white text-xs font-semibold cursor-pointer shrink-0 disabled:opacity-50"
              >
                {linkBusy === 'google' ? 'Connecting...' : 'Connect Google'}
              </button>
            )}
          </div>

          {/* GitHub */}
          <div className="flex items-center justify-between p-3 rounded-lg bg-[var(--koda-bg)] border border-[var(--koda-border-strong)]">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-[var(--koda-surface)] flex items-center justify-center border border-[var(--koda-border-strong)] shrink-0 text-[var(--koda-text)]">
                <GitHubLogo className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[var(--koda-text)]">GitHub</div>
                <div className="text-[11px] text-[var(--koda-text-muted)] truncate">
                  {githubIdentity
                    ? githubIdentity.provider_username || githubIdentity.provider_email || 'Connected'
                    : 'Not connected'}
                </div>
              </div>
            </div>
            {githubIdentity ? (
              <button
                type="button"
                disabled={linkBusy !== null}
                onClick={() => handleUnlink('github')}
                className="px-3 py-1.5 rounded-lg border border-[var(--koda-border-strong)] text-xs text-[var(--koda-text)] hover:text-rose-300 hover:border-rose-500/40 cursor-pointer shrink-0 disabled:opacity-50"
              >
                {linkBusy === 'github' ? '...' : 'Disconnect'}
              </button>
            ) : (
              <button
                type="button"
                disabled={linkBusy !== null}
                onClick={() => handleLink('github')}
                className="px-3 py-1.5 rounded-lg bg-[var(--koda-accent)] hover:bg-[var(--koda-accent-hover)] text-white text-xs font-semibold cursor-pointer shrink-0 disabled:opacity-50"
              >
                {linkBusy === 'github' ? 'Connecting...' : 'Connect GitHub'}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Recovery Code Management */}
      <div className="p-4 rounded-xl bg-[var(--koda-surface)] border border-[var(--koda-border-strong)] space-y-3.5">
        <div>
          <h3 className="text-xs font-semibold text-[var(--koda-text)] uppercase tracking-wider">
            Recovery Code (E2EE Key)
          </h3>
          <p className="text-[11px] text-[var(--koda-text-muted)] mt-0.5">
            Required to unlock encrypted workspaces on new devices. Identity verification is required before viewing.
          </p>
        </div>

        {rcError && (
          <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/25 text-rose-300 text-xs">
            {rcError}
          </div>
        )}

        {revealedCode && (
          <div className="p-3 rounded-lg bg-[var(--koda-bg)] border border-[var(--koda-accent)]/40 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-[var(--koda-accent-hover)]">Your Recovery Code</span>
              <button
                type="button"
                onClick={() => setRevealedCode(null)}
                className="text-[11px] text-[var(--koda-text-muted)] hover:text-[var(--koda-text)] cursor-pointer"
              >
                Hide
              </button>
            </div>
            <div className="font-mono text-xs text-[var(--koda-text)] select-all break-all">{revealedCode}</div>
          </div>
        )}

        {showVerifyPrompt && (
          <div className="p-3.5 rounded-lg bg-[var(--koda-bg)] border border-[var(--koda-border-strong)] space-y-2.5">
            {hasPassword ? (
              <form onSubmit={handleViewWithPassword} className="space-y-2">
                <label className="block text-[11px] font-medium text-[var(--koda-text)]">
                  Enter your account password to reveal Recovery Code
                </label>
                <div className="flex gap-2">
                  <input
                    type="password"
                    required
                    value={verifyPwd}
                    onChange={(e) => setVerifyPwd(e.target.value)}
                    placeholder="Account password"
                    className="flex-1 px-3 py-1.5 rounded-lg bg-[#1b1d24] border border-[var(--koda-border-strong)] text-xs text-[var(--koda-text)] outline-none focus:border-[var(--koda-accent)]"
                  />
                  <button
                    type="submit"
                    disabled={rcBusy}
                    className="px-3 py-1.5 rounded-lg bg-[var(--koda-accent)] hover:bg-[var(--koda-accent-hover)] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {rcBusy ? 'Verifying...' : 'Verify'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowVerifyPrompt(false)}
                    className="px-2.5 py-1.5 rounded-lg border border-[var(--koda-border-strong)] text-xs text-[var(--koda-text)] cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            ) : (
              <div className="space-y-2">
                <p className="text-[11px] text-[var(--koda-text)]">
                  Verify your identity via a connected OAuth provider to reveal your Recovery Code:
                </p>
                <div className="flex flex-wrap gap-2">
                  {googleIdentity && (
                    <button
                      type="button"
                      disabled={rcBusy}
                      onClick={() => handleViewWithOAuth('google')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--koda-accent)] hover:bg-[var(--koda-accent-hover)] text-white text-xs font-semibold cursor-pointer"
                    >
                      <GoogleLogo className="w-3.5 h-3.5" />
                      <span>Verify with Google</span>
                    </button>
                  )}
                  {githubIdentity && (
                    <button
                      type="button"
                      disabled={rcBusy}
                      onClick={() => handleViewWithOAuth('github')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--koda-accent)] hover:bg-[var(--koda-accent-hover)] text-white text-xs font-semibold cursor-pointer"
                    >
                      <GitHubLogo className="w-3.5 h-3.5" />
                      <span>Verify with GitHub</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowVerifyPrompt(false)}
                    className="px-2.5 py-1.5 rounded-lg border border-[var(--koda-border-strong)] text-xs text-[var(--koda-text)] cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            disabled={rcBusy}
            onClick={() => {
              setRcError(null);
              setShowVerifyPrompt(true);
            }}
            className="px-3.5 py-1.5 rounded-lg bg-[var(--koda-bg)] border border-[var(--koda-border-strong)] hover:border-[var(--koda-accent)]/50 text-xs font-medium text-[var(--koda-text)] cursor-pointer disabled:opacity-50"
          >
            View Recovery Code
          </button>
          <button
            type="button"
            disabled={rcBusy}
            onClick={handleRotateCode}
            className="px-3.5 py-1.5 rounded-lg bg-[var(--koda-accent)]/15 border border-[var(--koda-accent)]/30 hover:bg-[var(--koda-accent)]/25 text-xs font-medium text-[var(--koda-accent-hover)] cursor-pointer disabled:opacity-50"
          >
            {rcBusy ? 'Generating...' : 'Rotate Recovery Code'}
          </button>
        </div>
      </div>

      {rotatedCode && (
        <RecoveryCodeModal
          isOpen={true}
          email={user.email}
          recoveryCode={rotatedCode}
          onContinue={() => setRotatedCode(null)}
        />
      )}
    </>
  );
};
