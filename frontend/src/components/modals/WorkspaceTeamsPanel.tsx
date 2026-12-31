import React, { useState, useEffect, useMemo } from 'react';
import {
  LuUsers as Users,
  LuSearch as Search,
  LuRefreshCw as RefreshCw,
  LuUserPlus as UserPlus,
  LuPencil as Pencil,
  LuCheck as Check,
  LuX as X,
  LuFolder as Folder,
  LuDatabase as Database,
  LuShield as Shield,
  LuUser as User,
  LuLock as Lock,
  LuTrash2 as Trash2,
  LuCloud as Cloud,
  LuSend as Send,
  LuLogOut as LogOut,
  LuCircleAlert as AlertCircle,
  LuAward as Award,
  LuInfinity as InfinityIcon,
} from 'react-icons/lu';
import { useAuthStore } from '../../stores/useAuthStore';
import { authApi, type WorkspaceInvitation } from '../../services/authApi';
import { useWorkspaceSessionStore } from '../../stores/useWorkspaceSessionStore';
import { useConnectionStore } from '../../stores/useConnectionStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { confirmDialog, alertSuccess } from '../../stores/useAlertStore';
import { isUserProActive, isUserExpired, getSubscriptionDaysRemaining } from '../../utils/plan';
import {
  Button,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
} from '../../../../../core/ui';

interface MemberItem {
  id: string;
  userId: string;
  name: string;
  email: string;
  role: 'owner' | 'admin' | 'member' | 'viewer';
  status: 'active' | 'pending';
}

interface StoredAccessMap {
  [resourceKey: string]: { hasAccess: boolean; role: 'admin' | 'member' | 'viewer' };
}

function getAccessKey(workspaceId: string, userId: string): string {
  return `koda-db.access.${workspaceId}.${userId}`;
}

function loadStoredAccess(workspaceId: string, userId: string): StoredAccessMap {
  try {
    const raw = localStorage.getItem(getAccessKey(workspaceId, userId));
    return raw ? (JSON.parse(raw) as StoredAccessMap) : {};
  } catch {
    return {};
  }
}

function countGrantedAccess(workspaceId: string, userId: string): { custom: boolean; count: number } {
  const map = loadStoredAccess(workspaceId, userId);
  const keys = Object.keys(map);
  if (keys.length === 0) return { custom: false, count: 0 };
  return { custom: true, count: keys.filter((k) => map[k]?.hasAccess).length };
}

function getMembersKey(workspaceId: string): string {
  return `koda-db.ws-members.${workspaceId}`;
}

function loadExtraMembers(workspaceId: string): MemberItem[] {
  try {
    const raw = localStorage.getItem(getMembersKey(workspaceId));
    return raw ? (JSON.parse(raw) as MemberItem[]) : [];
  } catch {
    return [];
  }
}

function saveExtraMembers(workspaceId: string, list: MemberItem[]) {
  try {
    localStorage.setItem(getMembersKey(workspaceId), JSON.stringify(list));
  } catch {
    // ignore storage errors
  }
}

export const WorkspaceTeamsPanel: React.FC = () => {
  const authUser = useAuthStore((s) => s.user);
  const openPlanModal = useAuthStore((s) => s.openPlanModal);
  const closeSettings = useSettingsStore((s) => s.closeSettings);

  const workspaces = useWorkspaceSessionStore((s) => s.workspaces);
  const activeWorkspaceId = useWorkspaceSessionStore((s) => s.activeWorkspaceId);
  const renameWorkspace = useWorkspaceSessionStore((s) => s.renameWorkspace);
  const deleteWorkspace = useWorkspaceSessionStore((s) => s.deleteWorkspace);
  const loadWorkspaces = useWorkspaceSessionStore((s) => s.loadWorkspaces);

  const connections = useConnectionStore((s) => s.connections);
  const folders = useConnectionStore((s) => s.folders);

  const activeWorkspace = workspaces.find((w) => w.id === activeWorkspaceId) || workspaces[0];
  const workspaceId = activeWorkspace?.id || 'default';
  const workspaceName = activeWorkspace?.name || 'Default Workspace';

  const pro = isUserProActive(authUser);
  const proExpired = isUserExpired(authUser);
  const remainingDays = getSubscriptionDaysRemaining(authUser);

  const expiryDate = authUser?.subscription_end_at ? new Date(authUser.subscription_end_at) : null;
  const formattedExpiryDate =
    expiryDate && !Number.isNaN(expiryDate.getTime())
      ? expiryDate.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })
      : null;

  const [isSyncing, setIsSyncing] = useState(false);
  const [isLiveServer, setIsLiveServer] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [extraMembers, setExtraMembers] = useState<MemberItem[]>([]);
  const [invitations, setInvitations] = useState<WorkspaceInvitation[]>([]);
  const [accessVersion, setAccessVersion] = useState(0);

  // Inline rename state
  const [isRenaming, setIsRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState(workspaceName);

  // Invite modal state
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'admin' | 'member' | 'viewer'>('member');
  const [inviteError, setInviteError] = useState('');

  // Folder & Connection Access Modal state
  const [accessMember, setAccessMember] = useState<MemberItem | null>(null);
  const [accessMapDraft, setAccessMapDraft] = useState<StoredAccessMap>({});
  const [accessSearch, setAccessSearch] = useState('');

  // Cloud Delete / Leave confirmation modal state
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [wsDangerAction, setWsDangerAction] = useState<'delete' | 'leave'>('delete');
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const [isDeletingWs, setIsDeletingWs] = useState(false);

  useEffect(() => {
    setRenameDraft(workspaceName);
  }, [workspaceName]);

  useEffect(() => {
    setExtraMembers(loadExtraMembers(workspaceId));
  }, [workspaceId]);

  const fetchServerTeams = async (showErrOverlay = false) => {
    if (!authUser || authUser.is_guest || !workspaceId || workspaceId === 'default') {
      setIsLiveServer(false);
      return;
    }
    setIsSyncing(true);
    setFetchError(null);
    try {
      authApi.listInvitations().then((invs) => setInvitations(invs || [])).catch(() => {});
      const res = await authApi.getTeams(workspaceId);
      if (res && Array.isArray(res.members)) {
        const mapped: MemberItem[] = res.members.map((m) => ({
          id: m.id || m.user_id || m.email,
          userId: m.user_id || m.id,
          name: m.name || m.email.split('@')[0],
          email: m.email,
          role: (m.role as MemberItem['role']) || 'member',
          status: m.status === 'pending' ? 'pending' : 'active',
        }));
        setExtraMembers(mapped);
        setIsLiveServer(true);
      }
    } catch (err) {
      setIsLiveServer(false);
      if (showErrOverlay) {
        setFetchError(err instanceof Error ? err.message : 'Unable to connect to server.');
      }
    } finally {
      setIsSyncing(false);
    }
  };

  useEffect(() => {
    void fetchServerTeams(false);
  }, [workspaceId, authUser?.id, authUser?.is_guest]);

  const ownerMember: MemberItem = useMemo(
    () => ({
      id: authUser?.id || 'local-owner',
      userId: authUser?.id || 'local-owner',
      name: authUser?.name || 'Owner',
      email: authUser?.email || 'local@koda.db',
      role: 'owner',
      status: 'active',
    }),
    [authUser?.id, authUser?.name, authUser?.email]
  );

  const allMembers = useMemo(() => {
    return [ownerMember, ...extraMembers.filter((m) => m.email !== ownerMember.email)];
  }, [ownerMember, extraMembers]);

  const filteredMembers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return allMembers;
    return allMembers.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        m.email.toLowerCase().includes(q) ||
        m.role.toLowerCase().includes(q)
    );
  }, [allMembers, searchQuery]);

  const handleSync = async () => {
    setIsSyncing(true);
    setFetchError(null);
    try {
      await loadWorkspaces();
      await fetchServerTeams(true);
      alertSuccess('Workspace synced');
    } catch (err) {
      setFetchError(err instanceof Error ? err.message : 'Failed to sync workspace data.');
    } finally {
      setIsSyncing(false);
    }
  };

  const handleConfirmRename = async () => {
    const trimmed = renameDraft.trim();
    if (trimmed && activeWorkspace) {
      await renameWorkspace(activeWorkspace.id, trimmed);
      if (isLiveServer) {
        try {
          await authApi.updateCloudWorkspace(activeWorkspace.id, trimmed);
        } catch {
          // keep local rename even if server sync fails
        }
      }
    }
    setIsRenaming(false);
  };

  const handleInviteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const email = inviteEmail.trim();
    if (!email) {
      setInviteError('Please enter an email address.');
      return;
    }
    if (allMembers.some((m) => m.email.toLowerCase() === email.toLowerCase())) {
      setInviteError('This member is already in the workspace.');
      return;
    }
    if (isLiveServer && workspaceId && workspaceId !== 'default') {
      try {
        await authApi.inviteMember(workspaceId, email.split('@')[0], email, inviteRole);
        await fetchServerTeams(false);
        setInviteEmail('');
        setInviteError('');
        setShowInviteModal(false);
        alertSuccess(`Invitation sent to ${email}`);
        return;
      } catch (err) {
        setInviteError(err instanceof Error ? err.message : 'Failed to invite member.');
        return;
      }
    }
    const nextMember: MemberItem = {
      id: `pending-${Date.now()}`,
      userId: `pending-${Date.now()}`,
      name: email.split('@')[0],
      email,
      role: inviteRole,
      status: 'pending',
    };
    const next = [...extraMembers, nextMember];
    setExtraMembers(next);
    saveExtraMembers(workspaceId, next);
    setInviteEmail('');
    setInviteError('');
    setShowInviteModal(false);
    alertSuccess(`Invitation saved for ${email}`);
  };

  const handleRemoveMember = async (member: MemberItem) => {
    const ok = await confirmDialog({
      title: member.status === 'pending' ? 'Revoke Invitation' : 'Remove Member',
      message:
        member.status === 'pending'
          ? `Revoke pending invitation for "${member.email}"?`
          : `Remove "${member.email}" from workspace "${workspaceName}"?`,
      confirmLabel: member.status === 'pending' ? 'Revoke' : 'Remove',
      isDanger: true,
    });
    if (!ok) return;
    if (isLiveServer && workspaceId && workspaceId !== 'default') {
      try {
        if (member.status === 'pending') {
          await authApi.revokeInvitation(workspaceId, member.userId);
        } else {
          await authApi.removeWorkspaceUser(workspaceId, member.userId);
        }
        await fetchServerTeams(false);
        return;
      } catch (err) {
        setFetchError(err instanceof Error ? err.message : 'Failed to update member.');
        return;
      }
    }
    const next = extraMembers.filter((m) => m.id !== member.id);
    setExtraMembers(next);
    saveExtraMembers(workspaceId, next);
  };

  const handleResendInvitation = async (member: MemberItem) => {
    if (!isLiveServer || !workspaceId || workspaceId === 'default') {
      alertSuccess(`Invitation resent to ${member.email}`);
      return;
    }
    try {
      await authApi.resendInvitation(workspaceId, member.userId);
      alertSuccess(`Invitation resent to ${member.email}`);
    } catch (err) {
      setFetchError(err instanceof Error ? err.message : 'Failed to resend invitation.');
    }
  };

  const handleDeleteWorkspace = async () => {
    if (!activeWorkspace || workspaces.length <= 1) return;
    if (isLiveServer) {
      setWsDangerAction('delete');
      setDeletePassword('');
      setDeleteError('');
      setShowDeleteModal(true);
      return;
    }
    const ok = await confirmDialog({
      title: 'Delete Workspace',
      message: `Are you sure you want to delete workspace "${workspaceName}"?`,
      confirmLabel: 'Delete Permanently',
      isDanger: true,
    });
    if (!ok) return;
    await deleteWorkspace(activeWorkspace.id, () => {});
  };

  const handleLeaveWorkspace = () => {
    if (!activeWorkspace || !isLiveServer) return;
    setWsDangerAction('leave');
    setDeletePassword('');
    setDeleteError('');
    setShowDeleteModal(true);
  };

  const handleConfirmCloudDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspace) return;
    if (!deletePassword) {
      setDeleteError('Please enter your password to confirm.');
      return;
    }
    setIsDeletingWs(true);
    setDeleteError('');
    try {
      if (wsDangerAction === 'leave') {
        await authApi.leaveCloudWorkspace(activeWorkspace.id, deletePassword);
        await deleteWorkspace(activeWorkspace.id, () => {});
        setShowDeleteModal(false);
        setDeletePassword('');
        alertSuccess(`Left workspace "${workspaceName}"`);
      } else {
        await authApi.deleteCloudWorkspace(activeWorkspace.id, deletePassword);
        await deleteWorkspace(activeWorkspace.id, () => {});
        setShowDeleteModal(false);
        setDeletePassword('');
        alertSuccess(`Workspace "${workspaceName}" deleted`);
      }
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : `Failed to ${wsDangerAction} workspace.`);
    } finally {
      setIsDeletingWs(false);
    }
  };

  const openAccessModal = async (member: MemberItem) => {
    const targetUserId = member.userId || member.id;
    const stored: StoredAccessMap = { ...loadStoredAccess(workspaceId, targetUserId) };
    if (isLiveServer && workspaceId && workspaceId !== 'default') {
      try {
        const res = await authApi.getUserResourceAccess(workspaceId, targetUserId);
        if (res?.items && res.items.length > 0) {
          for (const rule of res.items) {
            const key = `${rule.resource_type === 'connection' ? 'conn' : rule.resource_type}:${rule.resource_id}`;
            stored[key] = {
              hasAccess: rule.has_access,
              role: (rule.role as 'admin' | 'member' | 'viewer') || 'member',
            };
          }
        }
      } catch {
        // fallback to local cache if server call fails
      }
    }
    const defaultAccess = Object.keys(stored).length === 0;
    const draft: StoredAccessMap = {};
    for (const f of folders) {
      const key = `folder:${f.id}`;
      draft[key] = stored[key] || { hasAccess: defaultAccess, role: 'member' };
    }
    for (const c of connections) {
      const key = `conn:${c.id}`;
      draft[key] = stored[key] || { hasAccess: defaultAccess, role: 'member' };
    }
    setAccessMapDraft(draft);
    setAccessSearch('');
    setAccessMember(member);
  };

  const saveAccessModal = async () => {
    if (!accessMember) return;
    const targetUserId = accessMember.userId || accessMember.id;
    try {
      localStorage.setItem(getAccessKey(workspaceId, targetUserId), JSON.stringify(accessMapDraft));
    } catch {
      // ignore storage error
    }
    if (isLiveServer && workspaceId && workspaceId !== 'default') {
      const payload = Object.entries(accessMapDraft).map(([key, val]) => {
        const [kind, ...rest] = key.split(':');
        return {
          resource_type: kind === 'conn' ? 'connection' : kind,
          resource_id: rest.join(':'),
          has_access: val.hasAccess,
          role: val.role,
        };
      });
      try {
        await authApi.setUserResourceAccess(workspaceId, targetUserId, payload);
      } catch {
        // keep local copy if offline
      }
    }
    setAccessVersion((v) => v + 1);
    setAccessMember(null);
    alertSuccess('Folder & connection permissions updated');
  };

  const accessItems = useMemo(() => {
    const folderMap = new Map(folders.map((f) => [f.id, f.name]));
    const all = [
      ...folders.map((f) => ({
        key: `folder:${f.id}`,
        kind: 'folder' as const,
        name: f.name,
        subtitle: f.parentId ? `Inside ${folderMap.get(f.parentId) || 'folder'}` : 'Root folder',
      })),
      ...connections.map((c) => ({
        key: `conn:${c.id}`,
        kind: 'conn' as const,
        name: c.name || c.host || c.driver,
        subtitle: `${c.driver}${c.host ? ` · ${c.host}` : ''}${c.folderId && folderMap.get(c.folderId) ? ` · ${folderMap.get(c.folderId)}` : ''}`,
      })),
    ];
    const q = accessSearch.trim().toLowerCase();
    return q ? all.filter((it) => it.name.toLowerCase().includes(q) || it.subtitle.toLowerCase().includes(q)) : all;
  }, [folders, connections, accessSearch]);

  const grantedAccessCount = Object.values(accessMapDraft).filter((v) => v.hasAccess).length;

  return (
    <div className="flex flex-col h-full -m-6 relative overflow-hidden">
      {/* Offline / Error Overlay (matching Koda API) */}
      {fetchError && (
        <div className="absolute inset-0 z-30 flex items-center justify-center p-6 bg-background/60 backdrop-blur-md">
          <div className="w-full max-w-md bg-surface border border-destructive/30 rounded-2xl p-6 shadow-2xl shadow-black/60 flex flex-col items-center text-center gap-4">
            <div className="size-16 rounded-2xl bg-destructive/15 border border-destructive/30 flex items-center justify-center text-destructive">
              <AlertCircle className="size-8" />
            </div>
            <div className="space-y-1.5">
              <h3 className="text-base font-bold text-foreground">Unable to connect to server</h3>
              <p className="text-xs text-muted-foreground max-w-sm">{fetchError}</p>
            </div>
            <Button className="w-full" disabled={isSyncing} onClick={handleSync}>
              <RefreshCw className={`size-4 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>{isSyncing ? 'Connecting...' : 'Retry Online'}</span>
            </Button>
          </div>
        </div>
      )}

      {/* Fixed Header (matching Koda API & Term) */}
      <div className="px-6 py-5 border-b border-border flex items-center justify-between gap-4 flex-wrap shrink-0 bg-surface-alt">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-base font-bold text-foreground">Teams &amp; Access Management</h2>
            {isLiveServer ? (
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[5px] text-2xs font-bold tracking-[0.05em] uppercase bg-primary/15 text-primary border border-primary/30">
                <span className="size-1.5 rounded-full bg-current animate-pulse" />
                Live Server Data
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[5px] text-2xs font-bold tracking-[0.05em] uppercase bg-muted text-foreground border border-border-strong">
                <span className="size-1.5 rounded-full bg-current" />
                Local Data
              </span>
            )}
            {pro && !proExpired && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[5px] text-2xs font-bold tracking-[0.05em] uppercase bg-primary/15 text-primary border border-primary/35">
                <Award className="size-3" />
                Pro Active
              </span>
            )}
            {proExpired && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[5px] text-2xs font-bold tracking-[0.05em] uppercase bg-destructive/15 text-destructive border border-destructive/35">
                <AlertCircle className="size-3" />
                Pro Expired
              </span>
            )}
            {!pro && !proExpired && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[5px] text-2xs font-bold tracking-[0.05em] uppercase bg-muted text-foreground border border-border-strong">
                <User className="size-3" />
                Free Plan
              </span>
            )}
            {pro && formattedExpiryDate && (
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[5px] text-label font-medium border ${
                  proExpired || (remainingDays !== null && remainingDays <= 7)
                    ? 'bg-warning/10 text-warning border-warning/30'
                    : 'bg-muted text-muted-foreground border-border'
                }`}
              >
                {proExpired
                  ? `Expired: ${formattedExpiryDate}`
                  : `Expires: ${formattedExpiryDate}${remainingDays !== null ? ` (${remainingDays} hari lagi)` : ''}`}
              </span>
            )}
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">
            Workspace members, role assignments, and folder/connection access permissions.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button variant="secondary" size="icon" onClick={handleSync} disabled={isSyncing} title="Refresh workspace">
            <RefreshCw className={`size-4 ${isSyncing ? 'animate-spin' : ''}`} />
          </Button>
          <Button
            onClick={() => {
              setInviteError('');
              setShowInviteModal(true);
            }}
          >
            <UserPlus className="size-4" />
            Invite Member
          </Button>
        </div>
      </div>

      {/* Scrollable Content */}
      <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
        {/* Team Summary Card */}
        <section className="flex items-center justify-between gap-4 px-5 py-4 rounded-[10px] border border-border bg-surface flex-wrap">
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-1.5 text-ui font-semibold text-foreground">
              <Users className="size-4 text-muted-foreground" />
              <span>Team Members</span>
            </div>
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground flex-wrap">
              <span>Active members in</span>
              {isRenaming ? (
                <div className="inline-flex items-center gap-1">
                  <input
                    autoFocus
                    value={renameDraft}
                    onChange={(e) => setRenameDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void handleConfirmRename();
                      if (e.key === 'Escape') setIsRenaming(false);
                    }}
                    className="h-6 px-2 rounded bg-surface-alt border border-primary text-xs text-foreground outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => void handleConfirmRename()}
                    className="p-0.5 text-primary hover:bg-hover rounded cursor-pointer"
                    title="Save"
                  >
                    <Check className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsRenaming(false)}
                    className="p-0.5 text-muted-foreground hover:bg-hover rounded cursor-pointer"
                    title="Cancel"
                  >
                    <X className="size-3.5" />
                  </button>
                </div>
              ) : (
                <>
                  <strong className="text-foreground font-semibold">{workspaceName}</strong>
                  <button
                    type="button"
                    onClick={() => {
                      setRenameDraft(workspaceName);
                      setIsRenaming(true);
                    }}
                    className="inline-flex items-center justify-center p-1 rounded text-muted-foreground hover:text-foreground hover:bg-hover cursor-pointer"
                    title="Rename Workspace"
                  >
                    <Pencil className="size-3" />
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-3">
            <Button variant="secondary" size="sm" onClick={handleSync} disabled={isSyncing} title="Sync workspace">
              <Cloud className="size-3.5" />
              <span>{isSyncing ? 'Syncing...' : 'Sync'}</span>
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                closeSettings();
                openPlanModal();
              }}
            >
              <RefreshCw className="size-3.5" />
              <span>{pro ? 'Renew' : 'Upgrade'}</span>
            </Button>
            <div className="flex flex-col items-end pl-2">
              <span className="text-lg font-bold text-foreground leading-tight font-mono">{allMembers.length}</span>
              <span className="text-2xs font-semibold tracking-[0.06em] text-muted-foreground mt-0.5 uppercase">
                Members
              </span>
            </div>
          </div>
        </section>

        {/* Active Members Table */}
        <section className="rounded-xl border border-border bg-surface overflow-hidden">
          <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-border flex-wrap">
            <div className="flex items-center gap-2 text-sm font-bold text-foreground">
              <span>Active Members</span>
              <span className="inline-flex items-center justify-center min-w-5.5 h-5 px-1.75 rounded-full bg-primary/15 text-primary border border-primary/25 text-label font-bold font-mono">
                {filteredMembers.length}
              </span>
            </div>
            <div className="relative flex items-center w-64 max-w-full">
              <Search className="size-3.5 text-muted-foreground absolute left-2.5 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search members..."
                className="w-full h-8 pl-8 pr-3 rounded-[7px] border border-border bg-surface-alt text-foreground text-xs outline-none focus:border-primary"
              />
            </div>
          </div>

          <div className="grid grid-cols-[4fr_2fr_3fr_2fr_1fr] items-center gap-3 px-5 py-2.5 text-label font-semibold tracking-[0.05em] text-muted-foreground uppercase border-b border-border bg-elevated/40">
            <div>Member</div>
            <div>Role</div>
            <div>Folder &amp; Connection Access</div>
            <div className="flex justify-center">Status</div>
            <div className="flex justify-end">Action</div>
          </div>

          <div className="divide-y divide-border">
            {filteredMembers.map((m) => {
              const isMemberOwner = m.role === 'owner';
              void accessVersion;
              const info = countGrantedAccess(workspaceId, m.userId || m.id);
              return (
                <div
                  key={m.id}
                  className="grid grid-cols-[4fr_2fr_3fr_2fr_1fr] items-center gap-3 px-5 py-3 hover:bg-hover/30"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="size-8 rounded-full flex items-center justify-center text-xs font-bold shrink-0 bg-primary/15 text-primary border border-primary/30">
                      {(m.name || m.email || 'U').charAt(0).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-foreground truncate">{m.name}</div>
                      <div className="text-2xs text-muted-foreground truncate font-mono">{m.email}</div>
                    </div>
                  </div>

                  <div>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-2xs font-semibold bg-primary/12 text-primary border border-primary/30 capitalize">
                      {isMemberOwner || m.role === 'admin' ? <Shield className="size-3" /> : <User className="size-3" />}
                      {m.role}
                    </span>
                  </div>

                  <div>
                    {isMemberOwner ? (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-2xs font-semibold bg-primary/12 text-primary border border-primary/30 font-mono">
                        <InfinityIcon className="size-3" />
                        All Folders &amp; Connections
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => openAccessModal(m)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-2xs font-semibold bg-primary/12 hover:bg-primary/20 text-primary border border-primary/30 font-mono cursor-pointer transition-colors"
                      >
                        <Folder className="size-3" />
                        <span>{info.custom ? `${info.count} Selected` : 'All Folders & Connections'}</span>
                      </button>
                    )}
                  </div>

                  <div className="flex justify-center">
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-2xs font-semibold border ${
                        m.status === 'active'
                          ? 'bg-primary/12 text-primary border-primary/25'
                          : 'bg-warning/12 text-warning border-warning/30'
                      }`}
                    >
                      <span className="size-1.5 rounded-full bg-current" />
                      {m.status === 'active' ? 'Active' : 'Pending'}
                    </span>
                  </div>

                  <div className="flex justify-end gap-1">
                    {isMemberOwner ? (
                      <span className="text-muted-foreground/60 p-1" title="Owner is protected">
                        <Lock className="size-3.5" />
                      </span>
                    ) : (
                      <>
                        {m.status === 'pending' && (
                          <button
                            type="button"
                            onClick={() => void handleResendInvitation(m)}
                            className="p-1.5 rounded text-muted-foreground hover:text-primary hover:bg-primary/15 cursor-pointer"
                            title="Resend invitation"
                          >
                            <Send className="size-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleRemoveMember(m)}
                          className="p-1.5 rounded text-muted-foreground hover:text-destructive hover:bg-destructive/15 cursor-pointer"
                          title={m.status === 'pending' ? 'Revoke invitation' : 'Remove member'}
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Pending Incoming Invitations */}
        {invitations.length > 0 && (
          <section className="rounded-xl border border-border bg-surface overflow-hidden">
            <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-border flex-wrap">
              <div className="flex items-center gap-2 text-sm font-bold text-foreground">
                <span>Pending Invitations</span>
                <span className="inline-flex items-center justify-center min-w-5.5 h-5 px-1.75 rounded-full bg-primary/15 text-primary border border-primary/25 text-label font-bold font-mono">
                  {invitations.length}
                </span>
              </div>
            </div>
            <div className="divide-y divide-border">
              {invitations.map((inv) => (
                <div key={inv.id} className="flex items-center justify-between gap-3 px-5 py-3.5">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-foreground truncate">{inv.workspace_name}</div>
                    <div className="text-2xs text-muted-foreground font-mono">
                      Invited by {inv.inviter_name} · Role: {inv.role}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={async () => {
                        try {
                          await authApi.rejectInvitation(inv.id);
                          setInvitations((prev) => prev.filter((x) => x.id !== inv.id));
                          alertSuccess(`Declined invitation to "${inv.workspace_name}"`);
                        } catch (err) {
                          setFetchError(err instanceof Error ? err.message : 'Failed to reject invitation.');
                        }
                      }}
                    >
                      Reject
                    </Button>
                    <Button
                      size="sm"
                      onClick={async () => {
                        try {
                          await authApi.acceptInvitation(inv.id, inv.dek_encrypted || '');
                          setInvitations((prev) => prev.filter((x) => x.id !== inv.id));
                          await loadWorkspaces();
                          alertSuccess(`Joined "${inv.workspace_name}"`);
                        } catch (err) {
                          setFetchError(err instanceof Error ? err.message : 'Failed to accept invitation.');
                        }
                      }}
                    >
                      Accept
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Danger Zone */}
        <section className="flex items-center justify-between gap-4 px-5 py-4 rounded-xl border border-destructive/35 bg-surface flex-wrap">
          <div className="flex flex-col gap-0.5">
            <div className="flex items-center gap-1.5 text-sm font-bold text-destructive">
              <AlertCircle className="size-4" />
              <span>Danger Zone</span>
            </div>
            <p className="text-xs text-muted-foreground">
              Permanently delete this workspace and its saved tabs.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {isLiveServer && (
              <Button variant="secondary" size="sm" onClick={handleLeaveWorkspace}>
                <LogOut className="size-3.5" />
                Leave Workspace
              </Button>
            )}
            {workspaces.length <= 1 ? (
              <span className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-border-strong bg-elevated text-muted-foreground text-xs font-semibold">
                <Lock className="size-3" />
                Last workspace protected
              </span>
            ) : (
              <Button variant="destructive" size="sm" onClick={() => void handleDeleteWorkspace()}>
                <Trash2 className="size-3.5" />
                Delete Workspace
              </Button>
            )}
          </div>
        </section>
      </div>

      {/* Invite Member Modal */}
      <Dialog open={showInviteModal} onClose={() => setShowInviteModal(false)}>
        <form onSubmit={handleInviteSubmit}>
          <DialogHeader>
            <div>
              <DialogTitle>Invite Member</DialogTitle>
              <DialogDescription>Add a team member to {workspaceName}</DialogDescription>
            </div>
          </DialogHeader>
          <DialogBody className="space-y-3">
            {inviteError && (
              <div className="p-2.5 rounded border border-destructive/30 bg-destructive/10 text-destructive text-xs">
                {inviteError}
              </div>
            )}
            <div className="space-y-1">
              <label className="text-xs font-semibold text-foreground">Email</label>
              <Input
                type="email"
                required
                autoFocus
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="teammate@company.com"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-semibold text-foreground">Role</label>
              <select
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as 'admin' | 'member' | 'viewer')}
                className="w-full h-9 px-3 rounded-md border border-border bg-surface text-foreground text-xs outline-none"
              >
                <option value="admin">Admin</option>
                <option value="member">Member</option>
                <option value="viewer">Viewer</option>
              </select>
            </div>
          </DialogBody>
          <DialogFooter>
            <Button variant="secondary" type="button" onClick={() => setShowInviteModal(false)}>
              Cancel
            </Button>
            <Button type="submit">Send Invite</Button>
          </DialogFooter>
        </form>
      </Dialog>

      {/* Cloud Delete Workspace Confirmation Modal */}
      <Dialog open={showDeleteModal} onClose={() => setShowDeleteModal(false)}>
        <form onSubmit={handleConfirmCloudDelete}>
          <DialogHeader>
            <div>
              <DialogTitle>{wsDangerAction === 'leave' ? 'Leave Workspace' : 'Delete Workspace'}</DialogTitle>
              <DialogDescription>
                Enter your password to {wsDangerAction === 'leave' ? 'leave' : 'permanently delete'}{' '}
                <span className="font-semibold text-foreground">{workspaceName}</span>.
              </DialogDescription>
            </div>
          </DialogHeader>
          <DialogBody className="space-y-3">
            {deleteError && (
              <div className="p-2.5 rounded border border-destructive/30 bg-destructive/10 text-destructive text-xs">
                {deleteError}
              </div>
            )}
            <div className="space-y-1">
              <label className="text-xs font-semibold text-foreground">Confirm Password *</label>
              <Input
                type="password"
                required
                autoFocus
                value={deletePassword}
                onChange={(e) => setDeletePassword(e.target.value)}
                placeholder="Enter your password..."
              />
            </div>
          </DialogBody>
          <DialogFooter>
            <Button variant="secondary" type="button" onClick={() => setShowDeleteModal(false)}>
              Cancel
            </Button>
            <Button variant="destructive" type="submit" disabled={isDeletingWs}>
              {isDeletingWs
                ? wsDangerAction === 'leave'
                  ? 'Leaving...'
                  : 'Deleting...'
                : wsDangerAction === 'leave'
                ? 'Leave Workspace'
                : 'Delete Permanently'}
            </Button>
          </DialogFooter>
        </form>
      </Dialog>

      {/* Folder & Connection Access Modal */}
      <Dialog open={!!accessMember} onClose={() => setAccessMember(null)}>
        <DialogHeader>
          <div>
            <DialogTitle>Folder &amp; Connection Access</DialogTitle>
            <DialogDescription>
              Manage permissions for <span className="font-semibold text-foreground">{accessMember?.name || accessMember?.email}</span>
            </DialogDescription>
          </div>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-3 max-h-[60vh] overflow-hidden">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <Input
              value={accessSearch}
              onChange={(e) => setAccessSearch(e.target.value)}
              placeholder="Search folders or connections..."
              className="h-8 text-xs flex-1 min-w-45"
            />
            <div className="flex items-center gap-1.5">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  const next = { ...accessMapDraft };
                  Object.keys(next).forEach((k) => { next[k] = { ...next[k], hasAccess: true }; });
                  setAccessMapDraft(next);
                }}
              >
                Select All
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  const next = { ...accessMapDraft };
                  Object.keys(next).forEach((k) => { next[k] = { ...next[k], hasAccess: false }; });
                  setAccessMapDraft(next);
                }}
              >
                Revoke All
              </Button>
            </div>
          </div>

          <div className="text-2xs text-muted-foreground flex items-center justify-between">
            <span>{grantedAccessCount} of {Object.keys(accessMapDraft).length} folders/connections granted</span>
            <span>Saved locally per workspace member</span>
          </div>

          <div className="flex-1 overflow-y-auto border border-border rounded-lg divide-y divide-border bg-background/40">
            {accessItems.length === 0 ? (
              <div className="p-6 text-center text-xs text-muted-foreground">
                No folders or connections found.
              </div>
            ) : (
              accessItems.map((it) => {
                const entry = accessMapDraft[it.key] || { hasAccess: false, role: 'member' as const };
                return (
                  <div key={it.key} className="flex items-center justify-between gap-3 px-3 py-2.5 hover:bg-hover/30">
                    <label className="flex items-center gap-2.5 min-w-0 flex-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={entry.hasAccess}
                        onChange={() =>
                          setAccessMapDraft((prev) => ({
                            ...prev,
                            [it.key]: { ...entry, hasAccess: !entry.hasAccess },
                          }))
                        }
                        className="size-4 accent-primary cursor-pointer"
                      />
                      <span className="inline-flex items-center justify-center size-7 rounded-md bg-elevated border border-border text-muted-foreground shrink-0">
                        {it.kind === 'folder' ? <Folder className="size-3.5" /> : <Database className="size-3.5" />}
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-foreground truncate flex items-center gap-1.5">
                          <span className="truncate">{it.name}</span>
                          <span className="text-3xs uppercase px-1.5 py-0.5 rounded bg-muted text-muted-foreground border border-border shrink-0">
                            {it.kind === 'folder' ? 'folder' : 'connection'}
                          </span>
                        </div>
                        <div className="text-2xs text-muted-foreground truncate font-mono">{it.subtitle}</div>
                      </div>
                    </label>
                    <select
                      value={entry.role}
                      disabled={!entry.hasAccess}
                      onChange={(e) =>
                        setAccessMapDraft((prev) => ({
                          ...prev,
                          [it.key]: { ...entry, role: e.target.value as 'admin' | 'member' | 'viewer' },
                        }))
                      }
                      className="h-7 px-2 rounded border border-border bg-surface text-foreground text-xs outline-none disabled:opacity-40"
                    >
                      <option value="admin">Admin</option>
                      <option value="member">Member</option>
                      <option value="viewer">Viewer</option>
                    </select>
                  </div>
                );
              })
            )}
          </div>
        </DialogBody>
        <DialogFooter>
          <Button variant="secondary" onClick={() => setAccessMember(null)}>
            Cancel
          </Button>
          <Button onClick={saveAccessModal}>Save Permissions</Button>
        </DialogFooter>
      </Dialog>
    </div>
  );
};
