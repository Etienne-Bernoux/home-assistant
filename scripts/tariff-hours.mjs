export const TIME_ZONE = "Europe/Paris";
export const TRV = { peak: 0.2142, off_peak: 0.1589 };
const OFF_PEAK = [["02:00", "07:00"], ["12:30", "15:30"]];

export const parts = (t) =>
  Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
      .formatToParts(new Date(t))
      .map((p) => [p.type, p.value]),
  );

export function offPeakShare(t) {
  const start = +parts(t).hour * 60;
  const minutes = (hhmm) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };
  return OFF_PEAK.reduce((share, [a, b]) => share + Math.max(0, Math.min(start + 60, minutes(b)) - Math.max(start, minutes(a))) / 60, 0);
}

export function trvAt(t) {
  const share = offPeakShare(t);
  return share * TRV.off_peak + (1 - share) * TRV.peak;
}

export const localDay = (t) => { const p = parts(t); return `${p.year}-${p.month}-${p.day}`; };

export function parisToDate(local) {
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
