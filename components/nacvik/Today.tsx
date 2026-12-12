"use client";

/**
 * Today: home for your own account. Your agent's one sentence, the one next step (its question, your open
 * trade, the next lesson, its calls to judge), and the way there: five lessons, five calls, three yeses, on
 * its own. A visitor's home is the live chart with lesson one instead (TradeScreen's `home`).
 */

import { useMemo } from "react";
import { feeRate } from "@/lib/client/real";
import {
  asDebriefTrade,
  BASICS,
  BASIC_NAME,
  COURSE_N,
  lessonLine,
  numbered,
} from "@/lib/course/debrief";
import { LESSON_TITLE, nextStep, type Next } from "@/lib/agent/next";
import { useNow } from "@/components/kit";
import { Face, type Eye } from "./kit/Face";
import { signed, tone } from "./bits";
import { useJudge } from "./Judge";
import { useHx } from "./state";
import { pnlNow } from "./trade/Cards";

export function TodayView() {
  const h = useHx();
  const { v } = h;
  const r = h.ready;
  const j = useJudge();
  useNow();
  const closed = useMemo(
    () =>
      h.example
        ? []
        : (v.me?.you.closed ?? []).filter(
            (p) => p.closed_at != null && p.exit != null,
          ),
    [h.example, v.me],
  );
  const all = v.positions();
  const mine = all.find((p) => p.by === "you") ?? null;
  const itsPos = all.find((p) => p.by === "agent") ?? null;
  const coming =
    !v.funded &&
    Boolean(
      (v.real.activity ?? []).find(
        (a) => a.kind === "deposit" && a.status === "pending",
      ),
    );
  const n = nextStep({
    wallet: h.example || (v.signedIn && !v.guest),
    funded: h.example || v.funded,
    coming,
    closed: h.example ? Math.max(closed.length, r.you) : closed.length,
    open: mine
      ? { symbol: mine.symbol, side: mine.side, pnl: pnlNow(v, mine) }
      : null,
    ask: h.proposal
      ? { symbol: h.proposal.symbol, side: h.proposal.side }
      : null,
    its: itsPos
      ? { symbol: itsPos.symbol, side: itsPos.side, pnl: pnlNow(v, itsPos) }
      : null,
    judge: j.waiting.length,
    step: r.step,
    calls: r.calls,
    yes: r.yes,
  });
  const eye: Eye =
    r.step >= 3
      ? "own"
      : n.key === "answer"
        ? "asking"
        : r.step >= 1
          ? "learning"
          : "reading";
  const act = () => {
    if (n.to === "deposit") return v.open("deposit");
    if (n.to === "connect") return v.connect();
    // Judging lands on the call itself, not the top of the agent's page.
    if (n.key === "judge") return h.go("agent", "#call");
    h.go(n.to === "agent" ? "agent" : "desk");
  };
  const loading = !h.example && v.loading;
  return (
    <div
      className="mx-auto w-full max-w-[640px] lg:max-w-[1040px] px-4 lg:px-0 pt-2 lg:pt-8 pb-10 lg:grid lg:grid-cols-2 lg:gap-14 lg:items-start"
      data-today
    >
      {/* On a desktop the way there stands beside the next step; on a phone it follows it. */}
      <div className="min-w-0">
        <div className="flex gap-3 items-start" data-today-voice>
          <Face eye={eye} size={40} blink className="shrink-0 mt-0.5" />
          <div className="min-w-0">
            <p
              className="text-[12px] font-bold tracking-[0.08em] uppercase"
              style={{ color: "var(--ink-3)" }}
            >
              <span style={{ color: "var(--agent)" }}>Your agent</span>
            </p>
            <p className="mt-1 text-[19px] leading-snug [text-wrap:pretty]">
              {h.readText || "Reading the market."}
            </p>
          </div>
        </div>

        {loading ? (
          <span className="skel block mt-5 h-[220px] rounded-[24px]" />
        ) : (
          <NextCard n={n} onGo={act} example={h.example} />
        )}
      </div>

      <Way closed={closed} />
    </div>
  );
}

/** The one next step: dark, one line, one button. `compact` fits a phone's thumb zone, under the live chart. */
export function NextCard({
  n,
  onGo,
  className = "",
  compact = false,
  example = false,
}: {
  n: Next;
  onGo: () => void;
  className?: string;
  compact?: boolean;
  example?: boolean;
}) {
  if (compact)
    return (
      <div className={className} data-next={n.key}>
        <section
          className="rounded-[20px] pl-4 pr-2.5 py-3 flex items-center gap-3"
          style={{ background: "var(--ink)", color: "var(--on-ink)" }}
        >
          <div className="flex-1 min-w-0">
            <p
              className="text-[11px] font-bold tracking-[0.08em] uppercase num"
              style={{ color: "rgba(255,255,255,.62)" }}
            >
              {n.eyebrow}
            </p>
            <p className="mt-0.5 text-[16px] leading-[1.25] font-semibold [text-wrap:balance]">
              {n.title}
            </p>
          </div>
          <button
            type="button"
            onClick={onGo}
            className="press shrink-0 h-12 px-5 rounded-full text-[15.5px] font-semibold"
            style={{ background: "var(--paper)", color: "var(--ink)" }}
            data-next-go
          >
            Try it
          </button>
        </section>
        <p
          className="mt-1.5 text-center text-[12.5px]"
          style={{ color: "var(--ink-3)" }}
        >
          {n.sub}
        </p>
      </div>
    );
  return (
    <section
      key={n.key}
      className={`mt-5 rounded-[24px] p-5 lg:p-6 ${className}`}
      style={{
        background: "var(--ink)",
        color: "var(--on-ink)",
        animation: "rise .24s cubic-bezier(.2,.7,.2,1)",
      }}
      data-next={n.key}
    >
      <div className="flex items-center justify-between gap-3">
        <p
          className="text-[12px] font-bold tracking-[0.08em] uppercase num"
          style={{ color: "rgba(255,255,255,.62)" }}
        >
          {n.eyebrow}
        </p>
        {example ? (
          <span
            className="shrink-0 rounded-[5px] px-1.5 py-[2px] text-[11px] font-semibold tracking-[0.06em] uppercase"
            style={{
              color: "rgba(255,255,255,.7)",
              boxShadow: "inset 0 0 0 1px rgba(255,255,255,.35)",
            }}
          >
            Example
          </span>
        ) : (
          n.lesson != null && (
            <span
              className="flex gap-1.5 shrink-0"
              aria-label={`Lesson ${n.lesson} of ${COURSE_N}`}
            >
              {Array.from({ length: COURSE_N }, (_, i) => (
                <span
                  key={i}
                  className="block w-[9px] h-[9px] rounded-full"
                  style={
                    i < n.lesson! - 1
                      ? { background: "#fff" }
                      : { boxShadow: "inset 0 0 0 1.5px rgba(255,255,255,.55)" }
                  }
                />
              ))}
            </span>
          )
        )}
      </div>
      <h2 className="mt-2 text-[26px] lg:text-[30px] leading-[1.12] font-bold tracking-[-0.02em] [text-wrap:balance]">
        {n.title}
      </h2>
      <p
        className="mt-2 text-[15.5px] leading-snug"
        style={{ color: "rgba(255,255,255,.66)" }}
      >
        {n.sub}
      </p>
      <button
        type="button"
        onClick={onGo}
        className="press mt-5 w-full h-[56px] rounded-full text-[17px] font-semibold"
        style={{ background: "var(--paper)", color: "var(--ink)" }}
        data-next-go
      >
        {n.cta}
      </button>
    </section>
  );
}

/**
 * The way there, one row a stage: the five lessons (each with what it made or cost, one tap from What if), then
 * Shadow mode, Supervised and On its own. Only what closed counts.
 */
function Way({
  closed,
}: {
  closed: NonNullable<ReturnType<typeof useHx>["v"]["me"]>["you"]["closed"];
}) {
  const h = useHx();
  const r = h.ready;
  const rate = feeRate(h.v.real);
  const book = useMemo(() => numbered(closed.map(asDebriefTrade)), [closed]);
  // The example account has its place on the way without trades of its own to open.
  const done = Math.min(COURSE_N, Math.max(book.length, h.example ? r.you : 0));
  type Row = {
    key: string;
    mark: "done" | "next" | "later" | "calls" | "yes" | "own";
    on: boolean;
    title: string;
    line: string;
    right?: number;
    open?: () => void;
  };
  const rows: Row[] = [];
  BASICS.forEach((b, i) => {
    const x = book[i];
    const n = i + 1;
    if (x)
      rows.push({
        key: b,
        mark: "done",
        on: true,
        title: `${n} · ${BASIC_NAME[b]}`,
        line: lessonLine(n, x.t, rate)?.you ?? `Trade ${n} · ${x.t.symbol}`,
        right: x.t.pnl ?? 0,
        open: () => h.setReplay({ kind: "trade", id: x.t.id }),
      });
    else if (n <= done)
      rows.push({
        key: b,
        mark: "done",
        on: true,
        title: `${n} · ${BASIC_NAME[b]}`,
        line: LESSON_TITLE[b],
      });
    else
      rows.push({
        key: b,
        mark: n === done + 1 ? "next" : "later",
        on: n === done + 1,
        title: `${n} · ${BASIC_NAME[b]}`,
        line: n === done + 1 ? "Your next trade" : LESSON_TITLE[b],
      });
  });
  rows.push({
    key: "calls",
    mark: "calls",
    on: r.step === 1,
    title: "Shadow mode",
    line:
      r.step >= 1
        ? `It calls. You judge. ${r.calls} of 5 calls, no money`
        : "It writes your strategy, then calls. You judge 5, no money",
  });
  rows.push({
    key: "yes",
    mark: "yes",
    on: r.step === 2,
    title: "Supervised",
    line:
      r.step >= 2
        ? `It asks. You decide. ${r.yes} of 3 yeses`
        : "It asks. You decide. 3 yeses",
  });
  rows.push({
    key: "own",
    mark: "own",
    on: r.step === 3,
    title: "On its own",
    line: "It trades. You watch. One tap takes it back",
  });
  return (
    <section className="mt-8 lg:mt-1 min-w-0" data-way>
      <div className="flex items-baseline justify-between gap-3 mb-1">
        <h2
          className="text-[12px] font-bold tracking-[0.08em] uppercase"
          style={{ color: "var(--ink-3)" }}
        >
          The way there
        </h2>
        <span className="text-[13px]" style={{ color: "var(--ink-3)" }}>
          only what closed counts
        </span>
      </div>
      <ol>
        {rows.map((x, i) => {
          const dim = !x.on && x.mark !== "done";
          const body = (
            <>
              <span className="relative w-[34px] shrink-0 self-stretch flex justify-center">
                {i > 0 && (
                  <span
                    className="absolute top-0 h-[14px] w-px"
                    style={{ background: "var(--line)" }}
                  />
                )}
                <span className="mt-[18px]">
                  <Mark k={x.mark} on={x.on} />
                </span>
              </span>
              <span
                className="flex-1 min-w-0 py-3.5"
                style={{ borderTop: i ? "1px solid var(--line)" : undefined }}
              >
                <span className="flex items-baseline justify-between gap-3">
                  <span
                    className="text-[17px] font-semibold truncate"
                    style={{ color: dim ? "var(--ink-3)" : "var(--ink)" }}
                  >
                    {x.title}
                  </span>
                  {x.right != null && (
                    <span
                      className="text-[16px] font-bold num shrink-0"
                      style={{ color: tone(x.right) }}
                    >
                      {signed(x.right)}
                    </span>
                  )}
                </span>
                <span
                  className="block mt-0.5 text-[14.5px] leading-snug [text-wrap:pretty]"
                  style={{ color: dim ? "var(--ink-3)" : "var(--ink-2)" }}
                >
                  {x.line}
                </span>
              </span>
            </>
          );
          return (
            <li key={x.key} data-way-row={x.key}>
              {x.open ? (
                <button
                  type="button"
                  onClick={x.open}
                  className="press w-full flex gap-2 text-left"
                >
                  {body}
                </button>
              ) : (
                <div className="flex gap-2">{body}</div>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** Each stage's mark, the thirteen marks' own: a dot for a lesson, rings for its calls, pairs for your yeses, its face. */
function Mark({
  k,
  on,
}: {
  k: "done" | "next" | "later" | "calls" | "yes" | "own";
  on: boolean;
}) {
  const grey = "var(--ink-3)";
  if (k === "done")
    return (
      <span
        className="block w-[12px] h-[12px] rounded-full"
        style={{ background: "var(--ink)" }}
      />
    );
  if (k === "next")
    return (
      <span
        className="block w-[12px] h-[12px] rounded-full"
        style={{ boxShadow: "inset 0 0 0 2.4px var(--ink)" }}
      />
    );
  if (k === "later")
    return (
      <span
        className="block w-[11px] h-[11px] rounded-full"
        style={{ boxShadow: `inset 0 0 0 1.5px ${grey}` }}
      />
    );
  if (k === "own") return <Face eye={on ? "own" : "off"} size={22} />;
  const c = on ? "var(--agent)" : grey;
  return (
    <svg
      width={k === "calls" ? 30 : 34}
      height="10"
      viewBox={k === "calls" ? "0 0 30 10" : "0 0 34 10"}
      aria-hidden
    >
      {k === "calls"
        ? [5, 15, 25].map((x) => (
            <circle
              key={x}
              cx={x}
              cy={5}
              r={3.6}
              fill="none"
              stroke={c}
              strokeWidth={1.4}
              strokeDasharray={on ? undefined : "1.6 1.6"}
            />
          ))
        : [5.5, 17, 28.5].map((x) => (
            <g key={x}>
              <circle cx={x - 2.6} cy={5} r={2.1} fill={c} />
              <circle
                cx={x + 2.6}
                cy={5}
                r={2.3}
                fill="none"
                stroke={c}
                strokeWidth={1.2}
              />
            </g>
          ))}
    </svg>
  );
}
