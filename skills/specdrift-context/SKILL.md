---
name: specdrift-context
description: Pull live Jira dependency blast-radius graphs, Confluence RFC spec drift checks, and IDE coding context packs via the SpecDrift Atlassian Forge MCP server before modifying code.
---

# SpecDrift — IDE Coding-Agent MCP Skill

Use this skill whenever an engineer references a Jira issue key (e.g., `PLAT-1`, `ENG-42`) before designing, editing code, or opening a pull request.

## MCP Server Configuration

Connect your IDE agent (Claude Code, Cursor, VS Code Copilot, or Antigravity) to the serverless **SpecDrift Atlassian Forge MCP Server** (`Runs on Atlassian` — zero external data egress):

```json
{
  "mcpServers": {
    "specdrift": {
      "url": "https://mcp.atlassian.com/forge/8cce69b4-6cc0-4cb5-ac0c-913138bb9f91",
      "transport": "streamable-http"
    }
  }
}
```

## Available MCP Tools

1. `analyze-blast-radius(issueKey)`
   - Computes multi-hop (depth-2 BFS) Jira dependency blast radius (`LOW` / `MODERATE` / `HIGH` / `CRITICAL`), open upstream blockers, downstream impacted tickets, and 6-gate engineering readiness score.
2. `detect-spec-drift(issueKey)`
   - Cross-references the Jira ticket against matching Confluence RFCs/ADRs and flags timestamp lag (`SPEC_AHEAD`, `TICKET_DRIFTED`, `SYNCED`, `NO_LINKED_SPEC`) plus live Forge trigger drift alerts.
3. `build-ide-context-pack(issueKey)`
   - Returns a compact, token-efficient Markdown + JSON coding context brief with a canonical SHA-256 `contextDigest`.
4. `scan-sprint-health(projectKey)`
   - Scans active sprint issues to identify blocked work and high blast-radius hotspots.
5. `create-spec-gap-task(issueKey, gapTitle, details)`
   - Creates a linked Jira engineering task/subtask when a required technical specification is missing.

## Standard Pre-Code Workflow

1. Call `build-ide-context-pack` with the target `issueKey`.
2. If `devVerdict === "BLOCKED_BY_DEPS"`, report the exact open upstream blockers before writing code.
3. If `driftStatus === "SPEC_AHEAD"`, call `detect-spec-drift` and summarize the newer Confluence RFC changes so implementation follows the latest architecture spec.
4. If `blastSeverity` is `HIGH` or `CRITICAL`, explicitly call out all downstream impacted Jira tickets in your implementation plan and PR test checklist.
5. If a critical technical contract (API schema, error handling, or test plan) is missing, offer to call `create-spec-gap-task`.
