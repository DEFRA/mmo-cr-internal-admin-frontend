import process from 'node:process'

import { startServer } from '#/server/common/helpers/start-server.js'
import { logError } from '#/server/common/helpers/logging/trace-log.js'

process.on('unhandledRejection', (error) => {
  logError({
    journey: 'SERVICE-LIFECYCLE',
    entity: 'PROCESS',
    fn: 'unhandledRejection',
    message: 'FAILURE',
    error
  })
  process.exitCode = 1
})

await startServer()
