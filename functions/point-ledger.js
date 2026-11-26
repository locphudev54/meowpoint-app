import { MeowBackend } from "meowapps/functions";
import { PointOutbox } from "./point-outbox.js";

export class PointLedger {
  static #defaultSettings = { earnRate: 1, expireDays: 365 };
  static #maxEarnRate = 100;
  static #maxExpireDays = 730;
  static #monthLength = 7;
  static freeLimit = 2;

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

  // entryOptions.quotaLimit is null when the store has a plan (no limit), or the free orders allowed per month.
  static applyEntry(shopId, customerId, entryId, entryData, entryOptions = {}) {
    const { quotaLimit = null } = entryOptions;
    const memberDoc = PointLedger.#locateMember(shopId, customerId);
    const entryDoc = memberDoc.collection("entries").doc(entryId);
    const quotaDoc = PointLedger.#locateQuota(shopId);
    const usageMonth = PointLedger.#readMonth();
    return MeowBackend.appDatabase.runTransaction(async (ledgerTransaction) => {
      const [memberSnapshot, entrySnapshot, quotaSnapshot] = await Promise.all([
        ledgerTransaction.get(memberDoc),
        ledgerTransaction.get(entryDoc),
        ledgerTransaction.get(quotaDoc),
      ]);
      const currentBalance = memberSnapshot.data()?.pointBalance ?? 0;
      if (entrySnapshot.exists)
        return { pointBalance: currentBalance, newFlag: false };
      const earnCount = PointLedger.#readEarnCount(
        quotaSnapshot.data(),
        usageMonth,
      );
      if (quotaLimit !== null && earnCount >= quotaLimit) {
        return {
          pointBalance: currentBalance,
          newFlag: false,
          limitFlag: true,
        };
      }
      const pointBalance = currentBalance + entryData.pointDelta;
      if (pointBalance < 0) return null;
      const saveTime = Date.now();
      ledgerTransaction.set(memberDoc, { pointBalance, saveTime });
      ledgerTransaction.set(entryDoc, {
        ...entryData,
        balanceAfter: pointBalance,
        saveTime,
      });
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
      return { pointBalance, newFlag: true };
    });
  }

  // The orders that earned points this calendar month (UTC). A new month starts again at 0.
  static async loadEarnCount(shopId) {
    const quotaSnapshot = await PointLedger.#locateQuota(shopId).get();
    return PointLedger.#readEarnCount(
      quotaSnapshot.data(),
      PointLedger.#readMonth(),
    );
  }

  static #locateMember(shopId, customerId) {
    return MeowBackend.appDatabase.doc(
      `shops/${shopId}/integrations/points/members/${customerId}`,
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
