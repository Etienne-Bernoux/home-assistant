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


def daily_indices(first, today):
    start = datetime.combine(date.fromisoformat(first), time.min, ZONE).timestamp()
    end = datetime.combine(date.fromisoformat(today), time.min, ZONE).timestamp()
    indices = {}
    with closing(read_db(ROOT / "home-assistant_v2.db")) as db:
        rows = db.execute("""
            SELECT s.start_ts, s.state FROM statistics s
            JOIN statistics_meta m ON m.id=s.metadata_id
            WHERE m.statistic_id='sensor.annexe_energie' AND s.start_ts>=? AND s.start_ts<?
              AND s.state IS NOT NULL ORDER BY s.start_ts
        """, (start, end))
        for stamp, value in rows:
            day = datetime.fromtimestamp(stamp, ZONE).date().isoformat()
            indices[day] = D(str(value))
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
    first = (date.fromisoformat(today) - timedelta(days=59)).isoformat()
    history = {}
    paid = {}
    labels = {}
    def snapshot(day):
        history[day] = dict(date=day, total=float(money(power + loan)), electricity=float(money(power)),
                            loan=float(money(loan)), paid=float(paid.get(day, 0)), source=labels.get(day, "Shelly"))

    snapshot(start)
    history[start]["source"] = "Ouverture"
    events = [(day, 0, (m, s)) for day, m, s in anchors]
    events += [(day, 1, amount) for day, amount in payments if start < day <= today]
    indices = daily_indices(max(first, anchors[0][0]), today)
    events += [(day, 2, index) for day, index in indices.items() if day > anchors[0][0]]
    events.append((today, 2, None))
    for day, kind, value in sorted(events, key=lambda event: event[:2]):
        rate = peak(rates, start, day)
        if kind == 0:
            labels[day] = "Relevé"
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
                paid[day] = paid.get(day, D(0)) + value
                to_loan = min(loan, max(D(0), value - max(power, D(0))))
                loan -= to_loan
                power -= value - to_loan
        snapshot(day)
    return dict(history=[row for day, row in history.items() if day >= first], total=float(money(power + loan)), electricity=float(money(power)), loan=float(money(loan)),
                estimate=float(estimated), reading=start, payments=[dict(date=d, amount=float(v))
                for d, v in reversed(payments[-6:])])


def main():
    settings = json.loads((PRIVATE / "annex_account.json").read_text())
    live, stamp, meter, shelly, tariffs = sys.argv[1:]
    rates = sorted(json.loads(unquote(tariffs)), key=lambda r: r["from"])
    result = calculate(settings, readings(settings, stamp, meter, shelly), transfers(settings),
                       rates, datetime.now(ZONE).date().isoformat(), D(live))
    print(json.dumps(result))


if __name__ == "__main__":
    main()
