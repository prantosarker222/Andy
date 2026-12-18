# Andy — Windows Autonomous AI Agent & Assistant (v0.5.1)

**Andy** combines Antigravity-grade continuous autonomous execution with Hermes-style self-improving memory & skill learning, built with **Electron + React + TypeScript + Vite**.

## Capabilities

- **Continuous Autonomous Execution (`Agent | Plan | Goal` modes)**:
  - **Agent & Goal Modes**: Never stops prematurely mid-task while checklist steps remain unfinished; automatically continues up to 45–80 steps until completed and verified.
  - **Plan Mode**: Inspects read-only, generates a Plan Artifact (`create_artifact`) + checklist, and waits for **Approve & Execute Plan** before making edits or running commands.
  - **Subagents (`invoke_subagent`)**, **Diffs & 1-Click File Revert**, **Live Focus Pill**, **Command Palette (`Ctrl+K`)**, **Slash Commands (`/goal`, `/plan`, `/learn`, `/compact`, `/schedule`, `/skills`)**, and **Scheduled Automations**.
- **Universal API Model Support & Adjustable Thinking (`Off | Low | Med | High`)**:
  - Preconfigured for **NVIDIA NIM** (`nvidia/nemotron-3-ultra-550b-a55b` with `High` thinking by default), plus Google Gemini, OpenAI, Anthropic Claude, OpenRouter, Ollama, LM Studio, DeepSeek, Groq, and custom OpenAI-compatible endpoints.
- **Live Chromium Web Browser & Site Monitoring**:
  - DuckDuckGo search (`web_search`), live JS-rendered browsing (`browse_url`, `browser_interact`), and background site uptime/change monitoring with Windows notifications (**Watch** tab).
- **GitHub Inspector, Installer & Hermes Brain**:
  - Analyze any GitHub repo, download/install without `git`, import `SKILL.md` skills into **Skills**, and grow persistent `MEMORY.md` + auto-distilled skills in **Brain** (**Auto-Learn** + **Learn from Chat**).
- **Windows Software Installation**:
  - Install apps/tools via `winget`, `choco`, `npm.cmd`, `npx.cmd`, `pip`, or `.exe`/`.msi` with approval prompts or **Auto-Run**.

## Launch, Test & Package

```powershell
cd "C:\Users\skpra\.gemini\antigravity\scratch\anddy"
npm.cmd start
npm.cmd run typecheck
npm.cmd test
npm.cmd run dist:win
```
