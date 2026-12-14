import crypto from 'node:crypto';

export const SELF_COMMENT_PREFIX = 'SpecDrift Engineering Readiness Brief';

export const SPEC_GATES = [
  {
    id: 'acceptance_criteria',
    title: 'Acceptance Criteria & Definition of Done',
    weight: 22,
    patterns: [
      /acceptance criteria/i,
      /\bgiven\b[\s\S]{0,80}\bwhen\b[\s\S]{0,80}\bthen\b/i,
      /definition of done/i,
      /success criteria/i,
      /expected behavior/i,
      /\[\s?[xX ]\s?\]/,
    ],
    remediation:
      'Add explicit Acceptance Criteria (Given/When/Then or verifiable bullet checklist) describing exact expected behavior before implementation.',
  },
  {
    id: 'api_schema_contract',
    title: 'API, Interface & Data Schema Contract',
    weight: 18,
    patterns: [
      /\b(api|endpoint|rest|graphql|grpc|webhook|rpc)\b/i,
      /\b(schema|payload|dto|interface|contract|migration|table|column|json)\b/i,
      /\b(get|post|put|patch|delete)\s+\/[a-z0-9/_-]+/i,
    ],
    remediation:
      'Document the request/response contract, interface types, or database schema changes so downstream consumers and coding agents avoid breaking changes.',
  },
  {
    id: 'error_edge_cases',
    title: 'Edge Cases, Failure Modes & Idempotency',
    weight: 15,
    patterns: [
      /edge case/i,
      /error handling/i,
      /\b(retry|retries|timeout|fallback|idempoten|rate limit|backoff|4\d\d|5\d\d|null|empty state)\b/i,
      /failure mode/i,
    ],
    remediation:
      'Specify failure modes, invalid-input behavior, timeouts/retries, and empty-state edge cases.',
  },
  {
    id: 'test_verification',
    title: 'Automated Test & Verification Plan',
    weight: 18,
    patterns: [
      /unit test/i,
      /integration test/i,
      /\be2e\b|end-to-end/i,
      /test plan|test case|qa steps|verification|regression|benchmark/i,
      /coverage/i,
    ],
    remediation:
      'Define required unit, integration, or regression test cases and exact verification commands to validate the PR.',
  },
  {
    id: 'rollout_safety',
    title: 'Rollout, Feature Flag & Observability',
    weight: 12,
    patterns: [
      /feature flag|canary|staged rollout|gradual rollout/i,
      /backwards? compatib|zero[- ]downtime|rollback|revert/i,
      /\b(metric|telemetry|alert|logging|monitor|dashboard|slo|latency)\b/i,
    ],
    remediation:
      'Add a safe rollout note (feature flag, backwards-compatibility check, or key metrics/logs to watch after deploy).',
  },
  {
    id: 'linked_spec_rfc',
    title: 'Linked Confluence RFC / Technical Spec',
    weight: 15,
    patterns: [
      /\b(rfc|adr|tech spec|design doc|architecture decision|confluence)\b/i,
    ],
    remediation:
      'Link or reference the governing Confluence RFC, ADR, or Architecture Design Doc so specs stay synchronized with code.',
  },
];

const STOPWORDS = new Set([
  'this', 'that', 'with', 'from', 'have', 'will', 'when', 'then', 'into', 'your',
  'about', 'should', 'could', 'would', 'there', 'their', 'where', 'which', 'while',
  'being', 'issue', 'ticket', 'story', 'task', 'jira', 'page', 'update', 'build',
  'implement', 'create', 'make', 'need', 'needs', 'must', 'using', 'used', 'also',
  'more', 'than', 'some', 'such', 'only', 'each', 'both', 'over', 'under', 'after',
  'before', 'through', 'between', 'across',
]);

/**
 * Recursively extract readable text from Jira ADF JSON or strip HTML from Confluence storage format.
 */
export function extractPlainText(input) {
  if (!input) return '';
  if (typeof input === 'string') {
    return input
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/\s+/g, ' ')
      .trim();
  }
  if (Array.isArray(input)) {
    return input.map(extractPlainText).filter(Boolean).join('\n');
  }
  if (typeof input === 'object') {
    const parts = [];
    if (typeof input.text === 'string') parts.push(input.text);
    if (input.attrs && typeof input.attrs.url === 'string') parts.push(input.attrs.url);
    if (Array.isArray(input.content)) {
      parts.push(input.content.map(extractPlainText).filter(Boolean).join(' '));
    }
    return parts.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  }
  return '';
}

/**
 * Deterministic recursive sorted-key JSON serializer for tamper-evident hashing
 * across storage layers (such as @forge/kvs) that may reorder object keys.
 */
export function canonicalStringify(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalStringify).join(',')}]`;
  }
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalStringify(value[k])}`).join(',')}}`;
}

export function sha256Hex(payload) {
  const serialized = typeof payload === 'string' ? payload : canonicalStringify(payload);
  return crypto.createHash('sha256').update(serialized, 'utf8').digest('hex');
}

export function extractTechKeywords(text, limit = 16) {
  const cleaned = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9/_-]/g, ' ');
  const freq = new Map();
  for (const raw of cleaned.split(/\s+/)) {
    const token = raw.replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '');
    if (token.length < 4 || STOPWORDS.has(token) || /^\d+$/.test(token)) continue;
    freq.set(token, (freq.get(token) || 0) + 1);
  }
  return [...freq.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([tok]) => tok);
}

export function isStatusDone(statusName, statusCategoryKey = '') {
  const cat = String(statusCategoryKey || '').toLowerCase();
  if (cat === 'done') return true;
  const s = String(statusName || '').toLowerCase();
  return /\b(done|closed|resolved|released|shipped|complete|completed|verified)\b/.test(s);
}

/**
 * Normalize Jira issuelinks + subtasks + parent into directed edges:
 *   - direction: 'UPSTREAM_BLOCKER' | 'DOWNSTREAM_IMPACT' | 'RELATED'
 */
export function extractIssueRelations(issue = {}) {
  const relations = [];
  const seen = new Set();
  const rootKey = issue.issueKey || issue.key || '';

  const pushRel = (rel) => {
    if (!rel.key || rel.key === rootKey) return;
    const sig = `${rel.direction}:${rel.key}`;
    if (seen.has(sig)) return;
    seen.add(sig);
    relations.push(rel);
  };

  for (const link of issue.issuelinks || []) {
    const typeName = String(link.type?.name || 'Relates');
    const inwardLabel = String(link.type?.inward || 'relates to').toLowerCase();
    const outwardLabel = String(link.type?.outward || 'relates to').toLowerCase();

    if (link.inwardIssue && link.inwardIssue.key) {
      const target = link.inwardIssue;
      const status = target.fields?.status?.name || target.status || 'Unknown';
      const statusCat = target.fields?.status?.statusCategory?.key || target.statusCategory || '';
      let direction = 'RELATED';
      if (/is blocked by|depends on|requires|is caused by/.test(inwardLabel)) {
        direction = 'UPSTREAM_BLOCKER';
      } else if (/blocks|causes|is required by/.test(inwardLabel)) {
        direction = 'DOWNSTREAM_IMPACT';
      }
      pushRel({
        key: target.key,
        summary: target.fields?.summary || target.summary || '',
        status,
        done: isStatusDone(status, statusCat),
        priority: target.fields?.priority?.name || target.priority || 'Medium',
        linkType: link.type?.inward || typeName,
        direction,
        hop: 1,
      });
    }

    if (link.outwardIssue && link.outwardIssue.key) {
      const target = link.outwardIssue;
      const status = target.fields?.status?.name || target.status || 'Unknown';
      const statusCat = target.fields?.status?.statusCategory?.key || target.statusCategory || '';
      let direction = 'RELATED';
      if (/blocks|causes|is required by|impacts/.test(outwardLabel)) {
        direction = 'DOWNSTREAM_IMPACT';
      } else if (/is blocked by|depends on|requires/.test(outwardLabel)) {
        direction = 'UPSTREAM_BLOCKER';
      }
      pushRel({
        key: target.key,
        summary: target.fields?.summary || target.summary || '',
        status,
        done: isStatusDone(status, statusCat),
        priority: target.fields?.priority?.name || target.priority || 'Medium',
        linkType: link.type?.outward || typeName,
        direction,
        hop: 1,
      });
    }
  }

  for (const sub of issue.subtasks || []) {
    if (!sub || !sub.key) continue;
    const status = sub.fields?.status?.name || sub.status || 'Unknown';
    const statusCat = sub.fields?.status?.statusCategory?.key || sub.statusCategory || '';
    pushRel({
      key: sub.key,
      summary: sub.fields?.summary || sub.summary || '',
      status,
      done: isStatusDone(status, statusCat),
      priority: sub.fields?.priority?.name || sub.priority || 'Medium',
      linkType: 'subtask',
      direction: 'DOWNSTREAM_IMPACT',
      hop: 1,
    });
  }

  if (issue.parent && issue.parent.key) {
    const status = issue.parent.fields?.status?.name || issue.parent.status || 'Unknown';
    const statusCat = issue.parent.fields?.status?.statusCategory?.key || issue.parent.statusCategory || '';
    pushRel({
      key: issue.parent.key,
      summary: issue.parent.fields?.summary || issue.parent.summary || '',
      status,
      done: isStatusDone(status, statusCat),
      priority: issue.parent.fields?.priority?.name || issue.parent.priority || 'Medium',
      linkType: 'parent epic/story',
      direction: 'RELATED',
      hop: 1,
    });
  }

  return relations;
}

/**
 * Compute multi-hop blast radius (depth 1 + depth 2 neighbor links) and blocker risk.
 */
export function computeBlastRadius(rootIssue = {}, neighborIssuesByKey = {}) {
  const rootKey = rootIssue.issueKey || rootIssue.key || '';
  const hop1 = extractIssueRelations(rootIssue);

  const upstreamBlockers = [];
  const downstreamImpacted = [];
  const relatedPeers = [];
  const visited = new Set([rootKey]);

  const bucketAdd = (rel) => {
    if (rel.direction === 'UPSTREAM_BLOCKER') {
      if (!upstreamBlockers.some((x) => x.key === rel.key)) upstreamBlockers.push(rel);
    } else if (rel.direction === 'DOWNSTREAM_IMPACT') {
      if (!downstreamImpacted.some((x) => x.key === rel.key)) downstreamImpacted.push(rel);
    } else {
      if (!relatedPeers.some((x) => x.key === rel.key)) relatedPeers.push(rel);
    }
  };

  for (const rel of hop1) {
    visited.add(rel.key);
    bucketAdd(rel);
  }

  // Depth-2 BFS traversal for transitive downstream blast radius & transitive blockers
  for (const rel of hop1) {
    const neighbor = neighborIssuesByKey[rel.key];
    if (!neighbor) continue;
    const hop2Rels = extractIssueRelations(neighbor);
    for (const h2 of hop2Rels) {
      if (visited.has(h2.key)) continue;
      if (rel.direction === 'DOWNSTREAM_IMPACT' && h2.direction === 'DOWNSTREAM_IMPACT') {
        visited.add(h2.key);
        bucketAdd({ ...h2, hop: 2, via: rel.key });
      } else if (rel.direction === 'UPSTREAM_BLOCKER' && h2.direction === 'UPSTREAM_BLOCKER') {
        visited.add(h2.key);
        bucketAdd({ ...h2, hop: 2, via: rel.key });
      }
    }
  }

  const openBlockers = upstreamBlockers.filter((b) => !b.done);
  const openDownstream = downstreamImpacted.filter((d) => !d.done);
  const highPriorityDownstream = openDownstream.filter((d) =>
    /high|highest|critical|blocker|p0|p1/i.test(String(d.priority || ''))
  );
  const components = Array.isArray(rootIssue.components) ? rootIssue.components : [];
  const hop2Downstream = downstreamImpacted.filter((d) => d.hop === 2);

  let rawScore = 10;
  rawScore += openDownstream.length * 16;
  rawScore += hop2Downstream.length * 10;
  rawScore += highPriorityDownstream.length * 12;
  rawScore += openBlockers.length * 14;
  rawScore += Math.min(3, components.length) * 6;
  rawScore += Math.min(3, relatedPeers.length) * 4;
  if (/high|highest|critical|blocker/i.test(String(rootIssue.priority || ''))) {
    rawScore += 8;
  }

  const blastRadiusScore = Math.max(5, Math.min(100, Math.round(rawScore)));
  let blastSeverity = 'LOW';
  if (blastRadiusScore >= 75) blastSeverity = 'CRITICAL';
  else if (blastRadiusScore >= 50) blastSeverity = 'HIGH';
  else if (blastRadiusScore >= 28) blastSeverity = 'MODERATE';

  return {
    blastRadiusScore,
    blastSeverity,
    totalConnectedNodes: upstreamBlockers.length + downstreamImpacted.length + relatedPeers.length,
    openBlockerCount: openBlockers.length,
    downstreamImpactCount: downstreamImpacted.length,
    transitiveHop2Count: hop2Downstream.length,
    upstreamBlockers,
    downstreamImpacted,
    relatedPeers,
  };
}

/**
 * Cross-product Jira <-> Confluence RFC/ADR Spec Drift detection.
 */
export function detectSpecDrift(issue = {}, relatedDocs = []) {
  const docs = Array.isArray(relatedDocs) ? relatedDocs : [];
  if (docs.length === 0) {
    return {
      driftStatus: 'NO_LINKED_SPEC',
      driftSummary: 'No matching Confluence RFC, ADR, or technical specification found.',
      lagHours: null,
      overlapScore: 0,
      primaryDoc: null,
      matchedDocs: [],
    };
  }

  const issueText = [issue.summary || '', extractPlainText(issue.description)].join('\n');
  const issueKeywords = new Set(extractTechKeywords(issueText, 20));
  const issueTs = issue.updated ? Date.parse(issue.updated) : NaN;

  const scoredDocs = docs.map((doc) => {
    const docText = [doc.title || '', extractPlainText(doc.excerpt || doc.body || '')].join('\n');
    const docKeywords = extractTechKeywords(docText, 20);
    const shared = docKeywords.filter((k) => issueKeywords.has(k));
    const overlapScore =
      issueKeywords.size > 0
        ? Math.min(100, Math.round((shared.length / Math.min(6, issueKeywords.size)) * 100))
        : 0;

    const docTs = doc.lastUpdated ? Date.parse(doc.lastUpdated) : NaN;
    let deltaHours = null;
    if (!Number.isNaN(issueTs) && !Number.isNaN(docTs)) {
      deltaHours = Math.round(((docTs - issueTs) / 3600000) * 10) / 10;
    }

    let docDrift = 'SYNCED';
    if (deltaHours !== null && deltaHours > 24) {
      docDrift = 'SPEC_AHEAD';
    } else if (deltaHours !== null && deltaHours < -72) {
      docDrift = 'TICKET_DRIFTED';
    } else if (overlapScore < 20) {
      docDrift = 'LOW_OVERLAP';
    }

    return {
      id: doc.id || '',
      title: doc.title || 'Untitled Confluence Spec',
      url: doc.url || '',
      lastUpdated: doc.lastUpdated || '',
      excerpt: extractPlainText(doc.excerpt || doc.body || '').slice(0, 260),
      sharedKeywords: shared.slice(0, 8),
      overlapScore,
      deltaHours,
      docDrift,
    };
  });

  scoredDocs.sort((a, b) => b.overlapScore - a.overlapScore);
  const primary = scoredDocs[0];

  let driftStatus = primary.docDrift;
  let driftSummary = `Synchronized with Confluence spec "${primary.title}" (${primary.overlapScore}% term overlap).`;
  if (driftStatus === 'SPEC_AHEAD') {
    driftSummary = `Confluence spec "${primary.title}" was updated ${primary.deltaHours}h AFTER this Jira ticket — verify engineers are not building against stale requirements.`;
  } else if (driftStatus === 'TICKET_DRIFTED') {
    driftSummary = `Jira issue was modified ${Math.abs(primary.deltaHours)}h AFTER Confluence spec "${primary.title}" — update the RFC/ADR to prevent architecture drift.`;
  } else if (driftStatus === 'LOW_OVERLAP') {
    driftSummary = `Confluence page "${primary.title}" has weak technical overlap (${primary.overlapScore}%) with this ticket's scope.`;
  }

  return {
    driftStatus,
    driftSummary,
    lagHours: primary.deltaHours,
    overlapScore: primary.overlapScore,
    primaryDoc: primary,
    matchedDocs: scoredDocs,
  };
}

/**
 * Evaluate full engineering readiness + blast radius + cross-product spec drift for a Jira issue.
 */
export function analyzeIssueEngineering(issue = {}, neighborIssuesByKey = {}) {
  const safeComments = (issue.comments || []).filter((c) => {
    const txt = extractPlainText(c.body);
    return !txt.startsWith(SELF_COMMENT_PREFIX);
  });

  const corpusParts = [
    issue.summary || '',
    extractPlainText(issue.description),
    (issue.labels || []).join(' '),
    (issue.components || []).join(' '),
    ...safeComments.map((c) => extractPlainText(c.body)),
  ];
  const fullText = corpusParts.filter(Boolean).join('\n');
  const relatedDocs = Array.isArray(issue.relatedDocs) ? issue.relatedDocs : [];

  const gateResults = SPEC_GATES.map((gate) => {
    const matched = [];
    for (const pattern of gate.patterns) {
      const m = fullText.match(pattern);
      if (m) matched.push(m[0].slice(0, 48));
    }
    if (gate.id === 'linked_spec_rfc' && relatedDocs.length > 0) {
      matched.push(`Confluence: ${relatedDocs[0].title}`);
    }
    const passed = matched.length > 0;
    return {
      id: gate.id,
      title: gate.title,
      weight: gate.weight,
      passed,
      evidence: passed ? matched.slice(0, 2).join(' | ') : 'Missing from ticket / linked RFC',
      remediation: gate.remediation,
    };
  });

  const totalWeight = gateResults.reduce((acc, g) => acc + g.weight, 0);
  const earnedWeight = gateResults.reduce((acc, g) => acc + (g.passed ? g.weight : 0), 0);
  const readinessScore = totalWeight > 0 ? Math.round((earnedWeight / totalWeight) * 100) : 0;

  const blast = computeBlastRadius(issue, neighborIssuesByKey);
  const drift = detectSpecDrift(issue, relatedDocs);

  let devVerdict = 'READY_TO_IMPLEMENT';
  if (blast.openBlockerCount > 0) {
    devVerdict = 'BLOCKED_BY_DEPS';
  } else if (readinessScore < 65 || drift.driftStatus === 'SPEC_AHEAD') {
    devVerdict = 'NEEDS_CLARIFICATION';
  }

  const missingGates = gateResults.filter((g) => !g.passed);
  const passedGates = gateResults.filter((g) => g.passed);

  const fingerprintPayload = {
    issueKey: issue.issueKey || issue.key || 'UNKNOWN',
    summary: issue.summary || '',
    status: issue.status || '',
    readinessScore,
    devVerdict,
    blastRadiusScore: blast.blastRadiusScore,
    driftStatus: drift.driftStatus,
    openBlockerKeys: blast.upstreamBlockers.filter((b) => !b.done).map((b) => b.key).sort(),
    passedGateIds: passedGates.map((g) => g.id).sort(),
  };

  return {
    issueKey: issue.issueKey || issue.key || 'UNKNOWN',
    projectKey: issue.projectKey || '',
    summary: issue.summary || '',
    status: issue.status || 'Unknown',
    priority: issue.priority || 'Medium',
    assigneeName: issue.assigneeName || 'Unassigned',
    updated: issue.updated || '',
    readinessScore,
    devVerdict,
    passedCount: passedGates.length,
    totalGates: gateResults.length,
    gateResults,
    missingGates,
    blast,
    drift,
    teamworkGraphNodes: Number(issue.teamworkGraphNodes || 0),
    contextDigest: sha256Hex(fingerprintPayload),
    fingerprintPayload,
  };
}

/**
 * Generate a token-efficient Markdown Context Pack ready for IDE AI coding agents via Atlassian Forge MCP.
 */
export function buildCodingContextPack(analysis, mcpEndpoint = '') {
  const lines = [
    `# SpecDrift IDE Context Pack — ${analysis.issueKey}`,
    `- **Summary:** ${analysis.summary}`,
    `- **Status / Priority:** ${analysis.status} | ${analysis.priority} | Assignee: ${analysis.assigneeName}`,
    `- **Dev Readiness:** ${analysis.readinessScore}/100 (${analysis.devVerdict}) | **Blast Radius:** ${analysis.blast.blastRadiusScore}/100 (${analysis.blast.blastSeverity})`,
    `- **Spec Drift:** ${analysis.drift.driftStatus} — ${analysis.drift.driftSummary}`,
    `- **Context Digest (SHA-256):** \`${analysis.contextDigest.slice(0, 16)}\``,
  ];

  if (mcpEndpoint) {
    lines.push(`- **Live Atlassian MCP Endpoint:** ${mcpEndpoint}`);
  }

  lines.push('', '## Upstream Blockers & Downstream Blast Radius');
  if (analysis.blast.upstreamBlockers.length === 0) {
    lines.push('- Upstream Blockers: None');
  } else {
    for (const b of analysis.blast.upstreamBlockers) {
      lines.push(`- [BLOCKER hop-${b.hop}] ${b.key} (${b.status}): ${b.summary}`);
    }
  }
  if (analysis.blast.downstreamImpacted.length === 0) {
    lines.push('- Downstream Impacted Issues: None');
  } else {
    for (const d of analysis.blast.downstreamImpacted) {
      lines.push(`- [IMPACTS hop-${d.hop}] ${d.key} (${d.status}, ${d.priority}): ${d.summary}`);
    }
  }

  lines.push('', '## Matched Confluence RFCs / Technical Specs');
  if (!analysis.drift.matchedDocs || analysis.drift.matchedDocs.length === 0) {
    lines.push('- None found — confirm design assumptions before editing shared APIs.');
  } else {
    for (const doc of analysis.drift.matchedDocs.slice(0, 3)) {
      lines.push(`- **${doc.title}** (${doc.docDrift}, overlap ${doc.overlapScore}%): ${doc.excerpt}`);
    }
  }

  lines.push('', '## Engineering Spec Checklist');
  for (const g of analysis.gateResults) {
    lines.push(`- [${g.passed ? 'x' : ' '}] **${g.title}** (${g.weight} pts) — ${g.passed ? g.evidence : g.remediation}`);
  }

  return lines.join('\n');
}

/**
 * Evaluate how well active Jira issues stay synchronized with a Confluence RFC/ADR page.
 */
export function evaluateConfluenceSpecCoverage(page = {}, candidateJiraIssues = []) {
  const pageTitle = page.title || 'Untitled Spec';
  const pageText = [pageTitle, extractPlainText(page.body || page.excerpt || '')].join('\n');
  const pageKeywords = new Set(extractTechKeywords(pageText, 20));
  const pageTs = page.lastUpdated ? Date.parse(page.lastUpdated) : NaN;

  const linked = (candidateJiraIssues || []).map((issue) => {
    const issueText = [issue.summary || '', extractPlainText(issue.description)].join('\n');
    const issueKeywords = extractTechKeywords(issueText, 16);
    const shared = issueKeywords.filter((k) => pageKeywords.has(k));
    const overlapScore =
      pageKeywords.size > 0
        ? Math.min(100, Math.round((shared.length / Math.min(6, pageKeywords.size)) * 100))
        : 0;
    const issueTs = issue.updated ? Date.parse(issue.updated) : NaN;
    const deltaHours =
      !Number.isNaN(pageTs) && !Number.isNaN(issueTs)
        ? Math.round(((pageTs - issueTs) / 3600000) * 10) / 10
        : null;

    let syncStatus = 'SYNCED';
    if (deltaHours !== null && deltaHours > 24) syncStatus = 'SPEC_NEWER_THAN_TICKET';
    else if (deltaHours !== null && deltaHours < -72) syncStatus = 'TICKET_UPDATED_AFTER_SPEC';

    return {
      issueKey: issue.issueKey || issue.key || '',
      summary: issue.summary || '',
      status: issue.status || 'Unknown',
      updated: issue.updated || '',
      overlapScore,
      deltaHours,
      syncStatus,
    };
  });

  const driftingCount = linked.filter((i) => i.syncStatus !== 'SYNCED').length;
  const overallStatus =
    linked.length === 0 ? 'UNREFERENCED_SPEC' : driftingCount > 0 ? 'DRIFT_WARNING' : 'IN_SYNC';

  return {
    pageId: page.id || '',
    pageTitle,
    lastUpdated: page.lastUpdated || '',
    overallStatus,
    linkedCount: linked.length,
    driftingCount,
    linkedIssues: linked,
  };
}
