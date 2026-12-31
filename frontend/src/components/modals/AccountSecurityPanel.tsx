import React, { useCallback, useEffect, useState } from 'react';
import { Dialogs } from '@wailsio/runtime';
import { LuLoaderCircle as Loader2, LuCopy as Copy, LuCheck as Check, LuDownload as Download, LuCircleCheck as CheckCircle2 } from 'react-icons/lu';
import { authApi, type KodaUser, type OAuthIdentity } from '../../services/authApi';
import { SchemaService } from '../../../bindings/github.com/kodahq-cloud/db/internal/services';
import { RecoveryCodeModal } from './RecoveryCodeModal';

interface AccountSecurityPanelProps {
  user?: KodaUser | null;
  onUserUpdated?: (user: KodaUser) => void;
}

const GoogleLogo: React.FC<{ className?: string }> = ({ className = 'size-4' }) => (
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

const GitHubLogo: React.FC<{ className?: string }> = ({ className = 'size-4' }) => (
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
  const [rcCopied, setRcCopied] = useState(false);
  const [rcDownloading, setRcDownloading] = useState(false);
  const [rcDownloaded, setRcDownloaded] = useState(false);

  const handleCopyRevealedCode = () => {
    if (!revealedCode) return;
    navigator.clipboard.writeText(revealedCode).catch(() => {});
    setRcCopied(true);
    setTimeout(() => setRcCopied(false), 2000);
  };

  const handleDownloadRevealedCode = async () => {
    if (!revealedCode || rcDownloading) return;
    setRcError(null);
    setRcDownloading(true);
    const content = `Koda DB Recovery Code\nAccount: ${user?.email || ''}\nRecovery Code: ${revealedCode}\n\nKeep this code in a safe place. It is required to unlock your encrypted workspaces on a new device.\n`;
    try {
      const chosen = await Dialogs.SaveFile({
        Title: 'Save Recovery Code',
        Filename: 'koda_recovery_code.txt',
        CanCreateDirectories: true,
        Filters: [
          { DisplayName: 'Text Files (*.txt)', Pattern: '*.txt' },
          { DisplayName: 'All Files (*.*)', Pattern: '*.*' },
        ],
      });
      if (chosen && typeof chosen === 'string' && chosen.trim()) {
        await SchemaService.SaveDDLFile(chosen.trim(), content);
        setRcDownloaded(true);
        setTimeout(() => setRcDownloaded(false), 2000);
      }
    } catch {
      try {
        const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'koda_recovery_code.txt';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
        setRcDownloaded(true);
        setTimeout(() => setRcDownloaded(false), 2000);
      } catch (err: any) {
        setRcError(err?.message || 'Failed to save recovery code file');
      }
    } finally {
      setRcDownloading(false);
    }
  };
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
      <div className="p-4 rounded-xl bg-surface border border-border-strong space-y-3.5">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-xs font-semibold text-foreground uppercase tracking-wider">
              Connected Login Methods
            </h3>
            <p className="text-label text-muted-foreground mt-0.5">
              Sign in to this account using any connected method.
            </p>
          </div>
          {loadingLinks && <Loader2 className="size-4 text-muted-foreground animate-spin" />}
        </div>

        {linkError && (
          <div className="p-2.5 rounded-lg bg-destructive/10 border border-accent-rose/25 text-destructive text-xs">
            {linkError}
          </div>
        )}
        {pwdMsg && (
          <div className="p-2.5 rounded-lg bg-success/10 border border-accent-emerald/25 text-success text-xs">
            {pwdMsg}
          </div>
        )}

        <div className="space-y-2.5">
          {/* Email & Password */}
          <div className="flex items-center justify-between p-3 rounded-lg bg-background border border-border-strong">
            <div>
              <div className="text-xs font-semibold text-foreground">Email &amp; Password</div>
              <div className="text-label text-muted-foreground">
                {hasPassword ? 'Password login is active' : 'No password set (OAuth-only)'}
              </div>
            </div>
            {!hasPassword ? (
              <button
                type="button"
                onClick={() => setShowSetPassword(!showSetPassword)}
                className="px-3 py-1.5 rounded-lg bg-primary/15 text-primary-hover border border-primary/30 text-xs font-medium hover:bg-primary/25 cursor-pointer"
              >
                Set Password
              </button>
            ) : (
              <span className="px-2.5 py-0.5 rounded-full bg-success/15 text-success border border-accent-emerald/25 text-2xs font-semibold">
                Connected
              </span>
            )}
          </div>

          {showSetPassword && !hasPassword && (
            <form
              onSubmit={handleSetPassword}
              className="p-3 rounded-lg bg-background border border-border-strong flex gap-2"
            >
              <input
                type="password"
                value={newPwd}
                onChange={(e) => setNewPwd(e.target.value)}
                placeholder="New password (min 6 chars)"
                className="flex-1 px-3 py-1.5 rounded-lg bg-elevated border border-border-strong text-xs text-foreground outline-hidden focus:border-primary"
              />
              <button
                type="submit"
                disabled={pwdBusy}
                className="px-3 py-1.5 rounded-lg bg-primary hover:bg-primary-hover text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {pwdBusy ? 'Saving...' : 'Save'}
              </button>
            </form>
          )}

          {/* Google */}
          <div className="flex items-center justify-between p-3 rounded-lg bg-background border border-border-strong">
            <div className="flex items-center gap-3 min-w-0">
              <div className="size-8 rounded-lg bg-surface flex items-center justify-center border border-border-strong shrink-0">
                <GoogleLogo className="size-4" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-foreground">Google</div>
                <div className="text-label text-muted-foreground truncate">
                  {googleIdentity ? googleIdentity.provider_email || 'Connected' : 'Not connected'}
                </div>
              </div>
            </div>
            {googleIdentity ? (
              <button
                type="button"
                disabled={linkBusy !== null}
                onClick={() => handleUnlink('google')}
                className="px-3 py-1.5 rounded-lg border border-border-strong text-xs text-foreground hover:text-destructive hover:border-destructive/40 cursor-pointer shrink-0 disabled:opacity-50"
              >
                {linkBusy === 'google' ? '...' : 'Disconnect'}
              </button>
            ) : (
              <button
                type="button"
                disabled={linkBusy !== null}
                onClick={() => handleLink('google')}
                className="px-3 py-1.5 rounded-lg bg-primary hover:bg-primary-hover text-white text-xs font-semibold cursor-pointer shrink-0 disabled:opacity-50"
              >
                {linkBusy === 'google' ? 'Connecting...' : 'Connect Google'}
              </button>
            )}
          </div>

          {/* GitHub */}
          <div className="flex items-center justify-between p-3 rounded-lg bg-background border border-border-strong">
            <div className="flex items-center gap-3 min-w-0">
              <div className="size-8 rounded-lg bg-surface flex items-center justify-center border border-border-strong shrink-0 text-foreground">
                <GitHubLogo className="size-4" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-foreground">GitHub</div>
                <div className="text-label text-muted-foreground truncate">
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
                className="px-3 py-1.5 rounded-lg border border-border-strong text-xs text-foreground hover:text-destructive hover:border-destructive/40 cursor-pointer shrink-0 disabled:opacity-50"
              >
                {linkBusy === 'github' ? '...' : 'Disconnect'}
              </button>
            ) : (
              <button
                type="button"
                disabled={linkBusy !== null}
                onClick={() => handleLink('github')}
                className="px-3 py-1.5 rounded-lg bg-primary hover:bg-primary-hover text-white text-xs font-semibold cursor-pointer shrink-0 disabled:opacity-50"
              >
                {linkBusy === 'github' ? 'Connecting...' : 'Connect GitHub'}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Recovery Code Management */}
      <div className="p-4 rounded-xl bg-surface border border-border-strong space-y-3.5">
        <div>
          <h3 className="text-xs font-semibold text-foreground uppercase tracking-wider">
            Recovery Code (E2EE Key)
          </h3>
          <p className="text-label text-muted-foreground mt-0.5">
            Required to unlock encrypted workspaces on new devices. Identity verification is required before viewing.
          </p>
        </div>

        {rcError && (
          <div className="p-2.5 rounded-lg bg-destructive/10 border border-accent-rose/25 text-destructive text-xs">
            {rcError}
          </div>
        )}

        {revealedCode && (
          <div className="p-3 rounded-lg bg-background border border-primary/40 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-label font-semibold text-primary-hover">Your Recovery Code</span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleCopyRevealedCode}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-border-strong bg-elevated hover:bg-surface-subtle text-foreground text-label font-medium transition-colors cursor-pointer"
                >
                  {rcCopied ? <Check className="size-3 text-success" /> : <Copy className="size-3" />}
                  <span>{rcCopied ? 'Copied' : 'Copy'}</span>
                </button>
                <button
                  type="button"
                  disabled={rcDownloading}
                  onClick={() => void handleDownloadRevealedCode()}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-border-strong bg-elevated hover:bg-surface-subtle text-foreground text-label font-medium transition-colors cursor-pointer disabled:opacity-50"
                >
                  {rcDownloading ? (
                    <Loader2 className="size-3 animate-spin" />
                  ) : rcDownloaded ? (
                    <CheckCircle2 className="size-3 text-success" />
                  ) : (
                    <Download className="size-3" />
                  )}
                  <span>{rcDownloaded ? 'Saved' : 'Download'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setRevealedCode(null)}
                  className="px-1.5 py-1 text-label text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  Hide
                </button>
              </div>
            </div>
            <div className="font-mono text-xs text-foreground select-all break-all">{revealedCode}</div>
          </div>
        )}

        {showVerifyPrompt && (
          <div className="p-3.5 rounded-lg bg-background border border-border-strong space-y-2.5">
            {hasPassword ? (
              <form onSubmit={handleViewWithPassword} className="space-y-2">
                <label className="block text-label font-medium text-foreground">
                  Enter your account password to reveal Recovery Code
                </label>
                <div className="flex gap-2">
                  <input
                    type="password"
                    required
                    value={verifyPwd}
                    onChange={(e) => setVerifyPwd(e.target.value)}
                    placeholder="Account password"
                    className="flex-1 px-3 py-1.5 rounded-lg bg-elevated border border-border-strong text-xs text-foreground outline-hidden focus:border-primary"
                  />
                  <button
                    type="submit"
                    disabled={rcBusy}
                    className="px-3 py-1.5 rounded-lg bg-primary hover:bg-primary-hover text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {rcBusy ? 'Verifying...' : 'Verify'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowVerifyPrompt(false)}
                    className="px-2.5 py-1.5 rounded-lg border border-border-strong text-xs text-foreground cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            ) : (
              <div className="space-y-2">
                <p className="text-label text-foreground">
                  Verify your identity via a connected OAuth provider to reveal your Recovery Code:
                </p>
                <div className="flex flex-wrap gap-2">
                  {googleIdentity && (
                    <button
                      type="button"
                      disabled={rcBusy}
                      onClick={() => handleViewWithOAuth('google')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary hover:bg-primary-hover text-white text-xs font-semibold cursor-pointer"
                    >
                      <GoogleLogo className="size-3.5" />
                      <span>Verify with Google</span>
                    </button>
                  )}
                  {githubIdentity && (
                    <button
                      type="button"
                      disabled={rcBusy}
                      onClick={() => handleViewWithOAuth('github')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary hover:bg-primary-hover text-white text-xs font-semibold cursor-pointer"
                    >
                      <GitHubLogo className="size-3.5" />
                      <span>Verify with GitHub</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowVerifyPrompt(false)}
                    className="px-2.5 py-1.5 rounded-lg border border-border-strong text-xs text-foreground cursor-pointer"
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
            className="px-3.5 py-1.5 rounded-lg bg-background border border-border-strong hover:border-primary/50 text-xs font-medium text-foreground cursor-pointer disabled:opacity-50"
          >
            View Recovery Code
          </button>
          <button
            type="button"
            disabled={rcBusy}
            onClick={handleRotateCode}
            className="px-3.5 py-1.5 rounded-lg bg-primary/15 border border-primary/30 hover:bg-primary/25 text-xs font-medium text-primary-hover cursor-pointer disabled:opacity-50"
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
