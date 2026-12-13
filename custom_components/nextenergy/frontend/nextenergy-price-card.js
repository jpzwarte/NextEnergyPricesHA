/**
 * NextEnergy price card: hourly prices of today, or of tomorrow once published, from the
 * NextEnergy integration, drawn with Home Assistant's own ECharts component (ha-chart-base)
 * in the style of the Energy dashboard's "Electricity" and "Gas consumption" cards.
 *
 *   type: custom:nextenergy-price-card
 *   entity: sensor.nextenergy_current_price   # optional
 *   title: Stroomprijs                         # optional
 *   decimals: 2                                # optional, decimals of the prices
 */

const DEFAULT_ENTITY = "sensor.nextenergy_current_price";
const DEFAULT_TITLE = "Stroomprijs";

const MDI_CHEVRON_LEFT = "M15.41,16.58L10.83,12L15.41,7.41L14,6L8,12L14,18L15.41,16.58Z";
const MDI_CHEVRON_RIGHT = "M8.59,16.58L13.17,12L8.59,7.41L10,6L16,12L10,18L8.59,16.58Z";

// Relative to the day's average price.
const CHEAP_BELOW = -0.1;
const EXPENSIVE_ABOVE = 0.05;

// Series per price level: [css variable, fallback colour, legend name].
const LEVELS = {
  cheap: ["--success-color", "#43a047", "Goedkoop"],
  average: ["--energy-grid-consumption-color", "#488fc2", "Gemiddeld"],
  expensive: ["--warning-color", "#ff9800", "Duur"],
};

// Same layout as the Energy dashboard graph cards (hui-energy-usage-graph-card).
const STYLE = `
  ha-card { height: 100%; }
  .card-header {
    display: flex; justify-content: space-between; align-items: center; padding-bottom: 0;
  }
  .heading { display: flex; flex-direction: column; min-width: 0; }
  .day {
    font-size: var(--ha-font-size-m, 14px); line-height: 1.4; color: var(--secondary-text-color);
  }
  .actions { display: flex; align-items: center; gap: 2px; }
  .actions ha-icon-button { --mdc-icon-button-size: 36px; --mdc-icon-size: 20px; color: var(--secondary-text-color); }
  .chip {
    font-size: var(--ha-font-size-m, 14px); font-weight: var(--ha-font-weight-medium, 500);
    padding: var(--ha-space-1, 4px) var(--ha-space-2, 8px);
    border-radius: var(--ha-border-radius-md, 8px); border: 1px solid var(--divider-color);
    white-space: nowrap; font-variant-numeric: tabular-nums;
  }
  .content { padding: 0 16px 16px; position: relative; }
  .empty { padding: 16px 0 8px; color: var(--secondary-text-color); }
`;

let chartLoader;

/** ha-chart-base is lazy-loaded by HA; load it via a card that uses it if it isn't there yet. */
function loadChart() {
  if (customElements.get("ha-chart-base")) return Promise.resolve();
  chartLoader ??= (async () => {
    const helpers = await window.loadCardHelpers?.();
    await helpers?.createCardElement({ type: "statistics-graph", entities: [] });
    await customElements.whenDefined("ha-chart-base");
  })();
  return chartLoader;
}

class NextEnergyPriceCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._renderKey = null;
    this._showTomorrow = false;
  }

  static getStubConfig() {
    return { entity: DEFAULT_ENTITY };
  }

  setConfig(config) {
    this._config = { entity: DEFAULT_ENTITY, title: DEFAULT_TITLE, decimals: 2, ...config };
    this._renderKey = null;
    if (this._hass) this._render();
  }

  set hass(hass) {
    this._hass = hass;
    if (this._chart) this._chart.hass = hass;
    const state = hass.states[this._config.entity];
    // Re-render when the prices change, and every quarter hour to move the current-hour bar.
    const key = [state?.last_updated, state?.state, Math.floor(Date.now() / 900e3)].join("|");
    if (key !== this._renderKey) {
      this._renderKey = key;
      this._render();
    }
  }

  connectedCallback() {
    loadChart().then(() => {
      this._renderKey = null;
      if (this._hass) this.hass = this._hass;
    });
  }

  getCardSize() {
    return 5;
  }

  getGridOptions() {
    return { columns: 12, min_columns: 6, rows: 5, min_rows: 4 };
  }

  // --- data ---------------------------------------------------------------

  _prices(attribute) {
    const attrs = this._hass.states[this._config.entity]?.attributes || {};
    return (attrs[attribute] || []).map((p) => {
      const start = new Date(p.start).getTime();
      const end = p.end ? new Date(p.end).getTime() : start + 3600e3;
      return { start, end, value: Number(p.value) };
    });
  }

  _withLevels(prices) {
    if (!prices.length) return [];
    const average = prices.reduce((sum, p) => sum + p.value, 0) / prices.length;
    return prices.map((p) => {
      const delta = average ? (p.value - average) / Math.abs(average) : 0;
      const level = delta < CHEAP_BELOW ? "cheap" : delta > EXPENSIVE_ABOVE ? "expensive" : "average";
      return { ...p, average, delta, level };
    });
  }

  // --- formatting ---------------------------------------------------------

  // The card's texts are Dutch, so dates and numbers are formatted in Dutch as well.
  get _language() {
    return "nl-NL";
  }

  _number(value, decimals = this._config.decimals) {
    return value.toLocaleString(this._language, { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  }

  _euro(value, decimals) {
    return `€ ${this._number(value, decimals)}`;
  }

  _time(ms) {
    return new Date(ms).toLocaleTimeString(this._language, {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: this._hass.config?.time_zone,
    });
  }

  _day(ms) {
    return new Date(ms).toLocaleDateString(this._language, {
      weekday: "short",
      day: "numeric",
      month: "short",
      timeZone: this._hass.config?.time_zone,
    });
  }

  _percent(fraction) {
    const text = this._number(Math.abs(fraction * 100), 1);
    return `${fraction < 0 ? "−" : "+"}${text}%`;
  }

  /** A theme colour as #rrggbb, so an alpha suffix can be added like the Energy cards do. */
  _color(variable, fallback) {
    const value = getComputedStyle(this).getPropertyValue(variable).trim() || fallback;
    const ctx = (NextEnergyPriceCard._ctx ??= document.createElement("canvas").getContext("2d"));
    ctx.fillStyle = fallback;
    ctx.fillStyle = value;
    return /^#[0-9a-f]{6}$/i.test(ctx.fillStyle) ? ctx.fillStyle : fallback;
  }

  // --- rendering ----------------------------------------------------------

  _render() {
    if (!this._config || !this._hass) return;

    if (!this._card) {
      this.shadowRoot.innerHTML = `
        <style>${STYLE}</style>
        <ha-card>
          <div class="card-header">
            <div class="heading"><span class="title"></span><span class="day"></span></div>
            <div class="actions">
              <span class="chip" hidden></span>
              <ha-icon-button class="prev" label="Vandaag"></ha-icon-button>
              <ha-icon-button class="next" label="Morgen"></ha-icon-button>
            </div>
          </div>
          <div class="content"></div>
        </ha-card>`;
      this._card = this.shadowRoot.querySelector("ha-card");
      const prev = this.shadowRoot.querySelector(".prev");
      const next = this.shadowRoot.querySelector(".next");
      prev.path = MDI_CHEVRON_LEFT;
      next.path = MDI_CHEVRON_RIGHT;
      prev.addEventListener("click", () => this._switchDay(false));
      next.addEventListener("click", () => this._switchDay(true));
    }
    const root = this.shadowRoot;
    const chip = root.querySelector(".chip");
    const content = root.querySelector(".content");
    root.querySelector(".title").textContent = this._config.title;

    const state = this._hass.states[this._config.entity];
    const today = this._withLevels(this._prices("raw_today"));
    const tomorrow = this._withLevels(this._prices("raw_tomorrow"));
    // Tomorrow's prices disappear at midnight: fall back to today.
    if (!tomorrow.length) this._showTomorrow = false;
    const prices = this._showTomorrow ? tomorrow : today;

    const prev = root.querySelector(".prev");
    const next = root.querySelector(".next");
    prev.disabled = !this._showTomorrow;
    next.disabled = this._showTomorrow || !tomorrow.length;
    next.label = tomorrow.length ? "Morgen" : "Prijzen voor morgen worden rond 13:00 gepubliceerd";
    next.title = next.label;
    prev.title = prev.label;
    root.querySelector(".day").textContent = prices.length
      ? `${this._showTomorrow ? "Morgen" : "Vandaag"}, ${this._day(prices[0].start)}`
      : "";

    if (!state || !prices.length) {
      chip.hidden = true;
      this._chart = null;
      content.innerHTML = `<div class="empty">${
        state ? "Nog geen prijzen beschikbaar." : `Entiteit ${this._config.entity} niet gevonden.`
      }</div>`;
      return;
    }

    const now = Date.now();
    const current = prices.find((p) => p.start <= now && now < p.end);
    chip.hidden = false;
    if (current) {
      // Today: the current price.
      chip.textContent = `${this._euro(current.value)}/kWh`;
      chip.title =
        `Nu, ${this._time(current.start)}: ${this._percent(current.delta)} t.o.v. dag-gemiddelde ` +
        `${this._euro(current.average, 3)}`;
    } else {
      // Tomorrow: the day's average.
      chip.textContent = `gem. ${this._euro(prices[0].average, 3)}/kWh`;
      const cheapest = prices.reduce((a, b) => (b.value < a.value ? b : a));
      chip.title = `Goedkoopst: ${this._euro(cheapest.value)} om ${this._time(cheapest.start)}`;
    }

    if (!customElements.get("ha-chart-base")) return; // connectedCallback renders again once loaded.

    if (!this._chart || !this._chart.isConnected) {
      content.innerHTML = "";
      this._chart = document.createElement("ha-chart-base");
      this._chart.setAttribute("chart-type", "bar");
      content.append(this._chart);
    }
    this._chart.hass = this._hass;
    this._chart.data = this._series(prices, current);
    this._chart.options = this._options(prices);
  }

  _switchDay(tomorrow) {
    this._showTomorrow = tomorrow;
    this._render();
  }

  _series(prices, current) {
    return Object.entries(LEVELS).map(([level, [variable, fallback, name]], index) => {
      const color = this._color(variable, fallback);
      return {
        id: `price-${level}`,
        type: "bar",
        name,
        stack: "price",
        cursor: "default",
        barMaxWidth: 50,
        order: index,
        color: `${color}7F`,
        itemStyle: { borderColor: color },
        // ECharts stacks by index on a time axis, so like the Energy cards every series has a
        // point for every hour: the price in its own level's series, 0 in the others.
        data: prices.map((p) =>
          p.level === level
            ? {
                value: [(p.start + p.end) / 2, p.value, p.start],
                price: p,
                itemStyle: {
                  borderRadius: p.value < 0 ? [0, 0, 4, 4] : [4, 4, 0, 0],
                  // The current hour is drawn solid.
                  ...(p === current ? { color } : {}),
                },
              }
            : { value: [(p.start + p.end) / 2, 0, p.start], itemStyle: { borderWidth: 0 } }
        ),
      };
    });
  }

  _options(prices) {
    const decimals = this._config.decimals;
    return {
      xAxis: {
        type: "time",
        min: prices[0].start,
        max: prices[prices.length - 1].end,
      },
      yAxis: {
        type: "value",
        name: "€/kWh",
        nameGap: 2,
        nameTextStyle: { align: "left" },
        splitNumber: 5,
        splitLine: { show: true },
        axisLabel: {
          formatter: (value) => this._number(value, value === 0 ? 0 : decimals),
        },
      },
      grid: { top: 15, bottom: 0, left: 1, right: 1, containLabel: true },
      tooltip: {
        trigger: "axis",
        formatter: (params) => this._tooltip(params),
      },
      legend: {
        show: true,
        type: "custom",
        data: Object.entries(LEVELS).map(([level, [, , name]]) => ({ id: `price-${level}`, secondaryIds: [], name })),
      },
    };
  }

  /**
   * ha-chart-base renders the formatter's result with Lit, which escapes strings (HA's own cards
   * return Lit templates), so the tooltip is returned as a DOM node.
   */
  _tooltip(params) {
    const item = (Array.isArray(params) ? params : [params]).find((p) => p.data?.price);
    if (!item) return "";
    const p = item.data.price;
    const el = (tag, text, style) => {
      const node = document.createElement(tag);
      if (text) node.textContent = text;
      if (style) node.style.cssText = style;
      return node;
    };
    const marker = el(
      "span",
      "",
      "display:inline-block;margin-right:4px;border-radius:10px;width:10px;height:10px;"
    );
    marker.style.backgroundColor = item.color;
    const line = el("div");
    line.append(marker, `${item.seriesName}: `, el("b", this._euro(p.value)), "/kWh");
    const root = el("div");
    root.append(
      el("div", `${this._day(p.start)}, ${this._time(p.start)} – ${this._time(p.end)}`, "font-weight:500;margin-bottom:4px"),
      line,
      el("div", `${this._percent(p.delta)} t.o.v. dag-gemiddelde ${this._euro(p.average, 3)}`, "opacity:0.7")
    );
    return root;
  }
}

customElements.define("nextenergy-price-card", NextEnergyPriceCard);

window.customCards = window.customCards || [];
window.customCards.push({
  type: "nextenergy-price-card",
  name: "NextEnergy prijzen",
  description: "Uurprijzen van vandaag en morgen van NextEnergy.",
  preview: true,
});
