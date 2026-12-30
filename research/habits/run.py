#!/usr/bin/env python3
"""
What carries over from somebody's trades to their next ones?

Reads the trades trades.ts wrote (one JSON object a line, an account is a number) and answers four questions:
  1. who     how many made money, how many by more than luck, and what being up before says about the next trades
  2. style   what of a trader is still true in their next 40 trades, after 5, 10, 20 and 40 of them
  3. habits  what lost money before: does it lose again more often than it does for everybody else?
  4. exits   taken from somebody's own trades: would they have made their next trades better?

Each stretch of an account's trades is held against the stretch right after it. An account counts once, however many
stretches it has: they are averaged first. The ranges are 95% of 2,000 redraws of the accounts.

  python3 -I research/habits/run.py <trades.jsonl> [--least-minutes 0] [--most-a-day 0] [--json out.json]
"""
import json
import math
import random
import statistics as st
import sys

args = sys.argv[1:]
opt = lambda name, usual: type(usual)(args[args.index(name) + 1]) if name in args else usual
LEAST, MOST_A_DAY, OUT = opt('--least-minutes', 0.0), opt('--most-a-day', 0.0), opt('--json', '')
GRID = [x / 100 for x in (0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10, 12, 15, 20, 30)]
DAY = 86_400_000

accounts = {}
for line in open(args[0]):
    t = json.loads(line)
    if (t['end'] - t['at']) / 60_000 >= LEAST:
        accounts.setdefault(t['a'], []).append(t)
for ts in accounts.values():
    ts.sort(key=lambda t: t['at'])
    closed = sorted(ts, key=lambda t: t['end'])
    i, last = 0, None
    for t in ts:
        while i < len(closed) and closed[i]['end'] <= t['at']:
            last = closed[i]
            i += 1
        t['after'] = None if last is None else (last['pnl'] <= 0, (t['at'] - last['end']) / 60_000, t['usd'] / last['usd'] if last['usd'] else 1)
    ts.sort(key=lambda t: t['end'])
if MOST_A_DAY:
    pace = lambda ts: len(ts) / max(1, (ts[-1]['end'] - ts[0]['at']) / DAY)
    accounts = {a: ts for a, ts in accounts.items() if pace(ts) <= MOST_A_DAY}
A = list(accounts.values())
out = {'accounts': len(A), 'trades': sum(map(len, A))}
won = sum(t['pnl'] > 0 for ts in A for t in ts) / out['trades']
print(f"{out['accounts']} accounts, {out['trades']:,} whole trades, {won:.0%} won\n")

money = lambda ts: sum(t['pnl'] for t in ts)
mean = st.mean


def drawn(per, f=None, times=2000, seed=7):
    """95% of what redrawing the accounts gives, for one number an account."""
    r = random.Random(seed)
    v = sorted(mean(r.choices(per, k=len(per))) for _ in range(times))
    return v[int(0.025 * times)], v[int(0.975 * times) - 1]


# ---- 1. who made money, and by more than luck ----------------------------------------------------------


def luck(ts, times=2000, seed=3):
    """If each trade had been a coin flip for the same money, with the same fees: how often at least this good."""
    r = random.Random(seed)
    gross = [abs(t['pnl'] + t['fee'] * t['usd']) for t in ts]
    fees = sum(t['fee'] * t['usd'] for t in ts)
    mine = money(ts)
    return (sum(sum(g if r.random() < 0.5 else -g for g in gross) - fees >= mine for _ in range(times)) + 1) / (times + 1)


who = {}
for least in (20, 50):
    those = [ts for ts in A if len(ts) >= least]
    p = [luck(ts) for ts in those]
    who[least] = {'accounts': len(those), 'made_money': sum(money(ts) > 0 for ts in those), 'beat_luck': sum(x <= 0.05 for x in p), 'luck_alone_would_give': round(0.05 * len(those), 1)}
    print(f"with {least}+ trades: {who[least]}")
halves = [(ts[: len(ts) // 2], ts[len(ts) // 2 :]) for ts in A if len(ts) >= 40]
up = [money(b) > 0 for a, b in halves if money(a) > 0]
down = [money(b) > 0 for a, b in halves if money(a) <= 0]
who['halves'] = {'made_money_first': len(up), 'and_again': round(mean(up), 3), 'lost_first': len(down), 'then_made_money': round(mean(down), 3)}
print('first half and second half of their trades:', who['halves'])
who['up_before'] = {}
for n in (5, 10, 20, 40):
    was = {True: {}, False: {}}
    for i, ts in enumerate(A):
        for k in range(0, len(ts) - n - 39, n):
            was[money(ts[k : k + n]) > 0].setdefault(i, []).append(float(money(ts[k + n : k + n + 40]) > 0))
    a, b = ([mean(v) for v in was[x].values()] for x in (True, False))
    who['up_before'][n] = {'up_again': round(mean(a), 3), 'range': [round(x, 3) for x in drawn(a)], 'accounts': len(a), 'after_being_down': round(mean(b), 3), 'their_range': [round(x, 3) for x in drawn(b)], 'their_accounts': len(b)}
    print(f"up after {n} trades: up in the next 40 {mean(a):.0%} ({len(a)} accounts); down before: {mean(b):.0%} ({len(b)})")
print()
out['who'] = who

# ---- 2. what is still true of a person later -----------------------------------------------------------


def rank(v):
    order, r, i = sorted(range(len(v)), key=v.__getitem__), [0.0] * len(v), 0
    while i < len(order):
        j = i
        while j + 1 < len(order) and v[order[j + 1]] == v[order[i]]:
            j += 1
        for k in range(i, j + 1):
            r[order[k]] = (i + j) / 2
        i = j + 1
    return r


def alike(x, y):
    """Spearman's rank correlation: 1 = the same order of people both times, 0 = no telling."""
    a, b = rank(x), rank(y)
    ma, mb = mean(a), mean(b)
    sa, sb = math.sqrt(sum((i - ma) ** 2 for i in a)), math.sqrt(sum((i - mb) ** 2 for i in b))
    return sum((i - ma) * (j - mb) for i, j in zip(a, b)) / (sa * sb) if sa and sb else float('nan')


seen = lambda ts: [t for t in ts if 'k' in t]
least3 = lambda f: lambda ts: f(ts) if len(ts) >= 3 else None
STYLE = {
    'how big': lambda ts: st.median(t['usd'] for t in ts),
    'whether they add to a trade': lambda ts: mean(float(t['adds'] > 0) for t in ts),
    'whether they close in parts': lambda ts: mean(float(t['parts'] > 0) for t in ts),
    'how much of it is on BTC': lambda ts: mean(float(t['s'] == 'BTC') for t in ts),
    'how long they hold': lambda ts: st.median(t['end'] - t['at'] for t in ts),
    'how far a trade goes, up or down': lambda ts: st.median(abs(t['r']) for t in ts),
    'how soon after a loss they are back in': lambda ts: least3(lambda v: st.median(t['after'][1] for t in v))([t for t in ts if t['after'] and t['after'][0]]),
    'how often they go long': lambda ts: mean(float(t['d'] > 0) for t in ts),
    'whether they buy what just rose': lambda ts: least3(lambda v: st.median(t['m1'] or 0 for t in v))(seen(ts)),
    'how often they win': lambda ts: mean(float(t['pnl'] > 0) for t in ts),
    'what a trade makes': lambda ts: mean(t['r'] for t in ts),
    'which side does better': lambda ts: (lambda a, b: mean(a) - mean(b) if len(a) >= 2 and len(b) >= 2 else None)([t['r'] for t in ts if t['d'] > 0], [t['r'] for t in ts if t['d'] < 0]),
}
out['style'] = {}
print(f"{'still true in their next 40 trades (1 = fully, 0 = not at all), after':<72}" + ''.join(f'{n:>7}' for n in (5, 10, 20, 40)))
for name, f in STYLE.items():
    row = []
    for n in (5, 10, 20, 40):
        pairs = [(f(ts[-40 - n : -40]), f(ts[-40:])) for ts in A if len(ts) >= n + 40]
        pairs = [p for p in pairs if None not in p]
        row.append(round(alike(*zip(*pairs)), 2))
    out['style'][name] = row
    print(f'  {name:<70}' + ''.join(f'{x:7.2f}' for x in row) + f'   {len(pairs)} accounts at 40')
print()

# ---- 3. what lost before ------------------------------------------------------------------------------


def windows(n, m):
    for i, ts in enumerate(A):
        for k in range(0, len(ts) - n - m + 1, n):
            yield i, ts[k : k + n], ts[k + n : k + n + m]


def again(n, m, groups, flagged, least=3):
    """groups(first) → [f(trade) → in it?]; flagged(in, out) → True, False, or None when it can't be said."""
    yes, no = {}, {}
    for i, X, Y in windows(n, m):
        for g in groups(X):
            x, y = [t for t in X if g(t)], [t for t in Y if g(t)]
            is_ = flagged(x, [t for t in X if not g(t)])
            if is_ is None or len(y) < least:
                continue
            (yes if is_ else no).setdefault(i, []).append(float(money(y) < 0))
    a, b = [mean(v) for v in yes.values()], [mean(v) for v in no.values()]
    return {'again': round(mean(a), 3), 'range': [round(x, 3) for x in drawn(a)], 'accounts': len(a), 'others': round(mean(b), 3), 'others_accounts': len(b)}


def by_luck(x, o, draws=1000):
    """How often as many of all these trades, picked by chance, come to this little or less: the app's check (lib/agent/chance.ts), for the worse of two sides."""
    r, both, mine = random.Random(len(x) * 1000 + len(o)), [t['pnl'] for t in x + o], money(x)
    return 2 * (sum(sum(r.sample(both, len(x))) <= mine + 1e-9 for _ in range(draws)) + 1) / (draws + 1)


one = lambda f: lambda X: [f]
lost = lambda k: lambda x, o: None if len(x) < k else money(x) < 0
HABITS = {
    'one side lost while the other paid': (lambda X: [lambda t: t['d'] > 0, lambda t: t['d'] < 0], lambda x, o: None if len(x) < 3 or len(o) < 2 else money(x) < 0 < money(o)),
    'the same, by more than luck': (lambda X: [lambda t: t['d'] > 0, lambda t: t['d'] < 0], lambda x, o: None if len(x) < 3 or len(o) < 2 else money(x) < 0 < money(o) and by_luck(x, o) <= 0.05),
    'one market lost': (lambda X: [lambda t, s=s: t['s'] == s for s in sorted({t['s'] for t in X})], lost(3)),
    'back in within 15 minutes of a loss': (one(lambda t: bool(t['after'] and t['after'][0] and t['after'][1] <= 15)), lost(2)),
    'half as big again, or more, after a loss': (one(lambda t: bool(t['after'] and t['after'][0] and t['after'][2] >= 1.5)), lost(2)),
    'against the 1-hour trend': (one(lambda t: t.get('trend') == -1), lost(2)),
    'with the 1-hour trend': (one(lambda t: t.get('trend') == 1), lost(2)),
    'close to a level': (one(lambda t: t.get('level') == 1), lost(2)),
}
out['habits'] = {}
for n, m in ((10, 20), (20, 40), (40, 40)):
    print(f'lost in {n} trades: how often it lost again in the next {m}, and how often the same thing lost for those it had not')
    for name, (groups, flagged) in HABITS.items():
        r = again(n, m, groups, flagged)
        out['habits'].setdefault(name, {})[f'{n}>{m}'] = r
        print(f"  {name:<44} {r['again']:.0%} ({r['range'][0]:.0%} to {r['range'][1]:.0%}, {r['accounts']} accounts)   others {r['others']:.0%} ({r['others_accounts']})")
print()


def comes_back(n, m, has):
    yes, no = {}, {}
    for i, X, Y in windows(n, m):
        x, y = has(X), has(Y)
        if x is None or y is None:
            continue
        (yes if x else no).setdefault(i, []).append(float(y))
    a, b = [mean(v) for v in yes.values()], [mean(v) for v in no.values()]
    return {'again': round(mean(a), 3), 'range': [round(x, 3) for x in drawn(a)], 'accounts': len(a), 'others': round(mean(b), 3), 'others_range': [round(x, 3) for x in drawn(b)], 'others_accounts': len(b)}


def big_losses(ts):
    w, l = [t['pnl'] for t in ts if t['pnl'] > 0], [-t['pnl'] for t in ts if t['pnl'] <= 0]
    return mean(l) > 1.5 * mean(w) if len(w) >= 2 and len(l) >= 2 else None


out['comes_back'] = {}
for name, has in (('liquidated', lambda ts: any(t['liq'] for t in ts)), ('an average loss 1.5 times the average win, or more', big_losses)):
    for n, m in ((10, 20), (20, 40), (40, 40)):
        r = comes_back(n, m, has)
        out['comes_back'].setdefault(name, {})[f'{n}>{m}'] = r
        print(f"{name}, {n} trades then {m}: again {r['again']:.0%} ({r['range'][0]:.0%} to {r['range'][1]:.0%}, {r['accounts']} accounts)   others {r['others']:.0%} ({r['others_range'][0]:.0%} to {r['others_range'][1]:.0%}, {r['others_accounts']})")
# The plainest way to say it: each account's trades cut in two.
first = [any(t['liq'] for t in b) for a, b in halves if any(t['liq'] for t in a)]
rest = [any(t['liq'] for t in b) for a, b in halves if not any(t['liq'] for t in a)]
liq = [t for ts in A for t in ts if t['liq']]
hit = [ts for ts in A if any(t['liq'] for t in ts)]
usual = [-t['pnl'] / st.median([-x['pnl'] for x in ts if x['pnl'] < 0 and not x['liq']] or [1]) for ts in hit for t in ts if t['liq'] and t['pnl'] < 0]
out['liquidated'] = {
    'halves': {'liquidated_in_the_first': len(first), 'again_in_the_second': round(mean(first), 3), 'range': [round(x, 3) for x in drawn([float(x) for x in first])], 'not_in_the_first': len(rest), 'in_the_second': round(mean(rest), 3), 'their_range': [round(x, 3) for x in drawn([float(x) for x in rest])]},
    'accounts_ever': len(hit), 'more_than_once': sum(sum(t['liq'] for t in ts) > 1 for ts in A), 'trades': len(liq), 'share_of_trades': round(len(liq) / out['trades'], 4),
    'share_of_dollars_lost': round(sum(-t['pnl'] for t in liq if t['pnl'] < 0) / sum(-t['pnl'] for ts in A for t in ts if t['pnl'] < 0), 3),
    'against_their_usual_loss': round(st.median(usual), 1), 'below_zero': sum(money(ts) < 0 for ts in hit), 'below_zero_without_them': sum(money([t for t in ts if not t['liq']]) < 0 for ts in hit),
}
print('liquidated:', json.dumps(out['liquidated']), '\n')

# ---- 4. exits from somebody's own trades, held against their next ones ----------------------------------

near = lambda x: min(range(len(GRID)), key=lambda i: abs(GRID[i] - x))
NEVER = 10**9


def ended(t, target=None, stop=None):
    """The trade's result with a take profit or a stop there; the stop first when both lie in one candle."""
    g, s = near(target) if target else None, near(stop) if stop else None
    a = NEVER if g is None else t['up'][g] if t['up'][g] is not None else t['k'] + 1 if t['move'] >= GRID[g] else NEVER
    b = NEVER if s is None else t['dn'][s] if t['dn'][s] is not None else t['k'] + 1 if t['move'] <= -GRID[s] else NEVER
    if a == NEVER and b == NEVER:
        return t['r']
    return -GRID[s] - t['fee'] - 0.0002 if b <= a else GRID[g] - t['fee']


half_hour = [[t for t in ts if 'k' in t and t['end'] - t['at'] >= 30 * 60_000] for ts in A]
lossy = lambda X: [t for t in X if t['r'] <= 0]
gave = lambda X: [t['best'] for t in X if t['r'] <= 0 and t['best'] >= 0.01]
usual_loss = lambda X: st.median([-t['move'] for t in lossy(X)] or [0])
EXITS = {
    'take profit where trades of theirs that lost had been up to': (lambda X: st.median(gave(X)) if gave(X) else None, None),
    'take profit at their usual win': (lambda X: st.median([t['move'] for t in X if t['r'] > 0] or [0]), None),
    'stop at their usual loss': (None, usual_loss),
    'stop at twice their usual loss': (None, lambda X: 2 * usual_loss(X)),
    'both: stop at their usual loss, take profit at twice that': (lambda X: 2 * usual_loss(X), usual_loss),
}
out['exits'] = {}
print(f'exits taken from their own trades (held half an hour or more, {sum(map(len, half_hour)):,} trades): what the next ones would have made more or less')
for n, m in ((10, 20), (20, 40), (40, 40)):
    for name, (target, stop) in EXITS.items():
        per = {}
        for i, ts in enumerate(half_hour):
            for k in range(0, len(ts) - n - m + 1, n):
                X, Y = ts[k : k + n], ts[k + n : k + n + m]
                a, b = target(X) if target else None, stop(X) if stop else None
                if (target and not (a and a > 0.001)) or (stop and not (b and b > 0.001)):
                    continue
                per.setdefault(i, []).append(mean(ended(t, a, b) - t['r'] for t in Y) * 100)
        v = [mean(x) for x in per.values()]
        lo, hi = drawn(v)
        out['exits'].setdefault(name, {})[f'{n}>{m}'] = {'percent_a_trade': round(mean(v), 3), 'range': [round(lo, 3), round(hi, 3)], 'better_for': round(mean(float(x > 0) for x in v), 3), 'accounts': len(v)}
        print(f"  {n}>{m} {name:<60} {mean(v):+.3f}% of the size a trade ({lo:+.3f} to {hi:+.3f}), better for {mean(float(x > 0) for x in v):.0%} of {len(v)}")
if OUT:
    with open(OUT, 'w') as f:
        json.dump(out, f, indent=1)
