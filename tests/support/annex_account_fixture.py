import json
import sqlite3
import sys
import tempfile
from decimal import Decimal as D
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "config/custom_templates"))
import annex_account as account

with tempfile.TemporaryDirectory() as directory:
    account.ROOT = Path(directory)
    account.PRIVATE = account.ROOT / "enablebanking"
    account.PRIVATE.mkdir()
    with sqlite3.connect(account.PRIVATE / "bank.db") as db:
        db.execute("CREATE TABLE accounts (hash, iban)")
        db.execute("INSERT INTO accounts VALUES ('key','TEST1234')")
        db.execute("CREATE TABLE transactions (id INTEGER PRIMARY KEY, account_hash, effective_date, amount, amount_text, currency, status, remittance, counterparty)")
        for day, amount, status, sender in [
            ("03", 600, "BOOK", "PAYER"), ("05", 200, "BOOK", "PAYER"),
            ("05", 80, "PDNG", "PAYER"), ("05", -20, "BOOK", "PAYER"), ("05", 40, "BOOK", "OTHER"),
        ]:
            db.execute("INSERT INTO transactions VALUES (NULL,'key',?,?,?,'EUR',?,?,NULL)",
                       ("2026-11-" + day, amount, str(amount), status, "VIR " + sender))
    with sqlite3.connect(account.ROOT / "home-assistant_v2.db") as db:
        db.execute("CREATE TABLE statistics_meta (id, statistic_id)")
        db.execute("INSERT INTO statistics_meta VALUES (1,'sensor.annexe_energie')")
        db.execute("CREATE TABLE statistics (metadata_id, state, start_ts)")
        db.execute("INSERT INTO statistics VALUES (1,60,unixepoch('2026-11-05 20:00:00'))")
    settings = dict(opening="2026-11-03", opening_index="1000", electricity="100", loan="800",
                    suffix="1234", sender="PAYER", reference=["2026-11-04", "1010", "50"])

    def report(stamp, today="2026-11-06"):
        anchors = account.readings(settings, stamp, "1036", "80")
        return account.calculate(settings, anchors, account.transfers(settings),
                                 [{"from": "2026-01-01", "peak": 0.25}], today, D("80"))

    archive = dict(since="2026-09-01", periods=[["2026-08-31", "2026-11-03", "128"]],
                   payments={"2026-09": "20", "2026-10": "40", "2026-11": "600"})
    print(json.dumps(dict(archive=account.archive_rows(archive, settings, "2026-12-13"),
                          expired=account.archive_rows(archive, settings, "2027-11-01"), before=report("unknown"), year=report("unknown", "2027-10-15"),
                          nextMonth=report("unknown", "2027-11-01"), after=report("2026-11-06T16:00:00+01:00"),
                          repeated=report("2026-11-06T16:00:00+01:00"))))
