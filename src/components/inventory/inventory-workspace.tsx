"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import {
  Badge,
  Button,
  Icon,
  IconButton,
  SearchInput,
  Select,
} from "@/components/ui";
import { useToast } from "@/components/layout/toast-provider";
import { formatMoney } from "@/lib/format";
import {
  belowReorder,
  countByStatus,
  countPoLinesByStatus,
  fillPercent,
  filterInventory,
  filterPoLines,
  getStatusStyle,
  movedToday,
  movesInPeriod,
  poColumn,
  poLines,
  receivedToday,
  totalValueCents,
} from "@/lib/inventory";
import {
  DEFAULT_INVENTORY_PERIOD,
  INVENTORY_PERIODS,
  INVENTORY_STATUSES,
} from "@/lib/data/inventory";
import { activateOnKey } from "@/lib/interaction";
import { PO_GRID, PoLinesList } from "./po-lines-list";
import { JobUsesList, filterJobUses } from "./job-uses-list";
import type {
  InventoryItem,
  InventoryPeriod,
  InventoryStatusFilter,
  JobPartUse,
  StockBatch,
  StockMove,
  StockMoveKind,
} from "@/types";

// Opened on demand: loaded the first time, not with the page.
const ItemDrawer = dynamic(() => import("./item-drawer").then((mod) => mod.ItemDrawer));
const StockMoveModal = dynamic(() => import("./stock-move-modal").then((mod) => mod.StockMoveModal));

/** Unit cost and value drop below the 1240px `wide` breakpoint. */
const GRID =
  "grid gap-3 items-center grid-cols-[minmax(120px,1.35fr)_minmax(0,1fr)_104px_64px] wide:grid-cols-[minmax(180px,1.6fr)_minmax(0,1.1fr)_minmax(96px,0.8fr)_92px_96px_118px_64px]";

/**
 * The PO the next unit used was bought on, and how many other POs still have
 * stock on the shelf. Hovering lists every one with what is left of it.
 */
function PoCell({ item }: { item: InventoryItem }) {
  const po = poColumn(item);
  return (
    <span
      className="hidden min-w-0 items-baseline gap-1.5 wide:flex"
      title={po.detail}
      aria-label={`PO numbers: ${po.detail.replace(/\n/g, ", ")}`}
    >
      <span
        style={{
          fontSize: "12.5px",
          fontVariantNumeric: "tabular-nums",
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
          color: po.missing || item.poStock.length === 0 ? "var(--text-muted)" : "var(--text-primary)",
          fontWeight: po.missing ? 400 : 600,
        }}
      >
        {po.label}
      </span>
      {po.more > 0 && (
        <span
          style={{
            flex: "0 0 auto",
            fontSize: "10.5px",
            fontWeight: 600,
            padding: "1px 6px",
            borderRadius: "var(--radius-pill)",
            background: "var(--surface-inset)",
            color: "var(--text-secondary)",
          }}
        >
          +{po.more}
        </span>
      )}
    </span>
  );
}

export interface InventoryWorkspaceProps {
  items: InventoryItem[];
  /** Movement history, newest first. Feeds the counts and the drawer's trail. */
  moves: StockMove[];
  /** Every batch, newest first. The drawer shows the selected item's. */
  batches: StockBatch[];
  /** Parts taken from stock for job orders, with the customer and car each went to. */
  jobUses: JobPartUse[];
  /**
   * "Now" as the server saw it. Passed in rather than read from the client
   * clock so the date maths that runs during SSR and after hydration agree.
   */
  todayIso: string;
}

export function InventoryWorkspace({
  items,
  moves,
  batches,
  jobUses,
  todayIso,
}: InventoryWorkspaceProps) {
  const router = useRouter();
  const toast = useToast();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<InventoryStatusFilter>("All");
  const [period, setPeriod] = useState<InventoryPeriod>(
    DEFAULT_INVENTORY_PERIOD,
  );
  /** By PO lists each delivery still on the shelf, as the costing sheet does; by item totals them. */
  const [view, setView] = useState<"po" | "item" | "jobs">("po");
  const [openSku, setOpenSku] = useState<string | null>(null);
  const today = useMemo(() => new Date(todayIso), [todayIso]);
  const [move, setMove] = useState<{
    kind: StockMoveKind;
    sku?: string;
  } | null>(null);

  /** Narrows the list to today: deliveries received today (by PO), or items that moved today (by item). */
  const [todayOnly, setTodayOnly] = useState(false);

  const itemsToday = useMemo(
    () => movedToday(items, moves, today),
    [items, moves, today],
  );
  const visible = useMemo(
    () => filterInventory(todayOnly ? itemsToday : items, { status, search }),
    [items, itemsToday, todayOnly, status, search],
  );

  const lines = useMemo(() => poLines(items, batches), [items, batches]);
  const linesToday = useMemo(() => receivedToday(lines, today), [lines, today]);
  const visibleLines = useMemo(
    () => filterPoLines(todayOnly ? linesToday : lines, { status, search }),
    [lines, linesToday, todayOnly, status, search],
  );

  const windowMoves = useMemo(
    () => movesInPeriod(moves, period, today),
    [moves, period, today],
  );

  /** Used on jobs: the parts taken for job orders in the period, matching the search. */
  const visibleUses = useMemo(
    () => filterJobUses(movesInPeriod(jobUses, period, today), search),
    [jobUses, period, today, search],
  );

  const selected = items.find((item) => item.sku === openSku) ?? null;

  const stats = [
    {
      label: "Items tracked",
      value: String(items.length),
      icon: "package",
      bg: "var(--accent-soft)",
      fg: "var(--accent-primary)",
    },
    {
      label: "Below reorder point",
      value: String(belowReorder(items).length),
      icon: "trending-up",
      bg: "var(--status-warning-soft)",
      fg: "var(--status-warning)",
    },
    {
      label: "Movements this range",
      value: String(windowMoves.length),
      icon: "arrow-left-right",
      bg: "var(--status-positive-soft)",
      fg: "var(--status-positive)",
    },
    {
      label: "Stock on hand",
      value: formatMoney(totalValueCents(items), false),
      icon: "wallet",
      bg: "var(--surface-inset)",
      fg: "var(--text-secondary)",
    },
  ];

  const filters: InventoryStatusFilter[] = ["All", ...INVENTORY_STATUSES];

  return (
    <>
      <div className="flex flex-col gap-3.5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2
              style={{
                margin: 0,
                fontFamily: "var(--font-display)",
                fontSize: "22px",
                lineHeight: "28px",
                fontWeight: 700,
                letterSpacing: "-.02em",
              }}
            >
              Inventory
            </h2>
            </div>
          <div className="flex items-center gap-2.5">
            <SearchInput
              placeholder="Search PO No., item, supplier..."
              value={search}
              onChange={setSearch}
              width={250}
            />
            <Button icon="arrow-down" onClick={() => setMove({ kind: "in" })}>
              Stock In
            </Button>
            <Button
              variant="outline"
              icon="arrow-up"
              onClick={() => setMove({ kind: "out" })}
            >
              Stock Out
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 wide:grid-cols-4">
          {stats.map((stat) => (
            <div
              key={stat.label}
              style={{
                background: "var(--surface-card)",
                border: "1px solid var(--border-default)",
                borderRadius: "var(--radius-md)",
                boxShadow: "var(--shadow-card)",
                padding: "12px 14px",
                display: "flex",
                alignItems: "center",
                gap: "11px",
                minWidth: 0,
              }}
            >
              <span
                style={{
                  width: 32,
                  height: 32,
                  flex: "0 0 auto",
                  borderRadius: "9px",
                  background: stat.bg,
                  color: stat.fg,
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Icon name={stat.icon} size={15} />
              </span>
              <span
                style={{
                  display: "flex",
                  flexDirection: "column",
                  lineHeight: 1.2,
                  minWidth: 0,
                }}
              >
                <span
                  style={{
                    fontFamily: "var(--font-display)",
                    fontSize: "19px",
                    fontWeight: 700,
                    letterSpacing: "-.02em",
                    fontVariantNumeric: "tabular-nums",
                  }}
                >
                  {stat.value}
                </span>
                <span
                  style={{
                    fontSize: "11px",
                    color: "var(--text-muted)",
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                >
                  {stat.label}
                </span>
              </span>
            </div>
          ))}
        </div>

        <section
          style={{
            background: "var(--surface-card)",
            border: "1px solid var(--border-default)",
            borderRadius: "var(--radius-lg)",
            boxShadow: "var(--shadow-card)",
            padding: "12px 12px 10px",
            display: "flex",
            flexDirection: "column",
            gap: "10px",
            minWidth: 0,
          }}
        >
          <div className="flex flex-wrap items-center gap-2">
            {view !== "jobs" && filters.map((filter) => {
              const active = status === filter;
              const dot =
                filter === "All"
                  ? "var(--gray-400)"
                  : getStatusStyle(filter).dot;
              return (
                <button
                  key={filter}
                  type="button"
                  onClick={() => setStatus(filter)}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "7px",
                    height: 30,
                    padding: "0 12px",
                    borderRadius: "var(--radius-pill)",
                    border: `1px solid ${active ? "var(--blue-200)" : "var(--border-default)"}`,
                    cursor: "pointer",
                    fontFamily: "var(--font-body)",
                    fontSize: "12px",
                    fontWeight: active ? 700 : 500,
                    color: active ? "var(--blue-600)" : "var(--text-primary)",
                    background: active
                      ? "var(--accent-soft)"
                      : "var(--surface-card)",
                    transition: "background var(--dur-fast) var(--ease-standard)",
                  }}
                >
                  <span
                    style={{
                      width: 6,
                      height: 6,
                      borderRadius: "var(--radius-pill)",
                      background: dot,
                    }}
                  />
                  {filter}
                  <span
                    style={{
                      fontVariantNumeric: "tabular-nums",
                      color: "var(--text-muted)",
                    }}
                  >
                    {view === "po"
                      ? countPoLinesByStatus(lines, filter)
                      : countByStatus(items, filter)}
                  </span>
                </button>
              );
            })}
            {view !== "jobs" && (
            <button
              type="button"
              aria-pressed={todayOnly}
              title={
                view === "po"
                  ? "Only deliveries received today"
                  : "Only items that moved in or out today"
              }
              onClick={() => setTodayOnly((current) => !current)}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "7px",
                height: 30,
                padding: "0 12px",
                borderRadius: "var(--radius-pill)",
                border: `1px solid ${todayOnly ? "var(--blue-200)" : "var(--border-default)"}`,
                cursor: "pointer",
                fontFamily: "var(--font-body)",
                fontSize: "12px",
                fontWeight: todayOnly ? 700 : 500,
                color: todayOnly ? "var(--blue-600)" : "var(--text-primary)",
                background: todayOnly ? "var(--accent-soft)" : "var(--surface-card)",
              }}
            >
              <Icon name="calendar" size={13} />
              Today
              <span style={{ fontVariantNumeric: "tabular-nums", color: "var(--text-muted)" }}>
                {view === "po" ? linesToday.length : itemsToday.length}
              </span>
            </button>
            )}
            <span className="ml-auto flex flex-wrap items-center gap-2.5">
              <span style={{ fontSize: "11.5px", color: "var(--text-muted)" }}>
                {view === "jobs"
                  ? `${visibleUses.length} ${visibleUses.length === 1 ? "part" : "parts"} used`
                  : view === "po"
                  ? `${visibleLines.length} of ${lines.length} lines`
                  : `${visible.length} of ${items.length} shown`}
              </span>
              <span
                role="group"
                aria-label="List the stock"
                className="inline-flex"
                style={{
                  padding: 2,
                  border: "1px solid var(--border-default)",
                  borderRadius: "var(--radius-pill)",
                  background: "var(--surface-inset)",
                }}
              >
                {(
                  [
                    { key: "po", label: "By PO" },
                    { key: "item", label: "By item" },
                    { key: "jobs", label: "Used on jobs" },
                  ] as const
                ).map((option) => {
                  const active = view === option.key;
                  return (
                    <button
                      key={option.key}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setView(option.key)}
                      style={{
                        height: 26,
                        padding: "0 11px",
                        border: "none",
                        borderRadius: "var(--radius-pill)",
                        cursor: "pointer",
                        fontFamily: "var(--font-body)",
                        fontSize: "12px",
                        fontWeight: active ? 700 : 500,
                        color: active ? "var(--text-primary)" : "var(--text-secondary)",
                        background: active ? "var(--surface-card)" : "transparent",
                        boxShadow: active ? "var(--shadow-card)" : "none",
                      }}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </span>
              <Select
                size="sm"
                leadingIcon="calendar"
                options={INVENTORY_PERIODS}
                value={period}
                onChange={(value) => setPeriod(value as InventoryPeriod)}
              />
            </span>
          </div>

          {view === "jobs" ? (
            <JobUsesList uses={visibleUses} total={jobUses.length} />
          ) : view === "po" ? (
            <>
              <div
                className={PO_GRID}
                style={{
                  padding: "0 10px 8px",
                  borderBottom: "1px solid var(--border-subtle)",
                }}
              >
                <ColumnLabel>PO No.</ColumnLabel>
                <ColumnLabel>Item</ColumnLabel>
                <ColumnLabel className="hidden wide:block">Received</ColumnLabel>
                <ColumnLabel className="hidden wide:block">Left</ColumnLabel>
                <ColumnLabel className="hidden text-right wide:block">
                  Unit cost
                </ColumnLabel>
                <ColumnLabel className="hidden text-right wide:block">
                  Value
                </ColumnLabel>
                <ColumnLabel>Status</ColumnLabel>
                <span className="hidden wide:block" />
              </div>
              <PoLinesList
                lines={visibleLines}
                openSku={openSku}
                onOpen={setOpenSku}
                onMove={(kind, sku) => setMove({ kind, sku })}
              />
              {visibleLines.length === 0 && (
                <div
                  style={{
                    padding: "30px 10px",
                    textAlign: "center",
                    fontSize: "12.5px",
                    color: "var(--text-muted)",
                  }}
                >
                  {items.length === 0
                    ? "Nothing tracked yet. Record a stock in to create the first item."
                    : todayOnly && linesToday.length === 0
                      ? "Nothing received today."
                      : "No PO lines match this filter."}
                </div>
              )}
            </>
          ) : (
            <>
              <div
                className={GRID}
                style={{
                  padding: "0 10px 8px",
                  borderBottom: "1px solid var(--border-subtle)",
                }}
              >
                <ColumnLabel>Item</ColumnLabel>
                <ColumnLabel>Stock level</ColumnLabel>
                <ColumnLabel className="hidden wide:block">PO No.</ColumnLabel>
                <ColumnLabel className="hidden text-right wide:block">
                  Avg cost
                </ColumnLabel>
                <ColumnLabel className="hidden text-right wide:block">
                  Value
                </ColumnLabel>
                <ColumnLabel>Status</ColumnLabel>
                <span />
              </div>

              <div style={{ display: "flex", flexDirection: "column" }}>
                {visible.map((item) => {
                  const style = getStatusStyle(item.status);
                  return (
                    <div
                      key={item.sku}
                      role="button"
                      tabIndex={0}
                      aria-label={`${item.name} — ${item.onHand} ${item.unit} on hand, ${item.status}`}
                      onClick={() => setOpenSku(item.sku)}
                      onKeyDown={activateOnKey(() => setOpenSku(item.sku))}
                      className={GRID}
                      style={{
                        padding: "10px",
                        borderRadius: "10px",
                        cursor: "pointer",
                        borderBottom: "1px solid var(--gray-50)",
                        transition:
                          "background var(--dur-fast) var(--ease-standard)",
                        background:
                          item.sku === openSku
                            ? "var(--surface-active)"
                            : "transparent",
                      }}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span
                          style={{
                            width: 30,
                            height: 30,
                            flex: "0 0 auto",
                            borderRadius: "8px",
                            background: "var(--surface-inset)",
                            color: "var(--text-secondary)",
                            display: "inline-flex",
                            alignItems: "center",
                            justifyContent: "center",
                          }}
                        >
                          <Icon name={item.icon} size={15} />
                        </span>
                        <span className="flex min-w-0 flex-col leading-tight">
                          <span
                            style={{
                              fontSize: "13px",
                              fontWeight: 600,
                              whiteSpace: "nowrap",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                            }}
                          >
                            {item.name}
                          </span>
                          <span
                            style={{
                              fontFamily: "var(--font-mono)",
                              fontSize: "10px",
                              color: "var(--text-muted)",
                              whiteSpace: "nowrap",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                            }}
                          >
                            {item.category}
                            {item.poStock.length > 0 && (
                              <span className="wide:hidden">
                                {" "}
                                · PO {poColumn(item).label}
                                {poColumn(item).more > 0 ? ` +${poColumn(item).more}` : ""}
                              </span>
                            )}
                          </span>
                        </span>
                      </div>

                      <span className="flex min-w-0 flex-col gap-1.5">
                        <span
                          style={{
                            display: "flex",
                            alignItems: "baseline",
                            gap: "5px",
                            fontSize: "12.5px",
                            fontVariantNumeric: "tabular-nums",
                          }}
                        >
                          <span style={{ fontWeight: 600 }}>{item.onHand}</span>
                          <span
                            style={{
                              fontSize: "11px",
                              color: "var(--text-muted)",
                              whiteSpace: "nowrap",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                            }}
                          >
                            {item.unit}
                            <span className="hidden wide:inline">
                              {" "}
                              · target {item.target}
                            </span>
                            <span className="wide:hidden">
                              {" "}
                              · {formatMoney(item.valueCents, false)}
                            </span>
                          </span>
                        </span>
                        <span
                          style={{
                            height: 4,
                            borderRadius: "var(--radius-pill)",
                            background: "var(--surface-inset)",
                            overflow: "hidden",
                          }}
                        >
                          <span
                            style={{
                              display: "block",
                              height: "100%",
                              borderRadius: "var(--radius-pill)",
                              background: style.bar,
                              width: `${fillPercent(item)}%`,
                            }}
                          />
                        </span>
                      </span>

                      <PoCell item={item} />

                      <span
                        className="hidden wide:block"
                        style={{
                          fontSize: "12.5px",
                          textAlign: "right",
                          fontVariantNumeric: "tabular-nums",
                          color: "var(--text-secondary)",
                        }}
                      >
                        {formatMoney(item.unitCostCents)}
                      </span>

                      <span
                        className="hidden wide:block"
                        style={{
                          fontSize: "12.5px",
                          fontWeight: 600,
                          textAlign: "right",
                          fontVariantNumeric: "tabular-nums",
                        }}
                      >
                        {formatMoney(item.valueCents, false)}
                      </span>

                      <span>
                        <Badge tone={style.tone}>{item.status}</Badge>
                      </span>

                      <span className="inline-flex items-center justify-end gap-1">
                        <IconButton
                          icon="arrow-down"
                          size={28}
                          label={`Stock in ${item.name}`}
                          onClick={(event) => {
                            event.stopPropagation();
                            setMove({ kind: "in", sku: item.sku });
                          }}
                        />
                        <IconButton
                          icon="arrow-up"
                          size={28}
                          label={`Stock out ${item.name}`}
                          disabled={item.onHand <= 0}
                          onClick={(event) => {
                            event.stopPropagation();
                            setMove({ kind: "out", sku: item.sku });
                          }}
                        />
                      </span>
                    </div>
                  );
                })}

                {visible.length === 0 && (
                  <div
                    style={{
                      padding: "30px 10px",
                      textAlign: "center",
                      fontSize: "12.5px",
                      color: "var(--text-muted)",
                    }}
                  >
                    {items.length === 0
                      ? "Nothing tracked yet. Record a stock in to create the first item."
                      : todayOnly && itemsToday.length === 0
                        ? "Nothing moved in or out today."
                        : "No items match this filter."}
                  </div>
                )}
              </div>
            </>
          )}
        </section>
      </div>

      {selected && (
        <ItemDrawer
          key={selected.sku}
          item={selected}
          moves={moves.filter((entry) => entry.sku === selected.sku)}
          batches={batches.filter((batch) => batch.sku === selected.sku)}
          onClose={() => setOpenSku(null)}
          onStockIn={() => setMove({ kind: "in", sku: selected.sku })}
          onStockOut={() => setMove({ kind: "out", sku: selected.sku })}
        />
      )}

      {move && (
        <StockMoveModal
          kind={move.kind}
          items={items}
          moves={moves}
          startSku={move.sku}
          onClose={() => setMove(null)}
          onRecorded={(sku, summary) => {
            toast({
              tone: "success",
              title: "Stock movement recorded",
              description: summary,
            });
            setMove(null);
            // Pull the new level and the new movement back from the server,
            // then show the item it landed on.
            router.refresh();
            setOpenSku(sku);
          }}
        />
      )}
    </>
  );
}

function ColumnLabel({
  children,
  className,
}: {
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={className}
      style={{
        fontSize: "var(--text-overline-size)",
        letterSpacing: ".1em",
        textTransform: "uppercase",
        color: "var(--text-muted)",
      }}
    >
      {children}
    </span>
  );
}
