# Changelog

All notable changes to Prunely are documented in this file. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

## [0.1.0] - 2026-12-22

The first release. The AI Toolkit is not yet in a plugin marketplace.

### Added

#### CLI

- `prunely scan [path]` checks a folder or a single file, and defaults to the current directory. `--help` and `--version` are the only options.
- 32 deterministic checks, with no AI model, API key, or configuration:
  - **Skills (11):** frontmatter, names, descriptions, field values, unknown and non-portable fields, broken references, and length.
  - **Agents (10):** frontmatter, names and duplicates, descriptions, field values, unknown fields, fields that plugin agents ignore, and Copilot prompt length.
  - **Instruction files (11):** broken links and imports, misnamed or empty files, length and size limits, Copilot frontmatter, and `AGENTS.md` files that Claude Code does not read by default.
- Support for Agent Skills, Claude Code subagents, `CLAUDE.md`, `AGENTS.md`, and GitHub Copilot skills, custom agents, and instruction files.
- Findings with a location, an `error` or `warning` label, a stable check ID, and a reason. A `fix:` line appears only when one correction is certain.
- Exit codes for scripts and CI: `0` for no errors (warnings alone do not fail), `1` for at least one error, and `2` when Prunely could not run or finish.

#### AI Toolkit

- Skill Auditor, Agent Auditor, and Instructions Auditor, each available as a skill and as an agent. They review what code cannot judge, such as vague descriptions, contradictory instructions, and tool access that does not fit the job.
- Skills that show each proposed edit as a diff and are instructed to apply only the ones you approve.
- Agents that are configured with read-only tools and return a report.
- Packaging as a Claude Code plugin, with a shared Agent Plugins manifest for Codex, GitHub Copilot CLI, and VS Code.

#### Platform support

- The CLI requires Node.js 22 or later. Its tests run in CI on Linux, Windows, and macOS with Node.js 22 and 24.
- The AI Toolkit has agents for Claude Code and for GitHub Copilot CLI and VS Code. Codex gets the skills only. The skills and agents have not yet been tested in live sessions on any of these tools.

#### Safety

- The CLI only reads files. It never writes files, runs commands, or uses the network, and a scan never follows symlinks or leaves the path you give it.
- The CLI treats scanned files as data: nothing written in them changes what it does. Findings quote at most a short fragment, and control characters are escaped.
- The CLI reads at most 4 MiB from any one file, so an oversized file cannot exhaust memory.
- A clean result means that the files are structurally sound, not that they are effective or safe.

See the [CLI reference](cli/README.md) for every check and its limitations, and [SECURITY.md](SECURITY.md) to report a vulnerability.

[Unreleased]: https://github.com/georgianastasov/prunely/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/georgianastasov/prunely/releases/tag/v0.1.0
