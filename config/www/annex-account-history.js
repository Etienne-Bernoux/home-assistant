const euro = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" });
const monthFormat = new Intl.DateTimeFormat("fr-FR", { month: "short", year: "numeric", timeZone: "UTC" });
function ordinal(month) {
  const [year, number] = month.split("-").map(Number);
  return year * 12 + number - 1;
}
function monthName(value) {
  return monthFormat.format(new Date(Date.UTC(Math.floor(value / 12), value % 12, 1)));
}

export class AnnexAccountHistory extends HTMLElement {
  setConfig(config) { this.entity = config.entity; }
  constructor() {
    super();
    const root = this.attachShadow({ mode: "open" });
    root.innerHTML = `<style>
      ha-card{display:block;padding:18px;color:var(--primary-text-color)}
      h2{margin:0 0 12px;font-size:1.2rem;font-weight:500}
      nav{display:flex;align-items:center;justify-content:space-between;gap:6px}
      button{font:inherit;background:transparent;color:inherit;border:1px solid var(--divider-color,#aaa);border-radius:8px;min-width:40px;height:40px;cursor:pointer}
      button:disabled{opacity:.35}input{width:100%;margin:12px 0;accent-color:var(--primary-color)}
      svg{display:block;width:100%;touch-action:pan-y;cursor:grab}svg:active{cursor:grabbing}
      svg text{fill:currentColor;font:13px sans-serif}table{width:100%;border-collapse:collapse;font-size:.86rem}
      th,td{text-align:right;padding:5px 2px;border-bottom:1px solid var(--divider-color,#bbb)}
      th:first-child,td:first-child{text-align:left}small{display:block;margin-top:8px}
    </style><ha-card><h2>Reste dû sur douze mois</h2><nav><button aria-label="Mois précédent">‹</button><strong></strong><button aria-label="Mois suivant">›</button></nav>
    <input type="range" min="0" step="1" aria-label="Début de la période de douze mois">
    <svg viewBox="0 0 480 185" role="img" aria-label="Évolution mensuelle du reste dû"></svg>
    <table><thead><tr><th>Mois</th><th>Électricité</th><th>Virements</th><th>Reste dû</th></tr></thead><tbody></tbody></table>
    <small>Les mois marqués * sont reconstitués au prorata des jours entre relevés. Le dernier mois est en cours.</small></ha-card>`;
    this.range = root.querySelector("input");
    this.plot = root.querySelector("svg");
    this.previous = root.querySelector("button");
    this.next = root.querySelectorAll("button")[1];
    this.previous.onclick = () => this.move(Number(this.range.value) - 1);
    this.next.onclick = () => this.move(Number(this.range.value) + 1);
    this.range.oninput = () => this.move(Number(this.range.value));
    this.plot.onpointerdown = event => {
      this.drag = { x: event.clientX, start: Number(this.range.value) };
      this.plot.setPointerCapture(event.pointerId);
    };
    this.plot.onpointermove = event => {
      if (this.drag) this.move(this.drag.start + Math.round((this.drag.x - event.clientX) * 12 / this.plot.clientWidth));
    };
    this.plot.onlostpointercapture = () => { this.drag = null; };
  }
  set hass(hass) {
    const state = hass.states[this.entity];
    if (state === this.lastState) return;
    this.lastState = state;
    const rows = state?.attributes.history ?? [];
    this.rows = new Map(rows.map(row => [ordinal(row.month), row]));
    if (!rows.length) {
      this.shadowRoot.querySelector("strong").textContent = "Historique indisponible";
      this.plot.replaceChildren();
      this.shadowRoot.querySelector("tbody").replaceChildren();
      this.previous.disabled = this.next.disabled = this.range.disabled = true;
      return;
    }
    const followLatest = this.start === undefined || this.start === this.latest;
    this.first = Math.min(...this.rows.keys());
    this.latest = Math.max(this.first, Math.max(...this.rows.keys()) - 11);
    this.range.max = this.latest - this.first;
    this.move(followLatest ? Number(this.range.max) : this.start - this.first);
  }
  move(offset) {
    if (!this.rows?.size) return;
    this.range.value = Math.max(0, Math.min(Number(this.range.max), offset));
    this.start = this.first + Number(this.range.value);
    this.previous.disabled = this.start === this.first;
    this.next.disabled = this.start === this.latest;
    this.range.disabled = this.first === this.latest;
    const end = this.start + 11;
    const title = monthName(this.start) + " – " + monthName(end);
    this.shadowRoot.querySelector("strong").textContent = this.range.ariaValueText = title;
    const data = Array.from({length: 12}, (_, i) => this.rows.get(this.start + i));
    const values = data.filter(Boolean).map(row => row.total);
    const low = Math.floor(Math.min(...values) / 100) * 100;
    const high = Math.max(low + 100, Math.ceil(Math.max(...values) / 100) * 100);
    const parts = [];
    let line = "";
    data.forEach((row, i) => {
      if (!row) { line = ""; return; }
      const x = 70 + 394 * i / 11, y = 145 - 122 * (row.total - low) / (high - low);
      if (line) parts.push('<line x1="' + line.x + '" y1="' + line.y + '" x2="' + x + '" y2="' + y + '" stroke="var(--primary-color)" stroke-width="3"/>');
      parts.push('<circle cx="' + x + '" cy="' + y + '" r="4" fill="var(--primary-color)"><title>' + monthName(this.start+i) + ' · ' + euro.format(row.total) + '</title></circle>');
      line = {x,y};
    });
    this.plot.innerHTML = (values.length ? '<text x="0" y="26">'+euro.format(high)+'</text><text x="0" y="148">'+euro.format(low)+'</text>' : '') + parts.join("") +
      '<text x="70" y="178">'+monthName(this.start)+'</text><text x="464" y="178" text-anchor="end">'+monthName(end)+'</text>';
    const body = this.shadowRoot.querySelector("tbody");
    body.replaceChildren();
    for (let i=11; i>=0; i--) {
      const row = data[i];
      const tr = body.insertRow();
      const cells = [monthName(this.start+i) + (row?.reconstructed ? " *" : ""), row?.electricity, row?.paid, row?.total];
      cells.forEach((v,j) => { tr.insertCell().textContent = j===0 ? v : v == null ? "·" : euro.format(v); });
    }
  }
}
customElements.define("annex-account-history", AnnexAccountHistory);
