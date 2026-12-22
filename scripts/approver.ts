/** 승인자 비밀번호 해시를 만든다: npm run approver -- <이름>
 *  출력된 JSON 한 줄을 config/monitor.config.json 의 approval.approvers 에 넣는다. */
import { createInterface } from 'node:readline/promises'
import { hashPassword } from '../src/server/approval'

const name = process.argv[2]
if (!name || !/^[a-z0-9._-]{2,32}$/.test(name)) {
  console.error('사용법: npm run approver -- <이름>   (영소문자·숫자·._- 2~32자)')
  process.exit(1)
}
// 키보드 입력이 없는 환경(파이프가 아닌 비대화형 셸 등)에서는 질문이 응답 없이 끝나므로 미리 알린다.
// 파이프로 넘기면(예: 비밀번호 관리자 CLI | npm run approver -- 이름) 첫 줄을 비밀번호로 쓴다.
let password: string
if (process.stdin.isTTY) {
  const rl = createInterface({ input: process.stdin, output: process.stderr })
  password = await rl.question('비밀번호 (12자 이상): ')
  rl.close()
} else {
  let piped = ''
  for await (const chunk of process.stdin) piped += String(chunk)
  password = piped.split(/\r?\n/)[0] ?? ''
  if (!password) {
    console.error('비밀번호를 입력받지 못했습니다. 터미널 앱에서 직접 실행하세요: npm run approver -- ' + name)
    process.exit(1)
  }
}
if (password.length < 12) {
  console.error('비밀번호는 12자 이상이어야 합니다.')
  process.exit(1)
}
console.log(JSON.stringify({ name, passwordHash: await hashPassword(password) }))
