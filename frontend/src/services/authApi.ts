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
  product?: string;
  products?: string[];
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
  products?: string[];
  type: string;
  seats: number;
  price: number;
  total_amount: number;
  status: string;
  payment_method?: string;
  payment_url?: string;
  voucher_code?: string;
  discount_amount: number;
  paid_at?: string;
  created_at: string;
}

export interface InvoiceListResponse {
  invoices: Invoice[];
  total: number;
  page: number;
  limit: number;
}

export interface PaymentFeeItem {
  provider?: string;
  payment_method: string;
  payment_name: string;
  payment_image: string;
  total_fee: string;
  group_id?: string;
  group_name?: string;
  group_sort_order?: number;
  sort_order?: number;
  min_amount?: number;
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

export interface UserSession {
  id: string;
  device_name: string;
  ip_address: string;
  user_agent: string;
  is_current: boolean;
  created_at: string;
  last_active_at: string;
}

export interface OAuthIdentity {
  provider: string;
  provider_email?: string;
  provider_username?: string;
  created_at?: string;
}

export interface LinkedIdentitiesResult {
  identities: OAuthIdentity[];
  has_password: boolean;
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
  oauthLogin: async (provider: 'google' | 'github'): Promise<AuthResponse> => {
    const win = window as Window & {
      wails?: { googleSignIn?: (callbackId: string, serverClientId: string) => void };
      _kodaGoogleSignInCallback?: (callbackId: string, idToken: string | null, error: string | null) => void;
    };
    if (provider === 'google' && typeof win.wails?.googleSignIn === 'function') {
      const serverClientId = (await Call.ByName(`${svc}.GetGoogleWebClientID`)) as string;
      const idToken = await new Promise<string>((resolve, reject) => {
        const callbackId = `gsignin_${Date.now()}_${Math.random().toString(36).slice(2)}`;
        const prev = win._kodaGoogleSignInCallback;
        const timer = window.setTimeout(() => {
          win._kodaGoogleSignInCallback = prev;
          reject(new Error('Google sign-in timed out.'));
        }, 120_000);
        win._kodaGoogleSignInCallback = (id, token, error) => {
          if (id !== callbackId) {
            prev?.(id, token, error);
            return;
          }
          window.clearTimeout(timer);
          win._kodaGoogleSignInCallback = prev;
          if (error === 'CANCELLED') {
            reject(new Error('Google sign-in cancelled.'));
            return;
          }
          if (error || !token) {
            reject(new Error(error || 'Failed to obtain Google ID token.'));
            return;
          }
          resolve(token);
        };
        try {
          win.wails!.googleSignIn!(callbackId, serverClientId);
        } catch (err) {
          window.clearTimeout(timer);
          win._kodaGoogleSignInCallback = prev;
          reject(err instanceof Error ? err : new Error(String(err)));
        }
      });
      return Call.ByName(`${svc}.OAuthLoginWithIDToken`, 'google', idToken) as Promise<AuthResponse>;
    }
    return Call.ByName(`${svc}.OAuthLogin`, provider);
  },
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

  // Server Status & Profile & Sessions (max 3 concurrent sessions per account)
  checkServerStatus: (): Promise<boolean> =>
    Call.ByName(`${svc}.CheckServerStatus`),
  updateProfile: (name: string, timezone: string, language: string, theme: string): Promise<KodaUser> =>
    Call.ByName(`${svc}.UpdateProfile`, name, timezone, language, theme),
  listSessions: (): Promise<UserSession[]> =>
    Call.ByName(`${svc}.ListSessions`),
  revokeSession: (sessionId: string): Promise<void> =>
    Call.ByName(`${svc}.RevokeSession`, sessionId),
  revokeAllOtherSessions: (): Promise<void> =>
    Call.ByName(`${svc}.RevokeAllOtherSessions`),

  // Account Profile, Email, Password, OAuth Linking & Recovery Code
  requestChangeEmail: (newEmail: string): Promise<void> =>
    Call.ByName(`${svc}.RequestChangeEmail`, newEmail),
  verifyChangeEmail: (newEmail: string, otp: string): Promise<KodaUser> =>
    Call.ByName(`${svc}.VerifyChangeEmail`, newEmail, otp),
  changePassword: (oldPassword: string, newPassword: string): Promise<void> =>
    Call.ByName(`${svc}.ChangePassword`, oldPassword, newPassword),
  setPassword: (newPassword: string): Promise<void> =>
    Call.ByName(`${svc}.SetPassword`, newPassword),
  listLinkedIdentities: (): Promise<LinkedIdentitiesResult> =>
    Call.ByName(`${svc}.ListLinkedIdentities`),
  linkOAuthIdentity: (provider: 'google' | 'github'): Promise<OAuthIdentity> =>
    Call.ByName(`${svc}.LinkOAuthIdentity`, provider),
  unlinkOAuthIdentity: (provider: 'google' | 'github'): Promise<void> =>
    Call.ByName(`${svc}.UnlinkOAuthIdentity`, provider),
  viewRecoveryCode: (password: string): Promise<string> =>
    Call.ByName(`${svc}.ViewRecoveryCode`, password),
  viewRecoveryCodeViaOAuth: (provider: 'google' | 'github'): Promise<string> =>
    Call.ByName(`${svc}.ViewRecoveryCodeViaOAuth`, provider),
  rotateRecoveryCode: (): Promise<string> =>
    Call.ByName(`${svc}.RotateRecoveryCode`),

  // Workspace Teams & Access Management
  getTeams: (workspaceId: string): Promise<WorkspaceTeams> =>
    Call.ByName(`${svc}.GetTeams`, workspaceId),
  inviteMember: (workspaceId: string, name: string, email: string, role: string): Promise<TeamMember> =>
    Call.ByName(`${svc}.InviteMember`, workspaceId, name, email, role),
  resendInvitation: (workspaceId: string, targetUserId: string): Promise<void> =>
    Call.ByName(`${svc}.ResendInvitation`, workspaceId, targetUserId),
  revokeInvitation: (workspaceId: string, targetUserId: string): Promise<void> =>
    Call.ByName(`${svc}.RevokeInvitation`, workspaceId, targetUserId),
  removeWorkspaceUser: (workspaceId: string, targetUserId: string): Promise<void> =>
    Call.ByName(`${svc}.RemoveWorkspaceUser`, workspaceId, targetUserId),
  updateCloudWorkspace: (workspaceId: string, name: string): Promise<void> =>
    Call.ByName(`${svc}.UpdateCloudWorkspace`, workspaceId, name),
  deleteCloudWorkspace: (workspaceId: string, password: string): Promise<void> =>
    Call.ByName(`${svc}.DeleteCloudWorkspace`, workspaceId, password),
  leaveCloudWorkspace: (workspaceId: string, password: string): Promise<void> =>
    Call.ByName(`${svc}.LeaveCloudWorkspace`, workspaceId, password),
  getUserResourceAccess: (
    workspaceId: string,
    targetUserId: string,
    resourceType = ''
  ): Promise<UserResourceAccessResult> =>
    Call.ByName(`${svc}.GetUserResourceAccess`, workspaceId, targetUserId, resourceType),
  setUserResourceAccess: (
    workspaceId: string,
    targetUserId: string,
    items: ResourceAccessItem[]
  ): Promise<ResourceAccessItem[]> =>
    Call.ByName(`${svc}.SetUserResourceAccess`, workspaceId, targetUserId, items),
  listInvitations: (): Promise<WorkspaceInvitation[]> =>
    Call.ByName(`${svc}.ListInvitations`),
  acceptInvitation: (invitationId: string, dekEncrypted = ''): Promise<void> =>
    Call.ByName(`${svc}.AcceptInvitation`, invitationId, dekEncrypted),
  rejectInvitation: (invitationId: string): Promise<void> =>
    Call.ByName(`${svc}.RejectInvitation`, invitationId),
};

export interface WorkspaceInvitation {
  id: string;
  workspace_id: string;
  workspace_name: string;
  inviter_name: string;
  role: string;
  dek_encrypted?: string;
  invite_key?: string;
  created_at: string;
  expires_at_unix?: number;
  is_expired?: boolean;
}

export interface ResourceAccessItem {
  resource_type: string;
  resource_id: string;
  has_access: boolean;
  role: string;
}

export interface UserResourceAccessResult {
  items: ResourceAccessItem[];
  can_manage: boolean;
}

export interface TeamMember {
  id: string;
  user_id: string;
  name: string;
  email: string;
  role: string;
  status: string;
  expires_at_unix?: number;
  is_expired?: boolean;
}

export interface WorkspaceTeams {
  workspace_id: string;
  workspace_name: string;
  seats_limit: number;
  seats_used: number;
  is_expired: boolean;
  members: TeamMember[];
}
