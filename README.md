# Anddy — Windows AI Chat & Personal Assistant

**Anddy** is a lightweight, standalone Windows AI desktop assistant built with **Electron + React + TypeScript + Vite**.

## Features

- **Universal API Model Support**: Preconfigured with **NVIDIA NIM** (`nvidia/nemotron-3-ultra-550b-a55b` with `enable_thinking`, `temperature`, `top_p`, `max_tokens`), plus **Google Gemini**, **OpenAI**, **Anthropic Claude**, **OpenRouter**, **Ollama (Local)**, **LM Studio**, **DeepSeek**, **Groq**, and custom OpenAI-compatible endpoints.
- **Built-in Tasks & Notes Drawer**: Ask Anddy to add/complete tasks or save/search notes directly from chat, or manage them manually in the right-hand Assistant drawer.
- **Personas**: Switch between **Anddy**, **Deep Researcher**, **Writing Coach**, **Study Tutor**, or create your own custom personas.
- **Windows Integration**: System Tray icon, **Always-on-Top** pin toggle, global toggle shortcut (`Ctrl+Shift+Space`), file attachments, Markdown chat export, and built-in **Read Aloud** (speech synthesis).

## Launch Anddy

In PowerShell (use `npm.cmd` when PowerShell blocks `npm.ps1`):

```powershell
cd "C:\Users\skpra\.gemini\antigravity\scratch\anddy"
npm.cmd start
```

Open **Settings (gear icon)** → **API Models** to paste your NVIDIA NIM (or OpenAI / Gemini / Anthropic / Ollama) API key. Keys are encrypted locally via Windows `safeStorage`.

## Build, Test & Package

```powershell
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
npm.cmd run dist:win
```
