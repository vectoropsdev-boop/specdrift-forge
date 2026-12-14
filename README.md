# SpecDrift — Engineering Blast-Radius, RFC Spec Drift & Atlassian Forge MCP Server

> **Codegeist 2026 Submission** · Category: **Apps for Software Teams** · Bonus Track: **Best Atlassian MCP App** · Runs on Atlassian (100% Serverless Forge)

![SpecDrift Hero Banner](assets/specdrift_cover.jpg)

## The Problem Software Teams Face Every Day

Modern software engineers and AI coding agents (Claude Code, Cursor, VS Code Copilot, Antigravity) pick up Jira issues and start modifying code without seeing the full cross-product engineering context:

1. **Hidden Multi-Hop Blast Radius:** Changing one Jira story silently impacts downstream tickets two hops away across linked components.
2. **Jira ↔ Confluence Spec Drift:** An architect updates a Confluence RFC/ADR *after* the Jira ticket was groomed—or scope changes on the Jira ticket while the Confluence tech spec goes stale.
3. **Under-Specified Tickets Waste PR Cycles:** Missing API contracts, error/idempotency edge cases, rollout flags, or test verification plans stall code reviews.
4. **Disconnected IDE Coding Agents:** Developers copy-paste Jira descriptions and Confluence pages manually into their IDE agent instead of pulling live, structured organizational context over **Atlassian Forge MCP**.

## What SpecDrift Does

**SpecDrift** is a 100% serverless, cross-product **Jira + Confluence + Rovo + Atlassian Forge MCP** app (`Runs on Atlassian` eligible — zero external backend, zero data egress):

- **Jira Issue Panel (`SpecDrift Context & Blast Radius`):**
  - Runs live **depth-2 BFS traversal** across Jira `issuelinks`, `subtasks`, and `parent` links to compute a deterministic **Blast Radius Score (0–100)** (`LOW` / `MODERATE` / `HIGH` / `CRITICAL`), separating open **Upstream Blockers** from **Downstream Impacted Issues**.
  - Evaluates **6 Software Engineering Specification Gates**: Acceptance Criteria, API/Schema Contract, Edge Cases & Failure Modes, Automated Test Plan, Rollout/Feature Flag Safety, and Linked Confluence RFC/ADR.
  - Cross-references live Confluence pages via CQL (`expand=version`) to detect **Spec Drift** (`SYNCED`, `SPEC_AHEAD`, `TICKET_DRIFTED`, `LOW_OVERLAP`, `NO_LINKED_SPEC`).
  - Generates & persists a canonical sorted-key **SHA-256 IDE MCP Context Pack** in `@forge/kvs`, posts a non-score-inflating **Readiness Checklist Comment**, and creates linked **Spec Gap Tasks** in 1 click.
- **Jira Project Page (`SpecDrift Engineering Hub`):**
  - Scans active sprint tickets to rank **High Blast-Radius Hotspots**, **Blocked Tickets**, and **Mean Spec Readiness**, with instant severity filters, **Sprint JSON Export**, and a ready-to-paste **Atlassian Forge MCP config snippet** (`mcp.json`).
- **Confluence Content Byline (`SpecDrift Coverage`):**
  - Inside any Confluence RFC/ADR page, inspects active Jira tickets referencing that spec and highlights whether the RFC or the Jira ticket has drifted out of sync.
- **5-Tool Native Atlassian Forge MCP Server (`rovo:mcp`) + Rovo Agent (`SpecDrift Engineering Copilot`):**
  - `analyze-blast-radius` — Multi-hop dependency blast radius & 6-gate engineering readiness
  - `detect-spec-drift` — Cross-product Jira ↔ Confluence RFC timestamp & overlap drift check
  - `build-ide-context-pack` — Token-efficient Markdown + JSON IDE coding brief with SHA-256 `contextDigest`
  - `scan-sprint-health` — Sprint-wide dependency hotspots & readiness scan
  - `create-spec-gap-task` — Creates a linked Jira engineering task/subtask for missing technical specs
- **Live Forge Trigger (`avi:jira:updated:issue` with `ignoreSelf: true`):**
  - Automatically watches previously snapshotted issues and raises a live **Drift Alert** in `@forge/kvs` whenever key fields change after an IDE coding agent pulled its context pack.

## Architecture & Runs on Atlassian Guarantees

- **Runtime:** Forge `nodejs24.x` serverless functions + `@forge/react` native UI Kit 2
- **Forge App ID:** `8cce69b4-6cc0-4cb5-ac0c-913138bb9f91`
- **Live Atlassian Forge MCP Endpoint:** `https://mcp.atlassian.com/forge/8cce69b4-6cc0-4cb5-ac0c-913138bb9f91`
- **Storage:** `@forge/kvs` (zero external database)
- **External Egress:** None — 100% hosted inside Atlassian Cloud
- **Companion IDE Skill:** `https://vectoropsdev-boop.github.io/specdrift-skill/SKILL.md`

## Local Verification

```bash
npm install
npm test
forge lint
```
