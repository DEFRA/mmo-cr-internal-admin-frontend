import { logError, logInfo } from '#/server/common/helpers/logging/trace-log.js'
import { createServer } from '../../server.js'
import { config } from '#/config/config.js'

const LOG_JOURNEY = 'SERVICE-LIFECYCLE'
const LOG_ENTITY = 'SERVER'

async function startServer() {
  let server
  try {
    server = await createServer()
    await server.start()

    logInfo({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: 'startServer',
      message: 'STARTED',
      data: { port: config.get('port') },
      logger: server.logger
    })

    return server
  } catch (error) {
    logError({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: 'startServer',
      message: 'FAILURE',
      error,
      logger: server?.logger
    })
    throw error
  }
}

export { startServer }
