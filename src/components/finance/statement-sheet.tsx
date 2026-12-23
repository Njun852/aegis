"use client";

import { Fragment, type CSSProperties, type ReactNode } from "react";
import { expenseParts, statementBlocks, statementPeriod, statementTitle, type StatementBlock } from "@/lib/expenses";
import { formatAmount } from "@/lib/quotations";
import { FigureButton, type DrillRequest } from "./drill-down";
import type { ExpenseSection, Figure, StatementFigures } from "@/types";

/**
 * The cash flow statement on screen, row for row the owner's spreadsheet:
 * sales, then purchases / cost of sales, then each green heading with its
 * lines and its total in red beside the last, then sales less total expenses
 * as the net income. "Less: cost of sales" and the "Total" under it
 * stay empty, as on the sheet: purchases are listed with the expenses, and an
 * amount there too would read as a second cost. Every amount opens the
 * records behind it. The live report and its frozen copies both draw this.
 */
export function StatementSheet({ statement, onDrill }: { statement: StatementFigures; onDrill: (request: DrillRequest) => void }) {
  const title = statementTitle(statement.period);
  const parts = expenseParts(statement);

  const one = (label: string, figure: Figure, section?: ExpenseSection) =>
    onDrill({ title: `${label}, ${title}`, sections: [{ label, figure, sign: 1, section }], shownCents: figure.cents });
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
  const total = (block: StatementBlock) => (
    <FigureButton
      label={`${block.heading} total`}
      onClick={() =>
        onDrill({
          title: `${block.heading}, ${title}`,
          sections: block.lines.map((line) => ({ label: line.label, figure: line.figure, sign: 1 as const, section: line.section })),
          shownCents: block.cents,
        })
      }
      style={{ textDecorationColor: "#e6a3a3" }}
    >
      TOTAL={formatAmount(block.cents)}
    </FigureButton>
  );
  const openSales = () => one("Sales", statement.sales);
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
          {row("SALES", amount("Sales", statement.sales.cents, openSales))}
          {row("LESS: COST OF SALES")}
          {row("TOTAL")}
          {row("LESS: OPERATING EXPENSES")}
          {blank}
          {statementBlocks(statement).map((block) => (
            <Fragment key={block.key}>
              {block.green && row(block.heading.toUpperCase(), block.lines.length === 0 ? formatAmount(0) : "", GREEN)}
              {block.lines.map((line, index) => (
                <tr key={`${line.section}:${line.label}`}>
                  <td style={{ ...CELL, textTransform: "uppercase" }}>{line.label}</td>
                  <td style={AMOUNT}>{amount(line.label, line.figure.cents, () => one(line.label, line.figure, line.section))}</td>
                  <td style={TOTAL}>{index === block.lines.length - 1 && total(block)}</td>
                </tr>
              ))}
            </Fragment>
          ))}
          {blank}
          {row("TOTAL EXPENSES", amount("Total expenses", statement.expensesCents, openExpenses), {}, SUM)}
          {blank}
          {row(`INCOME SALES OF ${statementPeriod(statement.period).toUpperCase()}`, amount("Sales", statement.sales.cents, openSales))}
          {row("TOTAL EXPENSES", amount("Total expenses", statement.expensesCents, openExpenses), {}, { color: RED })}
          {row(
            "NET INCOME",
            amount("Net income", statement.netIncomeCents, openNet),
            { fontSize: "14px" },
            { ...SUM, fontSize: "15px", color: statement.netIncomeCents < 0 ? RED : "#111" },
          )}
        </tbody>
      </table>
    </div>
  );
}

const RED = "#C00000";
const GREEN: CSSProperties = { background: "#b6d7a8" };
const SUM: CSSProperties = { background: "#a4c2f4", borderTop: "2px solid #111" };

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
