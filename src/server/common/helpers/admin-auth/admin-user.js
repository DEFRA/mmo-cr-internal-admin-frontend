import { config } from '#/config/config.js'

const SESSION_KEY = 'adminUser'
const SESSION_CREATED_KEY = 'adminUserCreatedAt'
const SESSION_EXPIRES_KEY = 'adminUserExpiresAt'

// entraRoles are the app role values defined on the MMO-CRS-ADMIN-APP-AUTH
// Entra app registration that grant each Admin role.
export const ADMIN_ROLES = [
  {
    key: 'service-manager',
    name: 'Service Manager',
    status: 'Available',
    entraRoles: ['MMO-CRS-Service-Management', 'MMO-CRS-Support-Admin']
  },
  {
    key: 'fishing-vessel-licensing',
    name: 'Fishing Vessel Licensing',
    status: 'Available',
    entraRoles: ['MMO-CRS-Vessel-Licence-Management', 'MMO-CRS-User-Management']
  },
  {
    key: 'helpline',
    name: 'Helpline Team',
    status: 'Available',
    entraRoles: ['MMO-CRS-Helpline-Team']
  },
  {
    key: 'compliance',
    name: 'Compliance / Investigations',
    status: 'Available',
    entraRoles: ['MMO-CRS-Compliance-Team']
  },
  {
    key: 'other-operations',
    name: 'Other Operations Team',
    status: 'Available',
    entraRoles: ['MMO-CRS-Operations-Team']
  },
  { key: 'fdst', name: 'FDST', status: 'Available' },
  { key: 'full-ops', name: 'Full Ops', status: 'New' },
  {
    key: 'compliance-with-licensing',
    name: 'Compliance with Licensing',
    status: 'New'
  }
]

// Mock identity is available only in local development and tests (ADR 0002).
export const MOCK_ADMIN_USER = Object.freeze({
  name: 'Sam Smith',
  email: 'preview@example.test',
  role: 'Service Manager',
  roleKey: 'service-manager',
  userId: 'mock-admin-user'
})

export function roleForKey(key) {
  return ADMIN_ROLES.find((role) => role.key === key) ?? null
}

const normalisedRoleName = (value) =>
  value.toLowerCase().replace(/[^a-z0-9]/g, '')

// App role values cannot contain spaces, so accept the key or display name
// regardless of case and separators (ServiceManager, Service.Manager, service-manager).
export function roleForClaim(value) {
  if (typeof value !== 'string') {
    return null
  }
  const wanted = normalisedRoleName(value)
  return (
    ADMIN_ROLES.find(
      (role) =>
        normalisedRoleName(role.key) === wanted ||
        normalisedRoleName(role.name) === wanted ||
        (role.entraRoles ?? []).some(
          (entraRole) => normalisedRoleName(entraRole) === wanted
        )
    ) ?? null
  )
}

export function getAdminUser(request) {
  try {
    return request?.yar?.get(SESSION_KEY) ?? null
  } catch {
    // The session is not loaded for requests that never reach a route (404s)
    return null
  }
}

function sessionRoleKeys(user) {
  if (Array.isArray(user?.roleKeys)) {
    return user.roleKeys
  }
  const key = user?.roleKey ?? roleForKey(user?.role)?.key
  return key ? [key] : []
}

function hasRecognisedRoles(user) {
  const roleKeys = sessionRoleKeys(user)
  return roleKeys.length > 0 && roleKeys.every((key) => roleForKey(key))
}

function isWithinSessionLifetime(createdAt, expiresAt, now) {
  if (typeof createdAt !== 'number' || typeof expiresAt !== 'number') {
    return false
  }
  return now < expiresAt && now - createdAt <= config.get('session.cache.ttl')
}

export function hasValidAdminSession(request, now = Date.now()) {
  try {
    const user = getAdminUser(request)
    return (
      Boolean(user) &&
      hasRecognisedRoles(user) &&
      isWithinSessionLifetime(
        request.yar.get(SESSION_CREATED_KEY),
        request.yar.get(SESSION_EXPIRES_KEY),
        now
      )
    )
  } catch {
    return false
  }
}

export function signIn(request, account = MOCK_ADMIN_USER) {
  const roleKeys = account.roleKeys ?? [account.roleKey]
  const roles = roleKeys.map(roleForKey)
  if (!roles.length || roles.some((role) => !role)) {
    throw new Error('Cannot create an admin session without a recognised role')
  }

  const now = Date.now()
  request.yar.reset()
  request.yar.set(SESSION_KEY, {
    userId: account.userId,
    name: account.name,
    email: account.email,
    role: roles.map((role) => role.name).join(', '),
    roleKey: roles.length === 1 ? roles[0].key : undefined,
    roleKeys: roles.map((role) => role.key)
  })
  request.yar.set(SESSION_CREATED_KEY, now)
  request.yar.set(SESSION_EXPIRES_KEY, now + config.get('session.cache.ttl'))
}

export function setAdminRole(request, roleName) {
  const role = ADMIN_ROLES.find((item) => item.name === roleName)
  const user = getAdminUser(request)
  if (user && role) {
    request.yar.set(SESSION_KEY, {
      ...user,
      role: role.name,
      roleKey: role.key,
      roleKeys: [role.key]
    })
  }
}
