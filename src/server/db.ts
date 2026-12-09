import { mkdirSync } from 'node:fs'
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
}

export interface Store {
  insertEvent(e: NewEvent): { id: number | null; duplicate: boolean }
  listEvents(): StoredEvent[]
  listEventsAfter(afterId: number): StoredEvent[]
  insertCollectionRun(run: Omit<CollectionRun, 'id'>): void
  listCollectionRuns(): CollectionRun[]
  getMeta(key: string): string | null
  setMeta(key: string, value: string): void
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
  error TEXT
);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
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

function toEvent(r: EventRow): StoredEvent {
  return {
    id: r.id,
    source: r.source,
    dedupKey: r.dedup_key,
    type: r.type,
    actor: r.actor,
    repo: r.repo,
    occurredAt: r.occurred_at,
    receivedAt: r.received_at,
    payload: JSON.parse(r.payload),
  }
}

export function openStore(dataDir: string): Store {
  let file = ':memory:'
  if (dataDir !== ':memory:') {
    mkdirSync(dataDir, { recursive: true })
    file = join(dataDir, 'pixel-monitor.sqlite')
  }
  const db = new DatabaseSync(file)
  db.exec('PRAGMA journal_mode = WAL;')
  db.exec(SCHEMA)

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
      db.prepare('INSERT INTO collection_runs (repo, ok, at, error) VALUES (?, ?, ?, ?)').run(run.repo, run.ok ? 1 : 0, run.at, run.error)
    },
    listCollectionRuns() {
      const rows = db.prepare('SELECT * FROM collection_runs ORDER BY at, id').all() as unknown as { id: number; repo: string; ok: number; at: string; error: string | null }[]
      return rows.map((r) => ({ ...r, ok: r.ok === 1 }))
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
