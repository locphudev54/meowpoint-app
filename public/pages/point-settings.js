import { PointStore } from "../services/point-store.js";

class PointSettings extends HTMLElement {
  static {
    customElements.define("point-settings", PointSettings);
  }

  async loadData() {
    const [pointSettings, planInfo] = await Promise.all([
      PointStore.loadSettings(this.meowApp),
      PointStore.loadPlan(this.meowApp),
    ]);
    return { pointSettings, planInfo };
  }

  renderPage({ pointSettings, planInfo }) {
    const { buildHtml, bindAction } = this.meowApp;
    this.innerHTML = buildHtml`
      <s-page heading="Settings">
        <s-link slot="breadcrumb-actions" href="/">Home</s-link>

        <s-section heading="Earning and expiry">
          <s-stack gap="base">
            <s-text-field id="earn-rate-field" label="Points per 1 unit of currency" value="${pointSettings.earnRate}"></s-text-field>
            <s-text-field id="expire-days-field" label="Points expire after (days)" details="0 means never" value="${pointSettings.expireDays}"></s-text-field>
            <s-button id="save-button" variant="primary">Save</s-button>
          </s-stack>
        </s-section>

        <s-section heading="Plan">
          <s-stack gap="base">
            <s-text>Current plan: ${planInfo.planName ?? "Free"}</s-text>
            ${planInfo.planName ? "" : buildHtml`<s-text>${planInfo.earnCount} of ${planInfo.freeLimit} free orders used this month</s-text>`}
            <s-button href="${planInfo.planUrl}" target="_top">${planInfo.planName ? "Change plan" : "Upgrade plan"}</s-button>
          </s-stack>
        </s-section>
      </s-page>
    `;
    bindAction("save-button", this.#saveSettings);
  }

  async #saveSettings() {
    const pointSettings = {
      earnRate: this.querySelector("#earn-rate-field").value,
      expireDays: this.querySelector("#expire-days-field").value,
    };
    const errorText = PointStore.checkSettings(pointSettings);
    if (errorText) {
      shopify.toast.show(errorText, { isError: true });
      return;
    }
    await PointStore.saveSettings(this.meowApp, pointSettings);
    shopify.toast.show("Settings saved");
  }
}
