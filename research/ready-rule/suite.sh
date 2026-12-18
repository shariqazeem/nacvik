#!/bin/bash
# The whole test, as published: today's rule (the app's own function) and the alternatives, on strategies with no
# edge and with one. Results in research/ready-rule/results/. About 15 minutes on a laptop.
set -e
cd "$(dirname "$0")/../.."
R=research/ready-rule/run.ts
RULES=${RULES:-today,app,naive-t30}
for rate in 2 4 6; do
  npx tsx $R --agents 2000 --days 120 --rate $rate --rules $RULES --out null-rate$rate.json
done
npx tsx $R --agents 2000 --days 120 --rate 4 --sides written --rules $RULES --out null-written.json
npx tsx $R --agents 500 --days 120 --rate 4 --adapt --rules $RULES --out null-adapt.json
npx tsx $R --agents 2000 --days 120 --rate 4 --free --rules $RULES --out null-free.json
for edge in 0.15 0.25 0.35; do
  npx tsx $R --agents 1000 --days 120 --rate 4 --edge $edge --rules $RULES --out edge$edge-rate4.json
  npx tsx $R --agents 1000 --days 120 --rate 6 --edge $edge --rules $RULES --out edge$edge-rate6.json
done
# Other sets of bet sizes: a little faster for a real edge, closer to the 1-in-20 limit with no fees. The app keeps its own.
npx tsx $R --agents 1000 --days 120 --rate 4 --free --rules app,grid-mid,grid-low,grid-three --out grid-free.json
npx tsx $R --agents 1000 --days 120 --rate 4 --edge 0.35 --rules app,grid-mid,grid-low,grid-three --out grid-edge0.35.json
