import React, { useState, useEffect } from 'react';
import { Dialog } from '../../../../../core/ui';
import { useWorkbenchStore } from '../../stores/useWorkbenchStore';
import { useConnectionStore } from '../../stores/useConnectionStore';
import { ConnectionService } from '../../../bindings/github.com/kodahq-cloud/db/internal/services';
import { Dialogs } from '@wailsio/runtime';
import { getDriverCapabilities, getDefaultDatabase, getDefaultSchema } from '../../utils/driverCapabilities';
import {
  LuX as X,
  LuCircleCheckBig as CheckCircle,
  LuCircleAlert as AlertCircle,
  LuDatabase as Database,
  LuTrash2 as Trash2,
  LuFolderOpen as FolderOpen,
  LuFilePlus as FilePlus,
  LuShield as Shield,
  LuKey as Key,
  LuSlidersVertical as Sliders,
  LuTerminal as Terminal,
  LuLock as Lock,
  LuGlobe as Globe,
  LuFileKey as FileKey,
  LuChevronDown as ChevronDown,
} from 'react-icons/lu';
import { alertError, confirmDialog } from '../../stores/useAlertStore';
import { ConnectionEnvType, resolveConnectionEnv } from '../../types/domain';
import { DbDriverIcon } from '../common/DbDriverIcon';
import { DriverPickerModal, getDriverOption, getDriverTagStyle, DriverType } from './DriverPickerModal';

type DialogTab = 'general' | 'ssh' | 'ssl' | 'advanced';

export const ConnectionDialog: React.FC = () => {
  const { isConnectionDialogOpen, setConnectionDialogOpen, editingConnectionId } = useWorkbenchStore();
  const {
    connections,
    setConnections,
    setActiveConnection,
    activeConnectionId,
    folders,
    connectionFolders,
    pendingFolderIdForNewConn,
    setPendingFolderIdForNewConn,
    moveConnectionToFolder,
  } = useConnectionStore();

  const [dialogTab, setDialogTab] = useState<DialogTab>('general');

  // General fields
  const [driver, setDriver] = useState<DriverType>('sqlite');
  const [isDriverModalOpen, setIsDriverModalOpen] = useState(false);
  const [envType, setEnvType] = useState<ConnectionEnvType>('local');
  const [name, setName] = useState('');
  const [folderId, setFolderId] = useState<string>('');
  const [filePath, setFilePath] = useState('');
  const [host, setHost] = useState('localhost');
  const [port, setPort] = useState(5432);
  const [username, setUsername] = useState('postgres');
  const [password, setPassword] = useState('');
  const [databaseName, setDatabaseName] = useState('postgres');
  const [colorTag, setColorTag] = useState('');

  // SSH Tunnel fields
  const [sshEnabled, setSshEnabled] = useState(false);
  const [sshHost, setSshHost] = useState('');
  const [sshPort, setSshPort] = useState(22);
  const [sshUser, setSshUser] = useState('');
  const [sshAuthType, setSshAuthType] = useState<'key' | 'password' | 'agent'>('key');
  const [sshKeyPath, setSshKeyPath] = useState('');
  const [sshPassword, setSshPassword] = useState('');

  // SSL/TLS fields
  const [sslMode, setSslMode] = useState('disable');
  const [sslCaPath, setSslCaPath] = useState('');
  const [sslCertPath, setSslCertPath] = useState('');
  const [sslKeyPath, setSslKeyPath] = useState('');

  // Advanced fields
  const [isReadOnly, setIsReadOnly] = useState(false);
  const [txMode, setTxMode] = useState<'auto' | 'manual'>('auto');

  // MongoDB-specific options (persisted in optionsJson)
  const [mongoAuthSource, setMongoAuthSource] = useState('admin');
  const [mongoAuthMechanism, setMongoAuthMechanism] = useState('');
  const [mongoReplicaSet, setMongoReplicaSet] = useState('');
  const [mongoDirectConnection, setMongoDirectConnection] = useState(false);
  const [mongoReadPreference, setMongoReadPreference] = useState('primaryPreferred');
  const [pgExecMode, setPgExecMode] = useState<'cache_statement' | 'simple_protocol'>('cache_statement');

  // MySQL / MariaDB advanced options (persisted in optionsJson)
  const [mysqlUnixSocket, setMysqlUnixSocket] = useState('');
  const [mysqlCollation, setMysqlCollation] = useState('');
  const [mysqlTimeZone, setMysqlTimeZone] = useState('');
  const [mysqlInitSql, setMysqlInitSql] = useState('');
  const [mysqlMaxExecMs, setMysqlMaxExecMs] = useState('');
  const [mysqlCompress, setMysqlCompress] = useState(false);
  const [mysqlAllowCleartext, setMysqlAllowCleartext] = useState(false);
  const [mysqlReadTimeout, setMysqlReadTimeout] = useState('');
  const [mysqlWriteTimeout, setMysqlWriteTimeout] = useState('');

  // Oracle-specific SSL/Wallet options (persisted in optionsJson)
  const [oracleWalletPassword, setOracleWalletPassword] = useState('');

  const [testResult, setTestResult] = useState<{ success: boolean; message: string } | null>(null);
  const [isTesting, setIsTesting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const isBusy = isTesting || isSaving || isDeleting;

  const handleEnvTypeChange = (nextEnv: ConnectionEnvType) => {
    setEnvType(nextEnv);
    if (nextEnv === 'dev') {
      setColorTag('#10b981');
    } else if (nextEnv === 'prod') {
      setColorTag('#ef4444');
    } else {
      setColorTag('');
    }
  };

  useEffect(() => {
    if (!isConnectionDialogOpen) return;

    setDialogTab('general');
    if (editingConnectionId) {
      setFolderId(connectionFolders[editingConnectionId] || '');
      ConnectionService.GetConnection(editingConnectionId).then((conn) => {
        if (conn) {
          const resolvedEnv = resolveConnectionEnv(conn as any);
          setName(conn.name || '');
          setDriver((conn.driver as any) || 'sqlite');
          setEnvType(resolvedEnv);
          setHost(conn.host || 'localhost');
          setPort(conn.port || getDriverCapabilities(conn.driver).defaultPort);
          setUsername(conn.username || '');
          setPassword(conn.password || '');
          setDatabaseName(conn.databaseName || '');
          setFilePath(conn.filePath || '');
          setColorTag(
            resolvedEnv === 'dev'
              ? '#10b981'
              : resolvedEnv === 'prod'
              ? '#ef4444'
              : ''
          );
          if (conn.folderId) {
            setFolderId(conn.folderId);
          }
          setIsReadOnly(Boolean(conn.isReadOnly));
          setTxMode((conn.txMode as any) || 'auto');
          setSshEnabled(Boolean(conn.sshEnabled));
          setSshHost(conn.sshHost || '');
          setSshPort(conn.sshPort || 22);
          setSshUser(conn.sshUser || '');
          setSshAuthType((conn.sshAuthType as any) || 'key');
          setSshKeyPath(conn.sshKeyPath || '');
          setSshPassword(conn.sshPassword || '');
          setSslMode(conn.sslMode || 'disable');
          setSslCaPath(conn.sslCaPath || '');
          setSslCertPath(conn.sslCertPath || '');
          setSslKeyPath(conn.sslKeyPath || '');
          try {
            const opts = conn.optionsJson ? JSON.parse(conn.optionsJson) : {};
            setMongoAuthSource(typeof opts.authSource === 'string' ? opts.authSource : 'admin');
            setMongoAuthMechanism(typeof opts.authMechanism === 'string' ? opts.authMechanism : '');
            setMongoReplicaSet(typeof opts.replicaSet === 'string' ? opts.replicaSet : '');
            setMongoDirectConnection(Boolean(opts.directConnection));
            setMongoReadPreference(typeof opts.readPreference === 'string' ? opts.readPreference : 'primaryPreferred');
            setMysqlUnixSocket(typeof opts.unixSocket === 'string' ? opts.unixSocket : '');
            setMysqlCollation(typeof opts.collation === 'string' ? opts.collation : '');
            setMysqlTimeZone(typeof opts.timeZone === 'string' ? opts.timeZone : '');
            setMysqlInitSql(typeof opts.initSql === 'string' ? opts.initSql : '');
            setMysqlMaxExecMs(opts.maxExecutionTimeMs ? String(opts.maxExecutionTimeMs) : '');
            setMysqlCompress(Boolean(opts.compress));
            setMysqlAllowCleartext(Boolean(opts.allowCleartextPasswords));
            setMysqlReadTimeout(typeof opts.readTimeout === 'string' ? opts.readTimeout : '');
            setMysqlWriteTimeout(typeof opts.writeTimeout === 'string' ? opts.writeTimeout : '');
            setOracleWalletPassword(typeof opts.walletPassword === 'string' ? opts.walletPassword : '');
          } catch {
            setMongoAuthSource('admin');
            setMongoAuthMechanism('');
            setMongoReplicaSet('');
            setMongoDirectConnection(false);
            setMongoReadPreference('primaryPreferred');
            setMysqlUnixSocket('');
            setMysqlCollation('');
            setMysqlTimeZone('');
            setMysqlInitSql('');
            setMysqlMaxExecMs('');
            setMysqlCompress(false);
            setMysqlAllowCleartext(false);
            setMysqlReadTimeout('');
            setMysqlWriteTimeout('');
            setOracleWalletPassword('');
          }
        }
      }).catch((e) => {
        console.error('Failed to get connection for editing:', e);
        const existing = connections.find((c) => c.id === editingConnectionId);
        if (existing) {
          const resolvedEnv = resolveConnectionEnv(existing);
          setName(existing.name || '');
          setDriver((existing.driver as any) || 'sqlite');
          setEnvType(resolvedEnv);
          setHost(existing.host || 'localhost');
          setPort(existing.port || getDriverCapabilities(existing.driver).defaultPort);
          setUsername(existing.username || '');
          setDatabaseName(existing.databaseName || '');
          setFilePath(existing.filePath || '');
          setIsReadOnly(Boolean(existing.isReadOnly));
          setTxMode((existing.txMode as any) || 'auto');
          setSshEnabled(Boolean(existing.sshEnabled));
          setSshHost(existing.sshHost || '');
          setSshPort(existing.sshPort || 22);
          setSshUser(existing.sshUser || '');
          setSshAuthType((existing.sshAuthType as any) || 'key');
          setSshKeyPath(existing.sshKeyPath || '');
          setSslMode(existing.sslMode || 'disable');
        }
      });
    } else {
      // Defaults for new connection
      setName('');
      setFolderId(pendingFolderIdForNewConn || '');
      setDriver('sqlite');
      setEnvType('local');
      setFilePath('');
      setHost('localhost');
      setPort(5432);
      setUsername('postgres');
      setPassword('');
      setDatabaseName('postgres');
      setColorTag('');
      setIsReadOnly(false);
      setTxMode('auto');
      setSshEnabled(false);
      setSshHost('');
      setSshPort(22);
      setSshUser('');
      setSshAuthType('key');
      setSshKeyPath('');
      setSshPassword('');
      setSslMode('disable');
      setSslCaPath('');
      setSslCertPath('');
      setSslKeyPath('');
      setMongoAuthSource('admin');
      setMongoAuthMechanism('');
      setMongoReplicaSet('');
      setMongoDirectConnection(false);
      setMongoReadPreference('primaryPreferred');
      setOracleWalletPassword('');
    }
    setTestResult(null);
  }, [isConnectionDialogOpen, editingConnectionId]);

  if (!isConnectionDialogOpen) return null;

  const handleDriverChange = (d: DriverType) => {
    setDriver(d);
    if (d === 'mysql' || d === 'mariadb') {
      setPort(3306);
      if (username === 'postgres' || username === 'sa') setUsername('root');
      if (databaseName === 'postgres' || databaseName === 'master') setDatabaseName('');
      if (!editingConnectionId) {
        setSslMode('preferred');
      } else if (
        sslMode === 'require' ||
        sslMode === 'verify-full' ||
        !['disable', 'preferred', 'required', 'verify-ca', 'verify-identity'].includes(sslMode)
      ) {
        setSslMode('preferred');
      }
    } else if (d === 'postgres') {
      setPort(5432);
      if (!username || ['root', 'sa', 'admin', 'default', 'system', 'elastic', '__apikey__', '__bearer__'].includes(username)) {
        setUsername('postgres');
      }
      if (!databaseName || ['master', '0', 'default', 'admin', 'ORCL', 'main'].includes(databaseName)) {
        setDatabaseName('postgres');
      }
      if (!editingConnectionId) {
        setSslMode('prefer');
      } else if (!['disable', 'allow', 'prefer', 'require', 'verify-ca', 'verify-full'].includes(sslMode)) {
        setSslMode('prefer');
      }
    } else if (d === 'mssql') {
      setPort(1433);
      if (username === 'postgres' || username === 'root') setUsername('sa');
      if (!databaseName || databaseName === 'postgres' || databaseName === '0') setDatabaseName('master');
      setSslMode('disable');
    } else if (d === 'mongodb') {
      setPort(27017);
      if (username === 'postgres' || username === 'root' || username === 'sa') setUsername('admin');
      if (!databaseName || databaseName === 'postgres' || databaseName === 'master' || databaseName === '0') setDatabaseName('admin');
      setSslMode('disable');
    } else if (d === 'redis') {
      setPort(6379);
      if (username === 'postgres' || username === 'root' || username === 'sa') setUsername('');
      if (databaseName === 'postgres' || databaseName === 'master' || !databaseName) setDatabaseName('0');
      setSslMode('disable');
    } else if (d === 'clickhouse') {
      setPort(9000);
      if (username === 'postgres' || username === 'root' || username === 'sa') setUsername('default');
      if (!databaseName || databaseName === 'postgres' || databaseName === 'master' || databaseName === '0' || databaseName === 'admin') setDatabaseName('default');
      setSslMode('disable');
    } else if (d === 'oracle') {
      setPort(1521);
      if (username === 'postgres' || username === 'root' || username === 'sa' || username === 'default') setUsername('system');
      if (!databaseName || databaseName === 'postgres' || databaseName === 'master' || databaseName === '0' || databaseName === 'admin' || databaseName === 'default') setDatabaseName('ORCL');
      setSslMode('disable');
    } else if (d === 'qdrant') {
      setPort(6333);
      setUsername('');
      setDatabaseName('default');
      const hLower = host.trim().toLowerCase();
      setSslMode(hLower.startsWith('https://') || hLower.includes('.cloud.qdrant.io') ? 'verify-full' : 'disable');
    } else if (d === 'elasticsearch') {
      setPort(9200);
      if (!username || username === 'postgres' || username === 'root' || username === 'sa') {
        setUsername('elastic');
      }
      setDatabaseName('default');
      setSslMode('disable');
    } else if (d === 'vault') {
      setHost('');
      setPort(0);
      setUsername('');
      setPassword('');
      setDatabaseName('main');
      setSslMode('disable');
      setSshEnabled(false);
    }
  };

  const handleBrowseSqlite = async () => {
    try {
      const selected = await Dialogs.OpenFile({
        Title: 'Select SQLite Database File',
        Filters: [
          { DisplayName: 'SQLite Databases (*.db, *.sqlite, *.sqlite3)', Pattern: '*.db;*.sqlite;*.sqlite3;*.sqlite2;*' },
          { DisplayName: 'All Files (*.*)', Pattern: '*.*' },
        ],
      });
      if (selected) {
        setFilePath(selected);
        if (!name) {
          const parts = selected.split(/[/\\\\]/);
          const base = parts[parts.length - 1]?.replace(/\.[^/.]+$/, '');
          if (base) setName(base);
        }
      }
    } catch (err) {
      console.error('File picker error:', err);
    }
  };

  const handleCreateNewSqlite = async () => {
    try {
      const defaultName = name.trim() ? `${name.trim().replace(/\.[^/.]+$/, '')}.db` : 'new_database.db';
      const chosen = await Dialogs.SaveFile({
        Title: 'Create New SQLite Database',
        Filename: defaultName,
        CanCreateDirectories: true,
        Filters: [
          { DisplayName: 'SQLite Databases (*.db, *.sqlite, *.sqlite3)', Pattern: '*.db;*.sqlite;*.sqlite3;*.sqlite2' },
          { DisplayName: 'All Files (*.*)', Pattern: '*.*' },
        ],
      });
      if (chosen && typeof chosen === 'string' && chosen.trim()) {
        const trimmed = chosen.trim();
        setFilePath(trimmed);
        if (!name.trim()) {
          const parts = trimmed.split(/[/\\]/);
          const base = parts[parts.length - 1]?.replace(/\.[^/.]+$/, '');
          if (base) setName(base);
        }
        setTestResult(null);
      }
    } catch (err) {
      console.error('Save file picker error:', err);
    }
  };

  const handleImportSshKey = async (rawPath: string) => {
    const trimmed = rawPath.trim();
    if (!trimmed) return;
    try {
      const importFn = (ConnectionService as any).ImportSSHKey;
      if (typeof importFn === 'function') {
        const encrypted = await importFn(trimmed);
        if (encrypted) {
          setSshKeyPath(encrypted);
          setTestResult(null);
          return;
        }
      }
      setSshKeyPath(trimmed);
    } catch (err: any) {
      setTestResult({
        success: false,
        message: err?.message || String(err) || 'Failed to import SSH private key',
      });
    }
  };

  const handleBrowseSshKey = async () => {
    try {
      const selected = await Dialogs.OpenFile({
        Title: 'Select SSH Private Key (id_rsa, id_ed25519, etc.)',
      });
      if (selected) {
        await handleImportSshKey(selected);
      }
    } catch (err) {
      console.error('SSH key picker error:', err);
    }
  };

  const handleBrowseSslFile = async (setter: (p: string) => void, title: string) => {
    try {
      const selected = await Dialogs.OpenFile({
        Title: title,
        Filters: [
          { DisplayName: 'Certificate / Key Files (*.pem, *.crt, *.key)', Pattern: '*.pem;*.crt;*.key;*.cer;*' },
          { DisplayName: 'All Files (*.*)', Pattern: '*.*' },
        ],
      });
      if (selected) {
        setter(selected);
      }
    } catch (err) {
      console.error('SSL file picker error:', err);
    }
  };

  const handleBrowseOracleWallet = async () => {
    try {
      const selected = await Dialogs.OpenFile({
        Title: 'Select Oracle Wallet Directory',
        CanChooseDirectories: true,
        CanChooseFiles: false,
      });
      if (selected) {
        setSslCaPath(selected);
      }
    } catch (err) {
      console.error('Oracle wallet directory picker error:', err);
    }
  };

  const validateSslConfig = (): string | null => {
    if (sslMode === 'disable' || driver === 'mssql' || driver === 'oracle') {
      return null;
    }
    const hasCert = sslCertPath.trim() !== '';
    const hasKey = sslKeyPath.trim() !== '';
    if (hasCert !== hasKey) {
      return 'Both SSL client certificate and private key must be provided together.';
    }
    return null;
  };

  const buildConnectionPayload = () => {
    const existing = editingConnectionId
      ? connections.find((c) => c.id === editingConnectionId)
      : null;
    const sortOrder = existing?.sortOrder ?? connections.length;

    return {
      id: editingConnectionId || '',
      folderId: folderId || null,
      name: name || `${driver.toUpperCase()} Connection`,
      driver,
      envType,
      colorTag:
        envType === 'dev' ? '#10b981' : envType === 'prod' ? '#ef4444' : colorTag,
      isReadOnly,
      txMode,
      host: driver === 'vault' ? '' : host,
      port: driver === 'vault' ? 0 : Number(port),
      username: driver === 'vault' ? '' : username,
      password: driver === 'vault' ? '' : password,
      databaseName: driver === 'vault' ? 'main' : databaseName,
      filePath,
      sslMode: driver === 'vault' ? 'disable' : sslMode,
      sslCaPath,
      sslCertPath,
      sslKeyPath,
      sshEnabled: driver === 'vault' ? false : sshEnabled,
      sshHost,
      sshPort: Number(sshPort),
      sshUser,
      sshAuthType,
      sshKeyPath,
      sshPassword,
      optionsJson:
        driver === 'mongodb'
          ? JSON.stringify({
              authSource: mongoAuthSource.trim() || 'admin',
              authMechanism: mongoAuthMechanism.trim(),
              replicaSet: mongoReplicaSet.trim(),
              directConnection: mongoDirectConnection,
              readPreference: mongoReadPreference,
            })
          : driver === 'postgres'
          ? JSON.stringify({
              ...(existing?.optionsJson ? (() => { try { return JSON.parse(existing.optionsJson); } catch { return {}; } })() : {}),
              defaultQueryExecMode: pgExecMode,
            })
          : driver === 'mysql' || driver === 'mariadb'
          ? JSON.stringify({
              unixSocket: mysqlUnixSocket.trim() || undefined,
              collation: mysqlCollation.trim() || undefined,
              timeZone: mysqlTimeZone.trim() || undefined,
              initSql: mysqlInitSql.trim() || undefined,
              maxExecutionTimeMs: Number(mysqlMaxExecMs) > 0 ? Number(mysqlMaxExecMs) : undefined,
              compress: mysqlCompress || undefined,
              allowCleartextPasswords: mysqlAllowCleartext || undefined,
              readTimeout: mysqlReadTimeout.trim() || undefined,
              writeTimeout: mysqlWriteTimeout.trim() || undefined,
            })
          : driver === 'oracle'
          ? JSON.stringify({
              ...(existing?.optionsJson ? (() => { try { return JSON.parse(existing.optionsJson); } catch { return {}; } })() : {}),
              walletPassword: oracleWalletPassword || undefined,
            })
          : existing?.optionsJson || '{}',
      sortOrder,
    };
  };

  const handleTest = async () => {
    const sslError = validateSslConfig();
    if (sslError) {
      setTestResult({ success: false, message: sslError });
      return;
    }
    setIsTesting(true);
    setTestResult(null);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const payload = buildConnectionPayload();
      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Connection test timed out after 12s')), 12000);
      });
      const res = await Promise.race([
        ConnectionService.TestConnection(payload as any),
        timeoutPromise,
      ]);
      if (editingConnectionId) {
        useConnectionStore.getState().clearFailedConnError(editingConnectionId);
      }
      setTestResult({ success: true, message: res });
    } catch (e: any) {
      setTestResult({ success: false, message: e?.message || String(e) });
    } finally {
      if (timer) clearTimeout(timer);
      setIsTesting(false);
    }
  };

  const handleSave = async () => {
    const sslError = validateSslConfig();
    if (sslError) {
      alertError(sslError, 'Invalid SSL Configuration');
      return;
    }
    setIsSaving(true);
    try {
      const payload = buildConnectionPayload();
      const id = await ConnectionService.SaveConnection(payload as any);
      useConnectionStore.getState().clearFailedConnError(id);

      try {
        const updated = await ConnectionService.ListConnections();
        setConnections(updated as any);
      } catch {
        // Non-fatal: still close dialog after successful save
      }
      moveConnectionToFolder(id, folderId || null);
      setPendingFolderIdForNewConn(null);
      const defaultDb = getDefaultDatabase(driver);
      const activeDb = databaseName || defaultDb;
      const defaultSchema = getDefaultSchema(driver, activeDb);
      setActiveConnection(id, activeDb, defaultSchema);
      setConnectionDialogOpen(false);
    } catch (e: any) {
      alertError(e?.message || String(e), 'Failed to Save Connection');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!editingConnectionId) return;
    const okDel = await confirmDialog({
      title: 'Delete Connection',
      message: `Are you sure you want to delete connection "${name}"?`,
      confirmLabel: 'Delete',
      isDanger: true,
    });
    if (!okDel) return;

    setIsDeleting(true);
    try {
      await ConnectionService.DeleteConnection(editingConnectionId);
      const updated = await ConnectionService.ListConnections();
      setConnections(updated as any);
      if (activeConnectionId === editingConnectionId) {
        if (updated && updated.length > 0) {
          const nextConn = updated[0];
          const nextDb = nextConn.databaseName || getDefaultDatabase(nextConn.driver);
          const nextSchema = getDefaultSchema(nextConn.driver, nextDb);
          setActiveConnection(nextConn.id, nextDb, nextSchema);
        } else {
          setActiveConnection('', '', '');
        }
      }
      setConnectionDialogOpen(false);
    } catch (e: any) {
      alertError(e?.message || String(e), 'Failed to Delete Connection');
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <>
      <Dialog
        open={isConnectionDialogOpen}
        onClose={() => setConnectionDialogOpen(false)}
        closeOnBackdrop={false}
        overlayClassName="z-50"
        className={`w-[600px] max-w-[600px] max-h-[90vh] rounded-lg bg-surface shadow-2xl text-xs text-foreground transition-colors ${
          envType === 'dev'
            ? 'border-accent-emerald-strong/60'
            : envType === 'prod'
            ? 'border-accent-rose-strong/60'
            : 'border-border'
        }`}
      >
        {/* Modal Header */}
        <div
          className={`flex h-11 items-center justify-between border-b px-4 transition-colors shrink-0 ${
            envType === 'dev'
              ? 'bg-accent-emerald-deep/70 border-accent-emerald-deep/60'
              : envType === 'prod'
              ? 'bg-accent-rose-deep/70 border-accent-rose-deep/60'
              : 'bg-background border-border'
          }`}
        >
          <div className="flex items-center gap-2">
            <Database
              className={`size-4 ${
                envType === 'dev'
                  ? 'text-success'
                  : envType === 'prod'
                  ? 'text-destructive'
                  : 'text-primary'
              }`}
            />
            <span className="font-semibold text-sm text-foreground">
              {editingConnectionId ? `Edit Connection: ${name || 'Database'}` : 'New Database Connection'}
            </span>
            {envType !== 'local' && (
              <span
                className={`px-1.5 py-0.5 rounded text-2xs font-bold uppercase tracking-wider font-mono border ${
                  envType === 'dev'
                    ? 'bg-success/20 text-success border-success/40'
                    : 'bg-destructive/20 text-destructive border-destructive/40'
                }`}
              >
                {envType === 'dev' ? 'DEV' : 'PROD'}
              </span>
            )}
            {isReadOnly && (
              <span className="px-1.5 py-0.5 rounded text-2xs font-bold uppercase tracking-wider font-mono bg-warning/20 text-warning border border-warning/40">
                READ-ONLY
              </span>
            )}
          </div>
          <button
            onClick={() => setConnectionDialogOpen(false)}
            className="rounded p-1 text-muted-foreground hover:text-white hover:bg-white/10 cursor-pointer"
          >
            <X className="size-4" />
          </button>
        </div>

        {/* Tab Navigation Header */}
        <div className="flex items-center gap-1 border-b border-border px-4 bg-background shrink-0">
          <button
            type="button"
            onClick={() => setDialogTab('general')}
            className={`flex items-center gap-1.5 py-2.5 px-3 border-b-2 font-medium cursor-pointer transition-colors ${
              dialogTab === 'general'
                ? 'border-primary text-white font-semibold'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            <Database className="size-3.5" />
            <span>General</span>
          </button>

          {driver !== 'sqlite' && driver !== 'vault' && (
            <>
              <button
                type="button"
                onClick={() => setDialogTab('ssh')}
                className={`flex items-center gap-1.5 py-2.5 px-3 border-b-2 font-medium cursor-pointer transition-colors ${
                  dialogTab === 'ssh'
                    ? 'border-primary text-white font-semibold'
                    : 'border-transparent text-muted-foreground hover:text-foreground'
                }`}
              >
                <Terminal className="size-3.5" />
                <span>SSH Tunnel</span>
                {sshEnabled && (
                  <span className="size-1.5 rounded-full bg-accent-emerald ml-0.5" />
                )}
              </button>

              <button
                type="button"
                onClick={() => setDialogTab('ssl')}
                className={`flex items-center gap-1.5 py-2.5 px-3 border-b-2 font-medium cursor-pointer transition-colors ${
                  dialogTab === 'ssl'
                    ? 'border-primary text-white font-semibold'
                    : 'border-transparent text-muted-foreground hover:text-foreground'
                }`}
              >
                <Lock className="size-3.5" />
                <span>SSL / TLS</span>
                {sslMode !== 'disable' && (
                  <span className="size-1.5 rounded-full bg-accent-emerald ml-0.5" />
                )}
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => setDialogTab('advanced')}
            className={`flex items-center gap-1.5 py-2.5 px-3 border-b-2 font-medium cursor-pointer transition-colors ${
              dialogTab === 'advanced'
                ? 'border-primary text-white font-semibold'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            <Sliders className="size-3.5" />
            <span>Advanced</span>
            {isReadOnly && (
              <span className="size-1.5 rounded-full bg-warning ml-0.5" />
            )}
          </button>
        </div>

        {/* Modal Body / Tab Contents */}
        <div className="p-4 space-y-4 overflow-y-auto flex-1">
          {/* TAB 1: GENERAL */}
          {dialogTab === 'general' && (
            <div className="space-y-4">
              {/* Driver Selector Combobox */}
              <div>
                <label className="block text-label uppercase tracking-wider text-muted-foreground mb-1.5 font-semibold">
                  Driver
                </label>
                <button
                  type="button"
                  onClick={() => setIsDriverModalOpen(true)}
                  className="flex items-center justify-between w-full px-3.5 py-2.5 rounded-lg border border-border bg-background hover:bg-hover hover:border-border-strong transition-all text-left cursor-pointer group shadow-xs"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="size-9 rounded-md bg-elevated border border-border-strong flex items-center justify-center shrink-0 group-hover:border-primary/60 transition-colors">
                      <DbDriverIcon driver={driver} className="size-5" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-sm text-foreground truncate">
                          {getDriverOption(driver).name}
                        </span>
                        <span
                          className={`text-2xs font-mono font-medium uppercase px-1.5 py-0.5 rounded border shrink-0 ${getDriverTagStyle(
                            getDriverOption(driver).tag
                          )}`}
                        >
                          {getDriverOption(driver).tag}
                        </span>
                      </div>
                      <p className="text-label text-muted-foreground truncate mt-0.5">
                        {getDriverOption(driver).description}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 ml-3 px-2.5 py-1.5 rounded-md bg-elevated border border-border-strong text-foreground group-hover:border-primary/40 group-hover:text-primary-hover transition-colors shrink-0">
                    <span className="text-label font-medium">Select</span>
                    <ChevronDown className="size-3.5" />
                  </div>
                </button>
              </div>

              {/* Connection Type / Environment Selector */}
              <div>
                <label className="block text-label uppercase tracking-wider text-muted-foreground mb-1 font-semibold">
                  Environment Type
                </label>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => handleEnvTypeChange('local')}
                    className={`flex items-center justify-center gap-2 rounded border py-2 px-3 font-medium cursor-pointer transition-all ${
                      envType === 'local'
                        ? 'border-neutral-tint bg-elevated text-foreground shadow-xs'
                        : 'border-border bg-background text-muted-foreground hover:border-border-strong'
                    }`}
                  >
                    <span>Local (Default)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleEnvTypeChange('dev')}
                    className={`flex items-center justify-center gap-2 rounded border py-2 px-3 font-medium cursor-pointer transition-all ${
                      envType === 'dev'
                        ? 'border-success bg-accent-emerald-strong/25 text-accent-emerald-soft shadow-xs'
                        : 'border-border bg-background text-muted-foreground hover:border-accent-emerald-strong/60'
                    }`}
                  >
                    <span className="size-2.5 rounded-full bg-success shrink-0" />
                    <span>Development</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleEnvTypeChange('prod')}
                    className={`flex items-center justify-center gap-2 rounded border py-2 px-3 font-medium cursor-pointer transition-all ${
                      envType === 'prod'
                        ? 'border-accent-rose bg-accent-rose-strong/25 text-destructive shadow-xs'
                        : 'border-border bg-background text-muted-foreground hover:border-accent-rose-strong/60'
                    }`}
                  >
                    <span className="size-2.5 rounded-full bg-accent-rose shrink-0" />
                    <span>Production</span>
                  </button>
                </div>
              </div>

              {/* Connection Name & Folder */}
              <div className={folders.length > 0 ? 'grid grid-cols-3 gap-2' : ''}>
                <div className={folders.length > 0 ? 'col-span-2' : ''}>
                  <label className="block text-label text-muted-foreground mb-1">Display Name</label>
                  <input
                    type="text"
                    placeholder={`e.g. Local ${driver.toUpperCase()}`}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full rounded bg-surface-alt border border-border px-3 py-1.5 text-foreground focus:border-primary focus:outline-hidden"
                  />
                </div>
                {folders.length > 0 && (
                  <div>
                    <label className="block text-label text-muted-foreground mb-1">Folder / Group</label>
                    <select
                      value={folderId}
                      onChange={(e) => setFolderId(e.target.value)}
                      className="w-full rounded bg-surface-alt border border-border px-2.5 py-1.5 text-foreground focus:border-primary focus:outline-hidden"
                    >
                      <option value="">None (Ungrouped)</option>
                      {folders.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {/* Specific Inputs based on Driver */}
              {driver === 'vault' ? (
                <div className="rounded-lg border border-accent-emerald/25 bg-success/10 p-3 text-label text-accent-emerald-soft space-y-1">
                  <div className="font-semibold text-success">Internal Encrypted Key-Value Database</div>
                  <p className="text-accent-emerald-soft/80 leading-relaxed">
                    Stored inside Koda DB&apos;s local SQLite database with <span className="font-mono">AES-256-GCM</span> encryption at rest.
                    Create tables and store encrypted key-value pairs with simple <span className="font-mono">SET</span> / <span className="font-mono">GET</span> commands or the DataGrid, with E2E encrypted cloud sync.
                  </p>
                </div>
              ) : driver === 'sqlite' ? (
                <div>
                  <label className="block text-label text-muted-foreground mb-1">Database File Path</label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      placeholder="/path/to/database.db"
                      value={filePath}
                      onChange={(e) => setFilePath(e.target.value)}
                      className="flex-1 rounded bg-surface-alt border border-border px-3 py-1.5 text-foreground font-mono text-label focus:border-primary focus:outline-hidden"
                    />
                    <button
                      type="button"
                      onClick={handleBrowseSqlite}
                      title="Open existing SQLite database file"
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-elevated hover:bg-hover border border-border-strong text-foreground hover:text-white transition-colors cursor-pointer shrink-0 font-medium"
                    >
                      <FolderOpen className="size-3.5 text-primary" />
                      <span>Browse...</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleCreateNewSqlite}
                      title="Create a new SQLite database file"
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-accent-emerald-strong/15 hover:bg-accent-emerald-strong/25 border border-success/40 text-success hover:text-accent-emerald-soft transition-colors cursor-pointer shrink-0 font-medium"
                    >
                      <FilePlus className="size-3.5 text-success" />
                      <span>New...</span>
                    </button>
                  </div>
                  <p className="mt-1 text-2xs text-muted-foreground">
                    Use <span className="text-muted-foreground">Browse...</span> to open an existing SQLite file, or <span className="text-success">New...</span> to create a new database file.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="grid grid-cols-3 gap-2">
                    <div className="col-span-2">
                      <label className="block text-label text-muted-foreground mb-1">
                        {driver === 'qdrant'
                          ? 'Host / Qdrant URL'
                          : driver === 'elasticsearch'
                          ? 'Host / Elasticsearch URL / Cloud ID'
                          : 'Host'}
                      </label>
                      <input
                        type="text"
                        placeholder={
                          driver === 'qdrant'
                            ? 'localhost or https://xxx.cloud.qdrant.io:6333'
                            : driver === 'elasticsearch'
                            ? 'localhost, https://xxx.es.cloud.es.io:9200, or cluster:dXMt...'
                            : undefined
                        }
                        value={host}
                        onChange={(e) => {
                          const val = e.target.value;
                          setHost(val);
                          if (
                            (driver === 'qdrant' || driver === 'elasticsearch') &&
                            (val.startsWith('https://') || val.startsWith('http://'))
                          ) {
                            try {
                              const parsed = new URL(val.trim());
                              if (parsed.port) {
                                setPort(Number(parsed.port));
                              } else if (parsed.protocol === 'https:') {
                                setPort(443);
                              } else if (parsed.protocol === 'http:') {
                                setPort(getDriverCapabilities(driver).defaultPort);
                              }
                              if (parsed.protocol === 'https:' && sslMode === 'disable') {
                                setSslMode('verify-full');
                              } else if (parsed.protocol === 'http:' && sslMode !== 'disable') {
                                setSslMode('disable');
                              }
                            } catch {}
                          } else if (
                            driver === 'elasticsearch' &&
                            val.includes(':') &&
                            !val.includes('://')
                          ) {
                            // Detect Elastic Cloud ID (<name>:<base64(domain$es_uuid$...)>)
                            const colonIdx = val.indexOf(':');
                            const b64 = val.slice(colonIdx + 1).trim();
                            if (b64.length > 16) {
                              try {
                                const decoded = atob(b64);
                                const parts = decoded.split('$');
                                if (parts.length >= 2 && parts[0].includes('.')) {
                                  setPort(443);
                                  if (sslMode === 'disable') setSslMode('verify-full');
                                }
                              } catch {}
                            }
                          } else if (
                            (driver === 'qdrant' || driver === 'elasticsearch') &&
                            !val.includes('://') &&
                            sslMode === 'verify-full'
                          ) {
                            setSslMode('disable');
                          }
                        }}
                        className="w-full rounded bg-surface-alt border border-border px-3 py-1.5 text-foreground focus:border-primary focus:outline-hidden font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-label text-muted-foreground mb-1">Port</label>
                      <input
                        type="number"
                        value={port}
                        onChange={(e) => setPort(Number(e.target.value))}
                        className="w-full rounded bg-surface-alt border border-border px-3 py-1.5 text-foreground focus:border-primary focus:outline-hidden font-mono"
                      />
                    </div>
                  </div>

                  {driver === 'qdrant' ? (
                    <div>
                      <label className="block text-label text-muted-foreground mb-1">
                        API Key <span className="text-muted-foreground text-2xs lowercase">(optional)</span>
                      </label>
                      <input
                        type="password"
                        placeholder="Optional Qdrant API Key"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        className="w-full rounded bg-surface-alt border border-border px-3 py-1.5 text-foreground focus:border-primary focus:outline-hidden"
                      />
                    </div>
                  ) : driver === 'elasticsearch' ? (
                    (() => {
                      const esAuthMode =
                        username === '__apikey__'
                          ? 'apikey'
                          : username === '__bearer__'
                          ? 'bearer'
                          : !username && !password
                          ? 'none'
                          : 'basic';
                      return (
                        <div className="space-y-2.5">
                          <div>
                            <label className="block text-label text-muted-foreground mb-1">
                              Authentication Mode
                            </label>
                            <div className="grid grid-cols-4 gap-1.5">
                              {(
                                [
                                  { id: 'basic', label: 'Basic Auth' },
                                  { id: 'apikey', label: 'API Key' },
                                  { id: 'bearer', label: 'Bearer Token' },
                                  { id: 'none', label: 'No Auth' },
                                ] as const
                              ).map((m) => (
                                <button
                                  key={m.id}
                                  type="button"
                                  onClick={() => {
                                    if (m.id === 'basic') {
                                      setUsername(username.startsWith('__') || !username ? 'elastic' : username);
                                    } else if (m.id === 'apikey') {
                                      setUsername('__apikey__');
                                    } else if (m.id === 'bearer') {
                                      setUsername('__bearer__');
                                    } else {
                                      setUsername('');
                                      setPassword('');
                                    }
                                  }}
                                  className={`py-1.5 px-2 rounded border text-label font-medium transition-colors cursor-pointer ${
                                    esAuthMode === m.id
                                      ? 'border-primary bg-primary/20 text-accent-blue-soft'
                                      : 'border-border bg-surface-alt text-muted-foreground hover:border-border-strong'
                                  }`}
                                >
                                  {m.label}
                                </button>
                              ))}
                            </div>
                          </div>

                          {esAuthMode === 'basic' && (
                            <div className="grid grid-cols-2 gap-2">
                              <div>
                                <label className="block text-label text-muted-foreground mb-1">Username</label>
                                <input
                                  type="text"
                                  placeholder="elastic"
                                  value={username.startsWith('__') ? '' : username}
                                  onChange={(e) => setUsername(e.target.value)}
                                  className="w-full rounded bg-surface-alt border border-border px-3 py-1.5 text-foreground focus:border-primary focus:outline-hidden"
                                />
                              </div>
                              <div>
                                <label className="block text-label text-muted-foreground mb-1">Password</label>
                                <input
                                  type="password"
                                  placeholder="••••••••"
                                  value={password}
                                  onChange={(e) => setPassword(e.target.value)}
                                  className="w-full rounded bg-surface-alt border border-border px-3 py-1.5 text-foreground focus:border-primary focus:outline-hidden"
                                />
                              </div>
                            </div>
                          )}

                          {esAuthMode === 'apikey' && (
                            <div>
                              <label className="block text-label text-muted-foreground mb-1">
                                Encoded API Key or <code className="text-foreground">id:api_key</code>
                              </label>
                              <input
                                type="password"
                                placeholder="Base64 encoded key or key_id:secret_key"
                                value={password}
                                onChange={(e) => setPassword(e.target.value)}
                                className="w-full rounded bg-surface-alt border border-border px-3 py-1.5 text-foreground focus:border-primary focus:outline-hidden font-mono"
                              />
                            </div>
                          )}

                          {esAuthMode === 'bearer' && (
                            <div>
                              <label className="block text-label text-muted-foreground mb-1">
                                Bearer / Service Account Token
                              </label>
                              <input
                                type="password"
                                placeholder="AAEAAWVsYXN0aWM..."
                                value={password}
                                onChange={(e) => setPassword(e.target.value)}
                                className="w-full rounded bg-surface-alt border border-border px-3 py-1.5 text-foreground focus:border-primary focus:outline-hidden font-mono"
                              />
                            </div>
                          )}
                        </div>
                      );
                    })()
                  ) : (
                    <>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-label text-muted-foreground mb-1">
                            User {driver === 'redis' && <span className="text-muted-foreground text-2xs lowercase">(optional)</span>}
                          </label>
                          <input
                            type="text"
                            placeholder={driver === 'redis' ? 'default (optional)' : driver === 'postgres' ? 'e.g. postgres' : 'e.g. root'}
                            value={username}
                            onChange={(e) => setUsername(e.target.value)}
                            className="w-full rounded bg-surface-alt border border-border px-3 py-1.5 text-foreground focus:border-primary focus:outline-hidden"
                          />
                        </div>
                        <div>
                          <label className="block text-label text-muted-foreground mb-1">
                            Password{' '}
                            {driver === 'redis' && <span className="text-muted-foreground text-2xs lowercase">(AUTH)</span>}
                          </label>
                          <input
                            type="password"
                            placeholder="••••••••"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            className="w-full rounded bg-surface-alt border border-border px-3 py-1.5 text-foreground focus:border-primary focus:outline-hidden"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-label text-muted-foreground mb-1">
                          {driver === 'redis' ? 'Database Index' : driver === 'oracle' ? 'Service Name' : 'Database Name'}{' '}
                          {(driver === 'mysql' || driver === 'mariadb') && (
                            <span className="text-muted-foreground text-2xs lowercase">(leave empty to show all databases)</span>
                          )}
                          {driver === 'redis' && (
                            <span className="text-muted-foreground text-2xs lowercase">(0-15, default 0)</span>
                          )}
                        </label>
                        <input
                          type="text"
                          placeholder={
                            driver === 'mysql' || driver === 'mariadb'
                              ? 'Optional (leave empty to list all databases)'
                              : driver === 'redis'
                              ? '0'
                              : driver === 'mssql'
                              ? 'master'
                              : driver === 'mongodb'
                              ? 'admin'
                              : driver === 'clickhouse'
                              ? 'default'
                              : driver === 'oracle'
                              ? 'e.g. ORCL or FREEPDB1'
                              : 'e.g. postgres'
                          }
                          value={databaseName}
                          onChange={(e) => setDatabaseName(e.target.value)}
                          className="w-full rounded bg-surface-alt border border-border px-3 py-1.5 text-foreground focus:border-primary focus:outline-hidden font-mono"
                        />
                      </div>

                      {driver === 'postgres' && (
                        <div className="space-y-2 pt-2 border-t border-border">
                          <div className="flex items-center justify-between">
                            <span className="text-label font-medium text-muted-foreground">Cloud / PgBouncer Presets</span>
                            <label className="flex items-center gap-1.5 text-label text-foreground cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={pgExecMode === 'simple_protocol'}
                                onChange={(e) => setPgExecMode(e.target.checked ? 'simple_protocol' : 'cache_statement')}
                                className="size-3.5 rounded border-border-strong bg-elevated text-accent-blue-strong focus:ring-0 cursor-pointer"
                              />
                              <span>Simple Protocol (PgBouncer Transaction Pool)</span>
                            </label>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {[
                              { label: 'Supabase Pooler', port: '6543', ssl: 'require', mode: 'simple_protocol' as const, db: 'postgres' },
                              { label: 'Neon', port: '5432', ssl: 'require', mode: 'cache_statement' as const, db: 'neondb' },
                              { label: 'AWS RDS', port: '5432', ssl: 'require', mode: 'cache_statement' as const, db: 'postgres' },
                              { label: 'Cloud SQL', port: '5432', ssl: 'require', mode: 'cache_statement' as const, db: 'postgres' },
                              { label: 'DigitalOcean', port: '25060', ssl: 'require', mode: 'simple_protocol' as const, db: 'defaultdb' },
                            ].map((p) => (
                              <button
                                key={p.label}
                                type="button"
                                onClick={() => {
                                  setPort(Number(p.port));
                                  setSslMode(p.ssl);
                                  setPgExecMode(p.mode);
                                  if (!databaseName.trim() || databaseName === 'postgres') setDatabaseName(p.db);
                                }}
                                className="px-2 py-1 rounded bg-surface hover:bg-elevated border border-border-strong text-2xs text-accent-cyan-soft font-medium cursor-pointer transition-colors"
                              >
                                {p.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {(driver === 'mysql' || driver === 'mariadb') && (
                        <div className="space-y-2.5 pt-2 border-t border-border">
                          <div className="text-label font-semibold text-foreground">
                            {driver === 'mariadb' ? 'MariaDB' : 'MySQL'} Advanced Options
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="block text-label text-muted-foreground mb-1">Unix Socket Path</label>
                              <input
                                type="text"
                                placeholder="/var/run/mysqld/mysqld.sock"
                                value={mysqlUnixSocket}
                                onChange={(e) => setMysqlUnixSocket(e.target.value)}
                                className="w-full rounded bg-surface-alt border border-border px-3 py-1.5 text-foreground focus:border-primary focus:outline-hidden font-mono text-xs"
                              />
                            </div>
                            <div>
                              <label className="block text-label text-muted-foreground mb-1">Collation</label>
                              <input
                                type="text"
                                placeholder="utf8mb4_general_ci"
                                value={mysqlCollation}
                                onChange={(e) => setMysqlCollation(e.target.value)}
                                className="w-full rounded bg-surface-alt border border-border px-3 py-1.5 text-foreground focus:border-primary focus:outline-hidden font-mono text-xs"
                              />
                            </div>
                          </div>
                          <div className="grid grid-cols-3 gap-2">
                            <div>
                              <label className="block text-label text-muted-foreground mb-1">Session Time Zone</label>
                              <input
                                type="text"
                                placeholder="+07:00 or UTC"
                                value={mysqlTimeZone}
                                onChange={(e) => setMysqlTimeZone(e.target.value)}
                                className="w-full rounded bg-surface-alt border border-border px-3 py-1.5 text-foreground focus:border-primary focus:outline-hidden font-mono text-xs"
                              />
                            </div>
                            <div>
                              <label className="block text-label text-muted-foreground mb-1">Query Timeout (ms)</label>
                              <input
                                type="number"
                                min={0}
                                placeholder="e.g. 30000"
                                value={mysqlMaxExecMs}
                                onChange={(e) => setMysqlMaxExecMs(e.target.value)}
                                className="w-full rounded bg-surface-alt border border-border px-3 py-1.5 text-foreground focus:border-primary focus:outline-hidden font-mono text-xs"
                              />
                            </div>
                            <div>
                              <label className="block text-label text-muted-foreground mb-1">Read / Write Timeout</label>
                              <div className="flex gap-1">
                                <input
                                  type="text"
                                  placeholder="30s"
                                  value={mysqlReadTimeout}
                                  onChange={(e) => setMysqlReadTimeout(e.target.value)}
                                  className="w-1/2 rounded bg-surface-alt border border-border px-2 py-1.5 text-foreground focus:border-primary focus:outline-hidden font-mono text-xs"
                                />
                                <input
                                  type="text"
                                  placeholder="30s"
                                  value={mysqlWriteTimeout}
                                  onChange={(e) => setMysqlWriteTimeout(e.target.value)}
                                  className="w-1/2 rounded bg-surface-alt border border-border px-2 py-1.5 text-foreground focus:border-primary focus:outline-hidden font-mono text-xs"
                                />
                              </div>
                            </div>
                          </div>
                          <div>
                            <label className="block text-label text-muted-foreground mb-1">Init SQL (per connection)</label>
                            <input
                              type="text"
                              placeholder="e.g. SET SESSION sql_mode='STRICT_TRANS_TABLES'"
                              value={mysqlInitSql}
                              onChange={(e) => setMysqlInitSql(e.target.value)}
                              className="w-full rounded bg-surface-alt border border-border px-3 py-1.5 text-foreground focus:border-primary focus:outline-hidden font-mono text-xs"
                            />
                          </div>
                          <div className="flex items-center gap-4 pt-1">
                            <label className="flex items-center gap-2 text-label text-foreground cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={mysqlCompress}
                                onChange={(e) => setMysqlCompress(e.target.checked)}
                                className="rounded border-border-strong bg-surface-alt"
                              />
                              <span>Protocol Compression</span>
                            </label>
                            <label className="flex items-center gap-2 text-label text-foreground cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={mysqlAllowCleartext}
                                onChange={(e) => setMysqlAllowCleartext(e.target.checked)}
                                className="rounded border-border-strong bg-surface-alt"
                              />
                              <span>Allow Cleartext Passwords (TLS only)</span>
                            </label>
                          </div>
                        </div>
                      )}

                      {driver === 'mongodb' && (
                        <div className="space-y-2.5 pt-1 border-t border-border">
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="block text-label text-muted-foreground mb-1">
                                Auth Source <span className="text-muted-foreground text-2xs">(e.g. admin)</span>
                              </label>
                              <input
                                type="text"
                                placeholder="admin"
                                value={mongoAuthSource}
                                onChange={(e) => setMongoAuthSource(e.target.value)}
                                className="w-full rounded bg-surface-alt border border-border px-3 py-1.5 text-foreground focus:border-primary focus:outline-hidden font-mono"
                              />
                            </div>
                            <div>
                              <label className="block text-label text-muted-foreground mb-1">Auth Mechanism</label>
                              <select
                                value={mongoAuthMechanism}
                                onChange={(e) => setMongoAuthMechanism(e.target.value)}
                                className="w-full rounded bg-surface-alt border border-border px-2.5 py-1.5 text-foreground focus:border-primary focus:outline-hidden font-mono"
                              >
                                <option value="">DEFAULT (Auto)</option>
                                <option value="SCRAM-SHA-256">SCRAM-SHA-256</option>
                                <option value="SCRAM-SHA-1">SCRAM-SHA-1</option>
                                <option value="MONGODB-X509">MONGODB-X509</option>
                                <option value="PLAIN">PLAIN (LDAP)</option>
                              </select>
                            </div>
                          </div>
                          <div className="grid grid-cols-2 gap-2 items-center">
                            <div>
                              <label className="block text-label text-muted-foreground mb-1">
                                Replica Set <span className="text-muted-foreground text-2xs">(optional)</span>
                              </label>
                              <input
                                type="text"
                                placeholder="e.g. rs0"
                                value={mongoReplicaSet}
                                onChange={(e) => setMongoReplicaSet(e.target.value)}
                                className="w-full rounded bg-surface-alt border border-border px-3 py-1.5 text-foreground focus:border-primary focus:outline-hidden font-mono"
                              />
                            </div>
                            <div className="pt-4">
                              <label className="flex items-center gap-2 text-label text-foreground cursor-pointer select-none">
                                <input
                                  type="checkbox"
                                  checked={mongoDirectConnection}
                                  onChange={(e) => setMongoDirectConnection(e.target.checked)}
                                  className="size-3.5 rounded border-border-strong bg-elevated text-accent-blue-strong focus:ring-0 cursor-pointer"
                                />
                                <span>Direct Connection</span>
                              </label>
                            </div>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: SSH TUNNEL */}
          {dialogTab === 'ssh' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between p-3 rounded bg-background border border-border">
                <div>
                  <div className="font-medium text-foreground text-xs">Use SSH Tunnel</div>
                  <div className="text-label text-muted-foreground">
                    Route connection traffic securely through an intermediate bastion server
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={sshEnabled}
                  onChange={(e) => setSshEnabled(e.target.checked)}
                  className="size-4 rounded border-border-strong bg-elevated text-accent-blue-strong focus:ring-0 cursor-pointer"
                />
              </div>

              {sshEnabled && (
                <div className="space-y-3 pt-1">
                  <div className="grid grid-cols-3 gap-2">
                    <div className="col-span-2">
                      <label className="block text-label text-muted-foreground mb-1">SSH Host</label>
                      <input
                        type="text"
                        placeholder="bastion.example.com"
                        value={sshHost}
                        onChange={(e) => setSshHost(e.target.value)}
                        className="w-full rounded bg-surface-alt border border-border px-3 py-1.5 text-foreground focus:border-primary focus:outline-hidden font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-label text-muted-foreground mb-1">SSH Port</label>
                      <input
                        type="number"
                        value={sshPort}
                        onChange={(e) => setSshPort(Number(e.target.value))}
                        className="w-full rounded bg-surface-alt border border-border px-3 py-1.5 text-foreground focus:border-primary focus:outline-hidden font-mono"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-label text-muted-foreground mb-1">SSH Username</label>
                      <input
                        type="text"
                        placeholder="e.g. ubuntu"
                        value={sshUser}
                        onChange={(e) => setSshUser(e.target.value)}
                        className="w-full rounded bg-surface-alt border border-border px-3 py-1.5 text-foreground focus:border-primary focus:outline-hidden"
                      />
                    </div>
                    <div>
                      <label className="block text-label text-muted-foreground mb-1">Authentication Method</label>
                      <select
                        value={sshAuthType}
                        onChange={(e) => setSshAuthType(e.target.value as any)}
                        className="w-full rounded bg-surface-alt border border-border px-2.5 py-1.5 text-foreground focus:border-primary focus:outline-hidden"
                      >
                        <option value="key">Private Key (Recommended)</option>
                        <option value="password">Password</option>
                        <option value="agent">SSH Agent (SSH_AUTH_SOCK)</option>
                      </select>
                    </div>
                  </div>

                  {sshAuthType === 'key' ? (
                    <div>
                      <div className="mb-2">
                        <label className="block text-label text-muted-foreground mb-1">Private Key</label>
                        {sshKeyPath && (sshKeyPath.startsWith('enc:') || sshKeyPath.includes('-----BEGIN ')) ? (
                          <div className="flex items-center justify-between gap-2 rounded bg-surface-alt border border-accent-emerald/35 px-3 py-1.5">
                            <div className="flex items-center gap-2 min-w-0">
                              <FileKey className="size-3.5 text-success shrink-0" />
                              <span className="text-label font-medium text-success truncate">
                                Private key is set (stored in SQLite)
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => setSshKeyPath('')}
                              className="px-2.5 py-1 rounded bg-destructive/10 hover:bg-destructive/20 border border-destructive/30 text-label font-medium text-destructive transition-colors cursor-pointer shrink-0"
                            >
                              Delete
                            </button>
                          </div>
                        ) : (
                          <div className="space-y-1">
                            <div className="flex items-center gap-2">
                              <input
                                type="text"
                                placeholder="/home/user/.ssh/id_ed25519"
                                value={sshKeyPath}
                                onChange={(e) => setSshKeyPath(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' && sshKeyPath.trim()) {
                                    e.preventDefault();
                                    void handleImportSshKey(sshKeyPath);
                                  }
                                }}
                                className="flex-1 rounded bg-surface-alt border border-border px-3 py-1.5 text-foreground font-mono text-label focus:border-primary focus:outline-hidden"
                              />
                              <button
                                type="button"
                                disabled={!sshKeyPath.trim()}
                                onClick={() => void handleImportSshKey(sshKeyPath)}
                                className="px-3 py-1.5 rounded bg-success/15 hover:bg-accent-emerald/25 border border-accent-emerald/35 text-success transition-colors cursor-pointer shrink-0 font-medium disabled:opacity-50"
                              >
                                Import
                              </button>
                              <button
                                type="button"
                                onClick={handleBrowseSshKey}
                                className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-elevated hover:bg-hover border border-border-strong text-foreground hover:text-white transition-colors cursor-pointer shrink-0 font-medium"
                              >
                                <FileKey className="size-3.5 text-warning" />
                                <span>Browse...</span>
                              </button>
                            </div>
                            <p className="text-2xs text-muted-foreground">
                              The key content will be read and stored encrypted directly in SQLite when saved.
                            </p>
                          </div>
                        )}
                      </div>
                      <div>
                        <label className="block text-label text-muted-foreground mb-1">Key Passphrase (optional)</label>
                        <input
                          type="password"
                          placeholder="Leave blank if key has no passphrase"
                          value={sshPassword}
                          onChange={(e) => setSshPassword(e.target.value)}
                          className="w-full rounded bg-surface-alt border border-border px-3 py-1.5 text-foreground focus:border-primary focus:outline-hidden"
                        />
                      </div>
                    </div>
                  ) : sshAuthType === 'agent' ? (
                    <div className="p-2.5 rounded bg-surface-alt border border-border text-label text-muted-foreground">
                      Uses keys loaded in your local SSH agent via <code className="text-foreground font-mono">SSH_AUTH_SOCK</code>.
                    </div>
                  ) : (
                    <div>
                      <label className="block text-label text-muted-foreground mb-1">SSH Password</label>
                      <input
                        type="password"
                        placeholder="••••••••"
                        value={sshPassword}
                        onChange={(e) => setSshPassword(e.target.value)}
                        className="w-full rounded bg-surface-alt border border-border px-3 py-1.5 text-foreground focus:border-primary focus:outline-hidden"
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 3: SSL / TLS */}
          {dialogTab === 'ssl' && (
            <div className="space-y-4">
              <div>
                <label className="block text-label text-muted-foreground mb-1 font-semibold uppercase tracking-wider">
                  SSL / TLS Mode
                </label>
                <select
                  value={sslMode}
                  onChange={(e) => setSslMode(e.target.value)}
                  className="w-full rounded bg-surface-alt border border-border px-3 py-2 text-foreground focus:border-primary focus:outline-hidden font-mono"
                >
                  <option value="disable">disable (No encryption)</option>
                  {driver === 'postgres' ? (
                    <>
                      <option value="allow">allow (Try non-SSL, fallback to SSL)</option>
                      <option value="prefer">prefer (Try SSL, fallback to non-SSL)</option>
                      <option value="require">require (Encrypt without CA verification)</option>
                      <option value="verify-ca">verify-ca (Verify server CA)</option>
                      <option value="verify-full">verify-full (Verify server CA & hostname)</option>
                    </>
                  ) : driver === 'qdrant' || driver === 'elasticsearch' || driver === 'mongodb' ? (
                    <>
                      <option value="require">require (Encrypt without CA verification)</option>
                      <option value="verify-ca">verify-ca (Verify server CA)</option>
                      <option value="verify-full">verify-full (Verify server CA & hostname)</option>
                    </>
                  ) : driver === 'oracle' ? (
                    <>
                      <option value="require">require (TCPS without certificate verification)</option>
                      <option value="verify-ca">verify-ca (TCPS with certificate verification)</option>
                      <option value="verify-full">verify-full (TCPS with Wallet / full verification)</option>
                    </>
                  ) : (
                    <>
                      <option value="preferred">preferred (Encrypt if supported by server)</option>
                      <option value="required">required (Require encrypted connection)</option>
                      <option value="verify-ca">verify-ca (Verify CA)</option>
                      <option value="verify-identity">verify-identity (Verify CA & identity)</option>
                    </>
                  )}
                </select>
              </div>

              {sslMode !== 'disable' && (
                <div className="space-y-3 pt-1">
                  {driver === 'oracle' ? (
                    <>
                      <div>
                        <label className="block text-label text-muted-foreground mb-1">
                          Oracle Wallet Directory (Optional)
                        </label>
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            placeholder="/path/to/oracle_wallet_dir (containing cwallet.sso or ewallet.p12)"
                            value={sslCaPath}
                            onChange={(e) => setSslCaPath(e.target.value)}
                            className="flex-1 rounded bg-surface-alt border border-border px-3 py-1.5 text-foreground font-mono text-label focus:border-primary focus:outline-hidden"
                          />
                          <button
                            type="button"
                            onClick={handleBrowseOracleWallet}
                            className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-elevated hover:bg-hover border border-border-strong text-foreground hover:text-white transition-colors cursor-pointer shrink-0 font-medium"
                          >
                            <FolderOpen className="size-3.5 text-warning" />
                            <span>Browse...</span>
                          </button>
                        </div>
                        <p className="mt-1 text-2xs text-muted-foreground">
                          Select the directory containing cwallet.sso or ewallet.p12 (for mTLS / Oracle Autonomous Database).
                        </p>
                      </div>

                      <div>
                        <label className="block text-label text-muted-foreground mb-1">
                          Wallet Password (Optional)
                        </label>
                        <input
                          type="password"
                          placeholder="Leave empty for auto-login wallet (cwallet.sso)"
                          value={oracleWalletPassword}
                          onChange={(e) => setOracleWalletPassword(e.target.value)}
                          className="w-full rounded bg-surface-alt border border-border px-3 py-1.5 text-foreground font-mono text-label focus:border-primary focus:outline-hidden"
                        />
                      </div>
                    </>
                  ) : (
                    <>
                      <div>
                        <label className="block text-label text-muted-foreground mb-1">
                          {driver === 'elasticsearch'
                            ? 'CA Certificate File Path or SHA-256 Fingerprint (Optional)'
                            : 'CA Certificate (Optional)'}
                        </label>
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            placeholder={
                              driver === 'elasticsearch'
                                ? '/path/to/http_ca.crt or 64-char SHA-256 hex fingerprint'
                                : '/path/to/server-ca.pem'
                            }
                            value={sslCaPath}
                            onChange={(e) => setSslCaPath(e.target.value)}
                            className="flex-1 rounded bg-surface-alt border border-border px-3 py-1.5 text-foreground font-mono text-label focus:border-primary focus:outline-hidden"
                          />
                          <button
                            type="button"
                            onClick={() => handleBrowseSslFile(setSslCaPath, 'Select CA Certificate')}
                            className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-elevated hover:bg-hover border border-border-strong text-foreground hover:text-white transition-colors cursor-pointer shrink-0 font-medium"
                          >
                            <Shield className="size-3.5 text-primary" />
                            <span>Browse...</span>
                          </button>
                        </div>
                        {driver === 'mssql' && (
                          <p className="mt-1 text-2xs text-muted-foreground">
                            For SQL Server, only CA Certificate is used for TLS verification.
                          </p>
                        )}
                      </div>

                      {driver !== 'mssql' && (
                        <>
                          <div>
                            <label className="block text-label text-muted-foreground mb-1">Client Certificate (Optional)</label>
                            <div className="flex items-center gap-2">
                              <input
                                type="text"
                                placeholder="/path/to/client-cert.pem"
                                value={sslCertPath}
                                onChange={(e) => setSslCertPath(e.target.value)}
                                className="flex-1 rounded bg-surface-alt border border-border px-3 py-1.5 text-foreground font-mono text-label focus:border-primary focus:outline-hidden"
                              />
                              <button
                                type="button"
                                onClick={() => handleBrowseSslFile(setSslCertPath, 'Select Client Certificate')}
                                className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-elevated hover:bg-hover border border-border-strong text-foreground hover:text-white transition-colors cursor-pointer shrink-0 font-medium"
                              >
                                <Shield className="size-3.5 text-accent-teal" />
                                <span>Browse...</span>
                              </button>
                            </div>
                          </div>

                          <div>
                            <label className="block text-label text-muted-foreground mb-1">Client Key (Optional)</label>
                            <div className="flex items-center gap-2">
                              <input
                                type="text"
                                placeholder="/path/to/client-key.pem"
                                value={sslKeyPath}
                                onChange={(e) => setSslKeyPath(e.target.value)}
                                className="flex-1 rounded bg-surface-alt border border-border px-3 py-1.5 text-foreground font-mono text-label focus:border-primary focus:outline-hidden"
                              />
                              <button
                                type="button"
                                onClick={() => handleBrowseSslFile(setSslKeyPath, 'Select Client Key')}
                                className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-elevated hover:bg-hover border border-border-strong text-foreground hover:text-white transition-colors cursor-pointer shrink-0 font-medium"
                              >
                                <Key className="size-3.5 text-warning" />
                                <span>Browse...</span>
                              </button>
                            </div>
                          </div>

                          {Boolean(sslCertPath.trim()) !== Boolean(sslKeyPath.trim()) && (
                            <p className="text-label text-warning flex items-center gap-1.5">
                              <AlertCircle className="size-3.5 shrink-0" />
                              <span>Both Client Certificate and Client Key must be provided together.</span>
                            </p>
                          )}
                        </>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 4: ADVANCED */}
          {dialogTab === 'advanced' && (
            <div className="space-y-4">
              {/* Read Only Toggle */}
              <div className="flex items-start justify-between p-3 rounded bg-background border border-border gap-3">
                <div>
                  <div className="font-semibold text-foreground text-xs flex items-center gap-1.5">
                    <span>Read-Only Connection</span>
                    {isReadOnly && (
                      <span className="text-2xs bg-warning/20 text-warning border border-warning/40 px-1 py-0.2 rounded font-mono font-bold">
                        ACTIVE
                      </span>
                    )}
                  </div>
                  <div className="text-label text-muted-foreground mt-0.5">
                    Blocks all data modification statements (INSERT, UPDATE, DELETE, TRUNCATE) and DDL changes (DROP, ALTER, CREATE). Ideal for production environments.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={isReadOnly}
                  onChange={(e) => setIsReadOnly(e.target.checked)}
                  className="size-4 rounded border-border-strong bg-elevated text-warning focus:ring-0 cursor-pointer mt-0.5"
                />
              </div>

              {/* Transaction Mode (not applicable to Qdrant / Elasticsearch / MongoDB) */}
              {driver === 'qdrant' || driver === 'elasticsearch' || driver === 'mongodb' ? (
                <div className="p-3 rounded bg-background border border-border space-y-2.5 text-label text-muted-foreground">
                  <div className="font-semibold text-foreground text-xs mb-0.5">Execution Mode</div>
                  {driver === 'elasticsearch' ? (
                    <p>Elasticsearch executes REST, Bulk, and search operations immediately (Auto-Commit). Multi-statement SQL transactions are not used by Elasticsearch.</p>
                  ) : driver === 'mongodb' ? (
                    <>
                      <p>MongoDB operations execute immediately (Auto-Commit). Choose default Read Preference for queries:</p>
                      <div>
                        <label className="block text-label text-muted-foreground mb-1">Read Preference</label>
                        <select
                          value={mongoReadPreference}
                          onChange={(e) => setMongoReadPreference(e.target.value)}
                          className="w-full rounded bg-surface-alt border border-border px-2.5 py-1.5 text-foreground focus:border-primary focus:outline-hidden font-mono"
                        >
                          <option value="primaryPreferred">primaryPreferred (Recommended)</option>
                          <option value="primary">primary</option>
                          <option value="secondaryPreferred">secondaryPreferred</option>
                          <option value="secondary">secondary</option>
                          <option value="nearest">nearest</option>
                        </select>
                      </div>
                    </>
                  ) : (
                    <p>Qdrant executes REST and vector operations immediately (Auto-Commit). Multi-statement transactions are not used by Qdrant.</p>
                  )}
                </div>
              ) : (
                <div className="p-3 rounded bg-background border border-border space-y-2">
                  <div>
                    <div className="font-semibold text-foreground text-xs">Transaction Mode</div>
                    <div className="text-label text-muted-foreground mt-0.5">
                      Choose whether statements are committed automatically or staged inside explicit transactions.
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setTxMode('auto')}
                      className={`flex items-center justify-center gap-2 rounded border py-2 px-3 font-medium cursor-pointer transition-colors ${
                        txMode === 'auto'
                          ? 'border-primary bg-primary/20 text-accent-blue-soft'
                          : 'border-border bg-surface text-muted-foreground hover:border-border-strong'
                      }`}
                    >
                      <span>Auto-Commit (Default)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setTxMode('manual')}
                      className={`flex items-center justify-center gap-2 rounded border py-2 px-3 font-medium cursor-pointer transition-colors ${
                        txMode === 'manual'
                          ? 'border-accent-amber bg-accent-amber/20 text-warning'
                          : 'border-border bg-surface text-muted-foreground hover:border-border-strong'
                      }`}
                    >
                      <span>Manual Commit / Rollback</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Test Status Banner */}
          {testResult && (
            <div
              className={`flex items-start justify-between gap-2 p-2.5 rounded border text-label ${
                testResult.success
                  ? 'bg-accent-emerald-deep/30 border-success/40 text-success'
                  : 'bg-destructive/15 border-destructive/40 text-destructive'
              }`}
            >
              <div className="flex items-start gap-2 min-w-0 flex-1">
                {testResult.success ? (
                  <CheckCircle className="size-4 shrink-0 text-success mt-0.5" />
                ) : (
                  <AlertCircle className="size-4 shrink-0 text-destructive mt-0.5" />
                )}
                <span className="whitespace-pre-wrap break-words select-text leading-relaxed min-w-0 flex-1">
                  {testResult.message}
                </span>
              </div>
              {!testResult.success && testResult.message.includes('has CHANGED') && sshEnabled && (
                <button
                  type="button"
                  onClick={async () => {
                    const confirmed = await confirmDialog({
                      title: 'SSH Host Key Changed',
                      message: `Reset stored SSH host key for ${sshHost}:${sshPort || 22}? Only do this if you trust the new server key.`,
                      confirmLabel: 'Reset & Trust',
                      isDanger: true,
                    });
                    if (!confirmed) return;
                    try {
                      await (ConnectionService as any).ResetSSHHostKey(sshHost, sshPort || 22);
                      setTestResult(null);
                      handleTest();
                    } catch (err: any) {
                      alertError(err?.message || 'Failed to reset SSH host key');
                    }
                  }}
                  className="shrink-0 px-2 py-1 rounded bg-destructive/20 hover:bg-accent-rose/30 border border-destructive/40 text-destructive font-medium cursor-pointer"
                >
                  Reset & Trust Key
                </button>
              )}
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="flex h-12 items-center justify-between border-t border-border px-4 bg-background shrink-0">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleTest}
              disabled={isBusy}
              className="rounded border border-border hover:bg-elevated px-3 py-1.5 text-foreground font-medium transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isTesting ? 'Testing...' : 'Test Connection'}
            </button>
            {editingConnectionId && (
              <button
                type="button"
                onClick={handleDelete}
                disabled={isBusy}
                className="flex items-center gap-1 text-destructive hover:text-destructive hover:bg-destructive/15 rounded px-2.5 py-1.5 text-xs transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                title="Delete Connection"
              >
                <Trash2 className="size-3.5" />
                <span>{isDeleting ? 'Deleting...' : 'Delete'}</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setConnectionDialogOpen(false)}
              className="rounded px-3 py-1.5 text-muted-foreground hover:text-white transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={isBusy}
              className="rounded bg-primary hover:bg-primary-hover px-4 py-1.5 text-white font-medium transition-colors cursor-pointer shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isSaving ? 'Saving...' : editingConnectionId ? 'Save Changes' : 'Save & Connect'}
            </button>
          </div>
        </div>
      </Dialog>

      <DriverPickerModal
        isOpen={isDriverModalOpen}
        onClose={() => setIsDriverModalOpen(false)}
        selectedDriver={driver}
        onSelectDriver={(d) => handleDriverChange(d)}
      />
    </>
  );
};
