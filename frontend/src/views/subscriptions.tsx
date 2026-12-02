import { type ReactElement } from "react";
import { formatMinor, type Category, type Currency, type RecurringFrequency, type RecurringSegment, type Transaction } from "../api";
import { categoryPath, isIncomeTx } from "../categories";
import { BackButton } from "../components/BackButton";
import { Money } from "../components/Money";
import { clickableProps } from "../components/clickable";
import { openTransactionDialog } from "../dialogs/transaction";
import { goBack } from "../nav";
import { render } from "../render";
import { state } from "../state";
import { fmtDate } from "../ui";
import { todayInJerusalem } from "./list";

/** One active repeating series as shown in the Subscription Hub. */
export interface ActiveSubscription {
  seriesId: number;
  frequency: RecurringFrequency;
  isIncome: boolean;
  /** Positive agorot for the next scheduled charge (live FX estimate if foreign). */
  amountAgorot: number;
  /** Monthly equivalent in agorot (annual divided by 12). */
  monthlyEquivAgorot: number;
  /** Annualized total in agorot (monthly times 12). */
  annualEquivAgorot: number;
  /** Calendar days from today until the next charge. */
  daysUntil: number;
  day: number;
  endMonth: string | null;
  foreign?: { currency: Currency; orig_minor: number };
  nextTx: Transaction;
}

export interface SubscriptionSummary {
  monthlyEquivAgorot: number;
  annualTotalAgorot: number;
  monthlyCount: number;
  annualCount: number;
}

const MS_PER_DAY = 86_400_000;

function daysBetweenIso(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / MS_PER_DAY);
}

/** Collect every repeating series that still has at least one upcoming occurrence, using its earliest upcoming charge. */
export function activeSubscriptions(txs: Transaction[], recurring: RecurringSegment[], cats: Category[], today = todayInJerusalem()): ActiveSubscription[] {
  const segById = new Map(recurring.map((s) => [s.id, s]));
  const earliest = new Map<number, Transaction>();
  for (const t of txs) {
    if (!t.upcoming || t.recurring_series_id == null) continue;
    const prev = earliest.get(t.recurring_series_id);
    if (!prev || t.date < prev.date) earliest.set(t.recurring_series_id, t);
  }
  const out: ActiveSubscription[] = [];
  for (const [seriesId, nextTx] of earliest) {
    const seg = nextTx.recurring_segment_id != null ? segById.get(nextTx.recurring_segment_id) : undefined;
    const frequency: RecurringFrequency = seg?.frequency ?? "monthly";
    const amountAgorot = Math.abs(nextTx.amount_agorot);
    out.push({
      seriesId,
      frequency,
      isIncome: isIncomeTx(cats, nextTx),
      amountAgorot,
      monthlyEquivAgorot: frequency === "annual" ? Math.round(amountAgorot / 12) : amountAgorot,
      annualEquivAgorot: frequency === "annual" ? amountAgorot : amountAgorot * 12,
      daysUntil: daysBetweenIso(today, nextTx.date),
      day: seg?.day ?? Number(nextTx.date.slice(8)),
      endMonth: seg?.end_month ?? null,
      foreign: nextTx.upcoming_fx,
      nextTx,
    });
  }
  return out;
}

export function summarizeSubscriptions(items: ActiveSubscription[]): SubscriptionSummary {
  let monthlyEquivAgorot = 0;
  let annualTotalAgorot = 0;
  let monthlyCount = 0;
  let annualCount = 0;
  for (const item of items) {
    monthlyEquivAgorot += item.monthlyEquivAgorot;
    annualTotalAgorot += item.annualEquivAgorot;
    if (item.frequency === "annual") annualCount++;
    else monthlyCount++;
  }
  return { monthlyEquivAgorot, annualTotalAgorot, monthlyCount, annualCount };
}

/** Count of active repeating series across both sides (shown on the Settings row). */
export function activeSubscriptionCount(): number {
  const seen = new Set<number>();
  for (const t of state.txs) if (t.upcoming && t.recurring_series_id != null) seen.add(t.recurring_series_id);
  return seen.size;
}

function countdownLabel(days: number): string {
  if (days <= 0) return "היום";
  if (days === 1) return "מחר";
  if (days === 2) return "בעוד יומיים";
  return `בעוד ${days} ימים`;
}

function endMonthLabel(ym: string): string {
  return `${ym.slice(5)}/${ym.slice(0, 4)}`;
}

function countBreakdown(s: SubscriptionSummary): string {
  const parts: string[] = [];
  if (s.monthlyCount) parts.push(s.monthlyCount === 1 ? "חודשי אחד" : `${s.monthlyCount} חודשיים`);
  if (s.annualCount) parts.push(s.annualCount === 1 ? "שנתי אחד" : `${s.annualCount} שנתיים`);
  return parts.join(" · ");
}

function SubscriptionRow({ item }: { item: ActiveSubscription }) {
  const cls = item.isIncome ? "income" : "expense";
  const path = categoryPath(state.cats, item.nextTx.category_id);
  const soon = !item.isIncome && item.frequency === "annual" && item.daysUntil <= 30;
  const metaParts = [item.frequency === "annual" ? `חיוב הבא: ${fmtDate(item.nextTx.date)}` : `כל ${item.day} בחודש · הבא ${fmtDate(item.nextTx.date)}`];
  if (item.endMonth) metaParts.push(`עד ${endMonthLabel(item.endMonth)}`);
  return (
    <div className={`row sub-row clickable${soon ? " sub-soon" : ""}`} {...clickableProps(() => openTransactionDialog(item.nextTx))}>
      <div className="grow">
        <div className="name">
          {item.nextTx.note.trim() ? (
            <>
              <bdi>{item.nextTx.note.trim()}</bdi>
              <span className="muted sub-cat">{` · ${path}`}</span>
            </>
          ) : (
            path
          )}
        </div>
        <div className="sub-meta">
          {soon && <span className={`sp-tag ${item.daysUntil <= 3 ? "warn" : "prod"}`}>{countdownLabel(item.daysUntil)}</span>}
          <span className="muted">{metaParts.join(" · ")}</span>
        </div>
        {item.foreign && <div className="fxline">{`${formatMinor(Math.abs(item.foreign.orig_minor), item.foreign.currency)} · שער אחרון`}</div>}
      </div>
      <div className="sub-amt">
        <div className="sub-price">
          <Money agorot={item.amountAgorot} cls={cls} />
          <span className="muted sub-unit">{item.frequency === "annual" ? "/שנה" : "/חודש"}</span>
        </div>
        {item.frequency === "annual" && (
          <div className="muted sub-equiv">
            {"≈ "}
            <Money agorot={item.monthlyEquivAgorot} whole />
            {"/חודש"}
          </div>
        )}
      </div>
    </div>
  );
}

export function subscriptionsView(): ReactElement {
  return <SubscriptionsScreen />;
}

function SubscriptionsScreen() {
  const isIncome = state.subKind === "income";
  const all = activeSubscriptions(state.txs, state.recurring, state.cats);
  const items = all.filter((x) => x.isIncome === isIncome);
  const summary = summarizeSubscriptions(items);
  const annuals = items.filter((x) => x.frequency === "annual").sort((a, b) => a.nextTx.date.localeCompare(b.nextTx.date));
  const monthlies = items.filter((x) => x.frequency === "monthly").sort((a, b) => b.amountAgorot - a.amountAgorot || a.day - b.day);
  const cls = isIncome ? "income" : "expense";

  return (
    <div>
      <div className="card filterbar">
        <BackButton onClick={() => goBack("settings")} />
        <div className="grow">
          <div className="name">תשלומים חוזרים</div>
        </div>
        <button type="button" className="btn primary small" onClick={() => openTransactionDialog(undefined, isIncome, undefined, true)}>
          + הוספה
        </button>
      </div>

      <div className="seg">
        <button type="button" aria-pressed={!isIncome} onClick={() => ((state.subKind = "expense"), render())}>
          הוצאות
        </button>
        <button type="button" aria-pressed={isIncome} onClick={() => ((state.subKind = "income"), render())}>
          הכנסות
        </button>
      </div>

      {items.length > 0 ? (
        <>
          <div className="sub-stats">
            <div className="card">
              <div className="label">ממוצע חודשי</div>
              <div className="value">
                <Money agorot={summary.monthlyEquivAgorot} cls={cls} />
              </div>
              <div className="muted sub-count">{countBreakdown(summary)}</div>
            </div>
            <div className="card">
              <div className="label">סה״כ שנתי</div>
              <div className="value">
                <Money agorot={summary.annualTotalAgorot} whole cls={cls} />
              </div>
              <div className="muted sub-count">{isIncome ? "הכנסה שנתית קבועה" : "כולל חלוקה חודשית של שנתיים"}</div>
            </div>
          </div>

          {annuals.length > 0 && (
            <>
              <div className="daylabel">{`שנתיים (${annuals.length})`}</div>
              <div className="card rows">
                {annuals.map((item) => (
                  <SubscriptionRow key={item.seriesId} item={item} />
                ))}
              </div>
              {!isIncome && <div className="sfoot top">התראת פוש נשלחת אוטומטית 3 ימים לפני כל חיוב שנתי.</div>}
            </>
          )}

          {monthlies.length > 0 && (
            <>
              <div className="daylabel">{`חודשיים (${monthlies.length})`}</div>
              <div className="card rows">
                {monthlies.map((item) => (
                  <SubscriptionRow key={item.seriesId} item={item} />
                ))}
              </div>
            </>
          )}
        </>
      ) : (
        <div className="empty">{isIncome ? "אין הכנסות חוזרות פעילות" : "אין מנויים או הוצאות חוזרות פעילות"}</div>
      )}
    </div>
  );
}
