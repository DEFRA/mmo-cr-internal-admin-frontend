import {
  ADMIN_ROLES,
  getAdminUser
} from '#/server/common/helpers/admin-auth/admin-user.js'
import { permissionsFor } from '#/server/common/helpers/admin-auth/permissions.js'
import { resetStore } from '#/server/common/helpers/admin-store/admin-store.js'
import { config } from '#/config/config.js'
import { logInfo } from '#/server/common/helpers/logging/trace-log.js'

const LOG_JOURNEY = 'SESSION-DATA'
const LOG_ENTITY = 'MOCK-DATA'

const sections = [
  {
    text: 'Users',
    href: '/users',
    permission: 'viewUsers',
    description: 'Search, view and create user accounts.'
  },
  {
    text: 'Vessels',
    href: '/vessels',
    permission: 'viewVessels',
    description: 'Search vessels and manage their linked users.'
  },
  {
    text: 'Fishing trips',
    href: '/fishing-trips',
    permission: 'showFishingTrips',
    description: 'Search and view submitted fishing trips.',
    isParagraph: true
  },
  {
    text: 'Trip breakdown',
    href: '/trip-breakdown',
    permission: 'tripBreakdown',
    description: 'Review catch entries across trips by species.',
    isParagraph: true
  },
  { isTripLayouts: true },
  {
    text: 'Audit log',
    href: '/audit-log',
    description: 'Review recorded user, vessel and trip activity.'
  },
  {
    text: 'Banner message',
    href: '/banner-message',
    description: 'View and update the service banner message.'
  }
]

/**
 * Portal home (back-office index).
 */
export const homeController = {
  handler(request, h) {
    const permissions = permissionsFor(getAdminUser(request))
    const mockMode = config.get('authentication.mode') === 'mock'
    return h.view('home/index', {
      pageTitle: 'Web Administration Portal',
      sections: sections.filter((section) =>
        section.isTripLayouts
          ? permissions.viewTrips
          : !section.permission || permissions[section.permission]
      ),
      roles: mockMode ? ADMIN_ROLES : [],
      rolePreviewEnabled: mockMode,
      mockMode
    })
  }
}

/**
 * Resets the session's mock data to the seed data (prototype "Clear data").
 */
export const clearDataController = {
  handler(request, h) {
    resetStore(request)
    logInfo({
      journey: LOG_JOURNEY,
      entity: LOG_ENTITY,
      fn: 'clearDataController',
      message: 'RESET',
      logger: request.logger
    })
    return h.redirect('/')
  }
}
