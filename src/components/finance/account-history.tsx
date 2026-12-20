"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState, useTransition } from "react";
import type { CSSProperties } from "react";
import { accountHistoryAction, attachFileAction, voidPaymentAction } from "@/app/actions/finance";
import { DropOverlay, useFileDrop } from "@/components/forms/file-drop";
import { INPUT } from "@/components/forms/form-kit";
import { useToast } from "@/components/layout/toast-provider";
import { Button, Icon } from "@/components/ui";
import { HISTORY_PAGE, quickRanges, type AccountHistoryView, type HistoryPeriod } from "@/lib/account-periods";
import { formatMoney, formatSignedMoney } from "@/lib/format";
import { formatQuoteDay, manilaDateKey } from "@/lib/quotations";
import { formatStamp, prepareUpload } from "./record-trail";
import type { AccountHistoryLine, MoneyAccountType } from "@/types";

const KIND_STYLE: Record<AccountHistoryLine["kind"], { icon: string; fg: string; bg: string }> = {
  opening: { icon: "wallet", fg: "var(--text-secondary)", bg: "var(--surface-inset)" },
  unentered: { icon: "clock", fg: "var(--text-secondary)", bg: "var(--surface-inset)" },
  in: { icon: "arrow-down", fg: "var(--status-positive)", bg: "var(--status-positive-soft)" },
  "transfer-in": { icon: "arrow-left-right", fg: "var(--status-positive)", bg: "var(--status-positive-soft)" },
  out: { icon: "arrow-up", fg: "var(--status-negative)", bg: "var(--status-negative-soft)" },
  "transfer-out": { icon: "arrow-left-right", fg: "var(--status-negative)", bg: "var(--status-negative-soft)" },
  adjustment: { icon: "sliders-horizontal", fg: "var(--text-secondary)", bg: "var(--surface-inset)" },
};

/** Where a line's linked invoice or bill opens. */
function linkedHref(ref: string): string {
  return ref.startsWith("INV-")
    ? `/finance?tab=receivables&invoice=${encodeURIComponent(ref)}`
    : `/finance?tab=payables&bill=${encodeURIComponent(ref)}`;
}

/** What the drawer fetched beyond the history it was sent. */
interface Fetched {
  base: AccountHistoryView;
  lines: AccountHistoryLine[];
  /** By "month:2026-11", "week:2026-11-23" or "day:2026-11-26". */
  periods: Record<string, AccountHistoryLine[]>;
}

/**
 * An account's history, newest first: what each line was, with whom, the
 * balance after it, who recorded it and when, and the documents behind it,
 * each opening in a new tab. A document can be attached to any line here; on
 * a sale or expense it goes on the invoice or bill, where its other papers are.
 */
export function AccountHistory({
  accountRef,
  accountType,
  history,
  balanceCents,
  isAdmin,
  onOpenPayment,
}: {
  accountRef: string;
  accountType: MoneyAccountType;
  /** The newest lines and the totals by period; the rest load as asked for. */
  history: AccountHistoryView;
  balanceCents: number;
  isAdmin: boolean;
  onOpenPayment: (ref: string) => void;
}) {
  const [view, setView] = useState<"all" | HistoryPeriod>("all");
  const [open, setOpen] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  // Lines fetched after the first page, and each opened period's lines. Kept
  // with the history they extend, so a refresh after a change starts afresh.
  const [fetched, setFetched] = useState<Fetched | null>(null);
  const mine: Fetched = fetched?.base === history ? fetched : { base: history, lines: [], periods: {} };
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const lines = useMemo(() => [...history.lines, ...mine.lines], [history.lines, mine.lines]);
  const periods = view === "all" ? [] : history.periods[view];
  const left = history.total - lines.length;

  const extend = (change: (now: Fetched) => Fetched) =>
    setFetched((now) => change(now?.base === history ? now : { base: history, lines: [], periods: {} }));

  const loadEarlier = async (all: boolean) => {
    setBusy("earlier");
    setFailed(null);
    try {
      const result = await accountHistoryAction(accountRef, { offset: lines.length, limit: all ? left : HISTORY_PAGE });
      if (result.ok) extend((now) => ({ ...now, lines: [...now.lines, ...result.lines] }));
      else setFailed(result.error);
    } catch {
      setFailed("The earlier lines could not be loaded. Check the connection and try again.");
    } finally {
      setBusy(null);
    }
  };

  const togglePeriod = async (period: HistoryPeriod, key: string) => {
    if (open === key) {
      setOpen(null);
      return;
    }
    setOpen(key);
    const id = `${period}:${key}`;
    if (mine.periods[id]) return;
    setBusy(id);
    setFailed(null);
    try {
      const result = await accountHistoryAction(accountRef, { period, key });
      if (result.ok) extend((now) => ({ ...now, periods: { ...now.periods, [id]: result.lines } }));
      else setFailed(result.error);
    } catch {
      setFailed("That period could not be loaded. Check the connection and try again.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 style={{ margin: 0, fontFamily: "var(--font-display)", fontSize: "13.5px", fontWeight: 700 }}>Account history</h3>
        <Button size="sm" variant={exporting ? "primary" : "secondary"} icon="file-text" onClick={() => setExporting((now) => !now)}>
          Export PDF
        </Button>
      </div>
      {exporting && <SheetExport accountRef={accountRef} cash={accountType === "cash"} onClose={() => setExporting(false)} />}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="tablist" aria-label="Show history" className="flex items-center" style={TOGGLE}>
          {VIEWS.map((option) => {
            const on = view === option.key;
            return (
              <button
                key={option.key}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => {
                  setView(option.key);
                  setOpen(null);
                }}
                style={{
                  ...TOGGLE_BUTTON,
                  fontWeight: on ? 700 : 500,
                  color: on ? "var(--text-accent)" : "var(--text-secondary)",
                  background: on ? "var(--accent-soft)" : "transparent",
                }}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      </div>
      <span style={{ fontSize: "11.5px", color: "var(--text-muted)" }}>
        {view === "all"
          ? `${history.movements} ${history.movements === 1 ? "transaction" : "transactions"} · ${history.documents} ${history.documents === 1 ? "document" : "documents"} · newest first`
          : `Money in and out ${view === "day" ? "each day" : view === "week" ? "each week, Monday to Sunday" : "each month"}, newest first. Click a ${view} to see its transactions.`}
      </span>

      {view !== "all" && (
        <div style={{ border: "1px solid var(--border-default)", borderRadius: 12, overflow: "hidden" }}>
          <div className={PERIOD_GRID} style={{ padding: "7px 12px", background: "var(--gray-25)", borderBottom: "1px solid var(--border-subtle)" }}>
            {["Period", "Money in", "Money out", "Net", "Balance at end"].map((label, index) => (
              <span key={label} style={{ ...HEAD, textAlign: index === 0 ? "left" : "right" }}>
                {label}
              </span>
            ))}
          </div>
          {periods.map((period) => {
            const expanded = open === period.key;
            return (
              <div key={period.key} style={{ borderBottom: "1px solid var(--gray-50)" }}>
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => void togglePeriod(view, period.key)}
                  className={`${PERIOD_GRID} w-full hover:bg-[var(--surface-hover)]`}
                  style={{
                    padding: "9px 12px",
                    border: "none",
                    background: expanded ? "var(--accent-soft)" : "transparent",
                    cursor: "pointer",
                    textAlign: "left",
                    fontFamily: "var(--font-body)",
                    color: "var(--text-primary)",
                    fontVariantNumeric: "tabular-nums",
                  }}
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <Icon
                      name="chevron-right"
                      size={13}
                      color="var(--text-muted)"
                      style={{ flex: "0 0 auto", transform: expanded ? "rotate(90deg)" : "none", transition: "transform var(--dur-fast) var(--ease-standard)" }}
                    />
                    <span className="flex min-w-0 flex-col leading-tight">
                      <span style={{ fontSize: "12.5px", fontWeight: 600 }}>{period.label}</span>
                      <span style={{ fontSize: "10.5px", color: "var(--text-muted)" }}>
                        {period.count} {period.count === 1 ? "transaction" : "transactions"}
                      </span>
                    </span>
                  </span>
                  <span style={{ ...FIGURE, color: period.inCents ? "var(--status-positive)" : "var(--text-muted)" }}>
                    {period.inCents ? formatMoney(period.inCents) : "—"}
                  </span>
                  <span style={{ ...FIGURE, color: period.outCents ? "var(--status-negative)" : "var(--text-muted)" }}>
                    {period.outCents ? formatMoney(period.outCents) : "—"}
                  </span>
                  <span style={{ ...FIGURE, fontWeight: 600 }}>{formatSignedMoney(period.netCents)}</span>
                  <span style={{ ...FIGURE, fontWeight: 700 }}>{formatMoney(period.closingCents)}</span>
                </button>
                {expanded && (
                  <div style={{ borderTop: "1px solid var(--border-subtle)", background: "var(--surface-card)", paddingLeft: 14 }}>
                    {(mine.periods[`${view}:${period.key}`] ?? []).map((line) => (
                      <HistoryLine key={`${line.kind}-${line.ref}`} line={line} isAdmin={isAdmin} onOpenPayment={onOpenPayment} />
                    ))}
                    {!mine.periods[`${view}:${period.key}`] && (
                      <div style={{ padding: "10px 12px", fontSize: "12px", color: failed && busy === null ? "var(--status-negative)" : "var(--text-muted)" }}>
                        {busy === `${view}:${period.key}` || !failed ? `Loading ${period.count} ${period.count === 1 ? "transaction" : "transactions"}…` : failed}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          {periods.length === 0 && (
            <div style={{ padding: "16px 12px", fontSize: "12px", color: "var(--text-muted)" }}>Nothing has moved through this account yet.</div>
          )}
          <div className="flex items-center justify-between gap-3" style={{ padding: "9px 12px", background: "var(--gray-25)" }}>
            <span style={{ fontSize: "11.5px", color: "var(--text-muted)" }}>Balance today</span>
            <span style={{ fontSize: "13px", fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>{formatMoney(balanceCents)}</span>
          </div>
        </div>
      )}

      {view === "all" && (
      <div style={{ border: "1px solid var(--border-default)", borderRadius: 12, overflow: "hidden" }}>
        {lines.map((line) => (
          <HistoryLine key={`${line.kind}-${line.ref}`} line={line} isAdmin={isAdmin} onOpenPayment={onOpenPayment} />
        ))}
        {left > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2" style={{ padding: "9px 12px", borderBottom: "1px solid var(--gray-50)" }}>
            <span style={{ fontSize: "11.5px", color: failed ? "var(--status-negative)" : "var(--text-muted)" }}>
              {failed ?? `Showing the newest ${lines.length.toLocaleString("en-US")} of ${history.total.toLocaleString("en-US")} lines`}
            </span>
            <span className="flex gap-2">
              <Button size="sm" variant="secondary" disabled={busy !== null} onClick={() => void loadEarlier(false)}>
                {busy === "earlier" ? "Loading…" : `Show ${Math.min(HISTORY_PAGE, left)} earlier`}
              </Button>
              <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => void loadEarlier(true)}>
                Show all
              </Button>
            </span>
          </div>
        )}
        <div className="flex items-center justify-between gap-3" style={{ padding: "9px 12px", background: "var(--gray-25)" }}>
          <span style={{ fontSize: "11.5px", color: "var(--text-muted)" }}>{left > 0 ? "Balance today, the sum of every line" : "Balance today, the sum of every line above"}</span>
          <span style={{ fontSize: "13px", fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>{formatMoney(balanceCents)}</span>
        </div>
      </div>
      )}
      {view === "all" && history.movements === 0 && (
        <span style={{ fontSize: "11.5px", color: "var(--text-muted)" }}>Nothing has moved through this account since it was opened.</span>
      )}
    </section>
  );
}

/**
 * The petty cash sheet for a range of days, as a PDF: quick ranges or any two
 * dates, viewed in a new tab or downloaded. Manila days, as the history is.
 */
function SheetExport({ accountRef, cash, onClose }: { accountRef: string; cash: boolean; onClose: () => void }) {
  const today = manilaDateKey(new Date());
  const ranges = quickRanges(today);
  const [from, setFrom] = useState(ranges[2].from);
  const [to, setTo] = useState(today);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to) && from <= to;
  const href = (download: boolean) =>
    `/api/finance/accounts/${encodeURIComponent(accountRef)}/sheet?from=${from}&to=${to}${download ? "&download=1" : ""}`;

  return (
    <div className="flex flex-col gap-2.5" style={{ padding: "10px 12px", border: "1px solid var(--border-default)", borderRadius: 12, background: "var(--gray-25)" }}>
      <span style={{ fontSize: "11.5px", color: "var(--text-secondary)", textWrap: "pretty" }}>
        {cash ? "The petty cash sheet" : "Daily money in and out"}: the balance going in, each day&apos;s
        {cash ? " vouchers (PCV No.)" : " transactions"} with the day&apos;s total, and the balance after it.
      </span>
      <div className="flex flex-wrap gap-1.5">
        {ranges.map((range) => {
          const on = range.from === from && range.to === to;
          return (
            <button
              key={range.label}
              type="button"
              onClick={() => {
                setFrom(range.from);
                setTo(range.to);
              }}
              style={{ ...TOGGLE_BUTTON, border: `1px solid ${on ? "var(--accent-primary)" : "var(--border-default)"}`, background: on ? "var(--accent-soft)" : "var(--surface-card)", color: on ? "var(--text-accent)" : "var(--text-secondary)", fontWeight: on ? 700 : 500 }}
            >
              {range.label}
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1" style={{ fontSize: "11px", color: "var(--text-muted)" }}>
          From
          <input style={{ ...INPUT, width: 150 }} type="date" value={from} max={to || today} onChange={(event) => setFrom(event.target.value)} />
        </label>
        <label className="flex flex-col gap-1" style={{ fontSize: "11px", color: "var(--text-muted)" }}>
          To
          <input style={{ ...INPUT, width: 150 }} type="date" value={to} min={from} max={today} onChange={(event) => setTo(event.target.value)} />
        </label>
        <span className="ml-auto flex flex-wrap gap-2">
          <Button size="sm" variant="ghost" onClick={onClose}>
            Close
          </Button>
          <Button size="sm" variant="secondary" icon="eye" disabled={!valid} onClick={() => window.open(href(false), "_blank", "noopener")}>
            View
          </Button>
          <Button size="sm" icon="arrow-down" disabled={!valid} onClick={() => window.location.assign(href(true))}>
            Download
          </Button>
        </span>
      </div>
    </div>
  );
}

function HistoryLine({
  line,
  isAdmin,
  onOpenPayment,
}: {
  line: AccountHistoryLine;
  isAdmin: boolean;
  onOpenPayment: (ref: string) => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const file = useRef<HTMLInputElement>(null);
  const [attaching, setAttaching] = useState(false);
  const [voiding, setVoiding] = useState(false);
  const [reason, setReason] = useState("");
  const [pending, startTransition] = useTransition();
  const style = KIND_STYLE[line.kind];
  const isPayment = line.kind !== "opening" && line.kind !== "unentered";
  // A sale's or expense's papers belong with its invoice or bill.
  const attachTo = line.linkedRef ?? line.ref;

  const attach = async (picked: File | undefined) => {
    if (file.current) file.current.value = "";
    if (!picked) return;
    setAttaching(true);
    try {
      const dataUrl = await prepareUpload(picked);
      const result = await attachFileAction(attachTo, picked.name, dataUrl);
      if (!result.ok) {
        toast({ tone: "error", title: "Not attached", description: result.error, key: `attach-${line.ref}` });
        return;
      }
      toast(
        result.alsoOn.length > 0
          ? {
              tone: "info",
              title: `Attached to ${attachTo}, but it may be a duplicate`,
              description: `The same file is already on ${result.alsoOn.join(", ")}. Check the transaction is not entered twice.`,
              key: `attach-${line.ref}`,
              durationMs: 12_000,
            }
          : { tone: "success", title: `Attached to ${attachTo}`, description: picked.name, key: `attach-${line.ref}` },
      );
      router.refresh();
    } catch (cause) {
      toast({
        tone: "error",
        title: "Not attached",
        description: cause instanceof Error ? cause.message : "The file could not be read.",
        key: `attach-${line.ref}`,
      });
    } finally {
      setAttaching(false);
    }
  };

  const confirmVoid = () => {
    startTransition(async () => {
      const result = await voidPaymentAction(line.ref, reason);
      if (!result.ok) {
        toast({ tone: "error", title: "Not voided", description: result.error, key: "finance-void" });
        return;
      }
      toast({ tone: "success", title: `${line.ref} voided`, description: "Kept on record as void, with the reason.", key: "finance-void" });
      setVoiding(false);
      setReason("");
      router.refresh();
    });
  };

  const drop = useFileDrop({
    accept: "image/*,application/pdf",
    disabled: !isPayment || attaching,
    disabledReason: attaching ? "Still attaching the last file." : undefined,
    onFiles: ([picked]) => void attach(picked),
  });

  const details = [line.reference, line.paymentType, line.feeCents > 0 ? `incl. ${formatMoney(line.feeCents)} fee` : "", line.note].filter(Boolean);

  return (
    <div
      {...(isPayment ? drop.dropProps : {})}
      style={{ position: "relative", borderBottom: "1px solid var(--gray-50)", padding: "10px 12px", display: "flex", gap: 10 }}
    >
      {drop.over && <DropOverlay label={`Drop to attach to ${attachTo}`} radius={0} compact />}
      <span style={{ ...BADGE, background: style.bg, color: style.fg }}>
        <Icon name={style.icon} size={14} />
      </span>

      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-start gap-3">
          <span className="flex min-w-0 flex-1 flex-col leading-tight">
            <span style={{ fontSize: "12.5px", fontWeight: 600, overflowWrap: "anywhere" }}>
              {line.title}
              {line.party && <span style={{ fontWeight: 400, color: "var(--text-secondary)" }}> · {line.party}</span>}
            </span>
            <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>{formatQuoteDay(line.dateKey)}</span>
          </span>
          <span className="flex flex-col items-end leading-tight" style={{ flex: "0 0 auto" }}>
            <span
              style={{
                fontSize: "13px",
                fontWeight: 700,
                fontVariantNumeric: "tabular-nums",
                whiteSpace: "nowrap",
                color: line.kind === "opening" ? "var(--text-primary)" : line.amountCents < 0 ? "var(--status-negative)" : "var(--status-positive)",
              }}
            >
              {line.kind === "opening" ? formatMoney(line.amountCents) : formatSignedMoney(line.amountCents)}
            </span>
            <span style={{ fontSize: "10.5px", color: "var(--text-muted)", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
              Balance {formatMoney(line.balanceCents)}
            </span>
          </span>
        </div>

        {(details.length > 0 || line.linkedRef) && (
          <span style={{ fontSize: "11.5px", color: "var(--text-secondary)", overflowWrap: "anywhere" }}>
            {details.join(" · ")}
            {line.linkedRef && (
              <>
                {details.length > 0 ? " · " : ""}
                <Link href={linkedHref(line.linkedRef)} style={{ color: "var(--text-accent)" }}>
                  Open {line.linkedRef}
                </Link>
              </>
            )}
          </span>
        )}

        <span className="flex flex-wrap items-center gap-x-2" style={{ fontSize: "11px", color: "var(--text-muted)" }}>
          <Icon name="user" size={11} />
          {line.kind !== "unentered" && (
            <span>
              Recorded by <strong style={{ fontWeight: 600, color: "var(--text-secondary)" }}>{line.recordedBy || "unknown"}</strong> ·{" "}
              {formatStamp(line.recordedAt)}
            </span>
          )}
          {isPayment && (
            <button type="button" onClick={() => onOpenPayment(line.ref)} title="Open this payment: fee, full history" style={LINK}>
              {line.ref}
            </button>
          )}
        </span>

        <div className="flex flex-wrap items-center gap-1.5" style={{ marginTop: 2 }}>
          {line.attachments.map((doc) => (
            <a
              key={doc.ref}
              href={`/api/finance/attachments/${encodeURIComponent(doc.ref)}`}
              target="_blank"
              rel="noreferrer"
              title={`${doc.name} · attached by ${doc.uploadedBy}, ${formatStamp(doc.uploadedAt)}${doc.recordRef !== line.ref ? ` · on ${doc.recordRef}` : ""}`}
              style={CHIP}
            >
              <Icon name={doc.contentType === "application/pdf" ? "file-text" : "image"} size={12} />
              <span style={{ maxWidth: 160, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{doc.name}</span>
            </a>
          ))}
          {line.attachments.length === 0 && isPayment && (
            <span style={{ fontSize: "11px", color: "var(--status-warning)" }}>No document</span>
          )}
          {isPayment && (
            <>
              <input ref={file} type="file" accept="image/*,application/pdf" hidden onChange={(event) => void attach(event.target.files?.[0])} />
              <button
                type="button"
                onClick={() => file.current?.click()}
                disabled={attaching}
                title="Pick a photo or PDF, or drag one onto this line"
                style={{ ...CHIP, cursor: "pointer", borderStyle: "dashed" }}
              >
                <Icon name="paperclip" size={12} />
                {attaching ? "Attaching…" : "Attach"}
              </button>
            </>
          )}
          {isAdmin && line.voidable && !voiding && (
            <button type="button" onClick={() => setVoiding(true)} style={{ ...LINK, marginLeft: "auto", color: "var(--status-negative)" }}>
              Void
            </button>
          )}
        </div>

        {voiding && (
          <div className="flex flex-wrap items-center gap-2" style={{ marginTop: 4 }}>
            <input
              style={{ ...INPUT, flex: 1, minWidth: 180 }}
              value={reason}
              maxLength={300}
              placeholder="Why is this being voided?"
              onChange={(event) => setReason(event.target.value)}
            />
            <Button size="sm" variant="secondary" onClick={confirmVoid} disabled={pending}>
              {pending ? "Voiding…" : "Void it"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setVoiding(false)} disabled={pending}>
              Keep
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

/** Every transaction, or money in and out totalled by day, week or month. */
const VIEWS: { key: "all" | HistoryPeriod; label: string }[] = [
  { key: "all", label: "Transactions" },
  { key: "day", label: "Daily" },
  { key: "week", label: "Weekly" },
  { key: "month", label: "Monthly" },
];

const PERIOD_GRID = "grid items-center gap-2 grid-cols-[minmax(130px,1.4fr)_minmax(76px,1fr)_minmax(76px,1fr)_minmax(76px,1fr)_minmax(86px,1fr)]";

const HEAD: CSSProperties = {
  fontSize: "10.5px",
  fontWeight: 600,
  letterSpacing: ".04em",
  textTransform: "uppercase",
  color: "var(--text-muted)",
};

const FIGURE: CSSProperties = { fontSize: "12.5px", textAlign: "right", whiteSpace: "nowrap" };

const TOGGLE: CSSProperties = {
  padding: 2,
  gap: 2,
  border: "1px solid var(--border-default)",
  borderRadius: 999,
  background: "var(--surface-card)",
};

const TOGGLE_BUTTON: CSSProperties = {
  height: 24,
  padding: "0 10px",
  border: "none",
  borderRadius: 999,
  cursor: "pointer",
  fontFamily: "var(--font-body)",
  fontSize: "12px",
};

const BADGE: CSSProperties = {
  width: 28,
  height: 28,
  flex: "0 0 auto",
  borderRadius: 8,
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
};

const CHIP: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 5,
  height: 24,
  padding: "0 8px",
  border: "1px solid var(--border-default)",
  borderRadius: "var(--radius-pill)",
  background: "var(--surface-card)",
  color: "var(--text-accent)",
  fontFamily: "var(--font-body)",
  fontSize: "11px",
  textDecoration: "none",
};

const LINK: CSSProperties = {
  border: "none",
  background: "none",
  padding: 0,
  cursor: "pointer",
  fontFamily: "var(--font-mono)",
  fontSize: "10.5px",
  color: "var(--text-accent)",
};
