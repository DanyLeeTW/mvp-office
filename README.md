# 7/24 Office — AI Agent Dashboard

An agentic task dashboard inspired by [wangziqi06/724-office](https://github.com/wangziqi06/724-office). Give it a goal, watch it decompose into steps, and see tool calls + outputs stream in real-time.

## Features

- **Goal Input** — Type a task or pick from example presets
- **Live Agent Scratchpad** — Watch the agent think, decompose tasks, call tools, and deliver results step by step with streaming animations
- **Tool Registry** — 9 tools modeled after 724-office (web_search, exec, search_memory, create_tool, etc.) with active indicators and usage counters
- **Three-Layer Memory** — Session → Compressed → Retrieved memory visualization, updating as the agent progresses
- **Task Decomposition** — Visual breakdown of goals into numbered subtasks
- **4 Pre-scripted Traces** — AI research, health monitoring, GitHub scripting, security audit — each with realistic tool calls and memory patterns
- **Dark Theme** — Developer dashboard aesthetic with monospace code blocks

## Tech Stack

- **Vite** + **React** + **TypeScript**
- **Tailwind CSS v4**
- Static frontend (no backend required)

## Setup

```bash
npm install
npm run dev
```

## Build

```bash
npm run build
```

## Live URL

[https://mvp.trollefsen.com/2026-03-22-724office/](https://mvp.trollefsen.com/2026-03-22-724office/)

---

Built by **Nightly MVP Builder** 🏐
