import { FINDING_KINDS, FINDING_STATUSES, SEVERITIES, type AnalysisCounts } from '../types';

export function analysisCounts(findings: readonly unknown[]): AnalysisCounts {
  const by_kind: Record<string, number> = Object.fromEntries(FINDING_KINDS.map((kind) => [kind, 0]));
  const by_severity: Record<string, number> = Object.fromEntries(SEVERITIES.map((severity) => [severity, 0]));
  const by_status: Record<string, number> = Object.fromEntries(FINDING_STATUSES.map((status) => [status, 0]));
  const quality: number[] = [];
  for (const entry of findings) {
    if (!entry || typeof entry !== 'object') continue;
    const finding = entry as Record<string, any>;
    if (finding.kind in by_kind) by_kind[finding.kind]++;
    if (finding.severity in by_severity) by_severity[finding.severity]++;
    if (finding.status in by_status) by_status[finding.status]++;
    if (finding.kind === 'quality' && Number.isFinite(finding.data?.total)) quality.push(finding.data.total);
  }
  return {
    by_kind,
    by_severity,
    by_status,
    quality_average: quality.length ? quality.reduce((sum, value) => sum + value, 0) / quality.length : null,
    total: findings.length,
  };
}
