import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  CodeBlock,
  Heading,
  Inline,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Text,
} from '@forge/react';
import { invoke } from '@forge/bridge';

function verdictAppearance(verdict) {
  if (verdict === 'READY_TO_IMPLEMENT') return 'success';
  if (verdict === 'BLOCKED_BY_DEPS') return 'removed';
  return 'moved';
}

function blastAppearance(severity) {
  if (severity === 'CRITICAL' || severity === 'HIGH') return 'removed';
  if (severity === 'MODERATE') return 'moved';
  return 'success';
}

function driftAppearance(status) {
  if (status === 'SYNCED') return 'success';
  if (status === 'SPEC_AHEAD' || status === 'TICKET_DRIFTED') return 'removed';
  return 'moved';
}

const App = () => {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [showBrief, setShowBrief] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [error, setError] = useState(null);

  const loadAnalysis = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await invoke('getIssueAnalysis', {});
      setData(res);
    } catch (e) {
      setError(e?.message || 'Unable to analyze Jira issue context.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAnalysis();
  }, []);

  const handleSaveSnapshot = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await invoke('saveContextPackSnapshot', {});
      setData(res);
      setFeedback({
        appearance: 'confirmation',
        title: 'IDE MCP Context Pack Saved',
        body: `Baseline SHA-256 digest ${res.savedSnapshot.contextDigest.slice(0, 16)} stored in Forge KVS. Live drift watcher armed.`,
      });
    } catch (e) {
      setFeedback({ appearance: 'error', title: 'Snapshot Failed', body: e?.message || 'Unknown error' });
    } finally {
      setBusy(false);
    }
  };

  const handlePostChecklist = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await invoke('postSpecChecklistComment', {});
      setFeedback({
        appearance: 'information',
        title: 'Engineering Checklist Posted',
        body: `Posted SpecDrift brief (${res.readinessScore}/100 — ${res.devVerdict}) to Jira comments.`,
      });
    } catch (e) {
      setFeedback({ appearance: 'error', title: 'Comment Failed', body: e?.message || 'Unknown error' });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateGapTask = async (gate) => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await invoke('createSpecGapTask', {
        gapTitle: gate.title,
        details: gate.remediation,
      });
      setFeedback({
        appearance: 'confirmation',
        title: `Created ${res.createdKey}`,
        body: `Linked engineering task created for "${gate.title}".`,
      });
    } catch (e) {
      setFeedback({ appearance: 'error', title: 'Task Creation Failed', body: e?.message || 'Unknown error' });
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <Inline space="space.100" alignBlock="center">
        <Spinner size="medium" />
        <Text>Analyzing dependency blast radius & Confluence spec drift...</Text>
      </Inline>
    );
  }

  if (error || !data || !data.analysis) {
    return (
      <SectionMessage appearance="error" title="SpecDrift Analysis Error">
        <Text>{error || 'No analysis data returned.'}</Text>
      </SectionMessage>
    );
  }

  const { analysis, savedSnapshot, liveDriftSinceSnapshot, contextPackMarkdown } = data;
  const topMissing = analysis.missingGates[0] || null;

  return (
    <Stack space="space.200">
      <Inline spread="space-between" alignBlock="center">
        <Heading as="h3">SpecDrift — Engineering Context & Blast Radius</Heading>
        <Inline space="space.100">
          <Lozenge appearance={verdictAppearance(analysis.devVerdict)} isBold>
            {analysis.devVerdict.replace(/_/g, ' ')}
          </Lozenge>
          <Lozenge appearance={blastAppearance(analysis.blast.blastSeverity)}>
            Blast: {analysis.blast.blastRadiusScore}/100 ({analysis.blast.blastSeverity})
          </Lozenge>
          <Lozenge appearance={driftAppearance(analysis.drift.driftStatus)}>
            {analysis.drift.driftStatus.replace(/_/g, ' ')}
          </Lozenge>
        </Inline>
      </Inline>

      {(liveDriftSinceSnapshot || savedSnapshot?.driftAlert) && (
        <SectionMessage appearance="warning" title="Live Spec Drift Detected Since Baseline">
          <Text>
            Ticket context changed since your last IDE MCP snapshot
            {savedSnapshot?.changedFields?.length
              ? ` (changed fields: ${savedSnapshot.changedFields.join(', ')})`
              : ''}
            . Refresh and save a new baseline before coding.
          </Text>
        </SectionMessage>
      )}

      {feedback && (
        <SectionMessage appearance={feedback.appearance} title={feedback.title}>
          <Text>{feedback.body}</Text>
        </SectionMessage>
      )}

      <Box padding="space.150" backgroundColor="elevation.surface.sunken">
        <Stack space="space.075">
          <Inline space="space.200">
            <Text>Spec Readiness: {analysis.readinessScore}/100 ({analysis.passedCount}/{analysis.totalGates} gates)</Text>
            <Text>Open Blockers: {analysis.blast.openBlockerCount}</Text>
            <Text>Downstream Impact: {analysis.blast.downstreamImpactCount} (Hop-2: {analysis.blast.transitiveHop2Count})</Text>
          </Inline>
          <Text>Confluence Spec Drift: {analysis.drift.driftSummary}</Text>
          <Text>
            Context SHA-256: {analysis.contextDigest.slice(0, 16)} | Connected Graph Nodes: {analysis.blast.totalConnectedNodes + analysis.teamworkGraphNodes}
          </Text>
        </Stack>
      </Box>

      <Inline space="space.100" shouldWrap>
        <Button appearance="primary" isDisabled={busy} onClick={handleSaveSnapshot}>
          Save MCP Pack
        </Button>
        <Button appearance="default" isDisabled={busy} onClick={handlePostChecklist}>
          Post Checklist
        </Button>
        {topMissing && (
          <Button appearance="subtle" isDisabled={busy} onClick={() => handleCreateGapTask(topMissing)}>
            Create Gap Task
          </Button>
        )}
        <Button appearance="subtle" onClick={() => setShowBrief((v) => !v)}>
          {showBrief ? 'Hide IDE Brief' : 'Preview IDE Brief'}
        </Button>
        <Button appearance="subtle" isDisabled={busy} onClick={loadAnalysis}>
          Refresh
        </Button>
      </Inline>

      {showBrief && (
        <Stack space="space.100">
          <Heading as="h4">IDE Coding-Agent Context Brief (MCP Ready)</Heading>
          <CodeBlock language="markdown" text={contextPackMarkdown} />
        </Stack>
      )}

      {analysis.blast.upstreamBlockers.length > 0 && (
        <Stack space="space.075">
          <Heading as="h4">Upstream Blockers ({analysis.blast.upstreamBlockers.length})</Heading>
          {analysis.blast.upstreamBlockers.map((b) => (
            <Inline key={b.key} space="space.100" alignBlock="center">
              <Lozenge appearance={b.done ? 'success' : 'removed'}>{b.key}</Lozenge>
              <Lozenge appearance="default">Hop {b.hop}</Lozenge>
              <Text>{b.summary || b.linkType} ({b.status})</Text>
            </Inline>
          ))}
        </Stack>
      )}

      {analysis.blast.downstreamImpacted.length > 0 && (
        <Stack space="space.075">
          <Heading as="h4">Downstream Blast Radius ({analysis.blast.downstreamImpacted.length})</Heading>
          {analysis.blast.downstreamImpacted.map((d) => (
            <Inline key={d.key} space="space.100" alignBlock="center">
              <Lozenge appearance="moved">{d.key}</Lozenge>
              <Lozenge appearance="inprogress">Hop {d.hop}</Lozenge>
              <Text>{d.summary || d.linkType} ({d.status} · {d.priority})</Text>
            </Inline>
          ))}
        </Stack>
      )}

      <Stack space="space.100">
        <Heading as="h4">6-Gate Engineering Specification Audit</Heading>
        {analysis.gateResults.map((g) => (
          <Stack key={g.id} space="space.025">
            <Inline space="space.100" alignBlock="center">
              <Lozenge appearance={g.passed ? 'success' : 'removed'} isBold>
                {g.passed ? 'PASS' : 'GAP'}
              </Lozenge>
              <Text>
                {g.title} ({g.weight} pts)
              </Text>
            </Inline>
            <Text>{g.passed ? g.evidence : g.remediation}</Text>
          </Stack>
        ))}
      </Stack>

      {analysis.drift.matchedDocs.length > 0 && (
        <Stack space="space.075">
          <Heading as="h4">Matched Confluence RFCs & Specs ({analysis.drift.matchedDocs.length})</Heading>
          {analysis.drift.matchedDocs.slice(0, 3).map((doc) => (
            <Inline key={doc.id || doc.title} space="space.100" alignBlock="center">
              <Lozenge appearance={driftAppearance(doc.docDrift)}>{doc.docDrift}</Lozenge>
              <Text>{doc.title} ({doc.overlapScore}% overlap)</Text>
            </Inline>
          ))}
        </Stack>
      )}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
