import Boom from '@hapi/boom'

import { getStore } from '#/server/common/helpers/admin-store/admin-store.js'
import { getAdminUser } from '#/server/common/helpers/admin-auth/admin-user.js'
import {
  isBackendEnabled,
  isGuid
} from '#/server/common/helpers/backend/services.js'
import { findVesselById } from './vessels-service.js'
import { getVesselApi } from './vessels-api.js'

/**
 * Loads the vessel for a /vessels/{vesselId} route.
 *
 * With the Reference Data Service configured, vessel details come from the
 * service. Users, notes and history have no API yet, so they stay in the
 * session store keyed by the vessel GUID; pass `persist: true` before changing
 * them so the vessel is kept in the store (with its latest details).
 * Mock vessel ids (not GUIDs) still resolve from the store, so links from the
 * mock users pages keep working.
 */
export async function loadVessel(request, { persist = false } = {}) {
  const store = getStore(request)
  const actor = getAdminUser(request)
  const { vesselId } = request.params
  const stored = findVesselById(store, vesselId)

  if (!isBackendEnabled('referenceData') || !isGuid(vesselId)) {
    if (!stored) {
      throw Boom.notFound()
    }
    return { store, vessel: stored, actor }
  }

  const details = await getVesselApi(request, vesselId)
  if (!details) {
    throw Boom.notFound()
  }

  if (stored) {
    Object.assign(stored, details)
    return { store, vessel: stored, actor }
  }

  const vessel = { ...details, trips: [], history: [], notes: [] }
  if (persist) {
    store.vessels.push(vessel)
  }
  return { store, vessel, actor }
}

export const vesselPath = (vesselId, hash = '') => `/vessels/${vesselId}${hash}`
