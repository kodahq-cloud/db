import React, { useState, useEffect, useMemo } from 'react';
import {
  Crown,
  Check,
  Copy,
  X,
  Loader2,
  Tag,
  ExternalLink,
  RefreshCw,
  QrCode,
  Landmark,
  Wallet,
} from 'lucide-react';
import { QrCodeImage } from '../QrCodeImage';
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
  const [isLoadingMethods, setIsLoadingMethods] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copiedVA, setCopiedVA] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const paidPlans = useMemo(
    () => plans.filter((p) => p.type?.toLowerCase() !== 'free' && (p.pricings?.length ?? 0) > 0),
    [plans]
  );
  const proPlan =
    paidPlans.find((p) => p.id === selectedPricing?.plan_id) ||
    paidPlans.find((p) => p.type?.toLowerCase() === 'pro') ||
    paidPlans[0] ||
    null;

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

  const selectedAmount = useMemo(() => {
    if (!selectedPricing) return 0;
    return Math.round(
      voucherResult?.valid ? voucherResult.final_amount : selectedPricing.discounted_price_per_seat
    );
  }, [selectedPricing, voucherResult]);

  useEffect(() => {
    if (!isOpen || !selectedPricing || !user || user.is_guest) return;
    if (selectedAmount <= 0) {
      setPaymentMethods([]);
      setSelectedMethod('');
      return;
    }

    let cancelled = false;
    setIsLoadingMethods(true);
    authApi
      .getPaymentMethods(selectedAmount)
      .then((methods) => {
        if (cancelled) return;
        const filtered = (methods || []).filter(Boolean);
        setPaymentMethods(filtered);
        if (filtered.length > 0) {
          setSelectedMethod((prev) =>
            filtered.some((m) => m.payment_method === prev) ? prev : filtered[0].payment_method
          );
        } else {
          setSelectedMethod('');
        }
      })
      .catch(() => {
        if (!cancelled) setPaymentMethods([]);
      })
      .finally(() => {
        if (!cancelled) setIsLoadingMethods(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, selectedPricing, selectedAmount, user]);

  const categorizedMethods = useMemo(() => {
    const groupMap = new Map<
      string,
      { key: string; label: string; sortOrder: number; items: PaymentFeeItem[] }
    >();
    const other: PaymentFeeItem[] = [];

    for (const pm of paymentMethods) {
      const gid = (pm.group_id || '').trim();
      if (gid) {
        const existing = groupMap.get(gid);
        if (existing) {
          existing.items.push(pm);
        } else {
          groupMap.set(gid, {
            key: gid,
            label: (pm.group_name || '').trim() || 'Other',
            sortOrder: pm.group_sort_order ?? 0,
            items: [pm],
          });
        }
      } else {
        other.push(pm);
      }
    }

    const groups = Array.from(groupMap.values())
      .sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label))
      .map((g) => ({
        key: g.key,
        label: g.label,
        items: [...g.items].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)),
      }));

    if (other.length > 0) {
      groups.push({
        key: 'other',
        label: 'Other',
        items: [...other].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)),
      });
    }
    return groups;
  }, [paymentMethods]);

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

  const handleCopyVA = (va: string) => {
    navigator.clipboard.writeText(va);
    setCopiedVA(true);
    setTimeout(() => setCopiedVA(false), 2000);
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
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-[#0A0F1D] border border-[#242E42] flex items-center justify-between text-xs">
                <div>
                  <span className="text-[10px] text-zinc-400 uppercase tracking-wider block">
                    Invoice ID
                  </span>
                  <span className="font-mono font-semibold text-white">
                    {invoice?.id || paymentTx.reference || '—'}
                  </span>
                </div>
                <div className="text-right">
                  <span className="text-[10px] text-zinc-400 uppercase tracking-wider block">
                    Total
                  </span>
                  <span className="font-mono font-bold text-emerald-400 text-sm">
                    Rp {Number(paymentTx.amount || invoice?.total_amount || 0).toLocaleString('id-ID')}
                  </span>
                </div>
              </div>

              {paymentTx.va_number && (
                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-white uppercase tracking-wider">
                    Virtual Account Number
                  </label>
                  <div className="flex items-center justify-between p-4 rounded-xl bg-[#0A0F1D] border border-emerald-500/40">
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
                <div className="space-y-2 text-center p-4 rounded-xl bg-[#0A0F1D] border border-[#242E42]">
                  <span className="block text-xs font-semibold text-white uppercase tracking-wider mb-2">
                    Scan QRIS to Pay
                  </span>
                  <QrCodeImage
                    qrString={paymentTx.qr_string}
                    loadingText="Memuat QR Code..."
                    errorText="Gagal memuat QR Code"
                  />
                </div>
              )}

              {paymentTx.payment_url && (
                <a
                  href={paymentTx.payment_url}
                  target="_blank"
                  rel="noreferrer"
                  className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-xs font-bold bg-[#1A2234] hover:bg-[#222c42] border border-[#242E42] text-zinc-200 cursor-pointer"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>Open Payment Page</span>
                </a>
              )}

              <div className="flex items-center justify-between gap-2 pt-3 border-t border-[#242E42]">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setPaymentTx(null);
                    setError(null);
                  }}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-zinc-300 hover:bg-[#1A2234] border border-[#242E42] cursor-pointer disabled:opacity-50"
                >
                  Change Method
                </button>
                <button
                  type="button"
                  onClick={handleCheckStatus}
                  disabled={busy}
                  className="px-5 py-2.5 rounded-xl text-xs font-bold bg-emerald-500 hover:bg-emerald-600 text-[#0A0F1D] shadow-md disabled:opacity-50 cursor-pointer flex items-center gap-1.5"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
                  <span>{busy ? 'Checking...' : 'Check Payment Status'}</span>
                </button>
              </div>
            </div>
          ) : (
            proPlan && (
              <div className="space-y-3">
                {paidPlans.map((plan) => {
                  const planProducts =
                    plan.products && plan.products.length > 0
                      ? plan.products
                      : [plan.product || 'db'];
                  return (
                    <div key={plan.id} className="space-y-2">
                      {(paidPlans.length > 1 || planProducts.length > 1) && (
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-zinc-200">{plan.name}</span>
                          <div className="flex items-center gap-1">
                            {planProducts.map((prod) => (
                              <span
                                key={prod}
                                className="rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[10px] font-semibold text-emerald-300"
                              >
                                {prod === 'api' ? 'Koda API' : 'Koda DB'}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                        {plan.pricings.map((pr) => {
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
                    </div>
                  );
                })}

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

                {/* Categorized Payment Methods List (QRIS only when amount < 100,000) */}
                {selectedAmount > 0 && (
                  <div className="space-y-3 pt-2 border-t border-[#242E42]">
                    <div className="flex items-center justify-between gap-2">
                      <label className="block text-xs font-semibold text-white">
                        Payment Method
                      </label>
                    </div>

                    {isLoadingMethods ? (
                      <div className="py-3 flex items-center gap-2 text-xs text-zinc-400">
                        <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
                        <span>Loading payment methods...</span>
                      </div>
                    ) : categorizedMethods.length === 0 ? (
                      <p className="text-xs text-zinc-400">No payment methods available.</p>
                    ) : (
                      <div className="space-y-3 max-h-56 overflow-y-auto pr-1">
                        {categorizedMethods.map((group) => (
                          <div key={group.key} className="space-y-1.5">
                            <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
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
                                        : 'border-[#242E42] bg-[#0A0F1D] hover:border-zinc-600'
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
                                          <div className="text-[10px] text-zinc-400 font-mono">
                                            +Rp {feeNum.toLocaleString('id-ID')}
                                          </div>
                                        )}
                                      </div>
                                    </div>
                                    <span
                                      className={`h-4 w-4 rounded-full border flex items-center justify-center shrink-0 ${
                                        active
                                          ? 'border-emerald-400 bg-emerald-500/20'
                                          : 'border-zinc-600'
                                      }`}
                                    >
                                      {active && (
                                        <span className="h-2 w-2 rounded-full bg-emerald-400" />
                                      )}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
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
