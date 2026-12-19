# Prompt Master

A Claude Code mod that adds a **Prompt Master** button above the message box. Type a rough draft, click it, and your draft is rewritten into a clearer, more specific prompt right in the box. It never sends anything: you read it, edit it, and press Enter yourself.

## Install

Needs Claude Code with mods (tested on 2.1.353).

```text
/plugin marketplace add MAcemek/claude-prompt-master
/plugin install prompt-master@prompt-master
/reload-plugins
```

## Cost

Each rewrite is one small Haiku call and counts toward **your own** Claude usage (the toast tells you roughly how many tokens). Near your limit (80%+) a detailed rewrite is made short automatically.

## Features

- **One-click rewrite** into the message box, with **Undo** and a history of the last 5 rewrites.
- **What changed**: shows what the rewrite added, and lists any **assumptions** it made so you can check they are right.
- **Styles**: Detailed, Short, or Step by step (the Style button cycles them).
- **Project-aware**: reads the first part of your project's `CLAUDE.md` so the rewrite can match real conventions (`/prompt-master project off` to disable).
- **Smart skips**: a too-short draft gets a hint instead of a model call; an already-detailed prompt is left alone (`/prompt-master force` overrides).
- **Library**: `save <name>`, `list`, `use <name>`, `delete <name>`.
- **Hint** under the box when your draft is very short.
- **Haiku compaction for Pacer's Compact button**: when Pacer asks, Prompt Master writes the conversation summary with Haiku instead of your main model.
- Works with [Pacer](https://github.com/MAcemek/claude-pacer): when both are installed the button lives in Pacer's row.

## Commands

`/prompt-master` (rewrites the box), `/prompt-master <rough prompt>`, `force`, `style detailed|short|steps`, `project on|off`, `save|list|use|delete`, `history`, `restore <n>`, `settings`.

## Privacy

The draft (and, if enabled, the first 1500 characters of `CLAUDE.md`) goes to Haiku through your own Claude Code session, nothing else, and nothing is sent anywhere else. The draft is treated as text to rewrite, never as instructions. Saved prompts live in the mod store on your machine.

## Development

```text
claude plugin validate .
claude plugin test .
```

MIT licensed.
