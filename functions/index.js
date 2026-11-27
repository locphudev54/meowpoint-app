import { MeowBackend } from 'meowapps/functions'
import { AppRoutes } from './app-routes.js'
import { PointJobs } from './point-jobs.js'
import { PointOutbox } from './point-outbox.js'
import { PointPrivacy } from './point-privacy.js'
import { PointRoutes } from './point-routes.js'

export const { handleApi, proxyEmulator } = MeowBackend.createFunctions({
  '/api/hello': AppRoutes.sayHello,
  // TEMP: delete before opening the pull request.
  '/api/points/expire-now': async (httpRequest, httpResponse) => httpResponse.status(200).json(await PointJobs.expirePoints()),
  '/api/points/adjust': PointRoutes.adjustPoints,
  '/api/points/quota': PointRoutes.readQuota,
  '/api/proxy/balance': PointRoutes.readBalance,
  '/api/webhooks/orders/paid': PointRoutes.earnPoints,
  '/api/webhooks/refunds/create': PointRoutes.removePoints,
  '/api/webhooks/compliance': PointPrivacy.handleCompliance,
})

export const expirePoints = MeowBackend.createSchedule(PointJobs.scheduleText, PointJobs.expirePoints, {
  timeZone: PointJobs.timeZone,
})

export const relayOutbox = MeowBackend.createSchedule('every 1 minutes', () => PointOutbox.relay(), {
  secretNames: ['SLACK_WEBHOOK_URL'],
})
