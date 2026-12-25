# Architecture

## Overview

ChatGPT Code-to-Cloud Bridge (CBP) converts explicitly marked code packages copied from a ChatGPT conversation into reviewed, validated file operations ready for GitHub and cloud deployment.

## Intended Pipeline

```text
ChatGPT → Clipboard → CBP Parser → Validation → File Manager → GitHub → Build/Test → Deployment
```

| Stage | Responsibility |
| --- | --- |
| **ChatGPT** | Generates code and emits an explicitly marked Code Bridge Package (CBP). |
| **Clipboard** | Carries only the copied package from ChatGPT to the Bridge via explicit user action. |
| **CBP Parser** | Extracts package envelope metadata and file operation entries *(Prompt 2)*. |
| **Validation** | Enforces strict Zod schema validation, exact path rules, and safe operation checks. |
| **File Manager** | Resolves `CREATE`, `REPLACE`, `PATCH`, `APPEND`, and `DELETE` operations for preview and approval. |
| **GitHub** | Transfers approved changes to the target repository and branch via backend integration *(later phase)*. |
| **Build/Test** | Runs supported validation checks and build steps in CI or deployment workflows. |
| **Deployment** | Publishes approved changes and returns commit and deployment links. |

## Client Input Model & Privacy Boundaries

A standard web application cannot silently inspect a ChatGPT conversation or read the Android clipboard in the background. CBP enforces an explicit, user-controlled intake model:

- **Android:** Uses explicit paste or share actions initiated by the user.
- **Desktop:** Uses manual paste initially.
- **Browser Extension (Optional Future Addition):** A separate browser extension may be added in a later phase to streamline package transfer without changing the core CBP protocol.
- **No Full-Conversation Scraping:** The Bridge does not copy entire ChatGPT conversations.
- **Explicit Packages Only:** Only explicitly marked Code Bridge Packages are processed.

## Security Principles

- No secrets, OAuth client secrets, or GitHub personal access tokens are stored in frontend source files or client builds.
- Backend authentication and GitHub API mutations will be isolated from the static frontend in future phases.
- Destructive or mutating file operations require explicit user review before clicking **Push & Publish**.
