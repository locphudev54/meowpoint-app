import { PointStore } from '../services/point-store.js'

class PointMember extends HTMLElement {
  static {
    customElements.define('point-member', PointMember)
  }

  loadData() {
    return PointStore.loadMember(this.meowApp, this.routeParams.customerId)
  }

  renderPage({ displayName, pointBalance, memberEntries }) {
    const { buildHtml, bindAction } = this.meowApp
    const entryRows = memberEntries.map(memberEntry => buildHtml`
      <s-table-row>
        <s-table-cell>${new Date(memberEntry.saveTime).toLocaleString()}</s-table-cell>
        <s-table-cell>${memberEntry.entryKind}</s-table-cell>
        <s-table-cell>${memberEntry.pointDelta > 0 ? '+' : ''}${memberEntry.pointDelta}</s-table-cell>
        <s-table-cell>${memberEntry.balanceAfter}</s-table-cell>
        <s-table-cell>${memberEntry.adjustReason ?? memberEntry.orderName ?? ''}</s-table-cell>
      </s-table-row>
    `)
    const historyTable = memberEntries.length
      ? buildHtml`
          <s-table>
            <s-table-header-row>
              <s-table-header>Date</s-table-header>
              <s-table-header>Kind</s-table-header>
              <s-table-header>Change</s-table-header>
              <s-table-header>Balance after</s-table-header>
              <s-table-header>Reason or order</s-table-header>
            </s-table-header-row>
            <s-table-body>${entryRows}</s-table-body>
          </s-table>
        `
      : buildHtml`<s-paragraph>No history yet.</s-paragraph>`
    this.innerHTML = buildHtml`
      <s-page heading="${displayName}">
        <s-link slot="breadcrumb-actions" href="/members">Members</s-link>

        <s-section heading="Balance">
          <point-badge point-balance="${pointBalance}"></point-badge>
        </s-section>

        <s-section heading="Adjust points">
          <s-stack gap="base">
            <s-text-field id="delta-field" label="Points" details="A whole number. Use a negative number to remove points."></s-text-field>
            <s-text-field id="reason-field" label="Reason"></s-text-field>
            <s-button id="apply-button" variant="primary">Apply</s-button>
          </s-stack>
        </s-section>

        <s-section heading="History" padding="none">${historyTable}</s-section>
      </s-page>
    `
    bindAction('apply-button', this.#applyPoints)
    for (const fieldElement of this.querySelectorAll('#delta-field, #reason-field')) {
      fieldElement.addEventListener('input', this.#clearError)
    }
  }

  async #applyPoints() {
    const pointForm = {
      pointDelta: this.querySelector('#delta-field').value,
      adjustReason: this.querySelector('#reason-field').value,
    }
    const { pointError, reasonError } = PointStore.checkAdjust(pointForm)
    this.querySelector('#delta-field').error = pointError ?? ''
    this.querySelector('#reason-field').error = reasonError ?? ''
    if (pointError || reasonError) return
    const { errorText } = await PointStore.adjustPoints(this.meowApp, this.routeParams.customerId, pointForm)
    if (errorText) {
      this.querySelector('#delta-field').error = errorText
      return
    }
    shopify.toast.show('Points updated')
    this.renderPage(await this.loadData())
  }

  #clearError(inputEvent) {
    inputEvent.currentTarget.error = ''
  }
}
