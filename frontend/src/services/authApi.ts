import { Call } from '@wailsio/runtime';

export interface KodaUser {
  id: string;
  email: string;
  name: string;
  public_key?: string;
  encrypted_private_key?: string;
  email_verified?: boolean;
  is_guest?: boolean;
  timezone?: string;
  language?: string;
  theme?: string;
  plan?: string;
  current_period_start?: string | null;
  subscription_end_at?: string | null;
  db_plan?: string;
  db_current_period_start?: string | null;
  db_subscription_end_at?: string | null;
  created_at?: string;
  has_password?: boolean;
}

export interface AuthTokens {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
}

export interface AuthResponse {
  user: KodaUser;
  tokens: AuthTokens;
  key_status?: string;
  recovery_code?: string;
  is_new_user?: boolean;
}

export interface DeviceApprovalInfo {
  id: string;
  device_name: string;
  temp_public_key: string;
  verification_code: string;
  status: string;
  encrypted_payload?: string;
  created_at: string;
  expires_at: string;
}

export interface PlanPricing {
  id: string;
  plan_id: string;
  billing_period: string;
  duration_days: number;
  original_price_per_seat: number;
  discounted_price_per_seat: number;
  discount_percentage: number;
  currency: string;
}

export interface SubscriptionPlan {
  id: string;
  name: string;
  type: string;
  min_seats: number;
  max_seats: number;
  included_seats: number;
  features: string[];
  pricings: PlanPricing[];
}

export interface VoucherValidation {
  valid: boolean;
  message: string;
  voucher_id?: string;
  code?: string;
  description?: string;
  discount_type?: string;
  discount_value?: number;
  original_amount: number;
  discount_amount: number;
  final_amount: number;
  trial_days?: number;
}

export interface Invoice {
  id: string;
  plan_id?: string;
  plan_pricing_id?: string;
  billing_period?: string;
  product?: string;
  type: string;
  seats: number;
  price: number;
  total_amount: number;
  status: string;
  payment_method?: string;
  voucher_code?: string;
  discount_amount: number;
  created_at: string;
}

export interface InvoiceListResponse {
  invoices: Invoice[];
  total: number;
  page: number;
  limit: number;
}

export interface PaymentFeeItem {
  payment_method: string;
  payment_name: string;
  payment_image: string;
  total_fee: string;
}

export interface PaymentTransactionResponse {
  reference: string;
  payment_url: string;
  va_number: string;
  qr_string: string;
  amount: string;
  status_code: string;
  status_message: string;
}

export interface PaymentStatusResponse {
  invoice_id: string;
  status: string;
  amount: string;
  status_code: string;
  status_message: string;
  is_paid: boolean;
}

const svc = 'github.com/kodahq-cloud/db/internal/services.AuthService';

export const authApi = {
  getCurrentUser: (): Promise<KodaUser> => Call.ByName(`${svc}.GetCurrentUser`),
  login: (email: string, password: string): Promise<AuthResponse> =>
    Call.ByName(`${svc}.Login`, email, password),
  register: (name: string, email: string, password: string): Promise<AuthResponse> =>
    Call.ByName(`${svc}.Register`, name, email, password),
  verifyOTP: (email: string, otp: string): Promise<void> =>
    Call.ByName(`${svc}.VerifyOTP`, email, otp),
  resendOTP: (email: string): Promise<void> =>
    Call.ByName(`${svc}.ResendOTP`, email),
  forgotPassword: (email: string): Promise<void> =>
    Call.ByName(`${svc}.ForgotPassword`, email),
  resetPassword: (email: string, otp: string, newPassword: string): Promise<void> =>
    Call.ByName(`${svc}.ResetPassword`, email, otp, newPassword),
  loginGuest: (): Promise<AuthResponse> => Call.ByName(`${svc}.LoginGuest`),
  oauthLogin: (provider: 'google' | 'github'): Promise<AuthResponse> =>
    Call.ByName(`${svc}.OAuthLogin`, provider),
  logout: (): Promise<void> => Call.ByName(`${svc}.Logout`),
  refreshToken: (): Promise<AuthTokens> => Call.ByName(`${svc}.RefreshToken`),

  // E2EE
  getKeyStatus: (): Promise<'unlocked' | 'needs_unlock' | 'needs_setup'> =>
    Call.ByName(`${svc}.GetKeyStatus`),
  setupEncryptionKeys: (): Promise<string> =>
    Call.ByName(`${svc}.SetupEncryptionKeys`),
  unlockWithPassword: (password: string): Promise<void> =>
    Call.ByName(`${svc}.UnlockWithPassword`, password),
  unlockWithRecoveryCode: (recoveryCode: string): Promise<void> =>
    Call.ByName(`${svc}.UnlockWithRecoveryCode`, recoveryCode),
  requestDeviceApproval: (): Promise<DeviceApprovalInfo> =>
    Call.ByName(`${svc}.RequestDeviceApproval`),
  pollDeviceApproval: (requestId: string): Promise<DeviceApprovalInfo> =>
    Call.ByName(`${svc}.PollDeviceApproval`, requestId),
  listPendingDeviceApprovals: (): Promise<DeviceApprovalInfo[]> =>
    Call.ByName(`${svc}.ListPendingDeviceApprovals`),
  approveDeviceRequest: (requestId: string): Promise<void> =>
    Call.ByName(`${svc}.ApproveDeviceRequest`, requestId),
  rejectDeviceApproval: (requestId: string): Promise<void> =>
    Call.ByName(`${svc}.RejectDeviceApproval`, requestId),
  getRecoveryCode: (): Promise<string> =>
    Call.ByName(`${svc}.GetRecoveryCode`),

  // Subscription / Billing
  getSubscriptionPlans: (): Promise<SubscriptionPlan[]> =>
    Call.ByName(`${svc}.GetSubscriptionPlans`),
  validateVoucher: (code: string, planId: string, planPricingId: string, seats: number): Promise<VoucherValidation> =>
    Call.ByName(`${svc}.ValidateVoucher`, code, planId, planPricingId, seats),
  createInvoice: (planId: string, planPricingId: string, seats: number, voucherCode: string): Promise<Invoice> =>
    Call.ByName(`${svc}.CreateInvoice`, planId, planPricingId, seats, voucherCode),
  listInvoices: (page = 1, limit = 20, statuses: string[] = [], search = ''): Promise<InvoiceListResponse> =>
    Call.ByName(`${svc}.ListInvoices`, page, limit, statuses, search),
  cancelInvoice: (invoiceId: string): Promise<Invoice> =>
    Call.ByName(`${svc}.CancelInvoice`, invoiceId),
  getPaymentMethods: (amount: number): Promise<PaymentFeeItem[]> =>
    Call.ByName(`${svc}.GetPaymentMethods`, amount),
  createPaymentTransaction: (invoiceId: string, paymentMethod: string): Promise<PaymentTransactionResponse> =>
    Call.ByName(`${svc}.CreatePaymentTransaction`, invoiceId, paymentMethod),
  checkPaymentStatus: (invoiceId: string): Promise<PaymentStatusResponse> =>
    Call.ByName(`${svc}.CheckPaymentStatus`, invoiceId),

  // E2E Config Sync
  getSyncPasswords: (): Promise<boolean> => Call.ByName(`${svc}.GetSyncPasswords`),
  setSyncPasswords: (enabled: boolean): Promise<void> =>
    Call.ByName(`${svc}.SetSyncPasswords`, enabled),
  pushConfig: (): Promise<void> => Call.ByName(`${svc}.PushConfig`),
  pullConfig: (): Promise<void> => Call.ByName(`${svc}.PullConfig`),
};
