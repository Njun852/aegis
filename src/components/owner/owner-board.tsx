"use client";

/* eslint-disable @next/next/no-img-element -- the board's artwork is fixed, small and already sized for it */

import { Exo_2, Rajdhani } from "next/font/google";
import { useRouter } from "next/navigation";
import { useTransition, type CSSProperties, type ReactNode } from "react";
import { switchBusinessAction } from "@/app/actions/business";
import { useToast } from "@/components/layout/toast-provider";
import { Icon, Sparkline } from "@/components/ui";
import { useAutoSync } from "@/hooks/use-auto-sync";
import { everyLabel } from "@/lib/auto-sync";
import { formatMoney } from "@/lib/format";
import styles from "./owner-board.module.css";
import type { BoardActivityKind, BoardItem, BoardSectionKey, BoardTone, BusinessBoard, OwnerBoard } from "@/types";

/**
 * The console lettering: a narrow squared sans for every label and figure, and
 * a wider one for the wordmark and the welcome. Loaded here, as the boot screen
 * loads its own, because nothing else in the app uses them.
 */
const hud = Rajdhani({ subsets: ["latin", "latin-ext"], weight: ["300", "400", "500", "600", "700"], variable: "--hud-font" });
const wide = Exo_2({ subsets: ["latin"], variable: "--hud-wide" });

/**
 * The owner's board as the AEGIS command console, in the app's blues whatever
 * the app's theme: a header strip, the shield and a status check down the left,
 * five numbered stage cards (bookings, messages, stock and service, jobs,
 * finance), then the overview, the priorities, every business and the live
 * activity feed, and a welcome banner across the foot. The stage art, the
 * shield, the mission eagle and the businesses' marks are cut from the owner's
 * own console design (public/brand/owner), their gold turned to the app's
 * blue. Every figure is read from the businesses; anything on it opens what it
 * shows, in its own business.
 */

/** The board re-reads every business this often while it is open. */
const REFRESH_MS = 2 * 60_000;
/** Lines the priorities list carries, most pressing first. */
const PRIORITY_LINES = 6;
/** Events the activity feed carries, newest first. */
const FEED_LINES = 7;

const RANK: Record<BoardTone, number> = { negative: 3, warning: 2, accent: 1, neutral: 0 };

/** ok reads as the console's blue OK; up and bad are a day-on-day change. */
type RowTone = "ok" | "warn" | "bad" | "plain" | "up";

const TONE_COLOR: Record<RowTone, string> = {
  ok: "var(--hud-accent)",
  warn: "var(--hud-warn)",
  bad: "var(--hud-bad)",
  plain: "var(--hud-text)",
  up: "var(--hud-up)",
};

const ITEM_COLOR: Record<BoardTone, string> = {
  negative: "var(--hud-bad)",
  warning: "var(--hud-accent)",
  accent: "var(--hud-accent)",
  neutral: "var(--hud-muted)",
};

const SECTION_ICON: Record<BoardSectionKey, string> = {
  messages: "message-circle-more",
  bookings: "calendar-check",
  jobs: "clipboard-list",
  finance: "receipt",
  stock: "package",
  ads: "trending-up",
  fleet: "truck",
};

const FEED_ICON: Record<BoardActivityKind, string> = {
  mail: "mail",
  chat: "message-circle-more",
  booking: "calendar-check",
  sale: "wallet",
  quote: "file-pen-line",
};

const ART = "/brand/owner";

/**
 * The marks the owner's own businesses wear in the console design, found by a
 * word of their name; any other business shows its initials.
 */
const UNIT_MARKS: { match: RegExp; src: string; kind: string }[] = [
  { match: /autoblitz/i, src: `${ART}/unit-autoblitz.webp`, kind: "Auto service" },
  { match: /primeworkx/i, src: `${ART}/unit-primeworkx.webp`, kind: "Car care center" },
  { match: /rallytech/i, src: `${ART}/unit-rallytech.webp`, kind: "Heavy equipment rental" },
  { match: /athren/i, src: `${ART}/unit-athren.webp`, kind: "Auto supply" },
];

const markOf = (name: string) => UNIT_MARKS.find((mark) => mark.match.test(name));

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
  return { text: `${percent > 0 ? "▲" : "▼"} ${Math.abs(percent).toFixed(1)}% vs yesterday`, tone: percent > 0 ? "up" : "bad" };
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
  /** Its picture from the console design. */
  art: string;
  rows: Row[];
  status: string;
  statusTone: RowTone;
  /** Share of the businesses with this area that are clear, 0 to 1. */
  clear: number;
}

/** AEGIS as the console letters it: an A with no bar and an E of three bars. */
function Wordmark({ className }: { className: string }) {
  return (
    <span className={`${styles.wordmark} ${className}`} role="img" aria-label="AEGIS">
      <span className={styles.wmA} aria-hidden />
      <span className={styles.wmE} aria-hidden />
      <span aria-hidden>GIS</span>
    </span>
  );
}

function Bar({ share, color }: { share: number; color: string }) {
  return (
    <div className={styles.bar}>
      <div className={styles.barFill} style={{ width: `${Math.round(Math.max(0, Math.min(1, share)) * 100)}%`, ["--bar-color" as string]: color } as CSSProperties} />
    </div>
  );
}

function Panel({ title, tag, children, className }: { title: string; tag?: "live" | "real-time"; children: ReactNode; className?: string }) {
  return (
    <section className={`${styles.panel} ${className ?? ""}`}>
      <div className={styles.panelHead}>
        <h2 className={styles.panelTitle}>{title}</h2>
        {tag === "real-time" && <span className={styles.realtime}>• Real-time</span>}
        {tag === "live" && <span className={styles.live}>Live</span>}
      </div>
      {children}
    </section>
  );
}

/** A business's round badge: its mark from the console design, or its initials. */
function UnitMark({ name }: { name: string }) {
  const mark = markOf(name);
  return <span className={styles.unit}>{mark ? <img src={mark.src} alt="" width={40} height={40} /> : initials(name)}</span>;
}

export function OwnerBoardView({ board }: { board: OwnerBoard }) {
  const router = useRouter();
  const { open, pending } = useOpenIn();

  // Every business is read again on this timer; there is no refresh button.
  useAutoSync(() => router.refresh(), REFRESH_MS, { immediate: false });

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
  const salesChange = change(salesToday, salesYesterday);
  const bookingsChange = change(totals.bookingsToday, bookingsYesterday);

  const attentionTotal = sum(businesses.map((business) => business.attention));
  const busy = businesses.filter((business) => business.attention > 0);
  const clearBusinesses = businesses.filter((business) => business.attention === 0 && !unavailable(business));
  const clearShare = businesses.length === 0 ? 0 : clearBusinesses.length / businesses.length;

  // In the order of the console design's pictures: the core dial, the globe,
  // the data stack, the AI chip, the shield.
  const stages: Stage[] = [
    {
      number: "01",
      title: "Bookings",
      art: `${ART}/stage-core.webp`,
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
      number: "02",
      title: "Messages",
      art: `${ART}/stage-globe.webp`,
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
      number: "03",
      title: "Stock & service",
      art: `${ART}/stage-data.webp`,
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
    {
      number: "04",
      title: "Jobs & quotes",
      art: `${ART}/stage-ai.webp`,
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
      number: "05",
      title: "Finance",
      art: `${ART}/stage-shield.webp`,
      rows: [
        { label: "Sales today", value: formatMoney(salesToday, false), tone: "plain", pick: (business) => business.salesByDay[business.salesByDay.length - 1] ?? 0, href: "/finance" },
        {
          label: "Net income, month",
          value: formatMoney(totals.netIncomeCents, false),
          tone: totals.netIncomeCents < 0 ? "bad" : "plain",
          pick: (business) => business.figures.netIncomeCents,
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
  ];

  // The same areas, as the short check list down the left.
  const checks: { icon: string; label: string; count: number; tone: RowTone }[] = [
    { icon: "calendar-check", label: "Bookings", count: totals.pendingBookings, tone: "warn" },
    { icon: "message-circle-more", label: "Messages", count: totals.chatsWaiting, tone: "warn" },
    { icon: "package", label: "Stock", count: totals.lowStock, tone: "warn" },
    { icon: "truck", label: "Service due", count: totals.vehiclesDue, tone: "warn" },
    { icon: "clipboard-list", label: "Jobs to invoice", count: totals.uninvoicedJobs, tone: "warn" },
    { icon: "receipt", label: "Overdue bills", count: totals.overduePayables, tone: "bad" },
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
  const year = new Date(board.readAt).getFullYear();
  const busiest = businesses[0];
  const healthColor = attentionTotal ? "var(--hud-warn)" : "var(--hud-accent)";

  return (
    // `data-page-width="full"` lifts the shell's width cap: the board fills the whole panel.
    <div data-page-width="full" className={`${styles.board} ${hud.variable} ${wide.variable}`} style={{ opacity: pending ? 0.7 : 1 }}>
      {/* Header strip */}
      <header className={styles.topbar}>
        <Wordmark className={styles.headMark} />
        <h1 className={styles.title}>Owner board</h1>
        <span className={styles.rule} aria-hidden />
        <span className={styles.suite}>Autonomous Enterprise Guidance &amp; Intelligence Suite</span>
        <span className={styles.live}>Live · {readAt}</span>
        <span className={styles.every}>Every {everyLabel(REFRESH_MS)}</span>
      </header>

      <div className={styles.layout}>
        {/* Left: the shield, the checks, the businesses */}
        <aside className={styles.aside}>
          <div className={styles.brand}>
            <img className={styles.shield} src={`${ART}/shield.webp`} alt="" width={172} height={196} />
            <Wordmark className={styles.brandMark} />
            <span className={styles.brandName}>
              <b>Autonomous</b> Enterprise
              <br />
              Guidance &amp; Intelligence <b>Suite</b>
            </span>
          </div>

          <Panel title="Status check">
            <div className={styles.rows}>
              {checks.map((check) => (
                <div key={check.label} className={`${styles.row} ${styles.checkRow}`}>
                  <Icon name={check.icon} size={15} color="var(--hud-accent)" />
                  <span>{check.label}</span>
                  <span className={styles.value} style={{ color: TONE_COLOR[check.count === 0 ? "ok" : check.tone] }}>
                    {check.count === 0 ? "OK" : check.count}
                  </span>
                </div>
              ))}
            </div>
            <div className={styles.progress}>
              <span className={styles.progressLabel}>Businesses clear</span>
              <span className={styles.progressBar}>
                <Bar share={clearShare} color="var(--hud-accent)" />
              </span>
              <span className={styles.value} style={{ color: "var(--hud-text)" }}>
                {businesses.length === 0 ? "—" : `${Math.round(clearShare * 100)}%`}
              </span>
            </div>
          </Panel>

          <Panel title="Businesses">
            <div className={styles.rows}>
              {[...businesses]
                .sort((a, b) => a.name.localeCompare(b.name))
                .map((business) => {
                  const down = unavailable(business);
                  return (
                    <button
                      key={business.businessId}
                      type="button"
                      className={`${styles.row} ${styles.checkRow}`}
                      title={`Open ${business.name}'s dashboard`}
                      onClick={() => open(business, "/dashboard", "the dashboard")}
                    >
                      <Icon name="building-2" size={15} color="var(--hud-text-2)" />
                      <span className={styles.clip} style={{ minWidth: 0 }}>
                        {business.name}
                      </span>
                      <span className={styles.value} style={{ color: down ? "var(--hud-bad)" : business.attention > 0 ? "var(--hud-warn)" : "var(--hud-accent)" }}>
                        {down ? "Unavailable" : business.attention > 0 ? `${business.attention} to check` : "Clear"}
                      </span>
                    </button>
                  );
                })}
            </div>
          </Panel>
        </aside>

        <div className={styles.main}>
          {/* Stage cards */}
          <div className={styles.stages}>
            {stages.map((stage) => {
              const color = TONE_COLOR[stage.statusTone];
              return (
                <section key={stage.number} className={`${styles.panel} ${styles.stage}`}>
                  <div className={styles.stageHead}>
                    <span className={styles.stageNumber}>{stage.number}</span>
                    <h2 className={styles.stageTitle}>{stage.title}</h2>
                  </div>
                  <div className={styles.art} aria-hidden>
                    <img src={stage.art} alt="" width={160} height={146} />
                  </div>
                  <div className={styles.rows} style={{ flex: 1 }}>
                    {stage.rows.map((row) => {
                      const clickable = Boolean(row.pick && row.href);
                      const content = (
                        <>
                          <span>{row.label}</span>
                          <span className={styles.value} style={{ color: TONE_COLOR[row.tone] }}>
                            {row.value}
                          </span>
                        </>
                      );
                      return clickable ? (
                        <button key={row.label} type="button" className={styles.row} title={`Open ${row.label.toLowerCase()} where there is most of it`} onClick={() => openRow(row)}>
                          {content}
                        </button>
                      ) : (
                        <div key={row.label} className={styles.row}>
                          {content}
                        </div>
                      );
                    })}
                  </div>
                  <div className={styles.stageFoot}>
                    <span className={styles.status}>
                      Status: <b style={{ color }}>{stage.status}</b>
                    </span>
                    <Bar share={stage.clear} color={color} />
                  </div>
                </section>
              );
            })}
          </div>

          {/* Overview, priorities, businesses, activity */}
          <div className={styles.lower}>
            <Panel title="Executive overview" tag="real-time">
              <div className={styles.tiles}>
                <div className={styles.tile}>
                  <span className={styles.tileLabel}>Total sales (today)</span>
                  <span className={styles.tileValue}>{formatMoney(salesToday, false)}</span>
                  <span className={styles.tileNote} style={{ color: TONE_COLOR[salesChange.tone] }}>
                    {salesChange.text}
                  </span>
                  <Sparkline points={salesSeries} height={34} color="var(--hud-accent)" style={{ filter: "drop-shadow(0 0 4px rgba(76, 157, 255, 0.45))" }} />
                </div>
                <div className={styles.tile}>
                  <span className={styles.tileLabel}>Total bookings (today)</span>
                  <span className={styles.tileValue}>{totals.bookingsToday}</span>
                  <span className={styles.tileNote} style={{ color: TONE_COLOR[bookingsChange.tone] }}>
                    {bookingsChange.text}
                  </span>
                  <Sparkline points={bookingSeries} height={34} color="var(--hud-accent)" style={{ filter: "drop-shadow(0 0 4px rgba(76, 157, 255, 0.45))" }} />
                </div>
                <div className={`${styles.tile} ${styles.tileIconed}`}>
                  <span className="flex min-w-0 flex-col gap-1">
                    <span className={`${styles.tileLabel} ${styles.clip}`}>Needs attention</span>
                    <span className={styles.tileValue}>{attentionTotal}</span>
                    <span className={styles.tileNote}>
                      In <b style={{ color: "var(--hud-accent)" }}>{busy.length}</b> of {businesses.length} {businesses.length === 1 ? "business" : "businesses"}
                    </span>
                  </span>
                  <Icon name="clipboard-list" size={34} color="var(--hud-text)" style={{ strokeWidth: 1.4 }} />
                </div>
                <div className={`${styles.tile} ${styles.tileIconed}`}>
                  <span className="flex min-w-0 flex-col gap-1">
                    <span className={`${styles.tileLabel} ${styles.clip}`}>Unread messages</span>
                    <span className={styles.tileValue}>{totals.unreadMail + totals.chatsWaiting}</span>
                    <span className={`${styles.tileNote} ${styles.clip}`}>
                      {totals.chatsWaiting} {totals.chatsWaiting === 1 ? "chat" : "chats"} · {totals.unreadMail} email
                    </span>
                  </span>
                  <Icon name="message-circle-more" size={34} color="var(--hud-text)" style={{ strokeWidth: 1.4 }} />
                </div>
              </div>
              <div className={`${styles.tile} ${styles.health}`}>
                <span className={styles.tileLabel}>Board health</span>
                <svg viewBox="0 0 120 24" width="100%" height={26} style={{ flex: 1, minWidth: 60 }} aria-hidden>
                  <path
                    className={styles.pulseLine}
                    d="M0 12 H30 L36 9 L40 14 L46 3 L52 21 L58 8 L62 14 L66 11 L70 12 H86 L90 7 L94 16 L98 12 H120"
                    fill="none"
                    stroke={healthColor}
                    strokeWidth="1.4"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                </svg>
                <span className={styles.value} style={{ color: healthColor, marginLeft: 0 }}>
                  {attentionTotal ? `${attentionTotal} to check` : "Optimal"}
                </span>
              </div>
            </Panel>

            <Panel title="Top priorities today">
              {priorities.length === 0 ? (
                <span className={styles.empty}>Nothing overdue, out of stock or waiting in any business.</span>
              ) : (
                <div className="flex flex-col">
                  {priorities.map(({ business, section, item }, index) => (
                    <PriorityLine
                      key={`${business.businessId}-${item.href}-${index}`}
                      item={item}
                      icon={SECTION_ICON[section]}
                      where={business.name}
                      onClick={() => open(business, item.href, item.label)}
                    />
                  ))}
                </div>
              )}
            </Panel>

            <Panel title="Business units status" tag="live">
              <div className="flex flex-col">
                {businesses.map((business) => {
                  const today = business.salesByDay[business.salesByDay.length - 1] ?? 0;
                  const yesterday = business.salesByDay[business.salesByDay.length - 2] ?? 0;
                  const trend = change(today, yesterday);
                  const down = unavailable(business);
                  const kind = markOf(business.name)?.kind;
                  return (
                    <button
                      key={business.businessId}
                      type="button"
                      className={`${styles.listItem} ${styles.unitRow}`}
                      title={`Open ${business.name}'s dashboard`}
                      onClick={() => open(business, "/dashboard", "the dashboard")}
                    >
                      <UnitMark name={business.name} />
                      <span className="flex min-w-0 flex-1 flex-col" style={{ lineHeight: 1.25 }}>
                        <span className={`${styles.unitName} ${styles.clip}`}>{business.name}</span>
                        <span className={`${styles.unitKind} ${styles.clip}`}>
                          {kind && <>{kind} · </>}
                          <span style={{ color: down ? "var(--hud-bad)" : business.attention ? "var(--hud-warn)" : "var(--hud-muted)" }}>
                            {down ? "Could not be read" : business.attention ? `${business.attention} to check` : "All clear"}
                          </span>
                        </span>
                      </span>
                      <span className="flex flex-col items-end" style={{ lineHeight: 1.25 }}>
                        <span className={styles.unitAmount}>{formatMoney(today, false)}</span>
                        <span className={styles.unitTrend} style={{ color: trend.tone === "plain" ? "var(--hud-muted)" : TONE_COLOR[trend.tone] }}>
                          {trend.tone === "plain" ? "Sales today" : trend.text.replace(" vs yesterday", "")}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
              <span className={styles.operational}>
                <span style={{ background: busy.length ? "var(--hud-warn)" : "var(--hud-up)" }} />
                {busy.length === 0 ? "All units operational" : `${clearBusinesses.length} of ${businesses.length} units clear`}
              </span>
            </Panel>

            <Panel title="Activity feed" tag="live">
              {feed.length === 0 ? (
                <span className={styles.empty}>Nothing new in the last two days.</span>
              ) : (
                <div className={styles.feed}>
                  {feed.map(({ business, event }, index) => (
                    <button
                      key={`${business.businessId}-${event.at}-${index}`}
                      type="button"
                      className={`${styles.listItem} ${styles.feedRow}`}
                      title={`Open in ${business.name}`}
                      onClick={() => open(business, event.href, event.title.toLowerCase())}
                    >
                      <span className={`${styles.iconTile} ${styles.iconRound}`}>
                        <Icon name={FEED_ICON[event.kind]} size={13} />
                      </span>
                      <span className={styles.feedTime}>{event.time}</span>
                      <span className="flex min-w-0 flex-1 flex-col" style={{ lineHeight: 1.25 }}>
                        <span className={`${styles.itemTitle} ${styles.clip}`}>{event.title}</span>
                        <span className={`${styles.itemDetail} ${styles.clip}`}>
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
        <span className={styles.bannerGround} aria-hidden />
        <svg className={styles.bannerEdge} viewBox="0 0 1000 30" preserveAspectRatio="none" aria-hidden>
          <path d="M0 29 H280 L312 1.5 H688 L720 29 H1000" vectorEffect="non-scaling-stroke" />
        </svg>
        <div className={styles.bannerBody}>
          <div className={`${styles.frame} ${styles.mission}`}>
            <img src={`${ART}/mission.webp`} alt="" width={62} height={56} />
            <span className="flex flex-col" style={{ lineHeight: 1.35 }}>
              <span className={styles.missionLabel}>Mission</span>
              <span className={styles.missionText}>
                Streamline. Automate. Grow.
                <br />
                One System. Total Control.
              </span>
            </span>
          </div>
          <div className={styles.welcomeBlock}>
            <span className={styles.welcome}>
              Welcome <b>Commander</b>
            </span>
            <span className={styles.welcomeLine}>You have total visibility. You have total control.</span>
            <span className={styles.welcomeLine}>
              {attentionTotal === 0
                ? `${businesses.length} ${businesses.length === 1 ? "business" : "businesses"}, all clear. We've got your six.`
                : `${attentionTotal} ${attentionTotal === 1 ? "thing needs" : "things need"} you across ${businesses.length} ${businesses.length === 1 ? "business" : "businesses"}.`}
            </span>
          </div>
          {busiest && (
            <button type="button" className={`${styles.frame} ${styles.cta}`} onClick={() => open(busiest, "/dashboard", "the dashboard")}>
              <span className="flex min-w-0 flex-col" style={{ lineHeight: 1.35 }}>
                <span className={styles.ctaLabel}>Enter command center</span>
                <span className={`${styles.ctaText} ${styles.clip}`}>
                  {busiest.attention ? `${busiest.name}, the most to check` : `Open ${busiest.name}'s dashboard`}
                </span>
              </span>
              <span className={styles.ctaArrow}>
                <Icon name="chevron-right" size={18} />
              </span>
            </button>
          )}
        </div>
      </section>

      <footer className={styles.footer}>© {year} AEGIS Enterprise Systems</footer>
    </div>
  );
}

/** One priority: its area's icon, what it is, why it matters, and which business. */
function PriorityLine({ item, icon, where, onClick }: { item: BoardItem; icon: string; where: string; onClick: () => void }) {
  return (
    <button type="button" className={styles.listItem} onClick={onClick} title={`Open in ${where}`}>
      <span className={styles.iconTile} style={{ ["--tile-color" as string]: ITEM_COLOR[item.tone] } as CSSProperties}>
        <Icon name={icon} size={15} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col" style={{ lineHeight: 1.25 }}>
        <span className={`${styles.itemTitle} ${styles.clip}`}>{item.label}</span>
        <span className={`${styles.itemDetail} ${styles.clip}`}>
          <b className={styles.itemWhere}>{where}</b> · {item.detail}
        </span>
      </span>
    </button>
  );
}
