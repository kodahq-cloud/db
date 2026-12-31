import React from 'react';
import {
  LuActivity as Activity,
  LuCheck as Check,
  LuClock as Clock,
  LuCode as Code,
  LuCopy as Copy,
  LuDatabase as Database,
  LuDownload as Download,
  LuEraser as Eraser,
  LuEye as Eye,
  LuFileCode as FileCode,
  LuFilter as Filter,
  LuFolder as Folder,
  LuFolderInput as FolderInput,
  LuFolderPlus as FolderPlus,
  LuHash as Hash,
  LuKey as Key,
  LuLayers as Layers,
  LuLink2 as Link2,
  LuLock as Lock,
  LuPencil as Pencil,
  LuPlus as Plus,
  LuPower as Power,
  LuPowerOff as PowerOff,
  LuRefreshCw as RefreshCw,
  LuSearch as Search,
  LuShieldAlert as ShieldAlert,
  LuShieldCheck as ShieldCheck,
  LuSparkles as Sparkles,
  LuTerminal as Terminal,
  LuTrash2 as Trash2,
  LuUnlink as Unlink,
  LuUpload as Upload,
  LuUser as User,
  LuWrench as Wrench,
  LuZap as Zap,
} from 'react-icons/lu';
import { ConnectionConfig } from '../../../types/domain';
import { Call } from '@wailsio/runtime';
import { getDefaultDatabase, getDefaultSchema, getDriverCapabilities } from '../../../utils/driverCapabilities';
import { useConnectionStore } from '../../../stores/useConnectionStore';
import { alertError, alertInfo, alertSuccess, alertWarning, confirmDialog } from '../../../stores/useAlertStore';
import { SchemaService } from '../../../../bindings/github.com/kodahq-cloud/db/internal/services';
import type { ContextMenuState } from './explorerUtils';

export interface DatabaseContextMenuProps {
  contextMenu: ContextMenuState & { connection: ConnectionConfig; database: string };
  serverInfoByConnId: Record<string, any>;
  getBackupCliTool: (drv?: string) => string;
  getRestoreCliTool: (drv?: string, filePath?: string) => string;
  closeContextMenu: () => void;
  openTab: (tab: any) => void;
  openDdlModal: (opts: any) => void;
  setActiveConnection: (id: string, database?: string, schema?: string) => void;
  handleCopyText: (text: string) => void;
  handleOpenAttachSQLite: (conn: ConnectionConfig) => void;
  handleDetachSQLiteDatabase: (conn: ConnectionConfig, dbAlias: string) => void;
  handleSQLiteMaintenance: (...args: any[]) => any;
  handleOpenCreateTable: (conn: ConnectionConfig, database: string, schema?: string) => void;
  handleOpenCreateSchema: (conn: ConnectionConfig, database: string) => void;
  handleOpenCreateTableGroup: (connId: string, database: string) => void;
  handleOpenERDiagram: (connId: string, db: string, schema: string) => void;
  handleOpenBackupModal: (conn: ConnectionConfig, database: string) => void;
  handleOpenRestoreModal: (conn: ConnectionConfig, database: string) => void;
  handleNewConsole: (connId: string, db?: string, schema?: string) => void;
  handleRefreshDatabase: (connId: string, dbName: string) => void;
  handleEditDatabase: (conn: ConnectionConfig, dbName: string) => void;
  handleDeleteDatabase: (conn: ConnectionConfig, dbName: string) => void;
  setSqliteInfoModal: React.Dispatch<React.SetStateAction<any>>;
  setRedisAddKeyModal: React.Dispatch<React.SetStateAction<any>>;
  setRedisFlushModal: React.Dispatch<React.SetStateAction<any>>;
  setRedisInfoModal: React.Dispatch<React.SetStateAction<any>>;
  setRedisPubSubModal: React.Dispatch<React.SetStateAction<any>>;
  setMariaDbSequenceModal: React.Dispatch<React.SetStateAction<any>>;
  setMysqlEventModal: React.Dispatch<React.SetStateAction<any>>;
}

export const DatabaseContextMenu: React.FC<DatabaseContextMenuProps> = ({
  contextMenu,
  serverInfoByConnId,
  getBackupCliTool,
  getRestoreCliTool,
  closeContextMenu,
  openTab,
  openDdlModal,
  setActiveConnection,
  handleCopyText,
  handleOpenAttachSQLite,
  handleDetachSQLiteDatabase,
  handleSQLiteMaintenance,
  handleOpenCreateTable,
  handleOpenCreateSchema,
  handleOpenCreateTableGroup,
  handleOpenERDiagram,
  handleOpenBackupModal,
  handleOpenRestoreModal,
  handleNewConsole,
  handleRefreshDatabase,
  handleEditDatabase,
  handleDeleteDatabase,
  setSqliteInfoModal,
  setRedisAddKeyModal,
  setRedisFlushModal,
  setRedisInfoModal,
  setRedisPubSubModal,
  setMariaDbSequenceModal,
  setMysqlEventModal,
}) => {
  return (
            <>
              {contextMenu.connection.driver === 'sqlite' && (
                <>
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

                  {contextMenu.database !== 'main' && contextMenu.database !== 'temp' && (
                    <button
                      type="button"
                      onClick={() => {
                        const conn = contextMenu.connection!;
                        const dbName = contextMenu.database!;
                        closeContextMenu();
                        handleDetachSQLiteDatabase(conn, dbName);
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-accent-rose-strong hover:text-white text-destructive transition-colors text-left cursor-pointer group"
                    >
                      <Unlink className="size-3.5 text-destructive group-hover:text-white" />
                      <span>Detach Database...</span>
                    </button>
                  )}

                  <div className="my-1 border-t border-border" />
                  <div className="px-2.5 py-0.5 text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
                    SQLite Maintenance ({contextMenu.database})
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      const conn = contextMenu.connection!;
                      const dbName = contextMenu.database!;
                      closeContextMenu();
                      setSqliteInfoModal({
                        isOpen: true,
                        connectionId: conn.id,
                        connectionName: conn.name,
                        database: dbName,
                      });
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group font-medium"
                  >
                    <Activity className="size-3.5 text-accent-cyan group-hover:text-white" />
                    <span>Database Info &amp; Pragmas...</span>
                  </button>

                  {!contextMenu.connection.isReadOnly && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          const conn = contextMenu.connection!;
                          const dbName = contextMenu.database!;
                          closeContextMenu();
                          handleSQLiteMaintenance(conn, dbName, 'VACUUM');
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
                          const dbName = contextMenu.database!;
                          closeContextMenu();
                          handleSQLiteMaintenance(conn, dbName, 'ANALYZE');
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
                          const dbName = contextMenu.database!;
                          closeContextMenu();
                          handleSQLiteMaintenance(conn, dbName, 'OPTIMIZE');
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
                          const dbName = contextMenu.database!;
                          closeContextMenu();
                          handleSQLiteMaintenance(conn, dbName, 'WAL_CHECKPOINT');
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
                      const dbName = contextMenu.database!;
                      closeContextMenu();
                      handleSQLiteMaintenance(conn, dbName, 'INTEGRITY_CHECK');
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
                      const dbName = contextMenu.database!;
                      closeContextMenu();
                      handleSQLiteMaintenance(conn, dbName, 'FOREIGN_KEY_CHECK');
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                  >
                    <ShieldCheck className="size-3.5 text-success group-hover:text-white" />
                    <span>PRAGMA foreign_key_check</span>
                  </button>
                  <div className="my-1 border-t border-border" />
                </>
              )}
              {contextMenu.connection.driver?.toLowerCase() === 'redis' && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      closeContextMenu();
                      setActiveConnection(contextMenu.connection!.id, contextMenu.database!, contextMenu.database!);
                      openTab({
                        id: `table-${contextMenu.connection!.id}-${contextMenu.database}-keys`,
                        type: 'table_data',
                        title: `${contextMenu.database} (keys)`,
                        connectionId: contextMenu.connection!.id,
                        driver: contextMenu.connection!.driver,
                        database: contextMenu.database!,
                        schema: contextMenu.database!,
                        table: 'keys',
                      });
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group font-medium"
                  >
                    <Eye className="size-3.5 text-primary group-hover:text-white" />
                    <span>View Keys</span>
                  </button>

                  {!contextMenu.connection.isReadOnly && (
                    <button
                      type="button"
                      onClick={() => {
                        const connId = contextMenu.connection!.id;
                        const dbName = contextMenu.database!;
                        closeContextMenu();
                        setActiveConnection(connId, dbName, dbName);
                        setRedisAddKeyModal({
                          isOpen: true,
                          connectionId: connId,
                          database: dbName,
                        });
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group font-medium"
                    >
                      <Plus className="size-3.5 text-success group-hover:text-white" />
                      <span>Add New Key...</span>
                    </button>
                  )}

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
                        const dbName = contextMenu.database!;
                        closeContextMenu();
                        setRedisFlushModal({
                          isOpen: true,
                          connectionId: connId,
                          database: dbName,
                          mode: 'FLUSHDB',
                        });
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-accent-rose-strong hover:text-white text-destructive group-hover:text-white transition-colors text-left cursor-pointer group font-medium"
                    >
                      <Trash2 className="size-3.5 text-destructive group-hover:text-white" />
                      <span>Flush Database...</span>
                    </button>
                  )}
                  <div className="my-1 border-t border-border" />
                </>
              )}

              {contextMenu.connection.driver === 'postgres' && (
                <button
                  type="button"
                  onClick={async () => {
                    const conn = contextMenu.connection!;
                    const dbName = contextMenu.database!;
                    closeContextMenu();
                    try {
                      const st: any = await Call.ByName(
                        'github.com/kodahq-cloud/db/internal/services.SchemaService.GetPgVectorStatus',
                        conn.id,
                        dbName
                      );
                      if (!st?.installed) {
                        if (conn.isReadOnly) {
                          alertWarning('pgvector', `pgvector is not installed in "${dbName}" (read-only connection).`);
                          return;
                        }
                        const ok = await confirmDialog({
                          title: 'Install pgvector Extension',
                          message: `Install pgvector extension (default v${st?.defaultVersion || 'latest'}) in database "${dbName}"?`,
                          confirmLabel: 'Install pgvector',
                        });
                        if (!ok) return;
                        const res: any = await Call.ByName(
                          'github.com/kodahq-cloud/db/internal/services.SchemaService.InstallOrUpgradePgVector',
                          conn.id,
                          dbName,
                          'install'
                        );
                        alertSuccess('pgvector Installed', `pgvector v${res?.installedVersion || ''} is now active in "${dbName}".`);
                      } else if (st.defaultVersion && st.installedVersion !== st.defaultVersion && !conn.isReadOnly) {
                        const ok = await confirmDialog({
                          title: 'Upgrade pgvector Extension',
                          message: `pgvector v${st.installedVersion} is installed in "${dbName}". Upgrade to v${st.defaultVersion}?`,
                          confirmLabel: 'Upgrade',
                        });
                        if (!ok) return;
                        const res: any = await Call.ByName(
                          'github.com/kodahq-cloud/db/internal/services.SchemaService.InstallOrUpgradePgVector',
                          conn.id,
                          dbName,
                          'upgrade'
                        );
                        alertSuccess('pgvector Upgraded', `pgvector upgraded to v${res?.installedVersion || st.defaultVersion}.`);
                      } else {
                        alertInfo(
                          'pgvector Status',
                          `pgvector v${st.installedVersion} is installed in "${dbName}" (HNSW: ${st.supportsHnsw ? 'yes' : 'no'}, halfvec: ${st.supportsHalfvec ? 'yes' : 'no'}, iterative_scan: ${st.supportsIterative ? 'yes' : 'no'}).`
                        );
                      }
                    } catch (err: any) {
                      alertError('pgvector Check Failed', err?.message || String(err));
                    }
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group font-medium"
                >
                  <Layers className="size-3.5 text-success group-hover:text-white" />
                  <span>pgvector Extension Status / Install...</span>
                </button>
              )}

              {contextMenu.connection.driver?.toLowerCase() !== 'redis' && (
                <button
                  type="button"
                  onClick={() => {
                    closeContextMenu();
                    handleOpenCreateTable(
                      contextMenu.connection!,
                      contextMenu.database!,
                      contextMenu.schema || contextMenu.database!
                    );
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group font-medium"
                >
                  <Plus className="size-3.5 text-primary group-hover:text-white" />
                  <span>
                    {contextMenu.connection.driver === 'mongodb' || contextMenu.connection.driver === 'qdrant'
                      ? 'New Collection...'
                      : 'New Table...'}
                  </span>
                </button>
              )}

              {contextMenu.connection.driver === 'postgres' && (
                <button
                  type="button"
                  onClick={() => {
                    closeContextMenu();
                    handleOpenCreateSchema(contextMenu.connection!, contextMenu.database!);
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group font-medium"
                >
                  <Layers className="size-3.5 text-accent-cyan group-hover:text-white" />
                  <span>New Schema...</span>
                </button>
              )}

              {(contextMenu.connection.driver === 'mysql' || contextMenu.connection.driver === 'mariadb') && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const connId = contextMenu.connection!.id;
                      const db = contextMenu.database!;
                      closeContextMenu();
                      handleOpenCreateTableGroup(connId, db);
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group font-medium"
                  >
                    <FolderPlus className="size-3.5 text-warning group-hover:text-white" />
                    <span>New Table Group...</span>
                  </button>

                  {getDriverCapabilities(contextMenu.connection.driver, serverInfoByConnId[contextMenu.connection.id]).supportsSequences &&
                    (contextMenu.connection.driver === 'mariadb' ||
                      serverInfoByConnId[contextMenu.connection.id]?.flavor === 'mariadb') &&
                    !contextMenu.connection.isReadOnly && (
                      <button
                        type="button"
                        onClick={() => {
                          const connId = contextMenu.connection!.id;
                          const db = contextMenu.database!;
                          closeContextMenu();
                          setMariaDbSequenceModal({
                            isOpen: true,
                            connectionId: connId,
                            database: db,
                            mode: 'create',
                          });
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group font-medium"
                      >
                        <Hash className="size-3.5 text-accent-indigo group-hover:text-white" />
                        <span>New Sequence...</span>
                      </button>
                    )}

                  <button
                    type="button"
                    onClick={() => {
                      const conn = contextMenu.connection!;
                      const db = contextMenu.database!;
                      closeContextMenu();
                      setMysqlEventModal({
                        isOpen: true,
                        connectionId: conn.id,
                        database: db,
                        driver: conn.driver,
                        isReadOnly: Boolean(conn.isReadOnly),
                        initialTab: 'list',
                      });
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group font-medium"
                  >
                    <Clock className="size-3.5 text-accent-cyan group-hover:text-white" />
                    <span>Manage Scheduled Events...</span>
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={() => {
                  closeContextMenu();
                  handleNewConsole(contextMenu.connection!.id, contextMenu.database);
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

              {getDriverCapabilities(contextMenu.connection.driver).supportsDatabaseAlter && (
                <button
                  type="button"
                  onClick={() => {
                    closeContextMenu();
                    handleEditDatabase(contextMenu.connection!, contextMenu.database!);
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                >
                  <Pencil className="size-3.5 text-muted-foreground group-hover:text-white" />
                  <span>Edit Database (Alter/Properties)...</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  closeContextMenu();
                  handleRefreshDatabase(contextMenu.connection!.id, contextMenu.database!);
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
              >
                <RefreshCw className="size-3.5 text-muted-foreground group-hover:text-white" />
                <span>{contextMenu.connection.driver === 'qdrant' ? 'Refresh Collections' : 'Refresh Database'}</span>
              </button>

              <button
                type="button"
                onClick={() => handleCopyText(contextMenu.database!)}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
              >
                <Copy className="size-3.5 text-muted-foreground group-hover:text-white" />
                <span>Copy Database Name</span>
              </button>

              {contextMenu.connection.driver?.toLowerCase() !== 'redis' && contextMenu.connection.driver !== 'qdrant' && (
                <button
                  type="button"
                  onClick={() => {
                    const conn = contextMenu.connection!;
                    const db = contextMenu.database!;
                    closeContextMenu();
                    openDdlModal({
                      scope: 'database',
                      conn,
                      database: db,
                    });
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                >
                  <Eye className="size-3.5 text-primary group-hover:text-white" />
                  <span>
                    {contextMenu.connection.driver === 'mongodb'
                      ? 'View Database Script (MQL)'
                      : 'View Database DDL (Schema Only)'}
                  </span>
                </button>
              )}

              {contextMenu.connection.driver !== 'redis' && contextMenu.connection.driver !== 'qdrant' && (
                <>
                  <div className="my-1 border-t border-border" />

                  <button
                    type="button"
                    onClick={() => {
                      const conn = contextMenu.connection!;
                      const db = contextMenu.database!;
                      closeContextMenu();
                      handleOpenBackupModal(conn, db);
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-success transition-colors text-left cursor-pointer group"
                  >
                    <Download className="size-3.5 text-success group-hover:text-white" />
                    <span>
                      Backup Database ({getBackupCliTool(contextMenu.connection.driver)})...
                    </span>
                  </button>

                  {!contextMenu.connection.isReadOnly && (
                    <button
                      type="button"
                      onClick={() => {
                        const conn = contextMenu.connection!;
                        const db = contextMenu.database!;
                        closeContextMenu();
                        handleOpenRestoreModal(conn, db);
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-warning transition-colors text-left cursor-pointer group"
                    >
                      <Upload className="size-3.5 text-warning group-hover:text-white" />
                      <span>
                        Restore Database ({getRestoreCliTool(contextMenu.connection.driver)})...
                      </span>
                    </button>
                  )}

                  {contextMenu.connection.driver !== 'oracle' && (
                    <>
                      <div className="my-1 border-t border-border" />

                      <button
                        type="button"
                        onClick={() => {
                          closeContextMenu();
                          handleDeleteDatabase(contextMenu.connection!, contextMenu.database!);
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-accent-rose-strong hover:text-white text-destructive transition-colors text-left cursor-pointer group"
                      >
                        <Trash2 className="size-3.5 text-destructive group-hover:text-white" />
                        <span>Drop Database...</span>
                      </button>
                    </>
                  )}
                </>
              )}
            </>
  );
};
