import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SELF_COMMENT_PREFIX,
  analyzeIssueEngineering,
  buildCodingContextPack,
  canonicalStringify,
  computeBlastRadius,
  detectSpecDrift,
  evaluateConfluenceSpecCoverage,
  sha256Hex,
} from '../src/specEngine.js';

test('well-specified Jira issue with synced RFC scores high and READY_TO_IMPLEMENT', () => {
  const issue = {
    issueKey: 'ENG-101',
    projectKey: 'ENG',
    summary: 'Add idempotent webhook retry queue for billing API',
    status: 'In Progress',
    priority: 'High',
    assigneeName: 'Alice Chen',
    updated: '2026-12-14T10:00:00.000Z',
    description: {
      type: 'doc',
      version: 1,
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text:
                'Acceptance Criteria: Given a failing webhook endpoint, when HTTP 500 occurs, then retry with exponential backoff. ' +
                'API Endpoint POST /v2/webhooks/replay JSON schema payload contract documented in RFC-14. ' +
                'Edge cases: handle timeout, idempotency key deduplication, and 429 rate limit. ' +
                'Test Plan: add unit test and integration test coverage for replay worker. ' +
                'Rollout: ship behind feature flag with telemetry latency alert.',
            },
          ],
        },
      ],
    },
    relatedDocs: [
      {
        id: 'rfc-14',
        title: 'RFC-14: Billing API Idempotent Webhook Retry Queue Architecture',
        lastUpdated: '2026-12-14T09:00:00.000Z',
        excerpt: 'Defines POST /v2/webhooks/replay JSON payload schema, idempotency keys, and exponential backoff.',
        url: '/wiki/spaces/ENG/pages/rfc-14',
      },
    ],
    issuelinks: [],
    comments: [],
  };

  const result = analyzeIssueEngineering(issue, {});
  assert.equal(result.readinessScore, 100);
  assert.equal(result.devVerdict, 'READY_TO_IMPLEMENT');
  assert.equal(result.drift.driftStatus, 'SYNCED');
  assert.equal(result.missingGates.length, 0);

  const pack = buildCodingContextPack(result, 'https://mcp.atlassian.com/forge/demo-id');
  assert.match(pack, /SpecDrift IDE Context Pack — ENG-101/);
  assert.match(pack, /READY_TO_IMPLEMENT/);
});

test('multi-hop BFS blast radius detects open upstream blockers and depth-2 downstream impact', () => {
  const root = {
    issueKey: 'PLAT-10',
    summary: 'Migrate OAuth token schema to v3',
    priority: 'Highest',
    components: ['auth-core', 'api-gateway'],
    issuelinks: [
      {
        type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
        inwardIssue: {
          key: 'PLAT-5',
          fields: { summary: 'Provision KMS signing key', status: { name: 'To Do', statusCategory: { key: 'new' } }, priority: { name: 'High' } },
        },
      },
      {
        type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
        outwardIssue: {
          key: 'PLAT-11',
          fields: { summary: 'Update mobile SDK login', status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } }, priority: { name: 'High' } },
        },
      },
    ],
  };

  const neighbors = {
    'PLAT-11': {
      issueKey: 'PLAT-11',
      issuelinks: [
        {
          type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
          outwardIssue: {
            key: 'PLAT-12',
            fields: { summary: 'Release iOS 4.2 checkout', status: { name: 'To Do', statusCategory: { key: 'new' } }, priority: { name: 'Highest' } },
          },
        },
      ],
    },
  };

  const blast = computeBlastRadius(root, neighbors);
  assert.equal(blast.openBlockerCount, 1);
  assert.equal(blast.downstreamImpactCount, 2);
  assert.equal(blast.transitiveHop2Count, 1);
  assert.ok(blast.blastRadiusScore >= 75, `Expected CRITICAL blast radius >= 75, got ${blast.blastRadiusScore}`);
  assert.equal(blast.blastSeverity, 'CRITICAL');

  const analysis = analyzeIssueEngineering(root, neighbors);
  assert.equal(analysis.devVerdict, 'BLOCKED_BY_DEPS');
});

test('detectSpecDrift flags SPEC_AHEAD when Confluence RFC is updated after Jira issue', () => {
  const issue = {
    summary: 'GraphQL pagination cursor support',
    description: 'Support relay cursor pagination on orders query.',
    updated: '2026-12-01T10:00:00.000Z',
  };
  const docs = [
    {
      id: '9001',
      title: 'GraphQL Pagination Cursor Spec',
      lastUpdated: '2026-12-10T10:00:00.000Z',
      excerpt: 'Relay cursor pagination contract for GraphQL orders query.',
    },
  ];
  const drift = detectSpecDrift(issue, docs);
  assert.equal(drift.driftStatus, 'SPEC_AHEAD');
  assert.ok(drift.lagHours > 24);
});

test('self-posted SpecDrift checklist comments do not inflate engineering readiness score', () => {
  const sparseIssue = {
    issueKey: 'ENG-77',
    summary: 'Refactor cache layer',
    description: 'Make cache faster.',
    comments: [
      {
        author: 'SpecDrift',
        body:
          `${SELF_COMMENT_PREFIX}\nMissing Acceptance Criteria, API schema contract, edge cases, unit test plan, feature flag rollback, RFC.`,
      },
    ],
  };

  const result = analyzeIssueEngineering(sparseIssue, {});
  assert.equal(result.readinessScore, 0);
  assert.equal(result.devVerdict, 'NEEDS_CLARIFICATION');
});

test('canonicalStringify produces identical SHA-256 hash regardless of object key order', () => {
  const a = { z: 1, a: { c: 'x', b: 'y' } };
  const b = { a: { b: 'y', c: 'x' }, z: 1 };
  assert.equal(canonicalStringify(a), canonicalStringify(b));
  assert.equal(sha256Hex(a), sha256Hex(b));
});

test('evaluateConfluenceSpecCoverage identifies drifting Jira tickets linked to a Confluence RFC', () => {
  const page = {
    id: '555',
    title: 'Payments Ledger Idempotency RFC',
    body: '<p>Payments ledger idempotency key schema and retry policy.</p>',
    lastUpdated: '2026-12-14T12:00:00.000Z',
  };
  const jiraIssues = [
    {
      issueKey: 'PAY-1',
      summary: 'Implement payments ledger idempotency key',
      status: 'In Progress',
      updated: '2026-12-10T12:00:00.000Z',
    },
    {
      issueKey: 'PAY-2',
      summary: 'Add payments ledger retry metrics',
      status: 'To Do',
      updated: '2026-12-14T10:00:00.000Z',
    },
  ];
  const cov = evaluateConfluenceSpecCoverage(page, jiraIssues);
  assert.equal(cov.overallStatus, 'DRIFT_WARNING');
  assert.equal(cov.linkedCount, 2);
  assert.equal(cov.driftingCount, 1);
  assert.equal(cov.linkedIssues[0].syncStatus, 'SPEC_NEWER_THAN_TICKET');
  assert.equal(cov.linkedIssues[1].syncStatus, 'SYNCED');
});

test('computeBlastRadius safely handles cyclic Jira issue links without infinite loops or duplicates', () => {
  const root = {
    issueKey: 'CYC-1',
    summary: 'Core event bus schema change',
    issuelinks: [
      {
        type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
        outwardIssue: {
          key: 'CYC-2',
          fields: { summary: 'Consumer service', status: { name: 'In Progress' }, priority: { name: 'High' } },
        },
      },
    ],
  };
  const neighbors = {
    'CYC-2': {
      issueKey: 'CYC-2',
      issuelinks: [
        {
          type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
          outwardIssue: {
            key: 'CYC-1',
            fields: { summary: 'Core event bus schema change', status: { name: 'To Do' } },
          },
        },
        {
          type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
          outwardIssue: {
            key: 'CYC-3',
            fields: { summary: 'Analytics pipeline', status: { name: 'To Do' }, priority: { name: 'Medium' } },
          },
        },
      ],
    },
  };

  const blast = computeBlastRadius(root, neighbors);
  assert.equal(blast.downstreamImpactCount, 2);
  assert.deepEqual(
    blast.downstreamImpacted.map((d) => d.key),
    ['CYC-2', 'CYC-3']
  );
  assert.equal(blast.transitiveHop2Count, 1);
});

test('detectSpecDrift flags TICKET_DRIFTED when Jira ticket changes >72h after Confluence RFC', () => {
  const issue = {
    summary: 'Billing invoice PDF generator',
    description: 'Updated invoice tax rounding rules for EU VAT.',
    updated: '2026-12-14T12:00:00.000Z',
  };
  const docs = [
    {
      id: '8801',
      title: 'Billing Invoice PDF Generator Spec',
      lastUpdated: '2026-12-01T12:00:00.000Z',
      excerpt: 'Billing invoice PDF generator tax calculation specification.',
    },
  ];
  const drift = detectSpecDrift(issue, docs);
  assert.equal(drift.driftStatus, 'TICKET_DRIFTED');
  assert.ok(drift.lagHours < -72);
});

test('detectSpecDrift returns NO_LINKED_SPEC gracefully when Confluence returns zero pages', () => {
  const drift = detectSpecDrift({ summary: 'Standalone UI tweak' }, []);
  assert.equal(drift.driftStatus, 'NO_LINKED_SPEC');
  assert.equal(drift.overlapScore, 0);
  assert.equal(drift.primaryDoc, null);
});

test('evaluateConfluenceSpecCoverage handles unreferenced Confluence specs cleanly', () => {
  const cov = evaluateConfluenceSpecCoverage(
    { id: '999', title: 'Draft Future Architecture RFC', body: '<p>Proposed architecture</p>' },
    []
  );
  assert.equal(cov.overallStatus, 'UNREFERENCED_SPEC');
  assert.equal(cov.linkedCount, 0);
  assert.equal(cov.driftingCount, 0);
});
