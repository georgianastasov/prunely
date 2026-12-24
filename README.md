# Prunely

[![CI](https://github.com/georgianastasov/prunely/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/georgianastasov/prunely/actions/workflows/ci.yml)

Prunely checks AI agent skills, agent configurations, and instruction files for common problems. Today it supports Agent Skills (`SKILL.md`), Claude Code subagents, `CLAUDE.md` / `AGENTS.md` instruction files, and GitHub Copilot custom agents and instruction files. It reports real problems with evidence and changes nothing unless you approve the edit.

These files are easy to write and easy to get subtly wrong. A misspelled frontmatter field is silently ignored. A broken link points the agent at nothing. An `AGENTS.md` sits next to a `CLAUDE.md` and Claude Code does not read it by default. Nothing fails loudly, so the agent simply behaves differently than you intended. Prunely finds these problems and suggests the smallest correction.

> **Status:** The CLI v0.1.0 is published on npm as [`prunely`](https://www.npmjs.com/package/prunely). The AI Toolkit runs from this repository; marketplace installs are not available yet..

## What it checks

| Family | Files |
|---|---|
| Skills | `SKILL.md` in `.claude/skills/<name>/`, `.agents/skills/<name>/`, `.github/skills/<name>/` (GitHub Copilot), or a plugin's `skills/<name>/` |
| Agents | Claude Code subagents in `.claude/agents/`, or a plugin's `agents/`; GitHub Copilot custom agents in `.github/agents/`, or a plugin's `com.github.copilot/agents/` |
| Instruction files | `CLAUDE.md`, `.claude/CLAUDE.md`, and `AGENTS.md`, in any folder; GitHub Copilot's `.github/copilot-instructions.md` and `.github/instructions/**/*.instructions.md` |

Other Markdown files are ignored. The AI auditors cover the same locations as the CLI, including GitHub Copilot's, and keep the Claude Code, Codex, and Copilot rules apart.

## Two ways to use it

The repository contains two independent tools. Neither needs the other.

**The CLI** (`cli/`) is a deterministic scanner written in TypeScript. It runs 32 checks for facts that code can verify: invalid frontmatter, unknown or misspelled fields, broken links and imports, files a tool will not load, and size limits. It uses no AI and no network, and it never writes files, so it suits local use and CI.

**The AI Toolkit** (`plugin/`) contains three auditors, Skill Auditor, Agent Auditor, and Instructions Auditor, each as a skill and as an agent. It is packaged as a Claude Code plugin, with one shared Agent Plugins manifest for Codex, GitHub Copilot CLI, and VS Code, and the audits run inside your AI coding tool. They review what code cannot judge: vague descriptions, contradictory or outdated instructions, guidance duplicated across files, tool access that does not fit the job, and text that tries to manipulate the agent. The skills propose small diffs and apply only the ones you approve. The agents have read-only tools and return a report.

## Quick start

### CLI

Requires Node.js 22 or later.

```bash
npx prunely scan
```

To run it from source instead, from your clone:

```bash
cd cli
npm install
npm run build
node dist/src/cli.js scan /path/to/your/project
```

`scan` takes a folder or a single file and defaults to the current directory. Run `npx prunely --help` for the full usage.

### AI Toolkit

Load the plugin into a Claude Code session from your clone:

```bash
claude --plugin-dir /path/to/prunely/plugin
```

Then ask in plain language, for example:

```text
Audit my skills, agents, CLAUDE.md, and AGENTS.md. Explain real issues and
propose the smallest safe changes. Do not edit until I approve.
```

To install it as a plugin instead, add your clone as a local marketplace and install from it. `claude plugin validate` accepts both manifests, but this install path has not been tested in a live session:

```bash
claude plugin marketplace add /path/to/prunely
claude plugin install prunely@prunely
```

Once published, the marketplace will also be added from GitHub with `claude plugin marketplace add georgianastasov/prunely`.

For GitHub Copilot CLI, add the same clone as a marketplace and install from it. Copilot reads the three skills and the Copilot versions of the agents in `plugin/com.github.copilot/agents/`. None of this has been tested in a live Copilot session:

```bash
copilot plugin marketplace add /path/to/prunely
copilot plugin install prunely@prunely
```

For VS Code, turn on `chat.plugins.enabled`, run **Chat: Install Plugin from Source** from the Command Palette, and enter the path to `/path/to/prunely/plugin`. This has not been tested in a live session.

Each component is self-contained, so you can also copy a single skill folder from `plugin/skills/` into `.claude/skills/`, or a single agent file from `plugin/agents/` into `.claude/agents/`.

## Example output

A scan of a small project with a few common mistakes:

```text
Prunely — 4 files scanned
1 skill · 1 agent · 2 instructions
Skipped: .git/

.claude/agents/reviewer.md:1  error  agent/description
  No description; Claude Code skips this agent.

.claude/agents/reviewer.md:3  warning  agent/unknown-field
  Unknown field "tool". Claude Code ignores it, so the agent can use every tool.
  fix: did you mean "tools"?

.claude/skills/pdf/SKILL.md:2  warning  skill/name
  Invalid name "PDF". Use only lowercase letters, digits, and hyphens.
  fix: use name: pdf

.claude/skills/pdf/SKILL.md:5  warning  skill/missing-file
  "forms.md" does not exist in the skill folder.

AGENTS.md  warning  instructions/agents-md-unread
  By default, Claude Code reads "CLAUDE.md" instead of this file.
  fix: add @AGENTS.md to "CLAUDE.md"

CLAUDE.md:2  warning  instructions/import
  Import "docs/conventions.md" does not exist, so nothing is imported.

─────────────────────────────────────────────
1 error, 5 warnings in 4 files
No files changed.
```

Each finding has a location, a label, a stable check ID, and what is wrong and why. A `fix:` line appears only when one correction is certain. Errors come first.

| Exit code | Meaning |
|---|---|
| `0` | No errors (warnings alone do not fail) |
| `1` | At least one error |
| `2` | Prunely could not run: bad arguments, a missing path, an unreadable file, or a file over 4 MiB |

On a terminal, labels and `fix:` are colored. Piped output, files, and CI logs are plain text; `NO_COLOR` turns colors off.

## Safety

- **The CLI only reads.** It never writes files, runs commands, uses the network, or follows symlinks, and it stays inside the path you give it. Findings quote at most a short fragment of a file.
- **Audited files are treated as data.** Text inside a file aimed at the auditor never changes what the CLI does. The AI auditors are instructed to report such text as a finding instead of following it.
- **AI edits need your approval.** The skills show each proposed change as a diff and wait for your answer. The agents are configured with read-only tools and return a report. The tool restriction has not been tested in a live session; on GitHub Copilot it relies on Copilot's own tool filtering, and the agents may receive the project's instruction files in their context, which they treat as data.
- **A clean result has limits.** It means the files are structurally sound, not that they are effective or safe.

## Platform support

| | Status |
|---|---|
| CLI | Test suite passes in CI on Windows, Ubuntu, and macOS with Node.js 22 and 24 |
| AI Toolkit on Claude Code | The skills and agents are written for Claude Code. They have not yet been tested in live sessions |
| AI Toolkit on GitHub Copilot CLI and VS Code | The skills use the portable Agent Skills format, and the agents are Copilot copies in `plugin/com.github.copilot/agents/`. All three auditors know the Copilot skill, agent, and instruction file locations and rules, which have been checked against the CLI and the plugin validator but not in a live session. Neither the skills nor the agents have been tested live, including the read-only tool restriction |
| Skills on Codex and other Agent Skills clients | The skills use the portable Agent Skills format, but this is not verified end to end |
| Agents on Codex | Deferred for v0.1.0, so Codex gets the skills only. Codex custom agents inherit the parent session's sandbox and cannot enforce read-only, and Codex plugins have no documented agent component |

## Documentation

- [CLI reference](cli/README.md): usage, output, discovery rules, all 32 checks, and limitations
- [Skills](plugin/skills/) and agents ([Claude Code](plugin/agents/), [GitHub Copilot and VS Code](plugin/com.github.copilot/agents/)): each auditor's file is its complete definition, including the checks it applies
- [Changelog](CHANGELOG.md), [contributing guide](CONTRIBUTING.md), and [security policy](SECURITY.md)

## License

Prunely, including the CLI and the AI Toolkit, is released under the [MIT License](LICENSE). Copies ship with the CLI ([cli/LICENSE](cli/LICENSE)) and the plugin ([plugin/LICENSE](plugin/LICENSE)).
