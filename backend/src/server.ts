import 'dotenv/config'
import { buildApp } from './app.js'
import { createSmsProvider } from './auth/provider-factory.js'
import { loadConfig } from './config.js'

const config = loadConfig()
const smsProvider = createSmsProvider(config)
const auth = (
  config.otpPepper &&
  config.accessTokenSecret &&
  smsProvider
) ? {
  otpPepper: config.otpPepper,
  accessTokenSecret: config.accessTokenSecret,
  webSessionCookieOrigin: config.webSessionCookieOrigin,
  smsProvider
} : undefined

const app = buildApp({ config, auth })

try {
  await app.listen({ host: config.host, port: config.port })
} catch (error) {
  app.log.error(error, 'NavaNote API failed to start.')
  await app.close()
  process.exitCode = 1
}

let isClosing = false

async function shutdown(signal: string) {
  if (isClosing) return
  isClosing = true
  app.log.info({ signal }, 'Graceful shutdown started.')
  try {
    await app.close()
  } catch (error) {
    app.log.error(error, 'Graceful shutdown failed.')
    process.exitCode = 1
  }
}

process.once('SIGINT', () => void shutdown('SIGINT'))
process.once('SIGTERM', () => void shutdown('SIGTERM'))
