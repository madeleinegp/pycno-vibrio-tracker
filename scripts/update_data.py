"""Rebuild the site's data files from the shared Google Sheet.

My GitHub Action runs this every hour. It:
  1. pulls the Sites and Samples tabs through the Apps Script web app (SHEET_URL + SHEET_KEY),
  2. checks every row and skips the ones with problems (listed in the run summary),
  3. rounds site coordinates to 0.01 degrees (~1 km) so exact locations never reach the repo,
  4. writes data/sites.json, data/samples.json, data/samples.csv and data/meta.json.

With --temperature it also refreshes data/temperature.json from NASA's MUR sea surface
temperature on NOAA CoastWatch ERDDAP. That part only fetches weeks it doesn't already have.

If the Sheet can't be reached, nothing is written and the site keeps the last good data.

Local test without the Sheet:  python scripts/update_data.py --from-file my_export.json
"""

import argparse
import csv
import datetime as dt
import io
import json
import math
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data")

# California only. Rows outside this box are skipped.
CA_BOX = {"lat": (32.4, 42.1), "lon": (-125.0, -117.0)}
REGIONS = ["Northern California", "Central California", "Southern California"]
ROUND_TO = 2  # decimal places for published coordinates

RESULTS = {"detected": "det", "positive": "det", "not detected": "nd", "negative": "nd",
           "pending": "pend", "inconclusive": "inc"}

# Two NOAA servers carry the same MUR dataset; if the first is down I try the second.
ERDDAPS = ["https://coastwatch.pfeg.noaa.gov/erddap/griddap/jplMURSST41.csv",
           "https://upwell.pfeg.noaa.gov/erddap/griddap/jplMURSST41.csv"]
# ERDDAP turns away Python's default user agent, so I identify the tracker instead.
UA = {"User-Agent": "pycno-vibrio-tracker/1.0 (+https://github.com/madeleinegp/pycno-vibrio-tracker)"}

problems = []  # (tab, row, message)


def note(tab, row, msg):
    problems.append((tab, row, msg))


# ---------- reading the Sheet ----------

def fetch_sheet():
    url, key = os.environ.get("SHEET_URL"), os.environ.get("SHEET_KEY")
    if not url or not key:
        sys.exit("SHEET_URL and SHEET_KEY aren't set, so there's nothing to fetch. Keeping the current data.")
    url = url.strip()
    if not url.split("?")[0].endswith("/exec"):
        print("::warning::SHEET_URL should be the web app URL ending in /exec (Deploy > Manage deployments), "
              "not the Sheet or script editor address.")
    full = url + ("&" if "?" in url else "?") + urllib.parse.urlencode({"key": key.strip()})
    for attempt in range(3):
        try:
            with urllib.request.urlopen(full, timeout=60) as r:
                raw, final, ctype = r.read(), r.geturl(), r.headers.get("Content-Type", "")
        except OSError as e:
            print(f"Sheet fetch failed ({e}); retrying", file=sys.stderr)
            time.sleep(10 * (attempt + 1))
            continue
        try:
            body = json.loads(raw)
        except ValueError:
            # Google sends an HTML page instead of JSON when the web app isn't open to the Action
            host = urllib.parse.urlparse(final).netloc
            if "accounts.google.com" in host:
                why = ("Google sent a sign-in page. The web app's access needs to be 'Anyone'; a university "
                       "account may only offer 'Anyone within <school>', which the Action can't use.")
            else:
                text = raw.decode("utf-8", "replace")
                title = text.split("<title>")[1].split("</title>")[0] if "<title>" in text else "no title"
                why = f"Got {ctype or 'unknown content'} from {host} instead of JSON (page title: {title})."
            sys.exit(f"{why} Keeping the current data.")
        if body.get("error"):
            sys.exit(f"The Sheet refused the request ({body['error']}). Check SHEET_KEY.")
        return body
    sys.exit("Couldn't reach the Sheet after 3 tries. Keeping the current data.")


def get(row, *names):
    """Read a column by header, ignoring case and extra spaces so small header edits don't break things."""
    norm = {" ".join(str(k).lower().split()): v for k, v in row.items()}
    for n in names:
        v = norm.get(n.lower())
        if v not in (None, ""):
            return v.strip() if isinstance(v, str) else v
    return ""


def num(v):
    if v in ("", None):
        return None
    try:
        x = float(str(v).replace(",", ""))
        return x if math.isfinite(x) else None
    except ValueError:
        return None


def parse_date(v):
    s = str(v).strip()
    for fmt in ("%Y-%m-%d", "%m/%d/%Y", "%m/%d/%y", "%Y/%m/%d"):
        try:
            return dt.datetime.strptime(s[:10] if fmt == "%Y-%m-%d" else s, fmt).date()
        except ValueError:
            pass
    return None


def truthy(v):
    return v is True or str(v).strip().lower() in ("true", "yes", "y", "1", "x")


def region_for(lat):
    return REGIONS[0] if lat >= 37.75 else REGIONS[1] if lat >= 34.45 else REGIONS[2]


def clean_sites(rows):
    sites, exact = {}, {}
    for r in rows:
        n = r.get("_row", "?")
        sid, name = str(get(r, "Site ID")).strip(), get(r, "Site name")
        lat, lon = num(get(r, "Latitude")), num(get(r, "Longitude"))
        if not sid:
            note("Sites", n, "no Site ID"); continue
        if sid in sites:
            note("Sites", n, f"Site ID {sid} is used twice; kept the first one"); continue
        if lat is None or lon is None:
            note("Sites", n, f"{sid} has no coordinates yet, so it isn't on the map"); continue
        if not (CA_BOX["lat"][0] <= lat <= CA_BOX["lat"][1] and CA_BOX["lon"][0] <= lon <= CA_BOX["lon"][1]):
            note("Sites", n, f"{sid} coordinates are outside California (check the sign on longitude)"); continue
        region = get(r, "Region")
        if region not in REGIONS:
            region = region_for(lat)
        sites[sid] = {"id": sid, "name": name or sid, "region": region,
                      "lat": round(lat, ROUND_TO), "lon": round(lon, ROUND_TO),
                      "group": get(r, "Partner group", "Sampled by")}
        exact[sid] = (lat, lon)
    return sites, exact


def clean_samples(rows, sites):
    out, seen, today = [], set(), dt.date.today()
    for r in rows:
        n = r.get("_row", "?")
        if not truthy(get(r, "Ready to publish")):
            continue
        sid, site = str(get(r, "Sample ID")).strip(), str(get(r, "Site ID")).strip()
        if not sid:
            note("Samples", n, "no Sample ID"); continue
        if sid in seen:
            note("Samples", n, f"Sample ID {sid} appears more than once; counted it once"); continue
        if site not in sites:
            note("Samples", n, f"{sid}: site {site or '(blank)'} isn't on the Sites tab with coordinates"); continue
        d = parse_date(get(r, "Date collected"))
        if not d:
            note("Samples", n, f"{sid}: can't read the date"); continue
        if d > today:
            note("Samples", n, f"{sid}: date {d} is in the future"); continue
        target = str(get(r, "Target")).lower()
        t = "P" if "pycno" in target or "sea star" in target else "V" if "vibrio" in target else None
        if not t:
            note("Samples", n, f"{sid}: target isn't sea star or Vibrio"); continue
        res = RESULTS.get(str(get(r, "Result")).lower())
        if not res:
            note("Samples", n, f"{sid}: result isn't one of Detected, Not detected, Inconclusive, Pending"); continue
        conc = num(get(r, "Concentration (copies/L)", "Concentration"))
        if conc is not None and conc < 0:
            note("Samples", n, f"{sid}: negative concentration ignored"); conc = None
        if res != "det" and conc:
            note("Samples", n, f"{sid}: has a concentration but isn't marked Detected; concentration left off")
            conc = None
        rp, rn = num(get(r, "Replicates positive")), num(get(r, "Replicates run"))
        if rp is not None and rn is not None and rp > rn:
            note("Samples", n, f"{sid}: more positive replicates than replicates run; replicates left off")
            rp = rn = None
        seen.add(sid)
        x = {"id": sid, "s": site, "d": d.isoformat(), "t": t, "r": res}
        if conc:
            x["c"] = round(conc, 1)
        if rn:
            x["rp"], x["rn"] = int(rp or 0), int(rn)
        for k, col in (("lab", "Lab"), ("method", "Method")):
            v = get(r, col)
            if v:
                x[k] = str(v)
        out.append(x)
    out.sort(key=lambda x: (x["d"], x["s"], x["id"]))
    return out


# ---------- sea surface temperature ----------

def monday(d):
    return d - dt.timedelta(days=d.weekday())


def erddap_csv(query):
    for base in ERDDAPS:
        for attempt in range(2):
            try:
                req = urllib.request.Request(base + "?" + query, headers=UA)
                with urllib.request.urlopen(req, timeout=120) as r:
                    text = r.read().decode()
                return list(csv.reader(io.StringIO(text)))[2:]  # skip header + units rows
            except urllib.error.HTTPError as e:
                if e.code == 404:  # ERDDAP's answer for "no data in that box"
                    return []
                print(f"ERDDAP error {e.code} from {base.split('/')[2]}; retrying", file=sys.stderr)
            except OSError as e:
                print(f"ERDDAP fetch failed from {base.split('/')[2]} ({e}); retrying", file=sys.stderr)
            time.sleep(10 * (attempt + 1))
    raise RuntimeError("no ERDDAP server answered")


def latest_sst_date():
    rows = erddap_csv("analysed_sst[(last)][(36.6)][(-122.0)]")
    return dt.date.fromisoformat(rows[0][0][:10])


def nearest_ocean_cell(lat, lon, day):
    """MUR is ~1 km. Sites sit on the shoreline, so look in a small box and take the closest cell with water."""
    pad = 0.05
    q = f"analysed_sst[({day}T09:00:00Z)][({lat - pad:.3f}):1:({lat + pad:.3f})][({lon - pad:.3f}):1:({lon + pad:.3f})]"
    best = None
    for t, la, lo, v in erddap_csv(q):
        if v in ("", "NaN"):
            continue
        dist = (float(la) - lat) ** 2 + ((float(lo) - lon) * math.cos(math.radians(lat))) ** 2
        if best is None or dist < best[0]:
            best = (dist, float(la), float(lo))
    return None if best is None else best[1:]


def update_temperature(samples, exact):
    path = os.path.join(DATA, "temperature.json")
    old = json.load(open(path)) if os.path.exists(path) else {"weeks": [], "sites": {}, "cells": {}}
    if not samples:
        return old
    last = latest_sst_date()
    first_week = monday(min(dt.date.fromisoformat(x["d"]) for x in samples))
    # only complete weeks, so a week's mean never changes after it's published
    last_week = monday(last) - dt.timedelta(days=7) if last.weekday() < 6 else monday(last)
    weeks = []
    w = first_week
    while w <= last_week:
        weeks.append(w.isoformat()); w += dt.timedelta(days=7)
    cells = old.get("cells", {})
    sites_out = {}
    for sid in sorted({x["s"] for x in samples}):
        have = dict(zip(old["weeks"], old["sites"].get(sid, [])))
        missing = [wk for wk in weeks if have.get(wk) is None]
        if missing:
            if sid not in cells:
                cell = nearest_ocean_cell(*exact[sid], last)
                if not cell:
                    print(f"No ocean cell near {sid}", file=sys.stderr)
                    sites_out[sid] = [have.get(wk) for wk in weeks]; continue
                cells[sid] = cell
            la, lo = cells[sid]
            start, end = missing[0], (dt.date.fromisoformat(missing[-1]) + dt.timedelta(days=6)).isoformat()
            q = f"analysed_sst[({start}T09:00:00Z):1:({end}T09:00:00Z)][({la:.4f})][({lo:.4f})]"
            by_week = {}
            for t, _, _, v in erddap_csv(q):
                if v not in ("", "NaN"):
                    by_week.setdefault(monday(dt.date.fromisoformat(t[:10])).isoformat(), []).append(float(v))
            for wk, vals in by_week.items():
                if wk in missing and len(vals) >= 4:  # need most of the week
                    have[wk] = round(sum(vals) / len(vals), 1)
            time.sleep(1)
        sites_out[sid] = [have.get(wk) for wk in weeks]
    # cells are MUR grid points (already ~1 km), rounded again so they say no more than the site list does
    cells_pub = {k: [round(v[0], ROUND_TO), round(v[1], ROUND_TO)] for k, v in cells.items()}
    return {"source": "NASA JPL MUR SST v4.1 (jplMURSST41) via NOAA CoastWatch ERDDAP; weekly mean, Monday to Sunday",
            "weeks": weeks, "sites": sites_out, "cells": cells_pub}


# ---------- writing ----------

def write_json(name, obj):
    with open(os.path.join(DATA, name), "w") as f:
        json.dump(obj, f, indent=1, ensure_ascii=False)
        f.write("\n")


def read_json(name):
    p = os.path.join(DATA, name)
    return json.load(open(p)) if os.path.exists(p) else None


def write_csv(sites, samples):
    names = {"P": "Pycnopodia helianthoides", "V": "Vibrio pectenicida"}
    words = {"det": "Detected", "nd": "Not detected", "pend": "Pending", "inc": "Inconclusive"}
    with open(os.path.join(DATA, "samples.csv"), "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["sample_id", "site_id", "site_name", "region", "latitude_approx", "longitude_approx", "date_collected",
                    "target", "result", "replicates_positive", "replicates_run", "copies_per_L", "lab", "method"])
        for x in samples:
            s = sites[x["s"]]
            w.writerow([x["id"], s["id"], s["name"], s["region"], s["lat"], s["lon"], x["d"], names[x["t"]], words[x["r"]],
                        x.get("rp", ""), x.get("rn", ""), x.get("c", ""), x.get("lab", ""), x.get("method", "")])


def report():
    lines = [f"- **{tab}** row {row}: {msg}" for tab, row, msg in problems]
    text = "### Rows skipped or changed\n\n" + ("\n".join(lines) if lines else "None, every row passed.") + "\n"
    print(text)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as f:
            f.write(text)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--from-file", help="use a saved copy of the web app's JSON instead of fetching")
    ap.add_argument("--temperature", action="store_true", help="also refresh sea surface temperature")
    args = ap.parse_args()

    body = json.load(open(args.from_file)) if args.from_file else fetch_sheet()
    sites, exact = clean_sites(body.get("sites", []))
    if not sites:
        sys.exit("The Sheet came back with no usable sites. Keeping the current data.")
    samples = clean_samples(body.get("samples", []), sites)

    # only list sites that have at least one published sample, so planned sites don't clutter the map
    used = {x["s"] for x in samples}
    site_list = sorted((s for s in sites.values() if s["id"] in used), key=lambda s: -s["lat"])

    os.makedirs(DATA, exist_ok=True)
    changed = read_json("sites.json") != site_list or read_json("samples.json") != samples
    write_json("sites.json", site_list)
    write_json("samples.json", samples)
    write_csv(sites, samples)
    meta = read_json("meta.json") or {}
    if changed or "updated" not in meta:
        meta["updated"] = dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat()
    meta.update({"sites": len(site_list), "samples": len(samples)})

    if args.temperature:
        try:
            write_json("temperature.json", update_temperature(samples, exact))
            meta["temperature_checked"] = dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat()
        except Exception as e:  # temperature is nice to have; never let it block new results
            print(f"::warning::Sea surface temperature update failed: {e}")
    write_json("meta.json", meta)

    print(f"{len(site_list)} sites and {len(samples)} published samples.")
    report()


if __name__ == "__main__":
    main()
