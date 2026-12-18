// GitHub 토큰 로딩 — PX_TOKEN 환경변수 값에서 토큰을 읽는다.
// - 경로에 파일이 있으면 그 내용을 토큰으로 쓴다.
// - 경로에 파일이 없으면(ENOENT) 값을 직접 토큰으로 본다.
// - 그 밖의 읽기 오류(EACCES, EISDIR 등)는 오류로 반환한다. 오류 종류를
//   구분하지 않고 경로 문자열을 토큰으로 쓰면, 로컬 경로가 GitHub API로
//   유출되고 재동기화가 조용히 실패한다.
// index.ts에서 직접 쓰면 모듈 기동 부수효과 때문에 단위 테스트가 안 되므로
// 여기로 분리했다. readFile은 테스트에서 주입한다.
import { readFileSync } from 'node:fs'

export type GithubToken =
  | { kind: 'file'; token: string }
  | { kind: 'literal'; token: string }
  | { kind: 'error'; message: string }

export function loadGithubToken(
  tokenPath: string,
  readFile: (path: string) => string = (p) => readFileSync(p, 'utf8'),
): GithubToken {
  let raw: string
  try {
    raw = readFile(tokenPath)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { kind: 'literal', token: tokenPath }
    return { kind: 'error', message: `GitHub 토큰 파일을 읽지 못했습니다: ${tokenPath} (${(err as Error).message})` }
  }
  return { kind: 'file', token: raw.trim() }
}
