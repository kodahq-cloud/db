package platform

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"net"
	"strings"
	"time"

	"github.com/kodahq-cloud/db/internal/config"

	kodaapiv1 "github.com/kodahq-cloud/proto/gen/go/koda-api/v1"
	kodadbv1 "github.com/kodahq-cloud/proto/gen/go/koda-db/v1"
	platformpb "github.com/kodahq-cloud/proto/gen/go/platform/v1"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
)

// Client wraps platform AuthService and InvoiceService gRPC clients.
type Client struct {
	conn          *grpc.ClientConn
	authClient    platformpb.AuthServiceClient
	invoiceClient platformpb.InvoiceServiceClient
	releaseClient platformpb.ReleaseServiceClient
	dbSyncClient  kodadbv1.KodaDBSyncServiceClient
	eventClient   kodaapiv1.EventServiceClient
}

func cleanGRPCError(err error) error {
	if err == nil {
		return nil
	}
	if st, ok := status.FromError(err); ok {
		msg := st.Message()
		lower := strings.ToLower(msg)
		if st.Code() == codes.Unavailable || strings.Contains(lower, "connection refused") || strings.Contains(lower, "error while dialing") || strings.Contains(lower, "dial tcp") {
			return errors.New("unable to connect to server, please check your network connection")
		}
		if msg != "" {
			return errors.New(msg)
		}
	}
	errStr := strings.ToLower(err.Error())
	if strings.Contains(errStr, "connection refused") || strings.Contains(errStr, "dial tcp") || strings.Contains(errStr, "error while dialing") {
		return errors.New("unable to connect to server, please check your network connection")
	}
	return err
}

func isLoopbackAddr(hostPort string) bool {
	host := hostPort
	if h, _, err := net.SplitHostPort(hostPort); err == nil {
		host = h
	}
	if strings.EqualFold(host, "localhost") {
		return true
	}
	if ip := net.ParseIP(host); ip != nil {
		return ip.IsLoopback()
	}
	return false
}

func resolveGRPCTransport(cfg *config.EnvConfig) (string, credentials.TransportCredentials) {
	addr := ""
	useTLS := false
	if cfg != nil {
		addr = strings.TrimSpace(cfg.GRPCServerAddr)
		useTLS = cfg.GRPCUseTLS
	}
	if addr == "" {
		addr = "127.0.0.1:50051"
	}

	explicitPlaintext := strings.HasPrefix(addr, "http://") || strings.HasPrefix(addr, "grpc://")
	explicitTLS := strings.HasPrefix(addr, "https://") || strings.HasPrefix(addr, "grpcs://")

	cleanAddr := strings.TrimPrefix(addr, "https://")
	cleanAddr = strings.TrimPrefix(cleanAddr, "http://")
	cleanAddr = strings.TrimPrefix(cleanAddr, "grpcs://")
	cleanAddr = strings.TrimPrefix(cleanAddr, "grpc://")

	if useTLS || explicitTLS || strings.HasSuffix(cleanAddr, ":443") || (!explicitPlaintext && !isLoopbackAddr(cleanAddr)) {
		return cleanAddr, credentials.NewTLS(&tls.Config{MinVersion: tls.VersionTLS12})
	}
	return cleanAddr, insecure.NewCredentials()
}

// NewClient creates a new gRPC platform client from EnvConfig.
func NewClient(cfg *config.EnvConfig) (*Client, error) {
	cleanAddr, creds := resolveGRPCTransport(cfg)
	conn, err := grpc.NewClient(cleanAddr, grpc.WithTransportCredentials(creds))
	if err != nil {
		return nil, fmt.Errorf("failed to create gRPC client connection: %w", err)
	}
	return &Client{
		conn:          conn,
		authClient:    platformpb.NewAuthServiceClient(conn),
		invoiceClient: platformpb.NewInvoiceServiceClient(conn),
		releaseClient: platformpb.NewReleaseServiceClient(conn),
		dbSyncClient:  kodadbv1.NewKodaDBSyncServiceClient(conn),
		eventClient:   kodaapiv1.NewEventServiceClient(conn),
	}, nil
}

// Close closes the underlying gRPC connection.
func (c *Client) Close() error {
	if c != nil && c.conn != nil {
		return c.conn.Close()
	}
	return nil
}

const (
	kodaProductMetadataKey = "x-koda-product"
	kodaProductCode        = "db"
)

func (c *Client) productCtx(ctx context.Context) context.Context {
	return metadata.AppendToOutgoingContext(ctx, kodaProductMetadataKey, kodaProductCode)
}

func (c *Client) authCtx(ctx context.Context, accessToken string) context.Context {
	if accessToken == "" {
		return c.productCtx(ctx)
	}
	return metadata.AppendToOutgoingContext(ctx,
		"authorization", "Bearer "+accessToken,
		kodaProductMetadataKey, kodaProductCode,
	)
}

func pbUserToDomain(u *platformpb.User) User {
	if u == nil {
		return User{}
	}
	plan := u.GetPlan()
	if plan == "" {
		plan = "free"
	}
	dbPlan := u.GetDbPlan()
	if dbPlan == "" {
		dbPlan = "free"
	}
	var curStart, subEnd, dbCurStart, dbSubEnd *string
	if u.GetCurrentPeriodStart() != "" {
		v := u.GetCurrentPeriodStart()
		curStart = &v
	}
	if u.GetSubscriptionEndAt() != "" {
		v := u.GetSubscriptionEndAt()
		subEnd = &v
	}
	if u.GetDbCurrentPeriodStart() != "" {
		v := u.GetDbCurrentPeriodStart()
		dbCurStart = &v
	}
	if u.GetDbSubscriptionEndAt() != "" {
		v := u.GetDbSubscriptionEndAt()
		dbSubEnd = &v
	}
	return User{
		ID:                   u.GetId(),
		Email:                u.GetEmail(),
		Name:                 u.GetName(),
		PublicKey:            u.GetPublicKey(),
		EncryptedPrivateKey:  u.GetEncryptedPrivateKey(),
		EmailVerified:        u.GetEmailVerified(),
		Timezone:             u.GetTimezone(),
		Language:             u.GetLanguage(),
		Theme:                u.GetTheme(),
		Plan:                 plan,
		CurrentPeriodStart:   curStart,
		SubscriptionEndAt:    subEnd,
		DBPlan:               dbPlan,
		DBCurrentPeriodStart: dbCurStart,
		DBSubscriptionEndAt:  dbSubEnd,
		HasPassword:          u.GetHasPassword(),
		CreatedAt:            u.GetCreatedAt(),
	}
}

func (c *Client) Login(ctx context.Context, email, password, publicKey, deviceName string) (*AuthResponse, error) {
	res, err := c.authClient.Login(c.productCtx(ctx), &platformpb.LoginRequest{
		Email:      email,
		Password:   password,
		PublicKey:  publicKey,
		DeviceName: deviceName,
	})
	if err != nil {
		return nil, cleanGRPCError(err)
	}
	return &AuthResponse{
		User: pbUserToDomain(res.GetUser()),
		Tokens: AuthTokens{
			AccessToken:  res.GetTokens().GetAccessToken(),
			RefreshToken: res.GetTokens().GetRefreshToken(),
			ExpiresIn:    res.GetTokens().GetExpiresIn(),
		},
	}, nil
}

func (c *Client) Register(ctx context.Context, name, email, password, publicKey, encryptedPrivateKey string) (*AuthResponse, error) {
	res, err := c.authClient.Register(c.productCtx(ctx), &platformpb.RegisterRequest{
		Name:                name,
		Email:               email,
		Password:            password,
		PublicKey:           publicKey,
		EncryptedPrivateKey: encryptedPrivateKey,
	})
	if err != nil {
		return nil, cleanGRPCError(err)
	}
	return &AuthResponse{
		User: pbUserToDomain(res.GetUser()),
		Tokens: AuthTokens{
			AccessToken:  res.GetTokens().GetAccessToken(),
			RefreshToken: res.GetTokens().GetRefreshToken(),
			ExpiresIn:    res.GetTokens().GetExpiresIn(),
		},
	}, nil
}

func (c *Client) VerifyOTP(ctx context.Context, email, otp string) error {
	_, err := c.authClient.VerifyOTP(ctx, &platformpb.VerifyOTPRequest{Email: email, Otp: otp})
	return cleanGRPCError(err)
}

func (c *Client) ResendOTP(ctx context.Context, email string) error {
	_, err := c.authClient.ResendOTP(ctx, &platformpb.ResendOTPRequest{Email: email})
	return cleanGRPCError(err)
}

func (c *Client) ForgotPassword(ctx context.Context, email string) error {
	_, err := c.authClient.ForgotPassword(ctx, &platformpb.ForgotPasswordRequest{Email: email})
	return cleanGRPCError(err)
}

func (c *Client) ResetPassword(ctx context.Context, email, otp, newPassword, encryptedPrivateKey, publicKey string) error {
	_, err := c.authClient.ResetPassword(ctx, &platformpb.ResetPasswordRequest{
		Email:               email,
		Otp:                 otp,
		NewPassword:         newPassword,
		EncryptedPrivateKey: encryptedPrivateKey,
		PublicKey:           publicKey,
	})
	return cleanGRPCError(err)
}

func (c *Client) Logout(ctx context.Context, accessToken string) error {
	_, err := c.authClient.Logout(c.authCtx(ctx, accessToken), &platformpb.LogoutRequest{})
	return cleanGRPCError(err)
}

func (c *Client) RefreshToken(ctx context.Context, refreshToken string) (*AuthTokens, error) {
	res, err := c.authClient.RefreshToken(c.productCtx(ctx), &platformpb.RefreshTokenRequest{RefreshToken: refreshToken})
	if err != nil {
		return nil, cleanGRPCError(err)
	}
	return &AuthTokens{
		AccessToken:  res.GetTokens().GetAccessToken(),
		RefreshToken: res.GetTokens().GetRefreshToken(),
		ExpiresIn:    res.GetTokens().GetExpiresIn(),
	}, nil
}

func (c *Client) GetCurrentUser(ctx context.Context, accessToken string) (*User, error) {
	res, err := c.authClient.GetCurrentUser(c.authCtx(ctx, accessToken), &platformpb.GetCurrentUserRequest{})
	if err != nil {
		return nil, cleanGRPCError(err)
	}
	u := pbUserToDomain(res.GetUser())
	return &u, nil
}

func (c *Client) SetupEncryptionKeys(ctx context.Context, accessToken, publicKey, encryptedPrivateKey string) (*User, error) {
	res, err := c.authClient.SetupEncryptionKeys(c.authCtx(ctx, accessToken), &platformpb.SetupEncryptionKeysRequest{
		PublicKey:           publicKey,
		EncryptedPrivateKey: encryptedPrivateKey,
	})
	if err != nil {
		return nil, cleanGRPCError(err)
	}
	u := pbUserToDomain(res.GetUser())
	return &u, nil
}

func (c *Client) GetOAuthConfig(ctx context.Context, provider string) (*OAuthProviderConfig, error) {
	res, err := c.authClient.GetOAuthConfig(ctx, &platformpb.GetOAuthConfigRequest{Provider: provider})
	if err != nil {
		return nil, cleanGRPCError(err)
	}
	return &OAuthProviderConfig{
		Provider: res.GetProvider(),
		ClientID: res.GetClientId(),
		AuthURL:  res.GetAuthUrl(),
		Scopes:   res.GetScopes(),
	}, nil
}

func (c *Client) OAuthLogin(ctx context.Context, provider, code, codeVerifier, redirectURI, deviceName string) (*AuthResponse, error) {
	res, err := c.authClient.OAuthLogin(c.productCtx(ctx), &platformpb.OAuthLoginRequest{
		Provider:     provider,
		Code:         code,
		CodeVerifier: codeVerifier,
		RedirectUri:  redirectURI,
		DeviceName:   deviceName,
	})
	if err != nil {
		return nil, cleanGRPCError(err)
	}
	return &AuthResponse{
		User: pbUserToDomain(res.GetUser()),
		Tokens: AuthTokens{
			AccessToken:  res.GetTokens().GetAccessToken(),
			RefreshToken: res.GetTokens().GetRefreshToken(),
			ExpiresIn:    res.GetTokens().GetExpiresIn(),
		},
		IsNewUser: res.GetIsNewUser(),
	}, nil
}

func (c *Client) OAuthLoginWithIDToken(ctx context.Context, provider, idToken, deviceName string) (*AuthResponse, error) {
	res, err := c.authClient.OAuthLogin(c.productCtx(ctx), &platformpb.OAuthLoginRequest{
		Provider:   provider,
		IdToken:    idToken,
		DeviceName: deviceName,
	})
	if err != nil {
		return nil, cleanGRPCError(err)
	}
	return &AuthResponse{
		User: pbUserToDomain(res.GetUser()),
		Tokens: AuthTokens{
			AccessToken:  res.GetTokens().GetAccessToken(),
			RefreshToken: res.GetTokens().GetRefreshToken(),
			ExpiresIn:    res.GetTokens().GetExpiresIn(),
		},
		IsNewUser: res.GetIsNewUser(),
	}, nil
}

func pbDeviceApprovalToDomain(r *platformpb.DeviceApprovalRequestInfo) *DeviceApprovalInfo {
	if r == nil {
		return nil
	}
	return &DeviceApprovalInfo{
		ID:               r.GetId(),
		DeviceName:       r.GetDeviceName(),
		TempPublicKey:    r.GetTempPublicKey(),
		VerificationCode: r.GetVerificationCode(),
		Status:           r.GetStatus(),
		EncryptedPayload: r.GetEncryptedPayload(),
		CreatedAt:        r.GetCreatedAt(),
		ExpiresAt:        r.GetExpiresAt(),
	}
}

func (c *Client) CreateDeviceApproval(ctx context.Context, accessToken, tempPublicKey, deviceName string) (*DeviceApprovalInfo, error) {
	res, err := c.authClient.CreateDeviceApproval(c.authCtx(ctx, accessToken), &platformpb.CreateDeviceApprovalRequest{
		TempPublicKey: tempPublicKey,
		DeviceName:    deviceName,
	})
	if err != nil {
		return nil, cleanGRPCError(err)
	}
	return pbDeviceApprovalToDomain(res.GetRequest()), nil
}

func (c *Client) ListPendingDeviceApprovals(ctx context.Context, accessToken string) ([]*DeviceApprovalInfo, error) {
	res, err := c.authClient.ListPendingDeviceApprovals(c.authCtx(ctx, accessToken), &platformpb.ListPendingDeviceApprovalsRequest{})
	if err != nil {
		return nil, cleanGRPCError(err)
	}
	out := make([]*DeviceApprovalInfo, 0, len(res.GetRequests()))
	for _, r := range res.GetRequests() {
		out = append(out, pbDeviceApprovalToDomain(r))
	}
	return out, nil
}

func (c *Client) ApproveDevice(ctx context.Context, accessToken, requestID, encryptedPayload string) error {
	_, err := c.authClient.ApproveDevice(c.authCtx(ctx, accessToken), &platformpb.ApproveDeviceRequest{
		RequestId:        requestID,
		EncryptedPayload: encryptedPayload,
	})
	return cleanGRPCError(err)
}

func (c *Client) RejectDeviceApproval(ctx context.Context, accessToken, requestID string) error {
	_, err := c.authClient.RejectDeviceApproval(c.authCtx(ctx, accessToken), &platformpb.RejectDeviceApprovalRequest{
		RequestId: requestID,
	})
	return cleanGRPCError(err)
}

func (c *Client) GetDeviceApprovalStatus(ctx context.Context, accessToken, requestID string) (*DeviceApprovalInfo, error) {
	res, err := c.authClient.GetDeviceApprovalStatus(c.authCtx(ctx, accessToken), &platformpb.GetDeviceApprovalStatusRequest{
		RequestId: requestID,
	})
	if err != nil {
		return nil, cleanGRPCError(err)
	}
	return pbDeviceApprovalToDomain(res.GetRequest()), nil
}

func (c *Client) GetPlans(ctx context.Context, accessToken string) ([]*Plan, error) {
	res, err := c.invoiceClient.GetPlans(c.authCtx(ctx, accessToken), &platformpb.GetPlansRequest{
		Product: "db",
	})
	if err != nil {
		return nil, cleanGRPCError(err)
	}
	out := make([]*Plan, 0, len(res.GetPlans()))
	for _, p := range res.GetPlans() {
		pricings := make([]PlanPricing, 0, len(p.GetPricings()))
		for _, pr := range p.GetPricings() {
			pricings = append(pricings, PlanPricing{
				ID:                     pr.GetId(),
				PlanID:                 pr.GetPlanId(),
				BillingPeriod:          pr.GetBillingPeriod(),
				DurationDays:           int(pr.GetDurationDays()),
				OriginalPricePerSeat:   pr.GetOriginalPricePerSeat(),
				DiscountedPricePerSeat: pr.GetDiscountedPricePerSeat(),
				DiscountPercentage:     pr.GetDiscountPercentage(),
				Currency:               pr.GetCurrency(),
			})
		}
		out = append(out, &Plan{
			ID:            p.GetId(),
			Product:       p.GetProduct(),
			Products:      p.GetProducts(),
			Name:          p.GetName(),
			Type:          p.GetType(),
			MinSeats:      int(p.GetMinSeats()),
			MaxSeats:      int(p.GetMaxSeats()),
			IncludedSeats: int(p.GetIncludedSeats()),
			Features:      p.GetFeatures(),
			Pricings:      pricings,
		})
	}
	return out, nil
}

func (c *Client) ValidateVoucher(ctx context.Context, accessToken, code, planID, planPricingID string, _ int) (*VoucherValidation, error) {
	res, err := c.invoiceClient.ValidateVoucher(c.authCtx(ctx, accessToken), &platformpb.ValidateVoucherRequest{
		Code:          code,
		PlanId:        planID,
		PlanPricingId: planPricingID,
	})
	if err != nil {
		return nil, cleanGRPCError(err)
	}
	return &VoucherValidation{
		Valid:          res.GetValid(),
		Message:        res.GetMessage(),
		VoucherID:      res.GetVoucherId(),
		Code:           res.GetCode(),
		Description:    res.GetDescription(),
		DiscountType:   res.GetDiscountType(),
		DiscountValue:  res.GetDiscountValue(),
		OriginalAmount: res.GetOriginalAmount(),
		DiscountAmount: res.GetDiscountAmount(),
		FinalAmount:    res.GetFinalAmount(),
		TrialDays:      int(res.GetTrialDays()),
	}, nil
}

func pbInvoiceToModel(inv *platformpb.Invoice) *Invoice {
	if inv == nil {
		return nil
	}
	var pStart, pEnd, paidAt *string
	if inv.GetPeriodStart() != "" {
		val := inv.GetPeriodStart()
		pStart = &val
	}
	if inv.GetPeriodEnd() != "" {
		val := inv.GetPeriodEnd()
		pEnd = &val
	}
	if inv.GetPaidAt() != "" {
		val := inv.GetPaidAt()
		paidAt = &val
	}
	return &Invoice{
		ID:             inv.GetId(),
		UserID:         inv.GetUserId(),
		WorkspaceID:    inv.GetWorkspaceId(),
		PlanID:         inv.GetPlanId(),
		PlanPricingID:  inv.GetPlanPricingId(),
		BillingPeriod:  inv.GetBillingPeriod(),
		Product:        inv.GetProduct(),
		Products:       inv.GetProducts(),
		Type:           strings.ToLower(strings.TrimPrefix(inv.GetType().String(), "INVOICE_TYPE_")),
		Seats:          int(inv.GetSeats()),
		Price:          inv.GetPrice(),
		TotalAmount:    float64(inv.GetAmount()),
		PeriodStart:    pStart,
		PeriodEnd:      pEnd,
		Status:         strings.ToLower(strings.TrimPrefix(inv.GetStatus().String(), "INVOICE_STATUS_")),
		PaymentMethod:  inv.GetPaymentMethod(),
		VoucherCode:    inv.GetVoucherCode(),
		DiscountAmount: inv.GetDiscountAmount(),
		PaidAt:         paidAt,
		CreatedAt:      inv.GetCreatedAt(),
		UpdatedAt:      inv.GetUpdatedAt(),
	}
}

func (c *Client) CreateInvoice(ctx context.Context, accessToken, workspaceID, planID, planPricingID string, seats int, voucherCode string) (*Invoice, error) {
	res, err := c.invoiceClient.CreateInvoice(c.authCtx(ctx, accessToken), &platformpb.CreateInvoiceRequest{
		WorkspaceId:   workspaceID,
		PlanId:        planID,
		PlanPricingId: planPricingID,
		Seats:         int32(seats),
		VoucherCode:   voucherCode,
		Product:       "db",
	})
	if err != nil {
		return nil, cleanGRPCError(err)
	}
	return pbInvoiceToModel(res.GetInvoice()), nil
}

func (c *Client) ListInvoices(ctx context.Context, accessToken, workspaceID string, page, limit int, statuses []string, search string) (*InvoiceListResponse, error) {
	res, err := c.invoiceClient.ListInvoices(c.authCtx(ctx, accessToken), &platformpb.ListInvoicesRequest{
		WorkspaceId: workspaceID,
		Page:        int32(page),
		Limit:       int32(limit),
		Statuses:    statuses,
		Search:      search,
		Product:     "db",
	})
	if err != nil {
		return nil, cleanGRPCError(err)
	}
	invoices := make([]*Invoice, 0, len(res.GetInvoices()))
	for _, inv := range res.GetInvoices() {
		invoices = append(invoices, pbInvoiceToModel(inv))
	}
	return &InvoiceListResponse{
		Invoices: invoices,
		Total:    int64(res.GetTotal()),
		Page:     int(res.GetPage()),
		Limit:    int(res.GetLimit()),
	}, nil
}

func (c *Client) CancelInvoice(ctx context.Context, accessToken, invoiceID string) (*Invoice, error) {
	res, err := c.invoiceClient.CancelInvoice(c.authCtx(ctx, accessToken), &platformpb.CancelInvoiceRequest{
		InvoiceId: invoiceID,
	})
	if err != nil {
		return nil, cleanGRPCError(err)
	}
	return pbInvoiceToModel(res.GetInvoice()), nil
}

func (c *Client) GetPaymentMethods(ctx context.Context, accessToken string, amount int64) ([]*PaymentFeeItem, error) {
	res, err := c.invoiceClient.GetPaymentMethods(c.authCtx(ctx, accessToken), &platformpb.GetPaymentMethodsRequest{Amount: amount})
	if err != nil {
		return nil, cleanGRPCError(err)
	}
	out := make([]*PaymentFeeItem, 0, len(res.GetPaymentFee()))
	for _, p := range res.GetPaymentFee() {
		out = append(out, &PaymentFeeItem{
			Provider:       p.GetProvider(),
			PaymentMethod:  p.GetPaymentMethod(),
			PaymentName:    p.GetPaymentName(),
			PaymentImage:   p.GetPaymentImage(),
			TotalFee:       p.GetTotalFee(),
			GroupID:        p.GetGroupId(),
			GroupName:      p.GetGroupName(),
			GroupSortOrder: int(p.GetGroupSortOrder()),
			SortOrder:      int(p.GetSortOrder()),
			MinAmount:      p.GetMinAmount(),
		})
	}
	return out, nil
}

func (c *Client) CreatePaymentTransaction(ctx context.Context, accessToken, invoiceID, paymentMethod string) (*PaymentTransactionResponse, error) {
	res, err := c.invoiceClient.CreatePaymentTransaction(c.authCtx(ctx, accessToken), &platformpb.CreatePaymentTransactionRequest{
		InvoiceId:     invoiceID,
		PaymentMethod: paymentMethod,
	})
	if err != nil {
		return nil, cleanGRPCError(err)
	}
	return &PaymentTransactionResponse{
		Reference:     res.GetReference(),
		PaymentURL:    res.GetPaymentUrl(),
		VANumber:      res.GetVaNumber(),
		QRString:      res.GetQrString(),
		Amount:        res.GetAmount(),
		StatusCode:    res.GetStatusCode(),
		StatusMessage: res.GetStatusMessage(),
	}, nil
}

func (c *Client) CheckPaymentStatus(ctx context.Context, accessToken, invoiceID string) (*PaymentStatusResponse, error) {
	res, err := c.invoiceClient.CheckPaymentStatus(c.authCtx(ctx, accessToken), &platformpb.CheckPaymentStatusRequest{
		InvoiceId: invoiceID,
	})
	if err != nil {
		return nil, cleanGRPCError(err)
	}
	return &PaymentStatusResponse{
		InvoiceID:     res.GetInvoiceId(),
		Status:        res.GetStatus(),
		Amount:        res.GetAmount(),
		StatusCode:    res.GetStatusCode(),
		StatusMessage: res.GetStatusMessage(),
		IsPaid:        res.GetIsPaid(),
	}, nil
}

func (c *Client) PushDBConfig(ctx context.Context, accessToken, encryptedPayload string, baseRevision int64) (int64, string, error) {
	res, err := c.dbSyncClient.PushConfig(c.authCtx(ctx, accessToken), &kodadbv1.PushConfigRequest{
		EncryptedPayload: encryptedPayload,
		BaseRevision:     baseRevision,
	})
	if err != nil {
		return 0, "", cleanGRPCError(err)
	}
	return res.GetRevision(), res.GetUpdatedAt(), nil
}

func (c *Client) PullDBConfig(ctx context.Context, accessToken string) (string, int64, string, error) {
	res, err := c.dbSyncClient.PullConfig(c.authCtx(ctx, accessToken), &kodadbv1.PullConfigRequest{})
	if err != nil {
		return "", 0, "", cleanGRPCError(err)
	}
	return res.GetEncryptedPayload(), res.GetRevision(), res.GetUpdatedAt(), nil
}

func (c *Client) PushDBSync(ctx context.Context, accessToken string, req *kodadbv1.PushSyncRequest) (*kodadbv1.PushSyncResponse, error) {
	res, err := c.dbSyncClient.PushSync(c.authCtx(ctx, accessToken), req)
	if err != nil {
		return nil, cleanGRPCError(err)
	}
	return res, nil
}

func (c *Client) PullDBSync(ctx context.Context, accessToken string, sinceRevision int64) (*kodadbv1.PullSyncResponse, error) {
	res, err := c.dbSyncClient.PullSync(c.authCtx(ctx, accessToken), &kodadbv1.PullSyncRequest{
		SinceRevision: sinceRevision,
	})
	if err != nil {
		return nil, cleanGRPCError(err)
	}
	return res, nil
}

// StreamEvents opens a live gRPC EventService stream for real-time sync triggers.
func (c *Client) StreamEvents(ctx context.Context, accessToken string) (kodaapiv1.EventService_StreamEventsClient, error) {
	if c == nil || c.eventClient == nil {
		return nil, errors.New("event client is not initialized")
	}
	return c.eventClient.StreamEvents(c.authCtx(ctx, accessToken), &kodaapiv1.StreamEventsRequest{})
}

// UpdateProfile updates the authenticated user's profile fields (name, timezone, language, theme).
func (c *Client) UpdateProfile(ctx context.Context, accessToken, name, timezone, language, theme string) (*User, error) {
	res, err := c.authClient.UpdateProfile(c.authCtx(ctx, accessToken), &platformpb.UpdateProfileRequest{
		Name:     name,
		Timezone: timezone,
		Language: language,
		Theme:    theme,
	})
	if err != nil {
		return nil, cleanGRPCError(err)
	}
	u := pbUserToDomain(res.GetUser())
	return &u, nil
}

// ListSessions lists all active sessions for the authenticated user.
func (c *Client) ListSessions(ctx context.Context, accessToken string) ([]*UserSession, error) {
	res, err := c.authClient.ListSessions(c.authCtx(ctx, accessToken), &platformpb.ListSessionsRequest{})
	if err != nil {
		return nil, cleanGRPCError(err)
	}
	sessions := make([]*UserSession, 0, len(res.GetSessions()))
	for _, s := range res.GetSessions() {
		sessions = append(sessions, &UserSession{
			ID:           s.GetId(),
			DeviceName:   s.GetDeviceName(),
			IPAddress:    s.GetIpAddress(),
			UserAgent:    s.GetUserAgent(),
			IsCurrent:    s.GetIsCurrent(),
			CreatedAt:    s.GetCreatedAt(),
			LastActiveAt: s.GetLastActiveAt(),
		})
	}
	return sessions, nil
}

// RevokeSession revokes a specific user session by ID.
func (c *Client) RevokeSession(ctx context.Context, accessToken, sessionID string) error {
	_, err := c.authClient.RevokeSession(c.authCtx(ctx, accessToken), &platformpb.RevokeSessionRequest{
		SessionId: sessionID,
	})
	return cleanGRPCError(err)
}

// Ping checks whether the platform gRPC server is reachable.
func (c *Client) Ping(ctx context.Context) bool {
	if c == nil || c.conn == nil || c.authClient == nil {
		return false
	}
	ctxTimeout, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()

	_, err := c.authClient.GetCurrentUser(ctxTimeout, &platformpb.GetCurrentUserRequest{})
	if err != nil {
		if st, ok := status.FromError(err); ok {
			if st.Code() == codes.Unavailable || st.Code() == codes.DeadlineExceeded {
				return false
			}
			return true
		}
		return false
	}
	return true
}

// RevokeAllOtherSessions revokes all active sessions except the current one.
func (c *Client) RevokeAllOtherSessions(ctx context.Context, accessToken string) error {
	_, err := c.authClient.RevokeAllOtherSessions(c.authCtx(ctx, accessToken), &platformpb.RevokeAllOtherSessionsRequest{})
	return cleanGRPCError(err)
}

func (c *Client) RequestChangeEmail(ctx context.Context, accessToken, newEmail string) error {
	_, err := c.authClient.RequestChangeEmail(c.authCtx(ctx, accessToken), &platformpb.RequestChangeEmailRequest{
		NewEmail: newEmail,
	})
	return cleanGRPCError(err)
}

func (c *Client) VerifyChangeEmail(ctx context.Context, accessToken, newEmail, otp string) (*User, error) {
	res, err := c.authClient.VerifyChangeEmail(c.authCtx(ctx, accessToken), &platformpb.VerifyChangeEmailRequest{
		NewEmail: newEmail,
		Otp:      otp,
	})
	if err != nil {
		return nil, cleanGRPCError(err)
	}
	u := pbUserToDomain(res.GetUser())
	return &u, nil
}

func (c *Client) ChangePassword(ctx context.Context, accessToken, oldPassword, newPassword string) error {
	_, err := c.authClient.ChangePassword(c.authCtx(ctx, accessToken), &platformpb.ChangePasswordRequest{
		OldPassword: oldPassword,
		NewPassword: newPassword,
	})
	return cleanGRPCError(err)
}

func (c *Client) VerifyPassword(ctx context.Context, accessToken, password string) (bool, error) {
	res, err := c.authClient.VerifyPassword(c.authCtx(ctx, accessToken), &platformpb.VerifyPasswordRequest{
		Password: password,
	})
	if err != nil {
		return false, cleanGRPCError(err)
	}
	return res.GetValid(), nil
}

func (c *Client) SetPassword(ctx context.Context, accessToken, newPassword string) error {
	_, err := c.authClient.SetPassword(c.authCtx(ctx, accessToken), &platformpb.SetPasswordRequest{
		NewPassword: newPassword,
	})
	return cleanGRPCError(err)
}

func (c *Client) ListLinkedIdentities(ctx context.Context, accessToken string) (*LinkedIdentitiesResult, error) {
	res, err := c.authClient.ListLinkedIdentities(c.authCtx(ctx, accessToken), &platformpb.ListLinkedIdentitiesRequest{})
	if err != nil {
		return nil, cleanGRPCError(err)
	}
	out := make([]OAuthIdentity, 0, len(res.GetIdentities()))
	for _, id := range res.GetIdentities() {
		out = append(out, OAuthIdentity{
			Provider:         id.GetProvider(),
			ProviderEmail:    id.GetProviderEmail(),
			ProviderUsername: id.GetProviderUsername(),
			CreatedAt:        id.GetCreatedAt(),
		})
	}
	return &LinkedIdentitiesResult{
		Identities:  out,
		HasPassword: res.GetHasPassword(),
	}, nil
}

func (c *Client) LinkOAuthIdentity(ctx context.Context, accessToken, provider, code, codeVerifier, redirectURI string) (*OAuthIdentity, error) {
	res, err := c.authClient.LinkOAuthIdentity(c.authCtx(ctx, accessToken), &platformpb.LinkOAuthIdentityRequest{
		Provider:     provider,
		Code:         code,
		CodeVerifier: codeVerifier,
		RedirectUri:  redirectURI,
	})
	if err != nil {
		return nil, cleanGRPCError(err)
	}
	id := res.GetIdentity()
	return &OAuthIdentity{
		Provider:         id.GetProvider(),
		ProviderEmail:    id.GetProviderEmail(),
		ProviderUsername: id.GetProviderUsername(),
		CreatedAt:        id.GetCreatedAt(),
	}, nil
}

func (c *Client) UnlinkOAuthIdentity(ctx context.Context, accessToken, provider string) error {
	_, err := c.authClient.UnlinkOAuthIdentity(c.authCtx(ctx, accessToken), &platformpb.UnlinkOAuthIdentityRequest{
		Provider: provider,
	})
	return cleanGRPCError(err)
}

func (c *Client) CheckUpdate(ctx context.Context, product, currentVersion, platformName, arch, packageType string) (*platformpb.CheckUpdateResponse, error) {
	res, err := c.releaseClient.CheckUpdate(ctx, &platformpb.CheckUpdateRequest{
		CurrentVersion: currentVersion,
		Platform:       platformName,
		Arch:           arch,
		PackageType:    packageType,
		Product:        product,
	})
	if err != nil {
		return nil, cleanGRPCError(err)
	}
	return res, nil
}

func (c *Client) TrackReleaseDownload(ctx context.Context, downloadID string) error {
	if strings.TrimSpace(downloadID) == "" {
		return nil
	}
	_, err := c.releaseClient.TrackReleaseDownload(ctx, &platformpb.TrackReleaseDownloadRequest{
		DownloadId: downloadID,
	})
	return cleanGRPCError(err)
}

func (c *Client) RecordDesktopHeartbeat(ctx context.Context, clientID, appVersion, platformName string) error {
	if strings.TrimSpace(clientID) == "" {
		return nil
	}
	_, err := c.releaseClient.RecordDesktopHeartbeat(ctx, &platformpb.RecordDesktopHeartbeatRequest{
		ClientId:   clientID,
		AppVersion: appVersion,
		Platform:   platformName,
	})
	return cleanGRPCError(err)
}
