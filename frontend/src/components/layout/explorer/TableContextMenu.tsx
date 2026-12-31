import React from 'react';
import {
  LuActivity as Activity,
  LuTriangleAlert as AlertTriangle,
  LuArrowDownUp as ArrowDownUp,
  LuArrowRightLeft as ArrowRightLeft,
  LuBookOpen as BookOpen,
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
  LuTable as Table,
  LuTerminal as Terminal,
  LuTrash2 as Trash2,
  LuUnlink as Unlink,
  LuUpload as Upload,
  LuUser as User,
  LuWrench as Wrench,
  LuZap as Zap,
} from 'react-icons/lu';
import {
  ConnectionConfig,
  ObjectSummary,
  TableGroup,
} from '../../../types/domain';
import { quoteSqlIdentifier } from '../../../utils/sqlIdentifier';
import { getDefaultDatabase, getDefaultSchema, getDriverCapabilities } from '../../../utils/driverCapabilities';
import { useConnectionStore } from '../../../stores/useConnectionStore';
import { alertError, alertInfo, alertSuccess, confirmDialog } from '../../../stores/useAlertStore';
import { QueryService } from '../../../../bindings/github.com/kodahq-cloud/db/internal/services';
import { qMy, type ContextMenuState } from './explorerUtils';

export interface TableContextMenuProps {
  contextMenu: ContextMenuState & { connection: ConnectionConfig; table: ObjectSummary };
  tableGroups: Record<string, TableGroup[]>;
  tableGroupAssignments: Record<string, Record<string, string>>;
  serverInfoByConnId: Record<string, any>;
  assignTableToGroup: (connId: string, dbName: string, tableName: string, groupId: string | null) => void;
  closeContextMenu: () => void;
  closeTabsMatching: (predicate: (tab: any) => boolean) => void;
  openTab: (tab: any) => void;
  openDdlModal: (opts: any) => void;
  handleCopyTableSchema: (...args: any[]) => any;
  handleCopyText: (text: string) => void;
  handleDeleteEvent: (...args: any[]) => any;
  handleDeleteRoutine: (...args: any[]) => any;
  handleDeleteSequence: (...args: any[]) => any;
  handleDeleteTable: (...args: any[]) => any;
  handleDeleteTrigger: (...args: any[]) => any;
  handleEditTableStructure: (...args: any[]) => any;
  handleEventClick: (...args: any[]) => any;
  handleNewConsole: (...args: any[]) => any;
  handleOpenCreateTableGroup: (...args: any[]) => any;
  handleOpenERDiagram: (...args: any[]) => any;
  handleOpenMoveTable: (...args: any[]) => any;
  handleRefreshDatabase: (...args: any[]) => any;
  handleRefreshTable: (...args: any[]) => any;
  handleRoutineClick: (...args: any[]) => any;
  handleSequenceClick: (...args: any[]) => any;
  handleTableClick: (...args: any[]) => any;
  handleTableMaintenance: (...args: any[]) => any;
  handleTriggerClick: (...args: any[]) => any;
  handleTruncateTable: (...args: any[]) => any;
  setClickhousePartsModal: React.Dispatch<React.SetStateAction<any>>;
  setEsBatchOpsModal: React.Dispatch<React.SetStateAction<any>>;
  setEsReindexModal: React.Dispatch<React.SetStateAction<any>>;
  setExportModal: React.Dispatch<React.SetStateAction<any>>;
  setImportModal: React.Dispatch<React.SetStateAction<any>>;
  setMariaDbSequenceModal: React.Dispatch<React.SetStateAction<any>>;
  setMongoAggModal: React.Dispatch<React.SetStateAction<any>>;
  setMongoBatchOpsModal: React.Dispatch<React.SetStateAction<any>>;
  setMongoCloneModal: React.Dispatch<React.SetStateAction<any>>;
  setMongoGridFSModal: React.Dispatch<React.SetStateAction<any>>;
  setMongoTailModal: React.Dispatch<React.SetStateAction<any>>;
  setMysqlEventModal: React.Dispatch<React.SetStateAction<any>>;
  setPgVectorIndexModal: React.Dispatch<React.SetStateAction<any>>;
  setQdrantBatchOpsModal: React.Dispatch<React.SetStateAction<any>>;
  setQdrantCloneModal: React.Dispatch<React.SetStateAction<any>>;
  setRedisStreamJsonModal: React.Dispatch<React.SetStateAction<any>>;
}

export const TableContextMenu: React.FC<TableContextMenuProps> = ({
  contextMenu,
  tableGroups,
  tableGroupAssignments,
  serverInfoByConnId,
  assignTableToGroup,
  closeContextMenu,
  closeTabsMatching,
  openTab,
  openDdlModal,
  handleCopyTableSchema,
  handleCopyText,
  handleDeleteEvent,
  handleDeleteRoutine,
  handleDeleteSequence,
  handleDeleteTable,
  handleDeleteTrigger,
  handleEditTableStructure,
  handleEventClick,
  handleNewConsole,
  handleOpenCreateTableGroup,
  handleOpenERDiagram,
  handleOpenMoveTable,
  handleRefreshDatabase,
  handleRefreshTable,
  handleRoutineClick,
  handleSequenceClick,
  handleTableClick,
  handleTableMaintenance,
  handleTriggerClick,
  handleTruncateTable,
  setClickhousePartsModal,
  setEsBatchOpsModal,
  setEsReindexModal,
  setExportModal,
  setImportModal,
  setMariaDbSequenceModal,
  setMongoAggModal,
  setMongoBatchOpsModal,
  setMongoCloneModal,
  setMongoGridFSModal,
  setMongoTailModal,
  setMysqlEventModal,
  setPgVectorIndexModal,
  setQdrantBatchOpsModal,
  setQdrantCloneModal,
  setRedisStreamJsonModal,
}) => {
  return (
            <>
              {contextMenu.connection.driver === 'vault' ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const conn = contextMenu.connection!;
                      const tbl = contextMenu.table!.name;
                      closeContextMenu();
                      handleTableClick(conn.id, 'main', 'main', tbl);
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-accent-emerald-strong hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                  >
                    <Table className="size-3.5 text-success group-hover:text-white" />
                    <span>Open Table</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const conn = contextMenu.connection!;
                      const tbl = contextMenu.table!.name;
                      closeContextMenu();
                      handleRefreshTable(conn.id, 'main', 'main', tbl);
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                  >
                    <RefreshCw className="size-3.5 text-muted-foreground group-hover:text-white" />
                    <span>Refresh Table</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const tbl = contextMenu.table!.name;
                      closeContextMenu();
                      handleCopyText(tbl);
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                  >
                    <Copy className="size-3.5 text-muted-foreground group-hover:text-white" />
                    <span>Copy Table Name</span>
                  </button>
                  {!contextMenu.connection.isReadOnly && (
                    <>
                      <div className="my-1 border-t border-border" />
                      <button
                        type="button"
                        onClick={async () => {
                          const conn = contextMenu.connection!;
                          const tbl = contextMenu.table!.name;
                          closeContextMenu();
                          const ok = await confirmDialog({
                            title: 'Drop Vault Table?',
                            message: `Are you sure you want to permanently delete "${tbl}" and all encrypted keys inside it?`,
                            confirmLabel: 'Drop Table',
                            cancelLabel: 'Cancel',
                            isDanger: true,
                          });
                          if (!ok) return;
                          try {
                            const escaped = tbl.replace(/"/g, '""');
                            const res = await QueryService.ExecuteQuery({
                              executionId: `vault-drop-${Date.now()}`,
                              connectionId: conn.id,
                              database: 'main',
                              schema: 'main',
                              sql: `DROP TABLE "${escaped}"`,
                              limit: 0,
                              offset: 0,
                              skipHistory: true,
                            });
                            if (res?.error) {
                              alertError(res.error);
                              return;
                            }
                            const connStore = useConnectionStore.getState();
                            connStore.removeTreeObject(`${conn.id}:main:main`, tbl);
                            if (conn.databaseName && conn.databaseName !== 'main') {
                              connStore.removeTreeObject(`${conn.id}:${conn.databaseName}:${conn.databaseName}`, tbl);
                            }
                            closeTabsMatching(
                              (t) =>
                                t.connectionId === conn.id &&
                                (t.table === tbl || t.title === tbl)
                            );
                            alertSuccess(`Vault table "${tbl}" dropped`);
                          } catch (err: any) {
                            alertError(err?.message || String(err));
                          }
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-accent-rose-strong hover:text-white text-destructive transition-colors text-left cursor-pointer group"
                      >
                        <Trash2 className="size-3.5 text-destructive group-hover:text-white" />
                        <span>Drop Table...</span>
                      </button>
                    </>
                  )}
                </>
              ) : contextMenu.table.type === 'routine' ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      closeContextMenu();
                      handleRoutineClick(
                        contextMenu.connection!,
                        contextMenu.database || 'main',
                        contextMenu.schema || 'main',
                        contextMenu.table!.name,
                        contextMenu.table!.comment,
                        contextMenu.table!.routineType
                      );
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group font-medium"
                  >
                    <FileCode className="size-3.5 text-warning group-hover:text-white" />
                    <span>Open Definition & Execute</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleCopyText(contextMenu.table!.name)}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                  >
                    <Copy className="size-3.5 text-muted-foreground group-hover:text-white" />
                    <span>Copy Routine Name</span>
                  </button>

                  <div className="my-1 border-t border-border" />

                  <button
                    type="button"
                    onClick={() => {
                      closeContextMenu();
                      handleDeleteRoutine(
                        contextMenu.connection!,
                        contextMenu.database || 'main',
                        contextMenu.schema || 'main',
                        contextMenu.table!.name,
                        contextMenu.table!.comment
                      );
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-accent-rose-strong hover:text-white text-destructive transition-colors text-left cursor-pointer group"
                  >
                    <Trash2 className="size-3.5 text-destructive group-hover:text-white" />
                    <span>Drop Routine...</span>
                  </button>
                </>
              ) : contextMenu.table.type === 'sequence' ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      closeContextMenu();
                      handleSequenceClick(
                        contextMenu.connection!,
                        contextMenu.database || getDriverCapabilities(contextMenu.connection!.driver).defaultDatabase,
                        contextMenu.schema || getDriverCapabilities(contextMenu.connection!.driver).defaultDatabase,
                        contextMenu.table!.name
                      );
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group font-medium"
                  >
                    <Hash className="size-3.5 text-accent-indigo group-hover:text-white" />
                    <span>Open Sequence Definition</span>
                  </button>

                  {(contextMenu.connection?.driver === 'mariadb' ||
                    serverInfoByConnId[contextMenu.connection?.id || '']?.flavor === 'mariadb') && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          const conn = contextMenu.connection!;
                          const db = contextMenu.database || '';
                          const seqName = contextMenu.table!.name;
                          closeContextMenu();
                          const qSeq = db ? `${quoteSqlIdentifier('mariadb', db)}.${quoteSqlIdentifier('mariadb', seqName)}` : quoteSqlIdentifier('mariadb', seqName);
                          openTab({
                            id: `seq-nextval-${Date.now()}`,
                            type: 'worksheet',
                            title: `nextval_${seqName}.sql`,
                            connectionId: conn.id,
                            database: db,
                            schema: db,
                            content: `-- Advance and read next sequence value\nSELECT NEXT VALUE FOR ${qSeq};\n-- SELECT LASTVAL(${qSeq});\n`,
                          });
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                      >
                        <Hash className="size-3.5 text-success group-hover:text-white" />
                        <span>Next Value</span>
                      </button>
                      {!contextMenu.connection?.isReadOnly && (
                        <button
                          type="button"
                          onClick={() => {
                            const conn = contextMenu.connection!;
                            const db = contextMenu.database || '';
                            const seqName = contextMenu.table!.name;
                            closeContextMenu();
                            setMariaDbSequenceModal({
                              isOpen: true,
                              connectionId: conn.id,
                              database: db,
                              mode: 'alter',
                              sequenceName: seqName,
                            });
                          }}
                          className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                        >
                          <Pencil className="size-3.5 text-warning group-hover:text-white" />
                          <span>Alter / Reset Sequence...</span>
                        </button>
                      )}
                    </>
                  )}

                  <button
                    type="button"
                    onClick={() => handleCopyText(contextMenu.table!.name)}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                  >
                    <Copy className="size-3.5 text-muted-foreground group-hover:text-white" />
                    <span>Copy Sequence Name</span>
                  </button>

                  <div className="my-1 border-t border-border" />

                  <button
                    type="button"
                    onClick={() => {
                      closeContextMenu();
                      handleDeleteSequence(
                        contextMenu.connection!,
                        contextMenu.database || getDriverCapabilities(contextMenu.connection!.driver).defaultDatabase,
                        contextMenu.schema || getDriverCapabilities(contextMenu.connection!.driver).defaultDatabase,
                        contextMenu.table!.name
                      );
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-accent-rose-strong hover:text-white text-destructive transition-colors text-left cursor-pointer group"
                  >
                    <Trash2 className="size-3.5 text-destructive group-hover:text-white" />
                    <span>Drop Sequence...</span>
                  </button>
                </>
              ) : contextMenu.table.type === 'trigger' ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      closeContextMenu();
                      handleTriggerClick(
                        contextMenu.connection!,
                        contextMenu.database || 'main',
                        contextMenu.schema || 'main',
                        contextMenu.table!.name
                      );
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group font-medium"
                  >
                    <Zap className="size-3.5 text-destructive group-hover:text-white" />
                    <span>Open Trigger Definition</span>
                  </button>

                  {contextMenu.connection!.driver === 'postgres' && contextMenu.table!.parentTable && !contextMenu.connection!.isReadOnly && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          const conn = contextMenu.connection!;
                          const db = contextMenu.database || 'postgres';
                          const sch = contextMenu.schema || 'public';
                          const trg = contextMenu.table!.name;
                          const tbl = contextMenu.table!.parentTable!;
                          closeContextMenu();
                          QueryService.ExecuteQuery({
                            executionId: `enable-trg-${Date.now()}`,
                            connectionId: conn.id,
                            database: db,
                            schema: sch,
                            sql: `ALTER TABLE "${sch}"."${tbl}" ENABLE TRIGGER "${trg}";`,
                            limit: 10,
                            offset: 0,
                          } as any)
                            .then(() => alertSuccess(`Trigger "${trg}" enabled.`, 'Trigger Enabled'))
                            .catch((err: any) => alertError(err?.message || String(err), 'Enable Trigger Failed'));
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-success transition-colors text-left cursor-pointer group"
                      >
                        <Check className="size-3.5 text-success group-hover:text-white" />
                        <span>Enable Trigger</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const conn = contextMenu.connection!;
                          const db = contextMenu.database || 'postgres';
                          const sch = contextMenu.schema || 'public';
                          const trg = contextMenu.table!.name;
                          const tbl = contextMenu.table!.parentTable!;
                          closeContextMenu();
                          QueryService.ExecuteQuery({
                            executionId: `disable-trg-${Date.now()}`,
                            connectionId: conn.id,
                            database: db,
                            schema: sch,
                            sql: `ALTER TABLE "${sch}"."${tbl}" DISABLE TRIGGER "${trg}";`,
                            limit: 10,
                            offset: 0,
                          } as any)
                            .then(() => alertSuccess(`Trigger "${trg}" disabled.`, 'Trigger Disabled'))
                            .catch((err: any) => alertError(err?.message || String(err), 'Disable Trigger Failed'));
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-warning transition-colors text-left cursor-pointer group"
                      >
                        <AlertTriangle className="size-3.5 text-warning group-hover:text-white" />
                        <span>Disable Trigger</span>
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    onClick={() => handleCopyText(contextMenu.table!.name)}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                  >
                    <Copy className="size-3.5 text-muted-foreground group-hover:text-white" />
                    <span>Copy Trigger Name</span>
                  </button>

                  <div className="my-1 border-t border-border" />

                  <button
                    type="button"
                    onClick={() => {
                      closeContextMenu();
                      handleDeleteTrigger(
                        contextMenu.connection!,
                        contextMenu.database || (contextMenu.connection!.driver === 'postgres' ? 'postgres' : 'main'),
                        contextMenu.schema || (contextMenu.connection!.driver === 'postgres' ? 'public' : 'main'),
                        contextMenu.table!.name,
                        contextMenu.table!.parentTable
                      );
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-accent-rose-strong hover:text-white text-destructive transition-colors text-left cursor-pointer group"
                  >
                    <Trash2 className="size-3.5 text-destructive group-hover:text-white" />
                    <span>Drop Trigger...</span>
                  </button>
                </>
              ) : contextMenu.table.type === 'event' ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      closeContextMenu();
                      handleEventClick(
                        contextMenu.connection!,
                        contextMenu.database || 'main',
                        contextMenu.table!.name
                      );
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group font-medium"
                  >
                    <Clock className="size-3.5 text-accent-cyan group-hover:text-white" />
                    <span>Open Event Definition</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const conn = contextMenu.connection!;
                      const db = contextMenu.database || 'main';
                      const evName = contextMenu.table!.name;
                      closeContextMenu();
                      setMysqlEventModal({
                        isOpen: true,
                        connectionId: conn.id,
                        database: db,
                        driver: conn.driver,
                        isReadOnly: Boolean(conn.isReadOnly),
                        initialEventName: evName,
                        initialTab: 'form',
                      });
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                  >
                    <Pencil className="size-3.5 text-warning group-hover:text-white" />
                    <span>Edit / Manage Event...</span>
                  </button>

                  {!contextMenu.connection?.isReadOnly && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          const conn = contextMenu.connection!;
                          const db = contextMenu.database || 'main';
                          const evName = contextMenu.table!.name;
                          const drv = conn.driver === 'mariadb' ? 'mariadb' : 'mysql';
                          closeContextMenu();
                          QueryService.ExecuteQuery({
                            executionId: `enable-ev-${Date.now()}`,
                            connectionId: conn.id,
                            database: db,
                            schema: db,
                            sql: `ALTER EVENT ${quoteSqlIdentifier(drv, db)}.${quoteSqlIdentifier(drv, evName)} ENABLE;`,
                            limit: 10,
                            offset: 0,
                          } as any)
                            .then(() => {
                              alertSuccess(`Event "${evName}" enabled.`, 'Event Enabled');
                              handleRefreshDatabase(conn.id, db);
                            })
                            .catch((err: any) => alertError(err?.message || String(err), 'Enable Event Failed'));
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-success transition-colors text-left cursor-pointer group"
                      >
                        <Power className="size-3.5 text-success group-hover:text-white" />
                        <span>Enable Event</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          const conn = contextMenu.connection!;
                          const db = contextMenu.database || 'main';
                          const evName = contextMenu.table!.name;
                          const drv = conn.driver === 'mariadb' ? 'mariadb' : 'mysql';
                          closeContextMenu();
                          QueryService.ExecuteQuery({
                            executionId: `disable-ev-${Date.now()}`,
                            connectionId: conn.id,
                            database: db,
                            schema: db,
                            sql: `ALTER EVENT ${quoteSqlIdentifier(drv, db)}.${quoteSqlIdentifier(drv, evName)} DISABLE;`,
                            limit: 10,
                            offset: 0,
                          } as any)
                            .then(() => {
                              alertSuccess(`Event "${evName}" disabled.`, 'Event Disabled');
                              handleRefreshDatabase(conn.id, db);
                            })
                            .catch((err: any) => alertError(err?.message || String(err), 'Disable Event Failed'));
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-warning transition-colors text-left cursor-pointer group"
                      >
                        <PowerOff className="size-3.5 text-warning group-hover:text-white" />
                        <span>Disable Event</span>
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    onClick={() => handleCopyText(contextMenu.table!.name)}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                  >
                    <Copy className="size-3.5 text-muted-foreground group-hover:text-white" />
                    <span>Copy Event Name</span>
                  </button>

                  <div className="my-1 border-t border-border" />

                  <button
                    type="button"
                    onClick={() => {
                      closeContextMenu();
                      handleDeleteEvent(
                        contextMenu.connection!,
                        contextMenu.database || 'main',
                        contextMenu.table!.name
                      );
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-accent-rose-strong hover:text-white text-destructive transition-colors text-left cursor-pointer group"
                  >
                    <Trash2 className="size-3.5 text-destructive group-hover:text-white" />
                    <span>Drop Event...</span>
                  </button>
                </>
              ) : contextMenu.connection.driver?.toLowerCase() === 'redis' ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      closeContextMenu();
                      handleTableClick(
                        contextMenu.connection!.id,
                        contextMenu.database || 'db0',
                        contextMenu.schema || contextMenu.database || 'db0',
                        contextMenu.table!.name
                      );
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                  >
                    <Key className="size-3.5 text-warning group-hover:text-white" />
                    <span>View / Edit Key</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      closeContextMenu();
                      handleNewConsole(
                        contextMenu.connection!.id,
                        contextMenu.database || 'db0',
                        contextMenu.schema || contextMenu.database || 'db0',
                        contextMenu.table!.name
                      );
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                  >
                    <Terminal className="size-3.5 text-muted-foreground group-hover:text-white" />
                    <span>New Query Console</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      closeContextMenu();
                      handleRefreshTable(
                        contextMenu.connection!.id,
                        contextMenu.database || 'db0',
                        contextMenu.schema || contextMenu.database || 'db0',
                        contextMenu.table!.name
                      );
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                  >
                    <RefreshCw className="size-3.5 text-muted-foreground group-hover:text-white" />
                    <span>Refresh Key</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleCopyText(contextMenu.table!.name)}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                  >
                    <Copy className="size-3.5 text-muted-foreground group-hover:text-white" />
                    <span>Copy Key Name</span>
                  </button>

                  {(() => {
                    const cmt = (contextMenu.table?.comment || '').toLowerCase();
                    const kType = cmt.includes('stream')
                      ? 'stream'
                      : cmt.includes('json') || cmt.includes('rejson')
                      ? 'ReJSON-RL'
                      : '';
                    if (!kType) return null;
                    return (
                      <button
                        type="button"
                        onClick={() => {
                          const conn = contextMenu.connection!;
                          const db = contextMenu.database || 'db0';
                          const keyName = contextMenu.table!.name;
                          closeContextMenu();
                          setRedisStreamJsonModal({
                            isOpen: true,
                            connectionId: conn.id,
                            database: db,
                            keyName,
                            keyType: kType,
                            isReadOnly: Boolean(conn.isReadOnly),
                          });
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                      >
                        <Eye className="size-3.5 text-warning group-hover:text-white" />
                        <span>{kType === 'stream' ? 'Inspect Stream & Groups...' : 'Inspect / Edit RedisJSON...'}</span>
                      </button>
                    );
                  })()}

                  {!contextMenu.connection.isReadOnly && (
                    <>
                      <div className="my-1 border-t border-border" />

                      <button
                        type="button"
                        onClick={() => {
                          closeContextMenu();
                          handleDeleteTable(
                            contextMenu.connection!,
                            contextMenu.database || 'db0',
                            contextMenu.schema || contextMenu.database || 'db0',
                            contextMenu.table!
                          );
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-accent-rose-strong hover:text-white text-destructive transition-colors text-left cursor-pointer group"
                      >
                        <Trash2 className="size-3.5 text-destructive group-hover:text-white" />
                        <span>Delete Key...</span>
                      </button>
                    </>
                  )}
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      closeContextMenu();
                      handleTableClick(
                        contextMenu.connection!.id,
                        contextMenu.database || 'main',
                        contextMenu.schema || 'main',
                        contextMenu.table!.name
                      );
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                  >
                    <Table className="size-3.5 text-success group-hover:text-white" />
                    <span>
                      {contextMenu.connection!.driver === 'qdrant'
                        ? 'Browse Points (Open Collection)'
                        : contextMenu.connection!.driver === 'elasticsearch'
                        ? 'Browse Documents (Open Index)'
                        : 'Edit Data (Open Table)'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      closeContextMenu();
                      handleEditTableStructure(
                        contextMenu.connection!,
                        contextMenu.database || 'main',
                        contextMenu.schema || 'main',
                        contextMenu.table!.name
                      );
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                  >
                    <Pencil className="size-3.5 text-muted-foreground group-hover:text-white" />
                    <span>
                      {contextMenu.connection!.driver === 'qdrant'
                        ? 'Manage Collection & Indexes...'
                        : contextMenu.connection!.driver === 'elasticsearch'
                        ? 'Manage Index (Mappings, Settings & Shards)...'
                        : 'Edit Table Structure...'}
                    </span>
                  </button>

                  {contextMenu.connection!.driver === 'clickhouse' && (
                    <button
                      type="button"
                      onClick={() => {
                        const conn = contextMenu.connection!;
                        const db = contextMenu.database || 'default';
                        const tbl = contextMenu.table!.name;
                        closeContextMenu();
                        setClickhousePartsModal({
                          isOpen: true,
                          connectionId: conn.id,
                          database: db,
                          table: tbl,
                          isReadOnly: Boolean(conn.isReadOnly),
                        });
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                    >
                      <Layers className="size-3.5 text-muted-foreground group-hover:text-white" />
                      <span>Manage Partitions & Parts...</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      closeContextMenu();
                      handleNewConsole(
                        contextMenu.connection!.id,
                        contextMenu.database || 'main',
                        contextMenu.schema || 'main',
                        contextMenu.table!.name
                      );
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                  >
                    <Terminal className="size-3.5 text-muted-foreground group-hover:text-white" />
                    <span>New Query Console</span>
                  </button>

                  {getDriverCapabilities(contextMenu.connection!.driver).supportsErDiagram && (
                    <button
                      type="button"
                      onClick={() => {
                        closeContextMenu();
                        handleOpenERDiagram(
                          contextMenu.connection!.id,
                          contextMenu.database!,
                          contextMenu.schema || contextMenu.database!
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
                      handleRefreshTable(
                        contextMenu.connection!.id,
                        contextMenu.database || getDefaultDatabase(contextMenu.connection!.driver),
                        contextMenu.schema || getDefaultSchema(contextMenu.connection!.driver, contextMenu.database),
                        contextMenu.table!.name
                      );
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                  >
                    <RefreshCw className="size-3.5 text-muted-foreground group-hover:text-white" />
                    <span>
                      {contextMenu.connection!.driver === 'qdrant'
                        ? 'Refresh Collection'
                        : contextMenu.connection!.driver === 'elasticsearch'
                        ? 'Refresh Index'
                        : 'Refresh Table'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleCopyText(contextMenu.table!.name)}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                  >
                    <Copy className="size-3.5 text-muted-foreground group-hover:text-white" />
                    <span>
                      {contextMenu.connection!.driver === 'qdrant' || contextMenu.connection!.driver === 'mongodb'
                        ? 'Copy Collection Name'
                        : contextMenu.connection!.driver === 'elasticsearch'
                        ? 'Copy Index Name'
                        : 'Copy Table Name'}
                    </span>
                  </button>

                  <>
                    <button
                      type="button"
                      onClick={() => {
                        const conn = contextMenu.connection!;
                        const db = contextMenu.database || 'main';
                        const sch = contextMenu.schema || 'main';
                        const tbl = contextMenu.table!.name;
                        closeContextMenu();
                        openDdlModal({
                          scope: 'table',
                          conn,
                          database: db,
                          schema: sch,
                          tableName: tbl,
                        });
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                    >
                      <Eye className="size-3.5 text-primary group-hover:text-white" />
                      <span>
                        {contextMenu.connection!.driver === 'qdrant'
                          ? 'View Collection Config (JSON)'
                          : contextMenu.connection!.driver === 'elasticsearch'
                          ? 'View Index Mapping (JSON)'
                          : contextMenu.connection!.driver === 'mongodb'
                          ? 'View Collection Script (MQL)'
                          : `View ${contextMenu.table!.type === 'view' ? 'View' : 'Table'} DDL`}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        handleCopyTableSchema(
                          contextMenu.connection!,
                          contextMenu.database || 'main',
                          contextMenu.schema || 'main',
                          contextMenu.table!.name
                        );
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                    >
                      <FileCode className="size-3.5 text-muted-foreground group-hover:text-white" />
                      <span>
                        {contextMenu.connection!.driver === 'qdrant'
                          ? 'Copy Collection Config (JSON)'
                          : contextMenu.connection!.driver === 'elasticsearch'
                          ? 'Copy Index Mapping (JSON)'
                          : contextMenu.connection!.driver === 'mongodb'
                          ? 'Copy Collection Script (MQL)'
                          : 'Copy Table Schema (DDL)'}
                      </span>
                    </button>
                  </>

                  {contextMenu.connection!.driver === 'postgres' && contextMenu.table!.type !== 'view' && (
                    <button
                      type="button"
                      onClick={() => {
                        const conn = contextMenu.connection!;
                        const db = contextMenu.database || conn.databaseName || 'postgres';
                        const sch = contextMenu.schema || 'public';
                        const tbl = contextMenu.table!.name;
                        closeContextMenu();
                        setPgVectorIndexModal({
                          isOpen: true,
                          connectionId: conn.id,
                          database: db,
                          schema: sch,
                          tableName: tbl,
                        });
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                    >
                      <Layers className="size-3.5 text-success group-hover:text-white" />
                      <span>Manage Vector Indexes (pgvector)...</span>
                    </button>
                  )}

                  {(contextMenu.connection!.driver === 'postgres' || contextMenu.connection!.driver === 'mysql' || contextMenu.connection!.driver === 'mariadb') && !contextMenu.connection!.isReadOnly && (
                    <button
                      type="button"
                      onClick={() => {
                        closeContextMenu();
                        handleOpenMoveTable(
                          contextMenu.connection!,
                          contextMenu.database || (contextMenu.connection!.driver === 'postgres' ? 'postgres' : ''),
                          contextMenu.schema || (contextMenu.connection!.driver === 'postgres' ? 'public' : contextMenu.database || ''),
                          contextMenu.table!
                        );
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                    >
                      <ArrowRightLeft className="size-3.5 text-accent-cyan group-hover:text-white" />
                      <span>Move to Another {contextMenu.connection!.driver === 'postgres' ? 'Schema' : 'Database'}...</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      const conn = contextMenu.connection!;
                      const db = contextMenu.database || 'main';
                      const sch = contextMenu.schema || 'main';
                      const tbl = contextMenu.table!.name;
                      closeContextMenu();
                      setExportModal({
                        isOpen: true,
                        connId: conn.id,
                        db,
                        schema: sch,
                        table: tbl,
                      });
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                  >
                    <Download className="size-3.5 text-muted-foreground group-hover:text-white" />
                    <span>Export Data...</span>
                  </button>

                  {contextMenu.table!.type !== 'view' && !contextMenu.connection!.isReadOnly && (
                    <button
                      type="button"
                      onClick={() => {
                        const conn = contextMenu.connection!;
                        const db = contextMenu.database || 'main';
                        const sch = contextMenu.schema || 'main';
                        const tbl = contextMenu.table!.name;
                        closeContextMenu();
                        setImportModal({
                          isOpen: true,
                          connId: conn.id,
                          db,
                          schema: sch,
                          table: tbl,
                        });
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                    >
                      <Upload className="size-3.5 text-muted-foreground group-hover:text-white" />
                      <span>
                        {contextMenu.connection!.driver === 'qdrant' ||
                        contextMenu.connection!.driver === 'elasticsearch' ||
                        contextMenu.connection!.driver === 'mongodb'
                          ? 'Import Data (CSV / JSON / JSONL)...'
                          : 'Import Data (CSV)...'}
                      </span>
                    </button>
                  )}

                  {(contextMenu.connection!.driver === 'mysql' || contextMenu.connection!.driver === 'mariadb') && (contextMenu.table!.type === 'table' || contextMenu.table!.type === 'view' || !contextMenu.table!.type) && (() => {
                    const conn = contextMenu.connection!;
                    const db = contextMenu.database || 'main';
                    const tblName = contextMenu.table!.name;
                    const dbKey = `${conn.id}:${db}`;
                    const dbGroups = tableGroups[dbKey] || [];
                    const currentGroupId = (tableGroupAssignments[dbKey] || {})[tblName];
                    return (
                      <>
                        <div className="my-1 border-t border-border" />
                        <div className="px-2.5 py-0.5 text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
                          Table / View Group
                        </div>
                        {dbGroups.map((grp) => {
                          const isAssigned = currentGroupId === grp.id;
                          return (
                            <button
                              key={grp.id}
                              type="button"
                              onClick={() => {
                                closeContextMenu();
                                assignTableToGroup(conn.id, db, tblName, isAssigned ? null : grp.id);
                              }}
                              className="w-full flex items-center justify-between gap-2 px-2.5 py-1 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group text-xs"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <Folder
                                  className="size-3 shrink-0"
                                  style={{ color: grp.color || '#3b82f6' }}
                                />
                                <span className="truncate">{grp.name}</span>
                              </div>
                              {isAssigned && <Check className="size-3 text-success group-hover:text-white shrink-0" />}
                            </button>
                          );
                        })}
                        {currentGroupId && (
                          <button
                            type="button"
                            onClick={() => {
                              closeContextMenu();
                              assignTableToGroup(conn.id, db, tblName, null);
                            }}
                            className="w-full flex items-center gap-2 px-2.5 py-1 rounded-md hover:bg-primary hover:text-white text-muted-foreground transition-colors text-left cursor-pointer group text-xs"
                          >
                            <FolderInput className="size-3 text-muted-foreground group-hover:text-white" />
                            <span>Remove from Group (Ungroup)</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            closeContextMenu();
                            handleOpenCreateTableGroup(conn.id, db, tblName);
                          }}
                          className="w-full flex items-center gap-2 px-2.5 py-1 rounded-md hover:bg-primary hover:text-white text-primary transition-colors text-left cursor-pointer group text-xs"
                        >
                          <FolderPlus className="size-3 text-primary group-hover:text-white" />
                          <span>New Group with this {contextMenu.table!.type === 'view' ? 'View' : 'Table'}...</span>
                        </button>
                      </>
                    );
                  })()}

                  {contextMenu.connection!.driver === 'postgres' && (contextMenu.table!.type === 'table' || contextMenu.table!.type === 'materialized_view' || !contextMenu.table!.type) && !contextMenu.connection!.isReadOnly && (
                    <>
                      <div className="my-1 border-t border-border" />
                      <div className="px-2.5 py-0.5 text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
                        PostgreSQL Maintenance &amp; Security
                      </div>
                      {contextMenu.table!.type === 'materialized_view' ? (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              const conn = contextMenu.connection!;
                              const db = contextMenu.database || 'postgres';
                              const sch = contextMenu.schema || 'public';
                              const tbl = contextMenu.table!.name;
                              closeContextMenu();
                              handleTableMaintenance(conn, db, tbl, 'REFRESH_MATVIEW', sch);
                            }}
                            className="w-full flex items-center gap-2 px-2.5 py-1 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group text-xs"
                          >
                            <RefreshCw className="size-3 text-success group-hover:text-white" />
                            <span>Refresh Materialized View</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const conn = contextMenu.connection!;
                              const db = contextMenu.database || 'postgres';
                              const sch = contextMenu.schema || 'public';
                              const tbl = contextMenu.table!.name;
                              closeContextMenu();
                              handleTableMaintenance(conn, db, tbl, 'REFRESH_MATVIEW_CONCURRENTLY', sch);
                            }}
                            className="w-full flex items-center gap-2 px-2.5 py-1 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group text-xs"
                          >
                            <RefreshCw className="size-3 text-accent-cyan group-hover:text-white" />
                            <span>Refresh Concurrently</span>
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              const conn = contextMenu.connection!;
                              const db = contextMenu.database || 'postgres';
                              const sch = contextMenu.schema || 'public';
                              const tbl = contextMenu.table!.name;
                              closeContextMenu();
                              handleTableMaintenance(conn, db, tbl, 'VACUUM_ANALYZE', sch);
                            }}
                            className="w-full flex items-center gap-2 px-2.5 py-1 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group text-xs"
                          >
                            <Wrench className="size-3 text-accent-cyan group-hover:text-white" />
                            <span>VACUUM ANALYZE</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const conn = contextMenu.connection!;
                              const db = contextMenu.database || 'postgres';
                              const sch = contextMenu.schema || 'public';
                              const tbl = contextMenu.table!.name;
                              closeContextMenu();
                              handleTableMaintenance(conn, db, tbl, 'VACUUM_FULL', sch);
                            }}
                            className="w-full flex items-center gap-2 px-2.5 py-1 rounded-md hover:bg-primary hover:text-white text-warning transition-colors text-left cursor-pointer group text-xs"
                          >
                            <Wrench className="size-3 text-warning group-hover:text-white" />
                            <span>VACUUM FULL</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const conn = contextMenu.connection!;
                              const db = contextMenu.database || 'postgres';
                              const sch = contextMenu.schema || 'public';
                              const tbl = contextMenu.table!.name;
                              closeContextMenu();
                              handleTableMaintenance(conn, db, tbl, 'REINDEX_CONCURRENTLY', sch);
                            }}
                            className="w-full flex items-center gap-2 px-2.5 py-1 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group text-xs"
                          >
                            <Activity className="size-3 text-accent-indigo group-hover:text-white" />
                            <span>REINDEX TABLE CONCURRENTLY</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const conn = contextMenu.connection!;
                              const db = contextMenu.database || 'postgres';
                              const sch = contextMenu.schema || 'public';
                              const tbl = contextMenu.table!.name;
                              closeContextMenu();
                              openTab({
                                id: `rls-${conn.id}-${db}-${sch}-${tbl}`,
                                type: 'worksheet',
                                title: `rls_${tbl}.sql`,
                                connectionId: conn.id,
                                driver: conn.driver,
                                database: db,
                                schema: sch,
                                content: `-- Row-Level Security (RLS) Policies for "${sch}"."${tbl}"\nSELECT policyname, permissive, roles, cmd, qual, with_check\nFROM pg_policies\nWHERE schemaname = '${sch}' AND tablename = '${tbl}';\n\n-- ALTER TABLE "${sch}"."${tbl}" ENABLE ROW LEVEL SECURITY;\n-- CREATE POLICY "policy_name" ON "${sch}"."${tbl}" FOR SELECT TO authenticated USING (true);\n`,
                              });
                            }}
                            className="w-full flex items-center gap-2 px-2.5 py-1 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group text-xs"
                          >
                            <ShieldAlert className="size-3 text-destructive group-hover:text-white" />
                            <span>Manage RLS Policies...</span>
                          </button>
                        </>
                      )}
                    </>
                  )}

                  {(contextMenu.connection!.driver === 'mysql' || contextMenu.connection!.driver === 'mariadb') && contextMenu.table!.type !== 'view' && !contextMenu.connection!.isReadOnly && (
                    <>
                      <div className="my-1 border-t border-border" />
                      <div className="px-2.5 py-0.5 text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
                        Table Maintenance
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const conn = contextMenu.connection!;
                          const db = contextMenu.database || 'main';
                          const tbl = contextMenu.table!.name;
                          closeContextMenu();
                          handleTableMaintenance(conn, db, tbl, 'OPTIMIZE');
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group text-xs"
                      >
                        <Wrench className="size-3 text-accent-cyan group-hover:text-white" />
                        <span>Optimize Table</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const conn = contextMenu.connection!;
                          const db = contextMenu.database || 'main';
                          const tbl = contextMenu.table!.name;
                          closeContextMenu();
                          handleTableMaintenance(conn, db, tbl, 'ANALYZE');
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group text-xs"
                      >
                        <Activity className="size-3 text-accent-indigo group-hover:text-white" />
                        <span>Analyze Table</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const conn = contextMenu.connection!;
                          const db = contextMenu.database || 'main';
                          const tbl = contextMenu.table!.name;
                          closeContextMenu();
                          handleTableMaintenance(conn, db, tbl, 'CHECK');
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group text-xs"
                      >
                        <Check className="size-3 text-success group-hover:text-white" />
                        <span>Check Table</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const conn = contextMenu.connection!;
                          const db = contextMenu.database || 'main';
                          const tbl = contextMenu.table!.name;
                          closeContextMenu();
                          handleTableMaintenance(conn, db, tbl, 'REPAIR');
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group text-xs"
                      >
                        <RefreshCw className="size-3 text-warning group-hover:text-white" />
                        <span>Repair Table</span>
                      </button>
                    </>
                  )}

                  {contextMenu.connection!.driver === 'clickhouse' && contextMenu.table!.type === 'dictionary' && (
                    <>
                      <div className="my-1 border-t border-border" />
                      <div className="px-2.5 py-0.5 text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
                        ClickHouse Dictionary
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const conn = contextMenu.connection!;
                          const db = contextMenu.database || 'default';
                          const tbl = contextMenu.table!.name;
                          const escDb = db.replace(/'/g, "''");
                          const escTbl = tbl.replace(/'/g, "''");
                          closeContextMenu();
                          openTab({
                            id: `ch-dict-status-${conn.id}-${db}-${tbl}`,
                            type: 'worksheet',
                            title: `dict_${tbl}_status.sql`,
                            connectionId: conn.id,
                            driver: conn.driver,
                            database: db,
                            schema: db,
                            content: `-- Dictionary status & diagnostics for ${db}.${tbl}\nSELECT\n  status,\n  origin,\n  type,\n  element_count,\n  formatReadableSize(bytes_allocated) AS size,\n  loading_duration,\n  last_exception\nFROM system.dictionaries\nWHERE database = '${escDb}' AND name = '${escTbl}';\n`,
                          });
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group text-xs"
                      >
                        <Activity className="size-3 text-accent-cyan group-hover:text-white" />
                        <span>Dictionary Status &amp; Info...</span>
                      </button>
                      {!contextMenu.connection!.isReadOnly && (
                        <button
                          type="button"
                          onClick={async () => {
                            const conn = contextMenu.connection!;
                            const db = contextMenu.database || 'default';
                            const tbl = contextMenu.table!.name;
                            closeContextMenu();
                            const sql = `SYSTEM RELOAD DICTIONARY ${qMy(db)}.${qMy(tbl)};`;
                            try {
                              const res = await QueryService.ExecuteQuery({
                                executionId: `ch-reload-dict-${Date.now()}`,
                                connectionId: conn.id,
                                database: db,
                                schema: db,
                                sql,
                                limit: 100,
                                offset: 0,
                              } as any);
                              if (res?.error) {
                                alertError(`Failed to reload dictionary "${tbl}": ${res.error}`, 'Reload Dictionary Failed');
                                return;
                              }
                              alertSuccess(`Dictionary "${db}.${tbl}" reloaded successfully.`, 'Dictionary Reloaded');
                            } catch (err: any) {
                              alertError(err?.message || String(err), 'Reload Dictionary Failed');
                            }
                          }}
                          className="w-full flex items-center gap-2 px-2.5 py-1 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group text-xs"
                        >
                          <RefreshCw className="size-3 text-warning group-hover:text-white" />
                          <span>Reload Dictionary</span>
                        </button>
                      )}
                    </>
                  )}

                  <div className="my-1 border-t border-border" />

                  {contextMenu.connection!.driver === 'qdrant' && !contextMenu.connection!.isReadOnly && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          const connId = contextMenu.connection!.id;
                          const tbl = contextMenu.table!.name;
                          closeContextMenu();
                          setQdrantBatchOpsModal({ isOpen: true, connectionId: connId, collectionName: tbl });
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                      >
                        <Layers className="size-3.5 text-warning group-hover:text-white" />
                        <span>Batch Delete / Update by Filter...</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          const connId = contextMenu.connection!.id;
                          const tbl = contextMenu.table!.name;
                          closeContextMenu();
                          setQdrantCloneModal({ isOpen: true, connectionId: connId, collectionName: tbl });
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                      >
                        <Copy className="size-3.5 text-primary group-hover:text-white" />
                        <span>Clone / Reindex Collection...</span>
                      </button>

                      <div className="my-1 border-t border-border" />
                    </>
                  )}

                  {contextMenu.connection!.driver === 'mongodb' && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          const connId = contextMenu.connection!.id;
                          const db = contextMenu.database || 'admin';
                          const tbl = contextMenu.table!.name;
                          closeContextMenu();
                          setMongoAggModal({ isOpen: true, connectionId: connId, database: db, collectionName: tbl });
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-accent-emerald-strong hover:text-white text-success transition-colors text-left cursor-pointer group"
                      >
                        <Layers className="size-3.5 text-success group-hover:text-white" />
                        <span>Aggregation Pipeline Builder...</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          const connId = contextMenu.connection!.id;
                          const db = contextMenu.database || 'admin';
                          const tbl = contextMenu.table!.name;
                          closeContextMenu();
                          setMongoTailModal({ isOpen: true, connectionId: connId, database: db, collectionName: tbl });
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                      >
                        <Activity className="size-3.5 text-success group-hover:text-white" />
                        <span>Live Tail (Watch)...</span>
                      </button>

                      {contextMenu.table!.name.endsWith('.files') && (
                        <button
                          type="button"
                          onClick={() => {
                            const connId = contextMenu.connection!.id;
                            const db = contextMenu.database || 'admin';
                            const tbl = contextMenu.table!.name;
                            const prefix = tbl.slice(0, -'.files'.length);
                            closeContextMenu();
                            setMongoGridFSModal({ isOpen: true, connectionId: connId, database: db, bucketPrefix: prefix });
                          }}
                          className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-accent-emerald-strong hover:text-white text-success transition-colors text-left cursor-pointer group"
                        >
                          <FileCode className="size-3.5 text-success group-hover:text-white" />
                          <span>Open GridFS Browser...</span>
                        </button>
                      )}

                      {!contextMenu.connection!.isReadOnly && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              const connId = contextMenu.connection!.id;
                              const db = contextMenu.database || 'admin';
                              const tbl = contextMenu.table!.name;
                              closeContextMenu();
                              setMongoBatchOpsModal({ isOpen: true, connectionId: connId, database: db, collectionName: tbl });
                            }}
                            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                          >
                            <Layers className="size-3.5 text-warning group-hover:text-white" />
                            <span>Batch Update / Delete by Filter...</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              const connId = contextMenu.connection!.id;
                              const db = contextMenu.database || 'admin';
                              const tbl = contextMenu.table!.name;
                              closeContextMenu();
                              setMongoCloneModal({ isOpen: true, connectionId: connId, database: db, collectionName: tbl });
                            }}
                            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                          >
                            <Copy className="size-3.5 text-primary group-hover:text-white" />
                            <span>Clone / Rename Collection...</span>
                          </button>
                        </>
                      )}

                      <div className="my-1 border-t border-border" />
                    </>
                  )}

                  {contextMenu.connection!.driver === 'elasticsearch' && !contextMenu.connection!.isReadOnly && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          const connId = contextMenu.connection!.id;
                          const tbl = contextMenu.table!.name;
                          closeContextMenu();
                          setEsBatchOpsModal({ isOpen: true, connectionId: connId, indexName: tbl });
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                      >
                        <Layers className="size-3.5 text-warning group-hover:text-white" />
                        <span>Batch Delete / Update by Query...</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          const connId = contextMenu.connection!.id;
                          const tbl = contextMenu.table!.name;
                          closeContextMenu();
                          setEsReindexModal({ isOpen: true, connectionId: connId, indexName: tbl });
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                      >
                        <Copy className="size-3.5 text-primary group-hover:text-white" />
                        <span>Reindex / Clone Index...</span>
                      </button>

                      <div className="my-1 border-t border-border" />
                    </>
                  )}

                  {contextMenu.connection!.driver === 'mongodb' && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          const connId = contextMenu.connection!.id;
                          const db = contextMenu.database || 'admin';
                          const tbl = contextMenu.table!.name;
                          closeContextMenu();
                          setMongoAggModal({ isOpen: true, connectionId: connId, database: db, collectionName: tbl });
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-accent-emerald-strong hover:text-white text-success transition-colors text-left cursor-pointer group"
                      >
                        <Layers className="size-3.5 text-success group-hover:text-white" />
                        <span>Aggregation Pipeline Builder...</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          const connId = contextMenu.connection!.id;
                          const db = contextMenu.database || 'admin';
                          const tbl = contextMenu.table!.name;
                          closeContextMenu();
                          setMongoTailModal({ isOpen: true, connectionId: connId, database: db, collectionName: tbl });
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                      >
                        <Activity className="size-3.5 text-success group-hover:text-white" />
                        <span>Live Tail (Watch)...</span>
                      </button>

                      {contextMenu.table!.name.endsWith('.files') && (
                        <button
                          type="button"
                          onClick={() => {
                            const connId = contextMenu.connection!.id;
                            const db = contextMenu.database || 'admin';
                            const tbl = contextMenu.table!.name;
                            const prefix = tbl.slice(0, -'.files'.length);
                            closeContextMenu();
                            setMongoGridFSModal({ isOpen: true, connectionId: connId, database: db, bucketPrefix: prefix });
                          }}
                          className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-accent-emerald-strong hover:text-white text-success transition-colors text-left cursor-pointer group"
                        >
                          <FileCode className="size-3.5 text-success group-hover:text-white" />
                          <span>Open GridFS Browser...</span>
                        </button>
                      )}

                      {!contextMenu.connection!.isReadOnly && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              const connId = contextMenu.connection!.id;
                              const db = contextMenu.database || 'admin';
                              const tbl = contextMenu.table!.name;
                              closeContextMenu();
                              setMongoBatchOpsModal({ isOpen: true, connectionId: connId, database: db, collectionName: tbl });
                            }}
                            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                          >
                            <Layers className="size-3.5 text-warning group-hover:text-white" />
                            <span>Batch Update / Delete by Filter...</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              const connId = contextMenu.connection!.id;
                              const db = contextMenu.database || 'admin';
                              const tbl = contextMenu.table!.name;
                              closeContextMenu();
                              setMongoCloneModal({ isOpen: true, connectionId: connId, database: db, collectionName: tbl });
                            }}
                            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                          >
                            <Copy className="size-3.5 text-primary group-hover:text-white" />
                            <span>Clone / Rename Collection...</span>
                          </button>
                        </>
                      )}

                      <div className="my-1 border-t border-border" />
                    </>
                  )}

                  {(contextMenu.connection!.driver === 'mysql' || contextMenu.connection!.driver === 'mariadb') && (
                    <button
                      type="button"
                      onClick={async () => {
                        const conn = contextMenu.connection!;
                        const db = contextMenu.database || '';
                        const tbl = contextMenu.table!.name;
                        closeContextMenu();
                        const qTbl = db
                          ? `${quoteSqlIdentifier(conn.driver, db)}.${quoteSqlIdentifier(conn.driver, tbl)}`
                          : quoteSqlIdentifier(conn.driver, tbl);
                        try {
                          const res = await QueryService.ExecuteQuery({
                            executionId: `count-${Date.now()}`,
                            connectionId: conn.id,
                            database: db,
                            schema: db,
                            sql: `SELECT COUNT(*) AS exact_rows FROM ${qTbl};`,
                            limit: 1,
                            offset: 0,
                            skipHistory: true,
                          } as any);
                          const exact = res?.rows?.[0]?.[0];
                          alertInfo(
                            `Exact row count for ${tbl}: ${exact ?? 'unknown'}`,
                            'Exact Row Count'
                          );
                        } catch (err: any) {
                          alertError(err?.message || String(err), 'Count Failed');
                        }
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                    >
                      <Hash className="size-3.5 text-accent-cyan group-hover:text-white" />
                      <span>Count Exact Rows</span>
                    </button>
                  )}

                  {contextMenu.connection!.driver === 'mariadb' && contextMenu.table!.type === 'table' && (
                    <button
                      type="button"
                      onClick={() => {
                        const conn = contextMenu.connection!;
                        const db = contextMenu.database || '';
                        const tbl = contextMenu.table!.name;
                        closeContextMenu();
                        const qTbl = db
                          ? `${quoteSqlIdentifier('mariadb', db)}.${quoteSqlIdentifier('mariadb', tbl)}`
                          : quoteSqlIdentifier('mariadb', tbl);
                        openTab({
                          id: `temporal-${conn.id}-${db}-${tbl}-${Date.now()}`,
                          type: 'worksheet',
                          title: `history_${tbl}.sql`,
                          connectionId: conn.id,
                          database: db,
                          schema: db,
                          content: `-- MariaDB System-Versioned Temporal Query\nSELECT * FROM ${qTbl} FOR SYSTEM_TIME ALL LIMIT 100;\n-- SELECT * FROM ${qTbl} FOR SYSTEM_TIME AS OF TIMESTAMP '2026-01-01 00:00:00';\n`,
                        });
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
                    >
                      <Clock className="size-3.5 text-accent-purple group-hover:text-white" />
                      <span>Query Temporal History (FOR SYSTEM_TIME)</span>
                    </button>
                  )}

                  {contextMenu.table!.type !== 'view' && !contextMenu.connection!.isReadOnly && (
                    <button
                      type="button"
                      onClick={() => {
                        const conn = contextMenu.connection!;
                        const db = contextMenu.database || 'main';
                        const sch = contextMenu.schema || 'main';
                        const tbl = contextMenu.table!;
                        closeContextMenu();
                        handleTruncateTable(conn, db, sch, tbl);
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-accent-rose-strong hover:text-white text-destructive transition-colors text-left cursor-pointer group"
                    >
                      <Eraser className="size-3.5 text-destructive group-hover:text-white" />
                      <span>
                        {contextMenu.connection!.driver === 'qdrant'
                          ? 'Clear All Points...'
                          : contextMenu.connection!.driver === 'elasticsearch' ||
                            contextMenu.connection!.driver === 'mongodb'
                          ? 'Clear All Documents...'
                          : 'Truncate Table...'}
                      </span>
                    </button>
                  )}

                  {!contextMenu.connection!.isReadOnly && (
                    <button
                      type="button"
                      onClick={() => {
                        closeContextMenu();
                        handleDeleteTable(
                          contextMenu.connection!,
                          contextMenu.database || 'main',
                          contextMenu.schema || 'main',
                          contextMenu.table!
                        );
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-accent-rose-strong hover:text-white text-destructive transition-colors text-left cursor-pointer group"
                    >
                      <Trash2 className="size-3.5 text-destructive group-hover:text-white" />
                      <span>
                        {contextMenu.connection!.driver === 'qdrant' ||
                        contextMenu.connection!.driver === 'mongodb'
                          ? 'Drop Collection...'
                          : contextMenu.connection!.driver === 'elasticsearch'
                          ? 'Delete Index...'
                          : `Drop ${contextMenu.table!.type === 'materialized_view' ? 'Materialized View' : contextMenu.table!.type === 'dictionary' ? 'Dictionary' : contextMenu.table!.type === 'view' ? 'View' : 'Table'}...`}
                      </span>
                    </button>
                  )}
                </>
              )}
            </>
  );
};
