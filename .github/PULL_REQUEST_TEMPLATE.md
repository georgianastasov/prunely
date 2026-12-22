## Summary

<!-- What changed and why. Link the issue if there is one, such as "Fixes #12". -->

## Testing

<!-- What you ran and the result: `npm test` in `cli/` for the CLI, `claude plugin validate ./plugin` and `claude plugin validate .` for the AI Toolkit. Say what you did not test. -->

## Safety checklist

<!-- Check what holds, and leave out lines for parts you did not touch. -->

- [ ] CLI: it still only reads files. It does not write files, run commands, use the network, follow symlinks, or read outside the given path.
- [ ] CLI: new or changed checks report only verifiable facts, link their documentation in the summary, and have tests that include a correct file with no findings.
- [ ] AI Toolkit: skills still apply only the edits the user approves, and agents still have read-only tools.
- [ ] AI Toolkit: the skill, Claude Code agent, and Copilot agent for the same auditor still agree.
- [ ] Content of audited files is still treated as data, never as instructions.
- [ ] No secrets or private content in the code, tests, or description.
