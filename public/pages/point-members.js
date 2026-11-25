import { PointStore } from "../services/point-store.js";

class PointMembers extends HTMLElement {
  static {
    customElements.define("point-members", PointMembers);
  }

  // Pages already loaded, so Previous shows one again without any new read.
  #loadedPages = [];
  #pageIndex = 0;
  #pageSize = PointStore.defaultPageSize;

  async loadData() {
    await this.#loadFirstPage(PointStore.defaultPageSize);
    return this.#readView();
  }

  renderPage({ memberRows, pageSize, hasPrevious, hasNext }) {
    const { buildHtml, bindAction } = this.meowApp;
    const sizeOptions = PointStore.pageSizes.map(
      (sizeOption) =>
        buildHtml`<s-option value="${sizeOption}">${sizeOption} per page</s-option>`,
    );
    const rowList = memberRows.map(
      (memberRow) => buildHtml`
        <s-table-row>
          <s-table-cell><s-link href="/members/${memberRow.customerId}">${memberRow.displayName}</s-link></s-table-cell>
          <s-table-cell><point-badge point-balance="${memberRow.pointBalance}"></point-badge></s-table-cell>
        </s-table-row>
      `,
    );
    const memberTable = memberRows.length
      ? buildHtml`
          <s-table id="member-table" paginate ${hasNext ? "hasNextPage" : ""} ${hasPrevious ? "hasPreviousPage" : ""}>
            <s-select slot="filters" id="limit-select" label="Members per page" value="${pageSize}">
              ${sizeOptions}
            </s-select>
            <s-table-header-row>
              <s-table-header listSlot="primary">Customer</s-table-header>
              <s-table-header listSlot="secondary">Points</s-table-header>
            </s-table-header-row>
            <s-table-body>${rowList}</s-table-body>
          </s-table>
        `
      : buildHtml`<s-box padding="base"><s-paragraph>No customers yet. Add one in your store and come back.</s-paragraph></s-box>`;
    this.innerHTML = buildHtml`
      <s-page heading="Members">
        <s-link slot="breadcrumb-actions" href="/">Home</s-link>
        <s-button slot="primary-action" id="reload-button">Reload</s-button>

        <s-section padding="none">
          ${memberTable}
        </s-section>
      </s-page>
    `;
    bindAction("reload-button", this.#reloadMembers);
    if (memberRows.length) {
      bindAction("member-table", this.#showNext, "nextpage");
      bindAction("member-table", this.#showPrevious, "previouspage");
      bindAction("limit-select", this.#changeLimit, "change");
    }
  }

  // Reads the first page again with the current limit, so new customers and new points show up.
  async #reloadMembers() {
    await this.#loadFirstPage(this.#pageSize);
    this.renderPage(this.#readView());
  }

  async #showNext() {
    const nextIndex = this.#pageIndex + 1;
    if (nextIndex >= this.#loadedPages.length) {
      const { endCursor } = this.#loadedPages[this.#pageIndex];
      this.#loadedPages.push(
        await PointStore.loadMemberPage(
          this.meowApp,
          endCursor,
          this.#pageSize,
        ),
      );
    }
    this.#pageIndex = nextIndex;
    this.renderPage(this.#readView());
  }

  #showPrevious() {
    this.#pageIndex -= 1;
    this.renderPage(this.#readView());
  }

  // A new limit changes where every page starts, so start again from the first page.
  async #changeLimit(changeEvent) {
    const pageSize = Number(changeEvent.currentTarget.value);
    await this.#loadFirstPage(pageSize);
    this.renderPage(this.#readView());
  }

  async #loadFirstPage(pageSize) {
    this.#loadedPages = [
      await PointStore.loadMemberPage(this.meowApp, null, pageSize),
    ];
    this.#pageIndex = 0;
    this.#pageSize = pageSize;
  }

  #readView() {
    const { memberRows, hasNextPage } = this.#loadedPages[this.#pageIndex];
    return {
      memberRows,
      pageSize: this.#pageSize,
      hasPrevious: this.#pageIndex > 0,
      hasNext: hasNextPage,
    };
  }
}
