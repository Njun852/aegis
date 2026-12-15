"use client";

import Link from "next/link";
import { Fragment, useState, type CSSProperties, type ReactNode } from "react";
import { STATEMENT_ORDER, expenseParts, expenseSection, grossCents, sectionFigure, statementTitle } from "@/lib/expenses";
import { formatAmount } from "@/lib/quotations";
import { rowCount } from "@/lib/figure-rows";
import { FigureButton, rowHref, type DrillRequest } from "./drill-down";
import { SHEET_LINK } from "./sheet-style";
import type { ExpenseSection, Figure, StatementFigures } from "@/types";

/**
 * The cash flow statement on screen, laid out as the owner's spreadsheet: the
 * line, its amount, and in red beside each section its total. Each sale, less
 * cost of sales, less operating expenses, then sales less total expenses as
 * the net income. Every amount opens the records behind it. The live report
 * and its frozen copies both draw this.
 */
export function StatementSheet({ statement, onDrill }: { statement: StatementFigures; onDrill: (request: DrillRequest) => void }) {
  const [allSales, setAllSales] = useState(false);
  const title = statementTitle(statement.period);
  const section = (key: ExpenseSection) => statement.sections.find((entry) => entry.key === key);
  const operating = STATEMENT_ORDER.filter((key) => key !== "costing" && section(key));
  const parts = expenseParts(statement);

  const one = (label: string, figure: Figure) =>
    onDrill({ title: `${label}, ${title}`, sections: [{ label, figure, sign: 1 }], shownCents: figure.cents });
  const openExpenses = () =>
    onDrill({
      title: `Total expenses, ${title}`,
      sections: parts.map((part) => ({ ...part, sign: 1 as const })),
      shownCents: statement.expensesCents,
    });
  const openNet = () =>
    onDrill({
      title: `Net income, ${title}`,
      subtitle: "Net Income = Sales - Total Expenses",
      sections: [{ label: "Sales", figure: statement.sales, sign: 1 }, ...parts.map((part) => ({ ...part, sign: -1 as const }))],
      shownCents: statement.netIncomeCents,
    });

  const amount = (label: string, cents: number, onClick: () => void) => (
    <FigureButton label={label} onClick={onClick} style={{ textDecorationColor: "#bbb" }}>
      {formatAmount(cents)}
    </FigureButton>
  );
  const row = (label: string, value: ReactNode = "", style: CSSProperties = {}, valueStyle: CSSProperties = {}) => (
    <tr>
      <td style={{ ...CELL, fontWeight: 700, ...style }}>{label}</td>
      <td style={{ ...AMOUNT, fontWeight: 700, ...valueStyle }}>{value}</td>
      <td style={CELL} />
    </tr>
  );
  const lines = (key: ExpenseSection) => {
    const own = section(key);
    if (!own) return null;
    // A section counted over its lines' records; a long line sent without its rows keeps its own total.
    const openSection = () =>
      onDrill({
        title: `${expenseSection(key).heading}, ${title}`,
        sections: own.lines.some((line) => line.figure.later)
          ? own.lines.map((line) => ({ label: line.label, figure: line.figure, sign: 1 as const }))
          : [{ label: expenseSection(key).heading, figure: sectionFigure(own), sign: 1 }],
        shownCents: own.cents,
      });
    return own.lines.map((line, index) => (
      <tr key={line.label}>
        <td style={{ ...CELL, textTransform: "uppercase" }}>{line.label}</td>
        <td style={AMOUNT}>{amount(line.label, line.figure.cents, () => one(line.label, line.figure))}</td>
        <td style={TOTAL}>
          {index === own.lines.length - 1 && (
            <FigureButton label={`${expenseSection(key).heading} total`} onClick={openSection} style={{ textDecorationColor: "#e6a3a3" }}>
              TOTAL={formatAmount(own.cents)}
            </FigureButton>
          )}
        </td>
      </tr>
    ));
  };
  const { sales } = statement;
  const openSales = () => one("Sales", sales);
  // A busy month opens on its first sales, so the expenses stay in view. A year's are too many to send: its total opens them.
  const listed = allSales || sales.rows.length <= SALES_SHOWN + 2 ? sales.rows : sales.rows.slice(0, SALES_SHOWN);
  const unlisted = rowCount(sales) - listed.length;
  const salesTotal = (
    <td style={TOTAL}>
      <FigureButton label="Sales total" onClick={openSales} style={{ textDecorationColor: "#e6a3a3" }}>
        TOTAL={formatAmount(sales.cents)}
      </FigureButton>
    </td>
  );
  const blank = (
    <tr aria-hidden>
      {[0, 1, 2].map((index) => (
        <td key={index} style={{ ...CELL, height: 16, padding: 0 }} />
      ))}
    </tr>
  );

  return (
    <div className="overflow-x-auto">
      <table style={TABLE} aria-label={title}>
        <colgroup>
          {/* On a phone the line and its amount fit; the section totals are a swipe away. */}
          <col />
          <col className="w-[116px] sm:w-[150px]" />
          <col className="w-[150px] sm:w-[170px]" />
        </colgroup>
        <tbody>
          {row(title.toUpperCase())}
          {row("SALES", rowCount(sales) > 0 ? "" : formatAmount(0))}
          {listed.map((sale, index) => (
            <tr key={sale.ref}>
              <td style={{ ...CELL, textTransform: "uppercase" }}>
                <Link href={rowHref(sale) ?? "/finance?tab=receivables"} style={SHEET_LINK} title={`Open ${sale.ref}`}>
                  {sale.label}
                </Link>
              </td>
              <td style={AMOUNT}>{formatAmount(sale.amountCents)}</td>
              {index === listed.length - 1 && unlisted === 0 ? salesTotal : <td style={CELL} />}
            </tr>
          ))}
          {unlisted > 0 && (
            <tr>
              <td style={CELL}>
                <button
                  type="button"
                  onClick={sales.later ? openSales : () => setAllSales(true)}
                  style={{ border: "none", background: "none", padding: 0, font: "inherit", color: "inherit", cursor: "pointer", textDecoration: "underline dotted #999", textUnderlineOffset: 3 }}
                >
                  {listed.length > 0 ? `AND ${unlisted} MORE SALES: SHOW ALL` : `${unlisted.toLocaleString("en-US")} SALES: SEE THEM`}
                </button>
              </td>
              <td style={AMOUNT}>{formatAmount(sales.cents - listed.reduce((sum, sale) => sum + sale.amountCents, 0))}</td>
              {salesTotal}
            </tr>
          )}
          {row("LESS: COST OF SALES", section("costing") ? "" : formatAmount(0), GREEN)}
          {lines("costing")}
          {row("SALES LESS COST OF SALES", formatAmount(grossCents(statement)), {}, { borderTop: "2px solid #111" })}
          {blank}
          {row("LESS: OPERATING EXPENSES", operating.length > 0 ? "" : formatAmount(0))}
          {operating.map((key) => (
            <Fragment key={key}>
              {row(expenseSection(key).heading.toUpperCase(), "", GREEN)}
              {lines(key)}
            </Fragment>
          ))}
          {blank}
          {row("SALES", amount("Sales", sales.cents, openSales))}
          {row("TOTAL EXPENSES", amount("Total expenses", statement.expensesCents, openExpenses), {}, { color: RED })}
          {row(
            "NET INCOME",
            amount("Net income", statement.netIncomeCents, openNet),
            { fontSize: "14px" },
            { fontSize: "15px", background: "#a4c2f4", borderTop: "2px solid #111", color: statement.netIncomeCents < 0 ? RED : "#111" },
          )}
        </tbody>
      </table>
    </div>
  );
}

/** Sales listed before "show all". */
const SALES_SHOWN = 10;

const RED = "#C00000";
const GREEN: CSSProperties = { background: "#b6d7a8" };

/** A sheet of paper, the same in either theme, as the petty cash and daily sales sheets. */
const TABLE: CSSProperties = {
  width: "100%",
  maxWidth: 820,
  minWidth: 450,
  borderCollapse: "collapse",
  background: "#fff",
  color: "#111",
  fontSize: "12.5px",
  fontVariantNumeric: "tabular-nums",
};
const CELL: CSSProperties = { border: "1px solid #d9d9d9", padding: "5px 9px", overflowWrap: "anywhere" };
const AMOUNT: CSSProperties = { ...CELL, textAlign: "right", whiteSpace: "nowrap", fontSize: "13px" };
const TOTAL: CSSProperties = { ...CELL, color: RED, fontWeight: 700, whiteSpace: "nowrap" };
