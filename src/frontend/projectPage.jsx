import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  ButtonGroup,
  CodeBlock,
  DynamicTable,
  Heading,
  Inline,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Text,
} from '@forge/react';
import { invoke } from '@forge/bridge';

function verdictAppearance(v) {
  if (v === 'READY_TO_IMPLEMENT') return 'success';
  if (v === 'BLOCKED_BY_DEPS') return 'removed';
  return 'moved';
}

function blastAppearance(s) {
  if (s === 'CRITICAL' || s === 'HIGH') return 'removed';
  if (s === 'MODERATE') return 'moved';
  return 'success';
}

const App = () => {
  const [overview, setOverview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('ALL');
  const [showMcpConfig, setShowMcpConfig] = useState(false);
  const [showJsonExport, setShowJsonExport] = useState(false);
  const [error, setError] = useState(null);

  const loadOverview = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await invoke('getProjectEngineeringHealth', {});
      setOverview(res);
    } catch (e) {
      setError(e?.message || 'Failed to scan project engineering health.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadOverview();
  }, []);

  if (loading) {
    return (
      <Inline space="space.100" alignBlock="center">
        <Spinner size="large" />
        <Text>Scanning sprint dependency graph & spec readiness...</Text>
      </Inline>
    );
  }

  if (error || !overview) {
    return (
      <SectionMessage appearance="error" title="SpecDrift Engineering Hub Error">
        <Text>{error || 'Unable to load project overview.'}</Text>
      </SectionMessage>
    );
  }

  const filteredIssues = (overview.issues || []).filter((item) => {
    if (filter === 'BLOCKED') return item.devVerdict === 'BLOCKED_BY_DEPS';
    if (filter === 'HIGH_BLAST') return item.blastSeverity === 'HIGH' || item.blastSeverity === 'CRITICAL';
    if (filter === 'READY') return item.devVerdict === 'READY_TO_IMPLEMENT';
    return true;
  });

  const mcpSnippet = JSON.stringify(
    {
      mcpServers: {
        specdrift: {
          url: overview.mcpEndpoint,
          transport: 'streamable-http',
        },
      },
    },
    null,
    2
  );

  const head = {
    cells: [
      { key: 'key', content: 'Issue' },
      { key: 'summary', content: 'Summary' },
      { key: 'readiness', content: 'Spec Readiness' },
      { key: 'blast', content: 'Blast Radius' },
      { key: 'verdict', content: 'Dev Verdict' },
      { key: 'deps', content: 'Blockers / Impact' },
    ],
  };

  const rows = filteredIssues.map((it) => ({
    key: it.issueKey,
    cells: [
      { key: 'key', content: <Lozenge appearance="inprogress">{it.issueKey}</Lozenge> },
      { key: 'summary', content: it.summary.slice(0, 64) },
      { key: 'readiness', content: `${it.readinessScore}/100` },
      {
        key: 'blast',
        content: (
          <Lozenge appearance={blastAppearance(it.blastSeverity)}>
            {it.blastRadiusScore}/100 {it.blastSeverity}
          </Lozenge>
        ),
      },
      {
        key: 'verdict',
        content: (
          <Lozenge appearance={verdictAppearance(it.devVerdict)}>
            {it.devVerdict.replace(/_/g, ' ')}
          </Lozenge>
        ),
      },
      {
        key: 'deps',
        content: `${it.openBlockerCount} blockers / ${it.downstreamImpactCount} impacted`,
      },
    ],
  }));

  return (
    <Stack space="space.250">
      <Inline spread="space-between" alignBlock="center">
        <Stack space="space.050">
          <Heading as="h2">SpecDrift Engineering Hub — {overview.projectKey}</Heading>
          <Text>
            Live dependency blast-radius hotspots, engineering spec completeness, and IDE Atlassian Forge MCP context server.
          </Text>
        </Stack>
        <ButtonGroup>
          <Button appearance="primary" onClick={() => setShowMcpConfig((v) => !v)}>
            {showMcpConfig ? 'Hide IDE MCP Setup' : 'Connect IDE (MCP Config)'}
          </Button>
          <Button appearance="default" onClick={() => setShowJsonExport((v) => !v)}>
            {showJsonExport ? 'Hide Sprint JSON' : 'Export Sprint Brief'}
          </Button>
          <Button appearance="subtle" onClick={loadOverview}>
            Rescan Sprint
          </Button>
        </ButtonGroup>
      </Inline>

      <Inline space="space.200">
        <Box padding="space.150" backgroundColor="elevation.surface.sunken">
          <Stack space="space.050">
            <Text>Issues Analyzed</Text>
            <Heading as="h3">{overview.totalAnalyzed}</Heading>
          </Stack>
        </Box>
        <Box padding="space.150" backgroundColor="elevation.surface.sunken">
          <Stack space="space.050">
            <Text>Mean Spec Readiness</Text>
            <Heading as="h3">{overview.avgReadiness}/100</Heading>
          </Stack>
        </Box>
        <Box padding="space.150" backgroundColor="elevation.surface.sunken">
          <Stack space="space.050">
            <Text>High Blast-Radius Hotspots</Text>
            <Heading as="h3">{overview.highBlastCount}</Heading>
          </Stack>
        </Box>
        <Box padding="space.150" backgroundColor="elevation.surface.sunken">
          <Stack space="space.050">
            <Text>Blocked by Dependencies</Text>
            <Heading as="h3">{overview.blockedCount}</Heading>
          </Stack>
        </Box>
        <Box padding="space.150" backgroundColor="elevation.surface.sunken">
          <Stack space="space.050">
            <Text>Saved IDE Context Packs</Text>
            <Heading as="h3">{overview.savedContextPackCount}</Heading>
          </Stack>
        </Box>
      </Inline>

      {showMcpConfig && (
        <SectionMessage appearance="information" title="Atlassian Forge MCP Server Ready for Claude Code / Cursor / VS Code / Antigravity">
          <Stack space="space.100">
            <Text>
              MCP Endpoint: {overview.mcpEndpoint} — exposes 5 live engineering tools: analyze-blast-radius, detect-spec-drift, build-ide-context-pack, scan-sprint-health, and create-spec-gap-task.
            </Text>
            <CodeBlock language="json" text={mcpSnippet} />
          </Stack>
        </SectionMessage>
      )}

      {showJsonExport && (
        <Stack space="space.100">
          <Heading as="h4">Sprint Engineering Context Brief (JSON)</Heading>
          <CodeBlock language="json" text={JSON.stringify(overview, null, 2)} />
        </Stack>
      )}

      <ButtonGroup>
        <Button appearance={filter === 'ALL' ? 'primary' : 'default'} onClick={() => setFilter('ALL')}>
          All ({overview.totalAnalyzed})
        </Button>
        <Button appearance={filter === 'HIGH_BLAST' ? 'primary' : 'default'} onClick={() => setFilter('HIGH_BLAST')}>
          High Blast Radius ({overview.highBlastCount})
        </Button>
        <Button appearance={filter === 'BLOCKED' ? 'primary' : 'default'} onClick={() => setFilter('BLOCKED')}>
          Blocked ({overview.blockedCount})
        </Button>
        <Button appearance={filter === 'READY' ? 'primary' : 'default'} onClick={() => setFilter('READY')}>
          Ready to Implement ({overview.readyCount})
        </Button>
      </ButtonGroup>

      <DynamicTable head={head} rows={rows} emptyView="No issues match this filter." />
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
