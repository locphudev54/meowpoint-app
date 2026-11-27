import { MeowBackend } from "meowapps/functions";
import { PointOutbox } from "./point-outbox.js";

export class PointLedger {
  static #defaultSettings = { earnRate: 1, expireDays: 365 };
  static #maxEarnRate = 100;
  static #maxExpireDays = 730;
  static #monthLength = 7;
  static #dayLength = 24 * 60 * 60 * 1000;
  static freeLimit = 500;

  static async loadSettings(shopId) {
    const settingsSnapshot = await MeowBackend.appDatabase
      .doc(`shops/${shopId}/integrations/points`)
      .get();
    const { earnRate, expireDays } = settingsSnapshot.data() ?? {};
    const earnFlag =
      typeof earnRate === "number" &&
      earnRate > 0 &&
      earnRate <= PointLedger.#maxEarnRate;
    const expireFlag =
      Number.isInteger(expireDays) &&
      expireDays >= 0 &&
      expireDays <= PointLedger.#maxExpireDays;
    return {
      earnRate: earnFlag ? earnRate : PointLedger.#defaultSettings.earnRate,
      expireDays: expireFlag
        ? expireDays
        : PointLedger.#defaultSettings.expireDays,
    };
  }

  static queuePath = "system/points/queue";

  // The id is fixed per store and entry, so a replayed order can never queue a second expiry.
  static locateQueue(shopId, entryId) {
    return MeowBackend.appDatabase.doc(
      `${PointLedger.queuePath}/${shopId}_${entryId}`,
    );
  }

  static locateMember(shopId, customerId) {
    return MeowBackend.appDatabase.doc(
      `shops/${shopId}/integrations/points/members/${customerId}`,
    );
  }

  // entryOptions.quotaLimit is null when the store has a plan (no limit), or the free orders allowed per month.
  // entryOptions.expireDays > 0 queues the expiry of a new earn entry, in the same transaction.
  // entryOptions.clampFlag reduces a negative pointDelta so the balance stops at 0, and the entry stores the real change.
  // entryOptions.lotEntry lowers the expiry lot of that earn entry by the requested points, or deletes it at 0, in the same transaction.
  static applyEntry(shopId, customerId, entryId, entryData, entryOptions = {}) {
    const {
      quotaLimit = null,
      expireDays = 0,
      clampFlag = false,
      lotEntry = null,
    } = entryOptions;
    const memberDoc = PointLedger.locateMember(shopId, customerId);
    const entryDoc = memberDoc.collection("entries").doc(entryId);
    const quotaDoc = PointLedger.#locateQuota(shopId);
    const lotDoc = lotEntry ? PointLedger.locateQueue(shopId, lotEntry) : null;
    const usageMonth = PointLedger.#readMonth();
    return MeowBackend.appDatabase.runTransaction(async (ledgerTransaction) => {
      const [memberSnapshot, entrySnapshot, quotaSnapshot, lotSnapshot] =
        await Promise.all([
          ledgerTransaction.get(memberDoc),
          ledgerTransaction.get(entryDoc),
          ledgerTransaction.get(quotaDoc),
          lotDoc ? ledgerTransaction.get(lotDoc) : null,
        ]);
      const currentBalance = memberSnapshot.data()?.pointBalance ?? 0;
      if (entrySnapshot.exists) return { pointBalance: currentBalance };
      const earnCount = PointLedger.#readEarnCount(
        quotaSnapshot.data(),
        usageMonth,
      );
      if (quotaLimit !== null && earnCount >= quotaLimit) {
        return { pointBalance: currentBalance, limitFlag: true };
      }
      const clampedFlag = clampFlag && entryData.pointDelta < 0;
      const pointBalance = clampedFlag
        ? Math.max(0, currentBalance + entryData.pointDelta)
        : currentBalance + entryData.pointDelta;
      if (pointBalance < 0) return null;
      const pointDelta = pointBalance - currentBalance;
      const saveTime = Date.now();
      ledgerTransaction.set(memberDoc, { pointBalance, saveTime });
      ledgerTransaction.set(entryDoc, {
        ...entryData,
        pointDelta,
        balanceAfter: pointBalance,
        saveTime,
      });
      if (expireDays > 0 && entryData.entryKind === "earn") {
        ledgerTransaction.set(PointLedger.locateQueue(shopId, entryId), {
          shopId,
          customerId,
          entryId,
          pointDelta,
          expireTime: saveTime + expireDays * PointLedger.#dayLength,
        });
      }
      if (lotSnapshot?.exists) {
        const lotPoints = lotSnapshot.data().pointDelta + entryData.pointDelta;
        if (lotPoints > 0) ledgerTransaction.update(lotDoc, { pointDelta: lotPoints });
        else ledgerTransaction.delete(lotDoc);
      }
      if (quotaLimit !== null) {
        ledgerTransaction.set(quotaDoc, {
          usageMonth,
          earnCount: earnCount + 1,
          saveTime,
        });
        // The order that uses the last free slot queues one Slack message, in the same transaction.
        if (earnCount + 1 === quotaLimit) {
          ledgerTransaction.set(
            PointOutbox.locateMessage(shopId, usageMonth),
            PointOutbox.buildMessage(shopId, usageMonth, quotaLimit),
          );
        }
      }
      return { pointBalance };
    });
  }

  static async loadBalance(shopId, customerId) {
    const memberSnapshot = await PointLedger.locateMember(shopId, customerId).get();
    return memberSnapshot.data()?.pointBalance ?? 0;
  }

  static async loadEntry(shopId, customerId, entryId) {
    const entrySnapshot = await PointLedger.locateMember(shopId, customerId)
      .collection("entries")
      .doc(entryId)
      .get();
    return entrySnapshot.data() ?? null;
  }

  // The orders that earned points this calendar month (UTC). A new month starts again at 0.
  static async loadEarnCount(shopId) {
    const quotaSnapshot = await PointLedger.#locateQuota(shopId).get();
    return PointLedger.#readEarnCount(
      quotaSnapshot.data(),
      PointLedger.#readMonth(),
    );
  }

  static #locateQuota(shopId) {
    return MeowBackend.appDatabase.doc(`private/${shopId}/integrations/points`);
  }

  static #readMonth() {
    return new Date().toISOString().slice(0, PointLedger.#monthLength);
  }

  static #readEarnCount(quotaData, usageMonth) {
    return quotaData?.usageMonth === usageMonth
      ? (quotaData.earnCount ?? 0)
      : 0;
  }
}
