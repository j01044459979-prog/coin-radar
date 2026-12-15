"""Public Binance USD-M historical research only; no live API, credentials, or orders."""
import csv
import hashlib
import io
import json
import re
import urllib.request
import zipfile
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from decimal import Decimal
from calendar import monthrange

BASE = "https://data.binance.vision/data/futures/um/monthly/klines/"
DAY = 86400000

def months(now, count=12):
    return [f"{(now.year*12+now.month-2-i)//12:04d}-{(now.year*12+now.month-2-i)%12+1:02d}" for i in range(count-1,-1,-1)]

def read_url(url, limit):
    with urllib.request.urlopen(url, timeout=12) as response:
        data = response.read(limit+1)
    if len(data)>limit:
        raise ValueError("file too large")
    return data

def parse_archive(data, checksum, symbol, month):
    stem=f"{symbol}-1d-{month}"
    parts=checksum.decode("ascii").strip().split()
    if len(parts)!=2 or not re.fullmatch(r"[0-9a-fA-F]{64}",parts[0]) or parts[1].lstrip("*")!=stem+".zip" or hashlib.sha256(data).hexdigest()!=parts[0].lower():
        raise ValueError("checksum mismatch")
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        files=z.infolist()
        if len(files)!=1 or files[0].filename!=stem+".csv" or files[0].file_size>1000000:
            raise ValueError("invalid archive member")
        raw=z.read(files[0]).decode("utf-8-sig")
    start=int(datetime.fromisoformat(month+"-01").replace(tzinfo=timezone.utc).timestamp()*1000)
    year,m=map(int,month.split("-"))
    expected=monthrange(year,m)[1]
    rows=[]
    for r in csv.reader(io.StringIO(raw)):
        if not r: continue
        if r[0] in ("open_time","openTime","Open time") and not rows: continue
        if len(r)!=12: raise ValueError("invalid row")
        t=int(r[0]); o,h,l,c,v,q,b=map(Decimal,[r[1],r[2],r[3],r[4],r[5],r[7],r[10]])
        if not all(x.is_finite() for x in (o,h,l,c,v,q,b)) or not (0<l<=min(o,c)<=max(o,c)<=h and v>=0 and 0<=b<=q) or int(r[6])!=t+DAY-1:
            raise ValueError("invalid candle")
        if t!=start+len(rows)*DAY: raise ValueError("missing or duplicate date")
        rows.append((t,q,b))
    if len(rows)!=expected: raise ValueError("incomplete month")
    return rows

def collect(symbol, month, getter=read_url):
    if symbol not in ("BTCUSDT","ETHUSDT") or not re.fullmatch(r"20\d\d-(0[1-9]|1[0-2])",month): raise ValueError("invalid request")
    u=f"{BASE}{symbol}/1d/{symbol}-1d-{month}.zip"
    return parse_archive(getter(u,2000000),getter(u+".CHECKSUM",4096),symbol,month)

def main():
    jobs=[(s,m) for s in ("BTCUSDT","ETHUSDT") for m in months(datetime.now(timezone.utc))]
    def run(job):
        try: return (*job,len(collect(*job)),None)
        except Exception as e: return (*job,0,type(e).__name__)
    with ThreadPoolExecutor(max_workers=4) as pool: results=list(pool.map(run,jobs))
    print(json.dumps({"source":"Binance public historical archive","monthlyFiles":len(jobs),"verified":sum(r[3] is None for r in results),"dailyBars":sum(r[2] for r in results),"results":results}))
    return int(not any(r[3] is None for r in results))

if __name__=="__main__":
    raise SystemExit(main())
