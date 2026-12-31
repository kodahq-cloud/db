import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Dialog } from '../../../../../core/ui';
import {
  LuCheck as Check,
  LuChevronLeft as ChevronLeft,
  LuChevronRight as ChevronRight,
  LuChevronsLeft as ChevronsLeft,
  LuChevronsRight as ChevronsRight,
  LuCopy as Copy,
  LuExternalLink as ExternalLink,
  LuLoaderCircle as Loader2,
  LuReceipt as Receipt,
  LuRefreshCw as RefreshCw,
  LuSearch as Search,
  LuSlidersHorizontal as SlidersHorizontal,
  LuX as X,
  LuCircleX as XCircle,
} from 'react-icons/lu';
import {
  authApi,
  Invoice,
  PaymentTransactionResponse,
} from '../../services/authApi';
import { useAuthStore } from '../../stores/useAuthStore';
import { useI18n } from '../../utils/i18n';
import { isUserExpired, isUserProActive } from '../../utils/plan';
import { QrCodeImage } from '../QrCodeImage';

type InvoiceStatus = 'paid' | 'pending' | 'cancelled' | 'failed';

const ALL_STATUSES: { value: InvoiceStatus; labelKey: string; defaultLabel: string; dotClass: string }[] = [
  { value: 'paid', labelKey: 'invoices.statusPaid', defaultLabel: 'Paid', dotClass: 'bg-success' },
  { value: 'pending', labelKey: 'invoices.statusPending', defaultLabel: 'Pending', dotClass: 'bg-warning animate-pulse' },
  { value: 'cancelled', labelKey: 'invoices.statusCancelled', defaultLabel: 'Cancelled', dotClass: 'bg-destructive' },
  { value: 'failed', labelKey: 'invoices.statusFailed', defaultLabel: 'Failed', dotClass: 'bg-destructive' },
];

function formatDate(dateStr?: string): string {
  if (!dateStr) return '-';
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    return d.toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return dateStr;
  }
}

function formatAmount(amount: number): string {
  if (!amount || amount === 0) return 'Free';
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(amount);
}

function formatPlanLabel(inv: Invoice, t: (k: string, fb?: string) => string): string {
  if (inv.plan_id?.toLowerCase().includes('enterprise')) {
    return `${inv.seats || 1} seats`;
  }
  if (
    inv.billing_period === 'yearly' ||
    inv.plan_pricing_id === 'plan_pro_yearly' ||
    inv.plan_id === 'plan_pro_yearly'
  ) {
    return t('subscription.proYearlyName', 'Pro (Yearly)');
  }
  if (inv.billing_period === 'monthly' || inv.plan_pricing_id === 'plan_pro_monthly') {
    return t('subscription.proMonthlyName', 'Pro (Monthly)');
  }
  if (inv.plan_id === 'plan_free') return 'Free';
  return 'Pro';
}

function renderStatusBadge(status: string, t: (k: string, fb?: string) => string) {
  const lower = (status || '').toLowerCase();
  switch (lower) {
    case 'paid':
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-success/10 text-success border border-success/20 font-mono text-label font-bold">
          <span className="size-1.5 rounded-full bg-success" />
          {t('invoices.statusPaid', 'Paid')}
        </span>
      );
    case 'pending':
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-warning/10 text-warning border border-warning/20 font-mono text-label font-bold">
          <span className="size-1.5 rounded-full bg-warning animate-pulse" />
          {t('invoices.statusPending', 'Pending')}
        </span>
      );
    case 'cancelled':
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-destructive/10 text-destructive border border-destructive/20 font-mono text-label font-bold">
          <span className="size-1.5 rounded-full bg-destructive" />
          {t('invoices.statusCancelled', 'Cancelled')}
        </span>
      );
    case 'failed':
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-destructive/10 text-destructive border border-destructive/20 font-mono text-label font-bold">
          <span className="size-1.5 rounded-full bg-destructive" />
          {t('invoices.statusFailed', 'Failed')}
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-elevated text-muted-foreground border border-border font-mono text-label font-medium uppercase">
          {status || 'Unknown'}
        </span>
      );
  }
}

export const InvoicesModal: React.FC = () => {
  const { t } = useI18n();
  const isOpen = useAuthStore((s) => s.isInvoicesModalOpen);
  const closeInvoicesModal = useAuthStore((s) => s.closeInvoicesModal);
  const openPlanModal = useAuthStore((s) => s.openPlanModal);
  const user = useAuthStore((s) => s.user);
  const setUser = useAuthStore((s) => s.setUser);
  const userProActive = isUserProActive(user);
  const userProExpired = isUserExpired(user);

  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(10);
  const [selectedStatuses, setSelectedStatuses] = useState<InvoiceStatus[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);

  // Detail & payment flow (matches koda-api InvoicesView)
  const [selectedInvoice, setSelectedInvoice] = useState<Invoice | null>(null);
  const [paymentTx, setPaymentTx] = useState<PaymentTransactionResponse | null>(null);
  const [isLoadingPayment, setIsLoadingPayment] = useState(false);
  const [isCheckingPayment, setIsCheckingPayment] = useState(false);
  const [cancellingInvoiceId, setCancellingInvoiceId] = useState<string | null>(null);
  const [copiedVA, setCopiedVA] = useState(false);
  const [modalMessage, setModalMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchQuery.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const syncCurrentUser = useCallback(async () => {
    try {
      const updated = await authApi.getCurrentUser();
      if (updated) setUser(updated);
    } catch {
      // ignore silently
    }
  }, [setUser]);

  const loadInvoices = useCallback(async () => {
    setLoading(true);
    setError(null);
    const statusesToSend =
      selectedStatuses.length === 0 || selectedStatuses.length === ALL_STATUSES.length
        ? []
        : selectedStatuses;
    try {
      const res = await authApi.listInvoices(page, limit, statusesToSend, debouncedSearch);
      const list = res?.invoices || [];
      setInvoices(list);
      setTotal(res?.total || 0);
      if (!userProActive && list.some((inv) => (inv.status || '').toLowerCase() === 'paid')) {
        void syncCurrentUser();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('invoices.fetchError', 'Failed to load invoices.'));
      setInvoices([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, [page, limit, selectedStatuses, debouncedSearch, userProActive, syncCurrentUser, t]);

  useEffect(() => {
    if (!isOpen) return;
    setSelectedInvoice(null);
    setPaymentTx(null);
    setModalMessage(null);
    setError(null);
    void loadInvoices();
  }, [isOpen, loadInvoices]);

  if (!isOpen) return null;

  const handleOpenInvoice = async (inv: Invoice) => {
    setSelectedInvoice(inv);
    setPaymentTx(null);
    setModalMessage(null);
    setCopiedVA(false);

    if ((inv.status || '').toLowerCase() === 'pending') {
      const defaultMethod = inv.payment_method || 'BC';
      setIsLoadingPayment(true);
      try {
        const tx = await authApi.createPaymentTransaction(inv.id, defaultMethod);
        if (tx) {
          setPaymentTx(tx);
        }
      } catch (err) {
        console.warn('Could not auto-fetch payment transaction:', err);
      } finally {
        setIsLoadingPayment(false);
      }
    }
  };

  const handleCheckStatus = async () => {
    if (!selectedInvoice?.id) return;
    setIsCheckingPayment(true);
    setModalMessage(null);
    try {
      const res = await authApi.checkPaymentStatus(selectedInvoice.id);
      if (res?.is_paid) {
        setModalMessage({
          type: 'success',
          text: t('workspace.paymentSuccess', 'Payment confirmed and subscription updated!'),
        });
        setSelectedInvoice((prev) => (prev ? { ...prev, status: 'paid' } : null));
        void loadInvoices();
        await syncCurrentUser();
      } else {
        setModalMessage({
          type: 'error',
          text: t('invoices.paymentPending', 'Payment has not been confirmed by the payment gateway yet.'),
        });
      }
    } catch (err) {
      setModalMessage({
        type: 'error',
        text: err instanceof Error ? err.message : t('invoices.checkStatusError', 'Failed to check payment status.'),
      });
    } finally {
      setIsCheckingPayment(false);
    }
  };

  const handleCancelInvoice = async (invoiceId: string) => {
    if (!invoiceId || cancellingInvoiceId) return;
    setCancellingInvoiceId(invoiceId);
    setModalMessage(null);
    try {
      await authApi.cancelInvoice(invoiceId);
      setInvoices((prev) =>
        prev.map((inv) => (inv.id === invoiceId ? { ...inv, status: 'cancelled' } : inv))
      );
      if (selectedInvoice?.id === invoiceId) {
        setSelectedInvoice((prev) => (prev ? { ...prev, status: 'cancelled' } : null));
        setPaymentTx(null);
      }
      await loadInvoices();
    } catch (err) {
      const msg = err instanceof Error ? err.message : t('invoices.cancelError', 'Failed to cancel invoice.');
      if (selectedInvoice?.id === invoiceId) {
        setModalMessage({ type: 'error', text: msg });
      } else {
        setError(msg);
      }
    } finally {
      setCancellingInvoiceId(null);
    }
  };

  const handleCopyVA = (va: string) => {
    navigator.clipboard.writeText(va);
    setCopiedVA(true);
    setTimeout(() => setCopiedVA(false), 2500);
  };

  const handleToggleStatus = (status: InvoiceStatus) => {
    setSelectedStatuses((prev) =>
      prev.includes(status) ? prev.filter((s) => s !== status) : [...prev, status]
    );
    setPage(1);
  };

  const handleToggleSelectAll = () => {
    if (selectedStatuses.length === ALL_STATUSES.length) {
      setSelectedStatuses([]);
    } else {
      setSelectedStatuses(ALL_STATUSES.map((s) => s.value));
    }
    setPage(1);
  };

  const isAllChecked = selectedStatuses.length === ALL_STATUSES.length;
  const isPartiallyChecked = selectedStatuses.length > 0 && selectedStatuses.length < ALL_STATUSES.length;

  const getDropdownLabel = () => {
    if (selectedStatuses.length === 0 || selectedStatuses.length === ALL_STATUSES.length) {
      return `${t('invoices.filterStatus', 'Status')}: ${t('invoices.allStatuses', 'All')}`;
    }
    if (selectedStatuses.length === 1) {
      const match = ALL_STATUSES.find((s) => s.value === selectedStatuses[0]);
      return `${t('invoices.filterStatus', 'Status')}: ${match ? t(match.labelKey, match.defaultLabel) : selectedStatuses[0]}`;
    }
    return `${t('invoices.filterStatus', 'Status')} (${selectedStatuses.length})`;
  };

  const totalPages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.min(page, totalPages);
  const startRecord = total === 0 ? 0 : (safePage - 1) * limit + 1;
  const endRecord = Math.min(safePage * limit, total);

  return (
    <Dialog
      open={isOpen}
      onClose={closeInvoicesModal}
      closeOnBackdrop={false}
      overlayClassName="z-50 bg-black/70 backdrop-blur-sm"
      className="w-full max-w-5xl max-h-[88vh] rounded-2xl border border-border bg-surface shadow-2xl"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-6 py-4 border-b border-border shrink-0">
        <div className="flex items-center gap-2.5">
          <div className="size-8 rounded-lg bg-primary/15 border border-primary/30 flex items-center justify-center">
            <Receipt className="size-4 text-primary" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-foreground">
              {selectedInvoice
                ? `Invoice #${selectedInvoice.id.slice(0, 8)}...`
                : t('invoices.overview', 'Invoices & Billing History')}
            </h2>
            <p className="text-xs text-muted-foreground">
              {selectedInvoice
                ? `ID: ${selectedInvoice.id}`
                : t('invoices.overviewDesc', 'Real-time online invoice history for your account.')}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {!selectedInvoice && (
            <button
              type="button"
              disabled={loading}
              onClick={() => {
                void loadInvoices();
                void syncCurrentUser();
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-elevated px-3 py-1.5 text-xs text-foreground hover:bg-hover cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`size-3.5 ${loading ? 'animate-spin text-primary' : ''}`} />
              {t('common.refresh', 'Refresh')}
            </button>
          )}
          <button
            type="button"
            onClick={closeInvoicesModal}
            className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-hover cursor-pointer"
          >
            <X className="size-4" />
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="p-6 space-y-4 overflow-y-auto flex-1">
        {selectedInvoice ? (
          <div className="space-y-4">
            {modalMessage && (
              <div
                className={`p-3 rounded-xl border text-xs ${
                  modalMessage.type === 'success'
                    ? 'bg-success/15 border-success/30 text-success'
                    : 'bg-destructive/10 border-destructive/30 text-destructive'
                }`}
              >
                {modalMessage.text}
              </div>
            )}

            {/* Invoice Summary Card */}
            <div className="p-4 rounded-xl bg-surface-alt border border-border grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
              <div>
                <span className="text-2xs text-muted-foreground uppercase tracking-wider block">
                  {t('invoices.colTypePlan', 'Type / Plan')}
                </span>
                <span className="font-bold text-foreground capitalize">
                  {selectedInvoice.type || 'Subscription'}
                </span>
                {selectedInvoice.voucher_code && (
                  <span className="text-2xs text-success font-mono block mt-0.5">
                    {t('invoices.voucher', 'Voucher')}: {selectedInvoice.voucher_code}
                  </span>
                )}
              </div>
              <div>
                <span className="text-2xs text-muted-foreground uppercase tracking-wider block">
                  {t('invoices.colTotal', 'Total Amount')}
                </span>
                <span className="font-bold text-primary text-sm font-mono block">
                  {formatAmount(selectedInvoice.total_amount)}
                </span>
              </div>
              <div>
                <span className="text-2xs text-muted-foreground uppercase tracking-wider block">
                  {t('invoices.colPaymentMethod', 'Payment Method')}
                </span>
                <span className="font-bold text-foreground block">
                  {selectedInvoice.payment_method || '-'}
                </span>
              </div>
              <div>
                <span className="text-2xs text-muted-foreground uppercase tracking-wider block">
                  {t('invoices.colDate', 'Issue Date')}
                </span>
                <span className="text-foreground font-medium block">
                  {formatDate(selectedInvoice.created_at)}
                </span>
              </div>
              <div>
                <span className="text-2xs text-muted-foreground uppercase tracking-wider block">
                  {t('invoices.colStatus', 'Status')}
                </span>
                <div className="mt-0.5">{renderStatusBadge(selectedInvoice.status, t)}</div>
              </div>
            </div>

            {/* State Panels */}
            {(selectedInvoice.status || '').toLowerCase() === 'paid' ? (
              <div className="p-5 rounded-2xl bg-success/10 border border-success/30 text-center space-y-2">
                <h4 className="text-base font-bold text-success">{t('invoices.paidTitle', 'Invoice Paid')}</h4>
                <p className="text-xs text-success/80">
                  {t('invoices.paidProDesc', 'Payment verified. Your Pro subscription is now active.')}
                </p>
                {selectedInvoice.paid_at && (
                  <p className="text-label text-muted-foreground font-mono">
                    {t('invoices.paidAt', 'Paid At')}: {formatDate(selectedInvoice.paid_at)}
                  </p>
                )}
              </div>
            ) : (selectedInvoice.status || '').toLowerCase() === 'pending' ? (
              <div className="p-5 rounded-2xl bg-surface-alt border border-border space-y-4">
                {isLoadingPayment ? (
                  <div className="py-8 flex flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
                    <Loader2 className="size-6 animate-spin text-primary" />
                    <span>{t('invoices.loadingPayment', 'Loading payment details...')}</span>
                  </div>
                ) : (
                  <>
                    {paymentTx?.va_number && (
                      <div className="space-y-2">
                        <label className="block text-xs font-semibold text-foreground uppercase tracking-wider">
                          {t('workspace.vaNumber', 'Virtual Account Number')}
                        </label>
                        <div className="flex items-center justify-between p-4 rounded-xl bg-background border border-primary/40">
                          <span className="text-xl font-mono font-black text-foreground tracking-wider">
                            {paymentTx.va_number}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCopyVA(paymentTx.va_number)}
                            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold bg-primary text-white hover:bg-primary-hover cursor-pointer"
                          >
                            {copiedVA ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                            {copiedVA ? t('workspace.copiedVA', 'Copied!') : t('workspace.copyVA', 'Copy')}
                          </button>
                        </div>
                      </div>
                    )}

                    {paymentTx?.qr_string && (
                      <div className="space-y-2 text-center p-4 rounded-xl bg-background border border-border">
                        <span className="block text-xs font-semibold text-foreground uppercase tracking-wider mb-2">
                          {t('workspace.scanQRIS', 'Scan QRIS to Pay')}
                        </span>
                        <QrCodeImage qrString={paymentTx.qr_string} />
                      </div>
                    )}

                    {(paymentTx?.payment_url || selectedInvoice.payment_url) && (
                      <a
                        href={paymentTx?.payment_url || selectedInvoice.payment_url}
                        target="_blank"
                        rel="noreferrer"
                        className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-xs font-bold bg-elevated hover:bg-hover border border-border text-foreground cursor-pointer"
                      >
                        <ExternalLink className="size-4" />
                        <span>{t('workspace.openPaymentPage', 'Open Payment Page')}</span>
                      </a>
                    )}

                    <div className="pt-3 border-t border-border flex items-center justify-between text-xs">
                      <span className="text-muted-foreground text-label">
                        {t('invoices.waitingConfirmation', 'Waiting for payment confirmation...')}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCheckStatus()}
                        disabled={isCheckingPayment}
                        className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg font-semibold text-primary hover:bg-primary/10 cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw className={`size-3.5 ${isCheckingPayment ? 'animate-spin' : ''}`} />
                        <span>{t('workspace.checkStatus', 'Check Payment Status')}</span>
                      </button>
                    </div>
                  </>
                )}
              </div>
            ) : (selectedInvoice.status || '').toLowerCase() === 'cancelled' ? (
              <div className="p-5 rounded-2xl bg-destructive/10 border border-destructive/30 text-center space-y-2">
                <XCircle className="size-10 text-destructive mx-auto" />
                <h4 className="text-base font-bold text-destructive">
                  {t('invoices.cancelledTitle', 'Invoice Cancelled')}
                </h4>
                <p className="text-xs text-muted-foreground">
                  {t('invoices.cancelledDesc', 'This invoice has been cancelled and does not need to be paid.')}
                </p>
              </div>
            ) : null}

            {/* Detail Footer Actions */}
            <div className="flex items-center justify-between gap-2 pt-3 border-t border-border">
              <div>
                {(selectedInvoice.status || '').toLowerCase() === 'pending' && (
                  <button
                    type="button"
                    disabled={cancellingInvoiceId === selectedInvoice.id}
                    onClick={() => void handleCancelInvoice(selectedInvoice.id)}
                    className="px-4 py-2 rounded-xl text-xs font-semibold text-destructive hover:bg-destructive/10 border border-destructive/30 cursor-pointer disabled:opacity-50"
                  >
                    {cancellingInvoiceId === selectedInvoice.id
                      ? t('common.cancelling', 'Cancelling...')
                      : t('invoices.cancelInvoice', 'Cancel Invoice')}
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedInvoice(null);
                  setPaymentTx(null);
                  setModalMessage(null);
                }}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-elevated hover:bg-hover border border-border text-foreground cursor-pointer"
              >
                {t('common.back', 'Back')}
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Plan Banner (matches koda-api InvoicesView) */}
            <div className="p-4 rounded-xl bg-surface-alt border border-border flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border bg-primary/10 text-primary border-primary/20">
                    {userProActive
                      ? t('subscription.proActive', 'Pro Plan')
                      : userProExpired
                        ? t('subscription.proExpired', 'Pro Expired (Locked)')
                        : t('subscription.freeOffline', 'Free (Offline)')}
                  </span>
                  {(user?.db_subscription_end_at || user?.subscription_end_at) && (
                    <span className="text-xs text-muted-foreground">
                      {userProExpired ? 'Expired on ' : 'Valid until '}
                      {new Date(user.db_subscription_end_at || user.subscription_end_at || '').toLocaleDateString()}
                    </span>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  {userProActive
                    ? t('subscription.proDesc', 'Cloud sync, unlimited workspaces, and Pro features are active for your account.')
                    : userProExpired
                      ? t('subscription.expiredDesc', 'Your Pro subscription has ended. Renew Pro to unlock cloud sync and all Pro features.')
                      : t('subscription.freeDesc', 'You are on the Free offline plan. Upgrade to Pro to unlock cloud sync and Pro features.')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  closeInvoicesModal();
                  openPlanModal();
                }}
                className="shrink-0 px-3.5 py-1.5 rounded-lg bg-primary hover:bg-primary-hover text-white text-xs font-bold transition-colors cursor-pointer"
              >
                {userProActive
                  ? t('subscription.renewPro', 'Extend Pro')
                  : userProExpired
                    ? t('subscription.renewProNow', 'Renew Pro')
                    : t('subscription.upgradePro', 'Upgrade to Pro')}
              </button>
            </div>

            {error && (
              <div className="p-3 bg-destructive/10 border border-destructive/30 rounded-lg flex items-center justify-between text-destructive text-xs">
                <p className="font-medium">{error}</p>
                <button
                  type="button"
                  onClick={() => void loadInvoices()}
                  className="text-label font-semibold px-2.5 py-1 bg-destructive/20 hover:bg-destructive/30 rounded cursor-pointer"
                >
                  {t('common.retry', 'Retry')}
                </button>
              </div>
            )}

            {/* Toolbar: Debounced Search + Multi-Select Status Filter */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
              <div className="relative flex-1 min-w-[220px]">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground" />
                <input
                  type="text"
                  placeholder={t('invoices.searchPlaceholder', 'Search by invoice ID or voucher...')}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-8 pr-7 py-1.5 bg-surface-alt border border-border rounded-md text-xs text-foreground placeholder:text-muted-foreground focus:outline-hidden focus:border-primary"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    <X className="size-3.5" />
                  </button>
                )}
              </div>

              <div className="relative shrink-0" ref={dropdownRef}>
                <button
                  type="button"
                  onClick={() => setIsDropdownOpen((prev) => !prev)}
                  className={`flex items-center gap-2 px-3 py-1.5 rounded-md border text-xs font-medium transition-all cursor-pointer ${
                    isPartiallyChecked
                      ? 'bg-primary/10 border-primary/40 text-primary'
                      : 'bg-surface-alt border-border text-foreground hover:bg-hover'
                  }`}
                >
                  <SlidersHorizontal className="size-3.5 text-muted-foreground" />
                  <span>{getDropdownLabel()}</span>
                  {isPartiallyChecked && <span className="size-1.5 rounded-full bg-primary shrink-0" />}
                </button>

                {isDropdownOpen && (
                  <div className="absolute right-0 mt-1.5 w-56 bg-elevated border border-border rounded-xl shadow-xl z-30 py-2 divide-y divide-border">
                    <div className="px-3 pb-2 flex items-center justify-between">
                      <span className="text-label font-semibold text-muted-foreground uppercase tracking-wider">
                        {t('invoices.statusFilter', 'Status Filter')}
                      </span>
                      <button
                        type="button"
                        onClick={handleToggleSelectAll}
                        className="text-label font-medium text-primary hover:underline cursor-pointer"
                      >
                        {isAllChecked ? t('invoices.deselectAll', 'Deselect All') : t('invoices.selectAll', 'Select All')}
                      </button>
                    </div>
                    <div className="py-1.5 px-1 space-y-0.5">
                      {ALL_STATUSES.map((status) => {
                        const checked = selectedStatuses.includes(status.value);
                        return (
                          <label
                            key={status.value}
                            className="flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg hover:bg-hover cursor-pointer text-xs select-none"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => handleToggleStatus(status.value)}
                              className="size-3.5 rounded border-border accent-primary cursor-pointer"
                            />
                            <span className={`size-2 rounded-full ${status.dotClass} shrink-0`} />
                            <span className="flex-1 text-foreground font-medium capitalize">
                              {t(status.labelKey, status.defaultLabel)}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                    {isPartiallyChecked && (
                      <div className="pt-2 px-3 flex items-center justify-between text-label">
                        <span className="text-muted-foreground">{selectedStatuses.length} selected</span>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedStatuses([]);
                            setPage(1);
                          }}
                          className="text-destructive hover:underline font-medium cursor-pointer"
                        >
                          {t('common.clear', 'Clear')}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* 8-Column Table (matches koda-api InvoicesView) */}
            <div className="border border-border rounded-lg bg-surface-alt overflow-hidden flex flex-col">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-border bg-elevated/60">
                      <th className="px-4 py-2.5 text-label text-muted-foreground font-medium uppercase tracking-wider">
                        {t('invoices.colId', 'Invoice ID')}
                      </th>
                      <th className="px-4 py-2.5 text-label text-muted-foreground font-medium uppercase tracking-wider">
                        {t('invoices.colDate', 'Date')}
                      </th>
                      <th className="px-4 py-2.5 text-label text-muted-foreground font-medium uppercase tracking-wider">
                        {t('invoices.colType', 'Type')}
                      </th>
                      <th className="px-4 py-2.5 text-label text-muted-foreground font-medium uppercase tracking-wider">
                        {t('invoices.colPlan', 'Plan')}
                      </th>
                      <th className="px-4 py-2.5 text-label text-muted-foreground font-medium uppercase tracking-wider">
                        {t('invoices.colAmount', 'Amount')}
                      </th>
                      <th className="px-4 py-2.5 text-label text-muted-foreground font-medium uppercase tracking-wider">
                        {t('invoices.colPaymentMethod', 'Payment Method')}
                      </th>
                      <th className="px-4 py-2.5 text-label text-muted-foreground font-medium uppercase tracking-wider">
                        {t('invoices.colStatus', 'Status')}
                      </th>
                      <th className="px-4 py-2.5 text-label text-muted-foreground font-medium uppercase tracking-wider text-right">
                        {t('invoices.colAction', 'Action')}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/50">
                    {loading ? (
                      <tr>
                        <td colSpan={8} className="px-4 py-12 text-center text-muted-foreground">
                          <div className="flex flex-col items-center justify-center gap-2">
                            <Loader2 className="size-5 text-primary animate-spin" />
                            <p className="text-xs font-medium">{t('common.loading', 'Loading invoices...')}</p>
                          </div>
                        </td>
                      </tr>
                    ) : invoices.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="px-4 py-12 text-center text-muted-foreground">
                          <div className="flex flex-col items-center justify-center gap-1.5">
                            <Receipt className="size-8 text-muted-foreground/40" />
                            <p className="text-xs font-semibold text-foreground">
                              {t('invoices.noInvoices', 'No invoices found')}
                            </p>
                            {(isPartiallyChecked || searchQuery) && (
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedStatuses([]);
                                  setSearchQuery('');
                                  setPage(1);
                                }}
                                className="mt-1 text-label font-semibold text-primary hover:underline cursor-pointer"
                              >
                                {t('invoices.clearFilters', 'Clear all filters')}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ) : (
                      invoices.map((inv) => {
                        const isPending = (inv.status || '').toLowerCase() === 'pending';
                        return (
                          <tr
                            key={inv.id}
                            onClick={() => void handleOpenInvoice(inv)}
                            className="hover:bg-hover/60 transition-colors cursor-pointer group"
                          >
                            <td className="px-4 py-3 text-foreground font-mono text-xs font-semibold group-hover:text-primary transition-colors">
                              {inv.id}
                            </td>
                            <td className="px-4 py-3 text-muted-foreground text-xs whitespace-nowrap">
                              {formatDate(inv.created_at)}
                            </td>
                            <td className="px-4 py-3 text-foreground text-xs font-medium capitalize">
                              {inv.type || 'Subscription'}
                            </td>
                            <td className="px-4 py-3 text-muted-foreground font-mono text-xs">
                              <div>{formatPlanLabel(inv, t)}</div>
                              {inv.voucher_code && (
                                <div className="text-2xs text-success font-mono mt-0.5">
                                  {t('invoices.voucher', 'Voucher')}: {inv.voucher_code}
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-3 text-foreground font-mono text-xs font-semibold whitespace-nowrap">
                              {formatAmount(inv.total_amount)}
                            </td>
                            <td className="px-4 py-3 text-foreground text-xs font-medium">
                              {inv.payment_method || '-'}
                            </td>
                            <td className="px-4 py-3">{renderStatusBadge(inv.status, t)}</td>
                            <td className="px-4 py-3 text-right whitespace-nowrap">
                              <div className="inline-flex items-center justify-end gap-1.5">
                                {isPending && (
                                  <button
                                    type="button"
                                    disabled={cancellingInvoiceId === inv.id}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void handleCancelInvoice(inv.id);
                                    }}
                                    className="inline-flex items-center gap-1 text-label font-semibold text-destructive hover:bg-destructive/15 border border-destructive/30 px-2.5 py-1 rounded-lg cursor-pointer disabled:opacity-50"
                                  >
                                    {cancellingInvoiceId === inv.id ? '...' : t('common.cancel', 'Cancel')}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleOpenInvoice(inv);
                                  }}
                                  className="inline-flex items-center gap-1 text-label font-semibold text-primary hover:underline cursor-pointer bg-primary/10 hover:bg-primary/20 px-2.5 py-1 rounded-lg"
                                >
                                  {isPending ? t('invoices.payNow', 'Pay Now') : t('invoices.viewReceipt', 'View Details')}
                                  <ChevronRight className="size-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* Pagination Footer (5 / 10 / 20 / 50) */}
              <div className="px-4 py-3 border-t border-border flex flex-col sm:flex-row items-center justify-between gap-3 bg-surface">
                <div className="flex items-center gap-3 text-xs text-muted-foreground">
                  <span>
                    Showing <strong className="text-foreground font-mono">{startRecord}</strong> to{' '}
                    <strong className="text-foreground font-mono">{endRecord}</strong> of{' '}
                    <strong className="text-foreground font-mono">{total}</strong> invoices
                  </span>
                  <div className="flex items-center gap-1.5">
                    <span>{t('invoices.perPage', 'Per page')}:</span>
                    <select
                      value={limit}
                      onChange={(e) => {
                        setLimit(Number(e.target.value));
                        setPage(1);
                      }}
                      className="bg-surface-alt border border-border rounded px-2 py-0.5 text-xs text-foreground focus:outline-hidden focus:border-primary cursor-pointer"
                    >
                      <option value={5}>5</option>
                      <option value={10}>10</option>
                      <option value={20}>20</option>
                      <option value={50}>50</option>
                    </select>
                  </div>
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setPage(1)}
                    disabled={safePage <= 1 || loading}
                    className="p-1 rounded border border-border hover:bg-hover text-muted-foreground disabled:opacity-40 cursor-pointer"
                    title="First Page"
                  >
                    <ChevronsLeft className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    disabled={safePage <= 1 || loading}
                    className="p-1 rounded border border-border hover:bg-hover text-muted-foreground disabled:opacity-40 cursor-pointer"
                    title={t('invoices.prev', 'Previous Page')}
                  >
                    <ChevronLeft className="size-3.5" />
                  </button>
                  <span className="px-2.5 py-0.5 text-xs font-mono text-foreground font-medium bg-elevated rounded border border-border">
                    {t('invoices.page', 'Page')} {safePage} {t('invoices.of', 'of')} {totalPages}
                  </span>
                  <button
                    type="button"
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    disabled={safePage >= totalPages || loading}
                    className="p-1 rounded border border-border hover:bg-hover text-muted-foreground disabled:opacity-40 cursor-pointer"
                    title={t('invoices.next', 'Next Page')}
                  >
                    <ChevronRight className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setPage(totalPages)}
                    disabled={safePage >= totalPages || loading}
                    className="p-1 rounded border border-border hover:bg-hover text-muted-foreground disabled:opacity-40 cursor-pointer"
                    title="Last Page"
                  >
                    <ChevronsRight className="size-3.5" />
                  </button>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
};
