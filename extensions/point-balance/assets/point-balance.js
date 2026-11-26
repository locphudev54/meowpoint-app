class PointBalance extends HTMLElement {
  static #failText = '-'

  static {
    customElements.define('point-balance', PointBalance)
  }

  connectedCallback() {
    this.#showBalance()
  }

  async #showBalance() {
    const valueElement = this.querySelector('[data-balance-value]')
    try {
      const balanceResponse = await fetch(`${this.getAttribute('proxy-path')}/balance`)
      if (!balanceResponse.ok) throw new Error(`balance answered HTTP ${balanceResponse.status}`)
      const { pointBalance } = await balanceResponse.json()
      valueElement.textContent = String(pointBalance)
    } catch (balanceError) {
      console.error(balanceError)
      valueElement.textContent = PointBalance.#failText
    }
  }
}
