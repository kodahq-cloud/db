import React, { useState, useEffect, useCallback } from 'react';
import {
  X,
  Database,
  KeyRound,
  BarChart2,
  ShieldCheck,
  Eye,
  Plus,
  Trash2,
  EyeOff,
  Loader2,
  RefreshCw,
  Search,
  ChevronDown,
  ChevronRight,
  Clock,
  Sparkles,
} from 'lucide-react';
import { QueryService, SchemaService } from '../../../bindings/github.com/kodahq-cloud/db/internal/services';
import { alertError, alertSuccess, confirmDialog } from '../../stores/useAlertStore';

interface MongoCollectionModalProps {
  isOpen: boolean;
  onClose: () => void;
  connectionId: string;
  database: string;
  collectionName: string;
  onSuccess?: () => void;
}

type TabKey = 'overview' | 'indexes' | 'searchIndexes' | 'schema' | 'validation' | 'ddl';

type IndexKeyType = '1' | '-1' | 'hashed' | '2dsphere' | '2d' | 'text';

interface IndexKeyField {
  field: string;
  type: IndexKeyType;
}

interface SchemaFieldStat {
  field: string;
  presencePct: number;
  types: Record<string, number>;
}

export const MongoCollectionModal: React.FC<MongoCollectionModalProps> = ({
  isOpen,
  onClose,
  connectionId,
  database,
  collectionName,
  onSuccess,
}) => {
  const [activeTab, setActiveTab] = useState<TabKey>('overview');
  const [loading, setLoading] = useState(false);

  // Overview & Collection Properties (MG-26)
  const [statsDoc, setStatsDoc] = useState<Record<string, any> | null>(null);
  const [collType, setCollType] = useState<string>('collection');
  const [collOptions, setCollOptions] = useState<Record<string, any> | null>(null);
  const [modExpireAfterSec, setModExpireAfterSec] = useState<string>('');
  const [modTsGranularity, setModTsGranularity] = useState<'seconds' | 'minutes' | 'hours'>('seconds');
  const [ddlText, setDdlText] = useState('');

  // Indexes (MG-25)
  const [indexes, setIndexes] = useState<any[]>([]);
  const [idxKeyFields, setIdxKeyFields] = useState<IndexKeyField[]>([{ field: 'fieldName', type: '1' }]);
  const [newIdxKeys, setNewIdxKeys] = useState('{ "fieldName": 1 }');
  const [newIdxName, setNewIdxName] = useState('');
  const [newIdxUnique, setNewIdxUnique] = useState(false);
  const [newIdxSparse, setNewIdxSparse] = useState(false);
  const [newIdxTTL, setNewIdxTTL] = useState('');
  const [showAdvancedIdx, setShowAdvancedIdx] = useState(false);
  const [newIdxHidden, setNewIdxHidden] = useState(false);
  const [newIdxPartialFilter, setNewIdxPartialFilter] = useState('');
  const [newIdxWildcardProj, setNewIdxWildcardProj] = useState('');
  const [newIdxCollationLocale, setNewIdxCollationLocale] = useState('');
  const [newIdxCollationStrength, setNewIdxCollationStrength] = useState<'' | '1' | '2' | '3'>('');

  // Search & Vector Search Indexes (MG-24)
  const [searchIndexes, setSearchIndexes] = useState<any[]>([]);
  const [searchIndexError, setSearchIndexError] = useState<string | null>(null);
  const [searchIdxName, setSearchIdxName] = useState('vector_index');
  const [searchIdxType, setSearchIdxType] = useState<'vectorSearch' | 'search'>('vectorSearch');
  const [vecPath, setVecPath] = useState('embedding');
  const [vecDims, setVecDims] = useState('1536');
  const [vecSimilarity, setVecSimilarity] = useState<'cosine' | 'euclidean' | 'dotProduct'>('cosine');
  const [vecFilterFields, setVecFilterFields] = useState('');
  const [searchDefJson, setSearchDefJson] = useState('{\n  "mappings": {\n    "dynamic": true\n  }\n}');
  const [editingSearchIdx, setEditingSearchIdx] = useState<string | null>(null);

  // Schema Analyzer
  const [sampleSize, setSampleSize] = useState(100);
  const [schemaStats, setSchemaStats] = useState<SchemaFieldStat[]>([]);

  // Validation
  const [validatorText, setValidatorText] = useState('{\n  "$jsonSchema": {\n    "bsonType": "object"\n  }\n}');
  const [validationLevel, setValidationLevel] = useState<'strict' | 'moderate' | 'off'>('strict');
  const [validationAction, setValidationAction] = useState<'error' | 'warn'>('error');

  const execMql = useCallback(
    async (sql: string) => {
      return QueryService.ExecuteQuery({
        executionId: 'mongo-coll-mgr-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
        connectionId,
        database,
        schema: database,
        sql,
        limit: 500,
        offset: 0,
        skipHistory: true,
      } as any);
    },
    [connectionId, database]
  );

  const loadAll = useCallback(async () => {
    if (!isOpen || !connectionId || !collectionName) return;
    setLoading(true);
    try {
      const collRef = `db.getCollection(${JSON.stringify(collectionName)})`;
      let searchErrMsg: string | null = null;
      const [statsRes, idxRes, structRes, collInfoRes, searchIdxRes] = await Promise.all([
        execMql(`${collRef}.stats();`).catch(() => null),
        execMql(`${collRef}.getIndexes();`).catch(() => null),
        SchemaService.GetTableStructure(connectionId, database, database, collectionName).catch(() => null),
        execMql(`db.runCommand(${JSON.stringify({ listCollections: 1, filter: { name: collectionName } })});`).catch(() => null),
        execMql(`${collRef}.getSearchIndexes();`).catch((err: any) => {
          searchErrMsg = err?.message || String(err);
          return null;
        }),
      ]);

      setSearchIndexError(searchErrMsg);
      if (searchIdxRes?.rows && searchIdxRes.columns) {
        const sCols = searchIdxRes.columns;
        const sList = searchIdxRes.rows.map((r: any[] | null) => {
          const item: Record<string, any> = {};
          const rowArr = r || [];
          sCols.forEach((c: any, i: number) => {
            item[c.name] = rowArr[i];
          });
          return item;
        });
        setSearchIndexes(sList);
      } else {
        setSearchIndexes([]);
      }

      if (statsRes?.rows?.length && statsRes.columns?.length) {
        const firstRow = statsRes.rows[0] || [];
        const obj: Record<string, any> = {};
        statsRes.columns.forEach((c: any, i: number) => {
          obj[c.name] = firstRow[i];
        });
        setStatsDoc(obj);
      }

      if (idxRes?.rows && idxRes.columns) {
        const idxCols = idxRes.columns;
        const list = idxRes.rows.map((r: any[] | null) => {
          const item: Record<string, any> = {};
          const rowArr = r || [];
          idxCols.forEach((c: any, i: number) => {
            item[c.name] = rowArr[i];
          });
          return item;
        });
        setIndexes(list);
      }

      if (structRes?.ddl) {
        setDdlText(structRes.ddl);
      }

      if (collInfoRes?.rows?.length && collInfoRes.columns?.length) {
        const firstRow = collInfoRes.rows[0] || [];
        const infoObj: Record<string, any> = {};
        collInfoRes.columns.forEach((c: any, i: number) => {
          infoObj[c.name] = firstRow[i];
        });

        let opts: Record<string, any> = {};
        if (typeof infoObj.options === 'string') {
          try {
            opts = JSON.parse(infoObj.options);
          } catch {
            opts = {};
          }
        } else if (infoObj.options && typeof infoObj.options === 'object') {
          opts = infoObj.options;
        }

        setCollType(typeof infoObj.type === 'string' ? infoObj.type : 'collection');
        setCollOptions(opts);
        setModExpireAfterSec(
          opts.expireAfterSeconds !== undefined && opts.expireAfterSeconds !== null
            ? String(opts.expireAfterSeconds)
            : ''
        );
        if (
          opts.timeseries?.granularity === 'seconds' ||
          opts.timeseries?.granularity === 'minutes' ||
          opts.timeseries?.granularity === 'hours'
        ) {
          setModTsGranularity(opts.timeseries.granularity);
        }

        const existingValidator = opts.validator ?? infoObj.validator;
        if (existingValidator && typeof existingValidator === 'object' && Object.keys(existingValidator).length > 0) {
          setValidatorText(JSON.stringify(existingValidator, null, 2));
        } else if (typeof existingValidator === 'string' && existingValidator.trim()) {
          setValidatorText(existingValidator);
        } else {
          setValidatorText('{\n  "$jsonSchema": {\n    "bsonType": "object"\n  }\n}');
        }

        const existingLevel = opts.validationLevel ?? infoObj.validationLevel;
        if (existingLevel === 'strict' || existingLevel === 'moderate' || existingLevel === 'off') {
          setValidationLevel(existingLevel);
        } else {
          setValidationLevel('strict');
        }

        const existingAction = opts.validationAction ?? infoObj.validationAction;
        if (existingAction === 'error' || existingAction === 'warn') {
          setValidationAction(existingAction);
        } else {
          setValidationAction('error');
        }
      }
    } finally {
      setLoading(false);
    }
  }, [isOpen, connectionId, database, collectionName, execMql]);

  useEffect(() => {
    if (isOpen) {
      loadAll();
    }
  }, [isOpen, loadAll]);

  const runSchemaAnalyzer = async () => {
    setLoading(true);
    try {
      const collRef = `db.getCollection(${JSON.stringify(collectionName)})`;
      const res = await execMql(`${collRef}.aggregate([{ "$sample": { "size": ${sampleSize} } }]);`);
      const rows = res?.rows || [];
      const cols = res?.columns || [];
      const total = Math.max(1, rows.length);

      const stats: SchemaFieldStat[] = cols.map((c: any, cIdx: number) => {
        let nonNullCount = 0;
        const types: Record<string, number> = {};
        rows.forEach((r: any[] | null) => {
          const v = r?.[cIdx];
          if (v === null || v === undefined) {
            types.null = (types.null || 0) + 1;
            return;
          }
          nonNullCount++;
          const t =
            typeof v === 'number'
              ? 'number'
              : typeof v === 'boolean'
              ? 'boolean'
              : typeof v === 'string' && v.trim().startsWith('[')
              ? 'array'
              : typeof v === 'string' && v.trim().startsWith('{')
              ? 'object'
              : c.dataType || 'string';
          types[t] = (types[t] || 0) + 1;
        });
        return {
          field: c.name,
          presencePct: Math.round((nonNullCount / total) * 100),
          types,
        };
      });
      setSchemaStats(stats);
    } catch (err: any) {
      alertError(err?.message || String(err), 'Schema Analysis Failed');
    } finally {
      setLoading(false);
    }
  };

  const generateJsonSchemaFromSample = () => {
    const props: Record<string, any> = {};
    const required: string[] = [];
    schemaStats.forEach((s) => {
      if (s.presencePct === 100) required.push(s.field);
      const nonNullTypes = Object.keys(s.types).filter((t) => t !== 'null');
      const primary = nonNullTypes[0] || 'string';
      const bsonMap: Record<string, string> = {
        objectId: 'objectId',
        number: 'number',
        int: 'int',
        long: 'long',
        double: 'double',
        decimal: 'decimal',
        boolean: 'bool',
        bool: 'bool',
        array: 'array',
        object: 'object',
        date: 'date',
      };
      props[s.field] = { bsonType: bsonMap[primary] || 'string' };
    });
    const schema = {
      $jsonSchema: {
        bsonType: 'object',
        required,
        properties: props,
      },
    };
    setValidatorText(JSON.stringify(schema, null, 2));
    setActiveTab('validation');
  };

  const syncKeysFromBuilder = (fields: IndexKeyField[]) => {
    setIdxKeyFields(fields);
    const obj: Record<string, any> = {};
    fields.forEach((f) => {
      const k = f.field.trim();
      if (!k) return;
      obj[k] = f.type === '1' ? 1 : f.type === '-1' ? -1 : f.type;
    });
    setNewIdxKeys(JSON.stringify(obj));
  };

  const handleCreateIndex = async () => {
    try {
      const collRef = `db.getCollection(${JSON.stringify(collectionName)})`;
      const opts: Record<string, any> = {};
      if (newIdxName.trim()) opts.name = newIdxName.trim();
      if (newIdxUnique) opts.unique = true;
      if (newIdxSparse) opts.sparse = true;
      if (newIdxHidden) opts.hidden = true;
      if (newIdxTTL.trim()) opts.expireAfterSeconds = Number(newIdxTTL.trim());
      if (newIdxPartialFilter.trim()) {
        opts.partialFilterExpression = JSON.parse(newIdxPartialFilter.trim());
      }
      if (newIdxWildcardProj.trim()) {
        opts.wildcardProjection = JSON.parse(newIdxWildcardProj.trim());
      }
      if (newIdxCollationLocale.trim()) {
        opts.collation = {
          locale: newIdxCollationLocale.trim(),
          ...(newIdxCollationStrength ? { strength: Number(newIdxCollationStrength) } : {}),
        };
      }
      const mql =
        Object.keys(opts).length > 0
          ? `${collRef}.createIndex(${newIdxKeys.trim()}, ${JSON.stringify(opts)});`
          : `${collRef}.createIndex(${newIdxKeys.trim()});`;
      await execMql(mql);
      alertSuccess('Index created successfully.', 'Index Created');
      await loadAll();
      onSuccess?.();
    } catch (err: any) {
      alertError(err?.message || String(err), 'Create Index Failed');
    }
  };

  const buildSearchIndexDefinition = (): Record<string, any> => {
    if (searchIdxType === 'vectorSearch') {
      const fields: any[] = [
        {
          type: 'vector',
          path: vecPath.trim() || 'embedding',
          numDimensions: Math.max(1, Number(vecDims) || 1536),
          similarity: vecSimilarity,
        },
      ];
      vecFilterFields
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .forEach((fp) => {
          fields.push({ type: 'filter', path: fp });
        });
      return { fields };
    }
    return JSON.parse(searchDefJson);
  };

  const handleSaveSearchIndex = async () => {
    const cleanName = searchIdxName.trim();
    if (!cleanName) {
      alertError('Search index name is required.', 'Validation Error');
      return;
    }
    try {
      const def = buildSearchIndexDefinition();
      const collRef = `db.getCollection(${JSON.stringify(collectionName)})`;
      if (editingSearchIdx) {
        await execMql(`${collRef}.updateSearchIndex(${JSON.stringify(editingSearchIdx)}, ${JSON.stringify(def)});`);
        alertSuccess(`Search index "${editingSearchIdx}" update submitted.`, 'Search Index Updated');
        setEditingSearchIdx(null);
      } else {
        await execMql(
          `${collRef}.createSearchIndex(${JSON.stringify(cleanName)}, ${JSON.stringify(searchIdxType)}, ${JSON.stringify(def)});`
        );
        alertSuccess(`Search index "${cleanName}" creation submitted.`, 'Search Index Created');
      }
      await loadAll();
      onSuccess?.();
    } catch (err: any) {
      alertError(err?.message || String(err), 'Search Index Operation Failed');
    }
  };

  const handleEditSearchIndex = (idx: any) => {
    const idxName = String(idx.name || '');
    const idxType = idx.type === 'vectorSearch' ? 'vectorSearch' : 'search';
    setEditingSearchIdx(idxName);
    setSearchIdxName(idxName);
    setSearchIdxType(idxType);
    const def = idx.latestDefinition || idx.definition || {};
    if (idxType === 'vectorSearch' && Array.isArray(def.fields)) {
      const vecField = def.fields.find((f: any) => f.type === 'vector');
      if (vecField) {
        setVecPath(vecField.path || 'embedding');
        setVecDims(String(vecField.numDimensions || 1536));
        if (vecField.similarity === 'cosine' || vecField.similarity === 'euclidean' || vecField.similarity === 'dotProduct') {
          setVecSimilarity(vecField.similarity);
        }
      }
      const filters = def.fields
        .filter((f: any) => f.type === 'filter' && f.path)
        .map((f: any) => f.path)
        .join(', ');
      setVecFilterFields(filters);
    } else {
      setSearchDefJson(JSON.stringify(def, null, 2));
    }
  };

  const handleDropSearchIndex = async (idxName: string) => {
    const ok = await confirmDialog({
      title: 'Drop Search Index',
      message: `Drop search index "${idxName}" from "${collectionName}"?`,
      confirmLabel: 'Drop Search Index',
      isDanger: true,
    });
    if (!ok) return;
    try {
      await execMql(`db.getCollection(${JSON.stringify(collectionName)}).dropSearchIndex(${JSON.stringify(idxName)});`);
      alertSuccess(`Search index "${idxName}" dropped.`, 'Search Index Dropped');
      await loadAll();
      onSuccess?.();
    } catch (err: any) {
      alertError(err?.message || String(err), 'Drop Search Index Failed');
    }
  };

  const handleApplyCollMod = async () => {
    try {
      const cmd: Record<string, any> = { collMod: collectionName };
      const expTrim = modExpireAfterSec.trim();
      if (expTrim.toLowerCase() === 'off' || expTrim === '') {
        if (collOptions?.expireAfterSeconds !== undefined) {
          cmd.expireAfterSeconds = 'off';
        }
      } else {
        const num = Number(expTrim);
        if (Number.isNaN(num) || num < 0) {
          alertError('expireAfterSeconds must be a non-negative number or "off".', 'Validation Error');
          return;
        }
        cmd.expireAfterSeconds = num;
      }
      if (collOptions?.timeseries) {
        cmd.timeseries = { granularity: modTsGranularity };
      }
      await execMql(`db.runCommand(${JSON.stringify(cmd)});`);
      alertSuccess('Collection settings updated via collMod.', 'Collection Updated');
      await loadAll();
      onSuccess?.();
    } catch (err: any) {
      alertError(err?.message || String(err), 'collMod Failed');
    }
  };

  const handleDropIndex = async (idxName: string) => {
    const ok = await confirmDialog({
      title: 'Drop Index',
      message: `Drop index "${idxName}" from "${collectionName}"?`,
      confirmLabel: 'Drop Index',
      isDanger: true,
    });
    if (!ok) return;
    try {
      await execMql(`db.getCollection(${JSON.stringify(collectionName)}).dropIndex(${JSON.stringify(idxName)});`);
      alertSuccess(`Index "${idxName}" dropped.`, 'Index Dropped');
      await loadAll();
      onSuccess?.();
    } catch (err: any) {
      alertError(err?.message || String(err), 'Drop Index Failed');
    }
  };

  const handleToggleHideIndex = async (idxName: string, currentlyHidden: boolean) => {
    try {
      const fn = currentlyHidden ? 'unhideIndex' : 'hideIndex';
      await execMql(`db.getCollection(${JSON.stringify(collectionName)}).${fn}(${JSON.stringify(idxName)});`);
      await loadAll();
    } catch (err: any) {
      alertError(err?.message || String(err), 'Toggle Index Visibility Failed');
    }
  };

  const handleApplyValidation = async () => {
    try {
      const parsed = JSON.parse(validatorText);
      const cmd = {
        collMod: collectionName,
        validator: parsed,
        validationLevel,
        validationAction,
      };
      await execMql(`db.runCommand(${JSON.stringify(cmd)});`);
      alertSuccess('Validation rules updated via collMod.', 'Validation Updated');
      await loadAll();
      onSuccess?.();
    } catch (err: any) {
      alertError(err?.message || String(err), 'Failed to Update Validation');
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4">
      <div className="w-full max-w-4xl rounded-xl border border-[var(--koda-border)] bg-[#14161d] shadow-2xl flex flex-col max-h-[90vh]">
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#222530]">
          <div className="flex items-center gap-2">
            <Database className="w-4 h-4 text-emerald-400" />
            <h3 className="text-sm font-semibold text-[var(--koda-text)]">
              Collection Manager — {database}.{collectionName}
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={loadAll}
              className="p-1.5 rounded hover:bg-[#232633] text-[var(--koda-text-muted)] hover:text-white cursor-pointer"
              title="Refresh"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button type="button" onClick={onClose} className="p-1 rounded hover:bg-[#232633] text-[var(--koda-text-muted)] hover:text-white cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex border-b border-[#222530] bg-[#101218] px-3 gap-1 text-xs overflow-x-auto">
          {[
            { id: 'overview', label: 'Overview & Stats', icon: Database },
            { id: 'indexes', label: `Indexes (${indexes.length})`, icon: KeyRound },
            { id: 'searchIndexes', label: `Search & Vector (${searchIndexes.length})`, icon: Sparkles },
            { id: 'schema', label: 'Schema Analyzer', icon: BarChart2 },
            { id: 'validation', label: 'Validation Rules', icon: ShieldCheck },
            { id: 'ddl', label: 'MQL Script', icon: Eye },
          ].map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id as TabKey)}
                className={`inline-flex items-center gap-1.5 px-3 py-2.5 border-b-2 transition-colors cursor-pointer ${
                  activeTab === t.id
                    ? 'border-emerald-400 text-emerald-300 font-medium'
                    : 'border-transparent text-[var(--koda-text-muted)] hover:text-[var(--koda-text)]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>

        <div className="p-4 flex-1 overflow-y-auto text-xs space-y-4">
          {activeTab === 'overview' && (
            <div className="space-y-4">
              {/* Collection Kind Badges */}
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2 py-0.5 rounded bg-zinc-800 text-[var(--koda-text)] font-mono text-[10px] uppercase">
                  {collType}
                </span>
                {collOptions?.timeseries && (
                  <span className="px-2 py-0.5 rounded bg-cyan-500/15 border border-cyan-500/30 text-cyan-300 font-mono text-[10px]">
                    TIME-SERIES
                  </span>
                )}
                {collOptions?.clusteredIndex && (
                  <span className="px-2 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/30 text-indigo-300 font-mono text-[10px]">
                    CLUSTERED
                  </span>
                )}
                {(collOptions?.capped || statsDoc?.capped) && (
                  <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-amber-300 font-mono text-[10px]">
                    CAPPED
                  </span>
                )}
                {collOptions?.expireAfterSeconds !== undefined && (
                  <span className="px-2 py-0.5 rounded bg-purple-500/15 border border-purple-500/30 text-purple-300 font-mono text-[10px]">
                    TTL: {collOptions.expireAfterSeconds}s
                  </span>
                )}
              </div>

              {statsDoc ? (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {[
                    { label: 'Documents (count)', val: statsDoc.count ?? '—' },
                    { label: 'Storage Size', val: statsDoc.storageSize ? `${Math.round(Number(statsDoc.storageSize) / 1024)} KB` : '—' },
                    { label: 'Data Size', val: statsDoc.size ? `${Math.round(Number(statsDoc.size) / 1024)} KB` : '—' },
                    { label: 'Total Index Size', val: statsDoc.totalIndexSize ? `${Math.round(Number(statsDoc.totalIndexSize) / 1024)} KB` : '—' },
                    { label: 'Avg Obj Size', val: statsDoc.avgObjSize ? `${statsDoc.avgObjSize} B` : '—' },
                    { label: 'Indexes Count', val: statsDoc.nindexes ?? indexes.length },
                    { label: 'Capped', val: String(statsDoc.capped ?? false) },
                    { label: 'Namespace', val: statsDoc.ns || `${database}.${collectionName}` },
                  ].map((kpi) => (
                    <div key={kpi.label} className="rounded-lg border border-[#242733] bg-[#0e1015] p-3">
                      <div className="text-[10px] uppercase tracking-wider text-zinc-500">{kpi.label}</div>
                      <div className="text-sm font-mono font-semibold text-[var(--koda-text)] mt-1 truncate">{String(kpi.val)}</div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-zinc-500 py-6 text-center">
                  {loading ? 'Loading collection stats...' : 'Collection stats unavailable (or view).'}
                </div>
              )}

              {/* Time-Series / Clustered / Capped Properties & collMod (MG-26) */}
              {(collOptions?.timeseries || collOptions?.clusteredIndex || collOptions?.capped) && (
                <div className="rounded-lg border border-[#242733] bg-[#101218] p-3 space-y-3">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[var(--koda-text)]">
                    <Clock className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Collection Configuration &amp; collMod</span>
                  </div>

                  {collOptions?.timeseries && (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 font-mono text-[11px]">
                      <div className="rounded bg-[#0b0c10] p-2 border border-[#222530]">
                        <span className="text-zinc-500 block text-[10px]">timeField</span>
                        <span className="text-cyan-300">{collOptions.timeseries.timeField}</span>
                      </div>
                      <div className="rounded bg-[#0b0c10] p-2 border border-[#222530]">
                        <span className="text-zinc-500 block text-[10px]">metaField</span>
                        <span className="text-[var(--koda-text)]">{collOptions.timeseries.metaField || '—'}</span>
                      </div>
                      <div className="rounded bg-[#0b0c10] p-2 border border-[#222530]">
                        <span className="text-zinc-500 block text-[10px]">granularity</span>
                        <span className="text-[var(--koda-text)]">{collOptions.timeseries.granularity || 'seconds'}</span>
                      </div>
                      {collOptions.timeseries.bucketMaxSpanSeconds !== undefined && (
                        <div className="rounded bg-[#0b0c10] p-2 border border-[#222530]">
                          <span className="text-zinc-500 block text-[10px]">bucketMaxSpanSeconds</span>
                          <span className="text-[var(--koda-text)]">{collOptions.timeseries.bucketMaxSpanSeconds}s</span>
                        </div>
                      )}
                      {collOptions.timeseries.bucketRoundingSeconds !== undefined && (
                        <div className="rounded bg-[#0b0c10] p-2 border border-[#222530]">
                          <span className="text-zinc-500 block text-[10px]">bucketRoundingSeconds</span>
                          <span className="text-[var(--koda-text)]">{collOptions.timeseries.bucketRoundingSeconds}s</span>
                        </div>
                      )}
                    </div>
                  )}

                  {collOptions?.clusteredIndex && (
                    <div className="grid grid-cols-3 gap-2 font-mono text-[11px]">
                      <div className="rounded bg-[#0b0c10] p-2 border border-[#222530]">
                        <span className="text-zinc-500 block text-[10px]">Clustered Index Name</span>
                        <span className="text-indigo-300">{collOptions.clusteredIndex.name || '_id_'}</span>
                      </div>
                      <div className="rounded bg-[#0b0c10] p-2 border border-[#222530]">
                        <span className="text-zinc-500 block text-[10px]">Key</span>
                        <span className="text-[var(--koda-text)]">{JSON.stringify(collOptions.clusteredIndex.key)}</span>
                      </div>
                      <div className="rounded bg-[#0b0c10] p-2 border border-[#222530]">
                        <span className="text-zinc-500 block text-[10px]">Unique</span>
                        <span className="text-[var(--koda-text)]">{String(collOptions.clusteredIndex.unique ?? true)}</span>
                      </div>
                    </div>
                  )}

                  {collOptions?.capped && (
                    <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
                      <div className="rounded bg-[#0b0c10] p-2 border border-[#222530]">
                        <span className="text-zinc-500 block text-[10px]">Capped Max Size</span>
                        <span className="text-amber-300">{collOptions.size ? `${(Number(collOptions.size) / (1024 * 1024)).toFixed(2)} MB` : '—'}</span>
                      </div>
                      <div className="rounded bg-[#0b0c10] p-2 border border-[#222530]">
                        <span className="text-zinc-500 block text-[10px]">Capped Max Docs</span>
                        <span className="text-[var(--koda-text)]">{collOptions.max ?? 'Unlimited'}</span>
                      </div>
                    </div>
                  )}

                  {(collOptions?.timeseries || collOptions?.clusteredIndex) && (
                    <div className="flex flex-wrap items-end gap-3 pt-2 border-t border-[#222530]">
                      <div>
                        <label className="block text-[11px] text-[var(--koda-text-muted)] mb-1">
                          TTL expireAfterSeconds (or &quot;off&quot;)
                        </label>
                        <input
                          type="text"
                          value={modExpireAfterSec}
                          onChange={(e) => setModExpireAfterSec(e.target.value)}
                          placeholder="e.g. 86400 or off"
                          className="w-44 rounded border border-[#2a2d3a] bg-[#0b0c10] px-2.5 py-1.5 font-mono text-[var(--koda-text)] outline-none"
                        />
                      </div>
                      {collOptions?.timeseries && (
                        <div>
                          <label className="block text-[11px] text-[var(--koda-text-muted)] mb-1">Time-Series Granularity</label>
                          <select
                            value={modTsGranularity}
                            onChange={(e) => setModTsGranularity(e.target.value as any)}
                            className="rounded border border-[#2a2d3a] bg-[#0b0c10] px-2.5 py-1.5 text-[var(--koda-text)] outline-none"
                          >
                            <option value="seconds">seconds</option>
                            <option value="minutes">minutes</option>
                            <option value="hours">hours</option>
                          </select>
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={handleApplyCollMod}
                        className="px-3 py-1.5 rounded bg-cyan-600 hover:bg-cyan-500 text-white font-medium cursor-pointer"
                      >
                        Apply collMod
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {activeTab === 'indexes' && (
            <div className="space-y-4">
              <div className="rounded-lg border border-[#242733] bg-[#101218] p-3 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-semibold text-[var(--koda-text)]">Create New Index</div>
                  <button
                    type="button"
                    onClick={() => {
                      syncKeysFromBuilder([{ field: '$**', type: '1' }]);
                      setShowAdvancedIdx(true);
                    }}
                    className="px-2 py-0.5 rounded border border-[#2f3342] bg-[#181b24] hover:bg-[#222633] text-[10px] font-mono text-emerald-300 cursor-pointer"
                  >
                    + Wildcard ($**)
                  </button>
                </div>

                {/* Key Field Builder (MG-25) */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] text-[var(--koda-text-muted)]">
                    <span>Index Key Fields</span>
                    <button
                      type="button"
                      onClick={() => syncKeysFromBuilder([...idxKeyFields, { field: '', type: '1' }])}
                      className="text-emerald-400 hover:text-emerald-300 cursor-pointer"
                    >
                      + Add Field
                    </button>
                  </div>
                  {idxKeyFields.map((kf, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <input
                        type="text"
                        value={kf.field}
                        onChange={(e) => {
                          const next = [...idxKeyFields];
                          next[idx] = { ...kf, field: e.target.value };
                          syncKeysFromBuilder(next);
                        }}
                        placeholder="fieldName or $**"
                        className="flex-1 rounded border border-[#2a2d3a] bg-[#0b0c10] px-2.5 py-1 font-mono text-[var(--koda-text)] outline-none"
                      />
                      <select
                        value={kf.type}
                        onChange={(e) => {
                          const next = [...idxKeyFields];
                          next[idx] = { ...kf, type: e.target.value as IndexKeyType };
                          syncKeysFromBuilder(next);
                        }}
                        className="w-36 rounded border border-[#2a2d3a] bg-[#0b0c10] px-2 py-1 font-mono text-[var(--koda-text)] outline-none"
                      >
                        <option value="1">1 (Asc)</option>
                        <option value="-1">-1 (Desc)</option>
                        <option value="hashed">&quot;hashed&quot;</option>
                        <option value="2dsphere">&quot;2dsphere&quot;</option>
                        <option value="2d">&quot;2d&quot;</option>
                        <option value="text">&quot;text&quot;</option>
                      </select>
                      {idxKeyFields.length > 1 && (
                        <button
                          type="button"
                          onClick={() => syncKeysFromBuilder(idxKeyFields.filter((_, i) => i !== idx))}
                          className="p-1 text-zinc-500 hover:text-rose-400 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] text-[var(--koda-text-muted)] mb-1">Keys (JSON)</label>
                    <input
                      type="text"
                      value={newIdxKeys}
                      onChange={(e) => setNewIdxKeys(e.target.value)}
                      className="w-full rounded border border-[#2a2d3a] bg-[#0b0c10] px-2.5 py-1.5 font-mono text-[var(--koda-text)] outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[var(--koda-text-muted)] mb-1">Index Name (Optional)</label>
                    <input
                      type="text"
                      value={newIdxName}
                      onChange={(e) => setNewIdxName(e.target.value)}
                      placeholder="auto-generated"
                      className="w-full rounded border border-[#2a2d3a] bg-[#0b0c10] px-2.5 py-1.5 font-mono text-[var(--koda-text)] outline-none"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-4">
                  <label className="flex items-center gap-1.5 text-[var(--koda-text)] cursor-pointer">
                    <input type="checkbox" checked={newIdxUnique} onChange={(e) => setNewIdxUnique(e.target.checked)} />
                    Unique
                  </label>
                  <label className="flex items-center gap-1.5 text-[var(--koda-text)] cursor-pointer">
                    <input type="checkbox" checked={newIdxSparse} onChange={(e) => setNewIdxSparse(e.target.checked)} />
                    Sparse
                  </label>
                  <label className="flex items-center gap-1.5 text-[var(--koda-text)] cursor-pointer">
                    <input type="checkbox" checked={newIdxHidden} onChange={(e) => setNewIdxHidden(e.target.checked)} />
                    Hidden
                  </label>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[var(--koda-text-muted)]">TTL (sec):</span>
                    <input
                      type="number"
                      value={newIdxTTL}
                      onChange={(e) => setNewIdxTTL(e.target.value)}
                      placeholder="none"
                      className="w-24 rounded border border-[#2a2d3a] bg-[#0b0c10] px-2 py-1 font-mono text-[var(--koda-text)] outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowAdvancedIdx((v) => !v)}
                    className="inline-flex items-center gap-1 text-[var(--koda-text-muted)] hover:text-[var(--koda-text)] cursor-pointer"
                  >
                    {showAdvancedIdx ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                    Advanced Options
                  </button>
                  <button
                    type="button"
                    onClick={handleCreateIndex}
                    className="ml-auto inline-flex items-center gap-1 px-3 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-medium cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Create Index
                  </button>
                </div>

                {showAdvancedIdx && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-[#222530]">
                    <div>
                      <label className="block text-[11px] text-[var(--koda-text-muted)] mb-1">partialFilterExpression (JSON)</label>
                      <input
                        type="text"
                        value={newIdxPartialFilter}
                        onChange={(e) => setNewIdxPartialFilter(e.target.value)}
                        placeholder='{ "status": "active" }'
                        className="w-full rounded border border-[#2a2d3a] bg-[#0b0c10] px-2.5 py-1.5 font-mono text-[var(--koda-text)] outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[var(--koda-text-muted)] mb-1">wildcardProjection (JSON)</label>
                      <input
                        type="text"
                        value={newIdxWildcardProj}
                        onChange={(e) => setNewIdxWildcardProj(e.target.value)}
                        placeholder='{ "secret": 0 }'
                        className="w-full rounded border border-[#2a2d3a] bg-[#0b0c10] px-2.5 py-1.5 font-mono text-[var(--koda-text)] outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[var(--koda-text-muted)] mb-1">Collation Locale</label>
                      <input
                        type="text"
                        value={newIdxCollationLocale}
                        onChange={(e) => setNewIdxCollationLocale(e.target.value)}
                        placeholder='e.g. "en"'
                        className="w-full rounded border border-[#2a2d3a] bg-[#0b0c10] px-2.5 py-1.5 font-mono text-[var(--koda-text)] outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[var(--koda-text-muted)] mb-1">Collation Strength</label>
                      <select
                        value={newIdxCollationStrength}
                        onChange={(e) => setNewIdxCollationStrength(e.target.value as any)}
                        className="w-full rounded border border-[#2a2d3a] bg-[#0b0c10] px-2.5 py-1.5 font-mono text-[var(--koda-text)] outline-none"
                      >
                        <option value="">Default</option>
                        <option value="1">1 (Primary - Case/Diacritic Insensitive)</option>
                        <option value="2">2 (Secondary - Case Insensitive)</option>
                        <option value="3">3 (Tertiary - Case Sensitive)</option>
                      </select>
                    </div>
                  </div>
                )}
              </div>

              <div className="rounded-lg border border-[#242733] overflow-hidden">
                <table className="w-full text-left font-mono text-[11px]">
                  <thead className="bg-[#181a22] text-[var(--koda-text-muted)] border-b border-[#242733]">
                    <tr>
                      <th className="px-3 py-2">Name</th>
                      <th className="px-3 py-2">Keys</th>
                      <th className="px-3 py-2">Flags</th>
                      <th className="px-3 py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1f222c]">
                    {indexes.map((idx, i) => {
                      const idxName = String(idx.name || '');
                      const isId = idxName === '_id_';
                      const isHidden = Boolean(idx.hidden);
                      return (
                        <tr key={i} className="hover:bg-[#181b24]">
                          <td className="px-3 py-2 text-[var(--koda-text)]">{idxName}</td>
                          <td className="px-3 py-2 text-emerald-300">
                            {typeof idx.key === 'string' ? idx.key : JSON.stringify(idx.key)}
                          </td>
                          <td className="px-3 py-2 space-x-1">
                            {idx.unique && <span className="px-1.5 py-0.5 rounded bg-[var(--koda-accent-hover)]/20 text-[var(--koda-accent-hover)]">UNIQUE</span>}
                            {idx.sparse && <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300">SPARSE</span>}
                            {isHidden && <span className="px-1.5 py-0.5 rounded bg-zinc-700 text-[var(--koda-text)]">HIDDEN</span>}
                            {idx.partialFilterExpression && (
                              <span className="px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-300">PARTIAL</span>
                            )}
                            {idx.collation && (
                              <span className="px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300">COLLATION</span>
                            )}
                            {idx.expireAfterSeconds !== undefined && (
                              <span className="px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-300">
                                TTL:{idx.expireAfterSeconds}s
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right space-x-1">
                            {!isId && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleToggleHideIndex(idxName, isHidden)}
                                  className="p-1 rounded hover:bg-zinc-700 text-[var(--koda-text-muted)] hover:text-[var(--koda-text)] cursor-pointer"
                                  title={isHidden ? 'Unhide Index' : 'Hide Index'}
                                >
                                  {isHidden ? <Eye className="w-3.5 h-3.5 text-amber-300" /> : <EyeOff className="w-3.5 h-3.5" />}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDropIndex(idxName)}
                                  className="p-1 rounded hover:bg-rose-500/20 text-[var(--koda-text-muted)] hover:text-rose-400 cursor-pointer"
                                  title="Drop Index"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'searchIndexes' && (
            <div className="space-y-4">
              {searchIndexError && (
                <div className="rounded-lg border border-amber-700/40 bg-amber-950/20 px-3 py-2 text-[11px] text-amber-300">
                  Search Indexes unavailable on this server ({searchIndexError}). Requires MongoDB Atlas or Atlas Local (mongot).
                </div>
              )}

              <div className="rounded-lg border border-[#242733] bg-[#101218] p-3 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[var(--koda-text)]">
                    <Search className="w-3.5 h-3.5 text-emerald-400" />
                    <span>{editingSearchIdx ? `Update Search Index: ${editingSearchIdx}` : 'Create Atlas Search / Vector Index'}</span>
                  </div>
                  {editingSearchIdx && (
                    <button
                      type="button"
                      onClick={() => setEditingSearchIdx(null)}
                      className="text-[11px] text-[var(--koda-text-muted)] hover:text-[var(--koda-text)] cursor-pointer"
                    >
                      Cancel Edit
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] text-[var(--koda-text-muted)] mb-1">Index Name</label>
                    <input
                      type="text"
                      value={searchIdxName}
                      disabled={Boolean(editingSearchIdx)}
                      onChange={(e) => setSearchIdxName(e.target.value)}
                      className="w-full rounded border border-[#2a2d3a] bg-[#0b0c10] px-2.5 py-1.5 font-mono text-[var(--koda-text)] outline-none disabled:opacity-60"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[var(--koda-text-muted)] mb-1">Index Type</label>
                    <select
                      value={searchIdxType}
                      disabled={Boolean(editingSearchIdx)}
                      onChange={(e) => setSearchIdxType(e.target.value as 'vectorSearch' | 'search')}
                      className="w-full rounded border border-[#2a2d3a] bg-[#0b0c10] px-2.5 py-1.5 text-[var(--koda-text)] outline-none disabled:opacity-60"
                    >
                      <option value="vectorSearch">vectorSearch (Atlas Vector Search)</option>
                      <option value="search">search (Atlas Full-Text Search)</option>
                    </select>
                  </div>
                </div>

                {searchIdxType === 'vectorSearch' ? (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <div>
                      <label className="block text-[11px] text-[var(--koda-text-muted)] mb-1">Vector Path</label>
                      <input
                        type="text"
                        value={vecPath}
                        onChange={(e) => setVecPath(e.target.value)}
                        placeholder="embedding"
                        className="w-full rounded border border-[#2a2d3a] bg-[#0b0c10] px-2.5 py-1.5 font-mono text-[var(--koda-text)] outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[var(--koda-text-muted)] mb-1">numDimensions</label>
                      <input
                        type="number"
                        min={1}
                        value={vecDims}
                        onChange={(e) => setVecDims(e.target.value)}
                        className="w-full rounded border border-[#2a2d3a] bg-[#0b0c10] px-2.5 py-1.5 font-mono text-[var(--koda-text)] outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[var(--koda-text-muted)] mb-1">Similarity</label>
                      <select
                        value={vecSimilarity}
                        onChange={(e) => setVecSimilarity(e.target.value as any)}
                        className="w-full rounded border border-[#2a2d3a] bg-[#0b0c10] px-2.5 py-1.5 font-mono text-[var(--koda-text)] outline-none"
                      >
                        <option value="cosine">cosine</option>
                        <option value="euclidean">euclidean</option>
                        <option value="dotProduct">dotProduct</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] text-[var(--koda-text-muted)] mb-1">Filter Fields (CSV)</label>
                      <input
                        type="text"
                        value={vecFilterFields}
                        onChange={(e) => setVecFilterFields(e.target.value)}
                        placeholder="category, tenantId"
                        className="w-full rounded border border-[#2a2d3a] bg-[#0b0c10] px-2.5 py-1.5 font-mono text-[var(--koda-text)] outline-none"
                      />
                    </div>
                  </div>
                ) : (
                  <div>
                    <label className="block text-[11px] text-[var(--koda-text-muted)] mb-1">Search Index Definition (JSON)</label>
                    <textarea
                      rows={5}
                      value={searchDefJson}
                      onChange={(e) => setSearchDefJson(e.target.value)}
                      className="w-full rounded border border-[#2a2d3a] bg-[#0b0c10] p-2.5 font-mono text-[var(--koda-text)] outline-none"
                    />
                  </div>
                )}

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={handleSaveSearchIndex}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-medium cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    {editingSearchIdx ? 'Update Search Index' : 'Create Search Index'}
                  </button>
                </div>
              </div>

              <div className="rounded-lg border border-[#242733] overflow-hidden">
                <table className="w-full text-left font-mono text-[11px]">
                  <thead className="bg-[#181a22] text-[var(--koda-text-muted)] border-b border-[#242733]">
                    <tr>
                      <th className="px-3 py-2">Name</th>
                      <th className="px-3 py-2">Type</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2">Definition</th>
                      <th className="px-3 py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1f222c]">
                    {searchIndexes.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-3 py-6 text-center text-zinc-500 font-sans">
                          No Atlas Search or Vector Search indexes found.
                        </td>
                      </tr>
                    ) : (
                      searchIndexes.map((sIdx, i) => {
                        const sName = String(sIdx.name || '');
                        const sType = String(sIdx.type || 'search');
                        const sStatus = String(sIdx.status || 'UNKNOWN').toUpperCase();
                        const statusColor =
                          sStatus === 'READY'
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : sStatus === 'FAILED' || sStatus === 'DOES_NOT_EXIST'
                            ? 'bg-rose-500/20 text-rose-300'
                            : 'bg-amber-500/20 text-amber-300';
                        const defObj = sIdx.latestDefinition || sIdx.definition || {};
                        return (
                          <tr key={i} className="hover:bg-[#181b24]">
                            <td className="px-3 py-2 text-[var(--koda-text)]">{sName}</td>
                            <td className="px-3 py-2">
                              <span className="px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300">{sType}</span>
                            </td>
                            <td className="px-3 py-2">
                              <span className={`px-1.5 py-0.5 rounded ${statusColor}`}>{sStatus}</span>
                            </td>
                            <td className="px-3 py-2 text-[var(--koda-text-muted)] max-w-xs truncate">
                              {typeof defObj === 'string' ? defObj : JSON.stringify(defObj)}
                            </td>
                            <td className="px-3 py-2 text-right space-x-1">
                              <button
                                type="button"
                                onClick={() => handleEditSearchIndex(sIdx)}
                                className="px-2 py-0.5 rounded bg-[#222633] hover:bg-[#2d3242] text-[var(--koda-text)] cursor-pointer"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDropSearchIndex(sName)}
                                className="p-1 rounded hover:bg-rose-500/20 text-[var(--koda-text-muted)] hover:text-rose-400 cursor-pointer"
                                title="Drop Search Index"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'schema' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="text-[var(--koda-text-muted)]">Sample Size:</span>
                  <select
                    value={sampleSize}
                    onChange={(e) => setSampleSize(Number(e.target.value))}
                    className="rounded border border-[#2a2d3a] bg-[#0d0e13] px-2 py-1 text-[var(--koda-text)]"
                  >
                    <option value={50}>50 docs</option>
                    <option value={100}>100 docs</option>
                    <option value={500}>500 docs</option>
                  </select>
                  <button
                    type="button"
                    onClick={runSchemaAnalyzer}
                    disabled={loading}
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-medium cursor-pointer"
                  >
                    {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <BarChart2 className="w-3.5 h-3.5" />}
                    Analyze Schema ($sample)
                  </button>
                </div>
                {schemaStats.length > 0 && (
                  <button
                    type="button"
                    onClick={generateJsonSchemaFromSample}
                    className="px-3 py-1 rounded bg-[#202430] hover:bg-[#2b3040] border border-[#303546] text-emerald-300 cursor-pointer"
                  >
                    Generate $jsonSchema Validator →
                  </button>
                )}
              </div>

              {schemaStats.length === 0 ? (
                <div className="text-center text-zinc-500 py-8 border border-dashed border-[#262934] rounded-lg">
                  Click "Analyze Schema ($sample)" to inspect field presence and BSON type distribution.
                </div>
              ) : (
                <div className="space-y-2">
                  {schemaStats.map((s) => (
                    <div key={s.field} className="rounded-lg border border-[#242733] bg-[#0e1015] p-2.5">
                      <div className="flex items-center justify-between mb-1">
                        <span className="font-mono font-semibold text-indigo-300">{s.field}</span>
                        <span className="text-[11px] font-mono text-[var(--koda-text-muted)]">{s.presencePct}% present</span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {Object.entries(s.types).map(([t, cnt]) => (
                          <span key={t} className="px-2 py-0.5 rounded bg-zinc-800/80 text-[10px] font-mono text-[var(--koda-text)] border border-zinc-700/60">
                            {t}: {cnt}
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeTab === 'validation' && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[var(--koda-text-muted)] mb-1">Validation Level</label>
                  <select
                    value={validationLevel}
                    onChange={(e) => setValidationLevel(e.target.value as any)}
                    className="w-full rounded border border-[#2a2d3a] bg-[#0d0e13] px-2.5 py-1.5 text-[var(--koda-text)]"
                  >
                    <option value="strict">strict (all inserts & updates)</option>
                    <option value="moderate">moderate (valid docs only)</option>
                    <option value="off">off</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[var(--koda-text-muted)] mb-1">Validation Action</label>
                  <select
                    value={validationAction}
                    onChange={(e) => setValidationAction(e.target.value as any)}
                    className="w-full rounded border border-[#2a2d3a] bg-[#0d0e13] px-2.5 py-1.5 text-[var(--koda-text)]"
                  >
                    <option value="error">error (reject invalid writes)</option>
                    <option value="warn">warn (log warning only)</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-[var(--koda-text-muted)] mb-1">Validator Document ($jsonSchema / Query)</label>
                <textarea
                  rows={11}
                  value={validatorText}
                  onChange={(e) => setValidatorText(e.target.value)}
                  className="w-full rounded-lg border border-[#2a2d3a] bg-[#0b0c10] p-3 font-mono text-[var(--koda-text)] outline-none"
                />
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleApplyValidation}
                  className="px-3.5 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-medium cursor-pointer"
                >
                  Apply Validation Rules (collMod)
                </button>
              </div>
            </div>
          )}

          {activeTab === 'ddl' && (
            <pre className="rounded-lg border border-[#242733] bg-[#0b0c10] p-3 font-mono text-[11px] text-emerald-300 overflow-x-auto whitespace-pre-wrap">
              {ddlText || '// No MQL script available'}
            </pre>
          )}
        </div>

        <div className="flex items-center justify-end px-4 py-3 border-t border-[#222530]">
          <button type="button" onClick={onClose} className="px-3.5 py-1.5 rounded-md text-xs bg-[#1e212b] hover:bg-[#282c3a] text-[var(--koda-text)] cursor-pointer">
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
