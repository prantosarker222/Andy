# Andy — Windows Autonomous AI Agent & Assistant (v1.2.0)

**Andy** (renameable in Settings) combines intent-aware Q&A/clarification (`Ask | Plan | Agent | Goal` modes), continuous autonomous execution with auto-retry & resume, and Hermes-style self-improving memory & skill learning — built with **Electron + React + TypeScript + Vite**.

## Key Capabilities (v1.2.0)

- **Intent-Aware Modes (`Ask | Plan | Agent | Goal`)**:
  - **Ask Mode (Read-Only)**: Answers questions and explores files without making edits or running commands.
  - **Plan Mode**: Inspects read-only, creates a Plan Artifact + checklist, and waits for **Approve & Execute Plan**.
  - **Smart Agent Mode**: Distinguishes questions from action requests, calls `ask_user` with clickable options when ambiguous, and fixes existing work in-place rather than restarting from scratch.
  - **Goal Mode**: Runs continuously up to 80 steps until completed and verified, with transient API retry/backoff, same-key model failover, and a **Continue** button on interrupted runs.
- **Customizable Identity & Clean Responsive UI**:
  - Rename the assistant (`assistantName`), project display label, and inline-rename any chat in the sidebar.
  - Scalable main workspace (`Compact | Wide | Full`), collapsed-by-default tool & command cards, grouped multi-tool strips, and icon-only composer toolbar with hover tooltips.
- **Overhauled 7-Tab Settings**:
  - `General | Agent | API Models | Personas & Rules | MCP | Voice & Remote | GitHub & Usage` (including Folder Picker, Clarification Policy, Retry/Timeout limits, Reply Language, Global Instructions, Offline Whisper, Companion QR Bridge, Settings Export/Import, and Telemetry).
- **Tools, RAG, Companion & More**:
  - Live Chromium browsing, site monitors, scheduled automations, event-driven triggers, RAG knowledge base, MCP servers, parallel role-pinned subagents, Snip & Annotate, line-buffered interactive PowerShell, and safe `.gitignore`-aware GitHub sync.

## Local Development, Test & Package

Because Google Drive (`DriveFS`) does not support NTFS junctions/symlinks for `node_modules`, use the helper script [run-local.ps1](scripts/run-local.ps1):

```powershell
powershell -ExecutionPolicy Bypass -File ".\scripts\run-local.ps1" -Task start
powershell -ExecutionPolicy Bypass -File ".\scripts\run-local.ps1" -Task typecheck
powershell -ExecutionPolicy Bypass -File ".\scripts\run-local.ps1" -Task test
powershell -ExecutionPolicy Bypass -File ".\scripts\run-local.ps1" -Task build
powershell -ExecutionPolicy Bypass -File ".\scripts\run-local.ps1" -Task dist:win
```
