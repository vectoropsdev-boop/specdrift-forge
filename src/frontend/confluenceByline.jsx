import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Heading,
  Inline,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Text,
} from '@forge/react';
import { invoke } from '@forge/bridge';

function statusAppearance(status) {
  if (status === 'IN_SYNC' || status === 'SYNCED') return 'success';
  if (status === 'DRIFT_WARNING' || status === 'SPEC_NEWER_THAN_TICKET' || status === 'TICKET_UPDATED_AFTER_SPEC') {
    return 'removed';
  }
  return 'moved';
}

const App = () => {
  const [cov, setCov] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    invoke('getConfluenceSpecCoverage', {})
      .then((res) => setCov(res))
      .catch((e) => setError(e?.message || 'Unable to inspect Jira spec coverage.'))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <Inline space="space.100" alignBlock="center">
        <Spinner size="small" />
        <Text>Checking linked Jira tickets for RFC drift...</Text>
      </Inline>
    );
  }

  if (error || !cov) {
    return (
      <SectionMessage appearance="error" title="SpecDrift Coverage Error">
        <Text>{error || 'No coverage data available.'}</Text>
      </SectionMessage>
    );
  }

  return (
    <Stack space="space.150">
      <Inline spread="space-between" alignBlock="center">
        <Heading as="h4">SpecDrift — Confluence RFC Coverage</Heading>
        <Lozenge appearance={statusAppearance(cov.overallStatus)} isBold>
          {cov.overallStatus.replace(/_/g, ' ')}
        </Lozenge>
      </Inline>

      <Text>
        Page: {cov.pageTitle} | Matched Jira Issues: {cov.linkedCount} | Drifting: {cov.driftingCount}
      </Text>

      {cov.linkedIssues.length === 0 ? (
        <SectionMessage appearance="information" title="No Linked Jira Tickets Detected">
          <Text>
            No active Jira tickets matched keywords from this Confluence spec yet. Reference this page title in your sprint stories to activate automatic drift tracking.
          </Text>
        </SectionMessage>
      ) : (
        <Stack space="space.075">
          {cov.linkedIssues.slice(0, 6).map((item) => (
            <Inline key={item.issueKey} space="space.100" alignBlock="center">
              <Lozenge appearance="inprogress">{item.issueKey}</Lozenge>
              <Lozenge appearance={statusAppearance(item.syncStatus)}>
                {item.syncStatus.replace(/_/g, ' ')}
              </Lozenge>
              <Text>
                {item.summary.slice(0, 56)} ({item.status})
              </Text>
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
