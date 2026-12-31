import React, { useState, useEffect } from 'react';
import { Button, Dialog, DialogDescription, DialogTitle, Input } from '../../../../../core/ui';
import { LuLock as Lock, LuKeyRound as KeyRound, LuSmartphone as Smartphone, LuLogOut as LogOut, LuLoaderCircle as Loader2 } from 'react-icons/lu';
import { authApi, DeviceApprovalInfo } from '../../services/authApi';

interface UnlockDeviceModalProps {
  isOpen: boolean;
  email: string;
  onUnlocked: () => void;
  onLogout: () => void;
}

export const UnlockDeviceModal: React.FC<UnlockDeviceModalProps> = ({
  isOpen,
  email,
  onUnlocked,
  onLogout,
}) => {
  const [tab, setTab] = useState<'device' | 'recovery' | 'password'>('recovery');
  const [password, setPassword] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [approvalReq, setApprovalReq] = useState<DeviceApprovalInfo | null>(null);

  const approvalId = approvalReq?.id;

  useEffect(() => {
    if (!isOpen || tab !== 'device' || !approvalId) return;
    const timer = setInterval(async () => {
      if (document.hidden) return;
      try {
        const res = await authApi.pollDeviceApproval(approvalId);
        setApprovalReq(res);
        if (res.status?.toLowerCase() === 'approved') {
          clearInterval(timer);
          onUnlocked();
        } else if (res.status?.toLowerCase() === 'rejected') {
          clearInterval(timer);
          setError('Device approval request was rejected.');
        }
      } catch {
        // ignore transient poll errors
      }
    }, 3000);
    return () => clearInterval(timer);
  }, [isOpen, tab, approvalId, onUnlocked]);

  if (!isOpen) return null;

  const extractErr = (err: unknown, fallback: string) =>
    err instanceof Error && err.message ? err.message : fallback;

  const handleUnlockRecovery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!recoveryCode.trim()) return;
    setLoading(true);
    setError(null);
    try {
      await authApi.unlockWithRecoveryCode(recoveryCode.trim());
      onUnlocked();
    } catch (err) {
      setError(extractErr(err, 'Invalid recovery code.'));
    } finally {
      setLoading(false);
    }
  };

  const handleUnlockPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password) return;
    setLoading(true);
    setError(null);
    try {
      await authApi.unlockWithPassword(password);
      onUnlocked();
    } catch (err) {
      setError(extractErr(err, 'Incorrect password.'));
    } finally {
      setLoading(false);
    }
  };

  const handleRequestDevice = async () => {
    setLoading(true);
    setError(null);
    try {
      const req = await authApi.requestDeviceApproval();
      setApprovalReq(req);
    } catch (err) {
      setError(extractErr(err, 'Failed to request device approval.'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog
      open={isOpen}
      onClose={onLogout}
      closeOnBackdrop={false}
      closeOnEscape={false}
      overlayClassName="z-60 bg-black/80 backdrop-blur-xs"
      className="w-full max-w-md rounded-2xl border-border bg-surface p-6 shadow-2xl text-foreground"
    >
      <div className="flex items-center gap-3 mb-4">
        <div className="flex size-10 items-center justify-center rounded-xl bg-success/15 border border-success/30 text-success">
          <Lock className="size-5" />
        </div>
        <div>
          <DialogTitle className="text-sm font-semibold text-white">Unlock E2E Encryption</DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground truncate max-w-[280px]">{email}</DialogDescription>
        </div>
      </div>

        <p className="text-xs text-muted-foreground mb-4">
          Your Koda account uses end-to-end encryption. Unlock your private key on this device using
          your Recovery Code, Password, or another signed-in Koda device.
        </p>

        <div className="grid grid-cols-3 gap-1.5 rounded-lg bg-surface-alt p-1 mb-4 border border-border">
          <button
            type="button"
            onClick={() => {
              setTab('recovery');
              setError(null);
            }}
            className={`py-1.5 rounded-md text-label font-medium cursor-pointer transition-colors ${
              tab === 'recovery' ? 'bg-elevated text-success' : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            Recovery Code
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('device');
              setError(null);
            }}
            className={`py-1.5 rounded-md text-label font-medium cursor-pointer transition-colors ${
              tab === 'device' ? 'bg-elevated text-success' : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            Approve Device
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('password');
              setError(null);
            }}
            className={`py-1.5 rounded-md text-label font-medium cursor-pointer transition-colors ${
              tab === 'password' ? 'bg-elevated text-success' : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            Password
          </button>
        </div>

        {error && (
          <div className="mb-3 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </div>
        )}

        {tab === 'recovery' && (
          <form onSubmit={handleUnlockRecovery} className="space-y-3">
            <div className="relative">
              <KeyRound className="absolute left-3 top-2.5 size-4 text-muted-foreground pointer-events-none z-10" />
              <Input
                type="text"
                value={recoveryCode}
                onChange={(e) => setRecoveryCode(e.target.value)}
                placeholder="XXXX-XXXX-XXXX-XXXX"
                className="h-9 border-border bg-surface-alt pl-9 pr-3 font-mono text-white focus:border-success"
                autoFocus
              />
            </div>
            <Button
              type="submit"
              disabled={loading}
              className="w-full h-9 bg-success hover:bg-accent-emerald-strong text-ink-inverse font-semibold"
            >
              {loading && <Loader2 className="size-3.5 animate-spin" />}
              Unlock with Recovery Code
            </Button>
          </form>
        )}

        {tab === 'password' && (
          <form onSubmit={handleUnlockPassword} className="space-y-3">
            <Input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Account password"
              className="h-9 border-border bg-surface-alt text-white focus:border-success"
              autoFocus
            />
            <Button
              type="submit"
              disabled={loading}
              className="w-full h-9 bg-success hover:bg-accent-emerald-strong text-ink-inverse font-semibold"
            >
              {loading && <Loader2 className="size-3.5 animate-spin" />}
              Unlock with Password
            </Button>
          </form>
        )}

        {tab === 'device' && (
          <div className="space-y-3">
            {!approvalReq ? (
              <Button
                onClick={handleRequestDevice}
                disabled={loading}
                className="w-full h-9 bg-success hover:bg-accent-emerald-strong text-ink-inverse font-semibold"
              >
                {loading ? <Loader2 className="size-3.5 animate-spin" /> : <Smartphone className="size-3.5" />}
                Request Approval from Another Device
              </Button>
            ) : (
              <div className="rounded-xl border border-border bg-surface-alt p-4 text-center space-y-2">
                <p className="text-xs text-muted-foreground">
                  Approve this request on your other signed-in Koda API or Koda DB device. Verification code:
                </p>
                <div className="inline-block px-3 py-1.5 rounded-lg bg-success/15 border border-success/30 font-mono text-base font-bold tracking-widest text-success">
                  {approvalReq.verification_code}
                </div>
                <p className="text-label text-muted-foreground flex items-center justify-center gap-1.5">
                  <Loader2 className="size-3 animate-spin" />
                  Waiting for approval...
                </p>
              </div>
            )}
          </div>
        )}

        <div className="mt-4 pt-3 border-t border-border flex justify-end">
          <Button variant="ghost" size="sm" onClick={onLogout} className="text-destructive hover:text-destructive">
            <LogOut className="size-3.5" />
            Sign Out
          </Button>
        </div>
    </Dialog>
  );
};
