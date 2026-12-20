import { readFileSync } from "node:fs";
import { connectHomeAssistant } from "./home-assistant.mjs";
import { TRV, localDay, offPeakShare, parisToDate, trvAt } from "./tariff-hours.mjs";
import { alignOnRow, hourlyIncrements, rebuildCostHistory } from "./cost-history.mjs";

const HOUR = 3600000;
const DAILY_HISTORY_END = Date.parse("2026-10-20T21:00:00Z");
const FROZEN_COUNTER_FIXED = Date.parse("2026-11-17T10:00:00Z");
const NOVEMBER = Date.parse("2026-10-31T22:00:00Z");
const DAILY_RATE = 0.75 * TRV.peak + 0.25 * TRV.off_peak;
const FEED_IN = 0.042;
const CONTRIBUTION = 58;
const GAIN = "sensor.gain_mylight_cumule";
const SAVINGS = "sensor.economie_installation_cumulee";
const FLOWS = {
  bought: "sensor.mylight_systems_consommation_reseau_sans_batterie_virtuelle",
  returned: "sensor.mylight_systems_decharge_batterie",
  green: "sensor.mylight_systems_energie_verte_solaire_direct",
  reinjected: "sensor.mylight_systems_energie_reinjectee_au_reseau",
};
const COSTS = { edf: "sensor.cout_edf_sans_batterie_cumule", bill: "sensor.facture_mylight_cumulee", withoutInstallation: "sensor.cout_edf_sans_installation_cumule" };
const DRY_RUN = process.argv.includes("--dry-run");
const { HA_URL, HA_TOKEN } = process.env;

if (!HA_URL || !HA_TOKEN) {
  console.error("HA_URL and HA_TOKEN must be set");
  process.exit(1);
}

const macro = (name) => JSON.parse(readFileSync(new URL("../config/custom_templates/mylight.jinja", import.meta.url), "utf8").match(new RegExp(`macro ${name}\\(\\)[^\\n]*\\n([\\s\\S]*?)\\{%-? endmacro`))[1]);
const tariffs = macro("ml_tariffs");
const forfaits = macro("msb_forfaits");
const baseline = macro("baseline");
const tariffAt = (t) => tariffs.filter((tariff) => tariff.from <= localDay(t)).at(-1);
const midnight = (day) => parisToDate(`${day} 00:00`);

function fixedAt(t) {
  const prorata = (yearly, from, to) => (yearly / 365.25) * Math.max(0, Math.min(to, t) - from) / (24 * HOUR);
  const forfait = forfaits.reduce((total, f, i) => total + prorata(f.monthly * 12, midnight(f.from), forfaits[i + 1] ? midnight(forfaits[i + 1].from) : t), 0);
  return forfait + prorata(CONTRIBUTION, midnight(baseline.contribution_start), t);
}

const ha = await connectHomeAssistant(HA_URL, HA_TOKEN);
const statistics = (ids, types, units = {}) =>
  ha.call({ type: "recorder/statistics_during_period", start_time: "2025-01-01T00:00:00Z", end_time: new Date().toISOString(), period: "hour", types, statistic_ids: ids, units });

const costs = await statistics(Object.values(COSTS), ["state", "sum"]);
const lasts = Object.fromEntries(Object.entries(COSTS).map(([name, id]) => [name, costs[id]?.at(-1)]));
const anchorStart = lasts.edf?.start;
if (Object.values(lasts).some((row) => row?.start !== anchorStart || row?.state == null)) throw new Error("the three cost statistics must end at the same hour with a state");
const anchor = {
  start: anchorStart,
  values: Object.fromEntries(Object.entries(lasts).map(([name, row]) => [name, row.state])),
  sums: Object.fromEntries(Object.entries(lasts).map(([name, row]) => [name, row.sum])),
};

const profit = await statistics([GAIN, SAVINGS], ["state", "sum"]);
const savings = new Map((profit[SAVINGS] ?? []).map((row) => [row.start, row.state]));
const rows = (profit[GAIN] ?? [])
  .filter((row) => row.start <= DAILY_HISTORY_END && row.state != null && savings.get(row.start) != null)
  .map((row) => ({ start: row.start, gain: row.state, savings: savings.get(row.start) }));
if (rows.at(-1)?.start !== DAILY_HISTORY_END) throw new Error(`${GAIN}: no daily history row at ${new Date(DAILY_HISTORY_END).toISOString()}`);

const flows = await statistics(Object.values(FLOWS), ["sum"], { energy: "kWh" });
const perHour = (flow, rate) => hourlyIncrements(flows[FLOWS[flow]] ?? [], rate);
const daily = (t) => (t <= DAILY_HISTORY_END ? DAILY_RATE : 0);
const live = (rate) => (t) => (t > DAILY_HISTORY_END ? rate(t) : 0);
const mlRate = (t) => { const share = offPeakShare(t); const tariff = tariffAt(t); return share * tariff.off_peak + (1 - share) * tariff.peak; };
const parts = {
  dailyEdf: [perHour("bought", daily), perHour("returned", daily)],
  edf: [perHour("bought", live(trvAt)), perHour("returned", live(trvAt))],
  bill: [perHour("bought", live(mlRate)), perHour("reinjected", live(() => -FEED_IN))],
  green: [perHour("green", live(trvAt))],
};
const total = (maps, t) => maps.reduce((sum, map) => sum + (map.get(t) ?? 0), 0);
const hourly = new Map();
for (let t = rows[0].start; t <= anchor.start; t += HOUR) {
  if (t <= DAILY_HISTORY_END) hourly.set(t, { edf: total(parts.dailyEdf, t) });
  else {
    const edf = total(parts.edf, t);
    hourly.set(t, { edf, bill: total(parts.bill, t) + fixedAt(t + HOUR) - fixedAt(t), withoutInstallation: edf + total(parts.green, t) });
  }
}

const series = rebuildCostHistory(anchor, hourly, rows);
const atEnd = (name) => series[name].find((row) => row.start === DAILY_HISTORY_END).state;
const expected = { edf: baseline.edf_panels_eur, bill: baseline.ml_energy_eur + fixedAt(DAILY_HISTORY_END + HOUR), withoutInstallation: baseline.no_panels_eur };
for (const [name, id] of Object.entries(COSTS)) {
  console.log(`${id}: ${series[name].length} rows from ${new Date(series[name][0].start).toISOString()}, live ${anchor.values[name]} EUR at ${new Date(anchor.start).toISOString()}; at the end of the daily history ${atEnd(name).toFixed(2)} EUR, baseline ${expected[name].toFixed(2)} EUR, ${(atEnd(name) - expected[name]).toFixed(2)} EUR carried by the live total`);
}

const window = (name) => series[name].filter((row) => row.start > DAILY_HISTORY_END && row.start <= FROZEN_COUNTER_FIXED);
const difference = (a, b) => window(a).map((row, i) => ({ start: row.start, value: row.state - window(b)[i].state }));
const rewrites = { ...Object.fromEntries(Object.entries(COSTS).map(([name, id]) => [id, series[name]])) };
for (const [id, points] of [[GAIN, difference("edf", "bill")], [SAVINGS, difference("withoutInstallation", "bill")]]) {
  const rowAt = (t) => profit[id].find((row) => row.start === t);
  const anchorRow = rowAt(FROZEN_COUNTER_FIXED);
  if (!anchorRow) throw new Error(`${id}: no statistics row at ${new Date(FROZEN_COUNTER_FIXED).toISOString()}`);
  rewrites[id] = alignOnRow(points, anchorRow);
  const sumAt = (rows, t) => rows.filter((row) => row.start <= t).at(-1).sum;
  const split = (rows) => [sumAt(rows, NOVEMBER) - sumAt(rows, DAILY_HISTORY_END), sumAt(rows, FROZEN_COUNTER_FIXED) - sumAt(rows, NOVEMBER)].map((eur) => eur.toFixed(2));
  const rebuilt = [rowAt(DAILY_HISTORY_END), ...rewrites[id], anchorRow];
  console.log(`${id}: ${rewrites[id].length} rows rewritten; ${split(profit[id]).join(" EUR then ")} EUR recorded before and after November 1, ${split(rebuilt).join(" EUR then ")} EUR rebuilt`);
}

if (!DRY_RUN) {
  for (const [id, rows] of Object.entries(rewrites)) {
    const stats = rows.map((row) => ({ start: new Date(row.start).toISOString(), state: row.state, sum: row.sum }));
    await ha.call({ type: "recorder/import_statistics", metadata: { has_mean: false, mean_type: 0, has_sum: true, name: null, source: "recorder", statistic_id: id, unit_of_measurement: "EUR", unit_class: null }, stats });
  }
  console.log("imported");
}
ha.close();
