#!/usr/bin/env python3
"""
Download a year of Pacifica's 15-minute mark-price candles for the markets the test uses.

Public endpoint, no key. Pacifica returns at most 4,000 candles a request (about 41 days of 15-minute candles), so
each market is fetched in 40-day pages, one request every 8 seconds to stay well inside its per-IP limit.
Writes data/<SYMBOL>-15m.json and .json.gz: [[ms, open, high, low, close], ...], oldest first (the repo keeps the .gz).

  python3 research/ready-rule/fetch-candles.py [days] [SYMBOL ...]
"""
import gzip, json, os, sys, time, urllib.error, urllib.request

API = 'https://api.pacifica.fi/api/v1/kline/mark'
DAY = 86_400_000
PAGE_DAYS = 40
HERE = os.path.dirname(os.path.abspath(__file__))


def get(url):
    req = urllib.request.Request(url, headers={'User-Agent': 'nacvik-research/1.0', 'Accept': 'application/json'})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=40) as r:
                return json.loads(r.read())
        except urllib.error.HTTPError as e:
            if e.code == 429:
                time.sleep(30)
                continue
            raise
        except urllib.error.URLError:
            time.sleep(10)
    raise RuntimeError('gave up: ' + url)


def main():
    days = int(sys.argv[1]) if len(sys.argv) > 1 else 365
    symbols = sys.argv[2:] or ['SOL', 'BTC', 'ETH', 'XRP', 'DOGE', 'HYPE']
    out = os.path.join(HERE, 'data')
    os.makedirs(out, exist_ok=True)
    end = (int(time.time() * 1000) // DAY) * DAY  # midnight UTC today: whole days only
    for sym in symbols:
        path = os.path.join(out, f'{sym}-15m.json')
        rows = {}
        start = end - days * DAY
        t = start
        while t < end:
            e = min(end, t + PAGE_DAYS * DAY)
            d = get(f'{API}?symbol={sym}&interval=15m&start_time={t}&end_time={e}')
            for k in d.get('data') or []:
                if t <= k['t'] < e:
                    rows[k['t']] = [k['t'], float(k['o']), float(k['h']), float(k['l']), float(k['c'])]
            print(sym, time.strftime('%Y-%m-%d', time.gmtime(t / 1000)), len(d.get('data') or []), flush=True)
            t = e
            time.sleep(8)
        data = [rows[k] for k in sorted(rows)]
        with open(path, 'w') as f:
            json.dump(data, f, separators=(',', ':'))
        with gzip.open(path + '.gz', 'wt', compresslevel=9) as f:
            json.dump(data, f, separators=(',', ':'))
        print(sym, 'saved', len(data), 'candles', flush=True)


if __name__ == '__main__':
    main()
