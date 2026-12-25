# Changelog

All notable changes to this plugin are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/2.0.0/),
and this plugin adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- In omp on a Mac: a record of the times the processor, memory or graphics chip was short, with the
  agents' programs that used most, their sessions, and how much omp and everything else used. It
  ends nothing and slows nothing.
- The setting `tell`, off by default: with `main`, the main agent of the session whose programs keep
  the Mac overloaded for two minutes is told, tells you what is running and why, and asks what to
  do; a notification names the session. At most once an hour per session.
