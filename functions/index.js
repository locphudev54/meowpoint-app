import { MeowBackend } from 'meowapps/functions'
import { AppRoutes } from './app-routes.js'
import { PointOutbox } from './point-outbox.js'
import { PointRoutes } from './point-routes.js'

export const { handleApi, proxyEmulator } = MeowBackend.createFunctions({
  '/api/hello': AppRoutes.sayHello,
  '/api/points/adjust': PointRoutes.adjustPoints,
  '/api/points/quota': PointRoutes.readQuota,
  '/api/webhooks/orders/paid': PointRoutes.earnPoints,
})

export const relayOutbox = MeowBackend.createSchedule('every 1 minutes', () => PointOutbox.relay(), {
  secretNames: ['SLACK_WEBHOOK_URL'],
})
