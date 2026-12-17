package platform

// User represents the authenticated Koda platform user entity.
type User struct {
	ID                  string  `json:"id"`
	Email               string  `json:"email"`
	Name                string  `json:"name"`
	PublicKey           string  `json:"public_key,omitempty"`
	EncryptedPrivateKey string  `json:"encrypted_private_key,omitempty"`
	EmailVerified       bool    `json:"email_verified,omitempty"`
	IsGuest             bool    `json:"is_guest,omitempty"`
	Timezone            string  `json:"timezone,omitempty"`
	Language            string  `json:"language,omitempty"`
	Theme               string  `json:"theme,omitempty"`
	Plan                 string  `json:"plan,omitempty"`
	CurrentPeriodStart   *string `json:"current_period_start,omitempty"`
	SubscriptionEndAt    *string `json:"subscription_end_at,omitempty"`
	DBPlan               string  `json:"db_plan,omitempty"`
	DBCurrentPeriodStart *string `json:"db_current_period_start,omitempty"`
	DBSubscriptionEndAt  *string `json:"db_subscription_end_at,omitempty"`
	CreatedAt            string  `json:"created_at,omitempty"`
	HasPassword         bool    `json:"has_password,omitempty"`
}

// AuthTokens holds session JWT tokens.
type AuthTokens struct {
	AccessToken  string `json:"access_token"`
	RefreshToken string `json:"refresh_token,omitempty"`
	ExpiresIn    int64  `json:"expires_in,omitempty"`
}

// AuthResponse is returned upon successful authentication.
type AuthResponse struct {
	User         User       `json:"user"`
	Tokens       AuthTokens `json:"tokens"`
	KeyStatus    string     `json:"key_status,omitempty"`    // "unlocked", "needs_unlock", "needs_setup"
	RecoveryCode string     `json:"recovery_code,omitempty"` // Populated once on register / initial key setup
	IsNewUser    bool       `json:"is_new_user,omitempty"`
}

// OAuthProviderConfig holds server-provided OAuth parameters.
type OAuthProviderConfig struct {
	Provider string `json:"provider"`
	ClientID string `json:"client_id"`
	AuthURL  string `json:"auth_url"`
	Scopes   string `json:"scopes"`
}

// DeviceApprovalInfo describes a device-to-device key transfer request.
type DeviceApprovalInfo struct {
	ID               string `json:"id"`
	DeviceName       string `json:"device_name"`
	TempPublicKey    string `json:"temp_public_key"`
	VerificationCode string `json:"verification_code"`
	Status           string `json:"status"`
	EncryptedPayload string `json:"encrypted_payload,omitempty"`
	CreatedAt        string `json:"created_at"`
	ExpiresAt        string `json:"expires_at"`
}

// PlanPricing represents a billing period pricing option for a subscription plan.
type PlanPricing struct {
	ID                     string  `json:"id"`
	PlanID                 string  `json:"plan_id"`
	BillingPeriod          string  `json:"billing_period"`
	DurationDays           int     `json:"duration_days"`
	OriginalPricePerSeat   float64 `json:"original_price_per_seat"`
	DiscountedPricePerSeat float64 `json:"discounted_price_per_seat"`
	DiscountPercentage     float64 `json:"discount_percentage"`
	Currency               string  `json:"currency"`
}

// Plan represents a master subscription plan with its billing pricing options.
type Plan struct {
	ID            string        `json:"id"`
	Product       string        `json:"product,omitempty"`
	Products      []string      `json:"products,omitempty"`
	Name          string        `json:"name"`
	Type          string        `json:"type"`
	MinSeats      int           `json:"min_seats"`
	MaxSeats      int           `json:"max_seats"`
	IncludedSeats int           `json:"included_seats"`
	Features      []string      `json:"features"`
	Pricings      []PlanPricing `json:"pricings"`
}

// Invoice represents a billing invoice.
type Invoice struct {
	ID             string  `json:"id"`
	UserID         string  `json:"user_id,omitempty"`
	WorkspaceID    string  `json:"workspace_id"`
	PlanID         string  `json:"plan_id,omitempty"`
	PlanPricingID  string  `json:"plan_pricing_id,omitempty"`
	BillingPeriod  string   `json:"billing_period,omitempty"`
	Product        string   `json:"product,omitempty"`
	Products       []string `json:"products,omitempty"`
	Type           string   `json:"type"`
	Seats          int     `json:"seats"`
	Price          float64 `json:"price"`
	TotalAmount    float64 `json:"total_amount"`
	PeriodStart    *string `json:"period_start,omitempty"`
	PeriodEnd      *string `json:"period_end,omitempty"`
	Status         string  `json:"status"`
	PaymentMethod  string  `json:"payment_method,omitempty"`
	VoucherCode    string  `json:"voucher_code,omitempty"`
	DiscountAmount float64 `json:"discount_amount"`
	PaidAt         *string `json:"paid_at,omitempty"`
	CreatedAt      string  `json:"created_at"`
	UpdatedAt      string  `json:"updated_at"`
}

// InvoiceListResponse represents paginated user invoices.
type InvoiceListResponse struct {
	Invoices []*Invoice `json:"invoices"`
	Total    int64      `json:"total"`
	Page     int        `json:"page"`
	Limit    int        `json:"limit"`
}

// PaymentFeeItem represents a normalized payment method channel across any payment gateway.
type PaymentFeeItem struct {
	Provider       string `json:"provider,omitempty"`
	PaymentMethod  string `json:"payment_method"`
	PaymentName    string `json:"payment_name"`
	PaymentImage   string `json:"payment_image"`
	TotalFee       string `json:"total_fee"`
	GroupID        string `json:"group_id,omitempty"`
	GroupName      string `json:"group_name,omitempty"`
	GroupSortOrder int    `json:"group_sort_order,omitempty"`
	SortOrder      int    `json:"sort_order,omitempty"`
	MinAmount      int64  `json:"min_amount,omitempty"`
}

// PaymentTransactionResponse represents the result of initiating a payment.
type PaymentTransactionResponse struct {
	Reference     string `json:"reference"`
	PaymentURL    string `json:"payment_url"`
	VANumber      string `json:"va_number"`
	QRString      string `json:"qr_string"`
	Amount        string `json:"amount"`
	StatusCode    string `json:"status_code"`
	StatusMessage string `json:"status_message"`
}

// PaymentStatusResponse represents transaction status checked with Duitku.
type PaymentStatusResponse struct {
	InvoiceID     string `json:"invoice_id"`
	Status        string `json:"status"`
	Amount        string `json:"amount"`
	StatusCode    string `json:"status_code"`
	StatusMessage string `json:"status_message"`
	IsPaid        bool   `json:"is_paid"`
}

// VoucherValidation represents the result of validating a voucher code.
type VoucherValidation struct {
	Valid          bool    `json:"valid"`
	Message        string  `json:"message"`
	VoucherID      string  `json:"voucher_id,omitempty"`
	Code           string  `json:"code,omitempty"`
	Description    string  `json:"description,omitempty"`
	DiscountType   string  `json:"discount_type,omitempty"`
	DiscountValue  float64 `json:"discount_value,omitempty"`
	OriginalAmount float64 `json:"original_amount"`
	DiscountAmount float64 `json:"discount_amount"`
	FinalAmount    float64 `json:"final_amount"`
	TrialDays      int     `json:"trial_days,omitempty"`
}

// UserSession represents an active device session for the user (max 3 per account).
type UserSession struct {
	ID           string `json:"id"`
	DeviceName   string `json:"device_name"`
	IPAddress    string `json:"ip_address"`
	UserAgent    string `json:"user_agent"`
	IsCurrent    bool   `json:"is_current"`
	CreatedAt    string `json:"created_at"`
	LastActiveAt string `json:"last_active_at"`
}

// OAuthIdentity represents a linked OAuth login provider (e.g., google, github).
type OAuthIdentity struct {
	Provider         string `json:"provider"`
	ProviderEmail    string `json:"provider_email,omitempty"`
	ProviderUsername string `json:"provider_username,omitempty"`
	CreatedAt        string `json:"created_at,omitempty"`
}

// LinkedIdentitiesResult holds the user's linked OAuth providers and whether a password is set.
type LinkedIdentitiesResult struct {
	Identities  []OAuthIdentity `json:"identities"`
	HasPassword bool            `json:"has_password"`
}
