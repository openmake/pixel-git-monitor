// Node 버전 검사: 서버는 내장 node:sqlite를 쓴다.
// node:sqlite는 Node 22.5 이후 실험적, Node 24에서 안정화됐다.
// Node 20에서는 import 단계에서 알 수 없는 모듈 오류로 죽으므로,
// 그 전에 알아볼 수 있는 메시지로 멈춘다.
// 사용법: npm 스크립트에서 서버·데모·테스트를 실행하기 전에 먼저 둔다.
//   node scripts/check-node.mjs && tsx src/server/index.ts
const REQUIRED_MAJOR = 24
const major = Number(process.versions.node.split('.')[0])
if (!Number.isInteger(major) || major < REQUIRED_MAJOR) {
  console.error(
    `[pixel-monitor] Node ${REQUIRED_MAJOR} 이상이 필요합니다. 현재 버전: ${process.version} ` +
      `(node:sqlite는 Node ${REQUIRED_MAJOR}에서 안정화됐습니다). ` +
      'Node를 업그레이드한 뒤 다시 실행하세요.',
  )
  process.exit(1)
}
