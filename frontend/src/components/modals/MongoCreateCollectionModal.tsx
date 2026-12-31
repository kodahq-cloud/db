import React, { useState, useMemo } from 'react';
import { Dialog } from '../../../../../core/ui';
import { LuX as X, LuPlus as Plus, LuLoaderCircle as Loader2, LuDatabase as Database, LuEye as Eye } from 'react-icons/lu';
import { QueryService } from '../../../bindings/github.com/kodahq-cloud/db/internal/services';
import { alertError, alertSuccess } from '../../stores/useAlertStore';

interface MongoCreateCollectionModalProps {
  isOpen: boolean;
  onClose: () => void;
  connectionId: string;
  database: string;
  onSuccess?: (createdName: string) => void;
}

type CollectionKind = 'standard' | 'capped' | 'timeseries' | 'view';

export const MongoCreateCollectionModal: React.FC<MongoCreateCollectionModalProps> = ({
  isOpen,
  onClose,
  connectionId,
  database,
  onSuccess,
}) => {
  const [name, setName] = useState('');
  const [kind, setKind] = useState<CollectionKind>('standard');
  const [cappedSizeMB, setCappedSizeMB] = useState('10');
  const [cappedMaxDocs, setCappedMaxDocs] = useState('');
  const [tsTimeField, setTsTimeField] = useState('timestamp');
  const [tsMetaField, setTsMetaField] = useState('metadata');
  const [tsGranularity, setTsGranularity] = useState<'seconds' | 'minutes' | 'hours'>('seconds');
  const [tsBucketMaxSpan, setTsBucketMaxSpan] = useState('');
  const [tsBucketRounding, setTsBucketRounding] = useState('');
  const [expireAfterSeconds, setExpireAfterSeconds] = useState('');
  const [clusteredIndex, setClusteredIndex] = useState(false);
  const [clusteredIndexName, setClusteredIndexName] = useState('');
  const [collationLocale, setCollationLocale] = useState('');
  const [validatorJson, setValidatorJson] = useState('');
  const [viewOn, setViewOn] = useState('');
  const [viewPipeline, setViewPipeline] = useState('[\n  { "$match": {} }\n]');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const generatedMql = useMemo(() => {
    const cleanName = name.trim() || 'my_collection';
    if (kind === 'view') {
      return `db.createView(${JSON.stringify(cleanName)}, ${JSON.stringify(viewOn.trim() || 'source_collection')}, ${viewPipeline.trim() || '[]'});`;
    }
    const opts: Record<string, any> = {};
    if (kind === 'capped') {
      opts.capped = true;
      opts.size = Math.max(1, Number(cappedSizeMB) || 10) * 1024 * 1024;
      if (cappedMaxDocs.trim()) {
        opts.max = Number(cappedMaxDocs);
      }
    } else if (kind === 'timeseries') {
      opts.timeseries = {
        timeField: tsTimeField.trim() || 'timestamp',
        ...(tsMetaField.trim() ? { metaField: tsMetaField.trim() } : {}),
        ...(tsBucketMaxSpan.trim() ? { bucketMaxSpanSeconds: Number(tsBucketMaxSpan.trim()) } : {}),
        ...(tsBucketRounding.trim() ? { bucketRoundingSeconds: Number(tsBucketRounding.trim()) } : {}),
        ...(tsBucketMaxSpan.trim() ? {} : { granularity: tsGranularity }),
      };
    }
    if (expireAfterSeconds.trim() && (kind === 'timeseries' || clusteredIndex)) {
      opts.expireAfterSeconds = Number(expireAfterSeconds.trim());
    }
    if (clusteredIndex) {
      opts.clusteredIndex = {
        key: { _id: 1 },
        unique: true,
        ...(clusteredIndexName.trim() ? { name: clusteredIndexName.trim() } : {}),
      };
    }
    if (collationLocale.trim()) {
      opts.collation = { locale: collationLocale.trim() };
    }
    if (validatorJson.trim()) {
      try {
        opts.validator = JSON.parse(validatorJson);
      } catch {
        // leave raw in preview if invalid
      }
    }
    if (Object.keys(opts).length === 0) {
      return `db.createCollection(${JSON.stringify(cleanName)});`;
    }
    return `db.createCollection(${JSON.stringify(cleanName)}, ${JSON.stringify(opts, null, 2)});`;
  }, [name, kind, cappedSizeMB, cappedMaxDocs, tsTimeField, tsMetaField, tsGranularity, tsBucketMaxSpan, tsBucketRounding, expireAfterSeconds, clusteredIndex, clusteredIndexName, collationLocale, validatorJson, viewOn, viewPipeline]);

  if (!isOpen) return null;

  const handleCreate = async () => {
    const cleanName = name.trim();
    if (!cleanName) {
      alertError('Collection name is required.', 'Validation Error');
      return;
    }
    if (kind === 'view' && !viewOn.trim()) {
      alertError('Source collection (viewOn) is required for a MongoDB View.', 'Validation Error');
      return;
    }
    setIsSubmitting(true);
    try {
      await QueryService.ExecuteQuery({
        executionId: 'mongo-create-coll-' + Date.now(),
        connectionId,
        database,
        schema: database,
        sql: generatedMql,
        limit: 10,
        offset: 0,
      } as any);
      alertSuccess(
        `${kind === 'view' ? 'View' : 'Collection'} "${cleanName}" created in "${database}".`,
        'Created Successfully'
      );
      onSuccess?.(cleanName);
      onClose();
    } catch (err: any) {
      alertError(err?.message || String(err), 'Failed to Create Collection');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={isOpen} onClose={onClose} closeOnBackdrop={false} overlayClassName="z-50 bg-black/70 backdrop-blur-xs" className="w-full max-w-2xl rounded-xl border border-border bg-surface shadow-2xl max-h-[90vh]">
        <div className="flex items-center justify-between px-4 py-3 border-b border-border">
          <div className="flex items-center gap-2">
            <Database className="size-4 text-success" />
            <h3 className="text-sm font-semibold text-foreground">
              Create MongoDB Collection / View ({database})
            </h3>
          </div>
          <button type="button" onClick={onClose} className="p-1 rounded hover:bg-hover text-muted-foreground hover:text-white cursor-pointer">
            <X className="size-4" />
          </button>
        </div>

        <div className="p-4 overflow-y-auto space-y-4 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-muted-foreground mb-1">Name</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. orders, sensor_events"
                className="w-full rounded-md border border-border bg-surface-alt px-3 py-1.5 text-foreground focus:border-success outline-hidden"
              />
            </div>
            <div>
              <label className="block text-muted-foreground mb-1">Type</label>
              <select
                value={kind}
                onChange={(e) => setKind(e.target.value as CollectionKind)}
                className="w-full rounded-md border border-border bg-surface-alt px-3 py-1.5 text-foreground focus:border-success outline-hidden"
              >
                <option value="standard">Standard Collection</option>
                <option value="capped">Capped Collection (Fixed Size)</option>
                <option value="timeseries">Time-Series Collection</option>
                <option value="view">Read-Only View</option>
              </select>
            </div>
          </div>

          {kind === 'capped' && (
            <div className="grid grid-cols-2 gap-3 rounded-lg border border-border bg-surface-alt p-3">
              <div>
                <label className="block text-muted-foreground mb-1">Max Size (MB)</label>
                <input
                  type="number"
                  min={1}
                  value={cappedSizeMB}
                  onChange={(e) => setCappedSizeMB(e.target.value)}
                  className="w-full rounded-md border border-border bg-surface-alt px-2.5 py-1.5 text-foreground outline-hidden"
                />
              </div>
              <div>
                <label className="block text-muted-foreground mb-1">Max Documents (Optional)</label>
                <input
                  type="number"
                  min={1}
                  value={cappedMaxDocs}
                  onChange={(e) => setCappedMaxDocs(e.target.value)}
                  placeholder="Unlimited"
                  className="w-full rounded-md border border-border bg-surface-alt px-2.5 py-1.5 text-foreground outline-hidden"
                />
              </div>
            </div>
          )}

          {kind === 'timeseries' && (
            <div className="space-y-3 rounded-lg border border-border bg-surface-alt p-3">
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-muted-foreground mb-1">timeField *</label>
                  <input
                    type="text"
                    value={tsTimeField}
                    onChange={(e) => setTsTimeField(e.target.value)}
                    className="w-full rounded-md border border-border bg-surface-alt px-2.5 py-1.5 text-foreground outline-hidden"
                  />
                </div>
                <div>
                  <label className="block text-muted-foreground mb-1">metaField</label>
                  <input
                    type="text"
                    value={tsMetaField}
                    onChange={(e) => setTsMetaField(e.target.value)}
                    className="w-full rounded-md border border-border bg-surface-alt px-2.5 py-1.5 text-foreground outline-hidden"
                  />
                </div>
                <div>
                  <label className="block text-muted-foreground mb-1">Granularity</label>
                  <select
                    value={tsGranularity}
                    disabled={Boolean(tsBucketMaxSpan.trim())}
                    onChange={(e) => setTsGranularity(e.target.value as any)}
                    className="w-full rounded-md border border-border bg-surface-alt px-2.5 py-1.5 text-foreground outline-hidden disabled:opacity-50"
                  >
                    <option value="seconds">seconds</option>
                    <option value="minutes">minutes</option>
                    <option value="hours">hours</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-muted-foreground mb-1">bucketMaxSpanSeconds</label>
                  <input
                    type="number"
                    min={1}
                    value={tsBucketMaxSpan}
                    onChange={(e) => setTsBucketMaxSpan(e.target.value)}
                    placeholder="optional (6.3+)"
                    className="w-full rounded-md border border-border bg-surface-alt px-2.5 py-1.5 text-foreground outline-hidden"
                  />
                </div>
                <div>
                  <label className="block text-muted-foreground mb-1">bucketRoundingSeconds</label>
                  <input
                    type="number"
                    min={1}
                    value={tsBucketRounding}
                    onChange={(e) => setTsBucketRounding(e.target.value)}
                    placeholder="optional (6.3+)"
                    className="w-full rounded-md border border-border bg-surface-alt px-2.5 py-1.5 text-foreground outline-hidden"
                  />
                </div>
                <div>
                  <label className="block text-muted-foreground mb-1">expireAfterSeconds (TTL)</label>
                  <input
                    type="number"
                    min={0}
                    value={expireAfterSeconds}
                    onChange={(e) => setExpireAfterSeconds(e.target.value)}
                    placeholder="optional"
                    className="w-full rounded-md border border-border bg-surface-alt px-2.5 py-1.5 text-foreground outline-hidden"
                  />
                </div>
              </div>
            </div>
          )}

          {kind === 'view' ? (
            <div className="space-y-3 rounded-lg border border-border bg-surface-alt p-3">
              <div>
                <label className="block text-muted-foreground mb-1">Source Collection (viewOn) *</label>
                <input
                  type="text"
                  value={viewOn}
                  onChange={(e) => setViewOn(e.target.value)}
                  placeholder="e.g. users"
                  className="w-full rounded-md border border-border bg-surface-alt px-2.5 py-1.5 text-foreground outline-hidden"
                />
              </div>
              <div>
                <label className="block text-muted-foreground mb-1">Aggregation Pipeline (JSON Array)</label>
                <textarea
                  rows={5}
                  value={viewPipeline}
                  onChange={(e) => setViewPipeline(e.target.value)}
                  className="w-full rounded-md border border-border bg-surface-alt p-2.5 font-mono text-foreground outline-hidden"
                />
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-muted-foreground mb-1">Collation Locale (Optional)</label>
                  <input
                    type="text"
                    value={collationLocale}
                    onChange={(e) => setCollationLocale(e.target.value)}
                    placeholder="e.g. en, id, fr"
                    className="w-full rounded-md border border-border bg-surface-alt px-2.5 py-1.5 text-foreground outline-hidden"
                  />
                </div>
                <div className="flex items-end pb-1.5">
                  <label className="flex items-center gap-2 text-foreground cursor-pointer">
                    <input
                      type="checkbox"
                      checked={clusteredIndex}
                      onChange={(e) => setClusteredIndex(e.target.checked)}
                      className="rounded border-border-strong bg-surface text-success"
                    />
                    <span>Use Clustered Index (_id)</span>
                  </label>
                </div>
              </div>

              {clusteredIndex && (
                <div className="grid grid-cols-2 gap-3 rounded-lg border border-border bg-surface-alt p-3">
                  <div>
                    <label className="block text-muted-foreground mb-1">Clustered Index Name (Optional)</label>
                    <input
                      type="text"
                      value={clusteredIndexName}
                      onChange={(e) => setClusteredIndexName(e.target.value)}
                      placeholder="default: _id_"
                      className="w-full rounded-md border border-border bg-surface-alt px-2.5 py-1.5 text-foreground outline-hidden"
                    />
                  </div>
                  {kind !== 'timeseries' && (
                    <div>
                      <label className="block text-muted-foreground mb-1">expireAfterSeconds (TTL, Optional)</label>
                      <input
                        type="number"
                        min={0}
                        value={expireAfterSeconds}
                        onChange={(e) => setExpireAfterSeconds(e.target.value)}
                        placeholder="optional"
                        className="w-full rounded-md border border-border bg-surface-alt px-2.5 py-1.5 text-foreground outline-hidden"
                      />
                    </div>
                  )}
                </div>
              )}

              <div>
                <label className="block text-muted-foreground mb-1">JSON Schema Validator (Optional)</label>
                <textarea
                  rows={4}
                  value={validatorJson}
                  onChange={(e) => setValidatorJson(e.target.value)}
                  placeholder='{ "$jsonSchema": { "bsonType": "object", "required": ["email"] } }'
                  className="w-full rounded-md border border-border bg-surface-alt p-2.5 font-mono text-foreground outline-hidden"
                />
              </div>
            </div>
          )}

          <div>
            <div className="flex items-center gap-1.5 text-muted-foreground mb-1">
              <Eye className="size-3.5 text-success" />
              <span>Live MQL Preview</span>
            </div>
            <pre className="rounded-lg border border-border bg-surface-alt p-3 font-mono text-label text-success overflow-x-auto">
              {generatedMql}
            </pre>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-border">
          <button type="button" onClick={onClose} className="px-3 py-1.5 rounded-md text-xs bg-elevated hover:bg-hover text-foreground cursor-pointer">
            Cancel
          </button>
          <button
            type="button"
            onClick={handleCreate}
            disabled={isSubmitting}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-medium bg-accent-emerald-strong hover:bg-success disabled:opacity-50 text-white cursor-pointer"
          >
            {isSubmitting ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
            Create
          </button>
        </div>
      </Dialog>
  );
};
