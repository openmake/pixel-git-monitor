/** 승인자 비밀번호 해시를 만든다: npm run approver -- <이름>
 *  출력된 JSON 한 줄을 config/monitor.config.json 의 approval.approvers 에 넣는다. */
import { createInterface } from 'node:readline/promises'
import { hashPassword } from '../src/server/approval'

const name = process.argv[2]
if (!name || !/^[a-z0-9._-]{2,32}$/.test(name)) {
  console.error('사용법: npm run approver -- <이름>   (영소문자·숫자·._- 2~32자)')
  process.exit(1)
}
const rl = createInterface({ input: process.stdin, output: process.stderr })
const password = await rl.question('비밀번호 (12자 이상): ')
rl.close()
if (password.length < 12) {
  console.error('비밀번호는 12자 이상이어야 합니다.')
  process.exit(1)
}
console.log(JSON.stringify({ name, passwordHash: await hashPassword(password) }))
