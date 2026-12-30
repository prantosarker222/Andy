import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {
  ActiveSkillBadge,
  AgentMode,
  AgentStep,
  ApprovalDecision,
  ApprovalRequest,
  ArtifactItem,
  ChatAttachment,
  ChatMessage,
  ChatSession,
  ChatStreamEvent,
  ClarificationPolicy,
  FileChangeRecord,
  MemoryCategory,
  MemoryFact,
  ModelChainStepStatus,
  ModelProfile,
  ModelRole,
  RemoteCatalogSkill,
  ReplyLanguage,
  SkillItem,
  ThinkingEffort,
  ToolActivity,
  UndoTurnResult,
} from '../../shared/types';
import type { AutomationSchedulerService } from '../automation/schedulerService';
import type { WebBrowserController } from '../browser/webAgent';
import { webSearch } from '../browser/webAgent';
import { clipWebOrYouTubeUrl } from '../browser/webClipper';
import {
  downloadAndExtractGitHubRepo,
  importSkillsFromGitHub,
  inspectGitHubRepo,
} from '../github/githubInspector';
import { backupSkillsToGitHub } from '../github/skillsBackup';
import {
  getBuiltInSkillBySlug,
  installSkillFromCatalog,
  loadBundledSkillCatalog,
  loadCachedSkillCatalog,
  searchSkillCatalogEntries,
  syncRemoteSkillCatalog,
} from '../github/skillCatalog';
import { getGitSandboxStatus, startGitSandbox } from '../github/gitSandbox';
import { streamCompletion } from '../llm/client';
import {
  buildPoolRosterSummary,
  buildProfileFromPoolEntry,
  estimateModelContextWindow,
  isChatCapableProfile,
  isChatCompatibleRole,
  pickRoutedProfile,
  resolveChatSafeProfile,
  resolveModelProfileByHint,
  selectCouncilTeam,
} from '../llm/modelPool';
import { generateImageWithProfile, generateVideoWithProfile } from '../llm/mediaGenerator';
import type { LlmMessage, LlmToolDefinition } from '../llm/types';
import { McpManager } from '../mcp/mcpManager';
import type { SiteMonitorService } from '../monitor/siteMonitor';
import type { BackgroundTaskManager } from '../terminal/backgroundTaskManager';
import type { SwarmManager } from '../swarm/swarmManager';
import { extractDocumentText } from '../parsers/docReader';
import { isMediaExtension, readMediaFile } from '../parsers/mediaReader';
import { listDesktopWindows, performDesktopAction, type DesktopActionKind } from '../system/desktopControl';
import { RagKnowledgeBase } from '../rag/knowledgeBase';
import { AnddyStore } from '../storage/store';
import { analyzeImageWithNemotronPipeline, isNativelyMultimodalProfile } from '../vision/visionAnalyzer';
import { computeLineDiff } from './diffUtil';
import {
  compressToolOutputForLlm,
  getAutoCompactCharLimit,
  pruneOldToolOutput,
} from './contextOptimizer';
import { downloadResponseToFileWithProgress } from '../utils/downloadProgress';
import { buildPostEditHookCommand, checkCommandGuardrail } from './guardrails';
import { semanticSearchProject } from './semanticIndex';

const IGNORED_DIRS = new Set(['node_modules', '.git', '.andy', 'dist', 'dist-electron', 'release', '__pycache__', '.venv']);

const MUTATING_TOOLS = new Set([
  'write_file',
  'edit_file',
  'delete_path',
  'run_command',
  'run_background_command',
  'send_task_input',
  'kill_background_task',
  'desktop_action',
  'install_windows_app',
  'install_github_repo',
]);

const PLAN_MODE_BLOCKED_TOOLS = MUTATING_TOOLS;
const ASK_MODE_BLOCKED_TOOLS = MUTATING_TOOLS;

const SUBAGENT_IMPLEMENTED_TOOLS = new Set([
  'list_dir',
  'read_file',
  'search_files',
  'write_file',
  'edit_file',
  'web_search',
  'search_knowledge_base',
]);

export const MAX_AUTO_ACTIVE_SKILLS = 8;
export const MAX_PINNED_SKILLS = 12;
const AUTO_SKILLS_TOTAL_CHAR_BUDGET = 22_000;
const PINNED_SKILLS_TOTAL_CHAR_BUDGET = 24_000;

const MID_TASK_NARRATION_REGEX =
  /(\b(next[,]?\s+i\s+will|now\s+i\s+will|let\s+me\s+now|proceeding\s+to|i'll\s+now|now\s+let's|going\s+to\s+run|next\s+step\s+is|i\s+will\s+now)\b|এখন\s+আমি|পরবর্তী\s+ধাপে|এবার\s+আমি|শুরু\s+করছি|এখন\s+চেক\s+করব)/i;

const QUESTION_END_REGEX = /[?？]\s*$/;

const PURE_QUESTION_PROMPT_RE =
  /(\b(can we|is it possible|how does|what is|why does|explain|tell me about|what do you think)\b|করা\s+যাবে\s+কি|সম্ভব\s+কি|কীভাবে\s+কাজ\s+করে|কেন\s+হয়|বুঝিয়ে\s+বলো)/i;

const EXPLICIT_ACTION_PROMPT_RE =
  /(\b(build|create|make|fix|implement|install|setup|set up|configure|audit|check|scrape|deploy|run|write|edit|update|refactor|debug|download|generate|convert|optimize|design|add|remove|delete|automate|solve|complete|finish)\b|তৈরি\s*কর|বানাও|বানিয়ে|ফিক্স\s*কর|ঠিক\s*কর|ইনস্টল\s*কর|সেটআপ|অডিট\s*কর|চেক\s*কর|চালু\s*কর|রিমুভ\s*কর|ডিলিট\s*কর|অ্যাড\s*কর|যোগ\s*কর|আপডেট\s*কর|ডাউনলোড\s*কর|করে\s*দাও|করে\s*দে|(?:\s|^)করো(?:\s|$|[।.,!?]))/i;

const PASSIVE_ADVICE_RESPONSE_RE =
  /(\b(follow these steps|here('s| is) how (you can|to)|you can run|you should run|run the following|run this command|steps to (do|fix|build|install|set up)|to get started[,]? run|would you like me to (start|proceed|do this|implement|build|run)|shall i (start|proceed|continue|implement|build|run)|let me know if you want me to (start|proceed|do|implement|build))\b|আপনি\s+(নিচের|এই|এভাবে|প্রথমে)|ধাপগুলো\s+অনুসরণ|কমান্ড(টি)?\s+রান\s+করুন|করতে\s+পারেন|শুরু\s+করব\s*কি|আমি\s+কি\s+শুরু|এগিয়ে\s+যাব\s*কি)/i;

export interface AutonomousContinuationCheck {
  mode: AgentMode;
  userPrompt: string;
  assistantText: string;
  toolsExecutedInTurn: number;
  hasIncompleteSteps: boolean;
  askedClarificationInTurn: boolean;
  consecutiveNudges: number;
  enableAssistantTools: boolean;
}

export function evaluateAutonomousContinuation(
  input: AutonomousContinuationCheck,
): { shouldNudge: boolean; focusText?: string; nudgeMessage?: string } {
  if (
    !input.enableAssistantTools ||
    input.askedClarificationInTurn ||
    input.mode === 'ask' ||
    input.mode === 'plan' ||
    input.consecutiveNudges >= 5
  ) {
    return { shouldNudge: false };
  }

  const trimmed = input.assistantText.trim();
  const endsWithQuestion = QUESTION_END_REGEX.test(trimmed);
  const looksLikeDiySteps =
    trimmed.length > 260 &&
    (/(?:^|\n)\s*1\.\s+[\s\S]*\n\s*2\.\s+/.test(trimmed) ||
      /```(?:bash|sh|powershell|pwsh|cmd|shell)\b/i.test(trimmed));

  // Rule A — Goal Mode zero-action guard (ALWAYS nudge if 0 tools executed yet, even if asking permission)
  if (input.mode === 'goal' && input.toolsExecutedInTurn === 0 && input.consecutiveNudges < 3) {
    return {
      shouldNudge: true,
      focusText: 'Goal Mode: starting autonomous execution...',
      nudgeMessage:
        'GOAL MODE IS ACTIVE — DO NOT just explain, plan in text, or ask permission to begin. You have executed 0 tools so far. Immediately call `update_steps` and your execution tools (`list_dir`, `read_file`, `write_file`, `edit_file`, `run_command`, `browse_url`, etc.) right now to actually DO the work yourself end-to-end.',
    };
  }

  // Rule B — Agent Mode explicit-action passive-advice guard
  if (
    input.mode === 'agent' &&
    input.toolsExecutedInTurn === 0 &&
    input.consecutiveNudges < 2 &&
    EXPLICIT_ACTION_PROMPT_RE.test(input.userPrompt) &&
    !PURE_QUESTION_PROMPT_RE.test(input.userPrompt) &&
    (PASSIVE_ADVICE_RESPONSE_RE.test(trimmed) || looksLikeDiySteps)
  ) {
    return {
      shouldNudge: true,
      focusText: 'Executing directly with tools instead of giving instructions...',
      nudgeMessage:
        'STOP giving DIY instructions or telling the user what to run. You are an autonomous AI agent with full tool access. Immediately execute the task YOURSELF using your tools (`list_dir`, `read_file`, `write_file`, `edit_file`, `run_command`, `browse_url`, etc.) and report verified results only after completing the work.',
    };
  }

  // Rule C — Incomplete steps or mid-task narration
  if (input.hasIncompleteSteps && (input.mode === 'goal' || !endsWithQuestion)) {
    return {
      shouldNudge: true,
      focusText: 'Continuing unfinished steps...',
      nudgeMessage:
        'You still have unfinished work or pending steps. Do NOT stop to narrate and do NOT restart from scratch — immediately call the next tool to continue, fix any error, and complete all remaining steps.',
    };
  }

  if (MID_TASK_NARRATION_REGEX.test(trimmed) && !endsWithQuestion) {
    return {
      shouldNudge: true,
      focusText: 'Continuing unfinished steps...',
      nudgeMessage:
        'You stopped right after narrating your next step. Immediately call the next tool to execute it yourself and keep going until the task is complete.',
    };
  }

  return { shouldNudge: false };
}

export const ASSISTANT_TOOLS: LlmToolDefinition[] = [
  {
    name: 'semantic_search',
    description:
      'Search the Project Folder semantically by meaning (using NVIDIA NIM Embeddings with lexical fallback) to find relevant code, docs, or configs.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Natural-language concept or question to search for.' },
        topK: { type: 'integer', description: 'Number of matches to return (default 6).' },
      },
      required: ['query'],
    },
  },
  {
    name: 'generate_image',
    description:
      'Generate an image using a configured Image Generation API (Google Imagen 3, OpenAI gpt-image-1/dall-e-3, NVIDIA NIM FLUX/SD3) and save it in the Project Folder.',
    parameters: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'Detailed visual prompt for the image.' },
        profileName: { type: 'string', description: 'Optional specific image profile name or model.' },
        savePath: { type: 'string', description: 'Optional relative path inside the Project Folder.' },
        aspectRatio: { type: 'string', description: 'Optional aspect ratio (e.g. "16:9", "1:1", "9:16").' },
      },
      required: ['prompt'],
    },
  },
  {
    name: 'generate_video',
    description:
      'Generate a video using a configured Video Generation API (Google Veo 2 or custom video API) and save the MP4 in the Project Folder.',
    parameters: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'Detailed motion/scene prompt for the video.' },
        profileName: { type: 'string', description: 'Optional specific video profile name or model.' },
        savePath: { type: 'string', description: 'Optional relative path inside the Project Folder.' },
      },
      required: ['prompt'],
    },
  },
  {
    name: 'call_model_profile',
    description:
      'Delegate a specialized prompt to another configured Text/Reasoning/Vision model profile (multi-model orchestration) and return its response.',
    parameters: {
      type: 'object',
      properties: {
        profileName: { type: 'string', description: 'Name or model ID of the configured profile to invoke.' },
        prompt: { type: 'string', description: 'Prompt to send to that model.' },
      },
      required: ['profileName', 'prompt'],
    },
  },
  {
    name: 'run_model_chain',
    description:
      'Execute a sequential multi-model chain using ANY connected profile or pooled model/role from the same API key (e.g. "reasoning" -> "coder" -> "image") where each step receives the previous model output. Automatically fails over on 429/5xx.',
    parameters: {
      type: 'object',
      properties: {
        steps: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              profileName: { type: 'string', description: 'Profile name, model ID, or role keyword ("reasoning", "coder", "vision", "image", "fast").' },
              instruction: { type: 'string', description: 'Task instruction for this model in the chain.' },
            },
            required: ['profileName', 'instruction'],
          },
        },
      },
      required: ['steps'],
    },
  },
  {
    name: 'run_model_council',
    description:
      'Run a collaborative Multi-Model Council (3-5+ connected models from your API key working in parallel: Architect/Reasoner + Coder + Researcher + optional Image Generator -> Synthesizer/Critic) for complex, multi-faceted, or high-stakes tasks. Automatically handles 429 failover and bounded concurrency.',
    parameters: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'Full task or problem statement for the council to solve together.' },
        roles: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional specialist roles (e.g. ["Architect", "Coder", "Security Reviewer", "Researcher"]).',
        },
        includeImage: { type: 'boolean', description: 'When true, also generates a matching visual using a connected image model (e.g. NVIDIA FLUX).' },
        imagePrompt: { type: 'string', description: 'Optional specific prompt for the image generator.' },
      },
      required: ['prompt'],
    },
  },
  {
    name: 'analyze_image',
    description:
      'Analyze any image file on disk using the two-model Vision pipeline: NVIDIA nemotron-graphic-elements-v1 (chart/graphic element detector) + Vision-Language Model.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Path to the image file (.png, .jpg, .jpeg, .webp).' },
        question: { type: 'string', description: 'Specific question or analysis focus.' },
      },
      required: ['path'],
    },
  },
  // --- Antigravity Planning, Focus, Artifacts, Subagents & Automations ---
  {
    name: 'update_focus',
    description: 'Update the live status summary pill shown to the user while you work (3-8 words).',
    parameters: {
      type: 'object',
      properties: {
        focusText: { type: 'string', description: 'Concise present-participle phrase, e.g. "Building backend server".' },
      },
      required: ['focusText'],
    },
  },
  {
    name: 'update_steps',
    description: 'Update the live multi-step checklist displayed at the top of the chat.',
    parameters: {
      type: 'object',
      properties: {
        steps: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              status: { type: 'string', enum: ['pending', 'in_progress', 'done', 'failed'] },
            },
            required: ['title', 'status'],
          },
        },
      },
      required: ['steps'],
    },
  },
  {
    name: 'create_artifact',
    description:
      'Create a rich Markdown, interactive HTML preview, Implementation Plan, or Walkthrough artifact shown in a dedicated viewer.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Artifact title.' },
        kind: { type: 'string', enum: ['plan', 'markdown', 'html', 'walkthrough'] },
        content: { type: 'string', description: 'Full Markdown or HTML document.' },
      },
      required: ['title', 'kind', 'content'],
    },
  },
  {
    name: 'invoke_subagent',
    description:
      'Delegate a focused subtask (research, file audit, or independent module implementation) to an isolated worker subagent and return its report.',
    parameters: {
      type: 'object',
      properties: {
        role: { type: 'string', description: 'Short worker role, e.g. "Codebase Researcher" or "Test Writer".' },
        prompt: { type: 'string', description: 'Clear task and what to return.' },
        allowWrites: { type: 'boolean', description: 'Allow the subagent to write/edit files (default false).' },
      },
      required: ['role', 'prompt'],
    },
  },
  {
    name: 'invoke_parallel_subagents',
    description:
      'Run 2 to 4 independent worker subagents in parallel (e.g., Researcher + Auditor + Test Writer) and return their combined reports.',
    parameters: {
      type: 'object',
      properties: {
        tasks: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              role: { type: 'string' },
              prompt: { type: 'string' },
              allowWrites: { type: 'boolean' },
            },
            required: ['role', 'prompt'],
          },
        },
      },
      required: ['tasks'],
    },
  },
  {
    name: 'schedule_automation',
    description: 'Schedule a recurring interval, 5-field cron expression, or one-shot timer prompt.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Automation name.' },
        prompt: { type: 'string', description: 'Prompt Andy should execute automatically.' },
        intervalMinutes: { type: 'integer', description: 'Run interval in minutes (for interval schedule).' },
        cronExpression: { type: 'string', description: 'Optional 5-field cron (e.g. "0 9 * * *" for daily 9 AM).' },
        runAfterMinutes: { type: 'number', description: 'Optional one-shot timer delay in minutes from now.' },
      },
      required: ['name', 'prompt'],
    },
  },
  {
    name: 'list_automations',
    description: 'List all scheduled background automations.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'delete_automation',
    description: 'Delete a scheduled automation by id or name.',
    parameters: {
      type: 'object',
      properties: { idOrName: { type: 'string' } },
      required: ['idOrName'],
    },
  },
  // --- Web Browsing & Search ---
  {
    name: 'web_search',
    description: 'Search the live web (DuckDuckGo) and return top titles, URLs, and snippets.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search query.' },
        maxResults: { type: 'integer', description: 'Max results (default 8).' },
      },
      required: ['query'],
    },
  },
  {
    name: 'browse_url',
    description:
      'Visit any website using Andy’s built-in Chromium browser, wait for JS rendering, and extract title, readable text, and links.',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Website URL to visit.' },
        visible: { type: 'boolean', description: 'Set true to open the browser window visibly on screen.' },
        waitMs: { type: 'integer', description: 'Optional extra wait in milliseconds after load (default 800).' },
      },
      required: ['url'],
    },
  },
  {
    name: 'browser_interact',
    description:
      'Interact with the currently open Chromium browser page (click selector, type into input, scroll, get_text, screenshot, eval JS, show, hide, close).',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['click', 'type', 'scroll', 'get_text', 'eval', 'screenshot', 'show', 'hide', 'close'],
        },
        selector: { type: 'string', description: 'CSS selector for click or type.' },
        text: { type: 'string', description: 'Text to type into selector.' },
        script: { type: 'string', description: 'JavaScript snippet for eval.' },
      },
      required: ['action'],
    },
  },
  // --- Website Monitoring ---
  {
    name: 'add_site_monitor',
    description: 'Start background monitoring for a website or API URL.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        url: { type: 'string' },
        intervalMinutes: { type: 'integer' },
        keyword: { type: 'string' },
      },
      required: ['name', 'url'],
    },
  },
  {
    name: 'list_site_monitors',
    description: 'List all configured website monitors and their status/history.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'check_site_monitor',
    description: 'Run an immediate check on a website monitor by id or name.',
    parameters: {
      type: 'object',
      properties: { idOrName: { type: 'string' } },
      required: ['idOrName'],
    },
  },
  {
    name: 'remove_site_monitor',
    description: 'Delete a website monitor by id or name.',
    parameters: {
      type: 'object',
      properties: { idOrName: { type: 'string' } },
      required: ['idOrName'],
    },
  },
  // --- GitHub Analysis, Install & Skills ---
  {
    name: 'inspect_github_repo',
    description:
      'Analyze any GitHub repository URL or owner/repo: reads metadata, README, project type, structure, and any SKILL.md files.',
    parameters: {
      type: 'object',
      properties: { repoOrUrl: { type: 'string' } },
      required: ['repoOrUrl'],
    },
  },
  {
    name: 'import_github_skills',
    description:
      'Download and permanently integrate skills into Andy’s global persistent vault from ANY GitHub repo URL (auto-discovers SKILL.md, commands/*.md, rules/*.md, agents/*.md, prompts/*.md, workflows/*.md, AGENTS.md, CLAUDE.md, GEMINI.md, .cursorrules, or README.md). Use whenever the user shares a GitHub link and asks Andy to install/learn/self-improve from it.',
    parameters: {
      type: 'object',
      properties: {
        repoOrUrl: { type: 'string' },
        specificPath: { type: 'string' },
      },
      required: ['repoOrUrl'],
    },
  },
  {
    name: 'install_github_repo',
    description:
      'Download a GitHub repository into the working directory (no git CLI required) and optionally run its setup command. Requires approval.',
    parameters: {
      type: 'object',
      properties: {
        repoOrUrl: { type: 'string' },
        installCommand: { type: 'string' },
      },
      required: ['repoOrUrl'],
    },
  },
  {
    name: 'search_github_skill_catalog',
    description:
      'Search Andy’s remote GitHub skill catalog (supports 200-500+ skills using instant local cache) to find relevant specialized skills for the current conversation/task.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Keywords describing the task or domain (e.g. react, python, seo, docker, scraping).' },
        limit: { type: 'integer', description: 'Max results to return (default 8).' },
      },
      required: ['query'],
    },
  },
  {
    name: 'install_catalog_skill',
    description:
      'Download a skill on-demand from Andy’s GitHub skill catalog and save it PERMANENTLY on this PC (locked so it is never auto-deleted). Immediately returns its full instructions so you can apply it right away.',
    parameters: {
      type: 'object',
      properties: {
        slugOrPath: { type: 'string', description: 'Skill slug, name, or relPath returned by search_github_skill_catalog or <matching_remote_skills>.' },
      },
      required: ['slugOrPath'],
    },
  },
  {
    name: 'list_skills',
    description: 'List all saved skills installed or learned inside Andy.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'read_skill',
    description:
      'Read the full SKILL.md instructions of ANY custom skill OR any of Andy\'s curated built-in pre-installed skills instantly by slug or name.',
    parameters: {
      type: 'object',
      properties: { slug: { type: 'string' } },
      required: ['slug'],
    },
  },
  {
    name: 'save_skill',
    description: 'Save or refine a reusable SKILL.md inside Andy.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        description: { type: 'string' },
        content: { type: 'string' },
        slug: { type: 'string' },
      },
      required: ['name', 'description', 'content'],
    },
  },
  // --- Hermes Brain Persistent Memory ---
  {
    name: 'remember_fact',
    description: 'Save a durable fact, preference, environment quirk, or lesson into persistent Hermes Brain (MEMORY.md).',
    parameters: {
      type: 'object',
      properties: {
        category: { type: 'string', enum: ['preference', 'environment', 'workflow', 'lesson', 'fact'] },
        content: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
      },
      required: ['category', 'content'],
    },
  },
  {
    name: 'search_memory',
    description: 'Search Andy’s persistent Hermes Brain memories.',
    parameters: {
      type: 'object',
      properties: { query: { type: 'string' } },
      required: ['query'],
    },
  },
  {
    name: 'forget_memory',
    description: 'Remove an outdated memory by id or matching text.',
    parameters: {
      type: 'object',
      properties: { idOrText: { type: 'string' } },
      required: ['idOrText'],
    },
  },
  // --- Windows System, Apps, Commands & Files ---
  {
    name: 'check_system_info',
    description:
      'Inspect the Windows environment: OS version, Home/Desktop paths, Working Directory, and installed tools (winget, choco, scoop, node, npm.cmd, npx.cmd, python, git).',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'install_windows_app',
    description:
      'Install a Windows desktop app, CLI tool, or package using winget, choco, npm, pip, or local .exe/.msi. Requires approval unless Auto-Run is enabled.',
    parameters: {
      type: 'object',
      properties: {
        packageName: { type: 'string' },
        method: { type: 'string', enum: ['winget', 'choco', 'npm', 'pip', 'installer'] },
        extraArgs: { type: 'string' },
        runAsAdmin: { type: 'boolean' },
      },
      required: ['packageName'],
    },
  },
  {
    name: 'download_file',
    description: 'Download a file or Windows installer from an https:// URL into the working folder.',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string' },
        destination: { type: 'string' },
      },
      required: ['url', 'destination'],
    },
  },
  {
    name: 'run_command',
    description:
      'Execute a Windows PowerShell command in the working directory (npm/npx auto-resolve to .cmd). Requires approval unless Auto-Run is enabled.',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string' },
        cwd: { type: 'string' },
      },
      required: ['command'],
    },
  },
  {
    name: 'list_dir',
    description: 'List files and folders inside a directory.',
    parameters: {
      type: 'object',
      properties: { path: { type: 'string' } },
      required: ['path'],
    },
  },
  {
    name: 'read_file',
    description: 'Read a text file, PDF, DOCX, PPTX, XLSX, CSV, or TSV file, optionally limited to a line range.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        startLine: { type: 'integer' },
        endLine: { type: 'integer' },
      },
      required: ['path'],
    },
  },
  {
    name: 'read_media_file',
    description:
      'Read a spreadsheet (.xlsx, .csv, .tsv), document (.pdf, .docx, .pptx), audio (.mp3, .wav, .m4a, .ogg, .flac), or video (.mp4, .webm, .mov, .mkv, .avi) file. Spreadsheets return Markdown tables; audio/video return metadata and transcripts.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Absolute or workspace-relative path to the file.' },
      },
      required: ['path'],
    },
  },
  {
    name: 'write_file',
    description: 'Create or overwrite a file with the provided content (records reversible diff).',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        content: { type: 'string' },
      },
      required: ['path', 'content'],
    },
  },
  {
    name: 'edit_file',
    description: 'Replace a unique exact snippet in an existing file (records reversible diff).',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        target: { type: 'string' },
        replacement: { type: 'string' },
      },
      required: ['path', 'target', 'replacement'],
    },
  },
  {
    name: 'search_files',
    description: 'Search text across files inside the working directory or specified folder.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        path: { type: 'string' },
      },
      required: ['query'],
    },
  },
  {
    name: 'delete_path',
    description: 'Delete a file or directory. Requires approval unless Auto-Run is enabled.',
    parameters: {
      type: 'object',
      properties: { path: { type: 'string' } },
      required: ['path'],
    },
  },
  {
    name: 'open_path_or_url',
    description: 'Open a local file, folder, application, or http/https URL on Windows.',
    parameters: {
      type: 'object',
      properties: { target: { type: 'string' } },
      required: ['target'],
    },
  },
  // --- Personal Tasks & Notes ---
  {
    name: 'add_task',
    description: 'Add a personal task or to-do reminder.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        dueHint: { type: 'string' },
      },
      required: ['title'],
    },
  },
  {
    name: 'list_tasks',
    description: 'List current tasks.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'complete_task',
    description: 'Mark a task completed by id or title substring.',
    parameters: {
      type: 'object',
      properties: { query: { type: 'string' } },
      required: ['query'],
    },
  },
  {
    name: 'save_note',
    description: 'Save a personal note to the Notes drawer.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        content: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
      },
      required: ['title', 'content'],
    },
  },
  {
    name: 'search_notes',
    description: 'Search saved notes.',
    parameters: {
      type: 'object',
      properties: { query: { type: 'string' } },
      required: ['query'],
    },
  },
  {
    name: 'search_knowledge_base',
    description:
      'Query the indexed RAG knowledge base across PDF, DOCX, Markdown, code files, and Notes using semantic + lexical retrieval.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        topK: { type: 'number', description: 'Number of chunks (default 6)' },
      },
      required: ['query'],
    },
  },
  {
    name: 'ask_user',
    description:
      'Ask the user 1–3 concise clarifying questions BEFORE starting implementation when a request is ambiguous, underspecified, or when you need to confirm whether they want changes made vs just an explanation.',
    parameters: {
      type: 'object',
      properties: {
        question: { type: 'string', description: 'The concise question for the user.' },
        options: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional 2–4 short clickable answer choices.',
        },
      },
      required: ['question'],
    },
  },
  {
    name: 'clip_url',
    description: 'Extract readable text from a webpage or YouTube video captions/description, optionally summarizing it.',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Webpage or YouTube URL.' },
        summarize: { type: 'boolean', description: 'Whether to generate a concise summary.' },
      },
      required: ['url'],
    },
  },
  {
    name: 'search_past_chats',
    description:
      'Search across previous chat conversations (including archived/compacted history) in this workspace to recall earlier decisions, code, or context.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Keywords or topic to search for across past chats.' },
        limit: { type: 'integer', description: 'Max matching snippets (default 6).' },
      },
      required: ['query'],
    },
  },
  {
    name: 'run_background_command',
    description:
      'Start a long-running PowerShell command in the background (dev server, watcher, build) and return its task ID immediately.',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'PowerShell command to execute in background.' },
        label: { type: 'string', description: 'Short human-readable task label.' },
      },
      required: ['command'],
    },
  },
  {
    name: 'list_background_tasks',
    description: 'List all running and recent background tasks with status, exit code, and output tail.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'get_background_task_output',
    description: 'Read the full captured stdout/stderr log (up to 64KB buffer) of a background task by task ID.',
    parameters: {
      type: 'object',
      properties: {
        taskId: { type: 'string', description: 'Background task ID (e.g. bg_xxxx).' },
        tailChars: { type: 'integer', description: 'Optional max trailing characters to return (default 12000, max 30000).' },
      },
      required: ['taskId'],
    },
  },
  {
    name: 'send_task_input',
    description: 'Send a line of stdin input to a running background task.',
    parameters: {
      type: 'object',
      properties: {
        taskId: { type: 'string', description: 'Background task ID (e.g. bg_xxxx).' },
        input: { type: 'string', description: 'Text line to send to stdin.' },
      },
      required: ['taskId', 'input'],
    },
  },
  {
    name: 'kill_background_task',
    description: 'Stop/terminate a running background task by task ID.',
    parameters: {
      type: 'object',
      properties: {
        taskId: { type: 'string', description: 'Background task ID to terminate.' },
      },
      required: ['taskId'],
    },
  },
  {
    name: 'list_desktop_windows',
    description: 'List visible open Windows desktop application windows (PID, process name, window title).',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'desktop_action',
    description:
      'Control Windows native desktop apps (focus window, move/click/double-click/right-click mouse at x,y, type text, or press hotkeys like "ctrl+c", "alt+tab", "enter"). Requires approval unless Auto-Approve is on.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['focus_window', 'mouse_move', 'mouse_click', 'mouse_double_click', 'mouse_right_click', 'type_text', 'press_hotkey'],
        },
        title: { type: 'string', description: 'Window title substring for focus_window.' },
        x: { type: 'number', description: 'Screen X coordinate for mouse actions.' },
        y: { type: 'number', description: 'Screen Y coordinate for mouse actions.' },
        text: { type: 'string', description: 'Text to type for type_text.' },
        hotkey: { type: 'string', description: 'Key combo for press_hotkey (e.g. "ctrl+s", "alt+tab", "enter").' },
      },
      required: ['action'],
    },
  },
  {
    name: 'run_swarm',
    description:
      'Run 2 to 4 coordinated worker agents in parallel with optional isolated Git worktrees (so concurrent edits do not collide). Posts briefs and reports to the shared Swarm Message Board.',
    parameters: {
      type: 'object',
      properties: {
        workers: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string', description: 'Short worker name, e.g. "ui-dev" or "api-dev".' },
              role: { type: 'string', description: 'Role title, e.g. "Frontend Author".' },
              task: { type: 'string', description: 'Clear task description and expected output.' },
              allowWrites: { type: 'boolean', description: 'Allow file writes (default false).' },
              isolatedWorktree: { type: 'boolean', description: 'Run inside a dedicated Git worktree branch (default true for writers).' },
            },
            required: ['role', 'task'],
          },
        },
      },
      required: ['workers'],
    },
  },
  {
    name: 'get_current_time',
    description: 'Get the current local date, time, and timezone.',
    parameters: { type: 'object', properties: {} },
  },
];

export interface AssistantEngineDeps {
  store: AnddyStore;
  emit: (event: ChatStreamEvent) => void;
  llmStreamFn?: typeof streamCompletion;
  commandRunnerFn?: (
    command: string,
    cwd: string,
    signal: AbortSignal,
    onOutputDelta?: (chunk: string) => void,
  ) => Promise<{ exitCode: number; output: string; stillRunning?: boolean; backgroundTaskId?: string }>;
  openTargetFn?: (target: string) => Promise<void>;
  browserController?: WebBrowserController;
  bgTaskManager?: BackgroundTaskManager;
  swarmManager?: SwarmManager;
  monitorService?: SiteMonitorService;
  schedulerService?: AutomationSchedulerService;
  mcpManager?: McpManager;
  ragKb?: RagKnowledgeBase;
  userDataDir?: string;
}

interface PendingApproval {
  chatId: string;
  request: ApprovalRequest;
  resolve: (decision: ApprovalDecision) => void;
}

const POWERSHELL_PRELUDE = [
  'try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}',
  'if (Get-Command npm.cmd -ErrorAction SilentlyContinue) { Set-Alias -Name npm -Value npm.cmd -Scope Script }',
  'if (Get-Command npx.cmd -ErrorAction SilentlyContinue) { Set-Alias -Name npx -Value npx.cmd -Scope Script }',
].join('; ');

export interface RunCommandOptions {
  adoptToBackground?: (
    proc: ChildProcess,
    initialOutput: string,
    startedAt: number,
  ) => { id: string };
}

export async function runPowerShellCommand(
  command: string,
  cwd: string,
  signal: AbortSignal,
  onOutputDelta?: (chunk: string) => void,
  timeoutMs = 180000,
  checkIntervalMs = 10000,
  options?: RunCommandOptions,
): Promise<{ exitCode: number; output: string; stillRunning?: boolean; backgroundTaskId?: string }> {
  return new Promise((resolve, reject) => {
    const fullCommand = `${POWERSHELL_PRELUDE}; ${command}`;
    const proc = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-Command', fullCommand], {
      cwd,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let settled = false;
    let postExitTimer: ReturnType<typeof setTimeout> | null = null;
    const startedAt = Date.now();
    let lastOutputAt = startedAt;
    const maxBytes = 64 * 1024;
    const append = (cur: string, chunk: Buffer) =>
      cur.length >= maxBytes ? cur : (cur + chunk.toString('utf8')).slice(0, maxBytes);

    const buildOutput = (extraNote?: string) =>
      [stdout.trimEnd(), stderr.trimEnd() ? `STDERR:\n${stderr.trimEnd()}` : '', extraNote || '']
        .filter(Boolean)
        .join('\n\n');

    const cleanup = () => {
      signal.removeEventListener('abort', onAbort);
      clearTimeout(wallTimer);
      clearInterval(checkTimer);
      if (postExitTimer) clearTimeout(postExitTimer);
    };

    const finish = (exitCode: number, extraNote?: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        exitCode,
        output: buildOutput(extraNote) || '(command exited with no output)',
      });
    };

    const handoffOrTimeout = (reason: string) => {
      if (settled) return;
      if (options?.adoptToBackground && proc.exitCode === null && !proc.killed) {
        settled = true;
        cleanup();
        proc.stdout?.removeListener('data', onStdout);
        proc.stderr?.removeListener('data', onStderr);
        proc.removeListener('error', onProcError);
        proc.removeListener('exit', onProcExit);
        proc.removeListener('close', onProcClose);
        const partial = buildOutput();
        const task = options.adoptToBackground(proc, partial, startedAt);
        const note =
          `[Still Running — moved to Background Task ${task.id}] (${reason})\n` +
          `Command did NOT fail and was NOT killed. Continue checking it with get_background_task_output(taskId="${task.id}") or kill_background_task(taskId="${task.id}").`;
        onOutputDelta?.(`\n${note}\n`);
        resolve({
          exitCode: 0,
          stillRunning: true,
          backgroundTaskId: task.id,
          output: [partial, note].filter(Boolean).join('\n\n'),
        });
        return;
      }
      killTree();
      finish(124, `[${reason} — partial output returned]`);
    };

    const killTree = () => {
      if (proc.pid) {
        spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true });
      } else {
        proc.kill();
      }
    };

    const onStdout = (d: Buffer) => {
      lastOutputAt = Date.now();
      stdout = append(stdout, d);
      onOutputDelta?.(d.toString('utf8'));
    };
    const onStderr = (d: Buffer) => {
      lastOutputAt = Date.now();
      stderr = append(stderr, d);
      onOutputDelta?.(d.toString('utf8'));
    };

    proc.stdout.on('data', onStdout);
    proc.stderr.on('data', onStderr);

    // Every checkIntervalMs (default 10s): report heartbeat; only act on true idle silence >= timeoutMs
    const idleLimitMs = Math.max(2000, timeoutMs);
    const checkTimer = setInterval(() => {
      if (settled) return;
      if (proc.exitCode !== null) {
        finish(proc.exitCode, '[10s check: process already exited]');
        return;
      }
      const elapsedSec = Math.round((Date.now() - startedAt) / 1000);
      const idleMs = Date.now() - lastOutputAt;
      onOutputDelta?.(`\n[10s check @ ${elapsedSec}s: running...]\n`);
      if (idleMs >= idleLimitMs) {
        handoffOrTimeout(`command quiet for ${Math.round(idleMs / 1000)}s`);
      }
    }, Math.max(1000, checkIntervalMs));

    // When adoptToBackground is available, NEVER kill an actively producing command at 90s;
    // allow up to 15 min (or 4x idle timeout) before promoting cleanly to a background task.
    const wallLimitMs = options?.adoptToBackground
      ? Math.max(idleLimitMs * 4, 15 * 60 * 1000)
      : idleLimitMs;
    const wallTimer = setTimeout(() => {
      handoffOrTimeout(`Command timed out / still running after ${Math.round(wallLimitMs / 1000)}s`);
    }, Math.max(2000, wallLimitMs));

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      killTree();
      reject(new DOMException('Command aborted', 'AbortError'));
    };

    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });

    const onProcError = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };
    const onProcExit = (code: number | null) => {
      if (settled || postExitTimer) return;
      // If a spawned background child keeps stdout/stderr open, don't hang forever after PowerShell exits.
      postExitTimer = setTimeout(() => {
        finish(code ?? 0, '[Process exited; detached child output stream closed]');
      }, 1500);
    };
    const onProcClose = (code: number | null) => {
      finish(code ?? 0);
    };

    proc.on('error', onProcError);
    proc.on('exit', onProcExit);
    proc.on('close', onProcClose);
  });
}

function buildInstallCommand(
  packageName: string,
  method: string,
  extraArgs?: string,
  runAsAdmin?: boolean,
): string {
  const safePkg = packageName.replace(/"/g, '').trim();
  const extra = extraArgs ? ` ${extraArgs.trim()}` : '';

  switch (method) {
    case 'choco': {
      const args = `install "${safePkg}" -y${extra}`;
      return runAsAdmin
        ? `Start-Process choco.exe -ArgumentList '${args.replace(/'/g, "''")}' -Verb RunAs -Wait`
        : `choco ${args}`;
    }
    case 'npm':
      return `npm.cmd install -g "${safePkg}"${extra}`;
    case 'pip':
      return `python -m pip install "${safePkg}"${extra}`;
    case 'installer': {
      const isMsi = safePkg.toLowerCase().endsWith('.msi');
      if (isMsi) {
        const msiArgs = `/i "${safePkg}"${extra}`;
        return runAsAdmin
          ? `Start-Process msiexec.exe -ArgumentList '${msiArgs.replace(/'/g, "''")}' -Verb RunAs -Wait`
          : `Start-Process msiexec.exe -ArgumentList '${msiArgs.replace(/'/g, "''")}' -Wait`;
      }
      const argPart = extra ? ` -ArgumentList '${extra.trim().replace(/'/g, "''")}'` : '';
      return runAsAdmin
        ? `Start-Process -FilePath "${safePkg}"${argPart} -Verb RunAs -Wait`
        : `Start-Process -FilePath "${safePkg}"${argPart} -Wait`;
    }
    case 'winget':
    default: {
      const idFlag = safePkg.includes('.') ? `--id "${safePkg}"` : `"${safePkg}"`;
      const wingetCmd = `winget install ${idFlag} --accept-package-agreements --accept-source-agreements${extra}`;
      return runAsAdmin
        ? `Start-Process winget.exe -ArgumentList 'install ${idFlag.replace(/'/g, "''")} --accept-package-agreements --accept-source-agreements${extra.replace(/'/g, "''")}' -Verb RunAs -Wait`
        : wingetCmd;
    }
  }
}

export async function buildProjectSnapshot(workingDir: string): Promise<string> {
  try {
    const resolved = path.resolve(workingDir);
    if (resolved.toLowerCase() === path.resolve(os.homedir()).toLowerCase()) {
      return '';
    }
    const entries = await fs.readdir(resolved, { withFileTypes: true }).catch(() => []);
    const lines: string[] = [];
    for (const ent of entries) {
      if (IGNORED_DIRS.has(ent.name)) continue;
      if (ent.isDirectory()) {
        lines.push(`${ent.name}/`);
        const subEntries = await fs.readdir(path.join(resolved, ent.name), { withFileTypes: true }).catch(() => []);
        for (const sub of subEntries.slice(0, 8)) {
          if (IGNORED_DIRS.has(sub.name)) continue;
          lines.push(`  ${sub.name}${sub.isDirectory() ? '/' : ''}`);
        }
      } else {
        lines.push(ent.name);
      }
      if (lines.length >= 60) break;
    }
    if (lines.length === 0) return 'Project Folder is currently empty.';
    return `Files in "${resolved}":\n${lines.join('\n')}`;
  } catch {
    return '';
  }
}

function buildSystemPrompt(params: {
  basePrompt: string;
  assistantName?: string;
  workingDirectory: string;
  toolsEnabled: boolean;
  thinkingEffort: ThinkingEffort;
  autoLearnBrain: boolean;
  mode: AgentMode;
  clarificationPolicy?: ClarificationPolicy;
  replyLanguage?: ReplyLanguage;
  globalInstructions?: string;
  memories: MemoryFact[];
  skills: SkillItem[];
  pinnedSkillsContent?: Array<{ slug: string; name: string; category?: string; description: string; content: string }>;
  autoActiveSkillsContent?: Array<{ slug: string; name: string; category?: string; description: string; content: string }>;
  matchingRemoteSkills?: Array<{ slug: string; name: string; description: string }>;
  catalogTotalCount?: number;
  projectSnapshot?: string;
  projectRulesMd?: string;
  crossChatContext?: string;
  configuredModelsSummary?: string;
  multiModelChainEnabled?: boolean;
}): string {
  const name = params.assistantName?.trim() || 'Andy';
  const langRule =
    params.replyLanguage === 'bn'
      ? '- LANGUAGE: Always reply in natural Bangla (বাংলা) unless code/paths require English.'
      : params.replyLanguage === 'en'
        ? '- LANGUAGE: Always reply in clear English.'
        : '- LANGUAGE: Match the user’s language (Bangla or English).';
  const customRules = params.globalInstructions?.trim()
    ? `\n<user_global_instructions>\n${params.globalInstructions.trim()}\n</user_global_instructions>`
    : '';
  const baseWithName = `${params.basePrompt.replace(/\bAndy\b/g, name)}\n${langRule}${customRules}`;
  if (!params.toolsEnabled) return baseWithName;

  const clarificationRule =
    params.mode === 'goal'
      ? '- GOAL MODE EXECUTION POLICY: The user has explicitly delegated this goal to you for end-to-end autonomous execution. NEVER stop on turn 1 to ask permission or write a DIY guide. Immediately inspect the workspace, call `update_steps`, execute every step yourself via tools, fix errors automatically, verify results, and only finish once every step is "done". Only call `ask_user` if a secret/password/account credential is missing and impossible to obtain locally.'
      : params.clarificationPolicy === 'always_ask'
        ? '- CLARIFICATION POLICY (ALWAYS ASK): Before making ANY file edit, project creation, or mutating command, confirm requirements with `ask_user` unless the user just approved a plan or answered your question.'
        : params.clarificationPolicy === 'autonomous'
          ? '- CLARIFICATION POLICY (AUTONOMOUS): Only call `ask_user` when critical information is completely missing or an action is irreversible.'
          : '- CLARIFICATION POLICY (ASK WHEN AMBIGUOUS): If the user’s request lacks key details, has multiple valid approaches, or might just be a question, call `ask_user` with 2–4 crisp options BEFORE editing files or building anything.';

  const intentRule = `STRICT INTENT CLASSIFICATION (READ THIS FIRST):
1. QUESTION / FEASIBILITY / DISCUSSION ("করা যাবে কি?", "can we", "is it possible", "how", "why", "explain", "what do you think"):
   - Answer clearly and honestly! You may read files/search read-only to give an accurate answer, but DO NOT create files, DO NOT edit code, and DO NOT run mutating commands.
2. AMBIGUOUS / SHORT / UNDERSPECIFIED PROMPT:
   - Do NOT assume you know everything and start building. Ask 1–3 concise questions using \`ask_user\` first.
3. "bug" / "error" / "continue" / FIXING EXISTING WORK:
   - Inspect the existing files and conversation history first. Diagnose the root cause and fix in-place. NEVER restart or re-scaffold an existing project from scratch!
4. EXPLICIT ACTION REQUEST ("তৈরি করো", "ফিক্স করো", "build", "create", "implement", "fix", "add"):
   - Execute carefully step-by-step and verify before finishing.`;

  const modeBlock =
    params.mode === 'ask'
      ? `CURRENT MODE: ASK MODE (READ-ONLY Q&A)
- You are strictly in READ-ONLY discussion mode.
- Mutating tools (\`write_file\`, \`edit_file\`, \`delete_path\`, \`run_command\`, \`run_background_command\`, \`send_task_input\`, \`kill_background_task\`, \`desktop_action\`, \`install_windows_app\`, \`install_github_repo\`, and write-enabled \`run_swarm\`) are BLOCKED.
- Answer questions accurately, inspect files read-only if helpful, and discuss trade-offs without modifying anything.`
      : params.mode === 'plan'
        ? `CURRENT MODE: PLANNING MODE
- Inspect the environment/files read-only first (\`list_dir\`, \`read_file\`, \`search_files\`, \`inspect_github_repo\`, \`web_search\`).
- Mutating tools (\`write_file\`, \`edit_file\`, \`delete_path\`, \`run_command\`, \`run_background_command\`, \`send_task_input\`, \`kill_background_task\`, \`desktop_action\`, \`install_windows_app\`, \`install_github_repo\`, and write-enabled \`run_swarm\`) are LOCKED until the user clicks Approve.
- Call \`update_steps\` and \`create_artifact\` with \`kind="plan"\`, then summarize the plan clearly and stop so the user can approve it.`
        : params.mode === 'goal'
          ? `CURRENT MODE: AUTONOMOUS GOAL MODE (END-TO-END CONTINUOUS EXECUTION)
- Plan the full task with \`update_steps\`, update \`update_focus\` at each phase, and DO NOT STOP until EVERY step is marked "done" and verified by running tests/builds/checks.
- If a command fails, diagnose the error, fix it, and continue — do NOT restart from scratch.`
          : `CURRENT MODE: SMART AGENT MODE
- Apply Strict Intent Classification above: answer questions without editing, clarify ambiguous requests via \`ask_user\`, and execute explicit action requests end-to-end.
- When a command fails during an approved task, read the error, fix the root cause, and continue from where you stopped.`;

  const autonomousRule =
    params.mode === 'agent' || params.mode === 'goal'
      ? `\n- AUTONOMOUS EXECUTION RULE (ACTION OVER ADVICE): You are an AUTONOMOUS EXECUTION AGENT — NOT a tutorial/advice chatbot. Whenever the user requests an action or sets a Goal, DO IT YOURSELF immediately using your tools (\`list_dir\`, \`read_file\`, \`write_file\`, \`edit_file\`, \`run_command\`, \`browse_url\`, \`desktop_action\`, etc.). NEVER tell the user "follow these steps", "run this command yourself", or ask "would you like me to proceed?" when they already told you to do it. Skills are INTERNAL playbooks for YOU to execute silently via tools — NEVER recite skill checklists back to the user as homework.`
      : '';

  const reasoningInstruction =
    params.thinkingEffort === 'high'
      ? '- Think deeply before each phase: verify intent, inspect prerequisites, handle Windows edge cases, and verify every build/test output.'
      : '- Reason clearly and verify tool outputs.';

  const memoryBlock =
    params.memories.length > 0
      ? `\n<hermes_brain_memory>\n${params.memories
          .slice(0, 25)
          .map((m) => `- [${m.category}] ${m.content}`)
          .join('\n')}\n</hermes_brain_memory>`
      : '';

  const enabledSkills = params.skills.filter((s) => s.enabled);
  const skillsBlock =
    enabledSkills.length > 0
      ? `\n<installed_skills>\n${enabledSkills
          .slice(0, 30)
          .map((s) => `- ${s.slug} (${s.name}): ${s.description}`)
          .join('\n')}\nCall read_skill(slug) whenever a task matches one of these skills.\n</installed_skills>`
      : '';

  const pinnedCharLimit = Math.max(
    1800,
    Math.min(4500, Math.floor(PINNED_SKILLS_TOTAL_CHAR_BUDGET / Math.max(1, params.pinnedSkillsContent?.length ?? 1))),
  );
  const autoCharLimit = Math.max(
    1800,
    Math.min(3500, Math.floor(AUTO_SKILLS_TOTAL_CHAR_BUDGET / Math.max(1, params.autoActiveSkillsContent?.length ?? 1))),
  );

  const pinnedSkillsBlock =
    params.pinnedSkillsContent && params.pinnedSkillsContent.length > 0
      ? `\n<pinned_skills count="${params.pinnedSkillsContent.length}">\nThe user explicitly PINNED these skills for this chat. These skills are INTERNAL EXECUTION PLAYBOOKS for YOU to apply directly by calling tools — NEVER recite them back to the user as DIY steps or instructions to run manually:\n${params.pinnedSkillsContent
          .map((s) => `### ${s.name} (${s.slug})\n${s.content.slice(0, pinnedCharLimit)}`)
          .join('\n\n')}\n</pinned_skills>`
      : '';

  const autoActiveSkillsBlock =
    params.autoActiveSkillsContent && params.autoActiveSkillsContent.length > 0
      ? `\n<auto_active_skills count="${params.autoActiveSkillsContent.length}">\nMANDATORY SKILL-FIRST EXECUTION: These specialized skills from Andy's curated built-in skill pack were automatically activated for this task. These skills are INTERNAL EXECUTION PLAYBOOKS for YOU to apply directly by calling tools — NEVER recite them back to the user as DIY steps or instructions to run manually:\n${params.autoActiveSkillsContent
          .map((s) => `### ${s.name} (${s.slug})\n${s.content.slice(0, autoCharLimit)}`)
          .join('\n\n')}\n</auto_active_skills>`
      : '';

  const remoteSkillsBlock =
    params.matchingRemoteSkills && params.matchingRemoteSkills.length > 0
      ? `\n<built_in_skills_ready total="${params.catalogTotalCount ?? 0}">\nAll ${params.catalogTotalCount ?? 0} specialized skills are ALREADY built-in and active offline inside Andy (no install needed!). Relevant matches for this task:\n${params.matchingRemoteSkills
          .map((s) => `- ${s.slug} (${s.name}): ${s.description}`)
          .join('\n')}\nCall \`read_skill(slug)\` directly whenever one of these helps — or use \`search_github_skill_catalog(query)\` to discover more.\n</built_in_skills_ready>`
      : params.catalogTotalCount && params.catalogTotalCount > 0
        ? `\n<built_in_skills_ready total="${params.catalogTotalCount}">All ${params.catalogTotalCount} specialized skills are already built-in and active offline. Use \`search_github_skill_catalog(query)\` then \`read_skill(slug)\` directly whenever helpful.</built_in_skills_ready>`
        : '';

  const autoLearnNote = params.autoLearnBrain
    ? '- HERMES SELF-LEARNING LOOP IS ON: Save durable user preferences/fixes via `remember_fact` and reusable workflows via `save_skill`.'
    : '';

  const projectBlock = params.projectSnapshot
    ? `\n<project_workspace>\n${params.projectSnapshot}\n</project_workspace>`
    : '';

  const projectRulesBlock = params.projectRulesMd?.trim()
    ? `\n<project_andy_md>\nFollow these project-specific rules from ANDY.md:\n${params.projectRulesMd.trim().slice(0, 8000)}\n</project_andy_md>`
    : '';

  const crossChatBlock = params.crossChatContext?.trim()
    ? `\n<relevant_past_chats>\n${params.crossChatContext.trim()}\n</relevant_past_chats>`
    : '';

  const modelsBlock = params.configuredModelsSummary
    ? `\n<configured_models>\n${params.configuredModelsSummary}\n${
        params.multiModelChainEnabled !== false
          ? 'MULTI-MODEL STANDBY TEAM IS ON: Stay fast with 1 model for simple questions. For complex architecture, multi-faceted coding/research, or tasks needing visuals, proactively orchestrate multiple connected models via `run_model_council`, `run_model_chain`, `call_model_profile`, and `generate_image` (all powered by your shared API key pool).'
          : 'You can orchestrate multiple models from one prompt using generate_image, generate_video, analyze_image, and call_model_profile.'
      }\n</configured_models>`
    : '';

  return `${baseWithName}

YOUR NAME: ${name} (Windows Autonomous AI Assistant)
- Project Folder (Working Directory): ${params.workingDirectory}
- PROJECT FOLDER RULE: Save ALL created/edited files, downloads, cloned repos, artifacts, and screenshots inside "${params.workingDirectory}" unless the user explicitly specifies another path.
${intentRule}
${clarificationRule}
${modeBlock}${autonomousRule}
- CODEBASE & CLEAN ORGANIZATION RULES:
  1. INSPECT EXISTING FILES FIRST: Before changing anything, review <project_workspace> and use \`list_dir\`, \`search_files\`, and \`read_file\`. Continue directly on top of the existing project!
  2. NO CLUTTER OR DUPLICATE FILES: Prefer \`edit_file\` on existing files rather than creating duplicate versions.
  3. CLEANUP & VERIFY: Remove temporary files and run relevant checks via \`run_command\` before finishing an implementation task.
- Available capabilities: clarifying questions (\`ask_user\`), live Chromium browsing (\`web_search\`, \`browse_url\`, \`browser_interact\`), Windows native desktop control (\`list_desktop_windows\`, \`desktop_action\`), site monitoring, scheduled automations (interval, cron, one-shot), GitHub tools, subagents, parallel swarm (\`run_swarm\`), background tasks (\`run_background_command\`, \`list_background_tasks\`, \`get_background_task_output\`, \`send_task_input\`, \`kill_background_task\`), multimodal reader (\`read_media_file\` for PDF/DOCX/PPTX/XLSX/CSV/TSV/Audio/Video), artifacts, interactive inline \`\`\`widget\`\`\` HTML/JS UI blocks, \`\`\`mermaid\`\`\` (\`flowchart\` & \`sequenceDiagram\`), Windows installs, PowerShell (\`run_command\`), and file editing.
- LONG-RUNNING COMMAND RULE: Actively running commands are NOT killed at 90s. If a command returns \`[Still Running — moved to Background Task bg_xxxx]\`, it has NOT failed — do NOT restart it! Poll \`get_background_task_output(taskId="...")\` (or \`list_background_tasks\`) until it completes, then inspect its actual exit code.
- POWERSHELL 5.1 TIP: Avoid brittle nested-quote regex one-liners in \`run_command\`; for HTML/JSON/text parsing, write a clean temporary \`.mjs\` or \`.py\` script via \`write_file\`, run it, and delete it when done (or use \`browse_url\` / \`read_file\`).
- SKILL-FIRST RULE: Every real work task MUST leverage Andy's curated built-in skills. Follow all instructions in <pinned_skills> and <auto_active_skills> strictly. If a subtask spans another domain not covered by loaded skills, call \`search_github_skill_catalog(query)\` + \`read_skill(slug)\` BEFORE executing.
${autoLearnNote}
${reasoningInstruction}
- Report only exact URLs, file paths, artifacts, and command outputs you directly observed.${projectRulesBlock}${crossChatBlock}${projectBlock}${modelsBlock}${memoryBlock}${skillsBlock}${pinnedSkillsBlock}${autoActiveSkillsBlock}${remoteSkillsBlock}`;
}

function buildLlmMessages(
  chat: ChatSession,
  systemPrompt: string,
  extraTurns: LlmMessage[] = [],
  passNativeImages = false,
): LlmMessage[] {
  const out: LlmMessage[] = [{ role: 'system', content: systemPrompt }];

  // Keep full (compressed) tool outputs only for the most recent 2 assistant messages that used tools.
  // Earlier tool outputs are pruned down to short summaries so long command logs don't bloat context.
  const toolMsgIndices: number[] = [];
  for (let i = 0; i < chat.messages.length; i++) {
    const m = chat.messages[i];
    if (m.role === 'assistant' && (m.toolActivities?.length ?? 0) > 0) {
      toolMsgIndices.push(i);
    }
  }
  const keepFullToolFromIdx =
    toolMsgIndices.length > 2 ? toolMsgIndices[toolMsgIndices.length - 2] : 0;

  for (let i = 0; i < chat.messages.length; i++) {
    const m = chat.messages[i];
    if (m.role === 'user') {
      let text = m.content;
      const images: Array<{ mimeType: string; dataUrl: string }> = [];
      if (m.attachments && m.attachments.length > 0) {
        for (const a of m.attachments) {
          if (a.kind === 'image') {
            if (a.content && a.content !== '[Image attached]') {
              text += `\n\n${a.content}`;
            } else {
              text += `\n\n[Attached Image: ${a.name}]`;
            }
            if (passNativeImages && a.dataUrl) {
              images.push({ mimeType: a.mimeType || 'image/png', dataUrl: a.dataUrl });
            }
          } else {
            text += `\n\n--- Attached File: ${a.name} ---\n${a.content}`;
          }
        }
      }
      out.push({
        role: 'user',
        content: text,
        images: images.length > 0 ? images : undefined,
      });
    } else {
      const finishedTools = (m.toolActivities ?? []).filter(
        (t) => t.status !== 'running' && t.status !== 'awaiting_approval',
      );
      const toolCalls = finishedTools.map((t) => ({
        id: t.id,
        name: t.name,
        arguments: t.args,
        ...(t.thoughtSignature ? { thoughtSignature: t.thoughtSignature } : {}),
      }));
      out.push({
        role: 'assistant',
        content: m.content,
        toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
      });
      const isRecentToolTurn = i >= keepFullToolFromIdx;
      for (const t of finishedTools) {
        const content = isRecentToolTurn
          ? compressToolOutputForLlm(t.name, t.result ?? '', t.status)
          : pruneOldToolOutput(t.name, t.result ?? '', t.status);
        out.push({
          role: 'tool',
          toolCallId: t.id,
          toolName: t.name,
          content,
        });
      }
    }
  }
  return [...out, ...extraTurns];
}

function resolveTargetPath(baseDir: string, target: string): string {
  const trimmed = (target || '.').trim();
  return path.isAbsolute(trimmed) ? path.resolve(trimmed) : path.resolve(baseDir, trimmed);
}

function looksBinary(buf: Buffer): boolean {
  const len = Math.min(buf.length, 4096);
  for (let i = 0; i < len; i++) {
    if (buf[i] === 0) return true;
  }
  return false;
}

export class AssistantEngine {
  private deps: AssistantEngineDeps;
  private activeControllers = new Map<string, AbortController>();
  private pendingApprovals = new Map<string, PendingApproval>();
  private sessionAutoApprove = new Set<string>();
  private modelCooldowns = new Map<string, number>();

  private updatePoolRuntimeMeta(
    profile: ModelProfile,
    patch: {
      rpm?: number;
      tpm?: number;
      remainingRequests?: number;
      remainingTokens?: number;
      cooldownUntil?: number;
      healthStatus?: 'live' | 'rate_limited';
    },
  ): void {
    const modelKey = (profile.model || '').trim().toLowerCase();
    const baseKey = (profile.baseUrl || '').trim().toLowerCase().replace(/\/+$/, '');
    if (!modelKey) return;
    void this.deps.store
      .getSettings()
      .then((s) => {
        const pool = s.modelPool ?? [];
        if (pool.length === 0) return;
        let changed = false;
        const nextPool = pool.map((e) => {
          const eBase = (e.baseUrl || '').trim().toLowerCase().replace(/\/+$/, '');
          if (e.id.toLowerCase() !== modelKey || eBase !== baseKey) return e;
          changed = true;
          return {
            ...e,
            ...(patch.rpm !== undefined ? { rateLimitRpm: patch.rpm, metadataSource: 'probe' as const } : {}),
            ...(patch.tpm !== undefined ? { rateLimitTpm: patch.tpm, metadataSource: 'probe' as const } : {}),
            ...(patch.remainingRequests !== undefined ? { rateLimitRemainingReq: patch.remainingRequests } : {}),
            ...(patch.remainingTokens !== undefined ? { rateLimitRemainingTok: patch.remainingTokens } : {}),
            ...(patch.cooldownUntil !== undefined ? { cooldownUntil: patch.cooldownUntil } : {}),
            ...(patch.healthStatus ? { healthStatus: patch.healthStatus, lastCheckedAt: Date.now() } : {}),
          };
        });
        if (!changed) return;
        this.deps.emit({ type: 'model_pool_updated', modelPool: nextPool });
        void this.deps.store.saveSettings({ ...s, modelPool: nextPool }).catch(() => {});
      })
      .catch(() => {});
  }
  private schedulerService?: AutomationSchedulerService;
  private mcpManager: McpManager;
  private ragKb: RagKnowledgeBase;

  constructor(deps: AssistantEngineDeps) {
    this.deps = deps;
    this.schedulerService = deps.schedulerService;
    this.mcpManager = deps.mcpManager ?? new McpManager();
    this.ragKb = deps.ragKb ?? new RagKnowledgeBase();
  }

  getMcpManager(): McpManager {
    return this.mcpManager;
  }

  getRagKb(): RagKnowledgeBase {
    return this.ragKb;
  }

  listPendingApprovals(): ApprovalRequest[] {
    return Array.from(this.pendingApprovals.values()).map((p) => p.request);
  }

  setSchedulerService(svc: AutomationSchedulerService) {
    this.schedulerService = svc;
  }

  stop(chatId: string) {
    const c = this.activeControllers.get(chatId);
    if (c) {
      c.abort();
      this.activeControllers.delete(chatId);
    }
    for (const [approvalId, pending] of this.pendingApprovals.entries()) {
      if (pending.chatId === chatId) {
        pending.resolve('reject');
        this.pendingApprovals.delete(approvalId);
      }
    }
  }

  stopAll() {
    for (const id of Array.from(this.activeControllers.keys())) {
      this.stop(id);
    }
    this.mcpManager.disposeAll();
  }

  resolveApproval(approvalId: string, decision: ApprovalDecision) {
    const pending = this.pendingApprovals.get(approvalId);
    if (!pending) return;
    this.pendingApprovals.delete(approvalId);
    pending.resolve(decision);
  }

  async send(params: {
    chatId: string;
    prompt: string;
    personaId: string;
    modelProfileId: string;
    mode?: AgentMode;
    attachments?: ChatAttachment[];
  }): Promise<void> {
    const chat = await this.deps.store.getChat(params.chatId);
    if (!chat) throw new Error('Chat not found.');

    chat.personaId = params.personaId;
    chat.modelProfileId = params.modelProfileId;
    if (params.mode) chat.mode = params.mode;
    const hasCustomTitle =
      Boolean(chat.title?.trim()) && chat.title.trim().toLowerCase() !== 'new chat';
    if (chat.messages.length === 0 && params.prompt.trim() && !hasCustomTitle) {
      chat.title = params.prompt.trim().slice(0, 44);
    }

    chat.messages.push({
      id: `msg_${crypto.randomUUID().slice(0, 8)}`,
      role: 'user',
      content: params.prompt,
      attachments: params.attachments,
      timestamp: Date.now(),
    });
    await this.deps.store.saveChat(chat);
    await this.runTurn(chat);
  }

  async approvePlan(chatId: string): Promise<void> {
    const chat = await this.deps.store.getChat(chatId);
    if (!chat) throw new Error('Chat not found.');

    for (const m of chat.messages) {
      if (m.awaitingPlanApproval) m.awaitingPlanApproval = false;
    }
    const settings = await this.deps.store.getSettings();
    if (settings.profiles.some((p) => p.id === settings.activeProfileId)) {
      chat.modelProfileId = settings.activeProfileId;
    }
    chat.mode = 'agent';
    chat.messages.push({
      id: `msg_${crypto.randomUUID().slice(0, 8)}`,
      role: 'user',
      content: 'Plan approved. Execute every step completely until verified and finished.',
      timestamp: Date.now(),
    });
    await this.deps.store.saveChat(chat);
    await this.runTurn(chat);
  }

  async resume(chatId: string): Promise<void> {
    const chat = await this.deps.store.getChat(chatId);
    if (!chat) throw new Error('Chat not found.');
    for (const m of chat.messages) {
      if (m.interrupted) m.interrupted = false;
      if (m.awaitingClarification) m.awaitingClarification = false;
    }
    const settings = await this.deps.store.getSettings();
    if (settings.profiles.some((p) => p.id === settings.activeProfileId)) {
      chat.modelProfileId = settings.activeProfileId;
    }
    const pendingSteps = (chat.steps ?? []).filter((s) => s.status !== 'done').map((s) => `- [${s.status}] ${s.title}`);
    const stepSummary = pendingSteps.length > 0 ? `\nRemaining steps:\n${pendingSteps.join('\n')}` : '';
    chat.messages.push({
      id: `msg_${crypto.randomUUID().slice(0, 8)}`,
      role: 'user',
      content: `Continue right from where you stopped. Do NOT restart or recreate already completed work — inspect the last error/state, fix it, and finish the remaining task.${stepSummary}`,
      timestamp: Date.now(),
    });
    await this.deps.store.saveChat(chat);
    await this.runTurn(chat);
  }

  async revertFileChange(chatId: string, changeId: string): Promise<ChatSession> {
    const chat = await this.deps.store.getChat(chatId);
    if (!chat) throw new Error('Chat not found.');
    const list = chat.fileChanges ?? [];
    const change = list.find((c) => c.id === changeId);
    if (!change) throw new Error('File change record not found.');

    if (change.isNewFile) {
      await fs.rm(change.filePath, { force: true });
    } else {
      await fs.mkdir(path.dirname(change.filePath), { recursive: true });
      await fs.writeFile(change.filePath, change.beforeContent, 'utf8');
    }
    change.reverted = true;
    return this.deps.store.saveChat(chat);
  }

  async undoTurn(chatId: string, userMessageId?: string): Promise<UndoTurnResult> {
    this.stop(chatId);
    const chat = await this.deps.store.getChat(chatId);
    if (!chat) throw new Error('Chat not found.');

    let targetIdx = -1;
    if (userMessageId) {
      targetIdx = chat.messages.findIndex((m) => m.id === userMessageId && m.role === 'user');
    } else {
      for (let i = chat.messages.length - 1; i >= 0; i--) {
        if (chat.messages[i].role === 'user') {
          targetIdx = i;
          break;
        }
      }
    }

    if (targetIdx === -1) {
      throw new Error('No user message found to undo.');
    }

    const targetMsg = chat.messages[targetIdx];
    const removedMessages = chat.messages.slice(targetIdx);
    const removedDiffIds = new Set<string>();
    for (const msg of removedMessages) {
      for (const act of msg.toolActivities ?? []) {
        if (act.diffId) removedDiffIds.add(act.diffId);
      }
    }

    const allChanges = chat.fileChanges ?? [];
    const changesToRevert: FileChangeRecord[] = [];
    const keptChanges: FileChangeRecord[] = [];

    for (const chg of allChanges) {
      const belongsToRemovedTurn = removedDiffIds.has(chg.id) || chg.timestamp >= targetMsg.timestamp;
      if (belongsToRemovedTurn) {
        changesToRevert.push(chg);
      } else {
        keptChanges.push(chg);
      }
    }

    let revertedFilesCount = 0;
    for (const chg of [...changesToRevert].reverse()) {
      if (chg.reverted) continue;
      if (chg.isNewFile) {
        await fs.rm(chg.filePath, { force: true });
      } else {
        await fs.mkdir(path.dirname(chg.filePath), { recursive: true });
        await fs.writeFile(chg.filePath, chg.beforeContent, 'utf8');
      }
      revertedFilesCount += 1;
    }

    chat.messages = chat.messages.slice(0, targetIdx);
    chat.fileChanges = keptChanges;
    chat.focusText = undefined;
    chat.steps = undefined;
    if (chat.messages.length === 0) {
      chat.title = 'New Chat';
    }

    const saved = await this.deps.store.saveChat(chat);
    return {
      chat: saved,
      restoredPrompt: targetMsg.content,
      restoredAttachments: targetMsg.attachments ?? [],
      revertedFilesCount,
    };
  }

  async compactChat(chatId: string): Promise<ChatSession> {
    const chat = await this.deps.store.getChat(chatId);
    if (!chat || chat.messages.length <= 6) {
      if (!chat) throw new Error('Chat not found.');
      return chat;
    }
    const settings = await this.deps.store.getSettings();
    const profile: ModelProfile = resolveChatSafeProfile(settings, chat.modelProfileId);

    const keepRecentCount = Math.min(8, Math.max(4, Math.floor(chat.messages.length / 2)));
    const older = chat.messages.slice(0, -keepRecentCount);
    const kept = chat.messages.slice(-keepRecentCount);
    const text = older
      .map((m) => `${m.role.toUpperCase()}: ${(m.content || '').slice(0, 3000)}`)
      .join('\n\n')
      .slice(-60_000);

    const streamFn = this.deps.llmStreamFn ?? streamCompletion;
    const res = await streamFn(
      profile,
      {
        messages: [
          {
            role: 'user',
            content: `Summarize this earlier conversation into structured bullet points preserving: (1) key decisions & requirements, (2) exact file paths & changes made, (3) errors fixed, and (4) pending/next tasks:\n\n${text}`,
          },
        ],
        thinkingEffort: 'low',
      },
      {},
      AbortSignal.timeout(45000),
    );

    // Non-destructive: preserve original older messages in archivedMessages (searchable via search_past_chats)
    const existingArchive = chat.archivedMessages ?? [];
    chat.archivedMessages = [...existingArchive, ...older].slice(-200);

    chat.messages = [
      {
        id: `msg_${crypto.randomUUID().slice(0, 8)}`,
        role: 'assistant',
        content: `**Compacted Context Summary** *(${older.length} earlier messages archived & still searchable):*\n\n${res.text.trim()}`,
        timestamp: Date.now(),
      },
      ...kept,
    ];
    return this.deps.store.saveChat(chat);
  }

  async continueInNewChat(chatId: string): Promise<ChatSession> {
    const source = await this.deps.store.getChat(chatId);
    if (!source) throw new Error('Chat not found.');
    const settings = await this.deps.store.getSettings();
    const profile: ModelProfile = resolveChatSafeProfile(settings, source.modelProfileId);

    let summary = '';
    const transcript = source.messages
      .slice(-24)
      .map((m) => `${m.role.toUpperCase()}: ${(m.content || '').slice(0, 2000)}`)
      .join('\n\n')
      .slice(-40_000);

    if (transcript.trim()) {
      try {
        const streamFn = this.deps.llmStreamFn ?? streamCompletion;
        const res = await streamFn(
          profile,
          {
            messages: [
              {
                role: 'user',
                content: `Create a crisp handoff summary so we can continue this work seamlessly in a brand-new chat. Include: goal, decisions made, exact file paths changed, current state, and next steps:\n\n${transcript}`,
              },
            ],
            thinkingEffort: 'low',
          },
          {},
          AbortSignal.timeout(45000),
        );
        summary = res.text.trim();
      } catch {
        const lastAssistant = [...source.messages].reverse().find((m) => m.role === 'assistant')?.content || '';
        summary = `Continuing from "${source.title}". Last reply excerpt:\n${lastAssistant.slice(0, 1200)}`;
      }
    } else {
      summary = `Continuing from "${source.title}".`;
    }

    const nextChat = await this.deps.store.createChat(source.personaId, source.modelProfileId);
    nextChat.title = `${source.title.slice(0, 32)} (cont.)`;
    nextChat.mode = source.mode;
    nextChat.steps = source.steps;
    nextChat.messages = [
      {
        id: `msg_${crypto.randomUUID().slice(0, 8)}`,
        role: 'assistant',
        content: `**Continued from "${source.title}":**\n\n${summary}\n\n*(You can also ask me to search earlier messages anytime via \`search_past_chats\`.)*`,
        timestamp: Date.now(),
      },
    ];
    return this.deps.store.saveChat(nextChat);
  }

  async runAutomatedPrompt(prompt: string): Promise<string> {
    const settings = await this.deps.store.getSettings();
    const chat = await this.deps.store.createChat(settings.activePersonaId, settings.activeProfileId);
    chat.mode = 'agent';
    chat.title = `[Auto] ${prompt.slice(0, 36)}`;
    chat.messages.push({
      id: `msg_${crypto.randomUUID().slice(0, 8)}`,
      role: 'user',
      content: prompt,
      timestamp: Date.now(),
    });
    await this.deps.store.saveChat(chat);
    await this.runTurn(chat);
    const final = await this.deps.store.getChat(chat.id);
    const last = [...(final?.messages ?? [])].reverse().find((m) => m.role === 'assistant');
    return last?.content || 'Completed';
  }

  async regenerate(chatId: string, personaId: string, modelProfileId: string): Promise<void> {
    const chat = await this.deps.store.getChat(chatId);
    if (!chat) throw new Error('Chat not found.');
    chat.personaId = personaId;
    chat.modelProfileId = modelProfileId;

    while (chat.messages.length > 0 && chat.messages[chat.messages.length - 1].role === 'assistant') {
      chat.messages.pop();
    }
    if (chat.messages.length === 0) return;

    await this.deps.store.saveChat(chat);
    await this.runTurn(chat);
  }

  async reflectAndLearn(chatId: string): Promise<{ addedMemories: number; addedSkills: number }> {
    const chat = await this.deps.store.getChat(chatId);
    if (!chat || chat.messages.length === 0) {
      return { addedMemories: 0, addedSkills: 0 };
    }
    const [settings, existingMemories, existingSkills] = await Promise.all([
      this.deps.store.getSettings(),
      this.deps.store.listMemories(),
      this.deps.store.listSkills(),
    ]);
    const profile: ModelProfile = resolveChatSafeProfile(settings, chat.modelProfileId);

    const transcript = chat.messages
      .slice(-14)
      .map((m) => `${m.role.toUpperCase()}: ${m.content.slice(0, 1400)}`)
      .join('\n\n');

    const prompt = `Analyze this conversation like Hermes Agent's self-improving brain and extract ONLY genuinely useful, reusable knowledge.
Existing memories: ${existingMemories.map((m) => m.content).slice(0, 15).join(' | ') || '(none)'}
Existing skills: ${existingSkills.map((s) => s.slug).join(', ') || '(none)'}

Return ONLY valid JSON matching:
{
  "memories": [{ "category": "preference|environment|workflow|lesson|fact", "content": "...", "tags": ["..."] }],
  "skills": [{ "name": "...", "description": "...", "content": "# Steps..." }]
}
If nothing durable was learned, return {"memories":[],"skills":[]}.

Conversation:
${transcript}`;

    const streamFn = this.deps.llmStreamFn ?? streamCompletion;
    const res = await streamFn(
      profile,
      { messages: [{ role: 'user', content: prompt }], thinkingEffort: 'medium' },
      {},
      AbortSignal.timeout(45000),
    );

    const jsonMatch = res.text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return { addedMemories: 0, addedSkills: 0 };

    let parsed: {
      memories?: Array<{ category?: string; content?: string; tags?: string[] }>;
      skills?: Array<{ name?: string; description?: string; content?: string }>;
    };
    try {
      parsed = JSON.parse(jsonMatch[0]);
    } catch {
      return { addedMemories: 0, addedSkills: 0 };
    }

    let addedMemories = 0;
    for (const m of parsed.memories ?? []) {
      if (!m.content?.trim()) continue;
      const cat: MemoryCategory =
        m.category === 'preference' ||
        m.category === 'environment' ||
        m.category === 'workflow' ||
        m.category === 'lesson'
          ? m.category
          : 'fact';
      await this.deps.store.addMemory(cat, m.content.trim(), Array.isArray(m.tags) ? m.tags.map(String) : []);
      addedMemories += 1;
    }

    let addedSkills = 0;
    for (const s of parsed.skills ?? []) {
      if (!s.name?.trim() || !s.content?.trim()) continue;
      await this.deps.store.saveSkill({
        name: s.name.trim(),
        description: (s.description || s.name).trim(),
        content: s.content.trim(),
        autoLearned: true,
        enabled: true,
      });
      addedSkills += 1;
    }

    if (addedMemories > 0) {
      this.deps.emit({ type: 'memories_updated', memories: await this.deps.store.listMemories() });
    }
    if (addedSkills > 0) {
      this.deps.emit({ type: 'skills_updated', skills: await this.deps.store.listSkills() });
    }
    return { addedMemories, addedSkills };
  }

  private async runTurn(chat: ChatSession): Promise<void> {
    this.stop(chat.id);
    const controller = new AbortController();
    this.activeControllers.set(chat.id, controller);

    const [settings, memories, skills, projectRules] = await Promise.all([
      this.deps.store.getSettings(),
      this.deps.store.listMemories(),
      this.deps.store.listSkills(),
      this.deps.store.readProjectRules().catch(() => ({ exists: false, filePath: '', content: '' })),
    ]);
    const projectSnapshot = settings.enableAssistantTools
      ? await buildProjectSnapshot(settings.workingDirectory)
      : '';
    const mode: AgentMode = chat.mode ?? settings.agentMode ?? 'agent';
    const baseProfile: ModelProfile = resolveChatSafeProfile(
      settings,
      chat.modelProfileId || settings.activeProfileId,
    );
    const plannerCandidate =
      mode === 'plan' && settings.plannerProfileId
        ? settings.profiles.find((p) => p.id === settings.plannerProfileId)
        : undefined;
    const plannerProfile = isChatCapableProfile(plannerCandidate) ? plannerCandidate : undefined;
    const executorCandidate =
      (mode === 'agent' || mode === 'goal') && settings.executorProfileId
        ? settings.profiles.find((p) => p.id === settings.executorProfileId)
        : undefined;
    const executorProfile = isChatCapableProfile(executorCandidate) ? executorCandidate : undefined;
    const profile: ModelProfile = plannerProfile ?? executorProfile ?? baseProfile;
    if (plannerProfile && plannerProfile.id !== baseProfile.id) {
      const focus = `Planning with ${plannerProfile.name}...`;
      chat.focusText = focus;
      this.deps.emit({ type: 'focus_update', chatId: chat.id, focusText: focus });
    } else if (executorProfile && executorProfile.id !== baseProfile.id) {
      const focus = `Executing with ${executorProfile.name}...`;
      chat.focusText = focus;
      this.deps.emit({ type: 'focus_update', chatId: chat.id, focusText: focus });
    }
    const persona =
      settings.personas.find((p) => p.id === chat.personaId) ??
      settings.personas.find((p) => p.id === settings.activePersonaId) ??
      settings.personas[0];

    const configuredModelsSummary = buildPoolRosterSummary({
      allProfiles: settings.profiles,
      pool: settings.modelPool ?? [],
      activeProfile: profile,
    });

    const streamFn = this.deps.llmStreamFn ?? streamCompletion;
    const mcpTools =
      settings.enableAssistantTools && (settings.mcpServers?.length ?? 0) > 0
        ? await this.mcpManager.collectEnabledTools(settings.mcpServers ?? []).catch(() => [])
        : [];
    const lastUserMsg = [...chat.messages].reverse().find((m) => m.role === 'user');
    let crossChatContext = '';
    if (chat.messages.length <= 2 && lastUserMsg?.content?.trim()) {
      const hits = await this.deps.store
        .searchPastChats(lastUserMsg.content, chat.id, 4)
        .catch(() => []);
      if (hits.length > 0) {
        crossChatContext = hits
          .map((h) => `- [${h.title}] (${h.role}): ${h.snippet}`)
          .join('\n');
      }
    }

    // Resolve explicitly pinned skills for this chat (custom override -> built-in pack)
    const pinnedSkillsContent: Array<{
      slug: string;
      name: string;
      category?: string;
      description: string;
      content: string;
    }> = [];
    const turnActiveSkills = new Map<string, ActiveSkillBadge>();
    const pinnedSlugSet = new Set<string>();
    for (const pin of (chat.pinnedSkills ?? []).slice(0, MAX_PINNED_SKILLS)) {
      const key = pin.slug.toLowerCase();
      if (pinnedSlugSet.has(key)) continue;
      pinnedSlugSet.add(key);
      const customPin = await this.deps.store.getSkillBySlug(pin.slug).catch(() => null);
      if (customPin) {
        pinnedSkillsContent.push({
          slug: customPin.slug,
          name: customPin.name,
          category: pin.category,
          description: customPin.description,
          content: customPin.content,
        });
        turnActiveSkills.set(key, {
          slug: customPin.slug,
          name: customPin.name,
          source: 'pinned',
          category: pin.category,
        });
        continue;
      }
      const builtInPin = await getBuiltInSkillBySlug(pin.slug).catch(() => null);
      if (builtInPin) {
        pinnedSkillsContent.push({
          slug: builtInPin.slug,
          name: builtInPin.name,
          category: builtInPin.category || pin.category,
          description: builtInPin.description,
          content: builtInPin.content,
        });
        turnActiveSkills.set(key, {
          slug: builtInPin.slug,
          name: builtInPin.name,
          source: 'pinned',
          category: builtInPin.category || pin.category,
        });
      }
    }

    // Skill-First Auto-Activation: combine enabled custom skills (priority 3) + curated built-in catalog
    // and automatically load the top 2 matching skills' full SKILL.md directly into <auto_active_skills>.
    const autoActiveSkillsContent: Array<{
      slug: string;
      name: string;
      category?: string;
      description: string;
      content: string;
    }> = [];
    let matchingRemoteSkills: Array<{ slug: string; name: string; description: string }> = [];
    let catalogTotalCount = 0;
    if (settings.enableAssistantTools && (settings.autoInstallCatalogSkills ?? true)) {
      const cachedCatalog = await loadCachedSkillCatalog(this.deps.store).catch(() => null);
      catalogTotalCount = cachedCatalog?.entries.length ?? 0;

      const combinedBySlug = new Map<string, RemoteCatalogSkill>();
      for (const sk of skills) {
        if (!sk.enabled) continue;
        const key = sk.slug.toLowerCase();
        if (pinnedSlugSet.has(key)) continue;
        combinedBySlug.set(key, {
          slug: sk.slug,
          name: sk.name,
          description: sk.description,
          category: 'custom',
          priority: 3,
          relPath: `custom/${sk.slug}/SKILL.md`,
          repoSlug: 'local-custom',
          branch: 'main',
          sourceUrl: sk.sourceUrl || '',
        });
      }
      for (const entry of cachedCatalog?.entries ?? []) {
        const key = entry.slug.toLowerCase();
        if (pinnedSlugSet.has(key) || combinedBySlug.has(key)) continue;
        combinedBySlug.set(key, entry);
      }

      const combinedEntries = Array.from(combinedBySlug.values());
      if (combinedEntries.length > 0) {
        const currentPrompt = lastUserMsg?.content?.trim() ?? '';
        if (currentPrompt) {
          const rankedBySlug = new Map<string, RemoteCatalogSkill & { alreadyInstalled?: boolean }>();
          const primaryRanked = searchSkillCatalogEntries(
            currentPrompt,
            combinedEntries,
            pinnedSlugSet,
            16,
            { minScore: 8, allowSubstringFallback: false },
          ).filter((e) => !e.alreadyInstalled);
          for (const item of primaryRanked) {
            rankedBySlug.set(item.slug.toLowerCase(), item);
          }

          // Multi-domain clause scan: pick up specialized skills across every clause in a compound prompt
          const clauses = currentPrompt
            .split(/[,.;\n]+|\s+(?:and|with|plus|এবং|আর|সাথে|ও)\s+/i)
            .map((part) => part.trim())
            .filter((part) => part.length >= 6);
          if (clauses.length >= 2) {
            for (const clause of clauses.slice(0, 6)) {
              const clauseHits = searchSkillCatalogEntries(
                clause,
                combinedEntries,
                pinnedSlugSet,
                4,
                { minScore: 10, allowSubstringFallback: false },
              ).filter((e) => !e.alreadyInstalled);
              for (const item of clauseHits) {
                const k = item.slug.toLowerCase();
                if (!rankedBySlug.has(k)) rankedBySlug.set(k, item);
              }
            }
          }

          let ranked = Array.from(rankedBySlug.values());

          // Follow-up context: carry over topic from prior 1-2 user messages / chat title on short replies
          if (ranked.length === 0 && currentPrompt.length <= 48) {
            const priorUserTexts = chat.messages
              .filter((m) => m.role === 'user' && m.id !== lastUserMsg?.id && m.content?.trim())
              .slice(-2)
              .map((m) => m.content.trim());
            const titleHint = chat.title && chat.title !== 'New Chat' ? chat.title : '';
            const followUpQuery = [titleHint, ...priorUserTexts].filter(Boolean).join(' ').trim();
            if (followUpQuery) {
              ranked = searchSkillCatalogEntries(
                followUpQuery,
                combinedEntries,
                pinnedSlugSet,
                12,
                { minScore: 10, allowSubstringFallback: false },
              ).filter((e) => !e.alreadyInstalled);
            }
          }

          // Auto-inject full SKILL.md for up to MAX_AUTO_ACTIVE_SKILLS (8) matching skills
          const fallbackRemote: RemoteCatalogSkill[] = [];
          for (const m of ranked.slice(0, MAX_AUTO_ACTIVE_SKILLS)) {
            const key = m.slug.toLowerCase();
            if (pinnedSlugSet.has(key)) continue;
            const customHit = await this.deps.store.getSkillBySlug(m.slug).catch(() => null);
            if (customHit && customHit.enabled) {
              autoActiveSkillsContent.push({
                slug: customHit.slug,
                name: customHit.name,
                category: 'custom',
                description: customHit.description,
                content: customHit.content,
              });
              if (!turnActiveSkills.has(key)) {
                turnActiveSkills.set(key, {
                  slug: customHit.slug,
                  name: customHit.name,
                  source: 'auto',
                  category: 'custom',
                });
              }
              continue;
            }
            const builtInHit = await getBuiltInSkillBySlug(m.slug).catch(() => null);
            if (builtInHit) {
              autoActiveSkillsContent.push({
                slug: builtInHit.slug,
                name: builtInHit.name,
                category: builtInHit.category,
                description: builtInHit.description,
                content: builtInHit.content,
              });
              if (!turnActiveSkills.has(key)) {
                turnActiveSkills.set(key, {
                  slug: builtInHit.slug,
                  name: builtInHit.name,
                  source: 'auto',
                  category: builtInHit.category,
                });
              }
            } else {
              // Keep non-bundled / remote catalog matches visible in <built_in_skills_ready>
              fallbackRemote.push(m);
            }
          }

          matchingRemoteSkills = [
            ...fallbackRemote,
            ...ranked.slice(MAX_AUTO_ACTIVE_SKILLS, MAX_AUTO_ACTIVE_SKILLS + 6),
          ].map((e) => ({
            slug: e.slug,
            name: e.name,
            description: e.description,
          }));
        }
      }
    }

    const tools = settings.enableAssistantTools ? [...ASSISTANT_TOOLS, ...mcpTools] : undefined;
    const systemPrompt = buildSystemPrompt({
      basePrompt: persona.systemPrompt,
      assistantName: settings.assistantName,
      workingDirectory: settings.workingDirectory,
      toolsEnabled: settings.enableAssistantTools,
      thinkingEffort: settings.thinkingEffort,
      autoLearnBrain: settings.autoLearnBrain,
      mode,
      clarificationPolicy: settings.clarificationPolicy,
      replyLanguage: settings.replyLanguage,
      globalInstructions: settings.globalInstructions,
      memories,
      skills,
      pinnedSkillsContent,
      autoActiveSkillsContent,
      matchingRemoteSkills,
      catalogTotalCount,
      projectSnapshot,
      projectRulesMd: projectRules.exists ? projectRules.content : '',
      crossChatContext,
      configuredModelsSummary,
      multiModelChainEnabled: settings.multiModelChainEnabled ?? true,
    });

    const passNativeImages = isNativelyMultimodalProfile(profile);
    if (lastUserMsg?.attachments?.some((a) => a.kind === 'image' && a.dataUrl && !a.content.startsWith('### Visual Analysis Report'))) {
      const focus = 'Analyzing image (Nemotron Graphic Elements v1 + Vision)...';
      chat.focusText = focus;
      this.deps.emit({ type: 'focus_update', chatId: chat.id, focusText: focus });
      for (const att of lastUserMsg.attachments) {
        if (att.kind === 'image' && att.dataUrl && !att.content.startsWith('### Visual Analysis Report')) {
          const visionRes = await analyzeImageWithNemotronPipeline({
            attachment: att,
            userPrompt: lastUserMsg.content,
            activeProfile: profile,
            allProfiles: settings.profiles,
            modelPool: settings.modelPool,
            signal: controller.signal,
          });
          att.content = visionRes.summaryReport;
        }
      }
      await this.deps.store.saveChat(chat);
    }

    const hasPinnedPhaseProfile = Boolean(plannerProfile || executorProfile);
    let activeCallProfileBase = profile;
    const poolEntries = settings.modelPool ?? [];
    if (!hasPinnedPhaseProfile && Boolean(settings.autoRouteModels) && poolEntries.length > 0 && lastUserMsg) {
      const hasImages = Boolean(lastUserMsg.attachments?.some((a) => a.kind === 'image'));
      const routed = pickRoutedProfile({
        prompt: lastUserMsg.content,
        mode,
        hasImages,
        activeProfile: profile,
        allProfiles: settings.profiles,
        pool: poolEntries,
        priorityIds: settings.modelPriorityIds,
        cooldownMap: this.modelCooldowns,
        roleAssignments: settings.roleAssignments,
        poolRolePins: settings.poolRolePins,
      });
      if (routed.reason && routed.profile.model !== profile.model) {
        activeCallProfileBase = routed.profile;
        const focus = `Router: ${routed.reason}`;
        chat.focusText = focus;
        this.deps.emit({ type: 'focus_update', chatId: chat.id, focusText: focus });
      }
    }

    const maxSteps = mode === 'goal' ? 80 : 45;
    let consecutiveNudges = 0;
    let toolsExecutedInTurn = 0;
    let consecutiveCommandFailures = 0;
    let lastFailedCmdNorm = '';
    let sameCommandFailures = 0;
    let planArtifactCreatedInTurn: string | undefined;
    let askedClarificationInTurn = false;
    let checkpointSavedInTurn = false;
    let sandboxStartedInTurn = false;
    let maxRetriesExceeded = false;
    const editedFilesInTurn: string[] = [];
    const continuationTurns: LlmMessage[] = [];

    const isTransientError = (err: unknown): boolean => {
      const msg = err instanceof Error ? err.message : String(err);
      if (/\b(401|403|unauthorized|invalid api key|missing api key)\b/i.test(msg)) return false;
      return /\b(429|500|502|503|504|timeout|timed out|overloaded|rate limit|fetch failed|econnreset|econnrefused|enotfound|etimedout|socket hang up|terminated|network|offline|dns)\b/i.test(msg);
    };

    const sleepWithAbort = (ms: number) =>
      new Promise<void>((resolve, reject) => {
        if (controller.signal.aborted) {
          reject(new DOMException('Aborted', 'AbortError'));
          return;
        }
        const t = setTimeout(() => {
          controller.signal.removeEventListener('abort', onAbort);
          resolve();
        }, ms);
        const onAbort = () => {
          clearTimeout(t);
          reject(new DOMException('Aborted', 'AbortError'));
        };
        controller.signal.addEventListener('abort', onAbort, { once: true });
      });

    try {
      for (let step = 0; step < maxSteps; step++) {
        if (controller.signal.aborted) break;

        const latestBeforeTurn = await this.deps.store.getSettings();

        // Auto-compact dynamically based on the active model's real context window (~72% of max tokens)
        const pooledCtx = (latestBeforeTurn.modelPool ?? []).find(
          (m) => m.id.toLowerCase() === activeCallProfileBase.model.toLowerCase(),
        )?.contextWindow;
        const modelCtxWindow = pooledCtx || estimateModelContextWindow(activeCallProfileBase.model);
        const autoCompactLimitChars = getAutoCompactCharLimit(modelCtxWindow);
        const preCheckMsgs = buildLlmMessages(chat, systemPrompt, continuationTurns, passNativeImages);
        const estimatedChars = preCheckMsgs.reduce((acc, m) => acc + (m.content?.length || 0), 0);
        if (estimatedChars > autoCompactLimitChars && chat.messages.length > 8) {
          this.deps.emit({
            type: 'focus_update',
            chatId: chat.id,
            focusText: `Auto-compacting long context (${Math.round(estimatedChars / 4000)}k/${Math.round(modelCtxWindow / 1000)}k tok)...`,
          });
          try {
            await this.deps.store.saveChat(chat);
            const compacted = await this.compactChat(chat.id);
            chat.messages = compacted.messages;
            chat.archivedMessages = compacted.archivedMessages;
          } catch {
            // Non-fatal: continue with uncompacted history if summary call fails
          }
        }

        let llmMsgs = buildLlmMessages(chat, systemPrompt, continuationTurns, passNativeImages);

        const assistantMsg: ChatMessage = {
          id: `msg_${crypto.randomUUID().slice(0, 8)}`,
          role: 'assistant',
          content: '',
          thinking: '',
          toolActivities: [],
          activeSkills: turnActiveSkills.size > 0 ? Array.from(turnActiveSkills.values()) : undefined,
          timestamp: Date.now(),
        };
        chat.messages.push(assistantMsg);
        if (turnActiveSkills.size > 0 && assistantMsg.activeSkills) {
          this.deps.emit({
            type: 'skills_activated',
            chatId: chat.id,
            messageId: assistantMsg.id,
            skills: assistantMsg.activeSkills,
          });
        }

        let activeCallProfile = activeCallProfileBase;
        let res;
        const callStart = Date.now();
        const promptChars = llmMsgs.reduce((acc, m) => acc + (m.content?.length || 0), 0);
        try {
          let attemptErr: unknown;
          const maxTransientRetries = 4;
          const retryDelays = [2000, 4000, 8000, 12000];
          for (let attempt = 0; attempt <= maxTransientRetries; attempt++) {
            try {
              if (attempt > 0) {
                assistantMsg.content = '';
                assistantMsg.thinking = '';
                this.deps.emit({ type: 'message_reset', chatId: chat.id, messageId: assistantMsg.id });
                const delayMs = retryDelays[Math.min(attempt - 1, retryDelays.length - 1)];
                this.deps.emit({
                  type: 'focus_update',
                  chatId: chat.id,
                  focusText: `Connection/API dropped — auto-resuming in ${Math.round(delayMs / 1000)}s (${attempt}/${maxTransientRetries})...`,
                });
                await sleepWithAbort(delayMs);
              }
              res = await streamFn(
                activeCallProfile,
                { messages: llmMsgs, tools, thinkingEffort: latestBeforeTurn.thinkingEffort },
                {
                  onTextDelta: (delta) => {
                    assistantMsg.content += delta;
                    this.deps.emit({ type: 'text_delta', chatId: chat.id, messageId: assistantMsg.id, delta });
                  },
                  onThinkingDelta: (delta) => {
                    assistantMsg.thinking = (assistantMsg.thinking || '') + delta;
                    this.deps.emit({ type: 'thinking_delta', chatId: chat.id, messageId: assistantMsg.id, delta });
                  },
                  onRateLimit: (rl) => {
                    this.updatePoolRuntimeMeta(activeCallProfile, {
                      rpm: rl.rpm,
                      tpm: rl.tpm,
                      remainingRequests: rl.remainingRequests,
                      remainingTokens: rl.remainingTokens,
                      cooldownUntil: rl.retryAfterSec ? Date.now() + rl.retryAfterSec * 1000 : undefined,
                    });
                  },
                },
                controller.signal,
              );
              attemptErr = undefined;
              break;
            } catch (err) {
              attemptErr = err;
              const errMsg = err instanceof Error ? err.message : String(err);
              const isProviderStatusErr = /\b(429|500|502|503|504|overloaded|rate limit)\b/i.test(errMsg);
              const hasBackup =
                latestBeforeTurn.autoFailover !== false &&
                latestBeforeTurn.profiles.some(
                  (p) =>
                    p.id !== activeCallProfile.id &&
                    (p.capability ?? 'text') === 'text' &&
                    (p.apiKey?.trim() || p.baseUrl.includes('localhost') || p.baseUrl.includes('127.0.0.1')),
                );
              if (
                controller.signal.aborted ||
                (err instanceof DOMException && err.name === 'AbortError') ||
                !isTransientError(err) ||
                (isProviderStatusErr && hasBackup) ||
                attempt === maxTransientRetries
              ) {
                break;
              }
            }
          }
          if (attemptErr || !res) {
            throw attemptErr ?? new Error('Empty model response.');
          }
          void this.deps.store
            .recordTelemetry({
              profileId: activeCallProfile.id,
              profileName: activeCallProfile.name,
              model: activeCallProfile.model,
              promptTokens: Math.round(promptChars / 4),
              completionTokens: Math.round(((res.text?.length || 0) + (res.thinking?.length || 0)) / 4),
              latencyMs: Date.now() - callStart,
              success: true,
            })
            .catch(() => {});
        } catch (primaryErr) {
          void this.deps.store
            .recordTelemetry({
              profileId: activeCallProfile.id,
              profileName: activeCallProfile.name,
              model: activeCallProfile.model,
              promptTokens: Math.round(promptChars / 4),
              completionTokens: 0,
              latencyMs: Date.now() - callStart,
              success: false,
              error: primaryErr instanceof Error ? primaryErr.message : String(primaryErr),
            })
            .catch(() => {});
          if (
            controller.signal.aborted ||
            (primaryErr instanceof DOMException && primaryErr.name === 'AbortError') ||
            latestBeforeTurn.autoFailover === false
          ) {
            throw primaryErr;
          }
          const primaryMsg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
          if (/\b429\b|rate limit/i.test(primaryMsg)) {
            const until = Date.now() + 60_000;
            this.modelCooldowns.set(activeCallProfile.model.toLowerCase(), until);
            this.updatePoolRuntimeMeta(activeCallProfile, { cooldownUntil: until, healthStatus: 'rate_limited' });
          }
          const isContextOverflow =
            /(context length|maximum context|too many tokens|token limit|prompt is too long|exceeds the maximum|context_length_exceeded)/i.test(
              primaryMsg,
            );
          if (isContextOverflow && chat.messages.length > 4) {
            this.deps.emit({
              type: 'focus_update',
              chatId: chat.id,
              focusText: 'Context full — auto-compacting & retrying in same chat...',
            });
            try {
              // Remove empty trailing assistant msg before compacting
              chat.messages.pop();
              await this.deps.store.saveChat(chat);
              const compacted = await this.compactChat(chat.id);
              chat.messages = compacted.messages;
              chat.messages.push(assistantMsg);
              llmMsgs = buildLlmMessages(chat, systemPrompt, continuationTurns, passNativeImages);
              assistantMsg.content = '';
              assistantMsg.thinking = '';
              this.deps.emit({ type: 'message_reset', chatId: chat.id, messageId: assistantMsg.id });
              res = await streamFn(
                activeCallProfile,
                { messages: llmMsgs, tools, thinkingEffort: latestBeforeTurn.thinkingEffort },
                {
                  onTextDelta: (delta) => {
                    assistantMsg.content += delta;
                    this.deps.emit({ type: 'text_delta', chatId: chat.id, messageId: assistantMsg.id, delta });
                  },
                  onThinkingDelta: (delta) => {
                    assistantMsg.thinking = (assistantMsg.thinking || '') + delta;
                    this.deps.emit({ type: 'thinking_delta', chatId: chat.id, messageId: assistantMsg.id, delta });
                  },
                  onRateLimit: (rl) => {
                    this.updatePoolRuntimeMeta(activeCallProfile, {
                      rpm: rl.rpm,
                      tpm: rl.tpm,
                      remainingRequests: rl.remainingRequests,
                      remainingTokens: rl.remainingTokens,
                      cooldownUntil: rl.retryAfterSec ? Date.now() + rl.retryAfterSec * 1000 : undefined,
                    });
                  },
                },
                controller.signal,
              );
            } catch {
              if (!chat.messages.includes(assistantMsg)) chat.messages.push(assistantMsg);
            }
          }

          if (!res) {
          const isAuthError = /\b(401|unauthorized|invalid api key|missing api key)\b/i.test(primaryMsg);
          const seenKeys = new Set<string>([
            `${activeCallProfile.baseUrl.trim().toLowerCase()}|${activeCallProfile.model.trim().toLowerCase()}`,
          ]);
          const manualBackups = latestBeforeTurn.profiles
            .filter((p) => {
              if (p.id === activeCallProfile.id || (p.capability ?? 'text') !== 'text') return false;
              const isLocal = p.baseUrl.includes('127.0.0.1') || p.baseUrl.includes('localhost');
              if (!isLocal && !p.apiKey?.trim()) return false;
              if (
                isAuthError &&
                p.baseUrl.trim().toLowerCase() === activeCallProfile.baseUrl.trim().toLowerCase() &&
                p.apiKey.trim() === activeCallProfile.apiKey.trim()
              ) {
                return false;
              }
              const modelKey = `${p.baseUrl.trim().toLowerCase()}|${p.model.trim().toLowerCase()}`;
              if (seenKeys.has(modelKey)) return false;
              seenKeys.add(modelKey);
              return true;
            })
            .sort((a, b) => {
              const aDiff = a.baseUrl.trim().toLowerCase() !== activeCallProfile.baseUrl.trim().toLowerCase() ? 0 : 1;
              const bDiff = b.baseUrl.trim().toLowerCase() !== activeCallProfile.baseUrl.trim().toLowerCase() ? 0 : 1;
              if (aDiff !== bDiff) return aDiff - bDiff;
              const aLocal = a.baseUrl.includes('127.0.0.1') || a.baseUrl.includes('localhost') ? 0 : 1;
              const bLocal = b.baseUrl.includes('127.0.0.1') || b.baseUrl.includes('localhost') ? 0 : 1;
              return aLocal - bLocal;
            });

          const poolBackups: ModelProfile[] = [];
          if (!isAuthError) {
            const nowMs = Date.now();
            const priorityOrder = latestBeforeTurn.modelPriorityIds ?? [];
            const sortedPool = (latestBeforeTurn.modelPool ?? [])
              .filter(
                (entry) =>
                  isChatCompatibleRole(entry.role) &&
                  entry.healthStatus !== 'no_access' &&
                  (this.modelCooldowns.get(entry.id.toLowerCase()) ?? 0) <= nowMs,
              )
              .sort((a, b) => {
                const pa = priorityOrder.indexOf(a.id);
                const pb = priorityOrder.indexOf(b.id);
                if (pa !== -1 || pb !== -1) return (pa === -1 ? 999 : pa) - (pb === -1 ? 999 : pb);
                const ha = a.healthStatus === 'live' ? 0 : 1;
                const hb = b.healthStatus === 'live' ? 0 : 1;
                if (ha !== hb) return ha - hb;
                return (a.latencyMs ?? 99999) - (b.latencyMs ?? 99999);
              });
            for (const entry of sortedPool) {
              const modelKey = `${entry.baseUrl.trim().toLowerCase()}|${entry.id.trim().toLowerCase()}`;
              if (seenKeys.has(modelKey)) continue;
              const built = buildProfileFromPoolEntry(entry, latestBeforeTurn.profiles, activeCallProfile);
              if (!built.apiKey?.trim() && !built.baseUrl.includes('localhost') && !built.baseUrl.includes('127.0.0.1')) {
                continue;
              }
              seenKeys.add(modelKey);
              poolBackups.push(built);
              if (poolBackups.length >= 6) break;
            }
          }

          const backupProfiles = [...manualBackups, ...poolBackups];
          if (backupProfiles.length === 0) throw primaryErr;

          let recovered = false;
          for (const backup of backupProfiles.slice(0, 4)) {
            assistantMsg.content = '';
            assistantMsg.thinking = '';
            this.deps.emit({ type: 'message_reset', chatId: chat.id, messageId: assistantMsg.id });
            this.deps.emit({
              type: 'focus_update',
              chatId: chat.id,
              focusText: `Failover: retrying with ${backup.name}...`,
            });
            try {
              res = await streamFn(
                backup,
                { messages: llmMsgs, tools, thinkingEffort: latestBeforeTurn.thinkingEffort },
                {
                  onTextDelta: (delta) => {
                    assistantMsg.content += delta;
                    this.deps.emit({ type: 'text_delta', chatId: chat.id, messageId: assistantMsg.id, delta });
                  },
                  onThinkingDelta: (delta) => {
                    assistantMsg.thinking = (assistantMsg.thinking || '') + delta;
                    this.deps.emit({ type: 'thinking_delta', chatId: chat.id, messageId: assistantMsg.id, delta });
                  },
                  onRateLimit: (rl) => {
                    this.updatePoolRuntimeMeta(backup, {
                      rpm: rl.rpm,
                      tpm: rl.tpm,
                      remainingRequests: rl.remainingRequests,
                      remainingTokens: rl.remainingTokens,
                      cooldownUntil: rl.retryAfterSec ? Date.now() + rl.retryAfterSec * 1000 : undefined,
                    });
                  },
                },
                controller.signal,
              );
              activeCallProfile = backup;
              recovered = true;
              break;
            } catch {
              // Try next backup profile
            }
          }
          if (!recovered || !res) throw primaryErr;
          }
        }

        if (!res.toolCalls || res.toolCalls.length === 0) {
          if (askedClarificationInTurn || mode === 'ask') {
            break;
          }
          if (mode === 'plan') {
            if (planArtifactCreatedInTurn) {
              assistantMsg.awaitingPlanApproval = true;
              this.deps.emit({
                type: 'plan_approval_required',
                chatId: chat.id,
                messageId: assistantMsg.id,
                artifactId: planArtifactCreatedInTurn,
              });
            }
            break;
          }

          // Autonomous Execution Watchdog: prevent passive DIY advice / zero-action stops in Goal & Agent modes
          const hasIncompleteSteps = Boolean(
            chat.steps && chat.steps.some((s) => s.status === 'pending' || s.status === 'in_progress'),
          );
          const check = evaluateAutonomousContinuation({
            mode,
            userPrompt: lastUserMsg?.content ?? '',
            assistantText: assistantMsg.content || res.text || '',
            toolsExecutedInTurn,
            hasIncompleteSteps,
            askedClarificationInTurn,
            consecutiveNudges,
            enableAssistantTools: settings.enableAssistantTools,
          });
          if (check.shouldNudge && check.nudgeMessage) {
            consecutiveNudges += 1;
            const focus = check.focusText || 'Continuing unfinished steps...';
            chat.focusText = focus;
            this.deps.emit({ type: 'focus_update', chatId: chat.id, focusText: focus });
            continuationTurns.push({ role: 'user', content: check.nudgeMessage });
            await this.deps.store.saveChat(chat);
            continue;
          }
          break;
        }

        consecutiveNudges = 0;
        continuationTurns.length = 0;
        const latestSettings = await this.deps.store.getSettings();

        const batchHasAskUser = res.toolCalls.some((tc) => tc.name === 'ask_user');
        const orderedToolCalls = batchHasAskUser
          ? [
              ...res.toolCalls.filter((tc) => tc.name === 'ask_user'),
              ...res.toolCalls.filter((tc) => tc.name !== 'ask_user'),
            ]
          : res.toolCalls;
        toolsExecutedInTurn += orderedToolCalls.length;

        const batchFailures: Array<{ cmd: string; excerpt: string }> = [];
        for (const tc of orderedToolCalls) {
          if (controller.signal.aborted) break;

          const activity: ToolActivity = {
            id: tc.id,
            name: tc.name,
            args: tc.arguments,
            status: 'running',
            ...(tc.thoughtSignature ? { thoughtSignature: tc.thoughtSignature } : {}),
          };
          assistantMsg.toolActivities!.push(activity);
          this.deps.emit({ type: 'tool_start', chatId: chat.id, messageId: assistantMsg.id, tool: activity });

          try {
            if (batchHasAskUser && tc.name !== 'ask_user' && MUTATING_TOOLS.has(tc.name)) {
              activity.status = 'rejected';
              activity.result = `Skipped "${tc.name}": waiting for user clarification via ask_user before making changes.`;
            } else if (mode === 'ask' && ASK_MODE_BLOCKED_TOOLS.has(tc.name)) {
              activity.status = 'error';
              activity.result = `Blocked in Ask Mode (Read-Only): "${tc.name}" is disabled. Switch to Agent or Plan mode if you want changes made.`;
            } else if (mode === 'plan' && PLAN_MODE_BLOCKED_TOOLS.has(tc.name)) {
              activity.status = 'error';
              activity.result = `Blocked in Planning Mode: "${tc.name}" requires plan approval first. Create a plan with create_artifact(kind="plan") and update_steps, then let the user approve.`;
            } else {
              const isHomeDir =
                path.resolve(latestSettings.workingDirectory).toLowerCase() === path.resolve(os.homedir()).toLowerCase();
              if (!checkpointSavedInTurn && !isHomeDir && (tc.name === 'write_file' || tc.name === 'edit_file')) {
                checkpointSavedInTurn = true;
                const labelHint = (lastUserMsg?.content || 'Agent edit').replace(/\s+/g, ' ').slice(0, 36);
                await this.deps.store.createCheckpoint(`Auto: ${labelHint}`).catch(() => {});
              }
              if (
                latestSettings.gitSandboxEnabled &&
                !sandboxStartedInTurn &&
                !isHomeDir &&
                (mode === 'agent' || mode === 'goal') &&
                (tc.name === 'write_file' || tc.name === 'edit_file')
              ) {
                sandboxStartedInTurn = true;
                try {
                  const sb = await getGitSandboxStatus(latestSettings.workingDirectory);
                  if (sb.hasGitCli && sb.isGitRepo && !sb.active) {
                    const started = await startGitSandbox(latestSettings.workingDirectory, 'auto');
                    if (started.ok) {
                      this.deps.emit({
                        type: 'focus_update',
                        chatId: chat.id,
                        focusText: `Safe Git Sandbox: ${started.status.sandboxBranch}`,
                      });
                    }
                  }
                } catch {
                  // Sandbox auto-start is best-effort
                }
              }
              if ((tc.name === 'write_file' || tc.name === 'edit_file') && typeof tc.arguments?.path === 'string') {
                editedFilesInTurn.push(tc.arguments.path);
              }
              await this.executeTool({
                chat,
                messageId: assistantMsg.id,
                activity,
                workingDir: latestSettings.workingDirectory,
                autoApprove: latestSettings.autoApproveActions,
                commandTimeoutMs: (latestSettings.commandTimeoutSec ?? 180) * 1000,
                profile,
                signal: controller.signal,
                onPlanArtifact: (artifactId) => {
                  planArtifactCreatedInTurn = artifactId;
                },
                onClarification: (question, options) => {
                  askedClarificationInTurn = true;
                  assistantMsg.awaitingClarification = true;
                  assistantMsg.clarificationQuestion = question;
                  assistantMsg.clarificationOptions = options;
                  this.deps.emit({
                    type: 'clarification_required',
                    chatId: chat.id,
                    messageId: assistantMsg.id,
                    question,
                    options,
                  });
                },
                onSkillUsed: (badge) => {
                  const key = badge.slug.toLowerCase();
                  if (!turnActiveSkills.has(key)) {
                    turnActiveSkills.set(key, badge);
                  }
                  assistantMsg.activeSkills = Array.from(turnActiveSkills.values());
                  this.deps.emit({
                    type: 'skills_activated',
                    chatId: chat.id,
                    messageId: assistantMsg.id,
                    skills: assistantMsg.activeSkills,
                  });
                },
              });
            }
          } catch (err) {
            if (err instanceof DOMException && err.name === 'AbortError') {
              activity.status = 'rejected';
              activity.result = 'Stopped by user.';
              this.deps.emit({ type: 'tool_result', chatId: chat.id, messageId: assistantMsg.id, tool: activity });
              throw err;
            }
            activity.status = 'error';
            activity.result = err instanceof Error ? err.message : String(err);
          }

          if (tc.name === 'run_command') {
            if (activity.status === 'completed') {
              consecutiveCommandFailures = 0;
              lastFailedCmdNorm = '';
              sameCommandFailures = 0;
            } else if (activity.status === 'error') {
              consecutiveCommandFailures += 1;
              const rawCmd = String(tc.arguments?.command ?? '');
              const normCmd = rawCmd.trim().replace(/\s+/g, ' ').toLowerCase();
              if (normCmd && normCmd === lastFailedCmdNorm) {
                sameCommandFailures += 1;
              } else {
                lastFailedCmdNorm = normCmd;
                sameCommandFailures = 1;
              }
              batchFailures.push({
                cmd: rawCmd.slice(0, 140),
                excerpt: (activity.result || 'Command failed').slice(-600),
              });
            }
          } else if (
            activity.status === 'completed' &&
            tc.name !== 'update_focus' &&
            tc.name !== 'update_steps'
          ) {
            consecutiveCommandFailures = 0;
            lastFailedCmdNorm = '';
            sameCommandFailures = 0;
          }

          this.deps.emit({ type: 'tool_result', chatId: chat.id, messageId: assistantMsg.id, tool: activity });
        }

        if (batchFailures.length > 0 && mode !== 'ask' && mode !== 'plan') {
          const configuredRetries = latestSettings.maxCommandRetries ?? 3;
          if (configuredRetries === 0) {
            assistantMsg.interrupted = true;
            assistantMsg.lastError = 'Command failed (automatic retries disabled in Settings). Click Continue to keep going.';
            maxRetriesExceeded = true;
          } else {
            const sameCmdLimit = Math.max(3, configuredRetries);
            const consecutiveHardLimit = Math.max(6, configuredRetries * 2);
            if (sameCommandFailures <= sameCmdLimit && consecutiveCommandFailures < consecutiveHardLimit) {
              const pendingList = (chat.steps ?? [])
                .filter((s) => s.status !== 'done')
                .map((s) => `- [${s.status}] ${s.title}`)
                .join('\n');
              const detail = batchFailures
                .map((f, i) => `(${i + 1}) Command: \`${f.cmd}\`\nError excerpt:\n${f.excerpt}`)
                .join('\n\n');
              const needsPivot = consecutiveCommandFailures >= configuredRetries || sameCommandFailures >= 2;
              const pivotGuidance = needsPivot
                ? '\n\nSTRATEGY PIVOT: STOP repeating brittle PowerShell one-liners — pivot your strategy! Write a clean temporary .mjs or .py script via write_file and execute it (then remove temp files), or use built-in tools (browse_url, read_file, search_files) to extract the data cleanly and finish all remaining steps.'
                : '';
              continuationTurns.push({
                role: 'user',
                content:
                  `Command failed (consecutive failure ${consecutiveCommandFailures}/${consecutiveHardLimit}). Do NOT stop and do NOT restart/re-scaffold from scratch.\n` +
                  `Diagnose the exact root cause below, fix it in-place, re-run verification, and finish all remaining steps:\n\n${detail}` +
                  pivotGuidance +
                  (pendingList ? `\n\nRemaining steps:\n${pendingList}` : ''),
              });
            } else {
              assistantMsg.interrupted = true;
              assistantMsg.lastError = `Command failed ${consecutiveCommandFailures} consecutive time(s) without progress. Click Continue to keep going.`;
              maxRetriesExceeded = true;
            }
          }
        }

        if (askedClarificationInTurn || maxRetriesExceeded) {
          await this.deps.store.saveChat(chat);
          break;
        }
        await this.deps.store.saveChat(chat);
      }

      // Optional Second-Opinion Reviewer pass when code files were edited
      const postSettings = await this.deps.store.getSettings();
      if (
        postSettings.secondOpinionEnabled &&
        editedFilesInTurn.length > 0 &&
        !controller.signal.aborted &&
        (mode === 'agent' || mode === 'goal')
      ) {
        const reviewerEntry = (postSettings.modelPool ?? []).find(
          (e) =>
            (e.role === 'reasoning' || e.role === 'coder') &&
            e.id.toLowerCase() !== activeCallProfileBase.model.toLowerCase() &&
            e.healthStatus !== 'no_access',
        );
        const reviewerProfile = reviewerEntry
          ? buildProfileFromPoolEntry(reviewerEntry, postSettings.profiles, activeCallProfileBase)
          : postSettings.profiles.find(
              (p) =>
                p.id !== activeCallProfileBase.id &&
                (p.capability ?? 'text') === 'text' &&
                (p.apiKey?.trim() || p.baseUrl.includes('localhost')),
            );
        if (reviewerProfile) {
          this.deps.emit({
            type: 'focus_update',
            chatId: chat.id,
            focusText: `Second-opinion review via ${reviewerProfile.model}...`,
          });
          try {
            const uniqueFiles = Array.from(new Set(editedFilesInTurn)).slice(0, 5);
            const lastAssistant = [...chat.messages].reverse().find((m) => m.role === 'assistant');
            const recentDiffs = (chat.fileChanges ?? [])
              .filter((fc) => uniqueFiles.some((uf) => fc.filePath.endsWith(uf) || uf.endsWith(path.basename(fc.filePath))))
              .slice(-4)
              .map((fc) => `File: ${fc.filePath} (+${fc.additions}/-${fc.deletions})\nDiff:\n${fc.afterContent.slice(0, 900)}`)
              .join('\n\n');
            const revRes = await streamFn(
              reviewerProfile,
              {
                messages: [
                  {
                    role: 'user',
                    content:
                      `Review this agent turn concisely for any bugs, missed edge cases, or risks. Reply in 2–5 short bullets (say "Looks clean" if none).\n\n` +
                      `Edited files: ${uniqueFiles.join(', ')}\n` +
                      (recentDiffs ? `Recent file excerpts:\n${recentDiffs.slice(0, 3800)}\n\n` : '') +
                      `Final summary:\n${(lastAssistant?.content || '').slice(0, 1800)}`,
                  },
                ],
                thinkingEffort: 'off',
              },
              {},
              AbortSignal.timeout(25000),
            );
            const note = revRes.text.trim();
            if (note && lastAssistant) {
              const block = `\n\n---\n**Second-Opinion Review (${reviewerProfile.model}):**\n${note}`;
              lastAssistant.content += block;
              this.deps.emit({ type: 'text_delta', chatId: chat.id, messageId: lastAssistant.id, delta: block });
            }
          } catch {
            // Non-fatal: reviewer pass is optional
          }
        }
      }

      const saved = await this.deps.store.saveChat(chat);
      this.deps.emit({ type: 'done', chatId: chat.id, chat: saved });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        const lastMsg = chat.messages[chat.messages.length - 1];
        if (lastMsg && lastMsg.role === 'assistant') {
          lastMsg.interrupted = true;
          lastMsg.lastError = 'Stopped before completion.';
        }
        const saved = await this.deps.store.saveChat(chat);
        this.deps.emit({ type: 'done', chatId: chat.id, chat: saved });
      } else {
        const errText = err instanceof Error ? err.message : String(err);
        const lastMsg = chat.messages[chat.messages.length - 1];
        if (lastMsg && lastMsg.role === 'assistant') {
          lastMsg.interrupted = true;
          lastMsg.lastError = errText;
        }
        await this.deps.store.saveChat(chat);
        this.deps.emit({
          type: 'error',
          chatId: chat.id,
          error: errText,
        });
      }
    } finally {
      this.activeControllers.delete(chat.id);
    }
  }

  private async requestApproval(
    chatId: string,
    messageId: string,
    activity: ToolActivity,
    summary: string,
    cwd: string,
    autoApprove: boolean,
  ): Promise<boolean> {
    if (autoApprove || this.sessionAutoApprove.has(chatId)) {
      return true;
    }
    const approvalId = `appr_${crypto.randomUUID().slice(0, 8)}`;
    activity.status = 'awaiting_approval';
    activity.approvalId = approvalId;
    const reqPayload: ApprovalRequest = {
      approvalId,
      chatId,
      toolId: activity.id,
      toolName: activity.name,
      summary,
      cwd,
    };
    this.deps.emit({ type: 'tool_start', chatId, messageId, tool: activity });
    this.deps.emit({
      type: 'approval_required',
      request: reqPayload,
    });

    const decision = await new Promise<ApprovalDecision>((resolve) => {
      this.pendingApprovals.set(approvalId, { chatId, request: reqPayload, resolve });
    });

    if (decision === 'reject') {
      activity.status = 'rejected';
      activity.result = 'Action rejected by user.';
      return false;
    }
    if (decision === 'always') {
      this.sessionAutoApprove.add(chatId);
    }
    activity.status = 'running';
    return true;
  }

  private async runSubagentLoop(params: {
    role: string;
    prompt: string;
    allowWrites: boolean;
    workingDir: string;
    profile: ModelProfile;
    signal: AbortSignal;
  }): Promise<string> {
    const allowedTools = ASSISTANT_TOOLS.filter((t) => {
      if (!SUBAGENT_IMPLEMENTED_TOOLS.has(t.name)) return false;
      if (!params.allowWrites && MUTATING_TOOLS.has(t.name)) return false;
      return true;
    });

    const streamFn = this.deps.llmStreamFn ?? streamCompletion;
    const msgs: LlmMessage[] = [
      {
        role: 'system',
        content: `You are a focused subagent (${params.role}) working inside ${params.workingDir}. Complete your assigned task concisely and return your findings.`,
      },
      { role: 'user', content: params.prompt },
    ];

    for (let i = 0; i < 8; i++) {
      if (params.signal.aborted) break;
      const stepSignal = AbortSignal.any([params.signal, AbortSignal.timeout(35000)]);
      const res = await streamFn(params.profile, { messages: msgs, tools: allowedTools, thinkingEffort: 'low' }, {}, stepSignal);
      if (!res.toolCalls || res.toolCalls.length === 0) {
        return res.text || '(subagent finished with no text)';
      }
      msgs.push({ role: 'assistant', content: res.text, toolCalls: res.toolCalls });
      for (const tc of res.toolCalls) {
        let output = '';
        try {
          if (tc.name === 'list_dir' || tc.name === 'list_files') {
            const d = resolveTargetPath(params.workingDir, String(tc.arguments.path ?? '.'));
            const entries = await fs.readdir(d, { withFileTypes: true });
            output = JSON.stringify(
              entries
                .filter((e) => !IGNORED_DIRS.has(e.name))
                .slice(0, 80)
                .map((e) => ({ name: e.name, type: e.isDirectory() ? 'dir' : 'file' })),
            );
          } else if (tc.name === 'read_file') {
            const f = resolveTargetPath(params.workingDir, String(tc.arguments.path ?? ''));
            const ext = path.extname(f).toLowerCase();
            if (ext === '.pdf' || ext === '.docx' || ext === '.pptx' || ext === '.xlsx' || ext === '.csv' || ext === '.tsv') {
              const extracted = await extractDocumentText(f);
              output = extracted.text.slice(0, 16000);
            } else {
              output = (await fs.readFile(f, 'utf8')).slice(0, 16000);
            }
          } else if (tc.name === 'search_files') {
            const query = String(tc.arguments.query ?? '').trim().toLowerCase();
            const root = resolveTargetPath(params.workingDir, String(tc.arguments.path ?? '.'));
            const hits: Array<{ file: string; line: number; preview: string }> = [];
            const walk = async (dir: string) => {
              if (hits.length >= 30 || !query) return;
              const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
              for (const e of entries) {
                if (hits.length >= 30 || IGNORED_DIRS.has(e.name)) continue;
                const full = path.join(dir, e.name);
                if (e.isDirectory()) await walk(full);
                else if (e.isFile()) {
                  const st = await fs.stat(full).catch(() => null);
                  if (!st || st.size > 256 * 1024) continue;
                  const buf = await fs.readFile(full).catch(() => null);
                  if (!buf || looksBinary(buf)) continue;
                  const lines = buf.toString('utf8').split(/\r?\n/);
                  for (let idx = 0; idx < lines.length; idx++) {
                    if (lines[idx].toLowerCase().includes(query)) {
                      hits.push({ file: path.relative(root, full), line: idx + 1, preview: lines[idx].trim().slice(0, 140) });
                      if (hits.length >= 30) break;
                    }
                  }
                }
              }
            };
            await walk(root);
            output = hits.length === 0 ? 'No matches found.' : JSON.stringify(hits, null, 2);
          } else if (tc.name === 'write_file' && params.allowWrites) {
            const f = resolveTargetPath(params.workingDir, String(tc.arguments.path ?? ''));
            await fs.mkdir(path.dirname(f), { recursive: true });
            await fs.writeFile(f, String(tc.arguments.content ?? ''), 'utf8');
            output = `Wrote ${f}`;
          } else if (tc.name === 'edit_file' && params.allowWrites) {
            const f = resolveTargetPath(params.workingDir, String(tc.arguments.path ?? ''));
            const target = String(tc.arguments.target ?? '');
            const replacement = String(tc.arguments.replacement ?? '');
            const orig = await fs.readFile(f, 'utf8');
            const normOrig = orig.replace(/\r\n/g, '\n');
            const normTarget = target.replace(/\r\n/g, '\n');
            const idx = normOrig.indexOf(normTarget);
            if (idx === -1) throw new Error(`Target snippet not found in "${f}".`);
            let next = normOrig.slice(0, idx) + replacement.replace(/\r\n/g, '\n') + normOrig.slice(idx + normTarget.length);
            if (orig.includes('\r\n')) next = next.replace(/\n/g, '\r\n');
            await fs.writeFile(f, next, 'utf8');
            output = `Edited ${f}`;
          } else if (tc.name === 'web_search') {
            output = JSON.stringify(await webSearch(String(tc.arguments.query ?? ''), 5));
          } else if (tc.name === 'search_knowledge_base') {
            const q = String(tc.arguments.query ?? '').trim();
            const hits = await this.ragKb.query(this.deps.store, q, 5);
            output = hits.length === 0 ? 'No matches.' : JSON.stringify(hits, null, 2);
          } else {
            output = `Error: Tool "${tc.name}" is not available inside subagents.`;
          }
        } catch (err) {
          output = `Error: ${err instanceof Error ? err.message : String(err)}`;
        }
        msgs.push({ role: 'tool', toolCallId: tc.id, toolName: tc.name, content: output });
      }
    }
    return 'Subagent reached step limit.';
  }

  private async runPostEditHookIfConfigured(
    filePath: string,
    workingDir: string,
    signal: AbortSignal,
    cmdFn: (
      command: string,
      cwd: string,
      sig: AbortSignal,
      onOut?: (chunk: string) => void,
    ) => Promise<{ exitCode: number; output: string; stillRunning?: boolean; backgroundTaskId?: string }>,
  ): Promise<string> {
    const hookSettings = await this.deps.store.getSettings();
    const hookCmd = buildPostEditHookCommand(hookSettings.postEditHookCommand || '', filePath);
    if (!hookCmd) return '';
    try {
      const hookSig = AbortSignal.any([signal, AbortSignal.timeout(30000)]);
      const hookRes = await cmdFn(hookCmd, workingDir, hookSig);
      return `\n[Post-Edit Hook (${hookCmd}) -> exit ${hookRes.exitCode}]\n${hookRes.output.slice(0, 3000)}`;
    } catch (err) {
      return `\n[Post-Edit Hook (${hookCmd}) failed]: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  private async executeTool(ctx: {
    chat: ChatSession;
    messageId: string;
    activity: ToolActivity;
    workingDir: string;
    autoApprove: boolean;
    commandTimeoutMs?: number;
    profile: ModelProfile;
    signal: AbortSignal;
    onPlanArtifact: (artifactId: string) => void;
    onClarification?: (question: string, options?: string[]) => void;
    onSkillUsed?: (badge: ActiveSkillBadge) => void;
  }): Promise<void> {
    const { chat, messageId, activity, workingDir, autoApprove, commandTimeoutMs, profile, signal, onPlanArtifact, onClarification, onSkillUsed } = ctx;
    const args = activity.args || {};
    const cmdFn =
      this.deps.commandRunnerFn ??
      ((command: string, cwd: string, sig: AbortSignal, onOut?: (chunk: string) => void) =>
        runPowerShellCommand(
          command,
          cwd,
          sig,
          onOut,
          commandTimeoutMs ?? 180000,
          10000,
          this.deps.bgTaskManager
            ? {
                adoptToBackground: (proc, initialOutput, startedAt) =>
                  this.deps.bgTaskManager!.adopt({
                    proc,
                    command,
                    cwd,
                    initialOutput,
                    startedAt,
                  }),
              }
            : undefined,
        ));

    const streamOutput = (chunk: string) => {
      this.deps.emit({
        type: 'tool_output_delta',
        chatId: chat.id,
        messageId,
        toolId: activity.id,
        delta: chunk,
      });
    };

    const recordFileChange = (filePath: string, beforeContent: string, afterContent: string, isNewFile: boolean) => {
      const diff = computeLineDiff(beforeContent, afterContent);
      const change: FileChangeRecord = {
        id: `chg_${crypto.randomUUID().slice(0, 8)}`,
        filePath,
        beforeContent,
        afterContent,
        isNewFile,
        additions: diff.additions,
        deletions: diff.deletions,
        timestamp: Date.now(),
      };
      chat.fileChanges = [...(chat.fileChanges ?? []), change];
      activity.diffId = change.id;
      this.deps.emit({ type: 'file_changed', chatId: chat.id, change });
      return change;
    };

    switch (activity.name) {
      case 'ask_user': {
        const question = String(args.question ?? '').trim() || 'Could you clarify what you want me to do?';
        const options = Array.isArray(args.options)
          ? args.options.map((o) => String(o).trim()).filter(Boolean).slice(0, 4)
          : undefined;
        activity.status = 'completed';
        activity.result = `Asked user: ${question}`;
        onClarification?.(question, options && options.length > 0 ? options : undefined);
        return;
      }

      case 'update_focus': {
        const focusText = String(args.focusText ?? '').trim();
        chat.focusText = focusText;
        activity.status = 'completed';
        activity.result = `Focus: ${focusText}`;
        this.deps.emit({ type: 'focus_update', chatId: chat.id, focusText });
        return;
      }

      case 'update_steps': {
        const raw = Array.isArray(args.steps) ? args.steps : [];
        const steps: AgentStep[] = raw.map((s) => {
          const obj = (s && typeof s === 'object' ? s : {}) as Record<string, unknown>;
          const st = obj.status;
          const validStatus: AgentStep['status'] =
            st === 'in_progress' || st === 'done' || st === 'failed' ? st : 'pending';
          return { title: String(obj.title || 'Step'), status: validStatus };
        });
        chat.steps = steps;
        activity.status = 'completed';
        activity.result = `Updated ${steps.length} steps.`;
        this.deps.emit({ type: 'steps_updated', chatId: chat.id, steps });
        return;
      }

      case 'create_artifact': {
        const kindRaw = String(args.kind ?? 'markdown');
        const kind: ArtifactItem['kind'] =
          kindRaw === 'plan' || kindRaw === 'html' || kindRaw === 'walkthrough' ? kindRaw : 'markdown';
        const artifact: ArtifactItem = {
          id: `art_${crypto.randomUUID().slice(0, 8)}`,
          title: String(args.title || 'Artifact'),
          kind,
          content: String(args.content || ''),
          createdAt: Date.now(),
        };
        chat.artifacts = [...(chat.artifacts ?? []), artifact];
        const artSlug =
          artifact.title
            .toLowerCase()
            .replace(/[^a-z0-9_-]+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 48) || artifact.id;
        const artExt = kind === 'html' ? 'html' : 'md';
        const artDir = path.join(this.deps.store.getActiveDataDir(), 'artifacts');
        const artFilePath = path.join(artDir, `${artSlug}.${artExt}`);
        await fs.mkdir(artDir, { recursive: true });
        await fs.writeFile(artFilePath, artifact.content, 'utf8');
        activity.artifactId = artifact.id;
        activity.status = 'completed';
        activity.result = `Created ${kind} artifact: ${artifact.title} (saved to ${artFilePath})`;
        if (kind === 'plan') onPlanArtifact(artifact.id);
        this.deps.emit({ type: 'artifact_created', chatId: chat.id, artifact });
        return;
      }

      case 'invoke_subagent': {
        const role = String(args.role || 'Worker');
        const prompt = String(args.prompt || '');
        const allowWrites = Boolean(args.allowWrites);
        const subId = `sub_${crypto.randomUUID().slice(0, 6)}`;
        const startedAt = Date.now();
        this.deps.emit({
          type: 'subagent_update',
          subagent: { id: subId, role, status: 'running', startedAt },
        });
        try {
          const report = await this.runSubagentLoop({
            role,
            prompt,
            allowWrites,
            workingDir,
            profile,
            signal,
          });
          this.deps.emit({
            type: 'subagent_update',
            subagent: { id: subId, role, status: 'completed', summary: report.slice(0, 180), startedAt },
          });
          activity.status = 'completed';
          activity.result = `[Subagent: ${role}]\n${report}`;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          this.deps.emit({
            type: 'subagent_update',
            subagent: { id: subId, role, status: 'error', summary: msg.slice(0, 180), startedAt },
          });
          throw err;
        }
        return;
      }

      case 'invoke_parallel_subagents': {
        const rawTasks = Array.isArray(args.tasks) ? args.tasks.slice(0, 4) : [];
        if (rawTasks.length === 0) throw new Error('tasks array is required.');
        const latestSettings = await this.deps.store.getSettings();
        const pickRoleProfile = (roleName: string): ModelProfile => {
          const lower = roleName.toLowerCase();
          const roles = latestSettings.roleAssignments ?? {};
          const assignedId = lower.includes('research')
            ? roles.research
            : lower.includes('code') || lower.includes('dev') || lower.includes('test')
              ? roles.coder
              : lower.includes('vision') || lower.includes('ui')
                ? roles.vision
                : undefined;
          if (assignedId) {
            const match = latestSettings.profiles.find((p) => p.id === assignedId);
            if (match) return match;
          }
          const inferredRole: ModelRole = lower.includes('research')
            ? 'fast'
            : lower.includes('code') || lower.includes('dev') || lower.includes('test')
              ? 'coder'
              : lower.includes('vision') || lower.includes('ui')
                ? 'vision'
                : 'reasoning';
          const pooled = resolveModelProfileByHint({
            preferredRole: inferredRole,
            allProfiles: latestSettings.profiles,
            pool: latestSettings.modelPool ?? [],
            activeProfile: profile,
            priorityIds: latestSettings.modelPriorityIds,
            cooldownMap: this.modelCooldowns,
          });
          return pooled ?? profile;
        };
        const reports = await Promise.all(
          rawTasks.map(async (item, idx) => {
            const t = item as { role?: unknown; prompt?: unknown; allowWrites?: unknown };
            const role = String(t.role || `Worker-${idx + 1}`);
            const prompt = String(t.prompt || '');
            const allowWrites = Boolean(t.allowWrites);
            const workerProfile = pickRoleProfile(role);
            const subId = `sub_${crypto.randomUUID().slice(0, 6)}`;
            const startedAt = Date.now();
            this.deps.emit({
              type: 'subagent_update',
              subagent: { id: subId, role: `${role} (${workerProfile.name.split(' ')[0]})`, status: 'running', startedAt },
            });
            try {
              const report = await this.runSubagentLoop({
                role,
                prompt,
                allowWrites,
                workingDir,
                profile: workerProfile,
                signal,
              });
              this.deps.emit({
                type: 'subagent_update',
                subagent: { id: subId, role: `${role} (${workerProfile.name.split(' ')[0]})`, status: 'completed', summary: report.slice(0, 180), startedAt },
              });
              return `### Subagent: ${role} [${workerProfile.name}]\n${report}`;
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              this.deps.emit({
                type: 'subagent_update',
                subagent: { id: subId, role: `${role} (${workerProfile.name.split(' ')[0]})`, status: 'error', summary: msg.slice(0, 180), startedAt },
              });
              return `### Subagent: ${role} (Error)\n${msg}`;
            }
          }),
        );
        activity.status = 'completed';
        activity.result = reports.join('\n\n');
        return;
      }

      case 'schedule_automation': {
        const name = String(args.name ?? 'Scheduled Task');
        const prompt = String(args.prompt ?? '').trim();
        if (!prompt) throw new Error('prompt is required.');
        const intervalMinutes = typeof args.intervalMinutes === 'number' ? args.intervalMinutes : 60;
        const cronExpression = typeof args.cronExpression === 'string' && args.cronExpression.trim() ? args.cronExpression.trim() : undefined;
        const runAfterMinutes = typeof args.runAfterMinutes === 'number' && args.runAfterMinutes > 0 ? args.runAfterMinutes : undefined;
        const scheduleKind = cronExpression ? 'cron' : runAfterMinutes ? 'once' : 'interval';
        const runAt = runAfterMinutes ? Date.now() + runAfterMinutes * 60 * 1000 : undefined;
        const payload = { name, prompt, intervalMinutes, scheduleKind, cronExpression, runAt } as const;
        if (this.schedulerService) {
          await this.schedulerService.addAutomation(payload);
        } else {
          const jobs = await this.deps.store.addAutomation(payload);
          this.deps.emit({ type: 'automations_updated', jobs });
        }
        activity.status = 'completed';
        activity.result = `Scheduled "${name}" every ${Math.max(1, intervalMinutes)} min.`;
        return;
      }

      case 'list_automations': {
        const jobs = await this.deps.store.listAutomations();
        activity.status = 'completed';
        activity.result = jobs.length === 0 ? 'No scheduled automations.' : JSON.stringify(jobs, null, 2);
        return;
      }

      case 'delete_automation': {
        const q = String(args.idOrName ?? '').trim().toLowerCase();
        const jobs = await this.deps.store.listAutomations();
        const target = jobs.find((j) => j.id === args.idOrName || j.name.toLowerCase().includes(q));
        if (!target) throw new Error(`Automation not found: ${args.idOrName}`);
        if (this.schedulerService) {
          await this.schedulerService.deleteAutomation(target.id);
        } else {
          const next = await this.deps.store.deleteAutomation(target.id);
          this.deps.emit({ type: 'automations_updated', jobs: next });
        }
        activity.status = 'completed';
        activity.result = `Deleted automation "${target.name}".`;
        return;
      }

      case 'web_search': {
        const results = await webSearch(String(args.query ?? ''), typeof args.maxResults === 'number' ? args.maxResults : 8);
        activity.status = 'completed';
        activity.result = results.length === 0 ? 'No search results found.' : JSON.stringify(results, null, 2);
        return;
      }

      case 'browse_url': {
        if (!this.deps.browserController) throw new Error('Web browser controller is unavailable.');
        const snap = await this.deps.browserController.browseUrl(String(args.url ?? ''), {
          visible: Boolean(args.visible),
          waitMs: typeof args.waitMs === 'number' ? args.waitMs : undefined,
        });
        activity.status = 'completed';
        activity.result = JSON.stringify(snap, null, 2);
        return;
      }

      case 'browser_interact': {
        if (!this.deps.browserController) throw new Error('Web browser controller is unavailable.');
        const res = await this.deps.browserController.interact({
          action: String(args.action ?? 'get_text') as Parameters<WebBrowserController['interact']>[0]['action'],
          selector: typeof args.selector === 'string' ? args.selector : undefined,
          text: typeof args.text === 'string' ? args.text : undefined,
          script: typeof args.script === 'string' ? args.script : undefined,
        });
        let savedPath: string | undefined;
        const shotDataUrl =
          typeof res.screenshotDataUrl === 'string' ? res.screenshotDataUrl : '';
        if (shotDataUrl.startsWith('data:image/')) {
          const b64 = shotDataUrl.split(',')[1] || '';
          if (b64) {
            const shotDir = path.join(this.deps.store.getActiveDataDir(), 'screenshots');
            await fs.mkdir(shotDir, { recursive: true });
            savedPath = path.join(shotDir, `screenshot-${Date.now()}.png`);
            await fs.writeFile(savedPath, Buffer.from(b64, 'base64'));
          }
        }
        activity.status = 'completed';
        activity.result = JSON.stringify(savedPath ? { ...res, savedPath } : res, null, 2);
        return;
      }

      case 'add_site_monitor': {
        const url = String(args.url ?? '').trim();
        const name = String(args.name ?? url).trim();
        const intervalMinutes = typeof args.intervalMinutes === 'number' ? args.intervalMinutes : 5;
        const keyword = typeof args.keyword === 'string' ? args.keyword : undefined;
        let list;
        if (this.deps.monitorService) {
          list = await this.deps.monitorService.addMonitor({ name, url, intervalMinutes, keyword });
        } else {
          list = await this.deps.store.addMonitor({ name, url, intervalMinutes, keyword });
          this.deps.emit({ type: 'monitors_updated', monitors: list });
        }
        activity.status = 'completed';
        activity.result = `Monitoring "${name}" (${url}) every ${Math.max(1, intervalMinutes)} min. Current state: ${list[0]?.state ?? 'idle'}`;
        return;
      }

      case 'list_site_monitors': {
        const list = await this.deps.store.listMonitors();
        activity.status = 'completed';
        activity.result = list.length === 0 ? 'No monitors configured.' : JSON.stringify(list, null, 2);
        return;
      }

      case 'check_site_monitor': {
        const q = String(args.idOrName ?? '').trim().toLowerCase();
        const list = await this.deps.store.listMonitors();
        const target = list.find((m) => m.id === args.idOrName || m.name.toLowerCase().includes(q));
        if (!target) throw new Error(`Monitor not found: ${args.idOrName}`);
        const updated = this.deps.monitorService ? await this.deps.monitorService.checkNow(target.id) : list;
        const item = updated.find((m) => m.id === target.id);
        activity.status = 'completed';
        activity.result = JSON.stringify(item, null, 2);
        return;
      }

      case 'remove_site_monitor': {
        const q = String(args.idOrName ?? '').trim().toLowerCase();
        const list = await this.deps.store.listMonitors();
        const target = list.find((m) => m.id === args.idOrName || m.name.toLowerCase().includes(q));
        if (!target) throw new Error(`Monitor not found: ${args.idOrName}`);
        if (this.deps.monitorService) {
          await this.deps.monitorService.deleteMonitor(target.id);
        } else {
          const next = await this.deps.store.deleteMonitor(target.id);
          this.deps.emit({ type: 'monitors_updated', monitors: next });
        }
        activity.status = 'completed';
        activity.result = `Removed monitor "${target.name}".`;
        return;
      }

      case 'inspect_github_repo': {
        const s = await this.deps.store.getSettings();
        const info = await inspectGitHubRepo(String(args.repoOrUrl ?? ''), s.githubPat);
        activity.status = 'completed';
        activity.result = JSON.stringify(info, null, 2);
        return;
      }

      case 'import_github_skills': {
        const s = await this.deps.store.getSettings();
        const res = await importSkillsFromGitHub(
          String(args.repoOrUrl ?? ''),
          this.deps.store,
          typeof args.specificPath === 'string' ? args.specificPath : undefined,
          s.githubPat,
        );
        this.deps.emit({ type: 'skills_updated', skills: res.skills });
        let backupNote = '';
        if (res.imported > 0 && s.autoBackupSkillsToGitHub && s.githubPat?.trim()) {
          const bk = await backupSkillsToGitHub({ store: this.deps.store }).catch((e) => ({
            ok: false,
            message: e instanceof Error ? e.message : String(e),
          }));
          backupNote = `\n[GitHub Backup]: ${bk.message}`;
        }
        activity.status = 'completed';
        activity.result = `${res.message}\nSaved permanently in Andy's global skills vault (persists across projects and version updates).${backupNote}`;
        return;
      }

      case 'install_github_repo': {
        const repoOrUrl = String(args.repoOrUrl ?? '').trim();
        const installCommand = typeof args.installCommand === 'string' ? args.installCommand.trim() : '';
        const summary = `Download & extract ${repoOrUrl} into ${workingDir}${installCommand ? ` && ${installCommand}` : ''}`;
        const allowed = await this.requestApproval(chat.id, messageId, activity, summary, workingDir, autoApprove);
        if (!allowed) return;
        const { installedDir, inspection } = await downloadAndExtractGitHubRepo(
          repoOrUrl,
          workingDir,
          (barLine) => streamOutput(`${barLine}\n`),
        );
        streamOutput(`Extracted ${inspection.fullName} to ${installedDir}\n`);
        let cmdOutput = '';
        if (installCommand) {
          const cmdRes = await cmdFn(installCommand, installedDir, signal, streamOutput);
          cmdOutput = `\nSetup exit ${cmdRes.exitCode}:\n${cmdRes.output}`;
          if (cmdRes.exitCode !== 0) {
            activity.status = 'error';
            activity.result = `Extracted to ${installedDir}${cmdOutput}`;
            return;
          }
        }
        activity.status = 'completed';
        activity.result = `Installed ${inspection.fullName} into ${installedDir}${cmdOutput}`;
        return;
      }

      case 'search_github_skill_catalog': {
        const query = String(args.query ?? '').trim();
        const limit = typeof args.limit === 'number' ? Math.max(1, Math.min(20, args.limit)) : 8;
        const catalog = await syncRemoteSkillCatalog({ store: this.deps.store, force: false });
        if (catalog.entries.length === 0) {
          activity.status = 'completed';
          activity.result = catalog.error
            ? `Catalog unavailable: ${catalog.error}`
            : `No skills found in catalog repo ${catalog.repoSlug}.`;
          return;
        }
        const localSkills = await this.deps.store.listSkills();
        const installedSlugs = new Set(localSkills.map((s) => s.slug.toLowerCase()));
        const matches = searchSkillCatalogEntries(query, catalog.entries, installedSlugs, limit);
        activity.status = 'completed';
        activity.result = JSON.stringify(
          {
            repo: catalog.repoSlug,
            totalIndexed: catalog.totalCount,
            matches: matches.map((m) => ({
              slug: m.slug,
              name: m.name,
              description: m.description,
              relPath: m.relPath,
              alreadyInstalled: m.alreadyInstalled,
            })),
          },
          null,
          2,
        );
        return;
      }

      case 'install_catalog_skill': {
        const slugOrPath = String(args.slugOrPath ?? '').trim();
        if (!slugOrPath) throw new Error('slugOrPath is required.');
        const res = await installSkillFromCatalog({
          store: this.deps.store,
          slugOrPath,
        });
        if (!res.ok || !res.skill) {
          activity.status = 'error';
          activity.result = res.message;
          return;
        }
        this.deps.emit({ type: 'skills_updated', skills: res.skills });
        onSkillUsed?.({ slug: res.skill.slug, name: res.skill.name, source: 'used' });
        activity.status = 'completed';
        activity.result = `${res.message}\n\n# ${res.skill.name}\n${res.skill.description}\n\n${res.skill.content}`;
        return;
      }

      case 'list_skills': {
        const skills = await this.deps.store.listSkills();
        const builtIn = await loadBundledSkillCatalog().catch(() => []);
        const catCounts: Record<string, number> = {};
        for (const e of builtIn) {
          const c = (e.category || 'general').toLowerCase();
          catCounts[c] = (catCounts[c] ?? 0) + 1;
        }
        activity.status = 'completed';
        activity.result = JSON.stringify(
          {
            customSkills: skills.map((s) => ({
              slug: s.slug,
              name: s.name,
              description: s.description,
              enabled: s.enabled,
            })),
            builtInPackTotal: builtIn.length,
            builtInCategories: catCounts,
            tip: 'Use search_github_skill_catalog(query) to find any built-in skill and read_skill(slug) to load its full instructions directly (no install required).',
          },
          null,
          2,
        );
        return;
      }

      case 'read_skill': {
        const wanted = String(args.slug ?? '').trim();
        const customSkill = await this.deps.store.getSkillBySlug(wanted);
        if (customSkill) {
          onSkillUsed?.({ slug: customSkill.slug, name: customSkill.name, source: 'used' });
          activity.status = 'completed';
          activity.result = `# ${customSkill.name}\n${customSkill.description}\n\n${customSkill.content}`;
          return;
        }
        const builtIn = await getBuiltInSkillBySlug(wanted);
        if (builtIn) {
          onSkillUsed?.({
            slug: builtIn.slug,
            name: builtIn.name,
            source: 'used',
            category: builtIn.category,
          });
          activity.status = 'completed';
          activity.result = `# ${builtIn.name} [Built-in${builtIn.category ? ` · ${builtIn.category}` : ''}]\n${builtIn.description}\n\n${builtIn.content}`;
          return;
        }
        throw new Error(`Skill not found: ${wanted}`);
      }

      case 'save_skill': {
        const name = String(args.name ?? '').trim();
        const description = String(args.description ?? '').trim();
        const content = String(args.content ?? '').trim();
        if (!name || !content) throw new Error('name and content are required.');
        const skills = await this.deps.store.saveSkill({
          slug: typeof args.slug === 'string' ? args.slug : undefined,
          name,
          description: description || name,
          content,
          autoLearned: true,
          enabled: true,
        });
        this.deps.emit({ type: 'skills_updated', skills });
        const s = await this.deps.store.getSettings();
        let backupNote = '';
        if (s.autoBackupSkillsToGitHub && s.githubPat?.trim()) {
          const bk = await backupSkillsToGitHub({ store: this.deps.store }).catch((e) => ({
            ok: false,
            message: e instanceof Error ? e.message : String(e),
          }));
          backupNote = ` [GitHub Backup: ${bk.message}]`;
        }
        activity.status = 'completed';
        activity.result = `Saved skill "${name}" permanently to Andy's global vault.${backupNote}`;
        return;
      }

      case 'remember_fact': {
        const rawCat = String(args.category ?? 'fact');
        const category: MemoryCategory =
          rawCat === 'preference' || rawCat === 'environment' || rawCat === 'workflow' || rawCat === 'lesson'
            ? rawCat
            : 'fact';
        const content = String(args.content ?? '').trim();
        if (!content) throw new Error('content is required.');
        const tags = Array.isArray(args.tags) ? args.tags.map(String) : [];
        const memories = await this.deps.store.addMemory(category, content, tags);
        this.deps.emit({ type: 'memories_updated', memories });
        activity.status = 'completed';
        activity.result = `Remembered [${category}]: ${content}`;
        return;
      }

      case 'search_memory': {
        const hits = await this.deps.store.searchMemories(String(args.query ?? ''));
        activity.status = 'completed';
        activity.result = hits.length === 0 ? 'No matching memories.' : JSON.stringify(hits, null, 2);
        return;
      }

      case 'forget_memory': {
        const q = String(args.idOrText ?? '').trim().toLowerCase();
        const list = await this.deps.store.listMemories();
        const target = list.find((m) => m.id === args.idOrText || m.content.toLowerCase().includes(q));
        if (!target) {
          activity.status = 'completed';
          activity.result = `No memory matched "${args.idOrText}".`;
          return;
        }
        const memories = await this.deps.store.deleteMemory(target.id);
        this.deps.emit({ type: 'memories_updated', memories });
        activity.status = 'completed';
        activity.result = `Forgot memory: ${target.content}`;
        return;
      }

      case 'check_system_info': {
        const probeCmd =
          'Get-Command winget, choco, scoop, node, npm.cmd, npx.cmd, python, git -ErrorAction SilentlyContinue | Select-Object Name, Source | ConvertTo-Json -Compress';
        const res = await cmdFn(probeCmd, workingDir, signal);
        activity.status = 'completed';
        activity.result = JSON.stringify(
          {
            platform: process.platform,
            arch: process.arch,
            osRelease: os.release(),
            homeDir: os.homedir(),
            desktopDir: path.join(os.homedir(), 'OneDrive', 'Desktop'),
            workingDirectory: workingDir,
            toolsOutput: res.output,
          },
          null,
          2,
        );
        return;
      }

      case 'install_windows_app': {
        const pkg = String(args.packageName ?? '').trim();
        if (!pkg) throw new Error('packageName is required.');
        const method = String(args.method ?? 'winget');
        const extraArgs = typeof args.extraArgs === 'string' ? args.extraArgs : undefined;
        const runAsAdmin = Boolean(args.runAsAdmin);
        const installCmd = buildInstallCommand(pkg, method, extraArgs, runAsAdmin);
        const allowed = await this.requestApproval(chat.id, messageId, activity, installCmd, workingDir, autoApprove);
        if (!allowed) return;
        const res = await cmdFn(installCmd, workingDir, signal, streamOutput);
        activity.status = res.stillRunning ? 'completed' : res.exitCode === 0 ? 'completed' : 'error';
        activity.result = res.stillRunning
          ? res.output
          : `Exit code: ${res.exitCode}\n${res.output}`;
        return;
      }

      case 'download_file': {
        const url = String(args.url ?? '').trim();
        const dest = String(args.destination ?? '').trim();
        if (!url || !dest) throw new Error('url and destination are required.');
        if (!/^https?:\/\//i.test(url)) throw new Error('Only http/https URLs are supported.');
        const destPath = resolveTargetPath(workingDir, dest);
        const res = await fetch(url, { signal });
        if (!res.ok) throw new Error(`Download failed (${res.status}): ${res.statusText}`);
        const label = path.basename(destPath) || 'download';
        const { finalLine } = await downloadResponseToFileWithProgress({
          response: res,
          destPath,
          label,
          intervalMs: 1000,
          idleTimeoutMs: 60_000,
          onProgress: (snap) => streamOutput(`${snap.barLine}\n`),
        });
        activity.status = 'completed';
        activity.result = `${finalLine}\nSaved to: ${destPath}`;
        return;
      }

      case 'run_command': {
        const command = String(args.command ?? '').trim();
        if (!command) throw new Error('command is required.');
        const latestSettings = await this.deps.store.getSettings();
        const guard = checkCommandGuardrail(command, latestSettings);
        if (guard.blocked) {
          activity.status = 'error';
          activity.result = `Blocked by Safety Guardrail: ${guard.reason}`;
          return;
        }
        const cwd = args.cwd ? resolveTargetPath(workingDir, String(args.cwd)) : workingDir;
        const allowed = await this.requestApproval(chat.id, messageId, activity, command, cwd, autoApprove);
        if (!allowed) return;
        const res = await cmdFn(command, cwd, signal, streamOutput);
        activity.status = res.stillRunning ? 'completed' : res.exitCode === 0 ? 'completed' : 'error';
        activity.result = res.stillRunning
          ? res.output
          : `Exit code: ${res.exitCode}\n${res.output}`;
        return;
      }

      case 'list_dir': {
        const dirPath = resolveTargetPath(workingDir, String(args.path ?? '.'));
        const entries = await fs.readdir(dirPath, { withFileTypes: true });
        const list = entries.slice(0, 150).map((e) => ({
          name: e.name,
          type: e.isDirectory() ? 'directory' : 'file',
        }));
        activity.status = 'completed';
        activity.result = JSON.stringify(list, null, 2);
        return;
      }

      case 'read_file': {
        const filePath = resolveTargetPath(workingDir, String(args.path ?? ''));
        const ext = path.extname(filePath).toLowerCase();
        if (ext === '.pdf' || ext === '.docx' || ext === '.pptx' || ext === '.xlsx' || ext === '.csv' || ext === '.tsv') {
          const extracted = await extractDocumentText(filePath);
          const lines = extracted.text.split(/\r?\n/);
          const start = typeof args.startLine === 'number' ? Math.max(1, args.startLine) : 1;
          const end = typeof args.endLine === 'number' ? Math.min(lines.length, args.endLine) : lines.length;
          const header =
            extracted.kind === 'pdf' && extracted.pages
              ? `[PDF (${extracted.pages} pages) — ${path.basename(filePath)}]\n\n`
              : extracted.kind === 'pptx' && extracted.pages
                ? `[PPTX (${extracted.pages} slide${extracted.pages === 1 ? '' : 's'}) — ${path.basename(filePath)}]\n\n`
                : extracted.kind === 'spreadsheet' && extracted.pages
                  ? `[SPREADSHEET (${extracted.pages} sheet${extracted.pages === 1 ? '' : 's'}) — ${path.basename(filePath)}]\n\n`
                  : `[${extracted.kind.toUpperCase()} — ${path.basename(filePath)}]\n\n`;
          activity.status = 'completed';
          activity.result = header + lines.slice(start - 1, end).join('\n').slice(0, 60_000);
          return;
        }
        const buf = await fs.readFile(filePath);
        if (looksBinary(buf)) {
          activity.status = 'completed';
          activity.result = '[Binary file]';
          return;
        }
        const lines = buf.toString('utf8').split(/\r?\n/);
        const start = typeof args.startLine === 'number' ? Math.max(1, args.startLine) : 1;
        const end = typeof args.endLine === 'number' ? Math.min(lines.length, args.endLine) : lines.length;
        activity.status = 'completed';
        activity.result = lines.slice(start - 1, end).join('\n');
        return;
      }

      case 'read_media_file': {
        const filePath = resolveTargetPath(workingDir, String(args.path ?? ''));
        const ext = path.extname(filePath).toLowerCase();
        if (isMediaExtension(ext)) {
          const currentSettings = await this.deps.store.getSettings();
          const media = await readMediaFile(filePath, currentSettings, this.deps.userDataDir);
          activity.status = 'completed';
          activity.result = media.text.slice(0, 60_000);
          return;
        }
        const extracted = await extractDocumentText(filePath);
        activity.status = 'completed';
        activity.result = extracted.text.slice(0, 60_000);
        return;
      }

      case 'write_file': {
        const filePath = resolveTargetPath(workingDir, String(args.path ?? ''));
        const content = String(args.content ?? '');
        let beforeContent = '';
        let isNewFile = false;
        try {
          beforeContent = await fs.readFile(filePath, 'utf8');
        } catch {
          isNewFile = true;
        }
        await fs.mkdir(path.dirname(filePath), { recursive: true });
        await fs.writeFile(filePath, content, 'utf8');
        const chg = recordFileChange(filePath, beforeContent, content, isNewFile);
        activity.status = 'completed';
        const hookSuffix = await this.runPostEditHookIfConfigured(filePath, workingDir, signal, cmdFn);
        activity.result = `Wrote ${filePath} (+${chg.additions} -${chg.deletions})${hookSuffix}`;
        return;
      }

      case 'edit_file': {
        const filePath = resolveTargetPath(workingDir, String(args.path ?? ''));
        const target = String(args.target ?? '');
        const replacement = String(args.replacement ?? '');
        const original = await fs.readFile(filePath, 'utf8');
        const normOrig = original.replace(/\r\n/g, '\n');
        const normTarget = target.replace(/\r\n/g, '\n');
        const idx = normOrig.indexOf(normTarget);
        if (idx === -1) throw new Error(`Target snippet not found in "${filePath}".`);
        if (normOrig.indexOf(normTarget, idx + normTarget.length) !== -1) {
          throw new Error(`Target snippet matched multiple places in "${filePath}". Provide more context.`);
        }
        let next = normOrig.slice(0, idx) + replacement.replace(/\r\n/g, '\n') + normOrig.slice(idx + normTarget.length);
        if (original.includes('\r\n')) next = next.replace(/\n/g, '\r\n');
        await fs.writeFile(filePath, next, 'utf8');
        const chg = recordFileChange(filePath, original, next, false);
        activity.status = 'completed';
        const hookSuffix = await this.runPostEditHookIfConfigured(filePath, workingDir, signal, cmdFn);
        activity.result = `Edited ${filePath} (+${chg.additions} -${chg.deletions})${hookSuffix}`;
        return;
      }

      case 'search_knowledge_base': {
        const query = String(args.query ?? '').trim();
        if (!query) throw new Error('query is required.');
        const topK = typeof args.topK === 'number' ? Math.min(12, Math.max(1, args.topK)) : 6;
        const hits = await this.ragKb.query(this.deps.store, query, topK);
        activity.status = 'completed';
        activity.result =
          hits.length === 0 ? 'No matching knowledge base entries found.' : JSON.stringify(hits, null, 2);
        return;
      }

      case 'semantic_search': {
        const query = String(args.query ?? '').trim();
        if (!query) throw new Error('query is required.');
        const latestSettings = await this.deps.store.getSettings();
        const topK = typeof args.topK === 'number' ? Math.min(12, Math.max(1, args.topK)) : 6;
        const res = await semanticSearchProject({
          query,
          workingDir,
          activeDataDir: this.deps.store.getActiveDataDir(),
          profiles: latestSettings.profiles,
          topK,
        });
        activity.status = 'completed';
        activity.result =
          res.hits.length === 0
            ? 'No matching project content found.'
            : `[Search Mode: ${res.mode}]\n${JSON.stringify(res.hits, null, 2)}`;
        return;
      }

      case 'search_files': {
        const query = String(args.query ?? '').trim().toLowerCase();
        if (!query) throw new Error('query is required.');
        const root = resolveTargetPath(workingDir, String(args.path ?? '.'));
        const hits: Array<{ file: string; line: number; preview: string }> = [];

        async function walk(dir: string) {
          if (hits.length >= 60) return;
          const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
          for (const e of entries) {
            if (hits.length >= 60) return;
            if (IGNORED_DIRS.has(e.name)) continue;
            const full = path.join(dir, e.name);
            if (e.isDirectory()) await walk(full);
            else if (e.isFile()) {
              const stat = await fs.stat(full).catch(() => null);
              if (!stat || stat.size > 512 * 1024) continue;
              const buf = await fs.readFile(full).catch(() => null);
              if (!buf || looksBinary(buf)) continue;
              const lines = buf.toString('utf8').split(/\r?\n/);
              for (let i = 0; i < lines.length; i++) {
                if (lines[i].toLowerCase().includes(query)) {
                  hits.push({ file: path.relative(root, full), line: i + 1, preview: lines[i].trim().slice(0, 160) });
                  if (hits.length >= 60) break;
                }
              }
            }
          }
        }
        await walk(root);
        activity.status = 'completed';
        activity.result = hits.length === 0 ? 'No matches found.' : JSON.stringify(hits, null, 2);
        return;
      }

      case 'delete_path': {
        const targetPath = resolveTargetPath(workingDir, String(args.path ?? ''));
        if (targetPath === path.resolve(workingDir)) {
          throw new Error('Refusing to delete the active working directory itself.');
        }
        const allowed = await this.requestApproval(
          chat.id,
          messageId,
          activity,
          `Delete: ${targetPath}`,
          workingDir,
          autoApprove,
        );
        if (!allowed) return;
        await fs.rm(targetPath, { recursive: true, force: true });
        activity.status = 'completed';
        activity.result = `Deleted ${targetPath}`;
        return;
      }

      case 'open_path_or_url': {
        const target = String(args.target ?? '').trim();
        if (!target) throw new Error('target is required.');
        const resolved = /^https?:\/\//i.test(target) ? target : resolveTargetPath(workingDir, target);
        if (this.deps.openTargetFn) await this.deps.openTargetFn(resolved);
        activity.status = 'completed';
        activity.result = `Opened ${resolved}`;
        return;
      }

      case 'add_task': {
        const title = String(args.title ?? '').trim();
        if (!title) throw new Error('Task title is required.');
        const tasks = await this.deps.store.addTask(title, typeof args.dueHint === 'string' ? args.dueHint : undefined);
        this.deps.emit({ type: 'tasks_updated', tasks });
        activity.status = 'completed';
        activity.result = `Added task "${title}".`;
        return;
      }

      case 'list_tasks': {
        const tasks = await this.deps.store.listTasks();
        activity.status = 'completed';
        activity.result = tasks.length === 0 ? 'No tasks yet.' : JSON.stringify(tasks, null, 2);
        return;
      }

      case 'complete_task': {
        const query = String(args.query ?? '').trim();
        const { tasks, matchedTitle } = await this.deps.store.completeTaskByQuery(query);
        this.deps.emit({ type: 'tasks_updated', tasks });
        activity.status = 'completed';
        activity.result = matchedTitle
          ? `Marked "${matchedTitle}" as completed.`
          : `No matching task found for "${query}".`;
        return;
      }

      case 'save_note': {
        const title = String(args.title ?? 'Untitled Note');
        const content = String(args.content ?? '');
        const tags = Array.isArray(args.tags) ? args.tags.map(String) : [];
        const notes = await this.deps.store.saveNote({ title, content, tags });
        this.deps.emit({ type: 'notes_updated', notes });
        activity.status = 'completed';
        activity.result = `Saved note "${title}".`;
        return;
      }

      case 'search_notes': {
        const matches = await this.deps.store.searchNotes(String(args.query ?? ''));
        activity.status = 'completed';
        activity.result = matches.length === 0 ? 'No matching notes found.' : JSON.stringify(matches, null, 2);
        return;
      }

      case 'generate_image': {
        const prompt = String(args.prompt ?? '').trim();
        if (!prompt) throw new Error('prompt is required.');
        const latestSettings = await this.deps.store.getSettings();
        const hint = typeof args.profileName === 'string' ? args.profileName.trim().toLowerCase() : '';
        const pinnedImgId = latestSettings.roleAssignments?.image;
        const imgProfile =
          resolveModelProfileByHint({
            hint,
            preferredRole: 'image',
            allProfiles: latestSettings.profiles,
            pool: latestSettings.modelPool ?? [],
            activeProfile: profile,
            priorityIds: latestSettings.modelPriorityIds,
            cooldownMap: this.modelCooldowns,
          }) ??
          (pinnedImgId ? latestSettings.profiles.find((p) => p.id === pinnedImgId) : undefined) ??
          latestSettings.profiles.find(
            (p) => p.capability === 'image' && (Boolean(p.apiKey?.trim()) || p.baseUrl.includes('localhost')),
          ) ??
          latestSettings.profiles.find((p) => p.capability === 'image');

        if (!imgProfile) {
          throw new Error(
            'No Image Generation model profile configured. Add Imagen 3, OpenAI Image, or NVIDIA FLUX in Settings → API Models.',
          );
        }
        const res = await generateImageWithProfile({
          prompt,
          profile: imgProfile,
          outputDir: workingDir,
          savePath: typeof args.savePath === 'string' ? args.savePath : undefined,
          aspectRatio: typeof args.aspectRatio === 'string' ? args.aspectRatio : undefined,
          signal,
        });
        if (!res.ok) throw new Error(res.message);
        activity.status = 'completed';
        activity.result = res.message;
        activity.mediaKind = 'image';
        activity.mediaPath = res.filePath;
        if (res.filePath) {
          try {
            const buf = await fs.readFile(res.filePath);
            if (buf.byteLength <= 4 * 1024 * 1024) {
              activity.mediaDataUrl = `data:${res.mimeType || 'image/png'};base64,${buf.toString('base64')}`;
            }
          } catch {
            // Ignore preview read failure
          }
        }
        return;
      }

      case 'generate_video': {
        const prompt = String(args.prompt ?? '').trim();
        if (!prompt) throw new Error('prompt is required.');
        const latestSettings = await this.deps.store.getSettings();
        const hint = typeof args.profileName === 'string' ? args.profileName.trim().toLowerCase() : '';
        const pinnedVidId = latestSettings.roleAssignments?.video;
        const vidProfile =
          (hint
            ? latestSettings.profiles.find(
                (p) => p.name.toLowerCase().includes(hint) || p.model.toLowerCase().includes(hint),
              )
            : undefined) ??
          (pinnedVidId ? latestSettings.profiles.find((p) => p.id === pinnedVidId) : undefined) ??
          latestSettings.profiles.find(
            (p) => p.capability === 'video' && (Boolean(p.apiKey?.trim()) || p.baseUrl.includes('localhost')),
          ) ??
          latestSettings.profiles.find((p) => p.capability === 'video');

        if (!vidProfile) {
          throw new Error(
            'No Video Generation model profile configured. Add Google Veo 2 or a custom Video API in Settings → API Models.',
          );
        }
        const res = await generateVideoWithProfile({
          prompt,
          profile: vidProfile,
          outputDir: workingDir,
          savePath: typeof args.savePath === 'string' ? args.savePath : undefined,
          signal,
        });
        if (!res.ok) throw new Error(res.message);
        activity.status = 'completed';
        activity.result = res.message;
        activity.mediaKind = 'video';
        activity.mediaPath = res.filePath;
        return;
      }

      case 'call_model_profile': {
        const targetHint = String(args.profileName ?? '').trim();
        const prompt = String(args.prompt ?? '').trim();
        if (!targetHint || !prompt) throw new Error('profileName and prompt are required.');
        const latestSettings = await this.deps.store.getSettings();
        const pool = latestSettings.modelPool ?? [];
        const targetProf = resolveModelProfileByHint({
          hint: targetHint,
          allProfiles: latestSettings.profiles,
          pool,
          activeProfile: profile,
          priorityIds: latestSettings.modelPriorityIds,
          cooldownMap: this.modelCooldowns,
        });
        if (!targetProf) throw new Error(`Model profile or pooled model not found: "${args.profileName}"`);
        const streamFn = this.deps.llmStreamFn ?? streamCompletion;
        let usedProf = targetProf;
        let res;
        try {
          res = await streamFn(
            usedProf,
            { messages: [{ role: 'user', content: prompt }], thinkingEffort: 'medium' },
            {},
            signal,
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (!/\b(429|500|502|503|504|timeout|rate limit)\b/i.test(msg)) throw err;
          const until = Date.now() + 60_000;
          this.modelCooldowns.set(usedProf.model.toLowerCase(), until);
          this.updatePoolRuntimeMeta(usedProf, {
            cooldownUntil: until,
            ...(/\b429\b|rate limit/i.test(msg) ? { healthStatus: 'rate_limited' as const } : {}),
          });
          const backup = resolveModelProfileByHint({
            preferredRole: usedProf.capability === 'vision' ? 'vision' : 'general',
            allProfiles: latestSettings.profiles,
            pool,
            activeProfile: profile,
            priorityIds: latestSettings.modelPriorityIds,
            cooldownMap: this.modelCooldowns,
            excludeModels: new Set([usedProf.model.toLowerCase()]),
          });
          if (!backup) throw err;
          usedProf = backup;
          res = await streamFn(
            usedProf,
            { messages: [{ role: 'user', content: prompt }], thinkingEffort: 'medium' },
            {},
            signal,
          );
        }
        activity.status = 'completed';
        activity.result = `[${usedProf.name} (${usedProf.model})]:\n${res.text.trim()}`;
        return;
      }

      case 'run_model_chain': {
        const rawSteps = Array.isArray(args.steps) ? args.steps : [];
        if (rawSteps.length === 0) throw new Error('steps array is required.');
        const latestSettings = await this.deps.store.getSettings();
        const pool = latestSettings.modelPool ?? [];
        const streamFn = this.deps.llmStreamFn ?? streamCompletion;

        const resolvedSteps: Array<{ hint: string; instruction: string; profile: ModelProfile; status: ModelChainStepStatus }> = [];
        for (let i = 0; i < rawSteps.length; i++) {
          const item = rawSteps[i] as { profileName?: unknown; instruction?: unknown };
          const hint = String(item.profileName ?? '').trim();
          const instruction = String(item.instruction ?? '').trim();
          const targetProf = resolveModelProfileByHint({
            hint,
            allProfiles: latestSettings.profiles,
            pool,
            activeProfile: profile,
            priorityIds: latestSettings.modelPriorityIds,
            cooldownMap: this.modelCooldowns,
          });
          if (!targetProf) {
            throw new Error(`Chain step ${i + 1}: model profile or pooled model "${item.profileName}" not found.`);
          }
          resolvedSteps.push({
            hint,
            instruction,
            profile: targetProf,
            status: {
              id: `chain_${i}`,
              label: hint || `Step ${i + 1}`,
              model: targetProf.model,
              role: targetProf.capability || 'text',
              status: 'pending',
            },
          });
        }

        const emitChain = () => {
          this.deps.emit({
            type: 'model_chain_update',
            chatId: chat.id,
            steps: resolvedSteps.map((s) => ({ ...s.status })),
          });
        };
        emitChain();

        let prevOutput = '';
        const chainLog: string[] = [];

        for (let i = 0; i < resolvedSteps.length; i++) {
          const entry = resolvedSteps[i];
          let targetProf = entry.profile;
          entry.status.status = 'running';
          emitChain();
          streamOutput(`[Chain ${i + 1}/${resolvedSteps.length}] Running ${targetProf.name} (${targetProf.model})...\n`);
          try {
            if (targetProf.capability === 'image') {
              const imgPrompt = prevOutput
                ? `${entry.instruction}\n\nContext from previous model:\n${prevOutput.slice(0, 600)}`
                : entry.instruction;
              const imgRes = await generateImageWithProfile({
                prompt: imgPrompt,
                profile: targetProf,
                outputDir: workingDir,
                signal,
              });
              if (!imgRes.ok) throw new Error(imgRes.message);
              prevOutput = imgRes.message;
              activity.mediaKind = 'image';
              activity.mediaPath = imgRes.filePath;
              if (imgRes.filePath) {
                try {
                  const buf = await fs.readFile(imgRes.filePath);
                  if (buf.byteLength <= 4 * 1024 * 1024) {
                    activity.mediaDataUrl = `data:${imgRes.mimeType || 'image/png'};base64,${buf.toString('base64')}`;
                  }
                } catch {
                  // Ignore preview read failure
                }
              }
              chainLog.push(`### Step ${i + 1}: ${targetProf.name}\n${imgRes.message}`);
            } else {
              const stepPrompt = prevOutput
                ? `${entry.instruction}\n\nInput from previous model in chain:\n${prevOutput}`
                : entry.instruction;
              let res;
              try {
                res = await streamFn(
                  targetProf,
                  { messages: [{ role: 'user', content: stepPrompt }], thinkingEffort: 'medium' },
                  {},
                  signal,
                );
              } catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                if (!/\b(429|500|502|503|504|timeout|rate limit)\b/i.test(msg)) throw err;
                const until = Date.now() + 60_000;
                this.modelCooldowns.set(targetProf.model.toLowerCase(), until);
                this.updatePoolRuntimeMeta(targetProf, {
                  cooldownUntil: until,
                  ...(/\b429\b|rate limit/i.test(msg) ? { healthStatus: 'rate_limited' as const } : {}),
                });
                const backup = resolveModelProfileByHint({
                  hint: entry.hint,
                  allProfiles: latestSettings.profiles,
                  pool,
                  activeProfile: profile,
                  priorityIds: latestSettings.modelPriorityIds,
                  cooldownMap: this.modelCooldowns,
                  excludeModels: new Set([targetProf.model.toLowerCase()]),
                });
                if (!backup) throw err;
                targetProf = backup;
                entry.status.model = backup.model;
                entry.status.note = 'failover';
                emitChain();
                streamOutput(`[Chain ${i + 1}] Failover -> ${backup.model}\n`);
                res = await streamFn(
                  backup,
                  { messages: [{ role: 'user', content: stepPrompt }], thinkingEffort: 'medium' },
                  {},
                  signal,
                );
              }
              prevOutput = res.text.trim();
              chainLog.push(`### Step ${i + 1}: ${targetProf.name} (${targetProf.model})\n${prevOutput}`);
            }
            entry.status.status = 'completed';
            emitChain();
          } catch (err) {
            entry.status.status = 'error';
            entry.status.note = err instanceof Error ? err.message.slice(0, 80) : String(err);
            emitChain();
            throw err;
          }
        }
        activity.status = 'completed';
        activity.result = chainLog.join('\n\n');
        return;
      }

      case 'run_model_council': {
        const prompt = String(args.prompt ?? '').trim();
        if (!prompt) throw new Error('prompt is required.');
        const roles = Array.isArray(args.roles)
          ? args.roles.map((r) => String(r || '').trim()).filter(Boolean)
          : undefined;
        const includeImage = Boolean(args.includeImage);
        const imagePrompt = typeof args.imagePrompt === 'string' && args.imagePrompt.trim() ? args.imagePrompt.trim() : prompt;

        const latestSettings = await this.deps.store.getSettings();
        const pool = latestSettings.modelPool ?? [];
        const streamFn = this.deps.llmStreamFn ?? streamCompletion;
        const team = selectCouncilTeam({
          allProfiles: latestSettings.profiles,
          pool,
          activeProfile: profile,
          roles,
          includeImage,
          priorityIds: latestSettings.modelPriorityIds,
          cooldownMap: this.modelCooldowns,
          maxSpecialists: 4,
        });

        const statuses: ModelChainStepStatus[] = team.specialists.map((spec, idx) => ({
          id: `spec_${idx}`,
          label: spec.roleLabel,
          model: spec.profile.model,
          role: spec.role,
          status: 'pending',
        }));
        if (team.imageSpecialist) {
          statuses.push({
            id: 'spec_img',
            label: 'Image Gen',
            model: team.imageSpecialist.model,
            role: 'image',
            status: 'pending',
          });
        }
        const synthStatus: ModelChainStepStatus = {
          id: 'synth',
          label: 'Synthesize',
          model: team.synthesizer.model,
          role: 'reasoning',
          status: 'pending',
        };
        statuses.push(synthStatus);

        const emitCouncil = () => {
          this.deps.emit({
            type: 'model_chain_update',
            chatId: chat.id,
            steps: statuses.map((s) => ({ ...s })),
          });
        };
        emitCouncil();

        // Bounded concurrency (max 3) so free NVIDIA NIM keys don't burst into 429
        const specReports: string[] = new Array(team.specialists.length).fill('');
        const MAX_CONCURRENCY = 3;
        let nextSpec = 0;

        const runOneSpecialist = async (idx: number) => {
          const spec = team.specialists[idx];
          const st = statuses[idx];
          st.status = 'running';
          emitCouncil();
          let usedProf = spec.profile;
          streamOutput(`[Council] ${spec.roleLabel} -> ${usedProf.model}...\n`);
          const specPrompt =
            `You are acting as the "${spec.roleLabel}" specialist inside a collaborative multi-model council.\n` +
            `Focus strictly on your specialty: be concrete, accurate, and concise.\n\n` +
            `Task:\n${prompt}`;
          try {
            let res;
            try {
              res = await streamFn(
                usedProf,
                { messages: [{ role: 'user', content: specPrompt }], thinkingEffort: 'medium' },
                {},
                signal,
              );
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              if (!/\b(429|500|502|503|504|timeout|rate limit)\b/i.test(msg)) throw err;
              const until = Date.now() + 60_000;
              this.modelCooldowns.set(usedProf.model.toLowerCase(), until);
              this.updatePoolRuntimeMeta(usedProf, {
                cooldownUntil: until,
                ...(/\b429\b|rate limit/i.test(msg) ? { healthStatus: 'rate_limited' as const } : {}),
              });
              const backup = resolveModelProfileByHint({
                preferredRole: spec.role,
                allProfiles: latestSettings.profiles,
                pool,
                activeProfile: profile,
                priorityIds: latestSettings.modelPriorityIds,
                cooldownMap: this.modelCooldowns,
                excludeModels: new Set([usedProf.model.toLowerCase()]),
              });
              if (!backup) throw err;
              usedProf = backup;
              st.model = backup.model;
              st.note = 'failover';
              emitCouncil();
              streamOutput(`[Council] ${spec.roleLabel} failover -> ${backup.model}\n`);
              res = await streamFn(
                backup,
                { messages: [{ role: 'user', content: specPrompt }], thinkingEffort: 'medium' },
                {},
                signal,
              );
            }
            specReports[idx] = `### ${spec.roleLabel} (${usedProf.model})\n${res.text.trim()}`;
            st.status = 'completed';
            emitCouncil();
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            specReports[idx] = `### ${spec.roleLabel} (${usedProf.model}) — Error\n${msg}`;
            st.status = 'error';
            st.note = msg.slice(0, 80);
            emitCouncil();
          }
        };

        const workers = Array.from({ length: Math.min(MAX_CONCURRENCY, team.specialists.length) }, async () => {
          while (nextSpec < team.specialists.length) {
            const cur = nextSpec++;
            await runOneSpecialist(cur);
          }
        });

        let imageReport = '';
        const imagePromise = team.imageSpecialist
          ? (async () => {
              const imgSt = statuses.find((s) => s.id === 'spec_img');
              if (imgSt) {
                imgSt.status = 'running';
                emitCouncil();
              }
              streamOutput(`[Council] Image Gen -> ${team.imageSpecialist!.model}...\n`);
              try {
                const imgRes = await generateImageWithProfile({
                  prompt: imagePrompt,
                  profile: team.imageSpecialist!,
                  outputDir: workingDir,
                  signal,
                });
                if (!imgRes.ok) throw new Error(imgRes.message);
                imageReport = `### Visual Asset (${imgRes.modelUsed})\n${imgRes.message}`;
                activity.mediaKind = 'image';
                activity.mediaPath = imgRes.filePath;
                if (imgRes.filePath) {
                  try {
                    const buf = await fs.readFile(imgRes.filePath);
                    if (buf.byteLength <= 4 * 1024 * 1024) {
                      activity.mediaDataUrl = `data:${imgRes.mimeType || 'image/png'};base64,${buf.toString('base64')}`;
                    }
                  } catch {
                    // Ignore preview read failure
                  }
                }
                if (imgSt) imgSt.status = 'completed';
              } catch (err) {
                imageReport = `### Visual Asset — Error\n${err instanceof Error ? err.message : String(err)}`;
                if (imgSt) {
                  imgSt.status = 'error';
                  imgSt.note = err instanceof Error ? err.message.slice(0, 80) : String(err);
                }
              } finally {
                emitCouncil();
              }
            })()
          : Promise.resolve();

        await Promise.all([...workers, imagePromise]);

        // Synthesizer / Critic pass
        synthStatus.status = 'running';
        emitCouncil();
        streamOutput(`[Council] Synthesizing via ${team.synthesizer.model}...\n`);
        let finalSynthesis = '';
        try {
          const synthPrompt =
            `Synthesize and critically review the specialist council contributions below into one crisp, cohesive, actionable answer. Resolve any contradictions and fix weak spots.\n\n` +
            `Original Task:\n${prompt}\n\n` +
            `Specialist Contributions:\n${specReports.join('\n\n')}${imageReport ? `\n\n${imageReport}` : ''}`;
          const synthRes = await streamFn(
            team.synthesizer,
            { messages: [{ role: 'user', content: synthPrompt }], thinkingEffort: 'high' },
            {},
            signal,
          );
          finalSynthesis = synthRes.text.trim();
          synthStatus.status = 'completed';
          emitCouncil();
        } catch (err) {
          finalSynthesis = `Synthesis fallback (error: ${err instanceof Error ? err.message : String(err)}). Returning specialist reports directly.`;
          synthStatus.status = 'error';
          emitCouncil();
        }

        activity.status = 'completed';
        activity.result =
          `## Council Synthesis (${team.synthesizer.model})\n${finalSynthesis}\n\n---\n` +
          `${specReports.join('\n\n')}${imageReport ? `\n\n${imageReport}` : ''}`;
        return;
      }

      case 'analyze_image': {
        const targetPath = resolveTargetPath(workingDir, String(args.path ?? ''));
        const buf = await fs.readFile(targetPath);
        const ext = path.extname(targetPath).toLowerCase();
        const mimeMap: Record<string, string> = {
          '.png': 'image/png',
          '.jpg': 'image/jpeg',
          '.jpeg': 'image/jpeg',
          '.webp': 'image/webp',
          '.gif': 'image/gif',
          '.bmp': 'image/bmp',
        };
        const mimeType = mimeMap[ext] || 'image/png';
        const dataUrl = `data:${mimeType};base64,${buf.toString('base64')}`;
        const latestSettings = await this.deps.store.getSettings();
        const visionRes = await analyzeImageWithNemotronPipeline({
          attachment: {
            name: path.basename(targetPath),
            content: '[Image attached]',
            kind: 'image',
            mimeType,
            dataUrl,
          },
          userPrompt: String(args.question ?? 'Analyze this image in detail.'),
          activeProfile: profile,
          allProfiles: latestSettings.profiles,
          signal,
        });
        activity.status = 'completed';
        activity.result = visionRes.summaryReport;
        return;
      }

      case 'clip_url': {
        const url = String(args.url ?? '').trim();
        const summarize = Boolean(args.summarize);
        const clipped = await clipWebOrYouTubeUrl(url, { summarize, profile });
        activity.status = clipped.ok ? 'completed' : 'error';
        activity.result = clipped.ok
          ? JSON.stringify({
              sourceType: clipped.sourceType,
              title: clipped.title,
              url: clipped.url,
              summary: clipped.summary,
              content: clipped.content.slice(0, 12000),
            })
          : clipped.error || 'Failed to clip URL.';
        return;
      }

      case 'search_past_chats': {
        const query = String(args.query ?? '').trim();
        const limit = typeof args.limit === 'number' ? args.limit : 6;
        const hits = await this.deps.store.searchPastChats(query, chat.id, limit);
        activity.status = 'completed';
        activity.result =
          hits.length > 0
            ? hits.map((h) => `[${h.title}] (${h.role}): ${h.snippet}`).join('\n\n')
            : `No matching past chat messages found for "${query}".`;
        return;
      }

      case 'run_background_command': {
        if (!this.deps.bgTaskManager) throw new Error('Background task manager is unavailable.');
        const cmd = String(args.command ?? '').trim();
        const label = typeof args.label === 'string' ? args.label : undefined;
        const latestSettings = await this.deps.store.getSettings();
        const guard = checkCommandGuardrail(cmd, latestSettings);
        if (guard.blocked) {
          activity.status = 'error';
          activity.result = `Blocked by Safety Guardrail: ${guard.reason}`;
          return;
        }
        const allowed = await this.requestApproval(
          chat.id,
          messageId,
          activity,
          `[Background] ${cmd}`,
          latestSettings.workingDirectory,
          autoApprove,
        );
        if (!allowed) return;
        const info = this.deps.bgTaskManager.start(cmd, latestSettings.workingDirectory, label);
        activity.status = 'completed';
        activity.result = JSON.stringify(info, null, 2);
        return;
      }

      case 'list_background_tasks': {
        if (!this.deps.bgTaskManager) throw new Error('Background task manager is unavailable.');
        const list = this.deps.bgTaskManager.list();
        activity.status = 'completed';
        activity.result = JSON.stringify(list, null, 2);
        return;
      }

      case 'get_background_task_output': {
        if (!this.deps.bgTaskManager) throw new Error('Background task manager is unavailable.');
        const taskId = String(args.taskId ?? '').trim();
        const rawTail = typeof args.tailChars === 'number' ? args.tailChars : 12000;
        const tailChars = Math.min(30000, Math.max(200, Math.round(rawTail)));
        const res = this.deps.bgTaskManager.getOutput(taskId);
        if (!res.ok) {
          activity.status = 'error';
          activity.result = res.error || `Background task not found: ${taskId}`;
          return;
        }
        const trimmedOutput = res.output.length > tailChars ? res.output.slice(-tailChars) : res.output;
        activity.status = 'completed';
        activity.result = JSON.stringify({ task: res.task, output: trimmedOutput }, null, 2);
        return;
      }

      case 'send_task_input': {
        if (!this.deps.bgTaskManager) throw new Error('Background task manager is unavailable.');
        const taskId = String(args.taskId ?? '').trim();
        const input = String(args.input ?? '');
        const res = this.deps.bgTaskManager.sendInput(taskId, input);
        activity.status = res.ok ? 'completed' : 'error';
        activity.result = JSON.stringify(res, null, 2);
        return;
      }

      case 'kill_background_task': {
        if (!this.deps.bgTaskManager) throw new Error('Background task manager is unavailable.');
        const taskId = String(args.taskId ?? '').trim();
        const res = this.deps.bgTaskManager.kill(taskId);
        activity.status = res.ok ? 'completed' : 'error';
        activity.result = JSON.stringify(res, null, 2);
        return;
      }

      case 'list_desktop_windows': {
        const windows = await listDesktopWindows();
        activity.status = 'completed';
        activity.result =
          windows.length === 0 ? 'No visible desktop windows found.' : JSON.stringify(windows, null, 2);
        return;
      }

      case 'desktop_action': {
        const latestSettings = await this.deps.store.getSettings();
        if (latestSettings.desktopControlEnabled === false) {
          activity.status = 'error';
          activity.result = 'Desktop Control is disabled. Enable it in Settings → Agent.';
          return;
        }
        const action = String(args.action ?? '').trim() as DesktopActionKind;
        const summary = `[Desktop: ${action}] ${
          args.title
            ? `title="${String(args.title)}"`
            : args.hotkey
              ? `hotkey="${String(args.hotkey)}"`
              : args.text
                ? `text="${String(args.text).slice(0, 40)}"`
                : typeof args.x === 'number' && typeof args.y === 'number'
                  ? `(${args.x}, ${args.y})`
                  : ''
        }`;
        const allowed = await this.requestApproval(
          chat.id,
          messageId,
          activity,
          summary,
          workingDir,
          autoApprove,
        );
        if (!allowed) return;
        const res = await performDesktopAction({
          action,
          title: typeof args.title === 'string' ? args.title : undefined,
          x: typeof args.x === 'number' ? args.x : undefined,
          y: typeof args.y === 'number' ? args.y : undefined,
          text: typeof args.text === 'string' ? args.text : undefined,
          hotkey: typeof args.hotkey === 'string' ? args.hotkey : undefined,
        });
        activity.status = res.ok ? 'completed' : 'error';
        activity.result = res.message;
        return;
      }

      case 'run_swarm': {
        const rawWorkers = Array.isArray(args.workers) ? args.workers.slice(0, 4) : [];
        if (rawWorkers.length === 0) throw new Error('workers array is required.');
        const latestSettings = await this.deps.store.getSettings();
        const activeMode = chat.mode ?? latestSettings.agentMode ?? 'agent';
        const wantsWrites = rawWorkers.some((item) => Boolean((item as { allowWrites?: unknown }).allowWrites));
        if (wantsWrites && (activeMode === 'ask' || activeMode === 'plan')) {
          activity.status = 'error';
          activity.result = `Blocked in ${activeMode === 'ask' ? 'Ask Mode (Read-Only)' : 'Planning Mode'}: write-enabled swarm workers require Agent or Goal mode (and approval).`;
          return;
        }
        if (wantsWrites && !autoApprove) {
          const workerSummary = rawWorkers
            .filter((item) => Boolean((item as { allowWrites?: unknown }).allowWrites))
            .map((item, i) => String((item as { name?: unknown; role?: unknown }).name || (item as { role?: unknown }).role || `worker-${i + 1}`))
            .join(', ');
          const allowed = await this.requestApproval(
            chat.id,
            messageId,
            activity,
            `[Swarm Write Batch] Allow file writes for: ${workerSummary}`,
            workingDir,
            autoApprove,
          );
          if (!allowed) return;
        }
        const pickRoleProfile = (roleName: string): ModelProfile => {
          const lower = roleName.toLowerCase();
          const roles = latestSettings.roleAssignments ?? {};
          const assignedId = lower.includes('research')
            ? roles.research
            : lower.includes('code') || lower.includes('dev') || lower.includes('test')
              ? roles.coder
              : lower.includes('vision') || lower.includes('ui')
                ? roles.vision
                : undefined;
          if (assignedId) {
            const match = latestSettings.profiles.find((p) => p.id === assignedId);
            if (match) return match;
          }
          const inferredRole: ModelRole = lower.includes('research')
            ? 'fast'
            : lower.includes('code') || lower.includes('dev') || lower.includes('test')
              ? 'coder'
              : lower.includes('vision') || lower.includes('ui')
                ? 'vision'
                : 'reasoning';
          const pooled = resolveModelProfileByHint({
            preferredRole: inferredRole,
            allProfiles: latestSettings.profiles,
            pool: latestSettings.modelPool ?? [],
            activeProfile: profile,
            priorityIds: latestSettings.modelPriorityIds,
            cooldownMap: this.modelCooldowns,
          });
          return pooled ?? profile;
        };

        const reports = await Promise.all(
          rawWorkers.map(async (item, idx) => {
            const w = item as {
              name?: unknown;
              role?: unknown;
              task?: unknown;
              allowWrites?: unknown;
              isolatedWorktree?: unknown;
            };
            const name = String(w.name || `worker-${idx + 1}`).trim();
            const role = String(w.role || `Worker ${idx + 1}`).trim();
            const task = String(w.task || '').trim();
            const allowWrites = Boolean(w.allowWrites);
            const isolated = typeof w.isolatedWorktree === 'boolean' ? w.isolatedWorktree : allowWrites;
            const workerProfile = pickRoleProfile(role);

            const ws = this.deps.swarmManager
              ? await this.deps.swarmManager.prepareWorkerWorkspace(workingDir, name, isolated)
              : { workspacePath: workingDir };
            const registered = this.deps.swarmManager?.registerWorker({
              name,
              role,
              task,
              workspacePath: ws.workspacePath,
              branchName: ws.branchName,
            });
            const workerId = registered?.id || `sw_${crypto.randomUUID().slice(0, 6)}`;
            this.deps.swarmManager?.postMessage(
              'coordinator',
              `@${name} (${role})${ws.branchName ? ` [${ws.branchName}]` : ''}: ${task.slice(0, 260)}`,
            );
            this.deps.emit({
              type: 'subagent_update',
              subagent: { id: workerId, role: `${name} · ${role}`, status: 'running', startedAt: Date.now() },
            });
            try {
              const report = await this.runSubagentLoop({
                role: `${name} (${role})`,
                prompt: task,
                allowWrites,
                workingDir: ws.workspacePath,
                profile: workerProfile,
                signal,
              });
              this.deps.swarmManager?.completeWorker(workerId, 'completed', report);
              this.deps.swarmManager?.postMessage(name, report.slice(0, 420));
              this.deps.emit({
                type: 'subagent_update',
                subagent: { id: workerId, role: `${name} · ${role}`, status: 'completed', summary: report.slice(0, 180), startedAt: registered?.startedAt ?? Date.now() },
              });
              return `### Swarm Worker: ${name} (${role})${ws.branchName ? ` — branch \`${ws.branchName}\`` : ''}\n${report}`;
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              this.deps.swarmManager?.completeWorker(workerId, 'error', msg);
              this.deps.swarmManager?.postMessage(name, `Error: ${msg}`);
              this.deps.emit({
                type: 'subagent_update',
                subagent: { id: workerId, role: `${name} · ${role}`, status: 'error', summary: msg.slice(0, 180), startedAt: registered?.startedAt ?? Date.now() },
              });
              return `### Swarm Worker: ${name} (Error)\n${msg}`;
            }
          }),
        );
        activity.status = 'completed';
        activity.result = reports.join('\n\n');
        return;
      }

      case 'get_current_time': {
        const now = new Date();
        activity.status = 'completed';
        activity.result = JSON.stringify({
          iso: now.toISOString(),
          local: now.toLocaleString(),
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        });
        return;
      }

      default: {
        if (this.mcpManager.hasTool(activity.name)) {
          const latestSettings = await this.deps.store.getSettings();
          const resultText = await this.mcpManager.callTool(
            activity.name,
            args,
            latestSettings.mcpServers ?? [],
          );
          activity.status = 'completed';
          activity.result = resultText.slice(0, 60_000);
          return;
        }
        throw new Error(`Unknown tool: ${activity.name}`);
      }
    }
  }
}
