import React from 'react';
import {
  LuArrowDownUp as ArrowDownUp,
  LuCopy as Copy,
  LuEye as Eye,
  LuFolderPlus as FolderPlus,
  LuLayers as Layers,
  LuPencil as Pencil,
  LuPlus as Plus,
  LuRefreshCw as RefreshCw,
  LuTerminal as Terminal,
  LuTrash2 as Trash2,
} from 'react-icons/lu';
import { ConnectionConfig, ConnectionFolder, TableGroup } from '../../../types/domain';
import { useSettingsStore } from '../../../stores/useSettingsStore';
import { getDriverCapabilities } from '../../../utils/driverCapabilities';

export const FolderContextMenu: React.FC<{
  folder: ConnectionFolder;
  closeContextMenu: () => void;
  onNewConnection: (folderId: string) => void;
  onNewFolder: () => void;
  onEditFolder: (folder: ConnectionFolder) => void;
  onDeleteFolder: (folder: ConnectionFolder) => void;
}> = ({
  folder,
  closeContextMenu,
  onNewConnection,
  onNewFolder,
  onEditFolder,
  onDeleteFolder,
}) => (
  <>
    <button
      type="button"
      onClick={() => {
        closeContextMenu();
        onNewConnection(folder.id);
      }}
      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group font-medium"
    >
      <Plus className="size-3.5 text-primary group-hover:text-white" />
      <span>New Connection in Folder...</span>
    </button>

    <button
      type="button"
      onClick={() => {
        closeContextMenu();
        onNewFolder();
      }}
      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
    >
      <FolderPlus className="size-3.5 text-muted-foreground group-hover:text-white" />
      <span>New Folder / Group...</span>
    </button>

    <button
      type="button"
      onClick={() => {
        closeContextMenu();
        onEditFolder(folder);
      }}
      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
    >
      <Pencil className="size-3.5 text-muted-foreground group-hover:text-white" />
      <span>Edit Folder...</span>
    </button>

    <div className="my-1 border-t border-border" />

    <button
      type="button"
      onClick={() => {
        closeContextMenu();
        onDeleteFolder(folder);
      }}
      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-accent-rose-strong hover:text-white text-destructive transition-colors text-left cursor-pointer group"
    >
      <Trash2 className="size-3.5 text-destructive group-hover:text-white" />
      <span>Delete Folder</span>
    </button>
  </>
);

export const SchemaContextMenu: React.FC<{
  connection: ConnectionConfig;
  database: string;
  schema: string;
  closeContextMenu: () => void;
  onNewTable: (conn: ConnectionConfig, db: string, schema: string) => void;
  onNewSchema: (conn: ConnectionConfig, db: string) => void;
  onNewConsole: (connId: string, db: string, schema: string) => void;
  onOpenErDiagram: (connId: string, db: string, schema: string) => void;
  onRefreshSchema: (connId: string, db: string, schema: string) => void;
  onCopyName: (schema: string) => void;
  onViewDdl: (conn: ConnectionConfig, db: string, schema: string) => void;
  onDropSchema: (conn: ConnectionConfig, db: string, schema: string) => void;
}> = ({
  connection,
  database,
  schema,
  closeContextMenu,
  onNewTable,
  onNewSchema,
  onNewConsole,
  onOpenErDiagram,
  onRefreshSchema,
  onCopyName,
  onViewDdl,
  onDropSchema,
}) => (
  <>
    <button
      type="button"
      onClick={() => {
        closeContextMenu();
        onNewTable(connection, database, schema);
      }}
      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group font-medium"
    >
      <Plus className="size-3.5 text-primary group-hover:text-white" />
      <span>New Table in "{schema}"...</span>
    </button>

    {connection.driver !== 'oracle' && (
      <button
        type="button"
        onClick={() => {
          closeContextMenu();
          onNewSchema(connection, database);
        }}
        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group font-medium"
      >
        <Layers className="size-3.5 text-accent-cyan group-hover:text-white" />
        <span>New Schema...</span>
      </button>
    )}

    <button
      type="button"
      onClick={() => {
        closeContextMenu();
        onNewConsole(connection.id, database, schema);
      }}
      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
    >
      <Terminal className="size-3.5 text-muted-foreground group-hover:text-white" />
      <span>New Query Console</span>
    </button>

    {getDriverCapabilities(connection.driver).supportsErDiagram && (
      <button
        type="button"
        onClick={() => {
          closeContextMenu();
          onOpenErDiagram(connection.id, database, schema);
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
        onRefreshSchema(connection.id, database, schema);
      }}
      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
    >
      <RefreshCw className="size-3.5 text-muted-foreground group-hover:text-white" />
      <span>Refresh Schema</span>
    </button>

    <button
      type="button"
      onClick={() => onCopyName(schema)}
      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
    >
      <Copy className="size-3.5 text-muted-foreground group-hover:text-white" />
      <span>Copy Schema Name</span>
    </button>

    <button
      type="button"
      onClick={() => {
        closeContextMenu();
        onViewDdl(connection, database, schema);
      }}
      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
    >
      <Eye className="size-3.5 text-primary group-hover:text-white" />
      <span>View Schema DDL (No Data)</span>
    </button>

    {connection.driver !== 'oracle' &&
      schema !== 'public' &&
      !connection.isReadOnly && (
        <>
          <div className="my-1 border-t border-border" />
          <button
            type="button"
            onClick={() => {
              closeContextMenu();
              onDropSchema(connection, database, schema);
            }}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-accent-rose-strong hover:text-white text-destructive transition-colors text-left cursor-pointer group"
          >
            <Trash2 className="size-3.5 text-destructive group-hover:text-white" />
            <span>Drop Schema...</span>
          </button>
        </>
      )}
  </>
);

export const TableGroupContextMenu: React.FC<{
  connId: string;
  database: string;
  tableGroup: TableGroup;
  closeContextMenu: () => void;
  onRename: (connId: string, database: string, grp: TableGroup) => void;
  onCreate: (connId: string, database: string) => void;
  onDelete: (connId: string, database: string, grp: TableGroup) => void;
}> = ({ connId, database, tableGroup, closeContextMenu, onRename, onCreate, onDelete }) => (
  <>
    <button
      type="button"
      onClick={() => {
        closeContextMenu();
        onRename(connId, database, tableGroup);
      }}
      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
    >
      <Pencil className="size-3.5 text-muted-foreground group-hover:text-white" />
      <span>Rename Group...</span>
    </button>

    <button
      type="button"
      onClick={() => {
        closeContextMenu();
        onCreate(connId, database);
      }}
      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
    >
      <FolderPlus className="size-3.5 text-warning group-hover:text-white" />
      <span>New Table Group...</span>
    </button>

    <div className="my-1 border-t border-border" />

    <button
      type="button"
      onClick={() => {
        closeContextMenu();
        onDelete(connId, database, tableGroup);
      }}
      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-accent-rose-strong hover:text-white text-destructive transition-colors text-left cursor-pointer group"
    >
      <Trash2 className="size-3.5 text-destructive group-hover:text-white" />
      <span>Delete Group (Ungroup Tables)...</span>
    </button>
  </>
);

export const EmptySpaceContextMenu: React.FC<{
  closeContextMenu: () => void;
  onNewConnection: () => void;
  onNewFolder: () => void;
  onRefreshAll: () => void;
}> = ({ closeContextMenu, onNewConnection, onNewFolder, onRefreshAll }) => (
  <>
    <button
      type="button"
      onClick={() => {
        closeContextMenu();
        onNewConnection();
      }}
      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
    >
      <Plus className="size-3.5 text-muted-foreground group-hover:text-white" />
      <span>New Connection...</span>
    </button>

    <button
      type="button"
      onClick={() => {
        closeContextMenu();
        onNewFolder();
      }}
      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
    >
      <FolderPlus className="size-3.5 text-warning group-hover:text-white" />
      <span>New Folder / Group...</span>
    </button>

    <div className="my-1 border-t border-border" />

    <button
      type="button"
      onClick={() => {
        closeContextMenu();
        onRefreshAll();
      }}
      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
    >
      <RefreshCw className="size-3.5 text-muted-foreground group-hover:text-white" />
      <span>Refresh All Connections</span>
    </button>

    <div className="my-1 border-t border-border" />

    <button
      type="button"
      onClick={() => {
        closeContextMenu();
        useSettingsStore.getState().openSettings('backup');
      }}
      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-primary hover:text-white text-foreground transition-colors text-left cursor-pointer group"
    >
      <ArrowDownUp className="size-3.5 text-primary group-hover:text-white" />
      <span>Import & Export Config...</span>
    </button>
  </>
);
