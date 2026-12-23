import type { AddressInfo } from 'node:net'
import { createApp, type AppOptions } from '../src/server/app'
import { validateConfig, type MonitorConfig } from '../src/server/config'
import { openStore, type Store } from '../src/server/db'

export const REPO = 'test/repo'
export const sha = (c: string) => c.repeat(40).slice(0, 40)

export function testConfig(extra: Partial<MonitorConfig> = {}): MonitorConfig {
  return validateConfig({
    title: 'Test',
    repos: [REPO],
    environments: [
      { key: 'local', role: 'dev', host: 'local' },
      { key: 'staging', role: 'staging', host: 'stg' },
      { key: 'production', role: 'production', host: 'prod' },
    ],
    github: {
      tokenEnv: 'TEST_TOKEN',
      apiBaseUrl: 'https://api.github.com',
      webhookSecretEnv: 'WEBHOOK_SECRET',
      checks: ['ci'],
      automation: { authors: [], branches: [] },
    },
    agents: [
      { keyId: 'stg-key', env: 'staging', secretEnv: 'STG_SECRET' },
      { keyId: 'prod-key', env: 'production', secretEnv: 'PROD_SECRET' },
    ],
    approval: { enabled: false, env: 'staging', approvers: [] },
    freshness: { observationMinutes: 5, maxClockSkewSeconds: 300 },
    collection: { resyncMinutes: 2, pullsPerRepo: 50 },
    ui: { refreshSeconds: 30 },
    glossary: {
      stages: [
        { key: 'dev', label: '개발' }, { key: 'ci', label: 'CI' }, { key: 'merge', label: 'main 병합' }, { key: 'staging', label: 'Staging' },
        { key: 'verify', label: '사람 확인' }, { key: 'production', label: '운영' },
      ],
      cell: {},
      overall: { fail: '실패', run: '진행 중', wait: '대기', unknown: '확인 불가', done: '완료' },
    },
    ...extra,
  })
}

export const SECRETS: Record<string, string> = { STG_SECRET: 's'.repeat(64), PROD_SECRET: 'p'.repeat(64), WEBHOOK_SECRET: 'w'.repeat(40) }

export async function startServer(config: MonitorConfig, opts: { now?: () => Date; store?: Store; app?: Partial<AppOptions> } = {}) {
  const store = opts.store ?? openStore(':memory:')
  const http = await import('node:http')
  // Host 허용 목록을 맞추려고 먼저 포트를 잡는다. 빈 포트를 골라 닫고
  // 다시 여는 사이에 다른 프로세스·테스트가 그 포트를 가져가면
  // EADDRINUSE가 나는데, 그 경우 새 포트로 다시 시도한다.
  for (let attempt = 0; attempt < 5; attempt++) {
    const probe = http.createServer()
    await new Promise<void>((r) => probe.listen(0, '127.0.0.1', () => r()))
    const port = (probe.address() as AddressInfo).port
    await new Promise<void>((r) => probe.close(() => r()))
    const app = createApp({ config, store, port, now: opts.now, secret: (n) => SECRETS[n], webDir: '/nonexistent', ...opts.app })
    try {
      const server = await new Promise<import('node:http').Server>((resolve, reject) => {
        const s = app.listen(port, '127.0.0.1', () => resolve(s))
        s.on('error', reject)
      })
      const base = `http://127.0.0.1:${port}`
      return { store, base, port, close: () => new Promise<void>((r) => server.close(() => r())) }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EADDRINUSE' || attempt === 4) throw err
    }
  }
  throw new Error('startServer: 빈 포트를 찾지 못했습니다')
}
