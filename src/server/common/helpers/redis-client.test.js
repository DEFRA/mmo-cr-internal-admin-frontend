import { vi } from 'vitest'

import { Cluster, Redis } from 'ioredis'

import { config } from '#/config/config.js'
import { buildRedisClient } from './redis-client.js'

const mocks = vi.hoisted(() => ({
  handlers: {},
  logger: { info: vi.fn(), error: vi.fn() }
}))

vi.mock('#/server/common/helpers/logging/logger.js', () => ({
  createLogger: () => mocks.logger
}))

const mockClient = () => ({
  on: (event, handler) => {
    mocks.handlers[event] = handler
    return {}
  }
})

vi.mock('ioredis', () => ({
  ...vi.importActual('ioredis'),
  Cluster: vi.fn(function () {
    return mockClient()
  }),
  Redis: vi.fn(function () {
    return mockClient()
  })
}))

describe('#buildRedisClient', () => {
  describe('When Redis Single InstanceCache is requested', () => {
    beforeEach(() => {
      buildRedisClient(config.get('redis'))
    })

    test('Should instantiate a single Redis client', () => {
      expect(Redis).toHaveBeenCalledWith({
        db: 0,
        enableReadyCheck: false,
        host: '127.0.0.1',
        keyPrefix: 'mmo-cr-internal-admin-frontend:',
        port: 6379
      })
    })
  })

  describe('When a Redis Cluster is requested', () => {
    beforeEach(() => {
      buildRedisClient({
        ...config.get('redis'),
        useSingleInstanceCache: false,
        useTLS: true,
        username: 'user',
        password: 'pass'
      })
    })

    test('Should instantiate a Redis Cluster client', () => {
      expect(Cluster).toHaveBeenCalledWith(
        [{ host: '127.0.0.1', port: 6379 }],
        {
          dnsLookup: expect.any(Function),
          keyPrefix: 'mmo-cr-internal-admin-frontend:',
          redisOptions: {
            db: 0,
            enableReadyCheck: false,
            password: 'pass',
            tls: {},
            username: 'user'
          },
          slotsRefreshTimeout: 10000
        }
      )
    })
  })

  describe('When Redis connection events occur', () => {
    beforeEach(() => {
      buildRedisClient(config.get('redis'))
    })

    test('Should log a connection', () => {
      mocks.handlers.connect()

      expect(mocks.logger.info).toHaveBeenCalledWith(
        '[SERVICE-LIFECYCLE][REDIS][buildRedisClient][CONNECTED]'
      )
    })

    test('Should log a connection failure with the error', () => {
      mocks.handlers.error(new Error('ECONNREFUSED'))

      expect(mocks.logger.error).toHaveBeenCalledWith(
        { err: expect.any(Error) },
        '[SERVICE-LIFECYCLE][REDIS][buildRedisClient][CONNECTION-FAILURE][Error][ECONNREFUSED]'
      )
    })
  })
})
