import { readFileSync } from "node:fs";
import { energyInWh, TO_WH } from "./energy-units.mjs";
import { connectMyLight150 } from "./mylight150.mjs";

const TIME_ZONE = "Europe/Paris";
const HOUR = 3600000;
const DAY = 86400000;
const MYLIGHT150_FIRST_HOUR = Date.parse("2026-12-17T15:00:00Z");
const ENVOY_NET = "sensor.envoy_122333060519_consommation_d_energie_nette_cumulee";
const ENVOY_PRODUCTION = "sensor.envoy_122333060519_energie_fournie_ct_de_production";
const GAP = 20 * 60000;
const ENGINE = "sensor.rentabilite_mylight_compteurs";
const TRV = { peak: 0.2142, off_peak: 0.1589 };
const FEED_IN = 0.042;
const OFF_PEAK = [["02:00", "07:00"], ["12:30", "15:30"]];
const DRY_RUN = process.argv.includes("--dry-run");
const HA_URL = process.env.HA_URL;
const HA_TOKEN = process.env.HA_TOKEN;
const SHELLY_ANNEX_URL = process.env.SHELLY_ANNEX_URL;
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const FROM = Date.parse(arg("from"));
const TO = Date.parse(arg("to"));

if (!HA_URL || !HA_TOKEN) {
  console.error("HA_URL and HA_TOKEN must be set");
  process.exit(1);
}
if (!Number.isFinite(FROM) || !Number.isFinite(TO) || FROM % HOUR || TO % HOUR || TO < FROM) {
  console.error("--from and --to must be UTC hour starts, e.g. --from=2026-11-18T07:00:00Z --to=2026-11-20T06:00:00Z");
  process.exit(1);
}
if (FROM < MYLIGHT150_FIRST_HOUR) {
  console.error(`MyLight150 history starts at ${new Date(MYLIGHT150_FIRST_HOUR).toISOString()}`);
  process.exit(1);
}

const parts = (t) =>
  Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
      .formatToParts(new Date(t))
      .map((p) => [p.type, p.value]),
  );
const localDay = (t) => { const p = parts(t); return `${p.year}-${p.month}-${p.day}`; };
const localHour = (t) => +parts(t).hour;
const nextDay = (day) => localDay(Date.parse(`${day}T12:00:00Z`) + DAY);

function parisToDate(local) {
  const [date, time] = local.split(" ");
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  const wall = Date.UTC(y, m - 1, d, hh, mm);
  let utc = wall;
  for (let i = 0; i < 2; i++) {
    const p = parts(utc);
    utc += wall - Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
  }
  return utc;
}

const dayStart = (day) => parisToDate(`${day} 00:00`);
const DAYS = [localDay(FROM)];
while (DAYS.at(-1) < localDay(TO)) DAYS.push(nextDay(DAYS.at(-1)));
const SPAN_START = dayStart(DAYS[0]);
const SPAN_END = dayStart(nextDay(DAYS.at(-1)));

if (Date.now() < SPAN_END + 3 * HOUR) {
  console.error(`wait until ${new Date(SPAN_END + 3 * HOUR).toISOString()}: MyLight150 only gives daily totals, so the last day of the window must be over and recorded`);
  process.exit(1);
}

function offPeakShare(t) {
  const start = localHour(t) * 60;
  const minutes = (hhmm) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };
  return OFF_PEAK.reduce((share, [a, b]) => share + Math.max(0, Math.min(start + 60, minutes(b)) - Math.max(start, minutes(a))) / 60, 0);
}

const tariffs = JSON.parse(readFileSync(new URL("../config/custom_templates/mylight.jinja", import.meta.url), "utf8").match(/macro ml_tariffs\(\)[^\n]*\n([\s\S]*?)\{%-? endmacro/)[1]);
const tariffAt = (t) => tariffs.filter((tariff) => tariff.from <= localDay(t)).at(-1);

async function fetchDailyTotals() {
  const get = await connectMyLight150();
  const params = { aggregation: "Days", count: DAYS.length, date: DAYS[0] };
  const [consumption, production] = await Promise.all([get("/v3/consumption", params), get("/v3/production", params)]);
  const wh = (list, type) => (list?.find((entry) => entry.type === type)?.measure?.energy ?? 0) * 1000;
  return new Map(DAYS.map((day) => {
    const used = consumption.breakdown.series.find((serie) => serie.date === day)?.value?.sources?.energies;
    const made = production.breakdown.series.find((serie) => serie.date === day)?.value?.destination;
    if (!used?.some((entry) => entry.measure)) throw new Error(`no MyLight150 consumption for ${day}`);
    return [day, {
      billed: wh(used, "grid"),
      discharge: wh(used, "virtualBattery"),
      green: wh(used, "selfConsumption"),
      charge: wh(made, "virtualBattery"),
      reinjected: wh(made, "injection"),
    }];
  }));
}

async function fetchAnnex(from, to) {
  const wh = new Map();
  let ts = from / 1000;
  while (ts && ts < (to + HOUR) / 1000) {
    const body = await (await fetch(`${SHELLY_ANNEX_URL}/rpc/EM1Data.GetData?id=0&ts=${ts}&end_ts=${(to + HOUR) / 1000 - 1}`)).json();
    for (const block of body.data ?? []) {
      block.values.forEach((values, i) => {
        const hour = Math.floor(((block.ts + i * block.period) * 1000) / HOUR) * HOUR;
        const slot = wh.get(hour) ?? { wh: 0, minutes: 0 };
        wh.set(hour, { wh: slot.wh + values[0], minutes: slot.minutes + block.period / 60 });
      });
    }
    ts = body.next_record_ts;
  }
  const short = [...wh].filter(([hour, slot]) => hour >= from && hour <= to && slot.minutes < 55);
  for (let hour = from; hour <= to; hour += HOUR) if (!wh.has(hour)) short.push([hour]);
  if (short.length) throw new Error(`Shelly annex records missing for ${short.length} hours, first ${new Date(short[0][0]).toISOString()}`);
  return new Map([...wh].map(([hour, slot]) => [hour, slot.wh]));
}

function hourlyFromStates(points, weight) {
  const hours = new Map();
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]];
    const rise = b.v - a.v;
    if (rise <= 0) continue;
    const span = [];
    for (let h = Math.floor(a.t / HOUR) * HOUR; h < b.t; h += HOUR) {
      const overlap = Math.min(h + HOUR, b.t) - Math.max(h, a.t);
      if (overlap > 0) span.push({ h, overlap, w: b.t - a.t > GAP ? weight(h) * overlap : overlap });
    }
    const total = span.reduce((s, x) => s + x.w, 0);
    for (const x of span) hours.set(x.h, (hours.get(x.h) ?? 0) + rise * (total > 0 ? x.w / total : x.overlap / (b.t - a.t)));
  }
  return hours;
}

function connect() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${HA_URL.replace(/^http/, "ws")}/api/websocket`);
    const pending = new Map();
    let id = 0;
    const call = (message) => new Promise((done, fail) => { pending.set(++id, { done, fail }); ws.send(JSON.stringify({ id, ...message })); });
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.type === "auth_required") return ws.send(JSON.stringify({ type: "auth", access_token: HA_TOKEN }));
      if (message.type === "auth_invalid") return reject(new Error("Home Assistant token rejected"));
      if (message.type === "auth_ok") return resolve({ call, close: () => ws.close() });
      const waiter = pending.get(message.id);
      if (waiter) message.success ? waiter.done(message.result) : waiter.fail(new Error(JSON.stringify(message.error)));
    };
    ws.onerror = () => reject(new Error("Home Assistant websocket error"));
  });
}

async function hourlyFromHistory(ha, id, weight) {
  const history = await ha.call({ type: "history/history_during_period", start_time: new Date(SPAN_START - 6 * HOUR).toISOString(), end_time: new Date(SPAN_END + 3 * HOUR).toISOString(), entity_ids: [id], minimal_response: false, no_attributes: false });
  const points = [];
  let stateUnit;
  for (const point of history[id] ?? []) {
    stateUnit = point.a?.unit_of_measurement ?? stateUnit;
    const value = parseFloat(point.s);
    if (!Number.isFinite(value)) continue;
    if (!TO_WH[stateUnit]) throw new Error(`${id}: unsupported history unit ${stateUnit}`);
    points.push({ t: (point.lu ?? point.lc) * 1000, v: energyInWh(value, stateUnit) });
  }
  return hourlyFromStates(points, weight);
}

function spread(budget, hours, shape) {
  const weights = hours.map((t) => Math.max(0, shape.get(t) ?? 0));
  const total = weights.reduce((s, w) => s + w, 0);
  return hours.map((t, i) => [t, budget * (total > 0 ? weights[i] / total : 1 / hours.length)]);
}

async function linkyHourly(ha, source) {
  const ids = (await ha.call({ type: "recorder/list_statistic_ids", statistic_type: "sum" })).filter((m) => m.source === source).map((m) => m.statistic_id);
  if (ids.length !== 1) return null;
  const rows = (await ha.call({ type: "recorder/statistics_during_period", start_time: new Date(FROM - HOUR).toISOString(), end_time: new Date(TO + HOUR).toISOString(), period: "hour", types: ["sum"], statistic_ids: ids, units: { energy: "Wh" } }))[ids[0]] ?? [];
  const sums = new Map(rows.map((row) => [row.start, row.sum]));
  const hours = new Map();
  for (let t = FROM; t <= TO; t += HOUR) {
    if (!sums.has(t) || !sums.has(t - HOUR)) return null;
    hours.set(t, sums.get(t) - sums.get(t - HOUR));
  }
  return hours;
}

function profitabilityCorrection(engineStates, rebuilt) {
  const truth = { ml_energy_eur: 0, edf_panels_eur: 0, no_panels_eur: 0 };
  for (let t = FROM; t <= TO; t += HOUR) {
    const [bought, returned, green, reinjected] = ["billed", "discharge", "green", "reinjected"].map((flow) => rebuilt[flow].get(t) / 1000);
    const share = offPeakShare(t);
    const tariff = tariffAt(t);
    const trv = share * TRV.off_peak + (1 - share) * TRV.peak;
    truth.ml_energy_eur += bought * (share * tariff.off_peak + (1 - share) * tariff.peak) - reinjected * FEED_IN;
    truth.edf_panels_eur += (bought + returned) * trv;
    truth.no_panels_eur += (bought + returned + green) * trv;
  }
  const at = (t) => engineStates.filter((state) => state.t <= t).at(-1);
  const [before, after] = [at(FROM), at(TO + HOUR)];
  if (!before || !after) throw new Error(`${ENGINE}: no state before ${new Date(before ? TO + HOUR : FROM).toISOString()}`);
  return Object.fromEntries(Object.entries(truth).map(([k, v]) => [k, v - (+after.a[k] - +before.a[k])]));
}

const daily = await fetchDailyTotals();
const annex = SHELLY_ANNEX_URL ? await fetchAnnex(FROM, TO) : null;
const daylight = (t) => Math.max(0, Math.cos((Math.PI * (localHour(t) + 0.5 - 13.5)) / 12));
const ha = await connect();
const shapes = { consumption: await hourlyFromHistory(ha, ENVOY_NET, () => 1), production: await hourlyFromHistory(ha, ENVOY_PRODUCTION, daylight) };
const linky = { imported: await linkyHourly(ha, "linky"), exported: await linkyHourly(ha, "linky_prod") };
const targets = [
  { id: "sensor.mylight_systems_decharge_batterie", flow: "discharge", shape: shapes.consumption },
  { id: "sensor.mylight_systems_charge_batterie", flow: "charge", shape: shapes.production },
  { id: "sensor.mylight_systems_energie_verte_solaire_direct", flow: "green", shape: shapes.production },
  { id: "sensor.mylight_systems_consommation_reseau_sans_batterie_virtuelle", flow: "billed", shape: shapes.consumption, meter: linky.imported, minus: "discharge" },
  { id: "sensor.mylight_systems_energie_reinjectee_au_reseau", flow: "reinjected", shape: shapes.production, meter: linky.exported, minus: "charge" },
  ...(annex
    ? [
        { id: "sensor.annexe_energie", wh: (t) => annex.get(t) },
        { id: "sensor.cout_annexe", eur: (t) => (annex.get(t) / 1000) * tariffAt(t).peak },
      ]
    : []),
  { id: ENVOY_PRODUCTION, wh: (t) => shapes.production.get(t) ?? 0 },
  { id: "sensor.prise_bureau_energie", weight: () => 1 },
  { id: "sensor.prise_cellier_energie", weight: () => 1 },
];
if (!annex) console.log("SHELLY_ANNEX_URL not set: annex energy and cost left as recorded");

const rebuilt = {};
const metadata = await ha.call({ type: "recorder/get_statistics_metadata", statistic_ids: targets.map((target) => target.id) });
for (const target of targets) {
  const unit = metadata.find((m) => m.statistic_id === target.id)?.statistics_unit_of_measurement;
  if (!unit && target.flow) throw new Error(`${target.id}: no statistics`);
  if (!unit) continue;
  const rows = (await ha.call({ type: "recorder/statistics_during_period", start_time: new Date(SPAN_START - HOUR).toISOString(), end_time: new Date(SPAN_END).toISOString(), period: "hour", types: ["sum", "state"], statistic_ids: [target.id], units: TO_WH[unit] ? { energy: unit } : {} }))[target.id] ?? [];
  const base = rows.find((row) => row.start === FROM - HOUR);
  const end = rows.find((row) => row.start === TO);
  if (!base || !end) {
    if (target.flow) throw new Error(`${target.id}: no statistics row at ${new Date(base ? TO : FROM - HOUR).toISOString()}`);
    console.log(`${target.id}: no statistics row at ${new Date(base ? TO : FROM - HOUR).toISOString()}, skipped`);
    continue;
  }
  let perHour;
  if (target.meter) {
    const hours = new Map([...target.meter].map(([t, wh]) => [t, Math.max(0, wh - rebuilt[target.minus].get(t))]));
    console.log(`${target.id}: hours from the Linky meter`);
    rebuilt[target.flow] = hours;
    perHour = (t) => hours.get(t) / TO_WH[unit];
  } else if (target.flow) {
    if ("meter" in target) console.log(`${target.id}: Linky curve incomplete over the window, MyLight150 daily totals spread along the Envoy`);
    const sumAt = (t) => rows.filter((row) => row.start <= t).at(-1)?.sum ?? 0;
    const hours = new Map();
    for (const day of DAYS) {
      const inside = [];
      for (let t = Math.max(FROM, dayStart(day)); t <= TO && t < dayStart(nextDay(day)); t += HOUR) inside.push(t);
      const first = Math.max(dayStart(day), MYLIGHT150_FIRST_HOUR);
      const before = inside[0] > first ? sumAt(inside[0] - HOUR) - sumAt(first - HOUR) : 0;
      const after = sumAt(dayStart(nextDay(day)) - HOUR) - sumAt(inside.at(-1));
      const budget = daily.get(day)[target.flow] - (before + after) * TO_WH[unit];
      if (budget < -1) throw new Error(`${target.id}: ${day} recorded ${((before + after) * TO_WH[unit] / 1000).toFixed(3)} kWh outside the window, more than the MyLight150 daily total`);
      for (const [t, wh] of spread(Math.max(0, budget), inside, target.shape)) hours.set(t, wh);
    }
    rebuilt[target.flow] = hours;
    perHour = (t) => hours.get(t) / TO_WH[unit];
  } else if (target.weight) {
    const wh = await hourlyFromHistory(ha, target.id, target.weight);
    perHour = (t) => (wh.get(t) ?? 0) / TO_WH[unit];
  } else if (target.eur) perHour = target.eur;
  else perHour = (t) => target.wh(t) / TO_WH[unit];
  let sum = base.sum;
  const stats = [];
  for (let t = FROM; t <= TO; t += HOUR) {
    sum += perHour(t);
    const old = rows.find((row) => row.start === t);
    stats.push({ start: new Date(t).toISOString(), sum: Math.round(sum * 1e6) / 1e6, ...(old?.state != null ? { state: old.state } : {}) });
  }
  const adjustment = Math.round((sum - end.sum) * 1e6) / 1e6;
  console.log(`${target.id}: ${(sum - base.sum).toFixed(3)} ${unit} over the window (recorded ${(end.sum - base.sum).toFixed(3)}), ${adjustment} ${unit} carried to the following hours`);
  if (DRY_RUN) continue;
  await ha.call({ type: "recorder/import_statistics", metadata: { has_mean: false, mean_type: 0, has_sum: true, name: null, source: "recorder", statistic_id: target.id, unit_of_measurement: unit, unit_class: TO_WH[unit] ? "energy" : null }, stats });
  if (adjustment) await ha.call({ type: "recorder/adjust_sum_statistics", statistic_id: target.id, start_time: new Date(TO + HOUR).toISOString(), adjustment, adjustment_unit_of_measurement: unit });
}

const engine = await ha.call({ type: "history/history_during_period", start_time: new Date(FROM - 2 * DAY).toISOString(), end_time: new Date(TO + 2 * HOUR).toISOString(), entity_ids: [ENGINE], minimal_response: false, no_attributes: false });
let attributes = {};
const engineStates = (engine[ENGINE] ?? []).map((p) => ({ t: (p.lu ?? p.lc) * 1000, a: (attributes = { ...attributes, ...(p.a ?? {}) }) }));
const correction = profitabilityCorrection(engineStates, rebuilt);
if (Object.values(correction).some((v) => Math.abs(v) > 0.00005)) {
  console.log(`profitability: add once to ${ENGINE} attributes ${Object.entries(correction).map(([k, v]) => `${k} ${v >= 0 ? "+" : ""}${v.toFixed(4)}`).join(", ")} (gain ${(correction.edf_panels_eur - correction.ml_energy_eur).toFixed(2)} EUR, savings ${(correction.no_panels_eur - correction.ml_energy_eur).toFixed(2)} EUR)`);
} else console.log("profitability: nothing missed");
ha.close();
