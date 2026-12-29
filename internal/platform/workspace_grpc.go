package platform

import (
	"context"
	"strings"

	kodaapiv1 "github.com/kodahq-cloud/proto/gen/go/koda-api/v1"
)

type TeamMember struct {
	ID            string `json:"id"`
	UserID        string `json:"user_id"`
	Name          string `json:"name"`
	Email         string `json:"email"`
	Role          string `json:"role"`
	Status        string `json:"status"`
	ExpiresAtUnix int64  `json:"expires_at_unix,omitempty"`
	IsExpired     bool   `json:"is_expired,omitempty"`
}

type WorkspaceTeams struct {
	WorkspaceID   string       `json:"workspace_id"`
	WorkspaceName string       `json:"workspace_name"`
	SeatsLimit    int32        `json:"seats_limit"`
	SeatsUsed     int32        `json:"seats_used"`
	IsExpired     bool         `json:"is_expired"`
	Members       []TeamMember `json:"members"`
}

func workspaceRoleToProto(role string) kodaapiv1.WorkspaceRole {
	switch strings.ToLower(strings.TrimSpace(role)) {
	case "owner":
		return kodaapiv1.WorkspaceRole_WORKSPACE_ROLE_OWNER
	case "admin":
		return kodaapiv1.WorkspaceRole_WORKSPACE_ROLE_ADMIN
	case "viewer":
		return kodaapiv1.WorkspaceRole_WORKSPACE_ROLE_VIEWER
	default:
		return kodaapiv1.WorkspaceRole_WORKSPACE_ROLE_MEMBER
	}
}

func workspaceRoleFromProto(role kodaapiv1.WorkspaceRole) string {
	switch role {
	case kodaapiv1.WorkspaceRole_WORKSPACE_ROLE_OWNER:
		return "owner"
	case kodaapiv1.WorkspaceRole_WORKSPACE_ROLE_ADMIN:
		return "admin"
	case kodaapiv1.WorkspaceRole_WORKSPACE_ROLE_VIEWER:
		return "viewer"
	default:
		return "member"
	}
}

func (c *Client) GetTeams(ctx context.Context, accessToken, workspaceID string) (*WorkspaceTeams, error) {
	resp, err := c.workspaceClient.GetTeams(c.authCtx(ctx, accessToken), &kodaapiv1.GetTeamsRequest{
		WorkspaceId: workspaceID,
	})
	if err != nil {
		return nil, cleanGRPCError(err)
	}
	members := make([]TeamMember, 0, len(resp.GetMembers()))
	for _, m := range resp.GetMembers() {
		members = append(members, TeamMember{
			ID:            m.GetId(),
			UserID:        m.GetUserId(),
			Name:          m.GetName(),
			Email:         m.GetEmail(),
			Role:          workspaceRoleFromProto(m.GetRole()),
			Status:        m.GetStatus(),
			ExpiresAtUnix: m.GetExpiresAtUnix(),
			IsExpired:     m.GetIsExpired(),
		})
	}
	return &WorkspaceTeams{
		WorkspaceID:   resp.GetWorkspaceId(),
		WorkspaceName: resp.GetWorkspaceName(),
		SeatsLimit:    resp.GetSeatsLimit(),
		SeatsUsed:     resp.GetSeatsUsed(),
		IsExpired:     resp.GetIsExpired(),
		Members:       members,
	}, nil
}

func (c *Client) InviteMember(ctx context.Context, accessToken, workspaceID, name, email, role string) (*TeamMember, error) {
	if strings.TrimSpace(name) == "" {
		name = strings.Split(email, "@")[0]
	}
	resp, err := c.workspaceClient.InviteMember(c.authCtx(ctx, accessToken), &kodaapiv1.InviteMemberRequest{
		WorkspaceId: workspaceID,
		Name:        name,
		Email:       strings.TrimSpace(strings.ToLower(email)),
		Role:        workspaceRoleToProto(role),
	})
	if err != nil {
		return nil, cleanGRPCError(err)
	}
	m := resp.GetMember()
	return &TeamMember{
		ID:            m.GetId(),
		UserID:        m.GetUserId(),
		Name:          m.GetName(),
		Email:         m.GetEmail(),
		Role:          workspaceRoleFromProto(m.GetRole()),
		Status:        m.GetStatus(),
		ExpiresAtUnix: m.GetExpiresAtUnix(),
		IsExpired:     m.GetIsExpired(),
	}, nil
}

func (c *Client) ResendInvitation(ctx context.Context, accessToken, workspaceID, targetUserID string) error {
	_, err := c.workspaceClient.ResendInvitation(c.authCtx(ctx, accessToken), &kodaapiv1.ResendInvitationRequest{
		WorkspaceId:  workspaceID,
		TargetUserId: targetUserID,
	})
	return cleanGRPCError(err)
}

func (c *Client) RevokeInvitation(ctx context.Context, accessToken, workspaceID, targetUserID string) error {
	_, err := c.workspaceClient.RevokeInvitation(c.authCtx(ctx, accessToken), &kodaapiv1.RevokeInvitationRequest{
		WorkspaceId:  workspaceID,
		TargetUserId: targetUserID,
	})
	return cleanGRPCError(err)
}

func (c *Client) RemoveWorkspaceUser(ctx context.Context, accessToken, workspaceID, targetUserID string) error {
	_, err := c.workspaceClient.RemoveWorkspaceUser(c.authCtx(ctx, accessToken), &kodaapiv1.RemoveWorkspaceUserRequest{
		WorkspaceId:  workspaceID,
		TargetUserId: targetUserID,
	})
	return cleanGRPCError(err)
}

func (c *Client) UpdateWorkspace(ctx context.Context, accessToken, workspaceID, name string) error {
	_, err := c.workspaceClient.UpdateWorkspace(c.authCtx(ctx, accessToken), &kodaapiv1.UpdateWorkspaceRequest{
		WorkspaceId: workspaceID,
		Name:        name,
	})
	return cleanGRPCError(err)
}

func (c *Client) DeleteWorkspace(ctx context.Context, accessToken, workspaceID, password string) error {
	_, err := c.workspaceClient.DeleteWorkspace(c.authCtx(ctx, accessToken), &kodaapiv1.DeleteWorkspaceRequest{
		WorkspaceId: workspaceID,
		Password:    password,
	})
	return cleanGRPCError(err)
}

func (c *Client) LeaveWorkspace(ctx context.Context, accessToken, workspaceID, password string) error {
	_, err := c.workspaceClient.LeaveWorkspace(c.authCtx(ctx, accessToken), &kodaapiv1.LeaveWorkspaceRequest{
		WorkspaceId: workspaceID,
		Password:    password,
	})
	return cleanGRPCError(err)
}

type ResourceAccessItem struct {
	ResourceType string `json:"resource_type"`
	ResourceID   string `json:"resource_id"`
	HasAccess    bool   `json:"has_access"`
	Role         string `json:"role"`
}

func (c *Client) GetUserResourceAccess(ctx context.Context, accessToken, workspaceID, targetUserID, resourceType string) ([]ResourceAccessItem, bool, error) {
	resp, err := c.workspaceClient.GetUserResourceAccess(c.authCtx(ctx, accessToken), &kodaapiv1.GetUserResourceAccessRequest{
		WorkspaceId:  workspaceID,
		TargetUserId: targetUserID,
		ResourceType: resourceType,
	})
	if err != nil {
		return nil, false, cleanGRPCError(err)
	}
	items := make([]ResourceAccessItem, 0, len(resp.GetItems()))
	for _, it := range resp.GetItems() {
		items = append(items, ResourceAccessItem{
			ResourceType: it.GetResourceType(),
			ResourceID:   it.GetResourceId(),
			HasAccess:    it.GetHasAccess(),
			Role:         it.GetRole(),
		})
	}
	return items, resp.GetCanManage(), nil
}

func (c *Client) SetUserResourceAccess(ctx context.Context, accessToken, workspaceID, targetUserID string, items []ResourceAccessItem) ([]ResourceAccessItem, error) {
	assignments := make([]*kodaapiv1.ResourceAccessAssignment, 0, len(items))
	for _, it := range items {
		assignments = append(assignments, &kodaapiv1.ResourceAccessAssignment{
			ResourceType: it.ResourceType,
			ResourceId:   it.ResourceID,
			HasAccess:    it.HasAccess,
			Role:         it.Role,
		})
	}
	resp, err := c.workspaceClient.SetUserResourceAccess(c.authCtx(ctx, accessToken), &kodaapiv1.SetUserResourceAccessRequest{
		WorkspaceId:  workspaceID,
		TargetUserId: targetUserID,
		Assignments:  assignments,
	})
	if err != nil {
		return nil, cleanGRPCError(err)
	}
	out := make([]ResourceAccessItem, 0, len(resp.GetItems()))
	for _, it := range resp.GetItems() {
		out = append(out, ResourceAccessItem{
			ResourceType: it.GetResourceType(),
			ResourceID:   it.GetResourceId(),
			HasAccess:    it.GetHasAccess(),
			Role:         it.GetRole(),
		})
	}
	return out, nil
}

type WorkspaceInvitation struct {
	ID            string `json:"id"`
	WorkspaceID   string `json:"workspace_id"`
	WorkspaceName string `json:"workspace_name"`
	InviterName   string `json:"inviter_name"`
	Role          string `json:"role"`
	DEKEncrypted  string `json:"dek_encrypted,omitempty"`
	InviteKey     string `json:"invite_key,omitempty"`
	CreatedAt     string `json:"created_at"`
	ExpiresAtUnix int64  `json:"expires_at_unix,omitempty"`
	IsExpired     bool   `json:"is_expired,omitempty"`
}

func (c *Client) ListInvitations(ctx context.Context, accessToken string) ([]WorkspaceInvitation, error) {
	resp, err := c.workspaceClient.ListInvitations(c.authCtx(ctx, accessToken), &kodaapiv1.ListInvitationsRequest{})
	if err != nil {
		return nil, cleanGRPCError(err)
	}
	out := make([]WorkspaceInvitation, 0, len(resp.GetInvitations()))
	for _, inv := range resp.GetInvitations() {
		out = append(out, WorkspaceInvitation{
			ID:            inv.GetId(),
			WorkspaceID:   inv.GetWorkspaceId(),
			WorkspaceName: inv.GetWorkspaceName(),
			InviterName:   inv.GetInviterName(),
			Role:          workspaceRoleFromProto(inv.GetRole()),
			DEKEncrypted:  inv.GetDekEncrypted(),
			InviteKey:     inv.GetInviteKey(),
			CreatedAt:     inv.GetCreatedAt(),
			ExpiresAtUnix: inv.GetExpiresAtUnix(),
			IsExpired:     inv.GetIsExpired(),
		})
	}
	return out, nil
}

func (c *Client) AcceptInvitation(ctx context.Context, accessToken, invitationID, dekEncrypted string) error {
	_, err := c.workspaceClient.AcceptInvitation(c.authCtx(ctx, accessToken), &kodaapiv1.AcceptInvitationRequest{
		InvitationId: invitationID,
		DekEncrypted: dekEncrypted,
	})
	return cleanGRPCError(err)
}

func (c *Client) RejectInvitation(ctx context.Context, accessToken, invitationID string) error {
	_, err := c.workspaceClient.RejectInvitation(c.authCtx(ctx, accessToken), &kodaapiv1.RejectInvitationRequest{
		InvitationId: invitationID,
	})
	return cleanGRPCError(err)
}
