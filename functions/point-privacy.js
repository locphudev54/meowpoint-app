import { MeowBackend } from 'meowapps/functions'
import { PointLedger } from './point-ledger.js'

export class PointPrivacy {
  static #idPattern = /^\d{1,20}$/
  static #exportsPath = 'system/points/exports'

  static async handleCompliance(httpRequest, httpResponse, { shopId }) {
    const topicName = httpRequest.get('x-shopify-topic')
    const requestBody = httpRequest.body ?? {}
    const customerId = String(requestBody.customer?.id ?? '')
    const customerFlag = PointPrivacy.#idPattern.test(customerId)
    if (topicName === 'shop/redact') await PointPrivacy.#redactShop(shopId)
    else if (topicName === 'customers/redact' && customerFlag) await PointPrivacy.#redactCustomer(shopId, customerId)
    else if (topicName === 'customers/data_request' && customerFlag) {
      await PointPrivacy.#exportCustomer(shopId, customerId, String(requestBody.data_request?.id ?? ''))
    }
    httpResponse.status(200).json({ topicName })
  }

  static async #redactCustomer(shopId, customerId) {
    await PointPrivacy.#deleteLots(MeowBackend.appDatabase.collection(PointLedger.queuePath).where('shopId', '==', shopId).where('customerId', '==', customerId))
    await MeowBackend.appDatabase.recursiveDelete(PointLedger.locateMember(shopId, customerId))
  }

  static async #redactShop(shopId) {
    await PointPrivacy.#deleteLots(MeowBackend.appDatabase.collection(PointLedger.queuePath).where('shopId', '==', shopId))
    await Promise.all([
      MeowBackend.appDatabase.recursiveDelete(MeowBackend.appDatabase.doc(`shops/${shopId}/integrations/points`)),
      MeowBackend.appDatabase.recursiveDelete(MeowBackend.appDatabase.doc(`private/${shopId}/integrations/points`)),
    ])
  }

  static async #exportCustomer(shopId, customerId, requestId) {
    const memberDoc = PointLedger.locateMember(shopId, customerId)
    const [memberSnapshot, entriesSnapshot] = await Promise.all([memberDoc.get(), memberDoc.collection('entries').get()])
    await MeowBackend.appDatabase.doc(`${PointPrivacy.#exportsPath}/${shopId}_${requestId}`).set({
      shopId,
      customerId,
      requestId,
      pointBalance: memberSnapshot.data()?.pointBalance ?? 0,
      entries: entriesSnapshot.docs.map(entrySnapshot => ({ entryId: entrySnapshot.id, ...entrySnapshot.data() })),
      saveTime: Date.now(),
    })
  }

  static async #deleteLots(lotQuery) {
    const lotSnapshot = await lotQuery.get()
    await Promise.all(lotSnapshot.docs.map(lotDoc => lotDoc.ref.delete()))
  }
}
