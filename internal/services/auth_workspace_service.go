package services

import (
	"context"
	"time"

	"github.com/kodahq-cloud/db/internal/platform"
)

func (s *AuthService) GetTeams(workspaceID string) (*platform.WorkspaceTeams, error) {
	token, err := s.authenticatedToken()
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	res, err := s.client.GetTeams(ctx, token, workspaceID)
	if err != nil && isAuthExpiredErr(err) {
		if tokens, rErr := s.refreshTokenIfStale(token); rErr == nil && tokens != nil && tokens.AccessToken != "" {
			res, err = s.client.GetTeams(ctx, tokens.AccessToken, workspaceID)
		}
	}
	return res, err
}

func (s *AuthService) InviteMember(workspaceID, name, email, role string) (*platform.TeamMember, error) {
	token, err := s.authenticatedToken()
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	res, err := s.client.InviteMember(ctx, token, workspaceID, name, email, role)
	if err != nil && isAuthExpiredErr(err) {
		if tokens, rErr := s.refreshTokenIfStale(token); rErr == nil && tokens != nil && tokens.AccessToken != "" {
			res, err = s.client.InviteMember(ctx, tokens.AccessToken, workspaceID, name, email, role)
		}
	}
	return res, err
}

func (s *AuthService) ResendInvitation(workspaceID, targetUserID string) error {
	token, err := s.authenticatedToken()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	err = s.client.ResendInvitation(ctx, token, workspaceID, targetUserID)
	if err != nil && isAuthExpiredErr(err) {
		if tokens, rErr := s.refreshTokenIfStale(token); rErr == nil && tokens != nil && tokens.AccessToken != "" {
			err = s.client.ResendInvitation(ctx, tokens.AccessToken, workspaceID, targetUserID)
		}
	}
	return err
}

func (s *AuthService) RevokeInvitation(workspaceID, targetUserID string) error {
	token, err := s.authenticatedToken()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	err = s.client.RevokeInvitation(ctx, token, workspaceID, targetUserID)
	if err != nil && isAuthExpiredErr(err) {
		if tokens, rErr := s.refreshTokenIfStale(token); rErr == nil && tokens != nil && tokens.AccessToken != "" {
			err = s.client.RevokeInvitation(ctx, tokens.AccessToken, workspaceID, targetUserID)
		}
	}
	return err
}

func (s *AuthService) RemoveWorkspaceUser(workspaceID, targetUserID string) error {
	token, err := s.authenticatedToken()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	err = s.client.RemoveWorkspaceUser(ctx, token, workspaceID, targetUserID)
	if err != nil && isAuthExpiredErr(err) {
		if tokens, rErr := s.refreshTokenIfStale(token); rErr == nil && tokens != nil && tokens.AccessToken != "" {
			err = s.client.RemoveWorkspaceUser(ctx, tokens.AccessToken, workspaceID, targetUserID)
		}
	}
	return err
}

func (s *AuthService) UpdateCloudWorkspace(workspaceID, name string) error {
	token, err := s.authenticatedToken()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	err = s.client.UpdateWorkspace(ctx, token, workspaceID, name)
	if err != nil && isAuthExpiredErr(err) {
		if tokens, rErr := s.refreshTokenIfStale(token); rErr == nil && tokens != nil && tokens.AccessToken != "" {
			err = s.client.UpdateWorkspace(ctx, tokens.AccessToken, workspaceID, name)
		}
	}
	return err
}

func (s *AuthService) DeleteCloudWorkspace(workspaceID, password string) error {
	token, err := s.authenticatedToken()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	err = s.client.DeleteWorkspace(ctx, token, workspaceID, password)
	if err != nil && isAuthExpiredErr(err) {
		if tokens, rErr := s.refreshTokenIfStale(token); rErr == nil && tokens != nil && tokens.AccessToken != "" {
			err = s.client.DeleteWorkspace(ctx, tokens.AccessToken, workspaceID, password)
		}
	}
	return err
}

func (s *AuthService) LeaveCloudWorkspace(workspaceID, password string) error {
	token, err := s.authenticatedToken()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	err = s.client.LeaveWorkspace(ctx, token, workspaceID, password)
	if err != nil && isAuthExpiredErr(err) {
		if tokens, rErr := s.refreshTokenIfStale(token); rErr == nil && tokens != nil && tokens.AccessToken != "" {
			err = s.client.LeaveWorkspace(ctx, tokens.AccessToken, workspaceID, password)
		}
	}
	return err
}

type UserResourceAccessResult struct {
	Items     []platform.ResourceAccessItem `json:"items"`
	CanManage bool                          `json:"can_manage"`
}

func (s *AuthService) GetUserResourceAccess(workspaceID, targetUserID, resourceType string) (*UserResourceAccessResult, error) {
	token, err := s.authenticatedToken()
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	items, canManage, err := s.client.GetUserResourceAccess(ctx, token, workspaceID, targetUserID, resourceType)
	if err != nil && isAuthExpiredErr(err) {
		if tokens, rErr := s.refreshTokenIfStale(token); rErr == nil && tokens != nil && tokens.AccessToken != "" {
			items, canManage, err = s.client.GetUserResourceAccess(ctx, tokens.AccessToken, workspaceID, targetUserID, resourceType)
		}
	}
	if err != nil {
		return nil, err
	}
	return &UserResourceAccessResult{Items: items, CanManage: canManage}, nil
}

func (s *AuthService) SetUserResourceAccess(workspaceID, targetUserID string, items []platform.ResourceAccessItem) ([]platform.ResourceAccessItem, error) {
	token, err := s.authenticatedToken()
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	res, err := s.client.SetUserResourceAccess(ctx, token, workspaceID, targetUserID, items)
	if err != nil && isAuthExpiredErr(err) {
		if tokens, rErr := s.refreshTokenIfStale(token); rErr == nil && tokens != nil && tokens.AccessToken != "" {
			res, err = s.client.SetUserResourceAccess(ctx, tokens.AccessToken, workspaceID, targetUserID, items)
		}
	}
	return res, err
}

func (s *AuthService) ListInvitations() ([]platform.WorkspaceInvitation, error) {
	token, err := s.authenticatedToken()
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	res, err := s.client.ListInvitations(ctx, token)
	if err != nil && isAuthExpiredErr(err) {
		if tokens, rErr := s.refreshTokenIfStale(token); rErr == nil && tokens != nil && tokens.AccessToken != "" {
			res, err = s.client.ListInvitations(ctx, tokens.AccessToken)
		}
	}
	return res, err
}

func (s *AuthService) AcceptInvitation(invitationID, dekEncrypted string) error {
	token, err := s.authenticatedToken()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	err = s.client.AcceptInvitation(ctx, token, invitationID, dekEncrypted)
	if err != nil && isAuthExpiredErr(err) {
		if tokens, rErr := s.refreshTokenIfStale(token); rErr == nil && tokens != nil && tokens.AccessToken != "" {
			err = s.client.AcceptInvitation(ctx, tokens.AccessToken, invitationID, dekEncrypted)
		}
	}
	return err
}

func (s *AuthService) RejectInvitation(invitationID string) error {
	token, err := s.authenticatedToken()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	err = s.client.RejectInvitation(ctx, token, invitationID)
	if err != nil && isAuthExpiredErr(err) {
		if tokens, rErr := s.refreshTokenIfStale(token); rErr == nil && tokens != nil && tokens.AccessToken != "" {
			err = s.client.RejectInvitation(ctx, tokens.AccessToken, invitationID)
		}
	}
	return err
}
