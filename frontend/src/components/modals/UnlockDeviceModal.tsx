import React, { useState, useEffect } from 'react';
import { Lock, KeyRound, Smartphone, LogOut, Loader2 } from 'lucide-react';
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
    <div className="fixed inset-0 z-60 flex items-center justify-center bg-black/80 backdrop-blur-xs p-4">
      <div className="w-full max-w-md rounded-2xl border border-[var(--koda-border)] bg-[var(--koda-surface)] p-6 shadow-2xl text-[var(--koda-text)]">
        <div className="flex items-center gap-3 mb-4">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400">
            <Lock className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-white">Unlock E2E Encryption</h2>
            <p className="text-xs text-[var(--koda-text-muted)] truncate max-w-[280px]">{email}</p>
          </div>
        </div>

        <p className="text-xs text-[var(--koda-text-muted)] mb-4">
          Your Koda account uses end-to-end encryption. Unlock your private key on this device using
          your Recovery Code, Password, or another signed-in Koda device.
        </p>

        <div className="grid grid-cols-3 gap-1.5 rounded-lg bg-[var(--koda-surface-alt)] p-1 mb-4 border border-[var(--koda-border)]">
          <button
            type="button"
            onClick={() => {
              setTab('recovery');
              setError(null);
            }}
            className={`py-1.5 rounded-md text-[11px] font-medium cursor-pointer transition-colors ${
              tab === 'recovery' ? 'bg-[#1A2234] text-emerald-400' : 'text-[var(--koda-text-muted)] hover:text-[var(--koda-text)]'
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
            className={`py-1.5 rounded-md text-[11px] font-medium cursor-pointer transition-colors ${
              tab === 'device' ? 'bg-[#1A2234] text-emerald-400' : 'text-[var(--koda-text-muted)] hover:text-[var(--koda-text)]'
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
            className={`py-1.5 rounded-md text-[11px] font-medium cursor-pointer transition-colors ${
              tab === 'password' ? 'bg-[#1A2234] text-emerald-400' : 'text-[var(--koda-text-muted)] hover:text-[var(--koda-text)]'
            }`}
          >
            Password
          </button>
        </div>

        {error && (
          <div className="mb-3 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            {error}
          </div>
        )}

        {tab === 'recovery' && (
          <form onSubmit={handleUnlockRecovery} className="space-y-3">
            <div className="relative">
              <KeyRound className="absolute left-3 top-2.5 h-4 w-4 text-zinc-500" />
              <input
                type="text"
                value={recoveryCode}
                onChange={(e) => setRecoveryCode(e.target.value)}
                placeholder="XXXX-XXXX-XXXX-XXXX"
                className="w-full rounded-lg border border-[var(--koda-border)] bg-[var(--koda-surface-alt)] pl-9 pr-3 py-2 font-mono text-xs text-white focus:border-emerald-500 focus:outline-none"
                autoFocus
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full flex items-center justify-center gap-2 rounded-lg bg-emerald-500 hover:bg-emerald-600 py-2 text-xs font-semibold text-[#0A0F1D] cursor-pointer disabled:opacity-50"
            >
              {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Unlock with Recovery Code
            </button>
          </form>
        )}

        {tab === 'password' && (
          <form onSubmit={handleUnlockPassword} className="space-y-3">
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Account password"
              className="w-full rounded-lg border border-[var(--koda-border)] bg-[var(--koda-surface-alt)] px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
              autoFocus
            />
            <button
              type="submit"
              disabled={loading}
              className="w-full flex items-center justify-center gap-2 rounded-lg bg-emerald-500 hover:bg-emerald-600 py-2 text-xs font-semibold text-[#0A0F1D] cursor-pointer disabled:opacity-50"
            >
              {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Unlock with Password
            </button>
          </form>
        )}

        {tab === 'device' && (
          <div className="space-y-3">
            {!approvalReq ? (
              <button
                type="button"
                onClick={handleRequestDevice}
                disabled={loading}
                className="w-full flex items-center justify-center gap-2 rounded-lg bg-emerald-500 hover:bg-emerald-600 py-2 text-xs font-semibold text-[#0A0F1D] cursor-pointer disabled:opacity-50"
              >
                {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Smartphone className="h-3.5 w-3.5" />}
                Request Approval from Another Device
              </button>
            ) : (
              <div className="rounded-xl border border-[var(--koda-border)] bg-[var(--koda-surface-alt)] p-4 text-center space-y-2">
                <p className="text-xs text-[var(--koda-text-muted)]">
                  Approve this request on your other signed-in Koda API or Koda DB device. Verification code:
                </p>
                <div className="inline-block px-3 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-500/30 font-mono text-base font-bold tracking-widest text-emerald-400">
                  {approvalReq.verification_code}
                </div>
                <p className="text-[11px] text-zinc-500 flex items-center justify-center gap-1.5">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  Waiting for approval...
                </p>
              </div>
            )}
          </div>
        )}

        <div className="mt-4 pt-3 border-t border-[var(--koda-border)] flex justify-end">
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-1.5 text-xs text-rose-400 hover:text-rose-300 cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>
      </div>
    </div>
  );
};
