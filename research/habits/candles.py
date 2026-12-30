#!/usr/bin/env python3
"""
15-minute mark prices of the markets those accounts traded, from Pacifica's public API. What ../ready-rule/data already
holds isn't asked for again.

  python3 -I research/habits/candles.py <out dir> BTC ETH SOL HYPE XAU BNB ZEC XAG LIT XRP PAXG NEAR LINK
"""
import gzip
import json
import os
import sys
import time
import urllib.error
import urllib.request

OUT, MARKETS = sys.argv[1], sys.argv[2:]
HAVE = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'ready-rule', 'data')
Q, DAY = 900_000, 86_400_000
FROM, TO = 1_753_142_400_000, int(time.time() * 1000) // Q * Q  # 22 July 2025: ten days before the oldest trade's month
last = [0.0]


def get(query):
    for tries in range(5):
        time.sleep(max(0, last[0] + 8.2 - time.time()))
        last[0] = time.time()
        try:
            r = urllib.request.Request('https://api.pacifica.fi/api/v1/kline/mark?' + query, headers={'User-Agent': 'candles/1.0'})
            return json.load(urllib.request.urlopen(r, timeout=40)).get('data') or []
        except urllib.error.HTTPError as e:
            if e.code in (400, 404):
                return []
            time.sleep(40 * (tries + 1) if e.code == 429 else 10)
        except OSError:
            time.sleep(10)
    return []


os.makedirs(OUT, exist_ok=True)
for s in MARKETS:
    kept = os.path.join(HAVE, f'{s}-15m.json.gz')
    rows = {r[0]: r[:5] for r in json.load(gzip.open(kept))} if os.path.exists(kept) else {}
    for begin, end in [(FROM, min(rows)), (max(rows) + Q, TO)] if rows else [(FROM, TO)]:
        # Newest first, so a market that began later is soon done.
        while end > begin:
            start = max(begin, end - 40 * DAY)
            page = get(f'symbol={s}&interval=15m&start_time={start}&end_time={end}')
            for k in page:
                rows[k['t']] = [k['t'], *(float(k[x]) for x in 'ohlc')]
            if not page:
                break
            end = start
    with open(os.path.join(OUT, f'{s}.json'), 'w') as f:
        json.dump([rows[t] for t in sorted(rows)], f, separators=(',', ':'))
    print(s, len(rows), 'candles', flush=True)
