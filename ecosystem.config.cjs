// pm2 on the VM. Both processes run on Node 22 from nvm and share var/parallaxpay.db.
//   pm2 startOrReload ecosystem.config.cjs
const HOME = process.env.HOME || '/home/ubuntu'
const NODE = `${HOME}/.nvm/versions/node/v22.23.2/bin`
const env = { NODE_ENV: 'production', PATH: `${NODE}:/usr/local/bin:/usr/bin:/bin` }
const cwd = `${HOME}/parallaxpay-solana`

module.exports = {
  apps: [
    {
      name: 'pp-solana-web',
      cwd,
      script: 'node_modules/next/dist/bin/next',
      args: 'start -p 3600 -H 127.0.0.1',
      interpreter: `${NODE}/node`,
      env,
      max_memory_restart: '900M',
    },
    {
      // Marks open practice positions (stops, take profits, liquidations, funding) and runs the agents.
      name: 'pp-solana-engine',
      cwd,
      script: 'node_modules/tsx/dist/cli.mjs',
      args: 'engine/main.ts',
      interpreter: `${NODE}/node`,
      env,
      max_memory_restart: '500M',
      restart_delay: 5000,
      kill_timeout: 10000,
    },
  ],
}
