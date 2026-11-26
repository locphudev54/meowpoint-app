import { MeowBackend } from 'meowapps/functions'
import { PointLedger } from './point-ledger.js'

// Nightly job. Every earn entry with an expiry has a queue doc in system/points/queue (one flat collection,
// so no collection group query is needed). The job is safe to run twice or to crash halfway:
// the expire entry has a fixed id, so applying it again changes nothing, and the queue doc is deleted last.
export class PointJobs {
  static scheduleText = '0 2 * * *'
  static timeZone = 'Asia/Ho_Chi_Minh'
  static #batchSize = 200
  static #maxBatches = 20

  static async expirePoints() {
    const queueCollection = MeowBackend.appDatabase.collection(PointLedger.queuePath)
    const dueTime = Date.now()
    let lastSnapshot = null
    let expireCount = 0
    let failCount = 0
    for (let batchIndex = 0; batchIndex < PointJobs.#maxBatches; batchIndex++) {
      let dueQuery = queueCollection.where('expireTime', '<=', dueTime).orderBy('expireTime').limit(PointJobs.#batchSize)
      // A doc that failed stays in the queue, so each batch starts after the last doc of the previous one.
      if (lastSnapshot) dueQuery = dueQuery.startAfter(lastSnapshot)
      const dueSnapshot = await dueQuery.get()
      if (dueSnapshot.empty) break
      // One failing doc must not stop the others, so each doc is handled on its own.
      const expireResults = await Promise.allSettled(dueSnapshot.docs.map(queueSnapshot => PointJobs.#expireEntry(queueSnapshot)))
      for (const expireResult of expireResults) {
        if (expireResult.status === 'fulfilled') expireCount++
        else {
          failCount++
          console.error(expireResult.reason)
        }
      }
      if (dueSnapshot.size < PointJobs.#batchSize) break
      lastSnapshot = dueSnapshot.docs.at(-1)
    }
    console.log(`expirePoints: ${expireCount} expired, ${failCount} failed`)
    return { expireCount, failCount }
  }

  static async #expireEntry(queueSnapshot) {
    const { shopId, customerId, entryId, pointDelta } = queueSnapshot.data()
    try {
      // If the expire entry already exists (a previous run died before the delete), applyEntry changes nothing.
      await PointLedger.applyEntry(
        shopId,
        customerId,
        `expire-${entryId}`,
        { entryKind: 'expire', pointDelta: -pointDelta, sourceEntry: entryId },
        { clampFlag: true },
      )
      await queueSnapshot.ref.delete()
    } catch (expireError) {
      throw new Error(`could not expire ${queueSnapshot.id}: ${expireError.message}`, { cause: expireError })
    }
  }
}
