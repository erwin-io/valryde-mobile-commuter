# Testing Documentation

This directory is reserved for Agent C acceptance strategy and evidence.

Future coverage should be proportionate to each authorized slice and include unit/component tests, integration contract tests, end-to-end flows where practical, accessibility, loading/empty/error/retry behavior, offline-degraded behavior, reconnect/resume REST reconciliation, stale/out-of-order realtime handling, privacy, and device/platform checks.

Automated application and component-structure tests are in the repository; use the acceptance matrix and record the exact test/build baseline before rework. Record exact commands and results in `docs/agent-status/AGENT_C_STATUS.md`; physical device or external-provider checks must remain clearly identified as owner/operator evidence.
