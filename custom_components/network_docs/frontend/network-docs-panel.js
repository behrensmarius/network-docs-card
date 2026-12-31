/* Network Docs panel. No build step, no dependencies. */
const TYPES = {
  internet: ["Internet", "mdi:web"], router: ["Router / Firewall", "mdi:router-network"], switch: ["Switch", "mdi:switch"],
  ap: ["Access Point", "mdi:access-point"], server: ["Server", "mdi:server"], nas: ["NAS", "mdi:nas"], vm: ["Virtuelle Maschine", "mdi:monitor-multiple"],
  container: ["App / Container", "mdi:cube-outline"], computer: ["Computer", "mdi:laptop"], phone: ["Telefon", "mdi:cellphone"], tablet: ["Tablet", "mdi:tablet"],
  tv: ["Fernseher", "mdi:television"], speaker: ["Lautsprecher", "mdi:speaker"], camera: ["Kamera", "mdi:cctv"], printer: ["Drucker", "mdi:printer"],
  light: ["Licht", "mdi:lightbulb-outline"], appliance: ["Haushaltsgerät", "mdi:washing-machine"], iot: ["Smart Home", "mdi:chip"], other: ["Sonstiges", "mdi:help-network-outline"],
};
const ADDRESS = { dhcp: "DHCP", static: "Fest" };
const VIEWS = [["map", "Karte", "mdi:sitemap-outline"], ["list", "Geräte", "mdi:format-list-bulleted"], ["links", "Dienste", "mdi:open-in-new"]];
const COLORS = ["#1e88e5", "#8e24aa", "#fb8c00", "#43a047", "#e53935", "#00897b", "#6d4c41", "#757575"];
const ON = new Set(["on", "home", "online", "connected", "up"]);
const OFF = new Set(["off", "not_home", "offline", "disconnected", "down"]);

/** Creates an element. Text is always set as text, never parsed as HTML. */
function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value == null || value === false) continue;
    if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
    else if (key === "class") el.className = value;
    else if (key === "vars") for (const [name, v] of Object.entries(value)) el.style.setProperty(name, v);
    else if (key === "icon" || key === "value") el[key] = value;
    else el.setAttribute(key, value === true ? "" : value);
  }
  el.append(...children.flat(Infinity).filter((c) => c != null && c !== false));
  return el;
}
const icon = (name) => h("ha-icon", { icon: name, "aria-hidden": "true" });
const ipToInt = (ip) => {
  const p = String(ip).split(".");
  return p.length === 4 && p.every((x) => /^\d{1,3}$/.test(x) && +x < 256) ? p.reduce((n, x) => n * 256 + +x, 0) : null;
};
const intToIp = (n) => [24, 16, 8, 0].map((s) => Math.floor(n / 2 ** s) % 256).join(".");
const range = (subnet) => {
  const [base, bits] = String(subnet ?? "").split("/");
  const start = ipToInt(base);
  return start == null || !bits ? null : [start, start + 2 ** (32 - +bits) - 1];
};
const byAddress = (a, b) => (ipToInt(a.ip) ?? Infinity) - (ipToInt(b.ip) ?? Infinity) || a.name.localeCompare(b.name, "de");
const byPort = (a, b) => (a.port === "") - (b.port === "") || String(a.port).localeCompare(String(b.port), "de", { numeric: true }) || byAddress(a, b);

const decimal = (value) => value.toLocaleString("de", { maximumFractionDigits: 1 });
const speed = (mbit, long) => (!mbit ? "" : mbit >= 1000 ? `${decimal(mbit / 1000)}${long ? " Gbit/s" : "G"}` : `${decimal(mbit)}${long ? " Mbit/s" : "M"}`);

const DEVICE_CLASSES = ["data_rate", "power", "temperature"];
/** How telling a value is for the short line on the map. Lower is better. */
const rank = (s) => {
  if (!s.entity_id.startsWith("sensor.") || s.attributes.state_class !== "measurement" || !Number.isFinite(+s.state)) return 9;
  const i = DEVICE_CLASSES.indexOf(s.attributes.device_class);
  return i >= 0 ? i : s.attributes.unit_of_measurement === "%" ? 3 : 9;
};

const CSS = `
:host{--accent:var(--primary-color,#03a9f4);--line:var(--divider-color,#ddd);--muted:var(--secondary-text-color,#727272);--card:var(--card-background-color,#fff);--ok:var(--success-color,#43a047);--bad:var(--error-color,#db4437);
display:block;min-height:100%;background:var(--primary-background-color,#fafafa);color:var(--primary-text-color,#212121);font-family:var(--ha-font-family-body,Roboto,system-ui,sans-serif);font-size:14px;line-height:1.4}
*{box-sizing:border-box} [hidden]{display:none!important} button,input,select,textarea{font:inherit;color:inherit} button{cursor:pointer;background:none;border:0}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px} ha-icon{--mdc-icon-size:20px;display:inline-flex;flex:none}
header{position:sticky;top:0;z-index:3;display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;padding:10px 20px;background:var(--app-header-background-color,var(--card));color:var(--app-header-text-color,inherit);border-bottom:1px solid var(--line)}
h1{font-size:20px;font-weight:500;margin:0} .grow{flex:1} .sum{display:flex;gap:12px;align-items:center;font-size:13px;opacity:.9} .sum span{display:flex;gap:6px;align-items:center}
.icon{width:40px;height:40px;border-radius:50%;display:grid;place-items:center} .icon:hover{background:color-mix(in srgb,currentColor 10%,transparent)}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:38px;padding:0 16px;border-radius:19px;font-weight:500;white-space:nowrap;text-decoration:none;color:inherit}
.btn.main{background:var(--accent);color:var(--text-primary-color,#fff)} .btn.line{border:1px solid var(--line)} .btn.bad{color:var(--bad)} .btn:hover{filter:brightness(1.08)} .btn:disabled{opacity:.5;cursor:default}
.bar{display:flex;flex-wrap:wrap;gap:12px;align-items:center;padding:16px 20px 4px}
.seg{display:flex;padding:3px;border-radius:22px;background:color-mix(in srgb,var(--primary-text-color,#212121) 8%,transparent)}
.seg button{display:flex;gap:6px;align-items:center;height:34px;padding:0 14px;border-radius:17px} .seg [aria-pressed=true]{background:var(--card);box-shadow:0 1px 3px #0003;font-weight:500}
.search{flex:1 1 200px;max-width:380px;height:40px;padding:0 16px;border-radius:20px;border:1px solid var(--line);background:var(--card)}
.nets{display:flex;flex-wrap:wrap;gap:8px;padding:8px 20px 0}
.net{display:flex;align-items:center;border-radius:16px;border:1px solid var(--line);background:var(--card);overflow:hidden} .net>button{height:32px;display:flex;align-items:center;gap:7px;padding:0 6px 0 12px}
.net>button+button{padding:0 9px 0 4px;color:var(--muted)} .net ha-icon{--mdc-icon-size:15px} .net[data-on=true]{border-color:var(--c);background:color-mix(in srgb,var(--c) 16%,var(--card))} .net small{color:var(--muted)}
.sq{width:10px;height:10px;border-radius:3px;background:var(--c);flex:none} .add{height:32px;padding:0 12px;border-radius:16px;border:1px dashed var(--line);color:var(--muted);display:flex;gap:4px;align-items:center}
main{padding:20px;container-type:inline-size}
.dot{width:10px;height:10px;border-radius:50%;flex:none;border:2px solid color-mix(in srgb,var(--muted) 55%,transparent)} .dot.on{background:var(--ok);border-color:var(--ok)} .dot.off{border-color:var(--bad);background:linear-gradient(45deg,transparent 42%,var(--bad) 42% 58%,transparent 58%)}
.map{overflow-x:auto;padding:4px 4px 16px} .tree{display:flex;gap:40px;width:max-content;min-width:100%;justify-content:safe center}
.branch{display:flex;flex-direction:column;align-items:center;position:relative}
.node{width:268px;border-radius:16px;background:var(--card);border:1px solid var(--line);box-shadow:0 1px 4px #00000012;position:relative}
.top{display:flex;gap:12px;align-items:center;width:100%;padding:12px;text-align:left;border-radius:15px} .top:hover,.chip:hover,.row:hover{background:color-mix(in srgb,var(--accent) 7%,transparent)}
.ic{width:40px;height:40px;border-radius:12px;display:grid;place-items:center;flex:none;color:var(--c,var(--muted));background:color-mix(in srgb,var(--c,var(--muted)) 15%,transparent)} .ic.s{width:28px;height:28px;border-radius:8px} .ic.s ha-icon{--mdc-icon-size:16px}
.tx{flex:1;min-width:0} .tx b{display:block;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap} .tx small{display:block;color:var(--muted);font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-variant-numeric:tabular-nums}
.chips{display:grid;grid-template-columns:minmax(0,1fr);gap:2px;padding:4px 6px 8px;border-top:1px solid var(--line)} .chip{display:flex;gap:9px;align-items:center;width:100%;padding:5px 8px 5px 6px;border-radius:10px;text-align:left}
.port{font-size:11px;font-weight:500;padding:1px 7px;border-radius:8px;background:color-mix(in srgb,var(--primary-text-color,#000) 9%,transparent);white-space:nowrap;flex:none}
.strip{display:block;width:100%;padding:8px 12px;border-top:1px solid var(--line);text-align:left} .strip:hover{background:color-mix(in srgb,var(--accent) 7%,transparent)} .node .strip:last-child{border-radius:0 0 15px 15px}
.ports{display:flex;flex-wrap:wrap;gap:4px} .strip small{display:flex;gap:5px;align-items:center;font-size:12px;color:var(--muted)} .ports+small{margin-top:6px} .strip small.bad,.fd.diff ha-icon,.sum .bad{color:var(--bad)} .strip small ha-icon{--mdc-icon-size:15px}
.p{width:24px;height:22px;border-radius:5px;display:grid;place-items:center;flex:none;font-size:11px;font-weight:500;font-variant-numeric:tabular-nums;border:1px solid color-mix(in srgb,var(--muted) 50%,transparent);color:var(--muted)} .p.up{background:color-mix(in srgb,var(--ok) 28%,var(--card));border-color:var(--ok);color:var(--primary-text-color,#212121)} .p.unk{border-style:dotted;background:color-mix(in srgb,var(--muted) 12%,transparent)} .p.no{border-style:dashed;text-decoration:line-through} .p.diff{outline:2px solid var(--bad);outline-offset:1px}
.sum button{display:flex;gap:5px;align-items:center;padding:4px 0} .sum button ha-icon{--mdc-icon-size:18px}
.live{flex:1;overflow-y:auto;padding:16px 20px} .live section:first-child{margin-top:0} .live p{margin:0 0 12px;color:var(--muted)} .fd{display:flex;gap:10px;padding:8px 0;color:var(--primary-text-color,#212121)} .fd ha-icon{color:var(--muted)} .fds{margin-bottom:12px}
.pr{display:flex;gap:12px;align-items:center;padding:8px 4px 8px 12px;min-height:52px} .pr+.pr{border-top:1px solid var(--line)} .pr .tx small{white-space:normal} .pr .who{display:block;max-width:100%;padding:0;font-weight:500;text-align:left;overflow-wrap:anywhere} button.who:hover{text-decoration:underline} .pr .none{font-weight:400;color:var(--muted)}
.en{display:flex;gap:12px;align-items:center;width:100%;padding:9px 12px;text-align:left} .en+.en{border-top:1px solid var(--line)} .en:hover{background:color-mix(in srgb,var(--accent) 7%,transparent)} .en span:first-child{flex:1;min-width:0;overflow-wrap:anywhere} .en .v{color:var(--muted);text-align:right;max-width:55%;overflow-wrap:anywhere} .live .box+.box,.live details{margin-top:16px} summary{cursor:pointer;padding:4px 0 8px;color:var(--muted)}
.odd{color:var(--bad)} .odd:empty{display:none} .odd ha-icon{--mdc-icon-size:18px} .fd .btn{height:30px;padding:0 12px;margin-top:6px} .seen{grid-column:1/-1;display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:10px 12px;border-radius:10px;font-size:13px;background:color-mix(in srgb,var(--accent) 9%,transparent)} .seen span{flex:1 1 180px}
.pick{display:flex;gap:10px;align-items:center;width:100%;min-height:42px;padding:6px 12px;border:1px solid var(--line);border-radius:10px;background:var(--primary-background-color,#fafafa);text-align:left} .pick .tx small:empty{display:none}
.kids{display:flex;gap:16px;padding-top:36px;position:relative} .branch>.kids::before{content:"";position:absolute;top:0;left:50%;height:16px;border-left:1px solid var(--line)}
.kids>.branch::before{content:"";position:absolute;top:-20px;height:20px;left:50%;border-left:1px solid var(--line)} .kids>.branch::after{content:"";position:absolute;top:-20px;left:-8px;right:-8px;border-top:1px solid var(--line)}
.kids>.branch:first-child::after{left:50%} .kids>.branch:last-child::after{right:50%} .kids>.branch:only-child::after{display:none}
.edge{position:absolute;top:-17px;left:calc(50% + 6px);font-size:11px;line-height:14px;color:var(--muted);white-space:nowrap}
[draggable=true]{cursor:grab;user-select:none;-webkit-user-select:none} .drop{outline:2px dashed var(--accent)!important;outline-offset:2px;background:color-mix(in srgb,var(--accent) 14%,var(--card))!important} .dim{opacity:.28}
section{margin-top:24px} h2{font-size:15px;font-weight:500;margin:0 0 8px;display:flex;gap:8px;align-items:center} h2 small{font-weight:400;color:var(--muted)}
.box{background:var(--card);border:1px solid var(--line);border-radius:16px;overflow:hidden} .loose{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));padding:6px;gap:2px;min-height:52px}
.row{display:grid;grid-template-columns:14px 28px 118px minmax(0,1fr) minmax(0,.8fr) 40px;gap:12px;align-items:center;padding:7px 8px 7px 16px;width:100%;cursor:pointer} .row+.row{border-top:1px solid var(--line)} .row .ip{font-variant-numeric:tabular-nums} .row .ip small{display:block;color:var(--muted);font-size:12px} a.icon{color:var(--muted)} .row .mu{color:var(--muted);font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px} .svc{display:flex;gap:12px;align-items:center;padding:14px;border-radius:16px;background:var(--card);border:1px solid var(--line);text-decoration:none;color:inherit} .svc:hover{border-color:var(--accent)}
.empty{text-align:center;padding:56px 20px;color:var(--muted)} .empty>ha-icon{--mdc-icon-size:56px;opacity:.5} .empty p{margin:12px auto 20px;max-width:420px} .empty .btn{margin:4px}
dialog{color:inherit;background:var(--card);border:0;padding:0} dialog::backdrop{background:#0007}
.drawer{margin:0 0 0 auto;height:100dvh;max-height:none;width:min(440px,100vw);max-width:none;box-shadow:-4px 0 24px #0004} .drawer form{display:flex;flex-direction:column;height:100%}
.dh{display:flex;gap:12px;align-items:center;padding:16px 12px 16px 20px;border-bottom:1px solid var(--line)} .db{flex:1;overflow-y:auto;padding:20px;display:grid;grid-template-columns:1fr 1fr;gap:16px 12px;align-content:start} .df{display:flex;gap:8px;padding:12px 20px;border-top:1px solid var(--line)}
label.f{display:block;grid-column:1/-1;min-width:0} label.half{grid-column:span 1} .f>span{display:block;font-size:12px;color:var(--muted);margin-bottom:4px}
.f input:not([type=color]),.f select,.f textarea{width:100%;height:42px;padding:0 12px;border:1px solid var(--line);border-radius:10px;background:var(--primary-background-color,#fafafa)} .f textarea{height:76px;padding:10px 12px;resize:vertical} .f input[type=color]{width:100%;height:42px;padding:4px;border:1px solid var(--line);border-radius:10px;background:none}
.with{display:flex;gap:8px} .with input{flex:1;min-width:0} .hint{grid-column:1/-1;color:var(--muted);font-size:12px;margin-top:-8px} .err{grid-column:1/-1;padding:10px 12px;border-radius:10px;color:var(--bad);background:color-mix(in srgb,var(--bad) 12%,transparent)} .err:empty{display:none}
.ask{border-radius:20px;padding:24px;width:min(400px,calc(100vw - 32px));margin:auto} .ask p{margin:0 0 20px} .ask div{display:flex;justify-content:flex-end;gap:8px}
.menu{position:relative} .pop{position:absolute;right:0;top:44px;min-width:210px;padding:6px;border-radius:14px;background:var(--card);color:var(--primary-text-color,#212121);box-shadow:0 4px 20px #0004;z-index:5} .pop[hidden]{display:none} .pop button{display:flex;gap:12px;align-items:center;width:100%;padding:10px 12px;border-radius:9px;text-align:left} .pop button:hover{background:color-mix(in srgb,var(--accent) 9%,transparent)}
.toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);display:flex;gap:12px;align-items:center;max-width:calc(100vw - 32px);padding:12px 18px;border-radius:12px;background:#323232;color:#fff;box-shadow:0 4px 16px #0005;z-index:9} .toast button{color:#81d4fa;font-weight:500}
@container (max-width:900px){.tree{flex-direction:column;width:100%;gap:20px}.branch{align-items:stretch}.node{width:100%}.kids{flex-direction:column;gap:22px;padding:22px 0 0 20px}.branch>.kids::before{left:8px;height:100%;top:0}
.kids>.branch::before{left:-12px;top:30px;height:0;width:12px;border-left:0;border-top:1px solid var(--line)}.kids>.branch::after{display:none}.kids>.branch:last-child{background:linear-gradient(var(--primary-background-color,#fafafa),var(--primary-background-color,#fafafa)) -14px 32px/6px 100% no-repeat border-box}.edge{left:14px}}
@media(max-width:600px){header,.bar,.nets,main{padding-left:12px;padding-right:12px}.sum{order:5;width:100%}.btn.main.new span{display:none}.btn.main.new{padding:0 12px}.search{max-width:none}.seg{width:100%}.seg button{flex:1;justify-content:center;padding:0 6px}.row{grid-template-columns:14px 104px minmax(0,1fr) 40px;gap:10px;padding-left:12px}.row .mu,.row .ic{display:none}}`;

class NetworkDocsPanel extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._view = "map";
    this._query = "";
    this._nets = new Set();
    this._data = null;
    this._status = {};
  }

  set hass(hass) {
    const old = this._hass;
    this._hass = hass;
    if (this.isConnected && !this._subscribed) this._subscribe();
    if (old && this._data && this._linkedStates().some((id) => old.states[id] !== hass.states[id])) this._paintLive();
    if (old && this._data?.devices.some((d) => d.monitor === "entity" && old.states[d.entity] !== hass.states[d.entity])) this._paintStatus();
  }
  set narrow(value) { this._narrow = value; if (this._menuBtn) this._menuBtn.hidden = !value; }

  connectedCallback() {
    if (!this._body) this._shell();
    if (this._hass) this._subscribe();
  }
  disconnectedCallback() {
    this._subscribed?.then((unsub) => unsub?.()).catch(() => {});
    this._subscribed = null;
  }

  _subscribe() {
    if (this._subscribed) return;
    this._subscribed = this._hass.connection.subscribeMessage((msg) => this._receive(msg), { type: "network_docs/subscribe" });
    this._subscribed.catch((err) => this._body.replaceChildren(h("div", { class: "empty" }, h("p", {}, `Verbindung fehlgeschlagen: ${err.message ?? err}`))));
  }
  _receive({ devices, networks, status, backup, switches, live, attached }) {
    this._switches = switches;
    this._live = live;
    this._attached = attached;
    this._backup = backup;
    this._restoreBtn.hidden = !backup;
    const key = JSON.stringify([devices, networks, Object.keys(live).filter((id) => live[id].state !== "missing")]);
    this._status = status;
    if (key === this._key) return this._paintStatus();
    this._key = key;
    this._data = { devices, networks };
    this._byId = new Map(devices.map((d) => [d.id, d]));
    this._netById = new Map(networks.map((n) => [n.id, n]));
    this._nets = new Set([...this._nets].filter((id) => this._netById.has(id)));
    this._render();
  }
  _call(type, data) { return this._hass.callWS({ type: `network_docs/${type}`, ...data }); }

  /* ---- frame ---- */
  _shell() {
    this._menuBtn = h("button", { class: "icon", "aria-label": "Seitenleiste öffnen", onclick: () => this.dispatchEvent(new Event("hass-toggle-menu", { bubbles: true, composed: true })) }, icon("mdi:menu"));
    this._menuBtn.hidden = !this._narrow;
    this._sum = h("div", { class: "sum" });
    this._pop = h("div", { class: "pop", hidden: true },
      h("button", { onclick: () => this._checkNow() }, icon("mdi:refresh"), "Status jetzt prüfen"),
      h("button", { onclick: () => this._file.click() }, icon("mdi:file-upload-outline"), "Datei importieren"),
      h("button", { onclick: () => this._export() }, icon("mdi:file-download-outline"), "Als Datei sichern"),
      this._restoreBtn = h("button", { hidden: true, onclick: () => this._restore() }, icon("mdi:backup-restore"), "Stand vor dem Import"));
    this._file = h("input", { type: "file", accept: ".json,.yaml,.yml", hidden: true, onchange: () => this._import() });
    this._segs = VIEWS.map(([id, label, ic]) => h("button", { "data-view": id, onclick: () => { this._view = id; this._render(); } }, icon(ic), label));
    this._netBar = h("div", { class: "nets" });
    this._body = h("main");
    this._layer = h("div");
    const more = h("button", { class: "icon", "aria-label": "Weitere Aktionen", onclick: (e) => { e.stopPropagation(); this._pop.hidden = !this._pop.hidden; } }, icon("mdi:dots-vertical"));
    this.shadowRoot.replaceChildren(h("style", {}, CSS),
      h("header", {}, this._menuBtn, h("h1", {}, "Netzwerk"), this._sum, h("div", { class: "grow" }),
        h("button", { class: "btn main new", "aria-label": "Gerät hinzufügen", onclick: () => this._editDevice({}) }, icon("mdi:plus"), h("span", {}, "Gerät")), h("div", { class: "menu" }, more, this._pop)),
      h("div", { class: "bar" }, h("div", { class: "seg" }, this._segs),
        h("input", { class: "search", type: "search", placeholder: "Name, IP, MAC oder Notiz suchen", "aria-label": "Suchen", oninput: (e) => { this._query = e.target.value; this._renderBody(); } })),
      this._netBar, this._body, this._layer, this._file);
    this.shadowRoot.addEventListener("click", () => { this._pop.hidden = true; });
  }

  _render() {
    if (!this._data) return;
    for (const b of this._segs) b.setAttribute("aria-pressed", String(b.dataset.view === this._view));
    this._netBar.replaceChildren(...this._data.networks.map((n) => h("div", { class: "net", vars: { "--c": n.color }, "data-on": String(this._nets.has(n.id)) },
      h("button", { "aria-pressed": String(this._nets.has(n.id)), title: n.note || `${n.name} filtern`, onclick: () => { this._nets.has(n.id) ? this._nets.delete(n.id) : this._nets.add(n.id); this._render(); } }, h("i", { class: "sq" }), n.name, n.vlan != null && h("small", {}, `VLAN ${n.vlan}`)),
      h("button", { "aria-label": `${n.name} bearbeiten`, title: "Bearbeiten", onclick: () => this._editNetwork(n) }, icon("mdi:pencil-outline")))),
      h("button", { class: "add", onclick: () => this._editNetwork({}) }, icon("mdi:plus"), "Netz"));
    this._renderBody();
  }
  _renderBody() {
    if (!this._data) return;
    const view = { map: () => this._mapView(), list: () => this._listView(), links: () => this._linksView() }[this._view];
    this._body.replaceChildren(...(this._data.devices.length ? view() : [this._emptyView()]));
    this._paintStatus();
  }
  _emptyView() {
    return h("div", { class: "empty" }, icon("mdi:lan"), h("p", {}, "Noch keine Geräte. Leg dein erstes Gerät an, am besten den Router, oder importiere eine vorhandene Liste."),
      h("button", { class: "btn main", onclick: () => this._editDevice({ type: "router" }) }, icon("mdi:plus"), "Erstes Gerät"), h("button", { class: "btn line", onclick: () => this._file.click() }, icon("mdi:file-upload-outline"), "Importieren"));
  }

  /* ---- status ---- */
  _state(d) {
    if (d.monitor === "off") return ["", "Wird nicht überwacht"];
    if (d.monitor === "entity") {
      const s = this._hass.states[d.entity]?.state;
      return ON.has(s) ? ["on", "Online"] : OFF.has(s) ? ["off", "Offline"] : ["", "Status unbekannt"];
    }
    const s = this._status[d.id];
    if (!s) return ["", d.ip || d.url ? "Wird geprüft" : "Keine IP hinterlegt"];
    return s.online ? ["on", "Online"] : ["off", s.last_seen ? `Offline, zuletzt gesehen ${new Date(s.last_seen).toLocaleString("de")}` : "Nicht erreichbar"];
  }
  _paintDot(el, d) { const [cls, text] = this._state(d); el.className = `dot ${cls}`; el.title = text; el.setAttribute("aria-label", text); }
  _dot(d) { const el = h("i", { role: "img", "data-dot": d.id }); this._paintDot(el, d); return el; }
  _paintStatus() {
    if (!this._data) return;
    this.shadowRoot.querySelectorAll("[data-dot]").forEach((el) => { const d = this._byId.get(el.dataset.dot); if (d) this._paintDot(el, d); });
    const states = this._data.devices.map((d) => this._state(d)[0]);
    const count = (s) => states.filter((x) => x === s).length;
    this._sum.replaceChildren(...[["on", "online"], ["off", "offline"], ["", "ohne Status"]].filter(([s]) => count(s)).map(([s, t]) => h("span", {}, h("i", { class: `dot ${s}` }), `${count(s)} ${t}`)));
    const odd = this._data.devices.filter((d) => this._diffs(d.id).length), total = odd.reduce((n, d) => n + this._diffs(d.id).length, this._attachDiffs().length);
    if (total) this._sum.append(h("button", { class: "bad", onclick: () => this._showPorts(odd.map((d) => d.id), true) }, icon("mdi:alert-outline"), total === 1 ? "1 Abweichung" : `${total} Abweichungen`));
    this._paintLive();
  }

  /* ---- live ports of linked switches ---- */
  _hasPorts(id) { return (this._live[id]?.state ?? "missing") !== "missing"; }
  /** Entities by Home Assistant device, without hidden ones. */
  _entitiesOf(haDevice) {
    if (this._entitySource !== this._hass.entities) {
      this._entitySource = this._hass.entities;
      this._entityMap = Map.groupBy ? Map.groupBy(Object.values(this._entitySource), (e) => e.device_id) : Object.values(this._entitySource).reduce((m, e) => m.set(e.device_id, [...(m.get(e.device_id) ?? []), e]), new Map());
    }
    return haDevice ? (this._entityMap.get(haDevice) ?? []).filter((e) => !e.hidden && this._hass.states[e.entity_id]) : [];
  }
  _linkedStates() { return this._data.devices.flatMap((d) => this._entitiesOf(d.ha_device).map((e) => e.entity_id)); }
  _haName(id) { const x = this._hass.devices?.[id]; return x ? x.name_by_user || x.name || x.model || id : ""; }
  _entityName(id, haDevice) {
    const name = this._hass.states[id].attributes.friendly_name ?? id, prefix = this._haName(haDevice);
    return (prefix && name.startsWith(`${prefix} `) ? name.slice(prefix.length + 1) : name === prefix ? "Status" : name);
  }
  _value(s) { return this._hass.formatEntityState?.(s) ?? [s.state, s.attributes.unit_of_measurement].filter(Boolean).join(" "); }
  _summary(d) {
    return this._entitiesOf(d.ha_device).map((e) => [e, this._hass.states[e.entity_id]]).filter(([, s]) => rank(s) < 9)
      .sort(([a, s], [b, t]) => !!a.entity_category - !!b.entity_category || rank(s) - rank(t)).slice(0, 3).map(([e, s]) => `${this._entityName(e.entity_id, d.ha_device)} ${this._value(s)}`).join(" · ");
  }
  _attachDiffs() { return this._data.devices.filter((d) => this._attached[d.id]?.kind === "diff"); }
  _attachText(id) {
    const a = this._attached[id];
    const where = a.name ? ` an „${a.name}“${a.port ? `, Port ${a.port}` : ""}` : "";
    return `Laut ${a.source} ${a.wireless ? "im WLAN" : "per Kabel"}${a.ssid ? ` „${a.ssid}“` : ""}${where}`;
  }
  _sub(d) { const a = this._attached[d.id]; return [this._address(d), a?.wireless && a.ssid && `WLAN ${a.ssid}`].filter(Boolean).join(" · "); }
  _subLine(d, fallback) { return h("small", { "data-sub": d.id, "data-fallback": fallback }, this._sub(d) || fallback); }
  _odd(d) { const el = h("span", { class: "odd", "data-odd": d.id }); this._paintOdd(el); return el; }
  _paintOdd(el) {
    const id = el.dataset.odd, odd = this._attached[id]?.kind === "diff";
    el.title = odd ? this._attachText(id) : "";
    if (odd !== !!el.firstChild) el.replaceChildren(...(odd ? [icon("mdi:alert-outline")] : []));
  }
  _diffs(id) { return (this._live[id]?.findings ?? []).filter((f) => f.kind === "diff"); }
  _portsOf(d) { return (this._live[d.uplink]?.ports ?? []).filter((p) => p.devices.includes(d.id)); }
  _portText(d) { return [`Port ${d.port}`, ...new Set(this._portsOf(d).filter((p) => p.link).map((p) => speed(p.speed)).filter(Boolean))].join(" · "); }
  _portBadge(d, cls) { return h("span", { class: cls, "data-port": d.id }, this._portText(d)); }
  _square(p, findings) {
    const bad = findings.some((f) => f.kind === "diff" && f.port === p.port);
    return h("span", { class: `p${p.link ? " up" : ""}${p.enabled === false ? " no" : p.link == null ? " unk" : ""}${bad ? " diff" : ""}`, title: `Port ${p.port}: ${this._linkText(p)}` }, String(p.port));
  }
  _linkText(p) { return p.enabled === false ? "Abgeschaltet" : p.link == null ? "Verbindung unbekannt" : p.link ? speed(p.speed, true) || (p.wan ? "Internet verbunden" : "Verbunden") : "Keine Verbindung"; }
  _liveProblem(id) {
    const live = this._live[id];
    if (live?.state === "missing") return "Das verknüpfte Gerät gibt es in Home Assistant nicht mehr";
    return live?.state === "unavailable" ? "Home Assistant bekommt gerade keine Daten vom Switch" : "";
  }
  _paintStrip(el) {
    if (!this._hasPorts(el.dataset.strip)) {
      const text = this._summary(this._byId.get(el.dataset.strip) ?? {});
      el.setAttribute("aria-label", `Live-Daten: ${text || "anzeigen"}`);
      return el.replaceChildren(h("small", {}, text || "Live-Daten anzeigen"));
    }
    const id = el.dataset.strip, { ports = [], findings = [] } = this._live[id] ?? {}, problem = this._liveProblem(id), n = this._diffs(id).length;
    const up = ports.filter((p) => p.link).length;
    el.setAttribute("aria-label", `Ports von ${this._byId.get(id)?.name}: ${problem || `${up} von ${ports.length} verbunden, ${n} Abweichungen`}`);
    el.replaceChildren(...[ports.length > 0 && h("div", { class: "ports" }, ports.map((p) => this._square(p, findings))),
      problem ? h("small", {}, icon("mdi:lan-disconnect"), problem) : n > 0 && h("small", { class: "bad" }, icon("mdi:alert-outline"), n === 1 ? "1 Abweichung" : `${n} Abweichungen`)].filter(Boolean));
  }
  _strip(d) { const el = h("button", { class: "strip", "data-strip": d.id, onclick: () => this._showPorts([d.id]) }); this._paintStrip(el); return el; }
  _paintLive() {
    this.shadowRoot.querySelectorAll("[data-strip]").forEach((el) => this._paintStrip(el));
    this.shadowRoot.querySelectorAll("[data-port]").forEach((el) => { const d = this._byId.get(el.dataset.port); if (d) el.textContent = this._portText(d); });
    this.shadowRoot.querySelectorAll("[data-sub]").forEach((el) => { const d = this._byId.get(el.dataset.sub); if (d) el.textContent = this._sub(d) || el.dataset.fallback; });
    this.shadowRoot.querySelectorAll("[data-odd]").forEach((el) => this._paintOdd(el));
    this._ports?.paint();
  }
  _portRow(id, p, findings) {
    const own = this._byId.get(id), add = !p.devices.length && !p.uplink && !p.wan;
    const net = p.untagged && this._data.networks.find((n) => n.vlan === p.untagged);
    const power = p.poe_power > 0 && `${decimal(p.poe_power)} W`;
    const details = [this._linkText(p), p.link && p.full_duplex === false && "Halbduplex", p.untagged && `VLAN ${p.untagged}${net ? ` ${net.name}` : ""}`, p.tagged.length > 0 && `getaggt ${p.tagged.join(", ")}`,
      p.poe === false ? "PoE aus" : p.poe && (power ? `PoE ${power}` : "PoE an")].filter(Boolean).join(" · ");
    const who = [p.uplink && this._byId.get(own.uplink), ...p.devices.map((x) => this._byId.get(x))].filter(Boolean);
    return h("div", { class: "pr" }, this._square(p, findings), h("span", { class: "tx" }, who.map((d) => h("button", { class: "who", onclick: () => this._editDevice(d) }, d.id === own.uplink ? `${d.name} (Uplink)` : d.name)),
      !who.length && h("span", { class: "who none" }, p.wan ? "Internet" : p.link ? "Kein Gerät eingetragen" : p.link == null ? "Nichts eingetragen" : "Frei"), h("small", {}, details)),
      add && h("button", { class: "icon", "aria-label": `Gerät an Port ${p.port} eintragen`, title: "Gerät eintragen", onclick: () => this._editDevice({ uplink: id, port: String(p.port), ...(net && { network: net.id }) }) }, icon("mdi:plus")));
  }
  _entityList(d) {
    const isPort = this._hasPorts(d.id) ? /_port_\d+_|_poe(_power)?$/ : null;
    const all = this._entitiesOf(d.ha_device).filter((e) => !/^(button|update|image|event)\./.test(e.entity_id) && !isPort?.test(e.entity_id))
      .map((e) => [e, this._entityName(e.entity_id, d.ha_device)]).sort(([, a], [, b]) => a.localeCompare(b, "de", { numeric: true }));
    const box = (list) => h("div", { class: "box" }, list.map(([e, name]) => h("button", { class: "en", onclick: () => this._moreInfo(e.entity_id) }, h("span", {}, name), h("span", { class: "v" }, this._value(this._hass.states[e.entity_id])))));
    const main = all.filter(([e]) => !e.entity_category), rest = all.filter(([e]) => e.entity_category);
    if (!main.length) return rest.length ? [box(rest)] : [];
    return [box(main), rest.length > 0 && h("details", { open: this._moreOpen, ontoggle: (e) => { this._moreOpen = e.target.open; } }, h("summary", {}, rest.length === 1 ? "1 weiterer Wert" : `${rest.length} weitere Werte`), box(rest))];
  }
  async _moreInfo(entityId) {
    // The dialog of Home Assistant would open behind ours.
    this._ports?.close();
    if (this._layer.querySelector("dialog") && !(await this._leave())) return;
    this.dispatchEvent(new CustomEvent("hass-more-info", { detail: { entityId }, bubbles: true, composed: true }));
  }
  _attachRow(d) {
    const a = this._attached[d.id];
    return h("div", { class: "fd diff" }, icon("mdi:alert-outline"), h("span", {}, h("b", {}, `${d.name}: `), `${this._attachText(d.id)}, eingetragen ist „${this._byId.get(d.uplink)?.name}“${d.port !== "" ? `, Port ${d.port}` : ""}`, h("br"), h("button", { class: "btn line", onclick: () => this._editDevice(d) }, a.to ? "Prüfen und übernehmen" : "Prüfen")));
  }
  /** Shows live data and findings of the given entries and keeps them up to date. */
  _showPorts(ids, all) {
    this._ports?.close();
    const body = h("div", { class: "live" });
    const close = () => { dlg.close(); dlg.remove(); this._ports = null; };
    const dlg = h("dialog", { class: "drawer", "aria-label": "Ports", oncancel: (e) => { e.preventDefault(); close(); } }, h("form", { onsubmit: (e) => e.preventDefault() },
      h("div", { class: "dh" }, h("h1", { class: "grow" }, all ? "Abweichungen" : this._byId.get(ids[0]).name), h("button", { type: "button", class: "icon", "aria-label": "Schließen", onclick: close }, icon("mdi:close"))), body));
    let last;
    const paint = () => {
      const shown = ids.filter((id) => this._byId.get(id)?.ha_device);
      const moved = all ? this._attachDiffs() : [];
      if (!shown.length && !moved.length) return close();
      const key = JSON.stringify([this._key, shown.map((id) => [this._live[id], !all && this._entitiesOf(this._byId.get(id).ha_device).map((e) => this._value(this._hass.states[e.entity_id]))]), moved.map((d) => this._attached[d.id])]);
      if (key === last) return;
      last = key;
      body.replaceChildren(...(moved.length ? [h("section", {}, h("h2", {}, "Anschluss"), moved.map((d) => this._attachRow(d)))] : []), ...shown.map((id) => {
        const { ports = [], findings = [] } = this._live[id] ?? {}, problem = this._liveProblem(id);
        const entities = all ? [] : this._entityList(this._byId.get(id));
        return h("section", {}, all && h("h2", {}, this._byId.get(id).name), problem && h("p", {}, problem),
          findings.length > 0 && h("div", { class: "fds" }, findings.map((f) => h("div", { class: `fd ${f.kind}` }, icon(f.kind === "diff" ? "mdi:alert-outline" : "mdi:information-outline"), h("span", {}, f.port != null && h("b", {}, `Port ${f.port}: `), f.text)))),
          ports.length > 0 && h("div", { class: "box" }, ports.map((p) => this._portRow(id, p, findings))), entities,
          !all && !problem && !ports.length && !entities.length && h("p", {}, "Home Assistant liefert zu diesem Gerät keine Werte"));
      }));
      body.querySelectorAll("button").forEach((b) => { b.type = "button"; });
    };
    this._ports = { paint, close };
    paint();
    this._layer.append(dlg);
    dlg.showModal();
  }

  /* ---- views ---- */
  _address(d) { return [d.ip, d.ip && ADDRESS[d.address]].filter(Boolean).join(" · "); }
  _net(d) { return this._netById.get(d.network); }
  _match(d) {
    if (this._nets.size && !this._nets.has(d.network)) return false;
    const q = this._query.trim().toLowerCase();
    return !q || [d.name, d.ip, d.mac, d.note, d.url, ADDRESS[d.address], TYPES[d.type]?.[0], this._net(d)?.name].some((v) => String(v ?? "").toLowerCase().includes(q));
  }
  get _filtering() { return this._nets.size > 0 || this._query.trim() !== ""; }
  _icon(d, small) { return h("span", { class: `ic${small ? " s" : ""}`, vars: this._net(d) ? { "--c": this._net(d).color } : {}, title: this._net(d)?.name }, icon((TYPES[d.type] ?? TYPES.other)[1])); }

  /** Buttons cannot be dragged in every browser, so these are divs that behave like one. */
  _pressable(d) {
    return { role: "button", tabindex: "0", onclick: () => this._editDevice(d), onkeydown: (e) => {
      if ((e.key === "Enter" || e.key === " ") && e.target === e.currentTarget) { e.preventDefault(); this._editDevice(d); }
    } };
  }
  _drag(d, el) {
    const allowed = () => this._dragId && this._canHang(this._dragId, d.id);
    el.setAttribute("draggable", "true");
    el.addEventListener("dragstart", (e) => { this._dragId = d.id; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", d.name); e.stopPropagation(); });
    el.addEventListener("dragend", () => { this._dragId = null; this._clearDrop(); });
    el.addEventListener("dragover", (e) => { if (!allowed()) return; e.preventDefault(); e.stopPropagation(); this._clearDrop(); el.classList.add("drop"); });
    el.addEventListener("dragleave", () => el.classList.remove("drop"));
    el.addEventListener("drop", (e) => { e.preventDefault(); e.stopPropagation(); if (allowed()) this._move(this._dragId, d.id); });
    return el;
  }
  _clearDrop() { this.shadowRoot.querySelectorAll(".drop").forEach((el) => el.classList.remove("drop")); }
  _canHang(id, target) {
    if (this._byId.get(id)?.uplink === target) return false;
    for (let cur = target; cur; cur = this._byId.get(cur)?.uplink) if (cur === id) return false;
    return true;
  }
  async _move(id, uplink) {
    const old = this._byId.get(id);
    try {
      await this._call("save", { kind: "devices", item: { ...old, uplink, port: "" } });
      this._toast(uplink ? `${old.name} hängt jetzt an ${this._byId.get(uplink)?.name}` : `${old.name} ist jetzt ohne Verbindung`, "Rückgängig", () => this._call("save", { kind: "devices", item: old }).catch((e) => this._toast(e.message)));
    } catch (err) { this._toast(err.message); }
  }

  _chip(d) {
    return this._drag(d, h("div", { class: `chip${this._filtering && !this._match(d) ? " dim" : ""}`, ...this._pressable(d) }, this._icon(d, true),
      h("span", { class: "tx" }, h("b", {}, d.name), this._subLine(d, "Keine IP")), this._odd(d), d.port !== "" && this._portBadge(d, "port"), this._dot(d)));
  }
  _mapView() {
    const kids = new Map();
    for (const d of this._data.devices) if (d.uplink) kids.set(d.uplink, [...(kids.get(d.uplink) ?? []), d]);
    const isNode = (d) => kids.has(d.id) || this._hasPorts(d.id); // Switches need room for their ports.
    const branch = (d) => {
      const all = (kids.get(d.id) ?? []).sort(byPort), nodes = all.filter(isNode), leaves = all.filter((k) => !isNode(k));
      const top = this._drag(d, h("div", { class: `top${this._filtering && !this._match(d) ? " dim" : ""}`, ...this._pressable(d) }, this._icon(d), h("span", { class: "tx" }, h("b", {}, d.name), this._subLine(d, TYPES[d.type]?.[0])), this._odd(d), this._dot(d)));
      return h("div", { class: "branch" }, h("div", { class: "node" }, d.uplink && d.port !== "" && this._portBadge(d, "edge"), top, d.ha_device && this._live[d.id]?.state !== "missing" && this._strip(d), leaves.length > 0 && h("div", { class: "chips" }, leaves.map((k) => this._chip(k)))),
        nodes.length > 0 && h("div", { class: "kids" }, nodes.map(branch)));
    };
    const roots = this._data.devices.filter((d) => !d.uplink && isNode(d)), loose = this._data.devices.filter((d) => !d.uplink && !isNode(d)).sort(byAddress);
    const box = h("div", { class: "box loose" }, loose.map((d) => this._chip(d)), !loose.length && h("span", { class: "empty", style: "padding:10px" }, "Alles verbunden"));
    const ok = () => this._dragId && this._byId.get(this._dragId)?.uplink;
    box.addEventListener("dragover", (e) => { if (ok()) { e.preventDefault(); this._clearDrop(); box.classList.add("drop"); } });
    box.addEventListener("dragleave", () => box.classList.remove("drop"));
    box.addEventListener("drop", (e) => { e.preventDefault(); if (ok()) this._move(this._dragId, ""); });
    return [roots.length > 0 && h("div", { class: "map" }, h("div", { class: "tree" }, roots.map(branch))),
      h("section", {}, h("h2", {}, "Ohne Verbindung", h("small", {}, "Zieh ein Gerät auf ein anderes, um es dort anzuschließen")), box)].filter(Boolean);
  }
  _openLink(d, cls = "icon") { return d.url ? h("a", { class: cls, href: d.url, target: "_blank", rel: "noopener noreferrer", "aria-label": `${d.name} öffnen`, title: d.url, onclick: (e) => e.stopPropagation() }, icon("mdi:open-in-new"), cls !== "icon" && "Öffnen") : null; }
  _listView() {
    const found = this._data.devices.filter((d) => this._match(d)).sort(byAddress);
    if (!found.length) return [h("div", { class: "empty" }, h("p", {}, "Keine Treffer"))];
    return [...this._data.networks, null].map((n) => {
      const list = found.filter((d) => (this._net(d) ?? null) === n);
      return list.length > 0 && h("section", { style: "margin:0 0 24px" }, h("h2", { vars: { "--c": n?.color ?? "#999" } }, h("i", { class: "sq" }), n?.name ?? "Ohne Netz", h("small", {}, [n?.vlan != null && `VLAN ${n.vlan}`, n?.subnet, n?.note].filter(Boolean).join(" · "))),
        h("div", { class: "box" }, list.map((d) => h("div", { class: "row", ...this._pressable(d) },
          this._dot(d), this._icon(d, true), h("span", { class: "ip" }, d.ip || "–", ADDRESS[d.address] && h("small", {}, ADDRESS[d.address])), h("span", { class: "tx" }, h("b", {}, d.name), d.note && h("small", {}, d.note)), h("span", { class: "mu" }, this._byId.has(d.uplink) ? `an ${this._byId.get(d.uplink).name}${d.port !== "" ? `, Port ${d.port}` : ""}` : d.mac), this._openLink(d)))));
    }).filter(Boolean);
  }
  _linksView() {
    const list = this._data.devices.filter((d) => d.url && this._match(d)).sort((a, b) => a.name.localeCompare(b.name, "de"));
    return [list.length ? h("div", { class: "grid" }, list.map((d) => h("a", { class: "svc", href: d.url, target: "_blank", rel: "noopener noreferrer" }, this._icon(d), h("span", { class: "tx" }, h("b", {}, d.name), h("small", {}, d.url.replace(/^https?:\/\//, ""))), this._dot(d))))
      : h("div", { class: "empty" }, h("p", {}, "Keine Weboberflächen gefunden. Trag bei einem Gerät eine Webadresse ein, dann erscheint es hier."))];
  }

  /* ---- editing ---- */
  _field(label, control, half) { return h("label", { class: `f${half ? " half" : ""}` }, h("span", {}, label), control); }
  _select(name, value, options) { const el = h("select", { name }, options.map(([v, t]) => h("option", { value: v }, t))); el.value = value ?? ""; return el; }

  _editDevice(d) {
    const isNew = !d.id, nets = this._data.networks;
    const input = (name, props) => h("input", { name, value: String(d[name] ?? ""), autocomplete: "off", ...props });
    const ip = input("ip", { placeholder: "192.168.1.10", inputmode: "decimal" });
    const net = this._select("network", d.network ?? (this._nets.size === 1 ? [...this._nets][0] : ""), [["", "Kein Netz"], ...nets.map((n) => [n.id, n.name])]);
    const free = h("button", { type: "button", class: "btn line", title: "Niedrigste Adresse, die hier noch nicht eingetragen ist", onclick: () => {
      const r = range(this._netById.get(net.value)?.subnet);
      if (!r) return this._drawerError("Wähle zuerst ein Netz mit Subnetz aus");
      const used = new Set(this._data.devices.filter((x) => x.id !== d.id).map((x) => ipToInt(x.ip)));
      for (let i = r[0] + 2; i < r[1]; i++) if (!used.has(i)) { ip.value = intToIp(i); return this._drawerError(""); }
      this._drawerError("In diesem Netz ist keine Adresse mehr frei");
    } }, "Freie IP");
    ip.addEventListener("change", () => { const n = ipToInt(ip.value.trim()), hit = nets.find((x) => { const r = range(x.subnet); return n != null && r && n >= r[0] && n <= r[1]; }); if (hit) net.value = hit.id; });
    const targets = this._data.devices.filter((x) => isNew || (x.id !== d.id && (x.id === d.uplink || this._canHang(d.id, x.id)))).sort((a, b) => a.name.localeCompare(b.name, "de"));
    const entity = this._field("Entität", h("input", { name: "entity", value: d.entity ?? "", list: "entities", autocomplete: "off", placeholder: "device_tracker.handy" }));
    const monitor = this._select("monitor", d.monitor ?? "auto", [["auto", "Automatisch prüfen (Ping)"], ["entity", "Aus einer Home-Assistant-Entität"], ["off", "Nicht überwachen"]]);
    const toggle = () => { entity.hidden = monitor.value !== "entity"; };
    monitor.addEventListener("change", toggle); toggle();
    const type = this._select("type", d.type ?? "other", Object.entries(TYPES).map(([k, [t]]) => [k, t]));
    const uplink = this._select("uplink", d.uplink, [["", "Keine Verbindung"], ...targets.map((x) => [x.id, x.name])]), port = input("port", { placeholder: "z. B. 5" });
    const mac = input("mac", { placeholder: "aa:bb:cc:dd:ee:ff" }), url = input("url", { placeholder: "http://192.168.1.10", inputmode: "url" }), name = input("name", { required: true, placeholder: "z. B. Drucker" });
    const ownPort = this._field("Eigener Port, der dorthin führt", input("uplink_port", { placeholder: "z. B. 8" }));
    const link = h("input", { type: "hidden", name: "ha_device", value: d.ha_device ?? "" }), linkText = h("span", { class: "tx" });
    const paintLink = () => {
      const x = this._hass.devices?.[link.value];
      linkText.replaceChildren(h("b", {}, !link.value ? "Nicht verknüpft" : x ? this._haName(link.value) : "Nicht mehr in Home Assistant"), h("small", {}, x ? [x.manufacturer, x.model].filter(Boolean).join(" · ") : ""));
      ownPort.hidden = !this._switches.includes(link.value) || !uplink.value;
    };
    uplink.addEventListener("change", paintLink);
    paintLink();
    const linkField = h("div", { class: "f" , style: "grid-column:1/-1" }, h("span", {}, "Gerät in Home Assistant"), link, h("button", { type: "button", class: "pick", onclick: async () => {
      const found = await this._pickDevice({ id: d.id, current: link.value, mac: mac.value, ip: ip.value });
      if (found == null) return;
      link.value = found;
      const x = this._hass.devices[found];
      if (x) { // Fill in what is still empty.
        const known = this._addressOf(x);
        for (const [el, value] of [[name, this._haName(found)], [mac, known.mac], [url, /^https?:/.test(x.configuration_url ?? "") && x.configuration_url]]) if (!el.value && value) el.value = value;
        if (!ip.value && known.ip) { ip.value = known.ip; ip.dispatchEvent(new Event("change")); }
      }
      paintLink();
    } }, linkText, icon("mdi:magnify")));
    const seen = this._attached[d.id];
    const seenBox = seen && h("div", { class: "seen" }, h("span", {}, this._attachText(d.id)), seen.to && (seen.kind || !d.uplink) && h("button", { type: "button", class: "btn line", onclick: (e) => {
      if (seen.to !== uplink.value) port.value = "";
      uplink.value = seen.to;
      if (seen.port) port.value = String(seen.port);
      e.currentTarget.remove();
      paintLink();
    } }, "Übernehmen"));
    const entities = Object.keys(this._hass.states).filter((e) => /^(binary_sensor|device_tracker|person|switch|light)\./.test(e)).sort();
    this._drawer({ kind: "devices", item: d, title: isNew ? "Neues Gerät" : d.name, lead: isNew ? null : [this._dot(d), d.ha_device && !this._ports && h("button", { type: "button", class: "icon", "aria-label": "Live-Daten anzeigen", title: "Live-Daten anzeigen", onclick: () => this._showPorts([d.id]) }, icon("mdi:chart-box-outline")), this._openLink(d, "btn line")], fields: [
      this._field("Name", name),
      this._field("Art", type, true), this._field("Netz", net, true), linkField,
      h("div", { class: "f", style: "grid-column:1/-1" }, h("span", {}, "IP-Adresse"), h("div", { class: "with" }, ip, free)),
      this._field("IP-Vergabe", this._select("address", d.address, [["", "Nicht angegeben"], ["dhcp", "DHCP"], ["static", "Fest"]])),
      this._field("Webadresse", url),
      this._field("Angeschlossen an", uplink, true), this._field("Port dort", port, true), ownPort, seenBox,
      this._field("MAC-Adresse", mac), this._field("Online-Status", monitor), entity,
      this._field("Notiz", h("textarea", { name: "note", value: d.note ?? "" })),
      h("datalist", { id: "entities" }, entities.map((v) => h("option", { value: v }))),
    ], remove: `„${d.name}“ löschen? Angeschlossene Geräte rücken eine Ebene nach oben.` });
    ip.setAttribute("aria-label", "IP-Adresse");
  }
  _addressOf(x) {
    const states = this._entitiesOf(x.id).map((e) => this._hass.states[e.entity_id].attributes);
    let host;
    try { host = new URL(x.configuration_url).hostname; } catch { /* none or homeassistant:// */ }
    return { mac: x.connections?.find(([kind]) => kind === "mac")?.[1], ip: [host, ...states.map((a) => a.ip)].find((v) => ipToInt(v) != null) };
  }
  /** Lets the user choose a device of Home Assistant. Returns its id, "" for none or null if cancelled. */
  _pickDevice({ id, current, mac, ip }) {
    const taken = new Set(this._data.devices.filter((x) => x.id !== id).map((x) => x.ha_device)), clean = (v) => String(v ?? "").toLowerCase().replace(/[^0-9a-f]/g, "");
    const list = Object.values(this._hass.devices ?? {}).filter((x) => x.entry_type !== "service" && !x.disabled_by && !taken.has(x.id)).map((x) => {
      const known = this._addressOf(x), same = (clean(mac) && clean(known.mac) === clean(mac)) || (ip.trim() && known.ip === ip.trim());
      return { id: x.id, name: this._haName(x.id), same, text: [same && "gleiche Adresse", x.manufacturer, x.model, this._switches.includes(x.id) && "mit Ports", known.ip].filter(Boolean).join(" · "), find: [x.name, known.mac, known.ip, x.manufacturer, x.model, this._haName(x.id)].join(" ").toLowerCase() };
    }).sort((a, b) => b.same - a.same || a.name.localeCompare(b.name, "de"));
    return new Promise((resolve) => {
      const done = (value) => { dlg.close(); dlg.remove(); resolve(value); };
      const row = (value, name, text) => h("button", { type: "button", class: "en", "aria-current": value === current && "true", onclick: () => done(value) }, h("span", { class: "tx" }, h("b", {}, name), h("small", {}, text)), value === current && icon("mdi:check"));
      const box = h("div", { class: "box" }), more = h("p");
      const paint = () => {
        const q = search.value.trim().toLowerCase(), hits = list.filter((x) => q.split(/\s+/).every((w) => x.find.includes(w)));
        box.replaceChildren(...(q ? [] : [row("", "Nicht verknüpft", "")]), ...hits.slice(0, 60).map((x) => row(x.id, x.name, x.text)));
        more.textContent = !hits.length ? "Keine Treffer" : hits.length > 60 ? `${hits.length - 60} weitere, bitte suchen` : "";
      };
      const search = h("input", { class: "search", type: "search", placeholder: "Name, IP, MAC oder Hersteller suchen", "aria-label": "Gerät suchen", style: "width:100%;max-width:none;flex:none;margin-bottom:12px", oninput: paint });
      const dlg = h("dialog", { class: "drawer", "aria-label": "Gerät in Home Assistant", oncancel: (e) => { e.preventDefault(); done(null); } }, h("form", { onsubmit: (e) => e.preventDefault() },
        h("div", { class: "dh" }, h("h1", { class: "grow" }, "Gerät in Home Assistant"), h("button", { type: "button", class: "icon", "aria-label": "Schließen", onclick: () => done(null) }, icon("mdi:close"))), h("div", { class: "live" }, search, box, more)));
      paint();
      this._layer.append(dlg);
      dlg.showModal();
    });
  }
  _editNetwork(n) {
    const input = (name, props) => h("input", { name, value: String(n[name] ?? ""), autocomplete: "off", ...props });
    const color = n.color ?? COLORS[this._data.networks.length % COLORS.length];
    this._drawer({ kind: "networks", item: n, title: n.id ? n.name : "Neues Netz", fields: [
      this._field("Name", input("name", { required: true, placeholder: "z. B. IoT" })), this._field("VLAN-ID", input("vlan", { inputmode: "numeric", placeholder: "z. B. 20" }), true), this._field("Farbe", h("input", { type: "color", name: "color", value: color }), true),
      this._field("Subnetz", input("subnet", { placeholder: "192.168.20.0/24" })), this._field("Notiz", h("textarea", { name: "note", value: n.note ?? "" })),
    ], remove: `Netz „${n.name}“ löschen? Die Geräte bleiben erhalten und stehen dann ohne Netz da.` });
  }

  _drawerError(text) { const el = [...this._layer.querySelectorAll(".err")].at(-1); if (el) { el.textContent = text; if (text) el.scrollIntoView({ block: "nearest" }); } }
  _drawer({ kind, item, title, lead, fields, remove }) {
    const values = () => Object.fromEntries(new FormData(form));
    const close = () => { dlg.close(); dlg.remove(); };
    const tryClose = async () => {
      if (JSON.stringify(values()) !== before && !(await this._ask("Änderungen verwerfen?", "Verwerfen"))) return false;
      close();
      return true;
    };
    const save = h("button", { class: "btn main", type: "submit" }, "Speichern");
    const form = h("form", { onsubmit: async (e) => {
      e.preventDefault();
      save.disabled = true;
      this._drawerError("");
      try {
        const { id } = await this._call("save", { kind, item: { ...item, ...values() } });
        close();
        this._toast(item.id === id ? "Gespeichert" : `${values().name} angelegt`);
      } catch (err) { this._drawerError(err.message ?? "Speichern fehlgeschlagen"); }
      save.disabled = false;
    } }, h("div", { class: "dh" }, h("h1", { class: "grow" }, title), lead, h("button", { type: "button", class: "icon", "aria-label": "Schließen", onclick: tryClose }, icon("mdi:close"))),
      h("div", { class: "db" }, h("div", { class: "err", role: "alert" }), fields),
      h("div", { class: "df" }, item.id && h("button", { type: "button", class: "btn bad", onclick: async () => {
        if (!(await this._ask(remove, "Löschen", true))) return;
        const undo = this._undoDelete(kind, item.id);
        try { await this._call("delete", { kind, item_id: item.id }); close(); this._toast("Gelöscht", "Rückgängig", undo); } catch (err) { this._drawerError(err.message); }
      } }, icon("mdi:delete-outline"), "Löschen"), h("span", { class: "grow" }), save));
    const dlg = h("dialog", { class: "drawer", "aria-label": title, oncancel: (e) => { e.preventDefault(); tryClose(); } }, form);
    this._layer.append(dlg);
    const before = JSON.stringify(values());
    this._leave = tryClose;
    dlg.showModal();
    if (!item.id) form.elements.name.focus();
  }
  /** Remembers an item and what refers to it. The returned function puts both back. */
  _undoDelete(kind, id) {
    const old = (kind === "devices" ? this._byId : this._netById).get(id);
    const refs = this._data.devices.filter((d) => (kind === "devices" ? d.uplink : d.network) === id);
    return async () => {
      try {
        await this._call("save", { kind, item: old });
        for (const ref of refs) {
          const now = this._byId.get(ref.id);
          // Leave devices alone that were changed or deleted in the meantime.
          if (!now || (kind === "devices" ? now.uplink !== old.uplink : now.network !== "")) continue;
          await this._call("save", { kind: "devices", item: kind === "devices" ? { ...now, uplink: id, port: ref.port } : { ...now, network: id } });
        }
      } catch (err) { this._toast(err.message ?? "Rückgängig fehlgeschlagen"); }
    };
  }
  _ask(text, label, bad) {
    return new Promise((resolve) => {
      const done = (value) => { dlg.close(); dlg.remove(); resolve(value); };
      const dlg = h("dialog", { class: "ask", oncancel: (e) => { e.preventDefault(); done(false); } }, h("p", {}, text), h("div", {}, h("button", { class: "btn", onclick: () => done(false) }, "Abbrechen"), h("button", { class: `btn ${bad ? "line bad" : "main"}`, onclick: () => done(true) }, label)));
      this._layer.append(dlg);
      dlg.showModal();
    });
  }
  _toast(text, action, onaction) {
    this._toastEl?.remove();
    clearTimeout(this._toastTimer);
    this._toastEl = h("div", { class: "toast", role: "status" }, text, action && h("button", { onclick: () => { this._toastEl.remove(); onaction(); } }, action));
    this._layer.append(this._toastEl);
    this._toastTimer = setTimeout(() => this._toastEl.remove(), action ? 8000 : 3500);
  }

  async _checkNow() { try { await this._call("check"); this._toast("Prüfung gestartet"); } catch (err) { this._toast(err.message); } }
  async _import() {
    const file = this._file.files[0];
    if (!file) return;
    const text = await file.text();
    this._file.value = "";
    if (this._data.devices.length && !(await this._ask(`Alle ${this._data.devices.length} vorhandenen Geräte durch den Inhalt von „${file.name}“ ersetzen? Der jetzige Stand wird vorher gesichert.`, "Ersetzen", true))) return;
    try { const r = await this._call("import", { text }); this._toast(`${r.devices} Geräte und ${r.networks} Netze importiert`, r.undo && "Rückgängig", () => this._restore(true)); } catch (err) { this._toast(err.message ?? "Import fehlgeschlagen"); }
  }
  async _restore(sure) {
    const time = new Date(this._backup).toLocaleString("de", { dateStyle: "medium", timeStyle: "short" });
    if (!sure && !(await this._ask(`Stand vor dem Import wiederherstellen (gesichert am ${time})? Der jetzige Stand wird dafür zur neuen Sicherung.`, "Wiederherstellen"))) return;
    try { await this._call("restore"); this._toast("Wiederhergestellt"); } catch (err) { this._toast(err.message ?? "Wiederherstellen fehlgeschlagen"); }
  }
  _export() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(this._data, null, 2)], { type: "application/json" }));
    h("a", { href: url, download: `netzwerk-${new Date().toISOString().slice(0, 10)}.json` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
if (!customElements.get("network-docs-panel")) customElements.define("network-docs-panel", NetworkDocsPanel);
