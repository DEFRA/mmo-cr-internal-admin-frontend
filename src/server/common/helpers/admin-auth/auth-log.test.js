import { beforeEach, describe, expect, test, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))

vi.mock('#/server/common/helpers/logging/logger.js', () => ({
  createLogger: () => mocks.logger
}))

const { authLog, providerErrorDetails } = await import('./auth-log.js')

describe('authLog', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  test('writes an info outcome in the structured format', () => {
    authLog('info', 'SIGN-IN', 'authStart', 'REDIRECT', { durationMs: 3 })

    expect(mocks.logger.info).toHaveBeenCalledWith(
      '[AUTH][SIGN-IN][authStart][REDIRECT][{"durationMs":3}]'
    )
  })

  test('omits empty details and null values', () => {
    authLog('warn', 'ACCESS', 'onPreHandler', 'DENIED', { reason: null })

    expect(mocks.logger.warn).toHaveBeenCalledWith(
      '[AUTH][ACCESS][onPreHandler][DENIED]'
    )
  })

  test('writes failures as a plain message without an error object', () => {
    authLog('error', 'SIGN-IN', 'authCallback', 'FAILURE', { reason: 'x' })

    expect(mocks.logger.error).toHaveBeenCalledWith(
      '[AUTH][SIGN-IN][authCallback][FAILURE][{"reason":"x"}]'
    )
  })

  test('falls back to info for an unknown level', () => {
    authLog('notice', 'SIGN-IN', 'authStart', 'REDIRECT')

    expect(mocks.logger.info).toHaveBeenCalledWith(
      '[AUTH][SIGN-IN][authStart][REDIRECT]'
    )
  })

  test('uses the request logger when one is supplied', () => {
    const logger = { error: vi.fn() }

    authLog('error', 'SIGN-OUT', 'signOut', 'FAILURE', {}, logger)

    expect(logger.error).toHaveBeenCalledWith(
      '[AUTH][SIGN-OUT][signOut][FAILURE]'
    )
    expect(mocks.logger.error).not.toHaveBeenCalled()
  })

  test('never throws when the logger fails', () => {
    mocks.logger.error.mockImplementation(() => {
      throw new Error('log failure')
    })

    expect(() =>
      authLog('error', 'SIGN-OUT', 'signOut', 'FAILURE')
    ).not.toThrow()
  })
})

describe('providerErrorDetails', () => {
  test('keeps only safe identifiers', () => {
    expect(
      providerErrorDetails({
        name: 'Error',
        code: 'ERR_X',
        message: 'secret https://example.test?code=1'
      })
    ).toMatchObject({ errorType: 'Error', errorCode: 'ERR_X' })
  })
})
