# Prunely 

Deterministic, read-only checks for AI skills, agent configurations, and instruction files. It currently supports Agent Skills (including GitHub Copilot's `.github/skills/`), Claude Code subagent definitions, GitHub Copilot custom agents, `CLAUDE.md` and `AGENTS.md` instruction files, and GitHub Copilot instruction files.

The CLI reports only facts it can verify from the files. It needs no AI model, API key, network access, or configuration, it never changes a file, and it behaves the same in a terminal and in CI.

[Prunely](https://github.com/georgianastasov/prunely) also offers an AI Auditing Toolkit that reviews what code cannot judge: auditor agents for Claude Code, and auditor skills designed for Claude Code and other Agent Skills clients such as Codex, where they are not yet verified end to end. The two are independent, and neither needs the other. See [What the CLI does not check](#what-the-cli-does-not-check).

## Requirements

Node.js 22 or later.

## Usage

```bash
npx prunely scan            # scan the current directory
npx prunely scan path/to    # scan a directory or a single file
npx prunely --help
npx prunely --version
```

There are no other commands, flags, or configuration files. A mistyped command or option exits with code 2 and a one-line error; when the intended command is clear, such as `prunely .`, the message suggests it (`prunely scan .`).

## Output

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

A clean scan ends with `No issues found.` and `No files changed.`, with no separator. When the scan contains no `.git` and that leaves checks unverified, the header adds one plain line, `Project root unknown: …` (see [Limitations](#limitations)).

On a terminal, `error` is red, `warning` is yellow, `fix:` is cyan, `No issues found.` is green, and the header's `Prunely` is bold; everything else keeps your terminal's default color. Output that is piped, redirected to a file, or written to a CI log is plain text. Set `NO_COLOR` to turn colors off, or `FORCE_COLOR` (any value except `0` or `false`) to keep them in a pipe. With colors removed, the text is identical.

Each finding starts with the file and line, a label, and a check ID, followed by an indented line that says what is wrong and why. When one correction is certain, an indented `fix:` line says what to change. Long lines wrap at 80 columns. Errors come first, then warnings, each sorted by path, line, and check ID. The header counts the scanned files by family, and the summary counts findings and the files they are in. Paths are relative to the working directory, so terminals and editors can open them, or absolute when a file is outside it; they use forward slashes on every system. Control characters from file names or contents are printed as escapes such as `\u001b`.

| Label | Meaning |
|---|---|
| `error` | Verified: the platform will not load the file, or will misbehave |
| `warning` | Verified: it breaks a documented requirement without a documented failure, goes against a documented recommendation, or is a likely mistake |

| Exit code | Meaning |
|---|---|
| `0` | No errors (warnings may be present), or nothing to scan |
| `1` | At least one error |
| `2` | Prunely could not run or finish: bad arguments, a path that does not exist, a file or folder it cannot read, or a file over 4 MiB. No findings are printed |

## What it scans

| Family | Recognized locations |
|---|---|
| Skills | `skills/<name>/SKILL.md` under `.claude/`, `.agents/`, `.github/` (GitHub Copilot), or a plugin root |
| Agents (Claude Code subagents) | `.claude/agents/**/*.md`, and `agents/**/*.md` under a Claude Code plugin root |
| Agents (GitHub Copilot custom agents) | `.github/agents/**/*.agent.md`, and `.md` files there that set a Copilot agent field; `com.github.copilot/agents/**/*.agent.md` under an Agent Plugins plugin root |
| Instruction files | `CLAUDE.md`, `.claude/CLAUDE.md`, and `AGENTS.md` in any folder |
| Instruction files (GitHub Copilot) | `.github/copilot-instructions.md`, and `.github/instructions/**/*.instructions.md`, plus `.md` files in `.github/instructions/` that set `applyTo` so they can be reported as misnamed |

- A plugin root is a folder with a Claude Code manifest (`.claude-plugin/plugin.json`), a portable manifest (`plugin.json`), or both. A manifest counts only if it is a JSON object with a non-empty `name`.
- An Agent Plugins plugin root is a plugin root whose `plugin.json` has a `$schema` that is exactly `https://agent-plugins.org/schemas/1.0.0/plugin.schema.json` or `https://agent-plugins.org/schemas/1.1.0/plugin.schema.json` (1.1.0 is a working draft of the specification). Any other value, even one under `https://agent-plugins.org/schemas/`, is not recognized. Copilot reads `com.github.copilot/` only there, so that is the only place Prunely looks. The plugin root must be inside the scanned path, so scanning `com.github.copilot/agents/` on its own finds nothing.
- Near-miss names such as `skill.md`, `claude.md`, `AGENT.md`, `AGENTS.local.md`, and `Copilot-Instructions.md` are picked up so they can be reported.
- The scan never leaves the given path and never follows symlinks. It skips `.git` and `node_modules`, and lists skipped folders and symlinks in the output. A skipped folder name that occurs once is shown by its path; a name that repeats is counted, as in `Skipped: .git/ and 12 node_modules/ folders`. A path you give on the command line is always scanned.
- Other Markdown files are not scanned.

## Checks

32 checks: 11 for skills, 10 for agents, and 11 for instruction files.

### Skills

The label depends on which clients read the skill:

- **Claude Code:** `.claude/skills/`, and plugins with only a Claude Code manifest.
- **Portable** (the Agent Skills specification and Codex): `.agents/skills/`, and plugins with only a portable manifest. Messages describe the specification and do not describe Claude Code's behavior, except to say that a field belongs to it.
- **GitHub Copilot:** `.github/skills/`. Checked against the Portable column, except that the four fields Copilot documents beyond the specification (`argument-hint`, `user-invocable`, `disable-model-invocation`, `context`) are accepted, and messages name GitHub Copilot instead of Claude Code. Its labels are the Portable column's, so unlike Copilot agents and instruction files, whose findings are all warnings, a missing `name` or `description` is an error.
- Plugins with both manifests are checked against both columns, and the stricter label applies.

| ID | Claude Code | Portable | Reports |
|---|---|---|---|
| `skill/file-name` | error | error | The file is named `skill.md`, `Skill.md`, or similar, and the folder has no exact `SKILL.md` |
| `skill/frontmatter` | error | error | No frontmatter, `---` not on line 1, no closing `---`, YAML that does not parse, or frontmatter that is not key–value fields |
| `skill/frontmatter` | warning | warning | A value with an unquoted `: `, which Claude Code and lenient parsers accept and strict YAML parsers reject |
| `skill/name` | — | error | `name` missing or empty |
| `skill/name` | error | — | `name` with a character Claude Code refuses: control, zero-width, private-use, or direction-changing characters, irregular spaces, `<`, or `>` |
| `skill/name` | warning | warning | `name` not a string, over 64 characters, with characters other than `a-z`, `0-9`, and `-`, or with a leading, trailing, or doubled hyphen |
| `skill/name-mismatch` | warning | warning | `name` differs from the folder name |
| `skill/description` | error | error | `description` missing or empty |
| `skill/description` | warning | warning | `description` over 1,024 characters |
| `skill/field-value` | warning | warning | `compatibility` not 1 to 500 characters, or `metadata` not a mapping |
| `skill/field-value` | — | warning | `allowed-tools` not a space-separated string |
| `skill/unknown-field` | warning | warning | A key that is neither an Agent Skills field nor a Claude Code field, so it is ignored (often a typo). In `.github/skills/`, a key that is neither an Agent Skills field nor one Copilot documents; Claude Code-only keys are reported as non-portable instead |
| `skill/non-portable-field` | — | warning | A key outside the Agent Skills specification that only some tools read: `disable-model-invocation`, `user-invocable`, `argument-hint`, and `context` (Claude Code and GitHub Copilot), or a Claude Code-only key such as `hooks`. In `.github/skills/`, only the Claude Code-only keys, which Copilot does not document |
| `skill/length` | warning | warning | `SKILL.md` is 500 lines or longer |
| `skill/missing-file` | warning | warning | A link to a file that does not exist in the skill folder |
| `skill/reference-path` | warning | warning | A link with backslashes, an absolute path, or `../` that leaves the skill folder |

### Agents

These check Claude Code subagent definitions. Plugin agents are agents under a Claude Code manifest, including plugins that also have a portable one.

| ID | Project | Plugin | Reports |
|---|---|---|---|
| `agent/frontmatter` | error | error | YAML that does not parse, no closing `---`, or frontmatter that is not key–value fields. A project agent is skipped; a plugin agent loads with every field ignored, including `tools` |
| `agent/frontmatter` | error | warning | `---` not on line 1 |
| `agent/frontmatter` | — | warning | No frontmatter. Claude Code still loads the file as an agent named after the file |
| `agent/name` | error | — | No `name` although other agent fields are set, so Claude Code treats the file as documentation |
| `agent/name` | error | warning | `name` empty or not a string, over 256 characters, containing `:`, or starting with `-` |
| `agent/description` | error | warning | `description` missing or empty |
| `agent/field-value` | warning | warning | `tools` or `disallowedTools` not a comma-separated string or list; `permissionMode`, `memory`, `effort`, or `isolation` outside its documented values; `autoCompactWindow` not a whole number from 100000 to 1000000 |
| `agent/unknown-field` | warning | warning | A key that is not a documented subagent field, so it is ignored. A misspelled `tools` leaves every tool available |
| `agent/plugin-ignored-field` | — | warning | `permissionMode`, `hooks`, `mcpServers`, or `initialPrompt`, which plugin agents ignore |
| `agent/duplicate-name` | error | warning | The same `name` twice in one `.claude/agents/` tree or one plugin agents folder. Claude Code loads only one of them |
| `agent/disallowed-tools` | warning | warning | A `disallowedTools` entry with a specifier, such as `Bash(git push *)`, which removes the whole tool |

A project file with no frontmatter, or whose frontmatter sets no documented agent field, is documentation and is not checked, even when that frontmatter is broken or starts after line 1. `model` and `color` are not validated.

#### GitHub Copilot agents

These check agents in `.github/agents/` and in an Agent Plugins plugin's `com.github.copilot/agents/`. Copilot's rules differ from Claude Code's, so the Claude Code checks above do not apply to them: a Copilot `name` is a free display name with no documented limits, agents are identified by file name so the same `name` twice is valid, and `disallowedTools` and plugin-ignored fields are Claude Code concepts. Copilot problems are all warnings, because the documentation states no failure for them.

| ID | Label | Reports |
|---|---|---|
| `agent/frontmatter` | warning | YAML that does not parse, no closing `---`, frontmatter that is not key–value fields, `---` not on line 1, or no frontmatter in a `*.agent.md` file |
| `agent/description` | warning | `description` missing, empty, or not a string. The Copilot custom agent reference requires it |
| `agent/field-value` | warning | `tools` not a comma-separated string or list of strings; `target` not `vscode` or `github-copilot`; `model-policy` not `preferred` or `required` |
| `agent/unknown-field` | warning | A key that is a likely typo of one documented Copilot field: the same name apart from case, `-`, `_`, or spaces (`mcpServers` for `mcp-servers`), or a few characters off (one for keys of three to five characters, two for longer keys, and swapping two neighbors counts as one), such as `tool` or `user-invokable`. Nothing is reported when two fields are equally close. Other unknown keys are not reported. A misspelled `tools` leaves every tool available |
| `agent/file-name` | warning | A `.github/agents/` file name with a character other than `.`, `-`, `_`, `a-z`, `A-Z`, or `0-9`, which the Copilot cloud agent documentation allows |
| `agent/prompt-length` | warning | A `.github/agents/` prompt over 30,000 characters, the cloud agent maximum |

- A `*.agent.md` file is always checked. A plain `.md` file in `.github/agents/` is checked only when its frontmatter sets a Copilot agent field, so a `README.md` is documentation. Plugin agents are `*.agent.md` files only.
- `agent/file-name` and `agent/prompt-length` are documented for the Copilot cloud agent, which reads repository agents. They are not applied to plugin agents, where the documentation does not say they hold.
- The prompt is the text below the frontmatter, counted in Unicode characters, with a line break counted as one and surrounding blank lines left out.

### Instruction files

These check `CLAUDE.md` and `AGENTS.md`, which Claude Code and Codex read. GitHub Copilot's files follow.

| ID | Label | Reports |
|---|---|---|
| `instructions/file-name` | warning | A case variant such as `claude.md` or `Agents.md`, `AGENT.md`, or `AGENTS.local.md` (which neither Claude Code nor Codex reads), when the correctly named file is not beside it |
| `instructions/agents-md-unread` | warning | An `AGENTS.md` with a non-empty `CLAUDE.md` or `.claude/CLAUDE.md` in its folder or above, so by default Claude Code reads that instead. Not reported when one of those imports it within four hops, has identical content, or is a symlink, or when the project root is unknown |
| `instructions/codex-size` | warning | The `AGENTS.md` at which the files from the nearest folder with `.git` down first pass Codex's default 32 KiB limit. With an unknown project root, only a single file over the limit, since Codex then reads only the folder it starts in. `.claude/AGENTS.md` is not counted |
| `instructions/file-size` | error | A file over 4 MiB, which Claude Code skips entirely |
| `instructions/empty` | warning | Only whitespace, or for `CLAUDE.md` only HTML comments, which Claude Code strips |
| `instructions/import` | warning | A path-like `@` import outside code that is quoted or does not exist relative to the importing file. `@types/node`, `@alice`, `@Component`, and email addresses are not imports |
| `instructions/missing-file` | warning | A Markdown link to a file that exists neither relative to the file nor relative to the project root. With an unknown project root, only links that start with `./` or `../` |
| `instructions/length` | warning | `CLAUDE.md` over 200 lines, not counting HTML comment blocks |

#### GitHub Copilot instruction files

These check `.github/copilot-instructions.md` and `.github/instructions/**/*.instructions.md`. The Claude Code and Codex rules above do not apply to them: neither tool reads these files, so they never count toward Codex's size limit or stand in for an `AGENTS.md`, and the `CLAUDE.md` length and size rules and the `@` import rule are not used. Copilot problems are all warnings, because the documentation states no failure for them.

| ID | Label | Reports |
|---|---|---|
| `instructions/file-name` | warning | `Copilot-Instructions.md` or another case variant, when `copilot-instructions.md` is not beside it; or a `.md` file in `.github/instructions/` that sets `applyTo` but does not end in `.instructions.md`, which Copilot does not read |
| `instructions/empty` | warning | Only whitespace, or for `*.instructions.md` only frontmatter. HTML comments count as content |
| `instructions/missing-file` | warning | A Markdown link to a file that exists neither relative to the file nor relative to the project root, as for the files above |
| `instructions/frontmatter` | warning | `*.instructions.md` frontmatter that does not parse, has no closing `---`, is not key–value fields, or starts after line 1, when the block sets `applyTo`, `excludeAgent`, `name`, or `description` |
| `instructions/field-value` | warning | `applyTo` that is not a non-empty string (Copilot documents comma-separated glob patterns), or `excludeAgent` other than `code-review` or `cloud-agent` |
| `instructions/unknown-field` | warning | A key that is a likely typo of `applyTo`, `excludeAgent`, `name`, or `description`: the same name apart from case, `-`, `_`, or spaces (`apply-to`), or a few characters off (one for keys of three to five characters, two for longer keys, and swapping two neighbors counts as one), such as `excludeAgents`. Nothing is reported when two fields are equally close. Other unknown keys are not reported |

- Frontmatter is optional. A file with none, or a `---` block that sets none of the four keys above, is not reported, and `.github/copilot-instructions.md` is never checked for frontmatter.
- A missing `applyTo` is not reported. VS Code documents it as optional, and says a file that sets neither `applyTo` nor `description` is left for manual attachment. GitHub's page does not say whether `applyTo` is required.
- No size limit is checked. The Copilot documentation states none for instruction files, and the 4,000-character cap that Copilot code review once applied was removed in June 2026. The code review guide's advice to keep a file under about 1,000 lines is not checked, because it is approximate and specific to code review.
- `@` imports are not checked. Copilot CLI expands them in `copilot-instructions.md` but not in `*.instructions.md`, and the documentation does not say what a relative path is relative to.
- `applyTo` patterns are not validated. The documentation gives examples but no grammar.

## What the CLI does not check

The CLI reports only what code can verify. A clean result means the files are structurally sound, not that they are effective or safe.

Judgment belongs to Prunely's AI auditors, which change files only after you approve each edit. They review what the CLI cannot: whether a description says when to use a skill or agent, whether instructions are clear, current, and consistent, guidance repeated across files, tool access that does not fit the job, and text that tries to manipulate the agent. They also apply verified checks the CLI leaves out, such as credentials in files, `permissionMode: bypassPermissions`, a retired `infer` field in a Copilot agent, imports nested more than four deep, and Claude Code-only features in portable skills.

## Limitations

- **Project root.** Links such as `docs/setup.md`, and unread `AGENTS.md` files, are judged against the project root: the nearest folder inside the scan with a `.git` folder, or a `.git` file as in a submodule. Prunely never looks above the scanned path, so when the scan contains no `.git`, as for a subfolder like `packages/app` or a project downloaded as a ZIP, the project root is unknown. Then only links that start with `./` or `../` are checked, unread `AGENTS.md` files are not reported, Codex sizes are not added across folders, and the header says `Project root unknown: project-root links and AGENTS.md loading not verified.` This line is not a finding and does not change the exit code. Results never depend on the directory you run Prunely from. For full coverage, scan from the repository root.
- **Conservative Markdown parsing.** Only inline links and images are read. Reference-style links, and links in list items indented four spaces after a blank line, are missed. Anything inside code is ignored, but a code span is not recognized when it continues onto a line that starts with a symbol such as `-`, `#`, or `<`. A link destination with more than 32 nested parentheses, or one in `<...>` that contains `<`, is not read; this keeps scanning linear on malformed lines.
- **Unverifiable targets are skipped.** Links and imports that point outside the scan, into `.git` or `node_modules`, through a symlink, or to files that are usually absent from a checkout (`.env`, `dist/`, `build/`, `out/`, `coverage/`) are never reported. Scanning a single file checks only that file.
- **File size limit.** Prunely reads at most 4 MiB from any one file, so an oversized or hostile file cannot exhaust memory or time. A larger file stops the scan with exit code 2 and the file's path, and no findings are printed. That includes an in-scope file that Prunely reads to follow an `@` import. This is a scanner safety limit, not a platform rule. The exception is `CLAUDE.md` and `AGENTS.md`: over 4 MiB they are not read, even when another file imports them, and are reported as `instructions/file-size`, because Claude Code documents the same size as its own limit.
- **Codex size is a lower bound.** `AGENTS.override.md`, fallback file names, and your global `AGENTS.md` are not counted.
- **Platform facts change.** Field lists, values, and limits follow the Claude Code, Codex, and GitHub Copilot documentation as of November 2026.
- **Copilot instructions are partly undocumented.** The documentation does not say how Copilot treats unknown keys in `*.instructions.md`, so they are reported only as likely typos, and GitHub's page tells you to add an `applyTo` frontmatter block but never says whether it is required, while VS Code documents it as optional, so a missing one is never reported. Copilot also reads `AGENTS.md`, `CLAUDE.md`, and `GEMINI.md`; the first two are checked by the Claude Code and Codex rules above, and `GEMINI.md` is not scanned.
- **Copilot agents are partly undocumented.** The documentation does not say how Copilot treats unknown keys or which `.md` files in `.github/agents/` it loads, and Copilot's schema changes often. Unknown keys are therefore reported only as likely typos, and boolean fields are not validated, because YAML parsers disagree about forms such as `yes`. A value with an unquoted `: ` in a Copilot agent is not reported.
- **Copilot skills are partly undocumented.** GitHub's and VS Code's pages do not say how Copilot treats unknown skill fields or the format of `allowed-tools`. `.github/skills/` therefore reports them only as fields Copilot does not document, and applies the Agent Skills specification's `allowed-tools` format.

## Safety

Audited files are treated as data. The CLI only reads files: it never writes, runs commands, uses the network, or follows symlinks, and nothing written in a file changes what it does. Findings quote at most a short fragment of a file.

## License

[MIT](LICENSE)
