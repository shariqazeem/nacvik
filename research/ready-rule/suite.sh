#!/bin/bash
# The whole test, as published: the app's own rule, the ones it replaced, and the alternatives, on strategies with no
# edge and with one. Results in research/ready-rule/results/. Three at a time, about half an hour on a laptop.
set -e
cd "$(dirname "$0")/../.."
RULES=${RULES:-today,sequential,app,naive-t30}
ANY="--pairs 6 --perpair 2 --perday 6 --rate 12"
{
  for rate in 2 4 6; do echo "--agents 2000 --rate $rate --rules $RULES --out null-rate$rate.json"; done
  echo "--agents 2000 --rate 4 --sides written --rules $RULES --out null-written.json"
  echo "--agents 500 --rate 4 --adapt --rules $RULES --out null-adapt.json"
  echo "--agents 2000 --rate 4 --free --rules $RULES --out null-free.json"
  # Practice on any pair (22 Dec): six pairs at once, both ways and one way only, with fees and without.
  for sides in both one; do
    echo "--agents 2000 $ANY --sides $sides --rules sequential,app --out any-$sides.json"
    echo "--agents 2000 $ANY --sides $sides --free --rules sequential,app --out any-$sides-free.json"
  done
  for edge in 0.15 0.25 0.35; do
    for rate in 4 6; do echo "--agents 1000 --rate $rate --edge $edge --rules $RULES --out edge$edge-rate$rate.json"; done
    echo "--agents 1000 $ANY --edge $edge --rules app --out any-edge$edge.json"
  done
  # Other sets of bet sizes: a little faster for a real edge, closer to the 1-in-20 limit with no fees. The app keeps its own.
  echo "--agents 1000 --rate 4 --free --rules app,grid-mid,grid-low,grid-three --out grid-free.json"
  echo "--agents 1000 --rate 4 --edge 0.35 --rules app,grid-mid,grid-low,grid-three --out grid-edge0.35.json"
} | xargs -P 3 -L 1 npx tsx research/ready-rule/run.ts --days 120
