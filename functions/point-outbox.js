import { MeowBackend } from 'meowapps/functions'

// Transactional outbox: applyEntry writes a pending doc in the same transaction as the quota,
// and relay() sends it to Slack later. A failed send stays pending and is retried on the next run.
export class PointOutbox {
  static #pendingStatus = 'pending'
  static #sentStatus = 'sent'
  static #batchSize = 20

  // The id is fixed per store and month, so a replayed order can never queue a second message.
  static locateMessage(shopId, usageMonth) {
    return MeowBackend.appDatabase.doc(`system/points/outbox/${shopId}_${usageMonth}`)
  }

  static buildMessage(shopId, usageMonth, quotaLimit) {
    return { status: PointOutbox.#pendingStatus, shopId, usageMonth, quotaLimit, saveTime: Date.now() }
  }

  static async relay() {
    const slackUrl = process.env.SLACK_WEBHOOK_URL
    if (!slackUrl) throw new Error('SLACK_WEBHOOK_URL is not set')
    const pendingSnapshot = await MeowBackend.appDatabase
      .collection('system/points/outbox')
      .where('status', '==', PointOutbox.#pendingStatus)
      .limit(PointOutbox.#batchSize)
      .get()
    // One failed send must not block the others, so each message is sent on its own.
    const sendResults = await Promise.allSettled(pendingSnapshot.docs.map(messageSnapshot => PointOutbox.#sendMessage(slackUrl, messageSnapshot)))
    for (const sendResult of sendResults) {
      if (sendResult.status === 'rejected') console.error(sendResult.reason)
    }
  }

  // At-least-once: if the process dies after Slack answers but before the update, the message is sent again.
  static async #sendMessage(slackUrl, messageSnapshot) {
    const { shopId, usageMonth, quotaLimit } = messageSnapshot.data()
    const slackResponse = await fetch(slackUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: `${shopId} has used all ${quotaLimit} free orders of ${usageMonth}. A good time to suggest a plan.` }),
    })
    if (!slackResponse.ok) throw new Error(`Slack answered HTTP ${slackResponse.status} for ${messageSnapshot.id}`)
    await messageSnapshot.ref.update({ status: PointOutbox.#sentStatus, sentTime: Date.now() })
  }
}
