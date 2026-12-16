import React, { useState, useEffect } from 'react';
import { Crown, Check, X, Loader2, Tag, ExternalLink, RefreshCw } from 'lucide-react';
import {
  authApi,
  SubscriptionPlan,
  PlanPricing,
  PaymentFeeItem,
  Invoice,
  PaymentTransactionResponse,
  VoucherValidation,
} from '../../services/authApi';
import { useAuthStore } from '../../stores/useAuthStore';

export const PlanUpgradeModal: React.FC = () => {
  const isOpen = useAuthStore((s) => s.isPlanModalOpen);
  const reason = useAuthStore((s) => s.planPromptReason);
  const closePlanModal = useAuthStore((s) => s.closePlanModal);
  const openAuthModal = useAuthStore((s) => s.openAuthModal);
  const user = useAuthStore((s) => s.user);
  const setUser = useAuthStore((s) => s.setUser);

  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [selectedPricing, setSelectedPricing] = useState<PlanPricing | null>(null);
  const [voucherCode, setVoucherCode] = useState('');
  const [voucherResult, setVoucherResult] = useState<VoucherValidation | null>(null);
  const [paymentMethods, setPaymentMethods] = useState<PaymentFeeItem[]>([]);
  const [selectedMethod, setSelectedMethod] = useState<string>('');
  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [paymentTx, setPaymentTx] = useState<PaymentTransactionResponse | null>(null);

  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const proPlan = plans.find((p) => p.type?.toLowerCase() === 'pro') || plans[0] || null;

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    setSuccessMsg(null);
    setInvoice(null);
    setPaymentTx(null);
    setVoucherResult(null);

    if (!user || user.is_guest) return;

    setLoading(true);
    authApi
      .getSubscriptionPlans()
      .then((list) => {
        setPlans(list || []);
        const pro = (list || []).find((p) => p.type?.toLowerCase() === 'pro') || (list || [])[0];
        if (pro && pro.pricings?.length > 0) {
          setSelectedPricing(pro.pricings[0]);
        }
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Failed to load plans.');
      })
      .finally(() => setLoading(false));
  }, [isOpen, user]);

  useEffect(() => {
    if (!isOpen || !selectedPricing || !user || user.is_guest) return;
    const amount = Math.round(
      voucherResult?.valid ? voucherResult.final_amount : selectedPricing.discounted_price_per_seat
    );
    if (amount <= 0) {
      setPaymentMethods([]);
      return;
    }
    authApi
      .getPaymentMethods(amount)
      .then((methods) => {
        setPaymentMethods(methods || []);
        if (methods && methods.length > 0 && !selectedMethod) {
          setSelectedMethod(methods[0].payment_method);
        }
      })
      .catch(() => {});
  }, [isOpen, selectedPricing, voucherResult, user, selectedMethod]);

  if (!isOpen) return null;

  const handleApplyVoucher = async () => {
    if (!voucherCode.trim() || !proPlan || !selectedPricing) return;
    setBusy(true);
    setError(null);
    try {
      const res = await authApi.validateVoucher(
        voucherCode.trim(),
        proPlan.id,
        selectedPricing.id,
        1
      );
      setVoucherResult(res);
      if (!res.valid) {
        setError(res.message || 'Invalid voucher code.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to validate voucher.');
    } finally {
      setBusy(false);
    }
  };

  const handleCheckout = async () => {
    if (!proPlan || !selectedPricing) return;
    setBusy(true);
    setError(null);
    try {
      const inv = await authApi.createInvoice(
        proPlan.id,
        selectedPricing.id,
        1,
        voucherResult?.valid ? voucherCode.trim() : ''
      );
      setInvoice(inv);
      if (inv.total_amount <= 0 || inv.status?.toLowerCase() === 'paid') {
        const freshUser = await authApi.getCurrentUser();
        setUser(freshUser);
        setSuccessMsg('Koda Pro is now active on your account!');
        return;
      }
      if (!selectedMethod) {
        setError('Please select a payment method.');
        return;
      }
      const tx = await authApi.createPaymentTransaction(inv.id, selectedMethod);
      setPaymentTx(tx);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Checkout failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleCheckStatus = async () => {
    if (!invoice) return;
    setBusy(true);
    setError(null);
    try {
      const status = await authApi.checkPaymentStatus(invoice.id);
      if (status.is_paid) {
        const freshUser = await authApi.getCurrentUser();
        setUser(freshUser);
        setSuccessMsg('Payment confirmed! Koda Pro is now active.');
      } else {
        setError(`Payment status: ${status.status || 'pending'}`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to check payment status.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-60 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4"
      onClick={closePlanModal}
    >
      <div
        className="w-full max-w-2xl rounded-2xl border border-[#242E42] bg-[#111827] shadow-2xl overflow-hidden text-zinc-100"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#242E42] bg-[#0A0F1D] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-400">
              <Crown className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">Upgrade to Koda Pro</h2>
              <p className="text-[11px] text-zinc-400">
                One Pro subscription unlocks both Koda API &amp; Koda DB
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={closePlanModal}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[78vh] overflow-y-auto">
          {reason && (
            <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-300">
              {reason}
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}

          {successMsg && (
            <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-300">
              {successMsg}
            </div>
          )}

          {/* Free vs Pro Comparison */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-xl border border-[#242E42] bg-[#0A0F1D] p-4 space-y-2">
              <div className="text-xs font-semibold text-zinc-300">Free</div>
              <ul className="space-y-1.5 text-[11px] text-zinc-400">
                <li className="flex items-center gap-2">
                  <Check className="h-3.5 w-3.5 text-zinc-500 shrink-0" />
                  <span>MySQL, MariaDB, SQLite connections</span>
                </li>
                <li className="flex items-center gap-2">
                  <Check className="h-3.5 w-3.5 text-zinc-500 shrink-0" />
                  <span>Up to 3 open tabs</span>
                </li>
              </ul>
            </div>

            <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/5 p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-emerald-400">Koda Pro</span>
                <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                  ALL ACCESS
                </span>
              </div>
              <ul className="space-y-1.5 text-[11px] text-zinc-300">
                <li className="flex items-center gap-2">
                  <Check className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                  <span>All 11 DB engines (Postgres, Mongo, Redis, ClickHouse, MSSQL, Oracle, Qdrant, ES)</span>
                </li>
                <li className="flex items-center gap-2">
                  <Check className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                  <span>Unlimited open tabs</span>
                </li>
                <li className="flex items-center gap-2">
                  <Check className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                  <span>Shared Pro status with Koda API &amp; E2E Sync</span>
                </li>
              </ul>
            </div>
          </div>

          {!user || user.is_guest ? (
            <div className="rounded-xl border border-[#242E42] bg-[#1A2234] p-4 flex items-center justify-between gap-4">
              <div className="text-xs text-zinc-300">
                Sign in with your Koda account to upgrade to Pro or restore an existing Pro subscription.
              </div>
              <button
                type="button"
                onClick={() => {
                  closePlanModal();
                  openAuthModal('login');
                }}
                className="shrink-0 rounded-lg bg-emerald-500 hover:bg-emerald-600 px-4 py-2 text-xs font-semibold text-[#0A0F1D] cursor-pointer"
              >
                Sign In
              </button>
            </div>
          ) : loading ? (
            <div className="py-6 flex items-center justify-center gap-2 text-xs text-zinc-400">
              <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
              Loading subscription plans...
            </div>
          ) : paymentTx ? (
            <div className="rounded-xl border border-emerald-500/30 bg-[#0A0F1D] p-4 space-y-3 text-xs">
              <div className="font-semibold text-white">Complete Payment</div>
              <div className="text-zinc-400">
                Amount: <span className="text-emerald-400 font-semibold">{paymentTx.amount}</span>
              </div>
              {paymentTx.va_number && (
                <div className="text-zinc-300">
                  VA Number: <code className="font-mono text-emerald-300">{paymentTx.va_number}</code>
                </div>
              )}
              {paymentTx.payment_url && (
                <a
                  href={paymentTx.payment_url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-600 px-3.5 py-2 font-semibold text-[#0A0F1D]"
                >
                  Open Payment Page
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              )}
              <button
                type="button"
                onClick={handleCheckStatus}
                disabled={busy}
                className="ml-2 inline-flex items-center gap-1.5 rounded-lg border border-[#242E42] bg-[#1A2234] px-3.5 py-2 text-zinc-200 hover:bg-[#222c42] cursor-pointer"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
                Check Payment Status
              </button>
            </div>
          ) : (
            proPlan && (
              <div className="space-y-3">
                {proPlan.pricings?.length > 0 && (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {proPlan.pricings.map((pr) => {
                      const active = selectedPricing?.id === pr.id;
                      return (
                        <button
                          key={pr.id}
                          type="button"
                          onClick={() => setSelectedPricing(pr)}
                          className={`rounded-lg border p-2.5 text-left cursor-pointer transition-colors ${
                            active
                              ? 'border-emerald-500 bg-emerald-500/15'
                              : 'border-[#242E42] bg-[#0A0F1D] hover:border-zinc-600'
                          }`}
                        >
                          <div className="text-xs font-semibold text-white capitalize">
                            {pr.billing_period}
                          </div>
                          <div className="text-[11px] text-emerald-400 font-mono mt-0.5">
                            {pr.currency} {pr.discounted_price_per_seat.toLocaleString()}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}

                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <Tag className="absolute left-3 top-2.5 h-3.5 w-3.5 text-zinc-500" />
                    <input
                      type="text"
                      value={voucherCode}
                      onChange={(e) => setVoucherCode(e.target.value)}
                      placeholder="Voucher code (optional)"
                      className="w-full rounded-lg border border-[#242E42] bg-[#0A0F1D] pl-8 pr-3 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleApplyVoucher}
                    disabled={busy || !voucherCode.trim()}
                    className="rounded-lg border border-[#242E42] bg-[#1A2234] px-3 py-1.5 text-xs text-zinc-200 hover:bg-[#222c42] cursor-pointer disabled:opacity-50"
                  >
                    Apply
                  </button>
                </div>

                {paymentMethods.length > 0 && (
                  <select
                    value={selectedMethod}
                    onChange={(e) => setSelectedMethod(e.target.value)}
                    className="w-full rounded-lg border border-[#242E42] bg-[#0A0F1D] px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
                  >
                    {paymentMethods.map((m) => (
                      <option key={m.payment_method} value={m.payment_method}>
                        {m.payment_name} (Fee: {m.total_fee})
                      </option>
                    ))}
                  </select>
                )}

                <button
                  type="button"
                  onClick={handleCheckout}
                  disabled={busy || !selectedPricing}
                  className="w-full flex items-center justify-center gap-2 rounded-lg bg-emerald-500 hover:bg-emerald-600 py-2.5 text-xs font-semibold text-[#0A0F1D] cursor-pointer disabled:opacity-50"
                >
                  {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Continue to Payment
                </button>
              </div>
            )
          )}
        </div>
      </div>
    </div>
  );
};
