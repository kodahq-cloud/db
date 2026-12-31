import React, { useState, useEffect, useMemo } from 'react';
import { Dialog } from '../../../../../core/ui';
import {
  LuCrown as Crown,
  LuCheck as Check,
  LuCopy as Copy,
  LuX as X,
  LuLoaderCircle as Loader2,
  LuTag as Tag,
  LuExternalLink as ExternalLink,
  LuRefreshCw as RefreshCw,
  LuQrCode as QrCode,
  LuLandmark as Landmark,
  LuWallet as Wallet,
} from 'react-icons/lu';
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
  const [planTab, setPlanTab] = useState<'free' | 'pro' | 'all'>('pro');
  const [pendingPricing, setPendingPricing] = useState<PlanPricing | null>(null);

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

  const originalPrice = selectedPricing ? Number(selectedPricing.original_price_per_seat || 0) : 0;
  const baseAmount = selectedPricing ? Number(selectedPricing.discounted_price_per_seat || 0) : 0;
  const hasDirectDiscount = originalPrice > 0 && originalPrice > baseAmount;
  const directDiscountAmount = hasDirectDiscount ? originalPrice - baseAmount : 0;
  const directDiscountPct = hasDirectDiscount
    ? Math.round(selectedPricing?.discount_percentage || (directDiscountAmount / originalPrice) * 100)
    : 0;
  const isTrialVoucher = Boolean(
    voucherResult?.valid && voucherResult.discount_type?.toLowerCase() === 'free_trial'
  );
  const trialDays = Number(voucherResult?.trial_days || 0);
  const voucherDiscountAmount =
    voucherResult?.valid && !isTrialVoucher ? Number(voucherResult.discount_amount || 0) : 0;

  const selectedAmount = useMemo(() => {
    if (!selectedPricing) return 0;
    if (isTrialVoucher) return 0;
    return Math.round(
      voucherResult?.valid ? voucherResult.final_amount : selectedPricing.discounted_price_per_seat
    );
  }, [selectedPricing, voucherResult, isTrialVoucher]);

  const selectedMethodItem =
    selectedAmount > 0 ? paymentMethods.find((m) => m.payment_method === selectedMethod) : undefined;
  const paymentFee = selectedMethodItem ? Number(selectedMethodItem.total_fee || 0) : 0;
  const grandTotal = selectedAmount + paymentFee;

  useEffect(() => {
    setVoucherResult(null);
  }, [selectedPricing?.id]);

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

  const handleSelectPlanCard = (pr: PlanPricing) => {
    if (isTrialVoucher) {
      setPendingPricing(pr);
      return;
    }
    setSelectedPricing(pr);
  };

  const confirmSwitchPlan = () => {
    if (!pendingPricing) return;
    setVoucherResult(null);
    setVoucherCode('');
    setError(null);
    setSelectedPricing(pendingPricing);
    setPendingPricing(null);
  };

  return (
    <Dialog open={isOpen} onClose={closePlanModal} overlayClassName="z-60 bg-black/75 backdrop-blur-xs" className="w-full max-w-[640px] rounded-2xl border border-border bg-surface shadow-2xl text-foreground">
        <div className="flex items-center justify-between border-b border-border bg-surface-alt px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex size-8 items-center justify-center rounded-lg bg-success/15 border border-success/30 text-success">
              <Crown className="size-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">Upgrade to Koda Pro</h2>
              <p className="text-label text-muted-foreground">
                One Pro subscription unlocks both Koda API &amp; Koda DB
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={closePlanModal}
            className="rounded-lg p-1.5 text-muted-foreground hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[78vh] overflow-y-auto">
          {reason && (
            <div className="rounded-lg border border-accent-amber/35 bg-warning/10 px-3.5 py-2.5 text-xs text-warning">
              {reason}
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3.5 py-2 text-xs text-destructive">
              {error}
            </div>
          )}

          {successMsg && (
            <div className="rounded-lg border border-success/40 bg-success/10 px-3.5 py-2.5 text-xs text-success">
              {successMsg}
            </div>
          )}

          {/* Free vs Pro Comparison (shown for guests before sign-in) */}
          {(!user || user.is_guest) && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="rounded-xl border border-border bg-surface-alt p-4 space-y-2">
                <div className="text-xs font-semibold text-foreground">Free</div>
                <ul className="space-y-1.5 text-label text-muted-foreground">
                  <li className="flex items-center gap-2">
                    <Check className="size-3.5 text-muted-foreground shrink-0" />
                    <span>MySQL, MariaDB, SQLite connections</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <Check className="size-3.5 text-muted-foreground shrink-0" />
                    <span>Up to 3 open tabs</span>
                  </li>
                </ul>
              </div>

              <div className="rounded-xl border border-success/40 bg-accent-emerald/5 p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-success">Koda Pro</span>
                  <span className="rounded-full bg-success/15 px-2 py-0.5 text-2xs font-bold text-success">
                    ALL ACCESS
                  </span>
                </div>
                <ul className="space-y-1.5 text-label text-foreground">
                  <li className="flex items-center gap-2">
                    <Check className="size-3.5 text-success shrink-0" />
                    <span>All 11 DB engines (Postgres, Mongo, Redis, ClickHouse, MSSQL, Oracle, Qdrant, ES)</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <Check className="size-3.5 text-success shrink-0" />
                    <span>Unlimited open tabs</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <Check className="size-3.5 text-success shrink-0" />
                    <span>Shared Pro status with Koda API &amp; E2E Sync</span>
                  </li>
                </ul>
              </div>
            </div>
          )}

          {!user || user.is_guest ? (
            <div className="rounded-xl border border-border bg-elevated p-4 flex items-center justify-between gap-4">
              <div className="text-xs text-foreground">
                Sign in with your Koda account to upgrade to Pro or restore an existing Pro subscription.
              </div>
              <button
                type="button"
                onClick={() => {
                  closePlanModal();
                  openAuthModal('login');
                }}
                className="shrink-0 rounded-lg bg-success hover:bg-accent-emerald-strong px-4 py-2 text-xs font-semibold text-ink-inverse cursor-pointer"
              >
                Sign In
              </button>
            </div>
          ) : loading ? (
            <div className="py-6 flex items-center justify-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="size-4 animate-spin text-success" />
              Loading subscription plans...
            </div>
          ) : paymentTx ? (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-surface-alt border border-border flex items-center justify-between text-xs">
                <div>
                  <span className="text-2xs text-muted-foreground uppercase tracking-wider block">
                    Invoice ID
                  </span>
                  <span className="font-mono font-semibold text-white">
                    {invoice?.id || paymentTx.reference || '—'}
                  </span>
                </div>
                <div className="text-right">
                  <span className="text-2xs text-muted-foreground uppercase tracking-wider block">
                    Total
                  </span>
                  <span className="font-mono font-bold text-success text-sm">
                    Rp {Number(paymentTx.amount || invoice?.total_amount || 0).toLocaleString('id-ID')}
                  </span>
                </div>
              </div>

              {paymentTx.va_number && (
                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-white uppercase tracking-wider">
                    Virtual Account Number
                  </label>
                  <div className="flex items-center justify-between p-4 rounded-xl bg-surface-alt border border-success/40">
                    <span className="text-lg font-mono font-black text-white tracking-wider">
                      {paymentTx.va_number}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopyVA(paymentTx.va_number)}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-success text-ink-inverse hover:bg-accent-emerald-strong cursor-pointer"
                    >
                      {copiedVA ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                      {copiedVA ? 'Copied!' : 'Copy'}
                    </button>
                  </div>
                </div>
              )}

              {paymentTx.qr_string && (
                <div className="space-y-2 text-center p-4 rounded-xl bg-surface-alt border border-border">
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
                  className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-xs font-bold bg-elevated hover:bg-surface-subtle border border-border text-foreground cursor-pointer"
                >
                  <ExternalLink className="size-3.5" />
                  <span>Open Payment Page</span>
                </a>
              )}

              <div className="flex items-center justify-between gap-2 pt-3 border-t border-border">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setPaymentTx(null);
                    setError(null);
                  }}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-foreground hover:bg-hover border border-border cursor-pointer disabled:opacity-50"
                >
                  Change Method
                </button>
                <button
                  type="button"
                  onClick={handleCheckStatus}
                  disabled={busy}
                  className="px-5 py-2.5 rounded-xl text-xs font-bold bg-success hover:bg-accent-emerald-strong text-ink-inverse shadow-md disabled:opacity-50 cursor-pointer flex items-center gap-1.5"
                >
                  <RefreshCw className={`size-3.5 ${busy ? 'animate-spin' : ''}`} />
                  <span>{busy ? 'Checking...' : 'Check Payment Status'}</span>
                </button>
              </div>
            </div>
          ) : (
            proPlan && (
              <div className="space-y-4">
                <div className="w-full space-y-4">
                  {(() => {
                    const freePlan = plans.find((p) => p.type?.toLowerCase() === 'free') || null;
                    const flattenedOptions = paidPlans.flatMap((plan) => {
                      const planProducts =
                        plan.products && plan.products.length > 0
                          ? plan.products
                          : [plan.product || 'db'];
                      const isAllProducts =
                        planProducts.length > 1 ||
                        plan.name?.toLowerCase().includes('all product') ||
                        plan.type?.toLowerCase() === 'bundle';
                      return (plan.pricings || []).map((pr) => ({ plan, planProducts, isAllProducts, pr }));
                    });
                    const proOptions = flattenedOptions.filter((o) => !o.isAllProducts);
                    const allOptions = flattenedOptions.filter((o) => o.isAllProducts);
                    const effectiveTab: 'free' | 'pro' | 'all' = planTab;
                    const visibleOptions = effectiveTab === 'all' ? allOptions : proOptions;

                    const handleSelectTab = (tab: 'free' | 'pro' | 'all') => {
                      setPlanTab(tab);
                      if (tab === 'free') return;
                      const nextList = tab === 'all' ? allOptions : proOptions;
                      if (nextList.length > 0 && !nextList.some((o) => o.pr.id === selectedPricing?.id)) {
                        setSelectedPricing(nextList[0].pr);
                      }
                    };

                    return (
                      <div className="space-y-3">
                        <div className="inline-flex rounded-xl border border-border bg-surface-alt p-1 gap-1">
                          <button
                            type="button"
                            onClick={() => handleSelectTab('free')}
                            className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                              effectiveTab === 'free'
                                ? 'bg-neutral-tint/60 text-white border border-neutral-tint/50'
                                : 'text-muted-foreground hover:text-foreground border border-transparent'
                            }`}
                          >
                            Free
                          </button>
                          {proOptions.length > 0 && (
                            <button
                              type="button"
                              onClick={() => handleSelectTab('pro')}
                              className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                                effectiveTab === 'pro'
                                  ? 'bg-success/20 text-success border border-success/40'
                                  : 'text-muted-foreground hover:text-foreground border border-transparent'
                              }`}
                            >
                              Pro
                            </button>
                          )}
                          {allOptions.length > 0 && (
                            <button
                              type="button"
                              onClick={() => handleSelectTab('all')}
                              className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer flex items-center gap-1.5 ${
                                effectiveTab === 'all'
                                  ? 'bg-success/20 text-success border border-success/40'
                                  : 'text-muted-foreground hover:text-foreground border border-transparent'
                              }`}
                            >
                              <span>All Products</span>
                            </button>
                          )}
                        </div>
                        {effectiveTab === 'free' ? (
                          <div className="p-5 rounded-2xl border border-border bg-surface-alt space-y-4">
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <div className="text-sm font-bold text-white">{freePlan?.name || 'Free'}</div>
                                <div className="text-label text-muted-foreground mt-0.5">Personal local workspace</div>
                              </div>
                              <span className="px-2 py-0.5 rounded-full text-2xs font-bold bg-elevated text-foreground border border-border">
                                FREE
                              </span>
                            </div>
                            <div className="text-2xl font-bold font-mono text-white">Rp 0</div>
                            <ul className="space-y-1.5 text-xs text-foreground">
                              {(freePlan?.features && freePlan.features.length > 0
                                ? freePlan.features
                                : [
                                    'MySQL, MariaDB, SQLite connections',
                                    'Up to 3 open tabs',
                                    'Local storage with AES-256-GCM Vault',
                                  ]
                              ).map((feat) => (
                                <li key={feat} className="flex items-start gap-2">
                                  <Check className="size-3.5 text-success shrink-0 mt-0.5" />
                                  <span>{feat}</span>
                                </li>
                              ))}
                            </ul>
                            <button
                              type="button"
                              onClick={closePlanModal}
                              className="w-full py-2.5 rounded-xl text-xs font-semibold border border-border-strong bg-elevated/80 hover:bg-hover text-white transition-colors cursor-pointer"
                            >
                              Continue with Free
                            </button>
                          </div>
                        ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {visibleOptions.map(({ plan, planProducts, pr }) => {
                          const active = !isTrialVoucher && selectedPricing?.id === pr.id;
                          const isYearly = pr.billing_period === 'yearly';
                          const origPrice = Number(pr.original_price_per_seat || 0);
                          const discPrice = Number(pr.discounted_price_per_seat || 0);
                          const hasDiscount = origPrice > 0 && origPrice > discPrice;
                          const discountPct = hasDiscount
                            ? Math.round(pr.discount_percentage || ((origPrice - discPrice) / origPrice) * 100)
                            : 0;
                          const cardTitle =
                            plan.type?.toLowerCase() === 'pro' && planProducts.length <= 1
                              ? isYearly
                                ? 'Pro (Yearly)'
                                : 'Pro (Monthly)'
                              : plan.name;

                          return (
                            <button
                              key={pr.id}
                              type="button"
                              onClick={() => handleSelectPlanCard(pr)}
                              className={`relative p-4 rounded-2xl border text-left transition-all cursor-pointer flex flex-col justify-between gap-3.5 ${
                                active
                                  ? 'border-success bg-success/10 ring-1 ring-accent-emerald/40 shadow-md'
                                  : 'border-border bg-surface-alt hover:border-border-strong'
                              }`}
                            >
                              <div className="space-y-2.5">
                                <div className="flex items-start justify-between gap-2">
                                  <div>
                                    <div className="text-sm font-bold text-white flex items-center gap-1.5 flex-wrap">
                                      <span>{cardTitle}</span>
                                      {planProducts.length > 1 && (
                                        <span className="text-2xs font-semibold px-1.5 py-0.5 rounded bg-success/15 text-success border border-success/30">
                                          {planProducts.map((p) => (p === 'api' ? 'Koda API' : 'Koda DB')).join(' + ')}
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-label text-muted-foreground capitalize">
                                      {isYearly ? 'Yearly' : 'Monthly'}
                                    </div>
                                  </div>
                                  {isYearly ? (
                                    <span className="text-2xs font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-success/15 text-success border border-success/30 shrink-0">
                                      Best Value
                                    </span>
                                  ) : (
                                    hasDiscount && (
                                      <span className="text-2xs font-bold px-2 py-0.5 rounded-full bg-success/15 text-success border border-success/30 shrink-0">
                                        -{discountPct}%
                                      </span>
                                    )
                                  )}
                                </div>

                                <div className="pt-0.5">
                                  {hasDiscount && (
                                    <div className="text-label text-muted-foreground line-through font-mono">
                                      Rp {origPrice.toLocaleString('id-ID')}
                                    </div>
                                  )}
                                  <div className="flex items-baseline gap-1">
                                    <span className="text-xl font-extrabold text-success font-mono">
                                      Rp {discPrice.toLocaleString('id-ID')}
                                    </span>
                                    <span className="text-label text-muted-foreground">
                                      /{isYearly ? 'year' : 'month'}
                                    </span>
                                  </div>
                                </div>

                                <p className="text-label text-muted-foreground leading-relaxed">
                                  {isYearly
                                    ? 'Full Pro features billed yearly — save up to 2 months.'
                                    : 'All DB engines, unlimited tabs & E2E cloud sync billed monthly.'}
                                </p>

                                <ul className="space-y-1.5 pt-2 border-t border-border text-label text-foreground">
                                  <li className="flex items-start gap-2">
                                    <Check className="size-3.5 text-success shrink-0 mt-0.5" />
                                    <span>All 11 DB engines (Postgres, Mongo, Redis, ClickHouse, MSSQL, Oracle, Qdrant, ES)</span>
                                  </li>
                                  <li className="flex items-start gap-2">
                                    <Check className="size-3.5 text-success shrink-0 mt-0.5" />
                                    <span>Unlimited open tabs</span>
                                  </li>
                                  <li className="flex items-start gap-2">
                                    <Check className="size-3.5 text-success shrink-0 mt-0.5" />
                                    <span>Shared Pro status with Koda API &amp; E2E Sync</span>
                                  </li>
                                </ul>
                              </div>

                              <div className="pt-1 flex items-center gap-2 text-label font-semibold">
                                <span
                                  className={`size-4 rounded-full border flex items-center justify-center shrink-0 ${
                                    active
                                      ? 'border-accent-emerald bg-success/20'
                                      : 'border-border-strong'
                                  }`}
                                >
                                  {active && <span className="size-2 rounded-full bg-accent-emerald" />}
                                </span>
                                <span className={active ? 'text-success' : 'text-muted-foreground'}>
                                  {active ? 'Selected' : 'Choose This Plan'}
                                </span>
                              </div>
                            </button>
                          );
                        })}
                        </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* Voucher code */}
                  {planTab !== 'free' && selectedPricing && (
                    <div className="space-y-2 pt-2 border-t border-border">
                      <div className="flex gap-2">
                        <div className="relative flex-1">
                          <Tag className="absolute left-2.5 top-2.5 size-3.5 text-muted-foreground" />
                          <input
                            type="text"
                            value={voucherCode}
                            onChange={(e) => setVoucherCode(e.target.value.toUpperCase())}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void handleApplyVoucher();
                              }
                            }}
                            disabled={busy || Boolean(voucherResult?.valid)}
                            placeholder="Voucher code (optional)"
                            className="w-full rounded-lg border border-border bg-surface-alt pl-8 pr-2.5 py-2 text-xs font-mono uppercase text-white placeholder:text-neutral-tint focus:border-success focus:outline-hidden disabled:opacity-60"
                          />
                        </div>
                        {voucherResult?.valid ? (
                          <button
                            type="button"
                            onClick={() => {
                              setVoucherCode('');
                              setVoucherResult(null);
                              setError(null);
                            }}
                            className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive hover:bg-destructive/20 cursor-pointer shrink-0"
                          >
                            Delete
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={handleApplyVoucher}
                            disabled={busy || !voucherCode.trim()}
                            className="rounded-lg border border-border bg-elevated px-4 py-2 text-xs font-medium text-foreground hover:bg-surface-subtle cursor-pointer disabled:opacity-50 shrink-0"
                          >
                            Apply
                          </button>
                        )}
                      </div>
                      {voucherResult?.valid && (
                        <div className="rounded-lg border border-success/40 bg-success/10 px-3 py-2 text-xs text-success">
                          {isTrialVoucher ? (
                            <>
                              Voucher <b>{voucherResult.code || voucherCode.trim().toUpperCase()}</b> applied — Free{' '}
                              <b>{trialDays > 0 ? `${trialDays} days` : 'trial'}</b>
                            </>
                          ) : (
                            <>
                              Voucher <b>{voucherResult.code || voucherCode.trim().toUpperCase()}</b> applied (-Rp{' '}
                              {voucherDiscountAmount.toLocaleString('id-ID')})
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Categorized Payment Methods List (QRIS only when amount < 100,000) */}
                {planTab !== 'free' && !isTrialVoucher && selectedAmount > 0 && (
                  <div className="space-y-3 pt-2 border-t border-border">
                    <div className="flex items-center justify-between gap-2">
                      <label className="block text-xs font-semibold text-white">
                        Payment Method
                      </label>
                    </div>

                    {isLoadingMethods ? (
                      <div className="py-3 flex items-center gap-2 text-xs text-muted-foreground">
                        <Loader2 className="size-4 animate-spin text-success" />
                        <span>Loading payment methods...</span>
                      </div>
                    ) : categorizedMethods.length === 0 ? (
                      <p className="text-xs text-muted-foreground">No payment methods available.</p>
                    ) : (
                      <div className="space-y-3">
                        {categorizedMethods.map((group) => (
                          <div key={group.key} className="space-y-1.5">
                            <div className="text-label font-bold uppercase tracking-wider text-muted-foreground">
                              {group.label}
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2">
                              {group.items.map((pm) => {
                                const active = selectedMethod === pm.payment_method;
                                const feeNum = Number(pm.total_fee || 0);
                                return (
                                  <button
                                    key={pm.payment_method}
                                    type="button"
                                    onClick={() => setSelectedMethod(pm.payment_method)}
                                    className={`p-2 rounded-xl border text-left transition-all cursor-pointer flex items-center justify-between gap-1.5 ${
                                      active
                                        ? 'border-success bg-success/15 ring-1 ring-accent-emerald/30'
                                        : 'border-border bg-surface-alt hover:border-border-strong'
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
                                        <QrCode className="size-4 text-success shrink-0" />
                                      ) : group.key === 'va' ? (
                                        <Landmark className="size-4 text-success shrink-0" />
                                      ) : (
                                        <Wallet className="size-4 text-success shrink-0" />
                                      )}
                                      <div className="min-w-0">
                                        <div className="text-label font-semibold text-white leading-tight">
                                          {pm.payment_name}
                                        </div>
                                        {feeNum > 0 && (
                                          <div className="text-2xs text-muted-foreground font-mono">
                                            +Rp {feeNum.toLocaleString('id-ID')}
                                          </div>
                                        )}
                                      </div>
                                    </div>
                                    <span
                                      className={`size-4 rounded-full border flex items-center justify-center shrink-0 ${
                                        active
                                          ? 'border-accent-emerald bg-success/20'
                                          : 'border-border-strong'
                                      }`}
                                    >
                                      {active && (
                                        <span className="size-2 rounded-full bg-accent-emerald" />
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
                </div>

                {pendingPricing && (
                  <div
                    role="alertdialog"
                    aria-modal="true"
                    className="rounded-xl border border-accent-amber/45 bg-warning/10 p-3 space-y-2.5"
                  >
                    <p className="text-xs text-warning">
                      Selecting a plan will remove your applied voucher{' '}
                      <b>{voucherResult?.code || voucherCode.trim().toUpperCase()}</b>. Continue?
                    </p>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setPendingPricing(null)}
                        className="rounded-lg border border-border bg-elevated hover:bg-surface-subtle px-3 py-1.5 text-xs font-medium text-foreground cursor-pointer"
                      >
                        Keep Voucher
                      </button>
                      <button
                        type="button"
                        onClick={confirmSwitchPlan}
                        className="rounded-lg bg-warning hover:bg-warning px-3 py-1.5 text-xs font-semibold text-ink-inverse cursor-pointer"
                      >
                        Remove &amp; Select Plan
                      </button>
                    </div>
                  </div>
                )}

                {/* Summary & submit (single-column matching koda-term) */}
                {planTab !== 'free' && selectedPricing && (
                  <div className="border-t border-border pt-3 space-y-3">
                    {isTrialVoucher ? (
                      <div className="flex items-center justify-between gap-2 text-sm font-bold">
                        <span className="text-white">Free Trial</span>
                        <span className="text-success">
                          Free {trialDays > 0 ? `${trialDays} days` : 'trial'}
                        </span>
                      </div>
                    ) : (
                      <>
                        <div className="space-y-1.5 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-muted-foreground">Subtotal</span>
                            <span className="font-mono text-foreground">
                              Rp {(hasDirectDiscount ? baseAmount : originalPrice || baseAmount).toLocaleString('id-ID')}
                            </span>
                          </div>
                          {voucherDiscountAmount > 0 && (
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-muted-foreground">Voucher discount</span>
                              <span className="font-mono text-success">
                                -Rp {voucherDiscountAmount.toLocaleString('id-ID')}
                              </span>
                            </div>
                          )}
                          {paymentFee > 0 && (
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-muted-foreground">Payment fee</span>
                              <span className="font-mono text-foreground">
                                +Rp {paymentFee.toLocaleString('id-ID')}
                              </span>
                            </div>
                          )}
                        </div>
                        <div className="pt-2 border-t border-dashed border-border flex items-center justify-between gap-2 text-sm font-bold">
                          <span className="text-white">Total</span>
                          <span className="font-mono text-success">
                            Rp {grandTotal.toLocaleString('id-ID')}
                          </span>
                        </div>
                      </>
                    )}

                    <div className="flex items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={closePlanModal}
                        className="rounded-lg border border-border bg-elevated hover:bg-surface-subtle px-4 py-2 text-xs font-medium text-foreground cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={handleCheckout}
                        disabled={busy || !selectedPricing || (selectedAmount > 0 && !selectedMethod)}
                        className="flex items-center justify-center gap-2 rounded-lg bg-success hover:bg-accent-emerald-strong px-5 py-2 text-xs font-semibold text-ink-inverse cursor-pointer disabled:opacity-50"
                      >
                        {busy && <Loader2 className="size-3.5 animate-spin" />}
                        {isTrialVoucher
                          ? 'Activate Free Trial'
                          : selectedAmount <= 0
                            ? 'Activate Plan'
                            : 'Continue to Payment'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )
          )}
        </div>
      </Dialog>
  );
};
