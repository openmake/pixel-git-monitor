const { existsSync, readFileSync, statSync } = require('node:fs')
const { join } = require('node:path')
const os = require('node:os')

const configDir = join(
  process.env.XDG_CONFIG_HOME || join(os.homedir(), '.config'),
  'pixel-git-monitor'
)

const env = {
  NODE_ENV: 'production',
  PATH: `/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:${process.env.PATH || ''}`,
}

const monitorEnvPath = join(configDir, 'monitor.env')
if (existsSync(monitorEnvPath)) {
  for (const rawLine of readFileSync(monitorEnvPath, 'utf8').split('\n')) {
    const line = rawLine.trim().replace(/^export\s+/, '')
    if (!line || line.startsWith('#')) continue
    const eq = line.indexOf('=')
    if (eq <= 0) continue
    const key = line.slice(0, eq).trim()
    let val = line.slice(eq + 1).trim()
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1)
    }
    env[key] = val
  }
}

const tokenPath = join(configDir, 'github-token')
if (existsSync(tokenPath) && statSync(tokenPath).size > 0) {
  env.PIXEL_GITHUB_TOKEN = tokenPath
}

module.exports = {
  apps: [
    {
      name: 'pixel-git-monitor',
      cwd: __dirname,
      script: 'src/server/index.ts',
      interpreter: '/opt/homebrew/bin/node',
      node_args: '--import tsx',
      exec_mode: 'fork',
      instances: 1,
      autorestart: true,
      max_restarts: 10,
      min_uptime: '5s',
      restart_delay: 2000,
      env,
    },
  ],
}
