class PointBadge extends HTMLElement {
  static {
    customElements.define("point-badge", PointBadge);
  }

  connectedCallback() {
    this.#renderBadge();
  }

  #renderBadge() {
    const pointBalance = Number(this.getAttribute("point-balance")) || 0;
    const balanceBadge = document.createElement("s-badge");
    balanceBadge.setAttribute("tone", pointBalance > 0 ? "success" : "neutral");
    balanceBadge.textContent = `${pointBalance} pts`;
    this.replaceChildren(balanceBadge);
  }
}
