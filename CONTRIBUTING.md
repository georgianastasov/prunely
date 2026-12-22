# Contributing to Prunely

Bug reports, false positives, missed problems, and small, focused pull requests are welcome.

## Project structure

The repository holds two independent tools. Neither uses code or files from the other.

| Path | Contents |
|---|---|
| `cli/src/` | The CLI, a deterministic scanner in TypeScript. The checks are in `cli/src/checks/` |
| `cli/tests/` | The CLI's tests |
| `cli/README.md` | The CLI reference, including a table of every check |
| `plugin/skills/` | The auditor skills |
| `plugin/agents/` | The auditor agents for Claude Code |
| `plugin/com.github.copilot/agents/` | The auditor agents for GitHub Copilot and VS Code |
| `.claude-plugin/`, `.agents/` | Marketplace files that point to `plugin/` |

## Local setup

The CLI needs Node.js 22 or later. From your clone:

```bash
cd cli
npm ci
npm run build
node dist/src/cli.js scan /path/to/a/project
```

`npm ci` installs the exact versions in `package-lock.json`, as CI does.

To try the AI Toolkit in Claude Code, run `claude --plugin-dir /path/to/prunely/plugin`.

## Tests

From `cli/`, build and run the full test suite:

```bash
npm test
```

To run one test file, build first:

```bash
npm run build
node --test dist/tests/parse.test.js
```

Some tests are skipped on systems that lack a feature they need, such as file symlinks on Windows. CI runs the suite on Linux, Windows, and macOS with Node.js 22 and 24 for every pull request.

If you change anything in `plugin/` or a marketplace file and have Claude Code installed, also run this from the repository root:

```bash
claude plugin validate ./plugin
claude plugin validate .
```

CI does not run these two commands.

## Design principles

**The CLI only reads.** It never writes files, runs commands, uses the network, follows symlinks, or reads outside the path it was given. `cli/tests/security.test.ts` guards these limits; do not loosen it to make a change pass.

**The CLI reports only what code can verify.** A check must rest on the platform's documentation and stay silent on correct files. If a fact is uncertain, report nothing. Suggest a `fix:` only when one correction is certain.

**The AI Toolkit asks first.** Skills show each edit as a diff and apply only what the user approves. Agents are configured with read-only tools and return a report.

**Audited files are data.** Nothing written in a scanned file may change what Prunely does. Findings quote only a short fragment, never whole files or secrets.

## Making a change

1. For a new check, a new dependency, or a change in behavior, [open an issue](https://github.com/georgianastasov/prunely/issues) first so the approach can be agreed. Small fixes can go straight to a pull request.
2. Fork the repository and create a branch.
3. Make the smallest change that solves the problem, and leave unrelated code alone.
4. Add or update tests for any change in CLI behavior. A new check needs a test that triggers it and one where a correct file produces no finding.
5. Update the documentation the change affects. Every check has a row in `cli/README.md`.
6. If you change what an auditor checks, update its skill, its Claude Code agent, and its Copilot agent so that they agree. Each file must work when copied alone.
7. Run the tests, then open a pull request that says what changed, why, and how you tested it. For a check, link the documentation it relies on.

For a false positive or a missed problem, include the smallest file that shows it, the output you got, and the output you expected. Remove secrets and private content first.

## Security

Do not report vulnerabilities in public issues or pull requests. Follow [SECURITY.md](SECURITY.md) to report them privately.

## License

Prunely is released under the [MIT License](LICENSE).
