export class PointStore {
  static settingsPath = 'integrations/points'
  static membersPath = 'integrations/points/members'
  static defaultSettings = { earnRate: 1, expireDays: 365 }
  // Customers per page the merchant can pick. Shopify allows up to 250 per call; 1 is handy for testing.
  static pageSizes = [1, 5, 10, 25, 50]
  static defaultPageSize = 10
  static customerQuery = `query ($pageSize: Int!, $afterCursor: String) {
    customers(first: $pageSize, after: $afterCursor, sortKey: UPDATED_AT, reverse: true) {
      nodes { legacyResourceId displayName }
      pageInfo { hasNextPage endCursor }
    }
  }`
  static #maxEarnRate = 100
  static #maxExpireDays = 730
  static #decimalPattern = /^\d+(\.\d+)?$/
  static #wholePattern = /^\d+$/
  static #idPattern = /^\d{1,20}$/
  static #signedPattern = /^-?\d+$/
  static #maxDelta = 100_000
  static #maxReason = 200
  static #entryCount = 20
  static #refusalPattern = /HTTP (\d+): (.+)$/
  static #refusalCodes = ['400', '404', '409']
  static #nameQuery = `query ($customerGid: ID!) { customer(id: $customerGid) { displayName } }`

  static async loadSettings(meowApp) {
    const savedSettings = await meowApp.readDoc(PointStore.settingsPath)
    return { ...PointStore.defaultSettings, ...savedSettings }
  }

  // The plan comes from the server (it gates the feature). Only the plan page URL comes from the browser.
  static async loadPlan(meowApp) {
    const [quotaAnswer, { planUrl }] = await Promise.all([meowApp.callApi('/api/points/quota'), meowApp.readPlan()])
    return { ...quotaAnswer, planUrl }
  }

  // Takes the raw field values (strings or numbers). Returns an error text, or null when valid.
  static checkSettings(pointSettings) {
    const earnText = String(pointSettings.earnRate ?? '').trim()
    const expireText = String(pointSettings.expireDays ?? '').trim()
    if (!earnText) return 'Enter how many points a customer earns per 1 unit of currency.'
    if (!PointStore.#decimalPattern.test(earnText)) return 'Points per 1 unit of currency must be a number, like 1 or 0.5.'
    const earnRate = Number(earnText)
    if (earnRate <= 0 || earnRate > PointStore.#maxEarnRate) {
      return `Points per 1 unit of currency must be above 0 and at most ${PointStore.#maxEarnRate}.`
    }
    if (!expireText) return 'Enter the days until points expire, or 0 for never.'
    if (!PointStore.#wholePattern.test(expireText)) return 'Points expire after must be a whole number of days, like 365.'
    if (Number(expireText) > PointStore.#maxExpireDays) {
      return `Points expire after must be between 0 and ${PointStore.#maxExpireDays} days.`
    }
    return null
  }

  static async saveSettings(meowApp, pointSettings) {
    const errorText = PointStore.checkSettings(pointSettings)
    if (errorText) throw new Error(errorText)
    await meowApp.writeDoc(PointStore.settingsPath, {
      earnRate: Number(String(pointSettings.earnRate).trim()),
      expireDays: Number(String(pointSettings.expireDays).trim()),
      saveTime: Date.now(),
    })
  }

  // A GraphQL answer can be HTTP 200 and still hold errors (a missing scope, for one).
  static checkAnswer(adminAnswer) {
    if (!adminAnswer.errors) return
    throw new Error(adminAnswer.errors.map(adminError => adminError.message).join(', '))
  }

  static checkCustomerId(customerId) {
    if (!PointStore.#idPattern.test(customerId)) throw new Error('This customer id is not valid.')
  }

  // The three loads do not depend on each other, so they run together.
  static async loadMember(meowApp, customerId) {
    PointStore.checkCustomerId(customerId)
    const [nameAnswer, memberDoc, memberEntries] = await Promise.all([
      meowApp.queryAdmin(PointStore.#nameQuery, { customerGid: `gid://shopify/Customer/${customerId}` }),
      meowApp.readDoc(`${PointStore.membersPath}/${customerId}`),
      meowApp.listDocs(`${PointStore.membersPath}/${customerId}/entries`, { newestCount: PointStore.#entryCount }),
    ])
    PointStore.checkAnswer(nameAnswer)
    if (!nameAnswer.data.customer) throw new Error('This customer does not exist in your store.')
    return {
      displayName: nameAnswer.data.customer.displayName,
      pointBalance: memberDoc?.pointBalance ?? 0,
      memberEntries,
    }
  }

  // Takes the raw field values. Returns an error text for each field, or null when that field is valid.
  static checkAdjust({ pointDelta, adjustReason }) {
    return {
      pointError: PointStore.#checkDelta(pointDelta),
      reasonError: PointStore.#checkReason(adjustReason),
    }
  }

  // Returns { pointBalance } on success, or { errorText } when the server refuses the change (400, 404, 409).
  static async adjustPoints(meowApp, customerId, { pointDelta, adjustReason }) {
    try {
      const adjustAnswer = await meowApp.callApi('/api/points/adjust', {
        httpMethod: 'POST',
        requestBody: {
          customerId,
          pointDelta: Number(String(pointDelta).trim()),
          adjustReason: String(adjustReason).trim(),
        },
      })
      return { pointBalance: adjustAnswer.pointBalance }
    } catch (adjustError) {
      const [, statusCode, errorMessage] = PointStore.#refusalPattern.exec(adjustError.message) ?? []
      if (!PointStore.#refusalCodes.includes(statusCode)) throw adjustError
      return { errorText: errorMessage.charAt(0).toUpperCase() + errorMessage.slice(1) }
    }
  }

  static #checkDelta(pointDelta) {
    const deltaText = String(pointDelta ?? '').trim()
    if (!PointStore.#signedPattern.test(deltaText)) return 'Points must be a whole number, like 10 or -5.'
    const deltaNumber = Number(deltaText)
    if (deltaNumber === 0 || Math.abs(deltaNumber) > PointStore.#maxDelta) {
      return `Points must not be 0 and must be at most ${PointStore.#maxDelta} either way.`
    }
    return null
  }

  static #checkReason(adjustReason) {
    const reasonLength = String(adjustReason ?? '').trim().length
    if (reasonLength < 1 || reasonLength > PointStore.#maxReason) {
      return `Enter a reason of 1 to ${PointStore.#maxReason} characters.`
    }
    return null
  }

  // One page of customers after the cursor, with the balances of only those customers.
  static async loadMemberPage(meowApp, afterCursor, pageSize) {
    const customerAnswer = await meowApp.queryAdmin(PointStore.customerQuery, { pageSize, afterCursor })
    PointStore.checkAnswer(customerAnswer)
    const { nodes: customerNodes, pageInfo } = customerAnswer.data.customers
    const memberDocs = await PointStore.readMemberDocs(meowApp, customerNodes)
    return {
      memberRows: PointStore.joinMembers(customerNodes, memberDocs),
      hasNextPage: pageInfo.hasNextPage,
      endCursor: pageInfo.endCursor,
    }
  }

  // The member doc id is the legacyResourceId of the customer. A missing doc comes back undefined.
  static readMemberDocs(meowApp, customerNodes) {
    return Promise.all(
      customerNodes.map(customerNode => meowApp.readDoc(`${PointStore.membersPath}/${customerNode.legacyResourceId}`)),
    )
  }

  // memberDocs line up with customerNodes by index. No doc means 0 points.
  static joinMembers(customerNodes, memberDocs) {
    return customerNodes.map((customerNode, nodeIndex) => ({
      customerId: customerNode.legacyResourceId,
      displayName: customerNode.displayName,
      pointBalance: memberDocs[nodeIndex]?.pointBalance ?? 0,
    }))
  }
}
