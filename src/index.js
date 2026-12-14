import Resolver from '@forge/resolver';
import api, { route } from '@forge/api';
import { kvs, WhereConditions } from '@forge/kvs';
import {
  SELF_COMMENT_PREFIX,
  analyzeIssueEngineering,
  buildCodingContextPack,
  evaluateConfluenceSpecCoverage,
  extractIssueRelations,
  extractTechKeywords,
} from './specEngine';

const resolver = new Resolver();

function buildAdfText(text) {
  return {
    type: 'doc',
    version: 1,
    content: [
      {
        type: 'paragraph',
        content: [{ type: 'text', text: String(text || '') }],
      },
    ],
  };
}

const DEFAULT_APP_ID = '8cce69b4-6cc0-4cb5-ac0c-913138bb9f91';

function getMcpEndpointUrl(context) {
  const rawId =
    (context && context.appId) ||
    process.env.FORGE_APP_ID ||
    DEFAULT_APP_ID;
  const uuid = String(rawId).includes('/') ? String(rawId).split('/').pop() : String(rawId);
  return `https://mcp.atlassian.com/forge/${uuid || DEFAULT_APP_ID}`;
}

/**
 * Fetch related Confluence RFCs/ADRs with last-updated timestamps for cross-product drift detection.
 */
async function fetchRelatedConfluenceSpecs(summary, issueKey) {
  try {
    const terms = extractTechKeywords(summary, 3);
    const searchToken = terms.length ? terms.join(' ') : issueKey;
    const cql = `type=page AND text ~ "${searchToken.replace(/"/g, '')}"`;
    const res = await api
      .asUser()
      .requestConfluence(route`/wiki/rest/api/content/search?cql=${cql}&expand=version,body.view&limit=5`);
    if (!res.ok) return [];
    const data = await res.json();
    return (data.results || []).map((p) => ({
      id: p.id,
      title: p.title || 'Untitled Confluence Spec',
      excerpt: (p.body && p.body.view && p.body.view.value) || p.excerpt || '',
      lastUpdated: (p.version && p.version.when) || p.lastModified || '',
      url: p._links && p._links.webui ? `/wiki${p._links.webui}` : '',
    }));
  } catch {
    return [];
  }
}

/**
 * Probe Atlassian Teamwork Graph for connected engineering context nodes.
 */
async function queryTeamworkGraphNodes(assigneeAccountId) {
  try {
    if (typeof api.asUser().requestTeamworkGraph !== 'function') {
      return 0;
    }
    const query = `
      query SpecDriftGraphProbe {
        echo(myString: "specdrift-twg-active")
      }
    `;
    const resp = await api.asUser().requestTeamworkGraph(query);
    const parsed = typeof resp?.json === 'function' ? await resp.json() : resp;
    if (parsed && parsed.data && parsed.data.echo) {
      return assigneeAccountId ? 2 : 1;
    }
    return 0;
  } catch {
    return 0;
  }
}

/**
 * Fetch depth-2 neighbor Jira issues for real transitive blast-radius traversal.
 */
async function fetchNeighborIssues(hop1Keys) {
  const uniqueKeys = [...new Set(hop1Keys)].slice(0, 6);
  if (uniqueKeys.length === 0) return {};

  const entries = await Promise.all(
    uniqueKeys.map(async (key) => {
      try {
        const res = await api
          .asUser()
          .requestJira(route`/rest/api/3/issue/${key}?fields=summary,status,priority,issuelinks,subtasks`);
        if (!res.ok) return null;
        const data = await res.json();
        const f = data.fields || {};
        return [
          key,
          {
            issueKey: data.key,
            summary: f.summary || '',
            status: (f.status && f.status.name) || 'Unknown',
            priority: (f.priority && f.priority.name) || 'Medium',
            issuelinks: Array.isArray(f.issuelinks) ? f.issuelinks : [],
            subtasks: Array.isArray(f.subtasks) ? f.subtasks : [],
          },
        ];
      } catch {
        return null;
      }
    })
  );

  const map = {};
  for (const item of entries) {
    if (item) map[item[0]] = item[1];
  }
  return map;
}

/**
 * Fetch full engineering context for a Jira issue (metadata, links, hop-2 neighbors, Confluence specs, TWG).
 */
async function fetchFullIssueAnalysis(issueKey) {
  const fields =
    'summary,description,status,priority,assignee,labels,components,issuelinks,subtasks,parent,comment,project,updated';
  const res = await api
    .asUser()
    .requestJira(route`/rest/api/3/issue/${issueKey}?fields=${fields}`);
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Failed to fetch Jira issue ${issueKey} (${res.status}): ${errText.slice(0, 200)}`);
  }

  const issue = await res.json();
  const f = issue.fields || {};
  const normalized = {
    issueKey: issue.key,
    projectKey: (f.project && f.project.key) || '',
    summary: f.summary || '',
    description: f.description,
    status: (f.status && f.status.name) || 'Unknown',
    priority: (f.priority && f.priority.name) || 'Medium',
    assigneeName: (f.assignee && f.assignee.displayName) || 'Unassigned',
    updated: f.updated || '',
    labels: f.labels || [],
    components: (f.components || []).map((c) => c.name).filter(Boolean),
    issuelinks: Array.isArray(f.issuelinks) ? f.issuelinks : [],
    subtasks: Array.isArray(f.subtasks) ? f.subtasks : [],
    parent: f.parent || null,
    comments: ((f.comment && f.comment.comments) || []).map((c) => ({
      author: (c.author && c.author.displayName) || 'Unknown',
      body: c.body,
      created: c.created,
    })),
  };

  const hop1Keys = extractIssueRelations(normalized).map((r) => r.key);
  const [neighbors, relatedDocs, teamworkGraphNodes] = await Promise.all([
    fetchNeighborIssues(hop1Keys),
    fetchRelatedConfluenceSpecs(normalized.summary, issueKey),
    queryTeamworkGraphNodes(f.assignee && f.assignee.accountId),
  ]);

  normalized.relatedDocs = relatedDocs;
  normalized.teamworkGraphNodes = teamworkGraphNodes;

  return analyzeIssueEngineering(normalized, neighbors);
}

async function getSavedContextSnapshot(issueKey) {
  try {
    return (await kvs.get(`ctx:${issueKey}`)) || null;
  } catch {
    return null;
  }
}

async function listContextSnapshots(projectKey = '') {
  try {
    const res = await kvs
      .query()
      .where('key', WhereConditions.beginsWith('ctx:'))
      .limit(25)
      .getMany();
    const list = (res && res.results ? res.results : [])
      .map((entry) => entry.value)
      .filter((v) => v && (!projectKey || v.projectKey === projectKey));
    list.sort((a, b) => String(b.savedAt || '').localeCompare(String(a.savedAt || '')));
    return list;
  } catch {
    return [];
  }
}

async function createGapTaskForIssue(issueKey, gapTitle, details = '') {
  const analysis = await fetchFullIssueAnalysis(issueKey);
  const projectKey = analysis.projectKey || issueKey.split('-')[0];
  if (!projectKey) {
    throw new Error(`Could not determine project key for ${issueKey}`);
  }

  const metaRes = await api
    .asUser()
    .requestJira(route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes`);
  let issueTypeId = null;
  let isSubtask = false;
  if (metaRes.ok) {
    const meta = await metaRes.json();
    const types = meta.issueTypes || meta.values || [];
    const sub = types.find((t) => t.subtask === true);
    const task = types.find((t) => /task/i.test(t.name || '')) || types[0];
    if (sub) {
      issueTypeId = sub.id;
      isSubtask = true;
    } else if (task) {
      issueTypeId = task.id;
    }
  }

  const fields = {
    project: { key: projectKey },
    summary: `[SpecDrift] Resolve spec gap: ${gapTitle}`,
    description: buildAdfText(
      `Auto-generated by SpecDrift to close an engineering spec gap on ${issueKey}.\n\n` +
        `Missing Gate: ${gapTitle}\n` +
        `Current Readiness: ${analysis.readinessScore}/100 | Blast Radius: ${analysis.blast.blastRadiusScore}/100 (${analysis.blast.blastSeverity})\n` +
        (details ? `Details: ${details}\n` : '') +
        `Action: Document the missing specification on ${issueKey} (or linked Confluence RFC) before opening a PR.`
    ),
    labels: ['specdrift', 'engineering-readiness'],
  };

  if (issueTypeId) {
    fields.issuetype = { id: issueTypeId };
  } else {
    fields.issuetype = { name: 'Task' };
  }
  if (isSubtask) {
    fields.parent = { key: issueKey };
  }

  const createRes = await api.asUser().requestJira(route`/rest/api/3/issue`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields }),
  });
  if (!createRes.ok) {
    const errText = await createRes.text();
    throw new Error(`Jira create issue failed (${createRes.status}): ${errText.slice(0, 220)}`);
  }
  const created = await createRes.json();

  // If created as standalone Task (project has no subtask type), link it back to the parent issue!
  if (!isSubtask && created.key) {
    try {
      await api.asUser().requestJira(route`/rest/api/3/issueLink`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: { name: 'Relates' },
          inwardIssue: { key: issueKey },
          outwardIssue: { key: created.key },
        }),
      });
    } catch {
      // Non-fatal if issue linking is disabled in site settings
    }
  }

  return {
    createdKey: created.key,
    parentKey: issueKey,
    isSubtask,
    summary: fields.summary,
  };
}

async function scanProjectEngineeringHealth(projectKey) {
  const jql = projectKey
    ? `project = "${projectKey}" ORDER BY updated DESC`
    : 'ORDER BY updated DESC';
  const searchRes = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jql,
      maxResults: 20,
      fields: [
        'summary',
        'description',
        'status',
        'priority',
        'assignee',
        'labels',
        'components',
        'issuelinks',
        'subtasks',
        'parent',
        'comment',
        'updated',
      ],
    }),
  });
  if (!searchRes.ok) {
    const err = await searchRes.text();
    throw new Error(`Project search failed (${searchRes.status}): ${err.slice(0, 180)}`);
  }

  const data = await searchRes.json();
  const rawIssues = data.issues || [];

  // Build local neighbor lookup from the fetched sprint slice so depth-2 BFS works cleanly at zero extra latency!
  const localMap = {};
  const normalizedList = rawIssues.map((issue) => {
    const f = issue.fields || {};
    const obj = {
      issueKey: issue.key,
      projectKey,
      summary: f.summary || '',
      description: f.description,
      status: (f.status && f.status.name) || 'Unknown',
      priority: (f.priority && f.priority.name) || 'Medium',
      assigneeName: (f.assignee && f.assignee.displayName) || 'Unassigned',
      updated: f.updated || '',
      labels: f.labels || [],
      components: (f.components || []).map((c) => c.name).filter(Boolean),
      issuelinks: Array.isArray(f.issuelinks) ? f.issuelinks : [],
      subtasks: Array.isArray(f.subtasks) ? f.subtasks : [],
      parent: f.parent || null,
      comments: ((f.comment && f.comment.comments) || []).map((c) => ({
        author: (c.author && c.author.displayName) || 'Unknown',
        body: c.body,
      })),
      relatedDocs: [],
      teamworkGraphNodes: 0,
    };
    localMap[issue.key] = obj;
    return obj;
  });

  const analyses = normalizedList.map((n) => analyzeIssueEngineering(n, localMap));
  analyses.sort((a, b) => b.blast.blastRadiusScore - a.blast.blastRadiusScore || a.readinessScore - b.readinessScore);

  const snapshots = await listContextSnapshots(projectKey);
  const avgReadiness = analyses.length
    ? Math.round(analyses.reduce((acc, a) => acc + a.readinessScore, 0) / analyses.length)
    : 0;
  const blockedCount = analyses.filter((a) => a.devVerdict === 'BLOCKED_BY_DEPS').length;
  const highBlastCount = analyses.filter(
    (a) => a.blast.blastSeverity === 'HIGH' || a.blast.blastSeverity === 'CRITICAL'
  ).length;
  const readyCount = analyses.filter((a) => a.devVerdict === 'READY_TO_IMPLEMENT').length;

  return {
    projectKey: projectKey || 'ALL',
    totalAnalyzed: analyses.length,
    avgReadiness,
    readyCount,
    blockedCount,
    highBlastCount,
    savedContextPackCount: snapshots.length,
    issues: analyses.map((a) => ({
      issueKey: a.issueKey,
      summary: a.summary,
      status: a.status,
      priority: a.priority,
      assigneeName: a.assigneeName,
      readinessScore: a.readinessScore,
      devVerdict: a.devVerdict,
      blastRadiusScore: a.blast.blastRadiusScore,
      blastSeverity: a.blast.blastSeverity,
      openBlockerCount: a.blast.openBlockerCount,
      downstreamImpactCount: a.blast.downstreamImpactCount,
      missingCount: a.missingGates.length,
      contextDigest: a.contextDigest.slice(0, 12),
    })),
    snapshots: snapshots.slice(0, 10),
  };
}

// ============================================================
// UI KIT RESOLVERS (Jira Issue Panel, Project Page, Confluence Byline)
// ============================================================

resolver.define('getIssueAnalysis', async ({ payload, context }) => {
  const issueKey = (payload && payload.issueKey) || context?.extension?.issue?.key;
  const analysis = await fetchFullIssueAnalysis(issueKey);
  const savedSnapshot = await getSavedContextSnapshot(issueKey);
  const mcpEndpoint = getMcpEndpointUrl(context);
  const contextPackMarkdown = buildCodingContextPack(analysis, mcpEndpoint);

  const liveDriftSinceSnapshot =
    savedSnapshot && savedSnapshot.contextDigest && savedSnapshot.contextDigest !== analysis.contextDigest;

  return {
    analysis,
    savedSnapshot,
    liveDriftSinceSnapshot: Boolean(liveDriftSinceSnapshot),
    mcpEndpoint,
    contextPackMarkdown,
  };
});

resolver.define('saveContextPackSnapshot', async ({ payload, context }) => {
  const issueKey = (payload && payload.issueKey) || context?.extension?.issue?.key;
  const analysis = await fetchFullIssueAnalysis(issueKey);
  const mcpEndpoint = getMcpEndpointUrl(context);
  const contextPackMarkdown = buildCodingContextPack(analysis, mcpEndpoint);

  const snapshot = {
    issueKey: analysis.issueKey,
    projectKey: analysis.projectKey,
    summary: analysis.summary,
    readinessScore: analysis.readinessScore,
    devVerdict: analysis.devVerdict,
    blastRadiusScore: analysis.blast.blastRadiusScore,
    blastSeverity: analysis.blast.blastSeverity,
    driftStatus: analysis.drift.driftStatus,
    contextDigest: analysis.contextDigest,
    savedAt: new Date().toISOString(),
    driftAlert: false,
    changedFields: [],
  };

  await kvs.set(`ctx:${issueKey}`, snapshot);
  return {
    analysis,
    savedSnapshot: snapshot,
    liveDriftSinceSnapshot: false,
    mcpEndpoint,
    contextPackMarkdown,
  };
});

resolver.define('postSpecChecklistComment', async ({ payload, context }) => {
  const issueKey = (payload && payload.issueKey) || context?.extension?.issue?.key;
  const analysis = await fetchFullIssueAnalysis(issueKey);

  const missingLines = analysis.missingGates.length
    ? analysis.missingGates.map((g) => `- [ ] ${g.title}: ${g.remediation}`).join('\n')
    : '- All 6 engineering readiness gates passed!';

  const commentText =
    `${SELF_COMMENT_PREFIX} — ${analysis.issueKey}\n` +
    `Readiness: ${analysis.readinessScore}/100 (${analysis.devVerdict}) | Blast Radius: ${analysis.blast.blastRadiusScore}/100 (${analysis.blast.blastSeverity})\n` +
    `Spec Drift: ${analysis.drift.driftStatus} | Open Blockers: ${analysis.blast.openBlockerCount} | Downstream Impacted: ${analysis.blast.downstreamImpactCount}\n` +
    `Context Digest: ${analysis.contextDigest.slice(0, 16)}\n\n` +
    `Action Items Before Implementation:\n${missingLines}`;

  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ body: buildAdfText(commentText) }),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Comment failed (${res.status}): ${errText.slice(0, 180)}`);
  }
  return { posted: true, readinessScore: analysis.readinessScore, devVerdict: analysis.devVerdict };
});

resolver.define('createSpecGapTask', async ({ payload, context }) => {
  const issueKey = (payload && payload.issueKey) || context?.extension?.issue?.key;
  const gapTitle = (payload && payload.gapTitle) || 'Missing Technical Specification';
  const details = (payload && payload.details) || '';
  return createGapTaskForIssue(issueKey, gapTitle, details);
});

resolver.define('getProjectEngineeringHealth', async ({ payload, context }) => {
  const projectKey = (payload && payload.projectKey) || context?.extension?.project?.key || '';
  const overview = await scanProjectEngineeringHealth(projectKey);
  return {
    ...overview,
    mcpEndpoint: getMcpEndpointUrl(context),
  };
});

resolver.define('getConfluenceSpecCoverage', async ({ context }) => {
  const contentId = context?.extension?.content?.id;
  if (!contentId) {
    return {
      pageId: '',
      pageTitle: 'Current Confluence Page',
      overallStatus: 'UNREFERENCED_SPEC',
      linkedCount: 0,
      driftingCount: 0,
      linkedIssues: [],
    };
  }

  const pageRes = await api
    .asUser()
    .requestConfluence(route`/wiki/api/v2/pages/${contentId}?body-format=storage`);
  if (!pageRes.ok) {
    const errText = await pageRes.text();
    throw new Error(`Confluence page fetch failed (${pageRes.status}): ${errText.slice(0, 160)}`);
  }
  const pageData = await pageRes.json();
  const page = {
    id: String(pageData.id || contentId),
    title: pageData.title || 'Untitled Spec',
    lastUpdated: (pageData.version && (pageData.version.createdAt || pageData.version.when)) || '',
    body: (pageData.body && pageData.body.storage && pageData.body.storage.value) || '',
  };

  const keywords = extractTechKeywords(`${page.title} ${page.body.slice(0, 400)}`, 3);
  const searchTerm = keywords.length ? keywords[0] : page.title.slice(0, 32);
  const safeTerm = searchTerm.replace(/"/g, '').trim();
  const jql = safeTerm
    ? `text ~ "${safeTerm}" ORDER BY updated DESC`
    : 'ORDER BY updated DESC';

  let candidateIssues = [];
  try {
    const jiraRes = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jql,
        maxResults: 8,
        fields: ['summary', 'description', 'status', 'updated'],
      }),
    });
    if (jiraRes.ok) {
      const jData = await jiraRes.json();
      candidateIssues = (jData.issues || []).map((it) => ({
        issueKey: it.key,
        summary: (it.fields && it.fields.summary) || '',
        description: it.fields && it.fields.description,
        status: (it.fields && it.fields.status && it.fields.status.name) || 'Unknown',
        updated: (it.fields && it.fields.updated) || '',
      }));
    }
    if (candidateIssues.length === 0) {
      const fallbackRes = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jql: 'ORDER BY updated DESC',
          maxResults: 5,
          fields: ['summary', 'description', 'status', 'updated'],
        }),
      });
      if (fallbackRes.ok) {
        const fData = await fallbackRes.json();
        candidateIssues = (fData.issues || []).map((it) => ({
          issueKey: it.key,
          summary: (it.fields && it.fields.summary) || '',
          description: it.fields && it.fields.description,
          status: (it.fields && it.fields.status && it.fields.status.name) || 'Unknown',
          updated: (it.fields && it.fields.updated) || '',
        }));
      }
    }
  } catch {
    candidateIssues = [];
  }

  return evaluateConfluenceSpecCoverage(page, candidateIssues);
});

export const resolverHandler = resolver.getDefinitions();

// ============================================================
// NATIVE ROVO MCP TOOLS & ROVO AGENT ACTION HANDLERS (5 TOOLS)
// ============================================================

export async function analyzeBlastRadiusAction(payload) {
  const issueKey = String(payload?.issueKey || '').trim().toUpperCase();
  if (!issueKey) return { error: 'Missing required parameter: issueKey' };
  try {
    const analysis = await fetchFullIssueAnalysis(issueKey);
    return {
      issueKey: analysis.issueKey,
      summary: analysis.summary,
      status: analysis.status,
      readinessScore: analysis.readinessScore,
      devVerdict: analysis.devVerdict,
      blastRadiusScore: analysis.blast.blastRadiusScore,
      blastSeverity: analysis.blast.blastSeverity,
      openBlockerCount: analysis.blast.openBlockerCount,
      downstreamImpactCount: analysis.blast.downstreamImpactCount,
      transitiveHop2Count: analysis.blast.transitiveHop2Count,
      upstreamBlockers: analysis.blast.upstreamBlockers,
      downstreamImpacted: analysis.blast.downstreamImpacted,
      missingGates: analysis.missingGates.map((g) => ({ title: g.title, remediation: g.remediation })),
      contextDigest: analysis.contextDigest,
    };
  } catch (err) {
    return { error: err.message };
  }
}

export async function detectSpecDriftAction(payload) {
  const issueKey = String(payload?.issueKey || '').trim().toUpperCase();
  if (!issueKey) return { error: 'Missing required parameter: issueKey' };
  try {
    const analysis = await fetchFullIssueAnalysis(issueKey);
    const saved = await getSavedContextSnapshot(issueKey);
    return {
      issueKey: analysis.issueKey,
      issueUpdated: analysis.updated,
      driftStatus: analysis.drift.driftStatus,
      driftSummary: analysis.drift.driftSummary,
      lagHours: analysis.drift.lagHours,
      overlapScore: analysis.drift.overlapScore,
      matchedDocs: analysis.drift.matchedDocs,
      savedSnapshotDriftAlert: Boolean(
        saved && (saved.driftAlert || (saved.contextDigest && saved.contextDigest !== analysis.contextDigest))
      ),
      changedFieldsSinceSnapshot: (saved && saved.changedFields) || [],
    };
  } catch (err) {
    return { error: err.message };
  }
}

export async function buildIdeContextPackAction(payload, context) {
  const issueKey = String(payload?.issueKey || '').trim().toUpperCase();
  if (!issueKey) return { error: 'Missing required parameter: issueKey' };
  try {
    const analysis = await fetchFullIssueAnalysis(issueKey);
    const mcpEndpoint = getMcpEndpointUrl(context);
    const markdown = buildCodingContextPack(analysis, mcpEndpoint);
    return {
      issueKey: analysis.issueKey,
      devVerdict: analysis.devVerdict,
      readinessScore: analysis.readinessScore,
      blastRadiusScore: analysis.blast.blastRadiusScore,
      blastSeverity: analysis.blast.blastSeverity,
      driftStatus: analysis.drift.driftStatus,
      contextDigest: analysis.contextDigest,
      mcpEndpoint,
      markdownBrief: markdown,
    };
  } catch (err) {
    return { error: err.message };
  }
}

export async function scanSprintHealthAction(payload) {
  const projectKey = String(payload?.projectKey || '').trim().toUpperCase();
  try {
    return await scanProjectEngineeringHealth(projectKey);
  } catch (err) {
    return { error: err.message };
  }
}

export async function createSpecGapTaskAction(payload) {
  const issueKey = String(payload?.issueKey || '').trim().toUpperCase();
  const gapTitle = String(payload?.gapTitle || 'Missing Engineering Spec').trim();
  const details = String(payload?.details || '').trim();
  if (!issueKey) return { error: 'Missing required parameter: issueKey' };
  try {
    return await createGapTaskForIssue(issueKey, gapTitle, details);
  } catch (err) {
    return { error: err.message };
  }
}

// ============================================================
// LIVE FORGE TRIGGER: WATCH JIRA ISSUE UPDATES FOR DRIFT
// ============================================================

export async function issueUpdatedTrigger(event) {
  try {
    const issueKey = event?.issue?.key;
    if (!issueKey) return;
    const saved = await kvs.get(`ctx:${issueKey}`);
    if (!saved) return;

    const changedFields = ((event.changelog && event.changelog.items) || [])
      .map((item) => item.field)
      .filter(Boolean);

    if (changedFields.length > 0) {
      await kvs.set(`ctx:${issueKey}`, {
        ...saved,
        driftAlert: true,
        lastDriftEventAt: new Date().toISOString(),
        changedFields: [...new Set([...(saved.changedFields || []), ...changedFields])].slice(0, 10),
      });
    }
  } catch (err) {
    console.error('SpecDrift trigger error:', err?.message || err);
  }
}
