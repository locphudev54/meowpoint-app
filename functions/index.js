import { MeowBackend } from 'meowapps/functions'
import { AppRoutes } from './app-routes.js'
import { PointRoutes } from './point-routes.js'

export const { handleApi, proxyEmulator } = MeowBackend.createFunctions({
  '/api/hello': AppRoutes.sayHello,
  '/api/points/adjust': PointRoutes.adjustPoints,
  '/api/webhooks/orders/paid': PointRoutes.earnPoints,
})
