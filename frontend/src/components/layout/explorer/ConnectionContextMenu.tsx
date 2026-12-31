import React from 'react';
import {
  LuActivity as Activity,
  LuCheck as Check,
  LuDatabase as Database,
  LuEraser as Eraser,
  LuEye as Eye,
  LuFilter as Filter,
  LuFolder as Folder,
  LuFolderInput as FolderInput,
  LuFolderPlus as FolderPlus,
  LuLayers as Layers,
  LuLink2 as Link2,
  LuPencil as Pencil,
  LuPlus as Plus,
  LuPower as Power,
  LuPowerOff as PowerOff,
  LuRefreshCw as RefreshCw,
  LuShieldAlert as ShieldAlert,
  LuShieldCheck as ShieldCheck,
  LuSparkles as Sparkles,
  LuTerminal as Terminal,
  LuTrash2 as Trash2,
  LuUser as User,
  LuWrench as Wrench,
  LuZap as Zap,
  LuClock as Clock,
  LuCopy as Copy,
  LuCode as Code,
  LuDownload as Download,
  LuUpload as Upload,
  LuFileCode as FileCode,
  LuBookOpen as BookOpen,
  LuHash as Hash,
  LuKey as Key,
  LuLock as Lock,
  LuSearch as Search,
  LuTriangleAlert as AlertTriangle,
  LuArrowDownUp as ArrowDownUp,
  LuArrowRightLeft as ArrowRightLeft,
  LuUnlink as Unlink,
} from 'react-icons/lu';
import { ConnectionConfig, ConnectionFolder } from '../../../types/domain';
import { getDefaultDatabase, getDefaultSchema, getDriverCapabilities } from '../../../utils/driverCapabilities';
import { alertSuccess, alertError } from '../../../stores/useAlertStore';
import { ConnectionService } from '../../../../bindings/github.com/kodahq-cloud/db/internal/services';
import type { ContextMenuState } from './explorerUtils';

export interface ConnectionContextMenuProps {
  contextMenu: ContextMenuState & { connection: ConnectionConfig };
  connectionFolders: Record<string, string | null>;
  folders: ConnectionFolder[];
  closeContextMenu: () => void;
  moveConnectionToFolder: (connId: string, folderId: string | null) => void;
  handleOpenCreateTable: (conn: ConnectionConfig, database: string, schema?: string) => void;
  handleOpenCreateDatabase: (conn: ConnectionConfig) => void;
  handleOpenCreateFolder: (moveConnId?: string | null) => void;
  handleOpenDatabaseFilter: (conn: ConnectionConfig) => void;
  handleOpenAttachSQLite: (conn: ConnectionConfig) => void;
  handleOpenERDiagram: (connId: string, db: string, schema: string) => void;
  handleOpenUsersTab: (conn: ConnectionConfig) => void;
  handleOpenActivityMonitor: (conn: ConnectionConfig) => void;
  handleNewConsole: (connId: string, db?: string, schema?: string) => void;
  handleEditConnection: (connId: string) => void;
  handleRefreshConnection: (connId: string) => void;
  handleDeleteConnection: (connId: string, name: string) => void;
  handleSQLiteMaintenance: (...args: any[]) => any;
  setSqliteInfoModal: React.Dispatch<React.SetStateAction<any>>;
  setRedisInfoModal: React.Dispatch<React.SetStateAction<any>>;
  setRedisPubSubModal: React.Dispatch<React.SetStateAction<any>>;
  setRedisFlushModal: React.Dispatch<React.SetStateAction<any>>;
  setQdrantInfoModal: React.Dispatch<React.SetStateAction<any>>;
  setEsInfoModal: React.Dispatch<React.SetStateAction<any>>;
  setMongoInfoModal: React.Dispatch<React.SetStateAction<any>>;
}

export const ConnectionContextMenu: React.FC<ConnectionContextMenuProps> = ({
  contextMenu,
  connectionFolders,
  folders,
  closeContextMenu,
  moveConnectionToFolder,
  handleOpenCreateTable,
  handleOpenCreateDatabase,
  handleOpenCreateFolder,
  handleOpenDatabaseFilter,
  handleOpenAttachSQLite,
  handleOpenERDiagram,
  handleOpenUsersTab,
  handleOpenActivityMonitor,
  handleNewConsole,
  handleEditConnection,
  handleRefreshConnection,
  handleDeleteConnection,
  handleSQLiteMaintenance,
  setSqliteInfoModal,
  setRedisInfoModal,
  setRedisPubSubModal,
  setRedisFlushModal,
  setQdrantInfoModal,
  setEsInfoModal,
  setMongoInfoModal,
}) => {
  return (
            <>
              {contextMenu.connection.driver === 'sqlite' ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      closeContextMenu();
                      handleOpenCreateTable(contextMenu.connection!, 'main', 'main');
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group font-medium"
                  >
                    <Plus className="size-3.5 text-primary group-hover:text-white" />
                    <span>New Table...</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const conn = contextMenu.connection!;
                      closeContextMenu();
                      handleOpenAttachSQLite(conn);
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                  >
                    <Link2 className="size-3.5 text-accent-cyan group-hover:text-white" />
                    <span>Attach Database...</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const conn = contextMenu.connection!;
                      closeContextMenu();
                      setSqliteInfoModal({
                        isOpen: true,
                        connectionId: conn.id,
                        connectionName: conn.name,
                        database: 'main',
                      });
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group font-medium"
                  >
                    <Activity className="size-3.5 text-accent-cyan group-hover:text-white" />
                    <span>Database Info &amp; Pragmas...</span>
                  </button>

                  <div className="my-1 border-t border-border" />
                  <div className="px-2.5 py-0.5 text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
                    SQLite Maintenance
                  </div>

                  {!contextMenu.connection.isReadOnly && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          const conn = contextMenu.connection!;
                          closeContextMenu();
                          handleSQLiteMaintenance(conn, 'main', 'VACUUM');
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                      >
                        <Wrench className="size-3.5 text-warning group-hover:text-white" />
                        <span>VACUUM</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          const conn = contextMenu.connection!;
                          closeContextMenu();
                          handleSQLiteMaintenance(conn, 'main', 'ANALYZE');
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                      >
                        <Wrench className="size-3.5 text-warning group-hover:text-white" />
                        <span>ANALYZE</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          const conn = contextMenu.connection!;
                          closeContextMenu();
                          handleSQLiteMaintenance(conn, 'main', 'OPTIMIZE');
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                      >
                        <Sparkles className="size-3.5 text-warning group-hover:text-white" />
                        <span>PRAGMA optimize</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          const conn = contextMenu.connection!;
                          closeContextMenu();
                          handleSQLiteMaintenance(conn, 'main', 'WAL_CHECKPOINT');
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                      >
                        <Wrench className="size-3.5 text-warning group-hover:text-white" />
                        <span>PRAGMA wal_checkpoint(TRUNCATE)</span>
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      const conn = contextMenu.connection!;
                      closeContextMenu();
                      handleSQLiteMaintenance(conn, 'main', 'INTEGRITY_CHECK');
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                  >
                    <ShieldCheck className="size-3.5 text-success group-hover:text-white" />
                    <span>PRAGMA integrity_check</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const conn = contextMenu.connection!;
                      closeContextMenu();
                      handleSQLiteMaintenance(conn, 'main', 'FOREIGN_KEY_CHECK');
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                  >
                    <ShieldCheck className="size-3.5 text-success group-hover:text-white" />
                    <span>PRAGMA foreign_key_check</span>
                  </button>
                  <div className="my-1 border-t border-border" />
                </>
              ) : contextMenu.connection.driver === 'qdrant' ? (
                !contextMenu.connection.isReadOnly && (
                  <button
                    type="button"
                    onClick={() => {
                      closeContextMenu();
                      handleOpenCreateTable(contextMenu.connection!, 'default', 'default');
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group font-medium"
                  >
                    <Plus className="size-3.5 text-primary group-hover:text-white" />
                    <span>New Collection...</span>
                  </button>
                )
              ) : contextMenu.connection.driver === 'elasticsearch' ? (
                !contextMenu.connection.isReadOnly && (
                  <button
                    type="button"
                    onClick={() => {
                      closeContextMenu();
                      handleOpenCreateTable(contextMenu.connection!, 'default', 'default');
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group font-medium"
                  >
                    <Plus className="size-3.5 text-primary group-hover:text-white" />
                    <span>New Index...</span>
                  </button>
                )
              ) : contextMenu.connection.driver === 'vault' ? (
                <button
                  type="button"
                  onClick={() => {
                    const conn = contextMenu.connection!;
                    closeContextMenu();
                    handleOpenCreateTable(conn, 'main', 'main');
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-accent-emerald-strong hover:text-white text-foreground transition-colors text-left cursor-pointer group font-medium"
                >
                  <Plus className="size-3.5 text-success group-hover:text-white" />
                  <span>New Vault Table...</span>
                </button>
              ) : contextMenu.connection.driver !== 'oracle' ? (
                <button
                  type="button"
                  onClick={() => {
                    closeContextMenu();
                    handleOpenCreateDatabase(contextMenu.connection!);
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                >
                  <Plus className="size-3.5 text-primary group-hover:text-white" />
                  <span>New Database...</span>
                </button>
              ) : null}

              <button
                type="button"
                onClick={() => {
                  closeContextMenu();
                  handleNewConsole(contextMenu.connection!.id, contextMenu.connection!.databaseName);
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
              >
                <Terminal className="size-3.5 text-muted-foreground group-hover:text-white" />
                <span>New Query Console</span>
              </button>

              {getDriverCapabilities(contextMenu.connection.driver).supportsErDiagram && (
                <button
                  type="button"
                  onClick={() => {
                    closeContextMenu();
                    handleOpenERDiagram(
                      contextMenu.connection!.id,
                      contextMenu.database || getDefaultDatabase(contextMenu.connection!.driver),
                      contextMenu.schema || getDefaultSchema(contextMenu.connection!.driver, contextMenu.database)
                    );
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                >
                  <Layers className="size-3.5 text-primary group-hover:text-white" />
                  <span>Open ER Diagram...</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  closeContextMenu();
                  handleEditConnection(contextMenu.connection!.id);
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
              >
                <Pencil className="size-3.5 text-muted-foreground group-hover:text-white" />
                <span>Edit Connection...</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  closeContextMenu();
                  handleRefreshConnection(contextMenu.connection!.id);
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
              >
                <RefreshCw className="size-3.5 text-muted-foreground group-hover:text-white" />
                <span>Refresh Connection</span>
              </button>

              {contextMenu.connection.driver !== 'sqlite' &&
                contextMenu.connection.driver !== 'vault' &&
                contextMenu.connection.driver !== 'qdrant' &&
                contextMenu.connection.driver !== 'elasticsearch' && (
                <button
                  type="button"
                  onClick={() => {
                    const conn = contextMenu.connection!;
                    closeContextMenu();
                    handleOpenUsersTab(conn);
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-warning hover:text-white text-warning transition-colors text-left cursor-pointer group"
                >
                  <User className="size-3.5 text-warning group-hover:text-white" />
                  <span>Manage Users & Permissions...</span>
                </button>
              )}

              {contextMenu.connection.driver !== 'sqlite' &&
                contextMenu.connection.driver !== 'vault' &&
                contextMenu.connection.driver !== 'qdrant' &&
                contextMenu.connection.driver !== 'elasticsearch' && (
                <button
                  type="button"
                  onClick={() => {
                    const conn = contextMenu.connection!;
                    closeContextMenu();
                    handleOpenActivityMonitor(conn);
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-accent-cyan hover:text-white text-accent-cyan-soft transition-colors text-left cursor-pointer group"
                >
                  <Activity className="size-3.5 text-accent-cyan group-hover:text-white" />
                  <span>Server Activity / Process Monitor...</span>
                </button>
              )}

              {contextMenu.connection.driver !== 'sqlite' &&
                contextMenu.connection.driver !== 'vault' &&
                contextMenu.connection.driver !== 'qdrant' &&
                contextMenu.connection.driver !== 'elasticsearch' && (
                <button
                  type="button"
                  onClick={() => {
                    const conn = contextMenu.connection!;
                    closeContextMenu();
                    handleOpenDatabaseFilter(conn);
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                >
                  <Filter className="size-3.5 text-muted-foreground group-hover:text-white" />
                  <span>Select Visible Schemas / Databases...</span>
                </button>
              )}

              {/* Move to Folder / Group Section */}
              <div className="my-1 border-t border-border" />
              <div className="px-2.5 py-1 text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
                Folder / Group
              </div>
              {folders.map((f) => {
                const isCurrent = connectionFolders[contextMenu.connection!.id] === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => {
                      const connId = contextMenu.connection!.id;
                      closeContextMenu();
                      moveConnectionToFolder(connId, isCurrent ? null : f.id);
                    }}
                    className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Folder
                        className="size-3.5 shrink-0"
                        style={{ color: f.color || '#3b82f6' }}
                      />
                      <span className="truncate">{f.name}</span>
                    </div>
                    {isCurrent && <Check className="size-3.5 text-success group-hover:text-white shrink-0" />}
                  </button>
                );
              })}

              {connectionFolders[contextMenu.connection.id] && (
                <button
                  type="button"
                  onClick={() => {
                    const connId = contextMenu.connection!.id;
                    closeContextMenu();
                    moveConnectionToFolder(connId, null);
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-muted-foreground transition-colors text-left cursor-pointer group"
                >
                  <FolderInput className="size-3.5 text-muted-foreground group-hover:text-white" />
                  <span>Remove from Folder (Ungroup)</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  const connId = contextMenu.connection!.id;
                  closeContextMenu();
                  handleOpenCreateFolder(connId);
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-primary transition-colors text-left cursor-pointer group"
              >
                <FolderPlus className="size-3.5 text-primary group-hover:text-white" />
                <span>New Folder with this Connection...</span>
              </button>

              {contextMenu.connection.driver?.toLowerCase() === 'qdrant' && (
                <button
                  type="button"
                  onClick={() => {
                    const connId = contextMenu.connection!.id;
                    const connName = contextMenu.connection!.name;
                    closeContextMenu();
                    setQdrantInfoModal({
                      isOpen: true,
                      connectionId: connId,
                      connectionName: connName,
                    });
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group font-medium"
                >
                  <Activity className="size-3.5 text-destructive group-hover:text-white" />
                  <span>Server &amp; Cluster Info...</span>
                </button>
              )}

              {contextMenu.connection.driver === 'elasticsearch' && (
                <button
                  type="button"
                  onClick={() => {
                    const connId = contextMenu.connection!.id;
                    const connName = contextMenu.connection!.name;
                    closeContextMenu();
                    setEsInfoModal({
                      isOpen: true,
                      connectionId: connId,
                      connectionName: connName,
                    });
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group font-medium"
                >
                  <Activity className="size-3.5 text-warning group-hover:text-white" />
                  <span>Cluster Health &amp; Info...</span>
                </button>
              )}

              {contextMenu.connection.driver === 'mongodb' && (
                <button
                  type="button"
                  onClick={() => {
                    const connId = contextMenu.connection!.id;
                    const connName = contextMenu.connection!.name;
                    closeContextMenu();
                    setMongoInfoModal({
                      isOpen: true,
                      connectionId: connId,
                      connectionName: connName,
                    });
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-accent-emerald-strong hover:text-white text-success transition-colors text-left cursor-pointer group font-medium"
                >
                  <Activity className="size-3.5 text-success group-hover:text-white" />
                  <span>MongoDB Server &amp; Replica Info...</span>
                </button>
              )}

              {contextMenu.connection.driver?.toLowerCase() === 'redis' && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const connId = contextMenu.connection!.id;
                      const connName = contextMenu.connection!.name;
                      closeContextMenu();
                      setRedisInfoModal({
                        isOpen: true,
                        connectionId: connId,
                        connectionName: connName,
                      });
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group font-medium"
                  >
                    <Activity className="size-3.5 text-destructive group-hover:text-white" />
                    <span>Server Info & Stats</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const conn = contextMenu.connection!;
                      closeContextMenu();
                      setRedisPubSubModal({
                        isOpen: true,
                        connectionId: conn.id,
                        connectionName: conn.name,
                        isReadOnly: Boolean(conn.isReadOnly),
                      });
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                  >
                    <Activity className="size-3.5 text-success group-hover:text-white" />
                    <span>Pub/Sub Monitor...</span>
                  </button>

                  {!contextMenu.connection.isReadOnly && (
                    <button
                      type="button"
                      onClick={() => {
                        const connId = contextMenu.connection!.id;
                        closeContextMenu();
                        setRedisFlushModal({
                          isOpen: true,
                          connectionId: connId,
                          database: 'db0',
                          mode: 'FLUSHALL',
                        });
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-accent-rose-strong hover:text-white text-destructive group-hover:text-white transition-colors text-left cursor-pointer group font-medium"
                    >
                      <Trash2 className="size-3.5 text-destructive group-hover:text-white" />
                      <span>Flush All Databases (FLUSHALL)...</span>
                    </button>
                  )}
                </>
              )}

              <div className="my-1 border-t border-border" />

              <button
                type="button"
                onClick={() => {
                  closeContextMenu();
                  handleDeleteConnection(contextMenu.connection!.id, contextMenu.connection!.name);
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-accent-rose-strong hover:text-white text-destructive transition-colors text-left cursor-pointer group"
              >
                <Trash2 className="size-3.5 text-destructive group-hover:text-white" />
                <span>Delete Connection</span>
              </button>
            </>
  );
};
