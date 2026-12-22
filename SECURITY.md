# Security Policy

## Supported versions

Security fixes go into the latest release. Until the first release is published, they go into the `main` branch.

## Reporting a vulnerability

Please do not open a public issue, discussion, or pull request for a security problem.

Report it privately through GitHub: open the repository's **Security** tab and choose **Report a vulnerability**, or use [this form](https://github.com/georgianastasov/prunely/security/advisories/new). Only the maintainer and the people added to the report can see it.

Please include:

- the affected part (the CLI or the AI Toolkit) and its version or commit
- your operating system, and the Node.js version or AI tool you used
- the steps or a minimal file that reproduces the problem
- what an attacker could do with it

Remove secrets and private content from any files you attach.

## What counts as a vulnerability

Examples:

- The CLI writes files, runs commands, uses the network, follows symlinks, or reads outside the path it was given.
- A crafted file makes the CLI hang, or puts terminal control characters in its output.
- A shipped skill or agent is defined in a way that lets it change files without approval.

The AI auditors are told to treat audited files as data, but no instruction can guarantee that a model resists prompt injection. Reports of text that gets past them are still welcome.

For false positives, missed problems, and other bugs that are not security issues, open a regular [issue](https://github.com/georgianastasov/prunely/issues).
