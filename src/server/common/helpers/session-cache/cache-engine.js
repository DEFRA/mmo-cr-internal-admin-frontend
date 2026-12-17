import { Engine as CatboxRedis } from '@hapi/catbox-redis'
import { Engine as CatboxMemory } from '@hapi/catbox-memory'

import { logError, logInfo } from '../logging/trace-log.js'
import { buildRedisClient } from '../redis-client.js'
import { config } from '#/config/config.js'

const LOG_JOURNEY = 'SERVICE-LIFECYCLE'
const LOG_ENTITY = 'SESSION-CACHE'
const FN = 'getCacheEngine'

export function getCacheEngine(engine) {
  if (engine === 'redis') {
    logInfo({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: FN,
      message: 'ENGINE-SELECTED',
      data: { engine }
    })
    const redisClient = buildRedisClient(config.get('redis'))
    return new CatboxRedis({ client: redisClient })
  }

  if (config.get('isProduction')) {
    logError({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: FN,
      message: 'MEMORY-CACHE-IN-PRODUCTION',
      error: new Error('Memory cache is for local development only')
    })
  }

  logInfo({
    journey: LOG_JOURNEY,
    entity: LOG_ENTITY,
    fn: FN,
    message: 'ENGINE-SELECTED',
    data: { engine: 'memory' }
  })
  return new CatboxMemory()
}
