const HOUR = 3600000;
const NAMES = ["edf", "bill", "withoutInstallation"];
const round = (value) => Math.round(value * 1e4) / 1e4;

export function hourlyIncrements(rows, rateAt) {
  const hours = new Map();
  rows.forEach((row, i) => { if (i) hours.set(row.start, (row.sum - rows[i - 1].sum) * rateAt(row.start)); });
  return hours;
}

export function rebuildCostHistory(anchor, hourly, rows) {
  if (!rows.length) throw new Error("at least one gain and savings row is needed before the hourly history");
  const series = Object.fromEntries(NAMES.map((name) => [name, []]));
  const values = { ...anchor.values };
  const emit = (start) => NAMES.forEach((name) => series[name].unshift({ start, state: round(values[name]), sum: round(values[name] + anchor.sums[name] - anchor.values[name]) }));
  const junction = rows.at(-1).start;
  for (let hour = anchor.start; hour > junction; hour -= HOUR) {
    for (const name of NAMES) values[name] -= hourly.get(hour)?.[name] ?? 0;
    emit(hour - HOUR);
  }
  for (let i = rows.length - 2; i >= 0; i--) {
    const [row, next] = [rows[i], rows[i + 1]];
    let edf = 0;
    for (let hour = next.start; hour > row.start; hour -= HOUR) edf += hourly.get(hour)?.edf ?? 0;
    const bill = edf - (next.gain - row.gain);
    values.edf -= edf;
    values.bill -= bill;
    values.withoutInstallation -= next.savings - row.savings + bill;
    emit(row.start);
  }
  return series;
}

export function alignOnRow(points, anchor) {
  const end = points.find((point) => point.start === anchor.start)?.value;
  if (end == null) throw new Error(`no rebuilt value at ${new Date(anchor.start).toISOString()}`);
  return points.filter((point) => point.start < anchor.start).map((point) => {
    const state = anchor.state - (end - point.value);
    return { start: point.start, state: round(state), sum: round(state + anchor.sum - anchor.state) };
  });
}
