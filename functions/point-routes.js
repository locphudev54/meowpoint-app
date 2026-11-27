import { randomUUID } from "node:crypto";
import { MeowBackend } from "meowapps/functions";
import { PointLedger } from "./point-ledger.js";

export class PointRoutes {
  static #idPattern = /^\d{1,20}$/;
  static #maxDelta = 100_000;
  static #maxReason = 200;
  static #refundQuery =
    "query ($refundGid: ID!) { refund(id: $refundGid) { totalRefundedSet { shopMoney { amount } } order { legacyResourceId name totalPriceSet { shopMoney { amount } } customer { legacyResourceId } } } }";
  static #centRate = 100;
  static #customerQuery =
    "query ($customerGid: ID!) { customer(id: $customerGid) { id } }";

  static async adjustPoints(httpRequest, httpResponse, { shopId }) {
    if (httpRequest.method !== "POST")
      return httpResponse
        .status(405)
        .json({ errorMessage: "method not allowed" });
    const requestBody = httpRequest.body ?? {};
    const errorMessage = PointRoutes.#checkBody(requestBody);
    if (errorMessage) return httpResponse.status(400).json({ errorMessage });
    const { customerId, pointDelta } = requestBody;
    if (!(await PointRoutes.#findCustomer(shopId, customerId))) {
      return httpResponse
        .status(404)
        .json({ errorMessage: "customer not found" });
    }
    const ledgerResult = await PointLedger.applyEntry(
      shopId,
      customerId,
      randomUUID(),
      {
        entryKind: "adjust",
        pointDelta,
        adjustReason: requestBody.adjustReason.trim(),
      },
    );
    if (!ledgerResult)
      return httpResponse
        .status(409)
        .json({ errorMessage: "the balance cannot go below 0" });
    httpResponse.status(200).json({ pointBalance: ledgerResult.pointBalance });
  }

  static async earnPoints(httpRequest, httpResponse, { shopId }) {
    const {
      id: orderId,
      name: orderName,
      total_price: totalPrice,
      customer,
    } = httpRequest.body ?? {};
    const customerId = String(customer?.id ?? "");
    if (
      !PointRoutes.#idPattern.test(String(orderId ?? "")) ||
      !PointRoutes.#idPattern.test(customerId)
    ) {
      return httpResponse
        .status(200)
        .json({ skipReason: "no order id or customer" });
    }
    const [{ earnRate, expireDays }, planName] = await Promise.all([
      PointLedger.loadSettings(shopId),
      MeowBackend.getPlan(shopId),
    ]);
    const pointDelta = Math.floor(Number(totalPrice) * earnRate);
    if (!Number.isSafeInteger(pointDelta) || pointDelta <= 0)
      return httpResponse.status(200).json({ skipReason: "no points earned" });
    const ledgerResult = await PointLedger.applyEntry(
      shopId,
      customerId,
      `paid-${orderId}`,
      {
        entryKind: "earn",
        pointDelta,
        orderName: typeof orderName === "string" ? orderName : null,
      },
      { quotaLimit: planName ? null : PointLedger.freeLimit, expireDays },
    );
    if (ledgerResult.limitFlag)
      return httpResponse
        .status(200)
        .json({ skipReason: "free order limit reached this month" });
    httpResponse.status(200).json({ pointDelta });
  }

  static async readBalance(httpRequest, httpResponse, { shopId, customerId }) {
    if (httpRequest.method !== "GET")
      return httpResponse
        .status(405)
        .json({ errorMessage: "method not allowed" });
    if (!customerId)
      return httpResponse
        .status(401)
        .json({ errorMessage: "sign in to see your points" });
    const pointBalance = await PointLedger.loadBalance(shopId, customerId);
    httpResponse.status(200).json({ pointBalance });
  }

  static async removePoints(httpRequest, httpResponse, { shopId }) {
    const { admin_graphql_api_id: refundGid } = httpRequest.body ?? {};
    const refundId = String(refundGid ?? "").split("/").at(-1);
    if (!PointRoutes.#idPattern.test(refundId)) {
      return httpResponse.status(200).json({ skipReason: "no refund id" });
    }
    const refundAnswer = await MeowBackend.queryAdmin(
      shopId,
      PointRoutes.#refundQuery,
      { refundGid },
    );
    if (refundAnswer.errors)
      throw new Error(JSON.stringify(refundAnswer.errors));
    const { totalRefundedSet, order } = refundAnswer.data.refund ?? {};
    const customerId = order?.customer?.legacyResourceId ?? "";
    if (!PointRoutes.#idPattern.test(customerId)) {
      return httpResponse
        .status(200)
        .json({ skipReason: "no refund or customer" });
    }
    const earnEntry = await PointLedger.loadEntry(
      shopId,
      customerId,
      `paid-${order.legacyResourceId}`,
    );
    if (!earnEntry)
      return httpResponse.status(200).json({ skipReason: "no earned points" });
    const refundCents = PointRoutes.#readCents(totalRefundedSet);
    const totalCents = PointRoutes.#readCents(order.totalPriceSet);
    const pointCount = Math.min(
      earnEntry.pointDelta,
      Math.floor((earnEntry.pointDelta * refundCents) / totalCents),
    );
    if (!Number.isSafeInteger(pointCount) || pointCount <= 0) {
      return httpResponse.status(200).json({ skipReason: "no points to remove" });
    }
    const ledgerResult = await PointLedger.applyEntry(
      shopId,
      customerId,
      `refund-${refundId}`,
      {
        entryKind: "refund",
        pointDelta: -pointCount,
        orderName: typeof order.name === "string" ? order.name : null,
        sourceEntry: `paid-${order.legacyResourceId}`,
      },
      { clampFlag: true, lotEntry: `paid-${order.legacyResourceId}` },
    );
    httpResponse.status(200).json({ pointBalance: ledgerResult.pointBalance });
  }

  static async readQuota(httpRequest, httpResponse, { shopId }) {
    if (httpRequest.method !== "GET")
      return httpResponse
        .status(405)
        .json({ errorMessage: "method not allowed" });
    const [planName, earnCount] = await Promise.all([
      MeowBackend.getPlan(shopId),
      PointLedger.loadEarnCount(shopId),
    ]);
    httpResponse
      .status(200)
      .json({ planName, earnCount, freeLimit: PointLedger.freeLimit });
  }

  static #checkBody({ customerId, pointDelta, adjustReason }) {
    if (
      typeof customerId !== "string" ||
      !PointRoutes.#idPattern.test(customerId)
    ) {
      return "customerId must be a string of 1 to 20 digits";
    }
    if (
      !Number.isInteger(pointDelta) ||
      pointDelta === 0 ||
      Math.abs(pointDelta) > PointRoutes.#maxDelta
    ) {
      return `pointDelta must be a whole number other than 0, up to ${PointRoutes.#maxDelta} either way`;
    }
    const reasonLength =
      typeof adjustReason === "string" ? adjustReason.trim().length : 0;
    if (reasonLength < 1 || reasonLength > PointRoutes.#maxReason) {
      return `adjustReason must be a string of 1 to ${PointRoutes.#maxReason} characters`;
    }
    return null;
  }

  static #readCents(moneySet) {
    return Math.round(Number(moneySet?.shopMoney?.amount) * PointRoutes.#centRate);
  }

  static async #findCustomer(shopId, customerId) {
    const customerAnswer = await MeowBackend.queryAdmin(
      shopId,
      PointRoutes.#customerQuery,
      {
        customerGid: `gid://shopify/Customer/${customerId}`,
      },
    );
    if (customerAnswer.errors)
      throw new Error(JSON.stringify(customerAnswer.errors));
    return Boolean(customerAnswer.data.customer);
  }
}
