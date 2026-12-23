import { chmodSync, mkdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export interface StoredEvent {
  id: number
  source: 'github' | 'resync' | 'agent' | 'human'
  dedupKey: string
  type: string
  actor: string | null
  repo: string | null
  occurredAt: string
  receivedAt: string
  payload: unknown
}

export type NewEvent = Omit<StoredEvent, 'id' | 'payload'> & { payload: string }

export interface CollectionRun {
  id: number
  repo: string
  ok: boolean
  at: string
  error: string | null
  /** 배포·커밋 등 부분 실패한 수집 항목 (없으면 null) */
  partial?: string[] | null
}

/** 이벤트 보관 기한 — 이보다 오래된 이벤트와 수집 기록은 재동기화 때 지운다 */
export const EVENT_RETENTION_DAYS = 90

export interface SessionRecord {
  id: string
  actor: string
  csrf: string
  expiresAt: number
  /** 로그인 때 쓴 비밀번호 해시의 지문. 비밀번호가 바뀌면 달라져 세션이 끊긴다 */
  credential: string
}

export interface Store {
  insertEvent(e: NewEvent): { id: number | null; duplicate: boolean }
  listEvents(): StoredEvent[]
  listEventsAfter(afterId: number): StoredEvent[]
  insertCollectionRun(run: Omit<CollectionRun, 'id'>): void
  listCollectionRuns(): CollectionRun[]
  getMeta(key: string): string | null
  setMeta(key: string, value: string): void
  /** occurredAt이 before보다 오래된 이벤트와 수집 기록을 지우고, 지운 이벤트 수를 반환한다.
      단, approval·deployment 이벤트는 제외한다 (아래 pruneEvents 참조) */
  pruneEvents(before: string): number
  /** 승인 세션 — 메모리 Map이 아니라 DB에 두어 재시작 뒤에도 유지한다 */
  saveSession(s: SessionRecord): void
  getSession(id: string): SessionRecord | null
  deleteSession(id: string): void
  deleteExpiredSessions(nowMs: number): void
  version(): string
  close(): void
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL,
  dedup_key TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL,
  actor TEXT,
  repo TEXT,
  occurred_at TEXT NOT NULL,
  received_at TEXT NOT NULL,
  payload TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS events_type_repo_at ON events (type, repo, occurred_at);
CREATE TABLE IF NOT EXISTS collection_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  repo TEXT NOT NULL,
  ok INTEGER NOT NULL,
  at TEXT NOT NULL,
  error TEXT,
  partial TEXT
);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  actor TEXT NOT NULL,
  csrf TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  credential TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS sessions_expires ON sessions (expires_at);
`

interface EventRow {
  id: number
  source: StoredEvent['source']
  dedup_key: string
  type: string
  actor: string | null
  repo: string | null
  occurred_at: string
  received_at: string
  payload: string
}

/** 비밀값(세션 토큰)이 들어 있는 파일은 소유자만 읽을 수 있게 0600으로 좁힌다. 없는 파일은 넘어간다. */
function enforceOwnerOnlyFile(path: string): void {
  try {
    if ((statSync(path).mode & 0o077) !== 0) chmodSync(path, 0o600)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.warn(`[db] 파일 권한을 0600으로 바꾸지 못했습니다: ${path} (${(err as Error).message})`)
    }
  }
}

function toEvent(r: EventRow): StoredEvent {
  // 손상된 페이로드 하나가 전체 /api/matrix를 터뜨리지 않게 격리한다.
  // 파싱에 실패한 이벤트는 빈 페이로드로 두고, 판정 로직이 건너뛰게 한다.
  let payload: unknown = {}
  try {
    payload = JSON.parse(r.payload)
  } catch {
    console.warn(`[db] 손상된 이벤트 페이로드를 건너뜁니다 (id=${r.id}, type=${r.type})`)
  }
  return {
    id: r.id,
    source: r.source,
    dedupKey: r.dedup_key,
    type: r.type,
    actor: r.actor,
    repo: r.repo,
    occurredAt: r.occurred_at,
    receivedAt: r.received_at,
    payload,
  }
}

export function openStore(dataDir: string): Store {
  let file = ':memory:'
  if (dataDir !== ':memory:') {
    mkdirSync(dataDir, { recursive: true })
    // DB에는 세션 id·CSRF 토큰이 들어 있으므로 데이터 디렉토리도 소유자만
    // 드나들게 한다 (0600 강제가 DB 파일에만 있어도 디렉토리가 열려 있으면
    // 소용이 없다).
    try {
      if ((statSync(dataDir).mode & 0o077) !== 0) chmodSync(dataDir, 0o700)
    } catch (err) {
      console.warn(`[db] 데이터 디렉토리 권한을 0700으로 바꾸지 못했습니다: ${dataDir} (${(err as Error).message})`)
    }
    file = join(dataDir, 'pixel-monitor.sqlite')
  }
  const db = new DatabaseSync(file)
  db.exec('PRAGMA journal_mode = WAL;')
  db.exec(SCHEMA)
  // 기존 DB에는 partial 컬럼이 없을 수 있다 — 있으면 무시한다
  try { db.exec('ALTER TABLE collection_runs ADD COLUMN partial TEXT') } catch { /* 이미 있음 */ }
  // 예전 세션은 지문이 비어 있어 한 번 다시 로그인하게 된다
  try { db.exec("ALTER TABLE sessions ADD COLUMN credential TEXT NOT NULL DEFAULT ''") } catch { /* 이미 있음 */ }
  if (dataDir !== ':memory:') {
    // 세션 토큰이 담긴 DB와 WAL·SHM 파일도 소유자만 읽게 한다.
    // index.ts의 enforceSecretFileMode와 같은 취지이나, db.ts가 index.ts를
    // import하면 순환 참조가 되므로 여기서 직접 적용한다.
    for (const suffix of ['', '-wal', '-shm']) enforceOwnerOnlyFile(file + suffix)
  }

  const insertStmt = db.prepare(
    `INSERT INTO events (source, dedup_key, type, actor, repo, occurred_at, received_at, payload)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(dedup_key) DO NOTHING`,
  )

  return {
    insertEvent(e) {
      const res = insertStmt.run(e.source, e.dedupKey, e.type, e.actor, e.repo, e.occurredAt, e.receivedAt, e.payload)
      if (res.changes === 0) return { id: null, duplicate: true }
      return { id: Number(res.lastInsertRowid), duplicate: false }
    },
    listEvents() {
      const rows = db.prepare('SELECT * FROM events ORDER BY occurred_at, id').all()
      return (rows as unknown as EventRow[]).map(toEvent)
    },
    listEventsAfter(afterId) {
      const rows = db.prepare('SELECT * FROM events WHERE id > ? ORDER BY occurred_at, id').all(afterId)
      return (rows as unknown as EventRow[]).map(toEvent)
    },
    insertCollectionRun(run) {
      db.prepare('INSERT INTO collection_runs (repo, ok, at, error, partial) VALUES (?, ?, ?, ?, ?)').run(run.repo, run.ok ? 1 : 0, run.at, run.error, run.partial?.length ? JSON.stringify(run.partial) : null)
    },
    listCollectionRuns() {
      const rows = db.prepare('SELECT * FROM collection_runs ORDER BY at, id').all() as unknown as { id: number; repo: string; ok: number; at: string; error: string | null; partial: string | null }[]
      return rows.map((r) => {
        let partial: string[] | null = null
        if (r.partial) {
          try { partial = JSON.parse(r.partial) as string[] } catch { partial = null }
        }
        return { ...r, ok: r.ok === 1, partial }
      })
    },
    pruneEvents(before) {
      // 승인 이벤트는 결정 기록이라 보관 기한이 지나도 지우지 않는다.
      // 배포 이벤트도 마찬가지다: 성공 배포는 새 배포가 있기 전까지
      // 설치 근거로 남는다는 의도(엔진 테스트로 잠금)가 있어, 90일이
      // 지났다고 지우면 오래된 배포가 설치 근거에서 사라진다.
      const res = db.prepare("DELETE FROM events WHERE occurred_at < ? AND type NOT IN ('approval', 'deployment')").run(before)
      db.prepare('DELETE FROM collection_runs WHERE at < ?').run(before)
      return Number(res.changes)
    },
    saveSession(s) {
      db.prepare('INSERT INTO sessions (id, actor, csrf, expires_at, credential) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET actor = excluded.actor, csrf = excluded.csrf, expires_at = excluded.expires_at, credential = excluded.credential').run(s.id, s.actor, s.csrf, s.expiresAt, s.credential)
    },
    getSession(id) {
      const row = db.prepare('SELECT id, actor, csrf, expires_at, credential FROM sessions WHERE id = ?').get(id) as { id: string; actor: string; csrf: string; expires_at: number; credential: string } | undefined
      return row ? { id: row.id, actor: row.actor, csrf: row.csrf, expiresAt: row.expires_at, credential: row.credential } : null
    },
    deleteSession(id) {
      db.prepare('DELETE FROM sessions WHERE id = ?').run(id)
    },
    deleteExpiredSessions(nowMs) {
      db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(nowMs)
    },
    getMeta(key) {
      const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined
      return row?.value ?? null
    },
    setMeta(key, value) {
      db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)
    },
    version() {
      const e = db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM events').get() as { n: number }
      return `${e.n}`
    },
    close() {
      db.close()
    },
  }
}
