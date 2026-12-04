"use client";

import { useRouter } from "next/navigation";
import { useMemo, useTransition, type CSSProperties, type ReactNode } from "react";
import { switchBusinessAction } from "@/app/actions/business";
import { useToast } from "@/components/layout/toast-provider";
import { Icon, Sparkline } from "@/components/ui";
import { useAutoSync } from "@/hooks/use-auto-sync";
import { everyLabel } from "@/lib/auto-sync";
import { formatMoney } from "@/lib/format";
import { BUSINESS_HUES } from "./owner-charts";
import styles from "./owner-board.module.css";
import type { BoardActivityKind, BoardItem, BoardSectionKey, BoardTone, BusinessBoard, OwnerBoard } from "@/types";

/**
 * The owner's board as a command console, in the app's own colours: a header
 * strip, the brand and a status check down the left, five numbered stage
 * cards (messages, bookings, jobs, finance, stock and service), then the
 * overview, the priorities, every business and the live activity feed, and a
 * welcome banner across the foot. Every figure is read from the businesses;
 * anything on it opens what it shows, in its own business.
 */

/** The board re-reads every business this often while it is open. */
const REFRESH_MS = 2 * 60_000;
/** Lines the priorities list carries, most pressing first. */
const PRIORITY_LINES = 6;
/** Events the activity feed carries, newest first. */
const FEED_LINES = 7;

const RANK: Record<BoardTone, number> = { negative: 3, warning: 2, accent: 1, neutral: 0 };

type RowTone = "ok" | "warn" | "bad" | "plain";

const TONE_COLOR: Record<RowTone, string> = {
  ok: "var(--status-positive)",
  warn: "var(--status-warning)",
  bad: "var(--status-negative)",
  plain: "var(--text-primary)",
};

const ITEM_COLOR: Record<BoardTone, string> = {
  negative: "var(--status-negative)",
  warning: "var(--status-warning)",
  accent: "var(--accent-primary)",
  neutral: "var(--text-muted)",
};

const SECTION_ICON: Record<BoardSectionKey, string> = {
  messages: "inbox",
  bookings: "calendar",
  jobs: "wrench",
  finance: "wallet",
  stock: "package",
  ads: "megaphone",
  fleet: "car",
};

const FEED_ICON: Record<BoardActivityKind, string> = {
  mail: "mail",
  chat: "inbox",
  booking: "calendar",
  sale: "wallet",
  quote: "file-text",
};

/** Switches to the item's business through the checked action, then loads the page there. */
function useOpenIn() {
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const open = (business: BusinessBoard, href: string, what: string) =>
    startTransition(async () => {
      toast({ tone: "info", title: `Opening ${what}`, description: `In ${business.name}.`, key: "owner-open", durationMs: 4000 });
      try {
        await switchBusinessAction(business.businessId);
        // A full load, not router.push: the switch refreshes the layout, which
        // swallows a client navigation started in the same transition, and the
        // whole shell must show the business just switched to.
        window.location.assign(href);
      } catch {
        toast({ tone: "error", title: "Could not open it", description: `You no longer have access to ${business.name}.`, key: "owner-open" });
      }
    });
  return { open, pending };
}

/** A count as the console reads it: OK when there is nothing, else the number in the tone given. */
function countRow(label: string, count: number, tone: RowTone = "warn"): Row {
  return { label, value: count === 0 ? "OK" : String(count), tone: count === 0 ? "ok" : tone };
}

/** "▲ 12.6% vs yesterday", or a plain word when yesterday had nothing to compare with. */
function change(today: number, yesterday: number): { text: string; tone: RowTone } {
  if (yesterday === 0) return today === 0 ? { text: "Same as yesterday", tone: "plain" } : { text: "None yesterday", tone: "plain" };
  const percent = ((today - yesterday) / yesterday) * 100;
  if (Math.abs(percent) < 0.05) return { text: "Same as yesterday", tone: "plain" };
  return { text: `${percent > 0 ? "▲" : "▼"} ${Math.abs(percent).toFixed(1)}% vs yesterday`, tone: percent > 0 ? "ok" : "bad" };
}

/** "AB" for "AutoBlitz Auto Service", "PR" for "Primeworkx". */
function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  return words.length === 1 ? words[0].slice(0, 2).toUpperCase() : `${words[0][0]}${words[1][0]}`.toUpperCase();
}

function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

/** Adds the businesses' day series together, day by day. */
function addSeries(series: number[][], length: number): number[] {
  return Array.from({ length }, (_, index) => sum(series.map((values) => values[index] ?? 0)));
}

interface Row {
  label: string;
  value: string;
  tone: RowTone;
  /** Which business a click opens: the one with the most of this. */
  pick?: (business: BusinessBoard) => number;
  href?: string;
}

interface Stage {
  number: string;
  title: string;
  icon: string;
  rows: Row[];
  status: string;
  statusTone: RowTone;
  /** Share of the businesses with this area that are clear, 0 to 1. */
  clear: number;
}

function Bar({ share, color }: { share: number; color: string }) {
  return (
    <div className={styles.bar}>
      <div className={styles.barFill} style={{ width: `${Math.round(Math.max(0, Math.min(1, share)) * 100)}%`, ["--bar-color" as string]: color } as CSSProperties} />
    </div>
  );
}

function Panel({ title, live, action, children, className, style }: { title: string; live?: boolean; action?: ReactNode; children: ReactNode; className?: string; style?: CSSProperties }) {
  return (
    <section className={`${styles.panel} ${className ?? ""}`} style={style}>
      <div className={styles.panelHead}>
        <h2 className={styles.eyebrow} style={{ margin: 0, flex: 1 }}>
          {title}
        </h2>
        {live && <span className={styles.live}>LIVE</span>}
        {action}
      </div>
      {children}
    </section>
  );
}

export function OwnerBoardView({ board }: { board: OwnerBoard }) {
  const router = useRouter();
  const { open, pending } = useOpenIn();

  // Every business is read again on this timer; there is no refresh button.
  useAutoSync(() => router.refresh(), REFRESH_MS, { immediate: false });

  // Colour follows the business, by its place in id order, never its rank on the board.
  const colorOf = useMemo(() => {
    const ids = board.businesses.map((business) => business.businessId).sort();
    return (id: string) => BUSINESS_HUES[ids.indexOf(id) % BUSINESS_HUES.length];
  }, [board.businesses]);

  const { businesses, totals, days } = board;
  const withModule = (key: string) => businesses.filter((business) => business.modules.includes(key));
  const unavailable = (business: BusinessBoard) => business.sections.length === 1 && business.sections[0].title === "Unavailable";
  const hasOverdue = (business: BusinessBoard) =>
    business.sections.some((section) => section.key === "finance" && section.items.some((item) => item.tone === "negative"));
  const shareClear = (pool: BusinessBoard[], clear: (business: BusinessBoard) => boolean) =>
    pool.length === 0 ? 1 : pool.filter(clear).length / pool.length;

  // Day series added up over every business, for the overview's sparklines.
  const salesSeries = addSeries(businesses.map((business) => business.salesByDay), days.length);
  const bookingSeries = addSeries(withModule("bookings").map((business) => business.bookingsByDay), days.length);
  const salesToday = salesSeries[salesSeries.length - 1] ?? 0;
  const salesYesterday = salesSeries[salesSeries.length - 2] ?? 0;
  const bookingsYesterday = bookingSeries[bookingSeries.length - 2] ?? 0;
  const bookings14 = sum(bookingSeries);

  const attentionTotal = sum(businesses.map((business) => business.attention));
  const busy = businesses.filter((business) => business.attention > 0);
  const clearBusinesses = businesses.filter((business) => business.attention === 0 && !unavailable(business));

  const stages: Stage[] = [
    {
      number: "01",
      title: "Messages",
      icon: "inbox",
      rows: [
        { ...countRow("Chats waiting", totals.chatsWaiting), pick: (business) => business.figures.chatsWaiting, href: "/bookings/messenger" },
        { ...countRow("Unread email", totals.unreadMail, "plain"), pick: (business) => business.figures.unreadMail, href: "/mail" },
        {
          label: "Businesses waiting",
          value: `${businesses.filter((business) => business.figures.chatsWaiting > 0).length} of ${withModule("bookings").length}`,
          tone: "plain",
        },
      ],
      status: totals.chatsWaiting === 0 ? "Clear" : `${totals.chatsWaiting} waiting`,
      statusTone: totals.chatsWaiting === 0 ? "ok" : "warn",
      clear: shareClear(withModule("bookings"), (business) => business.figures.chatsWaiting === 0),
    },
    {
      number: "02",
      title: "Bookings",
      icon: "calendar",
      rows: [
        { label: "Today", value: String(totals.bookingsToday), tone: "plain", pick: (business) => business.figures.bookingsToday, href: "/bookings" },
        { ...countRow("To confirm", totals.pendingBookings), pick: (business) => business.figures.pendingBookings, href: "/bookings" },
        { label: "Yesterday", value: String(bookingsYesterday), tone: "plain" },
        { label: "Last 14 days", value: String(bookings14), tone: "plain" },
      ],
      status: totals.pendingBookings === 0 ? "Confirmed" : `${totals.pendingBookings} to confirm`,
      statusTone: totals.pendingBookings === 0 ? "ok" : "warn",
      clear: shareClear(withModule("bookings"), (business) => business.figures.pendingBookings === 0),
    },
    {
      number: "03",
      title: "Jobs & quotes",
      icon: "wrench",
      rows: [
        { label: "Jobs open", value: String(totals.openJobs), tone: "plain", pick: (business) => business.figures.openJobs, href: "/quotations" },
        { ...countRow("Quotes awaiting", totals.quotesAwaiting, "plain"), pick: (business) => business.figures.quotesAwaiting, href: "/quotations" },
        { ...countRow("Done, not invoiced", totals.uninvoicedJobs), pick: (business) => business.figures.uninvoicedJobs, href: "/finance?tab=receivables" },
      ],
      status: totals.uninvoicedJobs === 0 ? "Invoiced" : `${totals.uninvoicedJobs} to invoice`,
      statusTone: totals.uninvoicedJobs === 0 ? "ok" : "warn",
      clear: shareClear(withModule("quotes"), (business) => business.figures.uninvoicedJobs === 0),
    },
    {
      number: "04",
      title: "Finance",
      icon: "wallet",
      rows: [
        { label: "Sales today", value: formatMoney(salesToday, false), tone: "plain", pick: (business) => business.salesByDay[business.salesByDay.length - 1] ?? 0, href: "/finance" },
        {
          label: "Position",
          value: formatMoney(totals.positionCents, false),
          tone: totals.positionCents < 0 ? "bad" : "plain",
          pick: (business) => business.figures.positionCents,
          href: "/finance?tab=standing",
        },
        { label: "Receivable", value: formatMoney(totals.receivableCents, false), tone: "plain", pick: (business) => business.figures.receivableCents, href: "/finance?tab=receivables" },
        { label: "Payable", value: formatMoney(totals.payableCents, false), tone: "plain", pick: (business) => business.figures.payableCents, href: "/finance?tab=payables" },
        { ...countRow("Overdue bills", totals.overduePayables, "bad"), pick: (business) => (hasOverdue(business) ? 1 : 0), href: "/finance?tab=payables" },
      ],
      status: totals.overduePayables === 0 ? "In order" : `${totals.overduePayables} overdue`,
      statusTone: totals.overduePayables === 0 ? "ok" : "bad",
      clear: shareClear(businesses, (business) => !hasOverdue(business)),
    },
    {
      number: "05",
      title: "Stock & service",
      icon: "package",
      rows: [
        { ...countRow("Low or out of stock", totals.lowStock), pick: (business) => business.figures.lowStock, href: "/inventory" },
        { ...countRow("Cars due for service", totals.vehiclesDue), pick: (business) => business.figures.vehiclesDue, href: "/crm" },
        { label: "Ad spend, 30 days", value: formatMoney(totals.adSpend30dCents, false), tone: "plain", pick: (business) => business.figures.adSpend30dCents, href: "/ads?range=last_30d" },
      ],
      status: totals.lowStock + totals.vehiclesDue === 0 ? "Stocked" : `${totals.lowStock + totals.vehiclesDue} to check`,
      statusTone: totals.lowStock + totals.vehiclesDue === 0 ? "ok" : "warn",
      clear: shareClear(
        businesses.filter((business) => business.modules.includes("inventory") || business.modules.includes("crm")),
        (business) => business.figures.lowStock === 0 && business.figures.vehiclesDue === 0,
      ),
    },
  ];

  // The same areas, as the short check list down the left.
  const checks: { icon: string; label: string; count: number; tone: RowTone }[] = [
    { icon: "inbox", label: "Messages", count: totals.chatsWaiting, tone: "warn" },
    { icon: "calendar", label: "Bookings", count: totals.pendingBookings, tone: "warn" },
    { icon: "wrench", label: "Jobs to invoice", count: totals.uninvoicedJobs, tone: "warn" },
    { icon: "wallet", label: "Overdue bills", count: totals.overduePayables, tone: "bad" },
    { icon: "package", label: "Stock", count: totals.lowStock, tone: "warn" },
    { icon: "car", label: "Service due", count: totals.vehiclesDue, tone: "warn" },
  ];

  const priorities = businesses
    .flatMap((business) =>
      business.sections.flatMap((section) =>
        section.items.filter((item) => item.tone === "negative" || item.tone === "warning").map((item) => ({ business, section: section.key, item })),
      ),
    )
    .sort((a, b) => RANK[b.item.tone] - RANK[a.item.tone])
    .slice(0, PRIORITY_LINES);

  const feed = businesses
    .flatMap((business) => business.activity.map((event) => ({ business, event })))
    .sort((a, b) => b.event.at.localeCompare(a.event.at))
    .slice(0, FEED_LINES);

  const openRow = (row: Row) => {
    if (!row.pick || !row.href) return;
    const best = [...businesses].sort((a, b) => row.pick!(b) - row.pick!(a))[0];
    if (best) open(best, row.href, row.label.toLowerCase());
  };

  const readAt = new Date(board.readAt).toLocaleTimeString("en-GB", { timeZone: "Asia/Manila", hour: "2-digit", minute: "2-digit", hour12: false });
  const firstName = board.viewerName.trim().split(/\s+/)[0] ?? "";
  const busiest = businesses[0];

  return (
    <div className={styles.board} style={{ opacity: pending ? 0.7 : 1 }}>
      {/* Header strip */}
      <header className={styles.topbar}>
        {/* eslint-disable-next-line @next/next/no-img-element -- a small fixed brand mark */}
        <img src="/brand/aegis-mark.png" alt="" width={26} height={26} style={{ borderRadius: 6 }} />
        <span className={styles.wordmark}>AEGIS</span>
        <h1 className={styles.eyebrow} style={{ margin: 0 }}>
          Owner board
        </h1>
        <span className={styles.muted} style={{ marginLeft: "auto" }}>
          Autonomous Enterprise Guidance &amp; Intelligence Suite
        </span>
        <span className={styles.live}>LIVE · {readAt}</span>
        <span className={styles.muted}>Every {everyLabel(REFRESH_MS)}</span>
      </header>

      <div className="grid grid-cols-1 gap-3 2xl:grid-cols-[280px_minmax(0,1fr)]">
        {/* Left: brand, checks, businesses */}
        <aside className="grid grid-cols-1 gap-3 md:grid-cols-3 2xl:grid-cols-1 2xl:content-start">
          <div className={styles.brand}>
            {/* eslint-disable-next-line @next/next/no-img-element -- the brand lock-up */}
            <img src="/brand/aegis-logo.png" alt="AEGIS, Autonomous Enterprise Guidance & Intelligence Suite" width={170} height={164} style={{ borderRadius: 12, maxWidth: "100%", height: "auto" }} />
            <span className={styles.brandName}>
              <b>Autonomous</b> Enterprise
              <br />
              Guidance &amp; Intelligence <b>Suite</b>
            </span>
          </div>

          <Panel title="Status check">
            <div className="flex flex-col">
              {checks.map((check) => (
                <div key={check.label} className={styles.checkRow}>
                  <Icon name={check.icon} size={14} color="var(--accent-primary)" />
                  <span style={{ textTransform: "uppercase", letterSpacing: ".06em", fontSize: "11px" }}>{check.label}</span>
                  <span className={styles.checkValue} style={{ color: TONE_COLOR[check.count === 0 ? "ok" : check.tone] }}>
                    {check.count === 0 ? "OK" : check.count}
                  </span>
                </div>
              ))}
            </div>
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center">
                <span className={styles.muted}>Businesses clear</span>
                <span className={styles.checkValue} style={{ color: "var(--text-primary)" }}>
                  {businesses.length === 0 ? "—" : `${Math.round((clearBusinesses.length / businesses.length) * 100)}%`}
                </span>
              </div>
              <Bar share={businesses.length === 0 ? 0 : clearBusinesses.length / businesses.length} color={busy.length === 0 ? "var(--status-positive)" : "var(--accent-primary)"} />
            </div>
          </Panel>

          <Panel title="Businesses">
            <div className="flex flex-col">
              {[...businesses]
                .sort((a, b) => a.name.localeCompare(b.name))
                .map((business) => {
                  const down = unavailable(business);
                  return (
                    <button
                      key={business.businessId}
                      type="button"
                      className={styles.checkRow}
                      title={`Open ${business.name}'s dashboard`}
                      onClick={() => open(business, "/dashboard", "the dashboard")}
                    >
                      <Icon name="building-2" size={14} color={colorOf(business.businessId)} />
                      <span className={styles.clip} style={{ textTransform: "uppercase", letterSpacing: ".06em", fontSize: "11px", minWidth: 0 }}>
                        {business.name}
                      </span>
                      <span
                        className={styles.checkValue}
                        style={{ color: down ? "var(--status-negative)" : business.attention > 0 ? "var(--status-warning)" : "var(--status-positive)" }}
                      >
                        {down ? "UNAVAILABLE" : business.attention > 0 ? `${business.attention} TO CHECK` : "CLEAR"}
                      </span>
                    </button>
                  );
                })}
            </div>
          </Panel>
        </aside>

        <div className="flex min-w-0 flex-col gap-3">
          {/* Stage cards */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            {stages.map((stage) => {
              const color = stage.statusTone === "ok" ? "var(--accent-primary)" : TONE_COLOR[stage.statusTone];
              return (
                <section key={stage.number} className={styles.panel} style={{ ["--stage-color" as string]: color } as CSSProperties}>
                  <div className="flex items-center gap-2.5">
                    <span className={styles.stageNumber}>{stage.number}</span>
                    <h2 className={styles.eyebrow} style={{ margin: 0, color: "var(--text-primary)" }}>
                      {stage.title}
                    </h2>
                  </div>
                  <div className={styles.ring} aria-hidden>
                    <span className={styles.ringOuter} />
                    <span className={styles.ringTicks} />
                    <span className={styles.ringArc} />
                    <span className={styles.ringCore}>
                      <Icon name={stage.icon} size={24} />
                    </span>
                  </div>
                  <div className="flex flex-1 flex-col">
                    {stage.rows.map((row) => {
                      const clickable = Boolean(row.pick && row.href);
                      const content = (
                        <>
                          <span>{row.label}</span>
                          <span className={styles.checkValue} style={{ color: TONE_COLOR[row.tone] }}>
                            {row.value}
                          </span>
                        </>
                      );
                      return clickable ? (
                        <button key={row.label} type="button" className={styles.checkRow} title={`Open ${row.label.toLowerCase()} where there is most of it`} onClick={() => openRow(row)}>
                          {content}
                        </button>
                      ) : (
                        <div key={row.label} className={styles.checkRow}>
                          {content}
                        </div>
                      );
                    })}
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <span className={styles.eyebrow} style={{ fontSize: "10.5px" }}>
                      Status: <span style={{ color: TONE_COLOR[stage.statusTone] }}>{stage.status}</span>
                    </span>
                    <Bar share={stage.clear} color={color} />
                  </div>
                </section>
              );
            })}
          </div>

          {/* Overview, priorities, businesses, activity */}
          <div className={styles.lowerRow}>
            <Panel title="Executive overview" live>
              <div className="grid grid-cols-2 gap-2.5">
                <div className={styles.tile}>
                  <span className={styles.muted}>Sales today</span>
                  <span className={styles.tileValue}>{formatMoney(salesToday, false)}</span>
                  <span style={{ fontSize: "11px", color: TONE_COLOR[change(salesToday, salesYesterday).tone] }}>{change(salesToday, salesYesterday).text}</span>
                  <Sparkline points={salesSeries} height={36} />
                </div>
                <div className={styles.tile}>
                  <span className={styles.muted}>Bookings today</span>
                  <span className={styles.tileValue}>{totals.bookingsToday}</span>
                  <span style={{ fontSize: "11px", color: TONE_COLOR[change(totals.bookingsToday, bookingsYesterday).tone] }}>
                    {change(totals.bookingsToday, bookingsYesterday).text}
                  </span>
                  <Sparkline points={bookingSeries} height={36} />
                </div>
                <div className={styles.tile}>
                  <span className={`${styles.muted} ${styles.clip}`}>Needs attention</span>
                  <div className="flex items-center gap-2">
                    <span className={styles.tileValue} style={{ flex: 1 }}>
                      {attentionTotal}
                    </span>
                    <span className={styles.iconTile} style={{ ["--tile-color" as string]: attentionTotal ? "var(--status-warning)" : "var(--status-positive)" } as CSSProperties}>
                      <Icon name="alert-triangle" size={15} />
                    </span>
                  </div>
                  <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>
                    in {busy.length} of {businesses.length} {businesses.length === 1 ? "business" : "businesses"}
                  </span>
                </div>
                <div className={styles.tile}>
                  <span className={`${styles.muted} ${styles.clip}`}>Unread messages</span>
                  <div className="flex items-center gap-2">
                    <span className={styles.tileValue} style={{ flex: 1 }}>
                      {totals.unreadMail + totals.chatsWaiting}
                    </span>
                    <span className={styles.iconTile}>
                      <Icon name="mail" size={15} />
                    </span>
                  </div>
                  <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>
                    {totals.chatsWaiting} {totals.chatsWaiting === 1 ? "chat" : "chats"} waiting · {totals.unreadMail} email
                  </span>
                </div>
              </div>
              <div className={styles.tile} style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                <span className={styles.muted}>Board status</span>
                <svg viewBox="0 0 120 24" width="100%" height={24} style={{ flex: 1, minWidth: 60 }} aria-hidden>
                  <path
                    className={styles.pulseLine}
                    d="M0 12 H34 L40 4 L46 20 L52 12 H62 L66 7 L70 17 L74 12 H120"
                    fill="none"
                    stroke={attentionTotal ? "var(--status-warning)" : "var(--status-positive)"}
                    strokeWidth="1.6"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                </svg>
                <span className={styles.checkValue} style={{ color: attentionTotal ? "var(--status-warning)" : "var(--status-positive)", marginLeft: 0 }}>
                  {attentionTotal ? `${attentionTotal} TO CHECK` : "ALL CLEAR"}
                </span>
              </div>
            </Panel>

            <Panel title="Top priorities today">
              {priorities.length === 0 ? (
                <span style={{ fontSize: "12px", color: "var(--text-muted)" }}>Nothing overdue, out of stock or waiting in any business.</span>
              ) : (
                <div className="flex flex-col">
                  {priorities.map(({ business, section, item }, index) => (
                    <PriorityLine
                      key={`${business.businessId}-${item.href}-${index}`}
                      item={item}
                      icon={SECTION_ICON[section]}
                      where={business.name}
                      whereColor={colorOf(business.businessId)}
                      onClick={() => open(business, item.href, item.label)}
                    />
                  ))}
                </div>
              )}
            </Panel>

            <Panel title="Business status" live>
              <div className="flex flex-col">
                {businesses.map((business) => {
                  const today = business.salesByDay[business.salesByDay.length - 1] ?? 0;
                  const yesterday = business.salesByDay[business.salesByDay.length - 2] ?? 0;
                  const trend = change(today, yesterday);
                  const color = colorOf(business.businessId);
                  return (
                    <button
                      key={business.businessId}
                      type="button"
                      className={styles.listItem}
                      title={`Open ${business.name}'s dashboard`}
                      onClick={() => open(business, "/dashboard", "the dashboard")}
                    >
                      <span
                        className={styles.iconTile}
                        style={{ ["--tile-color" as string]: color, width: 36, height: 36, fontFamily: "var(--font-display)", fontWeight: 800, fontSize: "12px" } as CSSProperties}
                      >
                        {initials(business.name)}
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col" style={{ lineHeight: 1.3 }}>
                        <span className={styles.clip} style={{ fontSize: "12.5px", fontWeight: 700, textTransform: "uppercase", letterSpacing: ".04em", color: "var(--text-primary)" }}>
                          {business.name}
                        </span>
                        <span className={styles.clip} style={{ fontSize: "11px", color: business.attention ? "var(--status-warning)" : "var(--text-muted)" }}>
                          {unavailable(business) ? "Could not be read" : business.attention ? `${business.attention} to check` : "All clear"}
                        </span>
                      </span>
                      <span className="flex flex-col items-end" style={{ lineHeight: 1.3 }}>
                        <span style={{ fontSize: "12.5px", fontWeight: 700, fontVariantNumeric: "tabular-nums", color: "var(--text-primary)" }}>{formatMoney(today, false)}</span>
                        <span style={{ fontSize: "10.5px", color: TONE_COLOR[trend.tone], whiteSpace: "nowrap" }}>{trend.tone === "plain" ? "sales today" : trend.text.replace(" vs yesterday", "")}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
              <span className="inline-flex items-center gap-1.5" style={{ fontSize: "11px", color: "var(--text-muted)", marginTop: "auto" }}>
                <span style={{ width: 7, height: 7, borderRadius: 999, background: busy.length ? "var(--status-warning)" : "var(--status-positive)" }} />
                {busy.length === 0 ? "All businesses clear" : `${clearBusinesses.length} of ${businesses.length} clear`}
              </span>
            </Panel>

            <Panel title="Activity feed" live>
              {feed.length === 0 ? (
                <span style={{ fontSize: "12px", color: "var(--text-muted)" }}>Nothing new in the last two days.</span>
              ) : (
                <div className="flex flex-col">
                  {feed.map(({ business, event }, index) => (
                    <button
                      key={`${business.businessId}-${event.at}-${index}`}
                      type="button"
                      className={styles.listItem}
                      title={`Open in ${business.name}`}
                      onClick={() => open(business, event.href, event.title.toLowerCase())}
                    >
                      <span style={{ fontFamily: "var(--font-mono)", fontSize: "11px", color: "var(--accent-primary)", minWidth: 40, paddingTop: 2 }}>{event.time}</span>
                      <span className={styles.iconTile} style={{ ["--tile-color" as string]: colorOf(business.businessId), width: 26, height: 26 } as CSSProperties}>
                        <Icon name={FEED_ICON[event.kind]} size={13} />
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col" style={{ lineHeight: 1.3 }}>
                        <span style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-primary)" }}>{event.title}</span>
                        <span className={styles.clip} style={{ fontSize: "11px", color: "var(--text-muted)" }}>
                          {business.name} · {event.detail}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </Panel>
          </div>
        </div>
      </div>

      {/* Welcome banner */}
      <section className={styles.banner}>
        <div className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element -- a small fixed brand mark */}
          <img src="/brand/aegis-mark.png" alt="" width={44} height={44} style={{ borderRadius: 10 }} />
          <span className="flex flex-col" style={{ lineHeight: 1.4 }}>
            <span style={{ fontSize: "11px", fontWeight: 700, letterSpacing: ".14em", color: "#8fb4ff" }}>MISSION</span>
            <span style={{ fontSize: "12.5px", color: "rgba(255,255,255,.82)" }}>See more. Do more. Stay ahead.</span>
          </span>
        </div>
        <div className="flex flex-col items-center gap-1.5">
          <span className={styles.welcome}>
            Welcome{firstName ? <>, <b>{firstName}</b></> : null}
          </span>
          <span style={{ fontSize: "13px", color: "rgba(255,255,255,.8)", textAlign: "center", textWrap: "balance" }}>
            {businesses.length} {businesses.length === 1 ? "business" : "businesses"} on one screen.{" "}
            {attentionTotal === 0 ? "Everything is clear today." : `${attentionTotal} ${attentionTotal === 1 ? "thing needs" : "things need"} you today.`}
          </span>
        </div>
        {busiest && (
          <button type="button" className={styles.cta} onClick={() => open(busiest, "/dashboard", "the dashboard")}>
            <span className="flex min-w-0 flex-col" style={{ lineHeight: 1.35 }}>
              <span style={{ fontSize: "11.5px", fontWeight: 700, letterSpacing: ".12em", textTransform: "uppercase" }}>Open {busiest.name}</span>
              <span style={{ fontSize: "11px", color: "rgba(255,255,255,.7)" }}>{busiest.attention ? "The business with the most to check" : "Go to its dashboard"}</span>
            </span>
            <span className={styles.ctaArrow}>
              <Icon name="arrow-right" size={16} />
            </span>
          </button>
        )}
      </section>
    </div>
  );
}

/** One priority: its area's icon, what it is, why it matters, and which business. */
function PriorityLine({ item, icon, where, whereColor, onClick }: { item: BoardItem; icon: string; where: string; whereColor: string; onClick: () => void }) {
  return (
    <button type="button" className={styles.listItem} onClick={onClick} title={`Open in ${where}`}>
      <span className={styles.iconTile} style={{ ["--tile-color" as string]: ITEM_COLOR[item.tone] } as CSSProperties}>
        <Icon name={icon} size={14} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col" style={{ lineHeight: 1.3 }}>
        <span className={styles.clip} style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-primary)" }}>
          {item.label}
        </span>
        <span className={styles.clip} style={{ fontSize: "11px", color: "var(--text-muted)" }}>
          <span style={{ display: "inline-block", width: 7, height: 7, borderRadius: 2, background: whereColor, marginRight: 5 }} />
          {where} · {item.detail}
        </span>
      </span>
    </button>
  );
}
