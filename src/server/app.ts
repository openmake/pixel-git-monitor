import express from 'express'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { MatrixResponse, MetaResponse } from '../shared/types'
import { createApprovalDesk } from './approval'
import { stagesOf, type MonitorConfig } from './config'
import { EVENT_RETENTION_DAYS, type Store, type StoredEvent } from './db'
import { buildFacts, evaluate } from './engine'
import { createIngestRouter, createSecurityLog, type SecurityLog } from './ingest'
import { createReposRouter } from './repos'
import { listWork } from './work'
import type { GithubReader } from './resync'

export interface AppOptions {
  config: MonitorConfig
  store: Store
  now?: () => Date
  webDir?: string
  /** 상태를 바꾸는 요청(승인·저장소 연결)의 Host 기본 허용 목록에 쓴다 */
  port?: number
  security?: SecurityLog
  secret?: (envName: string) => string | undefined
  onPush?: (repo: string) => void
  /** 화면에서 저장소를 연결할 때 존재를 확인한다. 없으면(데모) 연결할 수 없다 */
  reader?: GithubReader
  /** 저장소를 새로 연결했을 때 (곧바로 수집을 시작한다) */
  onRepoAdded?: (repo: string) => void
  /** 서버 컴퓨터에서 온 요청인지 (테스트에서 바꾼다) */
  isLocalRequest?: (req: express.Request) => boolean
  /** /ingest 속도 제한 (기본: 1분 60회). 테스트에서 낮춰 쓸 수 있다 */
  ingestRateLimit?: { windowMs: number; max: number }
}

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

export function createApp(opts: AppOptions): express.Express {
  const { config, store } = opts
  const now = opts.now ?? (() => new Date())
  const security = opts.security ?? createSecurityLog()

  // 이벤트 캐시 — 새 이벤트만 읽어 추가. 보관 기한을 넘긴 것은 메모리에서도
  // 버려서, 장기 구동 시 캐시가 무한히 늘지 않게 한다.
  let cachedEvents: StoredEvent[] = []
  let lastId = 0
  const events = (): StoredEvent[] => {
    const fresh = store.listEventsAfter(lastId)
    if (fresh.length) {
      for (const e of fresh) lastId = Math.max(lastId, e.id)
      cachedEvents = [...cachedEvents, ...fresh].sort((a, b) => a.occurredAt < b.occurredAt ? -1 : a.occurredAt > b.occurredAt ? 1 : a.id - b.id)
    }
    const cutoff = new Date(now().getTime() - EVENT_RETENTION_DAYS * 24 * 3600_000).toISOString()
    // 보관 기한을 넘긴 것은 메모리에서도 버린다. 단, 승인·배포 이벤트는
    // DB prune과 마찬가지로 남긴다 (결정 기록·설치 근거라 90일이 지나도 유효하다).
    if (cachedEvents.some((e) => e.occurredAt < cutoff)) cachedEvents = cachedEvents.filter((e) => e.occurredAt >= cutoff || e.type === 'approval' || e.type === 'deployment')
    return cachedEvents
  }

  // 판정 캐시 — 이벤트가 늘었거나 신선도 경계를 넘을 수 있으니 10초마다 다시 계산한다
  let judgmentCache: { version: string; at: number; result: ReturnType<typeof evaluate> } | null = null
  const judge = () => {
    const v = store.version()
    const t = now().getTime()
    if (judgmentCache?.version !== v || t - judgmentCache.at > 10_000) {
      const facts = buildFacts(events(), config)
      judgmentCache = { version: v, at: t, result: evaluate({ facts, config, now: now().toISOString() }) }
    }
    return judgmentCache.result
  }

  const desk = createApprovalDesk({
    config,
    store,
    now,
    environments: () => judge().environments,
    approvals: () => judge().approvals,
    port: opts.port ?? 4820,
  })

  const app = express()
  app.disable('x-powered-by')
  // 같은 컴퓨터의 HTTPS 프록시가 붙인 X-Forwarded-*만 믿는다. HTTPS 여부(Secure 쿠키)와
  // 실제 접속 IP(속도 제한)를 알기 위해서다. 외부에서 직접 온 요청의 헤더는 무시된다.
  app.set('trust proxy', 'loopback')

  app.use((_req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; form-action 'self'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
    })
    next()
  })

  // 서명된 수신 경로 (본문 원본으로 서명을 검증해야 하므로 JSON 파서보다 먼저)
  app.use('/ingest', createIngestRouter({ config, store, security, now, secret: opts.secret, onPush: opts.onPush, rateLimit: opts.ingestRateLimit }))

  const api = express.Router()
  api.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store')
    next()
  })

  // 조회에도 로그인이 필요하면, 아래 세 경로 말고는 모두 막는다 (새 경로를 더해도 기본이 막힘)
  const openPaths = new Set(['GET /health', 'POST /approval/login', 'POST /approval/logout'])
  api.use((req, res, next) => {
    if (!config.access?.requireLogin || openPaths.has(`${req.method} ${req.path}`) || desk.loggedIn(req)) return next()
    res.status(401).json({ error: '로그인이 필요합니다', loginRequired: true })
  })

  api.get('/health', (_req, res) => {
    res.json({ ok: true, generatedAt: now().toISOString() })
  })

  api.get('/meta', (_req, res) => {
    const meta: MetaResponse = {
      title: config.title,
      demo: store.getMeta('demo') === 'true',
      stages: stagesOf(config),
      refreshSeconds: config.ui.refreshSeconds,
      resyncMinutes: config.collection.resyncMinutes,
      repos: config.repos,
    }
    res.json(meta)
  })

  api.get('/matrix', (req, res) => {
    const out = judge()
    const runs = store.listCollectionRuns()
    const body: MatrixResponse = {
      generatedAt: now().toISOString(),
      rows: out.rows,
      work: listWork(store, config, out.rows, now()),
      counts: out.counts,
      environments: out.environments,
      collection: config.repos.map((repo) => {
        const r = runs.filter((x) => x.repo === repo).at(-1)
        return { repo, lastRunAt: r?.at ?? null, ok: r ? r.ok : null, error: r?.error ?? null, partial: r?.partial ?? null }
      }),
      factory: out.factory,
      security: security.status(),
      approval: config.approval.enabled
        ? desk.status(req)
        : { enabled: false, env: config.approval.env, target: null, decided: null, recent: [], session: null },
    }
    res.json(body)
  })

  api.use('/approval', desk.router)
  api.use('/repos', createReposRouter({
    config,
    store,
    desk,
    reader: opts.reader,
    isLocal: opts.isLocalRequest,
    onAdded: opts.onRepoAdded,
    onChanged: () => { judgmentCache = null },
  }))

  api.use((_req, res) => {
    res.status(404).json({ error: '없는 경로' })
  })
  app.use('/api', api)

  // 정적 파일 (빌드된 웹)
  const webDir = opts.webDir ?? join(projectRoot, 'dist', 'web')
  if (existsSync(webDir)) app.use(express.static(webDir, { index: 'index.html' }))

  // 전역 에러 핸들러 — Express 기본 핸들러는 개발 모드에서 스택 트레이스·
  // 절대경로를 응답에 그대로 실으므로, 응답은 JSON {error}만 주고 스택은
  // 서버 로그로만 남긴다. body-parser 오류(400 잘못된 JSON, 413 본문 초과)도
  // 여기로 온다. 반드시 마지막에 둔다.
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const rawStatus = (err as { status?: unknown; statusCode?: unknown } | null)?.statusCode
      ?? (err as { status?: unknown } | null)?.status
    const status = typeof rawStatus === 'number' && Number.isInteger(rawStatus) && rawStatus >= 400 && rawStatus < 600
      ? rawStatus
      : 500
    // body-parser 오류는 body 속성과 메시지에 요청 본문(비밀번호일 수 있음)을 담으므로 4xx는 종류만 남긴다
    if (status < 500) console.error(`[pixel-monitor] 잘못된 요청 (${status}): ${String((err as { type?: unknown } | null)?.type ?? 'unknown')}`)
    else console.error('[pixel-monitor] 요청 처리 오류:', err instanceof Error ? err.stack : String(err))
    const message = status === 413
      ? '요청 본문이 너무 큽니다'
      : status === 400
        ? '요청 본문이 올바르지 않습니다'
        : '요청을 처리하지 못했습니다'
    res.status(status).json({ error: message })
  })

  return app
}
