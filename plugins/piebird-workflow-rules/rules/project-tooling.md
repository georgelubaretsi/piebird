---
description: Use the project's own tools and commands (dev shell, scripts, lockfiles, task runner, CI steps) instead of globally installed tools or ad-hoc commands
---
# Project tooling

- First read how the project builds and checks itself: AGENTS.md, README, package scripts,
  Makefile or justfile, dev shell or tool-version files, CI workflows.
- Run checks the way CI runs them, with the versions the lockfiles pin.
- A missing tool goes into the project's own setup (dev shell, dev dependency, pinned tool
  list), not onto this machine globally.
- Don't make the project depend on one machine: no absolute personal paths, no personal
  config, no tools only you have installed.
