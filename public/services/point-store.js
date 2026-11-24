export class PointStore {
  static settingsPath = 'integrations/points'
  static defaultSettings = { earnRate: 1, expireDays: 365 }
  static #maxEarnRate = 100
  static #maxExpireDays = 730
  static #decimalPattern = /^\d+(\.\d+)?$/
  static #wholePattern = /^\d+$/

  static async loadSettings(meowApp) {
    const savedSettings = await meowApp.readDoc(PointStore.settingsPath)
    return { ...PointStore.defaultSettings, ...savedSettings }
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
}
