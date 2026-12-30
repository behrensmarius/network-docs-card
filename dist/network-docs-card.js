/* Network Docs Card - https://hacs.xyz compatible Home Assistant dashboard card */
const VERSION = "0.1.0";
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const safeUrl = (u) => (/^https?:\/\//i.test(String(u ?? "")) ? String(u) : null);
const safeColor = (c) => (/^(#[0-9a-f]{3,8}|[a-z]+|var\(--[\w-]+\))$/i.test(String(c ?? "")) ? c : "var(--primary-color)");
const ipKey = (ip) => String(ip ?? "").split(".").reduce((n, p) => n * 256 + (parseInt(p, 10) || 0), 0);
const ONLINE = new Set(["on", "home", "online", "connected", "up"]);
const OFFLINE = new Set(["off", "not_home", "offline", "disconnected", "down"]);
const TABS = [["devices", "Geräte"], ["topology", "Verbindungen"], ["services", "Dienste"]];

const STYLE = `
:host{display:block} ha-card{padding:16px;overflow:hidden}
.head{display:flex;flex-wrap:wrap;gap:12px;align-items:center;margin-bottom:12px}
h2{margin:0;font-size:1.3em;font-weight:500;flex:1}
.tabs{display:flex;gap:4px} button{font:inherit;color:inherit;cursor:pointer;border:0;background:none;border-radius:8px;padding:6px 12px}
.tabs button[aria-selected=true]{background:var(--primary-color,#0288d1);color:var(--text-primary-color,#fff)}
button:focus-visible,input:focus-visible,a:focus-visible,summary:focus-visible{outline:2px solid var(--primary-color,#0288d1);outline-offset:2px}
input{font:inherit;color:inherit;width:100%;box-sizing:border-box;padding:8px 12px;margin-bottom:12px;border-radius:8px;border:1px solid var(--divider-color,#ccc);background:var(--secondary-background-color,transparent)}
h3{font-size:1em;font-weight:500;margin:18px 0 4px;display:flex;gap:8px;align-items:center}
.sub{color:var(--secondary-text-color,#727272);font-size:.88em;font-weight:400}
.scroll{overflow-x:auto} table{width:100%;border-collapse:collapse;font-size:.94em}
td{padding:7px 10px 7px 0;border-top:1px solid var(--divider-color,#ddd);vertical-align:top} td.ip{font-variant-numeric:tabular-nums;white-space:nowrap;width:8em} td.s{width:18px}
a{color:var(--primary-color,#0288d1);text-decoration:none} a:hover{text-decoration:underline}
.dot{display:inline-block;width:9px;height:9px;border-radius:50%;background:transparent;border:1.5px solid var(--disabled-text-color,#999);box-sizing:border-box}
.dot.on{background:var(--success-color,#43a047);border-color:transparent}.dot.off{background:var(--error-color,#db4437);border-color:transparent}
.tag{display:inline-block;width:10px;height:10px;border-radius:3px;flex:none}
ul{list-style:none;margin:0;padding:0 0 0 20px} .tree>ul{padding:0}
ul ul li{position:relative} ul ul li::before{content:"";position:absolute;left:-13px;top:0;bottom:0;border-left:1px solid var(--divider-color,#ccc)}
ul ul li::after{content:"";position:absolute;left:-13px;top:15px;width:10px;border-top:1px solid var(--divider-color,#ccc)} ul ul li:last-child::before{bottom:auto;height:15px}
.node{display:flex;flex-wrap:wrap;gap:4px 8px;align-items:center;padding:4px 0} summary{cursor:pointer;list-style:none} summary::-webkit-details-marker{display:none}
summary .node::after{content:"▸";color:var(--secondary-text-color,#727272)} details[open]>summary .node::after{content:"▾"}
.port{font-size:.82em;padding:1px 6px;border-radius:6px;background:var(--secondary-background-color,#eee)}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:10px}
.svc{display:block;padding:12px;border-radius:10px;border:1px solid var(--divider-color,#ddd);color:inherit} .svc:hover{text-decoration:none;border-color:var(--primary-color,#0288d1)}
.svc b{font-weight:500}.empty{color:var(--secondary-text-color,#727272);padding:16px 0}`;

class NetworkDocsCard extends HTMLElement {
  static getStubConfig() {
    return { title: "Netzwerk", networks: [{ id: "lan", name: "LAN", vlan: 1, subnet: "192.168.1.0/24", color: "#1e88e5" }],
      devices: [{ id: "router", name: "Router", ip: "192.168.1.1", network: "lan", url: "http://192.168.1.1" }] };
  }

  setConfig(config) {
    if (!Array.isArray(config?.devices)) throw new Error("network-docs-card: 'devices' muss eine Liste sein");
    const ids = new Set();
    this._devices = config.devices.map((d, i) => {
      if (!d || !d.name) throw new Error(`network-docs-card: Gerät ${i + 1} hat keinen 'name'`);
      const id = String(d.id ?? d.name);
      if (ids.has(id)) throw new Error(`network-docs-card: 'id' doppelt vergeben: ${id}`);
      ids.add(id);
      return { ...d, id };
    });
    for (const d of this._devices)
      if (d.uplink != null && !ids.has(String(d.uplink))) throw new Error(`network-docs-card: ${d.id}: unbekannter 'uplink' ${d.uplink}`);
    const up = new Map(this._devices.map((d) => [d.id, d.uplink == null ? null : String(d.uplink)]));
    for (const id of ids)
      for (let cur = up.get(id), n = 0; cur != null; cur = up.get(cur))
        if (cur === id || ++n > ids.size) throw new Error(`network-docs-card: 'uplink' bildet einen Kreis bei ${id}`);
    this._networks = (config.networks ?? []).map((n) => ({ ...n, id: String(n.id) }));
    this._config = config;
    this._tab = TABS.some(([t]) => t === config.default_tab) ? config.default_tab : this._tab ?? "devices";
    this._query = "";
    this._build();
  }

  set hass(hass) {
    const old = this._hass;
    this._hass = hass;
    if (this._devices?.some((d) => d.entity && old?.states?.[d.entity] !== hass.states?.[d.entity])) this._updateDots();
  }

  getCardSize() { return 8; }
  getGridOptions() { return { columns: "full", min_columns: 6 }; }

  _status(d) {
    const s = d.entity && this._hass?.states?.[d.entity]?.state;
    return ONLINE.has(s) ? ["on", "Online"] : OFFLINE.has(s) ? ["off", "Offline"] : ["", d.entity ? "Status unbekannt" : "Kein Status eingerichtet"];
  }
  _dot(d) { const [c, t] = this._status(d); return `<span class="dot ${c}" data-id="${esc(d.id)}" role="img" aria-label="${t}" title="${t}"></span>`; }
  _name(d) { const u = safeUrl(d.url); return u ? `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(d.name)}</a>` : esc(d.name); }
  _net(d) { return this._networks.find((n) => n.id === String(d.network)); }
  _tag(n) { return n ? `<span class="tag" style="background:${safeColor(n.color)}" title="${esc(n.name)}"></span>` : ""; }

  _match(d) {
    const q = this._query.trim().toLowerCase();
    return !q || [d.name, d.ip, d.mac, d.note, d.type, this._net(d)?.name].some((v) => String(v ?? "").toLowerCase().includes(q));
  }

  _build() {
    this.attachShadow && !this.shadowRoot && this.attachShadow({ mode: "open" });
    this.shadowRoot.innerHTML = `<style>${STYLE}</style><ha-card><div class="head"><h2>${esc(this._config.title ?? "Netzwerk")}</h2><div class="tabs" role="tablist">${TABS.map(([id, l]) => `<button role="tab" data-tab="${id}">${l}</button>`).join("")}</div></div><input type="search" placeholder="Name, IP, MAC oder Notiz suchen" aria-label="Suchen"><div class="body"></div></ha-card>`;
    this.shadowRoot.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => { this._tab = b.dataset.tab; this._render(); }));
    this.shadowRoot.querySelector("input").addEventListener("input", (e) => { this._query = e.target.value; this._render(); });
    this._render();
  }

  _render() {
    this.shadowRoot.querySelectorAll("[data-tab]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === this._tab)));
    const html = { devices: () => this._devicesView(), topology: () => this._treeView(), services: () => this._servicesView() }[this._tab]();
    this.shadowRoot.querySelector(".body").innerHTML = html || `<div class="empty">Keine Treffer</div>`;
  }

  _updateDots() {
    const byId = new Map(this._devices.map((d) => [d.id, d]));
    this.shadowRoot?.querySelectorAll(".dot").forEach((el) => {
      const [c, t] = this._status(byId.get(el.dataset.id));
      el.className = `dot ${c}`; el.title = t; el.setAttribute("aria-label", t);
    });
  }

  _devicesView() {
    const groups = [...this._networks, { id: null, name: "Ohne Netz" }];
    return groups.map((n) => {
      const list = this._devices.filter((d) => (n.id === null ? !this._net(d) : this._net(d) === n) && this._match(d)).sort((a, b) => ipKey(a.ip) - ipKey(b.ip));
      if (!list.length) return "";
      const meta = [n.vlan != null && `VLAN ${n.vlan}`, n.subnet, n.note].filter(Boolean).map(esc).join(" · ");
      return `<h3>${this._tag(n.id === null ? null : n)}${esc(n.name)} <span class="sub">${meta}</span></h3><div class="scroll"><table>${list.map((d) =>
        `<tr><td class="s">${this._dot(d)}</td><td class="ip">${esc(d.ip)}</td><td>${this._name(d)}${d.note ? `<div class="sub">${esc(d.note)}</div>` : ""}</td><td class="sub">${esc(d.mac)}</td></tr>`).join("")}</table></div>`;
    }).join("");
  }

  _treeView() {
    const kids = new Map();
    for (const d of this._devices) { const k = d.uplink == null ? null : String(d.uplink); kids.set(k, [...(kids.get(k) ?? []), d]); }
    const done = new Set(), filtering = !!this._query.trim();
    const draw = (d) => {
      if (done.has(d.id)) return "";
      done.add(d.id);
      const sub = (kids.get(d.id) ?? []).sort((a, b) => String(a.port ?? "").localeCompare(String(b.port ?? ""), undefined, { numeric: true }) || ipKey(a.ip) - ipKey(b.ip)).map(draw).join("");
      if (filtering && !sub && !this._match(d)) return "";
      const row = `<div class="node">${this._dot(d)}${d.port != null ? `<span class="port">Port ${esc(d.port)}</span>` : ""}${this._tag(this._net(d))}<span>${this._name(d)}</span><span class="sub">${esc(d.ip)}${d.link ? ` · ${esc(d.link)}` : ""}</span></div>`;
      return sub ? `<li><details open><summary>${row}</summary><ul>${sub}</ul></details></li>` : `<li>${row}</li>`;
    };
    const wired = (kids.get(null) ?? []).filter((d) => kids.has(d.id)).map(draw).join("");
    const loose = this._devices.filter((d) => !done.has(d.id) && d.uplink == null).map(draw).join("");
    return (wired ? `<div class="tree"><ul>${wired}</ul></div>` : "") + (loose ? `<h3>Ohne bekannte Verbindung</h3><div class="tree"><ul>${loose}</ul></div>` : "");
  }

  _servicesView() {
    const list = this._devices.filter((d) => safeUrl(d.url) && this._match(d));
    return list.length ? `<div class="grid">${list.map((d) => `<a class="svc" href="${esc(d.url)}" target="_blank" rel="noopener noreferrer">${this._dot(d)} <b>${esc(d.name)}</b><div class="sub">${esc(d.url)}</div>${d.note ? `<div class="sub">${esc(d.note)}</div>` : ""}</a>`).join("")}</div>` : "";
  }
}

if (!customElements.get("network-docs-card")) {
  customElements.define("network-docs-card", NetworkDocsCard);
  window.customCards = window.customCards || [];
  window.customCards.push({ type: "network-docs-card", name: "Network Docs Card", description: "Netzwerk-Dokumentation: Geräte, IPs, VLANs, Verbindungen und Links" });
  console.info(`network-docs-card ${VERSION}`);
}
