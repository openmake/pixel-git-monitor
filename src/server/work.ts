// 로컬 작업: 관측 에이전트가 보고한, 아직 GitHub에 없는 브랜치.
// 이력이 필요 없고 매분 전체 목록이 오므로 이벤트로 쌓지 않고 환경·저장소별 최신본만 meta에 둔다.
import type { LocalWork, MatrixRow, WorkBranch, WorkSubmission } from '../shared/types'
import type { MonitorConfig } from './config'
import type { Store } from './db'

const metaKey = (env: string, repo: string) => `work:${env}:${repo}`

export function saveWork(store: Store, sub: WorkSubmission, observedAt: string): void {
  store.setMeta(metaKey(sub.env, sub.repo), JSON.stringify({ observedAt, branches: sub.branches }))
}

/** 감시 중인 저장소의 로컬 작업. 이미 열린 PR이 있는 브랜치는 PR 줄로 보이므로 뺀다 */
export function listWork(store: Store, config: MonitorConfig, rows: readonly MatrixRow[], now: Date): LocalWork[] {
  const openBranches = new Set(rows.filter((r) => r.open).map((r) => `${r.repo}|${r.branch}`))
  const out: LocalWork[] = []
  for (const repo of config.repos) {
    for (const env of new Set(config.agents.map((a) => a.env))) {
      const raw = store.getMeta(metaKey(env, repo))
      if (!raw) continue
      let saved: { observedAt: string; branches: WorkBranch[] }
      try { saved = JSON.parse(raw) } catch { continue }
      const fresh = now.getTime() - Date.parse(saved.observedAt) <= config.freshness.observationMinutes * 60_000
      for (const b of saved.branches) {
        if (openBranches.has(`${repo}|${b.name}`)) continue
        out.push({ repo, env, branch: b.name, sha: b.sha, committedAt: b.committed_at, unpushed: b.unpushed, changed: b.changed, observedAt: saved.observedAt, fresh })
      }
    }
  }
  return out.sort((a, b) => Date.parse(b.committedAt) - Date.parse(a.committedAt))
}
