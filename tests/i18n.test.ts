import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { detectLang, EN, lcdText, overallName, stageName, t, trServer } from '../src/shared/i18n'

const ROOT = join(__dirname, '..')
const HANGUL = /[가-힣]/
const read = (f: string) => readFileSync(join(ROOT, f), 'utf8')

/** 주석과 콘솔 로그 줄을 뺀 코드 */
function codeOf(file: string): string {
  return read(file)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((l) => !/console\.(log|warn|error)/.test(l))
    .map((l) => l.replace(/(^|[^:'"`])\/\/.*$/, '$1'))
    .join('\n')
}

const SINGLE = /'((?:[^'\\\n]|\\.)*)'/g

/** 한글이 든 문자열 리터럴('…', `…`)을 모은다 (서버 코드처럼 템플릿 안에 따옴표를 넣지 않는 코드용) */
function koreanLiterals(file: string): string[] {
  const code = codeOf(file)
  const out: string[] = []
  for (const m of code.matchAll(/'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`/g)) {
    const s = m[1] ?? m[2] ?? ''
    if (HANGUL.test(s)) out.push(s)
  }
  return out
}

describe('화면 언어', () => {
  it('저장된 값 → 브라우저 언어 → 영어 순서로 고른다', () => {
    expect(detectLang('ko', ['en-US'])).toBe('ko')
    expect(detectLang('en', ['ko-KR'])).toBe('en')
    expect(detectLang(null, ['ko-KR', 'en'])).toBe('ko')
    expect(detectLang(null, ['fr-FR'])).toBe('en')
    expect(detectLang('xx', [])).toBe('en')
  })

  it('자리표시자를 채우고, 한국어 화면은 원문을 쓴다', () => {
    expect(t('PR {n}개', { n: 3 }, 'en')).toBe('PRs: 3')
    expect(t('PR {n}개', { n: 3 }, 'ko')).toBe('PR 3개')
    expect(overallName('wait', '검증 대기', 'en')).toBe('Waiting')
    expect(stageName('production', '운영', 'ko')).toBe('운영')
  })

  it('서버 문구를 영어로 바꾼다', () => {
    expect(trServer('Staging 설치됨', 'en')).toBe('Installed')
    expect(trServer('운영 배포 대기', 'en')).toBe('To deploy')
    expect(trServer('online 1a2b3c4 관측', 'en')).toBe('online 1a2b3c4 observed')
    expect(trServer('서명 불일치', 'en')).toBe('Signature mismatch')
    expect(trServer('서명 불일치', 'ko')).toBe('서명 불일치')
    expect(trServer('something else', 'en')).toBe('something else')
  })

  it('화면 코드의 한국어 문구는 모두 영어 번역이 있다', () => {
    const allowed = new Set(['한국어', '가A1'])
    const missing: string[] = []
    const factory = readdirSync(join(ROOT, 'src/web/factory')).map((f) => `src/web/factory/${f}`)
    expect(factory.length).toBeGreaterThan(0)
    for (const f of ['src/web/main.ts', 'src/web/factory.ts', ...factory]) {
      const code = codeOf(f)
      // 화면 문구는 모두 작은따옴표 문자열로 t()·tr()에 넘긴다
      for (const m of code.matchAll(SINGLE)) {
        const s = m[1]!
        if (HANGUL.test(s) && !allowed.has(s) && !(s in EN) && lcdText(s, 'en') === s) missing.push(`${f}: ${s}`)
      }
      // 작은따옴표 문자열을 빼고도 한글이 남으면 번역을 거치지 않은 문구다 (템플릿에 바로 쓴 글자)
      for (const line of code.replace(SINGLE, "''").split('\n')) if (HANGUL.test(line)) missing.push(`${f}: ${line.trim()}`)
    }
    for (const m of read('src/web/index.html').matchAll(/data-i18n(?:-label)?="([^"]+)"/g)) {
      if (!(m[1]! in EN)) missing.push(`index.html: ${m[1]}`)
    }
    expect(missing).toEqual([])
  })

  it('영어 번역에는 한글이 남지 않는다', () => {
    expect(Object.entries(EN).filter(([, en]) => HANGUL.test(en))).toEqual([])
  })

  it('서버가 화면에 보내는 문구는 모두 영어로 바뀐다', () => {
    const files = ['src/server/engine.ts', 'src/server/ingest.ts', 'src/server/repos.ts', 'src/server/approval.ts', 'src/server/resync.ts', 'src/server/app.ts']
    const left: string[] = []
    for (const f of files) {
      for (const s of koreanLiterals(f)) {
        const sample = s.replace(/\$\{[^}]*\}/g, '3')
        const en = trServer(sample, 'en')
        if (HANGUL.test(en)) left.push(`${f}: ${s}`)
      }
    }
    expect(left).toEqual([])
  })
})
