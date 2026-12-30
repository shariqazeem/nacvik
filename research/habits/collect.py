#!/usr/bin/env python3
"""
Reads public trade histories from Pacifica, each account's newest 1,000 fills, for run.py.

Accounts are taken by chance from the leaderboard: people rather than market makers, so $2,000 to $3 million traded in
the last 30 days and $100,000 or less in the account, and nobody who switched privacy mode on. No address, name or
balance is kept: an account is a number here. One page every 8.5 seconds stays inside the public allowance.

  python3 -I research/habits/collect.py <out dir> [accounts, 250] [seed, 11]
"""
import json
import os
import random
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

OUT = sys.argv[1]
WANT = int(sys.argv[2]) if len(sys.argv) > 2 else 250
SEED = int(sys.argv[3]) if len(sys.argv) > 3 else 11
API = 'https://api.pacifica.fi/api/v1'
KEEP = ('symbol', 'side', 'amount', 'price', 'entry_price', 'fee', 'pnl', 'event_type', 'cause', 'created_at', 'order_id', 'history_id')
last = [0.0]


def get(path):
    for tries in range(5):
        time.sleep(max(0, last[0] + 8.5 - time.time()))
        last[0] = time.time()
        try:
            return json.load(urllib.request.urlopen(urllib.request.Request(API + path, headers={'User-Agent': 'reader/1.0'}), timeout=30))
        except urllib.error.HTTPError as e:
            if e.code in (400, 404):
                return None
            time.sleep(40 * (tries + 1) if e.code == 429 else 10)
        except OSError:
            time.sleep(10)
    return None


os.makedirs(OUT, exist_ok=True)
rows = get('/leaderboard')['data']
num = lambda r, k: float(r.get(k) or 0)
pool = [r for r in rows if not r.get('privacy_mode') and 2_000 <= num(r, 'volume_30d') <= 3_000_000 and num(r, 'equity_current') <= 100_000]
print(f'{len(rows)} on the list, {len(pool)} of them fit', flush=True)
random.Random(SEED).shuffle(pool)
kept = 0
for asked, r in enumerate(pool, 1):
    if kept >= WANT:
        break
    fills = (get('/trades/history?' + urllib.parse.urlencode({'account': r['address'], 'limit': 1000})) or {}).get('data') or []
    if len(fills) < 20:
        continue
    with open(f'{OUT}/a{kept:03d}.json', 'w') as f:
        json.dump({'n': kept, 'fills': [{k: x.get(k) for k in KEEP} for x in fills]}, f)
    kept += 1
    if kept % 10 == 0:
        print(f'{kept} kept of {asked} asked', flush=True)
