import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  CreditCard,
  ExternalLink,
  Landmark,
  Loader2,
  QrCode,
  Receipt,
  RefreshCw,
  Search,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import {
  authApi,
  Invoice,
  PaymentFeeItem,
  PaymentTransactionResponse,
} from '../../services/authApi';
import { useAuthStore } from '../../stores/useAuthStore';
import { isUserExpired, isUserProActive } from '../../utils/plan';
import { QrCodeImage } from '../QrCodeImage';

const QRIS_CODES = new Set(['NQ', 'SP', 'LQ', 'SQ', 'DQ', 'QR']);
const VA_CODES = new Set(['BC', 'M2', 'VA', 'I1', 'B1', 'BT', 'A1', 'AG', 'NC', 'BR', 'BV']);

function isQrisMethod(pm: PaymentFeeItem): boolean {
  const code = (pm.payment_method || '').toUpperCase();
  const name = (pm.payment_name || '').toLowerCase();
  return QRIS_CODES.has(code) || name.includes('qris');
}

function isVaMethod(pm: PaymentFeeItem): boolean {
  const code = (pm.payment_method || '').toUpperCase();
  const name = (pm.payment_name || '').toLowerCase();
  return VA_CODES.has(code) || name.includes('virtual account') || /\bva\b/.test(name);
}

function statusBadgeClass(status: string): string {
  switch ((status || '').toLowerCase()) {
    case 'paid':
      return 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30';
    case 'pending':
      return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
    case 'cancelled':
    case 'expired':
    case 'failed':
      return 'bg-rose-500/15 text-rose-300 border-rose-500/30';
    default:
      return 'bg-zinc-700/40 text-[var(--koda-text)] border-zinc-600/40';
  }
}

export const InvoicesModal: React.FC = () => {
  const isOpen = useAuthStore((s) => s.isInvoicesModalOpen);
  const closeInvoicesModal = useAuthStore((s) => s.closeInvoicesModal);
  const openAuthModal = useAuthStore((s) => s.openAuthModal);
  const openPlanModal = useAuthStore((s) => s.openPlanModal);
  const user = useAuthStore((s) => s.user);
  const setUser = useAuthStore((s) => s.setUser);
  const userProActive = isUserProActive(user);
  const userProExpired = isUserExpired(user);

  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(10);
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Payment flow for a selected pending invoice
  const [payingInvoice, setPayingInvoice] = useState<Invoice | null>(null);
  const [paymentMethods, setPaymentMethods] = useState<PaymentFeeItem[]>([]);
  const [selectedMethod, setSelectedMethod] = useState<string>('');
  const [loadingMethods, setLoadingMethods] = useState(false);
  const [paymentTx, setPaymentTx] = useState<PaymentTransactionResponse | null>(null);
  const [copiedVA, setCopiedVA] = useState(false);

  const loadInvoices = useCallback(async () => {
    if (!user || user.is_guest) return;
    setLoading(true);
    setError(null);
    try {
      const res = await authApi.listInvoices(
        page,
        limit,
        statusFilter ? [statusFilter] : [],
        search.trim()
      );
      setInvoices(res?.invoices || []);
      setTotal(res?.total || 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load invoices.');
    } finally {
      setLoading(false);
    }
  }, [user, page, limit, statusFilter, search]);

  useEffect(() => {
    if (!isOpen) return;
    setPayingInvoice(null);
    setPaymentTx(null);
    setError(null);
    setSuccessMsg(null);
    void loadInvoices();
  }, [isOpen, loadInvoices]);

  const categorizedMethods = useMemo(() => {
    const qris: PaymentFeeItem[] = [];
    const va: PaymentFeeItem[] = [];
    const other: PaymentFeeItem[] = [];
    for (const pm of paymentMethods) {
      if (isQrisMethod(pm)) qris.push(pm);
      else if (isVaMethod(pm)) va.push(pm);
      else other.push(pm);
    }
    const groups: { key: 'qris' | 'va' | 'other'; label: string; items: PaymentFeeItem[] }[] = [];
    if (qris.length > 0) groups.push({ key: 'qris', label: 'QRIS', items: qris });
    if (va.length > 0) groups.push({ key: 'va', label: 'Virtual Account', items: va });
    if (other.length > 0) groups.push({ key: 'other', label: 'E-Wallet & Others', items: other });
    return groups;
  }, [paymentMethods]);

  if (!isOpen) return null;

  const startPayInvoice = async (inv: Invoice) => {
    setPayingInvoice(inv);
    setPaymentTx(null);
    setError(null);
    setSuccessMsg(null);
    setLoadingMethods(true);
    const amount = Math.round(inv.total_amount || 0);
    try {
      const existingMethod = (inv.payment_method || '').trim();
      if (existingMethod) {
        setSelectedMethod(existingMethod);
        const tx = await authApi.createPaymentTransaction(inv.id, existingMethod);
        setPaymentTx(tx);
        return;
      }

      const methods = await authApi.getPaymentMethods(amount);
      const raw = (methods || []).filter(Boolean);
      const filtered = amount < 100000 ? raw.filter(isQrisMethod) : raw;
      setPaymentMethods(filtered);
      const defaultMethod = filtered[0]?.payment_method || '';
      setSelectedMethod(defaultMethod);

      if (filtered.length === 1 && defaultMethod) {
        const tx = await authApi.createPaymentTransaction(inv.id, defaultMethod);
        setPaymentTx(tx);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load payment details.');
      setPaymentMethods([]);
    } finally {
      setLoadingMethods(false);
    }
  };

  const handleInitiatePayment = async () => {
    if (!payingInvoice || !selectedMethod) return;
    setBusyId(payingInvoice.id);
    setError(null);
    try {
      const tx = await authApi.createPaymentTransaction(payingInvoice.id, selectedMethod);
      setPaymentTx(tx);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to initiate payment.');
    } finally {
      setBusyId(null);
    }
  };

  const handleCheckStatus = async (invoiceId: string) => {
    setBusyId(invoiceId);
    setError(null);
    setSuccessMsg(null);
    try {
      const status = await authApi.checkPaymentStatus(invoiceId);
      if (status.is_paid) {
        const freshUser = await authApi.getCurrentUser();
        setUser(freshUser);
        setSuccessMsg('Payment confirmed! Subscription updated.');
        setPayingInvoice(null);
        setPaymentTx(null);
        await loadInvoices();
      } else {
        setError(`Payment status: ${status.status || 'pending'}`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to check payment status.');
    } finally {
      setBusyId(null);
    }
  };

  const handleCancelInvoice = async (invoiceId: string) => {
    setBusyId(invoiceId);
    setError(null);
    setSuccessMsg(null);
    try {
      await authApi.cancelInvoice(invoiceId);
      setSuccessMsg('Invoice cancelled.');
      if (payingInvoice?.id === invoiceId) {
        setPayingInvoice(null);
        setPaymentTx(null);
      }
      await loadInvoices();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to cancel invoice.');
    } finally {
      setBusyId(null);
    }
  };

  const handleCopyVA = (va: string) => {
    navigator.clipboard.writeText(va);
    setCopiedVA(true);
    setTimeout(() => setCopiedVA(false), 2000);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div className="w-full max-w-3xl max-h-[88vh] flex flex-col rounded-2xl border border-[var(--koda-border)] bg-[#131823] shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-[var(--koda-border)] shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="h-8 w-8 rounded-lg bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center">
              <Receipt className="h-4 w-4 text-emerald-400" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">Invoices &amp; Billing</h2>
              <p className="text-xs text-[var(--koda-text-muted)]">
                View your subscription invoices and complete pending payments ({total} total)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeInvoicesModal}
            className="p-1 rounded-lg text-[var(--koda-text-muted)] hover:text-[var(--koda-text)] hover:bg-white/5 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-6 space-y-4 overflow-y-auto flex-1">
          {error && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}
          {successMsg && (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
              {successMsg}
            </div>
          )}

          {!user || user.is_guest ? (
            <div className="rounded-xl border border-[var(--koda-border)] bg-[#1A2234] p-4 flex items-center justify-between gap-4">
              <div className="text-xs text-[var(--koda-text)]">
                Sign in with your Koda account to view and manage your invoices.
              </div>
              <button
                type="button"
                onClick={() => {
                  closeInvoicesModal();
                  openAuthModal('login');
                }}
                className="shrink-0 rounded-lg bg-emerald-500 hover:bg-emerald-600 px-4 py-2 text-xs font-semibold text-[#0A0F1D] cursor-pointer"
              >
                Sign In
              </button>
            </div>
          ) : payingInvoice ? (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-[var(--koda-surface-alt)] border border-[var(--koda-border)] flex items-center justify-between text-xs">
                <div>
                  <span className="text-[10px] text-[var(--koda-text-muted)] uppercase tracking-wider block">
                    Invoice ID
                  </span>
                  <span className="font-mono font-semibold text-white">{payingInvoice.id}</span>
                </div>
                <div className="text-right">
                  <span className="text-[10px] text-[var(--koda-text-muted)] uppercase tracking-wider block">
                    Total
                  </span>
                  <span className="font-mono font-bold text-emerald-400 text-sm">
                    Rp {Number(payingInvoice.total_amount || 0).toLocaleString('id-ID')}
                  </span>
                </div>
              </div>

              {paymentTx ? (
                <div className="space-y-4">
                  {paymentTx.va_number && (
                    <div className="space-y-2">
                      <label className="block text-xs font-semibold text-white uppercase tracking-wider">
                        Virtual Account Number
                      </label>
                      <div className="flex items-center justify-between p-4 rounded-xl bg-[var(--koda-surface-alt)] border border-emerald-500/40">
                        <span className="text-lg font-mono font-black text-white tracking-wider">
                          {paymentTx.va_number}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleCopyVA(paymentTx.va_number)}
                          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-emerald-500 text-[#0A0F1D] hover:bg-emerald-600 cursor-pointer"
                        >
                          {copiedVA ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                          {copiedVA ? 'Copied!' : 'Copy'}
                        </button>
                      </div>
                    </div>
                  )}

                  {paymentTx.qr_string && (
                    <div className="space-y-2 text-center p-4 rounded-xl bg-[var(--koda-surface-alt)] border border-[var(--koda-border)]">
                      <span className="block text-xs font-semibold text-white uppercase tracking-wider mb-2">
                        Scan QRIS to Pay
                      </span>
                      <QrCodeImage qrString={paymentTx.qr_string} />
                    </div>
                  )}

                  {paymentTx.payment_url && (
                    <a
                      href={paymentTx.payment_url}
                      target="_blank"
                      rel="noreferrer"
                      className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-xs font-bold bg-[#1A2234] hover:bg-[#222c42] border border-[var(--koda-border)] text-[var(--koda-text)] cursor-pointer"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      <span>Open Payment Page</span>
                    </a>
                  )}

                  <div className="flex items-center justify-between gap-2 pt-3 border-t border-[var(--koda-border)]">
                    <button
                      type="button"
                      onClick={() => {
                        setPaymentTx(null);
                        setPayingInvoice(null);
                      }}
                      className="px-4 py-2 rounded-xl text-xs font-semibold text-[var(--koda-text)] hover:bg-[#1A2234] border border-[var(--koda-border)] cursor-pointer"
                    >
                      Back to Invoices
                    </button>
                    <button
                      type="button"
                      disabled={busyId === payingInvoice.id}
                      onClick={() => void handleCheckStatus(payingInvoice.id)}
                      className="px-5 py-2.5 rounded-xl text-xs font-bold bg-emerald-500 hover:bg-emerald-600 text-[#0A0F1D] cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${busyId === payingInvoice.id ? 'animate-spin' : ''}`} />
                      <span>{busyId === payingInvoice.id ? 'Checking...' : 'Check Payment Status'}</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <label className="block text-xs font-semibold text-white">Payment Method</label>
                    {payingInvoice.total_amount > 0 && payingInvoice.total_amount < 100000 && (
                      <span className="text-[11px] text-[var(--koda-text-muted)]">
                        Payments under Rp 100.000 support QRIS
                      </span>
                    )}
                  </div>

                  {loadingMethods ? (
                    <div className="py-6 flex items-center justify-center gap-2 text-xs text-[var(--koda-text-muted)]">
                      <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
                      <span>Loading payment details...</span>
                    </div>
                  ) : categorizedMethods.length === 0 ? (
                    <p className="text-xs text-[var(--koda-text-muted)]">No payment methods available.</p>
                  ) : (
                    <div className="space-y-3 max-h-56 overflow-y-auto pr-1">
                      {categorizedMethods.map((group) => (
                        <div key={group.key} className="space-y-1.5">
                          <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--koda-text-muted)]">
                            {group.label}
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                            {group.items.map((pm) => {
                              const active = selectedMethod === pm.payment_method;
                              const feeNum = Number(pm.total_fee || 0);
                              return (
                                <button
                                  key={pm.payment_method}
                                  type="button"
                                  onClick={() => setSelectedMethod(pm.payment_method)}
                                  className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer flex items-center justify-between gap-2 ${
                                    active
                                      ? 'border-emerald-500 bg-emerald-500/15 ring-1 ring-emerald-500/30'
                                      : 'border-[var(--koda-border)] bg-[var(--koda-surface-alt)] hover:border-zinc-600'
                                  }`}
                                >
                                  <div className="flex items-center gap-2 min-w-0">
                                    {pm.payment_image ? (
                                      <img
                                        src={pm.payment_image}
                                        alt={pm.payment_name}
                                        className="h-5 w-8 object-contain bg-white rounded px-0.5 shrink-0"
                                      />
                                    ) : group.key === 'qris' ? (
                                      <QrCode className="h-4 w-4 text-emerald-400 shrink-0" />
                                    ) : group.key === 'va' ? (
                                      <Landmark className="h-4 w-4 text-emerald-400 shrink-0" />
                                    ) : (
                                      <Wallet className="h-4 w-4 text-emerald-400 shrink-0" />
                                    )}
                                    <div className="min-w-0">
                                      <div className="text-xs font-semibold text-white truncate">
                                        {pm.payment_name}
                                      </div>
                                      {feeNum > 0 && (
                                        <div className="text-[10px] text-[var(--koda-text-muted)] font-mono">
                                          +Rp {feeNum.toLocaleString('id-ID')}
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                  <span
                                    className={`h-4 w-4 rounded-full border flex items-center justify-center shrink-0 ${
                                      active ? 'border-emerald-400 bg-emerald-500/20' : 'border-zinc-600'
                                    }`}
                                  >
                                    {active && <span className="h-2 w-2 rounded-full bg-emerald-400" />}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2 pt-3 border-t border-[var(--koda-border)]">
                    <button
                      type="button"
                      onClick={() => setPayingInvoice(null)}
                      className="px-4 py-2 rounded-xl text-xs font-semibold text-[var(--koda-text)] hover:bg-[#1A2234] border border-[var(--koda-border)] cursor-pointer"
                    >
                      Back
                    </button>
                    <button
                      type="button"
                      disabled={busyId === payingInvoice.id || !selectedMethod}
                      onClick={() => void handleInitiatePayment()}
                      className="px-5 py-2.5 rounded-xl text-xs font-bold bg-emerald-500 hover:bg-emerald-600 text-[#0A0F1D] cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
                    >
                      {busyId === payingInvoice.id && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      <span>Continue to Payment</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <>
              {/* Account Subscription Overview Card (matches koda-api InvoicesView) */}
              <div className="p-4 rounded-xl bg-[var(--koda-surface-alt)] border border-[var(--koda-border)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border bg-emerald-500/10 text-emerald-400 border-emerald-500/20">
                      {userProActive
                        ? 'Pro Plan'
                        : userProExpired
                        ? 'Pro Expired (Locked)'
                        : 'Free (Offline)'}
                    </span>
                    {user.db_subscription_end_at && (
                      <span className="text-xs text-[var(--koda-text-muted)]">
                        {userProExpired ? 'Expired on ' : 'Valid until '}
                        {new Date(user.db_subscription_end_at).toLocaleDateString()}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-[var(--koda-text-muted)]">
                    {userProActive
                      ? 'Cloud sync, unlimited connections, and Pro studio features are active for your account.'
                      : userProExpired
                      ? 'Your Pro subscription has ended. Renew Pro to unlock cloud sync and all Pro features.'
                      : 'You are on the Free offline plan. Upgrade to Pro to unlock cloud sync and Pro features.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    closeInvoicesModal();
                    openPlanModal();
                  }}
                  className="shrink-0 px-3.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-[#0A0F1D] text-xs font-bold transition-colors cursor-pointer"
                >
                  {userProActive ? 'Extend Pro' : userProExpired ? 'Renew Pro' : 'Upgrade to Pro'}
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[180px]">
                  <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-zinc-500" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value);
                      setPage(1);
                    }}
                    placeholder="Search invoice ID or voucher..."
                    className="w-full rounded-lg border border-[var(--koda-border)] bg-[var(--koda-surface-alt)] pl-8 pr-3 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
                  />
                </div>
                <select
                  value={statusFilter}
                  onChange={(e) => {
                    setStatusFilter(e.target.value);
                    setPage(1);
                  }}
                  className="rounded-lg border border-[var(--koda-border)] bg-[var(--koda-surface-alt)] px-3 py-1.5 text-xs text-[var(--koda-text)] focus:border-emerald-500 focus:outline-none"
                >
                  <option value="">All Statuses</option>
                  <option value="pending">Pending</option>
                  <option value="paid">Paid</option>
                  <option value="expired">Expired</option>
                  <option value="cancelled">Cancelled</option>
                </select>
                <button
                  type="button"
                  onClick={() => void loadInvoices()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--koda-border)] bg-[#1A2234] px-3 py-1.5 text-xs text-[var(--koda-text)] hover:bg-[#222c42] cursor-pointer"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              </div>

              {loading ? (
                <div className="py-10 flex items-center justify-center gap-2 text-xs text-[var(--koda-text-muted)]">
                  <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
                  Loading invoices...
                </div>
              ) : invoices.length === 0 ? (
                <div className="py-10 text-center text-xs text-[var(--koda-text-muted)]">
                  No invoices found.
                </div>
              ) : (
                <div className="space-y-2">
                  {invoices.map((inv) => {
                    const isPending = (inv.status || '').toLowerCase() === 'pending';
                    const isDb = (inv.product || '').toLowerCase() === 'db' || (inv.product || '').toLowerCase() === 'koda-db';
                    return (
                      <div
                        key={inv.id}
                        className="rounded-xl border border-[var(--koda-border)] bg-[var(--koda-surface-alt)] p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-semibold text-white">{inv.id}</span>
                            <span
                              className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold uppercase ${statusBadgeClass(inv.status)}`}
                            >
                              {inv.status}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                                isDb
                                  ? 'bg-emerald-500/15 text-emerald-300'
                                  : 'bg-indigo-500/15 text-indigo-300'
                              }`}
                            >
                              {isDb ? 'Koda DB' : 'Koda API'}
                            </span>
                          </div>
                          <div className="text-[var(--koda-text-muted)]">
                            <span className="capitalize">{inv.type}</span>
                            {inv.plan_id ? ` · ${inv.plan_id}` : ''}
                            {inv.billing_period ? ` (${inv.billing_period})` : ''}
                            {inv.voucher_code ? ` · Voucher: ${inv.voucher_code}` : ''}
                          </div>
                          <div className="text-[11px] text-zinc-500">
                            {new Date(inv.created_at).toLocaleString()}
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <div className="text-right mr-2">
                            <div className="font-mono font-bold text-white">
                              Rp {Number(inv.total_amount || 0).toLocaleString('id-ID')}
                            </div>
                            {inv.payment_method && (
                              <div className="text-[10px] text-[var(--koda-text-muted)]">{inv.payment_method}</div>
                            )}
                          </div>

                          {isPending && (
                            <>
                              <button
                                type="button"
                                disabled={busyId === inv.id}
                                onClick={() => void startPayInvoice(inv)}
                                className="inline-flex items-center gap-1 rounded-lg bg-emerald-500 hover:bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-[#0A0F1D] cursor-pointer disabled:opacity-50"
                              >
                                <CreditCard className="h-3.5 w-3.5" />
                                Pay
                              </button>
                              <button
                                type="button"
                                disabled={busyId === inv.id}
                                onClick={() => void handleCheckStatus(inv.id)}
                                className="inline-flex items-center gap-1 rounded-lg border border-[var(--koda-border)] bg-[#1A2234] px-2.5 py-1.5 text-xs text-[var(--koda-text)] hover:bg-[#222c42] cursor-pointer disabled:opacity-50"
                                title="Check Status"
                              >
                                <RefreshCw className={`h-3.5 w-3.5 ${busyId === inv.id ? 'animate-spin' : ''}`} />
                              </button>
                              <button
                                type="button"
                                disabled={busyId === inv.id}
                                onClick={() => void handleCancelInvoice(inv.id)}
                                className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-xs text-rose-300 hover:bg-rose-500/20 cursor-pointer disabled:opacity-50"
                                title="Cancel Invoice"
                              >
                                <XCircle className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Pagination Footer (matches koda-api InvoicesView) */}
              {!loading && total > 0 && (() => {
                const totalPages = Math.max(1, Math.ceil(total / limit));
                const safePage = Math.min(page, totalPages);
                const startRecord = (safePage - 1) * limit + 1;
                const endRecord = Math.min(safePage * limit, total);
                return (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[var(--koda-border)] text-xs text-[var(--koda-text-muted)]">
                    <div className="flex items-center gap-3">
                      <span>
                        Showing {startRecord}–{endRecord} of {total}
                      </span>
                      <label className="flex items-center gap-1.5">
                        <span>Per page</span>
                        <select
                          value={limit}
                          onChange={(e) => {
                            setLimit(Number(e.target.value) || 10);
                            setPage(1);
                          }}
                          className="rounded border border-[var(--koda-border)] bg-[var(--koda-surface-alt)] px-2 py-0.5 text-xs text-[var(--koda-text)] focus:border-emerald-500 focus:outline-none"
                        >
                          <option value={10}>10</option>
                          <option value={20}>20</option>
                          <option value={50}>50</option>
                        </select>
                      </label>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={safePage <= 1}
                        onClick={() => setPage(1)}
                        className="px-2 py-1 rounded border border-[var(--koda-border)] bg-[var(--koda-surface-alt)] hover:bg-[#1A2234] disabled:opacity-40 cursor-pointer"
                        title="First page"
                      >
                        «
                      </button>
                      <button
                        type="button"
                        disabled={safePage <= 1}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                        className="px-2 py-1 rounded border border-[var(--koda-border)] bg-[var(--koda-surface-alt)] hover:bg-[#1A2234] disabled:opacity-40 cursor-pointer"
                        title="Previous page"
                      >
                        ‹
                      </button>
                      <span className="px-2 font-mono text-[var(--koda-text)]">
                        Page {safePage} of {totalPages}
                      </span>
                      <button
                        type="button"
                        disabled={safePage >= totalPages}
                        onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                        className="px-2 py-1 rounded border border-[var(--koda-border)] bg-[var(--koda-surface-alt)] hover:bg-[#1A2234] disabled:opacity-40 cursor-pointer"
                        title="Next page"
                      >
                        ›
                      </button>
                      <button
                        type="button"
                        disabled={safePage >= totalPages}
                        onClick={() => setPage(totalPages)}
                        className="px-2 py-1 rounded border border-[var(--koda-border)] bg-[var(--koda-surface-alt)] hover:bg-[#1A2234] disabled:opacity-40 cursor-pointer"
                        title="Last page"
                      >
                        »
                      </button>
                    </div>
                  </div>
                );
              })()}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
