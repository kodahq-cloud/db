export interface LifecycleExplainInfo {
  index: string;
  managed: boolean;
  policy?: string;
  phase?: string;
  action?: string;
  step?: string;
  age?: string;
  failedStep?: string;
  errorMessage?: string;
  raw: any;
}

export interface LifecyclePolicyEntry {
  name: string;
  raw: any;
}

export function parseLifecycleExplain(
  explainRes: any,
  indexName: string,
  isOpenSearch: boolean
): LifecycleExplainInfo | null {
  if (!explainRes || typeof explainRes !== 'object') return null;

  if (isOpenSearch) {
    const entryKey = explainRes[indexName]
      ? indexName
      : Object.keys(explainRes).find((k) => k !== 'total_managed_indices');
    if (!entryKey) return null;
    const entry = explainRes[entryKey];
    if (!entry || typeof entry !== 'object') return null;
    const policy =
      entry['index.plugins.index_state_management.policy_id'] ||
      entry.policy_id ||
      undefined;
    const phase = entry.state?.name || undefined;
    const action = entry.action?.name || undefined;
    const step = entry.step?.name || undefined;
    const failed = Boolean(entry.action?.failed || entry.step?.step_status === 'failed');
    const errMsg =
      entry.info?.message ||
      (entry.info?.cause ? JSON.stringify(entry.info.cause) : undefined);
    return {
      index: entryKey,
      managed: Boolean(policy || entry.enabled),
      policy,
      phase,
      action,
      step,
      failedStep: failed ? step || action || 'failed' : undefined,
      errorMessage: failed || entry.info?.cause ? errMsg || 'ISM step failed' : errMsg,
      raw: entry,
    };
  }

  const indicesMap = explainRes.indices;
  if (!indicesMap || typeof indicesMap !== 'object') return null;
  const entryKey = indicesMap[indexName] ? indexName : Object.keys(indicesMap)[0];
  if (!entryKey) return null;
  const entry = indicesMap[entryKey];
  if (!entry || typeof entry !== 'object') return null;

  const stepInfoReason =
    entry.step_info?.reason ||
    entry.step_info?.message ||
    (entry.step_info?.type ? `${entry.step_info.type}: ${JSON.stringify(entry.step_info)}` : undefined);

  return {
    index: entry.index || entryKey,
    managed: Boolean(entry.managed),
    policy: entry.policy || undefined,
    phase: entry.phase || undefined,
    action: entry.action || undefined,
    step: entry.step || undefined,
    age: entry.age || undefined,
    failedStep: entry.failed_step || undefined,
    errorMessage: entry.failed_step ? stepInfoReason || `Failed at step: ${entry.failed_step}` : stepInfoReason,
    raw: entry,
  };
}

export function parseLifecyclePolicies(
  policiesRes: any,
  isOpenSearch: boolean
): LifecyclePolicyEntry[] {
  if (!policiesRes || typeof policiesRes !== 'object') return [];
  if (isOpenSearch) {
    const list = Array.isArray(policiesRes.policies) ? policiesRes.policies : [];
    return list
      .map((p: any) => ({
        name: String(p._id || p.policy?.policy_id || ''),
        raw: p.policy || p,
      }))
      .filter((p: LifecyclePolicyEntry) => Boolean(p.name))
      .sort((a: LifecyclePolicyEntry, b: LifecyclePolicyEntry) => a.name.localeCompare(b.name));
  }
  return Object.entries(policiesRes)
    .map(([name, raw]) => ({ name, raw }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export interface ComponentTemplateEntry {
  name: string;
  hasMappings: boolean;
  hasSettings: boolean;
  hasAliases: boolean;
  raw: any;
}

export function parseComponentTemplates(res: any): ComponentTemplateEntry[] {
  const list = Array.isArray(res?.component_templates) ? res.component_templates : [];
  return list
    .map((t: any) => {
      const tpl = t?.component_template?.template || {};
      return {
        name: String(t?.name || ''),
        hasMappings: Boolean(tpl.mappings),
        hasSettings: Boolean(tpl.settings),
        hasAliases: Boolean(tpl.aliases),
        raw: t?.component_template ?? t,
      };
    })
    .filter((t: ComponentTemplateEntry) => Boolean(t.name))
    .sort((a: ComponentTemplateEntry, b: ComponentTemplateEntry) => a.name.localeCompare(b.name));
}
