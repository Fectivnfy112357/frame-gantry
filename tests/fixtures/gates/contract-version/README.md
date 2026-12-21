# 契约版本夹具

- `must-fail/contract-break/`：冻结快照里有当前代码已删掉的字段（模拟「删字段不升主版本」）。
- `must-fail/migration-gap/`：快照版本 `0.1.5` 与当前版本不一致。
- `must-fail/version-drift/`：根 `package.json` 的 version 与引擎仍使用的 `SDK_VERSION` 契约常量不一致。常量名不表示本仓分发 SDK。
- `must-fail/plan-version.json`：消费了旧 `planVersion` 的 plan。
- `must-fail/sdk-major.json`：plan 的 `sdkVersion` 主版本与当前不同。
- `must-pass/ok.json`：当前版本的 plan（用仓库根跑其余判据）。
