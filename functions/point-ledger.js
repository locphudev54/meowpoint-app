import { MeowBackend } from 'meowapps/functions'

export class PointLedger {
  static applyEntry(shopId, customerId, entryId, entryData) {
    const memberDoc = PointLedger.#locateMember(shopId, customerId)
    const entryDoc = memberDoc.collection('entries').doc(entryId)
    return MeowBackend.appDatabase.runTransaction(async ledgerTransaction => {
      const [memberSnapshot, entrySnapshot] = await Promise.all([ledgerTransaction.get(memberDoc), ledgerTransaction.get(entryDoc)])
      const currentBalance = memberSnapshot.data()?.pointBalance ?? 0
      if (entrySnapshot.exists) return { pointBalance: currentBalance, newFlag: false }
      const pointBalance = currentBalance + entryData.pointDelta
      if (pointBalance < 0) return null
      const saveTime = Date.now()
      ledgerTransaction.set(memberDoc, { pointBalance, saveTime })
      ledgerTransaction.set(entryDoc, { ...entryData, balanceAfter: pointBalance, saveTime })
      return { pointBalance, newFlag: true }
    })
  }

  static #locateMember(shopId, customerId) {
    return MeowBackend.appDatabase.doc(`shops/${shopId}/integrations/points/members/${customerId}`)
  }
}
