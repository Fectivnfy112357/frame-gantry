import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ContractName, ContractSnapshot } from './contracts.ts'

/**
 * G30④ / UT-EV-01 的快照读取器（node-only）。
 *
 * 单独成文件、**不从 index.ts 导出**：schema 包的前缀代码会被打进浏览器侧产物，
 * 读取文件系统的入口不能混进那条链路。
 */
export function contractSnapshotPath(root: string, contract: ContractName): string {
  return join(root, 'packages/engine/schema/contracts', contract + '.json')
}

export function readContractSnapshot(root: string, contract: ContractName): ContractSnapshot {
  const path = contractSnapshotPath(root, contract)
  if (!existsSync(path)) throw new Error('E_CONTRACT_SNAPSHOT_MISSING: ' + path)
  return JSON.parse(readFileSync(path, 'utf8')) as ContractSnapshot
}
