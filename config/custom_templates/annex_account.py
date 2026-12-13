import json
import re
import sqlite3
import sys
from contextlib import closing
from datetime import date, datetime, time, timedelta
from decimal import Decimal as D, ROUND_HALF_UP
from pathlib import Path
from urllib.parse import unquote
from zoneinfo import ZoneInfo


ROOT = Path("/config")
PRIVATE = ROOT / "enablebanking"
ZONE = ZoneInfo("Europe/Paris")


def money(value):
    return value.quantize(D("0.01"), rounding=ROUND_HALF_UP)


def read_db(path):
    return sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, timeout=5)


def transfers(settings):
    matched = []
    for path in PRIVATE.glob("*.db"):
        with closing(read_db(path)) as db:
            accounts = db.execute("SELECT hash FROM accounts WHERE iban LIKE ?", ("%" + settings["suffix"],)).fetchall()
            for (account,) in accounts:
                rows = db.execute("""
                    SELECT effective_date, amount_text, remittance, counterparty FROM transactions
                    WHERE account_hash=? AND status!='PDNG' AND amount>0 AND currency='EUR'
                      AND effective_date>=? ORDER BY effective_date, id
                """, (account, settings["opening"]))
                matched.append([(day, abs(D(amount))) for day, amount, label, sender in rows
                                if re.search(settings["sender"], (label or "").upper() + " " + (sender or "").upper())
                                and re.search(r"\bVIR(?:EMENT)?\b", (label or "").upper())])
    if len(matched) != 1:
        raise ValueError("Expected one linked account")
    return matched[0]


def peak(rates, start, end):
    previous = [r for r in rates if r["from"] <= start][-1]
    return max(D(str(r["peak"])) for r in [previous] + [r for r in rates if start < r["from"] <= end])


def hourly_index(day):
    cutoff = datetime.combine(date.fromisoformat(day) + timedelta(days=1), time.min, ZONE).timestamp()
    with closing(read_db(ROOT / "home-assistant_v2.db")) as db:
        row = db.execute("""
            SELECT s.state FROM statistics s JOIN statistics_meta m ON m.id=s.metadata_id
            WHERE m.statistic_id='sensor.annexe_energie' AND s.start_ts < ? AND s.state IS NOT NULL
            ORDER BY s.start_ts DESC LIMIT 1
        """, (cutoff,)).fetchone()
    if not row:
        raise ValueError("Missing historical Shelly reading for " + day)
    return D(str(row[0]))


def month_start(day, offset=0):
    month = day.year * 12 + day.month - 1 + offset
    year, index = divmod(month, 12)
    return date(year, index + 1, 1)


def closing_indices(first, today):
    first_day = date.fromisoformat(first)
    current_month = month_start(date.fromisoformat(today))
    month = month_start(first_day)
    indices = {}
    with closing(read_db(ROOT / "home-assistant_v2.db")) as db:
        while month < current_month:
            following = month_start(month, 1)
            start = datetime.combine(max(month, first_day), time.min, ZONE).timestamp()
            end = datetime.combine(following, time.min, ZONE).timestamp()
            row = db.execute("""
                SELECT s.start_ts, s.state FROM statistics s
                JOIN statistics_meta m ON m.id=s.metadata_id
                WHERE m.statistic_id='sensor.annexe_energie' AND s.start_ts>=? AND s.start_ts<?
                  AND s.state IS NOT NULL ORDER BY s.start_ts DESC LIMIT 1
            """, (start, end)).fetchone()
            if row:
                day = datetime.fromtimestamp(row[0], ZONE).date().isoformat()
                indices[day] = D(str(row[1]))
            month = following
    return indices


def readings(settings, timestamp, meter, shelly):
    with closing(sqlite3.connect(PRIVATE / "annex_readings.sqlite")) as db:
        db.execute("CREATE TABLE IF NOT EXISTS readings (stamp TEXT PRIMARY KEY, meter TEXT, shelly TEXT)")
        if timestamp not in ("unknown", "unavailable", "none"):
            stamp = datetime.fromisoformat(timestamp).astimezone(ZONE).isoformat()
            if D(meter) > 0 and D(shelly) >= 0:
                with db:
                    db.execute("INSERT OR IGNORE INTO readings VALUES (?,?,?)", (stamp, meter, shelly))
        records = [settings["reference"]] + db.execute("SELECT stamp,meter,shelly FROM readings ORDER BY stamp").fetchall()
    return [(stamp[:10], D(m), D(s)) for stamp, m, s in records]


def calculate(settings, anchors, payments, rates, today, live):
    start = settings["opening"]
    last_meter = D(settings["opening_index"])
    power = D(settings["electricity"])
    loan = D(settings["loan"])
    last_shelly = None
    estimated = D(0)
    first = month_start(date.fromisoformat(today), -11).isoformat()
    history = {}
    paid = {}
    for day, amount in payments:
        if first <= day <= today:
            month = day[:7]
            paid[month] = paid.get(month, D(0)) + amount

    def snapshot(day):
        if day >= first:
            month = day[:7]
            history[month] = dict(month=month, date=day, total=float(money(power + loan)),
                                  electricity=float(money(power)), loan=float(money(loan)),
                                  paid=float(money(paid.get(month, D(0)))))

    snapshot(start)
    events = [(day, 0, (m, s)) for day, m, s in anchors]
    events += [(day, 1, amount) for day, amount in payments if start < day <= today]
    indices = closing_indices(max(first, anchors[0][0]), today)
    events += [(day, 2, index) for day, index in indices.items()]
    events.append((today, 2, None))
    for day, kind, value in sorted(events, key=lambda event: event[:2]):
        rate = peak(rates, start, day)
        if kind == 0:
            meter, shelly = value
            if meter < last_meter:
                raise ValueError("Physical meter below last reading")
            power += money((meter - last_meter) * rate) - estimated
            start, last_meter, last_shelly, estimated = day, meter, shelly, D(0)
        else:
            if last_shelly is None:
                raise ValueError("Payment before first paired reading requires reconciliation")
            if kind == 2 and value is not None:
                index = value
                if index < last_shelly:
                    continue
            else:
                index = live if day == today else hourly_index(day)
            if index < last_shelly:
                raise ValueError("Shelly index below reference")
            current = money((index - last_shelly) * rate)
            power += current - estimated
            estimated = current
            if kind == 1:
                to_loan = min(loan, max(D(0), value - max(power, D(0))))
                loan -= to_loan
                power -= value - to_loan
        snapshot(day)
    return dict(history=list(history.values()), total=float(money(power + loan)), electricity=float(money(power)), loan=float(money(loan)),
                estimate=float(estimated), reading=start, payments=[dict(date=d, amount=float(v))
                for d, v in reversed(payments[-6:])])


def archive_rows(archive, settings, today):
    first = month_start(date.fromisoformat(today), -11)
    opening = date.fromisoformat(settings["opening"])
    balance = D(settings["electricity"]) + D(settings["loan"])
    periods = archive["periods"]
    months = []
    end = opening
    while end >= first and end.isoformat() >= archive["since"]:
        start = month_start(end)
        days = 0
        charge = D(0)
        for period in periods:
            previous, reading = map(date.fromisoformat, period[:2])
            left = max(previous, start - timedelta(days=1))
            right = min(end, reading)
            if right > left:
                duration = (reading - previous).days
                cost = D(period[2])
                charge += money(cost * (right - previous).days / duration) - money(cost * (left - previous).days / duration)
                days += (right - left).days
        if days != end.day:
            raise ValueError("Incomplete coverage in archived meter readings")
        month = start.isoformat()[:7]
        paid = D(archive["payments"][month])
        if end != opening:
            months.append(dict(month=month, date=end.isoformat(), total=float(money(balance)),
                               paid=float(paid), electricity=None, reconstructed=True))
        balance += paid - charge
        end = start - timedelta(days=1)
    return list(reversed(months))


def main():
    settings = json.loads((PRIVATE / "annex_account.json").read_text())
    live, stamp, meter, shelly, tariffs = sys.argv[1:]
    rates = sorted(json.loads(unquote(tariffs)), key=lambda r: r["from"])
    result = calculate(settings, readings(settings, stamp, meter, shelly), transfers(settings),
                       rates, datetime.now(ZONE).date().isoformat(), D(live))
    archive = PRIVATE / "annex_archive.json"
    if archive.is_file():
        result["history"] = archive_rows(json.loads(archive.read_text()), settings,
                                         datetime.now(ZONE).date().isoformat()) + result["history"]
    print(json.dumps(result))


if __name__ == "__main__":
    main()
