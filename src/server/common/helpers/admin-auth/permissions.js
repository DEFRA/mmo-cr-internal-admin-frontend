import { config } from '#/config/config.js'
import { ADMIN_ROLES, roleForKey } from './admin-user.js'
import { VESSEL_ROLES } from '../users/constants.js'

const SKIPPER_ROLE = 'Skipper (Master)'

const PERMISSION_NAMES = [
  'viewUsers',
  'viewUserDetails',
  'viewVessels',
  'viewTrips',
  'showFishingTrips',
  'tripBreakdown',
  'createUsers',
  'amendUsers',
  'deactivateUsers',
  'linkVessels',
  'skipperOnly',
  'createCatchRecords',
  'accessCatchRecording',
  'amendCatch',
  'exportData',
  'auditLog',
  'managePermissions',
  'bannerMessage',
  'addNotes',
  'viewContactDetails',
  'manageUsers',
  'linkAllVesselRoles'
]

const ROLE_PERMISSIONS = {
  'service-manager': [
    ...PERMISSION_NAMES.filter(
      (permission) =>
        permission !== 'manageUsers' &&
        permission !== 'skipperOnly' &&
        permission !== 'linkAllVesselRoles'
    ),
    'linkAllVesselRoles'
  ],
  'fishing-vessel-licensing': [
    'viewUsers',
    'viewUserDetails',
    'viewVessels',
    'viewTrips',
    'createUsers',
    'amendUsers',
    'deactivateUsers',
    'linkVessels',
    'linkAllVesselRoles',
    'viewContactDetails',
    'addNotes'
  ],
  helpline: [
    'viewUsers',
    'viewUserDetails',
    'viewVessels',
    'viewTrips',
    'showFishingTrips',
    'tripBreakdown',
    'createCatchRecords',
    'accessCatchRecording',
    'amendCatch',
    'viewContactDetails',
    'addNotes'
  ],
  compliance: [
    'viewUsers',
    'viewUserDetails',
    'viewVessels',
    'viewTrips',
    'showFishingTrips',
    'tripBreakdown',
    'exportData',
    'viewContactDetails'
  ],
  'other-operations': [
    'viewUsers',
    'viewUserDetails',
    'viewVessels',
    'viewTrips',
    'showFishingTrips',
    'tripBreakdown',
    'exportData'
  ],
  fdst: [
    'viewUsers',
    'viewUserDetails',
    'viewVessels',
    'viewTrips',
    'showFishingTrips',
    'tripBreakdown',
    'createUsers',
    'linkVessels',
    'skipperOnly',
    'viewContactDetails',
    'addNotes'
  ],
  'full-ops': [
    'viewUsers',
    'viewUserDetails',
    'viewVessels',
    'viewTrips',
    'showFishingTrips',
    'createUsers',
    'amendUsers',
    'deactivateUsers',
    'linkVessels',
    'linkAllVesselRoles',
    'exportData',
    'viewContactDetails',
    'addNotes'
  ],
  'compliance-with-licensing': [
    'viewUsers',
    'viewUserDetails',
    'viewVessels',
    'viewTrips',
    'showFishingTrips',
    'createUsers',
    'amendUsers',
    'deactivateUsers',
    'linkVessels',
    'linkAllVesselRoles',
    'exportData',
    'viewContactDetails',
    'addNotes'
  ]
}

export function permissionsFor(user) {
  const roleKeys = Array.isArray(user?.roleKeys)
    ? user.roleKeys
    : [
        user?.roleKey ??
          ADMIN_ROLES.find((item) => item.name === user?.role)?.key
      ]
  const roles = roleKeys.map(roleForKey)
  const hasRole =
    roles.length > 0 &&
    roles.every((role) => role && ROLE_PERMISSIONS[role.key])
  const granted = new Set(
    hasRole ? roles.flatMap((role) => ROLE_PERMISSIONS[role.key]) : []
  )

  if (
    roles.some((role) => role?.key === 'full-ops') &&
    config.get('authentication.enableFullOpsCatchMutations')
  ) {
    granted.add('createCatchRecords')
    granted.add('accessCatchRecording')
    granted.add('amendCatch')
  }

  // The matrix marks these FDST user operations "Limited" but does not define
  // the permitted fields/actions. Keep them unavailable until that scope is set.
  const permissions = Object.fromEntries(
    PERMISSION_NAMES.map((name) => [name, granted.has(name)])
  )

  return {
    ...permissions,
    hasRole,
    viewContactDetails: granted.has('viewContactDetails'),
    skipperOnly:
      granted.has('skipperOnly') && !granted.has('linkAllVesselRoles'),
    manageUsers:
      granted.has('createUsers') ||
      granted.has('amendUsers') ||
      granted.has('deactivateUsers')
  }
}

const PROTECTED_PATHS = [
  [/^\/users\/create(?:\/|$)/, 'createUsers'],
  [/^\/users\/\d+\/amend$/, 'amendUsers'],
  [/^\/users\/\d+\/(deactivate|reactivate)$/, 'deactivateUsers'],
  [/^\/users\/\d+\/vessels\//, 'linkVessels'],
  [/^\/vessels\/[^/]+\/users\//, 'linkVessels'],
  [/^\/users\/\d+\/access-catch-recording$/, 'createCatchRecords'],
  [/^\/(users|vessels|fishing-trips)\/[^/]+\/notes$/, 'addNotes'],
  [/^\/fishing-trips\/[^/]+\/amend$/, 'amendCatch'],
  [/^\/(trip-breakdown|vessels|fishing-trips)\/export$/, 'exportData'],
  [/^\/fishing-trips\/[^/]+\/pdf$/, 'exportData'],
  [/^\/trip-breakdown(?:\/|$)/, 'tripBreakdown'],
  [/^\/audit-log(?:\/|$)/, 'auditLog'],
  [/^\/banner-message(?:\/|$)/, 'bannerMessage'],
  [/^\/users(?:\/|$)/, 'viewUsers'],
  [/^\/vessels(?:\/|$)/, 'viewVessels'],
  [/^\/(fishing-trips|trip-layouts)(?:\/|$)/, 'viewTrips']
]

export function requiredPermission(path) {
  return PROTECTED_PATHS.find(([pattern]) => pattern.test(path))?.[1] ?? null
}

export function linkRolesFor(user) {
  return permissionsFor(user).skipperOnly
    ? VESSEL_ROLES.filter((role) => role === SKIPPER_ROLE)
    : VESSEL_ROLES
}
